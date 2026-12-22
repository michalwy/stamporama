import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { STOP_JOBS_WITHIN_MS, STOP_WORKER_JOBS_WITHIN_MS, stopBeforeExit } from "../../src/lib/platform/shutdown";

// Holding the process's exit until the background work has stopped (#3447). The process is a stand-in:
// Next.js ends the real one with `process.exit(143)` once its requests are done, and so does this one.

function fakeProcess() {
  const exits: unknown[] = [];
  const proc = Object.assign(new EventEmitter(), {
    exit: ((code?: number) => {
      exits.push(code);
    }) as NodeJS.Process["exit"],
  });
  return { proc: proc as unknown as Parameters<typeof stopBeforeExit>[2] & EventEmitter, exits };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

beforeEach(() => {
  mock.method(console, "error", () => {});
});
afterEach(() => mock.restoreAll());

describe("stopBeforeExit", () => {
  it("leaves the exit alone until the signal", () => {
    const { proc, exits } = fakeProcess();
    let worked = 0;
    stopBeforeExit("SIGTERM", async () => void (worked += 1), proc);
    proc.exit(1);
    assert.deepEqual(exits, [1]);
    assert.equal(worked, 0);
  });

  it("starts the work at the signal and exits, with the code it was given, once it is done", async () => {
    const { proc, exits } = fakeProcess();
    let finish!: () => void;
    stopBeforeExit("SIGTERM", () => new Promise<void>((resolve) => (finish = resolve)), proc);
    proc.emit("SIGTERM");
    proc.exit(143);
    await settle();
    assert.deepEqual(exits, []);
    finish();
    await settle();
    assert.deepEqual(exits, [143]);
  });

  it("exits when the work fails, and does it once however often the signal comes", async () => {
    const { proc, exits } = fakeProcess();
    let worked = 0;
    const work = async () => {
      worked += 1;
      throw new Error("boom");
    };
    stopBeforeExit("SIGTERM", work, proc);
    proc.emit("SIGTERM");
    proc.emit("SIGTERM");
    proc.exit(143);
    await settle();
    assert.deepEqual(exits, [143]);
    assert.equal(worked, 1);
  });

  it("leaves room in the compose files' grace periods to put jobs back", () => {
    assert.ok(STOP_JOBS_WITHIN_MS + 5_000 <= 30_000);
    assert.ok(STOP_WORKER_JOBS_WITHIN_MS + 5_000 <= 40_000, "the worker's 40");
  });
});
