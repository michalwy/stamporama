import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// The stamps, moved to the handles in #3464: the records, the lists and searches that read them, and the
// statements written by hand behind these. `stamp-numbers` has the trigger that numbers a stamp and counts
// on in the collection's row, `exact-search` and `catalogue-search-fold` the ones that keep the searched
// names.
runsAsTheRestrictedRole("stamps", [
  "agent-api-sizes.test.ts",
  "agent-api-translations.test.ts",
  "catalog-search-scope.test.ts",
  "catalogue-search-fold.test.ts",
  "completeness-filter.test.ts",
  "entity-numbers.test.ts",
  "exact-search.test.ts",
  "held-filter.test.ts",
  "stamp-copy-counts.test.ts",
  "stamp-delete-photo-files.test.ts",
  "stamp-numbers.test.ts",
  "stamp-picker-search.test.ts",
  "stamp-search-fields.test.ts",
  "stamp-selection.test.ts",
  "stamp-subtype-write.test.ts",
  "stamp-umbrella-behaviour.test.ts",
  "stamps.test.ts",
  "still-valid-postage.test.ts",
  "translation-gaps.test.ts",
  "year-range-filter.test.ts",
]);
