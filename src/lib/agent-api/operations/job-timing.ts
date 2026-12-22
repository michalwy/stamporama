import "server-only";
import { AdminError } from "../../admin-access";
import { getJobTimingSummary, listJobRunsAsAdmin } from "../../admin-job-timing";
import { JOB_RUN_OUTCOMES, type JobRunOutcome } from "../../platform/job-timing-rules";
import { forbidden, invalidRequest } from "../errors";
import { readMoment, toJobRunRow, toJobTimingAnswer } from "../job-timing-reads";
import { listResponse, parseListWindow } from "../list";
import { optionalInteger, optionalString } from "../params";
import type { Operation, OperationContext } from "../types";

// The administrator's job timing tools (#3316): the figures the administrator's panel shows (#3315)
// and the recorded runs, for an agent analysing whether background work is too heavy for one
// process. Like the feedback tools they are about the **instance**, so they live in
// `ADMIN_OPERATIONS` (`admin-registry.ts`), never in `OPERATIONS`, and reach only an administrator's
// credential; the functions they call check that again themselves. Read-only.

/** The most runs one call may ask for: a row is short, and analysis reads many. */
const RUNS_MAX_LIMIT = 500;

async function asAdmin<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof AdminError)) throw error;
    if (error.code === "forbidden") throw forbidden(error.message);
    throw invalidRequest(error.message);
  }
}

export const getJobTimingOperation: Operation = {
  name: "get_job_timing",
  method: "GET",
  path: "/admin/jobs",
  description:
    "Instance administrators only. How the server's background jobs are doing — the same figures as the Background jobs section of the administrator's panel. Per job: its last run (when, how long, ok or failed), the last 24 hours' runs, average and longest duration, failures and the last error, and for a queue how many jobs wait now, how many of them another worker could start at once and for how long the first of those has been able to, and how many are being done. Plus how many processes share this work now, and how long the event loop was blocked: the latest five-minute sample and the longest in 24 hours. Runs are kept for 30 days; read them one by one with list_job_runs.",
  writes: false,
  instance: true,
  parameters: [],
  result: {
    kind: "object",
    description:
      "`jobs`: one entry per job id, sorted — `kind` (periodic, queue, boot), `lastRunAt`, `lastDurationMs`, `lastOutcome`, `runs`, `averageMs`, `longestMs`, `failures`, `lastFailureAt`, `lastError`, `queueDepth`, `canStart`, `canStartForMs`, `inHand`; a field is absent when there is nothing to say. `processesAtWork`: how many processes do background work now. `eventLoop`: `latestMaxMs`, `latestP99Ms`, `latestMeanMs`, `latestAt`, `longestMs`, `longestAt`, `samples`. Durations are milliseconds, times ISO 8601 UTC.",
  },
  handler: async (context: OperationContext) => {
    const summary = await asAdmin(() => getJobTimingSummary(context.ownerId));
    return toJobTimingAnswer(summary);
  },
};

export const listJobRunsOperation: Operation = {
  name: "list_job_runs",
  method: "GET",
  path: "/admin/jobs/runs",
  description:
    "Instance administrators only. The recorded runs of the server's background jobs, newest first, for analysing their timing: narrow by `job` (an id from get_job_timing), `since` / `until`, `outcome` and `min_duration_ms`. Runs are kept for 30 days.",
  writes: false,
  instance: true,
  parameters: [
    {
      name: "job",
      in: "query",
      type: "string",
      required: false,
      description: "Only this job's runs: its id as get_job_timing lists it, such as photo-gc or mail-worker.",
    },
    {
      name: "since",
      in: "query",
      type: "string",
      required: false,
      description: "Only runs that started at or after this moment: YYYY-MM-DD (UTC) or an ISO 8601 time with Z.",
    },
    {
      name: "until",
      in: "query",
      type: "string",
      required: false,
      description: "Only runs that started before this moment: YYYY-MM-DD (UTC) or an ISO 8601 time with Z.",
    },
    {
      name: "outcome",
      in: "query",
      type: "string",
      required: false,
      description: "Only runs with this outcome.",
      values: JOB_RUN_OUTCOMES,
    },
    {
      name: "min_duration_ms",
      in: "query",
      type: "integer",
      required: false,
      description: "Only runs that took at least this many milliseconds.",
    },
  ],
  result: {
    kind: "list",
    description:
      "One row per run: `id`, `job`, `kind`, `startedAt`, `durationMs`, `outcome` and, for a failed run, `error`.",
    maxLimit: RUNS_MAX_LIMIT,
  },
  handler: async (context: OperationContext, params) => {
    const job = optionalString(params, "job");
    const since = readMoment(optionalString(params, "since"), "since");
    const until = readMoment(optionalString(params, "until"), "until");
    if (since && until && since.getTime() >= until.getTime()) {
      throw invalidRequest(`"since" must come before "until".`);
    }
    const outcome = optionalString(params, "outcome");
    if (outcome !== null && !(JOB_RUN_OUTCOMES as readonly string[]).includes(outcome)) {
      throw invalidRequest(`"${outcome}" is not an outcome.`, JOB_RUN_OUTCOMES);
    }
    const minDurationMs = optionalInteger(params, "min_duration_ms");
    if (minDurationMs !== null && minDurationMs < 0) {
      throw invalidRequest(`"min_duration_ms" must be 0 or more.`);
    }
    const window = parseListWindow(params, RUNS_MAX_LIMIT);
    const { runs, total } = await asAdmin(() =>
      listJobRunsAsAdmin(
        context.ownerId,
        {
          ...(job !== null && job.trim() !== "" ? { job: job.trim() } : {}),
          ...(since ? { since } : {}),
          ...(until ? { until } : {}),
          ...(outcome !== null ? { outcome: outcome as JobRunOutcome } : {}),
          ...(minDurationMs !== null ? { minDurationMs } : {}),
        },
        window
      )
    );
    return listResponse(runs.map(toJobRunRow), total, window);
  },
};
