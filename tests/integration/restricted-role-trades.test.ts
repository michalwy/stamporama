import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Trades, moved to the handles in #3470: the list, a trade's sections and lines, what it is worth, the
// copies that would answer a line, closing it into a purchase, and the link by which the partner reads the
// list and answers.
runsAsTheRestrictedRole("trades", [
  "agent-api-trades.test.ts",
  "colnect-list-import.test.ts",
  "contact-page-trades.test.ts",
  "dashboard-trades.test.ts",
  "partner-page-by-link.test.ts",
  "share-link-errors.test.ts",
  "trade-closing-purchase.test.ts",
  "trade-feedback.test.ts",
  "trade-give-resolution.test.ts",
  "trade-line-actions.test.ts",
  "trade-proposals.test.ts",
  "trade-reservation.test.ts",
  "trade-share.test.ts",
  "trade-share-language.test.ts",
  "trades.test.ts",
]);
