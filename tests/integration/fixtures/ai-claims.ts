import {
  catalogueFillQueue,
  prepareCatalogueRun as prepareRun,
} from "../../../src/lib/ai-suggestions/catalogue-fill";
import { conditionQueue, runConditionRead as readCondition } from "../../../src/lib/ai-suggestions/condition-check";
import { lotPhotoQueue, runLotPhotoRead as readLotPhoto } from "../../../src/lib/ai-suggestions/lot-check";
import { photoReadQueue, runPhotoRead as readPhoto } from "../../../src/lib/ai-suggestions/photo-identify";
import { runSuggestion as readTile, suggestionQueue } from "../../../src/lib/ai-suggestions/worker";
import { putJobsBack, takeJob } from "./queue-by-hand";

// The AI's jobs, one at a time, taken, run and put back by hand (#3536; `queue-by-hand.ts`).
// A test names what is to be put back: the queues are the whole database's, and other files have reads
// running in them at the same time (#3601).

const held = () => true;

export const claimNextSuggestion = (now: Date, collectionId: string, askedOnly = false) =>
  takeJob(suggestionQueue, collectionId, { now, ...(askedOnly ? { classes: ["interactive"] } : {}) });
export const requeueStalledSuggestions = (only: { tileId: string }) => putJobsBack(suggestionQueue, { job: only.tileId });
export const runSuggestion = (row: Parameters<typeof readTile>[0]) => readTile(row, held);

export const claimNextConditionRead = (now: Date, collectionId: string) => takeJob(conditionQueue, collectionId, { now });
export const requeueStalledConditionReads = (only: { tileId: string }) => putJobsBack(conditionQueue, { job: only.tileId });
export const runConditionRead = (row: Parameters<typeof readCondition>[0]) => readCondition(row, held);

export const claimNextPhotoRead = (collectionId: string, now = new Date()) => takeJob(photoReadQueue, collectionId, { now });
export const requeueStalledPhotoReads = (only: { collectionId: string }) => putJobsBack(photoReadQueue, only);
export const runPhotoRead = (claimed: Parameters<typeof readPhoto>[0]) => readPhoto(claimed, held);

export const claimNextLotPhoto = (collectionId: string, now = new Date()) => takeJob(lotPhotoQueue, collectionId, { now });
export const requeueStalledLotPhotos = (only: { collectionId: string }) => putJobsBack(lotPhotoQueue, only);
export const runLotPhotoRead = (claimed: Parameters<typeof readLotPhoto>[0], still = held) => readLotPhoto(claimed, still);

export const claimNextCatalogueRun = (collectionId: string, now = new Date()) => takeJob(catalogueFillQueue, collectionId, { now });
export const requeueStalledCatalogueRuns = (only: { collectionId: string }) => putJobsBack(catalogueFillQueue, only);
export const prepareCatalogueRun = (run: Parameters<typeof prepareRun>[0], stampsPerBatch?: number) =>
  prepareRun(run, held, stampsPerBatch);
