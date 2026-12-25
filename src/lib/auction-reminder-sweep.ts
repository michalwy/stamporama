import "server-only";
import { runAuctionReminders } from "./auction-reminder";
import { kickMailWorker } from "./mail/worker";
import { periodicJob } from "./platform/jobs";
import { logInfo } from "./platform/server-log";

// The periodic pass behind the morning auction reminder (#1373), listed in `instrumentation-node.ts`
// — the same in-process shape as the daily value snapshots (#652), and nothing outside the instance.
// Every five minutes rather than hourly, because the reminder goes at an hour the collector chose and
// an hourly tick could land it fifty-nine minutes late. A pass that finds nothing due is two small
// reads; the once-a-day rule is the claim in `auction-reminder.ts`, not this interval, so a restart — or
// a boot after the hour — sends a missed reminder and never a second one.

export const auctionReminderSweep = periodicJob({
  id: "auction-reminder",
  tag: "auction-reminder",
  class: "soon",
  firstRunAfterMs: 100_000,
  everyMs: 5 * 60 * 1000,
  failure: "pass failed",
  async run() {
    const pass = await runAuctionReminders();
    // Quiet on the passes where nothing was due; says something when a day was done or failed.
    if (pass.sent > 0 || pass.empty > 0 || pass.failed > 0) {
      logInfo(
        `[auction-reminder] ${pass.sent} reminder(s) queued, ${pass.empty} with nothing ending, ` +
          `${pass.failed} failed`
      );
    }
    if (pass.sent > 0) kickMailWorker();
  },
});
