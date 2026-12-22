import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { createCollectingGoal, setItemKeepThisOne } from "../../src/lib/collecting-goals";
import { getGoalBoard } from "../../src/lib/collecting-goal-reads";
import { createConditionPreset } from "../../src/lib/condition-presets";
import { createItem } from "../../src/lib/holdings/copies";
import { quickSetCatalogPrices } from "../../src/lib/stamps";
import { isApiError } from "../../src/lib/agent-api/errors";
import { buildToolList } from "../../src/lib/agent-api/mcp";
import { buildOpenApiDocument } from "../../src/lib/agent-api/openapi";
import { readGoalMatches, readGoalPositions, readGoalToCertify } from "../../src/lib/agent-api/operations/goals";
import { readHoldings } from "../../src/lib/agent-api/operations/holdings";
import { readCopy, readStamp } from "../../src/lib/agent-api/operations/records";
import { readCollectionVocabulary } from "../../src/lib/agent-api/operations/vocabulary";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { GET } from "../../src/app/api/v1/[...path]/route";
import type { AgentGoalMatch, AgentGoalMatchGoal } from "../../src/lib/agent-api/goal-reads";
import type { ListResponse } from "../../src/lib/agent-api/list";

// The collecting goals through the agent API (#3132) — every read against a collection with **two
// goals**, beside a second collection whose goal must never show and a third with none at all.
//
// The rules themselves are held by `collecting-goals.test.ts` and the pure suites; what this file
// holds is that each operation reports them: the vocabulary, the status on `get_stamp`, `get_copy`
// and `list_holdings`, the paged positions by status, *To certify* and the match read, row by row
// of the intake hint's outcomes.

const ts = Date.now();

type Context = { ownerId: string; collectionId: string };

async function refusal(run: () => Promise<unknown>): Promise<{ code: string; message: string; accepted?: readonly string[] }> {
  try {
    await run();
  } catch (error) {
    assert.ok(isApiError(error), `expected an API refusal, got ${String(error)}`);
    return { code: error.code, message: error.message, accepted: error.accepted };
  }
  assert.fail("expected a refusal");
}

describe("the collecting goal reads of the agent API (#3132)", () => {
  let userId: string;
  let context: Context;
  let otherContext: Context;
  let emptyContext: Context;
  let readToken: string;

  // Dictionaries of the main collection.
  let mnh: string, mh: string, used: string, fdc: string;
  let guarantee: string, photo: string;
  let europe: string, poland: string, germany: string;
  // p1 is an umbrella with the variant p1x; p4 is later; g1 is German; the stray is on no checklist.
  let p1: string, p1x: string, p2: string, p3: string, p4: string, p5: string, p6: string, p7: string;
  let g1: string, stray: string;
  let issueA: string;
  let c1x: string, c2: string, c2b: string, c3: string, c5: string, c6: string, stock4: string, cStray: string;
  let presetId: string;
  let goalA: string, goalB: string;
  let otherGoal: string, otherStamp: string;
  let emptyStamp: string, emptyCopy: string;
  const itemNo = new Map<string, number>();

  before(async () => {
    userId = `test-user-agent-goals-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Agent Goals",
        email: `test-agent-goals-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const collection = async (suffix: string) =>
      (
        await prisma.collection.create({
          data: { slug: `agent-goals-${suffix}-${ts}`, name: `Agent goals ${suffix}`, baseCurrency: "PLN", ownerId: userId },
        })
      ).id;
    const collectionId = await collection("main");
    const otherId = await collection("other");
    const emptyId = await collection("empty");
    context = { ownerId: userId, collectionId };
    otherContext = { ownerId: userId, collectionId: otherId };
    emptyContext = { ownerId: userId, collectionId: emptyId };

    const condition = async (inCollection: string, name: string, abbreviation: string, sortOrder: number, only = false) =>
      (
        await prisma.stampCondition.create({
          data: { collectionId: inCollection, name, abbreviation, sortOrder, priceOnly: only },
        })
      ).id;
    mnh = await condition(collectionId, "Mint never hinged", "MNH", 0);
    mh = await condition(collectionId, "Mint hinged", "MH", 1);
    used = await condition(collectionId, "Used", "U", 2);
    fdc = await condition(collectionId, "First day cover", "FDC", 3);
    await condition(collectionId, "Price column", "PC", 4, true);
    const status = async (name: string, abbreviation: string, sortOrder: number) =>
      (await prisma.certificateStatus.create({ data: { collectionId, name, abbreviation, sortOrder } })).id;
    guarantee = await status("Guarantee", "Gw", 0);
    photo = await status("Photo certificate", "Fot", 1);
    await prisma.stampFormat.create({ data: { collectionId, name: "Block of four", abbreviation: "Blk4", sortOrder: 0 } });
    const area = async (inCollection: string, name: string, parentId?: string) =>
      (await prisma.collectionArea.create({ data: { collectionId: inCollection, name, parentId } })).id;
    europe = await area(collectionId, "Europe");
    poland = await area(collectionId, "Poland", europe);
    germany = await area(collectionId, "Germany", europe);

    await prisma.exchangeRate.createMany({
      data: [
        { collectionId, fromCurrency: "EUR", toCurrency: "EUR", rate: 1, fetchedAt: new Date() },
        { collectionId, fromCurrency: "EUR", toCurrency: "PLN", rate: 4, fetchedAt: new Date() },
      ],
    });
    const vendor = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const catalogNameId = (
      await prisma.catalogName.create({ data: { vendorId: vendor.id, name: "Michel Europa", currency: "EUR" } })
    ).id;
    await prisma.catalogEdition.create({ data: { catalogNameId, year: 2025 } });
    await prisma.collectionArea.updateMany({
      where: { id: { in: [poland, germany] } },
      data: { primaryCatalogNameId: catalogNameId },
    });
    const variantSubtypeId = (
      await prisma.stampSubtype.create({
        data: { collectionId, name: "Paper", actsAsVariant: true, isDefault: true, sortOrder: 0 },
      })
    ).id;

    let issueNo = 9700;
    const issue = async (inCollection: string, areaId: string, name: string, year: number) =>
      (
        await prisma.issue.create({
          data: { collectionId: inCollection, issueNo: issueNo++, collectionAreaId: areaId, name, year },
        })
      ).id;
    const stamp = async (areaId: string, number: string, issuedYear: number, parentId?: string) =>
      (
        await prisma.stamp.create({
          data: {
            collectionId,
            name: `Stamp ${number}`,
            issuedYear,
            parentId,
            subtypeId: parentId ? variantSubtypeId : undefined,
            catalogNumbers: { create: [{ catalogVendorId: vendor.id, number }] },
            stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
          },
        })
      ).id;
    const checklist = async (inCollection: string, issueId: string, name: string, stampIds: string[], kind = "standard") => {
      await prisma.issueMember.createMany({
        data: stampIds.map((stampId, i) => ({ issueId, stampId, sortOrder: i })),
        skipDuplicates: true,
      });
      await prisma.checklist.create({
        data: {
          collectionId: inCollection,
          issueId,
          name,
          kind,
          stamps: { create: stampIds.map((stampId, i) => ({ stampId, sortOrder: i })) },
        },
      });
    };

    issueA = await issue(collectionId, poland, "Definitives", 1925);
    const issueB = await issue(collectionId, poland, "Reconstruction", 1950);
    const issueG = await issue(collectionId, germany, "Posthorn", 1925);
    p1 = await stamp(poland, "1", 1925);
    p1x = await stamp(poland, "1x", 1925, p1);
    p2 = await stamp(poland, "2", 1925);
    p3 = await stamp(poland, "3", 1925);
    p5 = await stamp(poland, "5", 1925);
    p6 = await stamp(poland, "6", 1925);
    p7 = await stamp(poland, "7", 1925);
    p4 = await stamp(poland, "4", 1950);
    g1 = await stamp(germany, "100", 1925);
    stray = await stamp(poland, "999", 1925);
    await checklist(collectionId, issueA, "Basic", [p1, p2, p3, p5, p6, p7]);
    await checklist(collectionId, issueA, "Papers", [p1x], "specialised");
    await checklist(collectionId, issueB, "Basic", [p4]);
    await checklist(collectionId, issueG, "Basic", [g1]);

    const copy = async (inCollectionId: string, stampId: string, conditionId: string, inCollection = true) => {
      const item = await createItem(userId, inCollectionId, {
        stampId,
        conditionId,
        inCollection,
        forSale: !inCollection,
        deliveryState: "delivered",
      });
      itemNo.set(item.id, item.itemNo);
      return item.id;
    };
    // The variant, mint: it fills the specialised list as itself and the basic one as its umbrella.
    c1x = await copy(collectionId, p1x, mnh);
    // Used is on goal A's list, below its line; the first day cover beside it is off the list.
    c2 = await copy(collectionId, p2, used);
    c2b = await copy(collectionId, p2, fdc);
    // Off goal A's list: A reads the position missing; B, with no preset, holds it.
    c3 = await copy(collectionId, p3, fdc);
    // Mint, worth 1,400 PLN, no certificate.
    c5 = await copy(collectionId, p5, mnh);
    // Used — below A's line — and marked keep this one.
    c6 = await copy(collectionId, p6, used);
    await setItemKeepThisOne(userId, collectionId, c6, true);
    // In stock, not in the collection.
    stock4 = await copy(collectionId, p4, mnh, false);
    await copy(collectionId, g1, mnh);
    cStray = await copy(collectionId, stray, mnh);
    await quickSetCatalogPrices(userId, collectionId, p5, mnh, null, [{ catalogNameId, amount: 350 }]);

    presetId = await createConditionPreset(userId, collectionId, {
      name: "Mint first",
      tiers: [[mnh], [mh], [used]],
      goodEnoughTiers: 2,
    });
    goalA = await createCollectingGoal(userId, collectionId, {
      name: "Poland, papers too",
      presetId,
      checklistKinds: ["standard", "specialised"],
      lines: [{ areaId: poland, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
      ladder: [
        { minValue: 1000, certificateStatusIds: [guarantee] },
        { minValue: 5000, certificateStatusIds: [photo] },
      ],
    });
    goalB = await createCollectingGoal(userId, collectionId, {
      name: "Europe 1925",
      presetId: null,
      checklistKinds: ["standard"],
      lines: [
        { areaId: europe, yearFrom: 1925, yearTo: 1925, except: false, checklistKinds: null },
        { areaId: germany, yearFrom: null, yearTo: 1900, except: true, checklistKinds: null },
      ],
      ladder: [],
    });

    // The other collection: a goal of its own over a stamp of its own.
    const otherArea = await area(otherId, "Elsewhere");
    const otherCondition = await condition(otherId, "Mint never hinged", "MNH", 0);
    const otherIssue = await issue(otherId, otherArea, "Elsewhere set", 1925);
    otherStamp = (
      await prisma.stamp.create({
        data: {
          collectionId: otherId,
          name: "Elsewhere 1",
          issuedYear: 1925,
          stampAreaLinks: { create: [{ collectionAreaId: otherArea, isPrimary: true }] },
        },
      })
    ).id;
    await checklist(otherId, otherIssue, "Basic", [otherStamp]);
    const otherPreset = await createConditionPreset(userId, otherId, {
      name: "Other ranking",
      tiers: [[otherCondition]],
      goodEnoughTiers: null,
    });
    otherGoal = await createCollectingGoal(userId, otherId, {
      name: "Other goal",
      presetId: otherPreset,
      checklistKinds: ["standard"],
      lines: [{ areaId: otherArea, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
      ladder: [],
    });

    // The collection with no goal: a stamp on a checklist and a copy of it in the collection.
    const emptyArea = await area(emptyId, "Nowhere");
    const emptyCondition = await condition(emptyId, "Mint never hinged", "MNH", 0);
    const emptyIssue = await issue(emptyId, emptyArea, "Nowhere set", 1925);
    emptyStamp = (
      await prisma.stamp.create({
        data: {
          collectionId: emptyId,
          name: "Nowhere 1",
          issuedYear: 1925,
          stampAreaLinks: { create: [{ collectionAreaId: emptyArea, isPrimary: true }] },
        },
      })
    ).id;
    await checklist(emptyId, emptyIssue, "Basic", [emptyStamp]);
    emptyCopy = await copy(emptyId, emptyStamp, emptyCondition);

    readToken = (await createAssistantToken(userId, collectionId, { label: "goals, read only", scope: "read", kind: "agent" })).token;
  });

  after(async () => {
    const collections = await prisma.collection.findMany({ where: { ownerId: userId }, select: { id: true } });
    for (const { id: collectionId } of collections) {
      await prisma.item.deleteMany({ where: { collectionId } });
      await prisma.checklist.deleteMany({ where: { collectionId } });
      await prisma.issueMember.deleteMany({ where: { issue: { collectionId } } });
      await prisma.issue.deleteMany({ where: { collectionId } });
      await prisma.stamp.deleteMany({ where: { collectionId, parentId: { not: null } } });
      await prisma.stamp.deleteMany({ where: { collectionId } });
      await prisma.collection.delete({ where: { id: collectionId } });
    }
    await prisma.user.delete({ where: { id: userId } });
  });

  const no = (itemId: string) => itemNo.get(itemId)!;

  // ── The vocabulary ─────────────────────────────────────────────────────────

  it("lists the condition priority presets and the goals in the vocabulary, this collection's only", async () => {
    const vocabulary = await readCollectionVocabulary(context);
    // Each scope line carries its id, the `line` that get_completeness_report takes (#3146).
    const lineIdOf = async (goalId: string, areaId: string) =>
      (await prisma.collectingGoalScope.findFirstOrThrow({ where: { goalId, collectionAreaId: areaId } })).id;
    assert.deepEqual(vocabulary.conditionPriorities, [
      {
        id: presetId,
        name: "Mint first",
        tiers: [["Mint never hinged"], ["Mint hinged"], ["Used"]],
        goodEnoughTiers: 2,
      },
    ]);
    assert.deepEqual(vocabulary.collectingGoals, [
      {
        id: goalA,
        name: "Poland, papers too",
        conditionPriority: "Mint first",
        checklistKinds: ["standard", "specialised"],
        scope: [{ areaId: poland, area: "Poland", lineId: await lineIdOf(goalA, poland) }],
        certificateLadder: [
          { fromValue: "1000.00", certificates: ["Guarantee"] },
          { fromValue: "5000.00", certificates: ["Photo certificate"] },
        ],
      },
      {
        id: goalB,
        name: "Europe 1925",
        checklistKinds: ["standard"],
        scope: [
          { areaId: europe, area: "Europe", lineId: await lineIdOf(goalB, europe), yearFrom: 1925, yearTo: 1925 },
          { areaId: germany, area: "Germany", lineId: await lineIdOf(goalB, germany), yearTo: 1900, except: true },
        ],
        certificateLadder: [],
      },
    ]);

    // Another collection of the same owner has a goal and a preset of its own, and reads its own.
    const other = await readCollectionVocabulary(otherContext);
    assert.deepEqual(other.collectingGoals.map((goal) => goal.id), [otherGoal]);
    assert.deepEqual(other.conditionPriorities.map((preset) => preset.name), ["Other ranking"]);
    // A preset whose line was never moved counts every tier.
    assert.equal(other.conditionPriorities[0].goodEnoughTiers, 1);

    // With no goal defined both lists are there and empty.
    const empty = await readCollectionVocabulary(emptyContext);
    assert.deepEqual(empty.conditionPriorities, []);
    assert.deepEqual(empty.collectingGoals, []);
  });

  // ── The status on a stamp and on a copy ────────────────────────────────────

  it("states the goal status on get_stamp, per goal covering the stamp", async () => {
    const goalsOf = async (stampId: string) => (await readStamp(context, { stamp_id: stampId })).goals;

    // Held below goal A's line; goal B has no preference and is content.
    assert.deepEqual(await goalsOf(p2), [
      {
        goalId: goalA,
        goal: "Poland, papers too",
        status: "below_line",
        servingCopyId: c2,
        servingItemNo: no(c2),
        condition: "Used",
        lookingFor: ["Mint never hinged", "Mint hinged"],
        // The ladder could ask for something, and the stamp has no price in this condition.
        certificate: { state: "not_checked" },
      },
      { goalId: goalB, goal: "Europe 1925", status: "fine", servingCopyId: c2, servingItemNo: no(c2), condition: "Used" },
    ]);

    // Worth 1,400 PLN mint: goal A asks for a guarantee from 1,000 and the copy has none.
    const [five] = (await goalsOf(p5)) ?? [];
    assert.deepEqual(five, {
      goalId: goalA,
      goal: "Poland, papers too",
      status: "without_certificate",
      servingCopyId: c5,
      servingItemNo: no(c5),
      condition: "Mint never hinged",
      certificate: {
        state: "unmet",
        accepted: ["Guarantee", "Photo certificate"],
        fromValue: "1000.00",
        value: "1400.00",
      },
    });

    // Missing in A — the first day cover is off its list — and what A is looking for; held in B.
    const three = (await goalsOf(p3)) ?? [];
    assert.deepEqual(three[0], {
      goalId: goalA,
      goal: "Poland, papers too",
      status: "missing",
      lookingFor: ["Mint never hinged", "Mint hinged"],
    });
    assert.equal(three[1].status, "fine");
    assert.equal(three[1].servingCopyId, c3);

    // Marked keep this one: fine, and nothing is looked for.
    const [six] = (await goalsOf(p6)) ?? [];
    assert.equal(six.status, "fine");
    assert.equal(six.keepThisOne, true);
    assert.equal(six.servingCopyId, c6);
    assert.equal(six.lookingFor, undefined);

    // The variant is its own position in A (the specialised list names it); in B, which counts the
    // standard lists only, its copy answers the stamp above it.
    const variant = (await goalsOf(p1x)) ?? [];
    assert.deepEqual(
      variant.map((goal) => [goal.goalId, goal.status, goal.positionStampId, goal.servingCopyId]),
      [
        [goalA, "fine", undefined, c1x],
        [goalB, "fine", p1, c1x],
      ]
    );

    // German: outside A's scope, inside B's.
    assert.deepEqual((await goalsOf(g1))?.map((goal) => goal.goalId), [goalB]);
    // On no checklist: no goal has a position for it, and the key is not there.
    assert.ok(!("goals" in (await readStamp(context, { stamp_id: stray }))));
    // No goal in the collection at all.
    assert.ok(!("goals" in (await readStamp(emptyContext, { stamp_id: emptyStamp }))));
  });

  it("states it on get_copy and on every list_holdings row, from the copy's side", async () => {
    const serving = await readCopy(context, { copy_id: c2 });
    assert.deepEqual(
      serving.goals?.map((goal) => [goal.goalId, goal.status, goal.serves, goal.servingCopyId]),
      [
        [goalA, "below_line", true, undefined],
        [goalB, "fine", true, undefined],
      ]
    );
    assert.ok(!("keepThisOne" in serving));

    // The second copy of the same stamp: the status is the position's, and another copy serves.
    const second = await readCopy(context, { copy_id: c2b });
    assert.deepEqual(
      second.goals?.map((goal) => [goal.goalId, goal.status, goal.serves, goal.servingCopyId, goal.servingItemNo]),
      [
        [goalA, "below_line", undefined, c2, no(c2)],
        [goalB, "fine", undefined, c2, no(c2)],
      ]
    );

    const kept = await readCopy(context, { copy_id: c6 });
    assert.equal(kept.keepThisOne, true);
    assert.deepEqual(kept.goals?.map((goal) => [goal.status, goal.serves, goal.keepThisOne]), [
      ["fine", true, true],
      ["fine", true, true],
    ]);

    // For sale only: the stamp is missing from the goal, and this copy does not serve it.
    const stock = await readCopy(context, { copy_id: stock4 });
    assert.deepEqual(stock.goals?.map((goal) => [goal.goalId, goal.status, goal.serves, goal.servingCopyId]), [
      [goalA, "missing", undefined, undefined],
    ]);
    assert.ok(!("goals" in (await readCopy(context, { copy_id: cStray }))));
    assert.ok(!("goals" in (await readCopy(emptyContext, { copy_id: emptyCopy }))));

    const holdings = await readHoldings(context, { issue_id: issueA, limit: 100 });
    const row = (copyId: string) => holdings.items.find((item) => item.copyId === copyId)!;
    assert.deepEqual(row(c2).goals, serving.goals);
    assert.deepEqual(row(c2b).goals, second.goals);
    assert.equal(row(c6).keepThisOne, true);
    assert.deepEqual(row(c5).goals?.map((goal) => [goal.goalId, goal.status, goal.serves]), [
      [goalA, "without_certificate", true],
      [goalB, "fine", true],
    ]);
    for (const item of holdings.items) {
      for (const goal of item.goals ?? []) assert.notEqual(goal.goal, "Other goal");
    }
    const strayRow = (await readHoldings(context, { stamp_id: stray })).items[0];
    assert.equal(strayRow.copyId, cStray);
    assert.ok(!("goals" in strayRow));

    const none = await readHoldings(emptyContext, {});
    assert.equal(none.items.length, 1);
    assert.ok(!("goals" in none.items[0]));
    assert.ok(!("keepThisOne" in none.items[0]));
  });

  // ── A goal's positions by status ───────────────────────────────────────────

  it("pages a goal's positions by status, with the stamp's numbers and what is held", async () => {
    const missing = await readGoalPositions(context, { goal: "Poland, papers too", status: "missing", limit: 2 });
    assert.equal(missing.goalId, goalA);
    assert.equal(missing.goal, "Poland, papers too");
    assert.equal(missing.baseCurrency, "PLN");
    assert.equal(missing.total, 3);
    assert.equal(missing.nextCursor, "2");
    // The Stamps list's order: by date of issue, then by the leading catalogue's number.
    assert.deepEqual(missing.items.map((item) => item.stampId), [p3, p7]);
    assert.deepEqual(missing.items[0].catalogNumbers, ["Mi 3"]);
    assert.equal(missing.items[0].stamp, "Stamp 3");
    assert.equal(missing.items[0].area, "Poland");
    assert.equal(missing.items[0].issue, "Definitives");
    assert.equal(missing.items[0].status, "missing");
    assert.deepEqual(missing.items[0].lookingFor, ["Mint never hinged", "Mint hinged"]);
    // Held in the collection and off the goal's list: stated, and not counted.
    assert.deepEqual(missing.items[0].held, [
      { copyId: c3, itemNo: no(c3), condition: "First day cover", offList: true },
    ]);
    assert.deepEqual(missing.items[1].held, []);

    const rest = await readGoalPositions(context, { goal: goalA, status: "missing", limit: 2, cursor: "2" });
    assert.deepEqual(rest.items.map((item) => item.stampId), [p4]);
    assert.equal(rest.nextCursor, null);
    // The copy in stock is not held in the collection.
    assert.deepEqual(rest.items[0].held, []);

    const below = await readGoalPositions(context, { goal: goalA, status: "below_line" });
    assert.deepEqual(below.items.map((item) => item.stampId), [p2]);
    assert.deepEqual(below.items[0].held, [
      { copyId: c2, itemNo: no(c2), condition: "Used", serves: true },
      { copyId: c2b, itemNo: no(c2b), condition: "First day cover", offList: true },
    ]);
    assert.deepEqual(below.items[0].lookingFor, ["Mint never hinged", "Mint hinged"]);

    const uncertified = await readGoalPositions(context, { goal: goalA, status: "without_certificate" });
    assert.deepEqual(uncertified.items.map((item) => item.stampId), [p5]);
    assert.deepEqual(uncertified.items[0].certificate, {
      state: "unmet",
      accepted: ["Guarantee", "Photo certificate"],
      fromValue: "1000.00",
      value: "1400.00",
    });

    const fine = await readGoalPositions(context, { goal: goalA, status: "fine" });
    assert.deepEqual(new Set(fine.items.map((item) => item.stampId)), new Set([p1, p1x, p6]));
    // The umbrella is held through its variant's copy, which says whose it is.
    assert.deepEqual(fine.items.find((item) => item.stampId === p1)?.held, [
      { copyId: c1x, itemNo: no(c1x), stampId: p1x, condition: "Mint never hinged", serves: true },
    ]);
    assert.deepEqual(fine.items.find((item) => item.stampId === p6)?.held, [
      { copyId: c6, itemNo: no(c6), condition: "Used", serves: true, keepThisOne: true },
    ]);

    // Every position, each with its own status — and the totals are the board's.
    const all = await readGoalPositions(context, { goal: goalA, status: "any", limit: 100 });
    assert.equal(all.total, 8);
    const board = await getGoalBoard(userId, context.collectionId);
    const counts = board.find((row) => row.goalId === goalA)!.counts;
    for (const status of ["missing", "below_line", "without_certificate", "fine"] as const) {
      assert.equal(all.items.filter((item) => item.status === status).length, counts[status], status);
    }

    // The second goal answers for itself.
    const second = await readGoalPositions(context, { goal: "Europe 1925", status: "missing" });
    assert.equal(second.goalId, goalB);
    assert.deepEqual(second.items.map((item) => item.stampId), [p7]);
    assert.equal((await readGoalPositions(context, { goal: goalB, status: "any" })).total, 7);
  });

  it("refuses a goal that is not this collection's, and answers an empty list where there are no goals", async () => {
    const byId = await refusal(() => readGoalPositions(context, { goal: otherGoal, status: "missing" }));
    assert.equal(byId.code, "invalid_request");
    assert.deepEqual(byId.accepted, ["Poland, papers too", "Europe 1925"]);
    const byName = await refusal(() => readGoalPositions(context, { goal: "Other goal", status: "missing" }));
    assert.equal(byName.code, "invalid_request");
    await refusal(() => readGoalToCertify(context, { goal: "Other goal" }));

    const none = await readGoalPositions(emptyContext, { goal: "Anything", status: "missing" });
    assert.deepEqual(none, { baseCurrency: "PLN", items: [], total: 0, nextCursor: null });
  });

  // ── To certify ─────────────────────────────────────────────────────────────

  it("lists To certify: the copy, its goal, the value and the step it reached", async () => {
    const list = await readGoalToCertify(context, {});
    assert.equal(list.total, 1);
    assert.equal(list.baseCurrency, "PLN");
    assert.equal(list.nextCursor, null);
    const [row] = list.items;
    assert.deepEqual(
      {
        goalId: row.goalId,
        goal: row.goal,
        copyId: row.copyId,
        itemNo: row.itemNo,
        stampId: row.stampId,
        stamp: row.stamp,
        catalogNumbers: row.catalogNumbers,
        condition: row.condition,
        value: row.value,
        fromValue: row.fromValue,
        accepted: row.accepted,
      },
      {
        goalId: goalA,
        goal: "Poland, papers too",
        copyId: c5,
        itemNo: no(c5),
        stampId: p5,
        stamp: "Stamp 5",
        catalogNumbers: ["Mi 5"],
        condition: "Mint never hinged",
        value: "1400.00",
        fromValue: "1000.00",
        accepted: ["Guarantee", "Photo certificate"],
      }
    );
    assert.ok(!("certificate" in row), "a copy with no certificate states none");
    // Copies no threshold could be checked against: no price in their condition.
    assert.ok(list.notChecked > 0);

    assert.deepEqual((await readGoalToCertify(context, { goal: "Poland, papers too" })).items, list.items);
    // The goal with no ladder asks for nothing.
    const second = await readGoalToCertify(context, { goal: goalB });
    assert.deepEqual([second.items, second.total], [[], 0]);

    // No goal: an empty list, with or without a goal named.
    assert.deepEqual(await readGoalToCertify(emptyContext, {}), {
      baseCurrency: "PLN",
      notChecked: 0,
      items: [],
      total: 0,
      nextCursor: null,
    });
    assert.equal((await readGoalToCertify(emptyContext, { goal: "Anything" })).total, 0);
  });

  // ── The match read ─────────────────────────────────────────────────────────

  it("answers the match read row by row with the intake hint's outcomes", async () => {
    const match = async (params: Record<string, unknown>) => {
      const answer = await readGoalMatches(context, params as never);
      return new Map(answer.items.map((item) => [item.stampId, item]));
    };
    const of = (row: AgentGoalMatch | undefined, goalId: string): AgentGoalMatchGoal | undefined =>
      row?.goals.find((goal) => goal.goalId === goalId);

    const mint = await match({ stamp_ids: [p3, p2, p5, p6, p7, p1, g1, stray], condition: "MNH" });
    assert.deepEqual([...mint.keys()], [p3, p2, p5, p6, p7, p1, g1, stray]);
    const three = mint.get(p3)!;
    assert.deepEqual(
      [three.condition, three.certificate, three.format, three.catalogNumbers, three.stamp, three.issue],
      ["Mint never hinged", "(no certificate)", "(single)", ["Mi 3"], "Stamp 3", "Definitives"]
    );

    // Fills a missing position: nothing is held for it, in either goal.
    assert.deepEqual(of(mint.get(p7), goalA), {
      goalId: goalA,
      goal: "Poland, papers too",
      outcome: "fills",
      certificate: { state: "not_checked" },
      says: "missing from the collection; No price: certificate requirement not checked",
    });
    assert.deepEqual(of(mint.get(p7), goalB), {
      goalId: goalB,
      goal: "Europe 1925",
      outcome: "fills",
      says: "missing from the collection",
    });

    // The position reads missing in goal A, and a copy off its list is held: the hint does not
    // pretend nothing is there — it is not compared, and says with which copy.
    assert.deepEqual(
      [of(three, goalA)?.outcome, of(three, goalA)?.reason, of(three, goalA)?.heldCopyId],
      ["not_compared", "held_condition_not_on_list", c3]
    );

    // Better than the copy held, by the tier.
    assert.deepEqual(of(mint.get(p2), goalA), {
      goalId: goalA,
      goal: "Poland, papers too",
      outcome: "better",
      by: "tier",
      heldCopyId: c2,
      heldItemNo: no(c2),
      certificate: { state: "not_checked" },
      says: `better than #${no(c2)} (Used), worth replacing; No price: certificate requirement not checked`,
    });

    // The same tier — and the certificate the goal asks for at 1,400 PLN is not met.
    const five = of(mint.get(p5), goalA)!;
    assert.equal(five.outcome, "same");
    assert.equal(five.heldCopyId, c5);
    assert.deepEqual(five.certificate, {
      state: "unmet",
      accepted: ["Guarantee", "Photo certificate"],
      fromValue: "1000.00",
      value: "1400.00",
    });
    assert.match(five.says, /requires Guarantee or Photo certificate from 1000 PLN; this copy has none$/);

    // The held copy is marked keep this one: nothing is proposed.
    assert.equal(of(mint.get(p6), goalA)?.outcome, "kept");
    assert.equal(of(mint.get(p6), goalA)?.heldCopyId, c6);

    // A goal with no preset has one tier: anything held is the same.
    assert.equal(of(mint.get(p2), goalB)?.outcome, "same");
    assert.equal(of(mint.get(g1), goalB)?.outcome, "same");
    assert.equal(of(mint.get(g1), goalA), undefined);

    // Not in a goal: an empty list, not a dropped row.
    assert.deepEqual(mint.get(stray)?.goals, []);

    // Lower than the copy held.
    const hinged = await match({ stamp_ids: [p1], condition: "Mint hinged" });
    assert.deepEqual(
      [of(hinged.get(p1), goalA)?.outcome, of(hinged.get(p1), goalA)?.by, of(hinged.get(p1), goalA)?.heldCopyId],
      ["lower", "tier", c1x]
    );

    // A condition the goal's preset does not list is not compared — and says why.
    const cover = await match({ stamp_ids: [p2], condition: "FDC" });
    assert.deepEqual(
      [of(cover.get(p2), goalA)?.outcome, of(cover.get(p2), goalA)?.reason],
      ["not_compared", "condition_not_on_list"]
    );

    // Copies are compared within one format.
    const blocks = await match({ stamp_ids: [p2], condition: "MNH", format: "Blk4" });
    assert.equal(blocks.get(p2)?.format, "Block of four");
    assert.deepEqual(
      [of(blocks.get(p2), goalA)?.outcome, of(blocks.get(p2), goalA)?.reason],
      ["not_compared", "other_format"]
    );

    // With the certificate the goal asks for: the requirement is met, and it decides.
    const certified = await match({ stamp_ids: [p5], condition: "MNH", certificate: "Guarantee" });
    const better = of(certified.get(p5), goalA)!;
    assert.equal(certified.get(p5)?.certificate, "Guarantee");
    assert.deepEqual([better.outcome, better.by, better.certificate?.state], ["better", "certificate", "met"]);
    assert.match(better.says, /the certificate stated meets it/);

    // Paged over the stamps asked about.
    const paged = await readGoalMatches(context, { stamp_ids: [p3, p2, p5], condition: "MNH", limit: 2 });
    assert.deepEqual([paged.items.length, paged.total, paged.nextCursor], [2, 3, "2"]);
  });

  it("refuses what it cannot answer about, and answers no goals with empty rows", async () => {
    const foreign = await refusal(() => readGoalMatches(context, { stamp_ids: [p2, otherStamp], condition: "MNH" }));
    assert.equal(foreign.code, "not_found");
    const column = await refusal(() => readGoalMatches(context, { stamp_ids: [p2], condition: "PC" }));
    assert.equal(column.code, "invalid_request");
    assert.ok(!column.accepted?.includes("Price column"));
    assert.equal((await refusal(() => readGoalMatches(context, { stamp_ids: [p2], condition: "Superb" }))).code, "invalid_request");

    const none = await readGoalMatches(emptyContext, { stamp_ids: [emptyStamp], condition: "MNH" });
    assert.deepEqual(none.items.map((item) => item.goals), [[]]);
  });

  // ── What adding them to the registry published ─────────────────────────────

  it("publishes the three reads through the registry: OpenAPI, MCP, read scope", async () => {
    const added = ["list_goal_positions", "list_goal_to_certify", "match_goals"];
    const document = buildOpenApiDocument(OPERATIONS, { appVersion: "test" }) as {
      paths: Record<string, Record<string, { operationId: string }>>;
    };
    const published = new Set(
      Object.values(document.paths).flatMap((methods) => Object.values(methods).map((operation) => operation.operationId))
    );
    const tools = buildToolList(OPERATIONS).map((tool) => tool.name);
    for (const name of added) {
      assert.ok(published.has(name), `${name} is not in the document`);
      assert.ok(tools.includes(name), `${name} is not a tool`);
      assert.equal(OPERATIONS.find((operation) => operation.name === name)?.writes, false, `${name} declares writes`);
    }
    // The reads are these three; the writes beside them (#3177) are `agent-api-goal-writes.test.ts`'.
    assert.deepEqual(
      OPERATIONS.filter((operation) => operation.path.startsWith("/goals") && !operation.writes)
        .map((operation) => `${operation.method} ${operation.path}`)
        .sort(),
      ["GET /goals/matches", "GET /goals/positions", "GET /goals/to-certify"]
    );

    // A read token reaches each of them on the wire.
    const get = async <T>(path: string): Promise<T> => {
      const [pathname, search] = path.split("?");
      const response = await GET(
        new NextRequest(`http://localhost/api/v1${pathname}?${search ?? ""}`, {
          method: "GET",
          headers: { authorization: `Bearer ${readToken}` },
        }),
        { params: Promise.resolve({ path: pathname.split("/").filter(Boolean) }) }
      );
      const body = await response.json();
      assert.equal(response.status, 200, `GET ${path} → ${JSON.stringify(body)}`);
      return body as T;
    };
    const positions = await get<ListResponse<{ stampId: string }>>(
      `/goals/positions?goal=${encodeURIComponent("Europe 1925")}&status=missing`
    );
    assert.deepEqual(positions.items.map((item) => item.stampId), [p7]);
    assert.equal((await get<ListResponse<unknown>>("/goals/to-certify")).total, 1);
    const matches = await get<ListResponse<AgentGoalMatch>>(`/goals/matches?stamp_ids=${p7}&condition=MNH`);
    assert.deepEqual(matches.items[0].goals.map((goal) => goal.outcome), ["fills", "fills"]);
    const vocabulary = await get<{ collectingGoals: { id: string }[] }>("/vocabulary");
    assert.deepEqual(vocabulary.collectingGoals.map((goal) => goal.id), [goalA, goalB]);
  });
});
