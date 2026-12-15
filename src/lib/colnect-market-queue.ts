// The Prepare screen's Colnect market reads (#2808) — which offers are waiting, which one is being read
// and which failed. Pure; the screen (`prepare/use-prepare-market-reads.ts`) drives the one handoff
// node the Assistant answers on.
//
// Every read is asked for by the collector: a row's own button or the ticked rows, never the screen
// loading or scrolling (the owner, 2026-12-06: Colnect is not to be flooded with requests). Reads run
// one at a time, and a failed read stops the rest of the run — the next read of the same run would meet
// the same closed tab, signed-out session or anti-bot page (#419), and asking again is a request more.
// The offers it did not reach are kept as a **stopped run** (#3101) rather than dropped, so the screen
// can say where and why it stopped and the collector can resume it — never resumed on its own.
//
// A run has no cap (#2867, the owner on 2026-12-07: every ticked offer is read, where #2808 took at
// most 25); the reads are paced instead.

/** The least time between one offer's read and the next — counted from the moment the Assistant answered
 *  the last read (its last Colnect page) to the next one handed over, so the time spent keeping a read
 *  counts towards it. Inside one read the Assistant keeps the same pace between its own requests
 *  (`COLNECT_MARKET_INTERVAL_MS` + jitter, 2–4 s, #3247), so a set offer's many pages are no denser. */
export const MARKET_READ_MIN_GAP_MS = 2_000;

/** A random extra added to the gap, drawn afresh for each read (the owner, 2026-12-07, #2867 — Link
 *  all's model, #2854), so the reads do not fall on a fixed rhythm. */
export const MARKET_READ_GAP_JITTER_MS = 2_000;

/** One read's gap: the minimum plus a random 0–`MARKET_READ_GAP_JITTER_MS` (`random` is `Math.random`'s shape). */
export function marketReadGapMs(random: () => number = Math.random): number {
  return MARKET_READ_MIN_GAP_MS + Math.floor(random() * (MARKET_READ_GAP_JITTER_MS + 1));
}

/** How long to hold the next read back: what is left of `gap` since the last read was answered, or 0. */
export function marketReadWaitMs(lastAnsweredAt: number | null, now: number, gap: number): number {
  if (lastAnsweredAt === null) return 0;
  return Math.max(0, lastAnsweredAt + gap - now);
}

export interface MarketReadQueue {
  /** Offers waiting, in the order asked. */
  waiting: string[];
  /** The offer being read now. */
  current: string | null;
  /** The last read of an offer that failed, in the Assistant's or the instance's own words. */
  failed: Record<string, string>;
  /** Offers this run has finished with — read, or skipped for having left the screen. Starts again at 0
   *  when a press finds nothing waiting or being read; with `waiting` and `current` it is the progress. */
  done: number;
  /** A run a failed read stopped with offers still to read (#3101), until it is resumed or dismissed. */
  stopped: StoppedMarketRun | null;
}

/** What a failed read left behind (#3101): the offer it failed on, why, and the offers not read. */
export interface StoppedMarketRun {
  /** The offer whose read failed. */
  offerId: string;
  /** The Assistant's or the instance's own words, as the offer's row shows them. */
  message: string;
  /** The offers not read, in the order a resume reads them: the failed one first while it is still
   *  unread, then the ones the run had not reached. An offer asked for again in the meantime leaves it. */
  unread: string[];
  /** Offers the run had finished with when it stopped — where a resume's progress counts on from. */
  done: number;
}

export const EMPTY_MARKET_READ_QUEUE: MarketReadQueue = {
  waiting: [],
  current: null,
  failed: {},
  done: 0,
  stopped: null,
};

export type MarketReadStatus =
  | { kind: "idle" }
  | { kind: "waiting" }
  | { kind: "reading" }
  | { kind: "failed"; message: string };

/**
 * Queue reads of these offers, in the order given — all of them (#2867). An offer already waiting or
 * being read is not queued twice; a failure it carried is cleared, being asked again. A press on an idle
 * queue starts a new run, so its progress counts from 0.
 */
export function enqueueMarketReads(queue: MarketReadQueue, offerIds: readonly string[]): MarketReadQueue {
  const idle = queue.current === null && queue.waiting.length === 0;
  const waiting = [...queue.waiting];
  const queued = new Set(waiting);
  const failed = { ...queue.failed };
  for (const id of offerIds) {
    if (id === queue.current || queued.has(id)) continue;
    waiting.push(id);
    queued.add(id);
    delete failed[id];
  }
  // An offer of a stopped run asked for again is read now, so a resume does not read it twice (#3101).
  let stopped = queue.stopped;
  if (stopped) {
    const asked = new Set(offerIds);
    const unread = stopped.unread.filter((id) => !asked.has(id));
    stopped = unread.length === 0 ? null : unread.length === stopped.unread.length ? stopped : { ...stopped, unread };
  }
  return { ...queue, waiting, failed, done: idle ? 0 : queue.done, stopped };
}

/** The run's progress: offers finished with, and the run's size so far. */
export function marketReadProgress(queue: MarketReadQueue): { done: number; total: number } {
  return { done: queue.done, total: queue.done + queue.waiting.length + (queue.current === null ? 0 : 1) };
}

/** Start the next read, if none is running. */
export function takeNextMarketRead(queue: MarketReadQueue): MarketReadQueue {
  if (queue.current !== null || queue.waiting.length === 0) return queue;
  const [current, ...waiting] = queue.waiting;
  return { ...queue, current, waiting };
}

/**
 * The running read ended. A failure is kept against its offer and ends the run: the rest stop waiting.
 * Where offers were still to be read they are kept as the stopped run (#3101) — together with any an
 * earlier stopped run still held — for the collector to resume.
 */
export function finishMarketRead(
  queue: MarketReadQueue,
  outcome: { ok: true } | { ok: false; message: string }
): MarketReadQueue {
  if (queue.current === null) return queue;
  if (outcome.ok) return { ...queue, current: null, done: queue.done + 1 };
  const failedId = queue.current;
  const left = [...new Set([...queue.waiting, ...(queue.stopped?.unread ?? [])])].filter((id) => id !== failedId);
  return {
    waiting: [],
    current: null,
    failed: { ...queue.failed, [failedId]: outcome.message },
    done: queue.done,
    stopped:
      left.length > 0
        ? { offerId: failedId, message: outcome.message, unread: [failedId, ...left], done: queue.done }
        : null,
  };
}

/**
 * Read the stopped run's offers again (#3101) — the one it failed on first, then the rest in order — at
 * the run's usual pace; the collector's press, never the screen's own. On an idle queue the run's
 * progress counts on from where it stopped; with a run going they join it, as any press does.
 */
export function resumeMarketReads(queue: MarketReadQueue): MarketReadQueue {
  const stopped = queue.stopped;
  if (!stopped) return queue;
  const idle = queue.current === null && queue.waiting.length === 0;
  const next = enqueueMarketReads({ ...queue, stopped: null }, stopped.unread);
  return idle ? { ...next, done: stopped.done } : next;
}

/** Forget the stopped run: its offers stay unread until asked for again. */
export function dismissStoppedMarketRun(queue: MarketReadQueue): MarketReadQueue {
  return queue.stopped ? { ...queue, stopped: null } : queue;
}

/** The offer taken has left the screen or lost its Colnect link since it was queued: passed over unread. */
export function skipMarketRead(queue: MarketReadQueue): MarketReadQueue {
  if (queue.current === null) return queue;
  return { ...queue, current: null, done: queue.done + 1 };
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
