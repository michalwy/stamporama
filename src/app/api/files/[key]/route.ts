import { NextRequest, NextResponse } from "next/server";
import { AGENT_FILE_LINK_REFUSALS } from "@/lib/agent-file-link-rules";
import { claimAgentFileLink } from "@/lib/agent-file-links";
import {
  CATALOGUE_EXPORT_CONTENT_TYPE,
  catalogueExportFileName,
  readCatalogueExportSpec,
} from "@/lib/agent-api/catalogue-export";
import { catalogueExportFile } from "@/lib/agent-api/operations/catalogue-export";
import { AGENT_FILE_LINK_LIMIT } from "@/lib/endpoint-rate-limits";
import { clientAddress, rateLimit } from "@/lib/rate-limit";

// Where a one-time file link is followed (#3107).
//
// **The key in the address is the whole credential** — no session, no `Authorization` header: the
// program that follows a link was handed an address and nothing else. So this route trusts nothing
// but the link's own row (`agent-file-links.ts`): which collection it is for and what it serves
// both come from there, and nothing in the request can name another collection or another file.
//
// **Claimed before anything is read.** A link works once: the claim marks it used in one statement,
// and only the request that made that change is served. A download cut off half-way has spent its
// link — the tool that made it makes another.
//
// Counted per client address before the key is looked at, like every route reachable without a
// session (`endpoint-rate-limits.ts`).

function refusal(status: number, message: string, headers?: Record<string, string>): NextResponse {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store", ...headers } });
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
        console.error("[api/files] export failed mid-file", error);
        controller.error(error);
      }
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;

  const limited = rateLimit(
    `agent-file:${clientAddress(request.headers)}`,
    AGENT_FILE_LINK_LIMIT.limit,
    AGENT_FILE_LINK_LIMIT.windowMs
  );
  if (!limited.ok) {
    return refusal(429, "Too many requests. Wait a moment and try again.", {
      "Retry-After": String(limited.retryAfter),
    });
  }

  const now = new Date();
  const claimed = await claimAgentFileLink(key, now);
  if (!claimed.ok) {
    const { status, message } = AGENT_FILE_LINK_REFUSALS[claimed.reason];
    return refusal(status, message);
  }

  // One purpose so far; a link whose stored spec this build cannot read serves nothing.
  const spec = readCatalogueExportSpec(claimed.spec);
  if (!spec) {
    const { status, message } = AGENT_FILE_LINK_REFUSALS.unknown;
    return refusal(status, message);
  }

  return new Response(textStream(catalogueExportFile(claimed.collectionId, spec)), {
    status: 200,
    headers: {
      "Content-Type": CATALOGUE_EXPORT_CONTENT_TYPE[spec.format],
      "Content-Disposition": `attachment; filename="${catalogueExportFileName(spec.format, now)}"`,
      // Never stored by anything in between: a cached copy would be the file with no key on it.
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * Asking about a link is not following it. Next would answer `HEAD` by running `GET` — and spend
 * the link on a request that takes no file — so it is refused here, the link untouched.
 */
export async function HEAD() {
  return new Response(null, { status: 405, headers: { Allow: "GET", "Cache-Control": "no-store" } });
}
