import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// The areas and the issues, moved to the handles in #3464. The issue's stamp tree is in here: its moves
// and its order are the issue's.
runsAsTheRestrictedRole("areas and issues", [
  "agent-api-areas.test.ts",
  "agent-api-issue-catalogue-value.test.ts",
  "agent-api-issue-sheet.test.ts",
  "agent-api-issue-tree.test.ts",
  "agent-api-list-issues.test.ts",
  "agent-api-variant-tree.test.ts",
  "area-catalog-inheritance.test.ts",
  "area-prefix-identity.test.ts",
  "area-symbol-title.test.ts",
  "areas-domain.test.ts",
  "issue-catalog-number-grid.test.ts",
  "issue-catalogue-value-union.test.ts",
  "issue-format-filter.test.ts",
  "issue-run-values.test.ts",
  "issue-search-fields.test.ts",
  "issues-deletion.test.ts",
  "issues-move-area.test.ts",
  "issues-move-checklists.test.ts",
  "issues-pricing.test.ts",
  "issues-reparent.test.ts",
  "issues-stamp-order.test.ts",
  "issues-stamp-range-size.test.ts",
  "issues-variant-range.test.ts",
  "issues-variant-tree.test.ts",
  "parent-main-type-on-add.test.ts",
]);
