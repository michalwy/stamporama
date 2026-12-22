import {
  catalogueFillQueue,
  prepareCatalogueRun as prepareRun,
} from "../../../src/lib/ai-suggestions/catalogue-fill";
import { conditionQueue, runConditionRead as readCondition } from "../../../src/lib/ai-suggestions/condition-check";
import { photoReadQueue, runPhotoRead as readPhoto } from "../../../src/lib/ai-suggestions/photo-identify";
import { runSuggestion as readTile, suggestionQueue } from "../../../src/lib/ai-suggestions/worker";
import { prisma } from "../../../src/lib/db";
import type { SharedQueueSpec } from "../../../src/lib/platform/shared-queue";

// One job of the AI's at a time, taken, run and put back by hand (#3536): what a queue of `shared-queue.ts` does
// with a job, without a process and without its claim. How several processes claim is
// `shared-queue.test.ts`'s and `ai-reads-in-parallel.test.ts`'s.

const take = <T>(queue: SharedQueueSpec<T>, collectionId: string, now: Date, askedOnly = false): Promise<T | null> =>
  prisma.$transaction((tx) => queue.take(tx, collectionId, { askedOnly, now }));

/** Put the jobs that say they are running back in the queue, as when their processes are gone. */
async function putBack<T>(queue: SharedQueueSpec<T>, only: { collectionId?: string; job?: string }): Promise<number> {
  const running = await queue.running(only.collectionId ? { collectionId: { in: [only.collectionId] } } : {});
  let count = 0;
  for (const { job } of running) {
    if (only.job && job !== only.job) continue;
    if (await prisma.$transaction((tx) => queue.putBack(tx, job))) count += 1;
  }
  return count;
}

const held = () => true;

export const claimNextSuggestion = (now: Date, collectionId: string, askedOnly = false) =>
  take(suggestionQueue, collectionId, now, askedOnly);
export const requeueStalledSuggestions = (only: { tileId?: string } = {}) => putBack(suggestionQueue, { job: only.tileId });
export const runSuggestion = (row: Parameters<typeof readTile>[0]) => readTile(row, held);

export const claimNextConditionRead = (now: Date, collectionId: string) => take(conditionQueue, collectionId, now);
export const requeueStalledConditionReads = (only: { tileId: string }) => putBack(conditionQueue, { job: only.tileId });
export const runConditionRead = (row: Parameters<typeof readCondition>[0]) => readCondition(row, held);

export const claimNextPhotoRead = (collectionId: string, now = new Date()) => take(photoReadQueue, collectionId, now);
export const requeueStalledPhotoReads = (only: { collectionId: string }) => putBack(photoReadQueue, only);
export const runPhotoRead = (claimed: Parameters<typeof readPhoto>[0]) => readPhoto(claimed, held);

export const claimNextCatalogueRun = (collectionId: string, now = new Date()) => take(catalogueFillQueue, collectionId, now);
export const requeueStalledCatalogueRuns = (only: { collectionId: string }) => putBack(catalogueFillQueue, only);
export const prepareCatalogueRun = (run: Parameters<typeof prepareRun>[0], stampsPerBatch?: number) =>
  prepareRun(run, held, stampsPerBatch);
