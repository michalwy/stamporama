# ADR-0090: The MCP Endpoint Is Served by the Official SDK

## Status

Accepted, implemented in #3235. **Supersedes
[ADR-0051](0051-hand-rolled-mcp-transport.md)**, which hand-wrote the protocol. Decided by the owner
on 2026-12-15: *the MCP server moves to the official SDK first; interactive views (MCP Apps) follow
as separate work on top of it.*

It still sits on [ADR-0050](0050-versioned-agent-api.md) — **REST is the contract and MCP is a thin
wrapper** over one operation registry — and changes only *how* that wrapper speaks the protocol. It
adds **one dependency**, `@modelcontextprotocol/server` (pinned exactly, and never bumped by
automerge, §7), no table and no migration.

**The revisions answered are the ones answered before**: `2026-07-28`, and `2025-06-18`,
`2025-03-26` and `2024-11-05` for a client that opens with `initialize`.

**Amended 2026-12-16 (#3243): `2025-11-25` is listed too**, as the newest revision with a handshake.
The SDK had spoken it since #3235; §4 has what was checked before listing it.
<https://modelcontextprotocol.io/specification/2026-07-28/>

## Context

ADR-0051 chose a hand-written protocol layer over the reference SDK in #709, and said why at length
so that nobody would reverse it from the diff alone. It rested on three things:

1. **A transport mismatch.** The SDK's HTTP transport was written against Node's `IncomingMessage`
   and `ServerResponse`; an App Router route handler is handed a Web `Request` and returns a Web
   `Response`. The adapter between them was larger than the four methods it wrapped.
2. **The Prisma-free split.** Hand-written, the protocol layer was a pure function of an operation
   list, so `pnpm test:unit` held all of it.
3. **The never-alone arithmetic.** An SDK would be a standing never-alone entry in `renovate.json`,
   reviewed by a person on every bump, for four methods of JSON-RPC.

Its own *Consequences* named the way back: *adopting the SDK later is not blocked … the transport
mismatch, not the quality of the SDK, is what to re-check.* It was re-checked on 2026-12-15, against
`@modelcontextprotocol/server` 2.5.0 (published 2026-12-08):

- **The mismatch is gone.** The SDK has a web-standard Streamable HTTP transport, `Request` in and
  `Response` out, and a stateless handler that serves revision 2026-07-28 — the `_meta` envelope,
  the mirrored headers, `server/discover` — one fresh server per request.
- **The split never depended on hand-writing.** The SDK is a library with no Node streams and no
  database in it. The module that calls it stays pure, and the unit suite that held the hand-written
  protocol holds the SDK-backed one (§2).
- **The arithmetic changed sides.** Four methods became two eras, a per-request envelope, header
  mirroring and Base64 header values in #1222, all of it ours to read out of the specification. And
  the next thing the owner wants — views an assistant can show, which are MCP *resources* and a
  second specification on top — would have been a third round of the same by hand. One never-alone
  entry is now the cheaper side.

## Decision

### 1. The SDK implements the protocol

`src/lib/agent-api/mcp.ts` hands each parsed message to the SDK and maps the answer back. What the
SDK does that was hand-written until #3235: the JSON-RPC envelope, `initialize` and `ping`, which
era a request is in (`isLegacyRequest`), the 2026-07-28 `_meta` envelope and mirrored-header checks
including a Base64 `Mcp-Name`, `server/discover`, and `resultType`, the server identity and the cache
hints on a modern result.

**Two entries, chosen per request.**

- **A legacy request** is served by a fresh server on `WebStandardStreamableHTTPServerTransport`,
  stateless (`sessionIdGenerator: undefined`) and answering JSON (`enableJsonResponse`).
- **A modern request** is served by `createMcpHandler` with `legacy: "reject"` and
  `responseMode: "json"`.

The legacy leg is wired by hand rather than left to `createMcpHandler`'s own legacy fallback, which
builds the same transport without `enableJsonResponse` and so answers every request as an event
stream. Routing on `isLegacyRequest` in front of a strict modern handler is the SDK's own advice for
serving the older revisions differently.

**The tools are two low-level request handlers, not `registerTool` calls.** `tools/list` answers
`buildCallerToolList` — the JSON Schemas generated from `OPERATIONS` — and `tools/call` runs
`callOperationTool`, whose arguments are parsed by `parseParameters`, the REST surface's own parser.
Registering each operation through the high-level API would put the SDK's argument validation in
front of ours, and a rejected parameter would stop carrying ADR-0050 §6's accepted values: two
validators that have to agree, where there is one. The server is still an `McpServer` rather than a
bare `Server`, so what sits beside tools can be registered on it later.

**One server per request**, which is the SDK's stateless idiom. On a development machine a whole
exchange takes about a millisecond once the module is loaded.

### 2. The protocol layer stays on the pure side, behind the same function

`mcp.ts` imports the SDK and still imports no registry, no Prisma and no `next/server`.
**`handleMcpMessage(message, options, headers)` keeps its signature**: a function from one parsed
message to one outcome. The route calls it as before, after it has limited, authenticated and parsed
the request.

**The SDK never sees the real request.** It is handed a request built in `mcp.ts` — a `POST` with a
JSON `Content-Type`, an `Accept` naming both answer types and the three headers the protocol mirrors
— and the parsed message beside it. Three things follow, all deliberate:

- The SDK's own `Accept` and `Content-Type` refusals (`406`, `415`) never fire. This endpoint has
  never asked a client for either header, and the body is JSON by the time the SDK is reached.
- The SDK's `Origin` and host validation are not in play (§5, Deviation 1).
- The credential, its `401` and the rate limit are the route's, as they were. None of the SDK's
  authentication helpers is used.

**That seam is how the move was checked.** `tests/unit/agent-api-mcp.test.ts` ran against the
SDK-backed layer as it stood: of its 68 cases, 65 passed untouched and three assertions changed
(§6). The same held for `tests/integration/agent-api-mcp.test.ts`, with two assertions changed.

### 3. Streamable HTTP, stateless, one JSON message — unchanged

One `POST` carrying one JSON-RPC message, answered with one JSON-RPC message. No `Mcp-Session-Id`.
`GET` and `DELETE` are refused with `405` by the route and **are never handed to the SDK**, whose
transport would open an event stream for a `GET`. Batching is refused. No answer is an event stream;
if the SDK ever returns one, the adapter cancels it and treats it as a defect rather than waiting on
it.

### 4. The revisions are still pinned here, and the staleness alarm stays

**Which revisions the endpoint answers is decided in `mcp.ts`, not by a dependency bump.** The lists
there are handed to the SDK as its supported revisions and are checked against the request's
`MCP-Protocol-Version` before the SDK is reached. So a bump alone adds no revision, and one that
dropped a listed revision turns `tests/unit/agent-api-mcp.test.ts` red.

**The alarm is the one ADR-0051 §4 designed and it fired as designed once** (#1222, 2026-09-13): a
client naming a revision this build does not list is refused with `400`, `UnsupportedProtocolVersion`
(`-32022`) and `data: { supported, requested }`, in every era, **and the route logs it naming this
ADR**. It also rings when the SDK is the one that refuses — a request that declares a newer revision
in its body and sends no header at all.

**What it means now is different, and better.** Then, a new revision was a specification to read and
implement by hand. Now the remedy is a reviewed bump of the SDK to a version that serves the
revision, and one line in the lists.

**`2025-11-25` is listed since #3243 (2026-12-16).** #3235 left it out because that migration changed
nothing a client sees, so a client offering it at `initialize` was told `2025-06-18`, and a request
naming it in `MCP-Protocol-Version` was refused and rang the alarm. Before listing it, the SDK at
2.5.0 was read for what it does differently on the legacy transport: **nothing that reaches this
endpoint.** Every legacy revision is decoded and encoded by one wire codec (the frozen 2025-11-25
schemas), so the revision a legacy request names changes no answer; the one branch keyed on it,
empty-data SSE priming events, needs an event store and an event stream, and this endpoint has
neither (§3). What 2025-11-25 changed for a tool server agrees with what this endpoint already
answered: input validation errors on the tool side (§5, deviation 2), and JSON Schema 2020-12 as the
default dialect of a schema without `$schema`, which is the dialect the registry's schemas are
written in (ADR-0050). Its `403` for an invalid `Origin` is deviation 1, unchanged. So a client on
`2025-11-25` is now answered in its own revision, and the older three are answered as before.

### 5. What is still decided at the edge, and the deviations carried over

**Seven answers are the adapter's rather than the SDK's**, each because the SDK's own answer would
have changed something a working client or the operator sees:

1. **A revision this build does not list** is refused before the SDK (§4), so the refusal names this
   build's own list and carries the alarm.
2. **A batch** is refused. The SDK serves one to a legacy revision that still had batching.
3. **A body that is not a message** keeps its sentence and its `200`.
4. **`subscriptions/listen`** is refused as an unknown method. The SDK opens an event stream for it
   whatever the response mode, and nothing would ever be sent on one: the tool list changes only
   with a deploy, which is why `listChanged` is `false`.
5. **What the hand-written dispatch never read is tolerated**: an `initialize` without
   `capabilities` or `clientInfo` (or without a revision) is completed before the SDK reads it, and a
   `tools/call` whose `arguments` is `null` is read as one with none. The SDK alone refuses both,
   the first as an internal error.
6. **A defect is never relayed.** The SDK answers a handler's throw with the error's own message.
   The adapter keeps anything that is not a deliberate protocol error out of the answer and rethrows
   it afterwards, so the route logs it and answers with its own sentence, as before.
7. **An unknown method is named in its refusal**, with what the server does offer. The SDK says
   *Method not found*; the code and the status are the SDK's.

**Deviation 1 — `Origin` is not validated, and that is a `MUST`.** Carried over unchanged, with the
owner's ratification of 2026-09-11. The attack the check prevents cannot reach this endpoint:
rebinding buys a browser's *ambient* authority and there is none here — every call needs an
`Authorization: Bearer …` header a page cannot obtain, and a cross-origin request carrying one is
preflighted and this route answers no CORS headers. **Each of these retires the argument
completely**: a session-authenticated or unauthenticated path on this endpoint; any CORS headers on
this route; any credential a browser sends by itself (a cookie, a query parameter). **Whoever makes
one of those changes owns the `Origin` check** — and it is now a call to the SDK's own validation
rather than something to write. ADR-0084 §6 re-read this against the OAuth credential and it stood.

**Deviation 2 — a rejected argument is a tool error.** A deviation only towards a client on
2025-06-18 or earlier: 2025-11-25 moved input validation errors to the tool-execution side and
2026-07-28 keeps them there. The reason is unchanged — ADR-0050 §6's `accepted` reaches the model
inside a tool error and may never reach it from `error.data` — and it is why the tools are not
registered through the SDK's validating API (§1).

**Deviation 3 — tool calls are not limited per credential** *(retired by #3524: a valid credential's
calls are counted per person, and only calls without one per address)*. ADR-0051 recorded *no rate limit at
all*, ratified by the owner on 2026-09-13. Since #2745 the route counts requests per client address
before the credential is read ([`platform-auth.md`](../agents/platform-auth.md)), so what is left of the deviation is that no
limit is keyed on the token. Its retirements stand as ADR-0051 named them: a token that reaches
anyone other than the collector's own client, more than one person's agent on one instance, or any
path here that runs without a token.

**Still deliberately not done**: `structuredContent` beside the text, for ADR-0050 §6's reason — the
registry declares no output schema, and a client that surfaced both would spend the agent's context
on the same payload twice. **MCP resources and prompts** remain *tools first, not a boundary*; the
first concrete need for resources is the interactive views this migration was made for.

### 6. What a client can see that changed

Nothing in a well-formed exchange but one field:

- **`server/discover` lists only the handshake-free revisions** in `supportedVersions`
  (`2026-07-28`). The hand-written answer listed all four. A legacy revision is negotiated by
  `initialize` and cannot be used per request, which is what that list is for.

Refusals of malformed requests are the SDK's where the adapter does not answer first (§5):

- **Their wording is the SDK's.** Codes and HTTP statuses are as before wherever a test pinned them;
  a request with a modern header and no `_meta` is told the envelope is missing, where it was told
  which key.
- **The JSON-RPC envelope is checked.** A message without `"jsonrpc": "2.0"`, with an `id` of `null`
  or of the wrong type, or with `params` that is not an object, is refused with `400` and `-32600`.
  The hand-written dispatch served or silently accepted these.
- **A modern notification whose mirrored header disagrees with its body** is refused with `400`; it
  was accepted and dropped.
- **An `initialize` sent under a modern `MCP-Protocol-Version` header** is refused as a header
  mismatch (`-32020`) rather than as invalid params (`-32602`); both are `400`.
- **A legacy revision declared in `_meta`**, which no legacy revision defines, is refused as an
  unsupported revision; with a matching header it used to be served under modern rules.

Everything on the owner's list for #3235 is as it was: every tool's name, input schema and
annotations — compared whole against the real registry in both eras by the integration suite — the
instructions, tool errors against JSON-RPC errors, the `collection` argument, the scope check, `401`
with the OAuth challenge, the rate limit, image blocks, and both eras.

### 7. A never-alone dependency

`@modelcontextprotocol/server` is pinned to an exact version and held in its own group in
`renovate.json` with `automerge: false`. **Its failure modes are invisible to the five required
checks only where no test pins them**: what a client is told is decided inside the library, and a
release can change a refusal, a default or a result field without one line of this repository
changing. The unit and integration suites pin what §6 and §5 list; the changelog is what covers the
rest, so a person — the Monday dependency review ([`dependency-review.md`](../agents/dependency-review.md))
— reads it before a bump merges.

## Consequences

- **A new MCP revision arrives as a reviewed dependency bump and one line**, where it used to be a
  specification to implement. That was ADR-0051's stated cost, and it is the cost this removes.
- **One more dependency in the server bundle**, with its own (`@modelcontextprotocol/core`,
  `@opentelemetry/api`; `zod` was already in the tree). Nothing reaches the browser.
- **The protocol is still unit-tested, now as a contract with a library.** The cases that held the
  hand-written layer hold the join, and a block of new ones holds what a bump must not change
  quietly: the revisions served, the tool schemas untouched, nothing offered beyond tools, no event
  stream, no relayed defect.
- **A change in the SDK's wording of a refusal is not a regression here.** §6 says which answers are
  the SDK's; a test that asserts one of those sentences asserts the library, and is updated with it.
- **The way to MCP Apps is open, and is not this ADR.** Resources can be registered on the same
  `McpServer`; tool metadata such as a view reference belongs in `operationTool`, where the tools
  are generated, since they are not registered through the SDK. The browser-side library a view
  needs is its own decision and its own never-alone entry.
- **Going back is contained.** The adapter is one section of one file behind one function; the
  hand-written dispatch is in the history of #3235 and ADR-0051 says what it was.

## Alternatives considered

- **Stay hand-written and write the server side of MCP Apps by hand.** The advice first given on
  2026-12-15, since the server half of a view is small. Rejected by the owner the same day in favour
  of the SDK first: resources and a second specification would have been tracked by hand on top of
  the first.
- **`createMcpHandler` alone, with its own legacy fallback.** Less code. Rejected because the
  fallback answers a legacy client as an event stream, refuses a request over its `Accept` and
  `Content-Type`, and serves batches — three changes for every client that connects today.
- **Hand the SDK the real `Request` from the route.** Closer to the SDK's examples. Rejected because
  it gives up the seam of §2 — the protocol would be reachable only through a route and a database —
  and puts the SDK's header checks in front of clients that have never had to pass them.
- **Register every operation with `registerTool`.** The high-level API. Rejected in §1: it validates
  arguments before `parseParameters` does, and the refusal an agent reads would stop being ADR-0050
  §6's.
- **Let the endpoint answer whatever revisions the SDK supports.** Rejected in §4: a dependency bump
  would then change what clients are offered with no line here changing, and #3235's brief was that
  nothing a client sees changes. Listing `2025-11-25` was left as a one-line follow-up, and done in
  #3243 (§4).
