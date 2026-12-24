import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// The background work itself (#3473): the lease, the queues several processes share and what wakes them, the
// worker, and moving stored files.
runsAsTheRestrictedRole("background work", [
  "background-lease.test.ts",
  "job-classes.test.ts",
  "job-timing.test.ts",
  "jobs-now.test.ts",
  "queue-load.test.ts",
  "queue-wakeups.test.ts",
  "shared-queue.test.ts",
  "stored-files-move.test.ts",
  "when-due.test.ts",
  "worker.test.ts",
]);
