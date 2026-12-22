import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { attachItemsToLot, markPurchaseArrived, moveItemsToLot } from "../../src/lib/lots";
import { createPurchase } from "../../src/lib/purchases";

// The copy writes `lots.ts` hands to the copies module (#3312, `holdings/lot-copy-writes.ts`) that
// no other suite pinned: breaking either on purpose left every lot and purchase suite green. An
// arrival turns `ordered` copies into `to_sort` and files the unsorted ones, and a copy joining an
// open lot always leaves with a pending (null) cost basis, whatever it carried before (ADR-0009 §3).

describe("purchase-lot copy writes through the copies module (#3312)", () => {
  let userId: string;
  let collectionId: string;
  let conditionId: string;
  let stampId: string;
  let nextItemNo = 1;

  async function addCopy(
    lotId: string,
    data: { deliveryState: string; costBasis?: string; inCollection?: boolean }
  ) {
    const item = await prisma.item.create({
      data: {
        collectionId,
        itemNo: nextItemNo++,
        stampId,
        conditionId,
        lotId,
        deliveryState: data.deliveryState,
        inCollection: data.inCollection ?? false,
        costBasis: data.costBasis ?? null,
      },
      select: { id: true },
    });
    return item.id;
  }

  async function openPurchaseWithLots(titles: string[]) {
    const purchase = await createPurchase(userId, collectionId, {
      currency: "EUR",
      purchasedAt: "2026-01-01",
    });
    const lotIds: string[] = [];
    for (const title of titles) {
      const lot = await prisma.purchaseLot.create({
        data: { purchaseId: purchase.id, title, price: "10.00", status: "open" },
        select: { id: true },
      });
      lotIds.push(lot.id);
    }
    return { purchaseId: purchase.id, lotIds };
  }

  before(async () => {
    const ts = Date.now();
    userId = `test-user-lot-copy-writes-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User lot-copy-writes-${ts}`,
        email: `test-lot-copy-writes-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: {
          slug: `col-lot-copy-writes-${ts}`,
          name: `Collection lot-copy-writes-${ts}`,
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
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("turns ordered copies into to_sort on arrival and files every unsorted copy", async () => {
    const { purchaseId, lotIds } = await openPurchaseWithLots(["Arriving"]);
    const locationId = (
      await prisma.location.create({ data: { collectionId, code: "IN", name: "Incoming box" } })
    ).id;
    const ordered = await addCopy(lotIds[0], { deliveryState: "ordered" });
    const toSort = await addCopy(lotIds[0], { deliveryState: "to_sort" });
    const delivered = await addCopy(lotIds[0], { deliveryState: "delivered", inCollection: true });

    const result = await markPurchaseArrived(userId, collectionId, purchaseId, { locationId });
    assert.deepEqual(result, { toSortCount: 1 });

    const rows = await prisma.item.findMany({
      where: { id: { in: [ordered, toSort, delivered] } },
      select: { id: true, deliveryState: true, locationId: true },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    assert.equal(byId.get(ordered)?.deliveryState, "to_sort");
    assert.equal(byId.get(ordered)?.locationId, locationId);
    assert.equal(byId.get(toSort)?.deliveryState, "to_sort");
    assert.equal(byId.get(toSort)?.locationId, locationId);
    // A sorted copy is already where it belongs: neither its state nor its place moves.
    assert.equal(byId.get(delivered)?.deliveryState, "delivered");
    assert.equal(byId.get(delivered)?.locationId, null);
  });

  it("leaves a copy attached from another open lot with a pending cost basis", async () => {
    const { lotIds: target } = await openPurchaseWithLots(["Target"]);
    const { lotIds: source } = await openPurchaseWithLots(["Source"]);
    // A basis on a copy of an open lot breaks the invariant; the write restores it either way.
    const itemId = await addCopy(source[0], { deliveryState: "ordered", costBasis: "3.50" });

    const result = await attachItemsToLot(userId, collectionId, target[0], [itemId], { allowRelink: true });
    assert.deepEqual(result, { attached: 1, refused: [] });

    const after = await prisma.item.findUniqueOrThrow({
      where: { id: itemId },
      select: { lotId: true, costBasis: true },
    });
    assert.equal(after.lotId, target[0]);
    assert.equal(after.costBasis, null);
  });

  it("leaves a copy moved between lots of one purchase with a pending cost basis", async () => {
    const { lotIds } = await openPurchaseWithLots(["From", "To"]);
    const itemId = await addCopy(lotIds[0], { deliveryState: "ordered", costBasis: "2.00" });

    const result = await moveItemsToLot(userId, collectionId, lotIds[1], { itemIds: [itemId] });
    assert.equal(result.moved, 1);

    const after = await prisma.item.findUniqueOrThrow({
      where: { id: itemId },
      select: { lotId: true, costBasis: true },
    });
    assert.equal(after.lotId, lotIds[1]);
    assert.equal(after.costBasis, null);
  });
});
