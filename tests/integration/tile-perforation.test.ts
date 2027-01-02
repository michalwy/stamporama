import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "./owner-db";
import { createPurchase } from "../../src/lib/purchases";
import { backfillTilePerforations, fillTilePerforations } from "../../src/lib/scan-perforation-backfill";
import { updateScanningProfile } from "../../src/lib/scanning-profiles";
import { commitCut, listScans, turnTileSide, uploadSheet } from "../../src/lib/scan-sheets";
import { discardTile, setTilePerforation } from "../../src/lib/scan-tiles";
import type { Box } from "../../src/lib/scan-boxes";
import { perforationOfTile, perforationText, parseStoredPerforation, tilePerforation } from "../../src/lib/tile-perforation";
import { drawStamp, teeth, type DrawnStamp } from "../fixtures/drawn-stamp";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-tile-perforation-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

// **A tile's perforation (#3805), from a real scan to the tile.** A card of stamps drawn with a known
// perforation is uploaded and cut, and what each tile then says is compared with what was drawn: at
// the cut, after a turn, and filled in at start for tiles that were there before.

const ts = Date.now();
const DPI = 600;
const PER_MM = DPI / 25.4;

describe("a tile's perforation, read from its scan (#3805)", () => {
  let userId: string;
  let collectionId: string;
  let profileId: string;
  let purchaseId: string;
  let card: Buffer;
  let boxes: Box[];

  const STAMPS: DrawnStamp[] = [
    { width: teeth(12, 11.5), height: teeth(14, 11), horizontal: 11.5, vertical: 11 },
    { width: teeth(13, 14), height: teeth(16, 14.25), horizontal: 14, vertical: 14.25 },
    { width: 20, height: 24, horizontal: null, vertical: null },
  ];

  async function png(stamp: DrawnStamp): Promise<{ input: Buffer; width: number; height: number }> {
    const { data, width, height } = drawStamp({ ...stamp, perMm: PER_MM });
    const input = await sharp(data as Uint8Array, { raw: { width, height, channels: 3 } }).png().toBuffer();
    return { input, width, height };
  }

  async function uploadAndCut(source: Buffer, of: Box[]) {
    const sheet = await uploadSheet(
      userId,
      { collectionId, purchaseId },
      { source, mime: "image/png", side: "front" }
    );
    await commitCut(userId, collectionId, sheet.id, of);
    return prisma.scanTile.findMany({ where: { frontSheetId: sheet.id }, orderBy: { position: "asc" } });
  }

  const scale = { x: DPI, y: DPI };
  const said = (tile: Parameters<typeof perforationOfTile>[0]) => perforationText(perforationOfTile(tile, scale));
  const tileNow = (id: string) => prisma.scanTile.findUniqueOrThrow({ where: { id } });

  before(async () => {
    userId = `test-user-tileperf-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User tileperf-${ts}`,
        email: `test-tileperf-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-tileperf-${ts}`, name: "Perforations", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    profileId = (await prisma.scanningProfile.create({ data: { collectionId, name: "Scanner", nominalDpi: DPI } })).id;
    await prisma.collection.update({ where: { id: collectionId }, data: { defaultScanningProfileId: profileId } });
    purchaseId = (await createPurchase(userId, collectionId, { currency: "EUR", purchasedAt: "2027-01-02" })).id;

    const drawn = await Promise.all(STAMPS.map(png));
    let left = 20;
    boxes = drawn.map(({ width, height }) => {
      const box = { x: left, y: 20, w: width, h: height };
      left += width + 20;
      return box;
    });
    card = await sharp({
      create: { width: left, height: Math.max(...drawn.map((d) => d.height)) + 40, channels: 3, background: { r: 24, g: 24, b: 24 } },
    })
      .composite(drawn.map(({ input }, i) => ({ input, left: boxes[i].x, top: boxes[i].y })))
      .png()
      .toBuffer();
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  it("is on every tile as soon as its card is cut", async () => {
    const tiles = await uploadAndCut(card, boxes);
    assert.deepEqual(tiles.map(said), ["11½ x 11", "14 x 14¼", "imperf"]);
    const first = perforationOfTile(tiles[0], scale);
    assert.ok(first.kind === "gauge" && first.type === "comb_or_harrow" && first.horizontal.kind === "gauge" && first.horizontal.sure);
  });

  it("comes with the order's scans, at the scale of each tile's own card, for the tiles still to be identified (#3806)", async () => {
    const tiles = await uploadAndCut(card, boxes);
    const listed = async () => {
      const { batches } = await listScans(userId, { collectionId, purchaseId });
      const shown = new Map(batches.flatMap((b) => b.tiles).map((t) => [t.id, t.perforation]));
      return tiles.map((t) => shown.get(t.id));
    };
    assert.deepEqual(
      (await listed()).map((p) => p && perforationText(p)),
      ["11½ x 11", "14 x 14¼", "imperf"]
    );
    await setTilePerforation(userId, collectionId, tiles[0].id, "comb 11½");
    await discardTile(userId, collectionId, tiles[1].id);
    // The card's own profile, not the collection's default: 2% off is a calibrated scanner.
    const calibrated = await prisma.scanningProfile.create({
      data: { collectionId, name: "Another scanner", nominalDpi: Math.round(DPI * 1.02) },
    });
    await prisma.scanSheet.updateMany({
      where: { id: tiles[2].frontSheetId! },
      data: { scanningProfileId: calibrated.id },
    });
    const [corrected, discarded, imperforate] = await listed();
    assert.deepEqual(corrected, tilePerforation(null, "comb 11½", null));
    assert.equal(discarded, null);
    assert.equal(imperforate?.kind, "imperforate");
    await prisma.scanSheet.updateMany({ where: { id: tiles[2].frontSheetId! }, data: { scanningProfileId: null } });
    await setTilePerforation(userId, collectionId, tiles[0].id, null);
    await prisma.scanningProfile.delete({ where: { id: calibrated.id } });
  });

  it("is read again when the front is turned, and a correction changes its axes with it", async () => {
    const [tile] = await uploadAndCut(card, boxes);
    await setTilePerforation(userId, collectionId, tile.id, "comb 11½ x 11");
    await turnTileSide(userId, collectionId, tile.id, "front", 90);
    const turned = await tileNow(tile.id);
    assert.equal(turned.perforationCorrection, "comb 11 x 11½");
    assert.equal(said({ ...turned, perforationCorrection: null }), "11 x 11½");
    await turnTileSide(userId, collectionId, tile.id, "front", 270);
    assert.equal((await tileNow(tile.id)).perforationCorrection, "comb 11 x 11½", "a half turn moves no axis");
    await turnTileSide(userId, collectionId, tile.id, "front", 0);
    const upright = await tileNow(tile.id);
    assert.equal(upright.perforationCorrection, "comb 11½ x 11");
    assert.equal(said({ ...upright, perforationCorrection: null }), "11½ x 11");
  });

  it("takes the collector's word only where it can be compared, and gives the reading back when it is cleared", async () => {
    const [tile] = await uploadAndCut(card, boxes);
    await assert.rejects(setTilePerforation(userId, collectionId, tile.id, "about 12"), /as a catalogue does/);
    await setTilePerforation(userId, collectionId, tile.id, " 12  x 11½ ");
    assert.equal(said(await tileNow(tile.id)), "12 x 11½");
    await setTilePerforation(userId, collectionId, tile.id, null);
    assert.equal(said(await tileNow(tile.id)), "11½ x 11");
    await assert.rejects(setTilePerforation(`${userId}-other`, collectionId, tile.id, "12"), /not found|denied/i);
    await discardTile(userId, collectionId, tile.id);
    await assert.rejects(setTilePerforation(userId, collectionId, tile.id, "12"));
  });

  it("is filled in at start for open tiles that have none, once, and as the cut reads it", async () => {
    const tiles = await uploadAndCut(card, boxes);
    await discardTile(userId, collectionId, tiles[2].id);
    await prisma.scanTile.updateMany({
      where: { id: { in: tiles.map((t) => t.id) } },
      data: { frontPerforation: Prisma.DbNull },
    });
    const report = await backfillTilePerforations();
    assert.ok(report.read >= 2, JSON.stringify(report));
    assert.deepEqual((await tileNow(tiles[0].id)).frontPerforation, tiles[0].frontPerforation);
    assert.deepEqual((await tileNow(tiles[1].id)).frontPerforation, tiles[1].frontPerforation);
    assert.equal((await tileNow(tiles[2].id)).frontPerforation, null, "a discarded tile is nobody's question");
    assert.deepEqual(await fillTilePerforations(collectionId), { read: 0, unreadable: 0 });
  });

  it("keeps that a picture says nothing, and does not read it again", async () => {
    const white = await png({ ...STAMPS[0], background: 240 });
    const light = await sharp({ create: { width: white.width + 40, height: white.height + 40, channels: 3, background: "#f4f4f4" } })
      .composite([{ input: white.input, left: 20, top: 20 }])
      .png()
      .toBuffer();
    const [tile] = await uploadAndCut(light, [{ x: 20, y: 20, w: white.width, h: white.height }]);
    assert.equal(parseStoredPerforation(tile.frontPerforation)?.sides, null);
    assert.equal(perforationOfTile(tile, scale).kind, "unreadable");
    assert.deepEqual(await fillTilePerforations(collectionId), { read: 0, unreadable: 0 });
  });

  it("is corrected by a calibration, and read again at another resolution", async () => {
    const [tile] = await uploadAndCut(card, boxes);
    const gaugeAt = (row: typeof tile, dpi: number) => {
      const got = perforationOfTile(row, { x: dpi, y: dpi });
      return got.kind === "gauge" && got.horizontal.kind === "gauge" ? got.horizontal.gauge : null;
    };
    assert.ok(Math.abs(gaugeAt(tile, DPI * 1.02)! - 11.5 * 1.02) < 0.05);

    // The profile said 600 and the card was scanned at 700: the same pixels are a smaller stamp.
    await updateScanningProfile(userId, collectionId, profileId, { nominalDpi: 700 });
    assert.equal(perforationOfTile(tile, { x: 700, y: 700 }).kind, "unmeasured");
    const filled = await fillTilePerforations(collectionId);
    assert.ok(filled.read > 0 && filled.unreadable === 0, JSON.stringify(filled));
    assert.ok(Math.abs(gaugeAt(await tileNow(tile.id), 700)! - (11.5 * 700) / 600) < 0.06);
    await updateScanningProfile(userId, collectionId, profileId, { nominalDpi: DPI });
    await fillTilePerforations(collectionId);
  });

  it("gives no figure to a scan nobody stated a resolution for", async () => {
    await prisma.collection.update({ where: { id: collectionId }, data: { defaultScanningProfileId: null } });
    try {
      const [tile] = await uploadAndCut(card, boxes);
      assert.equal(tile.frontPerforation, null);
      await fillTilePerforations(collectionId);
      assert.equal((await tileNow(tile.id)).frontPerforation, null);
    } finally {
      await prisma.collection.update({ where: { id: collectionId }, data: { defaultScanningProfileId: profileId } });
    }
  });
});
