# ADR-0092: The Module Map of `src/lib`

## Status

Accepted, implemented in #3297. The owner decided the module list, the two splits below and the
way forward on 2026-12-17, after a review of the module boundaries measured on `main` at `dfc953d`.
This ADR writes the map down; **no file moves and no import changes**. The boundary ratchet test
that checks imports against it landed in #3299 (`tests/unit/module-boundary.test.ts`).

## Context

The vertical layering of the app is in good shape: screens call server actions and API routes,
those call `src/lib`, and `src/lib` never imports `src/app`. The horizontal boundaries are not.
`src/lib` is one flat folder of about 750 files plus a few subfolders, and a module is whatever
shares a name prefix. The prefixes collide: "lot" is a purchase lot in `lots.ts`, an offer lot in
`lot-builder.ts` and an auction lot in `lot-catalogue-fill.ts`. `AGENTS.md` asked for *explicit
module boundaries under `src/`*, and nothing a tool can read said what they were.

Every later step of the review needs that list first: the ratchet test (#3299), the splits of the
hub files (`collections.ts`, `offers.ts`, `sales.ts`, `items.ts`), one writer per shared table, and
the marketplace seam.

## Decisions

### 1. The map is a checked-in TypeScript file: `src/lib/modules.ts`

A pure file with no imports, so the unit suite and any script can read it. It holds:

- `LAYERS`, the layer order, and `MODULES`, each module with what it holds and its file name
  patterns;
- `FOLDERS`, the subfolders of `src/lib` whose every file belongs to one module;
- `FILES`, **the exception list**: flat files placed by hand because their name points at another
  module or at none;
- `SHARED_CONTRACTS` (§4) and `MARKETPLACE_NAMED_FROM_CORE` (§3);
- `moduleOf(path)`, the one function that answers *which module is this file in*.

A file is assigned by the first rule that applies: its folder, then `FILES`, then the **longest**
matching pattern. A pattern is a file name without its extension, and a trailing `*` makes it a
prefix. Longest-match rather than first-match means an entry like `collection-structure*` (holdings)
does not depend on its place in the list against `collection*` (shell), and two patterns of the same
length naming different modules for one file is an error.

`tests/unit/module-map.test.ts` fails when a file under `src/lib` has no module, when two patterns
tie, when a module is on no layer or on two, and when a list names a file that is not there. A new
file with an unknown prefix therefore fails the unit suite until it is given a module; there is no
catch-all.

A TypeScript file rather than JSON because the module names are a union type the ratchet test and
`layerOf` can rely on, and because the reasons belong next to the entries as comments.

### 2. Modules and layers

Lowest first. A module may import its own layer and the layers below it; modules on one layer are
peers.

| Layer | Modules |
| ---: | --- |
| 1 | platform, photos |
| 2 | catalog |
| 3 | valuation, holdings, goals |
| 4 | intake, offers, sales, trades, auctions, contacts, albums |
| 5 | colnect, allegro, delcampe, facebook, marketplace-shared |
| 6 | shell, phone, admin, ai, agent-api (composition) |

What each module holds is the `holds` line in `modules.ts`. The assignment started from the review's
appendix; this issue corrected individual files after reading their headers and their importers:

- `condition-price-fill.ts` (filling one condition's catalogue prices from another's) is catalog,
  not goals; `condition-price-only.ts` is holdings, by its `condition*` prefix, and a shared contract.
- `route-auth.ts` and `attachment-route.ts` are agent-api: they are the gate where a session and an
  Assistant token meet, imported only by routes, and as platform they pointed upward into the token
  and OAuth code.
- `free-extra-*` and `service-supplies.ts` (things put into a sale's parcel) are sales, not intake.
- `disposition-choice.ts`, `arriving-copy.ts` and `perceptual-hash.ts` (identification, taking a copy
  in, card scan hashes) are intake.
- `summary-figure.ts` and `collection-structure*` (copies counted) are holdings, not shell.
- `annotations.ts`, `compare-scale.ts` and `viewer-words.ts` (marking up and measuring pictures) are
  photos; `recent-entities.ts` and `list-views.ts` are shell beside `quick-jump` and `list-presets`;
  `template-copy-name.ts` is a platform utility.

### 3. Offers and sales are two modules; Facebook is a marketplace (the owner, 2026-12-17)

**Offers** is listing: offers, offer lots, listing texts and the listing kit, pricing strategies,
offer photos and collages. **Sales** is what happens after: sales, proposals, buyers, shipping,
share links, the conversation log, profit and loss. The topic file `offers.md` still covers both
areas; that is documentation, not the module map.

**Facebook is a marketplace module** like Colnect, Allegro and Delcampe, so the offers core names no
platform. Today the offers and sales modules import 31 named-marketplace files directly (offers
starts Facebook auctions and lot photos, calls the Allegro and Delcampe listing modules by name,
reads Colnect market rules; sales reads Facebook groups and Facebook sales). They are recorded, file
by file, in `MARKETPLACE_NAMED_FROM_CORE`, as exceptions **to be removed later** (the marketplace
registry steps of the review: offer state changes through the offers module, then a server-side
registry beside the pure one in `platform-modules.ts`). The ratchet test takes the list as its
starting baseline and only lets it shrink. **The list has been empty since #3313**
([ADR-0093](0093-server-side-platform-module-registry.md)) and takes no new entry: the cores ask the
registry.

### 4. Shared contracts

Some pure files are named after the module that owns them but are read far below it: a short number
(`quick-jump.ts`), the offer and proposal state machines, *this copy left through a trade*, the
marketplaces' pure rule table, the measuring helpers. Each is a fact any module may know without
depending on the module that owns it, so they are listed in `SHARED_CONTRACTS` and **any module may
import them whatever its layer**. A file is a shared contract only if it cannot reach the database
through any runtime import (a type-only import of Prisma's types is erased and does not count); the
ratchet test checks it. Layer-1 files are not listed, since every module may import them anyway.

`facebook-post-rules.ts` is a shared contract and not an exception: it is the pure rule of what a
post is, which offers and sales read to group offers, and it names no call into Facebook.
`colnect-market-rules.ts` joined it in #3313 for the same reason: the pure rule of what a kept
Colnect market read says, which the pricing facts read in the browser too (ADR-0093, second
amendment).

### 5. No big-bang move; folders come with the splits (the owner, 2026-12-17)

`src/lib` is **not** moved into module folders in one go. That would rewrite thousands of import
lines in `src` and the tests, and hundreds of file references in `docs/`, while many threads edit
the same files. The map with its test gives the enforcement now. Code moves into module folders
gradually: **a new file produced by splitting a big file goes into `src/lib/<module>/`**, and the
folder is added to `FOLDERS` in the same change. The existing folders (`agent-api/`,
`ai-suggestions/`, `demo/`, `mail/`, `photos/`, `storage/`) are mapped as they are.

### 6. Stay a monolith (the owner, 2026-12-17)

No microservices, no new lint or monorepo tool for boundaries, no message broker. The repository
already checks architecture rules with unit tests that walk the import graph
(`unit-suite-purity.test.ts`, `agent-api-operation-boundary.test.ts`), and the module checks follow
that pattern. The strongest property of the code is that a sale, its offer and its copies change in
one transaction; the map keeps that and makes the boundaries visible.

## The map today

Measured with the map as merged, over runtime imports (`import type` and type-only braces are not
edges) between the 921 `.ts` and `.tsx` files of `src/lib`:

- 1,800 imports cross a module boundary; 201 point upward.
- 65 of those go to a shared contract and 31 are the recorded marketplace exceptions.
- 54 more import some other pure file, and 51 reach database code. Most of the 51 are list read
  models inside a low module's core file (`issues.ts` and `stamps.ts` reading copies, goals and
  values), which the hub splits address.

These numbers are for orientation only; the ratchet test's baseline is the authority once it lands.

## Consequences

- A new file under `src/lib` with a prefix the map does not know fails the unit suite. The fix is a
  pattern on the right module or an entry in `FILES`, in the same change.
- *Respect the module boundaries under `src/`* (`AGENTS.md`) now has a definition, and since #3299
  `tests/unit/module-boundary.test.ts` checks imports against it (`platform.md`, *Module
  boundaries*).
- The `MARKETPLACE_NAMED_FROM_CORE` list shows how far the offers core is from naming no platform
  (empty since #3313).

## Amendment: the Prisma schema follows the map (#3305)

The owner decided on 2026-12-17 to split `prisma/schema.prisma` (9,726 lines, 216 models, the most
edited file in the repository) into files. It uses Prisma's multi-file schema: `prisma.config.ts`
sets `schema: "prisma"`, `prisma/schema.prisma` keeps the generator and the datasource, and the
models live in `prisma/models/<module>.prisma`, one file per module of this map. Migrations stay in
`prisma/migrations/`, beside the root file.

- **A table goes in the file of the module that mainly writes it** — measured, when the split was
  made, as the module with the most `create`/`update`/`upsert`/`delete` call sites on that delegate
  under `src/lib`, leaving out `admin`, whose demo data and collection deletion write nearly every
  table. A table nothing writes through its delegate goes beside its parent. **An enum sits beside
  its main user.**
- Where the count and the map's own `holds` line disagree, the map wins: `Item` is in
  `holdings` and `Photo` in `photos`, although `intake` writes both more often; the authentication
  tables (`User`, `Session`, `Account`, `Verification`) are `platform`.
- The split changed no model: `prisma migrate diff` from the single file to the folder is empty, and
  the generated client differs only in the order of its declarations.
- `tests/unit/prisma-schema-layout.test.ts` holds the shape (the root file has no models; every other
  file is named after a module); tests that read the schema as text go through
  `tests/fixtures/prisma-schema.ts`.

## Alternatives considered

- **A JSON manifest.** Readable by any tool, but no union type for module names and no room for the
  reasons beside the entries.
- **First-match rule order.** Simpler to evaluate, but the result would depend on where an entry
  sits; longest-match makes each pattern mean the same wherever it is written.
- **A catch-all module for unmatched files.** It would make the *every file has a module* check
  pass by definition and turn the map back into prose.
- **Moving files into module folders first.** Rejected by the owner (§5).
- **An ESLint boundaries plugin or a monorepo tool.** Rejected by the owner (§6); a new dependency
  would also need its own ADR.
