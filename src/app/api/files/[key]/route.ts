import { NextRequest, NextResponse } from "next/server";
import {
  AGENT_FILE_LINK_DIRECTION,
  AGENT_FILE_LINK_REFUSALS,
  agentFileLinkWrongDirection,
  type AgentFileLinkDirection,
} from "@/lib/agent-file-link-rules";
import { claimAgentFileLink, peekAgentFileLink, type ClaimedAgentFileLink } from "@/lib/agent-file-links";
import { storeAgentImportUpload } from "@/lib/agent-imports";
import {
  CATALOGUE_EXPORT_CONTENT_TYPE,
  catalogueExportFileName,
  readCatalogueExportSpec,
} from "@/lib/agent-api/catalogue-export";
import {
  IMPORT_RESULT_CONTENT_TYPE,
  MAX_IMPORT_BYTES,
  importFileLimits,
  importResultFileName,
  importUploadAnswer,
  readImportFile,
  readImportLinkSpec,
} from "@/lib/agent-api/imports";
import { catalogueExportFile } from "@/lib/agent-api/operations/catalogue-export";
import { importResultFile } from "@/lib/agent-api/operations/imports";
import { readBoundedBody } from "@/lib/bounded-body";
import { AGENT_FILE_LINK_LIMIT } from "@/lib/endpoint-rate-limits";
import { clientAddress } from "@/lib/rate-limit";
import { rateLimit } from "@/lib/rate-limit-store";
import { logError } from "@/lib/platform/server-log";

// Where a one-time file link is followed (#3107, #3108).
//
// **The key in the address is the whole credential** — no session, no `Authorization` header: the
// program that follows a link was handed an address and nothing else. So this route trusts nothing
// but the link's own row (`agent-file-links.ts`): which collection it is for, what it serves and
// which import it belongs to all come from there, and nothing in the request can name another
// collection, another file or another import.
//
// **A download is claimed before anything is read.** A link works once: the claim marks it used in
// one statement, and only the request that made that change is served. A download cut off half-way
// has spent its link — the tool that made it makes another.
//
// **An upload is claimed when the file is in** (#3108). A file refused for its shape — too large,
// not text, no rows — was not what the sender meant to send, so it is refused with the link left
// good; the claim and the rows are one transaction (`storeAgentImportUpload`), so the link is spent
// exactly when an import has its file, and two uploads racing on one link store one of them.
//
// **A request made the wrong way round spends nothing**: a `GET` on an upload link, or a file sent
// to a download link, is told which way the link works and the link stays good.
//
// Counted per client address before the key is looked at, like every route reachable without a
// session (`endpoint-rate-limits.ts`).

function refusal(status: number, message: string, headers?: Record<string, string>): NextResponse {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

function linkRefusal(reason: keyof typeof AGENT_FILE_LINK_REFUSALS): NextResponse {
  const { status, message } = AGENT_FILE_LINK_REFUSALS[reason];
  return refusal(status, message);
}

async function limited(request: NextRequest): Promise<NextResponse | null> {
  const counted = await rateLimit(
    `agent-file:${clientAddress(request.headers)}`,
    AGENT_FILE_LINK_LIMIT.limit,
    AGENT_FILE_LINK_LIMIT.windowMs
  );
  return counted.ok
    ? null
    : refusal(429, "Too many requests. Wait a moment and try again.", { "Retry-After": String(counted.retryAfter) });
}

/**
 * The link as it stands, when the request is made the way the link works — or the refusal: a dead
 * link's, or the wrong direction's, which names the right one and leaves the link unspent.
 */
async function linkFor(
  key: string,
  direction: AgentFileLinkDirection,
  now: Date
): Promise<Extract<ClaimedAgentFileLink, { ok: true }> | NextResponse> {
  const link = await peekAgentFileLink(key, now);
  if (!link.ok) return linkRefusal(link.reason);
  if (AGENT_FILE_LINK_DIRECTION[link.purpose] !== direction) {
    const wrong = agentFileLinkWrongDirection(link.purpose);
    return refusal(wrong.status, wrong.message, { Allow: wrong.allow });
  }
  return link;
}

/** A generator of text as a byte stream that reads it only as fast as the client takes it. */
function textStream(chunks: AsyncGenerator<string>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await chunks.next();
        if (next.done) controller.close();
        else if (next.value.length > 0) controller.enqueue(encoder.encode(next.value));
      } catch (error) {
        // The headers are gone by now, so the only honest signal left is a broken stream: the
        // reader sees a download that did not finish, and the counts it was given say how short.
        logError("[api/files] file failed mid-way", error);
        controller.error(error);
      }
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
}

function fileResponse(chunks: AsyncGenerator<string>, contentType: string, fileName: string): Response {
  return new Response(textStream(chunks), {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="${fileName}"`,
      // Never stored by anything in between: a cached copy would be the file with no key on it.
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const tooMany = await limited(request);
  if (tooMany) return tooMany;

  const now = new Date();
  const link = await linkFor(key, "download", now);
  if (link instanceof NextResponse) return link;

  const claimed = await claimAgentFileLink(key, now);
  if (!claimed.ok) return linkRefusal(claimed.reason);

  // A link whose stored spec this build cannot read serves nothing.
  if (claimed.purpose === "catalogue_export") {
    const spec = readCatalogueExportSpec(claimed.spec);
    if (!spec) return linkRefusal("unknown");
    return fileResponse(
      catalogueExportFile(claimed.collectionId, spec),
      CATALOGUE_EXPORT_CONTENT_TYPE[spec.format],
      catalogueExportFileName(spec.format, now)
    );
  }
  if (claimed.purpose === "import_result") {
    const spec = readImportLinkSpec(claimed.spec);
    if (!spec) return linkRefusal("unknown");
    return fileResponse(
      importResultFile(claimed.collectionId, spec.importId),
      IMPORT_RESULT_CONTENT_TYPE,
      importResultFileName(now)
    );
  }
  return linkRefusal("unknown");
}

/**
 * The file of an import, sent as the request's body (#3108) — the bytes themselves, as `curl -T`
 * and `curl --data-binary` send them. A form upload wraps the file in a multipart envelope and is
 * told so rather than read as rows.
 */
async function upload(request: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const tooMany = await limited(request);
  if (tooMany) return tooMany;

  const now = new Date();
  const link = await linkFor(key, "upload", now);
  if (link instanceof NextResponse) return link;

  if ((request.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/")) {
    return refusal(
      415,
      "Send the file's bytes as the request body, not as a form upload: `curl -T changes.jsonl <url>`, or `curl --data-binary @changes.jsonl <url>`. The link is still good."
    );
  }
  const body = await readBoundedBody(request.body, MAX_IMPORT_BYTES);
  if (!body.ok) {
    return refusal(
      413,
      `The file is larger than ${MAX_IMPORT_BYTES / (1024 * 1024)} MB, the most one import takes. Split it and upload the rest through a second import. The link is still good.`
    );
  }
  // How long a file and a line may be is the kind's, and the kind is the link's own (#3109).
  const file = readImportFile(body.bytes, importFileLimits(readImportLinkSpec(link.spec)?.kind ?? null));
  if (!file.ok) return refusal(file.status, `${file.reason} The link is still good.`);

  const stored = await storeAgentImportUpload(key, file.rows, now);
  if (!stored.ok) return linkRefusal(stored.reason);
  return NextResponse.json(importUploadAnswer(stored.importId, stored.kind, stored.rows), {
    status: 201,
    headers: { "Cache-Control": "no-store" },
  });
}

export { upload as PUT, upload as POST };

/**
 * Asking about a link is not following it. Next would answer `HEAD` by running `GET` — and spend
 * the link on a request that takes no file — so it is refused here, the link untouched.
 */
export async function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET, PUT, POST", "Cache-Control": "no-store" } });
}
