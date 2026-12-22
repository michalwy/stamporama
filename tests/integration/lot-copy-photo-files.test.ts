import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "../../src/lib/db";
import { deleteLot, removeLotItem, removeLotItems } from "../../src/lib/lots";
import { removeLotCopyByApi } from "../../src/lib/lot-copies-api";
import { createPurchase } from "../../src/lib/purchases";
import { applyPhotoChangeSet, stageUpload } from "../../src/lib/photos";
import { getStorage, variantKey } from "../../src/lib/storage";

// The filesystem backend under a throwaway directory, as the other photo tests do.
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-lot-copy-photos-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

// A copy that leaves through its purchase lot takes its photo files with it (#3337), as a copy
// deleted from the Copies list always has (#112): the cascade drops the `Photo` rows, and the files
// are deleted once the delete has committed — never when it is refused.

type StoredPhoto = { storageBackend: string; storageKey: string; mime: string };

async function bytesExist(photo: StoredPhoto): Promise<boolean> {
  const storage = getStorage(photo.storageBackend);
  try {
    for (const variant of ["full", "thumb"] as const) {
      await storage.get(variantKey(photo.storageKey, variant, photo.mime), photo.mime, "delivery");
    }
    return true;
  } catch {
    return false;
  }
}

describe("photo files of copies removed through a purchase lot (#3337)", () => {
  let userId: string;
  let collectionId: string;
  let conditionId: string;
  let stampId: string;
  let platformId: string;
  let purchaseId: string;
  let nextItemNo = 1;
  let nextSaleNo = 1;
  let red = 10;

  async function openLot(): Promise<string> {
    return (
      await prisma.purchaseLot.create({
        data: { purchaseId, title: `Lot ${nextItemNo}`, price: "10.00", status: "open" },
        select: { id: true },
      })
    ).id;
  }

  /** An ordered copy on the lot with one front photo; returns the copy and where its files are. */
  async function copyWithPhoto(lotId: string): Promise<{ itemId: string; photo: StoredPhoto }> {
    const itemId = (
      await prisma.item.create({
        data: {
          collectionId,
          itemNo: nextItemNo++,
          stampId,
          conditionId,
          lotId,
          deliveryState: "ordered",
          inCollection: false,
        },
        select: { id: true },
      })
    ).id;
    const bytes = await sharp({
      create: { width: 160, height: 120, channels: 3, background: { r: red++, g: 120, b: 60 } },
    })
      .jpeg()
      .toBuffer();
    const upload = await stageUpload(userId, collectionId, { bytes, mime: "image/jpeg" });
    await applyPhotoChangeSet(userId, collectionId, itemId, {
      add: [{ uploadId: upload.id, role: "front", title: null, sortOrder: 0 }],
      update: [],
      remove: [],
    });
    const photo = await prisma.photo.findFirstOrThrow({
      where: { itemId },
      select: { storageBackend: true, storageKey: true, mime: true },
    });
    assert.ok(await bytesExist(photo), "the photo's files are stored before the delete");
    return { itemId, photo };
  }

  /** Put the copy on a sale, which restricts deleting it. */
  async function sell(itemId: string) {
    const no = nextSaleNo++;
    const offer = await prisma.offer.create({
      data: { collectionId, offerNo: no, platformId, currency: "EUR", price: "1.00" },
    });
    const offerSet = await prisma.offerSet.create({ data: { offerId: offer.id } });
    const sale = await prisma.sale.create({
      data: { collectionId, saleNo: no, platformId, soldAt: new Date("2026-03-01"), currency: "EUR" },
    });
    const line = await prisma.saleLine.create({
      data: { saleId: sale.id, offerId: offer.id, offerSetId: offerSet.id, price: "1.00" },
    });
    await prisma.saleLineItem.create({ data: { saleLineId: line.id, itemId } });
  }

  before(async () => {
    const ts = Date.now();
    userId = `test-user-lot-copy-photos-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User lot-copy-photos-${ts}`,
        email: `test-lot-copy-photos-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: {
          slug: `col-lot-copy-photos-${ts}`,
          name: `Collection lot-copy-photos-${ts}`,
          baseCurrency: "EUR",
          ownerId: userId,
        },
      })
    ).id;
    conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
      })
    ).id;
    stampId = (await prisma.stamp.create({ data: { collectionId, name: "Test stamp" } })).id;
    platformId = (await prisma.platform.create({ data: { collectionId, name: "Delcampe" } })).id;
    purchaseId = (
      await createPurchase(userId, collectionId, { currency: "EUR", purchasedAt: "2026-01-01" })
    ).id;
  });

  after(async () => {
    // A sale line item restricts deleting its copy, so the sales go first.
    await prisma.saleLineItem.deleteMany({ where: { item: { collectionId } } });
    await prisma.saleLine.deleteMany({ where: { sale: { collectionId } } });
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.offerSet.deleteMany({ where: { offer: { collectionId } } });
    await prisma.offer.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("deletes the files of every copy of a deleted lot, and no other copy's", async () => {
    const lotId = await openLot();
    const a = await copyWithPhoto(lotId);
    const b = await copyWithPhoto(lotId);
    const elsewhere = await copyWithPhoto(await openLot());

    await deleteLot(userId, collectionId, lotId);

    assert.equal(await bytesExist(a.photo), false);
    assert.equal(await bytesExist(b.photo), false);
    assert.equal(await bytesExist(elsewhere.photo), true);
  });

  it("deletes the files of one copy removed from its lot, and keeps them when it is refused", async () => {
    const lotId = await openLot();
    const removed = await copyWithPhoto(lotId);
    const sold = await copyWithPhoto(lotId);
    await sell(sold.itemId);

    await removeLotItem(userId, collectionId, removed.itemId);
    assert.equal(await bytesExist(removed.photo), false);

    // The sale restricts the delete: the copy, its photo row and its files all stay.
    await assert.rejects(() => removeLotItem(userId, collectionId, sold.itemId));
    assert.equal(await prisma.item.count({ where: { id: sold.itemId } }), 1);
    assert.equal(await bytesExist(sold.photo), true);
  });

  it("deletes the files of the copies a bulk removal took, not of the ones it refused", async () => {
    const lotId = await openLot();
    const removed = await copyWithPhoto(lotId);
    const refused = await copyWithPhoto(lotId);
    await sell(refused.itemId);

    const result = await removeLotItems(userId, collectionId, purchaseId, {
      itemIds: [removed.itemId, refused.itemId],
    });
    assert.equal(result.removed, 1);
    assert.deepEqual(
      result.refused.map((r) => r.itemId),
      [refused.itemId]
    );
    assert.equal(await bytesExist(removed.photo), false);
    assert.equal(await bytesExist(refused.photo), true);
  });

  it("deletes the files of an ordered copy removed through the agent API", async () => {
    const lotId = await openLot();
    const removed = await copyWithPhoto(lotId);

    await removeLotCopyByApi(userId, collectionId, removed.itemId);

    assert.equal(await prisma.item.count({ where: { id: removed.itemId } }), 0);
    assert.equal(await bytesExist(removed.photo), false);
  });
});
