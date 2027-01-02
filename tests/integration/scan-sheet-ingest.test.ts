import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buffer } from "node:stream/consumers";
import sharp from "sharp";
import { prisma } from "./owner-db";
import { deleteLot } from "../../src/lib/lots";
import { deletePurchase } from "../../src/lib/purchases";
import { getCollectionPhotoStorageBytes, getPhotoForServing } from "../../src/lib/photos";
import { FULL_MAX_EDGE } from "../../src/lib/photos/process";
import {
  ScanAuthError,
  ScanValidationError,
  commitCut,
  deleteBatch,
  getSheetForServing,
  listScans,
  setBatchKind,
  setBatchLabel,
  pairTilesManually,
  unpairTileBack,
  pickBox,
  proposeCut,
  recutBatch,
  renderSheetRegion,
  turnTileSide,
  uploadSheet,
} from "../../src/lib/scan-sheets";
import type { Box } from "../../src/lib/scan-boxes";
import { getStorage, sheetVariantKey, variantKey } from "../../src/lib/storage";

// Bytes go through the filesystem backend, so point it at a throwaway directory rather than the
// repo's `.data`. `dataDir()` reads the env var on every call, so setting it here — before any test
// body runs — is enough; nothing touches storage at import time.
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-scan-sheets-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

// Scan sheet ingest (#566, ADR-0033). The geometry — reading order, split/merge, mutual-nearest
// pairing — is unit-tested in `scan-boxes.test.ts`; what needs a database and a storage backend is
// exercised here:
//
//   - the cut happens on the **original**, so a tile comes out at its box's own size even when the
//     sheet is far larger than `FULL_MAX_EDGE`, and carries the pixels its box was drawn over;
//   - the sheet is **retained**, and a batch can be re-cut from it;
//   - a back scan pairs **by position** onto the batch's front tiles, with the leftovers on both
//     sides reported rather than forced;
//   - two sides holding different numbers of boxes pair **nothing** by position (#647), because a
//     back sheet covering a subset would otherwise be matched across the gaps and land one stamp
//     off;
//   - an unmatched back becomes a back-only tile that can be dragged onto a front by hand, and a
//     back on the wrong tile can be taken off it again and dragged onto another (#648);
//   - re-cutting is refused once a tile has become a copy;
//   - a card belongs to the **order** (#586), so deleting one of its lots leaves it standing while
//     deleting the purchase takes it, and batch numbers are unique across the whole parcel;
//   - a batch can be named, re-named and un-named (#587);
//   - nothing leaks bytes.
//
// The images here are synthetic on purpose and that is not the thing #574 forbids: nothing below
// *detects* anything. Every box is supplied by the test exactly as a collector's hand supplies one,
// which is the whole point of #566 shipping the editor first. Fitting detection constants to
// generated images is what stays out until there are real scans.

/**
 * A card scan: a black stockbook card with coloured rectangles laid on it, one per stamp. Black
 * background because that is the constant of the routine, and distinct colours so a crop can be
 * asked which stamp it actually contains.
 */
async function card(
  width: number,
  height: number,
  stamps: { box: Box; colour: [number, number, number] }[],
  /** The ground the pieces are laid on. Black is a stockbook card and the default; a light one is
   * what an album page's border looks like, which is the one thing `recogniseSheetKind` reads
   * (#1195). It is a *page-coloured rectangle* and not an album page — what is on it says nothing
   * about mounts, and no constant is fitted to it. */
  background: [number, number, number] = [0, 0, 0]
): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: background[0], g: background[1], b: background[2] },
    },
  })
    .composite(
      await Promise.all(
        stamps.map(async (s) => ({
          input: await sharp({
            create: {
              width: s.box.w,
              height: s.box.h,
              channels: 3,
              background: { r: s.colour[0], g: s.colour[1], b: s.colour[2] },
            },
          })
            .png()
            .toBuffer(),
          left: s.box.x,
          top: s.box.y,
        }))
      )
    )
    .png()
    .toBuffer();
}

/** The colour at the centre of a stored tile variant — which stamp did this crop actually take? */
async function centreColour(photo: {
  storageBackend: string;
  storageKey: string;
  mime: string;
}): Promise<[number, number, number]> {
  const object = await getStorage(photo.storageBackend).get(
    variantKey(photo.storageKey, "full", photo.mime),
    photo.mime,
    "delivery"
  );
  const chunks: Buffer[] = [];
  for await (const chunk of object.stream) chunks.push(Buffer.from(chunk));
  const { data, info } = await sharp(Buffer.concat(chunks))
    .raw()
    .toBuffer({ resolveWithObject: true });
  const cx = info.width >> 1;
  const cy = info.height >> 1;
  const at = (cy * info.width + cx) * info.channels;
  return [data[at], data[at + 1], data[at + 2]];
}

/** A stored photo's `full`, decoded — for reading which way round a turned tile came out (#1006). */
async function storedPixels(photo: {
  storageBackend: string;
  storageKey: string;
  mime: string;
}): Promise<{ data: Buffer; info: { width: number; height: number; channels: number } }> {
  const object = await getStorage(photo.storageBackend).get(
    variantKey(photo.storageKey, "full", photo.mime),
    photo.mime,
    "delivery"
  );
  const chunks: Buffer[] = [];
  for await (const chunk of object.stream) chunks.push(Buffer.from(chunk));
  return sharp(Buffer.concat(chunks)).raw().toBuffer({ resolveWithObject: true });
}

function colourAt(
  px: { data: Buffer; info: { width: number; channels: number } },
  x: number,
  y: number
): [number, number, number] {
  const at = (y * px.info.width + x) * px.info.channels;
  return [px.data[at], px.data[at + 1], px.data[at + 2]];
}

async function photoBytesExist(photo: {
  storageBackend: string;
  storageKey: string;
  mime: string;
}): Promise<boolean> {
  const storage = getStorage(photo.storageBackend);
  try {
    for (const v of ["full", "thumb"] as const) {
      await storage.get(variantKey(photo.storageKey, v, photo.mime), photo.mime, "delivery");
    }
    return true;
  } catch {
    return false;
  }
}

/** How many files storage holds for this sheet, its pieces (#3578) among them. */
async function sheetFiles(sheet: { storageBackend: string; storageKey: string }): Promise<number> {
  return (await getStorage(sheet.storageBackend).usage(sheet.storageKey)).objects;
}

async function sheetBytesExist(sheet: {
  storageBackend: string;
  storageKey: string;
  mime: string;
}): Promise<boolean> {
  const storage = getStorage(sheet.storageBackend);
  try {
    for (const v of ["original", "view"] as const) {
      await storage.get(sheetVariantKey(sheet.storageKey, v, sheet.mime), sheet.mime, "delivery");
    }
    return true;
  } catch {
    return false;
  }
}

const RED: [number, number, number] = [220, 30, 30];
const GREEN: [number, number, number] = [30, 200, 30];
const BLUE: [number, number, number] = [30, 30, 220];

/** A colour read through a scan's pieces, which are JPEGs and may be a level or two off (#3578). */
function assertNear(actual: readonly (number | undefined)[], expected: readonly number[]): void {
  assert.ok(expected.every((level, i) => Math.abs(actual[i]! - level) <= 3), `${actual} for ${expected}`);
}

/** An album page's own colour (#1195) — cream paper, which is what the border of one looks like. */
const PAGE: [number, number, number] = [238, 235, 226];

describe("scan sheet ingest (#566)", () => {
  let userId: string;
  let collectionId: string;
  let nextPurchaseNo = 1;

  // A card deliberately wider than FULL_MAX_EDGE, so "the cut happens before the pipeline" is
  // something the assertions can actually tell apart from the opposite ordering.
  const SHEET_W = 4000;
  const SHEET_H = 1600;
  const FRONT_BOXES: Box[] = [
    { x: 200, y: 300, w: 600, h: 800 },
    { x: 1600, y: 300, w: 600, h: 800 },
    { x: 3000, y: 300, w: 600, h: 800 },
  ];
  const COLOURS = [RED, GREEN, BLUE];

  before(async () => {
    assert.ok(SHEET_W > FULL_MAX_EDGE, "the sheet must exceed the pipeline's cap to prove the order");
    const ts = Date.now();
    userId = `test-user-scans-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User scans-${ts}`,
        email: `test-scans-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const col = await prisma.collection.create({
      data: {
        slug: `col-scans-${ts}`,
        name: `Collection scans-${ts}`,
        baseCurrency: "EUR",
        ownerId: userId,
      },
    });
    collectionId = col.id;
  });

  after(async () => {
    await prisma.purchase.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { id: collectionId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  /** A parcel of its own per test, since a card now belongs to the **order** (#586) — one lot on
   * it, which is the stockbook case and the one the older assertions were written against. */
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

  async function uploadFront(purchaseId: string) {
    const bytes = await card(
      SHEET_W,
      SHEET_H,
      FRONT_BOXES.map((box, i) => ({ box, colour: COLOURS[i] }))
    );
    return uploadSheet(userId, { collectionId, purchaseId }, { source: bytes, mime: "image/png", side: "front" });
  }

  /** The same card with a green corner on the first stamp's top left (#1006) — the one mark a
   * quarter-turn can be read from, since a solid rectangle looks the same every way round. */
  const MARK = 150;
  async function uploadMarkedFront(purchaseId: string) {
    const bytes = await card(SHEET_W, SHEET_H, [
      ...FRONT_BOXES.map((box, i) => ({ box, colour: COLOURS[i] })),
      { box: { x: FRONT_BOXES[0].x, y: FRONT_BOXES[0].y, w: MARK, h: MARK }, colour: GREEN },
    ]);
    return uploadSheet(userId, { collectionId, purchaseId }, { source: bytes, mime: "image/png", side: "front" });
  }

  it("retains the scan at full size and derives a view for the editor", async () => {
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);

    assert.equal(sheet.width, SHEET_W);
    assert.equal(sheet.height, SHEET_H);
    // The view is capped for the browser; the original is not capped at all.
    assert.equal(sheet.viewWidth, FULL_MAX_EDGE);
    assert.equal(sheet.viewHeight, Math.round((SHEET_H * FULL_MAX_EDGE) / SHEET_W));

    const row = await prisma.scanSheet.findUniqueOrThrow({ where: { id: sheet.id } });
    assert.equal(row.batchNo, 1);
    assert.equal(row.side, "front");
    assert.ok(await sheetBytesExist(row));

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("cuts on the original, so a tile is its box's own size and holds its box's pixels", async () => {
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);
    const report = await commitCut(userId, collectionId, sheet.id, FRONT_BOXES);

    assert.equal(report.created, 3);
    assert.equal(report.frontCount, 3);
    assert.equal(report.backCount, 0);

    const tiles = await prisma.scanTile.findMany({
      where: { purchaseId },
      orderBy: { position: "asc" },
      include: { photos: true },
    });
    assert.equal(tiles.length, 3);

    for (const [i, tile] of tiles.entries()) {
      assert.equal(tile.position, i);
      assert.equal(tile.state, "unidentified");
      assert.equal(tile.frontSheetId, sheet.id);
      assert.deepEqual(
        { x: tile.frontX, y: tile.frontY, w: tile.frontW, h: tile.frontH },
        FRONT_BOXES[i]
      );

      const front = tile.photos.find((p) => p.role === "front");
      assert.ok(front, "every front tile carries a front photo");
      // The whole point of the ordering: 600×800 out of a 4000-wide sheet. Had the sheet gone
      // through `processImage` first it would have been 2500 wide and this crop 375×500.
      assert.equal(front.width, FRONT_BOXES[i].w);
      assert.equal(front.height, FRONT_BOXES[i].h);
      assert.ok(await photoBytesExist(front));
      // And it is the *right* 600×800 — reading order maps tile i to the i-th stamp left to right.
      assert.deepEqual(await centreColour(front), COLOURS[i]);
    }

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("refuses a second cut of the same scan, and a box outside it", async () => {
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);
    await commitCut(userId, collectionId, sheet.id, FRONT_BOXES);
    await assert.rejects(
      () => commitCut(userId, collectionId, sheet.id, FRONT_BOXES),
      ScanValidationError
    );

    const other = await newOrder();
    const fresh = await uploadFront(other);
    await assert.rejects(
      () => commitCut(userId, collectionId, fresh.id, [{ x: SHEET_W - 100, y: 0, w: 400, h: 400 }]),
      ScanValidationError
    );
    await assert.rejects(() => commitCut(userId, collectionId, fresh.id, []), ScanValidationError);

    await deletePurchase(userId, collectionId, purchaseId);
    await deletePurchase(userId, collectionId, other);
  });

  it("pairs a back scan by position, not by index, and does not mirror it", async () => {
    const purchaseId = await newOrder();
    const front = await uploadFront(purchaseId);
    await commitCut(userId, collectionId, front.id, FRONT_BOXES);

    // The card turned over stamp by stamp **in place**: same layout, and the back of the leftmost
    // stamp is still leftmost. The boxes are handed over right-to-left to make the point that
    // neither array order nor a mirror decides the pairing — position does.
    const backBytes = await card(
      SHEET_W,
      SHEET_H,
      FRONT_BOXES.map((box, i) => ({ box, colour: COLOURS[i] }))
    );
    const back = await uploadSheet(userId, { collectionId, purchaseId }, {
      source: backBytes,
      mime: "image/png",
      side: "back",
      batchNo: front.batchNo,
    });
    const report = await commitCut(userId, collectionId, back.id, [...FRONT_BOXES].reverse());

    assert.equal(report.paired, 3);
    assert.equal(report.created, 0, "a fully paired back creates no new tiles");
    assert.equal(report.backOnly, 0);
    assert.deepEqual(report.frontWithoutBack, []);

    const tiles = await prisma.scanTile.findMany({
      where: { purchaseId },
      orderBy: { position: "asc" },
      include: { photos: true },
    });
    assert.equal(tiles.length, 3, "pairing attaches to existing tiles rather than adding any");
    for (const [i, tile] of tiles.entries()) {
      const backPhoto = tile.photos.find((p) => p.role === "back");
      assert.ok(backPhoto, `tile ${i} has a back`);
      // Each back sits where its front sat: tile 0 is the leftmost stamp on both sides. A mirror
      // would have given tile 0 the blue stamp's back.
      assert.deepEqual(await centreColour(backPhoto), COLOURS[i]);
      assert.equal(tile.backSheetId, back.id);
    }

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("pairs nothing when the two sides hold different counts (#647)", async () => {
    const purchaseId = await newOrder();
    const front = await uploadFront(purchaseId);
    await commitCut(userId, collectionId, front.id, FRONT_BOXES);

    // A back scan of the first stamp only — the sparse case — plus one region in a spot no front
    // box occupies, which is what a stamp that fell out of the front scan looks like.
    const strayBox: Box = { x: 200, y: 1200, w: 300, h: 300 };
    const backBytes = await card(SHEET_W, SHEET_H, [
      { box: FRONT_BOXES[0], colour: RED },
      { box: strayBox, colour: GREEN },
    ]);
    const back = await uploadSheet(userId, { collectionId, purchaseId }, {
      source: backBytes,
      mime: "image/png",
      side: "back",
      batchNo: front.batchNo,
    });
    const report = await commitCut(userId, collectionId, back.id, [FRONT_BOXES[0], strayBox]);

    assert.equal(report.frontCount, 3);
    assert.equal(report.backCount, 2);
    // The red back sits exactly over front 0 and mutual-nearest would happily take it. It is
    // refused anyway: on a card whose two sides differ, *which* of the matches is the real one is
    // precisely what cannot be told, and a back on the wrong stamp is silent afterwards.
    assert.equal(report.pairingMode, "manual");
    assert.equal(report.paired, 0);
    assert.deepEqual(report.frontWithoutBack, [0, 1, 2]);
    assert.equal(report.backOnly, 2);
    assert.equal(report.created, 2, "every back becomes a back-only tile to be placed by hand");

    const tiles = await prisma.scanTile.findMany({
      where: { purchaseId },
      orderBy: { position: "asc" },
      include: { photos: true },
    });
    assert.equal(tiles.length, 5);
    for (const tile of tiles.slice(0, 3)) {
      assert.equal(tile.backSheetId, null, "no front tile was given a back");
      assert.equal(tile.photos.length, 1);
    }
    // Appended after the fronts, so no existing tile's position shifts under the collector.
    assert.deepEqual(
      tiles.slice(3).map((t) => t.position),
      [3, 4]
    );
    for (const tile of tiles.slice(3)) {
      assert.equal(tile.frontSheetId, null);
      assert.equal(tile.photos.length, 1);
      assert.equal(tile.photos[0].role, "back");
    }

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("pairs a leftover back onto a front tile by hand", async () => {
    const purchaseId = await newOrder();
    const front = await uploadFront(purchaseId);
    await commitCut(userId, collectionId, front.id, FRONT_BOXES);

    // The same sparse back scan: the leftmost stamp turned over in place, plus one region low on
    // the card that sits under no front box. Neither is paired for the collector (#647), so both
    // arrive as back-only tiles — which is the thing manual pairing exists to place.
    const strayBox: Box = { x: 200, y: 1200, w: 300, h: 300 };
    const backBytes = await card(SHEET_W, SHEET_H, [
      { box: FRONT_BOXES[0], colour: RED },
      { box: strayBox, colour: GREEN },
    ]);
    const back = await uploadSheet(userId, { collectionId, purchaseId }, {
      source: backBytes,
      mime: "image/png",
      side: "back",
      batchNo: front.batchNo,
    });
    await commitCut(userId, collectionId, back.id, [FRONT_BOXES[0], strayBox]);

    const tiles = await prisma.scanTile.findMany({
      where: { purchaseId },
      orderBy: { position: "asc" },
    });
    const target = tiles.find((t) => t.position === 0)!;
    const other = tiles.find((t) => t.position === 1)!;
    // Reading order, so the stamp's own back comes before the stray one lower down the card.
    const backOnly = tiles.filter((t) => t.frontSheetId == null);
    assert.equal(backOnly.length, 2);

    await pairTilesManually(userId, collectionId, backOnly[0].id, target.id);

    const merged = await prisma.scanTile.findUniqueOrThrow({
      where: { id: target.id },
      include: { photos: true },
    });
    assert.equal(merged.photos.length, 2);
    assert.equal(merged.backSheetId, back.id);
    // The image the collector dragged is the one that landed — re-owned, not re-cut.
    assert.deepEqual(await centreColour(merged.photos.find((p) => p.role === "back")!), RED);
    assert.deepEqual(merged.backX, FRONT_BOXES[0].x);
    // The emptied tile is gone rather than lingering as a tile of nothing.
    assert.equal(await prisma.scanTile.count({ where: { id: backOnly[0].id } }), 0);
    assert.ok(await photoBytesExist(merged.photos.find((p) => p.role === "back")!));

    // A tile that already has a back does not take a second, and a tile with a front of its own is
    // not something that can be dragged onto another.
    await assert.rejects(
      () => pairTilesManually(userId, collectionId, backOnly[1].id, target.id),
      ScanValidationError
    );
    await assert.rejects(
      () => pairTilesManually(userId, collectionId, target.id, other.id),
      ScanValidationError
    );

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("takes a back off the tile it was paired to, and lets it be placed on another (#648)", async () => {
    const purchaseId = await newOrder();
    const front = await uploadFront(purchaseId);
    await commitCut(userId, collectionId, front.id, FRONT_BOXES);

    // The card turned over in place — every back pairs, which is the state a mis-pairing has to be
    // undone *from*: nothing is left over on screen and the batch is one step from being finished.
    const backBytes = await card(
      SHEET_W,
      SHEET_H,
      FRONT_BOXES.map((box, i) => ({ box, colour: COLOURS[i] }))
    );
    const back = await uploadSheet(userId, { collectionId, purchaseId }, {
      source: backBytes,
      mime: "image/png",
      side: "back",
      batchNo: front.batchNo,
    });
    assert.equal((await commitCut(userId, collectionId, back.id, FRONT_BOXES)).paired, 3);

    const tiles = await prisma.scanTile.findMany({
      where: { purchaseId },
      orderBy: { position: "asc" },
    });
    // A batch already stamped as finished with: unpairing puts work back into it, and #578 sweeps
    // the retained card of a batch that is done.
    await prisma.scanSheet.updateMany({
      where: { purchaseId, batchNo: front.batchNo },
      data: { batchDoneAt: new Date() },
    });

    await unpairTileBack(userId, collectionId, tiles[0].id);
    await unpairTileBack(userId, collectionId, tiles[1].id);

    const stripped = await prisma.scanTile.findUniqueOrThrow({
      where: { id: tiles[0].id },
      include: { photos: true },
    });
    assert.equal(stripped.backSheetId, null);
    assert.equal(stripped.backX, null);
    assert.deepEqual(stripped.photos.map((p) => p.role), ["front"]);
    assert.equal(stripped.state, "unidentified", "the tile is untouched apart from its back");

    const freed = await prisma.scanTile.findMany({
      where: { purchaseId, frontSheetId: null },
      orderBy: { position: "asc" },
      include: { photos: true },
    });
    assert.equal(freed.length, 2);
    assert.deepEqual(
      freed.map((t) => t.position),
      [3, 4],
      "appended, so no square already on screen moves"
    );
    assert.equal(freed[0].backSheetId, back.id);
    assert.equal(freed[0].backX, FRONT_BOXES[0].x);
    assert.deepEqual(await centreColour(freed[0].photos[0]), RED);
    assert.ok(await photoBytesExist(freed[0].photos[0]), "the bytes are re-owned, never re-cut");

    const sheets = await prisma.scanSheet.findMany({ where: { purchaseId, batchNo: front.batchNo } });
    assert.ok(
      sheets.every((sh) => sh.batchDoneAt == null),
      "a batch with a back waiting to be placed is not finished with"
    );

    // The point of the whole thing: the back goes onto a *different* tile than it came off.
    await pairTilesManually(userId, collectionId, freed[0].id, tiles[1].id);
    const reassigned = await prisma.scanTile.findUniqueOrThrow({
      where: { id: tiles[1].id },
      include: { photos: true },
    });
    assert.deepEqual(
      await centreColour(reassigned.photos.find((p) => p.role === "back")!),
      RED,
      "tile 1 now carries the back that was on tile 0"
    );
    assert.equal(reassigned.backX, FRONT_BOXES[0].x);

    // Nothing to take off a tile that has no back, and a back-only tile is not paired to anything.
    await assert.rejects(() => unpairTileBack(userId, collectionId, tiles[0].id), ScanValidationError);
    await assert.rejects(() => unpairTileBack(userId, collectionId, freed[1].id), ScanValidationError);
    // A settled tile is refused, exactly as it is refused a dragged back: the way back into the
    // queue is one press away in the same dialog.
    await prisma.scanTile.update({ where: { id: tiles[2].id }, data: { state: "discarded" } });
    await assert.rejects(() => unpairTileBack(userId, collectionId, tiles[2].id), ScanValidationError);

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("re-cuts from the retained scan: tiles go, the sheet stays", async () => {
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);
    await commitCut(userId, collectionId, sheet.id, FRONT_BOXES);

    const photos = await prisma.photo.findMany({ where: { tile: { purchaseId } } });
    assert.equal(photos.length, 3);

    const { discarded } = await recutBatch(userId, { collectionId, purchaseId }, 1);
    assert.equal(discarded, 3);

    assert.equal(await prisma.scanTile.count({ where: { purchaseId } }), 0);
    assert.equal(await prisma.photo.count({ where: { tile: { purchaseId } } }), 0);
    for (const p of photos) assert.equal(await photoBytesExist(p), false);

    // The scan itself survives — that is the whole point — and can be cut again, differently.
    const row = await prisma.scanSheet.findUniqueOrThrow({ where: { id: sheet.id } });
    assert.ok(await sheetBytesExist(row));
    const again = await commitCut(userId, collectionId, sheet.id, [FRONT_BOXES[0], FRONT_BOXES[2]]);
    assert.equal(again.created, 2);

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("refuses to re-cut a card on which every tile has become a copy", async () => {
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);
    await commitCut(userId, collectionId, sheet.id, FRONT_BOXES);

    // #567 is what sets this; forced here. One copy among waiting tiles blocks the delete, and is
    // re-cut around since #2055 (`scan-recut-around-copies.test.ts`); a card of nothing but copies
    // has nothing left to re-cut.
    const tile = await prisma.scanTile.findFirstOrThrow({ where: { purchaseId } });
    await prisma.scanTile.update({ where: { id: tile.id }, data: { state: "consumed" } });
    await assert.rejects(() => deleteBatch(userId, { collectionId, purchaseId }, 1), ScanValidationError);

    await prisma.scanTile.updateMany({ where: { purchaseId }, data: { state: "consumed" } });
    await assert.rejects(() => recutBatch(userId, { collectionId, purchaseId }, 1), ScanValidationError);
    assert.equal(await prisma.scanTile.count({ where: { purchaseId } }), 3);

    await prisma.scanTile.updateMany({ where: { purchaseId }, data: { state: "unidentified" } });
    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("serves a tile's crop through the photo route", async () => {
    // The fourth owner has to be added to `getPhotoForServing` as well as to the schema, or the
    // rows look perfectly correct and every thumbnail 404s — which is exactly how this shipped
    // broken the first time. Asserting the resolution, not the bytes: the route above it is the
    // same one the other three owners already use.
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);
    await commitCut(userId, collectionId, sheet.id, FRONT_BOXES);

    const photo = await prisma.photo.findFirstOrThrow({ where: { tile: { purchaseId } } });
    const served = await getPhotoForServing(collectionId, photo.id);
    assert.ok(served, "a tile's photo resolves an owner");
    assert.equal(served.collectionId, collectionId);
    assert.equal(served.ownerId, userId);
    assert.equal(served.storageKey, photo.storageKey);

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("serves a zoomed region at the scan's full size, not from the display copy (#579)", async () => {
    // The reason the editor can be trusted to catch a box clipping a perforation: past the `view`
    // derivative's own scale the visible region comes from the scan at its full size. `view` is capped
    // at FULL_MAX_EDGE, so on this 4000 px card it holds a 600 px box at 375 px — a region that
    // comes back at the box's full 600 could not have been taken from it.
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);
    const serving = await getSheetForServing(collectionId, sheet.id);
    assert.ok(serving);
    assert.equal(serving.width, SHEET_W);

    const box = FRONT_BOXES[1];
    const region = await renderSheetRegion(serving, box, box.w);
    const { data, info } = await sharp(region.buffer).raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.width, box.w);
    assert.equal(info.height, box.h);
    const at = ((info.height >> 1) * info.width + (info.width >> 1)) * info.channels;
    assertNear([data[at], data[at + 1], data[at + 2]], GREEN);

    // The same guard the cut has: a region outside the card is named rather than left to `extract`.
    await assert.rejects(
      () => renderSheetRegion(serving, { x: SHEET_W - 10, y: 0, w: 100, h: 100 }, 100),
      ScanValidationError
    );

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("looks at a scan through its pieces, and at one that has none through the original (#3578)", async () => {
    const purchaseId = await newOrder();
    const { id } = await uploadFront(purchaseId);
    const row = await prisma.scanSheet.findUniqueOrThrow({ where: { id } });
    const count = Math.ceil(SHEET_W / 2048) * Math.ceil(SHEET_H / 2048);
    assert.equal(await sheetFiles(row), 2 + count, "the original, the view and the pieces");
    assert.ok(row.piecesBytes! > 0);
    assert.equal(row.piecesOrientation, 1);

    const storage = getStorage(row.storageBackend);
    const original = sheetVariantKey(row.storageKey, "original", row.mime);
    const bytes = await buffer((await storage.get(original, row.mime, "work")).stream);
    const box = FRONT_BOXES[1];
    const look = async () => renderSheetRegion((await getSheetForServing(collectionId, id))!, box, 200);

    await storage.delete(original);
    assert.equal((await look()).mime, "image/jpeg", "the original is not read");

    await storage.put(original, bytes, row.mime, "work");
    await storage.deletePrefix(`${row.storageKey}/pieces`);
    await prisma.scanSheet.update({ where: { id }, data: { piecesBytes: null, piecesOrientation: null } });
    assert.equal((await look()).mime, "image/png", "a scan from before there were pieces");

    await deletePurchase(userId, collectionId, purchaseId);
  });

  // ── Standing a tile the right way up (#1006) ──────────────────────────────────────────────────
  //
  // The box addresses the sheet and must not move; what turns is the side's crop, cut again from
  // the original. Each assertion below reads *which corner the mark landed in*, because a crop that
  // is the right size but turned the wrong way — or taken from the wrong corner of the card — is
  // still a believable picture of a stamp.

  it("stands a tile the right way up by cutting its side again, turned (#1006)", async () => {
    const purchaseId = await newOrder();
    const front = await uploadMarkedFront(purchaseId);
    await commitCut(userId, collectionId, front.id, FRONT_BOXES);
    const tile = await prisma.scanTile.findFirstOrThrow({
      where: { purchaseId, position: 0 },
      include: { photos: true },
    });
    const before = tile.photos[0];
    assert.deepEqual(colourAt(await storedPixels(before), 40, 40), GREEN);

    await turnTileSide(userId, collectionId, tile.id, "front", 90);

    const turned = await prisma.scanTile.findUniqueOrThrow({
      where: { id: tile.id },
      include: { photos: true },
    });
    assert.equal(turned.frontTurn, 90);
    // The box on the card never moves: it is what every measurement and every region stands on.
    const box = FRONT_BOXES[0];
    assert.deepEqual([turned.frontX, turned.frontY, turned.frontW, turned.frontH], [box.x, box.y, box.w, box.h]);
    assert.equal(turned.photos.length, 1);
    const after = turned.photos[0];
    // A new row, so no browser holding the sideways picture under its `immutable` URL keeps it.
    assert.notEqual(after.id, before.id);
    assert.equal(after.role, "front");
    assert.deepEqual([after.width, after.height], [box.h, box.w]);
    assert.deepEqual([after.originalWidth, after.originalHeight], [box.h, box.w]);
    // A quarter clockwise takes the top-left corner to the top right.
    const px = await storedPixels(after);
    assert.deepEqual(colourAt(px, px.info.width - 40, 40), GREEN);
    assert.deepEqual(colourAt(px, 40, 40), RED);
    assert.equal(await photoBytesExist(before), false, "the sideways bytes are not left behind");
    assert.ok(await photoBytesExist(after));

    const listed = (await listScans(userId, { collectionId, purchaseId })).batches[0].tiles.find(
      (t) => t.id === tile.id
    )!;
    assert.equal(listed.frontTurn, 90);
    assert.equal(listed.frontPhotoId, after.id);

    // Back to upright: the mark is where it was scanned, and the picture its box's own shape again.
    await turnTileSide(userId, collectionId, tile.id, "front", 0);
    const upright = await prisma.photo.findFirstOrThrow({ where: { tileId: tile.id, role: "front" } });
    assert.deepEqual([upright.width, upright.height], [box.w, box.h]);
    assert.deepEqual(colourAt(await storedPixels(upright), 40, 40), GREEN);

    await assert.rejects(() => turnTileSide(userId, collectionId, tile.id, "front", 45), ScanValidationError);
    await assert.rejects(() => turnTileSide(userId, collectionId, tile.id, "back", 90), ScanValidationError);
    await assert.rejects(() => turnTileSide("someone-else", collectionId, tile.id, "front", 90), ScanAuthError);

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("serves a turned tile's region turned, from the same pixels of the card (#1006)", async () => {
    const purchaseId = await newOrder();
    const sheet = await uploadMarkedFront(purchaseId);
    const serving = await getSheetForServing(collectionId, sheet.id);
    assert.ok(serving);
    const box = FRONT_BOXES[0];

    const turned = await renderSheetRegion(serving, box, box.h, 90);
    const px = await sharp(turned.buffer).raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([px.info.width, px.info.height], [box.h, box.w]);
    assertNear(colourAt(px, px.info.width - 40, 40), GREEN);
    assertNear(colourAt(px, 40, 40), RED);

    // The render width is the width **as drawn**: asked for half of it, a region laid the other way
    // comes back half as wide as it stands, with the mark in the bottom-left corner.
    const half = await renderSheetRegion(serving, box, box.h / 2, 270);
    const hp = await sharp(half.buffer).raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([hp.info.width, hp.info.height], [box.h / 2, box.w / 2]);
    assertNear(colourAt(hp, 20, hp.info.height - 20), GREEN);

    await assert.rejects(() => renderSheetRegion(serving, box, box.w, 45), ScanValidationError);

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("turns the stored picture once the scan is swept, and never a tile that became a copy (#1006)", async () => {
    const purchaseId = await newOrder();
    const front = await uploadMarkedFront(purchaseId);
    await commitCut(userId, collectionId, front.id, FRONT_BOXES);
    const tile = await prisma.scanTile.findFirstOrThrow({ where: { purchaseId, position: 0 } });
    await turnTileSide(userId, collectionId, tile.id, "front", 90);

    // No original to cut from: the crop already standing at 90 is turned by the other 90.
    await prisma.scanSheet.update({ where: { id: front.id }, data: { purgedAt: new Date() } });
    await turnTileSide(userId, collectionId, tile.id, "front", 180);
    const photo = await prisma.photo.findFirstOrThrow({ where: { tileId: tile.id, role: "front" } });
    const box = FRONT_BOXES[0];
    assert.deepEqual([photo.width, photo.height], [box.w, box.h]);
    assert.deepEqual([photo.originalWidth, photo.originalHeight], [box.w, box.h]);
    const px = await storedPixels(photo);
    assert.deepEqual(colourAt(px, px.info.width - 40, px.info.height - 40), GREEN);
    assert.equal(
      (await prisma.scanTile.findUniqueOrThrow({ where: { id: tile.id } })).frontTurn,
      180
    );
    await prisma.scanSheet.update({ where: { id: front.id }, data: { purgedAt: null } });

    // A consumed tile's pictures are its copy's now, so they are not this screen's to turn.
    await prisma.scanTile.update({ where: { id: tile.id }, data: { state: "consumed" } });
    await assert.rejects(() => turnTileSide(userId, collectionId, tile.id, "front", 270), ScanValidationError);
    await prisma.scanTile.update({ where: { id: tile.id }, data: { state: "unidentified" } });

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("carries a back's turn with it when it is paired onto a tile and taken off again (#1006)", async () => {
    const purchaseId = await newOrder();
    const front = await uploadFront(purchaseId);
    await commitCut(userId, collectionId, front.id, FRONT_BOXES);
    const strayBox: Box = { x: 200, y: 1200, w: 300, h: 300 };
    const back = await uploadSheet(userId, { collectionId, purchaseId }, {
      source: await card(SHEET_W, SHEET_H, [
        { box: FRONT_BOXES[0], colour: RED },
        { box: strayBox, colour: GREEN },
      ]),
      mime: "image/png",
      side: "back",
      batchNo: front.batchNo,
    });
    await commitCut(userId, collectionId, back.id, [FRONT_BOXES[0], strayBox]);
    const backOnly = await prisma.scanTile.findFirstOrThrow({
      where: { purchaseId, frontSheetId: null, backX: FRONT_BOXES[0].x, backY: FRONT_BOXES[0].y },
    });
    const target = await prisma.scanTile.findFirstOrThrow({ where: { purchaseId, position: 0 } });

    await turnTileSide(userId, collectionId, backOnly.id, "back", 270);
    await pairTilesManually(userId, collectionId, backOnly.id, target.id);
    assert.equal((await prisma.scanTile.findUniqueOrThrow({ where: { id: target.id } })).backTurn, 270);

    await unpairTileBack(userId, collectionId, target.id);
    assert.equal((await prisma.scanTile.findUniqueOrThrow({ where: { id: target.id } })).backTurn, 0);
    const freed = await prisma.scanTile.findFirstOrThrow({
      where: { purchaseId, frontSheetId: null, backX: FRONT_BOXES[0].x, backY: FRONT_BOXES[0].y },
    });
    assert.equal(freed.backTurn, 270);

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("lists an order's batches with their sheets, tiles, boxes and names", async () => {
    const purchaseId = await newOrder();
    const front = await uploadFront(purchaseId);
    await commitCut(userId, collectionId, front.id, FRONT_BOXES);

    const { batches } = await listScans(userId, { collectionId, purchaseId });
    assert.equal(batches.length, 1);
    assert.equal(batches[0].batchNo, 1);
    assert.equal(batches[0].label, null, "an unnamed card is null, not an empty string");
    assert.equal(batches[0].back, null);
    assert.equal(batches[0].front?.cut, true);
    assert.equal(batches[0].front?.width, SHEET_W);
    assert.equal(batches[0].tiles.length, 3);
    assert.deepEqual(batches[0].tiles[0].frontBox, FRONT_BOXES[0]);
    assert.equal(batches[0].tiles[0].backBox, null);
    assert.ok(batches[0].tiles[0].frontPhotoId);

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("lists batches oldest first, so the card added last is at the bottom (#1826)", async () => {
    const purchaseId = await newOrder();
    const first = await uploadFront(purchaseId);
    const second = await uploadFront(purchaseId);
    const third = await uploadFront(purchaseId);

    const { batches } = await listScans(userId, { collectionId, purchaseId });
    assert.deepEqual(
      batches.map((b) => b.batchNo),
      [first.batchNo, second.batchNo, third.batchNo]
    );
    assert.ok(first.batchNo < second.batchNo && second.batchNo < third.batchNo);

    await deletePurchase(userId, collectionId, purchaseId);
  });

  // ── The batch's name (#587) ─────────────────────────────────────────────────────────────────

  it("names a card at upload, again afterwards, and un-names it", async () => {
    const purchaseId = await newOrder();

    // At upload, which is where the name is usually known — at the scanner.
    const bytes = await card(SHEET_W, SHEET_H, [{ box: FRONT_BOXES[0], colour: RED }]);
    const front = await uploadSheet(userId, { collectionId, purchaseId }, {
      source: bytes,
      mime: "image/png",
      side: "front",
      label: "  Klaser Polska 1  ",
    });
    assert.equal(front.label, "Klaser Polska 1", "trimmed on the way in");

    // A back joins a batch that is already named rather than arriving nameless beside it, so
    // either sheet answers for the batch exactly as `batchDoneAt` does.
    const back = await uploadSheet(userId, { collectionId, purchaseId }, {
      source: bytes,
      mime: "image/png",
      side: "back",
      batchNo: front.batchNo,
    });
    assert.equal(back.label, "Klaser Polska 1");

    // Afterwards is the half that matters: a card often turns out to need naming only once the
    // parcel has been left half-worked.
    await setBatchLabel(userId, { collectionId, purchaseId }, front.batchNo, "Zestawy 3–5");
    let listed = await listScans(userId, { collectionId, purchaseId });
    assert.equal(listed.batches[0].label, "Zestawy 3–5");
    assert.equal(
      await prisma.scanSheet.count({ where: { purchaseId, label: "Zestawy 3–5" } }),
      2,
      "written to both sides, so replacing one scan cannot leave a named card nameless"
    );

    // Blank un-names it rather than storing an empty string, which would read as a name nobody
    // can see.
    await setBatchLabel(userId, { collectionId, purchaseId }, front.batchNo, "   ");
    listed = await listScans(userId, { collectionId, purchaseId });
    assert.equal(listed.batches[0].label, null);

    // The number is what a batch is found by, so it stays put through all of it.
    assert.equal(listed.batches[0].batchNo, front.batchNo);

    await assert.rejects(
      () => setBatchLabel(userId, { collectionId, purchaseId }, front.batchNo, "x".repeat(200)),
      ScanValidationError
    );
    await assert.rejects(
      () => setBatchLabel(userId, { collectionId, purchaseId }, 99, "nothing there"),
      ScanValidationError
    );

    await deletePurchase(userId, collectionId, purchaseId);
  });

  // ── The card belongs to the order (#586) ────────────────────────────────────────────────────

  it("numbers batches across the whole order, not per lot", async () => {
    const purchaseId = await newOrder();
    // A second lot on the same parcel — the settlement case, twenty won lots in one envelope.
    await prisma.purchaseLot.create({ data: { purchaseId, price: 50 } });

    const first = await uploadFront(purchaseId);
    const second = await uploadFront(purchaseId);
    assert.equal(first.batchNo, 1);
    assert.equal(
      second.batchNo,
      2,
      "a second card is a second batch however many lots the parcel holds — per lot, *batch 1* " +
        "existed twenty times over and named nothing"
    );

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("keeps the card when one of the order's lots is deleted", async () => {
    const purchaseId = await newOrder();
    const doomed = await prisma.purchaseLot.create({ data: { purchaseId, price: 50 } });
    const sheet = await uploadFront(purchaseId);
    await commitCut(userId, collectionId, sheet.id, FRONT_BOXES);

    // Ownership moved (#586), so this cascade had to move with it: a lot line being removed is not
    // the card being thrown away, and the other lots on the parcel still have pieces on it.
    await deleteLot(userId, collectionId, doomed.id);

    const row = await prisma.scanSheet.findUniqueOrThrow({ where: { id: sheet.id } });
    assert.ok(await sheetBytesExist(row), "the scan survives its neighbour lot");
    assert.equal(await prisma.scanTile.count({ where: { purchaseId } }), 3);

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("counts retained scans and tiles in the collection's storage total", async () => {
    const before = await getCollectionPhotoStorageBytes(userId, collectionId);
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);
    const afterUpload = await getCollectionPhotoStorageBytes(userId, collectionId);
    const row = await prisma.scanSheet.findUniqueOrThrow({ where: { id: sheet.id } });
    // The retained original is the largest object the app stores; a total that left it out would
    // be the one number an operator sizing a volume must not be given.
    // With its preview, which no row records (#3799).
    const view = await getStorage(row.storageBackend).stat(sheetVariantKey(row.storageKey, "view", row.mime));
    assert.equal(afterUpload - before, row.sizeBytes + view!.sizeBytes + row.piecesBytes!);

    await commitCut(userId, collectionId, sheet.id, FRONT_BOXES);
    const afterCut = await getCollectionPhotoStorageBytes(userId, collectionId);
    assert.ok(afterCut > afterUpload, "the tiles' own bytes count too");

    await deletePurchase(userId, collectionId, purchaseId);
    assert.equal(await getCollectionPhotoStorageBytes(userId, collectionId), before);
  });

  it("deleting the batch, and deleting the order, leave no bytes behind", async () => {
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);
    await commitCut(userId, collectionId, sheet.id, FRONT_BOXES);

    const sheetRow = await prisma.scanSheet.findUniqueOrThrow({ where: { id: sheet.id } });
    const photos = await prisma.photo.findMany({ where: { tile: { purchaseId } } });

    await deleteBatch(userId, { collectionId, purchaseId }, 1);
    assert.equal(await prisma.scanSheet.count({ where: { purchaseId } }), 0);
    assert.equal(await sheetFiles(sheetRow), 0);
    for (const p of photos) assert.equal(await photoBytesExist(p), false);

    // And again through the purchase, which since #586 is the path that has to survive a cascade —
    // deleting a lot no longer reaches the scans at all.
    const second = await uploadFront(purchaseId);
    await commitCut(userId, collectionId, second.id, FRONT_BOXES);
    const secondRow = await prisma.scanSheet.findUniqueOrThrow({ where: { id: second.id } });
    const secondPhotos = await prisma.photo.findMany({ where: { tile: { purchaseId } } });

    await deletePurchase(userId, collectionId, purchaseId);
    assert.equal(await sheetFiles(secondRow), 0);
    for (const p of secondPhotos) assert.equal(await photoBytesExist(p), false);
  });

  it("replaces an uncut scan but refuses to replace a cut one", async () => {
    const purchaseId = await newOrder();
    const first = await uploadFront(purchaseId);
    const firstRow = await prisma.scanSheet.findUniqueOrThrow({ where: { id: first.id } });

    // Nothing has been cut yet, so the wrong file can simply be uploaded again.
    const second = await uploadSheet(userId, { collectionId, purchaseId }, {
      source: await card(SHEET_W, SHEET_H, [{ box: FRONT_BOXES[0], colour: BLUE }]),
      mime: "image/png",
      side: "front",
      batchNo: first.batchNo,
    });
    assert.notEqual(second.id, first.id);
    assert.equal(await prisma.scanSheet.count({ where: { purchaseId, batchNo: 1 } }), 1);
    assert.equal(await sheetFiles(firstRow), 0, "the replaced scan's bytes go with it");

    // Once it has been cut, the tiles' boxes were drawn over *these* pixels, so replacing it would
    // leave them describing an image that is no longer there.
    await commitCut(userId, collectionId, second.id, [FRONT_BOXES[0]]);
    const replacement = await card(SHEET_W, SHEET_H, [{ box: FRONT_BOXES[0], colour: RED }]);
    await assert.rejects(
      () =>
        uploadSheet(userId, { collectionId, purchaseId }, {
          source: replacement,
          mime: "image/png",
          side: "front",
          batchNo: first.batchNo,
        }),
      ScanValidationError
    );

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("refuses a back scan with no front, and gives each front scan its own batch", async () => {
    const purchaseId = await newOrder();
    const orphanBack = await card(400, 400, []);
    await assert.rejects(
      () =>
        uploadSheet(userId, { collectionId, purchaseId }, {
          source: orphanBack,
          mime: "image/png",
          side: "back",
          batchNo: 1,
        }),
      ScanValidationError
    );

    const first = await uploadFront(purchaseId);
    const second = await uploadFront(purchaseId);
    assert.equal(first.batchNo, 1);
    assert.equal(second.batchNo, 2, "a second card is a second batch, not a replacement");

    await deletePurchase(userId, collectionId, purchaseId);
  });

  // ── The proposal (#574) ──────────────────────────────────────────────────────────────────────
  //
  // This tests the **wiring**, not the constants: that `proposeCut` authorizes, reads the retained
  // original rather than the view, and hands back boxes in the sheet's own pixels, in reading
  // order, clamped inside it. Whether detection finds the right pieces on a real card is measured
  // against real scans in `tests/unit/scan-detect.test.ts` — three rectangles on a generated black
  // field say nothing about that, and fitting anything to them is what #574 forbids.

  it("proposes the cut on a stored scan, in the sheet's own pixels and in reading order", async () => {
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);

    const proposed = await proposeCut(userId, collectionId, sheet.id);

    assert.equal(proposed.length, FRONT_BOXES.length);
    proposed.forEach((box, i) => {
      const drawn = FRONT_BOXES[i];
      // Reading order, and each proposal holds the piece it is for — the whole of it, flush with its
      // edges rather than carrying a strip of card around it, but never cutting into it.
      assert.ok(
        box.x <= drawn.x &&
          box.y <= drawn.y &&
          box.x + box.w >= drawn.x + drawn.w &&
          box.y + box.h >= drawn.y + drawn.h,
        `box ${i} ${JSON.stringify(box)} does not contain ${JSON.stringify(drawn)}`
      );
      // In the original's coordinate space, not the view's: the view is capped at FULL_MAX_EDGE and
      // a box measured there would put every crop on the card wrong.
      assert.ok(box.x + box.w <= SHEET_W && box.y + box.h <= SHEET_H);
    });

    // What the editor then does with them is the ordinary path — the commit cannot tell.
    const report = await commitCut(userId, collectionId, sheet.id, proposed);
    assert.equal(report.created, FRONT_BOXES.length);

    await deletePurchase(userId, collectionId, purchaseId);
  });

  // ── What kind of card a scan is (#1195) ──────────────────────────────────────────────────────
  //
  // The **wiring** again, and deliberately so: that the kind is read at upload, written to both
  // sheets of a batch when it is corrected, and reaches the pass from the sheet rather than being
  // guessed again. Whether an album page's stamps come out right is measured against the
  // collector's own pages in `tests/unit/scan-detect.test.ts`.

  it("records what kind of card a scan is, read from its own border", async () => {
    const purchaseId = await newOrder();

    const black = await uploadFront(purchaseId);
    assert.equal(
      (await prisma.scanSheet.findUniqueOrThrow({ where: { id: black.id } })).kind,
      "stockbook"
    );

    const page = await uploadSheet(
      userId,
      { collectionId, purchaseId },
      {
        source: await card(SHEET_W, SHEET_H, FRONT_BOXES.map((box, i) => ({ box, colour: COLOURS[i] })), PAGE),
        mime: "image/png",
        side: "front",
      }
    );
    assert.equal(
      (await prisma.scanSheet.findUniqueOrThrow({ where: { id: page.id } })).kind,
      "album",
      "a light border is an album page"
    );

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("changes the kind on both sheets of a batch, and the proposal follows it", async () => {
    const purchaseId = await newOrder();
    const front = await uploadFront(purchaseId);
    await commitCut(userId, collectionId, front.id, FRONT_BOXES);
    const back = await uploadSheet(
      userId,
      { collectionId, purchaseId },
      {
        source: await card(SHEET_W, SHEET_H, FRONT_BOXES.map((box, i) => ({ box, colour: COLOURS[i] }))),
        mime: "image/png",
        side: "back",
        batchNo: front.batchNo,
      }
    );

    assert.equal((await listScans(userId, { collectionId, purchaseId })).batches[0].kind, "stockbook");

    await setBatchKind(userId, { collectionId, purchaseId }, front.batchNo, "album");

    // **Both sheets**, as the name and `batchDoneAt` are: a front and a back are one card, and a
    // kind that answered differently depending on which side was asked would have no symptom until
    // a re-cut.
    for (const id of [front.id, back.id]) {
      assert.equal((await prisma.scanSheet.findUniqueOrThrow({ where: { id } })).kind, "album");
    }
    assert.equal((await listScans(userId, { collectionId, purchaseId })).batches[0].kind, "album");

    // And the pass is run under what the sheet says rather than under a guess made afresh. The
    // proof is that the answer changes: three solid rectangles on a black ground are three pieces
    // on a stockbook card and nothing at all on an album page, where a region is a mount and a
    // mount with nothing lighter enclosed inside it is not one.
    assert.deepEqual(await proposeCut(userId, collectionId, back.id), []);

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("refuses to change the kind on someone else's batch", async () => {
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);

    await assert.rejects(
      () => setBatchKind("someone-else", { collectionId, purchaseId }, sheet.batchNo, "album"),
      ScanAuthError
    );

    await deletePurchase(userId, collectionId, purchaseId);
  });

  // ── Picking a piece by clicking it (#1196) ───────────────────────────────────────────────────
  //
  // The **wiring** once more: that `pickBox` authorizes, reads the retained original rather than
  // the view, answers in the sheet's own pixels, and says nothing rather than guessing when the
  // point is not on a piece. Whether a click lands on the right edges of a real stamp is measured
  // against real scans in `tests/unit/scan-detect.test.ts`, where it is checked against the very
  // boxes the pass proposes.

  it("picks the piece under a point, in the sheet's own pixels", async () => {
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);

    for (const drawn of FRONT_BOXES) {
      const picked = await pickBox(userId, collectionId, sheet.id, {
        x: drawn.x + drawn.w / 2,
        y: drawn.y + drawn.h / 2,
      });
      assert.ok(picked, `no box came back for a point inside ${JSON.stringify(drawn)}`);
      // Holds the piece it was clicked on, edge for edge as the proposal does, and measured on
      // the original rather than on the view — a box measured on the view would put the crop wrong
      // on every card wider than the pipeline's cap.
      assert.ok(
        picked.x <= drawn.x &&
          picked.y <= drawn.y &&
          picked.x + picked.w >= drawn.x + drawn.w &&
          picked.y + picked.h >= drawn.y + drawn.h,
        `${JSON.stringify(picked)} does not contain ${JSON.stringify(drawn)}`
      );
      assert.ok(picked.x + picked.w <= SHEET_W && picked.y + picked.h <= SHEET_H);
    }

    // And it is an ordinary box afterwards: the commit cannot tell one from a drawn or a proposed
    // one, which is the whole of what "a box from a click is an ordinary box" means.
    const boxes: Box[] = [];
    for (const drawn of FRONT_BOXES) {
      const picked = await pickBox(userId, collectionId, sheet.id, {
        x: drawn.x + drawn.w / 2,
        y: drawn.y + drawn.h / 2,
      });
      if (picked) boxes.push(picked);
    }
    const report = await commitCut(userId, collectionId, sheet.id, boxes);
    assert.equal(report.created, FRONT_BOXES.length);

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("answers with nothing when the point is on the bare card", async () => {
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);

    // Between the first two rectangles, and in a corner — both bare ground, and a box at either
    // would be the failure this refuses over: one that looks right and is found after the card has
    // been cut up.
    assert.equal(await pickBox(userId, collectionId, sheet.id, { x: 1200, y: 700 }), null);
    assert.equal(await pickBox(userId, collectionId, sheet.id, { x: 40, y: 40 }), null);

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("refuses to pick on someone else's scan", async () => {
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);

    await assert.rejects(
      () => pickBox("someone-else", collectionId, sheet.id, { x: 500, y: 700 }),
      ScanAuthError
    );

    await deletePurchase(userId, collectionId, purchaseId);
  });

  it("refuses to propose a cut on someone else's scan", async () => {
    const purchaseId = await newOrder();
    const sheet = await uploadFront(purchaseId);

    await assert.rejects(() => proposeCut("someone-else", collectionId, sheet.id), ScanAuthError);

    await deletePurchase(userId, collectionId, purchaseId);
  });
});
