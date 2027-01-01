import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// The catalogue prices, moved to the handles in #3464. `umbrella-prices` and `variant-price-grid-subtree`
// read a stamp's whole tree with statements written by hand.
runsAsTheRestrictedRole("catalogue prices", [
  "agent-api-catalog-prices.test.ts",
  "agent-api-catalogue-percentages.test.ts",
  "agent-api-missing-catalogue-prices.test.ts",
  "agent-api-pricing.test.ts",
  "agent-api-umbrella-main-type.test.ts",
  "catalog-price-mark.test.ts",
  "price-only-conditions.test.ts",
  "price-review.test.ts",
  "quick-catalog-price-single.test.ts",
  "quick-catalog-price-umbrella.test.ts",
  "umbrella-main-type.test.ts",
  "umbrella-prices.test.ts",
  "variant-price-grid-subtree.test.ts",
]);
