import "server-only";
import { aiBatchWorker } from "./ai-suggestions/batch-worker";
import { catalogueFillWorker } from "./ai-suggestions/catalogue-fill";
import { aiConditionWorker } from "./ai-suggestions/condition-check";
import { lotPhotoWorker } from "./ai-suggestions/lot-check";
import { photoReadWorker } from "./ai-suggestions/photo-identify";
import { aiSuggestionWorker } from "./ai-suggestions/worker";
import { delcampeCategoryWorker } from "./delcampe-category-worker";
import { mailWorker } from "./mail/worker";
import { offerPhotoWorker } from "./offer-photo-worker";
import { recordQueueFigures } from "./platform/job-runs";
import { LoggableError } from "./platform/error-text";
import type { JobOutcome, QueueWorker } from "./platform/jobs";
import { onceEvery, queueMetricsText, type QueueFigures } from "./platform/metrics";
import { pictureJobWorker } from "./picture-job-worker";
import { scanUploadWorker } from "./scan-upload-worker";
import { logError } from "./platform/server-log";

/**
 * Every queue of the app, in the order in which they start (#3540). The job list
 * (`instrumentation-node.ts`) ends with these, the administrator's panel shows them, the worker counts
 * them for an autoscaler, and their length is written down, so a queue that is added here is in all four.
 */
export const QUEUE_WORKERS: readonly QueueWorker[] = [
  // Offer photo generation (#311), then the Facebook lot photos behind it (#1861): Generate only
  // enqueues, and this renders. One at a time.
  offerPhotoWorker,
  // Mail to the collector (#1372): sends what features queue and brings failures back round.
  mailWorker,
  // Work on pictures that somebody waits for (#3577): an uploaded photo made into its two sizes, a card
  // scan cut. The request asks for it and does none of it itself.
  pictureJobWorker,
  // Card scan preparation (#1567): finalizing an upload only queues the scan, and this prepares it.
  scanUploadWorker,
  // AI suggestions for card-scan tiles (#3181): a cut only queues the tiles, and this reads them.
  aiSuggestionWorker,
  // The condition mark check (#3425): what is seen on a tile, read after its cut and kept.
  aiConditionWorker,
  // AI work a press starts (#3452), so that no request does it in its own process: a photo taken on the
  // phone read, a catalogue fill prepared and sent, and what goes through the provider's Batch API sent,
  // looked for when its sending was cut off, and collected.
  photoReadWorker,
  // The photos of a lot somebody offers (#3815), each read on its own.
  lotPhotoWorker,
  catalogueFillWorker,
  aiBatchWorker,
  // The walk of Delcampe's category list when *Read it now* asks for it (#3453). One runs at a time,
  // whoever begins it.
  delcampeCategoryWorker,
];

/** Those whose jobs work on pictures, which takes several cores each: what they need of workers is added up
 * (`workersWanted`). A new queue that decodes or draws belongs here too. */
const ON_PICTURES: ReadonlySet<QueueWorker> = new Set<QueueWorker>([offerPhotoWorker, pictureJobWorker, scanUploadWorker]);

/** What every queue holds at this moment, in all processes (ADR-0097 decision 10). */
export async function readQueueFigures(workers: readonly QueueWorker[] = QUEUE_WORKERS): Promise<QueueFigures[]> {
  const figures = await Promise.all(
    workers.map(async (worker) => {
      const load = await worker.load();
      return load ? [{ queue: worker.id, atOnce: worker.concurrency, onPictures: ON_PICTURES.has(worker), ...load }] : [];
    })
  );
  return figures.flat();
}

/**
 * Write down what every queue holds (#3509), by the same count, so that the history and `/metrics` cannot
 * disagree. Unlike there, a queue that cannot be counted leaves the others written: it gets no row, and the
 * run says that it failed.
 */
export async function sampleQueues(workers: readonly QueueWorker[] = QUEUE_WORKERS, sampledAt?: Date): Promise<JobOutcome> {
  const failed: string[] = [];
  const figures = await Promise.all(
    workers.map(async (worker) => {
      try {
        return await readQueueFigures([worker]);
      } catch (err) {
        logError(`[jobs] counting the queue of ${worker.id} failed`, err);
        failed.push(worker.id);
        return [];
      }
    })
  );
  await recordQueueFigures(figures.flat(), sampledAt);
  if (failed.length > 0) return { failedBy: new LoggableError(`Could not be counted: ${failed.join(", ")}.`) };
}

/** Often enough to scale by, and however many ask, it is two small reads per queue. */
const READ_EVERY_MS = 5_000;

const lastFigures = onceEvery(READ_EVERY_MS, () => readQueueFigures());

/** What the worker answers at `/metrics`. */
export const queueMetrics = async (): Promise<string> => queueMetricsText(await lastFigures(), new Date());
