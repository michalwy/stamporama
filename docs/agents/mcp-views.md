# MCP Views (MCP Apps)

A **view** is a small page of the app's own that a host such as Claude draws beside a tool's answer
(MCP Apps, the official extension `io.modelcontextprotocol/ui`). The decision record is
[ADR-0091](../decisions/0091-mcp-apps-views-on-the-mcp-endpoint.md); the protocol side is the MCP
wrapper's (`agent-api.md`, *The MCP wrapper*). This file is **how to add one and what it may do**.

**State:** the foundation (#3237) — the protocol, the view-only tools, the pictures and the build —
and the views listed under *The views* below. With one declared, the endpoint declares the
`resources` capability. All three planned views (#3238, #3239, #3240) are in.

## What a view may do

- **A view never widens what the assistant can do.** It calls tools the assistant already has
  (`OPERATIONS`) and the view-only reads (`VIEW_ONLY_OPERATIONS`), and nothing else: there is no
  route, token or address of its own. A change a view needs and the assistant lacks is an operation
  first, with its own issue and, where it crosses a boundary of `agent-api.md` *What is deliberately
  absent*, the owner's decision.
- **A host does not ask the collector before a call a view makes** — it asks before the *model's*
  calls only. So **every write a view offers sits behind a button a person presses**, one press for
  one change the button names, and a view never writes on load, on a timer or on scroll. Nothing a
  view does publishes, sends, bids or moves a sale; the boundaries the assistant has are the view's.
- **A view-only tool never writes** (`validateViews` refuses one that does), because a write only a
  view could reach would be a write made without that question.
- **A view-only tool's answer is trusted no further than the assistant's.** It is offered only to a
  request that declares the extension, which keeps it out of a model's list; it is **not** a
  permission boundary. Anybody holding the token can declare the extension, so a view-only tool
  answers nothing the token could not already read.
- **No `ui.domain`** (#3237): a view calls no server of its own, so it has no use for a stable
  origin. `ViewSandbox` has no such field and `validateViews` refuses one.
- **Pictures of the collection reach a view as bytes**, through `get_view_pictures`, never as signed
  or public addresses. A picture from *outside* (an auction listing's own photo, #3238) is loaded by
  the view from its host, which the view asks for in its sandbox (`csp.resourceDomains`); the app
  fetches nothing on its behalf.
- **English**, like every other agent-facing text; a view carries no translation catalogue.

## Adding a view

1. **The folder.** `mcp-views/<name>/index.html` (`<name>` is lower-case letters, digits and
   hyphens), with `<!doctype html>` first, a `<head>`, and **exactly one**
   `<script type="module" src="./main.ts"></script>`. Styles are imported from the script
   (`import "./style.css"`), not linked. `mcp-views/shared/` is not a view.
2. **The declaration.** One `ViewDeclaration` in `VIEW_DECLARATIONS` (`src/lib/agent-api/views.ts`):
   `name` (the folder), `title`, `description`, and `sandbox` only if the view needs something of
   the host — `csp.resourceDomains` for outside pictures, `permissions.clipboardWrite` to copy a
   text. A folder with no declaration, or a declaration with no folder, fails the first request and
   `tests/unit/mcp-views.test.ts`.
3. **The tool.** `view: { resourceUri: viewUri("<name>") }` on the operation that opens it. The
   operation stays an ordinary one: in `OPERATIONS`, on REST, in OpenAPI.
   - **Its text answer stays whole.** A host that draws no view, and the model in every host, reads
     the text; a view is a better picture of the same answer, never the only place a fact appears.
   - **Its data is the view's input** as `structuredContent`: a plain-object answer is passed as it
     is. Answer a `ViewAnswer(data, text)` (`types.ts`) when the text the model should read is not
     the JSON — a summary sentence beside a long list. **Some clients hand the model
     `structuredContent` instead of the text**, so a tool the model calls puts no bytes there and
     nothing the text withholds from a model. Bytes travel only in the view-only pictures tool,
     which no model is offered.
4. **The page.** `connectView(name, { onInput, onResult, onCancelled })` (`shared/host.ts`) meets
   the host, themes the page and returns `call(tool, input)`, which sends the opening call's
   `collection` along and **throws the tool's own sentence** on a refusal. `loadPictures(call, refs,
   { onBatch })` (`shared/pictures.ts`) fetches thumbnails a screenful at a time and follows
   `remaining`. `shared/base.css` gives `--view-*` tokens over the host's style variables, with
   fallbacks and dark values of its own — use the tokens, never a colour literal.
5. **The tests.** A case in `tests/unit/` that the built document has what the view promises, and
   the operation's own tests for its answer. `tests/unit/mcp-view-build.test.ts` and
   `tests/unit/mcp-views.test.ts` already hold every view to *one file, nothing loaded from
   outside*.

## The views

- **`auction-review`** (#3238; `operations/auction-review.ts`, `mcp-views/auction-review/`). The
  listings the assistant found, judged in one read: the tool **calls the single operations** where
  their parameters can say the question (`readTrackedAuctionLots`, `readGoalMatches` per grade,
  `readAuctionExposure`) and **the function they call** where they cannot (`recommendBidForLines`
  takes a grade per line; `recommend_bid` one per call) — never a second rule; the integration test
  compares it with all five. A line's stamp resolves per line (`resolveStampRefsEach`): a number
  naming no single stamp is shown, not refused. Each listing carries `watch`, the exact
  `add_auction_lot` arguments (ceiling **Fair, all-in**, the owner 2026-12-15); the view sends them on
  **Watch** only; **Skip** is the view's alone. Lot photos: `AUCTION_PHOTO_ORIGINS`
  (`auction-review-shape.ts`, import-free, shared with the view) is both the sandbox's
  `csp.resourceDomains` and the filter the tool passes a photo through. The shape file and
  `model.ts` are what `pnpm test:unit` holds of the view.
- **`issue-sheet`** (#3239) — drawn for `show_issue_sheet` (`operations/issue-sheet.ts`, put together
  in the pure `issue-sheet.ts`): one issue's stamps in tree order with pictures, numbers, the
  primary catalogue's newest-edition prices per condition (single, no certificate) and the copies
  held, its checklists' gaps, and *To fix* — no picture, no price, no translation. **Every part is
  the tool that answers it alone**, called as that tool (`get_issue`, `get_catalog_prices`,
  `find_missing_catalogue_prices`, `find_checklist_gaps`, and `find_missing_translations`' sources
  narrowed to the issue by `findIssueTranslationGaps`), so the sheet and the fixing tool cannot
  disagree. **Read-only**: *Ask Claude to fix* is one `ui/message` naming the issue, each gap and its
  `set_translations` key; pictures are named as the app's to add. The card opens the sheet full
  screen where the host offers it, and expands in place where it does not. The view's reading and
  the message are the DOM-free `mcp-views/issue-sheet/sheet.ts`, held by
  `tests/unit/mcp-view-issue-sheet.test.ts`.
- **`proposal`** and **`sales-to-handle`** (#3240) — drawn for `show_proposal` and
  `show_sales_to_handle` (pure side `sale-view-reads.ts`):
  - **`proposal`** — inline a card (buyer, status, the lots' offer pictures, count, total, *Open
    proposal*, *Copy message*); full screen, or opened in place where the host has none, the whole
    proposal with each lot's first copies' pictures. **Its two writes are `set_proposal_lot_price`
    (the price box's change) and `remove_proposal_lot` (✕)**, each one press for one change, refused by
    the domain with its sentence, and followed by a fresh `show_proposal`. ✕ is not drawn on a proposal
    from a Facebook post (`lotsRemovable`), and nothing is editable unless it is `preparing`.
    *Copy message* is `navigator.clipboard.writeText` under `permissions.clipboardWrite`, falling back
    to the selected text; it marks nothing sent and makes no link.
  - **`sales-to-handle`** — read-only; calls no tool. Steps and their words are `saleNextStep` and
    `saleNextStepWords` in `sale-view-reads.ts`, which imports nothing at run time so the view bundles
    it and the tool's text uses the same words.
  - **`url`** on both answers is `appBaseUrl()` + the screen's path (null where the instance has no
    address), opened with the host's `openLink`.

## The pictures tool

`get_view_pictures` (`operations/view-pictures.ts`; limits in the import-free
`view-picture-reads.ts`, which the view-side code shares):

- **Ids only**: `stamps`, `copies`, `offers`, up to **24** in all a call — more is refused, not
  clamped. An id the collection does not have **refuses the whole call**, naming it; nothing is
  read.
- **Which picture**: a stamp's main one, a copy's first, an offer's first pictured copy in set order
  (the Merge window's rule, #3073). What has none is listed under `withoutPicture`.
- **WebP, at most 200 px on the long edge** (`max_edge` 64–200), cut from the stored thumbnail.
- **An answer carries about 120,000 characters** of pictures, under a host's limit on a tool result;
  what did not fit is `remaining`, to be asked for again. `loadPictures` does that.

## The build

- `scripts/build-mcp-views.ts` (logic in `scripts/mcp-views/build.ts`) bundles each view with
  esbuild into **one HTML document** — script and styles inline — and writes them all to
  `src/generated/mcp-views.ts`, which is **generated and not committed**, like the Prisma client.
  The server compiles that module in; nothing is read from disk at run time.
- **It runs by itself**: `postinstall`, `prebuild`, `predev`, `pretypecheck`,
  `pretest:integration`, the prelude of `scripts/static-checks.sh` and the dev container's command.
  It always builds and **writes only when the result differs**, so a watcher is not woken for
  nothing. By hand: `pnpm views:build`. `next dev` does not watch `mcp-views/` — rebuild after
  editing a view.
- **A build fails, loudly**, on an esbuild warning, on a bundle that would end its own `<script>`,
  and on anything the document would *load* from outside (`externalReferences`): a script, a
  stylesheet, an image, a font, an `@import`, a `url()`.
- **The view-side library is `@modelcontextprotocol/ext-apps`**, pinned exactly and never-alone in
  `renovate.json` (`dependency-review.md`, *The MCP Apps library*). It is most of a view's weight;
  two tripwires in `mcp-view-build.test.ts` hold the size of the fixture and the address-like
  strings the library carries.

## Hosts, and what is not known

- **A view-only tool is offered only when the request itself declares the extension**, which a
  2026-07-28 request does in its `_meta`. A client on an older revision declares capabilities once,
  at `initialize`, and the endpoint is stateless — so **a handshake-era host is never offered the
  view-only tools**: it would draw a view that cannot load its pictures. The alternative and why it
  waits is ADR-0091 §3.
- **The alarm for exactly that** is a `console.warn` from the route when a request that does not
  declare the extension asks for a view or a view-only tool (`viewUseWithoutExtension`). If it
  repeats for a host that draws views, the decision in ADR-0091 §3 is the one to reopen.
- **Nothing here was rendered in a host** (#1040: a session drives no browser). The protocol is
  held by `tests/unit/agent-api-mcp-views.test.ts`, which serves the fixture view through the
  wrapper in both eras, the pictures by `tests/integration/agent-api-view-pictures.test.ts`, the
  build by `mcp-view-build.test.ts`. How a view *looks* in Claude is checked by the owner on the live
  instance after a release, and a pull request that adds a view says so.
