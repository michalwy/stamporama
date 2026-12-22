import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import {
  BACKGROUND_JOBS_ENV,
  backgroundJobsSetting,
  bootJob,
  kickQueue,
  periodicJob,
  queueWorker,
  setJobRunRecorder,
  startBackgroundJobs,
  stopBackgroundJobs,
  stopBackgroundJobsForTests,
  type JobRunRecord,
  type Wakeups,
} from "../../src/lib/platform/jobs";
import { clipJobError, formatJobDuration, JOB_ERROR_MAX } from "../../src/lib/platform/job-timing-rules";
import { LEASE_TIMES } from "../../src/lib/platform/lease-keeper";
import { deferred, FakeLeaseTable, pass, settle, workLeases } from "./fake-lease";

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

  it("requeues at start, then drains the queue one job at a time, in order", async () => {
    mock.timers.enable({ apis: ["setInterval"] });
    const q = fakeQueue(["a", "b", "c"]);
    await q.worker.start();
    await settle();
    assert.deepEqual(q.order, ["requeue", "first claim"]);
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

  it("finds a job queued while a claim that saw none was on its way back (#3462)", async () => {
    const queue: string[] = [];
    const ran: string[] = [];
    let gate = deferred();
    let claims = 0;
    const worker = queueWorker<string>({
      id: "test-kick-during-claim",
      tag: "test",
      pollEveryMs: 60_000,
      requeueStalled: async () => {},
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
      pollEveryMs: 5_000,
      requeueStalled: async () => {
        throw new Error("requeue");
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
      giveBack: async () => {},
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

  it("takes no lease in a process that was told to stop while it was starting", async () => {
    const table = new FakeLeaseTable();
    await stopBackgroundJobs(1_000);
    await startBackgroundJobs([], workLeases(table, "me"));
    await settle();
    assert.equal(table.asked.take, 0);
  });

  it("refuses two jobs with one id", async () => {
    const job = () => bootJob({ id: "same", tag: "t", failure: "f", wait: true, run: async () => {} });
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
      pollEveryMs: 5_000,
      concurrency: options.concurrency,
      requeueStalled: async () => {},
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

  it("does not wait on a queue it cannot reach: the requeue at the next start is the guarantee", async () => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const jobs = ["a"];
    const worker = queueWorker<string>({
      id: "stop-database-away",
      tag: "test",
      pollEveryMs: 5_000,
      requeueStalled: async () => {},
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
      bootJob({ id: "stop-boot-1", tag: "t", failure: "f", wait: true, run: () => gate.promise }),
      bootJob({ id: "stop-boot-2", tag: "t", failure: "f", wait: true, run: async () => void (second += 1) }),
    ]);
    await settle();
    const stopped = stopBackgroundJobs(20_000);
    gate.resolve();
    await stopped;
    await starting;
    assert.equal(second, 0);
  });
});

describe("background work under its leases (#3450, #3533)", () => {
  const { lastsMs, askEveryMs } = LEASE_TIMES;

  /** One job of every shape, and what they did. */
  function jobsOf(queue: string[] = []) {
    const did: string[] = [];
    const inHand = new Map<string, () => void>();
    const jobs = [
      bootJob({ id: "l-boot", tag: "test", failure: "boot failed", wait: true, run: async () => void did.push("boot") }),
      periodicJob({
        id: "l-each",
        tag: "test",
        firstRunAfterMs: 1_000,
        everyMs: 10_000,
        everyProcess: true,
        failure: "failed",
        run: async () => void did.push("each"),
      }),
      periodicJob({
        id: "l-pass",
        tag: "test",
        firstRunAfterMs: 1_000,
        everyMs: 10_000,
        failure: "failed",
        run: async () => void did.push("pass"),
      }),
      queueWorker<string>({
        id: "l-queue",
        tag: "test",
        pollEveryMs: 1_000,
        requeueStalled: async () => void did.push("requeue"),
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
    await startBackgroundJobs(jobs, workLeases(table, "me"));
    await pass(lastsMs - 1_000);
    kick();
    await settle();
    assert.deepEqual([...new Set(did)], ["each"], "only what every process does for itself");
    assert.deepEqual(queue, ["a"]);
    did.length = 0;
    await pass(1_000);
    assert.deepEqual(did.filter((what) => what !== "each"), ["boot", "requeue", "run a"]);
  });

  it("claims nothing for a kick that comes before the queue was put in order", async () => {
    // Requests are served while the list starts, and the requeue would put a job claimed by then back
    // in the queue in the middle of its run.
    const table = new FakeLeaseTable();
    const boot = deferred();
    const requeue = deferred();
    const did: string[] = [];
    const queue = ["a"];
    const worker = queueWorker<string>({
      id: "l-early",
      tag: "test",
      pollEveryMs: 1_000,
      requeueStalled: async () => {
        await requeue.promise;
        did.push("requeue");
      },
      giveBack: async () => {},
      claim: async () => queue.shift() ?? null,
      run: async (job) => void did.push(`run ${job}`),
    });
    const first = bootJob({ id: "l-first", tag: "test", failure: "f", wait: true, run: () => boot.promise });
    await startBackgroundJobs([first, worker], workLeases(table, "me"));
    await settle();
    worker.kick();
    await settle();
    boot.resolve();
    await settle();
    worker.kick();
    await settle();
    assert.deepEqual(did, []);
    requeue.resolve();
    await settle();
    assert.deepEqual(did, ["requeue", "run a"]);
  });

  it("does what every process does for itself, and never asks for the lease, with background work off", async () => {
    process.env[BACKGROUND_JOBS_ENV] = "off";
    const table = new FakeLeaseTable();
    const { jobs, did, kick } = jobsOf(["a"]);
    await startBackgroundJobs(jobs, workLeases(table, "me"));
    kick();
    await pass(60_000);
    assert.deepEqual([...new Set(did)], ["each"]);
    assert.equal(table.asked.take, 0);
  });

  it("claims nothing and begins no pass once the lease is lost, and starts afresh when it is regained", async () => {
    const table = new FakeLeaseTable();
    const { jobs, did, queue, kick, finish } = jobsOf(["a", "b"]);
    await startBackgroundJobs(jobs, workLeases(table, "me"));
    await pass(5_000);
    assert.deepEqual(did, ["boot", "requeue", "run a", "each", "pass"]);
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
    assert.deepEqual(did.filter((what) => what !== "each"), ["boot", "requeue", "run b", "pass"]);
  });

  it("claims nothing on waking from standing still, though its timers are all due", async () => {
    const table = new FakeLeaseTable();
    const { jobs, did, queue, kick } = jobsOf();
    await startBackgroundJobs(jobs, workLeases(table, "me"));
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
      pollEveryMs: 100_000,
      requeueStalled: async () => {},
      giveBack: async (job) => void did.push(`back ${job}`),
      claim: async () => {
        claims += 1;
        if (claims > 1) return null;
        await claim.promise;
        return "a";
      },
      run: async (job) => void did.push(`run ${job}`),
    });
    await startBackgroundJobs([worker], workLeases(table, "me"));
    await settle();
    takenBy(table, "other");
    await pass(LEASE_TIMES.renewEveryMs);
    claim.resolve();
    await settle();
    assert.deepEqual(did, ["back a"]);
  });

  it("asks for the lease again only once its own job is done", async () => {
    const table = new FakeLeaseTable();
    const { jobs, did, finish } = jobsOf(["a"]);
    await startBackgroundJobs(jobs, workLeases(table, "me"));
    await pass(1_000);
    // Lost and free again at once: only its own job in hand keeps it from being regained.
    table.row = { ...table.row!, term: 99, endsAt: Date.now() };
    did.length = 0;
    await pass(30_000);
    assert.ok(!did.includes("requeue"), "its own running job is not put back in the queue");
    finish("a");
    await settle();
    assert.ok(did.includes("requeue"));
  });

  it("starts working again a minute after a loss though a job of its own never ends", async () => {
    const table = new FakeLeaseTable();
    const { jobs, did } = jobsOf(["a"]);
    await startBackgroundJobs(jobs, workLeases(table, "me"));
    await pass(1_000);
    table.row = { ...table.row!, term: 99, endsAt: Date.now() };
    did.length = 0;
    await pass(60_000);
    assert.ok(!did.includes("requeue"));
    await pass(LEASE_TIMES.renewEveryMs + 1_000);
    assert.ok(did.includes("requeue"));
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

  it("wakes the process that does the work, from one that waits and from one with it off (#3454)", async () => {
    for (const setting of ["on", "off"]) {
      stopBackgroundJobsForTests();
      process.env[BACKGROUND_JOBS_ENV] = setting;
      const table = new FakeLeaseTable();
      await table.store("other").take();
      const { of, sent, listening } = fakeWakeups();
      const { jobs, kick, queue } = jobsOf(["a"]);
      await startBackgroundJobs(jobs, { ...workLeases(table, "me"), wakeups: of("me") });
      await settle();
      kick();
      kickQueue("l-queue");
      kickQueue("no such queue");
      await settle();
      assert.deepEqual(sent, ["me l-queue", "me l-queue"], setting);
      // One that waits for the single lease hears the wakes too, and leaves the queue alone (#3533).
      assert.equal(listening.size, setting === "on" ? 1 : 0);
      for (const woken of ["l-queue", null]) listening.get("me")?.(woken);
      await settle();
      assert.deepEqual(queue, ["a"]);
      assert.equal(sent.length, 2, "a wake is not passed on");
    }
  });

  it("drains the queue it is woken for well before the poll, and sends nothing itself (#3454)", async () => {
    const table = new FakeLeaseTable();
    const { of, sent, listening } = fakeWakeups();
    const { jobs, did, queue, kick } = jobsOf();
    await startBackgroundJobs(jobs, { ...workLeases(table, "me"), wakeups: of("me") });
    await settle();
    did.length = 0;
    queue.push("a");
    listening.get("me")!("another queue");
    await settle();
    assert.deepEqual(did, []);
    listening.get("me")!("l-queue");
    await settle();
    assert.deepEqual(did, ["run a"]);
    kick();
    await settle();
    assert.deepEqual(sent, []);
  });

  it("looks at every queue when wakes may have been missed (#3454)", async () => {
    const table = new FakeLeaseTable();
    const { of, listening } = fakeWakeups();
    const { jobs, did, queue } = jobsOf();
    await startBackgroundJobs(jobs, { ...workLeases(table, "me"), wakeups: of("me") });
    await settle();
    did.length = 0;
    queue.push("a");
    listening.get("me")!(null);
    await settle();
    assert.deepEqual(did, ["run a"]);
  });

  it("listens for as long as it shares the work, and never passes a wake on (#3454, #3533)", async () => {
    const [table, shared] = [new FakeLeaseTable(), new FakeLeaseTable()];
    const { of, sent, listening } = fakeWakeups();
    const { jobs, did, queue } = jobsOf();
    await startBackgroundJobs(jobs, { ...workLeases(table, "me", shared), wakeups: of("me") });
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

    takenBy(table, "other");
    await pass(LEASE_TIMES.renewEveryMs);
    assert.equal(listening.size, 1, "it still shares the work, though another does the list");
    takenBy(shared, "an older version");
    await pass(LEASE_TIMES.renewEveryMs);
    assert.equal(listening.size, 0);
    await pass(lastsMs + askEveryMs);
    assert.equal(listening.size, 1, "and again once it is regained");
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
    await startBackgroundJobs(jobs, { ...workLeases(table, "me"), wakeups });
    await settle();
    kick();
    await settle();
    assert.match(String(warn.mock.calls[0]?.arguments[0]), /waking the processes that work l-queue failed/);
  });

  it("leaves everything to an older version for as long as that one works (#3533)", async () => {
    const [table, shared] = [new FakeLeaseTable(), new FakeLeaseTable()];
    await shared.store("older").take();
    const { of, listening } = fakeWakeups();
    const { jobs, did, queue, kick } = jobsOf(["a"]);
    await startBackgroundJobs(jobs, { ...workLeases(table, "me", shared), wakeups: of("me") });
    await pass(lastsMs - 1_000);
    kick();
    await settle();
    assert.deepEqual([...new Set(did)], ["each"]);
    assert.deepEqual([queue, table.asked.take, listening.size], [["a"], 0, 0]);
    await pass(1_000 + askEveryMs);
    assert.ok(did.includes("run a"));
  });

  it("claims nothing once the shared lease is lost, and starts afresh when both are regained (#3533)", async () => {
    const [table, shared] = [new FakeLeaseTable(), new FakeLeaseTable()];
    const { jobs, did, queue, kick, finish } = jobsOf(["a", "b"]);
    await startBackgroundJobs(jobs, workLeases(table, "me", shared));
    await pass(5_000);
    takenBy(shared, "older");
    await pass(LEASE_TIMES.renewEveryMs);
    did.length = 0;
    finish("a");
    kick();
    await pass(lastsMs - LEASE_TIMES.renewEveryMs - 1_000);
    assert.deepEqual([...new Set(did)], ["each"]);
    assert.deepEqual(queue, ["b"]);
    did.length = 0;
    await pass(1_000 + 2 * askEveryMs);
    assert.deepEqual(did.filter((what) => what !== "each"), ["boot", "requeue", "run b", "pass"]);
  });

  it("gives the leases back when it stops, after what was in hand and not before", async () => {
    const [table, shared] = [new FakeLeaseTable(), new FakeLeaseTable()];
    const { jobs, did, finish } = jobsOf(["a"]);
    await startBackgroundJobs(jobs, workLeases(table, "me", shared));
    await settle();
    const stopped = stopBackgroundJobs(20_000);
    await pass(15_000);
    const held = () => [table.heldBy(), shared.heldBy()];
    assert.deepEqual(held(), ["me", "shared:1"], "renewed while its job runs, though it claims nothing more");
    finish("a");
    assert.deepEqual(await stopped, { finished: 1, givenBack: 0 });
    assert.deepEqual(held(), [null, null]);
    assert.ok(!did.includes("back a"));
  });

  it("puts a job back when it stops, unless the lease is lost: then it is another process's", async () => {
    for (const lost of [false, true]) {
      stopBackgroundJobsForTests();
      const table = new FakeLeaseTable();
      const { jobs, did } = jobsOf(["a"]);
      await startBackgroundJobs(jobs, workLeases(table, "me"));
      await settle();
      if (lost) takenBy(table, "other");
      if (lost) await pass(LEASE_TIMES.renewEveryMs);
      const stopping = stopBackgroundJobs(1_000);
      await pass(4_000);
      assert.deepEqual(await stopping, { finished: 0, givenBack: lost ? 0 : 1 });
      assert.equal(did.includes("back a"), !lost);
    }
  });
});

describe("a queue that every working process works (#3534)", () => {
  const { lastsMs, renewEveryMs } = LEASE_TIMES;

  /** A shared queue beside one that a single process works, and what both did. */
  function twoQueues() {
    const did: string[] = [];
    const waiting: Record<string, string[]> = { shared: [], single: [] };
    const inHand = new Map<string, () => void>();
    const jobs = (["single", "shared"] as const).map((kind) =>
      queueWorker<string>({
        id: `s-${kind}`,
        tag: "test",
        pollEveryMs: 100_000,
        shared: kind === "shared",
        requeueStalled: async () => void did.push(`${kind} in order`),
        giveBack: async (job) => void did.push(`back ${job}`),
        claim: async () => waiting[kind].shift() ?? null,
        run: async (job) => {
          did.push(`run ${job}`);
          const { promise, resolve } = deferred();
          inHand.set(job, resolve);
          await promise;
        },
      })
    );
    return { jobs, did, waiting, finish: (job: string) => inHand.get(job)!() };
  }

  const lose = (table: FakeLeaseTable) => {
    table.row = { holder: "older", term: table.row!.term + 1, endsAt: Date.now() + lastsMs };
  };

  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 });
  });

  it("is worked by a process that waits for the single lease", async () => {
    const single = new FakeLeaseTable();
    await single.store("other").take();
    const { jobs, did, waiting } = twoQueues();
    waiting.shared.push("a");
    waiting.single.push("b");
    await startBackgroundJobs(jobs, workLeases(single, "me"));
    await settle();
    assert.deepEqual(did, ["shared in order", "run a"]);
    assert.deepEqual(waiting.single, ["b"]);
  });

  it("is looked at here on a kick, and the others are told", async () => {
    const { jobs, did, waiting } = twoQueues();
    const sent: string[] = [];
    const wakeups: Wakeups = { send: async (queue) => void sent.push(queue), listen: () => () => {} };
    await startBackgroundJobs(jobs, { ...workLeases(new FakeLeaseTable(), "me"), wakeups });
    await settle();
    waiting.shared.push("a");
    waiting.single.push("b");
    kickQueue("s-shared");
    kickQueue("s-single");
    await settle();
    assert.deepEqual(did.slice(2), ["run a", "run b"]);
    assert.deepEqual(sent, ["s-shared"]);
  });

  it("goes on when the single lease is lost, and does not keep this process from asking for that again", async () => {
    const single = new FakeLeaseTable();
    const { jobs, did, waiting } = twoQueues();
    waiting.shared.push("a");
    await startBackgroundJobs(jobs, workLeases(single, "me"));
    await settle();
    single.row = { ...single.row!, term: 99, endsAt: Date.now() };
    did.length = 0;
    await pass(renewEveryMs + 1_000);
    assert.deepEqual(did, ["single in order"], "regained with a shared job in hand, which nobody puts back");
    waiting.shared.push("b");
    kickQueue("s-shared");
    await settle();
    assert.deepEqual(did, ["single in order"], "one at a time");
  });

  it("takes nothing once the shared lease is lost, and is put in order again when it is regained", async () => {
    const shared = new FakeLeaseTable();
    const { jobs, did, waiting, finish } = twoQueues();
    waiting.shared.push("a", "b");
    await startBackgroundJobs(jobs, workLeases(new FakeLeaseTable(), "me", shared));
    await settle();
    lose(shared);
    await pass(renewEveryMs);
    did.length = 0;
    finish("a");
    kickQueue("s-shared");
    await pass(lastsMs - renewEveryMs - 1_000);
    assert.deepEqual(did, []);
    await pass(5_000);
    assert.deepEqual(did.filter((what) => what !== "single in order"), ["shared in order", "run b"]);
  });

  it("has its jobs given back at a stop by a process without the single lease, each on its own claim", async () => {
    const single = new FakeLeaseTable();
    await single.store("other").take();
    const { jobs, did, waiting } = twoQueues();
    waiting.shared.push("a");
    await startBackgroundJobs(jobs, workLeases(single, "me"));
    await settle();
    const stopped = stopBackgroundJobs(1_000);
    await pass(1_000);
    assert.deepEqual(await stopped, { finished: 0, givenBack: 1 });
    assert.equal(did.at(-1), "back a");
  });
});

describe("job timing (#3315)", () => {
  it("hands every run of every shape to the recorder, with its outcome", async () => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const runs: JobRunRecord[] = [];
    setJobRunRecorder(async (run) => {
      runs.push(run);
    });
    const queue = ["ok", "said-failed", "threw"];
    const worker = queueWorker<string>({
      id: "timed-queue",
      tag: "test",
      pollEveryMs: 60_000,
      requeueStalled: async () => {},
      giveBack: async () => {},
      claim: async () => queue.shift() ?? null,
      run: async (job) => {
        if (job === "said-failed") return { failed: "recorded on its row" };
        if (job === "threw") throw new Error("boom");
      },
      queueDepth: async () => queue.length,
    });
    const periodic = periodicJob({
      id: "timed-periodic",
      tag: "test",
      firstRunAfterMs: 0,
      everyMs: 60_000,
      failure: "pass failed",
      run: async () => {},
    });
    const boot = bootJob({ id: "timed-boot", tag: "test", failure: "f", wait: true, run: async () => {} });
    await startBackgroundJobs([boot, periodic, worker]);
    mock.timers.tick(0);
    await settle();

    const by = (job: string) => runs.filter((run) => run.job === job);
    assert.deepEqual(by("timed-boot").map((run) => [run.kind, run.outcome]), [["boot", "ok"]]);
    assert.deepEqual(by("timed-periodic").map((run) => [run.kind, run.outcome]), [["periodic", "ok"]]);
    assert.deepEqual(
      by("timed-queue").map((run) => [run.kind, run.outcome, run.error]),
      [
        ["queue", "ok", null],
        ["queue", "failed", "recorded on its row"],
        ["queue", "failed", "boom"],
      ]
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
    await bootJob({ id: "recorder-fails", tag: "test", failure: "f", wait: true, run: async () => {
      ran += 1;
    } }).start();
    assert.equal(ran, 1);
    assert.match(String(error.mock.calls[0]?.arguments[0]), /recording a run of recorder-fails failed/);

    setJobRunRecorder(null);
    await bootJob({ id: "no-recorder", tag: "test", failure: "f", wait: true, run: async () => {
      ran += 1;
    } }).start();
    assert.equal(ran, 2);
    assert.equal(error.mock.calls.length, 1);
  });

  it("answers null for the depth of a worker that cannot say", async () => {
    const worker = queueWorker<string>({
      id: "no-depth",
      tag: "test",
      pollEveryMs: 1_000,
      requeueStalled: async () => {},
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
