import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-job-classes-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;
process.env.STAMPORAMA_STORAGE_BACKEND = "filesystem";

import { PRIORITY_OF, type JobClass } from "../../src/lib/platform/job-classes";
import { prisma } from "./owner-db";
import { aiUser, removeAiUser, waitingTiles } from "./fixtures/ai-collection";
import { until, wait } from "./fixtures/background-workers";
import type { SharedQueueProcessOptions } from "./fixtures/shared-queue-process";
import { QueueProcess } from "./fixtures/shared-queue-workers";

// Which job a process takes when its queue holds several classes (#3623; ADR-0100), with the queue of the
// tiles the AI reads, whose rows have had a class longest, and reads that do nothing. The order itself, and
// for how long a class can be held back, is `turns.test.ts`'s; which class a job gets is told where it is
// queued.

const stamp = `${Date.now()}-${process.pid}`;
const user = `test-user-job-classes-${stamp}`;
const QUEUE = "ai-suggestion-worker";

describe("jobs of several classes in one queue (#3623)", () => {
  let collectionId: string;
  let tiles: string[];
  let processes: QueueProcess[] = [];

  before(async () => {
    await aiUser(user);
    const data = { slug: `classes-${stamp}`, name: "Classes", baseCurrency: "EUR", ownerId: user };
    collectionId = (await prisma.collection.create({ data })).id;
    tiles = await waitingTiles(user, collectionId, 7);
  });

  beforeEach(() => prisma.scanTileSuggestion.deleteMany({ where: { collectionId } }));

  afterEach(async () => {
    await Promise.all(processes.map((p) => p.end()));
    processes = [];
    await prisma.lease.deleteMany({ where: { name: { startsWith: `job/${QUEUE}/${collectionId}/` } } });
  });

  after(async () => {
    await prisma.lease.deleteMany({ where: { name: { contains: stamp } } });
    await removeAiUser(user);
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  /** Queue the next tiles, one per entry, each since so many minutes ago. */
  async function queue(rows: readonly [JobClass, number][], from = 0): Promise<string[]> {
    const ids = tiles.slice(from, from + rows.length);
    await prisma.scanTileSuggestion.createMany({
      data: rows.map(([jobClass, minutes], i) => ({
        tileId: ids[i],
        collectionId,
        priority: PRIORITY_OF[jobClass],
        queuedAt: new Date(Date.now() - minutes * 60_000 + i),
      })),
    });
    return ids;
  }

  function start(jobs: NonNullable<SharedQueueProcessOptions["tiles"]>): QueueProcess {
    const started = new QueueProcess({ lease: `test-classes-${stamp}`, collectionIds: [collectionId], tiles: jobs });
    processes.push(started);
    return started;
  }

  const ONE = { slots: { any: 1 }, lane: { any: 1 }, takesMs: 20 };

  it("takes the higher class first, and the oldest within a class", async () => {
    const [late, card, cut, first, second] = await queue([
      ["housekeeping", 4],
      ["soon", 1],
      ["background", 4],
      ["interactive", 2],
      ["interactive", 1],
    ]);
    const worker = start(ONE);
    await until("all are done", () => worker.ended().length === 5);
    assert.deepEqual(worker.begun(), [first, second, card, cut, late]);
  });

  it("takes one that has waited too long in between, and never two of them in a row", async () => {
    const [cut, card, nextCard, ...asked] = await queue([
      ["background", 31],
      ["soon", 7],
      ["soon", 6],
      ["interactive", 1],
      ["interactive", 1],
      ["interactive", 1],
      ["interactive", 1],
    ]);
    const worker = start(ONE);
    await until("all are done", () => worker.ended().length === 7);
    assert.deepEqual(worker.begun(), [card, asked[0], cut, asked[1], nextCard, asked[2], asked[3]]);
  });

  it("goes on with what has been raised while it waited", async () => {
    const [running, first, last] = await queue([["soon", 3], ["soon", 2], ["soon", 1]]);
    const worker = start({ slots: { any: 1 }, lane: { any: 1 } });
    await until("one is in hand", () => worker.begun().length === 1);
    await prisma.scanTileSuggestion.update({ where: { tileId: last }, data: { priority: PRIORITY_OF.interactive } });
    worker.tell({ end: running });
    await until("the next is in hand", () => worker.begun().length === 2);
    worker.tell({ end: last });
    await until("the last is in hand", () => worker.begun().length === 3);
    assert.deepEqual(worker.begun(), [running, last, first]);
  });

  it("gives one that has waited too long the kept place, while others fill the rest, and only one", async () => {
    const places = { any: 2, interactive: 1 };
    const asked = await queue([["interactive", 1], ["interactive", 1]]);
    const worker = start({ slots: places, lane: places });
    await until("the two that were asked for are in hand", () => worker.begun().length === 2);
    const [young] = await queue([["soon", 1]], 2);
    await wait(300);
    assert.equal(worker.begun().length, 2, "the last place is kept from what can wait");
    const [old] = await queue([["soon", 40]], 3);
    await until("the old one has it", () => worker.begun().includes(old));

    // Both of the others end, and the young one has a place. Then the third is the next press's, however old
    // what else waits is.
    for (const job of asked) worker.tell({ end: job });
    await until("the young one is in hand", () => worker.begun().includes(young));
    const [older] = await queue([["soon", 60]], 4);
    await wait(300);
    assert.ok(!worker.begun().includes(older));
    const [press] = await queue([["interactive", 0]], 5);
    await until("the press has it at once", () => worker.begun().includes(press));

    const claims = await prisma.lease.findMany({ where: { name: { startsWith: `job/${QUEUE}/${collectionId}/` } } });
    const said = claims.map(({ name, holder }) => [name.split("/").pop(), holder.split("/").pop()]);
    assert.deepEqual(new Map(said as [string, string][]), new Map([[old, "soon"], [young, "soon"], [press, "interactive"]]));
  });

  it("keeps its class when it is put back", async () => {
    const [job] = await queue([["soon", 1]]);
    const worker = start({ slots: { any: 1 }, lane: { any: 1 } });
    await until("it is in hand", () => worker.begun().length === 1);
    worker.signal("SIGTERM");
    await worker.exited();
    const row = await prisma.scanTileSuggestion.findUniqueOrThrow({ where: { tileId: job } });
    assert.deepEqual([row.status, row.priority], ["queued", PRIORITY_OF.soon]);
  });
});
