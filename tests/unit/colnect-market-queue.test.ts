import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cancelMarketReads,
  EMPTY_MARKET_READ_QUEUE,
  enqueueMarketReads,
  finishMarketRead,
  MARKET_READS_PER_RUN,
  marketReadStatus,
  takeNextMarketRead,
} from "../../src/lib/colnect-market-queue";

// The Prepare screen's Colnect market reads (#2808): asked for, one at a time, a failure ending the run.

describe("enqueueMarketReads", () => {
  it("queues in the order asked, once each", () => {
    const { queue, dropped } = enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a", "b", "a"]);
    assert.deepEqual(queue.waiting, ["a", "b"]);
    assert.equal(dropped, 0);
  });

  it("does not queue the offer being read again", () => {
    const running = takeNextMarketRead(enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a"]).queue);
    assert.deepEqual(enqueueMarketReads(running, ["a", "b"]).queue.waiting, ["b"]);
  });

  it("clears a failure the offer carried, being asked again", () => {
    const failed = { ...EMPTY_MARKET_READ_QUEUE, failed: { a: "No tab" } };
    assert.deepEqual(enqueueMarketReads(failed, ["a"]).queue.failed, {});
  });

  it("holds at most a run's worth and says how many did not fit", () => {
    const ids = Array.from({ length: MARKET_READS_PER_RUN + 3 }, (_, i) => `o${i}`);
    const { queue, dropped } = enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ids);
    assert.equal(queue.waiting.length, MARKET_READS_PER_RUN);
    assert.equal(dropped, 3);
  });
});

describe("a run of reads", () => {
  it("reads one at a time, in order", () => {
    let q = enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a", "b"]).queue;
    q = takeNextMarketRead(q);
    assert.equal(q.current, "a");
    assert.equal(takeNextMarketRead(q), q, "nothing starts while a read runs");
    q = takeNextMarketRead(finishMarketRead(q, { ok: true }));
    assert.equal(q.current, "b");
    q = finishMarketRead(q, { ok: true });
    assert.deepEqual(q, { waiting: [], current: null, failed: {} });
  });

  it("stops the rest on a failure and keeps it against its offer", () => {
    let q = takeNextMarketRead(enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a", "b", "c"]).queue);
    q = finishMarketRead(q, { ok: false, message: "Signed out of Colnect" });
    assert.deepEqual(q, { waiting: [], current: null, failed: { a: "Signed out of Colnect" } });
    assert.deepEqual(marketReadStatus(q, "a"), { kind: "failed", message: "Signed out of Colnect" });
    assert.deepEqual(marketReadStatus(q, "b"), { kind: "idle" });
  });

  it("cancel stops the waiting offers and lets the running one finish", () => {
    let q = takeNextMarketRead(enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a", "b"]).queue);
    q = cancelMarketReads(q);
    assert.equal(q.current, "a");
    assert.deepEqual(q.waiting, []);
    assert.deepEqual(marketReadStatus(q, "a"), { kind: "reading" });
  });

  it("states each offer's status", () => {
    const q = takeNextMarketRead(enqueueMarketReads(EMPTY_MARKET_READ_QUEUE, ["a", "b"]).queue);
    assert.deepEqual(marketReadStatus(q, "a"), { kind: "reading" });
    assert.deepEqual(marketReadStatus(q, "b"), { kind: "waiting" });
    assert.deepEqual(marketReadStatus(q, "z"), { kind: "idle" });
  });
});
