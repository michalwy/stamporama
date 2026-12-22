import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { createTrade } from "../../src/lib/trades";
import { listOfferableCopies } from "../../src/lib/trade-lines";
import { listComposableCopies } from "../../src/lib/offers/compose";
import { COPY_PICKER_BOUND } from "../../src/lib/copy-picker-search";

// A trade's *Add copies* and an offer's *Add set* search on the server (#2963), as a sale's *Add
// copies* does since #2960. Each read its pool up to the bound, oldest first, and searched that read
// in the browser, so with more copies in the pool than the bound a copy entered later could never be
// found — though the Copies list found it at once. The search now narrows the read itself.

describe("the trade and offer copy pickers search on the server (#2963)", () => {
  let userId: string;
  let collectionId: string;
  let tradeId: string;
  let late: string;

  before(async () => {
    const ts = Date.now();
    userId = `test-user-picker-search-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test ${userId}`,
        email: `${userId}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-picker-search-${ts}`, name: `Picker search ${ts}`, baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const vendorId = (
      await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } })
    ).id;

    // More copies in both pools (for trade, for sale) than a picker reads, all entered before the one
    // looked for.
    const filler = await prisma.stamp.create({ data: { collectionId, name: "Filler" } });
    const old = new Date("2020-01-01");
    await prisma.item.createMany({
      data: Array.from({ length: COPY_PICKER_BOUND + 5 }, (_, i) => ({
        collectionId,
        stampId: filler.id,
        itemNo: 100000 + i,
        forSale: true,
        forTrade: true,
        createdAt: old,
      })),
    });
    const fillerIds = await prisma.item.findMany({ where: { collectionId }, select: { id: true } });
    await prisma.itemStamp.createMany({
      data: fillerIds.map(({ id }) => ({ itemId: id, stampId: filler.id, sortOrder: 0 })),
    });

    const teteBeche = await prisma.stamp.create({ data: { collectionId, name: "Red Cross tête-bêche" } });
    await prisma.stampCatalogNumber.create({
      data: { stampId: teteBeche.id, catalogVendorId: vendorId, number: "1244 II" },
    });
    const condition = await prisma.stampCondition.create({
      data: { collectionId, name: "Mint never hinged", abbreviation: "MNH", sortOrder: 0 },
    });
    late = (await createItem(userId, collectionId, { stampId: teteBeche.id, conditionId: condition.id })).id;
    await prisma.item.update({ where: { id: late }, data: { forSale: true, forTrade: true } });

    tradeId = (await createTrade(userId, collectionId, { partnerName: "Karel", currency: "EUR" })).id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  describe("a trade's Add copies (listOfferableCopies)", () => {
    it("without a search reads up to the bound and says it cut the rest", async () => {
      const { items, truncated } = await listOfferableCopies(userId, collectionId, tradeId, { forTradeOnly: true });
      assert.equal(items.length, COPY_PICKER_BOUND);
      assert.equal(truncated, true);
      assert.ok(!items.some((i) => i.id === late), "the copy entered last is past the bound");
    });

    it("finds a copy past the bound by its catalogue number and by its stamp's name", async () => {
      const byNumber = await listOfferableCopies(userId, collectionId, tradeId, {
        forTradeOnly: true,
        search: "1244",
        catalogNumber: "1244",
      });
      assert.deepEqual(
        byNumber.items.map((i) => i.id),
        [late]
      );
      assert.equal(byNumber.truncated, false);

      const byName = await listOfferableCopies(userId, collectionId, tradeId, { forTradeOnly: true, search: "tête-bêche" });
      assert.deepEqual(
        byName.items.map((i) => i.id),
        [late]
      );
    });
  });

  describe("an offer's Add set (listComposableCopies)", () => {
    it("without a search reads up to the bound and says it cut the rest", async () => {
      const { items, truncated } = await listComposableCopies(userId, collectionId);
      assert.equal(items.length, COPY_PICKER_BOUND);
      assert.equal(truncated, true);
      assert.ok(!items.some((i) => i.id === late), "the copy entered last is past the bound");
    });

    it("finds a copy past the bound by its catalogue number and by its stamp's name", async () => {
      const byNumber = await listComposableCopies(userId, collectionId, {
        search: "1244",
        catalogNumber: "1244",
      });
      assert.deepEqual(
        byNumber.items.map((i) => i.id),
        [late]
      );
      assert.equal(byNumber.truncated, false);

      const byName = await listComposableCopies(userId, collectionId, { search: "tête-bêche" });
      assert.deepEqual(
        byName.items.map((i) => i.id),
        [late]
      );
    });
  });
});
