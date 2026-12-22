import "server-only";
import { queueWorker } from "../platform/jobs";
import { TILE_BATCH_HANDLER, advanceBatchReads, countDueReads, finishRuns, holdReads, nextDueCollection } from "./batch-reads";
import { BATCH_POLL_INTERVAL_MS, pollAiBatches, type AiBatchHandlers } from "./batches";
import { CATALOGUE_BATCH_HANDLER } from "./catalogue-fill";
import { AI_BATCH_WORKER } from "./queue";

/**
 * The batch worker (#3452; ADR-0094 §8, ADR-0018): everything that goes through the provider's Batch
 * API and comes back, except the preparing of a catalogue fill, which has a worker of its own.
 *
 * Two things, for work nobody waits for:
 *
 * - **once a minute** it looks at the open batches (#3265): those whose sending was cut off are looked
 *   for at the provider, those that have ended are collected;
 * - its **queue** is the tile reads carried across rounds (#3271, `ai_batch_read`), a collection at a
 *   time: answered turns are taken and the next round is sent. A press wakes it, and so does a batch
 *   just collected, since the queue is drained after each look.
 *
 * Nothing says a read is being worked on, and nothing has to be put back after a process that went
 * away: until its round is recorded a read simply still waits, and from then on the batch's own row
 * says how far it got.
 */

const POLL_INTERVAL_MS = 5_000;

/** What each purpose does with its batches. */
export const AI_BATCH_HANDLERS: AiBatchHandlers = {
  catalogue: CATALOGUE_BATCH_HANDLER,
  compare: TILE_BATCH_HANDLER,
  suggest_batch: TILE_BATCH_HANDLER,
};

/** When this process last looked at the open batches, and whether it is still at it: a batch's results
 *  can take longer than a tick to collect. */
const globalForBatches = globalThis as unknown as { aiBatchLook?: { at: number; looking: boolean } };

async function lookAtBatches(): Promise<void> {
  const look = (globalForBatches.aiBatchLook ??= { at: 0, looking: false });
  if (look.looking || Date.now() - look.at < BATCH_POLL_INTERVAL_MS) return;
  look.at = Date.now();
  look.looking = true;
  try {
    await pollAiBatches(AI_BATCH_HANDLERS);
    // One whose last read ended just before its process did.
    await finishRuns();
  } finally {
    look.looking = false;
  }
}

export const aiBatchWorker = queueWorker<{ collectionId: string }>({
  id: AI_BATCH_WORKER,
  tag: "ai-batches",
  pollEveryMs: POLL_INTERVAL_MS,
  requeueStalled: async () => {},
  giveBack: async () => {},
  claim: () => nextDueCollection(),
  async run({ collectionId }) {
    try {
      await advanceBatchReads(collectionId);
    } catch (err) {
      // Left alone for a while, or it would be claimed again at once and fail the same way.
      await holdReads({ collectionId });
      throw err;
    }
  },
  queueDepth: () => countDueReads(),
  onPoll: lookAtBatches,
});
