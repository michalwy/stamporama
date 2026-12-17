import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import {
  listStockCopiesForSale,
  STOCK_COPIES_FOR_SALE_BOUND,
} from "../../src/lib/sales/sale-line-pickers";

// A sale's *Add copies* searches on the server (#2960). It used to read the stock up to its bound
// and search that read in the browser, so with more copies in stock than the bound a copy entered
// later could never be found — `1244` found the Fi 1244 and missed the Fi 1244 II tête-bêche the
// Copies list found. The search now narrows the read itself, with the Copies list's own search.

describe("the sale's stock picker searches on the server (#2960)", () => {
  let userId: string;
  let collectionId: string;
  let vendorId: string;
  let late: string;

  before(async () => {
    const ts = Date.now();
    userId = `test-user-stock-search-${ts}`;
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
        data: { slug: `col-stock-search-${ts}`, name: `Stock search ${ts}`, baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    vendorId = (await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } })).id;

    // More copies in stock than the picker reads, all entered before the one looked for.
    const filler = await prisma.stamp.create({ data: { collectionId, name: "Filler" } });
    const old = new Date("2020-01-01");
    const count = STOCK_COPIES_FOR_SALE_BOUND + 5;
    await prisma.item.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        collectionId,
        stampId: filler.id,
        itemNo: 100000 + i,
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
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("without a search reads up to the bound and says it cut the rest", async () => {
    const { items, truncated } = await listStockCopiesForSale(userId, collectionId);
    assert.equal(items.length, STOCK_COPIES_FOR_SALE_BOUND);
    assert.equal(truncated, true);
    assert.ok(!items.some((i) => i.id === late), "the copy entered last is past the bound");
  });

  it("finds a copy past the bound by its catalogue number, as the Copies list does", async () => {
    const { items, truncated } = await listStockCopiesForSale(userId, collectionId, {
      search: "1244",
      catalogNumber: "1244",
    });
    assert.deepEqual(
      items.map((i) => i.id),
      [late]
    );
    assert.equal(truncated, false);
  });

  it("finds it by its stamp's name, and within the ticked catalogues only", async () => {
    const byName = await listStockCopiesForSale(userId, collectionId, { search: "tête-bêche" });
    assert.deepEqual(
      byName.items.map((i) => i.id),
      [late]
    );

    const otherVendor = (
      await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })
    ).id;
    const outOfScope = await listStockCopiesForSale(userId, collectionId, {
      search: "1244",
      catalogNumber: "1244",
      catalogScope: [otherVendor],
    });
    assert.equal(outOfScope.items.length, 0, "a number in an unticked catalogue is not searched");
  });
});
