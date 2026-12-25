import "server-only";
import { ClosedError, collectionDb } from "./db-handles";
import type { DbTransaction } from "./db";
import { PhotoValidationError, readWorkPicture, stageUpload } from "./photos";
import { PictureNeedsTooMuchMemoryError } from "./photos/decode-room";
import { UnsupportedImageError } from "./photos/process";
import {
  PHOTO_JOB,
  PICTURE_JOB_WORKER,
  PictureJobTakenOverError,
  dropJobPicture,
  endPictureJob,
  failPictureJob,
  pictureJobRows,
  type ClaimedPictureJob,
} from "./picture-jobs";
import type { JobOutcome } from "./platform/jobs";
import { sharedQueue, type SharedQueueSpec } from "./platform/shared-queue";
import type { ScanJobInputs } from "./scan-picture-jobs";
import {
  ScanAuthError,
  ScanValidationError,
  commitCut,
  pickBox,
  proposeCut,
  setBackTurnover,
  turnTileSide,
} from "./scan-sheets";
import { logError, logWarning } from "./platform/server-log";

// The work on pictures that requests ask for (#3577; ADR-0099): an uploaded photo made into its two sizes,
// and everything that reads a whole card scan. `picture-jobs.ts` is the queue and says why.

/** Writes the job's end in the transaction that writes what it made. */
type End = (tx: DbTransaction, result: unknown) => Promise<void>;

/** Does a job, and ends it. */
type Work<Input> = (
  job: { ownerId: string; collectionId: string; uploadId: string | null; input: Input },
  end: End
) => Promise<unknown>;

/** For work that makes nothing but its answer. */
const answer = async (collectionId: string, end: End, result: unknown) =>
  collectionDb(collectionId).$transaction((tx) => end(tx, result));

const SCAN_WORK: { [Kind in keyof ScanJobInputs]: Work<ScanJobInputs[Kind]> } = {
  "propose-cut": async ({ ownerId, collectionId, input }, end) =>
    answer(collectionId, end, await proposeCut(ownerId, collectionId, input.sheetId)),
  "pick-piece": async ({ ownerId, collectionId, input }, end) =>
    answer(collectionId, end, await pickBox(ownerId, collectionId, input.sheetId, input)),
  cut: ({ ownerId, collectionId, input }, within) =>
    commitCut(ownerId, collectionId, input.sheetId, input.boxes, { within }),
  "turn-backs": ({ ownerId, input }, within) =>
    setBackTurnover(ownerId, input.owner, input.batchNo, input.turnover, within),
  "turn-tile": ({ ownerId, collectionId, input }, within) =>
    turnTileSide(ownerId, collectionId, input.tileId, input.side, input.turn, within),
};

const makePhoto: Work<unknown> = async ({ ownerId, collectionId, uploadId }, end) => {
  // Swept while it waited: longer than an unsaved upload is kept.
  if (!uploadId) throw new PhotoValidationError("The uploaded picture is no longer there. Please upload it again.");
  await stageUpload(ownerId, collectionId, await readWorkPicture(collectionId, uploadId), end);
};

const WORK: Readonly<Record<string, Work<never>>> = { [PHOTO_JOB]: makePhoto, ...SCAN_WORK };

/** Refusals written for the person; anything else is said in general words. */
const isRefusal = (err: unknown): err is Error =>
  [ScanValidationError, ScanAuthError, PhotoValidationError, UnsupportedImageError, PictureNeedsTooMuchMemoryError].some(
    (kind) => err instanceof kind
  );

async function runPictureJob(job: ClaimedPictureJob): Promise<JobOutcome> {
  const { id, collectionId, kind, uploadId } = job;
  let outcome: JobOutcome = undefined;
  try {
    const { ownerId } = await collectionDb(collectionId).collection.findUniqueOrThrow({
      where: { id: collectionId },
      select: { ownerId: true },
    });
    if (!WORK[kind]) throw new Error(`No such work: ${kind}`);
    await WORK[kind]({ ownerId, collectionId, uploadId, input: job.input as never }, (tx, result) =>
      endPictureJob(tx, job, result)
    );
  } catch (err) {
    if (err instanceof ClosedError) throw err;
    if (err instanceof PictureJobTakenOverError) {
      logWarning(`[pictures] job ${id} was taken over while it ran; dropped here`);
      return;
    }
    await failPictureJob(job, isRefusal(err) ? err.message : null);
    if (!isRefusal(err)) {
      logError(`[pictures] job ${id} (${kind}) failed`, err);
      outcome = { failed: err instanceof Error ? err.message : String(err) };
    }
  }
  await dropJobPicture(job);
  return outcome;
}

export const pictureJobQueue: SharedQueueSpec<ClaimedPictureJob> = {
  ...pictureJobRows,
  id: PICTURE_JOB_WORKER,
  tag: "pictures",
  // Somebody looks on while it runs, so a kick that was lost is made up for soon.
  pollEveryMs: 3_000,
  classes: ["interactive"],
  // Two, so that a small photo does not wait for a large card. Large pictures still go one at a time in a
  // process, by the room there is to decode them (`decode-room.ts`).
  slots: { any: 2 },
  lane: { any: 2 },
  run: runPictureJob,
};

export const pictureJobWorker = sharedQueue(pictureJobQueue);
