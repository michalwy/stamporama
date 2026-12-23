import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Purchases and the packing supplies bought with them, moved to the handles in #3467: the list and a
// purchase's page, its expenses, note, photos and noted stamps, what it cost and what came back of it.
// The lots and the copies in them are in `restricted-role-purchase-lots`.
runsAsTheRestrictedRole("purchases", [
  "agent-api-purchases.test.ts",
  "dashboard-incoming-purchases.test.ts",
  "intake-list-copy-count.test.ts",
  "intake-list-party-filters.test.ts",
  "intake-list-to-identify.test.ts",
  "opening-balance.test.ts",
  "packing-supplies.test.ts",
  "phone-purchase.test.ts",
  "purchase-completed.test.ts",
  "purchase-cost-to-catalog.test.ts",
  "purchase-lot-state-filter.test.ts",
  "purchase-and-sale-paging.test.ts",
  "purchase-note.test.ts",
  "purchase-photos.test.ts",
  "purchase-return.test.ts",
  "purchase-spend.test.ts",
  "purchase-touched-lots.test.ts",
  "supply-own-uses.test.ts",
]);
