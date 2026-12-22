import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Sales, moved to the handles in #3469: the list, a sale's sets and their copies, its money, joining and
// moving, cancelling, and what a marketplace's order or the Agent API writes. The parcel, the buyer's link
// and the free extras are in `restricted-role-sale-parcels`.
runsAsTheRestrictedRole("sales", [
  "agent-api-sales.test.ts",
  "agent-api-sales-views.test.ts",
  "allegro-order-sale.test.ts",
  "colnect-order.test.ts",
  "dashboard-sales.test.ts",
  "delcampe-order.test.ts",
  "facebook-post-early-sale.test.ts",
  "facebook-sales.test.ts",
  "phone-offer-sale.test.ts",
  "phone-sales.test.ts",
  "profit-and-loss.test.ts",
  "sale-api-review.test.ts",
  "sale-attachments.test.ts",
  "sale-buyer-paid-currency.test.ts",
  "sale-cancel.test.ts",
  "sale-copies-on-no-offer.test.ts",
  "sale-lines-sent-sale.test.ts",
  "sale-list-tracking.test.ts",
  "sale-merge.test.ts",
  "sale-move.test.ts",
  "sale-note.test.ts",
  "sale-other-platform-sets.test.ts",
  "sale-profit.test.ts",
  "sale-remove-sets.test.ts",
  "sale-search-fields.test.ts",
  "sale-stock-copies-search.test.ts",
]);
