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
import type { QueueLoad } from "./platform/turns";
import { QUEUE_WORKERS } from "./queue-workers";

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
}

/** What a queue says about itself; a job that is not a queue says nothing. */
type QueueSays = Pick<AdminJobTiming, "queueDepth" | "load">;
const NOTHING: QueueSays = { queueDepth: null, load: null };

async function askQueue(worker: QueueWorker): Promise<QueueSays> {
  try {
    const [queueDepth, load] = await Promise.all([worker.queueDepth(), worker.load()]);
    return { queueDepth, load };
  } catch (err) {
    console.error(`[jobs] counting the queue of ${worker.id} failed`, err);
    return NOTHING;
  }
}

/** Every job's figures, queues with what they hold, sorted by job id; and the event loop. A queue is
 * listed whether or not it has run, so an idle one shows too. */
export async function getJobTimingSummary(actingUserId: string, now: Date = new Date()): Promise<AdminJobTimingSummary> {
  await assertAdmin(actingUserId);
  const [summary, queues] = await Promise.all([
    readJobTimingSummary(now),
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
