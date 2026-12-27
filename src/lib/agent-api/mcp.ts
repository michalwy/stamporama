// The MCP wrapper over the operation registry (#709).
//
// **REST is the contract and MCP is a thin wrapper.** One domain layer, one set of operations, two
// ways of reaching them — and the tools are **generated** from `OPERATIONS`, never hand-listed. A
// hand-maintained tool list is exactly how MCP and REST drift, silently, with the document going on
// describing an operation whose parameters moved; drift is the failure this whole design exists to
// prevent, and it is the whole of this issue. Everything else here is transport.
//
// **Pure, and deliberately so** (`agent-api.md`, *The module layout is the Prisma-free split*).
// That file names registry-to-tool generation as belonging on the pure side, so this module imports
// no registry and no Prisma: the operations arrive as an argument, exactly as they do for
// `buildOpenApiDocument`, and the caller's context and scope check arrive the same way. What that
// buys is that `pnpm test:unit` holds the entire protocol layer — the handshake, the tool schemas,
// the error mapping — rather than only the half an integration test can reach.
//
// **The protocol is the official SDK's since #3235** (ADR-0090, which supersedes ADR-0051). From
// #709 it was written here by hand, because the SDK of the day wrote its HTTP transport against
// Node's `IncomingMessage`/`ServerResponse` and an App Router route handler is handed a Web
// `Request`. `@modelcontextprotocol/server` 2 has a web-standard transport, a stateless handler for
// both eras and a server that takes the JSON Schemas generated here, so the handshake, the
// per-request `_meta` and header checks and `server/discover` are its work now. What this module
// still owns is everything that is *Stamporama's*: which tools exist and what their schemas say,
// what a call does, which failures are the agent's to read — and a short list of answers kept at
// the edge, stated where the adapter begins.
//
// ## Two eras on one endpoint (#1222)
//
// **Revision 2026-07-28 removed the handshake**, so this endpoint serves two shapes of client and
// picks between them per request, which is what the specification calls a *dual-era* server:
//
// - **Modern** (2026-07-28): no `initialize` and no `ping`. Every request carries its revision and
//   the client's capabilities in `params._meta`, mirrors its method and tool name into
//   `Mcp-Method` / `Mcp-Name` headers, and gets a result carrying `resultType`. `server/discover`
//   is the one new method, and the specification makes it a `MUST`.
// - **Legacy** (2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05): what #709 built — `initialize`,
//   `tools/list`, `tools/call` and `ping`, with none of the modern result fields, so a client that
//   works today keeps working. `2025-11-25` joined the list in #3243; the SDK answers every legacy
//   revision with one wire codec, so a client on it is answered exactly as one on `2025-06-18`.
//
// A request is modern when its `MCP-Protocol-Version` header names a modern revision **or** its body
// declares a revision in `_meta`. The second half matters: a body that declares 2026-07-28 while its
// header says something else, or says nothing, is refused as a header mismatch rather than quietly
// served under legacy rules it did not ask for. The SDK makes that call (`isLegacyRequest`).
//
// ## Which failures are protocol errors and which are tool errors
//
// This is the one judgement in the file worth stating rather than inferring, and it is what
// *"errors surfaced as tool errors the agent can act on, keeping the shape from #706"* comes to:
//
// - **A malformed message, an unknown method, an unknown tool** is a **JSON-RPC error**. The client
//   built the call from a list this server gave it, so the fault is in the client rather than in
//   the model's reasoning. The specification agrees and even fixes the code: an unknown tool is
//   `-32602`.
// - **Anything an agent could act on** — a rejected parameter, a refused scope, a domain refusal —
//   is a **tool error**: an ordinary result carrying `isError: true` and the sentence. That is not
//   a technicality about status codes. A JSON-RPC error is handled by the client's transport and
//   may never reach the model at all; an `isError` result always does, and the whole point of
//   #706's error convention is that the agent reads the sentence and corrects itself. A `read`
//   token refused on a writing tool is the sharpest case: what the refusal buys is that the agent
//   stops retrying and can say which scope the collector has to grant, and it can only do that if
//   it sees it.
//
// Nothing runs in either case, so this is a choice about who reads the refusal and not about
// whether it is enforced.
//
// **The specification has since come round to this division** (#1222, read against the published
// 2026-07-28 text). This paragraph used to record a deliberate deviation: 2025-06-18's *Tools*
// §Error Handling lists **invalid arguments** under protocol errors, so a missing required parameter
// or a wrong type landed on its protocol side, and here they came back as tool errors because
// #706's `accepted` reaches the model inside a tool error and may never reach it from `error.data`.
// Revision 2025-11-25 (SEP-1303) moved **input validation errors** to the tool-execution side for
// exactly that reason, and 2026-07-28 keeps it there — so for a client on either of those this is
// the specification's own split, and it stays a deviation only towards a client still on 2025-06-18
// or older.
// ADR-0090 §5 carries both halves.
//
// ## Views (#3237, ADR-0091)
//
// **MCP Apps** — the official extension `io.modelcontextprotocol/ui` — lets a tool's result be drawn
// by a small page of this server's, in a sandboxed frame beside the answer. Three things here serve
// it, and all three are the registry's and the caller's again, never a second list:
//
// - **The views** arrive as an argument (`McpDispatchOptions.views`) and are offered as `ui://`
//   resources through the SDK's `resources/list` and `resources/read`. With no view handed in, the
//   server declares no `resources` capability and answers neither method — it still *offers tools
//   only*, to the letter.
// - **A tool that has to do with a view says so in `_meta.ui`**, generated from the operation's
//   `view` declaration: the view its result is drawn in, and who may call it. Its result carries
//   `structuredContent` for the view beside the text every other reader gets.
// - **A view-only tool is offered only to a request that declares the extension.** To any other it
//   does not exist: it is in no list and a call to it is an unknown tool. That is what keeps a host
//   that draws no views — a terminal — from handing its model a tool that answers pictures as text.
//
// The helpers of `@modelcontextprotocol/ext-apps/server` are used where they fit: the resource is
// registered with `registerAppResource`, and the names of the extension, the MIME type and the
// metadata key are its constants. `registerAppTool` does not fit — the tools here are generated and
// served by the two low-level handlers below — so `toolViewMeta` writes the same `_meta` it would,
// and a unit test holds the two together.

import {
  RESOURCE_MIME_TYPE,
  RESOURCE_URI_META_KEY,
  getUiCapability,
  registerAppResource,
} from "@modelcontextprotocol/ext-apps/server";
import {
  McpServer,
  ProtocolError,
  WebStandardStreamableHTTPServerTransport,
  createMcpHandler,
  isLegacyRequest,
  type CallToolResult,
  type ListToolsResult,
  type SdkLogger,
} from "@modelcontextprotocol/server";
import { INVALID_INPUT, endOfError, type CallEnd, type EndedCall } from "./call-figures";
import { forbidden, invalidRequest, isApiError, type ApiErrorCode } from "./errors";
import { listParameters } from "./list";
import { LIST_COLLECTIONS_TOOL, type McpCollection, type McpReach } from "./mcp-reach";
import { parameterSchema, validateOperations } from "./openapi";
import { parseParameters } from "./params";
import type { ScopedOperation } from "./scope";
import {
  ImageAnswer,
  ViewAnswer,
  isViewOnly,
  type Operation,
  type OperationContext,
  type OperationView,
  type ParameterSpec,
  type ParsedParams,
} from "./types";
import { validateViews, type McpView } from "./views";

/**
 * **The newest MCP revision this endpoint answers, pinned deliberately.**
 *
 * The SDK implements the protocol (ADR-0090), but **which revisions this endpoint answers is still
 * decided here**: the lists below are handed to the SDK and checked against the request before it,
 * so a dependency bump alone neither adds a revision nor quietly drops one —
 * `tests/unit/agent-api-mcp.test.ts` fails if the SDK stops serving a revision listed here. The
 * specification this was last read against:
 * <https://modelcontextprotocol.io/specification/2026-07-28/>
 *
 * It was `2025-06-18` from #709 until #1222, when the collector's own client began asking for
 * 2026-07-28 and the alarm below fired exactly as designed.
 *
 * **What would say it has gone stale**, in the order it will actually be noticed:
 *
 * 1. **The endpoint says so itself.** A client sending `MCP-Protocol-Version` for a revision not in
 *    the list below is refused with `400` and the route logs it — so the first client newer than
 *    this build announces the drift in the server log rather than as an unexplained failure. That
 *    refusal is the specification's own requirement, and it doubles as the alarm. The remedy is a
 *    reviewed bump of the SDK to a version that serves the revision, and one line in these lists.
 * 2. A legacy client negotiates down: `initialize` answered with `LATEST_LEGACY_MCP_PROTOCOL_VERSION`
 *    rather than with what the client asked for means this endpoint does not list that revision.
 *    `2025-11-25` was such a revision from #3235 until #3243: the SDK spoke it, the list did not.
 */
export const MCP_PROTOCOL_VERSION = "2026-07-28";

/** Revisions with no handshake: version, identity and capabilities ride in every request's `_meta`. */
export const MODERN_MCP_PROTOCOL_VERSIONS: readonly string[] = ["2026-07-28"];

/** Revisions that open with `initialize`. Still answered, so a client that works today keeps working. */
export const LEGACY_MCP_PROTOCOL_VERSIONS: readonly string[] = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
];

/**
 * The newest revision that has an `initialize` handshake, and so the one a legacy client is answered
 * with when it asks for a revision this build does not know. **Never `MCP_PROTOCOL_VERSION`**:
 * telling a client mid-handshake to proceed in a revision that has no handshake would be an answer
 * it cannot act on.
 */
export const LATEST_LEGACY_MCP_PROTOCOL_VERSION = "2025-11-25";

/**
 * Every revision this server answers, newest first — what `server/discover` advertises and what a
 * refused request is told.
 *
 * `2025-03-26` is on the list for a second reason beyond politeness: the specification says that a
 * server receiving **no** `MCP-Protocol-Version` header may assume that revision, so it has to be
 * one this build accepts or every header-less request would be refused.
 */
export const SUPPORTED_MCP_PROTOCOL_VERSIONS: readonly string[] = [
  ...MODERN_MCP_PROTOCOL_VERSIONS,
  ...LEGACY_MCP_PROTOCOL_VERSIONS,
];

/**
 * The revision to assume when a client sends no `MCP-Protocol-Version` header. The specification
 * names this one for backwards compatibility; it is not a default we chose.
 */
export const ASSUMED_MCP_PROTOCOL_VERSION = "2025-03-26";

/** Whether this build speaks a revision. Used by the header check in front of the SDK. */
export function isSupportedProtocolVersion(value: unknown): value is string {
  return typeof value === "string" && SUPPORTED_MCP_PROTOCOL_VERSIONS.includes(value);
}

/** Whether a revision is one of the handshake-free ones. */
export function isModernProtocolVersion(value: unknown): value is string {
  return typeof value === "string" && MODERN_MCP_PROTOCOL_VERSIONS.includes(value);
}

/** The `_meta` keys a modern request carries. Spelled once, because a typo here refuses every call. */
export const MCP_META = {
  protocolVersion: "io.modelcontextprotocol/protocolVersion",
  clientCapabilities: "io.modelcontextprotocol/clientCapabilities",
  serverInfo: "io.modelcontextprotocol/serverInfo",
} as const;

/**
 * The caching hints 2026-07-28 requires on `server/discover` and `tools/list` — and on the resource
 * methods, where views are offered (#3237): a view is compiled in as the tool list is.
 *
 * **`private`, for the reason `/api/v1/openapi.json` requires a token** (`agent-api.md`, *The
 * document*): the tool list carries no collection data, but it is the list of things a valid token
 * could do, and `public` would let a shared cache hand it to a caller without one.
 *
 * **`ttlMs: 0`, because this build cannot know when the next one replaces it.** The list is compiled
 * in and changes only with a deploy, and a positive TTL would be a promise about a deploy nobody has
 * scheduled. Zero tells the client to fetch again when it needs the list, which costs one `POST`.
 */
export const MCP_CACHE_HINTS = { ttlMs: 0, cacheScope: "private" } as const;

/** The server's own identity in the handshake. */
export const MCP_SERVER_NAME = "stamporama";

/** How every tool answers, for both of the instructions below. */
const MCP_ANSWER_INSTRUCTIONS = [
  "A list result states the full `total` alongside its rows, so a trimmed page is visible as one; send the `nextCursor` back as `cursor` for the rest.",
  "",
  "A tool that fails answers with `isError` and one sentence saying what to do next, plus the accepted values where a value was rejected against a closed set. Read it rather than retrying the same call.",
] as const;

/**
 * What the agent is told once, at connect time, instead of on every turn.
 *
 * The binding constraint on this surface is the agent's context window (`agent-api.md`), and
 * `instructions` is the one field paid for exactly once per session — so the conventions that would
 * otherwise have to be repeated in every tool description go here. It is the same argument
 * `get_collection_vocabulary` is built on: fetch it once, hold it.
 */
export const MCP_INSTRUCTIONS = [
  "Every tool acts on one stamp collection, except one without a `collection` argument: that is about the installation itself. This connection reaches one collection, several, or all of the account's — `list_collections` says which. Every other tool takes an optional `collection`: its id or its name from that list. Leave it out when the connection reaches exactly one; when it reaches several, name it on every call. Ids and names mean something in their own collection only — never carry one into another.",
  "",
  "Call `get_collection_vocabulary` once for each collection you work in and keep the answer. Conditions, formats, areas, locations, catalogs and platforms are per-collection and id-keyed, and every tool that takes one also accepts the name from that answer.",
  "",
  ...MCP_ANSWER_INSTRUCTIONS,
].join("\n");

/**
 * The same for a connection that reaches no collection here (#3670), so that the agent can say why it
 * finds no stamps instead of looking for them.
 */
export const MCP_INSTRUCTIONS_WITHOUT_COLLECTION = [
  "This connection was given none of the collector's collections in this Stamporama, so it can read and change nothing in one. Its tools are about the collector's own feedback reports on the app, which belong to the account. For anything about stamps, ask the collector to give this connection a collection, in the account where they connected it.",
  "",
  ...MCP_ANSWER_INSTRUCTIONS,
].join("\n");

/** JSON-RPC 2.0 ids: a string, a number, or absent on a notification. */
export type JsonRpcId = string | number | null;

export interface JsonRpcErrorBody {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export interface JsonRpcResponse {
  readonly jsonrpc: "2.0";
  readonly id: JsonRpcId;
  readonly result?: unknown;
  readonly error?: JsonRpcErrorBody;
}

/**
 * The JSON-RPC error codes this server produces. Named rather than spelled inline, because two of
 * them are easy to confuse and the difference is what a client branches on.
 */
export const JSON_RPC = {
  parseError: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internalError: -32603,
  /** 2026-07-28: a mirrored header is missing or disagrees with the body. Always HTTP `400`. */
  headerMismatch: -32020,
  /** 2026-07-28: a revision this build does not speak. Always HTTP `400`, answered to every era. */
  unsupportedProtocolVersion: -32022,
} as const;

/**
 * What the transport should do with a message.
 *
 * A JSON-RPC **notification** carries no `id` and gets no reply at all — `accepted` is the
 * transport's cue to answer `202` with an empty body, which is what the specification asks for and
 * what `notifications/initialized` needs.
 *
 * `status` is the HTTP status, because 2026-07-28 names one for several refusals (`400` for a header
 * or `_meta` fault, `404` for an unknown method). Everything else stays `200`: the transport worked.
 * It is the SDK's status for whatever the SDK answered. `refusedRevision` is set only on the
 * unsupported-revision refusal, so the route can log it — that log line is the staleness alarm
 * (ADR-0090 §4).
 *
 * `viewUseWithoutExtension` is the second thing the route logs (#3237, ADR-0091): a request that did
 * **not** declare the MCP Apps extension read a view, or called a tool only views may call. It names
 * what was asked for. Nothing is refused because of it that would not be anyway — it is there
 * because a host that draws views without saying so is offered no view-only tool, and the pictures
 * in its views stay empty for a reason nobody could otherwise see.
 */
export type McpOutcome =
  | {
      readonly kind: "response";
      readonly status: number;
      readonly body: JsonRpcResponse;
      readonly refusedRevision?: string;
      readonly viewUseWithoutExtension?: string;
    }
  | { readonly kind: "accepted" };

/**
 * The request headers the protocol reads. The route copies them off the `Request`; a test writes
 * them by hand. `null` is an absent header.
 */
export interface McpRequestHeaders {
  readonly protocolVersion: string | null;
  readonly method: string | null;
  readonly name: string | null;
}

const NO_HEADERS: McpRequestHeaders = { protocolVersion: null, method: null, name: null };

/** One tool, as `tools/list` renders it. */
export interface McpTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations?: Record<string, unknown>;
  /** MCP Apps' `_meta.ui`, on a tool that has to do with a view (#3237). See `toolViewMeta`. */
  readonly _meta?: Record<string, unknown>;
}

export interface McpDispatchOptions {
  /** The registry. Passed in rather than imported — that is what keeps this module pure. */
  readonly operations: readonly Operation[];
  readonly appVersion: string;
  /** Whose account the call acts as, derived from the credential by `resolveMcpCaller`. */
  readonly ownerId: string;
  /**
   * The collections the credential reaches (#2728). Which one a call acts on is the caller's to say
   * — the `collection` argument — **only among these**: `resolveReachCollection` looks nowhere else,
   * so the authorization is still the credential's and never the argument's.
   *
   * **`null` is a connection that reaches none here and is let in for the account's own tools** (#3670),
   * which are then all of `operations`: there is no `list_collections`, and the instructions say why.
   */
  readonly reach: McpReach | null;
  /**
   * The scope check, supplied by the route as `assertAgentApiScope` bound to the caller.
   *
   * **It is the same function the REST dispatcher calls and there is no second check here.** The
   * scope came off the token, `writes` is the operation's own declaration, and #707 put the meeting
   * point in `route-auth.ts` beside the collection pinning. A wrapper that re-derived either half
   * would be a second thing to keep right.
   */
  readonly assertScope: (operation: ScopedOperation) => void;
  /** Told of each tool that did its work: the operation, the collection it acted on, its answer and what it was
   *  called with. Counts the use of features (#3685); it must not throw. */
  readonly onDone?: (operation: Operation, collectionId: string, result: unknown, params: ParsedParams) => void;
  /** Told once of each `tools/call` that has ended, however it did: refused ones, failed ones and those of a tool that
   *  is not there among them (#3695). A request that never got as far is not one. It must not throw. */
  readonly onToolCall?: (call: EndedCall) => void;
  /**
   * The views this endpoint offers as `ui://` resources (#3237, ADR-0091). Passed in, as the
   * operations are, so the built documents stay out of this module and a test can serve its own.
   *
   * **Left out or empty, nothing about resources is declared or answered**: no `resources`
   * capability, and `resources/list` is an unknown method.
   */
  readonly views?: readonly McpView[];
}

// ── Which collection a call acts on (#2728) ──────────────────────────────────
//
// Until #2728 a credential reached exactly one collection and no tool took one: an Assistant token
// is pinned (#253), and a connected app's grant named one. A grant may now be for several
// collections or for all of the account's, so the collection is the one thing about a call the
// credential no longer settles alone. **It is chosen among the credential's own and nowhere else** —
// the rule `agent-api.md` § *Authentication* states is narrowed, not dropped.
//
// It is an argument of the *wrapper*, not a parameter of any operation: `OPERATIONS` is also the
// contract of `/api/v1`, where a token still means one collection and an id in a call could only be
// right or wrong. So `collection` is added to each tool here, taken out again before the shared
// parser sees the arguments, and never reaches a handler except as `context.collectionId`.

// The reach itself — `McpReach`, `McpCollection`, `pinnedReach` — is declared in `mcp-reach.ts` and
// re-exported here. `route-auth.ts` builds one for every credential and is imported by every API
// route, and since #3235 this module loads the MCP SDK; importing the three from here would make
// every route pay for a library only `/api/mcp` uses.
export { LIST_COLLECTIONS_TOOL, pinnedReach, type McpCollection, type McpReach } from "./mcp-reach";

/** The name of the argument every collection tool gains. `LIST_COLLECTIONS_TOOL` lists the choices. */
export const COLLECTION_ARGUMENT = "collection";

const COLLECTION_ARGUMENT_SCHEMA = {
  type: "string",
  description:
    "The collection to act on: its id or name from `list_collections`. Omit it when this connection reaches exactly one collection.",
} as const;

/** What a connection without a collection reaches, should a collection tool ever be handed to it. */
const NO_REACH: McpReach = { all: false, collections: [] };

function collectionNames(reach: McpReach): string[] {
  return reach.collections.map((collection) => collection.name);
}

/**
 * The collection a call acts on, or an `ApiError` an agent can correct itself from.
 *
 * Absent, it is the one collection the credential reaches — which is every call an Assistant token
 * or a single-collection connection ever made, unchanged. With several reachable it must be named,
 * and the refusal lists the names. A value is matched as an id, then as a slug, then as a name
 * without regard to case; a name two collections share is refused with their ids, as a vocabulary
 * name is (#708). **Nothing outside `reach` can be matched**, whatever is sent.
 */
export function resolveReachCollection(reach: McpReach, value: unknown): McpCollection {
  const { collections } = reach;
  if (collections.length === 0) {
    throw forbidden(
      reach.all
        ? "This account has no collection yet, so there is nothing for this tool to act on. Ask the collector to create one in Stamporama."
        : "This connection no longer reaches any collection. Ask the collector to give it one in Settings → Assistant & API."
    );
  }
  if (value === undefined || value === null || value === "") {
    if (collections.length === 1) return collections[0];
    throw invalidRequest(
      `This connection reaches ${collections.length} collections, so say which one this call is for: send "${COLLECTION_ARGUMENT}" with one of the accepted names, or an id from \`${LIST_COLLECTIONS_TOOL}\`.`,
      collectionNames(reach)
    );
  }
  if (typeof value !== "string") {
    throw invalidRequest(
      `"${COLLECTION_ARGUMENT}" must be a string: a collection's id or name from \`${LIST_COLLECTIONS_TOOL}\`.`,
      collectionNames(reach)
    );
  }
  const wanted = value.trim();
  const exact =
    collections.find((collection) => collection.id === wanted) ??
    collections.find((collection) => collection.slug === wanted);
  if (exact) return exact;
  const named = collections.filter(
    (collection) => collection.name.trim().toLowerCase() === wanted.toLowerCase()
  );
  if (named.length === 1) return named[0];
  if (named.length > 1) {
    throw invalidRequest(
      `"${wanted}" is the name of ${named.length} collections this connection reaches, so the name is not enough. Send one of these ids as "${COLLECTION_ARGUMENT}"; \`${LIST_COLLECTIONS_TOOL}\` says which is which.`,
      named.map((collection) => collection.id)
    );
  }
  throw invalidRequest(
    `"${wanted}" is not a collection this connection reaches. Send one of the accepted names, or an id from \`${LIST_COLLECTIONS_TOOL}\`, as "${COLLECTION_ARGUMENT}".`,
    collectionNames(reach)
  );
}

/**
 * `list_collections` — the one tool that is not generated from an operation, and why.
 *
 * It answers a question about the **connection**: which collections this credential reaches. On
 * `/api/v1` that question has no content — a token is one collection — so it is not an operation and
 * has no REST path; it exists where the choice exists. Everything else in `tools/list` is still
 * generated, and `buildToolList` still is exactly the registry.
 */
export const listCollectionsTool: McpTool = {
  name: LIST_COLLECTIONS_TOOL,
  description:
    "Lists the stamp collections this connection reaches — what a tool's `collection` argument may name.\n\n`access` is `all` when the connection covers every collection of the account, including ones created later, and `selected` when the collector chose specific ones. Each collection has an `id` and a `name`; either can be sent as `collection`. When there is exactly one, `collection` may be left out of every call.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
};

/** What `list_collections` answers. */
export function listCollectionsResult(reach: McpReach): Record<string, unknown> {
  return {
    access: reach.all ? "all" : "selected",
    total: reach.collections.length,
    collections: reach.collections.map(({ id, name }) => ({ id, name })),
  };
}

/**
 * Whether a message calls a tool that is not one of these. The route asks it for a connection that
 * reaches no collection here (#3670), and refuses such a call as it refuses a token that is no good.
 */
export function callsToolOutside(operations: readonly Operation[], message: unknown): boolean {
  if (!isRecord(message) || message.method !== "tools/call") return false;
  const name = isRecord(message.params) ? message.params.name : undefined;
  return !operations.some((operation) => operation.name === name);
}

/** Every parameter a tool accepts: the operation's own, plus the shared window on a list. */
function toolParameters(operation: Operation): readonly ParameterSpec[] {
  return operation.result.kind === "list"
    ? [...operation.parameters, ...listParameters(operation.result.maxLimit)]
    : operation.parameters;
}

/**
 * One tool from one operation — the whole of the generation, and the property to preserve.
 *
 * **MCP takes a single `arguments` object**, so an operation's path, query and body parameters are
 * flattened into one schema. Nothing is lost: `callOperationTool` puts each value back where its
 * declaration says it came from before the shared parser sees it, so the parsing, the coercion and
 * every rejection message are the REST surface's, not a second implementation of them.
 *
 * `additionalProperties: false` is honest rather than decorative: an undeclared argument really is
 * refused, for the reason #706 gives about an undeclared query parameter — an agent that guessed a
 * name and was silently ignored receives a plausible answer to a question it did not ask.
 */
export function operationTool(operation: Operation): McpTool {
  const specs = toolParameters(operation);
  const properties: Record<string, unknown> = {};
  for (const spec of specs) {
    properties[spec.name] = { ...parameterSchema(spec), description: spec.description };
  }
  // Last, so a tool reads as its own parameters first; absent from an instance tool, which acts on
  // no collection (#2728).
  if (!operation.instance) properties[COLLECTION_ARGUMENT] = COLLECTION_ARGUMENT_SCHEMA;
  const required = specs
    .filter((spec) => spec.required || spec.in === "path")
    .map((spec) => spec.name);

  const description =
    operation.result.kind === "list"
      ? `${operation.description}\n\n${operation.result.description} The response states the full \`total\`, so a trimmed page is visible as one; follow \`nextCursor\` for the rest.`
      : `${operation.description}\n\n${operation.result.description}`;

  return {
    name: operation.name,
    description,
    inputSchema: {
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {}),
      additionalProperties: false,
    },
    // A hint rather than a permission: what a token may do is `scope`, checked in one place
    // (#707). This tells a client which tools are safe to offer without confirmation.
    annotations: { readOnlyHint: !operation.writes },
    ...(operation.view !== undefined ? { _meta: toolViewMeta(operation.view) } : {}),
  };
}

/**
 * A tool's `_meta` for MCP Apps, from the operation's `view` declaration (#3237).
 *
 * `ui.resourceUri` is the view a host draws the result in and `ui.visibility` who may call the tool,
 * both in the extension's own words. **The flat `ui/resourceUri` key is written beside the nested
 * one**: it is the spelling the extension started with, hosts that predate the nested form read only
 * it, and the extension's own `registerAppTool` still writes both. A unit test compares this with
 * what that helper writes, so a bump of the library that changes the metadata fails there.
 *
 * It is on the tool for every client and in both eras. A host that does not know the extension
 * ignores a `_meta` key it does not read, which is what `_meta` is for.
 */
export function toolViewMeta(view: OperationView): Record<string, unknown> {
  const ui = {
    ...(view.resourceUri !== undefined ? { resourceUri: view.resourceUri } : {}),
    ...(view.visibility !== undefined ? { visibility: [...view.visibility] } : {}),
  };
  return view.resourceUri !== undefined ? { ui, [RESOURCE_URI_META_KEY]: view.resourceUri } : { ui };
}

/**
 * Whether a request declares the MCP Apps extension: its client capabilities list the extension
 * with the view MIME type among those it draws (#3237).
 *
 * **Read from the request itself, so only a 2026-07-28 request can declare it.** That revision
 * carries the client's capabilities in every request's `_meta`. The older ones state them once, in
 * `initialize`, and this endpoint keeps nothing between two requests (ADR-0090) — so a `tools/list`
 * of the handshake era arrives saying nothing, and is offered no view-only tool. Claude's own
 * client speaks 2026-07-28 to this endpoint (#1222); ADR-0091 has what it would take to serve an
 * older host and why that is not built.
 */
export function declaresViewSupport(message: unknown): boolean {
  if (!isRecord(message) || !isRecord(message.params)) return false;
  const meta = message.params._meta;
  if (!isRecord(meta)) return false;
  const capabilities = meta[MCP_META.clientCapabilities];
  if (!isRecord(capabilities)) return false;
  const declared: unknown = getUiCapability(capabilities)?.mimeTypes;
  return Array.isArray(declared) && declared.includes(RESOURCE_MIME_TYPE);
}

/** The operations a request is offered: all of them, or all but the view-only ones (#3237). */
export function operationsOffered(
  operations: readonly Operation[],
  viewSupport: boolean
): readonly Operation[] {
  return viewSupport ? operations : operations.filter((operation) => !isViewOnly(operation));
}

/**
 * The tool list, generated from the operation list and from nothing else.
 *
 * `validateOperations` runs here for the same reason `buildOpenApiDocument` runs it: a malformed
 * registry entry should fail the first `tools/list` rather than produce a tool that describes
 * itself wrongly. It is the same validator, so the two wrappers cannot come to disagree about what
 * a publishable entry is.
 */
export function buildToolList(operations: readonly Operation[]): readonly McpTool[] {
  validateOperations(operations);
  // The two names the wrapper adds of its own (#2728). An operation that took either would be
  // shadowed without a word, so it fails here, at the first `tools/list`, as a malformed entry does.
  for (const operation of operations) {
    if (operation.name === LIST_COLLECTIONS_TOOL) {
      throw new Error(`An operation is named "${LIST_COLLECTIONS_TOOL}", which the MCP wrapper serves itself.`);
    }
    if (!operation.instance && toolParameters(operation).some((spec) => spec.name === COLLECTION_ARGUMENT)) {
      throw new Error(
        `Operation "${operation.name}" declares a parameter named "${COLLECTION_ARGUMENT}", which the MCP wrapper adds to every collection tool.`
      );
    }
  }
  return operations.map(operationTool);
}

/** What `tools/list` answers: the generated tools, and `list_collections` after them. */
export function buildCallerToolList(operations: readonly Operation[]): readonly McpTool[] {
  return [...buildToolList(operations), listCollectionsTool];
}

/**
 * Split one MCP `arguments` object back into the request shapes the declarations describe, so that
 * `parseParameters` — the REST surface's own parser — does the rest.
 *
 * **Unknown keys go into the query bucket on purpose.** That is what makes them refused with the
 * accepted names beside them, by the rejection #706 already wrote, instead of being dropped here
 * with a second sentence saying the same thing.
 *
 * A body parameter keeps its JSON type, because a body is JSON. A path or query value is rendered
 * as text, because that is what a URL can carry — and the parser coerces `"25"` and `25` alike, so
 * an agent that sent a real number is not punished for it.
 */
function splitArguments(
  specs: readonly ParameterSpec[],
  args: Record<string, unknown>
): { path: Record<string, string>; query: URLSearchParams; body: Record<string, unknown> } {
  const byName = new Map(specs.map((spec) => [spec.name, spec]));
  const path: Record<string, string> = {};
  const query = new URLSearchParams();
  const body: Record<string, unknown> = {};

  for (const [name, value] of Object.entries(args)) {
    if (value === undefined || value === null) continue;
    const spec = byName.get(name);
    if (spec?.in === "body") {
      body[name] = value;
      continue;
    }
    if (spec?.in === "path") {
      path[name] = String(value);
      continue;
    }
    // Declared query parameters and everything undeclared. An array is spelled the way a query
    // string spells one — repeated — which is one of the two forms `params.ts` already reads.
    if (Array.isArray(value)) {
      for (const item of value) query.append(name, String(item));
    } else {
      query.append(name, String(value));
    }
  }

  return { path, query, body };
}

/**
 * A tool result carrying the answer. Text, because the registry declares no output schema.
 *
 * **A tool with a view answers `structuredContent` as well** (#3237): the data its view draws, which
 * a host hands to the view and keeps out of the model's context. The text stays, for the model and
 * for a host that draws nothing. A `ViewAnswer` says both halves itself; a plain object answered by
 * a tool that declares a view is its own structured content — re-read from the text, so the two
 * cannot differ by something `JSON.stringify` drops or rewrites. Anything else has no structured
 * form: MCP requires an object there, and a bare list or a string is not one.
 */
function toolResult(value: unknown, operation?: Operation): Record<string, unknown> {
  if (value instanceof ViewAnswer) {
    return {
      content: [{ type: "text", text: value.text }],
      structuredContent: JSON.parse(JSON.stringify(value.data)) as Record<string, unknown>,
    };
  }
  if (value instanceof ImageAnswer) {
    return {
      content: [
        { type: "text", text: JSON.stringify(value.caption) },
        ...value.pictures.flatMap((picture) => [
          ...(picture.label ? [{ type: "text", text: picture.label }] : []),
          { type: "image", data: picture.data, mimeType: picture.mimeType },
        ]),
      ],
    };
  }
  const text = JSON.stringify(value);
  if (operation?.view !== undefined) {
    const structured: unknown = text === undefined ? undefined : JSON.parse(text);
    if (isRecord(structured)) return { content: [{ type: "text", text }], structuredContent: structured };
  }
  return { content: [{ type: "text", text }] };
}

/**
 * A tool result carrying a refusal the agent can act on: the sentence, and the #706 body beside it
 * so a client that wants to branch on the code has it without parsing English.
 */
function toolError(body: unknown, message: string): Record<string, unknown> {
  return {
    isError: true,
    content: [{ type: "text", text: `${message}\n\n${JSON.stringify(body)}` }],
  };
}

/**
 * Run one tool. The ordering is the REST dispatcher's, and for its reasons: the scope check comes
 * **after** the operation is resolved, because the answer depends on which one was picked, and
 * **before** any parameter is parsed, because there is no point validating inputs for a call that
 * will not be made (#707).
 *
 * **It throws a `ProtocolError` for what is the client's fault and not the agent's** — an unknown
 * tool, a call with no name — which the SDK answers as a JSON-RPC error with the code and `data`
 * given here. Anything else it throws is a defect, and `guarded` keeps it out of the answer.
 *
 * `onRefused` hears the code of a tool error, which the answer holds only as text.
 */
export async function callOperationTool(
  options: McpDispatchOptions,
  toolName: unknown,
  rawArguments: unknown,
  onRefused?: (code: ApiErrorCode) => void
): Promise<Record<string, unknown>> {
  if (typeof toolName !== "string" || toolName.length === 0) {
    throw new ProtocolError(
      JSON_RPC.invalidParams,
      'A tools/call needs a "name". Send the name of a tool from tools/list.'
    );
  }
  const { reach } = options;
  const isListCollections = reach !== null && toolName === LIST_COLLECTIONS_TOOL;
  const operation = options.operations.find((candidate) => candidate.name === toolName);
  if (!operation && !isListCollections) {
    throw new ProtocolError(
      JSON_RPC.invalidParams,
      `This instance has no tool named "${toolName}". Call tools/list for the tools it offers.`,
      { accepted: [...options.operations.map(({ name }) => name), ...(reach ? [LIST_COLLECTIONS_TOOL] : [])] }
    );
  }
  if (rawArguments !== undefined && (typeof rawArguments !== "object" || Array.isArray(rawArguments))) {
    throw new ProtocolError(
      JSON_RPC.invalidParams,
      'The "arguments" of a tools/call must be a JSON object of named values.'
    );
  }
  if (!operation) {
    // Reads nothing but the credential's own reach, so there is no scope to refuse it on and no
    // parameter to parse — an argument sent to it is ignored rather than argued with.
    return toolResult(listCollectionsResult(reach ?? NO_REACH));
  }

  try {
    options.assertScope(operation);
    const specs = toolParameters(operation);
    // The wrapper's own argument comes out before the operation's are parsed (#2728). An instance
    // tool has none: sent to one, `collection` stays among the arguments and is refused as any
    // undeclared name is.
    const sent = (rawArguments ?? {}) as Record<string, unknown>;
    const { [COLLECTION_ARGUMENT]: collection, ...own } = sent;
    const context: OperationContext = {
      ownerId: options.ownerId,
      collectionId: operation.instance ? "" : resolveReachCollection(reach ?? NO_REACH, collection).id,
    };
    const raw = splitArguments(specs, operation.instance ? sent : own);
    const params = parseParameters(specs, {
      path: raw.path,
      query: raw.query,
      body: operation.method === "GET" ? undefined : raw.body,
    });
    const result = await operation.handler(context, params);
    options.onDone?.(operation, context.collectionId, result, params);
    return toolResult(result, operation);
  } catch (error) {
    if (!isApiError(error)) throw error;
    onRefused?.(error.code);
    return toolError(error.toBody(), error.message);
  }
}

function refuse(
  status: number,
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown
): McpOutcome {
  return { kind: "response", status, body: jsonRpcErrorResponse(id, code, message, data) };
}

export function jsonRpcErrorResponse(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown
): JsonRpcResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: data === undefined ? { code, message } : { code, message, data },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readId(message: Record<string, unknown>): JsonRpcId | undefined {
  const id = message.id;
  if (typeof id === "string" || typeof id === "number") return id;
  if (id === null) return null;
  return undefined;
}

/**
 * The id of a message that has already been parsed as JSON, for a caller that needs to answer one
 * it could not dispatch — the route rendering an unexpected throw as an internal error.
 *
 * `null` for anything without a usable id, which is what JSON-RPC asks a server to answer with when
 * it cannot tell which request failed.
 */
export function readRequestId(message: unknown): JsonRpcId {
  return (isRecord(message) ? readId(message) : undefined) ?? null;
}

// ── The protocol itself: the official SDK, behind one function (#3235, ADR-0090) ──────────────
//
// Until #3235 everything below this line was written by hand — the dispatch, the handshake, the
// `_meta` and mirrored-header checks, `server/discover` (ADR-0051). It is now
// `@modelcontextprotocol/server`, and what is left here is the adapter between the SDK and this
// endpoint's two fixed points: the route, which has already limited, authenticated and parsed the
// request, and the operation registry, which is the only source of tools.
//
// **`handleMcpMessage` is still the seam: a function from one parsed message to one outcome.** The
// route calls it exactly as before, and so does `tests/unit/agent-api-mcp.test.ts`, which is how the
// migration was checked — the suite that held the hand-written protocol holds the SDK-backed one.
//
// **What is still decided here rather than by the SDK, and why** (ADR-0090 has each at length):
//
// 1. *A revision this build does not answer* is refused before the SDK sees the request, so the
//    refusal names this build's own list and the route can log it. The SDK answers the same
//    situation differently per era and names only its own modern revisions.
// 2. *A batch* is refused. The SDK serves one to a legacy revision that had batching; this endpoint
//    never has, and nothing a client could do with one is worth a second code path.
// 3. *Something that is not a message* keeps its own sentence.
// 4. *`subscriptions/listen`* is refused as an unknown method. The SDK would open an event stream
//    for it, and this endpoint has nothing to send on one: the tool list changes with a deploy.
// 5. *What the hand-written dispatch never read* is filled in or dropped rather than refused: an
//    `initialize` without `capabilities` or `clientInfo`, a `tools/call` whose `arguments` is `null`.
//    A client that connects and calls today still does.
// 6. *A defect in a handler* is never relayed. The SDK would answer with the error's own message.
// 7. *An unknown method* is named in the refusal, with what the server does offer.
// 8. *Which tools a request is offered* (#3237): the view-only ones go only to a request that
//    declares the MCP Apps extension, decided before the SDK builds anything from the list.

/** Says nothing: every refusal the SDK reports is a client's fault, and a defect is rethrown below. */
const SILENT_SDK_LOGGER: SdkLogger = { debug() {}, warn() {} };

/** The 2026-07-28 method that opens a server-to-client event stream. See 4 above. */
const SUBSCRIPTIONS_LISTEN_METHOD = "subscriptions/listen";

/**
 * The address on the request handed to the SDK. It is never fetched and never echoed: the SDK reads
 * a `Request` for its method and headers, and the real one has already been consumed by the route.
 */
const SDK_REQUEST_URL = "http://localhost/api/mcp";

/** What stands in for a `clientInfo` a legacy client did not send. Never shown to anyone. */
const UNNAMED_CLIENT = { name: "unnamed-client", version: "0" } as const;

/**
 * One server for one request, as the SDK's stateless serving wants it: the tools of this caller's
 * registry, and nothing registered beside them.
 *
 * **The two handlers are set on the low-level server on purpose.** `McpServer.registerTool` wants a
 * schema object per tool and validates the arguments itself; the tools here are generated from
 * `OPERATIONS` as JSON Schema and their arguments are validated by `parseParameters`, the REST
 * surface's own parser, whose refusals carry #706's accepted values. Registering each tool a second
 * way would make two validators that have to agree. It is still an `McpServer` rather than a bare
 * `Server`, because the pieces that sit beside tools are registered on it: the views, below.
 *
 * `defects` collects whatever a handler threw that was not meant for the client — see `guarded`.
 */
function buildServer(options: McpDispatchOptions, defects: unknown[]): McpServer {
  const views = options.views ?? [];
  const product = new McpServer(
    { name: MCP_SERVER_NAME, version: options.appVersion },
    {
      // `listChanged: false` is the honest declaration: the tool list is generated from a registry
      // compiled into the build, so it cannot change while a session is open. The views are compiled
      // in the same way — and with none there is no `resources` capability to declare at all.
      capabilities: {
        tools: { listChanged: false },
        ...(views.length > 0 ? { resources: { listChanged: false } } : {}),
      },
      instructions: options.reach ? MCP_INSTRUCTIONS : MCP_INSTRUCTIONS_WITHOUT_COLLECTION,
      supportedProtocolVersions: [...SUPPORTED_MCP_PROTOCOL_VERSIONS],
      cacheHints: {
        "server/discover": MCP_CACHE_HINTS,
        "tools/list": MCP_CACHE_HINTS,
        ...(views.length > 0
          ? {
              "resources/list": MCP_CACHE_HINTS,
              "resources/templates/list": MCP_CACHE_HINTS,
              "resources/read": MCP_CACHE_HINTS,
            }
          : {}),
      },
      logger: SILENT_SDK_LOGGER,
    }
  );
  // **The views, as `ui://` resources** (#3237). Each is one whole HTML document, so there is no
  // paging and nothing to subscribe to. What the view asks of the host's sandbox goes on the listing
  // and on the content, which is where a host reads it first. The SDK answers `resources/list`,
  // `resources/read` and an empty `resources/templates/list`; an address that is not in the list is
  // its *resource not found*.
  for (const view of views) {
    const meta = view.sandbox !== undefined ? { _meta: { ui: view.sandbox } } : {};
    registerAppResource(product, view.name, view.uri, { description: view.description, ...meta }, () => ({
      contents: [{ uri: view.uri, mimeType: RESOURCE_MIME_TYPE, text: view.html, ...meta }],
    }));
  }
  // Every tool, in one page. The registry is a compiled-in array of a size a person maintains, so
  // paging it would be machinery with nothing behind it — and a client that receives no
  // `nextCursor` knows it has the whole list.
  product.server.setRequestHandler("tools/list", () =>
    guarded(defects, () => ({
      tools: (options.reach ? buildCallerToolList : buildToolList)(
        options.operations
      ) as unknown as ListToolsResult["tools"],
    }))
  );
  let refusal: CallEnd | undefined;
  product.server.setRequestHandler("tools/call", (request) =>
    guarded(
      defects,
      async () =>
        (await callOperationTool(
          options,
          request.params.name,
          request.params.arguments,
          (code) => (refusal = endOfError(code))
        )) as CallToolResult
    )
  );
  if (options.onToolCall) tellOfToolCalls(product, options, options.onToolCall, () => refusal);
  return product;
}

/**
 * Tells of each call of a tool as it ends (#3695), **from around the SDK's own handling of it**: the SDK refuses a
 * call without a name, or with `arguments` that are no object, before the handler above runs.
 */
function tellOfToolCalls(
  product: McpServer,
  options: McpDispatchOptions,
  tell: (call: EndedCall) => void,
  refusal: () => CallEnd | undefined
): void {
  product.server.use("tools/call", async (request, ctx, next) => {
    const startedAt = performance.now();
    const tool = offeredTool(options, isRecord(request.params) ? request.params.name : undefined);
    const ended = (end: CallEnd) =>
      tell({
        tool,
        end: tool === null ? { outcome: "refused", reason: "unknown-tool" } : end,
        seconds: (performance.now() - startedAt) / 1000,
      });
    try {
      const result = await next(request, ctx);
      ended(refusal() ?? { outcome: "ok" });
      return result;
    } catch (error) {
      ended(error instanceof ProtocolError && error.code === JSON_RPC.invalidParams ? INVALID_INPUT : { outcome: "failed" });
      throw error;
    }
  });
}

/** The name of the tool a call asks for, from the list this caller is offered, or `null` when it is not in it. */
function offeredTool({ operations, reach }: McpDispatchOptions, name: unknown): string | null {
  if (reach !== null && name === LIST_COLLECTIONS_TOOL) return LIST_COLLECTIONS_TOOL;
  return operations.find((operation) => operation.name === name)?.name ?? null;
}

/**
 * Run a handler so that **a defect never reaches the client as text**.
 *
 * The SDK answers a handler's throw with the error's own message, which is right for a
 * `ProtocolError` — an unknown tool, with the names that do exist — and wrong for everything else:
 * an internal message is written for a maintainer reading a log (#706). So anything that is not a
 * `ProtocolError` is kept aside and replaced with a bare internal error, and `handleMcpMessage`
 * rethrows what was kept once the exchange is over. The route then logs it and answers with its own
 * sentence, exactly as it did when this dispatch was hand-written.
 */
async function guarded<T>(defects: unknown[], run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ProtocolError) throw error;
    defects.push(error);
    throw new ProtocolError(JSON_RPC.internalError, "Internal error");
  }
}

/**
 * The request the SDK reads: the three headers the protocol mirrors, and the two a JSON client
 * sends. It carries no body — both entries are handed the parsed message instead.
 *
 * `Content-Type` and `Accept` are written here rather than copied, because the SDK refuses a request
 * without them (`415`, `406`) and this endpoint never has: the body has been parsed as JSON by the
 * time this runs, and the answer is JSON whatever the client said it accepts.
 */
function sdkRequest(headers: McpRequestHeaders): Request {
  const sent = new Headers({
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  });
  if (headers.protocolVersion !== null) sent.set("mcp-protocol-version", headers.protocolVersion);
  if (headers.method !== null) sent.set("mcp-method", headers.method);
  if (headers.name !== null) sent.set("mcp-name", headers.name);
  return new Request(SDK_REQUEST_URL, { method: "POST", headers: sent });
}

/** An SDK answer with its body read, so the server behind it can be closed before it is used. */
interface SdkAnswer {
  readonly status: number;
  readonly text: string;
}

async function readAnswer(response: Response): Promise<SdkAnswer> {
  const type = response.headers.get("content-type") ?? "";
  if (response.body !== null && !type.includes("application/json")) {
    // Both entries are told to answer in JSON, so this is the SDK doing something this adapter was
    // not written for — an event stream, most likely. Reading it could wait for ever.
    await response.body.cancel().catch(() => {});
    throw new Error(`The MCP SDK answered with "${type}" where one JSON message was expected.`);
  }
  return { status: response.status, text: await response.text() };
}

/**
 * A legacy request (2025-11-25 and older): a fresh server on the SDK's web-standard Streamable HTTP
 * transport, stateless and answering JSON.
 *
 * **Wired by hand rather than through `createMcpHandler`'s own legacy fallback**, which builds the
 * same transport without `enableJsonResponse` and so answers every request as an event stream. This
 * endpoint has always answered one JSON message, and the SDK's own advice for serving the older
 * revisions differently is this: route on `isLegacyRequest` in front of a strict modern handler.
 */
async function serveLegacy(
  request: Request,
  message: Record<string, unknown>,
  options: McpDispatchOptions,
  defects: unknown[],
  reported: unknown[]
): Promise<SdkAnswer> {
  const product = buildServer(options, defects);
  product.server.onerror = (error) => reported.push(error);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await product.connect(transport);
  try {
    return await readAnswer(await transport.handleRequest(request, { parsedBody: message }));
  } finally {
    await transport.close().catch(() => {});
    await product.close().catch(() => {});
  }
}

/**
 * A modern request (2026-07-28): the SDK's own stateless handler, which checks the `_meta` envelope
 * and the mirrored headers, answers `server/discover`, and marks every result `complete`.
 *
 * `legacy: "reject"` because the legacy leg is above, and `responseMode: "json"` because this
 * endpoint answers one JSON message. A handler is made per request for the same reason a server is:
 * what it serves depends on the caller, and it holds nothing worth keeping between two of them.
 */
async function serveModern(
  request: Request,
  message: Record<string, unknown>,
  options: McpDispatchOptions,
  defects: unknown[],
  reported: unknown[]
): Promise<SdkAnswer> {
  const handler = createMcpHandler(() => buildServer(options, defects), {
    legacy: "reject",
    responseMode: "json",
    logger: SILENT_SDK_LOGGER,
    onerror: (error) => reported.push(error),
  });
  try {
    return await readAnswer(await handler.fetch(request, { parsedBody: message }));
  } finally {
    await handler.close();
  }
}

/**
 * A message as the SDK will accept it, where the hand-written dispatch accepted it as it came.
 *
 * **A legacy `initialize`.** The old handshake read `protocolVersion` and nothing else, so a client
 * that leaves out `capabilities` or `clientInfo` — or the revision itself — has always been
 * answered. The SDK refuses all three as an internal error carrying a validation dump, which reads
 * as a broken server. Nothing filled in here is stored or acted on: the endpoint is stateless and
 * asks a client for nothing, so what a client says it can do changes no answer.
 *
 * **A `tools/call` with `arguments: null`.** The specification makes `arguments` optional and some
 * clients send `null` for a tool that takes none. It has always meant *no arguments* here.
 *
 * Everything else is the SDK's to judge, and a message it refuses is refused.
 */
function tolerated(message: Record<string, unknown>, legacy: boolean): Record<string, unknown> {
  const params = isRecord(message.params) ? message.params : {};
  if (message.method === "tools/call" && params.arguments === null) {
    const kept = { ...params };
    delete kept.arguments;
    return { ...message, params: kept };
  }
  if (!legacy || message.method !== "initialize") return message;
  const clientInfo = params.clientInfo;
  return {
    ...message,
    params: {
      ...params,
      protocolVersion:
        typeof params.protocolVersion === "string"
          ? params.protocolVersion
          : LATEST_LEGACY_MCP_PROTOCOL_VERSION,
      capabilities: isRecord(params.capabilities) ? params.capabilities : {},
      clientInfo:
        isRecord(clientInfo) &&
        typeof clientInfo.name === "string" &&
        typeof clientInfo.version === "string"
          ? clientInfo
          : UNNAMED_CLIENT,
    },
  };
}

/**
 * The sentence an unknown method is refused with. The SDK says *Method not found* and no more; this
 * names the method and what there is instead, which is what a person reading a client's log needs.
 * `revision` is the modern revision the request was served under, or `null` for a legacy one.
 */
function unknownMethodMessage(method: string, revision: string | null, views: boolean): string {
  if (views) {
    return revision === null
      ? `This server does not implement "${method}". It offers tools and the views that go with them: initialize, tools/list, tools/call, resources/list, resources/read and ping.`
      : `This server does not implement "${method}" in MCP revision ${revision}. It offers server/discover, tools/list, tools/call, resources/list and resources/read.`;
  }
  return revision === null
    ? `This server does not implement "${method}". It offers tools only: initialize, tools/list, tools/call and ping.`
    : `This server does not implement "${method}" in MCP revision ${revision}. It offers server/discover, tools/list and tools/call.`;
}

/**
 * What a request that did not declare the MCP Apps extension asked of a view, if it asked anything
 * (#3237): the address of a view it read, or the name of a view-only tool it called. See
 * `McpOutcome.viewUseWithoutExtension`.
 */
function viewUseOf(message: Record<string, unknown>, options: McpDispatchOptions): string | undefined {
  const params = isRecord(message.params) ? message.params : {};
  if (message.method === "resources/read" && typeof params.uri === "string") {
    const uri = params.uri;
    return (options.views ?? []).some((view) => view.uri === uri) ? uri : undefined;
  }
  if (message.method === "tools/call" && typeof params.name === "string") {
    const name = params.name;
    return options.operations.some((operation) => operation.name === name && isViewOnly(operation))
      ? name
      : undefined;
  }
  return undefined;
}

/** The SDK's answer as a JSON-RPC response, or `null` when it is not one. */
function readJsonRpcResponse(text: string): JsonRpcResponse | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.jsonrpc !== "2.0") return null;
  if (!("result" in parsed) && !isRecord(parsed.error)) return null;
  return parsed as unknown as JsonRpcResponse;
}

/**
 * Handle one JSON-RPC message, in whichever era it arrived in.
 *
 * **Batching is not supported, and that is the current specification rather than a shortcut**: the
 * 2025-06-18 revision removed JSON-RPC batching from MCP, and 2026-07-28 keeps the body of a POST to
 * a single message. An array arrives with a sentence saying so, rather than being half-handled.
 *
 * `headers` defaults to none, which is a legacy client that sent no `MCP-Protocol-Version` — the
 * shape every call made before #1222 had.
 *
 * **It throws only for a defect**: a handler's own failure, rethrown as it was thrown, or an answer
 * from the SDK that is not one JSON-RPC message. The route logs either and answers without relaying.
 */
export async function handleMcpMessage(
  message: unknown,
  options: McpDispatchOptions,
  headers: McpRequestHeaders = NO_HEADERS
): Promise<McpOutcome> {
  const declared = headers.protocolVersion;
  if (declared !== null && !isSupportedProtocolVersion(declared)) {
    // **The specification requires this `400`, and it is also this build's staleness alarm**
    // (ADR-0090 §4). 2026-07-28 fixes the code and the shape of `data`, and a dual-era client
    // reads exactly that to tell a modern server that wants another revision from a legacy one —
    // so every era is answered with it, which the legacy revisions (a `400`, code unspecified) allow.
    return {
      kind: "response",
      status: 400,
      body: jsonRpcErrorResponse(
        readRequestId(message),
        JSON_RPC.unsupportedProtocolVersion,
        `This instance does not speak MCP revision ${declared}; it speaks ${SUPPORTED_MCP_PROTOCOL_VERSIONS.join(", ")}.`,
        { supported: [...SUPPORTED_MCP_PROTOCOL_VERSIONS], requested: declared }
      ),
      refusedRevision: declared,
    };
  }

  if (Array.isArray(message)) {
    return refuse(
      200,
      null,
      JSON_RPC.invalidRequest,
      "This server does not accept batched JSON-RPC. Send one message per request."
    );
  }
  if (!isRecord(message) || typeof message.method !== "string") {
    return refuse(
      200,
      null,
      JSON_RPC.invalidRequest,
      'Send one JSON-RPC 2.0 message: an object with "jsonrpc", "method" and, for a request, "id".'
    );
  }
  const method = message.method;

  // **Which era a request is in is the SDK's call**: modern when its `MCP-Protocol-Version` header
  // names a modern revision or its body declares one in `_meta`, legacy otherwise. The second half
  // matters — a body that declares 2026-07-28 while its header says nothing is refused as a header
  // mismatch rather than quietly served under legacy rules it did not ask for.
  const request = sdkRequest(headers);
  const legacy = await isLegacyRequest(request, message);
  // The revision a modern request is served under. An absent header with a modern body is refused
  // by the SDK before this is ever put in a sentence.
  const revision = legacy ? null : (declared ?? MCP_PROTOCOL_VERSION);
  const offersViews = (options.views ?? []).length > 0;

  if (!legacy && method === SUBSCRIPTIONS_LISTEN_METHOD && readId(message) !== undefined) {
    return refuse(
      404,
      readRequestId(message),
      JSON_RPC.methodNotFound,
      unknownMethodMessage(method, revision, offersViews)
    );
  }

  // A view nobody declared, or a tool naming one, is a mistake in the build and not in the request:
  // it throws here, for the route to log, rather than being served half-right (#3237).
  validateViews(options.operations, options.views ?? []);
  // **View-only tools exist only for a request that declares the MCP Apps extension** — in the list
  // and in a call alike, so a tool a client was never shown is not one it can run. Only a modern
  // request can declare it: `declaresViewSupport` says why.
  const viewSupport = !legacy && declaresViewSupport(message);
  const offered: McpDispatchOptions = {
    ...options,
    operations: operationsOffered(options.operations, viewSupport),
  };
  const viewUse = viewSupport ? undefined : viewUseOf(message, options);
  const noted = viewUse === undefined ? {} : { viewUseWithoutExtension: viewUse };

  const defects: unknown[] = [];
  const reported: unknown[] = [];
  const served = tolerated(message, legacy);
  const answer = legacy
    ? await serveLegacy(request, served, offered, defects, reported)
    : await serveModern(request, served, offered, defects, reported);

  if (defects.length > 0) throw defects[0];

  // A JSON-RPC **notification** carries no id and gets no reply at all. `notifications/initialized`
  // is the one every client sends; the rest are accepted and dropped rather than refused, because a
  // notification a server does not act on is not an error.
  if (answer.status === 202) return { kind: "accepted" };

  const body = readJsonRpcResponse(answer.text);
  if (body === null || answer.status >= 500) {
    throw new Error(
      `The MCP SDK answered "${method}" with HTTP ${answer.status} and no usable JSON-RPC message.`,
      { cause: reported.at(-1) }
    );
  }

  if (body.error?.code === JSON_RPC.methodNotFound) {
    return {
      kind: "response",
      status: answer.status,
      body: {
        ...body,
        error: { ...body.error, message: unknownMethodMessage(method, revision, offersViews) },
      },
    };
  }
  // The SDK refuses a revision too, when a request names one in its body that the header check above
  // never saw — no header at all, most often. The answer is the SDK's; the alarm is still ours, and
  // it rings only for a revision this build really does not list.
  const requested = refusedBySdk(body);
  if (requested !== undefined && !isSupportedProtocolVersion(requested)) {
    return { kind: "response", status: answer.status, body, refusedRevision: requested };
  }
  return { kind: "response", status: answer.status, body, ...noted };
}

/** The revision an SDK answer says it refused, when the answer is that refusal. */
function refusedBySdk(body: JsonRpcResponse): string | undefined {
  if (body.error?.code !== JSON_RPC.unsupportedProtocolVersion) return undefined;
  const data = body.error.data;
  return isRecord(data) && typeof data.requested === "string" ? data.requested : undefined;
}
