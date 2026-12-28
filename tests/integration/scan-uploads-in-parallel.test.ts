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

import { prisma } from "./owner-db";
import type { LeaseTimes } from "../../src/lib/platform/lease-keeper";
import {
  abortScanUpload,
  finalizeScanUpload,
  openScanUpload,
  receiveScanChunk,
  retryScanUpload,
  type NewScanUpload,
} from "../../src/lib/scan-uploads";
import { until, wait } from "./fixtures/background-workers";
import { QueueProcess, SOON_OVER } from "./fixtures/shared-queue-workers";

// Card scans prepared by several processes (#3535, #3724; ADR-0097 decision 3): as many at once as there are
// processes, people taking turns, and for each collection as if they had been prepared one after another: the
// cards numbered in the order their files were chosen, a back after its front, a second copy held, whatever becomes of a
// process.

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
  async function send({ owner, collectionId, purchaseId }: Order, bytes: Buffer, as: Partial<NewScanUpload> = {}): Promise<string> {
    const input = { mime: "image/png", side: "front" as const, totalBytes: bytes.byteLength, ...as };
    const opened = await openScanUpload(owner, { collectionId, purchaseId }, input);
    for (let i = 0; i < opened.chunks; i += 1) {
      await receiveScanChunk(owner, collectionId, opened.id, i, bytes.subarray(i * opened.chunkBytes, (i + 1) * opened.chunkBytes));
    }
    return opened.id;
  }

  const queue = ({ owner, collectionId }: Order, id: string) => finalizeScanUpload(owner, collectionId, id);

  /** Add a scan: sent, and in the queue. */
  async function add(order: Order, bytes: Buffer, as?: Partial<NewScanUpload>): Promise<string> {
    const id = await send(order, bytes, as);
    await queue(order, id);
    return id;
  }

  /** Nothing becomes a card of these collections until `letGo` is called: a preparation gets as far as writing
   * its sheet down, and waits there. Nor is an upload opened, so the scans are sent before. */
  async function holdCardsOf(orders: readonly Order[]): Promise<void> {
    const ids = orders.map((o) => o.collectionId);
    const kept = new Promise<void>((resolve) => (letGo = resolve));
    await new Promise<void>((locked) => {
      void prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "collection" WHERE "id" = ANY(${ids}) FOR UPDATE`;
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
  /** The numbers of the cards, as the uploads have them. */
  const numbers = async (ids: readonly string[]) => Promise.all(ids.map(async (id) => (await upload(id)).batchNo));
  const cardNumbers = async (ids: readonly string[]) => Promise.all(ids.map(async (id) => (await upload(id)).sheet?.batchNo));
  const sheets = ({ purchaseId }: Order) => prisma.scanSheet.count({ where: { purchaseId } });

  it("prepares two people's at the same time, and gives the process that is left to whoever has more", async () => {
    const { orders, start } = await setUp("both");
    const [ofA, ofB] = orders;
    const ofBoth = [await add(ofA, await card(1)), await add(ofA, await card(2)), await add(ofA, await card(3)), await add(ofB, await card(4))];
    await holdCardsOf(orders);
    start();
    start();
    await reach(ofBoth, ["preparing", "queued", "queued", "preparing"]);
    const claims = await prisma.lease.findMany({ where: { name: { in: ofBoth.flatMap((id) => orders.map((o) => `job/scan-upload-worker/${o.collectionId}/${id}`)) } } });
    assert.equal(new Set(claims.map(({ holder }) => holder.split("/")[0])).size, 2, "each in a process of its own");
    await wait(500);
    assert.deepEqual(await statuses(ofBoth), ["preparing", "queued", "queued", "preparing"], "a process prepares one at a time");
    start();
    await reach(ofBoth, ["preparing", "preparing", "queued", "preparing"]);

    letGo();
    await reach(ofBoth, Array(4).fill("done"));
  });

  it("gives a collection that is alone every process, and numbers its cards in the order they were added", async () => {
    const { orders, start } = await setUp("alone");
    const ids: string[] = [];
    for (let i = 0; i < 6; i += 1) ids.push(await add(orders[0], await card(10 + i)));
    await holdCardsOf([orders[0]]);
    for (let i = 0; i < 3; i += 1) start();
    await reach(ids, ["preparing", "preparing", "preparing", "queued", "queued", "queued"]);
    assert.deepEqual(await numbers(ids), [1, 2, 3, null, null, null], "a card has its number before it is ready");
    letGo();
    await reach(ids, Array(6).fill("done"));
    assert.deepEqual(await cardNumbers(ids), [1, 2, 3, 4, 5, 6]);
  });

  it("holds the second copy of a scan added twice, also when both are prepared at once", async () => {
    const { orders, start } = await setUp("twice");
    const same = await card(20);
    const ids = [await add(orders[0], same), await add(orders[0], same)];
    await holdCardsOf([orders[0]]);
    start();
    start();
    await reach(ids, ["preparing", "preparing"]);
    const hashed = () => prisma.scanUpload.count({ where: { id: { in: ids }, dhash: { not: null } } });
    await until("one of them is on its way to a card", async () => (await hashed()) === 1);
    await wait(1_000);
    assert.deepEqual([await statuses(ids), await hashed()], [["preparing", "preparing"], 1], "the other waits to see what becomes of it");

    letGo();
    await until("both are settled", async () => (await statuses(ids)).sort().join() === "done,duplicate", 30_000);
    assert.equal(await sheets(orders[0]), 1);
    const both = await Promise.all(ids.map(upload));
    const [made] = both.filter((u) => u.status === "done");
    assert.equal(both.find((u) => u.status === "duplicate")?.duplicateOfSheetId, made.sheetId, "it names the one that became a card");
  });

  it("makes a card of the second copy when the process that prepares the first is killed, and holds the first", async () => {
    const { orders, start } = await setUp("twice-killed", SOON_OVER);
    const same = await card(21);
    const ids = [await add(orders[0], same), await add(orders[0], same)];
    await holdCardsOf([orders[0]]);
    const killed = start();
    await until("the first is on its way to a card", async () => (await upload(ids[0])).dhash !== null);
    start();
    await reach(ids, ["preparing", "preparing"]);
    await killed.end();
    await until("the second is on its way to a card", async () => (await upload(ids[1])).dhash !== null);
    letGo();
    await reach(ids, ["duplicate", "done"]);
    assert.equal(await sheets(orders[0]), 1);
  });

  it("prepares a back once its front is a card, and the scans of one side of a card one after another", async () => {
    const { orders, start } = await setUp("backs");
    const [order] = orders;
    const front = await add(order, await card(50));
    const back = await add(order, await card(51), { side: "back", frontUploadId: front });
    const other = await add(order, await card(52));
    await holdCardsOf([order]);
    start();
    start();
    start();
    await reach([front, back, other], ["preparing", "queued", "preparing"]);
    await wait(500);
    assert.deepEqual(await statuses([front, back, other]), ["preparing", "queued", "preparing"]);
    letGo();
    await reach([front, back, other], ["done", "done", "done"]);
    assert.deepEqual(await cardNumbers([front, back, other]), [1, 1, 2]);

    const [first, last] = [await send(order, await card(53), { side: "back", batchNo: 2 }), await send(order, await card(54), { side: "back", batchNo: 2 })];
    await holdCardsOf([order]);
    await queue(order, first);
    await queue(order, last);
    await reach([first, last], ["preparing", "queued"]);
    await wait(500);
    assert.deepEqual(await statuses([first, last]), ["preparing", "queued"]);
    letGo();
    await reach([last], ["done"]);
    const { sheetId } = await upload(last);
    const backs = await prisma.scanSheet.findMany({ where: { purchaseId: order.purchaseId, batchNo: 2, side: "back" }, select: { id: true } });
    assert.deepEqual(backs, [{ id: sheetId }], "the one added last is the card's");
  });

  it("numbers cards in the order the files were chosen, whichever arrives first", async () => {
    const { orders, start } = await setUp("chosen");
    const [order] = orders;
    const [first, second, dropped, third, later] = [
      await send(order, await card(60)),
      await send(order, await card(61)),
      await send(order, await card(62)),
      await send(order, await card(63)),
      await send(order, await card(64)),
    ];
    await abortScanUpload(order.owner, order.collectionId, dropped);
    start();
    start();
    const before = await upload(second);
    await queue(order, third);
    await reach([third], ["done"]);
    assert.deepEqual((await upload(second)).updatedAt, before.updatedAt, "nothing of it has arrived");
    await queue(order, second);
    await reach([second], ["done"]);
    await queue(order, first);
    await queue(order, later);
    await reach([first, later], ["done", "done"]);
    assert.deepEqual(await cardNumbers([first, second, third, later]), [1, 2, 3, 4]);
  });

  it("makes one card of a scan whose process was killed, with the number it had", async () => {
    const { orders, start } = await setUp("killed", SOON_OVER);
    const ids = [await add(orders[0], await card(30)), await add(orders[0], await card(31))];
    await holdCardsOf([orders[0]]);
    const killed = start();
    await reach(ids, ["preparing", "queued"]);
    // On its way to the sheet, which it cannot write.
    await wait(500);
    start();
    await reach(ids, ["preparing", "preparing"]);
    await killed.end();
    letGo();
    await reach(ids, ["done", "done"]);
    assert.deepEqual(await cardNumbers(ids), [1, 2]);
    assert.equal(await sheets(orders[0]), 2);
  });

  it("gives up a scan that stopped three processes, says why, and takes it again on request", async () => {
    const { orders, start } = await setUp("deadly", SOON_OVER);
    const [order] = orders;
    const ids = [await add(order, await card(40)), await send(order, await card(41))];
    await holdCardsOf([order]);
    for (let n = 1; n <= 3; n += 1) {
      const worker = start();
      const claim = { name: `job/scan-upload-worker/${order.collectionId}/${ids[0]}`, term: n, endsAt: { gt: new Date() } };
      await until(`it is taken for the ${n}. time`, async () => (await prisma.lease.count({ where: claim })) === 1);
      await worker.end();
    }
    await queue(order, ids[1]);
    start();
    await reach(ids, ["failed", "preparing"]);
    assert.match((await upload(ids[0])).error ?? "", /stopped the app more than once/);
    letGo();
    await reach(ids, ["failed", "done"]);
    await retryScanUpload(order.owner, order.collectionId, ids[0]);
    await reach(ids, ["done", "done"]);
    assert.equal(await sheets(order), 2);
    assert.deepEqual(await cardNumbers(ids), [1, 2], "it keeps its number");
  });
});
