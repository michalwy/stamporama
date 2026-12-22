import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Offers, moved to the handles in #3468: the list with its filters and search, an offer's sets and their
// copies, its price and state, withdrawing it, and what a sale or another offer does to it. Preparing one
// for a marketplace is in `restricted-role-listing`, its photos in `restricted-role-offer-photos`.
runsAsTheRestrictedRole("offers", [
  "agent-api-offer-withdraw.test.ts",
  "agent-api-offers.test.ts",
  "dashboard-offers.test.ts",
  "listed-elsewhere.test.ts",
  "offer-activation-price.test.ts",
  "offer-bulk-sale.test.ts",
  "offer-compose-targets.test.ts",
  "offer-cost-why-missing.test.ts",
  "offer-duplicate.test.ts",
  "offer-earlier-offers.test.ts",
  "offer-ended-auction.test.ts",
  "offer-filter-counts.test.ts",
  "offer-list-assistant.test.ts",
  "offer-listed-url.test.ts",
  "offer-number.test.ts",
  "offer-outside-writes.test.ts",
  "offer-owned-composition.test.ts",
  "offer-pending.test.ts",
  "offer-platform-sale.test.ts",
  "offer-prepared-sold-elsewhere.test.ts",
  "offer-remove-sold-elsewhere.test.ts",
  "offer-search.test.ts",
  "offer-search-fields.test.ts",
  "offer-set-label.test.ts",
  "offer-set-ordering.test.ts",
  "offer-set-value.test.ts",
  "offer-umbrella-collisions.test.ts",
  "opening-value-offer-cost.test.ts",
  "sellable-offer-naming.test.ts",
]);
