import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import {
  getCatalogTree,
  createCatalogVendor,
  updateCatalogVendor,
  deleteCatalogVendor,
  createCatalogName,
  updateCatalogName,
  deleteCatalogName,
  createCatalogEdition,
  updateCatalogEdition,
  deleteCatalogEdition,
  getCatalogNames,
  loadStandardCatalogs,
} from "../../src/lib/catalog";
import { STANDARD_CATALOGS } from "../../src/lib/standard-catalogs";

async function createTestUser(suffix: string) {
  return prisma.user.create({
    data: {
      id: `test-user-cat-${suffix}`,
      name: `Test User ${suffix}`,
      email: `test-cat-${suffix}@example.com`,
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
}

async function createTestCollection(ownerId: string, suffix: string) {
  return prisma.collection.create({
    data: { slug: `col-cat-${suffix}`, name: `Collection ${suffix}`, baseCurrency: "EUR", ownerId },
  });
}

describe("getCatalogTree", () => {
  let userId: string;
  let collectionId: string;

  before(async () => {
    const ts = Date.now();
    userId = (await createTestUser(`tree-${ts}`)).id;
    collectionId = (await createTestCollection(userId, `tree-${ts}`)).id;

    const vendor = await prisma.catalogVendor.create({
      data: { collectionId, name: "Michel", abbreviation: "Mi" },
    });
    const cn = await prisma.catalogName.create({
      data: { vendorId: vendor.id, name: "Michel Deutschland", currency: "EUR" },
    });
    await prisma.catalogEdition.createMany({
      data: [
        { catalogNameId: cn.id, year: 2022 },
        { catalogNameId: cn.id, year: 2023 },
      ],
    });
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("returns nested vendor → name → editions structure", async () => {
    const tree = await getCatalogTree(userId, collectionId);
    assert.equal(tree.length, 1);
    assert.equal(tree[0].name, "Michel");
    assert.equal(tree[0].abbreviation, "Mi");
    assert.equal(tree[0].catalogNames.length, 1);
    const cn = tree[0].catalogNames[0];
    assert.equal(cn.name, "Michel Deutschland");
    assert.equal(cn.currency, "EUR");
    assert.equal(cn.catalogEditions.length, 2);
    assert.deepEqual(
      cn.catalogEditions.map((e) => e.year),
      [2022, 2023]
    );
  });

  it("throws when collection is not owned by user", async () => {
    await assert.rejects(
      () => getCatalogTree("wrong-user", collectionId),
      /access denied/i
    );
  });
});

describe("createCatalogVendor", () => {
  let userId: string;
  let collectionId: string;

  before(async () => {
    const ts = Date.now();
    userId = (await createTestUser(`cv-${ts}`)).id;
    collectionId = (await createTestCollection(userId, `cv-${ts}`)).id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("creates a vendor scoped to the collection", async () => {
    await createCatalogVendor(userId, collectionId, { name: "Scott", abbreviation: "Sc" });
    const vendors = await prisma.catalogVendor.findMany({ where: { collectionId } });
    assert.equal(vendors.length, 1);
    assert.equal(vendors[0].name, "Scott");
    assert.equal(vendors[0].abbreviation, "Sc");
  });

  it("throws when collection is not owned by user", async () => {
    await assert.rejects(
      () => createCatalogVendor("wrong-user", collectionId, { name: "X", abbreviation: "X" }),
      /access denied/i
    );
  });
});

describe("updateCatalogVendor", () => {
  let userId: string;
  let collectionId: string;
  let vendorId: string;

  before(async () => {
    const ts = Date.now();
    userId = (await createTestUser(`uv-${ts}`)).id;
    collectionId = (await createTestCollection(userId, `uv-${ts}`)).id;
    const v = await prisma.catalogVendor.create({
      data: { collectionId, name: "Yvert", abbreviation: "Yv" },
    });
    vendorId = v.id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("updates name and abbreviation", async () => {
    await updateCatalogVendor(userId, collectionId, vendorId, { name: "Yvert & Tellier", abbreviation: "YT" });
    const v = await prisma.catalogVendor.findUniqueOrThrow({ where: { id: vendorId } });
    assert.equal(v.name, "Yvert & Tellier");
    assert.equal(v.abbreviation, "YT");
  });

  it("throws when collection is not owned by user", async () => {
    await assert.rejects(
      () => updateCatalogVendor("wrong-user", collectionId, vendorId, { name: "X", abbreviation: "X" }),
      /access denied/i
    );
  });
});

describe("deleteCatalogVendor", () => {
  let userId: string;
  let collectionId: string;

  before(async () => {
    const ts = Date.now();
    userId = (await createTestUser(`dv-${ts}`)).id;
    collectionId = (await createTestCollection(userId, `dv-${ts}`)).id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("deletes vendor and cascades to names and editions", async () => {
    const vendor = await prisma.catalogVendor.create({
      data: { collectionId, name: "Michel", abbreviation: "Mi" },
    });
    const cn = await prisma.catalogName.create({
      data: { vendorId: vendor.id, name: "Michel Deutschland", currency: "EUR" },
    });
    await prisma.catalogEdition.create({ data: { catalogNameId: cn.id, year: 2024 } });

    await deleteCatalogVendor(userId, collectionId, vendor.id);

    const vendors = await prisma.catalogVendor.findMany({ where: { collectionId } });
    assert.equal(vendors.length, 0);
    const names = await prisma.catalogName.findMany({ where: { vendorId: vendor.id } });
    assert.equal(names.length, 0);
    const editions = await prisma.catalogEdition.findMany({ where: { catalogNameId: cn.id } });
    assert.equal(editions.length, 0);
  });

  it("throws when collection is not owned by user", async () => {
    const vendor = await prisma.catalogVendor.create({
      data: { collectionId, name: "Scott", abbreviation: "Sc" },
    });
    await assert.rejects(
      () => deleteCatalogVendor("wrong-user", collectionId, vendor.id),
      /access denied/i
    );
  });
});

describe("createCatalogName", () => {
  let userId: string;
  let vendorId: string;
  let collectionId: string;

  before(async () => {
    const ts = Date.now();
    userId = (await createTestUser(`cn-${ts}`)).id;
    collectionId = (await createTestCollection(userId, `cn-${ts}`)).id;
    const v = await prisma.catalogVendor.create({
      data: { collectionId, name: "Michel", abbreviation: "Mi" },
    });
    vendorId = v.id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("creates a catalog name with name and currency", async () => {
    await createCatalogName(userId, collectionId, vendorId, { name: "Michel Deutschland", currency: "EUR" });
    const names = await prisma.catalogName.findMany({ where: { vendorId } });
    assert.equal(names.length, 1);
    assert.equal(names[0].name, "Michel Deutschland");
    assert.equal(names[0].currency, "EUR");
  });

  it("throws when vendor does not belong to user", async () => {
    await assert.rejects(
      () => createCatalogName("wrong-user", collectionId, vendorId, { name: "X", currency: "USD" }),
      /access denied/i
    );
  });
});

describe("deleteCatalogName", () => {
  let userId: string;
  let vendorId: string;
  let collectionId: string;

  before(async () => {
    const ts = Date.now();
    userId = (await createTestUser(`dn-${ts}`)).id;
    collectionId = (await createTestCollection(userId, `dn-${ts}`)).id;
    const v = await prisma.catalogVendor.create({
      data: { collectionId, name: "Michel", abbreviation: "Mi" },
    });
    vendorId = v.id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("deletes catalog name and cascades to editions", async () => {
    const cn = await prisma.catalogName.create({
      data: { vendorId, name: "Michel Deutschland", currency: "EUR" },
    });
    await prisma.catalogEdition.create({ data: { catalogNameId: cn.id, year: 2024 } });

    await deleteCatalogName(userId, collectionId, cn.id);

    const found = await prisma.catalogName.findUnique({ where: { id: cn.id } });
    assert.equal(found, null);
    const editions = await prisma.catalogEdition.findMany({ where: { catalogNameId: cn.id } });
    assert.equal(editions.length, 0);
  });

  it("throws when name does not belong to user", async () => {
    const cn = await prisma.catalogName.create({
      data: { vendorId, name: "Michel Spezial", currency: "EUR" },
    });
    await assert.rejects(
      () => deleteCatalogName("wrong-user", collectionId, cn.id),
      /access denied/i
    );
  });
});

describe("updateCatalogName", () => {
  let userId: string;
  let vendorId: string;
  let nameId: string;
  let collectionId: string;

  before(async () => {
    const ts = Date.now();
    userId = (await createTestUser(`un-${ts}`)).id;
    collectionId = (await createTestCollection(userId, `un-${ts}`)).id;
    const v = await prisma.catalogVendor.create({
      data: { collectionId, name: "Michel", abbreviation: "Mi" },
    });
    vendorId = v.id;
    const cn = await prisma.catalogName.create({
      data: { vendorId, name: "Michel Deutschland", currency: "EUR" },
    });
    nameId = cn.id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("updates name and currency", async () => {
    await updateCatalogName(userId, collectionId, nameId, { name: "Michel BRD", currency: "DEM" });
    const cn = await prisma.catalogName.findUniqueOrThrow({ where: { id: nameId } });
    assert.equal(cn.name, "Michel BRD");
    assert.equal(cn.currency, "DEM");
  });

  it("throws when name does not belong to user", async () => {
    await assert.rejects(
      () => updateCatalogName("wrong-user", collectionId, nameId, { name: "X", currency: "USD" }),
      /access denied/i
    );
  });
});

describe("createCatalogEdition / updateCatalogEdition / deleteCatalogEdition", () => {
  let userId: string;
  let catalogNameId: string;
  let collectionId: string;

  before(async () => {
    const ts = Date.now();
    userId = (await createTestUser(`ed-${ts}`)).id;
    collectionId = (await createTestCollection(userId, `ed-${ts}`)).id;
    const v = await prisma.catalogVendor.create({
      data: { collectionId, name: "Scott", abbreviation: "Sc" },
    });
    const cn = await prisma.catalogName.create({
      data: { vendorId: v.id, name: "Scott US", currency: "USD" },
    });
    catalogNameId = cn.id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("creates an edition", async () => {
    await createCatalogEdition(userId, collectionId, catalogNameId, { year: 2024 });
    const editions = await prisma.catalogEdition.findMany({ where: { catalogNameId } });
    assert.ok(editions.some((e) => e.year === 2024));
  });

  it("throws when name does not belong to user", async () => {
    await assert.rejects(
      () => createCatalogEdition("wrong-user", collectionId, catalogNameId, { year: 2025 }),
      /access denied/i
    );
  });

  it("updates edition year", async () => {
    const ed = await prisma.catalogEdition.create({ data: { catalogNameId, year: 2020 } });
    await updateCatalogEdition(userId, collectionId, ed.id, { year: 2021 });
    const updated = await prisma.catalogEdition.findUniqueOrThrow({ where: { id: ed.id } });
    assert.equal(updated.year, 2021);
  });

  it("deletes an edition", async () => {
    const ed = await prisma.catalogEdition.create({ data: { catalogNameId, year: 1999 } });
    await deleteCatalogEdition(userId, collectionId, ed.id);
    const found = await prisma.catalogEdition.findUnique({ where: { id: ed.id } });
    assert.equal(found, null);
  });

  it("throws on delete when edition does not belong to user", async () => {
    const ed = await prisma.catalogEdition.create({ data: { catalogNameId, year: 1998 } });
    await assert.rejects(
      () => deleteCatalogEdition("wrong-user", collectionId, ed.id),
      /access denied/i
    );
  });
});

describe("loadStandardCatalogs (#3607)", () => {
  let userId: string;
  let collectionId: string;
  const michel = STANDARD_CATALOGS.find((v) => v.name === "Michel")!;
  const shape = (tree: Awaited<ReturnType<typeof getCatalogTree>>) =>
    tree.map((v) => [v.name, v.abbreviation, v.catalogNames.map((n) => [n.name, n.currency])]);

  beforeEach(async () => {
    const ts = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    userId = (await createTestUser(`std-${ts}`)).id;
    collectionId = (await createTestCollection(userId, `std-${ts}`)).id;
  });

  afterEach(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("creates every vendor and book of the set, with no edition and no factor", async () => {
    await loadStandardCatalogs(userId, collectionId, STANDARD_CATALOGS);
    const tree = await getCatalogTree(userId, collectionId);
    assert.deepEqual(
      tree.map((v) => [v.name, v.abbreviation, v.manualPercent]),
      STANDARD_CATALOGS.map((v) => [v.name, v.abbreviation, null])
    );
    for (const vendor of STANDARD_CATALOGS) {
      const loaded = tree.find((v) => v.name === vendor.name)!;
      assert.deepEqual(new Set(loaded.catalogNames.map((n) => n.name)), new Set(vendor.books));
      assert.equal(loaded.catalogNames.length, vendor.books.length);
      for (const book of loaded.catalogNames) {
        assert.equal(book.currency, vendor.currency);
        assert.equal(book.manualPercent, null);
        assert.deepEqual(book.catalogEditions, []);
      }
    }
  });

  it("puts Europa 2 before Europa 10, in the tree and in the flat list", async () => {
    await loadStandardCatalogs(userId, collectionId, [michel]);
    const [vendor] = await getCatalogTree(userId, collectionId);
    assert.deepEqual(vendor.catalogNames.map((n) => n.name), [...michel.books]);
    assert.deepEqual((await getCatalogNames(userId, collectionId)).map((n) => n.name), [...michel.books]);
  });

  it("creates only what was chosen", async () => {
    await loadStandardCatalogs(userId, collectionId, [{ ...michel, books: ["Deutschland"] }]);
    assert.deepEqual(shape(await getCatalogTree(userId, collectionId)), [
      ["Michel", "Mi", [["Deutschland", "EUR"]]],
    ]);
  });

  it("leaves a vendor that is there as it is, found by name or by abbreviation", async () => {
    await createCatalogVendor(userId, collectionId, { name: "michel", abbreviation: "MK" });
    await createCatalogVendor(userId, collectionId, { name: "Scott Standard", abbreviation: "SN" });
    const before = await getCatalogTree(userId, collectionId);
    await loadStandardCatalogs(userId, collectionId, STANDARD_CATALOGS);
    const after = await getCatalogTree(userId, collectionId);
    assert.equal(after.length, STANDARD_CATALOGS.length);
    for (const vendor of before) assert.deepEqual(after.find((v) => v.id === vendor.id), vendor);
  });

  it("creates nothing twice, one load after another or two at once", async () => {
    await Promise.all([
      loadStandardCatalogs(userId, collectionId, STANDARD_CATALOGS),
      loadStandardCatalogs(userId, collectionId, STANDARD_CATALOGS),
    ]);
    const first = await getCatalogTree(userId, collectionId);
    assert.equal(first.length, STANDARD_CATALOGS.length);
    await loadStandardCatalogs(userId, collectionId, STANDARD_CATALOGS);
    assert.deepEqual(await getCatalogTree(userId, collectionId), first);
  });

  it("refuses another user's collection", async () => {
    await assert.rejects(
      () => loadStandardCatalogs("wrong-user", collectionId, STANDARD_CATALOGS),
      /access denied/i
    );
    assert.deepEqual(await getCatalogTree(userId, collectionId), []);
  });
});

describe("the manual percentage of a vendor and a catalogue (#3773)", () => {
  let userId: string;
  let collectionId: string;
  let vendorId: string;
  let nameId: string;

  before(async () => {
    const ts = Date.now();
    userId = (await createTestUser(`percent-${ts}`)).id;
    collectionId = (await createTestCollection(userId, `percent-${ts}`)).id;
    vendorId = (
      await prisma.catalogVendor.create({
        data: { collectionId, name: "Michel", abbreviation: "Mi", manualFactor: 15 },
      })
    ).id;
    nameId = (
      await prisma.catalogName.create({ data: { vendorId, name: "Deutschland", currency: "EUR", manualFactor: 15 } })
    ).id;
  });

  after(async () => {
    await prisma.collection.delete({ where: { id: collectionId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  const shown = async () => {
    const [vendor] = await getCatalogTree(userId, collectionId);
    return [vendor.manualPercent, vendor.catalogNames[0].manualPercent];
  };
  const stored = async () => {
    const vendor = await prisma.catalogVendor.findUniqueOrThrow({ where: { id: vendorId } });
    const name = await prisma.catalogName.findUniqueOrThrow({ where: { id: nameId } });
    return [Number(vendor.manualFactor), Number(name.manualFactor)];
  };
  const save = async (manual: Parameters<typeof updateCatalogVendor>[3]["manual"]) => {
    await updateCatalogVendor(userId, collectionId, vendorId, { name: "Michel", abbreviation: "Mi", manual });
    await updateCatalogName(userId, collectionId, nameId, { name: "Deutschland", currency: "EUR", manual });
  };

  it("shows a divisor typed before as its percent, and keeps it exactly when saved unchanged", async () => {
    assert.deepEqual(await shown(), [6.67, 6.67]);
    await save({ percent: 6.67 });
    assert.deepEqual(await stored(), [15, 15]);
    await save(undefined);
    assert.deepEqual(await stored(), [15, 15]);
  });

  it("reads a typed percent back as typed", async () => {
    for (const percent of [15, 6.5, 33.33, 0.01, 9999.99]) {
      await save({ percent });
      assert.deepEqual(await shown(), [percent, percent]);
    }
  });

  it("stores the divisor an older page sends as a divisor, and clears on null", async () => {
    await save({ factor: 10 });
    assert.deepEqual(await shown(), [10, 10]);
    await save({ factor: 4 });
    assert.deepEqual(await shown(), [25, 25]);
    await save(null);
    assert.deepEqual(await shown(), [null, null]);
  });

  it("creates with a percent", async () => {
    await createCatalogVendor(userId, collectionId, { name: "Zumstein", abbreviation: "Zu", manual: { percent: 15 } });
    const vendor = (await getCatalogTree(userId, collectionId)).find((v) => v.name === "Zumstein")!;
    assert.equal(vendor.manualPercent, 15);
    await createCatalogName(userId, collectionId, vendor.id, { name: "Schweiz", currency: "CHF", manual: { percent: 12.5 } });
    const again = (await getCatalogTree(userId, collectionId)).find((v) => v.name === "Zumstein")!;
    assert.equal(again.catalogNames[0].manualPercent, 12.5);
  });
});
