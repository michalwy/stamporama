import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createLot, intakeStamps } from "../../src/lib/lots";
import { createPurchase } from "../../src/lib/purchases";
import { getPurchaseSortQueue } from "../../src/lib/sort-queue";

// Sort mode's queue (#3024): the order's copies still **to sort**, under the screen's *Kept for*
// filter, in identification order — and the card each was identified off, every tile on it with
// what the map draws for a tile whose copy is not in the round: *stored* when it became a copy now
// put away, *other* for everything else.
//
// One card of five tiles:
//
//   0 — for sale, to sort        (in the round)
//   1 — in the collection, to sort (not in a for-sale round: other)
//   2 — for sale, to sort        (in the round, identified first)
//   3 — for sale, delivered      (stored)
//   4 — not identified yet       (other)
//
// plus one for-sale copy to sort that came from no card, which is in the round with no card.

describe("Sort mode queue (#3024)", () => {
  const ts = Date.now();
  let userId: string;
  let otherUserId: string;
  let collectionId: string;
  let purchaseId: string;
  let byTile: string[];
  let loose: string;

  before(async () => {
    userId = `test-user-sortq-${ts}`;
    otherUserId = `test-user-sortq-other-${ts}`;
    for (const id of [userId, otherUserId]) {
      await prisma.user.create({
        data: {
          id,
          name: `Test User ${id}`,
          email: `${id}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
    }
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-sortq-${ts}`, name: "Sort queue", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
      })
    ).id;
    const stampId = (await prisma.stamp.create({ data: { collectionId, name: "Sower" } })).id;
    const purchase = await createPurchase(userId, collectionId, {
      currency: "EUR",
      purchasedAt: "2026-12-01",
    });
    purchaseId = purchase.id;
    const lotId = await createLot(userId, collectionId, purchaseId, 10);

    // Identified in the order 2, 0, 1, 3, then the loose one.
    const copies = await intakeStamps(userId, collectionId, { lotId }, { stampId, conditionId, copies: 5 });
    const [c2, c0, c1, c3, c5] = copies.map((c) => c.itemId);
    byTile = [c0, c1, c2, c3];
    loose = c5;
    const set = (id: string, data: Record<string, unknown>) =>
      prisma.item.update({ where: { id }, data });
    // Distinct creation times, in the identification order above.
    const base = Date.now() - 60_000;
    for (const [i, id] of [c2, c0, c1, c3, c5].entries()) {
      await set(id, { createdAt: new Date(base + i * 1000) });
    }
    await set(c0, { deliveryState: "to_sort", forSale: true, inCollection: false });
    await set(c1, { deliveryState: "to_sort", forSale: false, inCollection: true });
    await set(c2, { deliveryState: "to_sort", forSale: true, inCollection: false });
    await set(c3, { deliveryState: "delivered", forSale: true, inCollection: false });
    await set(c5, { deliveryState: "to_sort", forSale: true, inCollection: false });

    const sheet = await prisma.scanSheet.create({
      data: {
        collectionId,
        purchaseId,
        batchNo: 1,
        label: "Card A",
        side: "front",
        storageKey: `test/sortq-${ts}-sheet`,
        mime: "image/png",
        width: 2000,
        height: 1000,
        viewWidth: 2000,
        viewHeight: 1000,
        sizeBytes: 1,
      },
    });
    for (let position = 0; position < 5; position++) {
      const itemId = position < 4 ? byTile[position] : null;
      await prisma.scanTile.create({
        data: {
          collectionId,
          purchaseId,
          batchNo: 1,
          position,
          state: itemId ? "consumed" : "unidentified",
          itemId,
          frontSheetId: sheet.id,
          frontX: position * 300,
          frontY: 0,
          frontW: 200,
          frontH: 200,
        },
      });
    }
  });

  after(async () => {
    await prisma.scanTile.deleteMany({ where: { collectionId } });
    await prisma.scanSheet.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  it("walks the to-sort copies of the filter, in identification order, with their card", async () => {
    const queue = await getPurchaseSortQueue(userId, collectionId, purchaseId, {
      disposition: "for-sale",
    });
    assert.deepEqual(
      queue.items.map((i) => i.id),
      [byTile[2], byTile[0], loose]
    );
    assert.equal(queue.items[0].scan?.tilePosition, 2);
    assert.equal(queue.items[2].scan, null);

    assert.equal(queue.cards.length, 1);
    const [card] = queue.cards;
    assert.equal(card.label, "Card A");
    assert.equal(card.width, 2000);
    assert.equal(card.height, 1000);
    assert.deepEqual(
      card.tiles.map((t) => [t.position, t.itemId, t.status]),
      [
        [0, byTile[0], "other"],
        [1, byTile[1], "other"],
        [2, byTile[2], "other"],
        [3, byTile[3], "stored"],
        [4, null, "other"],
      ]
    );
    assert.deepEqual(card.tiles[2].box, { x: 600, y: 0, w: 200, h: 200 });
  });

  it("walks every to-sort copy when no Kept for filter is on", async () => {
    const queue = await getPurchaseSortQueue(userId, collectionId, purchaseId);
    assert.deepEqual(
      queue.items.map((i) => i.id),
      [byTile[2], byTile[0], byTile[1], loose]
    );
  });

  it("is refused to anyone but the collection's owner", async () => {
    await assert.rejects(getPurchaseSortQueue(otherUserId, collectionId, purchaseId));
  });
});
