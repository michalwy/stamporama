import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { addOfferSet } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import { setOfferState } from "../../src/lib/offers/lifecycle";
import {
  addSaleLines,
  createSale,
  getSaleDetail,
  listSaleCopies,
  markSaleCopiesPacked,
  setSaleLineItemMissing,
  setSaleLineItemPacked,
} from "../../src/lib/sales/sale-core";

// Marking a whole sale's copies packed (#973), and the count the question is asked with.
//
// #192 gave the detail screen the *copies → sale* half: when every copy is packed it hints that the
// sale can advance. The other direction had nothing, so a sale could reach `packed` — or `sent` —
// with copies still unmarked and nothing said. `unpackedItemCount` is what the question names and
// `markSaleCopiesPacked` is the answer "they all went in the parcel"; the status is moved separately
// by the caller, so the rule that `Sale.status` never changes on its own is untouched.

describe("marking every copy on a sale packed (#973)", () => {
  let userId: string;
  let collectionId: string;
  let platformId: string;
  let stampId: string;
  let conditionId: string;
  let otherUserId: string;

  before(async () => {
    const ts = Date.now();
    userId = `test-user-packall-${ts}`;
    otherUserId = `test-user-packall-other-${ts}`;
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
    const col = await prisma.collection.create({
      data: {
        slug: `col-packall-${ts}`,
        name: `Collection packall-${ts}`,
        baseCurrency: "EUR",
        ownerId: userId,
      },
    });
    collectionId = col.id;
    stampId = (await prisma.stamp.create({ data: { collectionId, name: "Stamp P" } })).id;
    conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
      })
    ).id;
    platformId = (
      await prisma.platform.create({ data: { collectionId, name: "Colnect" } })
    ).id;
  });

  after(async () => {
    // Sales first: `sale_line.offerSetId` and `sale_line_item.itemId` are both Restrict.
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  const copy = async () =>
    (await createItem(userId, collectionId, { stampId, conditionId, forSale: true })).id;

  /** A live offer at quantity `n` — `n` interchangeable single-copy sets (ADR-0013 §2). */
  async function quantityOffer(n: number): Promise<{ offerId: string; setIds: string[] }> {
    const offerId = await createOffer(userId, collectionId, {
      platformId,
      url: null,
      price: "5.00",
      currency: "EUR",
      listingDate: null,
    });
    const setIds: string[] = [];
    for (let i = 0; i < n; i++) setIds.push(await addOfferSet(userId, collectionId, offerId, [await copy()]));
    await setOfferState(userId, collectionId, offerId, "ready");
    await setOfferState(userId, collectionId, offerId, "active");
    return { offerId, setIds };
  }

  async function sale(): Promise<string> {
    return createSale(userId, collectionId, {
      platformId,
      buyerId: null,
      externalRef: null,
      transactionUrl: null,
      soldAt: new Date(),
      currency: "EUR",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
    });
  }

  const setItemIds = (setId: string) =>
    prisma.offerSetItem.findMany({ where: { offerSetId: setId }, select: { itemId: true } });

  /** A sale carrying `n` sold copies, none of them packed. */
  async function saleWithCopies(n: number): Promise<{ saleId: string; itemIds: string[] }> {
    const { offerId, setIds } = await quantityOffer(n);
    const saleId = await sale();
    const itemIds: string[] = [];
    for (const setId of setIds) {
      const items = (await setItemIds(setId)).map((r) => r.itemId);
      itemIds.push(...items);
      await addSaleLines(userId, collectionId, saleId, [
        { offerId, offerSetId: setId, price: "5.00", itemIds: items },
      ]);
    }
    return { saleId, itemIds };
  }

  it("counts the unmarked copies, which is the number the question is asked with", async () => {
    const { saleId, itemIds } = await saleWithCopies(3);

    let detail = (await getSaleDetail(userId, collectionId, saleId))!;
    assert.equal(detail.unpackedItemCount, 3);
    assert.equal(detail.allItemsPacked, false);

    await setSaleLineItemPacked(userId, collectionId, itemIds[0], true);
    detail = (await getSaleDetail(userId, collectionId, saleId))!;
    // A count rather than a flag, because *one of three* and *three of three* are the same flag and
    // very different decisions.
    assert.equal(detail.unpackedItemCount, 2);
    assert.equal(detail.allItemsPacked, false);
  });

  it("marks every copy packed in one call, and says how many it changed", async () => {
    const { saleId, itemIds } = await saleWithCopies(3);
    // One already in the parcel: the write must reach the other two and leave this one alone.
    await setSaleLineItemPacked(userId, collectionId, itemIds[0], true);

    const changed = await markSaleCopiesPacked(userId, collectionId, saleId);
    assert.equal(changed, 2);

    const detail = (await getSaleDetail(userId, collectionId, saleId))!;
    assert.equal(detail.unpackedItemCount, 0);
    assert.equal(detail.allItemsPacked, true);
    // The sale's own status is untouched — the caller moves it, in a call it can abandon.
    assert.equal(detail.status, "ordered");
  });

  it("changes nothing when every copy is already packed", async () => {
    const { saleId } = await saleWithCopies(2);
    await markSaleCopiesPacked(userId, collectionId, saleId);

    assert.equal(await markSaleCopiesPacked(userId, collectionId, saleId), 0);
    assert.equal((await getSaleDetail(userId, collectionId, saleId))!.unpackedItemCount, 0);
  });

  it("leaves another sale's copies alone", async () => {
    const mine = await saleWithCopies(2);
    const theirs = await saleWithCopies(2);

    await markSaleCopiesPacked(userId, collectionId, mine.saleId);

    assert.equal((await getSaleDetail(userId, collectionId, theirs.saleId))!.unpackedItemCount, 2);
  });

  it("refuses a sale that is not the caller's", async () => {
    const { saleId } = await saleWithCopies(1);

    await assert.rejects(() => markSaleCopiesPacked(otherUserId, collectionId, saleId), /not found or access denied/i);
    assert.equal((await getSaleDetail(userId, collectionId, saleId))!.unpackedItemCount, 1);
  });

  it("reports a sale with no copies as nothing to pack, not as all packed", async () => {
    const saleId = await sale();

    const detail = (await getSaleDetail(userId, collectionId, saleId))!;
    // Zero unpacked *and* `allItemsPacked` false: an empty sale is neither, which is why the count
    // cannot simply be read off the flag.
    assert.equal(detail.unpackedItemCount, 0);
    assert.equal(detail.allItemsPacked, false);
  });

  // A copy found missing at the packing table (#3162): a reversible mark, neither packed nor to pack.
  describe("a copy found missing (#3162)", () => {
    it("marks a copy missing, clears its packed mark, and counts it apart", async () => {
      const { saleId, itemIds } = await saleWithCopies(3);
      await setSaleLineItemPacked(userId, collectionId, itemIds[0], true);
      await setSaleLineItemPacked(userId, collectionId, itemIds[1], true);

      await setSaleLineItemMissing(userId, collectionId, itemIds[1], true);

      const detail = (await getSaleDetail(userId, collectionId, saleId))!;
      assert.equal(detail.missingItemCount, 1);
      // Neither packed nor to pack: only the third copy is left to pack.
      assert.equal(detail.unpackedItemCount, 1);
      assert.equal(detail.allItemsPacked, false);
      const row = await prisma.saleLineItem.findUniqueOrThrow({ where: { itemId: itemIds[1] } });
      assert.equal(row.packed, false);
      assert.ok(row.missingAt instanceof Date);

      const copies = await listSaleCopies(userId, collectionId, saleId);
      assert.deepEqual(
        copies.map((c) => [c.id, c.packed, c.missing]).sort(),
        [
          [itemIds[0], true, false],
          [itemIds[1], false, true],
          [itemIds[2], false, false],
        ].sort()
      );
    });

    it("reads all packed once every copy that can go in the parcel is packed", async () => {
      const { saleId, itemIds } = await saleWithCopies(2);
      await setSaleLineItemMissing(userId, collectionId, itemIds[0], true);
      await setSaleLineItemPacked(userId, collectionId, itemIds[1], true);

      const detail = (await getSaleDetail(userId, collectionId, saleId))!;
      assert.equal(detail.unpackedItemCount, 0);
      assert.equal(detail.allItemsPacked, true);
    });

    it("is left alone by Mark all packed", async () => {
      const { saleId, itemIds } = await saleWithCopies(3);
      await setSaleLineItemMissing(userId, collectionId, itemIds[2], true);

      assert.equal(await markSaleCopiesPacked(userId, collectionId, saleId), 2);

      const row = await prisma.saleLineItem.findUniqueOrThrow({ where: { itemId: itemIds[2] } });
      assert.equal(row.packed, false);
      assert.ok(row.missingAt !== null);
    });

    it("is cleared by Found and by packing the copy, and keeps the first time it was marked", async () => {
      const { saleId, itemIds } = await saleWithCopies(2);
      await setSaleLineItemMissing(userId, collectionId, itemIds[0], true);
      const first = (await prisma.saleLineItem.findUniqueOrThrow({ where: { itemId: itemIds[0] } })).missingAt;
      await setSaleLineItemMissing(userId, collectionId, itemIds[0], true);
      const again = (await prisma.saleLineItem.findUniqueOrThrow({ where: { itemId: itemIds[0] } })).missingAt;
      assert.deepEqual(again, first);

      await setSaleLineItemMissing(userId, collectionId, itemIds[0], false);
      let row = await prisma.saleLineItem.findUniqueOrThrow({ where: { itemId: itemIds[0] } });
      assert.equal(row.missingAt, null);
      assert.equal(row.packed, false);

      await setSaleLineItemMissing(userId, collectionId, itemIds[1], true);
      await setSaleLineItemPacked(userId, collectionId, itemIds[1], true);
      row = await prisma.saleLineItem.findUniqueOrThrow({ where: { itemId: itemIds[1] } });
      assert.equal(row.missingAt, null);
      assert.equal(row.packed, true);
      assert.equal((await getSaleDetail(userId, collectionId, saleId))!.missingItemCount, 0);
    });

    it("changes nothing else on the sale", async () => {
      const { saleId, itemIds } = await saleWithCopies(2);
      const before = (await getSaleDetail(userId, collectionId, saleId))!;
      await setSaleLineItemMissing(userId, collectionId, itemIds[0], true);
      const after = (await getSaleDetail(userId, collectionId, saleId))!;
      assert.equal(after.status, before.status);
      assert.deepEqual(
        after.lines.map((l) => [l.id, l.price, l.copyCount]),
        before.lines.map((l) => [l.id, l.price, l.copyCount])
      );
    });

    it("refuses a copy on a sale that is not the caller's", async () => {
      const { itemIds } = await saleWithCopies(1);
      await assert.rejects(() => setSaleLineItemMissing(otherUserId, collectionId, itemIds[0], true), /not found or access denied/i);
      const row = await prisma.saleLineItem.findUniqueOrThrow({ where: { itemId: itemIds[0] } });
      assert.equal(row.missingAt, null);
    });
  });
});
