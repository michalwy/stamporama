import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem, resolveItemVariant, updateItem } from "../../src/lib/holdings/copies";
import { listItemsPaginated } from "../../src/lib/holdings/copy-list";
import { updateStampWithCatalog } from "../../src/lib/shell/stamp-tree-writes";
import { valuateItemsByIds } from "../../src/lib/item-valuation";
import {
  getVariantPriceGrid,
  getVariantSubtrees,
  quickSetRowCatalogPrices,
  setVariantCatalogPrice,
} from "../../src/lib/variant-prices";
import { unsettledRowId } from "../../src/lib/variant-price-cells";
import { getRunCatalogValues } from "../../src/lib/issue-run-values";

// #2873 — an umbrella that can also be the main type (Fischer 768 beside its variant 768a). The
// owner's decisions of 2026-12-07: off by default and then nothing changes; the umbrella's own price
// is the main type's; a copy filed under it is the main type or unsettled, new ones the main type;
// existing copies stay unsettled; an unsettled copy takes the unsettled price, else the cheapest of
// the main type and the variants.

let userId: string;
let collectionId: string;
let conditionId: string;
let catalogEditionId: string;
let areaId: string;
let variantSubtypeId: string;

async function stamp(name: string, parentId: string | null = null): Promise<string> {
  const row = await prisma.stamp.create({
    data: { collectionId, name, parentId, subtypeId: parentId ? variantSubtypeId : null },
  });
  await prisma.stampCollectionArea.create({
    data: { stampId: row.id, collectionAreaId: areaId, isPrimary: true },
  });
  return row.id;
}

async function price(stampId: string, amount: string) {
  await prisma.stampCatalogPrice.create({
    data: { stampId, catalogEditionId, conditionId, certificateStatusId: null, price: amount, currency: "EUR" },
  });
}

/** Turn the umbrella's option on or off through the stamp form's own write. */
async function setOption(stampId: string, on: boolean) {
  const s = await prisma.stamp.findUniqueOrThrow({
    where: { id: stampId },
    select: { name: true, issuedDay: true, issuedMonth: true, issuedYear: true },
  });
  await updateStampWithCatalog(userId, collectionId, stampId, { ...s, catalogNumbers: [], canBeMainType: on });
}

async function row(itemId: string) {
  const { items } = await listItemsPaginated(userId, collectionId, { ids: [itemId] });
  return items[0];
}

async function value(itemId: string) {
  return (await valuateItemsByIds(collectionId, [itemId])).get(itemId)!;
}

/** 768 at 30, with 768a at 10 and 768b at 50. */
async function fischerTree() {
  const main = await stamp("768");
  const a = await stamp("768a", main);
  const b = await stamp("768b", main);
  await price(main, "30.00");
  await price(a, "10.00");
  await price(b, "50.00");
  return { main, a, b };
}

before(async () => {
  const ts = Date.now();
  userId = `test-user-maintype-${ts}`;
  await prisma.user.create({
    data: {
      id: userId,
      name: `Test User maintype-${ts}`,
      email: `test-maintype-${ts}@example.com`,
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
  collectionId = (
    await prisma.collection.create({
      data: { slug: `col-maintype-${ts}`, name: `Collection maintype-${ts}`, baseCurrency: "EUR", ownerId: userId },
    })
  ).id;
  const vendor = await prisma.catalogVendor.create({
    data: { collectionId, name: "Fischer", abbreviation: "Fi" },
  });
  const catalogName = await prisma.catalogName.create({
    data: { vendorId: vendor.id, name: "Fischer Katalog", currency: "EUR" },
  });
  catalogEditionId = (
    await prisma.catalogEdition.create({ data: { catalogNameId: catalogName.id, year: 2024 } })
  ).id;
  conditionId = (
    await prisma.stampCondition.create({
      data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
    })
  ).id;
  areaId = (
    await prisma.collectionArea.create({
      data: { collectionId, name: "Poland", primaryCatalogNameId: catalogName.id },
    })
  ).id;
  variantSubtypeId = (
    await prisma.stampSubtype.create({
      data: { collectionId, name: "Perforation", actsAsVariant: true, isDefault: true, sortOrder: 0 },
    })
  ).id;
});

after(async () => {
  await prisma.collection.deleteMany({ where: { ownerId: userId } });
  await prisma.user.delete({ where: { id: userId } });
});

describe("an umbrella that can also be the main type (#2873)", () => {
  it("with the option off, a copy on the umbrella is an unknown variant at the umbrella's own price", async () => {
    const { main } = await fischerTree();
    const copy = await createItem(userId, collectionId, { stampId: main, conditionId });
    const r = await row(copy.id);
    assert.equal(r.unknownVariant, true);
    assert.equal(r.mainType, false);
    const v = await value(copy.id);
    assert.equal(v.amount, "30.00");
    assert.equal(v.uncertain, true);
  });

  it("turning the option on changes no existing copy, and a new copy starts as the main type", async () => {
    const { main } = await fischerTree();
    const before = await createItem(userId, collectionId, { stampId: main, conditionId });
    await setOption(main, true);

    const old = await row(before.id);
    assert.equal(old.unknownVariant, true, "a copy filed before the option stays unsettled");
    // Unsettled, no unsettled price: the cheapest of the main type (30) and the variants (10, 50).
    const oldValue = await value(before.id);
    assert.equal(oldValue.amount, "10.00");
    assert.equal(oldValue.uncertain, true);

    const created = await createItem(userId, collectionId, { stampId: main, conditionId });
    const fresh = await row(created.id);
    assert.equal(fresh.unknownVariant, false);
    assert.equal(fresh.mainType, true);
    const freshValue = await value(created.id);
    assert.equal(freshValue.amount, "30.00");
    assert.equal(freshValue.uncertain, false);

    // The *variant to settle* filter keeps the unsettled copy and leaves the main type out.
    const { items } = await listItemsPaginated(userId, collectionId, { stampId: main, variantToSettle: true });
    const ids = items.map((item) => item.id);
    assert.ok(ids.includes(before.id));
    assert.ok(!ids.includes(created.id));
  });

  it("an unsettled copy takes the unsettled price when one is entered", async () => {
    const { main } = await fischerTree();
    await setOption(main, true);
    const copy = await createItem(userId, collectionId, { stampId: main, conditionId, asMainType: false });
    assert.equal((await row(copy.id)).unknownVariant, true);

    await setVariantCatalogPrice(userId, collectionId, {
      stampId: unsettledRowId(main),
      catalogEditionId,
      conditionId,
      certificateStatusId: null,
      formatId: null,
      amount: 4,
    });
    const v = await value(copy.id);
    assert.equal(v.amount, "4.00");
    assert.equal(v.uncertain, true);

    // The grid draws the umbrella open to typing, with its unsettled row and that price beneath it.
    const grid = await getVariantPriceGrid(userId, collectionId, { kind: "stamp", stampId: main });
    const umbrellaRow = grid.rows.find((r) => r.stampId === main)!;
    assert.equal(umbrellaRow.identified, true);
    assert.equal(umbrellaRow.mainType, true, "labelled the main type's row (#3202)");
    assert.ok(grid.rows.some((r) => r.stampId === unsettledRowId(main)));
    assert.ok(grid.prices.some((p) => p.stampId === unsettledRowId(main) && p.amount === "4.00"));

    // The subtree read prices the main type on the umbrella's own row (#3202), and has the
    // unsettled row only for a reader that asks for it — the checklist run does (#3214).
    const tree = (await getVariantSubtrees(userId, collectionId, [main]))[main];
    const runRow = tree.find((r) => r.stampId === main)!;
    assert.equal(runRow.identified, true);
    assert.equal(runRow.mainType, true);
    assert.ok(!tree.some((r) => r.stampId === unsettledRowId(main)));
    const withUnsettled = (await getVariantSubtrees(userId, collectionId, [main], { unsettled: true }))[main];
    assert.deepEqual(withUnsettled, grid.rows, "the grid's own rows, unsettled row included");
  });

  describe("the checklist run prices the unsettled row (#3214)", () => {
    const catalogNameOf = async () =>
      (await prisma.catalogEdition.findUniqueOrThrow({ where: { id: catalogEditionId } })).catalogNameId;
    const read = async (stampId: string) =>
      getRunCatalogValues(userId, collectionId, {
        subjects: [{ stampId, conditionId, certificateStatusId: null }],
        umbrellaIds: [stampId],
      });
    const unsettledOnFile = (stampId: string) =>
      prisma.stampUnsettledPrice.findMany({
        where: { stampId },
        select: { catalogEditionId: true, conditionId: true, certificateStatusId: true, formatId: true, price: true },
      });

    it("reads the tree with the main type and the unsettled row, each with a field", async () => {
      const { main, a, b } = await fischerTree();
      await setOption(main, true);
      const catalogNameId = await catalogNameOf();
      const { trees, rows } = await read(main);
      assert.deepEqual(
        trees[main].map((r) => [r.stampId, r.mainType === true]),
        [[main, true], [unsettledRowId(main), false], [a, false], [b, false]]
      );
      const unsettled = rows.find((r) => r.stampId === unsettledRowId(main));
      assert.ok(unsettled, "the unsettled row is answered like any other");
      assert.equal(unsettled.primaryCatalogNameId, catalogNameId);
      assert.deepEqual(unsettled.catalogNameIds, [catalogNameId]);
      // Nothing recorded yet: the field is there, empty.
      assert.deepEqual(unsettled.amounts, {});
      // The main type's price is the umbrella's own, on its own row.
      assert.equal(rows.find((r) => r.stampId === main)?.amounts[catalogNameId], "30.00");
    });

    it("shows an umbrella without the option what it showed before", async () => {
      const { main, a, b } = await fischerTree();
      const { trees, rows } = await read(main);
      assert.deepEqual(trees[main].map((r) => r.stampId), [main, a, b]);
      assert.equal(trees[main][0].mainType, undefined);
      assert.ok(!rows.some((r) => r.stampId === unsettledRowId(main)));
    });

    it("writes a typed unsettled price through the run's write, and reads it back", async () => {
      const { main } = await fischerTree();
      await setOption(main, true);
      const catalogNameId = await catalogNameOf();
      await quickSetRowCatalogPrices(userId, collectionId, unsettledRowId(main), conditionId, null, [
        { catalogNameId, amount: 3.2 },
      ]);
      // On the catalogue's latest edition, at the single — where the run writes every value.
      const onFile = await unsettledOnFile(main);
      assert.equal(onFile.length, 1);
      assert.equal(onFile[0].catalogEditionId, catalogEditionId);
      assert.equal(onFile[0].conditionId, conditionId);
      assert.equal(onFile[0].certificateStatusId, null);
      assert.equal(onFile[0].formatId, null);
      assert.equal(onFile[0].price?.toFixed(2), "3.20");
      // The main type's own price is untouched: the unsettled price is no catalogue price of the stamp.
      const own = await prisma.stampCatalogPrice.findMany({ where: { stampId: main } });
      assert.deepEqual(own.map((p) => p.price?.toFixed(2)), ["30.00"]);

      const { rows } = await read(main);
      assert.equal(rows.find((r) => r.stampId === unsettledRowId(main))?.amounts[catalogNameId], "3.20");

      // Typed over, it replaces the one on file — never a second row.
      await quickSetRowCatalogPrices(userId, collectionId, unsettledRowId(main), conditionId, null, [
        { catalogNameId, amount: 4 },
      ]);
      assert.deepEqual((await unsettledOnFile(main)).map((p) => p.price?.toFixed(2)), ["4.00"]);
      // …and a copy still unsettled is worth it.
      const copy = await createItem(userId, collectionId, { stampId: main, conditionId, asMainType: false });
      assert.equal((await value(copy.id)).amount, "4.00");
    });

    it("writes an ordinary stamp's row as the quick editor does", async () => {
      const { a } = await fischerTree();
      const catalogNameId = await catalogNameOf();
      await quickSetRowCatalogPrices(userId, collectionId, a, conditionId, null, [{ catalogNameId, amount: 12 }]);
      const own = await prisma.stampCatalogPrice.findMany({ where: { stampId: a } });
      assert.deepEqual(own.map((p) => p.price?.toFixed(2)), ["12.00"]);
      assert.equal((await prisma.stampUnsettledPrice.count({ where: { stampId: a } })), 0);
    });

    it("refuses an unsettled price for an umbrella without the option, and for another collector", async () => {
      const { main } = await fischerTree();
      const catalogNameId = await catalogNameOf();
      await assert.rejects(
        quickSetRowCatalogPrices(userId, collectionId, unsettledRowId(main), conditionId, null, [
          { catalogNameId, amount: 3 },
        ]),
        /can also be the main type/
      );
      await setOption(main, true);
      await assert.rejects(
        quickSetRowCatalogPrices("someone-else", collectionId, unsettledRowId(main), conditionId, null, [
          { catalogNameId, amount: 3 },
        ])
      );
      assert.equal(await prisma.stampUnsettledPrice.count({ where: { stampId: main } }), 0);
    });
  });

  it("a copy is moved between main type and unsettled by its edit, and settled as the main type by identification", async () => {
    const { main } = await fischerTree();
    const before = await createItem(userId, collectionId, { stampId: main, conditionId });
    await setOption(main, true);

    await updateItem(userId, collectionId, before.id, { asMainType: true });
    assert.equal((await row(before.id)).unknownVariant, false);
    await updateItem(userId, collectionId, before.id, { asMainType: false });
    assert.equal((await row(before.id)).unknownVariant, true);

    await resolveItemVariant(userId, collectionId, before.id, main);
    assert.equal((await row(before.id)).mainType, true);
  });

  it("a copy re-filed onto a variant is no main type, and the option off makes every copy unsettled again", async () => {
    const { main, a } = await fischerTree();
    await setOption(main, true);
    const copy = await createItem(userId, collectionId, { stampId: main, conditionId });
    assert.equal((await row(copy.id)).mainType, true);

    await resolveItemVariant(userId, collectionId, copy.id, a);
    const stored = await prisma.item.findUniqueOrThrow({ where: { id: copy.id }, select: { asMainType: true } });
    assert.equal(stored.asMainType, false);

    const other = await createItem(userId, collectionId, { stampId: main, conditionId });
    await setOption(main, false);
    assert.equal((await row(other.id)).unknownVariant, true);
    assert.equal((await value(other.id)).amount, "30.00");
  });

  it("only an umbrella with the option takes an unsettled price", async () => {
    const { main } = await fischerTree();
    await assert.rejects(
      setVariantCatalogPrice(userId, collectionId, {
        stampId: unsettledRowId(main),
        catalogEditionId,
        conditionId,
        certificateStatusId: null,
        formatId: null,
        amount: 4,
      }),
      /can also be the main type/
    );
  });
});
