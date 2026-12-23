import "server-only";
import { prisma } from "../db";
import type { JobRunRecord } from "./jobs";
import type { EventLoopReading } from "./event-loop";
import { oldestWaitingSeconds, type QueueFigures } from "./metrics";
import { processId } from "./process-id";
import { clipJobError, JOB_TIMING_RETENTION_MS, JOB_TIMING_WINDOW_MS, type JobRunOutcome } from "./job-timing-rules";

// Background job timing in the database (#3315): the recorder the process installs in the job
// registry, the event-loop samples, the samples of the queues (#3509), the 30-day prune, and the per-job
// summary the administrator's panel and the admin MCP tools show. Instance-wide: none of it belongs to a
// collection, and who may read it is decided by the caller (`admin-job-timing.ts`), as for every admin read.

/** The registry's recorder: one row per run. */
export async function recordJobRun(run: JobRunRecord): Promise<void> {
  await prisma.backgroundJobRun.create({
    data: {
      job: run.job,
      kind: run.kind,
      startedAt: run.startedAt,
      durationMs: run.durationMs,
      outcome: run.outcome,
      error: run.outcome === "failed" ? clipJobError(run.error) : null,
    },
  });
}

/** One row per window, saying which process it measured: every process samples itself (#3450). */
export async function recordEventLoopReading(reading: EventLoopReading, sampledAt: Date = new Date()): Promise<void> {
  await prisma.eventLoopSample.create({
    data: {
      process: processId(),
      sampledAt,
      windowMs: Math.round(reading.windowMs),
      maxMs: reading.maxMs,
      p99Ms: reading.p99Ms,
      meanMs: reading.meanMs,
    },
  });
}

/** What the queues held at one moment: one row per queue, one with nothing in it too, so that an empty
 * queue differs from one that was not counted. */
export async function recordQueueFigures(queues: readonly QueueFigures[], sampledAt: Date = new Date()): Promise<void> {
  await prisma.queueDepthSample.createMany({
    data: queues.map((figures) => ({
      queue: figures.queue,
      sampledAt,
      waiting: figures.waiting,
      oldestWaitingSeconds: oldestWaitingSeconds(figures, sampledAt),
      inHand: figures.inHand,
    })),
  });
}

/** Remove runs and samples older than the retention period. Touches nothing else. */
export async function pruneJobTiming(
  now: Date = new Date()
): Promise<{ runs: number; samples: number; queueSamples: number }> {
  const before = new Date(now.getTime() - JOB_TIMING_RETENTION_MS);
  const runs = await prisma.backgroundJobRun.deleteMany({ where: { startedAt: { lt: before } } });
  const samples = await prisma.eventLoopSample.deleteMany({ where: { sampledAt: { lt: before } } });
  const queueSamples = await prisma.queueDepthSample.deleteMany({ where: { sampledAt: { lt: before } } });
  return { runs: runs.count, samples: samples.count, queueSamples: queueSamples.count };
}

/** One job's figures: its last run, and what the window (24 hours) holds. */
export interface JobTimingFigures {
  job: string;
  /** `periodic` | `queue` | `boot`, as its last run recorded it. */
  kind: string;
  lastRun: {
    startedAt: Date;
    durationMs: number;
    outcome: string;
    error: string | null;
  } | null;
  window: {
    runs: number;
    averageMs: number | null;
    longestMs: number | null;
    failures: number;
    /** The newest failed run in the window, or null when none failed. */
    lastFailure: { startedAt: Date; error: string | null } | null;
  };
}

export interface EventLoopFigures {
  /** The newest sample, or null before the first. */
  latest: { sampledAt: Date; windowMs: number; maxMs: number; p99Ms: number; meanMs: number } | null;
  /** The longest block any sample in the window saw, and when. */
  longest: { sampledAt: Date; maxMs: number } | null;
  samples: number;
}

export interface JobTimingSummary {
  /** When the figures were read; the window ends here. */
  at: Date;
  windowMs: number;
  jobs: JobTimingFigures[];
  eventLoop: EventLoopFigures;
}

interface SummaryRow {
  job: string;
  kind: string;
  lastStartedAt: Date;
  lastDurationMs: number;
  lastOutcome: string;
  lastError: string | null;
  runs: number | null;
  averageMs: number | null;
  longestMs: number | null;
  failures: number | null;
  failedAt: Date | null;
  failedError: string | null;
}

/**
 * Every job that has a run on record, with its last run and the window's figures, by job id; and
 * the event loop's figures. Jobs that never ran in the retention period are not listed: the caller
 * adds what it knows exists (a queue worker with an empty history).
 */
export async function readJobTimingSummary(now: Date = new Date()): Promise<JobTimingSummary> {
  const since = new Date(now.getTime() - JOB_TIMING_WINDOW_MS);
  const rows = await prisma.$queryRaw<SummaryRow[]>`
    WITH "last" AS (
      SELECT DISTINCT ON ("job") "job", "kind", "startedAt", "durationMs", "outcome", "error"
      FROM "background_job_run"
      ORDER BY "job", "startedAt" DESC, "id" DESC
    ), "window" AS (
      SELECT "job",
             count(*)::int AS "runs",
             avg("durationMs")::float8 AS "averageMs",
             max("durationMs")::int AS "longestMs",
             (count(*) FILTER (WHERE "outcome" = 'failed'))::int AS "failures"
      FROM "background_job_run"
      WHERE "startedAt" >= ${since}
      GROUP BY "job"
    ), "failed" AS (
      SELECT DISTINCT ON ("job") "job", "startedAt", "error"
      FROM "background_job_run"
      WHERE "outcome" = 'failed' AND "startedAt" >= ${since}
      ORDER BY "job", "startedAt" DESC, "id" DESC
    )
    SELECT "last"."job", "last"."kind",
           "last"."startedAt" AS "lastStartedAt", "last"."durationMs" AS "lastDurationMs",
           "last"."outcome" AS "lastOutcome", "last"."error" AS "lastError",
           "window"."runs", "window"."averageMs", "window"."longestMs", "window"."failures",
           "failed"."startedAt" AS "failedAt", "failed"."error" AS "failedError"
    FROM "last"
    LEFT JOIN "window" ON "window"."job" = "last"."job"
    LEFT JOIN "failed" ON "failed"."job" = "last"."job"
    ORDER BY "last"."job"
  `;

  const [latest, longest, samples] = await Promise.all([
    prisma.eventLoopSample.findFirst({
      orderBy: { sampledAt: "desc" },
      select: { sampledAt: true, windowMs: true, maxMs: true, p99Ms: true, meanMs: true },
    }),
    prisma.eventLoopSample.findFirst({
      where: { sampledAt: { gte: since } },
      orderBy: [{ maxMs: "desc" }, { sampledAt: "desc" }],
      select: { sampledAt: true, maxMs: true },
    }),
    prisma.eventLoopSample.count({ where: { sampledAt: { gte: since } } }),
  ]);

  return {
    at: now,
    windowMs: JOB_TIMING_WINDOW_MS,
    jobs: rows.map((row) => ({
      job: row.job,
      kind: row.kind,
      lastRun: {
        startedAt: row.lastStartedAt,
        durationMs: row.lastDurationMs,
        outcome: row.lastOutcome,
        error: row.lastError,
      },
      window: {
        runs: row.runs ?? 0,
        averageMs: row.averageMs === null ? null : Math.round(row.averageMs),
        longestMs: row.longestMs,
        failures: row.failures ?? 0,
        lastFailure: row.failedAt ? { startedAt: row.failedAt, error: row.failedError } : null,
      },
    })),
    eventLoop: { latest, longest, samples },
  };
}

/** What `listJobRuns` narrows by; every filter is optional and they are ANDed. */
export interface JobRunFilter {
  job?: string;
  /** Runs that started at or after this moment. */
  since?: Date;
  /** Runs that started before this moment. */
  until?: Date;
  outcome?: JobRunOutcome;
  /** Runs that took at least this long. */
  minDurationMs?: number;
}

export interface JobRunView {
  id: string;
  job: string;
  kind: string;
  startedAt: Date;
  durationMs: number;
  outcome: string;
  error: string | null;
}

/** The recorded runs, newest first, a page at a time, with how many match in all (#3316). */
export async function listJobRuns(
  filter: JobRunFilter,
  window: { limit: number; offset: number }
): Promise<{ runs: JobRunView[]; total: number }> {
  const where = {
    ...(filter.job !== undefined ? { job: filter.job } : {}),
    ...(filter.since !== undefined || filter.until !== undefined
      ? {
          startedAt: {
            ...(filter.since !== undefined ? { gte: filter.since } : {}),
            ...(filter.until !== undefined ? { lt: filter.until } : {}),
          },
        }
      : {}),
    ...(filter.outcome !== undefined ? { outcome: filter.outcome } : {}),
    ...(filter.minDurationMs !== undefined ? { durationMs: { gte: filter.minDurationMs } } : {}),
  };
  const [runs, total] = await Promise.all([
    prisma.backgroundJobRun.findMany({
      where,
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      skip: window.offset,
      take: window.limit,
    }),
    prisma.backgroundJobRun.count({ where }),
  ]);
  return { runs, total };
}
