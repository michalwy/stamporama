import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import {
  createLotBuilderPreset,
  deleteLotBuilderPreset,
  getLotBuilderPresets,
  updateLotBuilderPreset,
} from "../../src/lib/lot-builder-presets";
import { toLotRecipe, type LotRecipe } from "../../src/lib/lot-builder-criteria";

// Saved bulk-lot criteria (#773).
//
// What is pinned here is everything the pure `LotRecipe` round trip cannot reach: that a preset is
// **collection data** and is scoped and owner-checked like any other, that the money axes survive a
// `Decimal` column as the plain numbers the criteria are made of, that a name is unique within a
// collection, and that an update writes the recipe **whole** rather than merging into what the row
// used to say — the property that makes a preset mean the same thing whatever was on screen when it
// was applied.

const ts = Date.now();
const COND_U = `cond-u-${ts}`;
const COND_MNH = `cond-mnh-${ts}`;
const FMT_BLOCK = `fmt-block-${ts}`;
const IFMT_BL = `ifmt-bl-${ts}`;
const PLAT_FB = `plat-fb-${ts}`;
const PLAT_OTHER = `plat-other-${ts}`;
const GRP = `grp-${ts}`;

function recipe(overrides: Partial<LotRecipe> = {}): LotRecipe {
  return toLotRecipe({
    yearFrom: null,
    yearTo: null,
    conditionIds: [],
    formatIds: [],
    issueFormatIds: [],
    maxCatalogValue: null,
    countMin: null,
    countMax: null,
    valueMin: null,
    valueMax: null,
    series: "neutral",
    maxPerStamp: null,
    duplicates: "neutral",
    nameTemplate: null,
    descriptionTemplate: null,
    platformId: "",
    listingType: null,
    facebookGroupId: null,
    ...overrides,
  });
}

describe("the bulk-lot builder's saved criteria (#773)", () => {
  let userId: string;
  let otherUserId: string;
  let collectionId: string;

  before(async () => {
    userId = `test-user-lotpreset-${ts}`;
    otherUserId = `test-user-lotpreset-other-${ts}`;
    for (const [id, tag] of [
      [userId, "lotpreset"],
      [otherUserId, "lotpreset-other"],
    ] as const) {
      await prisma.user.create({
        data: {
          id,
          name: `Test User ${tag}-${ts}`,
          email: `test-${tag}-${ts}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
    }
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-lotpreset-${ts}`, name: "Lots", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    // What the recipes below name: a preset takes only what is the collection's.
    const named = (id: string) => ({ id, collectionId, name: id, abbreviation: id.slice(0, 8), sortOrder: 0 });
    await prisma.stampCondition.createMany({ data: [named(COND_U), named(COND_MNH)] });
    await prisma.stampFormat.create({ data: named(FMT_BLOCK) });
    await prisma.stampIssueFormat.create({ data: named(IFMT_BL) });
    for (const id of [PLAT_FB, PLAT_OTHER]) {
      await prisma.platform.create({ data: { id, collectionId, name: id, platformCurrency: "EUR" } });
    }
    await prisma.facebookGroup.create({
      data: { id: GRP, collectionId, platformId: PLAT_FB, name: GRP, url: `https://example.com/groups/${GRP}` },
    });
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  it("keeps every axis of the recipe across the round trip through the row", async () => {
    const full = recipe({
      yearFrom: 1950,
      yearTo: 1960,
      conditionIds: [COND_U, COND_MNH],
      formatIds: ["single", FMT_BLOCK],
      issueFormatIds: ["stamp", IFMT_BL],
      // The money axes are `Decimal` columns and come back as objects; the criteria are made of
      // plain numbers, and a fractional ceiling is an ordinary thing to want.
      maxCatalogValue: 2.5,
      countMin: 90,
      countMax: 110,
      valueMin: 40.25,
      valueMax: 80.5,
      series: "preferComplete",
      maxPerStamp: 3,
      duplicates: "preferDuplicates",
    });
    const created = await createLotBuilderPreset(userId, collectionId, `Full ${ts}`, full);
    assert.deepEqual(created.recipe, full);

    const listed = await getLotBuilderPresets(userId, collectionId);
    assert.deepEqual(listed.find((p) => p.id === created.id)?.recipe, full);

    await deleteLotBuilderPreset(userId, collectionId, created.id);
  });

  // A kind of lot is listed on one platform (#1688). The ids are kept as stored, with no relation, so
  // one naming a platform or group gone since comes back as it was saved — the screen says so.
  it("keeps the platform with its listing type and Facebook group", async () => {
    const onFacebook = recipe({ platformId: PLAT_FB, listingType: "fixed", facebookGroupId: GRP });
    const created = await createLotBuilderPreset(userId, collectionId, `Platform ${ts}`, onFacebook);
    assert.deepEqual(created.recipe, onFacebook);
    await prisma.facebookGroup.delete({ where: { id: GRP } });
    const again = await updateLotBuilderPreset(userId, collectionId, created.id, created.name, onFacebook);
    assert.deepEqual(again.recipe, onFacebook, "saved again with a group that is gone");
    const copied = await createLotBuilderPreset(userId, collectionId, `Platform copied ${ts}`, onFacebook);
    assert.deepEqual(copied.recipe, onFacebook, "and under another name");
    await deleteLotBuilderPreset(userId, collectionId, copied.id);

    const moved = await updateLotBuilderPreset(
      userId,
      collectionId,
      created.id,
      created.name,
      recipe({ platformId: PLAT_OTHER, listingType: "auction", facebookGroupId: null })
    );
    assert.equal(moved.recipe.platformId, PLAT_OTHER);
    assert.equal(moved.recipe.listingType, "auction");
    assert.equal(moved.recipe.facebookGroupId, null, "the group goes with the update, as every axis does");

    await deleteLotBuilderPreset(userId, collectionId, created.id);
  });

  // A preset saved before #1688 has no platform, and loads as it always did; a type or group with no
  // platform to be about is not a choice and is not kept.
  it("reads a preset with no platform as stating none of the three", async () => {
    const created = await createLotBuilderPreset(
      userId,
      collectionId,
      `No platform ${ts}`,
      recipe({ platformId: "", listingType: "auction", facebookGroupId: "grp-1" })
    );
    const row = await prisma.lotBuilderPreset.findUniqueOrThrow({
      where: { id: created.id },
      select: { platformId: true, listingType: true, facebookGroupId: true },
    });
    assert.deepEqual(row, { platformId: null, listingType: null, facebookGroupId: null });
    assert.equal(created.recipe.platformId, "");
    assert.equal(created.recipe.listingType, null);
    assert.equal(created.recipe.facebookGroupId, null);

    await deleteLotBuilderPreset(userId, collectionId, created.id);
  });

  it("writes an update whole, so a preset says the same thing whatever it used to say", async () => {
    const created = await createLotBuilderPreset(
      userId,
      collectionId,
      `Whole ${ts}`,
      recipe({ yearFrom: 1950, conditionIds: [COND_U], maxCatalogValue: 5, countMin: 100 })
    );
    const updated = await updateLotBuilderPreset(
      userId,
      collectionId,
      created.id,
      `Whole renamed ${ts}`,
      recipe({ countMin: 20 })
    );
    assert.equal(updated.name, `Whole renamed ${ts}`, "update doubles as a rename");
    assert.equal(updated.recipe.countMin, 20);
    assert.equal(updated.recipe.yearFrom, null, "an axis the new recipe is silent about is cleared");
    assert.equal(updated.recipe.maxCatalogValue, null);
    assert.deepEqual(updated.recipe.conditionIds, []);

    await deleteLotBuilderPreset(userId, collectionId, created.id);
  });

  // A cleared template is "use the platform's" and an unset one is "follow the wizard's suggestion"
  // (#1687). The column keeps `''` apart from NULL (ADR-0055 §4), and the preset must too, or a
  // template once set could never be taken back to the platform's.
  it("keeps a cleared template apart from an unset one", async () => {
    const created = await createLotBuilderPreset(
      userId,
      collectionId,
      `Cleared ${ts}`,
      recipe({ nameTemplate: "{count} stamps", descriptionTemplate: "Bulk lot of {count}." })
    );
    const updated = await updateLotBuilderPreset(
      userId,
      collectionId,
      created.id,
      created.name,
      recipe({ nameTemplate: null, descriptionTemplate: "" })
    );
    assert.equal(updated.recipe.nameTemplate, null);
    assert.equal(updated.recipe.descriptionTemplate, "");
    const listed = await getLotBuilderPresets(userId, collectionId);
    assert.equal(listed.find((p) => p.id === created.id)?.recipe.descriptionTemplate, "");

    await deleteLotBuilderPreset(userId, collectionId, created.id);
  });

  it("refuses a second preset of the same name in one collection", async () => {
    const first = await createLotBuilderPreset(userId, collectionId, `Twice ${ts}`, recipe());
    await assert.rejects(() =>
      createLotBuilderPreset(userId, collectionId, `Twice ${ts}`, recipe())
    );
    await deleteLotBuilderPreset(userId, collectionId, first.id);
  });

  it("is scoped to its collection and checked against its owner", async () => {
    const mine = await createLotBuilderPreset(userId, collectionId, `Scoped ${ts}`, recipe());

    await assert.rejects(
      () => getLotBuilderPresets(otherUserId, collectionId),
      "another user cannot read this collection's presets"
    );
    await assert.rejects(
      () => updateLotBuilderPreset(otherUserId, collectionId, mine.id, "Taken", recipe()),
      "nor overwrite one"
    );
    await assert.rejects(
      () => deleteLotBuilderPreset(otherUserId, collectionId, mine.id),
      "nor delete one"
    );

    await deleteLotBuilderPreset(userId, collectionId, mine.id);
    assert.equal(
      (await getLotBuilderPresets(userId, collectionId)).find((p) => p.id === mine.id),
      undefined
    );
  });

  it("goes with the collection it belongs to", async () => {
    const doomedCollection = (
      await prisma.collection.create({
        data: { slug: `col-lotpreset-gone-${ts}`, name: "Gone", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const preset = await createLotBuilderPreset(userId, doomedCollection, `Cascade ${ts}`, recipe());
    await prisma.collection.delete({ where: { id: doomedCollection } });
    assert.equal(
      await prisma.lotBuilderPreset.findUnique({ where: { id: preset.id } }),
      null,
      "the FK cascades"
    );
  });
});
