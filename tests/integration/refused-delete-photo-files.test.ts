import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import sharp from "sharp";
import { prisma } from "./owner-db";
import { deleteItem } from "../../src/lib/holdings/copies";
import { deleteOffer } from "../../src/lib/offers/lifecycle";
import { applyPhotoChangeSet, stageUpload } from "../../src/lib/photos";
import { getActiveStorage, getStorage, permanentPrefix, variantKey } from "../../src/lib/storage";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-refused-delete-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

// A delete the database refuses leaves the photo files where they are (#3798): a copy on a sale or a
// trade, and an offer a set of which is sold while it is being deleted. One that goes through takes them.

type StoredPhoto = { storageBackend: string; storageKey: string; mime: string };

/** Which of a photo's two files are in storage. */
async function filesOf(photo: StoredPhoto): Promise<string[]> {
  const there: string[] = [];
  for (const variant of ["full", "thumb"] as const) {
    const found = await getStorage(photo.storageBackend)
      .stat(variantKey(photo.storageKey, variant, photo.mime))
      .catch(() => null);
    if (found) there.push(variant);
  }
  return there;
}

describe("photo files of a delete that is refused (#3798)", () => {
  const ts = Date.now();
  const userId = `test-user-refused-delete-${ts}`;
  let collectionId: string;
  let conditionId: string;
  let stampId: string;
  let platformId: string;
  let nextNo = 1;

  /** A copy with a front and a back. */
  async function copyWithPhotos(): Promise<{ itemId: string; photos: StoredPhoto[] }> {
    const { id: itemId } = await prisma.item.create({
      data: { collectionId, itemNo: nextNo++, stampId, conditionId },
      select: { id: true },
    });
    const uploads = [];
    for (const green of [90, 180]) {
      const bytes = await sharp({ create: { width: 160, height: 120, channels: 3, background: { r: nextNo, g: green, b: 60 } } })
        .jpeg()
        .toBuffer();
      uploads.push(await stageUpload(userId, collectionId, { bytes, mime: "image/jpeg" }));
    }
    await applyPhotoChangeSet(userId, collectionId, itemId, {
      add: [
        { uploadId: uploads[0]!.id, role: "front", title: null, sortOrder: 0 },
        { uploadId: uploads[1]!.id, role: "back", title: null, sortOrder: 1 },
      ],
      update: [],
      remove: [],
    });
    const photos = await prisma.photo.findMany({
      where: { itemId },
      select: { storageBackend: true, storageKey: true, mime: true },
    });
    assert.equal(photos.length, 2);
    for (const photo of photos) assert.deepEqual(await filesOf(photo), ["full", "thumb"]);
    return { itemId, photos };
  }

  /** An offer of one set, with an original uploaded straight to it. */
  async function offerWithPhoto() {
    const offer = await prisma.offer.create({
      data: { collectionId, offerNo: nextNo++, platformId, currency: "EUR", price: "1.00" },
    });
    const offerSet = await prisma.offerSet.create({ data: { offerId: offer.id } });
    const storage = getActiveStorage();
    const photo = { storageBackend: storage.backend, storageKey: permanentPrefix(collectionId, `offer-${offer.id}`), mime: "image/png" };
    for (const variant of ["full", "thumb"] as const) {
      await storage.put(variantKey(photo.storageKey, variant, photo.mime), Buffer.from(variant), photo.mime, "delivery");
    }
    await prisma.photo.create({ data: { ...photo, offerId: offer.id, kind: "original", width: 1, height: 1, sizeBytes: 4 } });
    return { offerId: offer.id, offerSetId: offerSet.id, photo };
  }

  const makeSale = () =>
    prisma.sale.create({
      data: { collectionId, saleNo: nextNo++, platformId, soldAt: new Date("2026-03-01"), currency: "EUR" },
    });

  async function assertKept({ itemId, photos }: { itemId: string; photos: StoredPhoto[] }) {
    assert.equal(await prisma.item.count({ where: { id: itemId } }), 1);
    assert.equal(await prisma.photo.count({ where: { itemId } }), photos.length);
    for (const photo of photos) assert.deepEqual(await filesOf(photo), ["full", "thumb"]);
  }

  before(async () => {
    await prisma.user.create({
      data: {
        id: userId,
        name: "Refused delete",
        email: `${userId}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-refused-delete-${ts}`, name: "Refused delete", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    conditionId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;
    stampId = (await prisma.stamp.create({ data: { collectionId, name: "Test stamp" } })).id;
    platformId = (await prisma.platform.create({ data: { collectionId, name: "Delcampe" } })).id;
  });

  after(async () => {
    await prisma.trade.deleteMany({ where: { collectionId } });
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  it("keeps the photos of a copy on a sale", async () => {
    const copy = await copyWithPhotos();
    const sale = await makeSale();
    await prisma.saleLine.create({ data: { saleId: sale.id, price: "1.00", items: { create: [{ itemId: copy.itemId }] } } });

    await assert.rejects(() => deleteItem(userId, collectionId, copy.itemId));
    await assertKept(copy);
  });

  it("keeps the photos of a copy on a trade", async () => {
    const copy = await copyWithPhotos();
    const partner = await prisma.contact.create({ data: { collectionId, name: "Partner" } });
    const trade = await prisma.trade.create({
      data: { collectionId, tradeNo: nextNo++, partnerId: partner.id, currency: "EUR" },
    });
    const section = await prisma.tradeSection.create({ data: { tradeId: trade.id, name: "Give" } });
    await prisma.tradeLine.create({ data: { tradeId: trade.id, sectionId: section.id, side: "give", itemId: copy.itemId } });

    await assert.rejects(() => deleteItem(userId, collectionId, copy.itemId));
    await assertKept(copy);
  });

  it("takes both files of each photo with a copy that is deleted, and no other copy's", async () => {
    const copy = await copyWithPhotos();
    const other = await copyWithPhotos();

    await deleteItem(userId, collectionId, copy.itemId);

    assert.equal(await prisma.item.count({ where: { id: copy.itemId } }), 0);
    for (const photo of copy.photos) assert.deepEqual(await filesOf(photo), []);
    await assertKept(other);
  });

  it("keeps the images of an offer whose set is sold while it is being deleted", async () => {
    const { offerId, offerSetId, photo } = await offerWithPhoto();
    const sale = await makeSale();

    // The sale is written and not yet committed: the delete does not see it, and waits for it.
    let refused: Promise<void> | undefined;
    await prisma.$transaction(
      async (tx) => {
        await tx.saleLine.create({ data: { saleId: sale.id, offerId, offerSetId, price: "1.00" } });
        const [{ pid }] = await tx.$queryRaw<[{ pid: number }]>`SELECT pg_backend_pid() AS pid`;
        refused = assert.rejects(() => deleteOffer(userId, collectionId, offerId));
        const until = Date.now() + 15_000;
        for (;;) {
          const [{ waiting }] = await prisma.$queryRaw<[{ waiting: bigint }]>`
            SELECT count(*) AS waiting FROM pg_stat_activity
             WHERE datname = current_database() AND ${pid}::int = ANY(pg_blocking_pids(pid))`;
          if (waiting > 0n) break;
          assert.ok(Date.now() < until, "the delete reached the sold set");
          await sleep(20);
        }
      },
      { timeout: 20_000 }
    );
    await refused;

    assert.equal(await prisma.offer.count({ where: { id: offerId } }), 1);
    assert.equal(await prisma.photo.count({ where: { offerId } }), 1);
    assert.deepEqual(await filesOf(photo), ["full", "thumb"]);
  });

  it("takes the images of an offer that is deleted", async () => {
    const { offerId, photo } = await offerWithPhoto();

    await deleteOffer(userId, collectionId, offerId);

    assert.equal(await prisma.offer.count({ where: { id: offerId } }), 0);
    assert.deepEqual(await filesOf(photo), []);
  });
});
