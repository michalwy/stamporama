import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Allegro, moved to the handles in #3472: connecting an account and keeping its tokens, the sync and the
// event poll with the accounts read side by side. An offer's category and form are run with the platforms, a
// sale made from an order with the sales.
runsAsTheRestrictedRole("Allegro", [
  "allegro-accounts-in-parallel.test.ts",
  "allegro-code-flow-session.test.ts",
  "allegro-pending-flows.test.ts",
  "allegro-rejected-token.test.ts",
  "allegro-token-refresh.test.ts",
]);
