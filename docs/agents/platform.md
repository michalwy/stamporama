# Platform & Architecture

Stack, collection scoping, routing, RSC boundaries and module rules. **This file is the core and the
index**: the rest of what used to be here is split by topic (#2700) — read the file for what you are
touching. Code comments that cite `platform.md` for one of these topics mean the file named below.

| Touching… | Read |
| --- | --- |
| Sessions, `src/proxy.ts`, sign-in redirects and return addresses | [`platform-auth.md`](platform-auth.md) |
| Prisma: the extended client, the generated client, PostgreSQL, migrations, triggers, row-level security, `prisma migrate diff` | [`platform-prisma.md`](platform-prisma.md) |
| pnpm, corepack, TypeScript, ESLint, the dev server on webpack | [`platform-toolchain.md`](platform-toolchain.md) |
| Worktree slots and ports; `docker` on the PATH | [`platform-slots-and-docker.md`](platform-slots-and-docker.md) |
| The connection pool, integration-suite isolation, measuring the suites, `Static checks` | [`platform-test-performance.md`](platform-test-performance.md) |
| `MaxListenersExceededWarning`, `scripts/listener-probe.mjs` | [`platform-listeners.md`](platform-listeners.md) |
| Release image, `update.sh`, the version label | [`platform-deployment.md`](platform-deployment.md) |

## Core

- Collection-scoped access control: `collectionId` on data, owner has full access, checks live server-side.

- Collection URLs: `/c/[collectionSlug]/...`; slug resolution authorizes by internal `collectionId`.

- Better Auth for authentication.

- SPA-like collection interaction: Next.js App Router as route/auth shell, client-side queries/mutations for rich screens.

- TanStack Query for data fetching. **TanStack Table is not used** — it is in no dependency and no
  source file imports it; list views are built from the shared list-screen components over plain
  markup (`ui-patterns.md`).

- Cursor-backed infinite scrolling for large lists via shared primitives.

- Keep domain logic out of UI components. Keep authorization server-side.

- Explicit module boundaries under `src/`. **The module map is `src/lib/modules.ts`** (#3297,
  [ADR-0092](../decisions/0092-module-map-of-src-lib.md)): every file under `src/lib` belongs to
  exactly one module (by its folder, the `FILES` exception list, or the longest matching name
  pattern), and the modules sit on six layers, lowest first: platform, photos; catalog; valuation,
  holdings, goals; intake, offers, sales, trades, auctions, contacts, albums; the marketplaces
  (colnect, allegro, delcampe, facebook, marketplace-shared); composition (shell, phone, admin, ai,
  agent-api). A module imports its own layer and below, plus the pure `SHARED_CONTRACTS`. A new
  `src/lib` file needs a module, or `tests/unit/module-map.test.ts` fails: give it a pattern or a
  `FILES` entry, never a catch-all. A new file split out of a big file goes into
  `src/lib/<module>/`, added to `FOLDERS`; nothing is moved in bulk. Offers and sales are two
  modules, and Facebook is a marketplace: the offers and sales cores import no file of a named
  marketplace (the owner, 2026-12-17). `MARKETPLACE_NAMED_FROM_CORE`, the list of the exceptions to
  that, has been empty since #3313 and takes no new entry. The imports are checked against the map (*Module boundaries* below).
  **The offers and sales cores reach a marketplace through the server-side platform module
  registry** (#3311, [ADR-0093](../decisions/0093-server-side-platform-module-registry.md)):
  `platform-module-registry.ts` declares the handlers, each marketplace exports its own
  (`allegro-server-module.ts`, `colnect-server-module.ts`, `delcampe-server-module.ts`,
  `facebook-server-module.ts`), `platform-module-list.ts` lists them **in the order the core asks
  them**, and the core calls the registry (`groupPosts()` for Facebook's posts, groups and buyers;
  `backfillOfferListingCategories`, `learnOfferListingCategories`, `readOfferListingConfigs` and
  `readListingKitSection` for Allegro's and Delcampe's listing; `catalogueMarket()` for Colnect's
  grades, links, item-IDs and market reads; `readUnrecordedPlatformSales` for the orders Allegro's
  sync keeps, #3313) instead of importing a marketplace's file. A new call from a core into a
  marketplace is a handler there, never an import, **a pure rule included**: ask for the group once
  in the `async` caller, before its queries, and hand a helper that is not `async` the handlers it
  needs. The one marketplace rule file a core imports is the shared contract
  `colnect-market-rules.ts`, which the pure `pricing-facts.ts` reads in the browser too.

- A **server component must not import a value from a `"use client"` module**. Under RSC those exports arrive as *client references*, not as values, and nothing warns: `Math.min(MAX_CARDS, n)` where `MAX_CARDS` came from a client file is `NaN`, which is how the ref-card sheet (#565) printed one card for every count typed — silently, and only once a `count` was in the URL, because the no-count path returned its default before ever touching the constant. A constant both halves read belongs in a **pure `src/lib/` module** neither owns (`MAX_REF_CARDS` / `parseRefCardCount` in `location-ref.ts`, moved there by #569), and the parse belongs there too so a unit test can hold it. The reverse direction — a client component importing a pure module — is fine and is the idiom.

- **A runtime import cycle between `src/lib/` modules fails at module-init time, and neither the type check nor the test suites see it.** #658 closed one — `trade-candidates.ts` → `trade-lines.ts` → `trade-line-actions.ts` → `trade-proposals.ts` → back — and the whole thing typechecked and passed 3598 tests, because `tsx` happened to enter the ring at a module whose constants were already evaluated. Under webpack's RSC graph it entered elsewhere, and a `const` read at module scope from the half-initialized module threw `Cannot access 'X' before initialization` on a route that had nothing to do with the change. Two things follow. Each layered pair here states which side is **above** in its own header (`trade-access.ts`'s no-imports-upward rule, `trade-reservations.ts`'s, `item-valuation.ts`'s) — read those before adding an import, since a module that is imported *by* a lower one is below it whatever its header claims about the domain. And where a rule needs only the *fact* that a record exists, take the ids rather than the read that produces them: `TradeActionSources.unvaluedLineIds` and `proposedLineIds` are that shape, and it is what keeps a low module from reaching up for a high one's read. Since #3299 `tests/unit/module-boundary.test.ts` fails on any runtime cycle under `src/` (*Module boundaries* below).
- **No runtime import cycle reaches a screen** (#3298): `tests/unit/screen-import-cycles.test.ts` walks the non-type edges from every file under `src/app` and fails on any cycle through one. Break one by moving what both sides need into a file of its own (`s/[token]/copy-pills.tsx`, `issues/checklist-branch-menu.tsx`), or by making the import type-only.

- **A control character in source is written as an escape, never as a raw byte.** A composite map key is a natural place to want one — `` `${vendorId}\u0000${number}` `` cannot alias another concatenation the way a `-` or a `:` can — and five files had been typing the NUL *literally* into the template. It runs correctly and it typechecks, and the cost lands somewhere else entirely: `grep` and `ripgrep` classify a file holding a 0x00 byte as **binary** and skip it in silence. `grep -n "export" src/lib/issues.ts` answered with nothing at all, on a 2,500-line module exporting fifty-two things, and `rg` said only "binary file matches" — so the module was invisible to every ordinary code search until somebody happened to open it. What makes it dangerous is that the failure looks like an *answer*: a search that returns no hits reads as "this codebase does not have that", which is how `listIssueYearFacets` came to look like it did not exist. `\u0000` is the house spelling (it was already what `offer-title-template.ts` used for `EMPTY_MARK` two lines above the raw ones), it is unambiguous inside a regex literal as well as a string, and unlike `\0` no following digit can turn it into something else. The same goes for `\u0003` and any other invisible sentinel: the point of the character is that data never contains it, and none of that requires the *source file* to contain it either.

- **What is shown only once is not taken off the screen by the app itself** (#3659). A page left open across an
  update answers `router.refresh()`, `revalidatePath`, a cookie set in an action and a redirect by loading in
  full, and a value that is stored nowhere goes with it. Better Auth's `nextCookies` plugin would set one now and
  then, when it renews a session, so it stays out. So neither the action that makes one nor the screen that
  called it renews the page until the value has been read: a new token joins the list when its window is closed.
  `tests/unit/shown-once.test.ts` holds it, and fails on a new action that answers with a secret, a token or a
  link until it is on one of its two lists. The value's element carries `data-shown-once`, so that no other
  button takes it away either (#3666, [`ui-shell.md`](ui-shell.md)).

- **A page of the version before goes on calling the server actions** (#3661; ADR-0094 decision 14). Their ids stay
  the same over builds, so the file, the name and the inputs of an action are something others rely on.
  - **After you add an action or change what one is sent, run `pnpm actions:record`** and commit
    `scripts/server-actions/inputs.json`; `tests/unit/server-actions.test.ts` fails until then. The command
    refuses a change that an older page cannot follow, and says which.
  - A new part is optional and goes inside an object or a form. Say in the code what a page without it
    means; a tick box that is not there is not "off". Another meaning under the same name is a new action.
  - Two things the record cannot see: what is behind `unknown`, and inside a field that holds JSON.
  - **No inline server action** (`"use server"` inside a function): the key is public, and Next.js would
    encrypt the action's values with it.
  - The ids hold the absolute path of the file, so the image goes on being built in `/app`.
    `scripts/server-actions/check-ids.mjs` checks them after every build.
- **An installation's privacy policy and terms are two optional addresses** (#3654; `policy-links.ts`, pure):
  `STAMPORAMA_PRIVACY_POLICY_URL` and `STAMPORAMA_TERMS_URL`. The app holds no such text. `policyLinks(language)`
  is read on the server and handed to `PolicyLinks` or `PolicyFooter` (`src/app/policy-links.tsx`): after the
  *Source code* link, or on a line of its own on the dead-link notices and registration. Unset, nothing is
  drawn. **A new page for a guest, and a new language of a shared page, need them too**; `policy-links.test.ts`
  holds the languages. A wrong address stops the start (`src/instrumentation.ts`), unlike
  `STAMPORAMA_CLIENT_LINKS_URL`: a policy left out in silence would be found by nobody.

## The server's log

- **Nothing that somebody typed goes into the log** (the owner, 2026-12-25, #3653). Every line of the server's
  own code goes through `logInfo`, `logWarning` or `logError` (`src/lib/platform/server-log.ts`), and lint
  refuses `console` and `process.stdout` in `src/`. **A caught error is the last argument, never part of the
  text**: `logError(\`[tag] copy ${id} failed\`, err)`. Name a thing by its identifier, not by the name a
  person gave it; a word that comes from outside goes through `logWord`.
- **What is written of an error** (`error-text.ts`): its type, its code, the database's own names (model, table,
  rule), three places in the code, and its causes. Its message only when the words are known: they stand in our
  own source, with "…" for each value, or in a short list of fixed sentences of PostgreSQL, its driver and
  Node.js. So `throw new Error("…")` needs nothing special. The list of our own words is
  `src/lib/platform/generated-error-texts.ts`, made by `scripts/build-error-texts.ts` where the MCP views are built.
- **The record of background jobs keeps the same of an error and no more** (#3667): a job hands over the error it
  caught, `{ failedBy: err }`, never `err.message` ([`storage-and-jobs.md`](storage-and-jobs.md)).
- **`LoggableError` lets a whole message through, values too.** Only for one made of fixed words, a count, the
  installation's settings or the build's own facts, such as the name of a missing migration.
- **What the libraries print** goes through `takeOverConsole`, first thing in `src/instrumentation.ts` and
  `src/worker.ts`: an error that nobody caught, which Next.js prints with its message, and Better Auth's lines.
  Their text is left out, but for the beginnings in `KNOWN_OUTPUT`, and the line says where it was written.
- In development (`NODE_ENV=development`) the console is left alone and `logError` shows the whole error.
- **What a line can still hold**: identifiers of collections, copies, accounts and jobs, settings of the
  installation (never a secret), the name of a storage file. `STAMPORAMA_ALLEGRO_DEBUG=1` is the one exception,
  chosen by whoever runs the installation: it writes refused Allegro calls whole. The `migrate` step is not the
  server: Prisma prints a failed migration with the row it failed on.

## Reports of errors

ADR-0102 (#3674). Off unless the installation sets `STAMPORAMA_TELEMETRY=errors` and an address of its own.

- **What `logError` is given as its last argument is also reported**, and so are an error of a request nobody caught
  (`onRequestError` in `src/instrumentation.ts`) and one a library prints. Nothing calls a reporter by hand.
- **A report holds less than a line of the log** (`errorFacts`): type, code, known words, places, and of the line's
  text only its `[tag]`. No identifier, no name from the database, no value of a `LoggableError`. A new field of a
  report is a decision of the owner's, not of a task.
- **No address, token or key of any provider stands in this repository**, not as a default or an example either;
  `tests/unit/telemetry.test.ts` holds that and that nothing is sent without the settings.
- **A browser reports only on a page with `BrowserErrorMarker`**: the collection's layout, the collections list, the
  administrator's panel. Never put it on a page opened from a share link, at sign-in or at registration. The browser
  keeps the message (`src/app/browser-errors.ts`); `POST /api/browser-errors` takes known fields only and makes the
  page's pattern of its address (`browser-error-rules.ts`).
- Sending is never awaited, except for a moment by a worker that ends.

## What a route answers to an error

A route of `src/app/api` that caught an error it does not know returns `routeError(error)`
(`src/lib/platform/route-error.ts`, #3686). Lint refuses a `catch` there that answers 404 whatever was thrown, or
500 without a line in the log.

- **Not there is a `NotFoundError`** (`src/lib/platform/not-found.ts`), or an error class that extends it: a
  record that does not exist, one of another collection, a collection that is not the caller's. The answer is
  `404 {"error":"Not found"}` for all three, so that nobody learns which it was. Lint refuses a plain `Error` that
  says "not found", because a route would answer it as a fault.
- **Everything else is a fault**: one line in the log, a report where they are switched on, and `500` with a fixed
  sentence. Prisma's own `P2025` is one too: a function says itself that a record is not there.
- **A refusal is neither.** It has a class of its own, and the route answers it with its sentence before it calls
  `routeError`.
- A file goes through `missingFileAsNotFound` (`src/lib/storage/missing-file.ts`) first: one that is missing is
  not there, and a storage that failed is a fault.

## Counts of use

ADR-0103 (#3685). Only with `STAMPORAMA_TELEMETRY=all`, and only of a collection that has not switched it off.

- **A new feature brings its event, or the reason for having none.** The event is a line of `USE_EVENTS`
  (`src/lib/platform/use-events.ts`), counted with `countUse(collectionId, used("…"))` where a server action has kept its
  work, or by a line of `OPERATION_USES` for an agent operation. The reason is a line of
  `tests/fixtures/uncounted-use.json`. Two tests fail on a feature that has neither.
- **Beside an event stand only words of its list**, never a name, an address, a title, an amount or an identifier. A
  new kind of word there is a decision of the owner's, not of a task. The issue of a feature names its event.
- **Never count what the browser extension or somebody with a link does**: neither was told that it is counted.
- `countUse` is not awaited and never throws. It is for the server alone.

## Module boundaries

`tests/unit/module-boundary.test.ts` (#3299, ADR-0092) reads the runtime import graph of `src/`
(`tests/unit/import-graph.ts`; `import type`, type-only braces and dynamic `import()` are not edges)
and checks it against `src/lib/modules.ts`. Its baselines are in
`tests/unit/module-boundary-baseline.ts`, plus `MARKETPLACE_NAMED_FROM_CORE` in the map.

- **A failure names the import and what to do.** *Cycle*: break the ring by moving what both sides
  read into a lower pure file, by taking ids instead of the read that makes them, or with
  `import type`. *Database client outside `src/lib`*: put the query in a `src/lib` module and call
  it. *Upward import* (`from (module, layer) → to (module, layer)`): move the code to the module
  that owns it, or pass the value down instead of reading it up. Modules on one layer are peers and
  may import each other. A shared contract that reaches database code fails too: it must stay pure.
- **The baselines only shrink.** An entry whose import is gone, or that the map no longer counts as
  upward, fails the test: remove it in the same pull request.
- **A baseline entry is never added to make a new feature pass.** It is added only with a decision
  recorded in its issue, named in a comment beside the entry. A small pure fact that low modules
  need goes on `SHARED_CONTRACTS` instead, as a change to the module map with its own reason.
- **Splitting a file re-keys its entries; it admits nothing new** (#3301). The baselines are keyed by
  file, so when code moves out of a listed file its import moves with it: the old entry goes, and the
  file the code moved to gets an entry **naming the same imported file**, with a comment beside it
  naming the split. One old entry may become several, one per new file that holds a caller, and the
  list then admits less than it did: each new entry covers part of what the old one covered. An
  entry naming an imported file the old one did not name is a new import, not a re-keyed one.
- **A file split out of a flat hub goes into its module's folder**, `src/lib/<module>/` (the owner,
  2026-12-17), and a new folder is added to `FOLDERS` in `modules.ts` in the same pull request.
- **`import()` is not a way round a boundary** (#3311, ADR-0093). The graph does not count it, so
  `tests/unit/lazy-imports.test.ts` lists every `import()` of a project file under `src/lib` and
  fails on a new one. There are two: the platform module registry loading its list, and the Goal
  filter loading its reads. An entry is added only with a decision recorded in its issue. Nothing
  imports `platform-module-list.ts` statically; ask the registry, and ask it **before** opening a
  transaction.
  A setter of one module's collection setting lives in that module, not in the shell: a route that
  only reads its collection imports `shell/collection-access.ts`, never the setup path (#3300).
- **A phone file (`phone*`) holds only the phone's view shaping.** A read or a rule another module
  needs lives in the module that owns it — the goals' say about a stamp in `goals/`, a stamp's
  picture rule in `photos/` — and the phone imports it from there (#3318).
- **The shared screens folder imports no feature folder** (#3317). `src/app/c/[collectionSlug]/shared/`
  holds what several features draw; a feature's own screens live in its folder under
  `c/[collectionSlug]/` — the card scans in `scans/`, the tile identify dialog and chain in
  `identify/`, the issue-run dialog in `issue-run/`. The same test checks it at runtime imports, with
  the imports of 2026-12-17 in `SHARED_SCREENS_IMPORT_FEATURES` (only shrinks): move what a shared
  file needs from a feature down into `shared`, never add an entry.
