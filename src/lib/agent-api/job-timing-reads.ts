// The admin MCP tools' view of background job timing (#3316): the summary and a run as an agent
// reads them, and the moments it may pass. Pure — no Prisma — so the unit suite reads it.

import type { AdminJobTimingSummary } from "../admin-job-timing";
import type { JobRunView } from "../platform/job-runs";
import { JOB_TIMING_RETENTION_DAYS } from "../platform/job-timing-rules";
import { invalidRequest } from "./errors";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
// A date and a time, to the minute at least, with `Z` or an offset: an agent's moment is never
// read in somebody's local time.
const ISO_MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * A moment an agent sent: `YYYY-MM-DD` (that day's start, UTC) or an ISO 8601 date and time with
 * `Z` or an offset. Anything else is refused in a sentence, never read as "no filter".
 */
export function readMoment(value: string | null, parameter: string): Date | null {
  if (value === null) return null;
  const text = value.trim();
  const date = ISO_DAY.test(text) ? new Date(`${text}T00:00:00.000Z`) : ISO_MOMENT.test(text) ? new Date(text) : null;
  if (!date || Number.isNaN(date.getTime()) || (ISO_DAY.test(text) && date.toISOString().slice(0, 10) !== text)) {
    throw invalidRequest(
      `"${parameter}" is "${value}", which is not a moment. Send YYYY-MM-DD or an ISO 8601 time with Z, such as 2026-12-17T08:00:00Z.`
    );
  }
  return date;
}

/** Absent rather than null: an agent reads a missing field as "none" at no cost. */
function present<T extends Record<string, unknown>>(row: T): Partial<T> {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== undefined)) as Partial<T>;
}

export function toJobTimingAnswer(summary: AdminJobTimingSummary) {
  const { eventLoop } = summary;
  return {
    at: summary.at.toISOString(),
    windowHours: Math.round(summary.windowMs / 3_600_000),
    retentionDays: JOB_TIMING_RETENTION_DAYS,
    processesAtWork: summary.processes,
    jobs: summary.jobs.map((job) =>
      present({
        job: job.job,
        kind: job.kind,
        lastRunAt: job.lastRun?.startedAt.toISOString() ?? null,
        lastDurationMs: job.lastRun?.durationMs ?? null,
        lastOutcome: job.lastRun?.outcome ?? null,
        runs: job.window.runs,
        averageMs: job.window.averageMs,
        longestMs: job.window.longestMs,
        failures: job.window.failures,
        lastFailureAt: job.window.lastFailure?.startedAt.toISOString() ?? null,
        lastError: job.window.lastFailure?.error ?? null,
        queueDepth: job.queueDepth,
        canStart: job.load?.waiting,
        canStartForMs: job.load?.since && Math.max(0, summary.at.getTime() - job.load.since.getTime()),
        inHand: job.load?.inHand,
      })
    ),
    eventLoop: present({
      latestAt: eventLoop.latest?.sampledAt.toISOString() ?? null,
      latestMaxMs: eventLoop.latest ? round(eventLoop.latest.maxMs) : null,
      latestP99Ms: eventLoop.latest ? round(eventLoop.latest.p99Ms) : null,
      latestMeanMs: eventLoop.latest ? round(eventLoop.latest.meanMs) : null,
      longestMs: eventLoop.longest ? round(eventLoop.longest.maxMs) : null,
      longestAt: eventLoop.longest?.sampledAt.toISOString() ?? null,
      samples: eventLoop.samples,
    }),
  };
}

function round(ms: number): number {
  return Math.round(ms * 10) / 10;
}

export function toJobRunRow(run: JobRunView) {
  return present({
    id: run.id,
    job: run.job,
    kind: run.kind,
    startedAt: run.startedAt.toISOString(),
    durationMs: run.durationMs,
    outcome: run.outcome,
    error: run.error,
  });
}
