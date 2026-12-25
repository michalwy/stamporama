import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import {
  BACKGROUND_JOBS_ENV,
  backgroundJobsSetting,
  bootJob,
  kickQueue,
  periodicJob,
  periodicJobForEach,
  queueWorker,
  runsHere,
  setJobRunRecorder,
  startBackgroundJobs,
  stopBackgroundJobs,
  stopBackgroundJobsForTests,
  type JobRunRecord,
  type Wakeups,
  type WhenDue,
} from "../../src/lib/platform/jobs";
import { LoggableError } from "../../src/lib/platform/error-text";
import { isOutsideRequest } from "../../src/lib/platform/outside-request";
import { clipJobError, formatJobDuration, JOB_ERROR_MAX } from "../../src/lib/platform/job-timing-rules";
import { LEASE_TIMES } from "../../src/lib/platform/lease-keeper";
import { smokeImageTexts } from "../fixtures/smoke-image-texts";
import { deferred, FakeLeaseTable, FakePasses, pass, settle, sharing } from "./fake-lease";

// The background job registry (#3314): the three shapes every job in `instrumentation-node.ts` uses,
// and the one setting that turns them all off in a process.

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
      class: "background",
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
      class: "background",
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
    assert.match(error.mock.calls[0]?.arguments[0], /^\[test\] sweep failed: Error at tests\/unit\/background-jobs\.test\.ts:/);
  });

  it("starts once however often it is started", async () => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    let runs = 0;
    const job = periodicJob({
      id: "test-once",
      tag: "test",
      class: "background",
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
      classes: ["soon"],
      pollEveryMs: 5_000,
      concurrency,
      putInOrder: async () => {
        order.push("in order");
      },
      giveBack: async () => {},
      claim: async (running) => {
        if (claims.length === 0) order.push("first claim");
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
    });
    return { worker, done, inFlight, claims, order, peak: () => peak };
  }

  it("is put in order at start, then drained one job at a time, oldest first", async () => {
    mock.timers.enable({ apis: ["setInterval"] });
    const q = fakeQueue(["a", "b", "c"]);
    await q.worker.start();
    await settle();
    assert.deepEqual(q.order, ["in order", "first claim"]);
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
      classes: ["soon"],
      pollEveryMs: 5_000,
      giveBack: async () => {},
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

  it("does the work outside the request that woke it, and the next job too (#3564)", async () => {
    const jobs = ["first", "second"];
    const outside: boolean[] = [];
    const worker = queueWorker<string>({
      id: "test-kick-from-a-request",
      tag: "test",
      classes: ["soon"],
      pollEveryMs: 60_000,
      giveBack: async () => {},
      claim: async () => (woken ? (jobs.shift() ?? null) : null),
      run: async () => {
        outside.push(isOutsideRequest());
      },
    });
    let woken = false;
    await worker.start();
    await settle();
    woken = true;
    worker.kick();
    await settle();
    assert.deepEqual(outside, [true, true]);
    assert.equal(isOutsideRequest(), false, "and whoever woke it goes on as before");
  });

  it("finds a job queued while a claim that saw none was on its way back (#3462)", async () => {
    const queue: string[] = [];
    const ran: string[] = [];
    let gate = deferred();
    let claims = 0;
    const worker = queueWorker<string>({
      id: "test-kick-during-claim",
      tag: "test",
      classes: ["soon"],
      pollEveryMs: 60_000,
      giveBack: async () => {},
      claim: async () => {
        claims += 1;
        const seen = queue.shift() ?? null;
        await gate.promise;
        return seen;
      },
      run: async (job) => void ran.push(job),
    });
    await worker.start();
    await settle();
    assert.equal(claims, 1, "it has looked, and has not heard back");
    queue.push("a");
    worker.kick();
    gate.resolve();
    gate = deferred();
    gate.resolve();
    await settle();
    assert.deepEqual(ran, ["a"]);
    const looked = claims;
    await settle();
    assert.equal(claims, looked, "and it does not go on looking");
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
      classes: ["soon"],
      pollEveryMs: 5_000,
      putInOrder: async () => {
        throw new Error("in order");
      },
      giveBack: async () => {},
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
      error.mock.calls.map((c) => String(c.arguments[0]).replace(/ at tests\/unit\/background-jobs\.test\.ts:.*$/, "")),
      ["[test] putting the queue in order failed: Error", "[test] worker pass failed: Error", "[test] job failed: Error"]
    );
  });

  it("does the poll's own work before draining, on a poll but not on a kick", async () => {
    mock.timers.enable({ apis: ["setInterval"] });
    let polls = 0;
    const worker = queueWorker<string>({
      id: "test-onpoll",
      tag: "test",
      classes: ["soon"],
      pollEveryMs: 1_000,
      giveBack: async () => {},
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
      bootJob({ id: "first", tag: "t", class: "background", failure: "f", wait: true, run: async () => {
        await gate.promise;
        order.push("first");
      } }),
      bootJob({ id: "background", tag: "t", class: "background", failure: "f", wait: false, run: async () => {
        order.push("background");
        await new Promise<void>(() => {});
      } }),
      bootJob({ id: "last", tag: "t", class: "background", failure: "f", wait: true, run: async () => {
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
      classes: ["soon"],
      pollEveryMs: 1_000,
      giveBack: async () => {},
      claim: async () => {
        claimed += 1;
        return null;
      },
      run: async () => {},
    });
    await startBackgroundJobs([
      bootJob({ id: "boot-off", tag: "t", class: "background", failure: "f", wait: true, run: async () => {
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

  it("takes no lease in a process that was told to stop while it was starting", async () => {
    const table = new FakeLeaseTable();
    await stopBackgroundJobs(1_000);
    await startBackgroundJobs([], sharing(table, "me"));
    await settle();
    assert.equal(table.asked.take, 0);
  });

  it("refuses two jobs with one id", async () => {
    const job = () => bootJob({ id: "same", tag: "t", class: "background", failure: "f", wait: true, run: async () => {} });
    await assert.rejects(startBackgroundJobs([job(), job()]), /share the id "same"/);
  });
});

describe("stopBackgroundJobs (#3447)", () => {
  /** A worker over an array, whose jobs end when the test says so. */
  function stoppable(id: string, jobs: string[], options: { concurrency?: number; claimGate?: Promise<void> } = {}) {
    const finish = new Map<string, () => void>();
    const givenBack: string[] = [];
    const worker = queueWorker<string>({
      id,
      tag: "test",
      classes: ["soon"],
      pollEveryMs: 5_000,
      concurrency: options.concurrency,
      claim: async () => {
        const job = jobs.shift() ?? null;
        if (job !== null) await options.claimGate;
        return job;
      },
      giveBack: async (job) => {
        givenBack.push(job);
      },
      run: (job) => new Promise<void>((resolve) => finish.set(job, resolve)),
    });
    return { worker, finish, givenBack, jobs };
  }

  it("waits for the job in hand, and claims nothing more", async () => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const q = stoppable("stop-finishes", ["a", "b"]);
    await q.worker.start();
    await settle();
    const stopped = stopBackgroundJobs(20_000);
    q.finish.get("a")!();
    assert.deepEqual(await stopped, { finished: 1, givenBack: 0 });
    mock.timers.tick(60_000);
    q.worker.kick();
    await settle();
    assert.deepEqual(q.jobs, ["b"], "the next job stays in the queue");
    assert.deepEqual(q.givenBack, []);
  });

  it("gives back what has not finished when the time is up, and only that", async () => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const q = stoppable("stop-gives-back", ["quick", "slow"], { concurrency: 2 });
    await q.worker.start();
    await settle();
    let done = false;
    const stopped = stopBackgroundJobs(20_000).finally(() => (done = true));
    q.finish.get("quick")!();
    mock.timers.tick(19_999);
    await settle();
    assert.equal(done, false);
    mock.timers.tick(1);
    assert.deepEqual(await stopped, { finished: 1, givenBack: 1 });
    assert.deepEqual(q.givenBack, ["slow"]);
  });

  it("puts back a job whose claim was on its way when the stop began", async () => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const gate = deferred();
    const q = stoppable("stop-claiming", ["late"], { claimGate: gate.promise });
    await q.worker.start();
    await settle();
    const stopped = stopBackgroundJobs(20_000);
    gate.resolve();
    await stopped;
    assert.deepEqual(q.givenBack, ["late"]);
    assert.equal(q.finish.has("late"), false, "it was never run");
  });

  it("waits for a periodic pass, begins no other, and has nothing to give back", async () => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const gate = deferred();
    let runs = 0;
    await periodicJob({
      id: "stop-periodic",
      tag: "test",
      class: "background",
      firstRunAfterMs: 0,
      everyMs: 1_000,
      failure: "pass failed",
      run: async () => {
        runs += 1;
        await gate.promise;
      },
    }).start();
    mock.timers.tick(0);
    await settle();
    const stopped = stopBackgroundJobs(20_000);
    gate.resolve();
    assert.deepEqual(await stopped, { finished: 1, givenBack: 0 });
    mock.timers.tick(10_000);
    await settle();
    assert.equal(runs, 1);
  });

  it("does not wait on a queue it cannot reach: that its claims end is the guarantee", async () => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const jobs = ["a"];
    const worker = queueWorker<string>({
      id: "stop-database-away",
      tag: "test",
      classes: ["soon"],
      pollEveryMs: 5_000,
      claim: async () => jobs.shift() ?? null,
      giveBack: () => new Promise<void>(() => {}),
      run: () => new Promise<void>(() => {}),
    });
    await worker.start();
    await settle();
    const stopped = stopBackgroundJobs(1_000);
    mock.timers.tick(1_000);
    await settle();
    mock.timers.tick(3_000);
    assert.deepEqual(await stopped, { finished: 0, givenBack: 0 });
  });

  it("starts no further job when the stop comes during the start", async () => {
    const gate = deferred();
    let second = 0;
    const starting = startBackgroundJobs([
      bootJob({ id: "stop-boot-1", tag: "t", class: "background", failure: "f", wait: true, run: () => gate.promise }),
      bootJob({ id: "stop-boot-2", tag: "t", class: "background", failure: "f", wait: true, run: async () => void (second += 1) }),
    ]);
    await settle();
    const stopped = stopBackgroundJobs(20_000);
    gate.resolve();
    await stopped;
    await starting;
    assert.equal(second, 0);
  });
});

describe("background work that processes share (#3450, #3533, #3538)", () => {
  const { lastsMs, askEveryMs } = LEASE_TIMES;

  /** One job of every shape, and what they did. */
  function jobsOf(queue: string[] = []) {
    const did: string[] = [];
    const inHand = new Map<string, () => void>();
    const jobs = [
      bootJob({ id: "l-boot", tag: "test", class: "background", failure: "boot failed", wait: true, run: async () => void did.push("boot") }),
      periodicJob({
        id: "l-each",
        tag: "test",
        class: "background",
        firstRunAfterMs: 1_000,
        everyMs: 10_000,
        everyProcess: true,
        failure: "failed",
        run: async () => void did.push("each"),
      }),
      periodicJob({
        id: "l-pass",
        tag: "test",
        class: "background",
        firstRunAfterMs: 1_000,
        everyMs: 10_000,
        failure: "failed",
        run: async () => void did.push("pass"),
      }),
      queueWorker<string>({
        id: "l-queue",
        tag: "test",
        classes: ["soon"],
        pollEveryMs: 1_000,
        putInOrder: async () => void did.push("in order"),
        giveBack: async (job) => {
          did.push(`back ${job}`);
          queue.unshift(job);
        },
        claim: async () => queue.shift() ?? null,
        run: async (job) => {
          did.push(`run ${job}`);
          const { promise, resolve } = deferred();
          inHand.set(job, resolve);
          await promise;
        },
      }),
    ];
    const kick = () => {
      const worker = jobs[3];
      if (worker.kind === "queue") worker.kick();
    };
    return { jobs, did, queue, kick, finish: (job: string) => inHand.get(job)!() };
  }

  /** The lease taken from under this process, as when it stood still for longer than it lasts. */
  const takenBy = (table: FakeLeaseTable, holder: string) => {
    table.row = { holder, term: table.row!.term + 1, endsAt: Date.now() + lastsMs };
  };

  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 });
  });

  it("starts the list when the lease is gained, and does not hold up the start of the process", async () => {
    const table = new FakeLeaseTable();
    await table.store("other").take();
    const { jobs, did, queue, kick } = jobsOf(["a"]);
    await startBackgroundJobs(jobs, sharing(table, "me"));
    await pass(lastsMs - 1_000);
    kick();
    await settle();
    assert.deepEqual([...new Set(did)], ["each"], "only what every process does for itself");
    assert.deepEqual(queue, ["a"]);
    did.length = 0;
    await pass(1_000);
    assert.deepEqual(did.filter((what) => what !== "each"), ["boot", "in order", "run a"]);
  });

  it("says it has the work in the words the image's smoke test waits for, and not with background work off", async () => {
    const atWork = smokeImageTexts()("work");
    const log = mock.method(console, "log", () => {});
    const said = () => log.mock.calls.map((call) => String(call.arguments[0])).join("\n");
    await startBackgroundJobs(jobsOf([]).jobs, sharing(new FakeLeaseTable(), "worker"));
    await settle();
    assert.ok(said().includes(atWork), said());

    log.mock.resetCalls();
    stopBackgroundJobsForTests();
    process.env[BACKGROUND_JOBS_ENV] = "off";
    await startBackgroundJobs(jobsOf([]).jobs, sharing(new FakeLeaseTable(), "app"));
    await settle();
    assert.match(said(), /background work is off/);
    assert.ok(!said().includes(atWork), said());
  });

  it("claims nothing for a kick that comes before the queue was put in order", async () => {
    // Requests are served while the list starts, and a one-time pass may still be under way.
    const table = new FakeLeaseTable();
    const boot = deferred();
    const order = deferred();
    const did: string[] = [];
    const queue = ["a"];
    const worker = queueWorker<string>({
      id: "l-early",
      tag: "test",
      classes: ["soon"],
      pollEveryMs: 1_000,
      putInOrder: async () => {
        await order.promise;
        did.push("in order");
      },
      giveBack: async () => {},
      claim: async () => queue.shift() ?? null,
      run: async (job) => void did.push(`run ${job}`),
    });
    const first = bootJob({ id: "l-first", tag: "test", class: "background", failure: "f", wait: true, run: () => boot.promise });
    await startBackgroundJobs([first, worker], sharing(table, "me"));
    await settle();
    worker.kick();
    await settle();
    boot.resolve();
    await settle();
    worker.kick();
    await settle();
    assert.deepEqual(did, []);
    order.resolve();
    await settle();
    assert.deepEqual(did, ["in order", "run a"]);
  });

  it("does what every process does for itself, and never asks for the lease, with background work off", async () => {
    process.env[BACKGROUND_JOBS_ENV] = "off";
    const table = new FakeLeaseTable();
    const { jobs, did, kick } = jobsOf(["a"]);
    await startBackgroundJobs(jobs, sharing(table, "me"));
    kick();
    await pass(60_000);
    assert.deepEqual([...new Set(did)], ["each"]);
    assert.equal(table.asked.take, 0);
  });

  it("claims nothing and begins no pass once the lease is lost, and starts afresh when it is regained", async () => {
    const table = new FakeLeaseTable();
    const { jobs, did, queue, kick, finish } = jobsOf(["a", "b"]);
    await startBackgroundJobs(jobs, sharing(table, "me"));
    await pass(5_000);
    assert.deepEqual(did, ["boot", "in order", "run a", "each", "pass"]);
    takenBy(table, "other");
    await pass(LEASE_TIMES.renewEveryMs);
    did.length = 0;
    finish("a");
    kick();
    await pass(lastsMs - LEASE_TIMES.renewEveryMs - 1_000);
    assert.deepEqual([...new Set(did)], ["each"]);
    assert.deepEqual(queue, ["b"]);
    did.length = 0;
    // The other process is gone, and its time runs out.
    await pass(1_000 + askEveryMs);
    assert.deepEqual(did.filter((what) => what !== "each"), ["boot", "in order", "run b", "pass"]);
  });

  it("claims nothing on waking from standing still, though its timers are all due", async () => {
    const table = new FakeLeaseTable();
    const { jobs, did, queue, kick } = jobsOf();
    await startBackgroundJobs(jobs, sharing(table, "me"));
    await pass(5_000);
    did.length = 0;
    queue.push("a");
    // A minute in which nothing here ran, and another process took over; then every timer at once.
    const later = Date.now() + 60_000;
    table.row = { holder: "other", term: 2, endsAt: later + lastsMs };
    const clock = mock.method(Date, "now", () => later);
    mock.timers.tick(10_000);
    kick();
    await settle();
    assert.deepEqual(did.filter((what) => what !== "each"), []);
    assert.deepEqual(queue, ["a"]);
    clock.mock.restore();
  });

  it("gives a job back whose claim was on its way when the lease was lost", async () => {
    const table = new FakeLeaseTable();
    const claim = deferred();
    const did: string[] = [];
    let claims = 0;
    const worker = queueWorker<string>({
      id: "l-late",
      tag: "test",
      classes: ["soon"],
      pollEveryMs: 100_000,
      giveBack: async (job) => void did.push(`back ${job}`),
      claim: async () => {
        claims += 1;
        if (claims > 1) return null;
        await claim.promise;
        return "a";
      },
      run: async (job) => void did.push(`run ${job}`),
    });
    await startBackgroundJobs([worker], sharing(table, "me"));
    await settle();
    takenBy(table, "other");
    await pass(LEASE_TIMES.renewEveryMs);
    claim.resolve();
    await settle();
    assert.deepEqual(did, ["back a"]);
  });

  it("is back at work as soon as the lease is free, with a job of its own still in hand", async () => {
    const table = new FakeLeaseTable();
    const { jobs, did, queue } = jobsOf(["a"]);
    await startBackgroundJobs(jobs, sharing(table, "me"));
    await pass(1_000);
    takenBy(table, "other");
    await pass(LEASE_TIMES.renewEveryMs);
    did.length = 0;
    queue.push("b");
    table.row!.endsAt = Date.now();
    await pass(askEveryMs);
    // Its claim is its own, so nobody puts it back for want of this lease, and it counts as in hand.
    assert.deepEqual(did.filter((what) => what !== "each"), ["boot", "in order"]);
    assert.deepEqual(queue, ["b"]);
  });

  /** Processes that reach each other, and what was sent. Each listens under its own name. */
  function fakeWakeups() {
    const sent: string[] = [];
    const listening = new Map<string, (queue: string | null) => void>();
    const of = (name: string): Wakeups => ({
      send: async (queue) => void sent.push(`${name} ${queue}`),
      listen(woken) {
        assert.ok(!listening.has(name), "one ear per process");
        listening.set(name, woken);
        return () => void listening.delete(name);
      },
    });
    return { of, sent, listening };
  }

  it("wakes the processes that work, from one that waits and from one with it off (#3454)", async () => {
    for (const setting of ["on", "off"]) {
      stopBackgroundJobsForTests();
      process.env[BACKGROUND_JOBS_ENV] = setting;
      const table = new FakeLeaseTable();
      await table.store("older").take();
      const { of, sent, listening } = fakeWakeups();
      const { jobs, kick, queue } = jobsOf(["a"]);
      await startBackgroundJobs(jobs, { ...sharing(table, "me"), wakeups: of("me") });
      await settle();
      kick();
      kickQueue("l-queue");
      kickQueue("no such queue");
      await settle();
      assert.deepEqual(sent, ["me l-queue", "me l-queue"], setting);
      assert.equal(listening.size, 0, "it would leave the queue alone anyway");
      assert.deepEqual(queue, ["a"]);
    }
  });

  it("looks at the queue on a kick and tells the others, and does not pass on what it is told (#3454)", async () => {
    const table = new FakeLeaseTable();
    const { of, sent, listening } = fakeWakeups();
    const { jobs, did, queue, kick, finish } = jobsOf();
    await startBackgroundJobs(jobs, { ...sharing(table, "me"), wakeups: of("me") });
    await settle();
    did.length = 0;
    queue.push("a");
    listening.get("me")!("another queue");
    await settle();
    assert.deepEqual(did, []);
    listening.get("me")!("l-queue");
    await settle();
    assert.deepEqual(did, ["run a"], "well before the poll");
    assert.deepEqual(sent, []);
    finish("a");
    await settle();
    queue.push("b");
    kick();
    await settle();
    assert.deepEqual(did, ["run a", "run b"]);
    assert.deepEqual(sent, ["me l-queue"]);
  });

  it("tells the others as it stops that a job is done or back, for one may have waited for it (#3538)", async () => {
    for (const ends of [true, false]) {
      stopBackgroundJobsForTests();
      const table = new FakeLeaseTable();
      const { of, sent } = fakeWakeups();
      const { jobs, finish } = jobsOf(["a", "b"]);
      await startBackgroundJobs(jobs, { ...sharing(table, "me"), wakeups: of("me") });
      await settle();
      const stopped = stopBackgroundJobs(5_000);
      await settle();
      assert.deepEqual(sent, []);
      if (ends) finish("a");
      else await pass(5_000);
      assert.deepEqual(await stopped, ends ? { finished: 1, givenBack: 0 } : { finished: 0, givenBack: 1 });
      assert.deepEqual(sent, ["me l-queue"]);
    }
  });

  it("looks at every queue when wakes may have been missed (#3454)", async () => {
    const table = new FakeLeaseTable();
    const { of, listening } = fakeWakeups();
    const { jobs, did, queue } = jobsOf();
    await startBackgroundJobs(jobs, { ...sharing(table, "me"), wakeups: of("me") });
    await settle();
    did.length = 0;
    queue.push("a");
    listening.get("me")!(null);
    await settle();
    assert.deepEqual(did, ["run a"]);
  });

  it("listens for as long as it shares the work (#3454, #3533)", async () => {
    const table = new FakeLeaseTable();
    const { of, sent, listening } = fakeWakeups();
    const { jobs, did, queue } = jobsOf();
    await startBackgroundJobs(jobs, { ...sharing(table, "me"), wakeups: of("me") });
    await pass(5_000);
    const woken = listening.get("me")!;
    // It stood still, and does not know yet that its time is up.
    const later = Date.now() + lastsMs;
    const clock = mock.method(Date, "now", () => later);
    did.length = 0;
    queue.push("a");
    woken("l-queue");
    await settle();
    assert.deepEqual([did, sent], [[], []]);
    clock.mock.restore();
    queue.length = 0;

    takenBy(table, "an older version");
    await pass(LEASE_TIMES.renewEveryMs);
    assert.equal(listening.size, 0);
    await pass(lastsMs + askEveryMs);
    assert.equal(listening.size, 1, "again once it is regained");
    const stopped = stopBackgroundJobs(0);
    assert.equal(listening.size, 0);
    await pass(5_000);
    await stopped;
  });

  it("carries on when a wake cannot be sent (#3454)", async () => {
    const table = new FakeLeaseTable();
    await table.store("other").take();
    const warn = mock.method(console, "warn", () => {});
    const { jobs, kick } = jobsOf(["a"]);
    const wakeups: Wakeups = {
      send: async () => {
        throw new Error("no database");
      },
      listen: () => () => {},
    };
    await startBackgroundJobs(jobs, { ...sharing(table, "me"), wakeups });
    await settle();
    kick();
    await settle();
    assert.match(String(warn.mock.calls[0]?.arguments[0]), /waking the processes that work l-queue failed/);
  });

  it("gives the lease back when it stops, after what was in hand and not before", async () => {
    const table = new FakeLeaseTable();
    const { jobs, did, finish } = jobsOf(["a"]);
    await startBackgroundJobs(jobs, sharing(table, "me"));
    await settle();
    const stopped = stopBackgroundJobs(20_000);
    await pass(15_000);
    assert.equal(table.heldBy(), "shared:1", "renewed while its job runs, though it claims nothing more");
    finish("a");
    assert.deepEqual(await stopped, { finished: 1, givenBack: 0 });
    assert.equal(table.heldBy(), null);
    assert.ok(!did.includes("back a"));
  });

  it("puts a job back when it stops, with the lease or without it: that is for the job's own claim to say", async () => {
    for (const lost of [false, true]) {
      stopBackgroundJobsForTests();
      const table = new FakeLeaseTable();
      const { jobs, did } = jobsOf(["a"]);
      await startBackgroundJobs(jobs, sharing(table, "me"));
      await settle();
      if (lost) takenBy(table, "other");
      if (lost) await pass(LEASE_TIMES.renewEveryMs);
      const stopping = stopBackgroundJobs(1_000);
      await pass(4_000);
      assert.deepEqual(await stopping, { finished: 0, givenBack: 1 });
      assert.ok(did.includes("back a"));
    }
  });
});

describe("a pass that any of the processes makes (#3538)", () => {
  const MINUTE = 60_000;
  const start = 1_000_000;

  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: start });
  });

  /** Processes that make one pass between them: jobs of one process here, each asking for the same. */
  function processes(firstRuns: number[], everyMs: number, takesMs = 0) {
    const passes = new FakePasses();
    const made: { by: number; atMs: number }[] = [];
    const jobs = firstRuns.map((firstRunAfterMs, by) =>
      periodicJob({
        id: `p-${by}`,
        tag: "test",
        class: "background",
        firstRunAfterMs,
        everyMs,
        failure: "failed",
        async run() {
          made.push({ by, atMs: Date.now() - start });
          if (takesMs) await new Promise((resolve) => setTimeout(resolve, takesMs));
        },
      })
    );
    const { whenDue } = passes;
    passes.whenDue = (_id, every, work) => whenDue("pass", every, work);
    return { passes, made, begin: () => startBackgroundJobs(jobs, sharing(new FakeLeaseTable(), "me", passes)) };
  }

  it("is made once per interval by three processes whose timers disagree", async () => {
    const { passes, made, begin } = processes([7_000, 1_000, 40_000], 2 * MINUTE);
    await begin();
    await pass(21 * MINUTE);
    const at = made.map(({ atMs }) => atMs);
    assert.equal(at.length, 11);
    for (const [i, ms] of at.entries()) assert.ok(Math.abs(ms - (1_000 + i * 2 * MINUTE)) < 1_000, `${ms}`);
    // Each asks when it is due, and not every half minute.
    assert.ok(passes.asked < 80, `asked ${passes.asked} times`);
  });

  it("is made by another when the one at it is gone, and is not when that one only takes long", async () => {
    const slow = processes([1_000, 2_000], 2 * MINUTE, 90_000);
    await slow.begin();
    await pass(100_000);
    assert.deepEqual(slow.made.map(({ by }) => by), [0]);

    stopBackgroundJobsForTests();
    const { passes, made, begin } = processes([1_000], 2 * MINUTE);
    // Somebody was killed at it, and its lease has twenty seconds left.
    passes.until.set("pass", Date.now() + 20_000);
    await begin();
    await pass(19_500);
    assert.deepEqual(made, []);
    await pass(1_000);
    assert.equal(made.length, 1);
  });

  it("is not made again because a process is new", async () => {
    const { passes, made, begin } = processes([1_000], 60 * MINUTE);
    passes.until.set("pass", Date.now() + 10 * MINUTE);
    await begin();
    await pass(10 * MINUTE - 500);
    assert.deepEqual(made, []);
    await pass(1_000);
    assert.equal(made.length, 1);
    assert.ok(passes.asked <= 4);
  });

  it("is asked for again when the database could not say", async () => {
    const error = mock.method(console, "error", () => {});
    const { passes, made, begin } = processes([1_000], 60 * MINUTE);
    const { whenDue } = passes;
    let away = true;
    passes.whenDue = async (...asked) => {
      if (away) throw new Error("no database");
      return whenDue(...asked);
    };
    await begin();
    await pass(5_000);
    assert.match(String(error.mock.calls[0]?.arguments[0]), /asking whether p-0 is due failed/);
    away = false;
    // Half a minute after it asked, and no sooner.
    await pass(25_500);
    assert.equal(made.length, 0);
    await pass(1_000);
    assert.equal(made.length, 1);
  });

  it("is asked for again after as long as a lease lasts, where that is short (#3605)", async () => {
    mock.method(console, "error", () => {});
    const made: string[] = [];
    let away = true;
    const passes = new FakePasses();
    const whenDue: WhenDue = async (...asked) => {
      if (away) throw new Error("no database");
      return passes.whenDue(...asked);
    };
    const common = { tag: "test", class: "background", firstRunAfterMs: 1_000, everyMs: 60 * MINUTE, failure: "failed" } as const;
    const jobs = [
      periodicJob({ ...common, id: "one", run: async () => void made.push("one") }),
      periodicJobForEach({ ...common, id: "each", atOnce: 1, each: async () => ["a"], run: async (one) => void made.push(one) }),
    ];
    const times = { lastsMs: 3_000, renewEveryMs: 800, askEveryMs: 100, stopBeforeEndMs: 700 };
    await startBackgroundJobs(jobs, { ...sharing(new FakeLeaseTable(times.lastsMs), "me"), whenDue, times });
    await pass(1_500, 100);
    away = false;
    await pass(2_000, 100);
    assert.deepEqual(made, []);
    await pass(1_000, 100);
    assert.deepEqual(made.sort(), ["a", "one"]);
  });

  it("is left to another process when the stop came while it was asked for", async () => {
    const { passes, made, begin } = processes([1_000], 60 * MINUTE);
    const { whenDue } = passes;
    const answer = deferred();
    passes.whenDue = async (...asked) => {
      await answer.promise;
      return whenDue(...asked);
    };
    await begin();
    await pass(2_000);
    const stopped = stopBackgroundJobs(1_000);
    answer.resolve();
    await pass(1_000);
    assert.deepEqual(await stopped, { finished: 0, givenBack: 0 });
    assert.deepEqual(made, []);
    assert.equal(passes.until.get("pass"), Infinity, "taken, and so another's once this process is gone");
  });

  it("comes in turn where it is a one-time pass, and what waits for it waits for the others' too", async () => {
    const passes = new FakePasses();
    const did: string[] = [];
    const jobs = [
      bootJob({ id: "t-waits", tag: "test", class: "background", failure: "f", wait: true, run: async () => void did.push("waited for") }),
      bootJob({ id: "t-beside", tag: "test", class: "background", failure: "f", wait: false, run: async () => void did.push("beside") }),
      queueWorker<string>({
        id: "t-queue",
        tag: "test",
        classes: ["soon"],
        pollEveryMs: 1_000,
        putInOrder: async () => void did.push("queue"),
        giveBack: async () => {},
        claim: async () => null,
        run: async () => {},
      }),
    ];
    // Another process is at both.
    passes.until.set("t-waits", Infinity).set("t-beside", Infinity);
    await startBackgroundJobs(jobs, sharing(new FakeLeaseTable(), "me", passes));
    await pass(MINUTE);
    assert.deepEqual(did, []);
    passes.until.set("t-waits", 0);
    await pass(2_000);
    assert.deepEqual(did, ["waited for", "queue"], "after the other, and then the jobs");
    passes.until.set("t-beside", 0);
    await pass(2_000);
    assert.deepEqual(did, ["waited for", "queue", "beside"]);
  });
});

describe("a pass that is made for each of several (#3539)", () => {
  const MINUTE = 60_000;
  const start = 1_000_000;

  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: start });
  });

  /** `processes` of them, jobs of one process here, that see to `names` between them. */
  function each(
    names: string[],
    { processes = 1, takesMs = () => 0 }: { processes?: number; takesMs?: (one: string) => number } = {}
  ) {
    const passes = new FakePasses();
    const made: { by: number; one: string; atMs: number }[] = [];
    let atWork = 0;
    let most = 0;
    let listing: () => Promise<string[]> = async () => names;
    const jobs = Array.from({ length: processes }, (_, by) =>
      periodicJobForEach({
        id: `e-${by}`,
        tag: "test",
        class: "background",
        firstRunAfterMs: 1_000,
        everyMs: 2 * MINUTE,
        failure: "failed",
        atOnce: 3,
        each: () => listing(),
        async run(one) {
          made.push({ by, one, atMs: Date.now() - start });
          most = Math.max(most, (atWork += 1));
          const ms = takesMs(one);
          if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
          atWork -= 1;
        },
      })
    );
    const { whenDue } = passes;
    passes.whenDue = (id, every, work) => whenDue(id.replace(/^e-\d+/, "e"), every, work);
    return {
      passes,
      made,
      most: () => most,
      times: (one: string) => made.filter((m) => m.one === one).map(({ atMs }) => atMs),
      list: (by: () => Promise<string[]>) => void (listing = by),
      begin: () => startBackgroundJobs(jobs, sharing(new FakeLeaseTable(), "me", passes)),
    };
  }

  const assertOnTime = (times: number[], count: number) => {
    assert.equal(times.length, count);
    for (const [i, ms] of times.entries()) assert.ok(Math.abs(ms - (1_000 + i * 2 * MINUTE)) < 2_000, `${times}`);
  };

  it("comes for each once per interval, whoever else asks, while one of them takes long", async () => {
    for (const processes of [1, 3]) {
      stopBackgroundJobsForTests();
      mock.timers.setTime(start);
      const { passes, times, begin } = each(["slow", "a", "b"], {
        processes,
        takesMs: (one) => (one === "slow" ? 9 * MINUTE : 0),
      });
      await begin();
      await pass(9 * MINUTE);
      assertOnTime(times("a"), 5);
      assertOnTime(times("b"), 5);
      assert.equal(times("slow").length, 1);
      assert.deepEqual([...passes.until.keys()].sort(), ["e/a", "e/b", "e/slow"]);
    }
  });

  it("is made for a few at a time, the longest due first", async () => {
    const names = Array.from({ length: 7 }, (_, i) => `n${i}`);
    const { made, most, begin } = each(names, { takesMs: () => 10_000 });
    await begin();
    await pass(40_000);
    assert.equal(most(), 3);
    assert.deepEqual(made.map(({ one }) => one), names);
  });

  it("is divided among the processes", async () => {
    const names = Array.from({ length: 6 }, (_, i) => `n${i}`);
    const { made, begin } = each(names, { processes: 2, takesMs: () => 60_000 });
    await begin();
    await pass(5_000);
    assert.deepEqual(made.map(({ one }) => one).sort(), names);
    assert.deepEqual(new Set(made.map(({ by }) => by)), new Set([0, 1]));
  });

  it("is made for one that is new at the next look, and no more for one that is gone", async () => {
    const { passes, times, list, begin } = each(["a"]);
    await begin();
    await pass(1 * MINUTE);
    list(async () => ["b"]);
    await pass(10 * MINUTE);
    assert.ok(times("a").length <= 2, `${times("a")}`);
    assert.equal(times("b").length, 5);
    const { asked } = passes;
    list(async () => []);
    await pass(4 * MINUTE);
    const more = passes.asked - asked;
    await pass(20 * MINUTE);
    assert.equal(passes.asked, asked + more, "nobody is asked about any more");
    // One that comes back is followed once, not twice.
    list(async () => ["a"]);
    await pass(10 * MINUTE);
    assert.ok(passes.asked - asked - more <= 12, `asked ${passes.asked - asked - more} times`);
  });

  it("goes on for the others when one fails, and with the list as it was when that cannot be read", async () => {
    const error = mock.method(console, "error", () => {});
    const { times, list, begin } = each(["bad", "a"], {
      takesMs: (one) => {
        if (one === "bad") throw new Error("boom");
        return 0;
      },
    });
    await begin();
    await pass(1 * MINUTE);
    assert.match(error.mock.calls[0]?.arguments[0], /^\[test\] failed: Error at tests\/unit\/background-jobs\.test\.ts:/);
    list(async () => {
      throw new Error("no database");
    });
    await pass(8 * MINUTE);
    assertOnTime(times("a"), 5);
    assertOnTime(times("bad"), 5);
    assert.ok(error.mock.calls.some((c) => /listing what e-0 is for failed/.test(String(c.arguments[0]))));
  });

  it("begins no other once the process stops, and waits for those in hand", async () => {
    const { made, begin } = each(["a", "b", "c", "d"], { takesMs: () => 5_000 });
    await begin();
    await pass(2_000);
    const stopped = stopBackgroundJobs(20_000);
    await pass(5_000);
    assert.deepEqual(await stopped, { finished: 3, givenBack: 0 });
    await pass(5 * MINUTE);
    assert.deepEqual(made.map(({ one }) => one), ["a", "b", "c"]);
  });
});

describe("job timing (#3315)", () => {
  it("hands every run of every shape to the recorder, with its outcome", async () => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const runs: JobRunRecord[] = [];
    setJobRunRecorder(async (run) => {
      runs.push(run);
    });
    const TYPED = "Anna Nowak, anna.nowak@example.test";
    const queue = ["ok", "said-failed", "said-why", "threw"];
    const worker = queueWorker<string>({
      id: "timed-queue",
      tag: "test",
      classes: ["soon"],
      pollEveryMs: 60_000,
      giveBack: async () => {},
      claim: async () => queue.shift() ?? null,
      run: async (job) => {
        if (job === "said-failed") return { failedBy: new Error(`${TYPED} is on its row`) };
        if (job === "said-why") return { failedBy: new LoggableError("2 are left") };
        if (job === "threw") throw new Error(TYPED);
      },
      queueDepth: async () => queue.length,
    });
    const periodic = periodicJob({
      id: "timed-periodic",
      tag: "test",
      class: "background",
      firstRunAfterMs: 0,
      everyMs: 60_000,
      failure: "pass failed",
      run: async () => {},
    });
    const boot = bootJob({ id: "timed-boot", tag: "test", class: "background", failure: "f", wait: true, run: async () => {} });
    await startBackgroundJobs([boot, periodic, worker]);
    mock.timers.tick(0);
    await settle();

    const by = (job: string) => runs.filter((run) => run.job === job);
    assert.deepEqual(by("timed-boot").map((run) => [run.kind, run.outcome]), [["boot", "ok"]]);
    assert.deepEqual(by("timed-periodic").map((run) => [run.kind, run.outcome]), [["periodic", "ok"]]);
    assert.deepEqual(
      by("timed-queue").map((run) => [run.kind, run.outcome, run.error?.replace(/ at tests\/unit\/background-jobs\.test\.ts:.*$/, "") ?? null]),
      [
        ["queue", "ok", null],
        ["queue", "failed", "Error"],
        ["queue", "failed", "2 are left"],
        ["queue", "failed", "Error"],
      ],
      "of an error it is told what the log says, and nothing that somebody typed (#3667)"
    );
    for (const run of runs) {
      assert.ok(run.startedAt instanceof Date);
      assert.ok(Number.isInteger(run.durationMs) && run.durationMs >= 0);
    }
    assert.equal(await worker.queueDepth(), 0);
  });

  it("keeps the job running when recording fails, and times nothing without a recorder", async () => {
    const error = mock.method(console, "error", () => {});
    let ran = 0;
    setJobRunRecorder(async () => {
      throw new Error("database down");
    });
    await bootJob({ id: "recorder-fails", tag: "test", class: "background", failure: "f", wait: true, run: async () => {
      ran += 1;
    } }).start();
    assert.equal(ran, 1);
    assert.match(String(error.mock.calls[0]?.arguments[0]), /recording a run of recorder-fails failed/);

    setJobRunRecorder(null);
    await bootJob({ id: "no-recorder", tag: "test", class: "background", failure: "f", wait: true, run: async () => {
      ran += 1;
    } }).start();
    assert.equal(ran, 2);
    assert.equal(error.mock.calls.length, 1);
  });

  it("says which runs are in hand, and neither records nor lists a pass that is unrecorded (#3636)", async () => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const recorded: string[] = [];
    setJobRunRecorder(async (run) => void recorded.push(run.job));
    const gates = { pass: deferred(), quiet: deferred(), job: deferred() };
    const queuedAt = new Date(2026, 11, 24);
    const every = { tag: "test", class: "background", firstRunAfterMs: 10, everyMs: 10_000, failure: "failed" } as const;
    const jobs = [
      periodicJob({ ...every, id: "a-pass", run: () => gates.pass.promise }),
      periodicJob({ ...every, id: "a-quiet-one", unrecorded: true, run: () => gates.quiet.promise }),
    ];
    let left = 1;
    const queue = queueWorker<string>({
      id: "a-queue",
      tag: "test",
      classes: ["interactive", "soon"],
      pollEveryMs: 1_000,
      claim: async () => (left-- > 0 ? "job" : null),
      run: () => gates.job.promise,
      taken: () => ({ class: "soon", queuedAt, attempt: 3 }),
      giveBack: async () => {},
    });
    for (const job of [...jobs, queue]) await job.start();
    mock.timers.tick(10);
    await settle();
    const listed = runsHere().map(({ startedAt, ...run }) => {
      assert.ok(startedAt instanceof Date);
      return run;
    });
    assert.deepEqual(
      listed.sort((a, b) => a.job.localeCompare(b.job)),
      [
        { job: "a-pass", kind: "periodic", class: "background", queuedAt: null, attempt: 1 },
        { job: "a-queue", kind: "queue", class: "soon", queuedAt, attempt: 3 },
      ]
    );
    for (const gate of Object.values(gates)) gate.resolve();
    await settle();
    assert.deepEqual(runsHere(), []);
    assert.deepEqual(recorded.sort(), ["a-pass", "a-queue"]);
  });

  it("answers null for the depth of a worker that cannot say", async () => {
    const worker = queueWorker<string>({
      id: "no-depth",
      tag: "test",
      classes: ["soon"],
      pollEveryMs: 1_000,
      giveBack: async () => {},
      claim: async () => null,
      run: async () => {},
    });
    assert.equal(await worker.queueDepth(), null);
  });

  it("clips an error and writes a duration as a person reads it", () => {
    assert.equal(clipJobError(null), null);
    assert.equal(clipJobError("  "), null);
    assert.equal(clipJobError(" boom "), "boom");
    const long = clipJobError("x".repeat(JOB_ERROR_MAX + 50));
    assert.equal(long?.length, JOB_ERROR_MAX);
    assert.ok(long?.endsWith("…"));

    assert.equal(formatJobDuration(null), "—");
    assert.equal(formatJobDuration(850), "850 ms");
    assert.equal(formatJobDuration(4_240), "4.2 s");
    assert.equal(formatJobDuration(42_000), "42 s");
    assert.equal(formatJobDuration(185_000), "3 min 5 s");
    assert.equal(formatJobDuration(120_000), "2 min");
    assert.equal(formatJobDuration(3_720_000), "1 h 2 min");
    assert.equal(formatJobDuration(7_200_000), "2 h");
  });
});
