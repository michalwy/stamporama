# ADR-0091: MCP Apps — Views on the MCP Endpoint

## Status

Accepted, implemented in #3237 (the foundation: the protocol, the view-only tools, the pictures and
the view build; **no view of the app's own yet** — those are #3238, #3239 and #3240). Decided by the
owner on 2026-12-15, after the SDK migration he put first
([ADR-0090](0090-mcp-endpoint-on-the-official-sdk.md)).

It sits on [ADR-0050](0050-versioned-agent-api.md) and ADR-0090 and changes neither: **REST is the
contract, MCP is a thin wrapper over one operation registry, and the protocol is the official
SDK's.** It adds **one runtime dependency**, `@modelcontextprotocol/ext-apps` (the official MCP Apps
library), and two build-time ones (§7); no table and no migration.

Read against the MCP Apps specification of 2026-01-26
(<https://github.com/modelcontextprotocol/ext-apps>, extension id `io.modelcontextprotocol/ui`) and
`@modelcontextprotocol/ext-apps` 2.0.4.

## Context

The assistant answers in text. For three of the things the collector uses the connector for most —
going through auction listings, entering and cleaning an issue, preparing a sale — the answer is a
list of stamps, and a list of stamps without their pictures is a list of catalogue numbers to look
up one by one. **MCP Apps** is the official extension that lets a tool's result be drawn by a small
page of the server's own, in a sandboxed frame beside the answer: the server offers the page as a
`ui://` resource, a tool names it in its metadata, and a host that supports the extension reads the
page and hands it the tool's result. Claude's apps and ChatGPT draw such views; a terminal client
does not, and keeps the text.

Two properties of the extension shape everything below:

- **A view's own calls are not put to the collector.** A host asks a person before the *model* runs
  a tool. A view calls tools of its own server through the host, and those calls run without that
  question.
- **A view runs on the host's origin, not on ours.** It is a frame in the chat, signed in to
  nothing. By default the host's content policy lets it load nothing at all from outside.

ADR-0090 left the way open on purpose: the server object is an `McpServer`, the tools are generated
in one function, and the view-side library was named there as *its own decision and its own
never-alone entry*. This is that decision.

## Decision

### 1. A view is a `ui://` resource, served by the SDK

The views arrive at the MCP wrapper as an argument (`McpDispatchOptions.views`), as the operations
do, so `src/lib/agent-api/mcp.ts` stays pure and the unit suite serves a fixture view through the
whole protocol. Each is registered on the per-request `McpServer` with the extension's own
`registerAppResource`; the SDK answers `resources/list` and `resources/read` in both eras, and an
empty `resources/templates/list`. A view's address is `ui://stamporama/<name>`, its type
`text/html;profile=mcp-app`, its content one whole HTML document.

**With no view handed in, nothing about resources is declared or answered** — no `resources`
capability, `resources/list` an unknown method — which is exactly the endpoint of ADR-0090, and what
production serves until the first real view lands. With views, the capability is
`resources: { listChanged: false }` (they are compiled into the build, as the tool list is) and the
three resource answers carry the cache hints the tool list carries. No subscription, no template,
no prompt: those stay absent.

**No view asks for `ui.domain`.** A stable sandbox origin is for a view that calls a server of its
own. A view here talks to nobody but its host; the type that declares a view's sandbox has no such
field and `validateViews` refuses one that carries it anyway.

### 2. A tool says what it has to do with a view; its result carries the data

An operation may declare `view` (`src/lib/agent-api/types.ts`): the `resourceUri` of the view its
result is drawn in, and `visibility` — who may call it, the model, a view, or both (the default).
`operationTool` writes that as the tool's `_meta.ui`, plus the flat `ui/resourceUri` key the
extension started with and its own `registerAppTool` still writes. **`registerAppTool` itself does
not fit**: the tools are generated from the registry and served by two low-level handlers (ADR-0090
§1), so there is nothing to register — the metadata is written directly, and a unit test compares it
with what the helper writes, so a bump of the library that changes a key fails there.

A tool that declares a view answers **`structuredContent` beside its text**: the data the view
draws, which a host hands to the view. A plain object answer is its own structured content; a
`ViewAnswer` says the two apart, for a tool whose view needs more than a reader should be given.
The text stays in every case — it is what a host that draws nothing shows, and what the model reads
where a host gives it the text. *Some hosts give the model the structured content instead* (Claude
Code does), so **structured content is written to be read by a model too**: flat, bounded, and never
carrying pictures.

`_meta.ui` is on the tool for every client and in both eras. A host that does not know the
extension ignores a `_meta` key it does not read.

### 3. View-only tools are a third list, offered only to a request that declares the extension

Some reads make sense only to a view — the thumbnails it draws. Those are **view-only operations**:
`visibility: ["app"]`, kept in `VIEW_ONLY_OPERATIONS` (`src/lib/agent-api/view-registry.ts`), a list
beside `OPERATIONS` and `ADMIN_OPERATIONS` and not part of the first. So no `/api/v1` path answers
for one and the OpenAPI document does not list it, exactly as for the administrator's tools.

**A view-only tool is offered only to a request that declares the MCP Apps extension** in its client
capabilities, with the view MIME type among those it draws. To any other request it does not exist:
it is in no `tools/list`, and a `tools/call` naming it is answered as an unknown tool. A host that
knows the extension keeps a `visibility: ["app"]` tool out of the model's list itself; this is what
keeps it from a host that does *not* know the extension, which would otherwise hand its model a tool
that answers pictures as text.

**Only a 2026-07-28 request can declare it.** That revision carries the client's capabilities in
every request. The older revisions state them once, in `initialize`, and this endpoint keeps nothing
between two requests (ADR-0090 §3) — a `tools/list` of the handshake era arrives saying nothing, and
is offered no view-only tool. Claude's client speaks 2026-07-28 to this endpoint (#1222), so the
host this is built for is served. *Alternatives* has what serving an older host would take.

**A view-only operation never writes** — `validateViews` refuses one that does. A call a view makes
is not put to the collector, so a write only a view could reach would be a write the assistant does
not have, made without that question.

### 4. A view never widens what the assistant may do

The owner's rule, 2026-12-15, in the issue: **a view may call only operations the assistant already
has** — the tools in `OPERATIONS`, under the same credential, scope and collection — plus the
view-only reads. Every write a view offers sits behind a button a person presses. Nothing a view
does publishes, sends, bids or moves a sale: the boundaries of `agent-api.md` § *What is deliberately
absent* are enforced by there being no operation, and a view has no operations of its own to cross
them with.

### 5. Pictures reach a view as bytes, through one shared view-only tool

`get_view_pictures` names up to 24 catalogue stamps, copies and offers of the caller's collection by
id and answers one small WebP of each — a stamp's main picture, a copy's first (front before back),
an offer's first pictured copy in the order the offer lists them — no longer than 200 pixels on the
longest edge, cut from the stored thumbnail. A view draws them as `data:` addresses, which is the
one kind of picture a view's sandbox allows without asking the host for an exception.

**Bytes, and not an address the view could load.** A view has none of the collector's sign-in, so an
address would have to work without one: a signed or public link to a collector's photo, in a page
the host renders and may keep. Bytes in the answer are read with the credential the call carries and
go nowhere else. They also never enter the model's context: the tool is view-only, and its text
answer is one sentence of counts.

An id that is not this collection's refuses the whole call, as `get_stamp_images` does. An answer
carries at most about 120,000 base64 characters of pictures — hosts cap what a tool may answer
(Claude at about 150,000 characters) and a thumbnail's size depends on what is in it — and names
what it left out as `remaining`, which the shared view-side helper asks for again.

*Pictures from elsewhere* — a marketplace's own lot photos in #3238 — are a different thing and not
this tool's: a view asks the host to allow their origins (`csp.resourceDomains` in the view's
sandbox declaration) and the app fetches nothing.

### 6. Views are built into one file each, and compiled into the server

A view is a folder under `mcp-views/`: an `index.html` and the TypeScript and CSS it names.
`scripts/mcp-views/build.ts` bundles the entry module with esbuild and writes the script and the
styles into the document, so the result is **one self-contained HTML file**: no CDN, no second
request, nothing the host's default content policy would refuse. The build fails on anything that
would make the document reach outside (`externalReferences`), on a bundler warning, and on text that
would end its own inline element early.

`scripts/build-mcp-views.ts` writes every built view into a generated module,
`src/generated/mcp-views.ts`, which the server imports — **compiled in, not read from disk when
asked for**, so a deploy cannot be missing a view: an unbuilt one does not compile. The module is not
committed. The script runs before whatever reads the module (`pnpm build`, `dev`, `typecheck`,
`test:integration`, the prelude of the static checks, and after `pnpm install`); it always builds
and rewrites the module only when the result differs, so there is no staleness rule to get wrong and
a second run beside a running compiler changes nothing.

The views a deploy serves are declared in `VIEW_DECLARATIONS` (`src/lib/agent-api/views.ts`), one
per folder; a unit test holds the list to the folders, and the server refuses to start serving a
declared view that was not built or a built one nobody declared.

**The view-side library is the official one**, `@modelcontextprotocol/ext-apps`, pinned exactly: its
`App` class does the handshake with the host, the tool input and result, the view's own tool calls
and the host's theme. Views are written against the DOM, with no framework; what every view shares —
meeting the host, the host's colours and type as CSS variables with our own values behind them for
light and dark, reading a tool's answer, loading thumbnails — is `mcp-views/shared/`. A built view
weighs about 580 KB, nearly all of it the library and the schema validation it brings; a host reads
it once per conversation and it is in nobody's context.

**One fixture view, for tests only** (`tests/fixtures/mcp-views/fixture/`), is built by the same
function and served through the wrapper in the unit suite: it is what proves the pipeline while the
app has no view of its own.

### 7. Never-alone dependencies

- **`@modelcontextprotocol/ext-apps`** — a never-alone group of its own in `renovate.json` (*MCP
  Apps library*). Its view-side half runs inside the collector's chat and its server half names what
  a host reads; **no required check draws a view in a host**, so a release that changes either goes
  green. The dependency review reads its changelog by hand.
- **`@modelcontextprotocol/client`** — a build-time dependency: the view-side library's peer, whose
  protocol code is bundled into every view. It joins the *MCP SDK* group, so it moves with the server
  package in one pull request. Being the peer of a runtime dependency, **its own dependencies count
  as production ones to `pnpm audit --prod`** — `cross-spawn`, which its stdio transport uses to
  start a server process and which neither a view nor this server ever runs. The lockfile holds a
  patched version of it for that reason.
- **`esbuild`** — the bundler, a build-time dependency at the version the browser extension's build
  already pins. It stays in the weekly batch: what it produces is checked on every pull request by
  the view-build tests.

### 8. A second alarm

No session here can connect a real host, and the one failure worth fearing is silent: a host that
draws views **without declaring the extension in its requests** is offered no view-only tool, and
its views' pictures never load. So `handleMcpMessage` tells the route when a request that did not
declare the extension reads a view or calls a view-only tool (`viewUseWithoutExtension`), and the
route logs it, naming this ADR. Nothing is refused because of it that would not be anyway. If that
line repeats for a host that draws views, the remedy is §3's alternative, in its own issue.

## Consequences

- **Production behaves as before until a view is added.** No resources capability, the same tool
  list for every client that does not declare the extension, the same answers. A host that does
  declare it sees one more tool, `get_view_pictures`, marked for views alone.
- **Adding a view is a folder, a declaration and a `view` on an operation** — `docs/agents/mcp-views.md`
  is the how-to. The tool's text answer is still required: it is the whole answer in a terminal.
- **Nothing here was drawn in a host.** The build, the protocol and the pictures are held by tests;
  that Claude renders a view, themes it and passes its calls on is checked by the owner on the live
  instance, with the first real view.
- **The MCP route's module grows by the built views** — about 0.6 MB each, loaded by that route
  alone (`view-registry.ts` is imported nowhere else).
- **ADR-0090's *still deliberately not done* is narrowed**: `structuredContent` is now sent, for a
  tool that declares a view and for no other; resources are served, for views and for nothing else.

## Alternatives considered

- **Signed or public picture addresses** instead of bytes. Smaller answers and the browser's own
  cache — and a link to a collector's photo that works without their sign-in, inside a page a host
  renders. Rejected in the issue; see §5.
- **Offering view-only tools to a handshake-era host.** It needs the endpoint to remember what
  `initialize` declared: a session id the server issues only to a client that declared the extension
  and reads back on every later request would do it without a store. It would also end *stateless,
  no `Mcp-Session-Id`* (ADR-0090 §3) for those clients, with what a session brings — an id to
  validate, a `DELETE` to answer. Not built while the host this is for speaks 2026-07-28; §8's alarm
  is what would say otherwise.
- **Offering view-only tools to everyone** and trusting the host to hide them. A host that knows the
  extension does; one that does not shows its model a tool answering base64. The issue asks for the
  gate.
- **A hand-written view-side client.** The messages between a view and its host are few, and the
  bundle would be a fraction of the size. It is also exactly ADR-0051's position on the server side,
  reversed a week ago for its cost: a protocol kept in step by hand, against hosts nobody here can
  run. The official library is the one hosts are tested against.
- **Reading built views from disk at request time.** No generated module, a smaller server bundle —
  and a path that has to exist in every way the app is run, found out when a view is first asked
  for. Compiled in, a missing view is a failed build.
- **Committing the built views.** Nothing to build at install; half a megabyte of generated diff on
  every change to a view or a dependency bump, and a file that can disagree with its source.
- **A front-end framework and a second build tool for views.** The app's own stack would bring its
  runtime into every view's single file. Three views of lists and buttons do not need it, and
  esbuild is already in the tree.
- **`@modelcontextprotocol/ext-apps` 2.1.0.** Published the same day as 2.0.4 and not the registry's
  `latest`; its addition is a WebMCP interop layer nothing here uses. The tagged release was taken.
