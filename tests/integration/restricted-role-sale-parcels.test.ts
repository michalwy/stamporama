import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// What a sale sends and what its buyer sees, moved to the handles in #3469: carriers and shipping options,
// packing and its supplies, the free extras, the message, the summary, and the link by which the buyer
// chooses a copy.
runsAsTheRestrictedRole("sale parcels", [
  "agent-api-free-extras.test.ts",
  "agent-api-shipping.test.ts",
  "ai-buyer-message.test.ts",
  "buyer-page-by-link.test.ts",
  "carrier-tracking.test.ts",
  "envelopes.test.ts",
  "packing-cards.test.ts",
  "packing-look-alikes.test.ts",
  "past-letters.test.ts",
  "postage-stamps.test.ts",
  "purchase-postage.test.ts",
  "sale-buyer-message.test.ts",
  "sale-copies-packed.test.ts",
  "sale-free-extras.test.ts",
  "sale-free-extras-filters.test.ts",
  "sale-free-extras-series.test.ts",
  "sale-line-set-choice.test.ts",
  "sale-order-summary.test.ts",
  "sale-packing.test.ts",
  "sale-sent-as.test.ts",
  "sale-share.test.ts",
  "sale-supplies.test.ts",
  "service-supplies.test.ts",
  "share-link-visits.test.ts",
  "shipping-options-domain.test.ts",
]);
