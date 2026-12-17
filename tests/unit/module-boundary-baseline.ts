// The checked-in baselines of the module boundary test (#3299, `module-boundary.test.ts`).
//
// **Both lists may only shrink.** Each holds what was true on `main` when the test landed
// (2026-12-17). An entry that no longer exists fails the test, so it is removed in the same pull
// request that removed the import. An entry is **never** added to make a new feature pass: only
// with a decision recorded in its issue, named in a comment beside the entry
// (`docs/agents/platform.md`, *Module boundaries*).
//
// Pure on purpose: no imports.

/**
 * Files outside `src/lib` that import the database client (`src/lib/db.ts`, or a `@prisma/*`
 * package at runtime). Everywhere else the database is reached through `src/lib`. A type-only
 * import does not count, and neither does a value import of the generated `Prisma` namespace for
 * its error classes: that loads no client of its own.
 */
export const DATABASE_CLIENT_OUTSIDE_LIB: readonly string[] = [
  "src/app/actions/ai-suggestions.ts",
  "src/app/actions/duplicate-catalog.ts",
  "src/app/actions/exchange-rates.ts",
  "src/app/api/allegro/callback/route.ts",
  "src/app/api/collections/[collectionId]/conversation-entries/[entryId]/attachments/route.ts",
  "src/app/api/collections/[collectionId]/sales/[saleId]/attachments/route.ts",
  "src/app/o/[collectionSlug]/[offerNo]/page.tsx",
];

/**
 * Runtime imports inside `src/lib` from a lower module to a higher one (`src/lib/modules.ts`,
 * ADR-0092), as `[importing file, imported file]` below `src/lib`, sorted. An import of a shared
 * contract is never upward and is not here; nor are the offers and sales imports of a named
 * marketplace, which `MARKETPLACE_NAMED_FROM_CORE` in `modules.ts` records.
 *
 * On 2026-12-17: 104 entries, of which 51 import a file that reaches database code and 53 a pure
 * file. Most of the 51 are list read models inside a low module's core file (`issues.ts` and
 * `stamps.ts` reading copies, goals and values), which the hub splits address. A pure file here
 * that many low modules need is a candidate for `SHARED_CONTRACTS` instead — a decision for the
 * module map, made in its own issue.
 */
export const UPWARD_IMPORTS: readonly (readonly [from: string, to: string])[] =
  [
    ["album-ornament-store.ts", "platform-category.ts"],
    ["album-pictures.ts", "platform-category.ts"],
    ["area-vendor.ts", "copy-sort.ts"],
    ["areas.ts", "market-anchoring.ts"],
    ["areas.ts", "piece-valuation.ts"],
    ["areas.ts", "realization-ratio-cache.ts"],
    ["auctions.ts", "module-platform.ts"],
    ["auth.ts", "registration-server.ts"],
    ["auth.ts", "registration.ts"],
    ["carrier-values.ts", "platform-category.ts"],
    ["catalog-price.ts", "format-factor.ts"],
    ["catalog.ts", "realization-ratio-cache.ts"],
    ["catalog.ts", "realization-ratios.ts"],
    ["catalogue-export.ts", "agent-api/checklist-reads.ts"],
    ["catalogue-export.ts", "copy-counts.ts"],
    ["checklist-completeness.ts", "candidate-set-predicates.ts"],
    ["collecting-goal-reads.ts", "album-goal.ts"],
    ["completeness-screen-rules.ts", "collecting-goal-mark-rules.ts"],
    ["completeness-screen.ts", "collecting-goal-reads.ts"],
    ["contacts.ts", "facebook-profile-rules.ts"],
    ["contacts.ts", "facebook-sales.ts"],
    ["copies-collage-rules.ts", "offer-photo-config.ts"],
    ["copies-collage-rules.ts", "offer-set-order.ts"],
    ["copies-collage.ts", "offer-labels.ts"],
    ["copies-collage.ts", "offer-photo-checklists.ts"],
    ["copies-collage.ts", "offer-photo-config.ts"],
    ["copies-collage.ts", "offer-photo-generation.ts"],
    ["copies-collage.ts", "offer-photo-plan.ts"],
    // Re-keyed from `offers.ts` when it was split (#3301): the same import, in the file it moved to.
    ["copies-collage.ts", "offers/access.ts"],
    ["copy-edits-api.ts", "auction-review.ts"],
    ["copy-review.ts", "auction-review.ts"],
    // Moved with the code out of `items.ts` when it was split (#3307): the same imports, from the file
    // the Copies list row now lives in. Not new leaks.
    ["holdings/copy-list.ts", "purchase-kind.ts"],
    ["holdings/copy-list.ts", "trade-realisation-rules.ts"],
    ["holdings/copy-list.ts", "trade-rules.ts"],
    ["issue-list-params.ts", "collecting-goal-mark-rules.ts"],
    ["issue-run.ts", "intake-catalog-value.ts"],
    ["issues.ts", "certificate-statuses.ts"],
    ["issues.ts", "collecting-goal-facet-where.ts"],
    ["issues.ts", "collecting-goal-filter.ts"],
    ["issues.ts", "conditions.ts"],
    ["issues.ts", "copy-counts.ts"],
    ["issues.ts", "format-pricing.ts"],
    // Was `issues.ts → items.ts` (`allocateEntityNumber`), moved with the split (#3307).
    ["issues.ts", "holdings/copies.ts"],
    ["issues.ts", "item-candidates.ts"],
    ["issues.ts", "scanning-profiles.ts"],
    ["item-valuation.ts", "carrier-value.ts"],
    ["location-moves.ts", "purchase-kind.ts"],
    ["market-values.ts", "auction-line-condition.ts"],
    ["offer-generator.ts", "listed-elsewhere.ts"],
    ["opening-value.ts", "purchase-spend.ts"],
    ["photo-scales.ts", "item-number.ts"],
    ["photo-scales.ts", "offer-labels.ts"],
    ["photo-scales.ts", "scanning-profiles.ts"],
    ["photos.ts", "item-number.ts"],
    ["photos.ts", "tile-stamp-photo.ts"],
    ["photos.ts", "variant-classification.ts"],
    ["photos/collage.ts", "collage-label.ts"],
    ["photos/collage.ts", "collage-layout.ts"],
    ["photos/dhash.ts", "perceptual-hash.ts"],
    ["piece-prices.ts", "platform-category.ts"],
    ["price-observation.ts", "auction-lot.ts"],
    ["price-observations.ts", "auction-rules.ts"],
    ["price-observations.ts", "contacts.ts"],
    ["price-observations.ts", "platforms.ts"],
    ["pricing.ts", "exchange-rates.ts"],
    ["proposals.ts", "platforms.ts"],
    ["purchase-noted-stamps.ts", "collection-search.ts"],
    ["purchases.ts", "platforms.ts"],
    ["realization-ratios.ts", "auction-line-condition.ts"],
    ["sale-header-input.ts", "platforms.ts"],
    // Was `sales.ts → dashboard-sales-rules.ts`, moved with the split (#3306).
    ["sales/sale-list.ts", "dashboard-sales-rules.ts"],
    ["scan-sheets.ts", "ai-suggestions/progress.ts"],
    ["scan-sheets.ts", "ai-suggestions/queue.ts"],
    ["scan-sheets.ts", "ai-suggestions/tile-ai.ts"],
    ["scan-tiles.ts", "ai-suggestions/outcome.ts"],
    ["select-all.ts", "copy-groups.ts"],
    ["stamp-attributes.ts", "colnect-attributes.ts"],
    ["stamp-family.ts", "other-copies-rules.ts"],
    ["stamp-formats.ts", "item-condition.ts"],
    ["stamp-formats.ts", "piece-valuation.ts"],
    ["stamp-holdings.ts", "copy-counts.ts"],
    ["stamp-holdings.ts", "held-copies.ts"],
    ["stamp-holdings.ts", "location-path.ts"],
    ["stamp-issue-formats.ts", "colnect-attributes.ts"],
    ["stamp-measured-size.ts", "scanning-profiles.ts"],
    ["stamp-selection.ts", "platform-category.ts"],
    ["stamps.ts", "collecting-goal-facet-where.ts"],
    ["stamps.ts", "collecting-goal-filter.ts"],
    ["stamps.ts", "copy-counts.ts"],
    ["stamps.ts", "format-pricing.ts"],
    ["stamps.ts", "item-candidates.ts"],
    ["stamps.ts", "scanning-profiles.ts"],
    ["subtypes.ts", "item-candidates.ts"],
    ["tile-candidates.ts", "ai-suggestions/tile-ai.ts"],
    ["value-snapshots.ts", "auctions.ts"],
    // Re-keyed from `offers.ts` when it was split (#3301): the same import, in the file it moved to.
    ["value-snapshots.ts", "offers/summary.ts"],
    ["variant-price-cells.ts", "format-factor.ts"],
    ["variant-prices.ts", "certificate-statuses.ts"],
    ["variant-prices.ts", "conditions.ts"],
    ["variant-prices.ts", "format-pricing.ts"],
    ["variant-prices.ts", "offer-labels.ts"],
  ];

/**
 * Runtime imports from the shared screens folder (`src/app/c/[collectionSlug]/shared/`) into a
 * feature folder (any other folder directly under `src/app/c/[collectionSlug]/`), as
 * `[importing file below shared/, imported file below c/[collectionSlug]/]`, sorted (#3317).
 * `shared` is the screens' base: what several features draw. A feature's own dialog lives in its
 * feature folder, and what a shared file needs from a feature moves down into `shared` instead.
 *
 * On 2026-12-17: 68 imports; 41 after #3317 moved the scans card, the tile identify dialog and
 * chain and the issue-run dialog into `scans/`, `identify/` and `issue-run/`.
 */
export const SHARED_SCREENS_IMPORT_FEATURES: readonly (readonly [
  from: string,
  to: string,
])[] = [
  ["area-filter-sidebar.tsx", "goals/goal-facet-marks.tsx"],
  ["carrier-value-sections.tsx", "inventory/use-inventory-query.ts"],
  ["conversation-panel.tsx", "auctions/auction-format.ts"],
  ["copy-api-review-chip.tsx", "auctions/auction-format.ts"],
  ["intake-condition-dialog.tsx", "inventory/photo-editor.tsx"],
  ["intake-condition-dialog.tsx", "inventory/stamp-picker-shared.ts"],
  ["intake-condition-dialog.tsx", "inventory/use-inventory-query.ts"],
  [
    "intake-condition-dialog.tsx",
    "purchases/[purchaseId]/held-copies-compare-dialog.tsx",
  ],
  [
    "intake-condition-dialog.tsx",
    "purchases/[purchaseId]/held-copy-thumbs.tsx",
  ],
  [
    "intake-condition-dialog.tsx",
    "purchases/[purchaseId]/intake-catalog-value.tsx",
  ],
  [
    "intake-condition-dialog.tsx",
    "purchases/[purchaseId]/intake-goal-hints.tsx",
  ],
  [
    "intake-condition-dialog.tsx",
    "purchases/[purchaseId]/intake-holdings-line.tsx",
  ],
  ["intake-condition-dialog.tsx", "stamps/use-stamps-query.ts"],
  ["issue-view.tsx", "goals/goal-mark.tsx"],
  ["list-filter-sidebar.tsx", "goals/goal-facet-marks.tsx"],
  ["list-filter-sidebar.tsx", "goals/goal-filter-control.tsx"],
  ["list-view-specs.ts", "inventory/copies-list-filters.ts"],
  ["list-view-specs.ts", "offers/posts/posts-view-params.ts"],
  ["list-view-specs.ts", "purchases/intake-view-params.ts"],
  ["list-view-specs.ts", "supplies/supplies-view-params.ts"],
  ["packing-sheet.tsx", "inventory/photo-thumb.tsx"],
  ["photo-cover-walk-dialog.tsx", "inventory/photo-thumb.tsx"],
  ["photo-scale-list-dialog.tsx", "inventory/photo-thumb.tsx"],
  ["piece-stamp-thumb.tsx", "inventory/photo-thumb.tsx"],
  ["piece-stamp-thumb.tsx", "stamps/use-stamps-query.ts"],
  ["price-observation-sections.tsx", "auctions/use-auctions-query.ts"],
  ["price-observation-sections.tsx", "inventory/use-inventory-query.ts"],
  ["price-observation-sections.tsx", "purchases/purchase-contact-select.tsx"],
  ["quick-price-dialog.tsx", "inventory/photo-thumb.tsx"],
  [
    "quick-price-dialog.tsx",
    "purchases/[purchaseId]/intake-variant-prices.tsx",
  ],
  ["reference-compare-dialog.tsx", "inventory/photo-thumb.tsx"],
  ["reference-compare-dialog.tsx", "inventory/use-inventory-query.ts"],
  ["stamp-form-dialog.tsx", "inventory/photo-editor.tsx"],
  ["stamp-form-dialog.tsx", "issues/use-issues-query.ts"],
  ["tile-stamp-photo-field.tsx", "inventory/photo-thumb.tsx"],
  ["use-checklists-action.tsx", "issues/use-issues-query.ts"],
  ["use-edit-picked-stamp.tsx", "inventory/use-inventory-query.ts"],
  ["use-invalidate-stamps-and-issues.ts", "issues/use-issues-query.ts"],
  ["use-invalidate-stamps-and-issues.ts", "stamps/use-stamps-query.ts"],
  ["use-scans-query.ts", "purchases/use-purchases-query.ts"],
  ["year-filter-panel.tsx", "goals/goal-facet-marks.tsx"],
];
