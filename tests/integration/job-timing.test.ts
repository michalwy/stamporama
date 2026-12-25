import { describe, it, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import { processId } from "../../src/lib/platform/process-id";
import { AdminError } from "../../src/lib/admin-access";
import { getJobTimingSummary } from "../../src/lib/admin-job-timing";
import {
  pruneJobTiming,
  readJobTimingSummary,
  recordEventLoopReading,
  recordJobRun,
  recordQueueFigures,
} from "../../src/lib/platform/job-runs";
import { LoggableError } from "../../src/lib/platform/error-text";
import { bootJob, setJobRunRecorder, stopBackgroundJobsForTests, type JobOutcome } from "../../src/lib/platform/jobs";
import { QUEUE_WORKERS } from "../../src/lib/queue-workers";
import { FAILURES, TYPED_ANYWHERE, type FailureName } from "./fixtures/loud-failures";
import { JOB_ERROR_MAX, JOB_TIMING_RETENTION_MS } from "../../src/lib/platform/job-timing-rules";

// Background job timing end to end (#3315): the registry's runs written by the recorder the process
// installs, the 24-hour figures the administrator's panel shows, the 30-day prune, and that only an
// administrator reads them.
//
// The database is shared with every file running beside this one (#2199) and the job runs are
// instance-wide, so every job here carries this run's marker in its id and every assertion is about
// those jobs. The event-loop samples are instance-wide too; this file's are dated in the future or
// in the far past, where nothing else writes.

const RUN = `jobtiming-${Date.now()}`;
const jobId = (name: string) => `${RUN}-${name}`;

process.env.ADMIN_EMAILS = `test-${RUN}-admin@example.com`;

async function createUser(suffix: string) {
  return prisma.user.create({
    data: {
      id: `test-user-${RUN}-${suffix}`,
      name: `Test ${suffix}`,
      email: `test-${RUN}-${suffix}@example.com`,
      emailVerified: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
}

const HOUR = 60 * 60 * 1000;
// A fixed "now" a year ahead, so this file's event-loop samples are the newest in the database and
// its window holds nothing another file wrote.
const NOW = new Date(Date.now() + 365 * 24 * HOUR);
const ago = (ms: number) => new Date(NOW.getTime() - ms);

let adminId: string;
let otherId: string;

before(async () => {
  adminId = (await createUser("admin")).id;
  otherId = (await createUser("other")).id;
});

after(async () => {
  stopBackgroundJobsForTests();
  await prisma.backgroundJobRun.deleteMany({ where: { job: { startsWith: RUN } } });
  await prisma.queueDepthSample.deleteMany({ where: { queue: { startsWith: RUN } } });
  await prisma.eventLoopSample.deleteMany({
    where: { OR: [{ sampledAt: { gte: ago(48 * HOUR) } }, { sampledAt: { lt: new Date("2000-01-02") } }] },
  });
  await prisma.user.deleteMany({ where: { id: { in: [adminId, otherId] } } });
});

describe("job timing", () => {
  it("records a run of a registry job through the installed recorder", async () => {
    const error = mock.method(console, "error", () => {});
    setJobRunRecorder(recordJobRun);
    await bootJob({
      id: jobId("boot"),
      tag: "test",
      class: "background",
      failure: "boot failed",
      wait: true,
      async run() {
        throw new LoggableError("x".repeat(JOB_ERROR_MAX + 10));
      },
    }).start();
    setJobRunRecorder(null);
    error.mock.restore();
    assert.equal(error.mock.calls.length, 1, "the failure is logged once, and recording it did not fail");

    const rows = await prisma.backgroundJobRun.findMany({ where: { job: jobId("boot") } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].kind, "boot");
    assert.equal(rows[0].outcome, "failed");
    assert.equal(rows[0].error?.length, JOB_ERROR_MAX);
    assert.ok(rows[0].durationMs >= 0);
  });

  it("keeps nothing that somebody typed of a run that failed, thrown or answered (#3667)", async () => {
    mock.method(console, "error", () => {});
    setJobRunRecorder(recordJobRun);
    const { id: collectionId } = await prisma.collection.create({
      data: { name: `Test ${RUN}`, slug: RUN, baseCurrency: "EUR", ownerId: otherId },
    });
    for (const [name, fail] of Object.entries(FAILURES)) {
      const failing = (how: string, run: () => Promise<JobOutcome>) =>
        bootJob({ id: jobId(`${how}-${name}`), tag: "test", class: "background", failure: "failed", wait: true, run }).start();
      await failing("thrown", async () => void (await fail(prisma, collectionId)));
      await failing("answered", async () => {
        try {
          await fail(prisma, collectionId);
        } catch (failedBy) {
          return { failedBy };
        }
      });
    }
    setJobRunRecorder(null);
    mock.restoreAll();
    await prisma.collection.delete({ where: { id: collectionId } });

    const said = async (name: FailureName) => {
      const rows = await prisma.backgroundJobRun.findMany({
        where: { job: { in: [jobId(`thrown-${name}`), jobId(`answered-${name}`)] }, outcome: "failed" },
      });
      assert.equal(rows.length, 2, name);
      for (const { error } of rows) assert.doesNotMatch(error ?? "", TYPED_ANYWHERE);
      return rows.map(({ error }) => error ?? "");
    };
    for (const error of await said("validation")) assert.match(error, /^PrismaClientValidationError at /);
    for (const error of await said("unique")) assert.match(error, /^PrismaClientKnownRequestError P2002 \(model Contact, /);
    for (const error of await said("raw")) assert.match(error, /22P02/);
    for (const error of await said("own")) assert.match(error, /^Error: A contact named "…" already exists in this collection\. at /);
  });

  it("sums the last 24 hours per job and keeps the last run and the last error", async () => {
    const sweep = jobId("sweep");
    const runs = [
      { startedAt: ago(30 * HOUR), durationMs: 90_000, outcome: "failed" as const, error: "too old to count" },
      { startedAt: ago(3 * HOUR), durationMs: 1_000, outcome: "ok" as const, error: null },
      { startedAt: ago(2 * HOUR), durationMs: 5_000, outcome: "failed" as const, error: "disk full" },
      { startedAt: ago(1 * HOUR), durationMs: 3_000, outcome: "ok" as const, error: "ignored on success" },
    ];
    for (const run of runs) await recordJobRun({ job: sweep, kind: "periodic", ...run });
    await recordEventLoopReading({ windowMs: 300_000, maxMs: 250, p99Ms: 40, meanMs: 11 }, ago(2 * HOUR));
    await recordEventLoopReading({ windowMs: 300_000, maxMs: 30, p99Ms: 12, meanMs: 10.5 }, ago(1 * HOUR));

    const summary = await readJobTimingSummary(NOW);
    const figures = summary.jobs.find((job) => job.job === sweep);
    assert.ok(figures);
    assert.equal(figures.kind, "periodic");
    assert.deepEqual(figures.lastRun, { startedAt: ago(1 * HOUR), durationMs: 3_000, outcome: "ok", error: null });
    assert.deepEqual(figures.window, {
      runs: 3,
      averageMs: 3_000,
      longestMs: 5_000,
      failures: 1,
      lastFailure: { startedAt: ago(2 * HOUR), error: "disk full" },
    });

    assert.deepEqual(summary.eventLoop.latest, {
      sampledAt: ago(1 * HOUR),
      windowMs: 300_000,
      maxMs: 30,
      p99Ms: 12,
      meanMs: 10.5,
    });
    assert.deepEqual(summary.eventLoop.longest, { sampledAt: ago(2 * HOUR), maxMs: 250 });
    assert.equal(summary.eventLoop.samples, 2);
    // Every process samples its own event loop (#3450), and the row says which one it was.
    const processes = await prisma.eventLoopSample.findMany({
      where: { sampledAt: { in: [ago(2 * HOUR), ago(1 * HOUR)] } },
      select: { process: true },
    });
    assert.deepEqual(processes, [{ process: processId() }, { process: processId() }]);
  });

  it("shows the administrator every queue with what it holds, and refuses anyone else", async () => {
    const summary = await getJobTimingSummary(adminId, NOW);
    for (const { id } of QUEUE_WORKERS) {
      const row = summary.jobs.find((job) => job.job === id);
      assert.ok(row, `${id} is listed`);
      assert.equal(typeof row.queueDepth, "number", id);
      assert.deepEqual([typeof row.load?.waiting, typeof row.load?.inHand], ["number", "number"], id);
    }
    const notAQueue = summary.jobs.find((job) => job.job === jobId("sweep"));
    assert.deepEqual([notAQueue?.queueDepth, notAQueue?.load], [null, null]);
    // Other files start and stop processes on this database meanwhile.
    assert.ok(Number.isInteger(summary.processes));
    const ids = summary.jobs.map((job) => job.job);
    assert.deepEqual(ids, [...ids].sort((a, b) => a.localeCompare(b)));

    await assert.rejects(getJobTimingSummary(otherId, NOW), (err: unknown) => err instanceof AdminError);
  });

  it("prunes runs and samples past 30 days, and nothing newer", async () => {
    const old = jobId("old");
    const realNow = new Date();
    await recordJobRun({
      job: old,
      kind: "queue",
      startedAt: new Date(realNow.getTime() - JOB_TIMING_RETENTION_MS - HOUR),
      durationMs: 10,
      outcome: "ok",
      error: null,
    });
    await recordJobRun({ job: old, kind: "queue", startedAt: realNow, durationMs: 20, outcome: "ok", error: null });
    await recordEventLoopReading({ windowMs: 1, maxMs: 1, p99Ms: 1, meanMs: 1 }, new Date("2000-01-01"));

    const queue = jobId("queue");
    const figures = { queue, atOnce: 1, onPictures: false, waiting: 1, since: null, inHand: 0 };
    await recordQueueFigures([figures], new Date(realNow.getTime() - JOB_TIMING_RETENTION_MS - HOUR));
    const kept = new Date(realNow.getTime() - JOB_TIMING_RETENTION_MS + HOUR);
    await recordQueueFigures([figures], kept);

    const pruned = await pruneJobTiming(realNow);
    assert.ok(pruned.runs >= 1);
    assert.ok(pruned.samples >= 1);
    assert.ok(pruned.queueSamples >= 1);
    assert.deepEqual(await prisma.queueDepthSample.findMany({ where: { queue }, select: { sampledAt: true } }), [
      { sampledAt: kept },
    ]);
    const left = await prisma.backgroundJobRun.findMany({ where: { job: old }, select: { durationMs: true } });
    assert.deepEqual(left, [{ durationMs: 20 }]);
    assert.equal(await prisma.eventLoopSample.count({ where: { sampledAt: { lt: new Date("2000-01-02") } } }), 0);
  });
});
