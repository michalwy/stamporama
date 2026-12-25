import "server-only";
import { Prisma } from "@/generated/prisma/client";
import {
  collectionsWithOfferPhotosToMake,
  countQueuedOfferPhotoRuns,
  failOfferPhotoGeneration,
  giveUpOfferPhotoRun,
  isOfferPhotoRunGoingOn,
  OFFER_PHOTOS_STOPPED_THE_APP_TEXT,
  offerPhotosBeingMade,
  putOfferPhotoRunBack,
  runOfferPhotoGeneration,
  standingOfferPhotoRuns,
  takeNextOfferPhotoRun,
  type OfferPhotoRun,
} from "./offer-photo-generation";
import { settleReadyAfterPhotos } from "./offers/lifecycle";
import { groupPosts } from "./platform-module-registry";
import type { JobOutcome } from "./platform/jobs";
import { sharedQueue, type SharedQueueSpec } from "./platform/shared-queue";
import { together } from "./platform/turns";
import { logError, logWarning } from "./platform/server-log";

/**
 * Making the listing photos of offers (#311; ADR-0018): the queue is `offer_photo_generation`, and every
 * process that does background work takes offers from it (#3534, `platform/shared-queue.ts`).
 *
 * **One offer at a time in a process**: rendering is CPU-bound through `sharp`, so several at once would
 * only make the web requests sharing the process slower. Different offers, of one collection too, are
 * drawn side by side by different processes.
 *
 * Behind the offers come the captioned Facebook lot photos (#1861), jobs of a table of their own in the
 * same queue. Each is drawn from its offer's images, so the two of one offer never run beside each other
 * (ADR-0097 decision 3): each looks at the other's row as it is taken. Within a class the
 * offers of a collection go first, since a lot photo drawn from images about to be replaced would only be drawn again — and an
 * offer run that succeeds brings its post's lot photos in line, which queues them.
 *
 * Crash safety comes from the queue, not from the worker: a run left `running` by a process that went
 * away goes back in its place, and a render is a full replacement, so repeating one is always safe.
 *
 * `kick` exists so pressing Generate feels immediate rather than waiting out the poll interval. It is
 * best-effort and unawaited — the poll is what guarantees the job runs.
 */

export type OfferPhotoJob = { kind: "offer" | "lot" } & OfferPhotoRun;

const lotPhotos = async () => (await groupPosts()).lotPhotoJobs;

/** An offer and its lot photo have one id between them, so a job's says which of the two it is. */
const LOT = "lot:";
const lotOf = (job: string) => (job.startsWith(LOT) ? job.slice(LOT.length) : null);

/** Never throws: a failing run is recorded on its row, and said to the job's timing (#3315). */
async function makeOfferPhotos(run: OfferPhotoRun): Promise<JobOutcome> {
  const { offerId, collectionId } = run;
  const superseded = () =>
    logWarning(`[offer-photos] another process took over the generation for offer ${offerId}; this one is dropped`);
  try {
    if ((await runOfferPhotoGeneration(run)) === "superseded") return superseded();
  } catch (err) {
    logError(`[offer-photos] generation failed for offer ${offerId}`, err);
    if (!(await failOfferPhotoGeneration(run, err))) return superseded();
    const message = err instanceof Error ? err.message : String(err);
    await settleReady(collectionId, offerId, message);
    return { failed: message };
  }
  await settleReady(collectionId, offerId, null);
  try {
    await (await groupPosts()).refreshLotPhotosForOffer(collectionId, offerId, run.class);
  } catch (err) {
    logError(`[offer-photos] queueing the lot photo of offer ${offerId} failed`, err);
  }
}

/** End an offer's wait for Ready on this run (#1893) — a no-op for an offer that is not waiting.
 * Never throws: the run's own outcome is already recorded, and the queue must keep draining. */
async function settleReady(collectionId: string, offerId: string, failure: string | null): Promise<void> {
  try {
    await settleReadyAfterPhotos(collectionId, offerId, failure);
  } catch (err) {
    logError(`[offer-photos] settling the ready wait of offer ${offerId} failed`, err);
  }
}

export const offerPhotoQueue: SharedQueueSpec<OfferPhotoJob> = {
  id: "offer-photo-worker",
  tag: "offer-photos",
  pollEveryMs: 5_000,
  classes: ["interactive", "soon"],
  slots: { any: 1 },
  async waiting(only) {
    const lots = await lotPhotos();
    const drawn = (await lots.running(only)).map(({ job }) => job);
    const [offers, behind] = await Promise.all([collectionsWithOfferPhotosToMake(only, drawn), lots.waiting(only)]);
    return together([...offers, ...behind]);
  },
  // Told apart as `idOf` does.
  standing: async (now) => Prisma.sql`
    ${standingOfferPhotoRuns()} UNION ALL
    SELECT "collectionId", ${LOT} || "id", "priority", "behind", "turn", "queuedAt", "since", "attempts", "later", "until"
    FROM (${await (await lotPhotos()).standing(now)}) AS "lot"`,
  async take(tx, collectionId, taking) {
    const offer = await takeNextOfferPhotoRun(tx, collectionId, taking);
    if (offer) return { kind: "offer", ...offer };
    const lot = await (await lotPhotos()).take(tx, collectionId, taking);
    return lot && { kind: "lot", ...lot };
  },
  idOf: ({ kind, offerId }) => (kind === "lot" ? LOT + offerId : offerId),
  goesOn: async (job) => (job.kind === "lot" ? (await lotPhotos()).goesOn(job) : isOfferPhotoRunGoingOn(job)),
  async running(only) {
    const [offers, lots] = await Promise.all([offerPhotosBeingMade(only), (await lotPhotos()).running(only)]);
    return [
      ...offers.map(({ offerId, collectionId }) => ({ job: offerId, collectionId })),
      ...lots.map(({ job, collectionId }) => ({ job: LOT + job, collectionId })),
    ];
  },
  async putBack(tx, job) {
    const lot = lotOf(job);
    return lot ? (await lotPhotos()).putBack(tx, lot) : putOfferPhotoRunBack(tx, job);
  },
  async giveUp(tx, job) {
    const lot = lotOf(job);
    if (lot) return (await lotPhotos()).giveUp(tx, lot);
    if (!(await giveUpOfferPhotoRun(tx, job))) return false;
    // An offer that waits for its photos to become Ready would wait for ever.
    const { collectionId } = await tx.offer.findUniqueOrThrow({ where: { id: job }, select: { collectionId: true } });
    await settleReadyAfterPhotos(collectionId, job, OFFER_PHOTOS_STOPPED_THE_APP_TEXT, tx);
    return true;
  },
  run: async (job, held) => (job.kind === "lot" ? (await lotPhotos()).run(job, held) : makeOfferPhotos(job)),
  async queueDepth() {
    const [offers, lots] = await Promise.all([countQueuedOfferPhotoRuns(), (await lotPhotos()).queueDepth()]);
    return offers + lots;
  },
};

export const offerPhotoWorker = sharedQueue(offerPhotoQueue);

/** Nudge the worker after enqueuing, so Generate starts rendering now instead of on the next poll.
 * Fire-and-forget by design. */
export function kickOfferPhotoWorker(): void {
  offerPhotoWorker.kick();
}
