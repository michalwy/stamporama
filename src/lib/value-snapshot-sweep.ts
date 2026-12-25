import "server-only";
import { periodicJob } from "./platform/jobs";
import { recordValueSnapshots } from "./value-snapshots";
import { logInfo } from "./platform/server-log";

// The periodic pass behind the daily value snapshots (#652), listed in `instrumentation-node.ts`:
// hourly, by whichever process asks first. Hourly rather than daily so a day's row is written even when
// the app runs for only part of it, and so the row that stands for a day is the last pass of that day;
// each pass after the first only updates it (`recordCollectionValueSnapshot` is idempotent per day).
// The registry (`platform/jobs.ts`) keeps a slow pass from being overlapped by the next tick.

export const valueSnapshotSweep = periodicJob({
  id: "value-snapshots",
  tag: "value-snapshots",
  class: "housekeeping",
  firstRunAfterMs: 75_000,
  everyMs: 60 * 60 * 1000,
  failure: "pass failed",
  async run() {
    const pass = await recordValueSnapshots();
    // Quiet on the hourly updates; says something when a day's first rows land or a collection fails.
    if (pass.created > 0 || pass.failed > 0) {
      logInfo(
        `[value-snapshots] ${pass.recorded} collection(s) recorded (${pass.created} new day), ` +
          `${pass.areaRows} area row(s), ${pass.failed} failed`
      );
    }
  },
});
