import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import {
  createTag,
  updateTag,
  deleteTag,
  getTags,
  getTagUsage,
  listTags,
  setIssueTags,
  setItemTags,
  setStampTags,
  TagNameTakenError,
} from "../../src/lib/tags";
import { getStampListItem } from "../../src/lib/shell/stamp-reads";
import { getIssueListItem, listIssueMembers } from "../../src/lib/shell/issue-reads";
import { getItemListItem } from "../../src/lib/holdings/copy-list";
import { bulkUpdateLotItems, createLot, intakeStamps } from "../../src/lib/lots";
import { createPurchase, setPurchaseStatus } from "../../src/lib/purchases";

// User-defined tags (#152): the dictionary, and tags on issues, stamps and copies (#1181).
//
// What is pinned here is everything the schema and the types cannot say on their own — that a
// duplicate name is refused rather than merged, that deleting a tag takes it off what carries it
// (the join rows cascade) rather than being blocked by it the way every other dictionary here is,
// that a set is *replaced* by a write rather than appended to, and above all that **nothing is
// inherited** down issue → stamp → variant, or from a stamp to the copies of it. That last kind is
// a rule about what the readers do *not* do, so nothing goes red if a later reader starts resolving
// upwards.
//
// The copies block below pins the one place the *replace* rule does not hold: a bulk pass **adds**
// and **removes** named tags and leaves every unnamed tag alone on each copy. That is the whole
// point of #1181 and it is invisible to the types — an accidental replace would compile, pass a
// same-tag test, and quietly strip a drawer.

const ts = Date.now();

describe("the tag dictionary (#152)", () => {
  let userId: string;
  let collectionId: string;

  before(async () => {
    userId = `test-user-tags-dict-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Tags dict",
        email: `test-tags-dict-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-tags-dict-${ts}`, name: "Tags", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("starts empty — nothing is seeded", async () => {
    assert.deepEqual(await getTags(userId, collectionId), []);
  });

  it("creates a tag with a name and a colour, and reads it back alphabetically", async () => {
    await createTag(userId, collectionId, { name: "To check", color: "amber" });
    await createTag(userId, collectionId, { name: "Birds", color: null });
    const tags = await getTags(userId, collectionId);
    assert.deepEqual(
      tags.map((t) => [t.name, t.color]),
      [
        ["Birds", null],
        ["To check", "amber"],
      ]
    );
  });

  it("refuses a second tag with an existing name", async () => {
    await assert.rejects(
      () => createTag(userId, collectionId, { name: "Birds", color: "red" }),
      TagNameTakenError
    );
    assert.equal((await getTags(userId, collectionId)).length, 2);
  });

  it("renames and recolours in one write, and refuses a rename onto a taken name", async () => {
    const birds = (await getTags(userId, collectionId)).find((t) => t.name === "Birds")!;
    await updateTag(userId, collectionId, birds.id, { name: "Fauna", color: "green" });
    const after = (await getTags(userId, collectionId)).find((t) => t.id === birds.id)!;
    assert.equal(after.name, "Fauna");
    assert.equal(after.color, "green");
    await assert.rejects(
      () => updateTag(userId, collectionId, birds.id, { name: "To check", color: null }),
      TagNameTakenError
    );
  });

  it("stores an unrecognised colour as no colour rather than as itself", async () => {
    // The vocabulary is `src/lib/tag-colors.ts` and the column is plain text; a row written before
    // a hue existed, or by hand, reads as the neutral chip rather than as a broken one.
    const row = await prisma.tag.create({
      data: { collectionId, name: "Hand-written", color: "chartreuse" },
    });
    const read = (await listTags(userId, collectionId)).find((t) => t.id === row.id)!;
    assert.equal(read.color, null);
    await prisma.tag.delete({ where: { id: row.id } });
  });

  it("refuses to read another owner's dictionary", async () => {
    await assert.rejects(() => getTags("wrong-user", collectionId), /access denied/i);
  });
});

describe("tags on issues and stamps (#152)", () => {
  let userId: string;
  let collectionId: string;
  let issueId: string;
  let otherIssueId: string;
  let parentStampId: string;
  let variantStampId: string;
  let checkId: string;
  let birdsId: string;
  let expertiseId: string;

  before(async () => {
    userId = `test-user-tags-hang-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Tags hang",
        email: `test-tags-hang-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-tags-hang-${ts}`, name: "Tags", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const vendor = await prisma.catalogVendor.create({
      data: { collectionId, name: "Michel", abbreviation: "Mi" },
    });
    const catalog = await prisma.catalogName.create({
      data: { vendorId: vendor.id, name: "Michel Polska", currency: "EUR" },
    });
    const areaId = (
      await prisma.collectionArea.create({
        data: {
          collectionId,
          name: "Poland",
          primaryCatalogNameId: catalog.id,
          collectionAreaCatalogs: { create: [{ catalogNameId: catalog.id }] },
        },
      })
    ).id;
    const variantSubtypeId = (
      await prisma.stampSubtype.create({
        data: {
          collectionId,
          name: "Colour variety",
          actsAsVariant: true,
          isDefault: true,
          sortOrder: 0,
        },
      })
    ).id;
    issueId = (
      await prisma.issue.create({
        data: { collectionId, issueNo: 9152, collectionAreaId: areaId, name: "Numerals", year: 1919 },
      })
    ).id;
    otherIssueId = (
      await prisma.issue.create({
        data: { collectionId, issueNo: 9153, collectionAreaId: areaId, name: "Others", year: 1920 },
      })
    ).id;

    const stamp = async (number: string, parentId?: string): Promise<string> =>
      (
        await prisma.stamp.create({
          data: {
            collectionId,
            name: number,
            parentId,
            subtypeId: parentId ? variantSubtypeId : undefined,
            catalogNumbers: { create: [{ catalogVendorId: vendor.id, number }] },
            stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
          },
        })
      ).id;
    parentStampId = await stamp("100");
    variantStampId = await stamp("100a", parentStampId);
    await prisma.issueMember.createMany({
      data: [parentStampId, variantStampId].map((stampId, i) => ({ issueId, stampId, sortOrder: i })),
    });

    await createTag(userId, collectionId, { name: "To check", color: "amber" });
    await createTag(userId, collectionId, { name: "Birds", color: "green" });
    await createTag(userId, collectionId, { name: "For expertising", color: "red" });
    const tags = await listTags(userId, collectionId);
    checkId = tags.find((t) => t.name === "To check")!.id;
    birdsId = tags.find((t) => t.name === "Birds")!.id;
    expertiseId = tags.find((t) => t.name === "For expertising")!.id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("puts tags on an issue and reads them back on its row, alphabetically", async () => {
    await setIssueTags(userId, collectionId, issueId, [checkId, birdsId]);
    const issue = await getIssueListItem(userId, collectionId, issueId);
    assert.deepEqual(issue!.tags.map((t) => t.name), ["Birds", "To check"]);
    assert.equal(issue!.tags.find((t) => t.name === "Birds")!.color, "green");
  });

  it("replaces the set rather than appending to it", async () => {
    await setIssueTags(userId, collectionId, issueId, [expertiseId]);
    const issue = await getIssueListItem(userId, collectionId, issueId);
    assert.deepEqual(issue!.tags.map((t) => t.name), ["For expertising"]);
    await setIssueTags(userId, collectionId, issueId, []);
    assert.deepEqual((await getIssueListItem(userId, collectionId, issueId))!.tags, []);
  });

  it("puts tags on a stamp and reads them back on its row and in its issue's tree", async () => {
    await setStampTags(userId, collectionId, parentStampId, [birdsId]);
    const stamp = await getStampListItem(userId, collectionId, parentStampId);
    assert.deepEqual(stamp.tags.map((t) => t.name), ["Birds"]);
    const members = await listIssueMembers(userId, collectionId, issueId);
    const node = members.find((m) => m.stampId === parentStampId)!;
    assert.deepEqual(node.tags.map((t) => t.name), ["Birds"]);
  });

  it("inherits nothing: an issue's tag is not on its stamps, a parent's is not on its variants", async () => {
    await setIssueTags(userId, collectionId, issueId, [checkId]);
    await setStampTags(userId, collectionId, parentStampId, [birdsId]);
    await setStampTags(userId, collectionId, variantStampId, []);

    // The issue's tag reaches neither of its stamps.
    assert.deepEqual((await getStampListItem(userId, collectionId, parentStampId)).tags.map((t) => t.name), [
      "Birds",
    ]);
    assert.deepEqual((await getStampListItem(userId, collectionId, variantStampId)).tags, []);

    // And the parent's tag reaches neither the variant below it nor the issue above it.
    const members = await listIssueMembers(userId, collectionId, issueId);
    assert.deepEqual(members.find((m) => m.stampId === variantStampId)!.tags, []);
    assert.deepEqual(
      (await getIssueListItem(userId, collectionId, issueId))!.tags.map((t) => t.name),
      ["To check"]
    );

    // Nor the other way: a tag on a variant is not on its parent.
    await setStampTags(userId, collectionId, variantStampId, [expertiseId]);
    assert.deepEqual((await getStampListItem(userId, collectionId, parentStampId)).tags.map((t) => t.name), [
      "Birds",
    ]);
  });

  it("drops an id that is not this collection's tag rather than storing it", async () => {
    const strangerId = `${checkId}-not-a-tag`;
    await setStampTags(userId, collectionId, parentStampId, [birdsId, strangerId]);
    assert.deepEqual((await getStampListItem(userId, collectionId, parentStampId)).tags.map((t) => t.name), [
      "Birds",
    ]);
  });

  it("counts what a tag is on, and deleting it takes it off everything", async () => {
    await setIssueTags(userId, collectionId, issueId, [checkId]);
    await setIssueTags(userId, collectionId, otherIssueId, [checkId]);
    await setStampTags(userId, collectionId, parentStampId, [checkId, birdsId]);
    await setStampTags(userId, collectionId, variantStampId, [checkId]);

    assert.deepEqual(await getTagUsage(userId, collectionId, checkId), {
      issueCount: 2,
      stampCount: 2,
      copyCount: 0,
      lotCount: 0,
    });
    const listed = (await getTags(userId, collectionId)).find((t) => t.id === checkId)!;
    assert.equal(listed.issueCount, 2);
    assert.equal(listed.stampCount, 2);

    // Deleting is never refused — unlike every other dictionary here, whose FKs are `Restrict`.
    await deleteTag(userId, collectionId, checkId);
    assert.equal((await getTags(userId, collectionId)).find((t) => t.id === checkId), undefined);
    assert.equal(await prisma.issueTag.count({ where: { tagId: checkId } }), 0);
    assert.equal(await prisma.stampTag.count({ where: { tagId: checkId } }), 0);

    // What else those things carried is untouched.
    assert.deepEqual((await getStampListItem(userId, collectionId, parentStampId)).tags.map((t) => t.name), [
      "Birds",
    ]);
    assert.deepEqual((await getIssueListItem(userId, collectionId, issueId))!.tags, []);
  });

  it("refuses to write another owner's issue or stamp", async () => {
    await assert.rejects(() => setIssueTags("wrong-user", collectionId, issueId, [birdsId]), /access denied/i);
    await assert.rejects(
      () => setStampTags("wrong-user", collectionId, parentStampId, [birdsId]),
      /access denied/i
    );
  });
});

describe("tags on copies (#1181)", () => {
  let userId: string;
  let collectionId: string;
  let conditionId: string;
  let stampId: string;
  let otherStampId: string;
  let checkId: string;
  let swapId: string;
  let expertiseId: string;
  /** A tag in another of this owner's collections, for the scoping check. */
  let foreignTagId: string;

  /** `count` copies of `stampId`, delivered into an arrived lot of their own. */
  async function addCopies(count: number, stamp = stampId): Promise<string[]> {
    const purchase = await createPurchase(userId, collectionId, {
      currency: "EUR",
      purchasedAt: "2026-01-01",
    });
    await setPurchaseStatus(userId, collectionId, purchase.id, "arrived");
    const lotId = await createLot(userId, collectionId, purchase.id, 10);
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const [copy] = await intakeStamps(userId, collectionId, { lotId }, { stampId: stamp, conditionId });
      ids.push(copy.itemId);
    }
    return ids;
  }

  async function tagNamesOn(itemId: string): Promise<string[]> {
    return (await getItemListItem(userId, collectionId, itemId)).tags.map((t) => t.name);
  }

  before(async () => {
    userId = `test-user-tags-copies-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Tags copies",
        email: `test-tags-copies-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-tags-copies-${ts}`, name: "Tags", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
      })
    ).id;
    stampId = (await prisma.stamp.create({ data: { collectionId, name: "Numeral 5f" } })).id;
    otherStampId = (await prisma.stamp.create({ data: { collectionId, name: "Numeral 10f" } })).id;

    await createTag(userId, collectionId, { name: "To check", color: "amber" });
    await createTag(userId, collectionId, { name: "Swap box", color: "green" });
    await createTag(userId, collectionId, { name: "For expertising", color: "red" });
    const tags = await listTags(userId, collectionId);
    checkId = tags.find((t) => t.name === "To check")!.id;
    swapId = tags.find((t) => t.name === "Swap box")!.id;
    expertiseId = tags.find((t) => t.name === "For expertising")!.id;

    const otherCol = await prisma.collection.create({
      data: {
        slug: `col-tags-copies-other-${ts}`,
        name: "Other",
        baseCurrency: "EUR",
        ownerId: userId,
      },
    });
    foreignTagId = (
      await prisma.tag.create({ data: { collectionId: otherCol.id, name: "Elsewhere" } })
    ).id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("puts tags on one copy, and replaces the set on the next write", async () => {
    const [itemId] = await addCopies(1);
    await setItemTags(userId, collectionId, itemId, [checkId, swapId]);
    // Alphabetical, the dictionary's own order — so the chips on the row and in Settings agree.
    assert.deepEqual(await tagNamesOn(itemId), ["Swap box", "To check"]);

    await setItemTags(userId, collectionId, itemId, [expertiseId]);
    assert.deepEqual(await tagNamesOn(itemId), ["For expertising"]);
    await setItemTags(userId, collectionId, itemId, []);
    assert.deepEqual(await tagNamesOn(itemId), []);
  });

  it("inherits nothing from the stamp a copy is linked to, in either direction", async () => {
    const [itemId] = await addCopies(1);
    await setStampTags(userId, collectionId, stampId, [checkId]);
    await setItemTags(userId, collectionId, itemId, [swapId]);

    assert.deepEqual(await tagNamesOn(itemId), ["Swap box"]);
    assert.deepEqual(
      (await getStampListItem(userId, collectionId, stampId)).tags.map((t) => t.name),
      ["To check"]
    );
    await setStampTags(userId, collectionId, stampId, []);
  });

  it("adds a tag across a selection without disturbing what each copy already carries", async () => {
    const ids = await addCopies(3);
    // A mixed starting point: one copy already carries the tag being added, another carries one
    // the pass never names. A replace would flatten both.
    await setItemTags(userId, collectionId, ids[0]!, [checkId]);
    await setItemTags(userId, collectionId, ids[1]!, [expertiseId]);

    await bulkUpdateLotItems(userId, collectionId, ids, { addTagIds: [checkId] });

    assert.deepEqual(await tagNamesOn(ids[0]!), ["To check"]);
    assert.deepEqual(await tagNamesOn(ids[1]!), ["For expertising", "To check"]);
    assert.deepEqual(await tagNamesOn(ids[2]!), ["To check"]);
  });

  it("removes a named tag and leaves every unnamed one where it is", async () => {
    const ids = await addCopies(2);
    await setItemTags(userId, collectionId, ids[0]!, [checkId, expertiseId]);
    await setItemTags(userId, collectionId, ids[1]!, [expertiseId]);

    await bulkUpdateLotItems(userId, collectionId, ids, { removeTagIds: [checkId] });

    assert.deepEqual(await tagNamesOn(ids[0]!), ["For expertising"]);
    // A copy that was not carrying it is left alone rather than failing the pass.
    assert.deepEqual(await tagNamesOn(ids[1]!), ["For expertising"]);
  });

  it("adds and removes in one pass, and reaches exactly the copies named", async () => {
    const ids = await addCopies(3);
    await setItemTags(userId, collectionId, ids[0]!, [checkId]);
    await setItemTags(userId, collectionId, ids[1]!, [checkId]);
    await setItemTags(userId, collectionId, ids[2]!, [checkId]);

    // The third copy stands in for everything the collector could not see: it is not in the
    // selection, so the pass must not reach it.
    await bulkUpdateLotItems(userId, collectionId, [ids[0]!, ids[1]!], {
      addTagIds: [swapId],
      removeTagIds: [checkId],
    });

    assert.deepEqual(await tagNamesOn(ids[0]!), ["Swap box"]);
    assert.deepEqual(await tagNamesOn(ids[1]!), ["Swap box"]);
    assert.deepEqual(await tagNamesOn(ids[2]!), ["To check"]);
  });

  it("is idempotent — adding a tag twice leaves one row, not two", async () => {
    const ids = await addCopies(1);
    await bulkUpdateLotItems(userId, collectionId, ids, { addTagIds: [swapId] });
    await bulkUpdateLotItems(userId, collectionId, ids, { addTagIds: [swapId] });
    assert.deepEqual(await tagNamesOn(ids[0]!), ["Swap box"]);
    assert.equal(await prisma.itemTag.count({ where: { itemId: ids[0]! } }), 1);
  });

  it("drops a tag id that is not this collection's rather than writing it", async () => {
    const ids = await addCopies(1);
    await setItemTags(userId, collectionId, ids[0]!, [swapId, foreignTagId]);
    assert.deepEqual(await tagNamesOn(ids[0]!), ["Swap box"]);

    await bulkUpdateLotItems(userId, collectionId, ids, { addTagIds: [foreignTagId] });
    assert.deepEqual(await tagNamesOn(ids[0]!), ["Swap box"]);
  });

  it("writes nothing when the pass names no tag at all", async () => {
    const ids = await addCopies(1);
    await setItemTags(userId, collectionId, ids[0]!, [checkId]);
    const result = await bulkUpdateLotItems(userId, collectionId, ids, { addTagIds: [], removeTagIds: [] });
    // No change at all is a no-op, exactly as a dialog with every section on *leave as is* is.
    assert.equal(result.count, 0);
    assert.deepEqual(await tagNamesOn(ids[0]!), ["To check"]);
  });

  it("counts copies in what a tag is on, and deleting it takes the label off them", async () => {
    const ids = await addCopies(2, otherStampId);
    const doomed = (
      await prisma.tag.create({ data: { collectionId, name: `Doomed ${ts}`, color: "blue" } })
    ).id;
    await bulkUpdateLotItems(userId, collectionId, ids, { addTagIds: [doomed] });

    assert.deepEqual(await getTagUsage(userId, collectionId, doomed), {
      issueCount: 0,
      stampCount: 0,
      copyCount: 2,
      lotCount: 0,
    });
    assert.equal((await getTags(userId, collectionId)).find((t) => t.id === doomed)!.copyCount, 2);

    // Never refused: the join rows cascade, which is what makes a delete *the* way to take a
    // label off everything carrying it.
    await deleteTag(userId, collectionId, doomed);
    assert.equal(await prisma.itemTag.count({ where: { tagId: doomed } }), 0);
    assert.equal(await prisma.item.count({ where: { id: { in: ids } } }), 2);
  });

  it("refuses to write another owner's copy", async () => {
    const [itemId] = await addCopies(1);
    await assert.rejects(() => setItemTags("wrong-user", collectionId, itemId, [checkId]), /access denied/i);
  });
});
