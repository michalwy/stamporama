import assert from "node:assert/strict";
import { collectionDb } from "../../../src/lib/db-handles";
import { JOB_CLASSES, type JobClass } from "../../../src/lib/platform/job-classes";
import type { Asked, SharedQueueSpec } from "../../../src/lib/platform/shared-queue";

// One job at a time, taken and put back by hand (#3536): what a queue of `shared-queue.ts` does with a
// job, without a process and without its claim. How several processes claim is `shared-queue.test.ts`'s.

/** Take the collection's next job, of the highest of these classes that it has one of. */
export async function takeJob<T>(
  queue: SharedQueueSpec<T>,
  collectionId: string,
  { now = new Date(), classes = JOB_CLASSES }: { now?: Date; classes?: readonly JobClass[] } = {}
): Promise<T | null> {
  for (const jobClass of classes) {
    const job = await collectionDb(collectionId).$transaction((tx) => queue.take(tx, collectionId, { class: jobClass, now }));
    if (job !== null) return job;
  }
  return null;
}

/** The job by itself, without what the picture of the running jobs wants of it (`Asked`), which has to be there. */
export function jobAlone<T extends object>(job: T | null): Omit<T, keyof Asked> | null {
  if (job === null) return null;
  const { queuedAt, attempts, ...alone } = job as T & Asked;
  assert.ok(queuedAt instanceof Date, "a job says since when it waited");
  assert.ok(attempts === undefined || attempts > 0, "the first attempt is number 1");
  return alone;
}

/** Put the jobs that say they are running back in the queue, as when their processes are gone. */
export async function putJobsBack<T>(queue: SharedQueueSpec<T>, only: { collectionId?: string; job?: string }): Promise<number> {
  const running = await queue.running(only.collectionId ? { collectionId: { in: [only.collectionId] } } : {});
  let count = 0;
  for (const { job, collectionId } of running) {
    if (only.job && job !== only.job) continue;
    if (await collectionDb(collectionId).$transaction((tx) => queue.putBack(tx, job))) count += 1;
  }
  return count;
}
