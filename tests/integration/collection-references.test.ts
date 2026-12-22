import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createCollectionArea, updateCollectionArea } from "../../src/lib/areas";
import { createFormatFactor, getCollectionFormatFactors, updateFormatFactor } from "../../src/lib/format-factors";
import {
  addStampRangeToIssue,
  addStampToIssue,
  addVariantRangeToStamp,
  createIssue,
  updateIssue,
} from "../../src/lib/issues";
import { createLotBuilderPreset, updateLotBuilderPreset } from "../../src/lib/lot-builder-presets";
import { toLotRecipe, type LotRecipe } from "../../src/lib/lot-builder-criteria";
import { addTileCandidate, removeTileCandidate } from "../../src/lib/scan-tiles";
import { updateStampWithCatalog } from "../../src/lib/shell/stamp-tree-writes";
import { upsertStampCatalogNumber } from "../../src/lib/stamps";

// What a write names — a catalogue, a condition, a colour, a platform — is in the collection it is
// for: each write is made with this collection's rows, which it stores, and then with one row of a
// second collection at a time, which it refuses before it has written anything.

const ts = Date.now();
const NOT_HERE = /not (found )?in this collection/;

const RECIPE: LotRecipe = toLotRecipe({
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
});

const ownerId = `test-user-references-${ts}`;

/** A collection with one row of everything the writes below name. */
async function fill(name: string) {
  const { id: collectionId } = await prisma.collection.create({
    data: { slug: `col-references-${name}-${ts}`, name, baseCurrency: "PLN", ownerId },
  });
  const named = { collectionId, name, sortOrder: 0 };
  const short = { ...named, abbreviation: name.slice(0, 2) };
  const vendor = await prisma.catalogVendor.create({ data: { collectionId, name, abbreviation: "Mi" } });
  const book = await prisma.catalogName.create({ data: { vendorId: vendor.id, name, currency: "EUR" } });
  const edition = await prisma.catalogEdition.create({ data: { catalogNameId: book.id, year: 2020 } });
  const area = await prisma.collectionArea.create({
    data: { collectionId, name, primaryCatalogNameId: book.id, primaryCatalogVendorId: vendor.id },
  });
  const issue = await prisma.issue.create({ data: { collectionId, issueNo: 1000, collectionAreaId: area.id, name } });
  const platform = await prisma.platform.create({ data: { collectionId, name, platformCurrency: "PLN" } });
  return {
    collectionId,
    vendor: vendor.id,
    book: book.id,
    edition: edition.id,
    area: area.id,
    issue: issue.id,
    platform: platform.id,
    condition: (await prisma.stampCondition.create({ data: short })).id,
    certificate: (await prisma.certificateStatus.create({ data: short })).id,
    format: (await prisma.stampFormat.create({ data: short })).id,
    issueFormat: (await prisma.stampIssueFormat.create({ data: short })).id,
    color: (await prisma.stampColor.create({ data: named })).id,
    watermark: (await prisma.stampWatermark.create({ data: named })).id,
    paper: (await prisma.stampPaper.create({ data: named })).id,
    printing: (await prisma.stampPrinting.create({ data: named })).id,
    group: (
      await prisma.facebookGroup.create({
        data: { collectionId, platformId: platform.id, name, url: `https://example.com/groups/${name}-${ts}` },
      })
    ).id,
    stamp: (await prisma.stamp.create({ data: { collectionId, name } })).id,
  };
}

type Rows = Awaited<ReturnType<typeof fill>>;

/** A condition, a platform and a group of one collection, for a write to name before they are deleted. */
async function leaving(collectionId: string) {
  const condition = await prisma.stampCondition.create({
    data: { collectionId, name: "leaving", abbreviation: "le", sortOrder: 1 },
  });
  const platform = await prisma.platform.create({ data: { collectionId, name: "leaving", platformCurrency: "PLN" } });
  const group = await prisma.facebookGroup.create({
    data: { collectionId, platformId: platform.id, name: "leaving", url: `https://example.com/groups/leaving-${ts}` },
  });
  return { condition: condition.id, platform: platform.id, group: group.id };
}

describe("what a write names is in its collection", () => {
  let mine: Rows;
  let other: Rows;

  before(async () => {
    await prisma.user.create({
      data: {
        id: ownerId,
        name: ownerId,
        email: `${ownerId}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    mine = await fill("mine");
    other = await fill("other");
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId } });
    await prisma.user.deleteMany({ where: { id: ownerId } });
  });

  /** Make the write with this collection's rows, then once for each of `names` with the other's. */
  async function check(names: readonly (keyof Rows)[], write: (rows: Rows) => Promise<unknown>, stored: () => Promise<unknown>) {
    await write(mine);
    const before = await stored();
    for (const name of names) {
      await assert.rejects(() => write({ ...mine, [name]: other[name] }), NOT_HERE, name);
      assert.deepEqual(await stored(), before, `${name}: nothing is written`);
    }
  }

  const areas = () => prisma.collectionArea.findMany({ where: { collectionId: mine.collectionId }, orderBy: { id: "asc" } });
  const factors = () => getCollectionFormatFactors(ownerId, mine.collectionId);
  const presets = () => prisma.lotBuilderPreset.findMany({ where: { collectionId: mine.collectionId }, orderBy: { id: "asc" } });
  const catalogue = () =>
    Promise.all([
      prisma.issue.findMany({
        where: { collectionId: mine.collectionId },
        orderBy: { id: "asc" },
        include: { catalogNumbers: true, catalogPrefixes: true },
      }),
      prisma.stamp.findMany({
        where: { collectionId: mine.collectionId },
        orderBy: { id: "asc" },
        include: { catalogNumbers: true, catalogPrices: { orderBy: { id: "asc" } } },
      }),
    ]);

  it("an area's primary catalogue and leading vendor", async () => {
    const data = (r: Rows) => ({ name: "Area", primaryCatalogNameId: r.book, primaryCatalogVendorId: r.vendor });
    await check(["book", "vendor"], (r) => createCollectionArea(ownerId, mine.collectionId, data(r)), areas);
    await check(["book", "vendor"], (r) => updateCollectionArea(ownerId, mine.collectionId, mine.area, data(r)), areas);
    // With no vendor said, it follows the book's.
    await assert.rejects(
      () => createCollectionArea(ownerId, mine.collectionId, { name: "Area", primaryCatalogNameId: other.book }),
      NOT_HERE
    );
  });

  it("a format multiplier's format and anchors", async () => {
    let factor = 1;
    const input = (r: Rows) => ({
      formatId: r.format,
      factor: (factor += 1),
      collectionAreaId: r.area,
      issueId: r.issue,
      conditionId: r.condition,
    });
    const names = ["format", "area", "issue", "condition"] as const;
    await check(names, (r) => createFormatFactor(ownerId, mine.collectionId, input(r)), factors);
    const { id } = await prisma.stampFormatFactor.findFirstOrThrow({ where: { collectionId: mine.collectionId } });
    await check(names, (r) => updateFormatFactor(ownerId, mine.collectionId, id, input(r)), factors);
  });

  it("an issue's numbers, prefixes and generated stamps", async () => {
    // One call for each of the three places a vendor is named.
    const inNumbers = (r: Rows) => ({ catalogNumbers: [{ catalogVendorId: r.vendor, firstNumber: "1" }] });
    const inPrefixes = (r: Rows) => ({ catalogPrefixes: [{ catalogVendorId: r.vendor, areaPrefix: "PL" }] });
    const range = (r: Rows, number: string) => ({ count: 1, vendors: [{ catalogVendorId: r.vendor, numbers: [number] }] });
    for (const part of [inNumbers, inPrefixes, (r: Rows) => ({ autoCreateStamps: range(r, "1") })]) {
      await check(["vendor"], (r) => createIssue(ownerId, mine.collectionId, mine.area, { name: "New", ...part(r) }), catalogue);
    }
    for (const part of [inNumbers, inPrefixes]) {
      await check(["vendor"], (r) => updateIssue(ownerId, mine.collectionId, mine.issue, { name: "Kept", ...part(r) }), catalogue);
    }
    await check(["vendor"], (r) => addStampRangeToIssue(ownerId, mine.collectionId, mine.issue, range(r, "2")), catalogue);
    const base = await prisma.issueMember.findFirstOrThrow({ where: { issueId: mine.issue } });
    await check(
      ["vendor"],
      (r) =>
        addVariantRangeToStamp(ownerId, mine.collectionId, mine.issue, base.stampId, {
          catalogVendorId: r.vendor,
          numbers: ["2a"],
        }),
      catalogue
    );
  });

  it("a stamp's numbers, prices and attributes", async () => {
    const names = [
      "vendor",
      "edition",
      "condition",
      "certificate",
      "format",
      "color",
      "watermark",
      "paper",
      "printing",
      "issueFormat",
    ] as const;
    const data = (r: Rows) => ({
      name: "Stamp",
      catalogNumbers: [{ catalogVendorId: r.vendor, number: "10" }],
      catalogPrices: [
        {
          catalogEditionId: r.edition,
          conditionId: r.condition,
          certificateStatusId: r.certificate,
          formatId: r.format,
          price: "5.00",
          currency: "EUR",
        },
      ],
      colorId: r.color,
      watermarkId: r.watermark,
      paperId: r.paper,
      printingId: r.printing,
      issueFormatId: r.issueFormat,
    });
    await check(names, (r) => addStampToIssue(ownerId, mine.collectionId, mine.issue, { ...data(r), checklistIds: [] }), catalogue);
    await check(names, (r) => updateStampWithCatalog(ownerId, mine.collectionId, mine.stamp, data(r)), catalogue);
    await check(["vendor"], (r) => upsertStampCatalogNumber(ownerId, mine.collectionId, mine.stamp, r.vendor, "11"), catalogue);
  });

  it("a lot preset's conditions, formats, platform and group", async () => {
    const names = ["condition", "format", "issueFormat", "platform", "group"] as const;
    const recipe = (r: Rows): LotRecipe => ({
      ...RECIPE,
      conditionIds: [mine.condition, r.condition],
      // The word for a copy or a stamp with no format is a value beside the ids.
      formatIds: ["single", r.format],
      issueFormatIds: ["stamp", r.issueFormat],
      platformId: r.platform,
      listingType: "fixed",
      facebookGroupId: r.group,
    });
    let n = 0;
    await check(names, (r) => createLotBuilderPreset(ownerId, mine.collectionId, `Lot ${(n += 1)}`, recipe(r)), presets);
    const [preset] = await presets();
    const update = (r: Rows) => updateLotBuilderPreset(ownerId, mine.collectionId, preset.id, preset.name, recipe(r));
    await check(names, update, presets);
    // A row deleted since is kept as it was saved, and said where the preset is loaded (#1688).
    const gone = await leaving(mine.collectionId);
    const saved = { ...mine, condition: gone.condition, platform: gone.platform, group: gone.group };
    await update(saved);
    await prisma.platform.delete({ where: { id: gone.platform } });
    await prisma.stampCondition.delete({ where: { id: gone.condition } });
    assert.equal(await prisma.facebookGroup.count({ where: { id: gone.group } }), 0, "the group goes with its platform");
    assert.deepEqual((await update(saved)).recipe, recipe(saved));
  });

  it("a tile's shortlist, and what is ruled out of it", async () => {
    const purchase = await prisma.purchase.create({
      data: { collectionId: mine.collectionId, purchaseNo: 1, purchasedAt: new Date("2026-01-01"), currency: "PLN" },
    });
    const card = { collectionId: mine.collectionId, purchaseId: purchase.id, batchNo: 1 };
    const sheet = await prisma.scanSheet.create({
      data: {
        ...card,
        side: "front",
        storageKey: `test/${purchase.id}/front`,
        mime: "image/png",
        width: 100,
        height: 100,
        viewWidth: 100,
        viewHeight: 100,
        sizeBytes: 1,
      },
    });
    const tile = await prisma.scanTile.create({
      data: { ...card, position: 1, frontSheetId: sheet.id },
    });
    const shortlist = () =>
      Promise.all([
        prisma.scanTileCandidate.findMany({ where: { tileId: tile.id } }),
        prisma.scanTileRuledOut.findMany({ where: { tileId: tile.id } }),
      ]);
    await check(["stamp"], (r) => addTileCandidate(ownerId, mine.collectionId, [tile.id], r.stamp), shortlist);
    await check(["stamp"], (r) => removeTileCandidate(ownerId, mine.collectionId, [tile.id], r.stamp), shortlist);
    const [listed, ruledOut] = await shortlist();
    assert.deepEqual([listed.length, ruledOut.map((row) => row.stampId)], [0, [mine.stamp]]);
  });
});
