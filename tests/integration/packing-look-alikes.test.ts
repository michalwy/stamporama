import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { packingLookAlikes } from "../../src/lib/sales/packing-look-alikes";

// The packing list's same-ref warning (#3383): a copy to pack is marked when its location + ref also
// holds another copy of the same stamp — a variant of it included — that is not on the sheet. What is
// pinned here: the same stamp and its variant are look-alikes, a different stamp on the ref is not,
// neither is a copy elsewhere or one already on the sheet, and a copy with no ref is never marked.

const ts = Date.now();

describe("packing list look-alike copies (#3383)", () => {
  let userId: string;
  let collectionId: string;
  let bookId: string;
  let boxId: string;
  let s123: string;
  let s123a: string;
  let s124: string;
  let s125: string;
  let nextNo = 1;

  before(async () => {
    userId = `test-user-lookalike-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User lookalike-${ts}`,
        email: `test-lookalike-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-lookalike-${ts}`, name: "Look-alikes", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    s123 = (await prisma.stamp.create({ data: { collectionId, name: "123" } })).id;
    s123a = (
      await prisma.stamp.create({ data: { collectionId, name: "123a", parentId: s123, actsAsVariantOverride: true } })
    ).id;
    s124 = (await prisma.stamp.create({ data: { collectionId, name: "124" } })).id;
    s125 = (await prisma.stamp.create({ data: { collectionId, name: "125" } })).id;
    bookId = (await prisma.location.create({ data: { collectionId, code: "A", name: "Klaser A" } })).id;
    boxId = (await prisma.location.create({ data: { collectionId, code: "B", name: "Box B" } })).id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  const copy = async (stampId: string, locationId: string | null, locationRef: string | null) => {
    const row = await prisma.item.create({
      data: { collectionId, stampId, itemNo: nextNo++, locationId, locationRef },
      select: { id: true, itemNo: true, stampId: true, locationId: true, locationRef: true },
    });
    return row;
  };

  it("names the other copies of the same stamp and its variants on the ref, and nothing else", async () => {
    const sold = await copy(s123, bookId, "ABC");
    const twin = await copy(s123, bookId, "ABC");
    const variant = await copy(s123a, bookId, "ABC");
    await copy(s124, bookId, "ABC"); // a different stamp on the ref: no warning
    await copy(s123, bookId, "XYZ"); // the same stamp on another ref
    await copy(s123, boxId, "ABC"); // the same ref in another location
    const alone = await copy(s124, bookId, "DEF");
    const unfiled = await copy(s125, bookId, null);
    await copy(s125, bookId, null);

    const result = await packingLookAlikes(collectionId, [sold, alone, unfiled]);
    assert.deepEqual([...result.entries()], [[sold.id, [twin.itemNo, variant.itemNo]]]);
  });

  it("leaves out copies that are on the sheet themselves, and finds the parent from the variant", async () => {
    const a = await copy(s123a, bookId, "GHI");
    const b = await copy(s123, bookId, "GHI");
    const left = await copy(s123, bookId, "GHI");

    const result = await packingLookAlikes(collectionId, [a, b]);
    assert.deepEqual(result.get(a.id), [left.itemNo]);
    assert.deepEqual(result.get(b.id), [left.itemNo]);
  });

  it("reads a ref with stray spaces as the same spot", async () => {
    const sold = await copy(s124, boxId, " Q1 ");
    const other = await copy(s124, boxId, "Q1");

    const result = await packingLookAlikes(collectionId, [sold]);
    assert.deepEqual(result.get(sold.id), [other.itemNo]);
  });
});
