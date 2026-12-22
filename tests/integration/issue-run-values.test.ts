import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { getVariantPriceGrid, getVariantSubtrees } from "../../src/lib/variant-prices";
import { getRunCatalogValues } from "../../src/lib/issue-run-values";
import { getQuickCatalogPriceContext } from "../../src/lib/shell/stamp-reads";
import { canUseValueOnFile, splitValuesOnFile } from "../../src/lib/intake-catalog-value";
import { catalogPriceMarkInput } from "../../src/lib/catalog-price-mark";

// **A checklist run's values are one read** (#2260).
//
// The run window had read each umbrella's tree on its own, and the whole run's prices again as each
// tree came in, so a run of seven umbrella tiles filled in row by row. `getRunCatalogValues` answers
// the trees and every price field — the rows' and the umbrellas' variants' — in one round trip, and
// `getVariantSubtrees` reads several umbrellas' trees as the grid's subtree scope draws each.

describe("a checklist run's values in one read (#2260)", () => {
  let userId: string;
  let otherUserId: string;
  let collectionId: string;
  let conditionId: string;
  let catalogNameId: string;
  const ids: Record<string, string> = {};

  before(async () => {
    const ts = Date.now();
    userId = `test-user-runvals-${ts}`;
    otherUserId = `test-user-runvals-other-${ts}`;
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
        data: { slug: `col-runvals-${ts}`, name: `Collection runvals-${ts}`, baseCurrency: "EUR", ownerId: userId },
      })
    ).id;

    const vendor = await prisma.catalogVendor.create({
      data: { collectionId, name: "Michel", abbreviation: "Mi" },
    });
    catalogNameId = (
      await prisma.catalogName.create({
        data: { vendorId: vendor.id, name: "Michel Polen", currency: "EUR" },
      })
    ).id;
    const edition = await prisma.catalogEdition.create({ data: { catalogNameId, year: 2024 } });
    const areaId = (
      await prisma.collectionArea.create({
        data: { collectionId, name: "Poland", primaryCatalogNameId: catalogNameId },
      })
    ).id;
    await prisma.collectionAreaCatalog.create({ data: { collectionAreaId: areaId, catalogNameId } });
    conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 },
      })
    ).id;

    // Two umbrellas, 1270 → { 1270a, 1270b } and 1271 → { 1271a, 1271b }, and a plain 1272 — every
    // stamp filed in the area, so each has a field.
    const make = async (name: string, parentId: string | null = null) => {
      const id = (await prisma.stamp.create({ data: { collectionId, name, parentId } })).id;
      await prisma.stampCollectionArea.create({
        data: { stampId: id, collectionAreaId: areaId, isPrimary: true },
      });
      ids[name] = id;
      return id;
    };
    const u1 = await make("1270");
    await make("1270a", u1);
    await make("1270b", u1);
    const u2 = await make("1271");
    await make("1271a", u2);
    await make("1271b", u2);
    await make("1272");

    await prisma.stampCatalogPrice.create({
      data: {
        stampId: ids["1271b"],
        catalogEditionId: edition.id,
        conditionId,
        certificateStatusId: null,
        formatId: null,
        price: 3.5,
        currency: "EUR",
      },
    });
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  it("reads several subtrees exactly as the grid draws each", async () => {
    const trees = await getVariantSubtrees(userId, collectionId, [ids["1270"], ids["1271"]]);
    for (const umbrella of ["1270", "1271"]) {
      const grid = await getVariantPriceGrid(userId, collectionId, {
        kind: "stamp",
        stampId: ids[umbrella],
        subtree: true,
      });
      assert.deepEqual(trees[ids[umbrella]], grid.rows);
    }
  });

  it("answers every row and every umbrella's variants in one read", async () => {
    const subject = (name: string) => ({ stampId: ids[name], conditionId, certificateStatusId: null });
    const read = await getRunCatalogValues(userId, collectionId, {
      subjects: [subject("1270"), subject("1271"), subject("1272")],
      umbrellaIds: [ids["1270"], ids["1271"]],
    });
    assert.deepEqual(Object.keys(read.trees).sort(), [ids["1270"], ids["1271"]].sort());
    assert.deepEqual(
      read.rows.map((r) => r.stampId).sort(),
      ["1270", "1270a", "1270b", "1271", "1271a", "1271b", "1272"].map((n) => ids[n]).sort()
    );
    assert.ok(read.rows.every((r) => r.primaryCatalogNameId === catalogNameId));
    assert.equal(read.rows.find((r) => r.stampId === ids["1271b"])?.amounts[catalogNameId], "3.50");
    assert.deepEqual(read.catalogs.map((c) => c.catalogNameId), [catalogNameId]);
  });

  it("reads no tree for an umbrella the run does not ask about", async () => {
    const read = await getRunCatalogValues(userId, collectionId, {
      subjects: [{ stampId: ids["1272"], conditionId, certificateStatusId: null }],
      umbrellaIds: [ids["1270"]],
    });
    assert.deepEqual(read.trees, {});
    assert.deepEqual(read.rows.map((r) => r.stampId), [ids["1272"]]);
  });

  it("refuses another collector's stamps", async () => {
    await assert.rejects(getVariantSubtrees(otherUserId, collectionId, [ids["1270"]]));
  });

  // **What is already on file, beside each row's field** (#3213): the run's one read also says, per
  // subject, the primary catalogue's previous edition on the same condition and how many values the
  // stamp has on file — the single tile's line (#3115) on a row of the run, with no read per row.
  describe("the values on file beside a row's field (#3213)", () => {
    let usedId: string;
    let otherCatalogNameId: string;
    const editions: Record<number, string> = {};

    const price = (
      stamp: string,
      catalogEditionId: string,
      data: { conditionId?: string; price?: number; mark?: string; currency?: string }
    ) =>
      prisma.stampCatalogPrice.create({
        data: {
          stampId: ids[stamp],
          catalogEditionId,
          conditionId: data.conditionId ?? conditionId,
          certificateStatusId: null,
          formatId: null,
          price: data.mark ? null : (data.price ?? 1),
          mark: data.mark ?? null,
          currency: data.currency ?? "EUR",
        },
      });
    const read = async (stamp: string, condition = conditionId) => {
      const r = await getRunCatalogValues(userId, collectionId, {
        subjects: [{ stampId: ids[stamp], conditionId: condition, certificateStatusId: null }],
        umbrellaIds: [],
      });
      return r.rows[0];
    };
    /** The single tile's read of the same subject: what the line under its field is drawn from. */
    const single = async (stamp: string, condition = conditionId) => {
      const context = await getQuickCatalogPriceContext(userId, collectionId, ids[stamp], condition, null, null);
      const primary = context.catalogs.find((c) => c.isPrimary);
      const { same, other } = splitValuesOnFile(context.otherPrices, catalogNameId);
      return { previousEdition: primary?.previousEdition ?? null, count: same.length + other.length };
    };

    before(async () => {
      usedId = (
        await prisma.stampCondition.create({
          data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 1 },
        })
      ).id;
      for (const year of [2021, 2023]) {
        editions[year] = (await prisma.catalogEdition.create({ data: { catalogNameId, year } })).id;
      }
      editions[2024] = (
        await prisma.catalogEdition.findFirstOrThrow({ where: { catalogNameId, year: 2024 } })
      ).id;
      // A second catalogue of the same vendor that the area does not carry: its values are on file
      // for the stamp all the same.
      otherCatalogNameId = (
        await prisma.catalogName.create({
          data: {
            vendorId: (await prisma.catalogName.findUniqueOrThrow({ where: { id: catalogNameId } })).vendorId,
            name: "Michel Osteuropa",
            currency: "EUR",
          },
        })
      ).id;
      const otherEdition = await prisma.catalogEdition.create({
        data: { catalogNameId: otherCatalogNameId, year: 2020 },
      });
      const areaId = (await prisma.collectionArea.findFirstOrThrow({ where: { collectionId } })).id;
      for (const name of ["1280", "1281", "1282", "1283"]) {
        const id = (await prisma.stamp.create({ data: { collectionId, name } })).id;
        await prisma.stampCollectionArea.create({
          data: { stampId: id, collectionAreaId: areaId, isPrimary: true },
        });
        ids[name] = id;
      }
      // 1280: two earlier editions for MNH, one value for Used on the current edition, one in the
      // other catalogue — and nothing for MNH on the current edition.
      await price("1280", editions[2021], { price: 1 });
      await price("1280", editions[2023], { price: 1.2 });
      await price("1280", editions[2024], { conditionId: usedId, price: 0.4 });
      await price("1280", otherEdition.id, { price: 2 });
      // 1281: the previous edition's figure was recorded in another currency.
      await price("1281", editions[2023], { price: 6, currency: "PLN" });
      // 1282: the previous edition says the catalogue gives no price.
      await price("1282", editions[2023], { mark: "nonexistent" });
      // 1283: nothing on file at all.
    });

    it("names the newest earlier edition of the primary catalogue for the same condition", async () => {
      const row = await read("1280");
      assert.deepEqual(row.onFile?.previousEdition, {
        editionYear: 2023,
        price: "1.20",
        mark: null,
        currency: "EUR",
      });
      // The row's own field is empty: nothing is recorded on the current edition for MNH.
      assert.equal(row.amounts[catalogNameId], undefined);
    });

    it("counts every value the stamp has on file, the field's own figure left out", async () => {
      // Both earlier editions, the Used value and the other catalogue's.
      assert.equal((await read("1280")).onFile?.count, 4);
      // Read for Used, the current edition's Used value is the one in the field: three are listed.
      const used = await read("1280", usedId);
      assert.equal(used.amounts[catalogNameId], "0.40");
      assert.equal(used.onFile?.count, 3);
      assert.equal(used.onFile?.previousEdition, null);
    });

    it("says the same as the single tile's read of each subject", async () => {
      for (const [stamp, condition] of [
        ["1280", conditionId],
        ["1280", usedId],
        ["1281", conditionId],
        ["1282", conditionId],
        ["1283", conditionId],
      ] as const) {
        assert.deepEqual((await read(stamp, condition)).onFile, await single(stamp, condition));
      }
    });

    it("carries a previous edition's own currency, which Use is not offered for", async () => {
      const row = await read("1281");
      assert.deepEqual(row.onFile?.previousEdition, {
        editionYear: 2023,
        price: "6.00",
        mark: null,
        currency: "PLN",
      });
      const field = (await getRunCatalogValues(userId, collectionId, {
        subjects: [{ stampId: ids["1281"], conditionId, certificateStatusId: null }],
        umbrellaIds: [],
      })).catalogs.find((c) => c.catalogNameId === catalogNameId);
      assert.equal(field?.currency, "EUR");
      assert.ok(row.onFile?.previousEdition);
      assert.equal(canUseValueOnFile(row.onFile.previousEdition, field?.currency ?? ""), false);
    });

    it("carries a mark as the previous edition's value", async () => {
      const row = await read("1282");
      assert.equal(row.onFile?.previousEdition?.mark, "nonexistent");
      // The mark's typed form, as the field takes it.
      assert.equal(row.onFile?.previousEdition?.price, catalogPriceMarkInput("nonexistent"));
      // A mark carries no currency, so it can always be taken (#3115).
      assert.ok(row.onFile?.previousEdition);
      assert.equal(canUseValueOnFile(row.onFile.previousEdition, "EUR"), true);
    });

    it("says nothing is on file for a stamp without a recorded price", async () => {
      assert.deepEqual((await read("1283")).onFile, { previousEdition: null, count: 0 });
    });

    it("keeps counting once the current edition's value is recorded", async () => {
      await price("1280", editions[2024], { price: 1.5 });
      const row = await read("1280");
      assert.equal(row.amounts[catalogNameId], "1.50");
      // The new figure is the field's own; the four others are still listed, and the previous
      // edition is still answered — the window is what hides its shortcut (#3204).
      assert.equal(row.onFile?.count, 4);
      assert.equal(row.onFile?.previousEdition?.editionYear, 2023);
      assert.deepEqual(row.onFile, await single("1280"));
    });
  });
});
