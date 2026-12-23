import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Followed auctions, moved to the handles in #3470: the watchlist and its filters, lots and what is in them,
// bids and ceilings, how a lot ended, settling into a purchase, capturing a listing, the day's reminder, and
// what the Agent API reads and writes.
runsAsTheRestrictedRole("auctions", [
  "agent-api-auction-outcome.test.ts",
  "agent-api-auction-review.test.ts",
  "agent-api-auction-writes.test.ts",
  "agent-api-auctions.test.ts",
  "agent-api-bid-recommendation.test.ts",
  "auction-api-review.test.ts",
  "auction-capture.test.ts",
  "auction-ceiling-follows-bid.test.ts",
  "auction-duplicates.test.ts",
  "auction-list-search.test.ts",
  "auction-lot-anchors.test.ts",
  "auction-lot-composition.test.ts",
  "auction-lot-condition-range.test.ts",
  "auction-lot-line-holdings.test.ts",
  "auction-lot-not-stamps.test.ts",
  "auction-lot-paging.test.ts",
  "auction-lot-tags.test.ts",
  "auction-party-facets.test.ts",
  "auction-reminder.test.ts",
  "auction-sale-finish.test.ts",
  "auction-sale-search-fields.test.ts",
  "auction-settlement.test.ts",
  "auction-tracking.test.ts",
  "dashboard-auctions.test.ts",
]);
