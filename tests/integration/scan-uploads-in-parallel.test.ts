import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-scans-parallel-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;
process.env.STAMPORAMA_STORAGE_BACKEND = "filesystem";

import { prisma } from "../../src/lib/db";
import type { LeaseTimes } from "../../src/lib/platform/lease-keeper";
import { finalizeScanUpload, openScanUpload, receiveScanChunk, retryScanUpload } from "../../src/lib/scan-uploads";
import { until, wait } from "./fixtures/background-workers";
import { QueueProcess, SOON_OVER } from "./fixtures/shared-queue-workers";

// Card scans prepared by several processes (#3535; ADR-0097 decision 3): two people's at the same time, one
// collection's one after another in the order they were added, whatever becomes of a process.

const stamp = `${Date.now()}-${process.pid}`;
const people = ["a", "b"].map((who) => `test-user-scans-parallel-${who}-${stamp}`);

interface Order {
  owner: string;
  collectionId: string;
  purchaseId: string;
}

describe("card scans prepared by several processes (#3535)", () => {
  let processes: QueueProcess[] = [];
  let letGo = () => {};

  before(async () => {
    for (const id of people) {
      await prisma.user.create({
        data: { id, name: id, email: `${id}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
      });
    }
  });

  afterEach(async () => {
    letGo();
    await Promise.all(processes.map((p) => p.end()));
    processes = [];
  });

  after(async () => {
    await prisma.lease.deleteMany({ where: { name: { contains: stamp } } });
    const collections = await prisma.collection.findMany({ where: { ownerId: { in: people } }, select: { id: true } });
    for (const { id } of collections) await prisma.lease.deleteMany({ where: { name: { startsWith: "job/", contains: `/${id}/` } } });
    await prisma.purchase.deleteMany({ where: { collection: { ownerId: { in: people } } } });
    await prisma.collection.deleteMany({ where: { ownerId: { in: people } } });
    await prisma.user.deleteMany({ where: { id: { in: people } } });
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  /** An order of each of the two, and processes that prepare the scans of both. */
  async function setUp(what: string, times?: LeaseTimes) {
    const orders: Order[] = [];
    for (const owner of people) {
      const { id: collectionId } = await prisma.collection.create({
        data: { slug: `${what}-${owner}`, name: what, baseCurrency: "EUR", ownerId: owner },
      });
      const { id: purchaseId } = await prisma.purchase.create({
        data: { collectionId, purchaseNo: 1, purchasedAt: new Date("2026-08-01"), currency: "EUR" },
      });
      orders.push({ owner, collectionId, purchaseId });
    }
    const options = { lease: `test-scans-${what}-${stamp}`, collectionIds: orders.map((o) => o.collectionId), scans: true as const };
    return {
      orders,
      start(): QueueProcess {
        const started = new QueueProcess(options, times);
        processes.push(started);
        return started;
      },
    };
  }

  /** A card with a pattern of its own, so none looks like another. */
  async function card(seed: number): Promise<Buffer> {
    const cells = Buffer.from(Array.from({ length: 12 * 9 }, (_, i) => ((i + 1) * (seed + 3) * 7919) % 251));
    return sharp(cells, { raw: { width: 12, height: 9, channels: 1 } }).resize(480, 360, { kernel: "nearest" }).png().toBuffer();
  }

  /** Send a scan whole, and leave it there. */
  async function send({ owner, collectionId, purchaseId }: Order, bytes: Buffer): Promise<string> {
    const opened = await openScanUpload(owner, { collectionId, purchaseId }, { mime: "image/png", side: "front", totalBytes: bytes.byteLength });
    for (let i = 0; i < opened.chunks; i += 1) {
      await receiveScanChunk(owner, collectionId, opened.id, i, bytes.subarray(i * opened.chunkBytes, (i + 1) * opened.chunkBytes));
    }
    return opened.id;
  }

  const queue = ({ owner, collectionId }: Order, id: string) => finalizeScanUpload(owner, collectionId, id);

  /** Add a scan: sent, and in the queue. */
  async function add(order: Order, bytes: Buffer): Promise<string> {
    const id = await send(order, bytes);
    await queue(order, id);
    return id;
  }

  /** Nothing becomes a card of these orders until `letGo` is called: a preparation gets as far as writing
   * its sheet down, and waits there. Nor is an upload opened, so the scans are sent before. */
  async function holdCardsOf(orders: readonly Order[]): Promise<void> {
    const ids = orders.map((o) => o.purchaseId);
    const kept = new Promise<void>((resolve) => (letGo = resolve));
    await new Promise<void>((locked) => {
      void prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "purchase" WHERE "id" = ANY(${ids}) FOR UPDATE`;
          locked();
          await kept;
        },
        { timeout: 60_000 }
      );
    });
  }

  const upload = (id: string) => prisma.scanUpload.findUniqueOrThrow({ where: { id }, include: { sheet: { select: { batchNo: true } } } });
  const statuses = async (ids: readonly string[]) => Promise.all(ids.map(async (id) => (await upload(id)).status));
  const reach = (ids: readonly string[], expected: string[]) =>
    until(`the scans are ${expected.join(", ")}`, async () => (await statuses(ids)).join() === expected.join(), 30_000);
  const sheets = ({ purchaseId }: Order) => prisma.scanSheet.count({ where: { purchaseId } });

  it("prepares two people's at the same time, and leaves the second of one of them waiting", async () => {
    const { orders, start } = await setUp("both");
    const [ofA, ofB] = orders;
    const forty = [await add(ofA, await card(1)), await add(ofA, await card(2))];
    const one = await send(ofB, await card(3));
    await holdCardsOf(orders);
    start();
    start();
    await reach(forty, ["preparing", "queued"]);
    await queue(ofB, one);
    await reach([...forty, one], ["preparing", "queued", "preparing"]);
    const claims = await prisma.lease.findMany({ where: { name: { in: [`job/scan-upload-worker/${ofA.collectionId}/${forty[0]}`, `job/scan-upload-worker/${ofB.collectionId}/${one}`] } } });
    const holders = claims.map(({ holder }) => holder.split("/")[0]);
    assert.equal(new Set(holders).size, 2, "each in a process of its own");
    await wait(500);
    assert.deepEqual(await statuses(forty), ["preparing", "queued"], "the lane is one wide");

    letGo();
    await reach([...forty, one], ["done", "done", "done"]);
  });

  it("numbers a collection's cards in the order they were added", async () => {
    const { orders, start } = await setUp("order");
    const ids: string[] = [];
    for (let i = 0; i < 6; i += 1) ids.push(await add(orders[0], await card(10 + i)));
    for (let i = 0; i < 3; i += 1) start();
    await reach(ids, Array(6).fill("done"));
    assert.deepEqual((await Promise.all(ids.map(upload))).map((u) => u.sheet?.batchNo), [1, 2, 3, 4, 5, 6]);
  });

  it("holds the second copy of a scan added twice at once", async () => {
    const { orders, start } = await setUp("twice");
    start();
    start();
    const same = await card(20);
    const ids = [await add(orders[0], same), await add(orders[0], same)];
    await reach(ids, ["done", "duplicate"]);
    assert.equal(await sheets(orders[0]), 1);
  });

  it("makes one card of a scan whose process was killed, before the scan added after it", async () => {
    const { orders, start } = await setUp("killed", SOON_OVER);
    const ids = [await add(orders[0], await card(30)), await add(orders[0], await card(31))];
    await holdCardsOf([orders[0]]);
    const killed = start();
    await reach(ids, ["preparing", "queued"]);
    // On its way to the sheet, which it cannot write.
    await wait(500);
    start();
    await killed.end();
    letGo();
    await reach(ids, ["done", "done"]);
    assert.deepEqual((await Promise.all(ids.map(upload))).map((u) => u.sheet?.batchNo), [1, 2]);
    assert.equal(await sheets(orders[0]), 2);
  });

  it("gives up a scan that stopped three processes, says why, and takes it again on request", async () => {
    const { orders, start } = await setUp("deadly", SOON_OVER);
    const [order] = orders;
    const ids = [await add(order, await card(40)), await add(order, await card(41))];
    await holdCardsOf([order]);
    for (let n = 1; n <= 3; n += 1) {
      const worker = start();
      const claim = { name: `job/scan-upload-worker/${order.collectionId}/${ids[0]}`, term: n, endsAt: { gt: new Date() } };
      await until(`it is taken for the ${n}. time`, async () => (await prisma.lease.count({ where: claim })) === 1);
      await worker.end();
    }
    start();
    await reach(ids, ["failed", "preparing"]);
    assert.match((await upload(ids[0])).error ?? "", /stopped the app more than once/);
    letGo();
    await reach(ids, ["failed", "done"]);
    await retryScanUpload(order.owner, order.collectionId, ids[0]);
    await reach(ids, ["done", "done"]);
    assert.equal(await sheets(order), 2);
  });
});
