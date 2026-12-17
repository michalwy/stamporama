import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import {
  BACKGROUND_JOBS_ENV,
  backgroundJobsSetting,
  bootJob,
  periodicJob,
  queueWorker,
  startBackgroundJobs,
  stopBackgroundJobsForTests,
} from "../../src/lib/platform/jobs";

// The background job registry (#3314): the three shapes every job in `instrumentation-node.ts` uses,
// and the one setting that turns them all off in a process.

/** Let every settled promise's callbacks run. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

let savedEnv: string | undefined;

beforeEach(() => {
  savedEnv = process.env[BACKGROUND_JOBS_ENV];
  delete process.env[BACKGROUND_JOBS_ENV];
  mock.method(console, "log", () => {});
  mock.method(console, "warn", () => {});
  mock.method(console, "error", () => {});
});

afterEach(() => {
  stopBackgroundJobsForTests();
  mock.restoreAll();
  mock.timers.reset();
  if (savedEnv === undefined) delete process.env[BACKGROUND_JOBS_ENV];
  else process.env[BACKGROUND_JOBS_ENV] = savedEnv;
});

describe("backgroundJobsSetting", () => {
  it("runs background work unless the setting says off", () => {
    assert.deepEqual(backgroundJobsSetting({}), { enabled: true, unrecognised: null });
    assert.deepEqual(backgroundJobsSetting({ [BACKGROUND_JOBS_ENV]: "on" }), { enabled: true, unrecognised: null });
    assert.deepEqual(backgroundJobsSetting({ [BACKGROUND_JOBS_ENV]: " OFF " }), { enabled: false, unrecognised: null });
  });

  it("keeps running on a value it does not know, and names it", () => {
    assert.deepEqual(backgroundJobsSetting({ [BACKGROUND_JOBS_ENV]: "no" }), { enabled: true, unrecognised: "no" });
  });
});

describe("periodicJob", () => {
  it("runs first after its delay, then on its interval, and never overlaps itself", async () => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    let runs = 0;
    let gate = deferred();
    const job = periodicJob({
      id: "test-periodic",
      tag: "test",
      firstRunAfterMs: 1_000,
      everyMs: 10_000,
      failure: "pass failed",
      run: async () => {
        runs += 1;
        await gate.promise;
      },
    });
    await job.start();
    mock.timers.tick(999);
    await settle();
    assert.equal(runs, 0);
    mock.timers.tick(1);
    await settle();
    assert.equal(runs, 1);
    // The interval fires while the first pass is still running: skipped.
    mock.timers.tick(9_000);
    await settle();
    assert.equal(runs, 1);
    gate.resolve();
    await settle();
    gate = deferred();
    mock.timers.tick(10_000);
    await settle();
    assert.equal(runs, 2);
    gate.resolve();
  });

  it("logs a failed pass under its tag and keeps its schedule", async () => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const error = mock.method(console, "error", () => {});
    let runs = 0;
    const job = periodicJob({
      id: "test-failing",
      tag: "test",
      firstRunAfterMs: 0,
      everyMs: 1_000,
      failure: "sweep failed",
      run: async () => {
        runs += 1;
        throw new Error("boom");
      },
    });
    await job.start();
    mock.timers.tick(0);
    await settle();
    mock.timers.tick(1_000);
    await settle();
    assert.equal(runs, 2);
    assert.equal(error.mock.calls[0]?.arguments[0], "[test] sweep failed");
  });

  it("starts once however often it is started", async () => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    let runs = 0;
    const job = periodicJob({
      id: "test-once",
      tag: "test",
      firstRunAfterMs: 100,
      everyMs: 1_000,
      failure: "pass failed",
      run: async () => {
        runs += 1;
      },
    });
    await job.start();
    await job.start();
    mock.timers.tick(100);
    await settle();
    assert.equal(runs, 1);
  });
});

describe("queueWorker", () => {
  function fakeQueue(jobs: string[], concurrency?: number) {
    const done: string[] = [];
    const inFlight = new Map<string, () => void>();
    let peak = 0;
    const claims: number[] = [];
    const order: string[] = [];
    const worker = queueWorker<string>({
      id: `test-queue-${concurrency ?? 1}`,
      tag: "test",
      pollEveryMs: 5_000,
      concurrency,
      requeueStalled: async () => {
        order.push("requeue");
      },
      claim: async (running) => {
        claims.push(running);
        return jobs.shift() ?? null;
      },
      run: async (job) => {
        await new Promise<void>((resolve) => {
          inFlight.set(job, resolve);
          peak = Math.max(peak, inFlight.size);
        });
        inFlight.delete(job);
        done.push(job);
      },
      onStart: () => order.push("onStart"),
    });
    return { worker, done, inFlight, claims, order, peak: () => peak };
  }

  it("requeues at start, then drains the queue one job at a time, in order", async () => {
    mock.timers.enable({ apis: ["setInterval"] });
    const q = fakeQueue(["a", "b", "c"]);
    await q.worker.start();
    assert.deepEqual(q.order, ["requeue", "onStart"]);
    for (const job of ["a", "b", "c"]) {
      await settle();
      assert.deepEqual([...q.inFlight.keys()], [job]);
      q.inFlight.get(job)!();
    }
    await settle();
    assert.deepEqual(q.done, ["a", "b", "c"]);
    assert.equal(q.peak(), 1);
  });

  it("runs up to its concurrency, telling claim how many are in flight", async () => {
    mock.timers.enable({ apis: ["setInterval"] });
    const q = fakeQueue(["a", "b", "c", "d"], 3);
    await q.worker.start();
    await settle();
    assert.deepEqual([...q.inFlight.keys()], ["a", "b", "c"]);
    assert.deepEqual(q.claims, [0, 1, 2]);
    q.inFlight.get("b")!();
    await settle();
    assert.deepEqual([...q.inFlight.keys()], ["a", "c", "d"]);
    for (const resolve of q.inFlight.values()) resolve();
    await settle();
    assert.equal(q.peak(), 3);
  });

  it("picks up new work on its poll and on a kick", async () => {
    mock.timers.enable({ apis: ["setInterval"] });
    const jobs: string[] = [];
    const ran: string[] = [];
    const worker = queueWorker<string>({
      id: "test-kick",
      tag: "test",
      pollEveryMs: 5_000,
      requeueStalled: async () => {},
      claim: async () => jobs.shift() ?? null,
      run: async (job) => {
        ran.push(job);
      },
    });
    await worker.start();
    await settle();
    jobs.push("polled");
    mock.timers.tick(5_000);
    await settle();
    jobs.push("kicked");
    worker.kick();
    await settle();
    assert.deepEqual(ran, ["polled", "kicked"]);
  });

  it("carries on past a job that throws and a claim that fails", async () => {
    mock.timers.enable({ apis: ["setInterval"] });
    const error = mock.method(console, "error", () => {});
    const jobs = ["bad", "good"];
    const ran: string[] = [];
    let failClaim = true;
    const worker = queueWorker<string>({
      id: "test-throws",
      tag: "test",
      pollEveryMs: 5_000,
      requeueStalled: async () => {
        throw new Error("requeue");
      },
      claim: async () => {
        if (failClaim) {
          failClaim = false;
          throw new Error("claim");
        }
        return jobs.shift() ?? null;
      },
      run: async (job) => {
        if (job === "bad") throw new Error("bad job");
        ran.push(job);
      },
    });
    await worker.start();
    await settle();
    assert.deepEqual(ran, []);
    mock.timers.tick(5_000);
    await settle();
    assert.deepEqual(ran, ["good"]);
    assert.deepEqual(
      error.mock.calls.map((c) => c.arguments[0]),
      ["[test] requeue at start failed", "[test] worker pass failed", "[test] job failed"]
    );
  });

  it("does the poll's own work before draining, on a poll but not on a kick", async () => {
    mock.timers.enable({ apis: ["setInterval"] });
    let polls = 0;
    const worker = queueWorker<string>({
      id: "test-onpoll",
      tag: "test",
      pollEveryMs: 1_000,
      requeueStalled: async () => {},
      claim: async () => null,
      run: async () => {},
      onPoll: async () => {
        polls += 1;
      },
    });
    await worker.start();
    await settle();
    assert.equal(polls, 1);
    worker.kick();
    await settle();
    assert.equal(polls, 1);
    mock.timers.tick(1_000);
    await settle();
    assert.equal(polls, 2);
  });
});

describe("startBackgroundJobs", () => {
  it("starts the jobs in list order, waiting for a boot job that waits", async () => {
    const order: string[] = [];
    const gate = deferred();
    const jobs = [
      bootJob({ id: "first", tag: "t", failure: "f", wait: true, run: async () => {
        await gate.promise;
        order.push("first");
      } }),
      bootJob({ id: "background", tag: "t", failure: "f", wait: false, run: async () => {
        order.push("background");
        await new Promise<void>(() => {});
      } }),
      bootJob({ id: "last", tag: "t", failure: "f", wait: true, run: async () => {
        order.push("last");
      } }),
    ];
    const started = startBackgroundJobs(jobs);
    await settle();
    assert.deepEqual(order, []);
    gate.resolve();
    await started;
    assert.deepEqual(order, ["first", "background", "last"]);
  });

  it("starts nothing, and makes a kick do nothing, with background work off", async () => {
    process.env[BACKGROUND_JOBS_ENV] = "off";
    const log = mock.method(console, "log", () => {});
    let claimed = 0;
    let booted = 0;
    const worker = queueWorker<string>({
      id: "test-off",
      tag: "test",
      pollEveryMs: 1_000,
      requeueStalled: async () => {},
      claim: async () => {
        claimed += 1;
        return null;
      },
      run: async () => {},
    });
    await startBackgroundJobs([
      bootJob({ id: "boot-off", tag: "t", failure: "f", wait: true, run: async () => {
        booted += 1;
      } }),
      worker,
    ]);
    worker.kick();
    await settle();
    assert.equal(booted, 0);
    assert.equal(claimed, 0);
    assert.match(String(log.mock.calls[0]?.arguments[0]), /background work is off/);
  });

  it("refuses two jobs with one id", async () => {
    const job = () => bootJob({ id: "same", tag: "t", failure: "f", wait: true, run: async () => {} });
    await assert.rejects(startBackgroundJobs([job(), job()]), /share the id "same"/);
  });
});
