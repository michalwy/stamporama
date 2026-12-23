// The rules of background job timing (#3315): how long runs are kept, the window the summary
// counts, how much of an error is kept, and how a duration reads. Pure, for the unit suite.

/** Runs, event-loop samples and queue samples are kept this long, then pruned by `job-timing-cleanup`. */
export const JOB_TIMING_RETENTION_DAYS = 30;
export const JOB_TIMING_RETENTION_MS = JOB_TIMING_RETENTION_DAYS * 24 * 60 * 60 * 1000;

/** The summary's figures (average, longest, failures) count the runs of this window. */
export const JOB_TIMING_WINDOW_MS = 24 * 60 * 60 * 1000;

/** How often the event loop is sampled: one row per window. */
export const EVENT_LOOP_SAMPLE_EVERY_MS = 5 * 60 * 1000;

/** How often the length of the queues is written down (#3509): one row per queue. */
export const QUEUE_SAMPLE_EVERY_MS = 5 * 60 * 1000;

/** What a run came to. */
export const JOB_RUN_OUTCOMES = ["ok", "failed"] as const;
export type JobRunOutcome = (typeof JOB_RUN_OUTCOMES)[number];

/** An error's message is kept to this many characters; a stack trace is the log's business. */
export const JOB_ERROR_MAX = 2000;

export function clipJobError(message: string | null): string | null {
  if (message === null) return null;
  const trimmed = message.trim();
  if (trimmed === "") return null;
  return trimmed.length > JOB_ERROR_MAX ? `${trimmed.slice(0, JOB_ERROR_MAX - 1)}…` : trimmed;
}

/** A duration as a person reads it: `850 ms`, `4.2 s`, `3 min 5 s`, `1 h 2 min`. */
export function formatJobDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 3600) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return seconds === 0 ? `${minutes} min` : `${minutes} min ${seconds} s`;
  }
  const totalMinutes = Math.round(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}
