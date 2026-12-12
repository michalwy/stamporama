import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cancelMarketReads,
  dismissStoppedMarketRun,
  EMPTY_MARKET_READ_QUEUE,
  enqueueMarketReads,
  finishMarketRead,
  MARKET_READ_GAP_JITTER_MS,
  MARKET_READ_MIN_GAP_MS,
  marketReadGapMs,
  marketReadProgress,
  marketReadStatus,
  marketReadWaitMs,
  resumeMarketReads,
  skipMarketRead,
  takeNextMarketRead,
} from "../../src/lib/colnect-market-queue";

// The Prepare screen's Colnect market reads (#2808): asked for, one at a time, a failure ending the run.

describe("enqueueMarketReads", () => {
  it("queues in the order asked, once each", () => {
    const queue = enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a", "b", "a"]);
    assert.deepEqual(queue.waiting, ["a", "b"]);
  });

  it("does not queue the offer being read again", () => {
    const running = takeNextMarketRead(enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a"]));
    assert.deepEqual(enqueueMarketReads(running, ["a", "b"]).waiting, ["b"]);
  });

  it("clears a failure the offer carried, being asked again", () => {
    const failed = { ...EMPTY_MARKET_READ_QUEUE, failed: { a: "No tab" } };
    assert.deepEqual(enqueueMarketReads(failed, ["a"]).failed, {});
  });

  it("queues every offer asked for, with no cap on a run (#2867)", () => {
    const ids = Array.from({ length: 400 }, (_, i) => `o${i}`);
    const queue = enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ids);
    assert.deepEqual(queue.waiting, ids);
  });
});

describe("a run of reads", () => {
  it("reads one at a time, in order", () => {
    let q = enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a", "b"]);
    q = takeNextMarketRead(q);
    assert.equal(q.current, "a");
    assert.equal(takeNextMarketRead(q), q, "nothing starts while a read runs");
    q = takeNextMarketRead(finishMarketRead(q, { ok: true }));
    assert.equal(q.current, "b");
    q = finishMarketRead(q, { ok: true });
    assert.deepEqual(q, { waiting: [], current: null, failed: {}, done: 2, stopped: null });
  });

  it("stops the rest on a failure and keeps it against its offer", () => {
    let q = takeNextMarketRead(enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a", "b", "c"]));
    q = finishMarketRead(q, { ok: false, message: "Signed out of Colnect" });
    assert.deepEqual(q.waiting, []);
    assert.equal(q.current, null);
    assert.deepEqual(q.failed, { a: "Signed out of Colnect" });
    assert.equal(q.done, 0);
    assert.deepEqual(marketReadStatus(q, "a"), { kind: "failed", message: "Signed out of Colnect" });
    assert.deepEqual(marketReadStatus(q, "b"), { kind: "idle" });
  });

  it("cancel stops the waiting offers and lets the running one finish", () => {
    let q = takeNextMarketRead(enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a", "b"]));
    q = cancelMarketReads(q);
    assert.equal(q.current, "a");
    assert.deepEqual(q.waiting, []);
    assert.deepEqual(marketReadStatus(q, "a"), { kind: "reading" });
  });

  it("states each offer's status", () => {
    const q = takeNextMarketRead(enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a", "b"]));
    assert.deepEqual(marketReadStatus(q, "a"), { kind: "reading" });
    assert.deepEqual(marketReadStatus(q, "b"), { kind: "waiting" });
    assert.deepEqual(marketReadStatus(q, "z"), { kind: "idle" });
  });
});

describe("a run's progress (#2867)", () => {
  it("counts reads and skips against the run's size", () => {
    let q = takeNextMarketRead(enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a", "b", "c"]));
    assert.deepEqual(marketReadProgress(q), { done: 0, total: 3 });
    q = takeNextMarketRead(finishMarketRead(q, { ok: true }));
    q = takeNextMarketRead(skipMarketRead(q));
    assert.equal(q.current, "c");
    assert.deepEqual(marketReadProgress(q), { done: 2, total: 3 });
  });

  it("grows with offers added during a run, and starts over on a press after it ended", () => {
    let q = finishMarketRead(takeNextMarketRead(enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a", "b"])), { ok: true });
    q = enqueueMarketReads(q, ["c"]);
    assert.deepEqual(marketReadProgress(q), { done: 1, total: 3 });
    q = finishMarketRead(takeNextMarketRead(q), { ok: true });
    q = finishMarketRead(takeNextMarketRead(q), { ok: true });
    assert.deepEqual(marketReadProgress(q), { done: 3, total: 3 });
    assert.deepEqual(marketReadProgress(enqueueMarketReads(q, ["d"])), { done: 0, total: 1 });
  });
});

describe("pacing the reads (#2867)", () => {
  it("draws each gap from 2 s up to 2 s more", () => {
    assert.equal(MARKET_READ_MIN_GAP_MS, 2_000);
    assert.equal(MARKET_READ_GAP_JITTER_MS, 2_000);
    assert.equal(marketReadGapMs(() => 0), 2_000);
    assert.equal(marketReadGapMs(() => 0.5), 3_000);
    assert.equal(marketReadGapMs(() => 0.999999), 4_000);
  });

  it("holds the next read for what is left of the gap since the last answer", () => {
    assert.equal(marketReadWaitMs(null, 5_000, 3_000), 0, "the first read goes at once");
    assert.equal(marketReadWaitMs(10_000, 10_500, 3_000), 2_500);
    assert.equal(marketReadWaitMs(10_000, 13_000, 3_000), 0);
    assert.equal(marketReadWaitMs(10_000, 20_000, 3_000), 0, "keeping a slow read counts towards the gap");
  });
});

describe("a stopped run (#3101)", () => {
  /** A run of a…e whose read of c failed after a and b were read. */
  function stoppedAtC() {
    let q = takeNextMarketRead(enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a", "b", "c", "d", "e"]));
    q = takeNextMarketRead(finishMarketRead(q, { ok: true }));
    q = takeNextMarketRead(finishMarketRead(q, { ok: true }));
    return finishMarketRead(q, { ok: false, message: "The Colnect page did not answer." });
  }

  it("keeps the offers a failure left unread, the failed one first, instead of dropping them", () => {
    const q = stoppedAtC();
    assert.deepEqual(q.stopped, {
      offerId: "c",
      message: "The Colnect page did not answer.",
      unread: ["c", "d", "e"],
      done: 2,
    });
    assert.deepEqual(q.waiting, [], "nothing more is read on its own");
    assert.deepEqual(marketReadProgress(q), { done: 2, total: 2 });
  });

  it("keeps nothing when the failed read was the run's last", () => {
    let q = takeNextMarketRead(enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a"]));
    q = finishMarketRead(q, { ok: false, message: "Signed out of Colnect" });
    assert.equal(q.stopped, null);
    assert.deepEqual(marketReadStatus(q, "a"), { kind: "failed", message: "Signed out of Colnect" });
  });

  it("resumes the failed offer first, then the rest, counting on from where it stopped", () => {
    let q = resumeMarketReads(stoppedAtC());
    assert.equal(q.stopped, null);
    assert.deepEqual(q.waiting, ["c", "d", "e"]);
    assert.deepEqual(q.failed, {}, "asked again, the failure is cleared");
    assert.deepEqual(marketReadProgress(q), { done: 2, total: 5 });
    q = takeNextMarketRead(q);
    assert.equal(q.current, "c");
    q = finishMarketRead(q, { ok: true });
    assert.deepEqual(marketReadProgress(q), { done: 3, total: 5 });
  });

  it("does nothing to a queue with no stopped run", () => {
    const q = enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a"]);
    assert.equal(resumeMarketReads(q), q);
    assert.equal(dismissStoppedMarketRun(q), q);
  });

  it("is forgotten on Dismiss, its offers left unread", () => {
    const q = dismissStoppedMarketRun(stoppedAtC());
    assert.equal(q.stopped, null);
    assert.deepEqual(q.waiting, []);
    assert.deepEqual(marketReadStatus(q, "c"), { kind: "failed", message: "The Colnect page did not answer." });
  });

  it("loses an offer asked for again in the meantime, so a resume never reads it twice", () => {
    let q = enqueueMarketReads(stoppedAtC(), ["c"]);
    assert.deepEqual(q.stopped?.unread, ["d", "e"]);
    q = enqueueMarketReads(q, ["d", "e"]);
    assert.equal(q.stopped, null, "nothing left to resume");
  });

  it("joins a run already going when resumed then", () => {
    let q = enqueueMarketReads(stoppedAtC(), ["x"]);
    q = takeNextMarketRead(q);
    q = resumeMarketReads(q);
    assert.equal(q.current, "x");
    assert.deepEqual(q.waiting, ["c", "d", "e"]);
    assert.deepEqual(marketReadProgress(q), { done: 0, total: 4 });
  });

  it("takes in what an earlier stopped run left when another read fails", () => {
    let q = enqueueMarketReads(stoppedAtC(), ["x", "y"]);
    q = takeNextMarketRead(q);
    q = finishMarketRead(q, { ok: false, message: "Signed out of Colnect" });
    assert.deepEqual(q.stopped, { offerId: "x", message: "Signed out of Colnect", unread: ["x", "y", "c", "d", "e"], done: 0 });
  });
});
