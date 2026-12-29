# Overview Screen

The collection Overview at `/c/[collectionSlug]` — the holdings, financial and progress picture
(#397; built by #649–#651, holdings #1398).

## The screen

- **The screen is an entry point, never a reports area** (#397). Three sections on one screen —
  **Holdings** (how many copies, #1398), **Value** (money) and **Progress** (coverage, growth,
  gaps) — as tiles, and **every tile
  links into the list screen that holds the underlying rows with the filter applied**. No
  `/reports` tree, no new sidebar section, and nothing operational: the action-items bell (#367)
  already aggregates what needs doing, and a dashboard repeating it would be a second version of
  the same list drifting apart from it. **The operational half was reversed on 2026-10-11** (#1808,
  [ADR-0067](../decisions/0067-operational-dashboard.md)): a separate Dashboard screen
  (`dashboard.md`), its groups reading the bell's own sources where they overlap so the drift is
  prevented. The Overview itself still carries nothing operational. The links are ordinary URL filters the target screens
  already parse (`/offers?state=active`, `/issues?areaId=…`, `/inventory?sortBy=created`), so a
  tile and its screen cannot disagree about what the figure ranges over — which is also why each
  figure is computed over the target's **default scope** (holdings over `excludeGone`, exposure
  over the watchlist's open lots, asking over `state=active` exactly).

  **One tile opens a screen that is not a list**: *Realized profit and loss* opens
  `/sales/profit-and-loss` (#1305), because no list holds a profit — the Sales list was deliberately
  left without a profit column (#168), and the collector chose a dedicated screen over adding one
  (2026-09-15). It sits under Sales rather than a `/reports` tree, and is reached from the tile, not
  the sidebar. The agreement the rule above protects still holds, by construction rather than by a
  shared URL filter: the screen's default scope is every sale, and both it and the tile read
  `listSaleProfitRows` (`sales/sale-profit.ts`).

  **The holdings tile opens the collection structure screen** (#1401,
  [ADR-0056](../decisions/0056-collection-structure-screen.md)), `/inventory/structure` — the one
  departure from #397's *one screen*, decided in #1399 and recorded in the ADR. It is kept from
  becoming the second list #397 guarded against by one rule: **it states counts and never lists a
  copy**, and every count is a link to the Copies list under exactly the filters that produce it. The
  tile's own figures, its total included (an inner link since #1401), still open the Copies list.
  **Since #1711 it also has a sidebar entry**, nested under Overview as the Overview's breakdown — the
  collector uses it on its own. The address stays under `/inventory`, so `nav-sections.ts` names it
  in `SECTIONLESS_ROUTES`: its entry is outside every section, and the Collection section must not
  open or carry the active tint for it. The Inventory entry yields the branch through `isActive`'s
  `except`.

- **Aggregate here, detail elsewhere** (#397). The section reads — `getOverviewHoldings`,
  `getOverviewValue` and `getOverviewProgress` in `src/lib/overview.ts`, one API route each under
  `overview/holdings|value|progress` so each section loads and skeletons on its own — are compositions of
  reads that already exist (`getHoldingsValuation`, `offersSummary`, `auctionLotExposure`,
  `realizedProfit`, `summarizePurchaseReturn`, `listIssueGroupCompleteness`),
  never re-derived arithmetic. The tile arithmetic that is new (growth series, checklist tally,
  area rollup, purchase classification) is pure in `src/lib/overview-rules.ts`, unit-tested
  without Prisma.

## Holdings and the structure screen

- **Holdings is counts, and every count is the Copies list's own** (#1398). The collector wanted
  what he simply *has* — how many copies, in collection, for sale, for trade, on their way in — as
  the first thing on the screen, so it is its own section above Value, one wide tile rather than a
  grid: the total, then *Disposition* (in collection, for sale, for trade) and *In intake* (ordered,
  in transit, to sort). **No values** — what the copies are worth is the Value section's, and a
  second figure for it would drift. The figures are declared once, `HOLDINGS_FIGURES`
  (`overview-rules.ts`), each a narrowing of the Copies list; `getOverviewHoldings` counts each with
  **`countItems`** — the list's own count — over the list's default scope (`holdingsFigureFilters`:
  `excludeGone`, disposed hidden), so the rules every count keeps (no longer held left out, #396; a
  multi-stamp piece is one copy, #745) come with the list rather than being restated. **The
  dispositions overlap** — a copy can be in the collection and for sale at once — and the tile says
  so under them, #519's point on the issue page's completeness card; the intake rows are one
  delivery state each and cannot. Its own route and query (`overview/holdings`), like the other two
  sections.
  - **The links are exact, overriding the Copies list's remembered filters** — settled with the
    collector on 2026-09-26. The list reads a filter from the URL where the URL names it and from
    memory otherwise (#693, #143), so a link naming only `forSale=true` would open onto whatever
    condition, tag or area was left set, and the figure would disagree with the rows. So
    `exactCopiesListHref` (`inventory/copies-list-filters.ts`, beside the `REMEMBERED_FILTER_KEYS`
    it moved out of the panel to hold) names every remembered filter empty, the platform worklist
    empty and area and year `all` — the list's own *Reset filters* spelling — at the cost of the
    remembered narrowing, which the collector accepted. `tests/unit/overview-holdings.test.ts`
    reads every figure's link back through `readItemFilters` and compares it with what was counted.
    **The other tiles' links still name only their own filter**; the choice was asked about this
    tile, not extended to them.

- **The structure screen counts through the Copies list's own query** (#1401; ADR-0056). The held
  copies along one of nine dimensions (disposition with the intake stages, condition, certificate,
  format, subtype, area, year of issue, tags, storage location), or two crossed, with a drill-down.
  Where the pieces are:
  - **The screen's address is a Copies list address.** Its filters, the rail's area and year, the
    dimensions (`rows`, `cols`) and the drill-down (`steps`) all ride in the URL under the list's own
    names, and nothing is remembered — so the screen opened from the tile shows the tile's total.
    `copiesListQueryParams` (`copies-list-url.ts`, pure) translates such an address into what a Copies
    route reads (`areaId` into a subtree under the *+ sub-areas* switch, a decade into the year
    filter, `locationExact` from the location switch, the catalogue number out of the search box), the
    same translation the panel's filter memo makes; the route hands the list routes' own
    `readItemFilters` to `getCollectionStructure` (`collection-structure.ts`), since `src/lib` does not
    import from `src/app`.
  - **One scan, counted in memory** (`listItemStructureFacts`, `holdings/value-summaries.ts`, through `buildItemWhere`),
    the facets' reason: area, year and subtype live on the stamp and tags on a join table, and a copy
    counts in several segments of the overlapping dimensions. The arithmetic is pure in
    `collection-structure-rules.ts`: `structureSegments` builds each dimension's segments, each with a
    `match` and the Copies list `params` that select it; `tabulateStructure` counts a copy in every
    segment it matches and in the total once.
  - **A segment only ever narrows what the screen shows** — the invariant that makes a count equal its
    link. A dimension the screen is filtered on offers the values the filter admits; a tree offers the
    levels under the node in force (with *this area only*, the node itself — a child would select
    copies the screen does not show); an *all-of-several* tag filter's segments restate the filter.
    `tests/integration/collection-structure.test.ts` follows every heading, cell and total of every
    view it builds to its link and counts the list there — break a segment's `match` or `params` and
    it fails (checked when it was written).
  - **A multi-stamp copy is read off its leading stamp** for area, year and subtype, as the list's
    filters are — settled with the collector on 2026-09-27 against #1399's wording, because the
    alternative was changing what the list's area filter means for everything else that reads it.
  - **A drill-down step is a filter.** It writes the parameters the bar would and records what they
    replaced (`StructureStep.prev`), so the breadcrumb undoes a step exactly (`stepBackUpdates`).
  - **What it cannot link, it says in words**: the overlap note on disposition, area and tags
    (`STRUCTURE_OVERLAP_NOTE`), and a sentence when some copies fall in no row (copies filed on a
    narrowed area itself). Never a number — "the rest" is no filter the list can apply, the reason
    *Other* is not a link on the Value chart.
  - Its queries sit under the `inventory` root, not `overview`, so a copy edit refreshes it.
  - **Every count carries its copies' values** (#1402): catalogue value, market value and cost, with
    the opening value beside the cost where some copies came from an opening balance. The same scan
    selects `HOLDINGS_ROW_SELECT`, and `listItemStructureFacts` hands back `makeHoldingsSummarizer`'s
    summarize — the copies valued once, any subset stated by aggregation — so a segment's figures are
    the ones the Copies list's own bar (`getHoldingsValuation`) states at its link, and with no filter
    the total's are the Overview's *Holdings value* (the held sets agree: `isHeld` rejects what the
    list's default hides and more). `tabulateStructure` takes the values as a function of the copies
    a count counts, so a value follows its count into every overlapping segment and the total holds
    it once. The integration suite compares every heading, cell and total with `getHoldingsValuation`
    under its link, less the write-off count, which that read widens with the disposed copies (#396).
  - **Cost is money spent, the opening value apart** — settled with the collector on 2026-09-27
    against #1402's *"the cost basis used for profit and loss"*, which would have added the two and
    disagreed with the Overview wherever an opening balance exists (#1324).
  - **A gap is a number and a reason, never a zero**: each figure is marked `+N` with the copies it
    leaves out and says why on hover (`structureValueGaps`) — settled with the collector on
    2026-09-27 over writing the reasons into every cell. A copy counted but not in hand (never
    arrived, damaged) is in none of the three and named as such.
  - **The table is set at the app's body size** (#1712, 2026-10-09): counts, headings and totals at
    `0.875rem`, the value lines one step under at `0.8125rem` — the sidebar's entry and child sizes.
    At the caption size it was hard to read on a large window. A wide table scrolls inside its own
    frame rather than shrinking the type back.

## Value and profit

- **One allocation pass, grouped** — `realizedProceedsByGroup` (`sales/sale-profit.ts`) exists for the
  purchase-ROI tile: the per-purchase question over every purchase at once, where calling
  `realizedProceedsForItems` per purchase would load every touched sale once per purchase (the
  N+1 #650 forbids; #174's shape). The single-item-set read now delegates to it, so the
  whole-line-carried rule (`attributeLineToPurchase`) is judged per group and cannot drift
  between the two.

- **Realized profit is the sale screens added up** (#168). `realizedProfit` (`sales/sale-profit.ts`) runs
  every sale through the same `profitOfSales` the sale screen reads and sums the figures with
  `sumProfitFigures` (`sale-profit.ts`), so the tile and the screens agree by construction — which is
  why the tile's figure moved when #168 landed. Before it, the tile took **every** sold copy's
  proceeds and subtracted only the **known** costs, so a copy with its cost pending counted as pure
  profit and a sale with no exchange rate was read at a rate of 1. Settled with the collector on
  2026-09-15: one rule, and a copy that cannot be counted — no rate, cost pending, no cost, an
  unsplittable share — is left out of **both** sides and counted by why on the tile. Purchase ROI
  (`realizedProceedsByGroup`) still attributes proceeds without the no-rate exclusion; it answers a
  per-order question and was not part of #168. **Opening balances are not purchases**: the ROI tally
  reads purchase lots only, and the holdings tile names an opening value beside the cost and measures
  the surplus against both (#1324, see `purchases-and-intake.md`). Since #1305 `realizedProfit` sums
  `listSaleProfitRows`, the per-sale read the profit and loss screen lists, so the tile and that
  screen's all-dates total are one read. **The differences are an open lot's estimate** (#1814): a
  sale's own screen counts such a copy at its estimated cost, while `listSaleProfitRows` (and so the
  tile) keeps it pending — the two agree again once the lot closes; **and a copy with no cost
  recorded** (#1875), which the sale's screen counts at none and marks incomplete while the tile
  leaves it out — they agree once its cost is set.

- **Honest gaps, everywhere** (#650/#651). Unpriced and unconvertible rows are counted apart on
  the tiles, never silently dropped — `offer-summary.ts`'s own separation. Catalogue value and
  market value are never summed into one figure; asking (money in) and auction exposure (money
  out) are stated side by side for the same reason. A collecting goal with no position yet is
  counted apart, never 0% or 100% — coverage is only meaningful where a checklist defines the
  denominator. An empty tile says what would fill it, not "0" (#649).

## Progress

- **Coverage is per collecting goal** (#3156, the owner's "Tak" of 2026-12-13, after #3146 made
  completeness a goal's only). The Progress section's first tile, *Collecting goals*, is
  `summariseGoalCoverage` (`overview-rules.ts`) over `getGoalBoard`: per goal, positions held (any
  status but *missing*, the Completeness screen's "held") of all positions, **worst-covered first**;
  each row opens that goal on `/completeness?goal=…`, the tile opens `/goals`. Paused goals and
  goals with no position yet are counted in the note, not listed. The per-area roll-up it
  replaced (`rollUpAreaCoverage`, #651/#1330) is gone, with its tests; areas no goal covers have no
  completeness here either.

- **The Checklists tile asks every checklist of the collection** (#3634), through the Copies list's
  `listIssueGroupCompleteness`. `rollUpCounts` / `rollUpStampIds` (`checklist-variant-rollup.ts`) walk
  the stamps under **one checklist's** members, never the copies counted: walking those per checklist
  was seconds of processor time, in which the process answered no other request.

- **A figure values only the copies it needs, and reads very many rows as JSON** (#3760). The tiles read
  every copy, stamp and checklist membership there is, so what each read asks per row is what the screen
  costs. What is asked for offers takes `offersAskingSummary`, never the summary that also values the
  copies; proceeds value only the lines that mix purchases (`realizedProceedsByGroup`); *Other* values
  only the copies outside the chosen areas. Lots and variant flags are read once each, not joined to
  every copy (`makeHoldingsSummarizer`, `readUnknownVariants`), and memberships through
  `readSeriesMembers`. How such a read is written:
  [`platform-prisma.md`](platform-prisma.md) § *Reading very many rows*.

- **The *Open wants* tile is gone** (#3133; ADR-0088), with the want list. Nothing replaced it: what
  a goal is still missing is read on the Goals screen.

- **Growth is event dates, no new storage** (#397): `Item.createdAt` / `Issue.createdAt` bucketed
  by UTC month in SQL (`date_trunc`), the window filled with zero months by the pure
  `buildGrowthSeries`. The value of the holdings on a past day is unrecoverable from current
  state — so it is recorded as it happens by #652's daily snapshots
  (`value-snapshots.ts`, [ADR-0053](../decisions/0053-daily-collection-value-snapshots.md)), taken
  from this screen's own Value reads at their own scopes so a snapshot and the tile read the same
  day cannot disagree. The chart over them is #653, below.

## Value over time, the areas chosen, tiles

- **Value over time reads stored rows only** (#653; ADR-0053). `getOverviewValueHistory`
  (`overview.ts`) returns every recorded snapshot row as written — never re-valued — through its own
  `overview/value-history` route and query, so the chart loads and fails apart from the tiles. The
  series rules are pure in `src/lib/value-history-rules.ts`: a **missing day breaks the line**
  (`splitIntoRuns`, nothing interpolated, a lone point drawn as a dot); **fewer than two days is a
  waiting state**, not an empty frame; days recorded under **another base currency are counted
  apart** and not plotted, since re-converting them at today's rate would be today's claim.
  The chart is catalogue value and acquisition cost on one zero-based axis — catalogue value is the
  Holdings tile's headline, and market value stays off it rather than being mixed in.
  - **The area split is lines, never stacked bands** — settled with the collector on #653, against
    the issue body's "stackable". An area row is its subtree and a stamp filed in two areas counts
    under both (ADR-0053 §3), so bands would claim a sum that does not hold. The split is over
    **top-level areas** that held a non-zero value on some day; a root with no row on a day (created
    later) breaks its own line there.
  - **The chart is the one element that is not a tile**: no list screen holds a history to link
    into, so the drawing is not a link. Since #1330 each **area name in the readout** is one, to
    `/inventory?areaId=…` — settled with the collector on 2026-09-16, the name rather than the line
    because a polyline is no target to aim at. Its split toggle is local state rather than URL
    state — a view of one card, not a filter of rows. **Plain SVG, no charting library** — a few
    polylines, a hover guide and a ResizeObserver width do not warrant a dependency (and so no ADR).

- **The collector chooses the areas the Overview breaks down by** (#1330), because a tree
  organised by continent makes the top level say nothing. Settled with the collector on
  2026-09-16:
  - **Saved for the collection, chosen on the Overview itself**: `CollectionOverviewArea` rows,
    read by `overview-areas.ts`, written by `saveOverviewAreasAction`, picked in
    `overview-areas-dialog.tsx`. **No rows is the default — top-level areas**, so a collection that
    never opens the control sees no change; a chosen area deleted cascades out of the choice.
  - **One place a choice meets the tree**: `resolveAreaBreakdown` (`overview-rules.ts`), read by
    `getOverviewValueHistory`. Until #3156 Coverage by area went through it too; coverage is now per
    collecting goal and ignores the choice.
  - **Any depth, each area its whole subtree, a nested pair allowed** — each its own line, nothing
    summed across overlapping lines.
  - **Other is everything under none of the chosen areas, and "reconcile" means nothing drops
    out**, not that the lines add up: a stamp filed in two chosen areas counts under both, so the
    lines can exceed the total. The arithmetic alternative (total minus the areas) was rejected — it
    goes wrong, even negative, on exactly those stamps. A copy linked into a chosen subtree by *any*
    of its links is not Other's (`copyIdsOutsideSubtrees`); a copy in no area is.
  - **Other has no history** on the chart. Snapshots record per-area subtrees, not "outside a
    choice", and it cannot be derived from them for the reason above. Recording it going forward was
    offered and declined: it is **today's figure, valued live** (`getHoldingsValuationOutsideAreas`,
    at the snapshot's own scope) and stated in the readout — the one figure the chart does not read
    from stored rows (ADR-0053 carries the note).
  - **Other is not a link** anywhere: no list filter selects "the rest", and a link to the
    unfiltered list would open rows other than the ones it counts.
  - **A chosen area's history reaches back as far as its rows do**; `historyFrom` is its first
    recorded day, and the chart draws a dotted marker there and reads earlier days as *not recorded
    yet* instead of zero. A chosen area is kept even if it never held value — the collector asked
    for it — where the top-level default still drops the all-zero ones.

- **Tiles are `RowLink` cards** (#557's overlay): the whole tile navigates, and an inner link —
  the exposure line to `/auctions`, a coverage row to its goal's Completeness — is lifted with `ROW_LINK_ABOVE`.
  Sections skeleton independently in their final geometry (#151), through their own two queries
  under the `["overview", collectionId, …]` key — its own root, so no list mutation invalidates
  it; the figures refresh on the shared stale clock.
