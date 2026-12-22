import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Facebook, moved to the handles in #3472: groups and their settings, auctions and quick buys, captioned
// lot photos and the queue they wait in, and the posts of one lot. Sales there are run with the sales.
runsAsTheRestrictedRole("Facebook", [
  "facebook-auctions.test.ts",
  "facebook-captioned-posts.test.ts",
  "facebook-groups.test.ts",
  "facebook-offer-shortcuts.test.ts",
  "facebook-single-posts.test.ts",
  "phone-facebook-bidding.test.ts",
]);
