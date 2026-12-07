import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { POST } from "../../src/app/api/v1/[...path]/route";
import { addStampToIssue, addVariantRangeToStamp } from "../../src/lib/issues";

// #2877 — *Parent is also the main type*, set while adding a variant (the owner, 2026-12-08) rather
// than by reopening the parent afterwards: the single add under a parent, the variant range and
// `add_stamp_variants` each set the umbrella option of #2873 in the same write. Left out, the option
// is untouched; yes keeps the parent's own prices without asking, since they are the main type's;
// yes where nothing makes the parent an umbrella is refused with nothing written.

const ts = Date.now();
let nextIssueNo = 28771;

let userId: string;
let collectionId: string;
let areaId: string;
let vendorId: string;
let conditionId: string;
let editionId: string;
let variantSubtypeId: string;
let errorSubtypeId: string;
let token: string;

async function newIssue() {
  return prisma.issue.create({
    data: { collectionId, issueNo: nextIssueNo++, collectionAreaId: areaId, name: `Issue ${nextIssueNo}`, year: 1960 },
  });
}

async function addStamp(
  issueId: string,
  number: string,
  opts: Partial<Parameters<typeof addStampToIssue>[3]> = {}
): Promise<string> {
  const { stampId } = await addStampToIssue(userId, collectionId, issueId, {
    catalogNumbers: [{ catalogVendorId: vendorId, number }],
    checklistIds: [],
    ...opts,
  });
  return stampId;
}

async function option(stampId: string): Promise<boolean> {
  return (await prisma.stamp.findUniqueOrThrow({ where: { id: stampId }, select: { canBeMainType: true } }))
    .canBeMainType;
}

async function priceCount(stampId: string): Promise<number> {
  return prisma.stampCatalogPrice.count({ where: { stampId } });
}

async function price(stampId: string, amount: string) {
  await prisma.stampCatalogPrice.create({
    data: { stampId, catalogEditionId: editionId, conditionId, price: amount, currency: "PLN" },
  });
}

async function apiPost(path: string, body: unknown) {
  const request = new NextRequest(`http://localhost/api/v1${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const response = await POST(request, { params: Promise.resolve({ path: path.split("/").filter(Boolean) }) });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

before(async () => {
  userId = `test-user-parentmain-${ts}`;
  await prisma.user.create({
    data: {
      id: userId,
      name: `Test User parentmain-${ts}`,
      email: `test-parentmain-${ts}@example.com`,
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
  collectionId = (
    await prisma.collection.create({
      data: { slug: `col-parentmain-${ts}`, name: "Parent main type", baseCurrency: "PLN", ownerId: userId },
    })
  ).id;
  vendorId = (await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } })).id;
  const book = await prisma.catalogName.create({ data: { vendorId, name: "Fischer", currency: "PLN" } });
  editionId = (await prisma.catalogEdition.create({ data: { catalogNameId: book.id, year: 2024 } })).id;
  areaId = (
    await prisma.collectionArea.create({
      data: {
        collectionId,
        name: "Poland",
        primaryCatalogNameId: book.id,
        primaryCatalogVendorId: vendorId,
        collectionAreaVendors: { create: [{ catalogVendorId: vendorId, areaPrefix: null }] },
      },
    })
  ).id;
  await prisma.collectionAreaCatalog.create({ data: { collectionAreaId: areaId, catalogNameId: book.id } });
  conditionId = (
    await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
  ).id;
  variantSubtypeId = (
    await prisma.stampSubtype.create({
      data: { collectionId, name: "Perforation", actsAsVariant: true, isDefault: true, sortOrder: 0 },
    })
  ).id;
  errorSubtypeId = (
    await prisma.stampSubtype.create({
      data: { collectionId, name: "Error", actsAsVariant: false, isDefault: false, sortOrder: 1 },
    })
  ).id;
  token = (
    await createAssistantToken(userId, collectionId, { label: "parent main type", scope: "read_write", kind: "agent" })
  ).token;
});

after(async () => {
  await prisma.assistantToken.deleteMany({ where: { collectionId } });
  await prisma.collection.deleteMany({ where: { ownerId: userId } });
  await prisma.user.delete({ where: { id: userId } });
});

describe("Parent is also the main type, when adding a single variant (#2877)", () => {
  it("sets the parent's option with its first variant", async () => {
    const issue = await newIssue();
    const main = await addStamp(issue.id, "768");
    await addStamp(issue.id, "768a", { parentStampId: main, parentCanBeMainType: true });
    assert.equal(await option(main), true);
  });

  it("leaves the option alone when the box was not sent", async () => {
    const issue = await newIssue();
    const main = await addStamp(issue.id, "770");
    await addStamp(issue.id, "770a", { parentStampId: main, parentCanBeMainType: true });
    await addStamp(issue.id, "770b", { parentStampId: main });
    assert.equal(await option(main), true);
  });

  it("turns the option off when the box is cleared on a parent that had it", async () => {
    const issue = await newIssue();
    const main = await addStamp(issue.id, "771");
    await addStamp(issue.id, "771a", { parentStampId: main, parentCanBeMainType: true });
    await addStamp(issue.id, "771b", { parentStampId: main, parentCanBeMainType: false });
    assert.equal(await option(main), false);
  });

  it("keeps the parent's own prices without asking when it is the main type", async () => {
    const issue = await newIssue();
    const main = await addStamp(issue.id, "772");
    await price(main, "30.00");
    // `ask` would refuse the write with the #1573 question; yes answers it: the prices are the main type's.
    await addStamp(issue.id, "772a", { parentStampId: main, parentCanBeMainType: true, umbrellaPrices: "ask" });
    assert.equal(await option(main), true);
    assert.equal(await priceCount(main), 1);
  });

  it("refuses yes when the new stamp is not a variant and the parent is no umbrella, writing nothing", async () => {
    const issue = await newIssue();
    const main = await addStamp(issue.id, "773");
    await assert.rejects(
      addStamp(issue.id, "773 error", { parentStampId: main, subtypeId: errorSubtypeId, parentCanBeMainType: true }),
      /Only a stamp with variants/
    );
    assert.equal(await prisma.stamp.count({ where: { parentId: main } }), 0);
    assert.equal(await option(main), false);
    // No on a stamp that stays no umbrella has nothing to turn off.
    await addStamp(issue.id, "773 error", { parentStampId: main, subtypeId: errorSubtypeId, parentCanBeMainType: false });
    assert.equal(await option(main), false);
  });
});

describe("Parent is also the main type, with a variant range (#2877)", () => {
  it("sets the base stamp's option with the run and keeps its prices", async () => {
    const issue = await newIssue();
    const main = await addStamp(issue.id, "780");
    await price(main, "12.00");
    await addVariantRangeToStamp(userId, collectionId, issue.id, main, {
      catalogVendorId: vendorId,
      numbers: ["780a", "780b"],
      umbrellaPrices: "ask",
      parentCanBeMainType: true,
    });
    assert.equal(await option(main), true);
    assert.equal(await priceCount(main), 1);
  });

  it("leaves the option alone when not said", async () => {
    const issue = await newIssue();
    const main = await addStamp(issue.id, "781");
    await addVariantRangeToStamp(userId, collectionId, issue.id, main, { catalogVendorId: vendorId, numbers: ["781a"] });
    assert.equal(await option(main), false);
  });
});

describe("add_stamp_variants with base_can_be_main_type (#2877)", () => {
  it("sets the base stamp's option, and reports no own prices to clear", async () => {
    const issue = await newIssue();
    const main = await addStamp(issue.id, "790");
    await price(main, "20.00");
    const answer = await apiPost(`/stamps/${main}/variants`, { numbers: "a", base_can_be_main_type: true });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(answer.body.ownPricesKept, null);
    assert.equal(await option(main), true);
    assert.equal(await priceCount(main), 1);
  });

  it("leaves the option alone without the parameter", async () => {
    const issue = await newIssue();
    const main = await addStamp(issue.id, "791");
    const answer = await apiPost(`/stamps/${main}/variants`, { numbers: "a" });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(await option(main), false);
  });

  it("refuses yes for a run of non-variants under a stamp with no variants, adding nothing", async () => {
    const issue = await newIssue();
    const main = await addStamp(issue.id, "792");
    const answer = await apiPost(`/stamps/${main}/variants`, {
      numbers: "a",
      subtype: "Error",
      base_can_be_main_type: true,
    });
    assert.equal(answer.status, 400, JSON.stringify(answer.body));
    assert.equal(await prisma.stamp.count({ where: { parentId: main } }), 0);
    assert.equal(await option(main), false);
  });

  it("accepts yes for non-variants under a stamp that is an umbrella already", async () => {
    const issue = await newIssue();
    const main = await addStamp(issue.id, "793");
    await addStamp(issue.id, "793a", { parentStampId: main, subtypeId: variantSubtypeId });
    const answer = await apiPost(`/stamps/${main}/variants`, {
      numbers: "x",
      subtype: "Error",
      base_can_be_main_type: true,
    });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(await option(main), true);
  });
});
