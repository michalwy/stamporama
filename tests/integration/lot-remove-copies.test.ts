import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { removeLotItems } from "../../src/lib/lots";
import { createPurchase } from "../../src/lib/purchases";

// *Remove from lot…* on the selection bar (#3010): `removeLotItem` for many. Each copy is deleted,
// the removal is bounded to one purchase, and a copy a sale still holds is named and left alone
// while the rest go.

describe("removeLotItems (#3010)", () => {
  let userId: string;
  let collectionId: string;
  let conditionId: string;
  let stampId: string;
  let platformId: string;
  let purchaseId: string;
  let lotA: string;
  let lotB: string;
  let otherPurchaseLot: string;
  let nextItemNo = 1;

  async function addCopy(lotId: string | null) {
    return prisma.item.create({
      data: {
        collectionId,
        itemNo: nextItemNo++,
        stampId,
        conditionId,
        lotId,
        deliveryState: "ordered",
        inCollection: false,
      },
      select: { id: true, itemNo: true },
    });
  }

  async function exists(id: string) {
    return (await prisma.item.count({ where: { id } })) === 1;
  }

  before(async () => {
    const ts = Date.now();
    userId = `test-user-remove-lot-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User remove-lot-${ts}`,
        email: `test-remove-lot-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const col = await prisma.collection.create({
      data: {
        slug: `col-remove-lot-${ts}`,
        name: `Collection remove-lot-${ts}`,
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
    stampId = (await prisma.stamp.create({ data: { collectionId, name: "Chopin 1949" } })).id;
    platformId = (await prisma.platform.create({ data: { collectionId, name: "Delcampe" } })).id;

    const purchase = await createPurchase(userId, collectionId, {
      currency: "EUR",
      purchasedAt: "2026-01-01",
    });
    purchaseId = purchase.id;
    const mk = async (pid: string, title: string) =>
      (
        await prisma.purchaseLot.create({
          data: { purchaseId: pid, title, price: "10.00", status: "open" },
          select: { id: true },
        })
      ).id;
    lotA = await mk(purchaseId, "Lot A");
    lotB = await mk(purchaseId, "Lot B");
    const other = await createPurchase(userId, collectionId, {
      currency: "EUR",
      purchasedAt: "2026-02-01",
    });
    otherPurchaseLot = await mk(other.id, "Elsewhere");
  });

  after(async () => {
    await prisma.saleLineItem.deleteMany({ where: { item: { collectionId } } });
    await prisma.saleLine.deleteMany({ where: { sale: { collectionId } } });
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.offerSet.deleteMany({ where: { offer: { collectionId } } });
    await prisma.offer.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("deletes the named copies across lots and names the lots they left", async () => {
    const a = await addCopy(lotA);
    const b = await addCopy(lotB);
    const keep = await addCopy(lotA);

    const result = await removeLotItems(userId, collectionId, purchaseId, { itemIds: [a.id, b.id] });
    assert.equal(result.removed, 2);
    assert.deepEqual(result.refused, []);
    assert.deepEqual(new Set(result.lotIds), new Set([lotA, lotB]));
    assert.equal(await exists(a.id), false);
    assert.equal(await exists(b.id), false);
    assert.equal(await exists(keep.id), true);
  });

  it("refuses a copy of another purchase or of no lot, and removes the rest", async () => {
    const good = await addCopy(lotA);
    const foreign = await addCopy(otherPurchaseLot);
    const loose = await addCopy(null);

    const result = await removeLotItems(userId, collectionId, purchaseId, {
      itemIds: [good.id, foreign.id, loose.id],
    });
    assert.equal(result.removed, 1);
    assert.equal(result.refused.length, 2);
    for (const r of result.refused) assert.match(r.reason, /not on this purchase/);
    assert.equal(await exists(good.id), false);
    assert.equal(await exists(foreign.id), true);
    assert.equal(await exists(loose.id), true);
  });

  it("names a copy a sale holds and leaves it, removing the rest", async () => {
    const sold = await addCopy(lotA);
    const good = await addCopy(lotA);
    const offer = await prisma.offer.create({
      data: { collectionId, offerNo: 1, platformId, currency: "EUR", price: "1.00" },
    });
    const offerSet = await prisma.offerSet.create({ data: { offerId: offer.id } });
    const sale = await prisma.sale.create({
      data: { collectionId, saleNo: 1, platformId, soldAt: new Date("2026-03-01"), currency: "EUR" },
    });
    const line = await prisma.saleLine.create({
      data: { saleId: sale.id, offerId: offer.id, offerSetId: offerSet.id, price: "1.00" },
    });
    await prisma.saleLineItem.create({ data: { saleLineId: line.id, itemId: sold.id } });

    const result = await removeLotItems(userId, collectionId, purchaseId, { itemIds: [sold.id, good.id] });
    assert.equal(result.removed, 1);
    assert.equal(result.refused.length, 1);
    assert.equal(result.refused[0].itemId, sold.id);
    assert.match(result.refused[0].copy, /^Chopin 1949 \(#0*\d+\)$/);
    assert.match(result.refused[0].reason, /on a sale/);
    assert.equal(await exists(sold.id), true);
    assert.equal(await exists(good.id), false);
  });

  it("removes a selection-bar scope, bounded to the purchase", async () => {
    const source = (
      await prisma.purchaseLot.create({
        data: { purchaseId, title: "Source", price: "1.00", status: "open" },
        select: { id: true },
      })
    ).id;
    const a = await addCopy(source);
    const b = await addCopy(source);
    const foreign = await addCopy(otherPurchaseLot);

    const result = await removeLotItems(userId, collectionId, purchaseId, {
      scope: {
        purchaseId,
        selectors: [{ lotId: source }],
        // Named by the client, but on another purchase: the scope cannot reach it.
        itemIds: [foreign.id],
      },
    });
    assert.equal(result.removed, 2);
    assert.deepEqual(result.refused, []);
    assert.deepEqual(result.lotIds, [source]);
    assert.equal(await exists(a.id), false);
    assert.equal(await exists(b.id), false);
    assert.equal(await exists(foreign.id), true);
  });

  it("refuses an empty selection and another owner's purchase", async () => {
    await assert.rejects(
      () => removeLotItems(userId, collectionId, purchaseId, { itemIds: [] }),
      /Nothing selected/
    );
    const c = await addCopy(lotA);
    await assert.rejects(
      () => removeLotItems("someone-else", collectionId, purchaseId, { itemIds: [c.id] }),
      /access denied/
    );
    assert.equal(await exists(c.id), true);
  });
});
