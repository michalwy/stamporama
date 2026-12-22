import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// The lists of copies, moved to the handles in #3466: the page with its filters, orders and searches, the
// groups, the counts, and what a selection of copies is worth.
runsAsTheRestrictedRole("the lists of copies", [
  "agent-api-collection-reads.test.ts",
  "copies-list-sort.test.ts",
  "copy-card-holding-states.test.ts",
  "copy-duplicate-groups.test.ts",
  "copy-issue-groups.test.ts",
  "copy-location-groups.test.ts",
  "copy-open-offers.test.ts",
  "copy-search-carried-stamps.test.ts",
  "copy-search-fields.test.ts",
  "copy-select-all.test.ts",
  "inventory-availability-search.test.ts",
  "item-count.test.ts",
  "item-multi-filters.test.ts",
  "item-subtype-filter.test.ts",
  "multi-stamp-copies-list.test.ts",
  "multi-stamp-exclusion.test.ts",
  "not-on-open-offer.test.ts",
  "open-lot-cost-estimate.test.ts",
  "opening-value-spend.test.ts",
  "other-copies-card.test.ts",
  "overview-holdings.test.ts",
  "with-photos-filter.test.ts",
]);
