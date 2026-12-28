import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { collectionDb, forEachNotClosed, instanceTaskDb } from "./db-handles";
import {
  assertCollectionOwner,
  discardStagedUploads,
  stageRawPicture,
  uploadTtlMs,
  type StagedUpload,
} from "./photos";
import { kickQueue } from "./platform/jobs";
import { PRIORITY_OF } from "./platform/job-classes";
import type { JobsOf } from "./platform/shared-queue";
import { logError } from "./platform/server-log";

// Work on pictures that a request asks for and does not do itself (#3577; ADR-0099).
//
// Decoding a large picture takes memory and seconds from everybody whom the process serves, so the
// request writes down what is wanted, and the background work does it: in the same process where there is
// one, in the worker where there is one of those. **The request waits a while for the answer**, since it
// nearly always comes within a second or two, and then hands back the job's id, by which the page asks
// again. So nothing lasts longer than a proxy allows, and no screen has to be drawn twice for it.
//
// This file is the row: asking for a job, waiting for it, and what moves it on. What the kinds of work
// are, and who does them, is `picture-job-worker.ts`.

/** The queue's id, for who asks and may not import the worker. */
export const PICTURE_JOB_WORKER = "picture-job-worker";

/** What came of a job, for the page. `waiting`: not yet, ask again with this id. */
export type PictureJobAnswer<T> =
  | { status: "success"; result: T }
  | { status: "error"; message: string }
  | { status: "waiting"; jobId: string };

/** Said when a job failed for a reason that is not the person's to change. */
const FAILED_TEXT = "The picture could not be processed. Please try again.";

/** Said of a job that stopped every process that took it. */
const STOPPED_THE_APP_TEXT =
  "Working on this picture stopped the app more than once, so it was given up. The picture may be too large for the memory the app has.";

/** A job a process has taken. While the row says the same `startedAt`, it is still this one's. */
export interface ClaimedPictureJob {
  id: string;
  collectionId: string;
  kind: string;
  input: Prisma.JsonValue;
  uploadId: string | null;
  startedAt: Date;
}

/** A job that is no longer this process's: another has taken it over, or it has ended. */
export class PictureJobTakenOverError extends Error {
  constructor() {
    super("The job is no longer this process's.");
    this.name = "PictureJobTakenOverError";
  }
}

// ── Asking ────────────────────────────────────────────────────────────────────────────────────────

/** How long a request waits before it answers that the work goes on. Well below what proxies allow. */
let waitAtMostMs = 20_000;

/** For tests, in which nobody does the work. */
export function setPictureJobWait(ms: number): void {
  waitAtMostMs = ms;
}

/**
 * Ask for a job and wait for its answer. The caller has checked whose the collection is, and that what
 * `input` names is in it.
 */
export async function askForPictureJob<T>(
  collectionId: string,
  job: { kind: string; input: Prisma.InputJsonValue; uploadId?: string }
): Promise<PictureJobAnswer<T>> {
  const { id } = await collectionDb(collectionId).pictureJob.create({
    data: { collectionId, ...job },
    select: { id: true },
  });
  kickQueue(PICTURE_JOB_WORKER);
  return (await pictureJobAnswer<T>(collectionId, id)) ?? { status: "error", message: FAILED_TEXT };
}

/** The answer of a job, waited for a while. Null when the collection has no such job. */
export async function pictureJobAnswer<T>(collectionId: string, jobId: string): Promise<PictureJobAnswer<T> | null> {
  const began = Date.now();
  for (;;) {
    const row = await collectionDb(collectionId).pictureJob.findUnique({
      where: { id: jobId, collectionId },
      select: { status: true, result: true, message: true },
    });
    if (!row) return null;
    if (row.status === "done") return { status: "success", result: row.result as T };
    if (row.status === "failed") return { status: "error", message: row.message ?? FAILED_TEXT };
    const waited = Date.now() - began;
    if (waited >= waitAtMostMs) return { status: "waiting", jobId };
    await new Promise((resolve) => setTimeout(resolve, waited < 3_000 ? 100 : 500));
  }
}

// ── Ending ────────────────────────────────────────────────────────────────────────────────────────

const stillOurs = ({ id, startedAt }: ClaimedPictureJob) => ({ id, status: "running", startedAt });

/**
 * End a job with its result, **in the transaction that writes what it made**. So a job done twice, by a
 * process that stood still and by the one that took it over, leaves its work once: whoever comes second
 * is thrown out of its transaction here.
 */
export async function endPictureJob(tx: DbTransaction, job: ClaimedPictureJob, result: unknown): Promise<void> {
  const { count } = await tx.pictureJob.updateMany({
    where: stillOurs(job),
    data: { status: "done", result: (result ?? null) as Prisma.InputJsonValue, finishedAt: new Date() },
  });
  if (count === 0) throw new PictureJobTakenOverError();
}

/** End a job as failed, if it has not ended yet; `message` where the person can do something about it. */
export async function failPictureJob(job: ClaimedPictureJob, message: string | null): Promise<void> {
  await collectionDb(job.collectionId).pictureJob.updateMany({
    where: stillOurs(job),
    data: { status: "failed", message, finishedAt: new Date() },
  });
}

/** Let the picture of a job that has ended go. What cannot be deleted now is the sweep's. */
export async function dropJobPicture(job: ClaimedPictureJob): Promise<void> {
  if (!job.uploadId) return;
  const ended = await collectionDb(job.collectionId).pictureJob.count({
    where: { id: job.id, status: { in: ["done", "failed"] } },
  });
  if (ended === 0) return;
  await discardStagedUploads(job.collectionId, [job.uploadId]).catch((err) =>
    logError(`[pictures] deleting the picture of job ${job.id} failed; the sweep does it`, err)
  );
}

/** Forget jobs that ended longer ago than an unsaved upload is kept. */
export async function sweepPictureJobs(now: number = Date.now()): Promise<number> {
  const old = { status: { in: ["done", "failed"] }, finishedAt: { lt: new Date(now - uploadTtlMs()) } };
  const collections = await instanceTaskDb("background_work").pictureJob.groupBy({ by: ["collectionId"], where: old });
  let swept = 0;
  await forEachNotClosed(collections, async ({ collectionId }) => {
    swept += (await collectionDb(collectionId).pictureJob.deleteMany({ where: { collectionId, ...old } })).count;
  });
  return swept;
}

// ── The queue ─────────────────────────────────────────────────────────────────────────────────────

/** The queries of the queue; `run` is the worker's. */
export const pictureJobRows: Omit<JobsOf<ClaimedPictureJob>, "run"> = {
  async waiting(only) {
    const rows = await instanceTaskDb("background_work").pictureJob.groupBy({
      by: ["collectionId"],
      where: { status: "queued", ...only },
      _count: { _all: true },
      _min: { createdAt: true },
    });
    return rows.map(({ collectionId, _count, _min }) => ({
      collectionId,
      // Somebody waits for every one of them.
      class: "interactive",
      jobs: _count._all,
      since: _min.createdAt!,
    }));
  },
  standing: () => Prisma.sql`
    SELECT "collectionId", "id", ${PRIORITY_OF.interactive}::int AS "priority", 0 AS "behind", "createdAt" AS "turn",
           "createdAt" AS "queuedAt", "createdAt" AS "since", NULL::int AS "attempts", false AS "later",
           NULL::timestamp AS "until"
    FROM "picture_job" WHERE "status" = 'queued'`,
  async take(tx, collectionId, { now }) {
    for (;;) {
      const next = await tx.pictureJob.findFirst({
        where: { collectionId, status: "queued" },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, collectionId: true, kind: true, input: true, uploadId: true, createdAt: true },
      });
      if (!next) return null;
      const { count } = await tx.pictureJob.updateMany({
        where: { id: next.id, status: "queued" },
        data: { status: "running", startedAt: now },
      });
      if (count === 1) {
        const { createdAt: queuedAt, ...job } = next;
        return { ...job, startedAt: now, queuedAt };
      }
    }
  },
  idOf: ({ id }) => id,
  goesOn: async (job) => (await collectionDb(job.collectionId).pictureJob.count({ where: stillOurs(job) })) > 0,
  async running(only) {
    const rows = await instanceTaskDb("background_work").pictureJob.findMany({
      where: { status: "running", ...only },
      select: { id: true, collectionId: true },
    });
    return rows.map(({ id, collectionId }) => ({ job: id, collectionId }));
  },
  async putBack(tx, id) {
    const { count } = await tx.pictureJob.updateMany({
      where: { id, status: "running" },
      data: { status: "queued", startedAt: null },
    });
    return count > 0;
  },
  // Its picture stays for the sweep of unsaved uploads.
  async giveUp(tx, id) {
    const { count } = await tx.pictureJob.updateMany({
      where: { id, status: "running" },
      data: { status: "failed", message: STOPPED_THE_APP_TEXT, finishedAt: new Date() },
    });
    return count > 0;
  },
  queueDepth: () => instanceTaskDb("background_work").pictureJob.count({ where: { status: "queued" } }),
};

// ── An uploaded photo ─────────────────────────────────────────────────────────────────────────────

/** Makes an uploaded photo's two sizes. Its input is the picture itself. */
export const PHOTO_JOB = "photo";

/**
 * Take an uploaded photo (#112): its bytes go to storage as they come in, and the photo's two sizes are
 * made of them in the background. Answers the staged upload that a dialog then saves.
 */
export async function takeUploadedPhoto(
  ownerId: string,
  collectionId: string,
  body: AsyncIterable<Uint8Array>
): Promise<PictureJobAnswer<StagedUpload>> {
  await assertCollectionOwner(ownerId, collectionId);
  const uploadId = await stageRawPicture(collectionId, body);
  return askForPictureJob<StagedUpload>(collectionId, { kind: PHOTO_JOB, input: {}, uploadId });
}
