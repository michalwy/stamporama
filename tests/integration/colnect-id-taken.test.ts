import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/items";
import {
  addOfferSet,
  createOffer,
  getOfferDetail,
  joinOfferInto,
  loadColnectEntryHolderOf,
  loadColnectEntryHolders,
} from "../../src/lib/offers";

// **Colnect ID taken by #N** (#3055; the owner's decision of 2026-12-12). Two variants listed on
// Colnect as their parent item (#3053) head for the same Colnect entry; Colnect takes one offer per
// item and grade, so the later offer is blocked, naming the one that holds the entry, and *Join #N*
// moves its sets into that offer. Nothing joins by itself.
//
//   Mi 700 (Colnect 7000)
//   ├─ 700a  flagged
//   └─ 700b  flagged

describe("Colnect ID taken by #N (#3055)", () => {
  const ts = Date.now();
  const userId = `test-user-colnect-taken-${ts}`;
  let collectionId: string;
  let mnhId: string;
  let colnectId: string;
  let handId: string;
  const s: Record<string, string> = {};

  before(async () => {
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User colnect-taken-${ts}`,
        email: `test-colnect-taken-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: {
          slug: `col-colnect-taken-${ts}`,
          name: `Collection colnect-taken-${ts}`,
          baseCurrency: "EUR",
          ownerId: userId,
          defaultLanguage: "en",
        },
      })
    ).id;
    mnhId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 },
      })
    ).id;
    const variantSubtypeId = (
      await prisma.stampSubtype.create({
        data: { collectionId, name: "Colour variety", actsAsVariant: true, isDefault: true, sortOrder: 0 },
      })
    ).id;
    colnectId = (
      await prisma.platform.create({
        data: { collectionId, name: "Colnect", platformModule: "colnect", platformCurrency: "EUR" },
      })
    ).id;
    handId = (
      await prisma.platform.create({ data: { collectionId, name: "By hand", platformCurrency: "EUR" } })
    ).id;
    s.p = (await prisma.stamp.create({ data: { collectionId, name: "Mi 700", colnectId: "7000" } })).id;
    for (const key of ["a", "b"]) {
      s[key] = (
        await prisma.stamp.create({
          data: {
            collectionId,
            name: `Mi 700${key}`,
            parentId: s.p,
            subtypeId: variantSubtypeId,
            colnectAsParent: true,
          },
        })
      ).id;
    }
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  async function offerOf(stampKey: string, platformId = colnectId): Promise<{ offerId: string; itemId: string }> {
    const itemId = (await createItem(userId, collectionId, { stampId: s[stampKey], conditionId: mnhId, forSale: true })).id;
    const offerId = await createOffer(userId, collectionId, {
      platformId,
      url: null,
      price: "5.00",
      currency: "EUR",
      listingDate: null,
    });
    await addOfferSet(userId, offerId, [itemId]);
    return { offerId, itemId };
  }

  async function takenOn(offerId: string) {
    const detail = await getOfferDetail(userId, offerId);
    assert.ok(detail);
    return [...detail.readyBlockers, ...detail.listingBlockers].find((b) => b.code === "colnect-id-taken");
  }

  it("blocks the later offer on the same parent item and grade, naming the earlier one", async () => {
    const first = await offerOf("a");
    const second = await offerOf("b");
    const firstNo = (await prisma.offer.findUniqueOrThrow({ where: { id: first.offerId } })).offerNo;

    const holders = await loadColnectEntryHolders(collectionId);
    assert.deepEqual(holders.get(second.offerId), { offerId: first.offerId, offerNo: firstNo });
    assert.equal(holders.has(first.offerId), false);
    // The one offer's narrowed read (only offers in the same stamp tree) gives the same answer.
    assert.deepEqual(await loadColnectEntryHolderOf(collectionId, second.offerId), { offerId: first.offerId, offerNo: firstNo });
    assert.equal(await loadColnectEntryHolderOf(collectionId, first.offerId), undefined);

    const blocker = await takenOn(second.offerId);
    assert.ok(blocker, "the later offer carries the blocker");
    assert.match(blocker.title, new RegExp(`Colnect ID taken by #${firstNo}`));
    assert.deepEqual("takenBy" in blocker ? blocker.takenBy : null, { offerId: first.offerId, offerNo: firstNo });
    assert.equal(await takenOn(first.offerId), undefined, "the earlier one is not blocked");

    // Join #N: the sets move, the emptied offer goes, and nothing is blocked any more.
    const { movedSets } = await joinOfferInto(userId, second.offerId, first.offerId);
    assert.equal(movedSets, 1);
    assert.equal(await prisma.offer.findUnique({ where: { id: second.offerId } }), null);
    const sets = await prisma.offerSet.findMany({
      where: { offerId: first.offerId },
      select: { items: { select: { itemId: true } } },
    });
    assert.deepEqual(
      sets.flatMap((x) => x.items.map((i) => i.itemId)).sort(),
      [first.itemId, second.itemId].sort()
    );
    assert.equal((await loadColnectEntryHolders(collectionId)).has(first.offerId), false);
    assert.equal(await takenOn(first.offerId), undefined);
  });

  it("does not look at offers on another platform", async () => {
    const hand = await offerOf("a", handId);
    assert.equal(await takenOn(hand.offerId), undefined);
  });

  it("an offer already on Colnect holds the entry and is never blocked itself", async () => {
    const preparing = await offerOf("a");
    const live = await offerOf("b");
    await prisma.offer.update({ where: { id: live.offerId }, data: { state: "active" } });
    const holders = await loadColnectEntryHolders(collectionId);
    assert.equal(holders.get(preparing.offerId)?.offerId, live.offerId);
    assert.equal(holders.has(live.offerId), false);
  });

  it("refuses to join an offer already on Colnect, or across platforms", async () => {
    const a = await offerOf("a");
    const live = await offerOf("b");
    await prisma.offer.update({ where: { id: live.offerId }, data: { state: "active" } });
    await assert.rejects(() => joinOfferInto(userId, live.offerId, a.offerId), /still being prepared/);
    const hand = await offerOf("a", handId);
    await assert.rejects(() => joinOfferInto(userId, hand.offerId, a.offerId), /same platform/);
    await assert.rejects(() => joinOfferInto(userId, a.offerId, a.offerId), /itself/);
  });
});
