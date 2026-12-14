import { describe, it, before, after } from "node:test";
import { ConditionRequiredError } from "../../src/lib/item-condition";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "../../src/lib/db";
import { createItem, freePhotoSlotsWhere, getPurchaseIntakePage } from "../../src/lib/items";
import { listReplaceableCopies, listReplacements, recordReplacement } from "../../src/lib/replacements";
import {
  canTakeTileRoles,
  photoRolesPresent,
  type TilePhotoRole,
} from "../../src/lib/tile-photo-roles";
import { createLot, getPurchaseDetail } from "../../src/lib/lots";
import { createPurchase } from "../../src/lib/purchases";
import {
  ScanValidationError,
  commitCut,
  countParkedTiles,
  listScans,
  recutBatch,
  uploadSheet,
} from "../../src/lib/scan-sheets";
import { sharedVariantParent } from "../../src/lib/tile-candidates";
import {
  carriedStampAnswers,
  historyRowRepeats,
  identifyHistory,
} from "../../src/lib/tile-identify-history";
import {
  addTileCandidate,
  assignTileToCopy,
  discardTile,
  discardTiles,
  identifyTileAsNewCopy,
  identifyTilesAsChecklistStamps,
  identifyTilesAsNewCopies,
  noteTile,
  parkTile,
  parkTiles,
  reidentifyTileCopy,
  removeTileCandidate,
  returnTilesToQueue,
} from "../../src/lib/scan-tiles";
import type { Box } from "../../src/lib/scan-boxes";
import {
  assignInTurn,
  runCorrectionFormFields,
  runCorrectionOf,
  runSharedFromRepeat,
  type IssueRunIdentification,
  type RunCopyDetails,
} from "../../src/lib/issue-run";
import { tileReidentificationFromForm } from "../../src/lib/tile-identify-form";
import {
  getChecklistsForIssue,
  getOneStampRun,
  getRunChecklist,
  listSpanningChecklists,
  setChecklistStamps,
} from "../../src/lib/checklists";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-scan-tiles-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

// Identifying scan tiles into copies (#567, ADR-0033). The cut itself is #566's and is covered in
// `scan-sheet-ingest.test.ts`; what is pinned here is the three ends a tile can reach, and the two
// facts that are invisible once wrong:
//
//   - **the images move, they are never copied** — the copy gets the tile's very `Photo` rows, so
//     a byte-copying regression would show up as two rows with two storage keys;
//   - **a re-cut keeps the copy** — #566 wrote a guard before the state existed, a real
//     identification first armed it here, and since #2055 the re-cut goes around the copy instead;
//
// plus the batch stamp #578 will read, the discard that survives as evidence, and a tile whose
// stamp is on none of a settled auction sale's lines.
//
// Since #586 a tile belongs to the **order**, which is what the assign candidates are drawn from
// and what makes *which lot* a question identification has to answer — silently on a purchase with
// one lot, by being told on a purchase with several, and never by guessing.

describe("identifying scan tiles into copies (#567)", () => {
  let userId: string;
  let collectionId: string;
  let conditionId: string;
  let mintConditionId: string;
  let certificateStatusId: string;
  let formatId: string;
  let stampId: string;
  let describedStampId: string;
  /** A base stamp with two watermark variants under it, and a stamp in another collection — the
   * three a parked tile's shortlist (#607) is tested against: what the correction fires on, and
   * what a candidate may not be. */
  let baseStampId: string;
  let variantAId: string;
  let variantBId: string;
  let foreignStampId: string;
  /** Michel — the catalogue a checklist's hand-set order is compared against (#1225). */
  let vendorId: string;

  const SHEET_W = 1200;
  const SHEET_H = 600;
  const BOXES: Box[] = [
    { x: 50, y: 50, w: 200, h: 300 },
    { x: 500, y: 50, w: 200, h: 300 },
  ];

  /** A black card with two coloured rectangles on it — the shape of every card scan. */
  async function card(): Promise<Buffer> {
    return sharp({
      create: { width: SHEET_W, height: SHEET_H, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .composite(
        await Promise.all(
          BOXES.map(async (box, i) => ({
            input: await sharp({
              create: {
                width: box.w,
                height: box.h,
                channels: 3,
                background: { r: 200 - i * 100, g: 40, b: 40 + i * 100 },
              },
            })
              .png()
              .toBuffer(),
            left: box.x,
            top: box.y,
          }))
        )
      )
      .png()
      .toBuffer();
  }

  /** A parcel with one lot on it — the stockbook case, which must keep asking nothing. */
  async function newOrder(): Promise<{ purchaseId: string; lotId: string }> {
    const purchase = await createPurchase(userId, collectionId, {
      currency: "EUR",
      purchasedAt: "2026-02-01",
    });
    return { purchaseId: purchase.id, lotId: await createLot(userId, purchase.id, 100) };
  }

  /** An order with one cut batch of two tiles, in reading order. */
  async function orderWithTiles(): Promise<{
    purchaseId: string;
    lotId: string;
    tileIds: string[];
  }> {
    const { purchaseId, lotId } = await newOrder();
    const sheet = await uploadSheet(userId, { purchaseId }, {
      source: await card(),
      mime: "image/png",
      side: "front",
    });
    await commitCut(userId, sheet.id, BOXES);
    const tiles = await prisma.scanTile.findMany({
      where: { purchaseId },
      orderBy: { position: "asc" },
      select: { id: true },
    });
    return { purchaseId, lotId, tileIds: tiles.map((t) => t.id) };
  }

  before(async () => {
    const ts = Date.now();
    userId = `test-user-tiles-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User tiles-${ts}`,
        email: `test-tiles-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const col = await prisma.collection.create({
      data: {
        slug: `col-tiles-${ts}`,
        name: `Collection tiles-${ts}`,
        baseCurrency: "EUR",
        ownerId: userId,
      },
    });
    collectionId = col.id;
    conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
      })
    ).id;
    // The dictionaries a **re-identification** re-answers (the condition step asks all of them, so
    // the correction has to be able to say all of them): a second condition to move to, a
    // certificate to put on and take off again, and a format that says the piece is not a single.
    mintConditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Mint", abbreviation: "**", sortOrder: 1 },
      })
    ).id;
    certificateStatusId = (
      await prisma.certificateStatus.create({
        data: { collectionId, name: "Certified", abbreviation: "cert", sortOrder: 0 },
      })
    ).id;
    formatId = (
      await prisma.stampFormat.create({
        data: { collectionId, name: "Pair", abbreviation: "pair", sortOrder: 0 },
      })
    ).id;
    stampId = (await prisma.stamp.create({ data: { collectionId, name: "Tile stamp" } })).id;
    describedStampId = (
      await prisma.stamp.create({ data: { collectionId, name: "Described stamp" } })
    ).id;

    // *It is Mi 200, but watermark A or B?* — the case #607's correction is about. The subtype is
    // what makes the children **effective** variants (ADR-0010), which is the whole condition.
    vendorId = (
      await prisma.catalogVendor.create({
        data: { collectionId, name: "Michel", abbreviation: "Mi" },
      })
    ).id;
    const watermark = await prisma.stampSubtype.create({
      data: { collectionId, name: "Watermark", actsAsVariant: true, sortOrder: 0 },
    });
    baseStampId = (
      await prisma.stamp.create({
        data: {
          collectionId,
          name: "Birds",
          catalogNumbers: { create: { catalogVendorId: vendorId, number: "200" } },
        },
      })
    ).id;
    const variant = async (number: string) =>
      (
        await prisma.stamp.create({
          data: {
            collectionId,
            parentId: baseStampId,
            subtypeId: watermark.id,
            catalogNumbers: { create: { catalogVendorId: vendorId, number } },
          },
        })
      ).id;
    variantAId = await variant("200a");
    variantBId = await variant("200b");

    const otherCollection = await prisma.collection.create({
      data: {
        slug: `col-tiles-other-${ts}`,
        name: `Other collection tiles-${ts}`,
        baseCurrency: "EUR",
        ownerId: userId,
      },
    });
    foreignStampId = (
      await prisma.stamp.create({
        data: { collectionId: otherCollection.id, name: "Another collection's stamp" },
      })
    ).id;
  });

  after(async () => {
    // Sales first: `AuctionLotLine.stampId` is `Restrict`, so a line still describing a stamp
    // blocks the collection delete that would cascade that stamp away.
    await prisma.auctionSale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  it("moves the tile's own photo rows onto the copy it creates, without copying bytes", async () => {
    const { purchaseId, lotId, tileIds } = await orderWithTiles();
    const before = await prisma.photo.findMany({
      where: { tileId: tileIds[0] },
      select: { id: true, storageKey: true },
    });
    assert.equal(before.length, 1, "the front crop is one photo row");

    const outcome = await identifyTileAsNewCopy(userId, tileIds[0], { stampId, conditionId });

    // The same row, under a new owner — not a second row and not a second set of bytes. This is
    // what ADR-0033 §2 bought by making a tile's crops `Photo` rows in the first place.
    const after = await prisma.photo.findMany({
      where: { itemId: outcome.itemId },
      select: { id: true, storageKey: true, tileId: true, role: true, sortOrder: true },
    });
    assert.equal(after.length, 1);
    assert.equal(after[0].id, before[0].id);
    assert.equal(after[0].storageKey, before[0].storageKey);
    assert.equal(after[0].tileId, null);
    assert.equal(after[0].role, "front");
    assert.equal(after[0].sortOrder, 0);
    assert.equal(await prisma.photo.count({ where: { tileId: tileIds[0] } }), 0);

    const tile = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[0] } });
    assert.equal(tile.state, "consumed");
    assert.equal(tile.itemId, outcome.itemId);

    // …and the card's strip can still draw the tile, because the read points it at the photo's new
    // owner. A consumed tile used to render an empty square while a discarded one kept its image —
    // the tile that went well looking more broken than the one that became nothing.
    const { batches } = await listScans(userId, { purchaseId });
    const consumed = batches[0].tiles.find((t) => t.id === tileIds[0]);
    assert.equal(consumed?.frontPhotoId, null, "the tile itself no longer owns a photo");
    assert.equal(
      consumed?.item?.frontPhotoId,
      before[0].id,
      "the same row, under its new owner — nothing was copied and nothing was lost"
    );
    // …and enough of the copy to recognise it (#584), since the tile's own dialog is where a
    // consumed tile is inspected now that clicking one no longer leaves for the copy.
    assert.equal(consumed?.item?.stampName, "Tile stamp");
    assert.equal(consumed?.item?.conditionAbbreviation, "U");
    // The numbers travel with their vendor so the client can prefix them (#757), and the issue and
    // its area come along to key the lookup — both null for a stamp reported under no issue.
    assert.deepEqual(consumed?.item?.catalogNumbers, []);
    assert.equal(consumed?.item?.issueId, null);
    assert.equal(consumed?.item?.collectionAreaId, null);
    assert.equal(consumed?.item?.backPhotoId, null, "this card was never turned over");
    // …and what the identification history repeats and orders itself by (#757): the lot the copy's
    // money came from, and the copy's own creation, which is the identification's time — a tile
    // carries no `consumedAt`, and consuming one *is* creating this row.
    assert.equal(consumed?.item?.lotId, lotId);
    assert.equal(
      consumed?.item?.createdAt,
      (await prisma.item.findUniqueOrThrow({ where: { id: outcome.itemId } })).createdAt.toISOString()
    );

    // The copy is an ordinary intake copy: linked to the lot, not yet in the collection.
    const item = await prisma.item.findUniqueOrThrow({ where: { id: outcome.itemId } });
    assert.equal(item.lotId, lotId);
    assert.equal(item.stampId, stampId);
    assert.equal(item.deliveryState, "ordered");
    assert.equal(item.inCollection, false);
  });

  it("identifies several tiles as one stamp, and every copy keeps its own pictures (#596)", async () => {
    const { purchaseId, lotId, tileIds } = await orderWithTiles();
    // The photo row each tile owns *before* the pass, so the pairing can be checked afterwards
    // rather than merely the count of rows that moved.
    const frontBefore = new Map<string, string>();
    for (const tileId of tileIds) {
      const photo = await prisma.photo.findFirstOrThrow({
        where: { tileId, role: "front" },
        select: { id: true },
      });
      frontBefore.set(tileId, photo.id);
    }

    const outcomes = await identifyTilesAsNewCopies(userId, tileIds, { stampId, conditionId });
    assert.equal(outcomes.length, 2, "one copy per tile, and not one copy for the run");

    // **The thing a naive implementation gets wrong.** These are two photographs of two pieces of
    // paper: tile *i*'s own crop is on copy *i*, and no copy points at another tile's picture.
    for (const [i, tileId] of tileIds.entries()) {
      const photos = await prisma.photo.findMany({
        where: { itemId: outcomes[i].itemId },
        select: { id: true },
      });
      assert.deepEqual(
        photos.map((p) => p.id),
        [frontBefore.get(tileId)],
        `copy ${i} carries tile ${i}'s own photo row`
      );
      const tile = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileId } });
      assert.equal(tile.state, "consumed");
      assert.equal(tile.itemId, outcomes[i].itemId);
    }

    // One intake, so the internal numbers are one consecutive range in card order — the copies read
    // in the same order as the strip they came from.
    assert.equal(outcomes[1].itemNo, outcomes[0].itemNo + 1);

    // Ordinary intake copies of the one stamp, on the one lot.
    const items = await prisma.item.findMany({
      where: { id: { in: outcomes.map((o) => o.itemId) } },
      select: { lotId: true, stampId: true, conditionId: true, deliveryState: true },
    });
    assert.equal(items.length, 2);
    assert.ok(items.every((it) => it.lotId === lotId && it.stampId === stampId));
    assert.ok(items.every((it) => it.conditionId === conditionId));

    // The batch's last tile left the queue, so #578's retention sweep has its stamp.
    const sheets = await prisma.scanSheet.findMany({ where: { purchaseId }, select: { batchDoneAt: true } });
    assert.ok(sheets.every((s) => s.batchDoneAt != null));
  });

  it("creates and numbers the copies in the order the tiles were ticked, not the card's (#2526)", async () => {
    const { tileIds } = await orderWithTiles();
    // Tile 2 ticked first, tile 1 second — the order the dialog now hands the write.
    const ticked = [tileIds[1], tileIds[0]];
    const outcomes = await identifyTilesAsNewCopies(userId, ticked, { stampId, conditionId });

    for (const [i, tileId] of ticked.entries()) {
      const tile = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileId } });
      assert.equal(tile.itemId, outcomes[i].itemId, `the ${i + 1}. ticked tile became the ${i + 1}. copy`);
    }
    // The copy from tile 2 is created before, and numbered below, the copy from tile 1.
    assert.equal(outcomes[1].itemNo, outcomes[0].itemNo + 1);
  });

  it("refuses the whole pass before creating anything when one tile cannot be worked (#596)", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    await discardTile(userId, tileIds[1]);
    const copiesBefore = await prisma.item.count({ where: { lot: { purchaseId } } });

    // A stale strip in a second tab costs a sentence, never a half-done identification: the tiles
    // are all checked before a copy exists, so the tile that *could* have been worked is untouched.
    await assert.rejects(
      () => identifyTilesAsNewCopies(userId, tileIds, { stampId, conditionId }),
      ScanValidationError
    );
    assert.equal(await prisma.item.count({ where: { lot: { purchaseId } } }), copiesBefore);
    const first = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[0] } });
    assert.equal(first.state, "unidentified");

    // The same tile named twice would give the second copy no images at all — the first having
    // taken them — so it is refused rather than resolved.
    await assert.rejects(
      () => identifyTilesAsNewCopies(userId, [tileIds[0], tileIds[0]], { stampId, conditionId }),
      ScanValidationError
    );
    assert.equal(await prisma.item.count({ where: { lot: { purchaseId } } }), copiesBefore);
  });

  it("re-cuts around a tile that has become a copy, and keeps the copy's image", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    const copy = await identifyTileAsNewCopy(userId, tileIds[0], { stampId, conditionId });
    const photo = await prisma.photo.findFirstOrThrow({ where: { itemId: copy.itemId } });

    // Until #2055 a genuine identification refused the whole re-cut. Now the copy's tile stays —
    // its `Photo` row is the copy's front — and only the tile still waiting goes.
    await recutBatch(userId, { purchaseId }, 1);
    const left = await prisma.scanTile.findMany({ where: { purchaseId } });
    assert.deepEqual(
      left.map((t) => t.id),
      [tileIds[0]]
    );
    const kept = await prisma.photo.findUniqueOrThrow({ where: { id: photo.id } });
    assert.equal(kept.itemId, copy.itemId);

    // With every tile a copy, there is nothing left to re-cut.
    await assert.rejects(() => recutBatch(userId, { purchaseId }, 1), ScanValidationError);
  });

  it("gives a tile's images to a copy that already exists, and refuses an occupied slot", async () => {
    const { lotId, tileIds } = await orderWithTiles();
    // The auction path: a copy identified at settlement, wanting photographs rather than a stamp.
    const settledCopy = await identifyTileAsNewCopy(userId, tileIds[0], { stampId, conditionId });

    // The second tile onto the same copy: its front slot is taken, so this is refused by name
    // rather than filed somewhere the front is not looked for.
    await assert.rejects(
      () => assignTileToCopy(userId, tileIds[1], settledCopy.itemId),
      ScanValidationError
    );

    // A copy with no photos takes it.
    const bare = await prisma.item.create({
      data: {
        collectionId,
        itemNo: 90_001,
        stampId,
        conditionId,
        lotId,
        deliveryState: "ordered",
      },
      select: { id: true },
    });
    const photoId = (
      await prisma.photo.findFirstOrThrow({ where: { tileId: tileIds[1] } })
    ).id;
    const outcome = await assignTileToCopy(userId, tileIds[1], bare.id);
    assert.equal(outcome.itemId, bare.id);
    const moved = await prisma.photo.findUniqueOrThrow({ where: { id: photoId } });
    assert.equal(moved.itemId, bare.id);
    assert.equal(moved.tileId, null);
  });

  it("saves the franking and the piece's own method with the copy it creates (#2359, #2369)", async () => {
    const { tileIds } = await orderWithTiles();
    const own = await identifyTileAsNewCopy(userId, tileIds[0], {
      stampId,
      conditionId,
      franking: "not_posted",
      valuationMethod: "fischer",
    });
    const asInherited = await identifyTileAsNewCopy(userId, tileIds[1], {
      stampId,
      conditionId,
      valuationMethod: null,
    });
    const rows = await prisma.item.findMany({
      where: { id: { in: [own.itemId, asInherited.itemId] } },
      select: { id: true, franking: true, valuationMethod: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    assert.deepEqual(byId.get(own.itemId), {
      id: own.itemId,
      franking: "not_posted",
      valuationMethod: "fischer",
    });
    assert.deepEqual(byId.get(asInherited.itemId), {
      id: asInherited.itemId,
      franking: "rate_correct",
      valuationMethod: null,
    });
  });

  it("gives every copy of a pass the value modifier the step was given, note and all (#2398)", async () => {
    const { tileIds } = await orderWithTiles();
    const outcomes = await identifyTilesAsNewCopies(userId, tileIds, {
      stampId,
      conditionId,
      valueModifier: { percent: 200, amount: "-1.50", note: "Stempel Danzig" },
    });
    const rows = await prisma.item.findMany({
      where: { id: { in: outcomes.map((o) => o.itemId) } },
      select: { valueModifierPercent: true, valueModifierAmount: true, valueModifierNote: true },
    });
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.equal(row.valueModifierPercent, 200);
      assert.equal(row.valueModifierAmount?.toFixed(2), "-1.50");
      assert.equal(row.valueModifierNote, "Stempel Danzig");
    }

    // None given is none — nothing is carried over from the pass before.
    const [next] = await identifyTilesAsNewCopies(userId, [(await orderWithTiles()).tileIds[0]], {
      stampId,
      conditionId,
    });
    const plain = await prisma.item.findUniqueOrThrow({
      where: { id: next.itemId },
      select: { valueModifierPercent: true, valueModifierAmount: true, valueModifierNote: true },
    });
    assert.deepEqual(plain, { valueModifierPercent: null, valueModifierAmount: null, valueModifierNote: null });
  });

  it("refuses a modifier that is none before a copy exists (#2398)", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    const before = await prisma.item.count({ where: { lot: { purchaseId } } });
    await assert.rejects(
      () =>
        identifyTilesAsNewCopies(userId, tileIds, {
          stampId,
          conditionId,
          valueModifier: { percent: 0, amount: null, note: null },
        }),
      /zero is no modifier/
    );
    assert.equal(await prisma.item.count({ where: { lot: { purchaseId } } }), before);
  });

  it("has nothing to show only when the copy itself was deleted", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    const outcome = await identifyTileAsNewCopy(userId, tileIds[0], { stampId, conditionId });
    await prisma.item.delete({ where: { id: outcome.itemId } });

    const { batches } = await listScans(userId, { purchaseId });
    const orphan = batches[0].tiles.find((t) => t.id === tileIds[0]);
    // `SetNull`, so the tile survives the copy — and stays `consumed`, because its images left with
    // the copy and there is nothing to go back to. This is the one square the card draws empty, and
    // it says why in words rather than looking like a failed image.
    assert.equal(orphan?.state, "consumed");
    assert.equal(orphan?.item, null);
    assert.equal(orphan?.frontPhotoId, null);
    // The tiles never renumber: position is how a tile is matched to the piece on the card.
    assert.deepEqual(
      batches[0].tiles.map((t) => t.position),
      [0, 1]
    );
  });

  it("identifies a consumed tile's copy again — the whole answer, not just the stamp", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    const outcome = await identifyTileAsNewCopy(userId, tileIds[0], {
      stampId: baseStampId,
      conditionId,
      certificateStatusId,
    });
    const photoId = (await prisma.photo.findFirstOrThrow({ where: { itemId: outcome.itemId } })).id;

    // The mistake caught on the card: it is the watermark variant, it is mint rather than used, it
    // is a pair, and the certificate belonged to the piece it was confused with. Being wrong about
    // which stamp this is is usually being wrong about what was read off it, which is why the
    // correction takes the identification's whole answer and not only its first field.
    const corrected = await reidentifyTileCopy(userId, tileIds[0], {
      stampId: variantAId,
      conditionId: mintConditionId,
      formatId,
      forSale: true,
    });
    assert.equal(corrected.itemId, outcome.itemId, "the same copy, corrected — never a second one");
    assert.equal(corrected.itemNo, outcome.itemNo);

    const item = await prisma.item.findUniqueOrThrow({
      where: { id: outcome.itemId },
      select: {
        stampId: true,
        conditionId: true,
        certificateStatusId: true,
        formatId: true,
        inCollection: true,
        forSale: true,
        lotId: true,
        itemNo: true,
      },
    });
    assert.equal(item.stampId, variantAId);
    assert.equal(item.conditionId, mintConditionId);
    assert.equal(item.formatId, formatId);
    assert.equal(item.forSale, true);
    assert.equal(item.inCollection, false);
    // A field left empty is the collector **clearing** it, not declining to answer: the step opens
    // on what the copy is, so the certificate that is no longer ticked has to come off.
    assert.equal(item.certificateStatusId, null);
    // What the identification never asked stays exactly as it was — the copy's number and the lot
    // its money comes from.
    assert.equal(item.itemNo, outcome.itemNo);
    assert.notEqual(item.lotId, null);

    // The images stay where they went — a correction is not a re-identification of the pictures.
    const photo = await prisma.photo.findUniqueOrThrow({ where: { id: photoId } });
    assert.equal(photo.itemId, outcome.itemId);

    // And the changed stamp is in the copy's refinement history, the same record the identical
    // correction made from the copies list leaves.
    const history = await prisma.itemVariantHistory.findMany({
      where: { itemId: outcome.itemId },
      select: { fromStampId: true, toStampId: true },
    });
    assert.deepEqual(history, [{ fromStampId: baseStampId, toStampId: variantAId }]);

    // The tile still says what it became, now naming the stamp it actually is.
    const { batches } = await listScans(userId, { purchaseId });
    const tile = batches[0].tiles.find((t) => t.id === tileIds[0]);
    assert.equal(tile?.state, "consumed");
    assert.equal(tile?.item?.stampId, variantAId);
    // …and carries what the correction's own condition step opens on next time.
    assert.equal(tile?.item?.conditionId, mintConditionId);
    assert.equal(tile?.item?.formatId, formatId);
  });

  it("corrects only what the piece is, never which lot the money came from", async () => {
    const { tileIds } = await orderWithTiles();
    const outcome = await identifyTileAsNewCopy(userId, tileIds[0], { stampId, conditionId });
    const before = await prisma.item.findUniqueOrThrow({
      where: { id: outcome.itemId },
      select: { lotId: true, deliveryState: true },
    });

    await reidentifyTileCopy(userId, tileIds[0], { stampId: variantBId, conditionId });

    const after = await prisma.item.findUniqueOrThrow({
      where: { id: outcome.itemId },
      select: { lotId: true, deliveryState: true },
    });
    // A copy takes its cost basis from a lot (ADR-0009 §3), so moving one between lots is a decision
    // about money and not about what the piece is. The correction asks no lot and moves none — nor
    // does it touch the delivery axis, which is about the parcel rather than the stamp.
    assert.equal(after.lotId, before.lotId);
    assert.equal(after.deliveryState, before.deliveryState);
  });

  it("refuses a correction on a tile that became no copy, or one whose copy is gone", async () => {
    const { tileIds } = await orderWithTiles();
    // Still waiting: there is nothing to correct, and identifying is the move.
    await assert.rejects(
      () => reidentifyTileCopy(userId, tileIds[0], { stampId, conditionId }),
      ScanValidationError
    );

    const outcome = await identifyTileAsNewCopy(userId, tileIds[1], { stampId, conditionId });
    // The condition step's own requirement, restated at the door: a loose stamp always has a
    // condition (only a piece has none, #2383), so a correction that dropped it would be a blank
    // where an answer is.
    await assert.rejects(
      () => reidentifyTileCopy(userId, tileIds[1], { stampId: variantAId, conditionId: "" }),
      ConditionRequiredError
    );
    // A stamp from another collection is refused by the copy write itself, so the tile path cannot
    // be a way around collection scoping.
    await assert.rejects(() =>
      reidentifyTileCopy(userId, tileIds[1], { stampId: foreignStampId, conditionId })
    );

    await prisma.item.delete({ where: { id: outcome.itemId } });
    // `SetNull` leaves the tile consumed with nothing behind it: there is no copy to re-answer and
    // no images to re-answer it with.
    await assert.rejects(
      () => reidentifyTileCopy(userId, tileIds[1], { stampId: variantBId, conditionId }),
      ScanValidationError
    );
  });

  it("offers only copies with a free front or back slot as assign candidates", async () => {
    const { purchaseId, lotId } = await newOrder();
    const photo = (role: "front" | "back") => ({
      role,
      storageBackend: "filesystem",
      storageKey: `test/${role}-${Math.random().toString(36).slice(2)}`,
      mime: "image/png",
      width: 10,
      height: 10,
      sizeBytes: 100,
    });
    const copy = async (itemNo: number, roles: ("front" | "back")[]) =>
      prisma.item.create({
        data: {
          collectionId,
          itemNo,
          stampId,
          conditionId,
          lotId,
          deliveryState: "ordered",
          photos: { create: roles.map(photo) },
        },
        select: { id: true },
      });

    const bare = await copy(91_001, []);
    const frontOnly = await copy(91_002, ["front"]);
    const backOnly = await copy(91_003, ["back"]);
    const complete = await copy(91_004, ["front", "back"]);

    // Read at the **order** level since #586: a card holds pieces of every lot in the parcel, so
    // narrowing the candidates to one lot's copies is what made most of a settlement unreachable
    // from the tile in front of the collector.
    const candidates = async (roles: TilePhotoRole[]) => {
      const { items } = await getPurchaseIntakePage(userId, collectionId, purchaseId, {
        freePhotoSlots: roles,
        pageSize: 100,
      });
      return new Set(items.map((i) => i.id));
    };

    // The rule is about the slots *this tile* needs, not about having any free slot. A front-only
    // tile cannot go onto a copy that merely lacks its back — the front is taken — and the looser
    // question offered exactly those, then the write refused them.
    assert.deepEqual(await candidates(["front"]), new Set([bare.id, backOnly.id]));
    assert.deepEqual(await candidates(["back"]), new Set([bare.id, frontOnly.id]));
    assert.deepEqual(await candidates(["front", "back"]), new Set([bare.id]));
    assert.ok(complete.id, "a fully photographed copy is never a candidate for anything");

    // Two expressions of one rule — the query fragment and the predicate the write refuses by — so
    // the test that matters is that they agree, over every role set and every copy.
    const rows = await prisma.item.findMany({
      where: { lotId },
      select: { id: true, photos: { select: { role: true } } },
    });
    for (const roles of [["front"], ["back"], ["front", "back"]] as TilePhotoRole[][]) {
      const viaSql = await prisma.item.findMany({
        where: { lotId, ...freePhotoSlotsWhere(roles) },
        select: { id: true },
      });
      assert.deepEqual(
        new Set(viaSql.map((i) => i.id)),
        new Set(rows.filter((r) => canTakeTileRoles(roles, r.photos)).map((r) => r.id)),
        `the query fragment and canTakeTileRoles agree for [${roles.join(",")}]`
      );
      assert.deepEqual(new Set(viaSql.map((i) => i.id)), await candidates(roles));
    }

    // And the distinction from `no-photos`, which is a different set: it would hide the copy whose
    // free slot is exactly the one a tile needs.
    const { items: noPhotos } = await getPurchaseIntakePage(userId, collectionId, purchaseId, {
      filter: "no-photos",
      pageSize: 100,
    });
    assert.deepEqual(noPhotos.map((i) => i.id), [bare.id]);
  });

  it("never offers a candidate the write would refuse", async () => {
    // The invariant behind the filter, asserted end to end rather than trusted: everything the list
    // returns for a real tile is something `assignTileToCopy` accepts.
    const { purchaseId, lotId, tileIds } = await orderWithTiles();
    const photo = (role: "front" | "back") => ({
      role,
      storageBackend: "filesystem",
      storageKey: `test/${role}-${Math.random().toString(36).slice(2)}`,
      mime: "image/png",
      width: 10,
      height: 10,
      sizeBytes: 100,
    });
    for (const [i, roles] of [[], ["front"], ["back"], ["front", "back"]].entries()) {
      await prisma.item.create({
        data: {
          collectionId,
          itemNo: 92_001 + i,
          stampId,
          conditionId,
          lotId,
          deliveryState: "ordered",
          photos: { create: (roles as ("front" | "back")[]).map(photo) },
        },
      });
    }

    // A front-only tile, which is what an unturned card produces.
    const tile = await prisma.scanTile.findUniqueOrThrow({
      where: { id: tileIds[0] },
      select: { photos: { select: { role: true } } },
    });
    const roles = photoRolesPresent(tile.photos);
    assert.deepEqual(roles, ["front"]);

    const { items } = await getPurchaseIntakePage(userId, collectionId, purchaseId, {
      freePhotoSlots: roles,
      pageSize: 100,
    });
    assert.ok(items.length > 0, "there is something to prove");
    // Every one of them accepts the tile. Assigning consumes it, so each candidate is checked
    // against its own tile-shaped copy of the question rather than by assigning four times.
    for (const candidate of items) {
      assert.equal(
        canTakeTileRoles(roles, candidate.photos),
        true,
        `copy ${candidate.itemNo} was offered, so the write must accept it`
      );
    }
    // …and the first one really does go through, which is what ties the predicate to the write.
    await assignTileToCopy(userId, tileIds[0], items[0].id);
  });

  it("takes a copy on any lot of the order, and refuses one from another order", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();

    // The settlement case, and the whole reason for #586: a second lot on the *same* parcel, whose
    // copy is on the same card. The old same-lot rule refused exactly this.
    const sibling = await createLot(userId, purchaseId, 40);
    const onSibling = await prisma.item.create({
      data: {
        collectionId,
        itemNo: 90_003,
        stampId,
        conditionId,
        lotId: sibling,
        deliveryState: "ordered",
      },
      select: { id: true },
    });
    const outcome = await assignTileToCopy(userId, tileIds[0], onSibling.id);
    assert.equal(outcome.itemId, onSibling.id);

    // A different parcel is still a refusal: the copy never came out of this envelope.
    const elsewhere = await newOrder();
    const stranger = await prisma.item.create({
      data: {
        collectionId,
        itemNo: 90_002,
        stampId,
        conditionId,
        lotId: elsewhere.lotId,
        deliveryState: "ordered",
      },
      select: { id: true },
    });
    await assert.rejects(
      () => assignTileToCopy(userId, tileIds[1], stranger.id),
      ScanValidationError
    );
  });

  it("asks for a lot only when the order has more than one", async () => {
    // One lot answers it silently — the stockbook case, which had no such question before the
    // re-parenting and must not gain one.
    const single = await orderWithTiles();
    const copy = await identifyTileAsNewCopy(userId, single.tileIds[0], { stampId, conditionId });
    const item = await prisma.item.findUniqueOrThrow({ where: { id: copy.itemId } });
    assert.equal(item.lotId, single.lotId);

    // A second lot makes it unanswerable from the card, so it is refused rather than guessed: a
    // guess here files a stamp against the wrong money, which is why a default lot on the batch
    // was rejected too.
    const second = await createLot(userId, single.purchaseId, 40);
    await assert.rejects(
      () => identifyTileAsNewCopy(userId, single.tileIds[1], { stampId, conditionId }),
      ScanValidationError
    );

    // Told which, it lands there.
    const onSecond = await identifyTileAsNewCopy(userId, single.tileIds[1], {
      lotId: second,
      stampId,
      conditionId,
    });
    assert.equal(
      (await prisma.item.findUniqueOrThrow({ where: { id: onSecond.itemId } })).lotId,
      second
    );
  });

  it("refuses a lot from another order, which is what a stale remembered answer looks like", async () => {
    const { tileIds } = await orderWithTiles();
    const elsewhere = await newOrder();
    await assert.rejects(
      () =>
        identifyTileAsNewCopy(userId, tileIds[0], {
          lotId: elsewhere.lotId,
          stampId,
          conditionId,
        }),
      ScanValidationError
    );
  });

  it("discards a tile in one click, keeping its image and dropping it from the unidentified count", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    // What the screen sends: no note at all. Discard is the frequent answer on a parcel full of
    // junk, so it asks for nothing — safe because it is reversible and the note can follow.
    await discardTile(userId, tileIds[0], "");

    let tile = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[0] } });
    assert.equal(tile.state, "discarded");
    assert.equal(tile.note, null, "an empty note is no note, not an empty string");

    // The note is written afterwards, from the settled view, on the tile that earns one.
    await noteTile(userId, tileIds[0], "  thinned, not worth keeping  ");
    tile = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[0] } });
    assert.equal(tile.note, "thinned, not worth keeping");
    // The image stays: a discarded tile is evidence of what the parcel held, not a queue item.
    assert.equal(await prisma.photo.count({ where: { tileId: tileIds[0] } }), 1);
    assert.equal(
      await prisma.scanTile.count({ where: { purchaseId, state: "unidentified" } }),
      1,
      "a discarded tile stops counting as unidentified"
    );
    // …and starts counting on the header's own third figure (#853), which is the pull list: the
    // pieces to take back out of the stockbook once the identification is done. It is the one count
    // here that is not outstanding work, so it is asserted where the discard happens rather than
    // beside the nagging two.
    assert.equal(
      (await getPurchaseDetail(userId, purchaseId))?.discardedTileCount,
      1,
      "and the order header can offer the chip that narrows the strip to it"
    );

    // And it can be put back, because a mis-click on a card of forty should not need a re-cut —
    // which is exactly what makes the one-click discard safe.
    await returnTilesToQueue(userId, [tileIds[0]]);
    const back = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[0] } });
    assert.equal(back.state, "unidentified");
    // The chip retires with what it counts (#853): put the last discard back and the header has no
    // pull list to offer, which is what keeps the strip from being left narrowed to nothing.
    assert.equal((await getPurchaseDetail(userId, purchaseId))?.discardedTileCount, 0);
    assert.equal(back.note, null);

    // A note belongs to a discard. A tile back in the queue has nothing to carry one about.
    await assert.rejects(
      () => noteTile(userId, tileIds[0], "late thought"),
      ScanValidationError
    );
  });

  it("parks a tile with the doubt written on it, and identifies it when the answer is known (#597)", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    // Parking is one press with nothing asked for, exactly as a discard is: the screen sends a
    // blank note and the sentence follows while the doubt is fresh.
    await parkTile(userId, tileIds[0], "");
    let tile = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[0] } });
    assert.equal(tile.state, "parked");
    assert.equal(tile.note, null, "an empty note is no note");

    await noteTile(userId, tileIds[0], "  watermark? dark or light blue  ");
    tile = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[0] } });
    assert.equal(tile.note, "watermark? dark or light blue");

    // It leaves the sweep — which is the interruption parking exists to stop — without leaving the
    // work: it is counted apart, not counted out.
    assert.equal(
      await prisma.scanTile.count({ where: { purchaseId, state: "unidentified" } }),
      1,
      "a parked tile stops being re-offered as waiting"
    );
    assert.equal(await countParkedTiles({ collectionId, purchaseId }), 1);
    assert.equal(
      (await getPurchaseDetail(userId, purchaseId))?.parkedTileCount,
      1,
      "and the order header can say so"
    );

    // The image never went anywhere, and the tile is identified straight from `parked` — the return
    // sitting is exactly when several settle at once, so there is no un-parking step in front of it.
    assert.equal(await prisma.photo.count({ where: { tileId: tileIds[0] } }), 1);
    const copy = await identifyTileAsNewCopy(userId, tileIds[0], { stampId, conditionId });
    const consumed = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[0] } });
    assert.equal(consumed.state, "consumed");
    assert.equal(consumed.itemId, copy.itemId);
    assert.equal(
      await prisma.photo.count({ where: { itemId: copy.itemId } }),
      1,
      "the parked tile's own picture is what the copy got"
    );
  });

  it("puts a parked tile back, and refuses a note once it is in the queue again (#597)", async () => {
    const { tileIds } = await orderWithTiles();
    await parkTile(userId, tileIds[0], "check perf against Mi 200");
    await returnTilesToQueue(userId, [tileIds[0]]);
    const back = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[0] } });
    assert.equal(back.state, "unidentified");
    assert.equal(back.note, null, "the doubt was spent when the answer arrived");
    await assert.rejects(
      () => noteTile(userId, tileIds[0], "late thought"),
      ScanValidationError
    );
  });

  it("keeps the parked doubt as the record when the piece turns out to be nothing (#597)", async () => {
    // Discarding sends a blank note, and the sentence already on the tile is a fair account of why
    // it went — clearing it here would throw away the only thing written about the piece.
    const { tileIds } = await orderWithTiles();
    await parkTile(userId, tileIds[0], "watermark?");
    await discardTile(userId, tileIds[0], "");
    const gone = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[0] } });
    assert.equal(gone.state, "discarded");
    assert.equal(gone.note, "watermark?");
  });

  it("keeps the narrowing on a parked tile, and nothing of it survives the identification (#607)", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    // Listed **while the piece is on screen**, before the collector concludes it cannot be settled
    // here: the narrowing is what discovers that, so a shortlist that could only be written after
    // parking meant setting the tile aside and opening it again to say what was already in mind.
    await addTileCandidate(userId, [tileIds[0]], variantAId);
    await parkTile(userId, tileIds[0], "watermark?");
    await addTileCandidate(userId, [tileIds[0]], variantBId);
    // The same stamp twice is what a second press of it in the picker means — the pair is the row.
    await addTileCandidate(userId, [tileIds[0]], variantAId);

    const { batches } = await listScans(userId, { purchaseId });
    const parked = batches[0].tiles.find((t) => t.id === tileIds[0])!;
    assert.deepEqual(
      parked.candidates.map((c) => c.stampId),
      [variantAId, variantBId],
      "in the order the shortlist was built, with no duplicate"
    );
    assert.deepEqual(parked.candidates[0].catalogNumbers, ["200a"]);
    // …and enough of the tree for the correction to decide itself: both are effective variants of
    // one node, so the app can say the parent is available instead of a parked tile at all.
    assert.deepEqual(sharedVariantParent(parked.candidates), {
      stampId: baseStampId,
      stampName: "Birds",
      catalogNumbers: ["200"],
    });

    // A possibility ruled out costs what adding it did, and one that was never there is not an
    // error — the end state is what was asked for either way.
    await removeTileCandidate(userId, [tileIds[0]], variantBId);
    await removeTileCandidate(userId, [tileIds[0]], variantBId);
    assert.equal(
      await prisma.scanTileCandidate.count({ where: { tileId: tileIds[0] } }),
      1
    );

    // **Nothing survives the identification.** What the copy became is the record, and refinement
    // history is where a later change of mind is written.
    await identifyTileAsNewCopy(userId, tileIds[0], { stampId: variantAId, conditionId });
    assert.equal(await prisma.scanTileCandidate.count({ where: { tileId: tileIds[0] } }), 0);
  });

  it("spends the shortlist with the doubt, and keeps it where the note is kept (#607)", async () => {
    const { tileIds } = await orderWithTiles();

    // Put back: the answer is known (or it was a mis-click), so the doubt and everything written
    // about it are spent — the note's own rule.
    await parkTile(userId, tileIds[0], "dark or light blue?");
    await addTileCandidate(userId, [tileIds[0]], variantAId);
    await returnTilesToQueue(userId, [tileIds[0]]);
    assert.equal(await prisma.scanTileCandidate.count({ where: { tileId: tileIds[0] } }), 0);

    // Discarded: the tile is the only record of what a sight-unseen parcel held, so what it might
    // have been is kept beside the note saying why it went.
    await parkTile(userId, tileIds[1], "watermark?");
    await addTileCandidate(userId, [tileIds[1]], variantBId);
    await discardTile(userId, tileIds[1], "");
    assert.equal(await prisma.scanTileCandidate.count({ where: { tileId: tileIds[1] } }), 1);
  });

  it("refuses a candidate from another collection, or on a tile already worked through (#607)", async () => {
    const { tileIds } = await orderWithTiles();
    await parkTile(userId, tileIds[0], "");
    // A shortlist that could name another collection's stamp would offer to identify this piece as
    // something the order cannot hold.
    await assert.rejects(
      () => addTileCandidate(userId, [tileIds[0]], foreignStampId),
      ScanValidationError
    );
    await identifyTileAsNewCopy(userId, tileIds[1], { stampId, conditionId });
    await assert.rejects(
      () => addTileCandidate(userId, [tileIds[1]], variantAId),
      ScanValidationError
    );
  });

  it("does not let a parked tile finish a batch (#597)", async () => {
    // The whole reason parking is a state rather than a note: #578 sweeps a finished batch's scan,
    // and the parked piece is the one the collector is coming back to that scan for.
    const { purchaseId, tileIds } = await orderWithTiles();
    await identifyTileAsNewCopy(userId, tileIds[0], { stampId, conditionId });
    await parkTile(userId, tileIds[1], "two shades of blue");

    let sheet = await prisma.scanSheet.findFirstOrThrow({ where: { purchaseId } });
    assert.equal(sheet.batchDoneAt, null, "a parked tile is still to be identified");

    await identifyTileAsNewCopy(userId, tileIds[1], { stampId, conditionId });
    sheet = await prisma.scanSheet.findFirstOrThrow({ where: { purchaseId } });
    assert.ok(sheet.batchDoneAt, "settled, and the batch is finished with as usual");
  });

  it("stamps the batch when its last tile leaves the queue, and unstamps it if one comes back", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    await identifyTileAsNewCopy(userId, tileIds[0], { stampId, conditionId });

    const midway = await prisma.scanSheet.findFirstOrThrow({ where: { purchaseId } });
    assert.equal(midway.batchDoneAt, null, "one tile is still waiting");

    await discardTile(userId, tileIds[1], "junk");
    const done = await prisma.scanSheet.findFirstOrThrow({ where: { purchaseId } });
    assert.ok(done.batchDoneAt, "the batch is finished with, and the retained scan can do nothing");

    // Nothing here reads the stamp — #578's retention sweep will — but a tile coming back means
    // the batch is being worked again, so the sweep must not still be counting down on it.
    await returnTilesToQueue(userId, [tileIds[1]]);
    const reopened = await prisma.scanSheet.findFirstOrThrow({ where: { purchaseId } });
    assert.equal(reopened.batchDoneAt, null);
  });

  // A selection of tiles reaches every outcome, not only identification: the strip's bar opens the
  // tile's own dialog, so discarding, parking and the shortlist all take the list the ticking made.
  it("discards and parks a run of tiles under one answer", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();

    await parkTiles(userId, tileIds, "  dark or light blue?  ");
    let tiles = await prisma.scanTile.findMany({ where: { purchaseId } });
    assert.deepEqual(
      tiles.map((t) => [t.state, t.note]).sort(),
      [
        ["parked", "dark or light blue?"],
        ["parked", "dark or light blue?"],
      ],
      "the sentence is written onto every piece, since it is read off whichever one is opened"
    );
    // Parked pieces keep the batch outstanding, however many were set aside at once (#597).
    assert.equal(
      await prisma.scanSheet.count({ where: { purchaseId, batchDoneAt: { not: null } } }),
      0
    );

    // A mixed run — one piece parked last week, one still waiting — keeps the sentence that was
    // already written and fills only the blank one: the press is aimed at the pieces beside it, and
    // a doubt overwritten by it would be gone with nothing saying so.
    await noteTile(userId, tileIds[0], "check perf against Mi 200");
    await returnTilesToQueue(userId, [tileIds[1]]);
    await parkTiles(userId, tileIds, "watermark?");
    tiles = await prisma.scanTile.findMany({ where: { purchaseId }, orderBy: { position: "asc" } });
    assert.deepEqual(tiles.map((t) => t.note), ["check perf against Mi 200", "watermark?"]);

    // Put back is one move for the run, and spends the doubt with it.
    await returnTilesToQueue(userId, tileIds);
    tiles = await prisma.scanTile.findMany({ where: { purchaseId } });
    assert.deepEqual(tiles.map((t) => t.state).sort(), ["unidentified", "unidentified"]);
    assert.deepEqual(tiles.map((t) => t.note), [null, null]);

    // And a run of junk goes in one act — the images stay, as they do for one tile.
    await discardTiles(userId, tileIds, "");
    tiles = await prisma.scanTile.findMany({ where: { purchaseId } });
    assert.deepEqual(tiles.map((t) => t.state).sort(), ["discarded", "discarded"]);
    assert.equal(await prisma.photo.count({ where: { tileId: { in: tileIds } } }), 2);
  });

  it("refuses a whole selection before writing any of it", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    // One tile of the run has been worked through in another tab. The pass is refused rather than
    // half-run: a stale strip costs a sentence, not a card discarded in part with nothing saying
    // which part.
    await identifyTileAsNewCopy(userId, tileIds[0], { stampId, conditionId });
    await assert.rejects(() => discardTiles(userId, tileIds, ""), ScanValidationError);
    assert.equal(
      await prisma.scanTile.count({ where: { purchaseId, state: "unidentified" } }),
      1,
      "the still-waiting tile was not discarded"
    );

    // A tile named twice would be counted once on the bar and written to once here — refused, since
    // the two numbers disagreeing is the kind of thing nobody notices.
    await assert.rejects(
      () => parkTiles(userId, [tileIds[1], tileIds[1]], "watermark?"),
      ScanValidationError
    );
    // …as is a selection spanning two orders: the pass is about one card on the desk.
    const elsewhere = await orderWithTiles();
    await assert.rejects(
      () => parkTiles(userId, [tileIds[1], elsewhere.tileIds[0]], ""),
      ScanValidationError
    );
  });

  it("writes and rules out a shortlist across the whole run (#607)", async () => {
    const { tileIds } = await orderWithTiles();
    await addTileCandidate(userId, tileIds, variantAId);
    assert.equal(
      await prisma.scanTileCandidate.count({ where: { tileId: { in: tileIds } } }),
      2,
      "a possibility listed for the run is listed on each of its pieces"
    );
    // Pressed again over a run one piece already carries it on: an upsert, so it means what the
    // first press did.
    await addTileCandidate(userId, [tileIds[0]], variantAId);
    await addTileCandidate(userId, tileIds, variantBId);
    assert.equal(await prisma.scanTileCandidate.count({ where: { tileId: { in: tileIds } } }), 4);

    // Ruling one out is the mirror: off all of them, or the shortlist would disagree with itself.
    await removeTileCandidate(userId, tileIds, variantBId);
    const left = await prisma.scanTileCandidate.findMany({ where: { tileId: { in: tileIds } } });
    assert.deepEqual([...new Set(left.map((c) => c.stampId))], [variantAId]);
  });

  it("refuses to work a tile twice", async () => {
    const { tileIds } = await orderWithTiles();
    await discardTile(userId, tileIds[0], null);
    await assert.rejects(
      () => identifyTileAsNewCopy(userId, tileIds[0], { stampId, conditionId }),
      ScanValidationError
    );
    await identifyTileAsNewCopy(userId, tileIds[1], { stampId, conditionId });
    await assert.rejects(
      () => discardTile(userId, tileIds[1], "changed my mind"),
      ScanValidationError
    );
  });

  it("surfaces a tile whose stamp is on none of the settled sale's lines", async () => {
    const { purchaseId, lotId, tileIds } = await orderWithTiles();
    const seller = await prisma.contact.create({
      data: { collectionId, name: "Seller", seller: true },
      select: { id: true },
    });
    const platform = await prisma.platform.create({
      data: { collectionId, name: "House" },
      select: { id: true },
    });
    const sale = await prisma.auctionSale.create({
      data: {
        collectionId,
        sellerId: seller.id,
        platformId: platform.id,
        name: "Spring sale",
        currency: "EUR",
        // The settlement link (#28), which since #586 is what answers `fromAuction`: the card
        // belongs to the parcel, so what it is read against is the whole sale's description rather
        // than one won lot's.
        purchaseId,
      },
      select: { id: true },
    });
    await prisma.auctionLot.create({
      data: {
        auctionSaleId: sale.id,
        auctionLotNo: 1,
        endsAt: new Date("2026-02-01"),
        purchaseLotId: lotId,
        // What was described, and therefore what was bid on.
        lines: { create: [{ stampId: describedStampId, conditionId }] },
      },
    });

    // One tile turns out to be a stamp the description listed; the other does not.
    await identifyTileAsNewCopy(userId, tileIds[0], { stampId: describedStampId, conditionId });
    await identifyTileAsNewCopy(userId, tileIds[1], { stampId, conditionId });

    const { batches, fromAuction } = await listScans(userId, { purchaseId });
    assert.equal(fromAuction, true);
    const tiles = batches[0].tiles;
    assert.equal(tiles.find((t) => t.id === tileIds[0])?.outsideDescription, false);
    assert.equal(
      tiles.find((t) => t.id === tileIds[1])?.outsideDescription,
      true,
      "a stamp nobody announced is a signal, not something to hide"
    );
    assert.ok(tiles.find((t) => t.id === tileIds[0])?.item?.itemNo);
  });

  it("says nothing about an order that came from no auction", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    await identifyTileAsNewCopy(userId, tileIds[0], { stampId, conditionId });
    const { batches, fromAuction } = await listScans(userId, { purchaseId });
    assert.equal(fromAuction, false);
    // No description exists, so no tile can disagree with one — the absence of lines must not read
    // as "every stamp here was undescribed".
    assert.ok(batches[0].tiles.every((t) => !t.outsideDescription));
  });

  // ── A tile identified as a piece carrying several stamps (#750, ADR-0044) ─────────────────────

  /** The entries a copy carries, in order, as `[stampId, quantity, formatId]`. */
  async function entriesOf(itemId: string) {
    const rows = await prisma.itemStamp.findMany({
      where: { itemId },
      orderBy: { sortOrder: "asc" },
      select: { stampId: true, quantity: true, formatId: true },
    });
    return rows.map((r) => [r.stampId, r.quantity, r.formatId]);
  }

  it("identifies a tile as a cover: one copy, every entry, the pointer and the count (#750)", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    const [outcome] = await identifyTilesAsNewCopies(userId, [tileIds[0]], {
      stampId,
      conditionId,
      stamps: [
        { stampId, quantity: 1, formatId: null },
        { stampId: describedStampId, quantity: 2, formatId: null },
        { stampId: baseStampId, quantity: 1, formatId },
      ],
    });

    // One tile, one piece of paper, one copy — the other stamps are entries on it, never copies.
    assert.equal(await prisma.item.count({ where: { lot: { purchaseId } } }), 1);
    const item = await prisma.item.findUniqueOrThrow({
      where: { id: outcome.itemId },
      select: { stampId: true, stampCount: true },
    });
    assert.equal(item.stampId, stampId, "the pointer is the stamp it was identified as");
    assert.equal(item.stampCount, 4, "the count sums the components");
    assert.deepEqual(await entriesOf(outcome.itemId), [
      [stampId, 1, null],
      [describedStampId, 2, null],
      [baseStampId, 1, formatId],
    ]);
    // …and it is still a tile's copy in every other way: the pictures moved onto it.
    const photo = await prisma.photo.findFirstOrThrow({ where: { itemId: outcome.itemId } });
    assert.equal(photo.tileId, null);

    // Both shortcuts read the list back off the tile: the history offers the cover as a cover, and
    // *Identify again* opens on the same answers.
    const { batches } = await listScans(userId, { purchaseId });
    const tile = batches[0].tiles.find((t) => t.id === tileIds[0])!;
    assert.equal(tile.item?.stamps.length, 3);
    const [row] = identifyHistory(batches);
    assert.deepEqual(
      row.answers.stamps.map((s) => [s.stampId, s.quantity, s.formatId]),
      [
        [stampId, 1, ""],
        [describedStampId, 2, ""],
        [baseStampId, 1, formatId],
      ]
    );
    assert.deepEqual(carriedStampAnswers(tile.item!), row.answers.stamps);
  });

  it("identifies a tile as a piece of one stamp, with no condition, and lists it as a piece (#2401)", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    const coverId = (
      await prisma.stampFormat.create({
        data: { collectionId, name: "Cover", abbreviation: "cov", sortOrder: 9, pieceKind: "on_cover" },
      })
    ).id;
    // *Identify as a piece* with one stamp ticked: the list of one, the piece's format of a kind, and
    // no condition — the step asks none.
    const [piece] = await identifyTilesAsNewCopies(userId, [tileIds[0]], {
      stampId,
      conditionId: "",
      formatId: coverId,
      stamps: [{ stampId, quantity: 1, formatId: null }],
    });
    await identifyTilesAsNewCopies(userId, [tileIds[1]], { stampId, conditionId });

    const item = await prisma.item.findUniqueOrThrow({
      where: { id: piece.itemId },
      select: { conditionId: true, formatId: true, stampCount: true },
    });
    assert.deepEqual(item, { conditionId: null, formatId: coverId, stampCount: 1 });
    assert.deepEqual(await entriesOf(piece.itemId), [[stampId, 1, null]]);

    // The history lists both, and marks the piece as one — not offered for a one-press repeat.
    const { batches } = await listScans(userId, { purchaseId });
    const history = identifyHistory(batches);
    assert.deepEqual(
      history.map((e) => [e.tileId, e.piece]).sort(),
      [
        [tileIds[0], true],
        [tileIds[1], false],
      ].sort()
    );
  });

  it("repeats a cover onto the next tile exactly, and a run ticked as one cover is a cover each (#750)", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    const stamps = [
      { stampId, quantity: 1, formatId: null },
      { stampId: describedStampId, quantity: 1, formatId: null },
    ];
    const outcomes = await identifyTilesAsNewCopies(userId, tileIds, { stampId, conditionId, stamps });
    assert.equal(outcomes.length, 2);
    for (const outcome of outcomes) {
      assert.deepEqual(await entriesOf(outcome.itemId), [
        [stampId, 1, null],
        [describedStampId, 1, null],
      ]);
    }

    // What a press on the history row submits is its own answers: the round trip through the list
    // arrives at the very entries it was read from.
    const { batches } = await listScans(userId, { purchaseId });
    const [row] = identifyHistory(batches);
    const { tileIds: next } = await orderWithTiles();
    const [repeated] = await identifyTilesAsNewCopies(userId, [next[0]], {
      stampId: row.answers.stampId,
      conditionId: row.answers.conditionId,
      stamps: row.answers.stamps.map((s) => ({
        stampId: s.stampId,
        quantity: s.quantity,
        formatId: s.formatId || null,
      })),
    });
    assert.deepEqual(await entriesOf(repeated.itemId), await entriesOf(outcomes[0].itemId));
  });

  it("identifies a tile as one of several stamps, and a correction drops the set (#1651)", async () => {
    const { tileIds } = await orderWithTiles();
    const [outcome] = await identifyTilesAsNewCopies(userId, [tileIds[0]], {
      stampId,
      conditionId,
      candidateStampIds: [stampId, describedStampId],
    });
    const copy = await prisma.item.findUniqueOrThrow({
      where: { id: outcome.itemId },
      select: { candidateTrees: true, candidates: { select: { stampId: true } } },
    });
    assert.deepEqual(copy.candidates.map((c) => c.stampId).sort(), [stampId, describedStampId].sort());
    assert.ok(copy.candidateTrees >= 1);

    await reidentifyTileCopy(userId, tileIds[0], { stampId, conditionId });
    const corrected = await prisma.item.findUniqueOrThrow({
      where: { id: outcome.itemId },
      select: { stampId: true, candidateTrees: true, _count: { select: { candidates: true } } },
    });
    assert.equal(corrected.stampId, stampId);
    assert.equal(corrected.candidateTrees, 0);
    assert.equal(corrected._count.candidates, 0, "a correction re-answers the set too");
  });

  it("refuses a list that does not lead with the stamp identified, before anything exists (#750)", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    await assert.rejects(
      () =>
        identifyTilesAsNewCopies(userId, [tileIds[0]], {
          stampId,
          conditionId,
          stamps: [{ stampId: describedStampId }, { stampId }],
        }),
      /first stamp/
    );
    await assert.rejects(
      () =>
        identifyTilesAsNewCopies(userId, [tileIds[0]], {
          stampId,
          conditionId,
          stamps: [{ stampId }, { stampId: foreignStampId }],
        }),
      /not found in this collection/
    );
    assert.equal(await prisma.item.count({ where: { lot: { purchaseId } } }), 0);
    const tile = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[0] } });
    assert.equal(tile.state, "unidentified");
  });

  // ── A run as the stamps of a checklist (#1220, #1225) ─────────────────────────────────────────

  /** An issue of its own with these stamps on it, in this order — each with its Michel number where
   * one is given — and one checklist holding all of them in that order. */
  async function issueWithStamps(
    names: string[],
    numbers: string[] = []
  ): Promise<{ issueId: string; stampIds: string[]; checklistId: string }> {
    const area = await prisma.collectionArea.create({
      data: { collectionId, name: `Run area ${names.join("-")}-${Math.random()}` },
    });
    const last = await prisma.issue.findFirst({
      where: { collectionId },
      orderBy: { issueNo: "desc" },
      select: { issueNo: true },
    });
    const issue = await prisma.issue.create({
      data: { collectionId, collectionAreaId: area.id, issueNo: (last?.issueNo ?? 0) + 1, name: "Run" },
    });
    const stampIds: string[] = [];
    for (const [i, name] of names.entries()) {
      const stamp = await prisma.stamp.create({
        data: {
          collectionId,
          name,
          issueMemberships: { create: { issueId: issue.id, sortOrder: i } },
          ...(numbers[i]
            ? { catalogNumbers: { create: { catalogVendorId: vendorId, number: numbers[i] } } }
            : {}),
        },
      });
      stampIds.push(stamp.id);
    }
    const checklistId = await checklistOn(issue.id, "Run", stampIds);
    return { issueId: issue.id, stampIds, checklistId };
  }

  /** A checklist of these stamps in this order — `issueId` null spans issues. `sortOrders` sets the
   * stored numbers outright, for a checklist whose order was never set by hand. */
  async function checklistOn(
    issueId: string | null,
    name: string,
    stampIds: string[],
    sortOrders: number[] = stampIds.map((_, i) => i)
  ): Promise<string> {
    const last = await prisma.checklist.findFirst({
      where: { collectionId, issueId },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    return (
      await prisma.checklist.create({
        data: {
          collectionId,
          issueId,
          name,
          sortOrder: (last?.sortOrder ?? -1) + 1,
          stamps: { create: stampIds.map((stampId, i) => ({ stampId, sortOrder: sortOrders[i] })) },
        },
      })
    ).id;
  }

  const runShared = (over: Partial<RunCopyDetails> = {}): RunCopyDetails => ({
    conditionId,
    certificateStatusId,
    formatId: "",
    lotId: "",
    location: { locationId: "", locationRef: "" },
    disposition: { inCollection: true, forSale: false, forTrade: false },
    ...over,
  });

  it("identifies a run as the stamps of a checklist: each tile its own stamp, its own pictures, its own overrides (#1220)", async () => {
    const { tileIds, lotId } = await orderWithTiles();
    const { checklistId, stampIds } = await issueWithStamps(["Run 1", "Run 2"]);
    const photosBefore = await prisma.photo.findMany({
      where: { tileId: { in: tileIds } },
      select: { id: true, tileId: true },
    });

    // Ticked the other way round from the card — the second square first — and the first square
    // holding a condition and a certificate of its own.
    const outcomes = await identifyTilesAsChecklistStamps(userId, {
      checklistId,
      shared: runShared(),
      tiles: [
        { tileId: tileIds[1], stampId: stampIds[0] },
        {
          tileId: tileIds[0],
          stampId: stampIds[1],
          overrides: { conditionId: mintConditionId, certificateStatusId: "" },
        },
      ],
    });
    assert.equal(outcomes.length, 2);
    // Numbered in the order the run was given, not the card's.
    assert.ok(outcomes[0].itemNo < outcomes[1].itemNo);

    const copy = async (itemId: string) =>
      prisma.item.findUniqueOrThrow({
        where: { id: itemId },
        select: {
          stampId: true,
          conditionId: true,
          certificateStatusId: true,
          lotId: true,
          inCollection: true,
          photos: { select: { id: true } },
        },
      });
    const second = await copy(outcomes[0].itemId);
    const first = await copy(outcomes[1].itemId);

    assert.equal(second.stampId, stampIds[0]);
    assert.equal(first.stampId, stampIds[1]);
    // The shared answers where the tile has none of its own…
    assert.equal(second.conditionId, conditionId);
    assert.equal(second.certificateStatusId, certificateStatusId);
    // …and the tile's own, an emptied certificate included, where it has.
    assert.equal(first.conditionId, mintConditionId);
    assert.equal(first.certificateStatusId, null);
    assert.equal(first.lotId, lotId);
    assert.equal(first.inCollection, true);

    // Each copy took its **own** tile's photo rows.
    const photoIdsOf = (tileId: string) =>
      photosBefore.filter((p) => p.tileId === tileId).map((p) => p.id).sort();
    assert.ok(photoIdsOf(tileIds[0]).length > 0);
    assert.deepEqual(first.photos.map((p) => p.id).sort(), photoIdsOf(tileIds[0]));
    assert.deepEqual(second.photos.map((p) => p.id).sort(), photoIdsOf(tileIds[1]));

    const tiles = await prisma.scanTile.findMany({
      where: { id: { in: tileIds } },
      select: { id: true, state: true, itemId: true },
    });
    assert.deepEqual(
      tiles.map((t) => [t.id, t.state, t.itemId]).sort(),
      [
        [tileIds[0], "consumed", outcomes[1].itemId],
        [tileIds[1], "consumed", outcomes[0].itemId],
      ].sort()
    );
  });

  it("gives each copy of a run its tile's own faults and nothing shared (#1558)", async () => {
    const { tileIds } = await orderWithTiles();
    const { checklistId, stampIds } = await issueWithStamps(["Faulted 1", "Faulted 2"]);
    const crease = await prisma.fault.create({
      data: { collectionId, name: `Crease ${Math.random()}`, sortOrder: 50 },
    });
    const outcomes = await identifyTilesAsChecklistStamps(userId, {
      checklistId,
      shared: runShared(),
      tiles: [
        { tileId: tileIds[0], stampId: stampIds[0], faults: [{ id: crease.id, name: crease.name }] },
        { tileId: tileIds[1], stampId: stampIds[1] },
      ],
    });
    const faultIdsOf = async (itemId: string) =>
      (await prisma.itemFault.findMany({ where: { itemId }, select: { faultId: true } })).map(
        (f) => f.faultId
      );
    assert.deepEqual(await faultIdsOf(outcomes[0].itemId), [crease.id]);
    assert.deepEqual(await faultIdsOf(outcomes[1].itemId), [], "a tile without faults gets none");
  });

  it("gives each copy of a run the tags it was handed, a typed tag born once (#1599)", async () => {
    const { tileIds } = await orderWithTiles();
    const { checklistId, stampIds } = await issueWithStamps(["Tagged 1", "Tagged 2"]);
    const shared = await prisma.tag.create({ data: { collectionId, name: `run-${Math.random()}` } });
    const typed = `typed-${Math.random()}`;
    const outcomes = await identifyTilesAsChecklistStamps(userId, {
      checklistId,
      shared: runShared(),
      tiles: [
        {
          tileId: tileIds[0],
          stampId: stampIds[0],
          tags: [
            { id: shared.id, name: shared.name, color: null },
            { id: null, name: typed, color: null },
          ],
        },
        { tileId: tileIds[1], stampId: stampIds[1], tags: [{ id: null, name: typed, color: null }] },
      ],
    });
    const tagNamesOf = async (itemId: string) =>
      (await prisma.itemTag.findMany({ where: { itemId }, select: { tag: { select: { name: true } } } }))
        .map((t) => t.tag.name)
        .sort();
    assert.deepEqual(await tagNamesOf(outcomes[0].itemId), [shared.name, typed].sort());
    assert.deepEqual(await tagNamesOf(outcomes[1].itemId), [typed], "the tile dropped the run's tag");
    assert.equal(await prisma.tag.count({ where: { collectionId, name: typed } }), 1);
  });

  it("identifies several tiles as one stamp through the run, each copy with its own details (#3008)", async () => {
    const { tileIds } = await orderWithTiles();
    const { issueId, stampIds } = await issueWithStamps(["One A", "One B"]);
    const [stamp] = stampIds;

    // The run's read for one stamp: that stamp is the sequence, its issue is where it is read from.
    const run = await getOneStampRun(userId, collectionId, stamp);
    assert.ok(run);
    assert.deepEqual(run.stampIds, [stamp]);
    assert.deepEqual(
      run.issues.map((i) => i.id),
      [issueId]
    );
    assert.equal(await getOneStampRun(userId, collectionId, "no-such-stamp"), null);

    const crease = await prisma.fault.create({
      data: { collectionId, name: `Crease ${Math.random()}`, sortOrder: 51 },
    });
    const outcomes = await identifyTilesAsChecklistStamps(userId, {
      checklistId: null,
      stampId: stamp,
      shared: runShared({ disposition: { inCollection: false, forSale: true, forTrade: false } }),
      tiles: [
        { tileId: tileIds[0], stampId: stamp },
        {
          tileId: tileIds[1],
          stampId: stamp,
          overrides: {
            conditionId: mintConditionId,
            certificateStatusId: "",
            disposition: { inCollection: true, forSale: false, forTrade: false },
          },
          faults: [{ id: crease.id, name: crease.name }],
        },
      ],
    });
    assert.equal(outcomes.length, 2);
    const copies = await prisma.item.findMany({
      where: { id: { in: outcomes.map((o) => o.itemId) } },
      select: {
        id: true,
        stampId: true,
        conditionId: true,
        certificateStatusId: true,
        inCollection: true,
        forSale: true,
      },
    });
    const faultIdsOf = async (itemId: string) =>
      (await prisma.itemFault.findMany({ where: { itemId }, select: { faultId: true } })).map(
        (f) => f.faultId
      );
    const byId = new Map(copies.map((c) => [c.id, c]));
    const first = byId.get(outcomes[0].itemId)!;
    const second = byId.get(outcomes[1].itemId)!;
    // Both copies are the one stamp…
    assert.equal(first.stampId, stamp);
    assert.equal(second.stampId, stamp);
    // …the first with the run's answers, the second with its own.
    assert.equal(first.conditionId, conditionId);
    assert.equal(first.certificateStatusId, certificateStatusId);
    assert.equal(first.forSale, true);
    assert.deepEqual(await faultIdsOf(first.id), []);
    assert.equal(second.conditionId, mintConditionId);
    assert.equal(second.certificateStatusId, null);
    assert.equal(second.inCollection, true);
    assert.equal(second.forSale, false);
    assert.deepEqual(await faultIdsOf(second.id), [crease.id]);
  });

  it("refuses a run of one stamp with a tile on another stamp, or a stamp from elsewhere (#3008)", async () => {
    const { tileIds } = await orderWithTiles();
    const { stampIds } = await issueWithStamps(["Other A", "Other B"]);
    const copiesBefore = await prisma.item.count({ where: { collectionId } });
    const refused = (pattern: RegExp) => (e: unknown) =>
      e instanceof ScanValidationError && pattern.test(e.message);
    await assert.rejects(
      () =>
        identifyTilesAsChecklistStamps(userId, {
          checklistId: null,
          stampId: stampIds[0],
          shared: runShared(),
          tiles: [
            { tileId: tileIds[0], stampId: stampIds[0] },
            { tileId: tileIds[1], stampId: stampIds[1] },
          ],
        }),
      refused(/Tile 2 is not the stamp the tiles are identified as/)
    );
    await assert.rejects(
      () =>
        identifyTilesAsChecklistStamps(userId, {
          checklistId: null,
          stampId: "no-such-stamp",
          shared: runShared(),
          tiles: [{ tileId: tileIds[0], stampId: "no-such-stamp" }],
        }),
      refused(/stamp is not in this collection/)
    );
    await assert.rejects(
      () =>
        identifyTilesAsChecklistStamps(userId, {
          checklistId: null,
          shared: runShared(),
          tiles: [{ tileId: tileIds[0], stampId: stampIds[0] }],
        }),
      refused(/Pick the stamp the tiles are/)
    );
    assert.equal(await prisma.item.count({ where: { collectionId } }), copiesBefore);
  });

  it("refuses a stamp's picture from a tile the run identifies as another stamp (#3212)", async () => {
    const { tileIds } = await orderWithTiles();
    const { checklistId, stampIds } = await issueWithStamps(["Photo A", "Photo B"]);
    const copiesBefore = await prisma.item.count({ where: { collectionId } });
    await assert.rejects(
      () =>
        identifyTilesAsChecklistStamps(userId, {
          checklistId,
          shared: runShared(),
          tiles: [
            { tileId: tileIds[0], stampId: stampIds[0] },
            { tileId: tileIds[1], stampId: stampIds[1] },
          ],
          // The second tile is Photo B: its front is no picture of Photo A.
          stampPhotos: [{ stampId: stampIds[0], tileId: tileIds[1] }],
        }),
      (e) => e instanceof ScanValidationError && /identified as that stamp/.test(e.message)
    );
    assert.equal(await prisma.item.count({ where: { collectionId } }), copiesBefore);
  });

  it("gives one tile of a run its own value modifier, and no other tile's copy one (#3215)", async () => {
    const { tileIds } = await orderWithTiles();
    const { checklistId, stampIds } = await issueWithStamps(["Modifier A", "Modifier B"]);
    const outcomes = await identifyTilesAsChecklistStamps(userId, {
      checklistId,
      shared: runShared(),
      tiles: [
        { tileId: tileIds[0], stampId: stampIds[0] },
        {
          tileId: tileIds[1],
          stampId: stampIds[1],
          valueModifier: { percent: 200, amount: "-1.50", note: "Stempel Danzig" },
        },
      ],
    });
    const modifierOf = async (itemId: string) => {
      const row = await prisma.item.findUniqueOrThrow({
        where: { id: itemId },
        select: { valueModifierPercent: true, valueModifierAmount: true, valueModifierNote: true },
      });
      return {
        percent: row.valueModifierPercent,
        amount: row.valueModifierAmount?.toFixed(2) ?? null,
        note: row.valueModifierNote,
      };
    };
    // The modifier is the tile's own: the run has no shared one, so the other copy has none.
    assert.deepEqual(await modifierOf(outcomes[0].itemId), { percent: null, amount: null, note: null });
    // …and the tile's copy carries it exactly as a copy identified on its own does (#2398).
    assert.deepEqual(await modifierOf(outcomes[1].itemId), {
      percent: 200,
      amount: "-1.50",
      note: "Stempel Danzig",
    });
  });

  it("refuses a run whose tile has a modifier that is none, before any copy exists (#3215)", async () => {
    const { tileIds } = await orderWithTiles();
    const { checklistId, stampIds } = await issueWithStamps(["Modifier C", "Modifier D"]);
    const copiesBefore = await prisma.item.count({ where: { collectionId } });
    for (const valueModifier of [
      { percent: 0, amount: null, note: null },
      { percent: -150, amount: null, note: null },
      { percent: null, amount: null, note: "only a note" },
    ]) {
      await assert.rejects(
        () =>
          identifyTilesAsChecklistStamps(userId, {
            checklistId,
            shared: runShared(),
            tiles: [
              { tileId: tileIds[0], stampId: stampIds[0] },
              { tileId: tileIds[1], stampId: stampIds[1], valueModifier },
            ],
          }),
        // Said as a sentence that names the tile, not as a failed write.
        (e) => e instanceof ScanValidationError && /^Tile \d+: .*(modifier|percentage)/.test(e.message)
      );
    }
    // The first tile's copy was not created either: the run is refused whole.
    assert.equal(await prisma.item.count({ where: { collectionId } }), copiesBefore);
    const tiles = await prisma.scanTile.findMany({ where: { id: { in: tileIds } }, select: { itemId: true } });
    assert.ok(tiles.every((t) => t.itemId === null));
  });

  it("refuses the whole run before creating anything when any tile cannot be worked (#1220)", async () => {
    const { tileIds } = await orderWithTiles();
    const { checklistId, stampIds } = await issueWithStamps(["Only"]);
    const copiesBefore = await prisma.item.count({ where: { collectionId } });
    const refused = (pattern: RegExp) => (e: unknown) =>
      e instanceof ScanValidationError && pattern.test(e.message);

    // More tiles than stamps: the second is left with none.
    await assert.rejects(
      () =>
        identifyTilesAsChecklistStamps(userId, {
          checklistId,
          shared: runShared(),
          tiles: [
            { tileId: tileIds[0], stampId: stampIds[0] },
            { tileId: tileIds[1], stampId: null },
          ],
        }),
      refused(/Tile 2 has no stamp/)
    );
    // A checklist this collection does not hold.
    await assert.rejects(
      () =>
        identifyTilesAsChecklistStamps(userId, {
          checklistId: "no-such-checklist",
          shared: runShared(),
          tiles: [{ tileId: tileIds[0], stampId: stampIds[0] }],
        }),
      refused(/checklist is not in this collection/)
    );
    // A stamp that is neither on the checklist nor on its issue.
    await assert.rejects(
      () =>
        identifyTilesAsChecklistStamps(userId, {
          checklistId,
          shared: runShared(),
          tiles: [
            { tileId: tileIds[0], stampId: stampIds[0] },
            { tileId: tileIds[1], stampId },
          ],
        }),
      refused(/Tile 2's stamp is not on this checklist or any of its issues/)
    );
    // An answer that only the last tile carries, and that the collection does not hold.
    await assert.rejects(
      () =>
        identifyTilesAsChecklistStamps(userId, {
          checklistId,
          shared: runShared(),
          tiles: [
            { tileId: tileIds[0], stampId: stampIds[0] },
            { tileId: tileIds[1], stampId: stampIds[0], overrides: { formatId: "no-such-format" } },
          ],
        }),
      refused(/Format not found/)
    );
    // No condition for all, and none of its own on one tile.
    await assert.rejects(
      () =>
        identifyTilesAsChecklistStamps(userId, {
          checklistId,
          shared: runShared({ conditionId: "" }),
          tiles: [
            { tileId: tileIds[0], stampId: stampIds[0], overrides: { conditionId } },
            { tileId: tileIds[1], stampId: stampIds[0] },
          ],
        }),
      refused(/Tile 2 has no condition/)
    );

    assert.equal(await prisma.item.count({ where: { collectionId } }), copiesBefore);
    const states = await prisma.scanTile.findMany({
      where: { id: { in: tileIds } },
      select: { state: true },
    });
    assert.deepEqual(states.map((t) => t.state), ["unidentified", "unidentified"]);
  });

  it("builds a run on one of an issue's two checklists, in its own hand-set order, and corrects a tile to the other's stamp (#1225)", async () => {
    const { tileIds } = await orderWithTiles();
    const { issueId, stampIds, checklistId: perforatedId } = await issueWithStamps(
      ["Perforated 301", "Perforated 302", "Imperforate 301B", "Imperforate 302B"],
      ["301", "302", "301B", "302B"]
    );
    const [p301, p302, i301, i302] = stampIds;
    // Two checklists collected independently: the first keeps the perforated stamps, and the
    // imperforate one is set by hand to read 302B before 301B — the reverse of catalogue order.
    await setChecklistStamps(userId, perforatedId, [p301, p302]);
    const imperforateId = await checklistOn(issueId, "Imperforate", [i302, i301]);

    const run = await getRunChecklist(userId, collectionId, imperforateId);
    assert.ok(run);
    assert.equal(run.issueId, issueId);
    assert.deepEqual(run.stampIds, [i302, i301]);
    assert.deepEqual(run.issues.map((i) => i.id), [issueId]);
    // The checklist's own screen reads the same order, and the other checklist is not in the run.
    const screen = await getChecklistsForIssue(userId, collectionId, issueId, false);
    assert.deepEqual(
      screen.map((c) => [c.id, c.stampIds]),
      [
        [perforatedId, [p301, p302]],
        [imperforateId, [i302, i301]],
      ]
    );
    // The tiles take the checklist's stamps in its order.
    assert.deepEqual(
      assignInTurn(tileIds, run.stampIds).map((a) => a.stampId),
      [i302, i301]
    );

    // The second piece turns out to be perforated: corrected to the other checklist's stamp, which
    // is on the issue and so still somewhere to go.
    const outcomes = await identifyTilesAsChecklistStamps(userId, {
      checklistId: imperforateId,
      shared: runShared(),
      tiles: [
        { tileId: tileIds[0], stampId: i302 },
        { tileId: tileIds[1], stampId: p301 },
      ],
    });
    const copies = await prisma.item.findMany({
      where: { id: { in: outcomes.map((o) => o.itemId) } },
      orderBy: { itemNo: "asc" },
      select: { stampId: true },
    });
    assert.deepEqual(
      copies.map((c) => c.stampId),
      [i302, p301]
    );
  });

  it("reads a checklist whose order was never set by hand as its own screen does (#1225)", async () => {
    const { issueId, stampIds } = await issueWithStamps(["Tie 1", "Tie 2", "Tie 3"], ["1", "2", "3"]);
    // Rows written before the column existed all hold 0; the stamp id behind it decides, twice alike.
    const untouchedId = await checklistOn(issueId, "Untouched", [...stampIds].reverse(), [0, 0, 0]);
    const run = await getRunChecklist(userId, collectionId, untouchedId);
    const screen = (await getChecklistsForIssue(userId, collectionId, issueId, false)).find(
      (c) => c.id === untouchedId
    );
    assert.ok(run && screen);
    assert.deepEqual(run.stampIds, screen.stampIds);
    assert.deepEqual(run.stampIds, [...stampIds].sort());
  });

  it("builds a run on a checklist spanning issues, and refuses a stamp of an issue it does not cover (#1225)", async () => {
    const { tileIds } = await orderWithTiles();
    const first = await issueWithStamps(["Across A1", "Across A2"]);
    const second = await issueWithStamps(["Across B1", "Across B2"]);
    const outside = await issueWithStamps(["Elsewhere"]);
    const acrossId = await checklistOn(null, "Across", [second.stampIds[0], first.stampIds[0]]);

    const run = await getRunChecklist(userId, collectionId, acrossId);
    assert.ok(run);
    assert.equal(run.issueId, null);
    assert.deepEqual(run.stampIds, [second.stampIds[0], first.stampIds[0]]);
    assert.deepEqual(
      run.issues.map((i) => i.id).sort(),
      [first.issueId, second.issueId].sort()
    );
    // Offered on the rows of the issues it covers.
    const listed = (await listSpanningChecklists(userId, collectionId, false)).find((c) => c.id === acrossId);
    assert.ok(listed);
    assert.deepEqual(listed.issueIds.sort(), [first.issueId, second.issueId].sort());
    assert.deepEqual(listed.stampIds, run.stampIds);

    await assert.rejects(
      () =>
        identifyTilesAsChecklistStamps(userId, {
          checklistId: acrossId,
          shared: runShared(),
          tiles: [
            { tileId: tileIds[0], stampId: second.stampIds[0] },
            { tileId: tileIds[1], stampId: outside.stampIds[0] },
          ],
        }),
      (e: unknown) =>
        e instanceof ScanValidationError &&
        /Tile 2's stamp is not on this checklist or any of its issues/.test(e.message)
    );
    // A stamp of a covered issue that is not on the checklist is a correction, and allowed.
    const outcomes = await identifyTilesAsChecklistStamps(userId, {
      checklistId: acrossId,
      shared: runShared(),
      tiles: [
        { tileId: tileIds[0], stampId: second.stampIds[0] },
        { tileId: tileIds[1], stampId: first.stampIds[1] },
      ],
    });
    assert.equal(outcomes.length, 2);
  });

  it("corrects a cover as a cover, and takes it back down to a single stamp (#750)", async () => {
    const { tileIds } = await orderWithTiles();
    const [outcome] = await identifyTilesAsNewCopies(userId, [tileIds[0]], {
      stampId,
      conditionId,
      stamps: [{ stampId }, { stampId: describedStampId }],
    });

    // The first stamp was misread: the correction re-answers it and keeps the other on the piece.
    await reidentifyTileCopy(userId, tileIds[0], {
      stampId: variantAId,
      conditionId,
      stamps: [{ stampId: variantAId }, { stampId: describedStampId }],
    });
    assert.deepEqual(await entriesOf(outcome.itemId), [
      [variantAId, 1, null],
      [describedStampId, 1, null],
    ]);
    const history = await prisma.itemVariantHistory.findMany({
      where: { itemId: outcome.itemId },
      select: { fromStampId: true, toStampId: true },
    });
    assert.deepEqual(history, [{ fromStampId: stampId, toStampId: variantAId }]);

    // It was never a cover: the list of one takes the other entry off, and the copy counts again.
    await reidentifyTileCopy(userId, tileIds[0], {
      stampId: variantAId,
      conditionId,
      stamps: [{ stampId: variantAId }],
    });
    assert.deepEqual(await entriesOf(outcome.itemId), [[variantAId, 1, null]]);
    const item = await prisma.item.findUniqueOrThrow({
      where: { id: outcome.itemId },
      select: { stampCount: true },
    });
    assert.equal(item.stampCount, 1);

    await assert.rejects(
      () =>
        reidentifyTileCopy(userId, tileIds[0], {
          stampId: variantAId,
          conditionId,
          stamps: [{ stampId: describedStampId }, { stampId: variantAId }],
        }),
      ScanValidationError
    );
  });

  // ── Replaces… while identifying (#1937) ──────────────────────────────────────────────────────

  /** A copy of `stamp` already held in the collection — what a piece in hand can replace. */
  async function heldCopy(stamp: string, inCollection = true): Promise<string> {
    return (
      await createItem(userId, collectionId, { stampId: stamp, conditionId, inCollection, forSale: false })
    ).id;
  }

  /** The open pairs naming `oldItemId` as the copy replaced, as Replacements lists them. */
  async function openPairsReplacing(oldItemId: string) {
    const { open } = await listReplacements(userId, collectionId);
    return open
      .filter((p) => p.oldCopy?.id === oldItemId)
      .map((p) => ({ newItemId: p.newCopy?.id, oldItemId: p.oldCopy?.id }));
  }

  it("records the pair as the tile is identified, and Replacements lists it at once (#1937)", async () => {
    const { tileIds } = await orderWithTiles();
    const stamp = (await prisma.stamp.create({ data: { collectionId, name: "Replaced stamp" } })).id;
    const old = await heldCopy(stamp);
    // Offered among the stamp's copies in the collection, and only those.
    await heldCopy(stamp, false);
    assert.deepEqual(
      (await listReplaceableCopies(userId, collectionId, stamp, null)).map((c) => c.id),
      [old]
    );

    const outcome = await identifyTileAsNewCopy(userId, tileIds[0], {
      stampId: stamp,
      conditionId,
      inCollection: true,
      replacesItemId: old,
    });
    assert.deepEqual(await openPairsReplacing(old), [{ newItemId: outcome.itemId, oldItemId: old }]);
    // Nothing else about identifying changed: the old copy lies where it lay, still in the collection.
    const oldCopy = await prisma.item.findUniqueOrThrow({
      where: { id: old },
      select: { inCollection: true, forSale: true },
    });
    assert.deepEqual(oldCopy, { inCollection: true, forSale: false });
    // …and it is now offered as already being replaced.
    const [offered] = await listReplaceableCopies(userId, collectionId, stamp, null);
    assert.match(offered.unavailable ?? "", /Already being replaced by/);
  });

  it("refuses a copy that cannot be replaced, or several tiles at once, before anything exists (#1937)", async () => {
    const { tileIds } = await orderWithTiles();
    const stamp = (await prisma.stamp.create({ data: { collectionId, name: "Taken stamp" } })).id;
    const old = await heldCopy(stamp);
    const other = await heldCopy(stamp);
    await recordReplacement(userId, collectionId, { newItemId: other, oldItemId: old });
    const copiesBefore = await prisma.item.count({ where: { collectionId } });

    await assert.rejects(
      () =>
        identifyTileAsNewCopy(userId, tileIds[0], { stampId: stamp, conditionId, replacesItemId: old }),
      (e: unknown) => e instanceof ScanValidationError && /already being replaced/.test(e.message)
    );
    await assert.rejects(
      () =>
        identifyTilesAsNewCopies(userId, tileIds, { stampId: stamp, conditionId, replacesItemId: other }),
      (e: unknown) => e instanceof ScanValidationError && /identify the tile on its own/.test(e.message)
    );
    assert.equal(await prisma.item.count({ where: { collectionId } }), copiesBefore);
    const tile = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[0] } });
    assert.equal(tile.state, "unidentified");
  });

  it("records each run row's own pair, and refuses two rows replacing one copy (#1937)", async () => {
    const { tileIds } = await orderWithTiles();
    const { checklistId, stampIds } = await issueWithStamps(["Upgrade 1", "Upgrade 2"]);
    const old = await heldCopy(stampIds[1]);
    const copiesBefore = await prisma.item.count({ where: { collectionId } });

    await assert.rejects(
      () =>
        identifyTilesAsChecklistStamps(userId, {
          checklistId,
          shared: runShared(),
          tiles: [
            { tileId: tileIds[0], stampId: stampIds[1], replacesItemId: old },
            { tileId: tileIds[1], stampId: stampIds[1], replacesItemId: old },
          ],
        }),
      (e: unknown) => e instanceof ScanValidationError && /Two tiles cannot both replace/.test(e.message)
    );
    assert.equal(await prisma.item.count({ where: { collectionId } }), copiesBefore);

    const outcomes = await identifyTilesAsChecklistStamps(userId, {
      checklistId,
      shared: runShared(),
      tiles: [
        { tileId: tileIds[0], stampId: stampIds[0] },
        { tileId: tileIds[1], stampId: stampIds[1], replacesItemId: old },
      ],
    });
    assert.deepEqual(await openPairsReplacing(old), [{ newItemId: outcomes[1].itemId, oldItemId: old }]);
    assert.equal(
      await prisma.itemReplacement.count({ where: { newItemId: outcomes[0].itemId } }),
      0,
      "a row replacing nothing records nothing"
    );
  });

  // ── A piece going its own way in a multi-tile pass (#2969) ───────────────────────────────────

  /** The dispositions a created copy carries. */
  async function dispositionOf(itemId: string) {
    return prisma.item.findUniqueOrThrow({
      where: { id: itemId },
      select: { inCollection: true, forSale: true, forTrade: true },
    });
  }

  it("keeps one piece of a pass for the collection, and the rest take the form's dispositions (#2969)", async () => {
    const { tileIds } = await orderWithTiles();
    const stamp = (await prisma.stamp.create({ data: { collectionId, name: "Kept piece" } })).id;
    const outcomes = await identifyTilesAsNewCopies(userId, tileIds, {
      stampId: stamp,
      conditionId,
      forSale: true,
      ownWays: [{ tileId: tileIds[1], replacesItemId: null }],
    });
    assert.deepEqual(await dispositionOf(outcomes[0].itemId), {
      inCollection: false,
      forSale: true,
      forTrade: false,
    });
    assert.deepEqual(await dispositionOf(outcomes[1].itemId), {
      inCollection: true,
      forSale: false,
      forTrade: false,
    });
    // Created one by one now, still numbered in the order the tiles were handed in.
    assert.equal(outcomes[1].itemNo, outcomes[0].itemNo + 1);
    for (const [i, tileId] of tileIds.entries()) {
      const tile = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileId } });
      assert.equal(tile.itemId, outcomes[i].itemId);
    }
    assert.equal(
      await prisma.itemReplacement.count({
        where: { newItemId: { in: outcomes.map((o) => o.itemId) } },
      }),
      0,
      "keeping a piece replaces nothing"
    );
  });

  it("lets one piece of a pass replace a held copy, recorded as a pair (#2969)", async () => {
    const { tileIds } = await orderWithTiles();
    const stamp = (await prisma.stamp.create({ data: { collectionId, name: "Swapped piece" } })).id;
    const old = await heldCopy(stamp);
    const outcomes = await identifyTilesAsNewCopies(userId, tileIds, {
      stampId: stamp,
      conditionId,
      forSale: true,
      forTrade: true,
      ownWays: [{ tileId: tileIds[0], replacesItemId: old }],
    });
    assert.deepEqual(await openPairsReplacing(old), [{ newItemId: outcomes[0].itemId, oldItemId: old }]);
    assert.deepEqual(await dispositionOf(outcomes[0].itemId), {
      inCollection: true,
      forSale: false,
      forTrade: false,
    });
    assert.deepEqual(await dispositionOf(outcomes[1].itemId), {
      inCollection: false,
      forSale: true,
      forTrade: true,
    });
    // The held copy is untouched until the pair is done on Replacements.
    assert.deepEqual(await dispositionOf(old), { inCollection: true, forSale: false, forTrade: false });
  });

  it("refuses two pieces replacing one copy, or a choice for a tile not in the pass, before anything exists (#2969)", async () => {
    const { tileIds } = await orderWithTiles();
    const { tileIds: otherTiles } = await orderWithTiles();
    const stamp = (await prisma.stamp.create({ data: { collectionId, name: "Twice swapped" } })).id;
    const old = await heldCopy(stamp);
    const copiesBefore = await prisma.item.count({ where: { collectionId } });

    await assert.rejects(
      () =>
        identifyTilesAsNewCopies(userId, tileIds, {
          stampId: stamp,
          conditionId,
          ownWays: [
            { tileId: tileIds[0], replacesItemId: old },
            { tileId: tileIds[1], replacesItemId: old },
          ],
        }),
      (e: unknown) => e instanceof ScanValidationError && /Two tiles cannot both replace/.test(e.message)
    );
    await assert.rejects(
      () =>
        identifyTilesAsNewCopies(userId, tileIds, {
          stampId: stamp,
          conditionId,
          ownWays: [{ tileId: otherTiles[0], replacesItemId: null }],
        }),
      (e: unknown) => e instanceof ScanValidationError && /not being identified/.test(e.message)
    );
    assert.equal(await prisma.item.count({ where: { collectionId } }), copiesBefore);
    for (const tileId of tileIds) {
      const tile = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileId } });
      assert.equal(tile.state, "unidentified");
    }
  });

  // ── One tile through the run (#3216): one tile is a run with one row ───────────────────────────
  //
  // Picking a stamp for one tile opens the run's form, so the single tile's cases are held here on
  // the run's write too, with one tile in it. Each is told against `identifyTilesAsNewCopies` — the
  // write the condition step makes — rather than against figures of its own.

  /** What a copy is, as the two writes must agree on it — nothing that names the copy or its order. */
  async function copyAsWritten(itemId: string) {
    const item = await prisma.item.findUniqueOrThrow({
      where: { id: itemId },
      select: {
        stampId: true,
        conditionId: true,
        certificateStatusId: true,
        formatId: true,
        locationId: true,
        locationRef: true,
        inCollection: true,
        forSale: true,
        forTrade: true,
        deliveryState: true,
        franking: true,
        valuationMethod: true,
        valueModifierPercent: true,
        valueModifierAmount: true,
        valueModifierNote: true,
        faults: { select: { fault: { select: { name: true } } } },
        tags: { select: { tag: { select: { name: true } } } },
        stamps: { orderBy: { sortOrder: "asc" }, select: { stampId: true, quantity: true, formatId: true } },
        photos: { orderBy: { sortOrder: "asc" }, select: { role: true, sortOrder: true, tileId: true } },
      },
    });
    return {
      ...item,
      valueModifierAmount: item.valueModifierAmount?.toFixed(2) ?? null,
      faults: item.faults.map((f) => f.fault.name).sort(),
      tags: item.tags.map((t) => t.tag.name).sort(),
    };
  }

  it("makes of one tile through the run the copy the condition step makes for the same answers (#3216)", async () => {
    const viaStep = await orderWithTiles();
    const viaRun = await orderWithTiles();
    const stamp = (await prisma.stamp.create({ data: { collectionId, name: "One row" } })).id;
    const location = await prisma.location.create({
      data: { collectionId, code: `R${Date.now()}`, name: "One-row box" },
    });
    const fault = await prisma.fault.create({
      data: { collectionId, name: `Thin ${Math.random()}`, sortOrder: 61 },
    });
    const tag = await prisma.tag.create({ data: { collectionId, name: `one-row-${Math.random()}` } });
    const typedFault = `Typed fault ${Math.random()}`;
    const typedTag = `typed-tag-${Math.random()}`;
    const faults = [
      { id: fault.id, name: fault.name },
      { id: null, name: typedFault },
    ];
    const tags = [
      { id: tag.id, name: tag.name, color: null },
      { id: null, name: typedTag, color: null },
    ];
    const valueModifier = { percent: 150, amount: "2.00", note: "Stempel Danzig" };

    // Every answer the two screens share for a loose stamp, none left at its default.
    const stepCopy = await identifyTileAsNewCopy(userId, viaStep.tileIds[0], {
      lotId: viaStep.lotId,
      stampId: stamp,
      conditionId: mintConditionId,
      certificateStatusId,
      formatId,
      locationId: location.id,
      locationRef: "A12",
      inCollection: false,
      forSale: true,
      forTrade: true,
      faults,
      tags,
      valueModifier,
    });
    const [runCopy] = await identifyTilesAsChecklistStamps(userId, {
      checklistId: null,
      stampId: stamp,
      shared: {
        conditionId: mintConditionId,
        certificateStatusId,
        formatId,
        lotId: viaRun.lotId,
        location: { locationId: location.id, locationRef: "A12" },
        disposition: { inCollection: false, forSale: true, forTrade: true },
      },
      tiles: [{ tileId: viaRun.tileIds[0], stampId: stamp, faults, tags, valueModifier }],
    });

    const step = await copyAsWritten(stepCopy.itemId);
    assert.deepEqual(await copyAsWritten(runCopy.itemId), step);
    // …and the answers were answers: nothing above is the default either write would have filled in.
    assert.equal(step.conditionId, mintConditionId);
    assert.equal(step.certificateStatusId, certificateStatusId);
    assert.equal(step.formatId, formatId);
    assert.equal(step.locationRef, "A12");
    assert.deepEqual(step.faults, [fault.name, typedFault].sort());
    assert.deepEqual(step.tags, [tag.name, typedTag].sort());
    assert.equal(step.valueModifierPercent, 150);
    assert.deepEqual(step.photos, [{ role: "front", sortOrder: 0, tileId: null }]);
    // A typed fault and a typed tag were born once, whichever write met them first.
    assert.equal(await prisma.fault.count({ where: { collectionId, name: typedFault } }), 1);
    assert.equal(await prisma.tag.count({ where: { collectionId, name: typedTag } }), 1);

    // Each copy is on its own order's lot, and each tile became its copy.
    const lotOf = async (itemId: string) =>
      (await prisma.item.findUniqueOrThrow({ where: { id: itemId }, select: { lotId: true } })).lotId;
    assert.equal(await lotOf(stepCopy.itemId), viaStep.lotId);
    assert.equal(await lotOf(runCopy.itemId), viaRun.lotId);
    for (const [tileId, itemId] of [
      [viaStep.tileIds[0], stepCopy.itemId],
      [viaRun.tileIds[0], runCopy.itemId],
    ]) {
      const tile = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileId } });
      assert.equal(tile.state, "consumed");
      assert.equal(tile.itemId, itemId);
    }

    // The strip and *Just identified* read both the same way: what the copy is, by its tile.
    const consumedOn = async (purchaseId: string, tileId: string) => {
      const { batches } = await listScans(userId, { purchaseId });
      const [entry] = identifyHistory(batches);
      const tile = batches[0].tiles.find((t) => t.id === tileId);
      return {
        stampName: tile?.item?.stampName,
        condition: tile?.item?.conditionAbbreviation,
        hasFront: Boolean(tile?.item?.frontPhotoId),
        tileFront: tile?.frontPhotoId,
        answers: { ...entry.answers, lotId: "" },
      };
    };
    assert.deepEqual(
      await consumedOn(viaRun.purchaseId, viaRun.tileIds[0]),
      await consumedOn(viaStep.purchaseId, viaStep.tileIds[0])
    );
  });

  it("leaves one tile through the run at the same defaults as the condition step, with nothing answered but the condition (#3216)", async () => {
    const viaStep = await orderWithTiles();
    const viaRun = await orderWithTiles();
    const stepCopy = await identifyTileAsNewCopy(userId, viaStep.tileIds[0], { stampId, conditionId });
    const [runCopy] = await identifyTilesAsChecklistStamps(userId, {
      checklistId: null,
      stampId,
      shared: runShared({
        certificateStatusId: "",
        disposition: { inCollection: false, forSale: false, forTrade: false },
      }),
      tiles: [{ tileId: viaRun.tileIds[0], stampId }],
    });
    assert.deepEqual(await copyAsWritten(runCopy.itemId), await copyAsWritten(stepCopy.itemId));
    // The other tile of each card is untouched: a run of one row is about its one tile.
    for (const tileId of [viaStep.tileIds[1], viaRun.tileIds[1]]) {
      assert.equal((await prisma.scanTile.findUniqueOrThrow({ where: { id: tileId } })).state, "unidentified");
    }
  });

  it("asks one tile through the run for a lot only when the order has more than one, and refuses another order's (#3216)", async () => {
    const order = await orderWithTiles();
    const one = (tileId: string, lotId: string) =>
      identifyTilesAsChecklistStamps(userId, {
        checklistId: null,
        stampId,
        shared: runShared({ lotId }),
        tiles: [{ tileId, stampId }],
      });
    // One lot answers it silently, as the condition step's write does.
    const [first] = await one(order.tileIds[0], "");
    assert.equal((await prisma.item.findUniqueOrThrow({ where: { id: first.itemId } })).lotId, order.lotId);

    // A second lot makes it unanswerable from the card: refused in the condition step's own words.
    const second = await createLot(userId, order.purchaseId, 40);
    await assert.rejects(
      () => one(order.tileIds[1], ""),
      (e: unknown) => e instanceof ScanValidationError && e.message === "Choose which lot this copy belongs to."
    );
    // A lot of another order is what a stale remembered answer looks like.
    const elsewhere = await newOrder();
    await assert.rejects(
      () => one(order.tileIds[1], elsewhere.lotId),
      (e: unknown) => e instanceof ScanValidationError && e.message === "That lot is not on this order."
    );
    assert.equal(
      (await prisma.scanTile.findUniqueOrThrow({ where: { id: order.tileIds[1] } })).state,
      "unidentified"
    );
    // Told which, it lands there.
    const [onSecond] = await one(order.tileIds[1], second);
    assert.equal((await prisma.item.findUniqueOrThrow({ where: { id: onSecond.itemId } })).lotId, second);
  });

  it("identifies one parked tile through the run, spending its doubt and its shortlist (#597, #607, #3216)", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    await addTileCandidate(userId, [tileIds[0]], variantAId);
    await parkTile(userId, tileIds[0], "watermark?");
    await addTileCandidate(userId, [tileIds[0]], variantBId);
    assert.equal(await countParkedTiles({ collectionId, purchaseId }), 1);

    // Straight from `parked`, as the condition step's write takes it: no un-parking step in front.
    const [copy] = await identifyTilesAsChecklistStamps(userId, {
      checklistId: null,
      stampId: variantAId,
      shared: runShared(),
      tiles: [{ tileId: tileIds[0], stampId: variantAId }],
    });
    const consumed = await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[0] } });
    assert.equal(consumed.state, "consumed");
    assert.equal(consumed.itemId, copy.itemId);
    assert.equal(await countParkedTiles({ collectionId, purchaseId }), 0);
    assert.equal(
      await prisma.photo.count({ where: { itemId: copy.itemId } }),
      1,
      "the parked tile's own picture is what the copy got"
    );
    // Nothing of the narrowing survives the identification (#607).
    assert.equal(await prisma.scanTileCandidate.count({ where: { tileId: tileIds[0] } }), 0);

    // …and the batch is finished with once its last tile leaves the queue, whichever write took it.
    const midway = await prisma.scanSheet.findFirstOrThrow({ where: { purchaseId } });
    assert.equal(midway.batchDoneAt, null, "one tile is still waiting");
    await identifyTilesAsChecklistStamps(userId, {
      checklistId: null,
      stampId: variantAId,
      shared: runShared(),
      tiles: [{ tileId: tileIds[1], stampId: variantAId }],
    });
    assert.ok((await prisma.scanSheet.findFirstOrThrow({ where: { purchaseId } })).batchDoneAt);
  });

  it("lets one tile through the run replace a held copy, as the condition step's write does (#1937, #3216)", async () => {
    const { tileIds } = await orderWithTiles();
    const stamp = (await prisma.stamp.create({ data: { collectionId, name: "One row replaces" } })).id;
    const old = await heldCopy(stamp);
    const taken = await heldCopy(stamp);
    const copiesBefore = await prisma.item.count({ where: { collectionId } });

    const one = (tileId: string, replacesItemId: string) =>
      identifyTilesAsChecklistStamps(userId, {
        checklistId: null,
        stampId: stamp,
        shared: runShared(),
        tiles: [{ tileId, stampId: stamp, replacesItemId }],
      });
    const [outcome] = await one(tileIds[0], old);
    assert.deepEqual(await openPairsReplacing(old), [{ newItemId: outcome.itemId, oldItemId: old }]);
    // The old copy lies where it lay, still in the collection; the new one is the run's answer.
    assert.deepEqual(
      await prisma.item.findUniqueOrThrow({ where: { id: old }, select: { inCollection: true, forSale: true } }),
      { inCollection: true, forSale: false }
    );
    assert.equal(
      (await prisma.item.findUniqueOrThrow({ where: { id: outcome.itemId } })).inCollection,
      true
    );

    // A copy already being replaced is refused before anything exists, in the same words.
    await assert.rejects(
      () => one(tileIds[1], old),
      (e: unknown) => e instanceof ScanValidationError && /already being replaced/.test(e.message)
    );
    assert.equal(await prisma.item.count({ where: { collectionId } }), copiesBefore + 1);
    assert.equal((await prisma.scanTile.findUniqueOrThrow({ where: { id: tileIds[1] } })).state, "unidentified");
    assert.deepEqual(await openPairsReplacing(taken), []);
  });

  it("surfaces one tile identified through the run as a stamp on none of the sale's lines (#3216)", async () => {
    const { purchaseId, lotId, tileIds } = await orderWithTiles();
    const seller = await prisma.contact.create({
      data: { collectionId, name: "One-row seller", seller: true },
      select: { id: true },
    });
    const platform = await prisma.platform.create({
      data: { collectionId, name: `One-row house ${Math.random()}` },
      select: { id: true },
    });
    const sale = await prisma.auctionSale.create({
      data: {
        collectionId,
        sellerId: seller.id,
        platformId: platform.id,
        name: "One-row sale",
        currency: "EUR",
        purchaseId,
      },
      select: { id: true },
    });
    await prisma.auctionLot.create({
      data: {
        auctionSaleId: sale.id,
        auctionLotNo: 1,
        endsAt: new Date("2026-02-01"),
        purchaseLotId: lotId,
        lines: { create: [{ stampId: describedStampId, conditionId }] },
      },
    });
    const one = (tileId: string, stamp: string) =>
      identifyTilesAsChecklistStamps(userId, {
        checklistId: null,
        stampId: stamp,
        shared: runShared({ certificateStatusId: "" }),
        tiles: [{ tileId, stampId: stamp }],
      });
    await one(tileIds[0], describedStampId);
    await one(tileIds[1], stampId);
    const { batches, fromAuction } = await listScans(userId, { purchaseId });
    assert.equal(fromAuction, true);
    const tiles = batches[0].tiles;
    assert.equal(tiles.find((t) => t.id === tileIds[0])?.outsideDescription, false);
    assert.equal(tiles.find((t) => t.id === tileIds[1])?.outsideDescription, true);
  });

  // ── A set of possible stamps and a repeat, through the run (#3217) ──────────────────────────────

  /** A copy's stamp as a set leaves it: the pointer, the candidates and the trees they span. */
  async function stampAsWritten(itemId: string) {
    const item = await prisma.item.findUniqueOrThrow({
      where: { id: itemId },
      select: { stampId: true, candidateTrees: true, candidates: { select: { stampId: true } } },
    });
    return {
      stampId: item.stampId,
      candidateTrees: item.candidateTrees,
      candidates: item.candidates.map((c) => c.stampId).sort(),
    };
  }

  it("identifies tiles through the run as one of several stamps, each copy as the condition step makes it (#1651, #3217)", async () => {
    const viaStep = await orderWithTiles();
    const viaRun = await orderWithTiles();
    const set = [stampId, describedStampId];
    const [stepCopy] = await identifyTilesAsNewCopies(userId, [viaStep.tileIds[0]], {
      stampId,
      conditionId,
      candidateStampIds: set,
    });
    const runCopies = await identifyTilesAsChecklistStamps(userId, {
      checklistId: null,
      stampId,
      shared: runShared({
        certificateStatusId: "",
        disposition: { inCollection: false, forSale: false, forTrade: false },
      }),
      tiles: viaRun.tileIds.map((tileId) => ({ tileId, stampId })),
      candidateStampIds: set,
    });
    assert.equal(runCopies.length, viaRun.tileIds.length);

    const step = await stampAsWritten(stepCopy.itemId);
    assert.deepEqual(step.candidates, [...set].sort());
    assert.ok(step.candidateTrees >= 1);
    for (const [i, copy] of runCopies.entries()) {
      // The set, the pointer and the trees — and everything else about the copy.
      assert.deepEqual(await stampAsWritten(copy.itemId), step);
      assert.deepEqual(await copyAsWritten(copy.itemId), await copyAsWritten(stepCopy.itemId));
      // One copy per tile, each with its own tile's pictures.
      const tile = await prisma.scanTile.findUniqueOrThrow({ where: { id: viaRun.tileIds[i] } });
      assert.equal(tile.state, "consumed");
      assert.equal(tile.itemId, copy.itemId);
    }
    assert.notEqual(runCopies[0].itemId, runCopies[1].itemId);
  });

  it("reads a set of one stamp, or none, as no set: an ordinary copy of the run's stamp (#3217)", async () => {
    const { tileIds } = await orderWithTiles();
    const one = (tileId: string, candidateStampIds: string[] | null) =>
      identifyTilesAsChecklistStamps(userId, {
        checklistId: null,
        stampId,
        shared: runShared({ certificateStatusId: "" }),
        tiles: [{ tileId, stampId }],
        candidateStampIds,
      });
    const [single] = await one(tileIds[0], [stampId]);
    const [none] = await one(tileIds[1], null);
    for (const copy of [single, none]) {
      assert.deepEqual(await stampAsWritten(copy.itemId), { stampId, candidateTrees: 0, candidates: [] });
    }
  });

  it("refuses a set through the run before any copy exists (#3217)", async () => {
    const { tileIds } = await orderWithTiles();
    const held = await orderWithTiles();
    const old = (await identifyTileAsNewCopy(userId, held.tileIds[0], { stampId, conditionId })).itemId;
    const { checklistId, stampIds } = await issueWithStamps(["Set 1", "Set 2"]);
    const copiesBefore = await prisma.item.count({ where: { collectionId } });
    const run = (over: Partial<IssueRunIdentification>) =>
      identifyTilesAsChecklistStamps(userId, {
        checklistId: null,
        stampId,
        shared: runShared({ certificateStatusId: "" }),
        tiles: tileIds.map((tileId) => ({ tileId, stampId })),
        ...over,
      });
    const refused = (pattern: RegExp) => (e: unknown) =>
      e instanceof ScanValidationError && pattern.test(e.message);

    // The set leads with the stamp the tiles are identified as.
    await assert.rejects(
      () => run({ candidateStampIds: [describedStampId, stampId] }),
      refused(/must start with the stamp the tiles are identified as/)
    );
    // Every stamp of it is this collection's.
    await assert.rejects(
      () => run({ candidateStampIds: [stampId, "no-such-stamp"] }),
      refused(/Stamp not found in this collection/)
    );
    // A piece that is one of several stamps takes no held copy's place (#1937).
    await assert.rejects(
      () =>
        run({
          candidateStampIds: [stampId, describedStampId],
          tiles: [{ tileId: tileIds[0], stampId, replacesItemId: old }],
        }),
      refused(/replaces no copy/)
    );
    // A set is one answer for every tile: a checklist's run, each tile its own stamp, takes none.
    await assert.rejects(
      () =>
        run({
          checklistId,
          stampId: null,
          tiles: tileIds.map((tileId, i) => ({ tileId, stampId: stampIds[i] })),
          candidateStampIds: [stampIds[0], stampIds[1]],
        }),
      refused(/only be given to tiles identified as one stamp/)
    );

    assert.equal(await prisma.item.count({ where: { collectionId } }), copiesBefore);
    for (const tileId of tileIds) {
      assert.equal((await prisma.scanTile.findUniqueOrThrow({ where: { id: tileId } })).state, "unidentified");
    }
    assert.deepEqual(await openPairsReplacing(old), []);
  });

  it("repeats an identification through the run: the history row's answers as For all tiles make the copy again (#757, #3217)", async () => {
    const first = await orderWithTiles();
    const next = await orderWithTiles();
    const stamp = (await prisma.stamp.create({ data: { collectionId, name: "Repeated" } })).id;
    const location = await prisma.location.create({
      data: { collectionId, code: `P${Date.now()}`, name: "Repeat box" },
    });
    // The identification to repeat, no answer left at its default.
    const [original] = await identifyTilesAsChecklistStamps(userId, {
      checklistId: null,
      stampId: stamp,
      shared: {
        conditionId: mintConditionId,
        certificateStatusId,
        formatId,
        lotId: first.lotId,
        location: { locationId: location.id, locationRef: "B7" },
        disposition: { inCollection: false, forSale: true, forTrade: false },
      },
      tiles: [{ tileId: first.tileIds[0], stampId: stamp }],
    });

    // What a press on the history row hands the run is the row's own answers — offered for one tile
    // and for several, the copy carrying nothing beyond its stamp.
    const { batches } = await listScans(userId, { purchaseId: first.purchaseId });
    const [row] = identifyHistory(batches);
    assert.equal(row.tileId, first.tileIds[0]);
    assert.equal(row.answers.stampId, stamp);
    assert.equal(historyRowRepeats(row, 1), true);
    assert.equal(historyRowRepeats(row, 2), true);
    const offered = (lotIds: string[]) => ({
      conditionIds: [conditionId, mintConditionId],
      certificateStatusIds: [certificateStatusId],
      formatIds: [formatId],
      locationIds: [location.id],
      lotIds,
    });

    // Onto the card's other tile: the lot repeated is this order's own.
    const sameOrder = runSharedFromRepeat(row.answers, offered([first.lotId]));
    assert.equal(sameOrder.lotId, first.lotId);
    const [onSameCard] = await identifyTilesAsChecklistStamps(userId, {
      checklistId: null,
      stampId: row.answers.stampId,
      shared: sameOrder,
      tiles: [{ tileId: first.tileIds[1], stampId: row.answers.stampId }],
    });
    // Onto another order's card: its lot is not offered there, so the first one that is, is taken.
    const otherOrder = runSharedFromRepeat(row.answers, offered([next.lotId]));
    assert.equal(otherOrder.lotId, next.lotId);
    const [onNextCard] = await identifyTilesAsChecklistStamps(userId, {
      checklistId: null,
      stampId: row.answers.stampId,
      shared: otherOrder,
      tiles: [{ tileId: next.tileIds[0], stampId: row.answers.stampId }],
    });
    // …and the condition step's write, given the same row as it was given until now.
    const viaStep = await identifyTileAsNewCopy(userId, next.tileIds[1], {
      lotId: next.lotId,
      stampId: row.answers.stampId,
      conditionId: row.answers.conditionId,
      certificateStatusId: row.answers.certificateStatusId || null,
      formatId: row.answers.formatId || null,
      locationId: row.answers.locationId || null,
      locationRef: row.answers.locationRef || null,
      ...row.answers.disposition,
    });

    const written = await copyAsWritten(original.itemId);
    assert.equal(written.conditionId, mintConditionId);
    assert.equal(written.certificateStatusId, certificateStatusId);
    assert.equal(written.formatId, formatId);
    assert.equal(written.locationRef, "B7");
    assert.equal(written.forSale, true);
    for (const copy of [onSameCard, onNextCard, viaStep]) {
      assert.deepEqual(await copyAsWritten(copy.itemId), written);
    }
    const lotOf = async (itemId: string) =>
      (await prisma.item.findUniqueOrThrow({ where: { id: itemId }, select: { lotId: true } })).lotId;
    assert.equal(await lotOf(onSameCard.itemId), first.lotId);
    assert.equal(await lotOf(onNextCard.itemId), next.lotId);
  });

  // ── *Identify again* through the run (#584, #3218) ──────────────────────────────────────────────

  /**
   * A correction as the run submits it (#3218): its one row turned into the correction's own form
   * and read as `reidentifyTileAction` reads it — everything of that caller but the session — then
   * handed to the one write a correction has. The cases below are #584's own, through this caller.
   */
  async function correctThroughRun(tileId: string, input: IssueRunIdentification) {
    const answers = runCorrectionOf(input);
    assert.ok(answers, "a run of one stamp over one tile is a correction");
    const fd = new FormData();
    for (const [name, value] of runCorrectionFormFields(answers)) fd.set(name, value);
    const correction = tileReidentificationFromForm(fd);
    assert.ok(correction, "the form names its stamp");
    return reidentifyTileCopy(userId, tileId, correction);
  }
  const oneRow = (
    tileId: string,
    stamp: string,
    shared: RunCopyDetails,
    over: Partial<IssueRunIdentification> = {}
  ): IssueRunIdentification => ({
    checklistId: null,
    stampId: stamp,
    shared,
    tiles: [{ tileId, stampId: stamp }],
    ...over,
  });
  const noDisposition = { inCollection: false, forSale: false, forTrade: false };

  it("identifies a consumed tile's copy again through the run — the whole answer, and the same copy (#584, #3218)", async () => {
    const { purchaseId, tileIds } = await orderWithTiles();
    const location = await prisma.location.create({
      data: { collectionId, code: `C${Date.now()}`, name: "Corrections box" },
    });
    // Two copies made alike: one corrected through the run, its twin by the write as the condition
    // step has always called it.
    const outcome = await identifyTileAsNewCopy(userId, tileIds[0], {
      stampId: baseStampId,
      conditionId,
      certificateStatusId,
    });
    const twin = await identifyTileAsNewCopy(userId, tileIds[1], {
      stampId: baseStampId,
      conditionId,
      certificateStatusId,
    });
    const photoId = (await prisma.photo.findFirstOrThrow({ where: { itemId: outcome.itemId } })).id;
    const copiesBefore = await prisma.item.count({ where: { lot: { purchaseId } } });

    // #584's mistake caught on the card: the watermark variant, mint rather than used, a pair, and
    // the certificate belonged to the piece it was confused with — answered on the row itself.
    const corrected = await correctThroughRun(
      tileIds[0],
      oneRow(tileIds[0], variantAId, runShared(), {
        tiles: [
          {
            tileId: tileIds[0],
            stampId: variantAId,
            overrides: {
              conditionId: mintConditionId,
              certificateStatusId: "",
              formatId,
              location: { locationId: location.id, locationRef: "C3" },
              disposition: { inCollection: false, forSale: true, forTrade: false },
            },
          },
        ],
      })
    );
    assert.equal(corrected.itemId, outcome.itemId, "the same copy, corrected — never a second one");
    assert.equal(corrected.itemNo, outcome.itemNo);
    assert.equal(await prisma.item.count({ where: { lot: { purchaseId } } }), copiesBefore, "no copy was created");

    await reidentifyTileCopy(userId, tileIds[1], {
      stampId: variantAId,
      conditionId: mintConditionId,
      certificateStatusId: null,
      formatId,
      locationId: location.id,
      locationRef: "C3",
      inCollection: false,
      forSale: true,
      forTrade: false,
    });
    const written = await copyAsWritten(outcome.itemId);
    assert.equal(written.stampId, variantAId);
    assert.equal(written.conditionId, mintConditionId);
    assert.equal(written.formatId, formatId);
    assert.equal(written.locationId, location.id);
    assert.equal(written.locationRef, "C3");
    assert.equal(written.forSale, true);
    assert.equal(written.inCollection, false);
    // An answer emptied on the row is the collector **clearing** it: the certificate comes off.
    assert.equal(written.certificateStatusId, null);
    assert.deepEqual(await copyAsWritten(twin.itemId), written, "the copy the condition step's correction leaves");

    // The images stay where they went, and the changed stamp is in the copy's refinement history.
    assert.equal((await prisma.photo.findUniqueOrThrow({ where: { id: photoId } })).itemId, outcome.itemId);
    const history = await prisma.itemVariantHistory.findMany({
      where: { itemId: outcome.itemId },
      select: { fromStampId: true, toStampId: true },
    });
    assert.deepEqual(history, [{ fromStampId: baseStampId, toStampId: variantAId }]);

    // The tile still says what it became, and carries what the next correction opens on.
    const { batches } = await listScans(userId, { purchaseId });
    const tile = batches[0].tiles.find((t) => t.id === tileIds[0]);
    assert.equal(tile?.state, "consumed");
    assert.equal(tile?.item?.stampId, variantAId);
    assert.equal(tile?.item?.conditionId, mintConditionId);
    assert.equal(tile?.item?.formatId, formatId);
  });

  it("corrects through the run only what the piece is: never the lot, the faults, the tags, the modifier or a replaced copy (#584, #3218)", async () => {
    const { purchaseId, lotId, tileIds } = await orderWithTiles();
    const otherLotId = await createLot(userId, purchaseId, 40);
    const fault = await prisma.fault.create({
      data: { collectionId, name: `Thin ${Date.now()}`, sortOrder: 0 },
    });
    const tag = await prisma.tag.create({ data: { collectionId, name: `Show ${Date.now()}` } });
    const held = await heldCopy(stampId);
    // A copy with everything a correction leaves alone: its lot, a fault, a tag, a value modifier.
    const [outcome] = await identifyTilesAsChecklistStamps(userId, {
      checklistId: null,
      stampId,
      shared: runShared({ lotId, certificateStatusId: "", disposition: noDisposition }),
      tiles: [
        {
          tileId: tileIds[0],
          stampId,
          faults: [{ id: fault.id, name: fault.name }],
          tags: [{ id: tag.id, name: tag.name, color: null }],
          valueModifier: { percent: 50, amount: null, note: "thin" },
        },
      ],
    });
    const before = await copyAsWritten(outcome.itemId);
    assert.deepEqual(before.faults, [fault.name]);
    assert.deepEqual(before.tags, [tag.name]);
    assert.equal(before.valueModifierPercent, 50);
    const lotBefore = await prisma.item.findUniqueOrThrow({
      where: { id: outcome.itemId },
      select: { lotId: true, deliveryState: true },
    });
    assert.equal(lotBefore.lotId, lotId);

    // The run's row can carry all of these for an identification; a correction reads none of them.
    await correctThroughRun(
      tileIds[0],
      oneRow(tileIds[0], variantBId, runShared({ lotId: otherLotId, certificateStatusId: "", disposition: noDisposition }), {
        tiles: [
          {
            tileId: tileIds[0],
            stampId: variantBId,
            overrides: { lotId: otherLotId },
            faults: [],
            tags: [],
            valueModifier: null,
            replacesItemId: held,
          },
        ],
      })
    );

    const after = await copyAsWritten(outcome.itemId);
    assert.equal(after.stampId, variantBId);
    assert.deepEqual(after, { ...before, stampId: variantBId, stamps: after.stamps });
    assert.deepEqual(
      await prisma.item.findUniqueOrThrow({
        where: { id: outcome.itemId },
        select: { lotId: true, deliveryState: true },
      }),
      lotBefore,
      "the lot the money came from, and the delivery axis, are untouched"
    );
    assert.deepEqual(await openPairsReplacing(held), [], "a correction replaces no copy");
  });

  it("refuses a correction through the run on a tile that became no copy, or one whose copy is gone (#584, #3218)", async () => {
    const { tileIds } = await orderWithTiles();
    // Still waiting: there is nothing to correct, and identifying is the move.
    await assert.rejects(
      () => correctThroughRun(tileIds[0], oneRow(tileIds[0], stampId, runShared())),
      ScanValidationError
    );

    const outcome = await identifyTileAsNewCopy(userId, tileIds[1], { stampId, conditionId });
    // A loose stamp always has a condition: a row with none is refused, by the write, as it was.
    await assert.rejects(
      () => correctThroughRun(tileIds[1], oneRow(tileIds[1], variantAId, runShared({ conditionId: "" }))),
      ConditionRequiredError
    );
    // A stamp from another collection is refused by the copy write itself.
    await assert.rejects(() => correctThroughRun(tileIds[1], oneRow(tileIds[1], foreignStampId, runShared())));
    assert.equal(
      (await prisma.item.findUniqueOrThrow({ where: { id: outcome.itemId }, select: { stampId: true } })).stampId,
      stampId,
      "a refused correction leaves the copy as it was"
    );

    await prisma.item.delete({ where: { id: outcome.itemId } });
    await assert.rejects(
      () => correctThroughRun(tileIds[1], oneRow(tileIds[1], variantBId, runShared())),
      ScanValidationError
    );
  });

  it("corrects through the run to one of several stamps, and a correction without a set drops it (#1651, #3218)", async () => {
    const { tileIds } = await orderWithTiles();
    const set = [stampId, describedStampId];
    const outcome = await identifyTileAsNewCopy(userId, tileIds[0], { stampId, conditionId });
    const twin = await identifyTileAsNewCopy(userId, tileIds[1], { stampId, conditionId });
    assert.deepEqual(await stampAsWritten(outcome.itemId), { stampId, candidateTrees: 0, candidates: [] });

    // *Several possible variants…* on a correction: the run names the set, the copy is given it.
    await correctThroughRun(
      tileIds[0],
      oneRow(tileIds[0], stampId, runShared({ certificateStatusId: "" }), { candidateStampIds: set })
    );
    await reidentifyTileCopy(userId, tileIds[1], { stampId, conditionId, candidateStampIds: set });
    const asSet = await stampAsWritten(outcome.itemId);
    assert.deepEqual(asSet.candidates, [...set].sort());
    assert.ok(asSet.candidateTrees >= 1);
    assert.deepEqual(await stampAsWritten(twin.itemId), asSet, "as the condition step's correction leaves it");

    // …and a correction to one stamp re-answers the set too.
    await correctThroughRun(tileIds[0], oneRow(tileIds[0], stampId, runShared({ certificateStatusId: "" })));
    assert.deepEqual(await stampAsWritten(outcome.itemId), { stampId, candidateTrees: 0, candidates: [] });
  });

  it("is no correction for a checklist's run or for several tiles: nothing is written (#3218)", async () => {
    const { tileIds } = await orderWithTiles();
    const outcome = await identifyTileAsNewCopy(userId, tileIds[0], { stampId, conditionId });
    const before = await copyAsWritten(outcome.itemId);
    assert.equal(
      runCorrectionOf({
        checklistId: null,
        stampId: variantAId,
        shared: runShared(),
        tiles: [
          { tileId: tileIds[0], stampId: variantAId },
          { tileId: tileIds[1], stampId: variantAId },
        ],
      }),
      null
    );
    assert.equal(
      runCorrectionOf({
        checklistId: "some-checklist",
        stampId: null,
        shared: runShared(),
        tiles: [{ tileId: tileIds[0], stampId: variantAId }],
      }),
      null
    );
    assert.deepEqual(await copyAsWritten(outcome.itemId), before);
  });
});
