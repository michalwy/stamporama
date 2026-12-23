import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import { listPurchasesPaginated } from "../../src/lib/purchases";
import { listSalesPaginated } from "../../src/lib/sales/sale-list";

// Purchases and sales that are equal in everything their list is ordered by, read page by page (#3600).
// PostgreSQL promises no order among such rows, so without a last key of its own one may be on two pages
// or on none — what auction lots had (#3594).

const PAGE_SIZE = 5;
/** Several pages, and no whole number of them. */
const ROWS = 33;

type Page = { items: { id: string }[]; nextCursor: string | null };

/** Every page of a list, in the order the pages are read. */
async function readPages(read: (page: { offset: number; pageSize: number }) => Promise<Page>) {
  const seen: string[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const page: Page = await read({ offset, pageSize: PAGE_SIZE });
    seen.push(...page.items.map((row) => row.id));
    offset = page.nextCursor === null ? null : Number(page.nextCursor);
  }
  return seen;
}

describe("purchases and sales added at the same instant, page by page (#3600)", () => {
  let userId: string;
  let collectionId: string;
  let purchaseIds: string[];
  let saleIds: string[];

  before(async () => {
    const ts = Date.now();
    userId = `test-user-paging-${ts}`;
    await prisma.user.create({
      data: { id: userId, name: userId, email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({ data: { slug: `col-paging-${ts}`, name: "Paging", baseCurrency: "EUR", ownerId: userId } })
    ).id;
    const platformId = (await prisma.platform.create({ data: { collectionId, name: "Colnect" } })).id;

    const day = new Date("2026-12-01");
    const instant = new Date("2026-12-01T10:00:00Z");
    const numbers = Array.from({ length: ROWS }, (_, i) => i + 1);
    await prisma.purchase.createMany({
      data: numbers.map((purchaseNo) => ({
        collectionId,
        purchaseNo,
        purchasedAt: day,
        currency: "EUR",
        statusChangedAt: instant,
        toCompleteSince: instant,
        createdAt: instant,
      })),
    });
    await prisma.sale.createMany({
      data: numbers.map((saleNo) => ({ collectionId, saleNo, platformId, soldAt: day, currency: "EUR", createdAt: instant })),
    });
    const ids = { where: { collectionId }, select: { id: true } };
    purchaseIds = (await prisma.purchase.findMany(ids)).map((row) => row.id);
    saleIds = (await prisma.sale.findMany(ids)).map((row) => row.id);
  });

  after(async () => {
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.purchase.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  for (const sortBy of ["purchasedAt", "createdAt", "statusChangedAt", "toCompleteSince"] as const) {
    for (const sortDir of ["asc", "desc"] as const) {
      it(`shows each purchase exactly once: ${sortBy}, ${sortDir}`, async () => {
        const seen = await readPages((page) => listPurchasesPaginated(userId, collectionId, { ...page, sortBy, sortDir }));
        assert.deepEqual([...seen].sort(), [...purchaseIds].sort());
      });
    }
  }

  it("shows each sale exactly once", async () => {
    const seen = await readPages((page) => listSalesPaginated(userId, collectionId, page));
    assert.deepEqual([...seen].sort(), [...saleIds].sort());
  });
});
