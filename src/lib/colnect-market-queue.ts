// The Prepare screen's Colnect market reads (#2808) — which offers are waiting, which one is being read
// and which failed. Pure; the screen (`prepare/use-prepare-market-reads.ts`) drives the one handoff
// node the Assistant answers on.
//
// Every read is asked for by the collector: a row's own button or the ticked rows, never the screen
// loading or scrolling (the owner, 2026-12-06: Colnect is not to be flooded with requests). Reads run
// one at a time, and a failed read stops the rest of the run — the next read of the same run would meet
// the same closed tab, signed-out session or anti-bot page (#419), and asking again is a request more.

/** The most offers one press queues — a page of the Prepare screen (`PREPARE_PAGE_SIZE`). */
export const MARKET_READS_PER_RUN = 25;

/** How long the screen waits between one offer's read and the next — on top of the Assistant's own
 *  second between pages (`COLNECT_MARKET_INTERVAL_MS`), so a run of reads is not one burst. */
export const MARKET_READ_PAUSE_MS = 2_000;

export interface MarketReadQueue {
  /** Offers waiting, in the order asked. */
  waiting: string[];
  /** The offer being read now. */
  current: string | null;
  /** The last read of an offer that failed, in the Assistant's or the instance's own words. */
  failed: Record<string, string>;
}

export const EMPTY_MARKET_READ_QUEUE: MarketReadQueue = { waiting: [], current: null, failed: {} };

export type MarketReadStatus =
  | { kind: "idle" }
  | { kind: "waiting" }
  | { kind: "reading" }
  | { kind: "failed"; message: string };

/**
 * Queue reads of these offers, in the order given. An offer already waiting or being read is not
 * queued twice; a failure it carried is cleared, being asked again. At most
 * {@link MARKET_READS_PER_RUN} wait at once — `dropped` says how many of these did not fit.
 */
export function enqueueMarketReads(
  queue: MarketReadQueue,
  offerIds: readonly string[]
): { queue: MarketReadQueue; dropped: number } {
  const waiting = [...queue.waiting];
  const failed = { ...queue.failed };
  let dropped = 0;
  for (const id of offerIds) {
    if (id === queue.current || waiting.includes(id)) continue;
    if (waiting.length >= MARKET_READS_PER_RUN) {
      dropped += 1;
      continue;
    }
    waiting.push(id);
    delete failed[id];
  }
  return { queue: { ...queue, waiting, failed }, dropped };
}

/** Start the next read, if none is running. */
export function takeNextMarketRead(queue: MarketReadQueue): MarketReadQueue {
  if (queue.current !== null || queue.waiting.length === 0) return queue;
  const [current, ...waiting] = queue.waiting;
  return { ...queue, current, waiting };
}

/** The running read ended. A failure is kept against its offer and ends the run: the rest stop waiting. */
export function finishMarketRead(
  queue: MarketReadQueue,
  outcome: { ok: true } | { ok: false; message: string }
): MarketReadQueue {
  if (queue.current === null) return queue;
  if (outcome.ok) return { ...queue, current: null };
  return { waiting: [], current: null, failed: { ...queue.failed, [queue.current]: outcome.message } };
}

/** Stop the run: the offers still waiting are not read. The one being read finishes. */
export function cancelMarketReads(queue: MarketReadQueue): MarketReadQueue {
  return { ...queue, waiting: [] };
}

export function marketReadStatus(queue: MarketReadQueue, offerId: string): MarketReadStatus {
  if (queue.current === offerId) return { kind: "reading" };
  if (queue.waiting.includes(offerId)) return { kind: "waiting" };
  const message = queue.failed[offerId];
  return message !== undefined ? { kind: "failed", message } : { kind: "idle" };
}
