import { NextRequest, NextResponse } from "next/server";
import { assertAgentApiScope, resolveMcpCaller, type McpCallerResolution } from "@/lib/route-auth";
import { externalProvider } from "@/lib/auth-source";
import { appBaseUrl } from "@/lib/app-url";
import { mcpChallenge, oauthBaseUrl } from "@/lib/oauth-rules";
import { mcpCredentialSentence } from "@/lib/agent-api/access-place";
import { countRefusedRequest, countToolCall } from "@/lib/agent-api/call-figures";
import { errorResponseBody, isApiError, unauthorized } from "@/lib/agent-api/errors";
import { apiErrorResponse } from "@/lib/agent-api/http";
import {
  JSON_RPC,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
  callsToolOutside,
  handleMcpMessage,
  jsonRpcErrorResponse,
  readRequestId,
  type McpOutcome,
} from "@/lib/agent-api/mcp";
import { REPORTER_OPERATIONS, operationsForMcpCaller } from "@/lib/agent-api/admin-registry";
import { MCP_VIEWS } from "@/lib/agent-api/view-registry";
import { getAppVersion } from "@/lib/version";
import { usesOf } from "@/lib/agent-api/operation-uses";
import { countUse } from "@/lib/platform/use-count";
import { credentialCalls } from "@/lib/credential-rate-limit";
import { MCP_LIMIT } from "@/lib/endpoint-rate-limits";
import { logWord } from "@/lib/platform/error-text";
import { logError, logWarning } from "@/lib/platform/server-log";

// `POST /api/mcp` (#709) — the remote MCP endpoint, served by the app itself.
//
// **Nothing extra runs beside the existing container.** An MCP server here is one route handler
// over the same registry `/api/v1` dispatches: the tools are generated from `OPERATIONS`, the
// credential is the same `Bearer stmpa_…` token, the collection is pinned the same way, and the
// scope check is the same function. There is no second credential and nothing second to revoke.
//
// **Since #2715 a connected app's access token is accepted beside it, and since #2728 a credential
// may reach several collections** — `resolveMcpCaller` says which, and a call names one of them with
// the wrapper's `collection` argument (`agent-api.md` § *Which collection a call acts on*).
//
// **And since #3670 one that reaches none here may still be let in, for the five tools about the
// account's own feedback reports** (a `reporter`; ADR-0096 decision 7). It is handed those operations
// and no others, no views and no reach, and a call to any other tool gets the `401` it always got.
//
// **This file is the HTTP edge and nothing else.** The protocol is the official MCP SDK's since
// #3235 (ADR-0090), and it is reached through the pure `src/lib/agent-api/mcp.ts` — the tool
// schemas, which failures are JSON-RPC errors and which are tool errors, and the adapter that hands
// one parsed message to the SDK — where `pnpm test:unit` can hold it. What is here is the part that
// genuinely needs a request, and it runs **before** the SDK sees anything: the rate limits, the
// credential and its `401`, the body parsed as JSON; and afterwards, an outcome turned into a
// `Response`.
//
// **Streamable HTTP, stateless.** One `POST` carrying one JSON-RPC message, answered with one
// JSON-RPC message. A session id is something a server **may** assign and this one does not: there
// is no session state to key, because the tool list is compiled into the build and every call is
// authorised from its own header. `GET` and `DELETE` are refused with `405`, which is the answer
// the specification names for a server offering no SSE stream and for one that does not let a
// client terminate a session — so a client that would like either is told plainly rather than left
// waiting on a channel that never sends anything. **Neither is ever handed to the SDK**, whose
// transport would open a stream for the first.
//
// **One requirement of that transport is deliberately not implemented, and it is a `MUST`.** The
// specification tells a Streamable HTTP server to validate the `Origin` header against DNS
// rebinding. **The attack it prevents cannot reach this endpoint**, and the reason is structural
// rather than a judgement about likelihood: rebinding buys an attacker the browser's *ambient*
// authority, and there is none here — every call needs an `Authorization: Bearer …` header
// that a page cannot obtain, and a cross-origin request carrying one is a preflighted request this
// route answers no CORS headers to, so the browser never sends it. An `Origin` check would refuse
// requests that are already refused, while breaking the ordinary case of a client that legitimately
// sets one. It is written down rather than silently skipped, because a `MUST` that a later reader
// finds missing should read as a decision and not as an oversight (ADR-0090 §5, carried over from
// ADR-0051). The SDK can make that check and is not asked to: the request it is handed is built in
// `mcp.ts` and carries no `Origin`.

/**
 * The one place the endpoint's own 401 is spelled, so its body is the shape `/api/v1`'s is.
 *
 * **Since #2715 the header points at the authorization server** (ADR-0084). It used to be the bare
 * scheme, with a comment saying there was no OAuth metadata to point at because nothing here could
 * issue a token; now something can, and `resource_metadata` is how a client that knows only this
 * address — claude.ai adding a connector — finds the rest. A credential that was sent and refused
 * also gets `error="invalid_token"`, which tells a connected app to refresh rather than to conclude
 * it was never connected.
 *
 * With an external provider the metadata names that one instead (#3481), and the answer is the same
 * whatever was wrong with the token.
 */
function unauthenticated(request: NextRequest, credentialRefused: boolean): NextResponse {
  countRefusedRequest(credentialRefused ? "wrong-token" : "no-token");
  const { status, body } = errorResponseBody(
    unauthorized(mcpCredentialSentence(externalProvider()))
  );
  return NextResponse.json(body, {
    status,
    headers: {
      "WWW-Authenticate": mcpChallenge(oauthBaseUrl(appBaseUrl(), request.url), credentialRefused),
    },
  });
}

function tooManyRequests(retryAfter: number): NextResponse {
  countRefusedRequest("too-many-calls");
  return NextResponse.json(
    { error: "Too many requests. Wait a moment and try again." },
    { status: 429, headers: { "Retry-After": String(retryAfter) } }
  );
}

export async function POST(request: NextRequest): Promise<NextResponse | Response> {
  // An address that has sent too many calls without a valid credential is refused before this one's is
  // looked at (#2745, #3524): `endpoint-rate-limits.ts` has the figure and why.
  const calls = credentialCalls("mcp", request.headers, { person: MCP_LIMIT, address: MCP_LIMIT });
  const address = await calls.addressLeft();
  if (!address.ok) return tooManyRequests(address.retryAfter);

  let resolved: McpCallerResolution;
  try {
    resolved = await resolveMcpCaller(request);
  } catch (error) {
    countRefusedRequest("unavailable");
    // Whether the token is good cannot be told now. A `401` would make a client drop it, and the
    // call is counted for nobody.
    if (isApiError(error)) return apiErrorResponse(error, request, "api/mcp");
    throw error;
  }
  const refuse = async (credentialRefused: boolean) => {
    const counted = await calls.countAddress();
    if (!counted.ok) return tooManyRequests(counted.retryAfter);
    return unauthenticated(request, credentialRefused);
  };
  if (resolved.kind === "missing" || resolved.kind === "refused") return refuse(resolved.kind === "refused");
  const caller = resolved.caller;

  // The person's own count, whatever address or token the call came with (#3524).
  const person = await calls.countPerson(caller.ownerId);
  if (!person.ok) return tooManyRequests(person.retryAfter);

  let message: unknown;
  try {
    message = await request.json();
  } catch {
    countRefusedRequest("other");
    return NextResponse.json(
      jsonRpcErrorResponse(
        null,
        JSON_RPC.parseError,
        "The request body is not valid JSON. Send one JSON-RPC 2.0 message per request."
      )
    );
  }

  // Its token is good for its reports alone, so for any other tool it is refused as one that is no good
  // (#3670). What it is handed below holds none of them either.
  if (resolved.kind === "reporter" && callsToolOutside(REPORTER_OPERATIONS, message)) return refuse(true);

  // For the figures (#3695): a request is either a call of a tool or, where it is refused, one that never got to one.
  let reachedATool = false;
  try {
    // The headers 2026-07-28 mirrors out of the body. Reading them is the transport's job; what
    // they must say, and which era a request is in, is the SDK's to decide, behind the pure module
    // (#1222, #3235).
    const headers = {
      protocolVersion: request.headers.get("MCP-Protocol-Version"),
      method: request.headers.get("Mcp-Method"),
      name: request.headers.get("Mcp-Name"),
    };
    const outcome = await handleMcpMessage(message, {
      // The registry and the view-only operations (#3237), plus the administrator's tools when this
      // credential's account is one (#2720). A `reporter` gets its five and nothing else, an
      // administrator's too (#3670).
      operations:
        resolved.kind === "reporter" ? REPORTER_OPERATIONS : await operationsForMcpCaller(caller.ownerId),
      // The views a tool's result may be drawn in, built into this deploy (#3237, ADR-0091).
      views: resolved.kind === "reporter" ? [] : MCP_VIEWS,
      appVersion: getAppVersion(),
      ownerId: caller.ownerId,
      // What the credential reaches: an Assistant token's one collection, or a connected app's
      // several or all (#2728). A call's `collection` argument chooses among these and no others.
      reach: resolved.kind === "reporter" ? null : resolved.caller.reach,
      // #707's enforcement point, bound to this caller. The wrapper reuses it rather than deriving
      // a scope of its own — one place decides what a token may do, and this is not it.
      //
      // **This line is covered end to end since #711, and what it used to say is worth keeping.**
      // It read: *this one line is not covered end to end, and that is measured rather than assumed
      // — replacing it with a no-op and running `tests/integration/agent-api-mcp.test.ts` leaves all
      // twelve green, because **nothing in `OPERATIONS` writes**: there is no request that could be
      // refused.* That was true when it was written and is quoted rather than deleted, because it
      // will go on arriving in anything copied from it.
      //
      // #711 put three writing operations in the registry, so a `read` token calling `draft_offer`
      // through this wrapper is now refused by **this** binding and nothing else — asserted in
      // `tests/integration/agent-api-offers.test.ts`, *a read token is refused on the wire*, which
      // is deliberately in that file rather than here: the request it has to make needs a real
      // offer and a real platform, which is that suite's fixture and not this one's.
      assertScope: (operation) => assertAgentApiScope(caller, operation),
      onDone: (operation, collectionId, result, params) => {
        for (const use of usesOf(operation.name, result, params)) countUse(collectionId, use, "mcp");
      },
      onToolCall: (call) => {
        reachedATool = true;
        // Whoever has gone before the answer broke it off, and how it would have ended says nothing about the tool.
        if (!request.signal.aborted) countToolCall(call);
      },
    }, headers);

    // A notification gets no reply at all, which is what the specification asks for and what
    // `notifications/initialized` needs: a body here would be a response to a message that carried
    // no id to answer.
    if (outcome.kind === "accepted") return new Response(null, { status: 202 });

    if (!reachedATool && refusedOutright(outcome)) countRefusedRequest("other");

    if (outcome.refusedRevision !== undefined) {
      // **The specification requires the `400` behind this, and this line is the staleness alarm.**
      // The revisions this endpoint answers are pinned, and a pinned list falls behind a moving
      // specification silently (ADR-0090 §4); the first client newer than this build is the thing
      // that notices, so it says so in the log here rather than failing for a reason nobody can
      // see. A client sending **no** header is not refused — the specification lets a server assume
      // `2025-03-26` for it, which this build speaks.
      logWarning(
        `[api/mcp] a client asked for MCP revision ${logWord(outcome.refusedRevision)}; this build speaks ${SUPPORTED_MCP_PROTOCOL_VERSIONS.join(", ")}. If this repeats, the endpoint is behind the specification: bump the MCP SDK and list the revision — see ADR-0090.`
      );
    }

    if (outcome.viewUseWithoutExtension !== undefined) {
      // **The second alarm, and the only way this is ever seen** (#3237, ADR-0091). A view-only tool
      // is offered only to a request that declares the MCP Apps extension, so a host that draws
      // views without declaring it — or one still on a handshake revision, whose requests cannot —
      // gets views whose pictures never load, and nothing on its side says why. Nothing is refused
      // here that would not be anyway; the line is for whoever reads the log.
      logWarning(
        `[api/mcp] a client asked for "${outcome.viewUseWithoutExtension}" — a view, or a tool only views call — in a request that does not declare the MCP Apps extension (io.modelcontextprotocol/ui). Such a request is offered no view-only tool, so a view it draws cannot load its pictures. If this repeats for a host that draws views, see ADR-0091.`
      );
    }

    // Most JSON-RPC errors ride in the body with a `200`: the HTTP status describes the transport,
    // and the transport worked. The exceptions are the ones 2026-07-28 names a status for — a header
    // or `_meta` fault and an unsupported revision (`400`), an unknown method (`404`) — and a message
    // that is not JSON-RPC at all (`400`). The outcome carries the status the SDK chose.
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (error) {
    // Anything that reaches here is a defect on our side — a handler's own failure, which the pure
    // module keeps out of the SDK's answer and rethrows, or an answer from the SDK that is not one
    // JSON-RPC message. Its message is deliberately not relayed: an internal message is written for
    // a maintainer reading a log, and putting it in front of an agent spends context on a sentence
    // it cannot act on (#706).
    logError("[api/mcp] unhandled", error);
    if (!reachedATool) countRefusedRequest("other");
    return NextResponse.json(
      jsonRpcErrorResponse(
        readRequestId(message),
        JSON_RPC.internalError,
        "The request failed inside Stamporama. Retry once; if it fails again, report it."
      )
    );
  }
}

/** Whether a message was turned down as a whole: by the status, or as none (a batch, say), which goes with a `200`. */
function refusedOutright({ status, body }: Extract<McpOutcome, { kind: "response" }>): boolean {
  return status >= 400 || body.error?.code === JSON_RPC.invalidRequest;
}

/** No server-initiated stream, so there is nothing for a `GET` to open. */
export async function GET(): Promise<NextResponse> {
  return methodNotAllowed("GET");
}

/** No session to terminate — this endpoint keeps none. */
export async function DELETE(): Promise<NextResponse> {
  return methodNotAllowed("DELETE");
}

function methodNotAllowed(method: string): NextResponse {
  countRefusedRequest("not-post");
  return NextResponse.json(
    jsonRpcErrorResponse(
      null,
      JSON_RPC.invalidRequest,
      `This MCP endpoint accepts POST only; it does not offer a ${method} stream or a session to terminate. Send each JSON-RPC message as its own POST.`
    ),
    { status: 405, headers: { Allow: "POST" } }
  );
}
