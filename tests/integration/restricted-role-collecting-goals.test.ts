import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// The collecting goals, moved to the handles in #3465: the goals with their lines, formats and ladders, the
// condition and certificate presets they name, and what they say about stamps and copies.
runsAsTheRestrictedRole("collecting goals", [
  "agent-api-goal-writes.test.ts",
  "agent-api-goals.test.ts",
  "album-goals.test.ts",
  "collecting-goal-formats.test.ts",
  "collecting-goals.test.ts",
  "goal-albums.test.ts",
  "goal-facets.test.ts",
]);
