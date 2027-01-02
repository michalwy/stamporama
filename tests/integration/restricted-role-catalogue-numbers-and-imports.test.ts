import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// The catalogue's numbers, its duplicates and what comes in and goes out in bulk, moved to the handles in
// #3464. `catalog-sort-key` has the recomputation, a statement written by hand over all of a collection's
// numbers.
runsAsTheRestrictedRole("catalogue numbers and imports", [
  "agent-api-batch-writes.test.ts",
  "agent-api-catalog-edits.test.ts",
  "agent-api-catalog-resolve.test.ts",
  "agent-api-catalogue-export.test.ts",
  "agent-api-import-checklists.test.ts",
  "agent-api-import-issue-formats.test.ts",
  "agent-api-import-issue-stamps-variants.test.ts",
  "agent-api-import-issues-translations.test.ts",
  "agent-api-import-revert.test.ts",
  "agent-api-import-stamp-attributes.test.ts",
  "agent-api-stamp-attribute-values.test.ts",
  "agent-api-import-stamp-names.test.ts",
  "agent-api-imports.test.ts",
  "agent-api-prefix-joined.test.ts",
  "catalog-import.test.ts",
  "catalog-prefix-joined.test.ts",
  "catalog-sort-key.test.ts",
  "collection-references.test.ts",
  "duplicate-catalog.test.ts",
]);
