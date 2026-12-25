import "server-only";
import {
  collectionsWithScansToPrepare,
  failScanUpload,
  giveUpScanUpload,
  isInPreparation,
  prepareScanUpload,
  putScanUploadBack,
  scansBeingPrepared,
  standingScanUploads,
  ScanTakenOverError,
  takeNextScanUpload,
  type QueuedScan,
} from "./scan-uploads";
import { DuplicateScanError } from "./scan-sheets";
import { sharedQueue, type SharedQueueSpec } from "./platform/shared-queue";
import { instanceTaskDb } from "./db-handles";
import { logError, logInfo, logWarning } from "./platform/server-log";

/**
 * Preparing uploaded card scans (#1567; ADR-0018): the queue is `scan_upload`, and every process that does
 * background work takes scans from it (#3535, `platform/shared-queue.ts`).
 *
 * **One scan at a time in a process**: a card is a ~140 Mpx decode through `sharp`, and two at once would
 * only double what it needs of memory, and make the web requests sharing the process slower for longer.
 * The app may slow briefly while a large scan is prepared; that was accepted.
 *
 * **One at a time in a collection**, in all processes together (ADR-0097 decision 3): cards are numbered in
 * the order they were added, a back joins its front, and a scan is compared with those before it.
 *
 * Crash safety comes from the queue, not from the worker: a scan left `preparing` by a process that went
 * away goes back in its place, and a preparation is all-or-nothing, so repeating one never makes a
 * second card.
 *
 * `kick` exists so a scan starts being prepared the moment its last piece is in rather than on the
 * next poll. It is best-effort and unawaited — the poll is what guarantees the scan is prepared.
 */

export const scanUploadQueue: SharedQueueSpec<QueuedScan> = {
  id: "scan-upload-worker",
  tag: "scan-uploads",
  pollEveryMs: 5_000,
  // The card it becomes is what the person who sent it waits for. Its place in the collection's line is not
  // the class's to change.
  classes: ["interactive"],
  slots: { any: 1 },
  lane: { any: 1 },
  waiting: collectionsWithScansToPrepare,
  standing: standingScanUploads,
  take: takeNextScanUpload,
  idOf: ({ id }) => id,
  goesOn: isInPreparation,
  running: async (only) => (await scansBeingPrepared(only)).map(({ id, collectionId }) => ({ job: id, collectionId })),
  putBack: putScanUploadBack,
  giveUp: giveUpScanUpload,
  /** Never throws: a failing scan is recorded on its row, with the reason the card shows, and said
   * to the job's timing (#3315). */
  async run(scan) {
    try {
      await prepareScanUpload(scan);
    } catch (err) {
      // Held as a lookalike (#3273): the row already says so and waits for the collector.
      if (err instanceof DuplicateScanError) {
        logInfo(`[scan-uploads] scan ${scan.id} looks like one already uploaded; held`);
        return;
      }
      if (err instanceof ScanTakenOverError) {
        logWarning(`[scan-uploads] scan ${scan.id} was taken over while it was prepared; dropped here`);
        return;
      }
      logError(`[scan-uploads] preparing scan ${scan.id} failed`, err);
      await failScanUpload(scan, err);
      return { failed: err instanceof Error ? err.message : String(err) };
    }
  },
  queueDepth: () => instanceTaskDb("background_work").scanUpload.count({ where: { status: "queued" } }),
};

export const scanUploadWorker = sharedQueue(scanUploadQueue);

/** Nudge the worker after a scan joins the queue. Fire-and-forget. */
export function kickScanUploadWorker(): void {
  scanUploadWorker.kick();
}
