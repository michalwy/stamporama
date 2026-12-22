import { describe, it, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { latestValueWriter } from "../../src/lib/platform/latest-value-writer";

// A figure that moves faster than it is worth storing (#3451): whoever reports it never waits, what
// is stored is always the latest, and nothing is written once the work is over.

/** Lets every promise that can settle do so; the clock stands still. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A store that takes as long as the test says: each write waits to be finished by hand. */
function slowStore() {
  const written: number[] = [];
  const pending: { done: () => void; fail: (error: Error) => void }[] = [];
  return {
    written,
    pending,
    write(value: number) {
      written.push(value);
      return new Promise<void>((resolve, reject) => pending.push({ done: resolve, fail: reject }));
    },
  };
}

describe("latestValueWriter", () => {
  beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
  afterEach(() => mock.timers.reset());

  const noError = (error: unknown) => assert.fail(String(error));

  it("writes the first value at once and then the latest, once in its time", async () => {
    const written: number[] = [];
    const writer = latestValueWriter<number>({ write: async (n) => written.push(n), everyMs: 500, onError: noError });
    for (let n = 1; n <= 100; n++) writer.put(n);
    await settle();
    assert.deepEqual(written, [1]);
    mock.timers.tick(499);
    await settle();
    assert.deepEqual(written, [1]);
    mock.timers.tick(1);
    await settle();
    assert.deepEqual(written, [1, 100]);
    // Nothing moved since: nothing to write.
    mock.timers.tick(5_000);
    await settle();
    assert.deepEqual(written, [1, 100]);
    writer.put(101);
    await settle();
    assert.deepEqual(written, [1, 100, 101]);
  });

  it("has one write on its way at a time, so an older value never lands on a newer one", async () => {
    const store = slowStore();
    const writer = latestValueWriter<number>({ write: store.write, everyMs: 500, onError: noError });
    writer.put(1);
    writer.put(2);
    mock.timers.tick(2_000);
    await settle();
    assert.deepEqual(store.written, [1]);
    writer.put(3);
    store.pending[0].done();
    await settle();
    assert.deepEqual(store.written, [1, 3]);
    store.pending[1].done();
  });

  it("goes on after a write that failed", async () => {
    const store = slowStore();
    const errors: unknown[] = [];
    const writer = latestValueWriter<number>({ write: store.write, everyMs: 500, onError: (e) => errors.push(e) });
    writer.put(1);
    store.pending[0].fail(new Error("no database"));
    writer.put(2);
    await settle();
    mock.timers.tick(500);
    await settle();
    assert.deepEqual(store.written, [1, 2]);
    assert.equal(errors.length, 1);
    store.pending[1].done();
  });

  it("stops once the write on its way has arrived, and writes nothing after", async () => {
    const store = slowStore();
    const writer = latestValueWriter<number>({ write: store.write, everyMs: 500, onError: noError });
    writer.put(1);
    writer.put(2);
    let stopped = false;
    const stopping = writer.stop().then(() => (stopped = true));
    await settle();
    assert.equal(stopped, false, "a delete now would be overtaken by the write");
    store.pending[0].done();
    await stopping;
    writer.put(3);
    mock.timers.tick(5_000);
    await settle();
    assert.deepEqual(store.written, [1]);
  });
});
