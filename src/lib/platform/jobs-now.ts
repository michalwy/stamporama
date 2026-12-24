import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "../db";
import { runsHere, type QueueWorker } from "./jobs";
import {
  jobsNow,
  LISTED_OF_A_QUEUE,
  QUEUES,
  type JobsNow,
  type ProcessPicture,
  type QueuesPicture,
} from "./jobs-now-rules";
import { LEASE_TIMES } from "./lease-keeper";
import { processId } from "./process-id";
import type { StandingJob } from "./turns";

// Writes and reads the picture of what the background jobs do now (#3636; ADR-0101; its shapes and what may be
// in it: `jobs-now-rules.ts`). **Each process says what it has in hand**, because no table does: a claim says
// that a job runs and not since when, and a pass has none that tells it from one that is due next. One of
// them, whichever is first, reads the queues.
//
// The clock is the database's, as for the leases: a process that says nothing for as long as a lease lasts is
// gone, and what it had in hand is put back in its queue about then.

async function write(source: string, picture: ProcessPicture | QueuesPicture, lastsMs: number | null): Promise<void> {
  const json = JSON.stringify(picture satisfies Prisma.InputJsonValue | object);
  await prisma.$executeRaw`
    INSERT INTO "background_jobs_now" ("source", "readAt", "endsAt", "picture")
    VALUES (${source}, now(), now() + ${lastsMs}::double precision * interval '1 millisecond', ${json}::jsonb)
    ON CONFLICT ("source") DO UPDATE SET
      "readAt" = EXCLUDED."readAt", "endsAt" = EXCLUDED."endsAt", "picture" = EXCLUDED."picture"`;
}

/** Say what this process has in hand. */
export async function sayRunning(lastsMs = LEASE_TIMES.lastsMs): Promise<void> {
  const running = runsHere().map((run) => ({
    job: run.job,
    kind: run.kind,
    class: run.class,
    startedAt: run.startedAt.toISOString(),
    queuedAt: run.queuedAt?.toISOString() ?? null,
    attempt: run.attempt,
  }));
  await write(processId(), { running }, lastsMs);
}

/** This process has stopped working, so nobody waits for its row to end. */
export async function sayNothingRuns(): Promise<void> {
  await prisma.$executeRaw`DELETE FROM "background_jobs_now" WHERE "source" = ${processId()}`;
}

const said = ({ class: jobClass, queuedAt, attempt }: StandingJob) => ({
  class: jobClass,
  queuedAt: queuedAt.toISOString(),
  attempt,
});

/** Say what stands in the queues. When one cannot be read nothing is written: the picture grows old, which
 * says so, and a queue that is missing would look empty. Forgets the processes that were killed. */
export async function sayQueues(workers: readonly QueueWorker[]): Promise<void> {
  const lines = await Promise.all(workers.map(async (worker) => ({ job: worker.id, line: await worker.line(LISTED_OF_A_QUEUE) })));
  const queues = lines.flatMap(({ job, line }) =>
    line
      ? [
          {
            job,
            waiting: line.waiting,
            next: line.next.map(said),
            later: line.later,
            putOff: line.putOff.map((one) => ({ ...said(one), until: one.until?.toISOString() ?? null })),
          },
        ]
      : []
  );
  await write(QUEUES, { queues }, null);
  await prisma.$executeRaw`DELETE FROM "background_jobs_now" WHERE "endsAt" < now() - interval '1 hour'`;
}

/** What the jobs do now, as it was said last. */
export async function readJobsNow(): Promise<JobsNow> {
  const rows = await prisma.$queryRaw<{ source: string; readAt: Date; picture: unknown }[]>`
    SELECT "source", "readAt", "picture" FROM "background_jobs_now" WHERE "endsAt" IS NULL OR "endsAt" > now()`;
  const queues = rows.find((row) => row.source === QUEUES);
  return jobsNow(
    rows.filter((row) => row !== queues).map(({ readAt, picture }) => ({ readAt, picture: picture as ProcessPicture })),
    queues ? { readAt: queues.readAt, picture: queues.picture as QueuesPicture } : null
  );
}
