import "server-only";
import {
  claimNextScanUpload,
  failScanUpload,
  prepareScanUpload,
  requeueStalledScanUploads,
  ScanTakenOverError,
  type QueuedScan,
} from "./scan-uploads";
import { DuplicateScanError } from "./scan-sheets";
import { queueWorker } from "./platform/jobs";
import { instanceTaskDb } from "./db-handles";

/**
 * In-process worker preparing uploaded card scans (#1567; ADR-0018).
 *
 * The offer photo worker's shape: the queue is `scan_upload`, the worker a queue worker of the job
 * registry (`platform/jobs.ts`) listed in `instrumentation-node.ts`, and nothing else to deploy — a worker
 * container for everyone was rejected with the collector, and is a choice since #3459. **One scan at a time**: a card is a ~140 Mpx
 * decode through `sharp`, and two at once would only make the web requests sharing this process
 * slower for longer. The app may slow briefly while a large scan is prepared; that was accepted.
 *
 * Crash safety comes from the queue, not from the worker: a scan left `preparing` by a process that
 * went away is requeued when the background work is next gained (#3450), and a preparation is
 * all-or-nothing, so repeating one never makes a second card.
 *
 * `kick` exists so a scan starts being prepared the moment its last piece is in rather than on the
 * next poll. It is best-effort and unawaited — the poll is what guarantees the scan is prepared.
 */

export const scanUploadWorker = queueWorker<QueuedScan>({
  id: "scan-upload-worker",
  tag: "scan-uploads",
  pollEveryMs: 5_000,
  async requeueStalled() {
    const requeued = await requeueStalledScanUploads();
    if (requeued > 0) {
      console.log(`[scan-uploads] requeued ${requeued} scan(s) left mid-preparation by a restart`);
    }
  },
  giveBack: async ({ id }) => void (await requeueStalledScanUploads({ id })),
  claim: () => claimNextScanUpload(),
  /** Never throws: a failing scan is recorded on its row, with the reason the card shows, and said
   * to the job's timing (#3315). */
  async run(scan) {
    try {
      await prepareScanUpload(scan);
    } catch (err) {
      // Held as a lookalike (#3273): the row already says so and waits for the collector.
      if (err instanceof DuplicateScanError) {
        console.log(`[scan-uploads] scan ${scan.id} looks like one already uploaded; held`);
        return;
      }
      if (err instanceof ScanTakenOverError) {
        console.warn(`[scan-uploads] scan ${scan.id} was taken over while it was prepared; dropped here`);
        return;
      }
      console.error(`[scan-uploads] preparing scan ${scan.id} failed`, err);
      await failScanUpload(scan, err);
      return { failed: err instanceof Error ? err.message : String(err) };
    }
  },
  queueDepth: () => instanceTaskDb("background_work").scanUpload.count({ where: { status: "queued" } }),
});

/** Nudge the worker after a scan joins the queue. Fire-and-forget. */
export function kickScanUploadWorker(): void {
  scanUploadWorker.kick();
}
