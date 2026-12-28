import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";

import { prisma } from "./owner-db";
import type { LeaseTimes } from "../../src/lib/platform/lease-keeper";
import { aiUser, removeAiUser } from "./fixtures/ai-collection";
import { until, wait } from "./fixtures/background-workers";
import type { SharedQueueProcessOptions } from "./fixtures/shared-queue-process";
import { mostAtOnce, QueueProcess, SOON_OVER, waitingJobs } from "./fixtures/shared-queue-workers";

// Several processes that take jobs from one queue (#3534; ADR-0097), with jobs that do nothing: who gets
// which, how many of a collection at once, and what becomes of a job whose process is killed, stands
// still or stops. The AI's own queues are `ai-reads-in-parallel.test.ts`'s.

const stamp = `${Date.now()}-${process.pid}`;
const people = [`test-user-queue-a-${stamp}`, `test-user-queue-b-${stamp}`, `test-user-queue-c-${stamp}`];
const QUEUE = "ai-photo-worker";

describe("a queue that several processes take jobs from (#3534)", () => {
  let processes: QueueProcess[] = [];
  const collectionsMade: string[] = [];
  let made = 0;

  before(async () => {
    for (const person of people) await aiUser(person);
  });

  afterEach(async () => {
    await Promise.all(processes.map((p) => p.end()));
    processes = [];
    // What a killed process had in hand would count for its person in the next test.
    for (const id of collectionsMade) await prisma.lease.deleteMany({ where: { name: { startsWith: `job/${QUEUE}/${id}/` } } });
  });

  after(async () => {
    await prisma.lease.deleteMany({ where: { name: { contains: stamp } } });
    for (const person of people) await removeAiUser(person);
  });

  /** A collection of each of these people, and processes that work for all of them. */
  async function setUp(owners: readonly number[], jobs: NonNullable<SharedQueueProcessOptions["jobs"]>, times?: LeaseTimes) {
    made += 1;
    const lease = `test-queue-${made}-${stamp}`;
    const collectionIds: string[] = [];
    for (const [i, owner] of owners.entries()) {
      const slug = `queue-${made}-${i}-${stamp}`;
      const data = { slug, name: slug, baseCurrency: "EUR", ownerId: people[owner] };
      collectionIds.push((await prisma.collection.create({ data })).id);
    }
    collectionsMade.push(...collectionIds);
    return {
      collectionIds,
      start(): QueueProcess {
        const started = new QueueProcess({ lease, collectionIds, jobs }, times);
        processes.push(started);
        return started;
      },
    };
  }

  const begun = () => processes.flatMap((p) => p.begun());
  const statusOf = async (id: string) => {
    const row = await prisma.aiPhotoRead.findUniqueOrThrow({ where: { id } });
    return row.status === "reading" && !row.startedAt ? "waiting" : row.status;
  };
  const claimOn = (collectionId: string, job: string) =>
    prisma.lease.findUnique({ where: { name: `job/${QUEUE}/${collectionId}/${job}` } });

  it("runs one job of each collection at a time, in different processes at once", async () => {
    const { collectionIds, start } = await setUp([0, 1], { slots: { any: 1 }, lane: { any: 1 } });
    const [one, two] = [start(), start()];
    const ofA = await waitingJobs(collectionIds[0], 2);
    const ofB = await waitingJobs(collectionIds[1], 2);
    await until("both processes have a job", () => one.begun().length === 1 && two.begun().length === 1);
    assert.deepEqual(begun().sort(), [ofA[0], ofB[0]].sort(), "the first of each collection");

    // The process that has nothing to do leaves the other collection's second job alone.
    const [withA, withB] = one.begun()[0] === ofA[0] ? [one, two] : [two, one];
    withB.tell({ end: ofB[0] });
    await until("the next of the same collection", () => withB.begun().length === 2);
    withB.tell({ end: ofB[1] });
    await until("B's are done", () => withB.ended().length === 2);
    await wait(400);
    assert.deepEqual(begun().filter((id) => ofA.includes(id)), [ofA[0]]);

    withA.tell({ end: ofA[0] });
    await until("A's second begins", () => begun().includes(ofA[1]));
    for (const p of processes) p.tell({ end: ofA[1] });
    await until("all is done", async () => (await statusOf(ofA[1])) === "done");
    await until("no claim is left", async () => !(await claimOn(collectionIds[0], ofA[1])));
  });

  it("takes every job once and never more of a collection than its lane holds, with four processes at it", async () => {
    const { collectionIds, start } = await setUp([0, 1], { slots: { any: 3 }, lane: { any: 2 }, takesMs: 30 });
    const ofA = await waitingJobs(collectionIds[0], 20);
    const ofB = await waitingJobs(collectionIds[1], 20);
    for (let i = 0; i < 4; i += 1) start();
    await until("every job has ended", () => processes.flatMap((p) => p.ended()).length === 40, 60_000);
    assert.deepEqual(begun().sort(), [...ofA, ...ofB].sort());
    for (const jobs of [ofA, ofB]) assert.ok(mostAtOnce(processes, jobs) <= 2, `${mostAtOnce(processes, jobs)} at once`);
    assert.ok(processes.flatMap((p) => p.ended()).every((e) => e.held && e.wrote));
    assert.equal(await prisma.aiPhotoRead.count({ where: { collectionId: { in: collectionIds }, attempts: { not: 1 } } }), 0);
  });

  it("works one at a time in the whole installation where the lane is the installation's, people taking turns (#3538)", async () => {
    const { collectionIds, start } = await setUp([0, 1], { slots: { any: 1 }, lane: { any: 1, of: "installation" }, takesMs: 40 });
    const ofA = await waitingJobs(collectionIds[0], 10);
    const ofB = await waitingJobs(collectionIds[1], 2);
    for (let i = 0; i < 3; i += 1) start();
    await until("every job has ended", () => processes.flatMap((p) => p.ended()).length === 12, 60_000);
    assert.deepEqual(begun().sort(), [...ofA, ...ofB].sort());
    assert.equal(mostAtOnce(processes, [...ofA, ...ofB]), 1);
    const inTurn = processes.flatMap((p) => p.events).flatMap((e) => (e.event === "begun" ? [e] : [])).sort((x, y) => x.at - y.at);
    const places = ofB.map((job) => inTurn.findIndex((e) => e.job === job));
    assert.ok(Math.max(...places) < 6, `the second person's two were number ${places.map((at) => at + 1)}`);
  });

  it("lets somebody with one job in behind one job of each other person, not behind all of them", async () => {
    // The first person has two collections, and more jobs in each than anybody would wait for.
    const { collectionIds, start } = await setUp([0, 0, 1, 2], { slots: { any: 1 } });
    await waitingJobs(collectionIds[0], 8);
    await waitingJobs(collectionIds[1], 8);
    const worker = start();
    await until("the first job begins", () => worker.begun().length === 1);
    const [b] = await waitingJobs(collectionIds[2], 1);
    const [c] = await waitingJobs(collectionIds[3], 1);
    for (let n = 1; n < 5; n += 1) {
      worker.tell({ end: worker.begun()[n - 1] });
      await until("the next begins", () => worker.begun().length === n + 1);
    }
    assert.deepEqual(worker.begun().slice(1, 3).sort(), [b, c].sort());
    const rows = await prisma.aiPhotoRead.findMany({ where: { id: { in: worker.begun() } }, select: { id: true, collectionId: true } });
    const collectionOf = (id: string) => rows.find((r) => r.id === id)!.collectionId;
    assert.notEqual(collectionOf(worker.begun()[3]), collectionOf(worker.begun()[4]), "a person's collections take turns too");
  });

  it("gives a free worker to whoever has the least in hand", async () => {
    const { collectionIds, start } = await setUp([0, 1], { slots: { any: 1 } });
    await waitingJobs(collectionIds[0], 5);
    const [one, two] = [start(), start()];
    await until("one person has every worker", () => one.begun().length === 1 && two.begun().length === 1);
    const [b, second] = await waitingJobs(collectionIds[1], 2);
    one.tell({ end: one.begun()[0] });
    await until("the other person's first", () => one.begun().length === 2);
    assert.equal(one.begun()[1], b);
    // One each now: this process has never served B, but B has as many in hand as A.
    two.tell({ end: two.begun()[0] });
    await until("the next", () => two.begun().length === 2);
    assert.notEqual(two.begun()[1], second);
  });

  it("gives everybody as many places when all processes look at the same moment (#3724)", async () => {
    const { collectionIds, start } = await setUp([0, 1, 2], { slots: { any: 3 } });
    start();
    start();
    for (let round = 1; round <= 8; round += 1) {
      const jobs: string[][] = [];
      // Not waiting yet: they begin to in one moment, and whoever finds them has to wait to see what is in hand.
      for (const id of collectionIds) jobs.push(await waitingJobs(id, 4, { startedAt: new Date() }));
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`LOCK TABLE "lease" IN ACCESS EXCLUSIVE MODE`;
        await prisma.aiPhotoRead.updateMany({ where: { id: { in: jobs.flat() } }, data: { startedAt: null } });
        await wait(200);
      });
      const inHand = () => jobs.map((ofOne) => begun().filter((id) => ofOne.includes(id)).length);
      await until("every place is taken", () => begun().length === 6 * round);
      assert.deepEqual(inHand(), [2, 2, 2], `in round ${round}`);

      await prisma.aiPhotoRead.updateMany({ where: { id: { in: jobs.flat() }, startedAt: null }, data: { status: "done" } });
      for (const p of processes) for (const id of p.begun()) p.tell({ end: id });
      await until("they have ended", async () => (await prisma.lease.count({ where: { OR: collectionIds.map((id) => ({ name: { startsWith: `job/${QUEUE}/${id}/` } })) } })) === 0);
    }
  });

  it("gives the job of a killed process to another, once, and leaves the rest alone", async () => {
    const { collectionIds, start } = await setUp([0, 1], { slots: { any: 1 }, lane: { any: 1 } }, SOON_OVER);
    const [job] = await waitingJobs(collectionIds[0], 1);
    const killed = start();
    await until("it is begun", () => killed.begun().length === 1);
    const [others] = await waitingJobs(collectionIds[1], 1);
    const [two, three] = [start(), start()];
    await until("another process has the other job", () => [...two.begun(), ...three.begun()].includes(others));

    await killed.end();
    await until("it is begun again", () => [...two.begun(), ...three.begun()].includes(job));
    assert.equal((await claimOn(collectionIds[0], job))?.term, 2);
    for (const p of [two, three]) {
      p.tell({ end: job });
      p.tell({ end: others });
    }
    await until("both are done", async () => (await statusOf(job)) === "done" && (await statusOf(others)) === "done");
    assert.deepEqual([...two.begun(), ...three.begun()].sort(), [job, others].sort());
  });

  it("lets a process that stood still past its claim write nothing", async () => {
    const { collectionIds, start } = await setUp([0], { slots: { any: 1 }, lane: { any: 1 } }, SOON_OVER);
    const [job] = await waitingJobs(collectionIds[0], 1);
    const stalled = start();
    await until("it is begun", () => stalled.begun().length === 1);
    stalled.tell({ standStillMs: SOON_OVER.lastsMs + 2_000 });
    stalled.tell({ end: job });
    const next = start();
    await until("another process has it", () => next.begun().length === 1);
    await until("the first one comes back", () => stalled.ended().length === 1);
    const [{ held, wrote }] = stalled.ended();
    assert.deepEqual({ held, wrote }, { held: false, wrote: false });
    assert.equal(await statusOf(job), "reading");
    assert.equal((await claimOn(collectionIds[0], job))?.term, 2, "the claim is the other's, and stays");
    next.tell({ end: job });
    await until("it is done", () => next.ended().length === 1);
    assert.equal(next.ended()[0].wrote, true);
    assert.deepEqual(stalled.begun(), [job]);
  });

  it("hands back what a stopping process has in hand, and only that", async () => {
    const { collectionIds, start } = await setUp([0, 1], { slots: { any: 1 }, lane: { any: 1 } });
    const [ofA] = await waitingJobs(collectionIds[0], 1);
    const stopping = start();
    await until("it has a job", () => stopping.begun().length === 1);
    const [ofB] = await waitingJobs(collectionIds[1], 1);
    const other = start();
    await until("the other has one too", () => other.begun().length === 1);

    stopping.signal("SIGTERM");
    await stopping.exited();
    assert.ok(stopping.has("stopped"));
    assert.equal(await statusOf(ofA), "waiting");
    assert.equal(await claimOn(collectionIds[0], ofA), null, "a stop is not counted against the job");
    assert.equal(await statusOf(ofB), "reading");
    other.tell({ end: ofB });
    await until("the other takes it", () => other.begun().length === 2);
    assert.deepEqual(other.begun(), [ofB, ofA]);
    assert.equal((await claimOn(collectionIds[0], ofA))?.term, 1);
  });

  it("gives up a job that has stopped three processes", async () => {
    const { collectionIds, start } = await setUp([0], { slots: { any: 1 }, lane: { any: 1 } }, SOON_OVER);
    const [deadly, next] = await waitingJobs(collectionIds[0], 2);
    for (let n = 1; n <= 3; n += 1) {
      const worker = start();
      await until(`it is begun for the ${n}. time`, () => worker.begun().length === 1);
      assert.deepEqual(worker.begun(), [deadly], "the next one does not overtake it");
      await worker.end();
    }
    const worker = start();
    await until("the next job begins", () => worker.begun().length === 1);
    assert.deepEqual(worker.begun(), [next]);
    const row = await prisma.aiPhotoRead.findUniqueOrThrow({ where: { id: deadly } });
    assert.deepEqual([row.status, row.attempts], ["failed", 3]);
    assert.ok(row.message && row.finishedAt);
    assert.equal(await claimOn(collectionIds[0], deadly), null);
  });

  it("puts back at its start what a version that claims nothing left running, and nobody's job in hand", async () => {
    const { collectionIds, start } = await setUp([0, 1], { slots: { any: 1 } });
    const [inHand] = await waitingJobs(collectionIds[0], 1);
    const first = start();
    await until("a job is in hand", () => first.begun().length === 1);
    const [left] = await waitingJobs(collectionIds[1], 1, { startedAt: new Date() });
    await wait(300);
    assert.equal(await statusOf(left), "reading");
    const second = start();
    await until("the one left behind is begun", () => second.begun().length === 1);
    assert.deepEqual([first.begun(), second.begun()], [[inHand], [left]]);
    assert.equal(await statusOf(inHand), "reading");
  });

  it("leaves the jobs of a closed collection, in hand or waiting, until it is restored (#3485)", async () => {
    const { collectionIds, start } = await setUp([0, 1], { slots: { any: 1 }, lane: { any: 1 } }, SOON_OVER);
    const mark = (archivedAt: Date | null) => prisma.collection.update({ where: { id: collectionIds[0] }, data: { archivedAt } });
    const [inHand, waiting] = await waitingJobs(collectionIds[0], 2);
    const worker = start();
    await until("a job is in hand", () => worker.begun().length === 1);
    await mark(new Date());
    worker.tell({ end: inHand });
    const [ofB] = await waitingJobs(collectionIds[1], 1);
    await until("the next is the other collection's", () => worker.begun().length === 2);
    worker.tell({ end: ofB });
    await until("the one that was in hand waits again", async () => (await statusOf(inHand)) === "waiting");
    await wait(400);
    assert.deepEqual(worker.begun(), [inHand, ofB]);
    assert.deepEqual([await statusOf(ofB), await statusOf(waiting)], ["done", "waiting"]);

    await mark(null);
    await until("they go on, in their order", () => worker.begun().length === 3);
    worker.tell({ end: inHand });
    await until("and the next", () => worker.begun().length === 4);
    worker.tell({ end: waiting });
    assert.deepEqual(worker.begun(), [inHand, ofB, inHand, waiting]);
    await until("both are done", async () => (await statusOf(inHand)) === "done" && (await statusOf(waiting)) === "done");
  });

  it("passes over a job whose row somebody else has locked", async () => {
    const { collectionIds, start } = await setUp([0, 1], { slots: { any: 1 } });
    const [locked] = await waitingJobs(collectionIds[0], 1);
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE "ai_photo_read" SET "hint" = 'being changed' WHERE "id" = ${locked}`;
      const worker = start();
      const [free] = await waitingJobs(collectionIds[1], 1);
      await until("the other job begins", () => worker.begun().length === 1);
      assert.deepEqual(worker.begun(), [free]);
      worker.tell({ end: free });
    }, { timeout: 30_000 });
    await until("then it is taken as well", () => processes[0].begun().includes(locked));
  });
});
