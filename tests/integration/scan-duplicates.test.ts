import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "../../src/lib/db";
import {
  commitCut,
  DuplicateScanError,
  listScans,
  turnTileSide,
  uploadSheet,
  type UploadedSheet,
} from "../../src/lib/scan-sheets";
import {
  abortScanUpload,
  failScanUpload,
  finalizeScanUpload,
  openScanUpload,
  prepareScanUpload,
  receiveScanChunk,
  uploadDuplicateAnyway,
} from "../../src/lib/scan-uploads";
import { getActionItems } from "../../src/lib/action-items";
import { backfillScanHashes } from "../../src/lib/scan-hash-backfill";
import type { Box } from "../../src/lib/scan-boxes";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-scan-duplicates-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;
process.env.STAMPORAMA_UPLOAD_CHUNK_KB = "64";

/**
 * Perceptual hashes on card scans (#3273):
 *
 *   - a front scan that looks like one already uploaded to the collection is **held**, naming where
 *     that one went, and *Upload anyway* prepares it after all — never refused;
 *   - a different card, and a back, are not held;
 *   - near-identical tiles on one card are named as *looks like tile N*, only between tiles still to
 *     be identified, and a turned front is hashed again;
 *   - the boot backfill fills the hashes of rows from before the change.
 */
describe("duplicate scans and lookalike tiles (#3273)", () => {
  let userId: string;
  let collectionId: string;
  let nextPurchaseNo = 1;

  before(async () => {
    const ts = Date.now();
    userId = `test-user-dhash-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User dhash-${ts}`,
        email: `test-dhash-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const col = await prisma.collection.create({
      data: { slug: `col-dhash-${ts}`, name: `Collection dhash-${ts}`, baseCurrency: "EUR", ownerId: userId },
    });
    collectionId = col.id;
  });

  after(async () => {
    await prisma.scanUpload.deleteMany({ where: { collectionId } });
    await prisma.purchase.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { id: collectionId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  async function newOrder(): Promise<string> {
    const purchase = await prisma.purchase.create({
      data: {
        collectionId,
        purchaseNo: nextPurchaseNo++,
        purchasedAt: new Date("2026-08-01"),
        currency: "EUR",
        lots: { create: { price: 100 } },
      },
    });
    return purchase.id;
  }

  /** A card drawn from a seed: blocks of light and dark with a little noise, so two seeds are two
   * different cards to a 9×8 hash, and the file is large enough to arrive in several parts. */
  async function card(seed: number, width = 900, height = 600): Promise<Buffer> {
    const raw = Buffer.alloc(width * height * 3);
    let s = seed;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        s = (s * 1103515245 + 12345) & 0x7fffffff;
        const cell = Math.imul(Math.floor(x / 100), 73856093) ^ Math.imul(Math.floor(y / 75), 19349663);
        const block = (((cell ^ Math.imul(seed, 83492791)) >>> 0) % 5) * 50;
        const v = Math.min(255, block + ((s >> 16) & 0x1f));
        const i = (y * width + x) * 3;
        raw[i] = v;
        raw[i + 1] = (v * 3) % 256;
        raw[i + 2] = 255 - v;
      }
    }
    return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
  }

  /** Send a scan's parts and finalize it, as the client does. */
  async function send(purchaseId: string, bytes: Buffer, side: "front" | "back" = "front", batchNo?: number) {
    const opened = await openScanUpload(userId, { collectionId, purchaseId }, {
      mime: "image/png",
      side,
      batchNo,
      totalBytes: bytes.byteLength,
    });
    for (let i = 0; i < opened.chunks; i++) {
      const start = i * opened.chunkBytes;
      await receiveScanChunk(
        userId,
        collectionId,
        opened.id,
        i,
        bytes.subarray(start, Math.min(start + opened.chunkBytes, bytes.byteLength))
      );
    }
    await finalizeScanUpload(userId, collectionId, opened.id);
    await claim(opened.id);
    return opened.id;
  }

  /**
   * Take this file's own scan out of the queue at once. The queue is the instance's, and other files
   * stand in for the worker with `claimNextScanUpload` against the same database at the same time;
   * a scan of this file left `queued` could be handed to one of them, and theirs to this one.
   */
  async function claim(uploadId: string): Promise<void> {
    const { count } = await prisma.scanUpload.updateMany({
      where: { id: uploadId, status: "queued" },
      data: { status: "preparing" },
    });
    assert.equal(count, 1, "the scan was waiting in the queue");
  }

  /** What the worker does with a claimed scan: prepare it, recording a failure as it would. */
  async function prepareNext(uploadId: string): Promise<UploadedSheet> {
    try {
      return await prepareScanUpload({ id: uploadId, collectionId });
    } catch (err) {
      if (!(err instanceof DuplicateScanError)) await failScanUpload({ id: uploadId, collectionId }, err);
      throw err;
    }
  }

  it("holds a front scan uploaded a second time, names the first, and uploads it anyway", async () => {
    const first = await newOrder();
    const second = await newOrder();
    const bytes = await card(11);

    const original = await prepareNext(await send(first, bytes));
    const originalRow = await prisma.scanSheet.findUniqueOrThrow({ where: { id: original.id } });
    assert.notEqual(originalRow.dhash, null, "a new scan is hashed");

    const again = await send(second, bytes);
    await assert.rejects(() => prepareNext(again), DuplicateScanError);
    const held = await prisma.scanUpload.findUniqueOrThrow({ where: { id: again } });
    assert.equal(held.status, "duplicate");
    assert.equal(held.duplicateOfSheetId, original.id);
    assert.equal(await prisma.scanSheet.count({ where: { purchaseId: second } }), 0, "no card yet");

    // The card on the order names where the first went; the bell says it too.
    const scans = await listScans(userId, { collectionId, purchaseId: second });
    const shown = scans.uploads.find((u) => u.id === again);
    assert.equal(shown?.status, "duplicate");
    assert.equal(shown?.duplicateOf?.purchaseId, first);
    assert.equal(shown?.duplicateOf?.batchNo, original.batchNo);
    assert.equal(shown?.duplicateOf?.sameOrder, false);
    assert.match(shown?.duplicateOf?.documentRef ?? "", /#\d+/);
    const items = await getActionItems(userId, collectionId);
    assert.ok(
      items.groups.find((g) => g.id === "scan-duplicate-held")?.items.some((i) => i.key === again),
      "the notification centre reports the held scan"
    );

    // Upload anyway: prepared from the parts kept, and not compared again.
    const queued = await uploadDuplicateAnyway(userId, collectionId, again);
    assert.equal(queued.status, "queued");
    await claim(again);
    const sheet = await prepareNext(again);
    assert.equal(sheet.side, "front");
    const done = await prisma.scanUpload.findUniqueOrThrow({ where: { id: again } });
    assert.equal(done.status, "done");
    assert.equal(done.duplicateOfSheetId, null);
    assert.equal(await prisma.scanSheet.count({ where: { purchaseId: second } }), 1);

    // Only a held scan is uploaded anyway.
    await assert.rejects(() => uploadDuplicateAnyway(userId, collectionId, again));
  });

  it("holds a repeat on the same order too, and lets it be discarded", async () => {
    const order = await newOrder();
    const bytes = await card(23);
    await prepareNext(await send(order, bytes));
    const again = await send(order, bytes);
    await assert.rejects(() => prepareNext(again), DuplicateScanError);

    const shown = (await listScans(userId, { collectionId, purchaseId: order })).uploads.find((u) => u.id === again);
    assert.equal(shown?.duplicateOf?.sameOrder, true);

    await abortScanUpload(userId, collectionId, again);
    assert.equal(await prisma.scanUpload.count({ where: { id: again } }), 0);
  });

  it("does not hold a different card, nor a back", async () => {
    const order = await newOrder();
    const front = await prepareNext(await send(order, await card(37)));
    const other = await prepareNext(await send(order, await card(41)));
    assert.notEqual(other.id, front.id);
    // A back that is the very same picture as a front joins its card: backs are not compared.
    const back = await prepareNext(await send(order, await card(41), "back", other.batchNo));
    assert.equal(back.side, "back");
  });

  // ── Tiles ──────────────────────────────────────────────────────────────────────────────────

  /** A stamp-like picture from a seed — what is pasted onto the card, twice for a pair of twins. */
  async function stamp(seed: number): Promise<Buffer> {
    const w = 240;
    const h = 300;
    const raw = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = ((Math.floor(x / 30) * (seed + 3) + Math.floor(y / 38) * (seed * 2 + 5)) % 7) * 36;
        const i = (y * w + x) * 3;
        raw[i] = v;
        raw[i + 1] = 255 - v;
        raw[i + 2] = (v * 5) % 256;
      }
    }
    return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
  }

  const BOXES: Box[] = [
    { x: 100, y: 100, w: 240, h: 300 },
    { x: 500, y: 100, w: 240, h: 300 },
    { x: 900, y: 100, w: 240, h: 300 },
  ];

  async function cardWithTwins(): Promise<Buffer> {
    const twin = await stamp(1);
    const other = await stamp(4);
    return sharp({ create: { width: 1300, height: 500, channels: 3, background: { r: 0, g: 0, b: 0 } } })
      .composite([
        { input: twin, left: BOXES[0].x, top: BOXES[0].y },
        { input: other, left: BOXES[1].x, top: BOXES[1].y },
        { input: twin, left: BOXES[2].x, top: BOXES[2].y },
      ])
      .png()
      .toBuffer();
  }

  it("names near-identical tiles of one card, both ways, and hashes a turned front again", async () => {
    const order = await newOrder();
    const sheet = await uploadSheet(userId, { collectionId, purchaseId: order }, {
      source: await cardWithTwins(),
      mime: "image/png",
      side: "front",
    });
    await commitCut(userId, collectionId, sheet.id, BOXES);

    const tilesOf = async () =>
      (await listScans(userId, { collectionId, purchaseId: order })).batches[0].tiles.sort((a, b) => a.position - b.position);
    let tiles = await tilesOf();
    assert.deepEqual(tiles[0].looksLike, [2]);
    assert.deepEqual(tiles[2].looksLike, [0]);
    assert.deepEqual(tiles[1].looksLike, [], "the different stamp looks like nothing");

    // A turned front is a different picture: hashed again, and no longer a twin of the upright one.
    const before = (await prisma.scanTile.findUniqueOrThrow({ where: { id: tiles[2].id } })).frontDhash;
    await turnTileSide(userId, collectionId, tiles[2].id, "front", 180);
    const after = (await prisma.scanTile.findUniqueOrThrow({ where: { id: tiles[2].id } })).frontDhash;
    assert.notEqual(after, before);
    tiles = await tilesOf();
    assert.deepEqual(tiles[0].looksLike, []);
    await turnTileSide(userId, collectionId, tiles[2].id, "front", 0);
    tiles = await tilesOf();
    assert.deepEqual(tiles[0].looksLike, [2]);

    // Only tiles still to be identified carry the hint: a discarded twin names nothing and is named
    // by nothing.
    await prisma.scanTile.update({ where: { id: tiles[2].id }, data: { state: "discarded" } });
    tiles = await tilesOf();
    assert.deepEqual(tiles[0].looksLike, []);
    assert.deepEqual(tiles[2].looksLike, []);
  });

  it("backfills the hashes of scans and tiles from before the change", async () => {
    const order = await newOrder();
    const sheet = await uploadSheet(userId, { collectionId, purchaseId: order }, {
      source: await cardWithTwins(),
      mime: "image/png",
      side: "front",
    });
    await commitCut(userId, collectionId, sheet.id, BOXES);
    const sheetHash = (await prisma.scanSheet.findUniqueOrThrow({ where: { id: sheet.id } })).dhash;
    const tileHashes = await prisma.scanTile.findMany({
      where: { frontSheetId: sheet.id },
      orderBy: { position: "asc" },
      select: { id: true, frontDhash: true },
    });

    // As a row from before #3273 reads.
    await prisma.scanSheet.update({ where: { id: sheet.id }, data: { dhash: null } });
    await prisma.scanTile.updateMany({ where: { frontSheetId: sheet.id }, data: { frontDhash: null } });

    const report = await backfillScanHashes();
    assert.ok(report.sheets >= 1);
    assert.ok(report.tiles >= tileHashes.length);
    assert.equal(
      (await prisma.scanSheet.findUniqueOrThrow({ where: { id: sheet.id } })).dhash,
      sheetHash,
      "the backfill hashes a scan as its upload does"
    );
    const refilled = await prisma.scanTile.findMany({
      where: { frontSheetId: sheet.id },
      orderBy: { position: "asc" },
      select: { id: true, frontDhash: true },
    });
    assert.deepEqual(refilled, tileHashes, "and a tile as its cut does");

    // Nothing left to do on the next boot for these rows.
    await backfillScanHashes();
    assert.deepEqual(
      await prisma.scanTile.findMany({
        where: { frontSheetId: sheet.id },
        orderBy: { position: "asc" },
        select: { id: true, frontDhash: true },
      }),
      tileHashes
    );
  });
});
