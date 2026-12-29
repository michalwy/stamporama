import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import { readSeriesMembers } from "../../src/lib/checklist-series-members";
import { CHECKLIST_KINDS } from "../../src/lib/checklist-kind";
import { CHECKLIST_STAMP_ORDER } from "../../src/lib/checklists";
import { collectionDb } from "../../src/lib/db-handles";
import { COUNTING_CHECKLIST_MEMBER } from "../../src/lib/issue-format-series";

// The members of very many checklists in one read (#3760): written by hand, so held here to the
// condition and the order every other reader of a series spreads.

const ts = Date.now();

describe("the members of many checklists in one read (#3760)", () => {
  let userId: string;
  let collectionId: string;
  let otherCollectionId: string;
  const areas: Record<string, string> = {};
  const issues: Record<string, string> = {};
  const stamps: Record<string, string> = {};
  const lists: Record<string, string> = {};

  before(async () => {
    userId = `test-user-series-members-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Test User series members",
        email: `test-series-members-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const collection = async (name: string) =>
      (
        await prisma.collection.create({
          data: { slug: `col-${name}-${ts}`, name, baseCurrency: "EUR", ownerId: userId },
        })
      ).id;
    collectionId = await collection("series-members");
    otherCollectionId = await collection("series-members-other");

    const area = async (name: string, inCollection = collectionId) => {
      areas[name] = (await prisma.collectionArea.create({ data: { collectionId: inCollection, name } })).id;
    };
    await area("north");
    await area("south");
    await area("foreign", otherCollectionId);
    const format = async (name: string, sortOrder: number, countsTowardsSeries: boolean) =>
      (
        await prisma.stampIssueFormat.create({
          data: { collectionId, name, abbreviation: name, sortOrder, countsTowardsSeries },
        })
      ).id;
    const counting = await format("Sheet", 0, true);
    const apart = await format("Cover", 1, false);

    // Past the collection's counter: these rows bypass `allocateEntityNumber` (#432).
    let issueNo = 9661;
    const issue = async (name: string, area: string, inCollection = collectionId) => {
      issues[name] = (
        await prisma.issue.create({
          data: { collectionId: inCollection, issueNo: issueNo++, name, collectionAreaId: areas[area]! },
        })
      ).id;
    };
    await issue("first", "north");
    await issue("second", "south");
    await issue("foreign", "foreign", otherCollectionId);

    const stamp = async (name: string, area: string | null, issueFormatId: string | null, inCollection = collectionId) => {
      stamps[name] = (
        await prisma.stamp.create({
          data: {
            collectionId: inCollection,
            name,
            issueFormatId,
            ...(area && { stampAreaLinks: { create: [{ collectionAreaId: areas[area]!, isPrimary: true }] } }),
          },
        })
      ).id;
    };
    await stamp("a", "north", null);
    await stamp("b", "north", counting);
    await stamp("c", "south", null);
    await stamp("cover", "north", apart);
    await stamp("nowhere", null, null);
    await stamp("foreign", null, null, otherCollectionId);

    const list = async (name: string, kind: string, issueName: string, members: string[], inCollection = collectionId) => {
      lists[name] = (
        await prisma.checklist.create({
          data: {
            collectionId: inCollection,
            issueId: issues[issueName]!,
            name,
            kind,
            stamps: { create: members.map((m, sortOrder) => ({ stampId: stamps[m]!, sortOrder })) },
          },
        })
      ).id;
    };
    await list("basic", "standard", "first", ["c", "cover", "a", "b"]);
    await list("special", "specialised", "first", ["b", "a"]);
    await list("later", "standard", "second", ["nowhere", "c"]);
    await list("coversOnly", "standard", "second", ["cover"]);
    await list("foreign", "standard", "foreign", ["foreign"], otherCollectionId);
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { id: { in: [collectionId, otherCollectionId] } } });
    await prisma.user.delete({ where: { id: userId } });
  });

  const read = async (asked: Parameters<typeof readSeriesMembers>[2]) => {
    const rows = await collectionDb(collectionId).$transaction((tx) => readSeriesMembers(tx, collectionId, asked));
    const nameOf = (of: Record<string, string>, id: string) => Object.keys(of).find((name) => of[name] === id);
    return Object.fromEntries(
      rows.map((r) => [nameOf(lists, r.checklistId), [r.kind, ...r.stampIds.map((id) => nameOf(stamps, id))]])
    );
  };

  it("names the counting members of each checklist, in the set's order", async () => {
    assert.deepEqual(await read({ kinds: CHECKLIST_KINDS }), {
      basic: ["standard", "c", "a", "b"],
      special: ["specialised", "b", "a"],
      later: ["standard", "nowhere", "c"],
    });
  });

  it("agrees with the condition and the order every other reader spreads", async () => {
    const expected = await prisma.checklist.findMany({
      where: { collectionId, stamps: { some: COUNTING_CHECKLIST_MEMBER } },
      orderBy: { id: "asc" },
      select: {
        id: true,
        kind: true,
        stamps: { where: COUNTING_CHECKLIST_MEMBER, orderBy: [...CHECKLIST_STAMP_ORDER], select: { stampId: true } },
      },
    });
    const rows = await collectionDb(collectionId).$transaction((tx) =>
      readSeriesMembers(tx, collectionId, { kinds: CHECKLIST_KINDS })
    );
    assert.deepEqual(
      rows,
      expected.map((c) => ({ checklistId: c.id, kind: c.kind, stampIds: c.stamps.map((s) => s.stampId) }))
    );
  });

  it("narrows by kind, issue, stamp and area", async () => {
    assert.deepEqual(await read({ kinds: ["specialised"] }), { special: ["specialised", "b", "a"] });
    assert.deepEqual(await read({ kinds: CHECKLIST_KINDS, issueIds: [issues.second!] }), {
      later: ["standard", "nowhere", "c"],
    });
    assert.deepEqual(await read({ kinds: CHECKLIST_KINDS, stampIds: [stamps.a!, stamps.cover!] }), {
      basic: ["standard", "a"],
      special: ["specialised", "a"],
    });
    assert.deepEqual(await read({ kinds: CHECKLIST_KINDS, areaIds: [areas.south!] }), {
      basic: ["standard", "c"],
      later: ["standard", "c"],
    });
    assert.deepEqual(await read({ kinds: CHECKLIST_KINDS, stampIds: [] }), {});
  });
});
