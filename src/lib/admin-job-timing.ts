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
import { readJobsNow } from "./platform/jobs-now";
import type { JobsNow } from "./platform/jobs-now-rules";
import { countProcessesAtWork } from "./platform/leases";
import type { QueueLoad } from "./platform/turns";
import { QUEUE_WORKERS } from "./queue-workers";
import { logError } from "./platform/server-log";

// Background job timing for the instance's administrators (#3315): the administrator's panel
// shows it, and the admin MCP tools (#3316) answer with the same figures. Every read asserts the
// acting account is an administrator, as everything in `admin.ts` does.

export interface AdminJobTiming extends JobTimingFigures {
  /** Jobs waiting in its queue now, for a queue worker; null for any other job or when unknown. */
  queueDepth: number | null;
  /** Of those, what another worker could start now, and what is in hand (#3540); null likewise. */
  load: QueueLoad | null;
}

export interface AdminJobTimingSummary extends Omit<JobTimingSummary, "jobs"> {
  jobs: AdminJobTiming[];
  /** How many processes share the background work now (#3541). */
  processes: number;
}

/** What a queue says about itself; a job that is not a queue says nothing. */
type QueueSays = Pick<AdminJobTiming, "queueDepth" | "load">;
const NOTHING: QueueSays = { queueDepth: null, load: null };

async function askQueue(worker: QueueWorker): Promise<QueueSays> {
  try {
    const [queueDepth, load] = await Promise.all([worker.queueDepth(), worker.load()]);
    return { queueDepth, load };
  } catch (err) {
    logError(`[jobs] counting the queue of ${worker.id} failed`, err);
    return NOTHING;
  }
}

/** Every job's figures, queues with what they hold, sorted by job id; the event loop; and how many
 * processes do the work. A queue is listed whether or not it has run, so an idle one shows too. */
export async function getJobTimingSummary(actingUserId: string, now: Date = new Date()): Promise<AdminJobTimingSummary> {
  await assertAdmin(actingUserId);
  const [summary, processes, queues] = await Promise.all([
    readJobTimingSummary(now),
    countProcessesAtWork(),
    Promise.all(QUEUE_WORKERS.map(async (worker) => [worker.id, await askQueue(worker)] as const)),
  ]);
  const says = new Map(queues);
  const jobs: AdminJobTiming[] = summary.jobs.map((figures) => ({
    ...figures,
    ...(says.get(figures.job) ?? NOTHING),
  }));
  const listed = new Set(jobs.map((job) => job.job));
  for (const worker of QUEUE_WORKERS) {
    if (listed.has(worker.id)) continue;
    jobs.push({
      job: worker.id,
      kind: "queue",
      lastRun: null,
      window: { runs: 0, averageMs: null, longestMs: null, failures: 0, lastFailure: null },
      ...(says.get(worker.id) ?? NOTHING),
    });
  }
  jobs.sort((a, b) => a.job.localeCompare(b.job));
  return { ...summary, jobs, processes };
}

/** Which jobs run now, which wait and in what order (#3636), as it was said last. */
export async function getJobsNow(actingUserId: string): Promise<JobsNow> {
  await assertAdmin(actingUserId);
  return readJobsNow();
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
