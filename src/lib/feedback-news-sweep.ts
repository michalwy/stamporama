import "server-only";
import { tellFeedbackNews } from "./feedback-news";
import { kickMailWorker } from "./mail/worker";
import { LoggableError } from "./platform/error-text";
import { periodicJob } from "./platform/jobs";

// The pass that tells people about the reports they sent (#3643), listed in `instrumentation-node.ts`. Every
// five minutes, so a mail goes 15 to 20 minutes after the oldest of what it tells.

export const feedbackNewsSweep = periodicJob({
  id: "feedback-news",
  tag: "feedback",
  class: "background",
  firstRunAfterMs: 130_000,
  everyMs: 5 * 60 * 1000,
  failure: "telling people about their reports failed",
  async run() {
    const { queued, failed } = await tellFeedbackNews();
    if (queued > 0) kickMailWorker();
    if (failed > 0) return { failedBy: new LoggableError(`${failed} account(s) could not be told; the next pass tries again.`) };
  },
});
