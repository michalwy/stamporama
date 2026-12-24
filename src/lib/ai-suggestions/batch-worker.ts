import "server-only";
import { sharedQueue, type SharedQueueSpec } from "../platform/shared-queue";
import { whenDue } from "../platform/when-due";
import {
  TILE_BATCH_HANDLER,
  advanceBatchReads,
  countDueReads,
  dueCollections,
  finishRuns,
  giveUpRound,
  holdReads,
  roundAskedAt,
  roundIsDue,
  standingRounds,
} from "./batch-reads";
import { BATCH_POLL_INTERVAL_MS, pollAiBatches, type AiBatchHandlers } from "./batches";
import { CATALOGUE_BATCH_HANDLER } from "./catalogue-fill";
import { AI_BATCH_WORKER } from "./queue";
import { STOPPED_THE_APP_TEXT } from "./shortlist-rules";

/**
 * The batch worker (#3452; ADR-0094 §8, ADR-0018): everything that goes through the provider's Batch
 * API and comes back, except the preparing of a catalogue fill, which has a worker of its own.
 *
 * Two things, for work nobody waits for:
 *
 * - **once a minute**, for the installation and not for each process (#3537), it looks at the open
 *   batches (#3265): those whose sending was cut off are looked for at the provider, those that have
 *   ended are collected;
 * - its **queue** is the tile reads carried across rounds (#3271, `ai_batch_read`), a collection's round
 *   at a time: answered turns are taken and the next round is sent. Processes that work share it: the
 *   rounds of different collections go on side by side, one collection has one. A press wakes it, and
 *   so does a batch just collected, since the queue is drained after each look.
 */

const POLL_INTERVAL_MS = 5_000;

/** What each purpose does with its batches. */
export const AI_BATCH_HANDLERS: AiBatchHandlers = {
  catalogue: CATALOGUE_BATCH_HANDLER,
  compare: TILE_BATCH_HANDLER,
  suggest_batch: TILE_BATCH_HANDLER,
};

/** The look at the open batches, of the installation or of one collection. */
export async function lookAtBatches(collectionId?: string): Promise<void> {
  await pollAiBatches(AI_BATCH_HANDLERS, collectionId);
  // One whose last read ended just before its process did.
  await finishRuns(collectionId);
}

/** A collection's round. It has one at a time, so the collection's id is the round's as well. */
export const batchRoundQueue: SharedQueueSpec<{ collectionId: string }> = {
  id: AI_BATCH_WORKER,
  tag: "ai-batches",
  pollEveryMs: POLL_INTERVAL_MS,
  classes: ["soon"],
  slots: { any: 1 },
  lane: { any: 1 },
  waiting: (only) => dueCollections(only),
  standing: standingRounds,
  async take(tx, collectionId, { now }) {
    const queuedAt = await roundAskedAt(tx, collectionId, now);
    return queuedAt && { collectionId, queuedAt };
  },
  idOf: ({ collectionId }) => collectionId,
  // No row says that a round goes on: until it is recorded its reads simply still wait, and from then on
  // the batch's own row says how far it got. So a round is over whenever its run is, and one that was cut
  // off is there to be taken as long as a read still waits.
  goesOn: async () => false,
  running: async () => [],
  putBack: (tx, collectionId) => roundIsDue(tx, collectionId),
  giveUp: (tx, collectionId) => giveUpRound(tx, collectionId, STOPPED_THE_APP_TEXT),
  async run({ collectionId }, held) {
    try {
      await advanceBatchReads(collectionId, new Date(), held);
    } catch (err) {
      // Left alone for a while, or it would be claimed again at once and fail the same way.
      await holdReads({ collectionId });
      throw err;
    }
  },
  queueDepth: () => countDueReads(),
  onPoll: async () => void (await whenDue("ai-batches", BATCH_POLL_INTERVAL_MS, () => lookAtBatches())),
};

export const aiBatchWorker = sharedQueue(batchRoundQueue);
