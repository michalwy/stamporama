import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Client } from "pg";
import { prisma } from "./owner-db";
import type { LeaseTimes } from "../../src/lib/platform/lease-keeper";
import { databaseWakeups } from "../../src/lib/platform/wakeups";
import type { BackgroundProcessOptions } from "./fixtures/background-process";
import { cuttableDatabase, until, wait, Worker } from "./fixtures/background-workers";

// Work queued in one process starts in another (#3454; ADR-0094 decision 7), with real processes on one
// database: some that work the queue and one that does not, a mail queue they share, and one more
// connection that hears what they send. When a wake is sent, and that it is never passed on, is
// the unit suite's (`background-jobs.test.ts`).

const stamp = `${Date.now()}-${process.pid}`;
const TIMES: LeaseTimes = { lastsMs: 10_000, renewEveryMs: 3_000, askEveryMs: 200, stopBeforeEndMs: 2_000 };
/** Longer than a test may take, so what is sent was not found by the poll. */
const NEVER_MS = 600_000;
/** Far less than the poll, and more than a busy machine needs for the first message a process sends, which
 * a wake itself, a matter of milliseconds, has no part in (#3589). */
const SOON_MS = 10_000;

describe("work queued in another process (#3454)", { concurrency: 3 }, () => {
  const userId = `test-user-wake-${stamp}`;
  const workers: Worker[] = [];
  const listeners: Client[] = [];

  before(async () => {
    const at = new Date();
    await prisma.user.create({
      data: { id: userId, name: userId, email: `${userId}@example.com`, emailVerified: true, createdAt: at, updatedAt: at },
    });
  });

  after(async () => {
    await Promise.all(workers.map((worker) => worker.end()));
    await Promise.all(listeners.map((client) => client.end()));
    await prisma.lease.deleteMany({ where: { name: { contains: stamp } } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  /** A mail queue with its own lease and channel, processes to work it, and all that is sent there. */
  async function setUp(what: string, options: Partial<BackgroundProcessOptions> = {}, listenUrl?: string) {
    const { id: collectionId } = await prisma.collection.create({
      data: { slug: `wake-${what}-${stamp}`, name: what, baseCurrency: "EUR", ownerId: userId },
    });
    const lease = `test-wake-${what}-${stamp}`;
    const channel = `test_${what}_${stamp}`;
    const heard: string[] = [];
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    client.on("notification", ({ payload }) => heard.push(payload ?? ""));
    await client.connect();
    await client.query(`LISTEN ${client.escapeIdentifier(channel)}`);
    listeners.push(client);

    const start = (backgroundJobs: "on" | "off" = "on") => {
      const wakeups = { channel, url: listenUrl };
      const worker = new Worker(
        { lease, times: TIMES, collectionId, sendMs: 0, pollEveryMs: NEVER_MS, wakeups, ...options },
        { backgroundJobs }
      );
      workers.push(worker);
      return worker;
    };
    /** The connections processes listen on, as the database sees them. */
    const ears = async () => {
      const rows = await prisma.$queryRaw<{ pid: number }[]>`
        SELECT pid FROM pg_stat_activity
        WHERE application_name = 'stamporama queue' AND query = ${`LISTEN "${channel}"`} AND state = 'idle'`;
      return rows.map((row) => row.pid);
    };
    const listening = async () => (await ears())[0] ?? null;
    return {
      heard,
      start,
      ears,
      listening,
      async startWorking(): Promise<Worker> {
        const worker = start();
        await until("the process works", () => worker.has("worked"));
        await until("and listens", async () => (await listening()) !== null);
        return worker;
      },
    };
  }

  const sent = (by: Worker, count: number) => () => by.events.filter((e) => e.event === "attempted").length === count;

  it("starts at once in a process that works, queued by one with it off", async () => {
    const setup = await setUp("woken");
    const working = [await setup.startWorking(), setup.start()];
    await until("each process with work on listens", async () => (await setup.ears()).length === 2);
    const serving = setup.start("off");
    for (const count of [1, 2, 3]) {
      serving.queue();
      await until("the message is queued", () => serving.events.filter((e) => e.event === "queued").length === count);
      const sends = () => working.reduce((sum, one) => sum + one.sends().length, 0);
      await until("and sent by one of those that work", () => sends() === count, SOON_MS);
    }
    assert.deepEqual(serving.sends(), []);
    assert.deepEqual(setup.heard, Array(3).fill("mail-worker"), "which queue, and nothing else");
  });

  it("starts at once in the process it was queued in, if that one works, and the others are told", async () => {
    const line = await cuttableDatabase();
    try {
      const setup = await setUp("own", {}, line.url);
      const working = await setup.startWorking();
      line.cut();
      await until("it hears nothing", async () => (await setup.listening()) === null);
      for (const count of [1, 2, 3]) {
        working.queue();
        await until("the message is sent", sent(working, count), SOON_MS);
      }
      await until("the others are told", () => setup.heard.length === 3);
    } finally {
      line.close();
    }
  });

  it("is found by the poll while the listening connection is cut", async () => {
    const line = await cuttableDatabase();
    try {
      const setup = await setUp("polled", { pollEveryMs: 1_000 }, line.url);
      const working = await setup.startWorking();
      line.cut();
      await until("nobody listens", async () => (await setup.listening()) === null);
      const serving = setup.start("off");
      serving.queue();
      await until("the message is sent", sent(working, 1));
      assert.equal(await setup.listening(), null);
      assert.equal(working.events.filter((e) => e.event === "works").length, 1, "it kept the lease throughout");
    } finally {
      line.close();
    }
  });

  it("is found when the connection is back, and the next notification works", async () => {
    const line = await cuttableDatabase();
    try {
      const setup = await setUp("back", {}, line.url);
      const working = await setup.startWorking();
      line.cut();
      await until("nobody listens", async () => (await setup.listening()) === null);
      const serving = setup.start("off");
      serving.queue();
      await until("the notification goes out", () => setup.heard.length === 1);
      await wait(200);
      assert.deepEqual(working.sends(), [], "and reaches nobody");
      line.mend();
      await until("the message is sent once the process listens again", sent(working, 1));
      serving.queue();
      await until("the next one is queued", () => setup.heard.length === 2);
      await until("and sent at once", sent(working, 2), SOON_MS);
    } finally {
      line.close();
    }
  });

  it("goes on when the database ends the listening connection", async () => {
    const setup = await setUp("ended");
    const working = await setup.startWorking();
    const before = await setup.listening();
    await prisma.$queryRaw`SELECT pg_terminate_backend(${before})`;
    await until("it listens on another", async () => ![null, before].includes(await setup.listening()));
    const serving = setup.start("off");
    serving.queue();
    await until("the message is queued", () => setup.heard.length === 1);
    await until("and sent at once", sent(working, 1), SOON_MS);
  });

  it("goes on when the listening connection dies without a word", async () => {
    const line = await cuttableDatabase();
    const channel = `test_silent_${stamp}`;
    const woken: (string | null)[] = [];
    const wakeups = databaseWakeups({ channel, url: line.url, checkEveryMs: 200, answerWithinMs: 500 });
    const stop = wakeups.listen((queue) => woken.push(queue));
    try {
      await until("it listens", () => woken.length === 1);
      line.freeze();
      await wakeups.send("lost");
      await until("it listens again, and says that it may have missed some", () => woken.length === 2);
      await wakeups.send("heard");
      await until("it hears the next one", () => woken.length === 3);
      assert.deepEqual(woken, [null, null, "heard"]);
    } finally {
      stop();
      line.close();
    }
  });
});
