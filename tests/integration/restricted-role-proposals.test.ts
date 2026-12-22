import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Proposals, moved to the handles in #3469: the lots, the message and the document, the link its buyer
// opens and picks by, and selling or deleting one.
runsAsTheRestrictedRole("proposals", [
  "agent-api-proposal-delete.test.ts",
  "agent-api-proposal-from-post.test.ts",
  "agent-api-proposals.test.ts",
  "phone-post-proposal.test.ts",
  "phone-proposal-moves.test.ts",
  "phone-proposals.test.ts",
  "proposal-buyer-picks.test.ts",
  "proposal-delete.test.ts",
  "proposal-fixed.test.ts",
  "proposal-from-post.test.ts",
  "proposal-handout.test.ts",
  "proposal-lot-tools.test.ts",
  "proposal-new-lots.test.ts",
  "proposal-sale.test.ts",
  "proposals.test.ts",
]);
