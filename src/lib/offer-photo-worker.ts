import "server-only";
import {
  claimNextOfferPhotoGeneration,
  failOfferPhotoGeneration,
  requeueStalledOfferPhotoGenerations,
  runOfferPhotoGeneration,
  type ClaimedOfferPhotoGeneration,
} from "./offer-photo-generation";
import { settleReadyAfterPhotos } from "./offers/lifecycle";
import { groupPosts } from "./platform-module-registry";
import { queueWorker, type JobOutcome } from "./platform/jobs";
import { instanceTaskDb } from "./db-handles";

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
 * requeued when the background work is next gained (#3450), and a render is a full replacement, so repeating one is always safe.
 *
 * `kick` exists so pressing Generate feels immediate rather than waiting out the poll interval. It is
 * best-effort and unawaited — the poll is what guarantees the job runs.
 *
 * It drains a second queue behind the first (#1861): the captioned Facebook lot photos, each drawn
 * from its offer's images. The offer queue always goes first, since a lot photo drawn from images
 * about to be replaced would only be drawn again — and an offer run that succeeds brings its post's
 * lot photos in line, which queues them.
 */

export type OfferPhotoJob =
  | ({ kind: "offer" } & ClaimedOfferPhotoGeneration)
  | { kind: "lot"; offerId: string };

/** The offer queue first, then the lot photos behind it. `only` narrows both to one offer, for tests
 * sharing one database. */
export async function claimNextOfferPhotoJob(only?: { offerId: string }): Promise<OfferPhotoJob | null> {
  const claimed = await claimNextOfferPhotoGeneration(only);
  if (claimed) return { kind: "offer", ...claimed };
  const lotOfferId = await (await groupPosts()).claimNextLotPhoto(only);
  return lotOfferId ? { kind: "lot", offerId: lotOfferId } : null;
}

/** Run one claimed job. Never throws: a failing job is recorded on its row, and said to the job's
 * timing (#3315). */
export async function runOfferPhotoJob(job: OfferPhotoJob): Promise<JobOutcome> {
  const { offerId } = job;
  if (job.kind === "lot") {
    try {
      await (await groupPosts()).runLotPhoto(offerId);
    } catch (err) {
      console.error(`[offer-photos] the Facebook lot photo of offer ${offerId} failed`, err);
      await (await groupPosts()).failLotPhoto(offerId, err);
      return { failed: `Facebook lot photo: ${err instanceof Error ? err.message : String(err)}` };
    }
    return;
  }
  const { collectionId } = job;
  try {
    if ((await runOfferPhotoGeneration(collectionId, offerId)) === "superseded") {
      console.warn(`[offer-photos] another process took over the generation for offer ${offerId}; this one is dropped`);
      return;
    }
  } catch (err) {
    console.error(`[offer-photos] generation failed for offer ${offerId}`, err);
    await failOfferPhotoGeneration(collectionId, offerId, err);
    const message = err instanceof Error ? err.message : String(err);
    await settleReady(collectionId, offerId, message);
    return { failed: message };
  }
  await settleReady(collectionId, offerId, null);
  try {
    await (await groupPosts()).refreshLotPhotosForOffer(offerId);
  } catch (err) {
    console.error(`[offer-photos] queueing the lot photo of offer ${offerId} failed`, err);
  }
}

/** End an offer's wait for Ready on this run (#1893) — a no-op for an offer that is not waiting.
 * Never throws: the run's own outcome is already recorded, and the queue must keep draining. */
async function settleReady(collectionId: string, offerId: string, failure: string | null): Promise<void> {
  try {
    await settleReadyAfterPhotos(collectionId, offerId, failure);
  } catch (err) {
    console.error(`[offer-photos] settling the ready wait of offer ${offerId} failed`, err);
  }
}

/** Put back in both queues what a restart left running, and say how many of each. `only` narrows
 * both to one offer, for tests sharing one database. */
export async function requeueStalledOfferPhotoJobs(only?: {
  offerId: string;
}): Promise<{ offers: number; lots: number }> {
  const offers = await requeueStalledOfferPhotoGenerations(only);
  if (offers > 0) {
    console.log(`[offer-photos] requeued ${offers} generation(s) left running by a restart`);
  }
  const lots = await (await groupPosts()).requeueStalledLotPhotos(only);
  if (lots > 0) {
    console.log(`[offer-photos] requeued ${lots} Facebook lot photo(s) left running by a restart`);
  }
  return { offers, lots };
}

export const offerPhotoWorker = queueWorker<OfferPhotoJob>({
  id: "offer-photo-worker",
  tag: "offer-photos",
  pollEveryMs: 5_000,
  async requeueStalled() {
    await requeueStalledOfferPhotoJobs();
  },
  async giveBack({ kind, offerId }) {
    if (kind === "lot") await (await groupPosts()).requeueStalledLotPhotos({ offerId });
    else await requeueStalledOfferPhotoGenerations({ offerId });
  },
  // Not the function itself: the registry hands a claim how many jobs are in flight, which is not
  // the offer this one narrows to.
  claim: () => claimNextOfferPhotoJob(),
  run: runOfferPhotoJob,
  async queueDepth() {
    const [offers, lots] = await Promise.all([
      instanceTaskDb("background_work").offerPhotoGeneration.count({ where: { status: "queued" } }),
      (await groupPosts()).countQueuedLotPhotos(),
    ]);
    return offers + lots;
  },
});

/** Nudge the worker after enqueuing, so Generate starts rendering now instead of on the next poll.
 * Fire-and-forget by design. */
export function kickOfferPhotoWorker(): void {
  offerPhotoWorker.kick();
}
