import "server-only";
import { assertAdmin } from "./admin-access";
import {
  listJobRuns,
  readJobTimingSummary,
  type JobRunFilter,
  type JobRunView,
  type JobTimingFigures,
  type JobTimingSummary,
} from "./platform/job-runs";
import type { QueueWorker } from "./platform/jobs";
import { offerPhotoWorker } from "./offer-photo-worker";
import { mailWorker } from "./mail/worker";
import { scanUploadWorker } from "./scan-upload-worker";
import { aiSuggestionWorker } from "./ai-suggestions/worker";
import { aiConditionWorker } from "./ai-suggestions/condition-check";
import { aiBatchWorker } from "./ai-suggestions/batch-worker";
import { catalogueFillWorker } from "./ai-suggestions/catalogue-fill";
import { photoReadWorker } from "./ai-suggestions/photo-identify";

// Background job timing for the instance's administrators (#3315): the administrator's panel
// shows it, and the admin MCP tools (#3316) answer with the same figures. Every read asserts the
// acting account is an administrator, as everything in `admin.ts` does.

/**
 * The queue workers of `instrumentation-node.ts`, for their queue depth. A worker is listed here
 * whether or not it has run, so an idle queue still shows with its depth.
 */
const QUEUE_WORKERS: readonly QueueWorker[] = [
  offerPhotoWorker,
  mailWorker,
  scanUploadWorker,
  aiSuggestionWorker,
  aiConditionWorker,
  photoReadWorker,
  catalogueFillWorker,
  aiBatchWorker,
];

export interface AdminJobTiming extends JobTimingFigures {
  /** Jobs waiting in its queue now, for a queue worker; null for any other job or when unknown. */
  queueDepth: number | null;
}

export interface AdminJobTimingSummary extends Omit<JobTimingSummary, "jobs"> {
  jobs: AdminJobTiming[];
}

async function depthOf(worker: QueueWorker): Promise<number | null> {
  try {
    return await worker.queueDepth();
  } catch (err) {
    console.error(`[jobs] reading the queue depth of ${worker.id} failed`, err);
    return null;
  }
}

/** Every job's figures, queue workers with their depth, sorted by job id; and the event loop. */
export async function getJobTimingSummary(actingUserId: string, now: Date = new Date()): Promise<AdminJobTimingSummary> {
  await assertAdmin(actingUserId);
  const [summary, depths] = await Promise.all([
    readJobTimingSummary(now),
    Promise.all(QUEUE_WORKERS.map(async (worker) => [worker.id, await depthOf(worker)] as const)),
  ]);
  const depthById = new Map(depths);
  const jobs: AdminJobTiming[] = summary.jobs.map((figures) => ({
    ...figures,
    queueDepth: depthById.get(figures.job) ?? null,
  }));
  const listed = new Set(jobs.map((job) => job.job));
  for (const worker of QUEUE_WORKERS) {
    if (listed.has(worker.id)) continue;
    jobs.push({
      job: worker.id,
      kind: "queue",
      lastRun: null,
      window: { runs: 0, averageMs: null, longestMs: null, failures: 0, lastFailure: null },
      queueDepth: depthById.get(worker.id) ?? null,
    });
  }
  jobs.sort((a, b) => a.job.localeCompare(b.job));
  return { ...summary, jobs };
}

/** The recorded runs for an administrator, newest first (#3316). */
export async function listJobRunsAsAdmin(
  actingUserId: string,
  filter: JobRunFilter,
  window: { limit: number; offset: number }
): Promise<{ runs: JobRunView[]; total: number }> {
  await assertAdmin(actingUserId);
  return listJobRuns(filter, window);
}
