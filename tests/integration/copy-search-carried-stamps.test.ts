import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { countItems, listItemsPaginated } from "../../src/lib/holdings/copy-list";
import { setItemStamps } from "../../src/lib/item-stamps";
import type { CopySearchField } from "../../src/lib/copy-search-fields";

// #3364: the Copies list's search asks its question of the copy's **leading** stamp through
// `Item.stampId`, and of every **other** stamp the copy carries through the entries past the first —
// no longer of every entry of every copy, which is what made it slow. So what has to hold is that
// the two halves together still read every stamp on a piece, through every field the box searches:
//
//   - **a carrier** of two stamps whose second shares nothing with its first — no word of its name,
//     its translation, its issue or its number — so a search for the second finds the carrier through
//     the carried half alone;
//   - **an ordinary copy** of the carrier's leading stamp, which a search for the second stamp must
//     not find;
//   - **a copy with no entry at all**, as an older build could leave one, which only the leading half
//     can reach.

const ts = Date.now();

describe("the Copies search over the stamps a copy carries (#3364)", () => {
  let userId: string;
  let collectionId: string;
  let vendorId: string;
  let carrierId: string;
  let plainId: string;
  let bareId: string;

  before(async () => {
    userId = (
      await prisma.user.create({
        data: {
          id: `test-user-carriedsearch-${ts}`,
          name: "Carried search",
          email: `test-carriedsearch-${ts}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      })
    ).id;
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-carriedsearch-${ts}`, name: "C", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
      })
    ).id;
    const areaId = (await prisma.collectionArea.create({ data: { collectionId, name: "Poland" } })).id;
    vendorId = (
      await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })
    ).id;
    const leadIssue = await prisma.issue.create({
      data: { collectionId, collectionAreaId: areaId, issueNo: 1, name: "Astronomers" },
    });
    const carriedIssue = await prisma.issue.create({
      data: {
        collectionId,
        collectionAreaId: areaId,
        issueNo: 2,
        name: "Żółte kwiaty",
        translations: { create: [{ language: "en", name: "Marigold meadow" }] },
      },
    });

    const lead = (
      await prisma.stamp.create({
        data: {
          collectionId,
          name: "Kopernik",
          issueMemberships: { create: [{ issueId: leadIssue.id }] },
          catalogNumbers: { create: [{ catalogVendorId: vendorId, number: "100" }] },
        },
      })
    ).id;
    const second = (
      await prisma.stamp.create({
        data: {
          collectionId,
          name: "Port w Łodzi",
          translations: { create: [{ language: "de", name: "Hafenansicht" }] },
          issueMemberships: { create: [{ issueId: carriedIssue.id }] },
          catalogNumbers: { create: [{ catalogVendorId: vendorId, number: "777" }] },
        },
      })
    ).id;
    const alone = (
      await prisma.stamp.create({
        data: {
          collectionId,
          name: "Moniuszko",
          catalogNumbers: { create: [{ catalogVendorId: vendorId, number: "555" }] },
        },
      })
    ).id;

    carrierId = (await createItem(userId, collectionId, { stampId: lead, conditionId })).id;
    await setItemStamps(userId, collectionId, carrierId, [{ stampId: lead }, { stampId: second }]);
    plainId = (await createItem(userId, collectionId, { stampId: lead, conditionId })).id;
    bareId = (await createItem(userId, collectionId, { stampId: alone, conditionId })).id;
    // A copy whose stamps were never written down: it keeps its pointer and nothing else.
    await prisma.itemStamp.deleteMany({ where: { itemId: bareId } });
  });

  after(async () => {
    await prisma.item.deleteMany({ where: { collectionId } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.issue.deleteMany({ where: { collectionId } });
    await prisma.catalogVendor.deleteMany({ where: { collectionId } });
    await prisma.collectionArea.deleteMany({ where: { collectionId } });
    await prisma.stampCondition.deleteMany({ where: { collectionId } });
    await prisma.collection.delete({ where: { id: collectionId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  const found = async (
    search: string,
    extra: {
      searchFields?: CopySearchField[];
      searchExact?: boolean;
      catalogNumber?: string;
      catalogVendorId?: string;
    } = {}
  ) =>
    (await listItemsPaginated(userId, collectionId, { search, ...extra })).items.map((i) => i.id).sort();

  it("finds a carrier by a stamp past its leading one, through every field", async () => {
    const carrier = [carrierId];
    assert.deepEqual(await found("port"), carrier, "the stamp's name");
    assert.deepEqual(await found("lodzi"), carrier, "the stamp's name, folded");
    assert.deepEqual(await found("hafenansicht"), carrier, "the stamp's translated name");
    assert.deepEqual(await found("kwiaty"), carrier, "the issue's name");
    assert.deepEqual(await found("zolte"), carrier, "the issue's name, folded");
    assert.deepEqual(await found("marigold"), carrier, "the issue's translated name");
    assert.deepEqual(await found("777"), carrier, "the catalogue number");
    assert.deepEqual(
      await found("Mi 777", { catalogVendorId: vendorId, catalogNumber: "777" }),
      carrier,
      "the catalogue number typed with its prefix"
    );
  });

  it("narrows a carried stamp to the ticked fields as it narrows the leading one", async () => {
    assert.deepEqual(await found("777", { searchFields: ["catalogNumber"] }), [carrierId]);
    assert.deepEqual(await found("777", { searchFields: ["stampName", "issueName", "locationRef"] }), []);
    assert.deepEqual(await found("lodzi", { searchFields: ["stampName"] }), [carrierId]);
    assert.deepEqual(await found("lodzi", { searchFields: ["issueName", "catalogNumber"] }), []);
    assert.deepEqual(await found("zolte", { searchFields: ["issueName"] }), [carrierId]);
    assert.deepEqual(await found("zolte", { searchFields: ["stampName", "catalogNumber"] }), []);
  });

  it("matches a carried stamp as a whole value when the text was in quotes", async () => {
    assert.deepEqual(await found("777", { searchExact: true }), [carrierId]);
    assert.deepEqual(await found("77", { searchExact: true }), []);
    assert.deepEqual(await found("port w lodzi", { searchExact: true }), [carrierId]);
    assert.deepEqual(await found("port", { searchExact: true }), []);
  });

  it("finds the carrier and the ordinary copy alike by the leading stamp", async () => {
    const both = [carrierId, plainId].sort();
    assert.deepEqual(await found("kopernik"), both);
    assert.deepEqual(await found("astronom"), both);
    assert.deepEqual(await found("100", { searchFields: ["catalogNumber"] }), both);
  });

  it("finds a copy with no entry at all by its leading stamp", async () => {
    assert.deepEqual(await found("moniuszko"), [bareId]);
    assert.deepEqual(await found("555", { searchFields: ["catalogNumber"] }), [bareId]);
  });

  it("counts the copies it lists", async () => {
    assert.equal(await countItems(userId, collectionId, { search: "lodzi" }), 1);
    assert.equal(await countItems(userId, collectionId, { search: "kopernik" }), 2);
    assert.equal(await countItems(userId, collectionId, { search: "moniuszko" }), 1);
  });

  // The carried half and the issue-name clause are answered one row at a time whenever the planner
  // chooses to; without an index leading with the stamp each of those rows read all of
  // `issue_member`. Nothing else in the suite would notice the index gone — only the collector would.
  it("reads the issues of a stamp through an index", async () => {
    const indexes = await prisma.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'issue_member'`;
    assert.ok(
      indexes.some((i) => /\("stampId"/.test(i.indexdef)),
      `no index on issue_member leads with "stampId": ${indexes.map((i) => i.indexdef).join("; ")}`
    );
  });
});
