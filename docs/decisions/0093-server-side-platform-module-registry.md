# ADR-0093: The Server-Side Platform Module Registry

## Status

Accepted, implemented in #3311 for the marketplace that sells lots of a post in a group (Facebook)
and in #3313 for the two with a sale form of their own (Allegro, Delcampe; the amendment below).
Colnect's reads are not behind the registry yet. It builds on ADR-0092: the owner
decided on 2026-12-17 that Facebook is a marketplace module like Colnect, Allegro and Delcampe, so
the offers core names no platform, and that the way there is a server-side registry beside the pure
one in `platform-modules.ts`. How the registry is built was decided in the thread of #3311, without
the owner; the pull request says so.

## Context

The module map (ADR-0092) puts the marketplaces on layer 5 and the offers and sales cores on layer
4. A marketplace may import the cores; the cores may not import a marketplace. On 2026-12-17 the
cores still made 22 imports of Facebook files by name, recorded in `MARKETPLACE_NAMED_FROM_CORE`: the offer
lifecycle took a lot out of its post, kept the post text an offer went up with and queued its lot
photos by calling `facebook-auctions.ts` and `facebook-lot-photos.ts` directly.

Those calls cannot simply be turned round. The marketplace files import the offers core themselves
(`facebook-posts.ts` goes through `setOfferState`), so a static import from the core to anything
that imports the marketplaces closes a ring at module load (#658), and it is the upward import the
boundary test refuses. A marketplace cannot register itself as a side effect of being imported
either: nothing guarantees that its file was imported before the core runs. The app has no single
entry point. A request, a background job and each of about 500 integration test files start from
different files, and under Next.js the code run at start-up (`instrumentation.ts`) is not
guaranteed to share module state with the routes.

## Decisions

### 1. One registry, beside `platform-modules.ts`

`src/lib/platform-module-registry.ts` declares what a marketplace does on the server for the cores:
`ServerPlatformModule`, a module's marker and the groups of handlers it registers, each group
optional. The cores call the registry (`groupPosts()`, `serverPlatformModules()`); they import no
marketplace file.

The file imports nothing at run time. Its types are erased, so it cannot reach the database through
a static import, and it is listed in `SHARED_CONTRACTS`: any module may import it. It is the one
entry there that is not a small pure fact, and the comment in the file says why.

### 2. The registry's content is a list, not a side effect

A marketplace exports one `ServerPlatformModule` from a file of its own
(`facebook-server-module.ts`), and `src/lib/platform-module-list.ts` lists the modules, one line
each. That is the shape the job list in `instrumentation-node.ts` and the Assistant's operation
lists already have: a table read top to bottom, in a fixed order, with nothing to forget to import.

### 3. The list is loaded on demand

`serverPlatformModules()` loads `platform-module-list.ts` with `import()` when it is called, and
keeps nothing in a variable of its own.

- The list is therefore present in every process that runs the core, with nothing to install
  first. A handler that is missing throws; it is never skipped in silence.
- The module system keeps the loaded list, so every call after the first costs one resolved
  promise. Under the development server an edited marketplace file is the one that runs.
- A caller that writes in a transaction asks the registry **before** it opens the transaction, so
  the first load never happens inside one.

`collecting-goal-filter.ts` already loads its reads this way, for the same reason (a ring at module
load, #3128). The boundary test does not count `import()` as an edge, since it loads only when it is
called. So that this does not become a way round the boundaries,
`tests/unit/lazy-imports.test.ts` lists every `import()` of a project file under `src/lib` and fails
on one that is not on its list. The list is those two, each with its reason, and an entry is added
only with a decision recorded in its issue.

### 4. Handlers are grouped by what the core needs, and the first group is group posts

The registry does not have one generic hook per moment of the offer lifecycle. Only one marketplace
sells lots of a post in a group, and what the core asks of it is specific: resolve the group half of
an offer, refuse a copy that is in another auction, take a lot out of its post, keep the post text,
read the kit, queue the lot photos, follow a proposal made from a post. `GroupPostHandlers` names
those calls by what they do. Each is the function the core imported until #3311, with the same
arguments and the same answer, and every guard the core had before the call is still before it.
Nothing about what is posted or when changed.

A second marketplace with posts would register the same group. What the marketplaces with a sale
form of their own share is a group of its own (the amendment below).

### 5. What still names Facebook in the cores

- **The offer row's Facebook columns** (`facebookGroupId`, `facebookPostId`, `facebookLotNo`, the
  kept post text), the refusal codes `facebook-group` and `facebook-auction`, and the functions
  named after them. Renaming those is a schema and an API change.
- **Type-only imports** of Facebook's data shapes (`FacebookOfferKit`, `FacebookKitLot`,
  `FacebookOfferResolution`). They are erased, and the boundary test does not count them.
- **Pure rule files** the cores read synchronously, some of them in the browser:
  `facebook-post-price-totals.ts`, `facebook-post-photo-settings-rules.ts`,
  `facebook-group-rules.ts`. A pure function cannot go through a registry that loads on demand
  without becoming asynchronous. They stay in `MARKETPLACE_NAMED_FROM_CORE`.
- **`offers/one-lot-post.ts`**, which writes the post of one lot from inside the offers folder. It is
  Facebook's code by what it does and the offers module's by where the split of `offers.ts` put it.
- **The sales core's reads of Facebook groups and buyers** (`sale-buyer-message.ts`,
  `sale-header-input.ts`), which are not about an offer's lifecycle.

## Consequences

- `MARKETPLACE_NAMED_FROM_CORE` lost 16 entries in #3311: every import from the offers core, the
  offer generator, the lot group tools, the offer photo worker and the proposals into a Facebook
  file that reaches the database. Six entries naming Facebook remain, listed above.
- With no static import left from the offers core into `facebook-auctions.ts`, that file may import
  the core. The rule that it must not (`facebook.md`) is gone.
- A new marketplace handler is a member of a group in `platform-module-registry.ts`, a line in the
  marketplace's own server module, and a call through the registry. It is never an import of the
  marketplace's file from the core.
- A test that calls the offers core loads the marketplaces through the registry on the first call
  that needs one. Nothing is set up for it.

## Amendment: listing handlers for Allegro and Delcampe (#3313)

Allegro and Delcampe each keep a category and a listing profile on the offer, and the offers core
called both by name at the same three moments: when an offer gains copies (work out its category
while it has none), when it is marked ready (the category register learns from it), and when its
screen is read (the listing card). `OfferListingHandlers` is that group, and both modules register
it.

- **Every module that registers the group is asked, in the list's order**, whatever platform the
  offer is on. That is what the core did: Allegro's function, then Delcampe's, each gated inside on
  its own platform's marker and a no-op for any other offer. The core calls
  `backfillOfferListingCategories`, `learnOfferListingCategories` and `readOfferListingConfigs`, and
  the list's order (Allegro, Delcampe, Facebook) is the order of the old calls.
- **The listing card stays one field per marketplace.** `OfferListingConfigs` has `allegro` and
  `delcampe`, as the offer's detail has `allegroListing` and `delcampeListing`: the two agree on
  nothing but the idea of a named profile, so there is no shared shape to return.
- **The listing kit's marketplace section is asked of the module of the offer's platform**
  (`readListingKitSection`). Allegro is the one module with a section; the kit's field is still
  named `allegro`, since the Assistant reads it by that name.
- 11 entries left `MARKETPLACE_NAMED_FROM_CORE`. One Allegro entry remains,
  `offers/needs-action.ts → allegro-sync-rules.ts`, a pure rule read synchronously.

**Left for later**: Colnect. The cores import its files 18 times. Eleven are imports of pure rule
files (grades, links, collisions, market headlines, the buyer message target); seven reach the
database: `colnect.ts` (the condition map, `loadColnectConditionMap`, in five core files) and
`colnect-market.ts` (two). They are read models inside list queries, not calls at a moment of the
lifecycle, and want a group designed for them.

## Alternatives considered

- **A registry installed at start-up** (`instrumentation.ts` installs the handlers on `globalThis`).
  Every integration test file would have to install it too, a file that forgot would fail or skip
  the handlers, and the handlers would be the start-up copy of the code for the life of the process.
- **Self-registration**: a marketplace file calls `register()` when it is imported. Whether the
  handlers exist then depends on which files a route happened to import first.
- **The callers pass the handlers in.** Every screen action and Assistant operation that withdraws,
  deletes or edits an offer would have to name Facebook, which moves the naming up instead of
  removing it.
- **Generic lifecycle hooks** (an offer went up, an offer is leaving its platform). With one
  subscriber they would be the same calls under vaguer names, and each guard the core has today
  would have to move into the subscriber.
