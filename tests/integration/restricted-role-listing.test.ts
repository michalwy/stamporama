import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Preparing offers for a marketplace (#3468): what a listing says and what is missing from it, the queue
// of offers to list, their titles and languages, and what turned out different after listing.
runsAsTheRestrictedRole("listing", [
  "checklist-branch-scopes.test.ts",
  "listing-colnect-filter.test.ts",
  "new-offer-checklist-slots.test.ts",
  "offer-fix-everything.test.ts",
  "offer-listing-date.test.ts",
  "offer-listing-drift.test.ts",
  "offer-listing-faults.test.ts",
  "offer-listing-issue-format.test.ts",
  "offer-listing-kit.test.ts",
  "offer-listing-multi-stamp.test.ts",
  "offer-listing-text.test.ts",
  "offer-listing-type.test.ts",
  "offer-listing-unknown-variant.test.ts",
  "offer-listing-workspace.test.ts",
  "offer-market-trend.test.ts",
  "offer-prepare.test.ts",
  "offer-ready-gate.test.ts",
  "offer-refresh.test.ts",
  "offer-title-language.test.ts",
  "order-summary-language.test.ts",
]);
