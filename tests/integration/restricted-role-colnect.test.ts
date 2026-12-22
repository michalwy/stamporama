import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Colnect, moved to the handles in #3472: which catalogue and grade is which, the item ids of stamps, the
// lists and what their exports differ in, and what a listing there is read from.
runsAsTheRestrictedRole("Colnect", [
  "agent-api-colnect-ids.test.ts",
  "agent-api-colnect-match.test.ts",
  "agent-api-colnect-move.test.ts",
  "colnect-attributes.test.ts",
  "colnect-backfill.test.ts",
  "colnect-condition-mapping.test.ts",
  "colnect-date.test.ts",
  "colnect-id-shared.test.ts",
  "colnect-list-apply.test.ts",
  "colnect-list-fix.test.ts",
  "colnect-list-report.test.ts",
  "colnect-list-sync.test.ts",
  "colnect-market.test.ts",
  "colnect-match.test.ts",
  "colnect-parent-line.test.ts",
]);
