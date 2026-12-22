import { prisma } from "../../../src/lib/db";
import type { SharedQueueSpec } from "../../../src/lib/platform/shared-queue";

// One job at a time, taken and put back by hand (#3536): what a queue of `shared-queue.ts` does with a
// job, without a process and without its claim. How several processes claim is `shared-queue.test.ts`'s.

const acting = <T>(queue: SharedQueueSpec<T>, collectionId: string) => queue.acting?.(collectionId) ?? prisma;

export const takeJob = <T>(
  queue: SharedQueueSpec<T>,
  collectionId: string,
  { now = new Date(), askedOnly = false } = {}
): Promise<T | null> => acting(queue, collectionId).$transaction((tx) => queue.take(tx, collectionId, { askedOnly, now }));

/** Put the jobs that say they are running back in the queue, as when their processes are gone. */
export async function putJobsBack<T>(queue: SharedQueueSpec<T>, only: { collectionId?: string; job?: string }): Promise<number> {
  const running = await queue.running(only.collectionId ? { collectionId: { in: [only.collectionId] } } : {});
  let count = 0;
  for (const { job, collectionId } of running) {
    if (only.job && job !== only.job) continue;
    if (await acting(queue, collectionId).$transaction((tx) => queue.putBack(tx, job))) count += 1;
  }
  return count;
}
