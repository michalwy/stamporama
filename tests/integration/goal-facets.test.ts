import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createCollectingGoal, setCollectingGoalPaused } from "../../src/lib/collecting-goals";
import { listStampYearFacets } from "../../src/lib/shell/stamp-reads";
import { listIssueYearFacets } from "../../src/lib/shell/issue-reads";
import { createItem } from "../../src/lib/holdings/copies";
import { listItemYearFacets } from "../../src/lib/holdings/copy-list";

// The year facets' goal figures (#3169): of each year's rows, how many lie inside a speaking goal's
// scope — the same rule as `stampInScope` (lines over area subtrees, the list's year semantics, an
// *except* line wins), on the Stamps, Issues and Copies lists. Absent while no goal speaks.

const ts = Date.now();

describe("year facets count the rows inside the collecting goals (#3169)", () => {
  let userId: string;
  let collectionId: string;
  let goalId: string;

  before(async () => {
    userId = `test-user-goal-facets-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Test User goal facets",
        email: `test-goal-facets-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-goal-facets-${ts}`, name: "Goal facets", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const area = async (name: string, parentId?: string) =>
      (await prisma.collectionArea.create({ data: { collectionId, name, parentId } })).id;
    const europe = await area("Europe");
    const poland = await area("Poland", europe);
    const officials = await area("Officials", poland);
    const germany = await area("Germany", europe);
    const condition = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;

    const stamp = async (areaId: string, issuedYear: number | null) => {
      const id = (
        await prisma.stamp.create({
          data: {
            collectionId,
            name: `${areaId}-${issuedYear}`,
            issuedYear,
            stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
          },
        })
      ).id;
      await createItem(userId, collectionId, { stampId: id, conditionId: condition, inCollection: true });
      return id;
    };
    // 1925: Poland (in), Officials (excepted), Germany (outside). 1950: Poland, past the span.
    // No year: Poland — outside a line that names years.
    await stamp(poland, 1925);
    await stamp(officials, 1925);
    await stamp(germany, 1925);
    await stamp(poland, 1950);
    await stamp(poland, null);

    let issueNo = 7100;
    const issue = (areaId: string, year: number | null) =>
      prisma.issue.create({ data: { collectionId, issueNo: issueNo++, collectionAreaId: areaId, name: "I", year } });
    await issue(poland, 1925);
    await issue(officials, 1925);
    await issue(germany, 1925);
    await issue(poland, 1950);

    goalId = await createCollectingGoal(userId, collectionId, {
      name: "Interwar Poland",
      presetId: null,
      checklistKinds: ["standard"],
      lines: [
        { areaId: poland, yearFrom: 1918, yearTo: 1939, except: false, checklistKinds: null },
        { areaId: officials, yearFrom: null, yearTo: null, except: true, checklistKinds: null },
      ],
      ladder: [],
    });
  });

  after(async () => {
    await prisma.item.deleteMany({ where: { collectionId } });
    await prisma.issue.deleteMany({ where: { collectionId } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.collection.delete({ where: { id: collectionId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  const byYear = (facets: { year: number | null; count: number; goalCount?: number }[]) =>
    Object.fromEntries(facets.map((f) => [String(f.year), [f.count, f.goalCount]]));

  const EXPECTED = { "1925": [3, 1], "1950": [1, 0], null: [1, 0] };

  it("counts the stamps of each year inside the goal", async () => {
    assert.deepEqual(byYear(await listStampYearFacets(userId, collectionId, {})), EXPECTED);
  });

  it("counts the copies by their stamp", async () => {
    assert.deepEqual(byYear(await listItemYearFacets(userId, collectionId, {})), EXPECTED);
  });

  it("counts the issues by their own area and year", async () => {
    assert.deepEqual(byYear(await listIssueYearFacets(userId, collectionId, {})), {
      "1925": [3, 1],
      "1950": [1, 0],
    });
  });

  it("carries no goal figure while no goal speaks — a paused goal says nothing", async () => {
    await setCollectingGoalPaused(userId, collectionId, goalId, true);
    try {
      for (const facet of await listStampYearFacets(userId, collectionId, {}))
        assert.equal(facet.goalCount, undefined);
      for (const facet of await listItemYearFacets(userId, collectionId, {}))
        assert.equal(facet.goalCount, undefined);
      for (const facet of await listIssueYearFacets(userId, collectionId, {}))
        assert.equal(facet.goalCount, undefined);
    } finally {
      await setCollectingGoalPaused(userId, collectionId, goalId, false);
    }
  });
});
