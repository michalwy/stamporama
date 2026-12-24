import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { conditionQueue } from "../../src/lib/ai-suggestions/condition-check";
import { photoReadQueue } from "../../src/lib/ai-suggestions/photo-identify";
import { suggestionQueue } from "../../src/lib/ai-suggestions/worker";
import { collectionDb } from "../../src/lib/db-handles";
import { getJobsNow } from "../../src/lib/admin-job-timing";
import { AdminError } from "../../src/lib/admin-access";
import { queueWorker, stopBackgroundJobsForTests, type QueueWorker } from "../../src/lib/platform/jobs";
import { readJobsNow, sayNothingRuns, sayQueues, sayRunning } from "../../src/lib/platform/jobs-now";
import { QUEUES } from "../../src/lib/platform/jobs-now-rules";
import { PRIORITY_OF, type JobClass } from "../../src/lib/platform/job-classes";
import { processId } from "../../src/lib/platform/process-id";
import { sharedQueue } from "../../src/lib/platform/shared-queue";
import { QUEUE_WORKERS } from "../../src/lib/queue-workers";
import { prisma } from "./owner-db";
import { aiUser, removeAiUser, waitingTiles } from "./fixtures/ai-collection";
import { waitingJobs } from "./fixtures/shared-queue-workers";

// The picture of what the background jobs do now (#3636; ADR-0101): who writes which part of it, that its
// order is the one the jobs are then taken in, and that it says nothing of what a job is about. What each queue
// says of its jobs is `queue-load.test.ts`'s. No other file of the suite writes this table: the worker's own command
// has a database of its own.

const stamp = `${Date.now()}-${process.pid}`;
const user = `test-user-jobs-now-${stamp}`;
const other = `test-user-jobs-now-other-${stamp}`;
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

/** Every name of a field in a picture, and every text. */
function saidIn(value: unknown, fields = new Set<string>(), texts = new Set<string>()): { fields: string[]; texts: string[] } {
  if (typeof value === "string") texts.add(value);
  else if (Array.isArray(value)) for (const one of value) saidIn(one, fields, texts);
  else if (value && typeof value === "object") {
    for (const [field, one] of Object.entries(value)) {
      fields.add(field);
      saidIn(one, fields, texts);
    }
  }
  return { fields: [...fields].sort(), texts: [...texts] };
}

describe("what the background jobs do now (#3636)", () => {
  let one: string;
  let two: string;
  let tiles: string[];

  before(async () => {
    await aiUser(user);
    await aiUser(other);
    const collection = async (ownerId: string, slug: string) =>
      (await prisma.collection.create({ data: { slug, name: slug, baseCurrency: "EUR", ownerId } })).id;
    one = await collection(user, `now-one-${stamp}`);
    two = await collection(other, `now-two-${stamp}`);
    tiles = await waitingTiles(user, one, 14);
    await prisma.scanTileConditionRead.deleteMany({ where: { collectionId: one } });
  });

  afterEach(async () => {
    stopBackgroundJobsForTests();
    await prisma.backgroundJobsNow.deleteMany({});
  });

  after(async () => {
    for (const id of [one, two]) await prisma.lease.deleteMany({ where: { name: { startsWith: "job/", contains: `/${id}/` } } });
    await removeAiUser(user);
    await removeAiUser(other);
  });

  const narrowed = <T>(queue: Parameters<typeof sharedQueue<T>>[0]) => sharedQueue(queue, { collectionId: { in: [one, two] } });

  it("lists the first ten of a queue and counts them all", async () => {
    await prisma.scanTileConditionRead.createMany({
      data: tiles.map((tileId, i) => ({ tileId, collectionId: one, queuedAt: minutesAgo(30 - i) })),
    });
    await sayQueues([narrowed(conditionQueue)]);
    const now = await readJobsNow();
    assert.deepEqual([now.running, now.waiting, now.later], [0, 14, 0]);
    assert.deepEqual(now.jobs.map((job) => job.place), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.ok(now.readAt && Date.now() - now.readAt.getTime() < 60_000);
    await prisma.scanTileConditionRead.deleteMany({ where: { collectionId: one } });
  });

  it("puts them in the order in which they are then taken", async () => {
    const queued: [number, JobClass, number][] = [
      [0, "background", 3],
      [1, "interactive", 1.5],
      [2, "soon", 4],
      [3, "interactive", 1],
      [4, "soon", 3.5],
      // Held back for longer than it should be.
      [5, "background", 45],
      [6, "background", 2],
    ];
    await prisma.scanTileSuggestion.createMany({
      data: queued.map(([i, jobClass, minutes]) => ({
        tileId: tiles[i],
        collectionId: one,
        priority: PRIORITY_OF[jobClass],
        queuedAt: minutesAgo(minutes),
      })),
    });
    // One at a time, so that nothing but the order decides.
    const taken: number[] = [];
    const worker = narrowed({
      ...suggestionQueue,
      slots: { any: 1 },
      lane: { any: 1 },
      onPoll: undefined,
      async run(row) {
        taken.push(tiles.indexOf(row.tileId));
        await collectionDb(row.collectionId).scanTileSuggestion.updateMany({ where: { tileId: row.tileId }, data: { status: "done" } });
      },
    });
    const line = await worker.line(10);
    const queuedAt = await prisma.scanTileSuggestion.findMany({ where: { collectionId: one }, select: { tileId: true, queuedAt: true } });
    const said = line!.next.map((job) =>
      tiles.indexOf(queuedAt.find((row) => row.queuedAt.getTime() === job.queuedAt.getTime())!.tileId)
    );
    assert.equal(new Set(said).size, queued.length);
    await worker.start();
    for (let i = 0; i < 200 && taken.length < queued.length; i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    assert.deepEqual(taken, said);
    await prisma.scanTileSuggestion.deleteMany({ where: { collectionId: one } });
  });

  it("leaves out a closed collection's jobs, as they are not taken", async () => {
    await waitingJobs(two, 1);
    const count = async () => (await narrowed(photoReadQueue).line(10))!.waiting;
    assert.equal(await count(), 1);
    await prisma.collection.update({ where: { id: two }, data: { archivedAt: new Date() } });
    assert.equal(await count(), 0);
    await prisma.collection.update({ where: { id: two }, data: { archivedAt: null } });
    await prisma.aiPhotoRead.deleteMany({ where: { collectionId: two } });
  });

  it("says what a process has in hand, with the class, the time and the attempt of the job", async () => {
    const [job] = await waitingJobs(two, 1);
    await prisma.aiPhotoRead.update({ where: { id: job }, data: { createdAt: minutesAgo(3), attempts: 1 } });
    let end = () => {};
    const ended = new Promise<void>((resolve) => (end = resolve));
    let began = () => {};
    const running = new Promise<void>((resolve) => (began = resolve));
    const worker = narrowed({
      ...photoReadQueue,
      async run({ id }) {
        began();
        await ended;
        await prisma.aiPhotoRead.update({ where: { id }, data: { status: "done" } });
      },
    });
    await worker.start();
    await running;
    await sayQueues([worker]);
    await sayRunning();
    const now = await readJobsNow();
    assert.deepEqual([now.running, now.waiting], [1, 0]);
    const { startedAt, queuedAt, ...run } = now.jobs[0];
    assert.deepEqual(run, {
      job: "ai-photo-worker",
      kind: "queue",
      state: "running",
      place: null,
      class: "interactive",
      until: null,
      attempt: 2,
    });
    assert.ok(startedAt && Date.now() - startedAt.getTime() < 60_000);
    assert.equal(Math.round((Date.now() - queuedAt!.getTime()) / 60_000), 3);
    end();
    for (let i = 0; i < 100 && (await prisma.lease.count({ where: { name: { contains: `/${two}/` } } })) > 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await sayRunning();
    assert.equal((await readJobsNow()).running, 0);
  });

  it("forgets a process that stopped at once, and one that was killed when its time is up", async () => {
    await sayQueues([]);
    const run = { job: "photo-gc", kind: "periodic", class: "housekeeping", startedAt: new Date().toISOString(), queuedAt: null, attempt: 1 };
    const row = (source: string, endsAt: Date) => ({ source, readAt: new Date(), endsAt, picture: { running: [run] } });
    await prisma.backgroundJobsNow.createMany({
      data: [row(processId(), minutesAgo(-1)), row("lives", minutesAgo(-1)), row("was-killed", minutesAgo(1)), row("long-ago", minutesAgo(90))],
    });
    assert.equal((await readJobsNow()).running, 2);
    await sayNothingRuns();
    assert.equal((await readJobsNow()).running, 1);
    await sayQueues([]);
    const left = await prisma.backgroundJobsNow.findMany({ orderBy: { source: "asc" }, select: { source: true } });
    assert.deepEqual(left.map(({ source }) => source), ["lives", QUEUES, "was-killed"]);
  });

  it("is as old as its oldest part, and nothing before the queues were read", async () => {
    await sayRunning();
    assert.equal((await readJobsNow()).readAt, null);
    await sayQueues([]);
    const past = minutesAgo(5);
    await prisma.backgroundJobsNow.update({ where: { source: QUEUES }, data: { readAt: past } });
    assert.equal((await readJobsNow()).readAt?.getTime(), past.getTime());
  });

  it("is not written when a queue cannot be read, so that it grows old and no queue looks empty", async () => {
    const broken: QueueWorker = {
      ...queueWorker({ id: "broken", tag: "test", classes: ["soon"], pollEveryMs: 1_000, claim: async () => null, run: async () => {}, giveBack: async () => {} }),
      line: () => Promise.reject(new Error("away")),
    };
    await assert.rejects(sayQueues([broken]), /away/);
    assert.equal(await prisma.backgroundJobsNow.count(), 0);
  });

  it("is an administrator's to see", async () => {
    await assert.rejects(getJobsNow(user), AdminError);
  });

  it("reads every queue there is", async () => {
    await sayQueues(QUEUE_WORKERS);
    const { picture } = await prisma.backgroundJobsNow.findUniqueOrThrow({ where: { source: QUEUES } });
    const { queues } = picture as { queues: { job: string }[] };
    assert.deepEqual(queues.map(({ job }) => job), QUEUE_WORKERS.map(({ id }) => id));
  });

  // The owner's condition for the table (2026-12-24): a program beside the app reads it.
  it("says nothing of what a job is about: these fields, and names of jobs, classes and times", async () => {
    await prisma.scanTileSuggestion.createMany({
      data: [
        { tileId: tiles[0], collectionId: one, hint: "a red one", queuedAt: minutesAgo(1) },
        { tileId: tiles[1], collectionId: one, status: "paused", blockedReason: "limit", queuedAt: minutesAgo(1) },
        { tileId: tiles[2], collectionId: one, notBefore: minutesAgo(-5), error: "Refused.", attempts: 1, queuedAt: minutesAgo(1) },
      ],
    });
    let end = () => {};
    const worker = queueWorker<string>({
      id: "a-queue",
      tag: "test",
      classes: ["soon"],
      pollEveryMs: 1_000,
      claim: async (running) => (running === 0 ? "job-1234" : null),
      run: () => new Promise<void>((resolve) => (end = resolve)),
      giveBack: async () => {},
    });
    await worker.start();
    for (let i = 0; i < 100 && (await sayRunning(), (await readRunning()).length === 0); i += 1) await new Promise((r) => setTimeout(r, 10));
    await sayQueues([narrowed(suggestionQueue)]);

    const columns = await prisma.$queryRaw<{ name: string }[]>`
      SELECT column_name AS "name" FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'background_jobs_now' ORDER BY ordinal_position`;
    assert.deepEqual(columns.map(({ name }) => name), ["source", "readAt", "endsAt", "picture"]);

    const rows = await prisma.backgroundJobsNow.findMany();
    assert.deepEqual(rows.map(({ source }) => source).sort(), [processId(), QUEUES].sort());
    const queues = saidIn(rows.find(({ source }) => source === QUEUES)!.picture);
    assert.deepEqual(queues.fields, ["attempt", "class", "job", "later", "next", "putOff", "queuedAt", "queues", "until", "waiting"]);
    const running = saidIn(rows.find(({ source }) => source !== QUEUES)!.picture);
    assert.deepEqual(running.fields, ["attempt", "class", "job", "kind", "queuedAt", "running", "startedAt"]);
    const known = /^(ai-suggestion-worker|a-queue|queue|background|soon|\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)$/;
    for (const text of [...queues.texts, ...running.texts]) assert.match(text, known);

    // And the table itself takes no text that is more than a word.
    for (const text of ["Jan Kowalski", "jan@example.com", "x".repeat(61), "a/b"]) {
      await assert.rejects(
        prisma.backgroundJobsNow.create({ data: { source: "x", readAt: new Date(), picture: { running: [{ job: text }] } } }),
        /background_jobs_now_picture_check/
      );
    }
    stopBackgroundJobsForTests();
    end();
    await prisma.scanTileSuggestion.deleteMany({ where: { collectionId: one } });
  });

  async function readRunning() {
    const row = await prisma.backgroundJobsNow.findUnique({ where: { source: processId() } });
    return (row?.picture as { running: unknown[] } | undefined)?.running ?? [];
  }
});
