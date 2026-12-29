import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// The checklists, moved to the handles in #3463. `agent-api-checklist-updates` covers the many-checklists
// core, whose savepoints are statements written by hand.
runsAsTheRestrictedRole("checklists", [
  "agent-api-checklist-types.test.ts",
  "agent-api-checklist-updates.test.ts",
  "agent-api-checklists.test.ts",
  "checklist-follows-issue-order.test.ts",
  "checklist-series-members.test.ts",
  "checklist-stamp-order.test.ts",
  "checklist-variant-rollup.test.ts",
  "issue-format-series.test.ts",
  "spanning-checklists.test.ts",
  "specialised-checklists.test.ts",
]);
