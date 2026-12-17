import "server-only";
import {
  claimNextOfferPhotoGeneration,
  failOfferPhotoGeneration,
  requeueStalledOfferPhotoGenerations,
  runOfferPhotoGeneration,
} from "./offer-photo-generation";
import {
  claimNextFacebookLotPhoto,
  failFacebookLotPhoto,
  refreshFacebookLotPhotosForOffer,
  requeueStalledFacebookLotPhotos,
  runFacebookLotPhoto,
} from "./facebook-lot-photos";
import { settleReadyAfterPhotos } from "./offers/lifecycle";
import { queueWorker, type JobOutcome } from "./platform/jobs";
import { prisma } from "./db";

/**
 * In-process worker draining the offer photo generation queue (#311).
 *
 * Why in-process
 * --------------
 * Same reasoning as the photo orphan-GC sweep: a self-hosted single-container deployment should not
 * grow a second compose service (or a broker) to render a few collages. The queue is a table, the
 * worker is a timer inside the app process, a queue worker of the job registry (`platform/jobs.ts`)
 * listed in `instrumentation-node.ts`. Concurrency is deliberately **one job at a time** — rendering is CPU-bound through
 * `sharp`, so running several in parallel would only make the web requests sharing this process slower.
 *
 * Crash safety comes from the queue, not from the worker: a run left `running` by a restart is
 * requeued at boot, and a render is a full replacement, so repeating one is always safe.
 *
 * `kick` exists so pressing Generate feels immediate rather than waiting out the poll interval. It is
 * best-effort and unawaited — the poll is what guarantees the job runs.
 *
 * It drains a second queue behind the first (#1861): the captioned Facebook lot photos, each drawn
 * from its offer's images. The offer queue always goes first, since a lot photo drawn from images
 * about to be replaced would only be drawn again — and an offer run that succeeds brings its post's
 * lot photos in line, which queues them.
 */

type Claimed = { kind: "offer" | "lot"; offerId: string };

/** The offer queue first, then the lot photos behind it. */
async function claimNext(): Promise<Claimed | null> {
  const offerId = await claimNextOfferPhotoGeneration();
  if (offerId) return { kind: "offer", offerId };
  const lotOfferId = await claimNextFacebookLotPhoto();
  return lotOfferId ? { kind: "lot", offerId: lotOfferId } : null;
}

/** Run one claimed job. Never throws: a failing job is recorded on its row, and said to the job's
 * timing (#3315). */
async function runClaimed({ kind, offerId }: Claimed): Promise<JobOutcome> {
  if (kind === "lot") {
    try {
      await runFacebookLotPhoto(offerId);
    } catch (err) {
      console.error(`[offer-photos] the Facebook lot photo of offer ${offerId} failed`, err);
      await failFacebookLotPhoto(offerId, err);
      return { failed: `Facebook lot photo: ${err instanceof Error ? err.message : String(err)}` };
    }
    return;
  }
  try {
    await runOfferPhotoGeneration(offerId);
  } catch (err) {
    console.error(`[offer-photos] generation failed for offer ${offerId}`, err);
    await failOfferPhotoGeneration(offerId, err);
    const message = err instanceof Error ? err.message : String(err);
    await settleReady(offerId, message);
    return { failed: message };
  }
  await settleReady(offerId, null);
  try {
    await refreshFacebookLotPhotosForOffer(offerId);
  } catch (err) {
    console.error(`[offer-photos] queueing the lot photo of offer ${offerId} failed`, err);
  }
}

/** End an offer's wait for Ready on this run (#1893) — a no-op for an offer that is not waiting.
 * Never throws: the run's own outcome is already recorded, and the queue must keep draining. */
async function settleReady(offerId: string, failure: string | null): Promise<void> {
  try {
    await settleReadyAfterPhotos(offerId, failure);
  } catch (err) {
    console.error(`[offer-photos] settling the ready wait of offer ${offerId} failed`, err);
  }
}

export const offerPhotoWorker = queueWorker<Claimed>({
  id: "offer-photo-worker",
  tag: "offer-photos",
  pollEveryMs: 5_000,
  async requeueStalled() {
    const requeued = await requeueStalledOfferPhotoGenerations();
    if (requeued > 0) {
      console.log(`[offer-photos] requeued ${requeued} generation(s) left running by a restart`);
    }
    const lots = await requeueStalledFacebookLotPhotos();
    if (lots > 0) {
      console.log(`[offer-photos] requeued ${lots} Facebook lot photo(s) left running by a restart`);
    }
  },
  claim: claimNext,
  run: runClaimed,
  async queueDepth() {
    const [offers, lots] = await Promise.all([
      prisma.offerPhotoGeneration.count({ where: { status: "queued" } }),
      prisma.facebookLotPhoto.count({ where: { status: "queued" } }),
    ]);
    return offers + lots;
  },
});

/** Nudge the worker after enqueuing, so Generate starts rendering now instead of on the next poll.
 * Fire-and-forget by design. */
export function kickOfferPhotoWorker(): void {
  offerPhotoWorker.kick();
}
