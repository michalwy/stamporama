import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Valuation, moved to the handles in #3465: what a copy, a piece and a lot line are worth, what the market
// paid, the recorded prices of other people's auctions, the rates. `value-snapshots` has the hourly pass,
// which finds the collections as background work and records each one acting for it; `carrier-values` the
// pass at boot that does the same.
runsAsTheRestrictedRole("valuation", [
  "agent-api-price-observations.test.ts",
  "auction-lot-condition-range.test.ts",
  "carrier-values.test.ts",
  "certificate-statuses-domain.test.ts",
  "copy-candidate-stamps.test.ts",
  "estimated-value.test.ts",
  "exchange-rates.test.ts",
  "fault-reduction.test.ts",
  "market-anchoring.test.ts",
  "market-value.test.ts",
  "overview-chosen-areas.test.ts",
  "price-observations.test.ts",
  "value-modifier.test.ts",
  "value-snapshots.test.ts",
]);
