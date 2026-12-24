import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import {
  ConditionPresetInUseError,
  ConditionPresetNameTakenError,
  createConditionPreset,
  deleteConditionPreset,
  listConditionPresets,
  renameConditionPreset,
  reorderConditionPresets,
  updateConditionPreset,
} from "../../src/lib/condition-presets";
import {
  CertificatePresetInUseError,
  CertificatePresetNameTakenError,
  createCertificatePreset,
  deleteCertificatePreset,
  listCertificatePresets,
  reorderCertificatePresets,
  updateCertificatePreset,
} from "../../src/lib/certificate-presets";
import { PresetTiersError } from "../../src/lib/condition-preset-rules";
import {
  CollectingGoalNameTakenError,
  createCollectingGoal,
  deleteCollectingGoal,
  getCollectingGoal,
  listCollectingGoals,
  renameCollectingGoal,
  reorderCollectingGoals,
  setCollectingGoalPaused,
  setItemKeepThisOne,
  updateCollectingGoal,
  type CollectingGoalInput,
} from "../../src/lib/collecting-goals";
import { GoalScopeError } from "../../src/lib/collecting-goal-scope-rules";
import { LadderError } from "../../src/lib/collecting-goal-certificate-rules";
import { goalHint } from "../../src/lib/collecting-goal-hint-rules";
import {
  countCollectionCopiesOutsideGoals,
  getGoalBoard,
  getGoalLineBoard,
  getGoalMarks,
  getGoalPositions,
  getGoalScopeCounters,
  getGoalsCoveringStamps,
  getGoalThresholdReadings,
  getGoalThresholdValues,
  getHeldCopiesForPositions,
  getIntakeGoalHints,
  readGoal,
  readGoalsForStamps,
  thresholdKey,
} from "../../src/lib/collecting-goal-reads";
import {
  acceptGoalReplacement,
  getGoalWorklists,
  getStackGoalBests,
  moveCopyToCollection,
} from "../../src/lib/collecting-goal-worklists";
import { getChecklistMissingStamps, getCompletenessReport } from "../../src/lib/completeness-screen";
import { getOverviewProgress } from "../../src/lib/overview";
import { conditionRecordUses } from "../../src/lib/conditions";
import { createItem, disposeItem } from "../../src/lib/holdings/copies";
import { filterItemIds } from "../../src/lib/holdings/copy-list";
import { countIssues, listIssueIds } from "../../src/lib/shell/issue-reads";
import { listReplaceableCopies, recordReplacement } from "../../src/lib/replacements";
import {
  countStamps,
  getQuickCatalogPriceContext,
  listStampAreaFacets,
  listStampsPaginated,
  listStampYearFacets,
} from "../../src/lib/shell/stamp-reads";
import { quickSetCatalogPrices } from "../../src/lib/stamps";
import type { ChecklistKind } from "../../src/lib/checklist-kind";
import { gapFilterValue, readGapFilter } from "../../src/lib/collecting-goal-gap-rules";
import type { GoalFilterStatus } from "../../src/lib/collecting-goal-mark-rules";
import { getPhoneGoalMarks, getPhoneStampGoals } from "../../src/lib/phone-goals";
import { loadSearchStampGoals } from "../../src/lib/collection-search-goals";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { authorizeCollectionCaller } from "../../src/lib/route-auth";
import { formatItemNo } from "../../src/lib/item-number";
import {
  getAuctionSaleLineGoals,
  getPurchaseCopyGoals,
  getTradeReceiveLineGoals,
} from "../../src/lib/collecting-goal-line-reads";
import { goalChangeReadings } from "../../src/lib/collecting-goal-change-rules";
import { createPurchase } from "../../src/lib/purchases";
import { createLot } from "../../src/lib/lots";
import { goalLineAnswer, goalLineReadings } from "../../src/lib/collecting-goal-line-rules";
import { createAuctionLot, createAuctionSale } from "../../src/lib/auctions";
import { createTrade } from "../../src/lib/trades";
import { addTradeGiveLines, addTradeReceiveLines } from "../../src/lib/trade-lines";

// Collecting goals (#3124; ADR-0087): the storage of presets and goals, the cascades and refusals
// around them, and the batched reads — which must count a position exactly as Completeness counts
// it and take a threshold value from the reader behind the *Set condition* field.

const ts = Date.now();

async function seedUser(suffix: string) {
  const id = `test-user-goals-${suffix}-${ts}`;
  await prisma.user.create({
    data: {
      id,
      name: `Test User goals-${suffix}`,
      email: `test-goals-${suffix}-${ts}@example.com`,
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
  return id;
}

async function seedCollection(userId: string, suffix: string, baseCurrency = "EUR") {
  const collection = await prisma.collection.create({
    data: { slug: `col-goals-${suffix}-${ts}`, name: `Goals ${suffix}`, baseCurrency, ownerId: userId },
  });
  const collectionId = collection.id;
  const condition = async (name: string, abbreviation: string, sortOrder: number, priceOnly = false) =>
    (
      await prisma.stampCondition.create({
        data: { collectionId, name, abbreviation, sortOrder, priceOnly },
      })
    ).id;
  const status = async (name: string, abbreviation: string, sortOrder: number) =>
    (await prisma.certificateStatus.create({ data: { collectionId, name, abbreviation, sortOrder } })).id;
  const area = async (name: string, parentId?: string) =>
    (await prisma.collectionArea.create({ data: { collectionId, name, parentId } })).id;

  const europe = await area("Europe");
  return {
    collectionId,
    mnh: await condition("Mint never hinged", "MNH", 0),
    mh: await condition("Mint hinged", "MH", 1),
    used: await condition("Used", "U", 2),
    fdc: await condition("First day cover", "FDC", 3),
    priceOnly: await condition("Price column", "PC", 4, true),
    guarantee: await status("Guarantee", "Gw", 0),
    photo: await status("Photo certificate", "Fot", 1),
    europe,
    poland: await area("Poland", europe),
    germany: await area("Germany", europe),
  };
}

type Dictionary = Awaited<ReturnType<typeof seedCollection>>;

async function cleanupUser(userId: string) {
  const collections = await prisma.collection.findMany({ where: { ownerId: userId }, select: { id: true } });
  for (const { id: collectionId } of collections) {
    await prisma.itemReplacement.deleteMany({ where: { collectionId } });
    await prisma.item.deleteMany({ where: { collectionId } });
    await prisma.checklist.deleteMany({ where: { collectionId } });
    await prisma.issueMember.deleteMany({ where: { issue: { collectionId } } });
    await prisma.issue.deleteMany({ where: { collectionId } });
    await prisma.stamp.deleteMany({ where: { collectionId, parentId: { not: null } } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.collection.delete({ where: { id: collectionId } });
  }
  await prisma.user.delete({ where: { id: userId } });
}

const DENIED = /Collection not found or access denied/;

function goalInput(d: Dictionary, over: Partial<CollectingGoalInput> = {}): CollectingGoalInput {
  return {
    name: "Poland 1918–1939",
    presetId: null,
    checklistKinds: ["standard"],
    lines: [{ areaId: d.poland, yearFrom: 1918, yearTo: 1939, except: false, checklistKinds: null }],
    ladder: [],
    ...over,
  };
}

describe("condition priority presets — storage (#3124)", () => {
  let userId: string, otherId: string;
  let d: Dictionary, other: Dictionary;

  before(async () => {
    userId = await seedUser("preset");
    otherId = await seedUser("preset-other");
    d = await seedCollection(userId, "preset");
    other = await seedCollection(otherId, "preset-other");
  });
  after(async () => {
    await cleanupUser(userId);
    await cleanupUser(otherId);
  });

  it("starts empty", async () => {
    assert.deepEqual(await listConditionPresets(userId, d.collectionId), []);
  });

  it("creates a preset with tiers, a tie and the default line", async () => {
    const id = await createConditionPreset(userId, d.collectionId, {
      name: "Mint first",
      tiers: [[d.mnh], [d.used, d.mh]],
      goodEnoughTiers: null,
    });
    const [preset] = await listConditionPresets(userId, d.collectionId);
    assert.equal(preset.id, id);
    assert.equal(preset.name, "Mint first");
    // Within a tier the dictionary's display order, which is no ranking.
    assert.deepEqual(preset.tiers, [[d.mnh], [d.mh, d.used]]);
    assert.equal(preset.goodEnoughTiers, null);
    assert.deepEqual(preset.goals, []);
  });

  it("renames, and refuses a name another preset has", async () => {
    const [preset] = await listConditionPresets(userId, d.collectionId);
    await renameConditionPreset(userId, d.collectionId, preset.id, "  Mint before used ");
    assert.equal((await listConditionPresets(userId, d.collectionId))[0].name, "Mint before used");

    const second = await createConditionPreset(userId, d.collectionId, {
      name: "Used first",
      tiers: [[d.used], [d.mnh]],
      goodEnoughTiers: 1,
    });
    await assert.rejects(
      () => renameConditionPreset(userId, d.collectionId, second, "Mint before used"),
      ConditionPresetNameTakenError
    );
    await assert.rejects(
      () =>
        createConditionPreset(userId, d.collectionId, {
          name: "Used first",
          tiers: [],
          goodEnoughTiers: null,
        }),
      ConditionPresetNameTakenError
    );
    await assert.rejects(() => renameConditionPreset(userId, d.collectionId, second, "  "), /Name is required/);
  });

  it("replaces the tiers and moves the line", async () => {
    const [preset] = await listConditionPresets(userId, d.collectionId);
    await updateConditionPreset(userId, d.collectionId, preset.id, {
      name: preset.name,
      tiers: [[d.mnh], [d.mh], [d.used]],
      goodEnoughTiers: 2,
    });
    const [after] = await listConditionPresets(userId, d.collectionId);
    assert.deepEqual(after.tiers, [[d.mnh], [d.mh], [d.used]]);
    assert.equal(after.goodEnoughTiers, 2);
    const row = await prisma.conditionPreset.findUniqueOrThrow({ where: { id: preset.id } });
    assert.equal(row.goodEnoughRank, 1);
  });

  it("refuses a price column only, another collection's condition and a condition twice", async () => {
    const make = (tiers: string[][]) =>
      createConditionPreset(userId, d.collectionId, { name: `Bad ${tiers.join("-")}`, tiers, goodEnoughTiers: null });
    await assert.rejects(() => make([[d.mnh], [d.priceOnly]]), /price column only/);
    await assert.rejects(() => make([[other.mnh]]), /not in this collection/);
    await assert.rejects(() => make([[d.mnh], [d.mnh]]), PresetTiersError);
    assert.equal((await listConditionPresets(userId, d.collectionId)).length, 2);
  });

  it("counts as a record a condition is used by, so it cannot become a price column only", async () => {
    const uses = await conditionRecordUses(d.collectionId, d.mnh);
    assert.deepEqual(
      uses.find((u) => u.kind === "condition priority presets"),
      { kind: "condition priority presets", count: 2 }
    );
  });

  it("reorders, and refuses a list that is not the collection's presets", async () => {
    const [first, second] = await listConditionPresets(userId, d.collectionId);
    await reorderConditionPresets(userId, d.collectionId, [second.id, first.id]);
    assert.deepEqual(
      (await listConditionPresets(userId, d.collectionId)).map((p) => p.id),
      [second.id, first.id]
    );
    await assert.rejects(() => reorderConditionPresets(userId, d.collectionId, [first.id]), /does not match/);
    await assert.rejects(
      () => reorderConditionPresets(userId, d.collectionId, [first.id, first.id]),
      /does not match/
    );
  });

  it("refuses to delete a preset a goal names, and deletes it once no goal does", async () => {
    const [preset, unused] = await listConditionPresets(userId, d.collectionId);
    const goalId = await createCollectingGoal(userId, d.collectionId, goalInput(d, { presetId: preset.id }));
    assert.deepEqual((await listConditionPresets(userId, d.collectionId))[0].goals, [
      { id: goalId, name: "Poland 1918–1939" },
    ]);

    await assert.rejects(() => deleteConditionPreset(userId, d.collectionId, preset.id), (err) => {
      assert.ok(err instanceof ConditionPresetInUseError);
      assert.deepEqual(err.goalNames, ["Poland 1918–1939"]);
      return true;
    });
    // A paused goal still names it.
    await setCollectingGoalPaused(userId, d.collectionId, goalId, true);
    await assert.rejects(() => deleteConditionPreset(userId, d.collectionId, preset.id), ConditionPresetInUseError);
    // The database refuses too, whatever the check above said.
    await assert.rejects(() => prisma.conditionPreset.delete({ where: { id: preset.id } }));

    await deleteConditionPreset(userId, d.collectionId, unused.id);
    await updateCollectingGoal(userId, d.collectionId, goalId, goalInput(d, { presetId: null }));
    await deleteConditionPreset(userId, d.collectionId, preset.id);
    assert.deepEqual(await listConditionPresets(userId, d.collectionId), []);
    await deleteCollectingGoal(userId, d.collectionId, goalId);
  });

  it("refuses another collector's preset", async () => {
    const id = await createConditionPreset(userId, d.collectionId, {
      name: "Mine",
      tiers: [[d.mnh]],
      goodEnoughTiers: null,
    });
    await assert.rejects(() => listConditionPresets(otherId, d.collectionId), DENIED);
    await assert.rejects(
      () => createConditionPreset(otherId, d.collectionId, { name: "Theirs", tiers: [], goodEnoughTiers: null }),
      DENIED
    );
    await assert.rejects(
      () => updateConditionPreset(otherId, d.collectionId, id, { name: "Theirs", tiers: [], goodEnoughTiers: null }),
      DENIED
    );
    await assert.rejects(() => renameConditionPreset(otherId, d.collectionId, id, "Theirs"), DENIED);
    await assert.rejects(() => deleteConditionPreset(otherId, d.collectionId, id), DENIED);
    await assert.rejects(() => reorderConditionPresets(otherId, d.collectionId, [id]), DENIED);
    // Nor can a goal of another collection name it.
    await assert.rejects(
      () => createCollectingGoal(otherId, other.collectionId, goalInput(other, { presetId: id })),
      /preset is not in this collection/
    );
    assert.equal((await listConditionPresets(userId, d.collectionId))[0].name, "Mine");
  });

  it("loses a condition's entries with the condition", async () => {
    const [preset] = await listConditionPresets(userId, d.collectionId);
    await updateConditionPreset(userId, d.collectionId, preset.id, {
      name: preset.name,
      tiers: [[d.mnh], [d.fdc], [d.used]],
      goodEnoughTiers: 2,
    });
    await prisma.stampCondition.delete({ where: { id: d.fdc } });
    const [after] = await listConditionPresets(userId, d.collectionId);
    // The tier is gone and the line still parts MNH from U.
    assert.deepEqual(after.tiers, [[d.mnh], [d.used]]);
    assert.equal(after.goodEnoughTiers, 1);
  });
});

describe("collecting goals — storage (#3124)", () => {
  let userId: string, otherId: string;
  let d: Dictionary, other: Dictionary;

  before(async () => {
    userId = await seedUser("goal");
    otherId = await seedUser("goal-other");
    d = await seedCollection(userId, "goal");
    other = await seedCollection(otherId, "goal-other");
  });
  after(async () => {
    await cleanupUser(userId);
    await cleanupUser(otherId);
  });

  it("starts empty", async () => {
    assert.deepEqual(await listCollectingGoals(userId, d.collectionId), []);
  });

  it("round-trips a goal with its lines and its ladder", async () => {
    const presetId = await createConditionPreset(userId, d.collectionId, {
      name: "Mint first",
      tiers: [[d.mnh], [d.mh]],
      goodEnoughTiers: null,
    });
    const id = await createCollectingGoal(
      userId,
      d.collectionId,
      goalInput(d, {
        presetId,
        checklistKinds: ["specialised", "standard"],
        lines: [
          { areaId: d.europe, yearFrom: null, yearTo: 1945, except: false, checklistKinds: null },
          { areaId: d.poland, yearFrom: 1939, yearTo: 1918, except: false, checklistKinds: ["specialised"] },
          { areaId: d.germany, yearFrom: 1933, yearTo: null, except: true, checklistKinds: null },
        ],
        ladder: [
          { minValue: 1000, certificateStatusIds: [d.photo] },
          { minValue: 200, certificateStatusIds: [d.photo, d.guarantee] },
        ],
      })
    );
    const goal = await getCollectingGoal(userId, d.collectionId, id);
    assert.equal(goal.name, "Poland 1918–1939");
    assert.equal(goal.paused, false);
    assert.equal(goal.presetId, presetId);
    assert.deepEqual(goal.checklistKinds, ["standard", "specialised"]);
    assert.deepEqual(
      goal.lines.map((line) => ({
        areaId: line.areaId,
        yearFrom: line.yearFrom,
        yearTo: line.yearTo,
        except: line.except,
        checklistKinds: line.checklistKinds,
      })),
      [
        { areaId: d.europe, yearFrom: null, yearTo: 1945, except: false, checklistKinds: null },
        // A span typed backwards is put the right way round.
        { areaId: d.poland, yearFrom: 1918, yearTo: 1939, except: false, checklistKinds: ["specialised"] },
        { areaId: d.germany, yearFrom: 1933, yearTo: null, except: true, checklistKinds: null },
      ]
    );
    assert.deepEqual(goal.ladder, [
      { minValue: 200, certificateStatusIds: [d.guarantee, d.photo] },
      { minValue: 1000, certificateStatusIds: [d.photo] },
    ]);
    assert.deepEqual(await listCollectingGoals(userId, d.collectionId), [goal]);
  });

  it("renames, and refuses a name another goal has", async () => {
    const [goal] = await listCollectingGoals(userId, d.collectionId);
    await renameCollectingGoal(userId, d.collectionId, goal.id, "Europe to 1945");
    assert.equal((await getCollectingGoal(userId, d.collectionId, goal.id)).name, "Europe to 1945");
    // The rest of the goal is as it was.
    assert.equal((await getCollectingGoal(userId, d.collectionId, goal.id)).lines.length, 3);

    const second = await createCollectingGoal(userId, d.collectionId, goalInput(d, { name: "Germany" }));
    await assert.rejects(() => renameCollectingGoal(userId, d.collectionId, second, "Europe to 1945"), CollectingGoalNameTakenError);
    await assert.rejects(
      () => createCollectingGoal(userId, d.collectionId, goalInput(d, { name: "Germany" })),
      CollectingGoalNameTakenError
    );
    await assert.rejects(
      () => updateCollectingGoal(userId, d.collectionId, second, goalInput(d, { name: "Europe to 1945" })),
      CollectingGoalNameTakenError
    );
  });

  it("replaces the lines and the ladder on update, and leaves the pause alone", async () => {
    const [goal] = await listCollectingGoals(userId, d.collectionId);
    await setCollectingGoalPaused(userId, d.collectionId, goal.id, true);
    await updateCollectingGoal(
      userId,
      d.collectionId, goal.id,
      goalInput(d, {
        name: "Europe to 1945",
        lines: [{ areaId: d.germany, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
        ladder: [{ minValue: 500, certificateStatusIds: [d.guarantee] }],
      })
    );
    const after = await getCollectingGoal(userId, d.collectionId, goal.id);
    assert.equal(after.paused, true);
    assert.equal(after.presetId, null);
    assert.deepEqual(after.checklistKinds, ["standard"]);
    assert.deepEqual(after.lines.map((l) => l.areaId), [d.germany]);
    assert.deepEqual(after.ladder, [{ minValue: 500, certificateStatusIds: [d.guarantee] }]);
    await setCollectingGoalPaused(userId, d.collectionId, goal.id, false);
    assert.equal((await getCollectingGoal(userId, d.collectionId, goal.id)).paused, false);
  });

  it("refuses a goal the rules or the collection do not allow", async () => {
    const make = (over: Partial<CollectingGoalInput>) =>
      createCollectingGoal(userId, d.collectionId, goalInput(d, { name: "Bad", ...over }));
    await assert.rejects(() => make({ checklistKinds: [] }), GoalScopeError);
    await assert.rejects(() => make({ name: "  " }), /Name is required/);
    await assert.rejects(
      () => make({ lines: [{ areaId: other.poland, yearFrom: null, yearTo: null, except: false, checklistKinds: null }] }),
      /area is not in this collection/
    );
    await assert.rejects(
      () => make({ lines: [{ areaId: d.poland, yearFrom: null, yearTo: null, except: true, checklistKinds: ["standard"] }] }),
      GoalScopeError
    );
    await assert.rejects(
      () => make({ ladder: [{ minValue: 200, certificateStatusIds: [other.photo] }] }),
      /certificate status is not in this collection/
    );
    await assert.rejects(() => make({ ladder: [{ minValue: -5, certificateStatusIds: [d.photo] }] }), LadderError);
    await assert.rejects(() => make({ ladder: [{ minValue: 200, certificateStatusIds: [] }] }), LadderError);
    assert.equal((await listCollectingGoals(userId, d.collectionId)).length, 2);
  });

  it("reorders", async () => {
    const [first, second] = await listCollectingGoals(userId, d.collectionId);
    await reorderCollectingGoals(userId, d.collectionId, [second.id, first.id]);
    assert.deepEqual(
      (await listCollectingGoals(userId, d.collectionId)).map((g) => g.id),
      [second.id, first.id]
    );
    await assert.rejects(() => reorderCollectingGoals(userId, d.collectionId, [first.id]), /does not match/);
  });

  it("refuses another collector's goal", async () => {
    const [goal] = await listCollectingGoals(userId, d.collectionId);
    await assert.rejects(() => listCollectingGoals(otherId, d.collectionId), DENIED);
    await assert.rejects(() => getCollectingGoal(otherId, d.collectionId, goal.id), DENIED);
    await assert.rejects(() => createCollectingGoal(otherId, d.collectionId, goalInput(d)), DENIED);
    await assert.rejects(() => updateCollectingGoal(otherId, d.collectionId, goal.id, goalInput(d)), DENIED);
    await assert.rejects(() => renameCollectingGoal(otherId, d.collectionId, goal.id, "Theirs"), DENIED);
    await assert.rejects(() => setCollectingGoalPaused(otherId, d.collectionId, goal.id, true), DENIED);
    await assert.rejects(() => reorderCollectingGoals(otherId, d.collectionId, [goal.id]), DENIED);
    await assert.rejects(() => deleteCollectingGoal(otherId, d.collectionId, goal.id), DENIED);
    await assert.rejects(() => getGoalPositions(otherId, d.collectionId, goal.id), DENIED);
    await assert.rejects(() => readGoal(otherId, d.collectionId, goal.id), DENIED);
    await assert.rejects(() => getGoalsCoveringStamps(otherId, d.collectionId, []), DENIED);
    assert.equal((await listCollectingGoals(userId, d.collectionId)).length, 2);
  });

  it("loses an area's lines with the area and a certificate status's steps with the status", async () => {
    const extra = (await prisma.collectionArea.create({ data: { collectionId: d.collectionId, name: "Danzig", parentId: d.europe } })).id;
    const signature = (
      await prisma.certificateStatus.create({
        data: { collectionId: d.collectionId, name: "Signature", abbreviation: "Sig", sortOrder: 2 },
      })
    ).id;
    const id = await createCollectingGoal(
      userId,
      d.collectionId,
      goalInput(d, {
        name: "Cascades",
        lines: [
          { areaId: extra, yearFrom: null, yearTo: null, except: false, checklistKinds: null },
          { areaId: d.poland, yearFrom: null, yearTo: null, except: false, checklistKinds: null },
        ],
        ladder: [
          { minValue: 100, certificateStatusIds: [signature] },
          { minValue: 300, certificateStatusIds: [signature, d.photo] },
        ],
      })
    );
    await prisma.collectionArea.delete({ where: { id: extra } });
    await prisma.certificateStatus.delete({ where: { id: signature } });
    const goal = await getCollectingGoal(userId, d.collectionId, id);
    assert.deepEqual(goal.lines.map((l) => l.areaId), [d.poland]);
    // The step that named only the deleted status is gone with it.
    assert.deepEqual(goal.ladder, [{ minValue: 300, certificateStatusIds: [d.photo] }]);
  });

  it("deletes a goal with its lines and its ladder", async () => {
    const goals = await listCollectingGoals(userId, d.collectionId);
    for (const goal of goals) await deleteCollectingGoal(userId, d.collectionId, goal.id);
    assert.deepEqual(await listCollectingGoals(userId, d.collectionId), []);
    assert.equal(await prisma.collectingGoalScope.count({ where: { goal: { collectionId: d.collectionId } } }), 0);
    assert.equal(await prisma.collectingGoalCertStep.count({ where: { goal: { collectionId: d.collectionId } } }), 0);
  });

  it("goes with its collection, a goal naming a preset included", async () => {
    const doomed = await seedCollection(userId, "goal-doomed");
    const presetId = await createConditionPreset(userId, doomed.collectionId, {
      name: "Mint first",
      tiers: [[doomed.mnh], [doomed.used]],
      goodEnoughTiers: 1,
    });
    await createCollectingGoal(
      userId,
      doomed.collectionId,
      goalInput(doomed, { presetId, ladder: [{ minValue: 200, certificateStatusIds: [doomed.photo] }] })
    );
    await prisma.collection.delete({ where: { id: doomed.collectionId } });
    assert.equal(await prisma.conditionPreset.count({ where: { collectionId: doomed.collectionId } }), 0);
    assert.equal(await prisma.collectingGoal.count({ where: { collectionId: doomed.collectionId } }), 0);
  });
});

describe("certificate requirement sets (#3171)", () => {
  let userId: string, otherId: string;
  let d: Dictionary, other: Dictionary;

  before(async () => {
    userId = await seedUser("certset");
    otherId = await seedUser("certset-other");
    d = await seedCollection(userId, "certset");
    other = await seedCollection(otherId, "certset-other");
  });
  after(async () => {
    await cleanupUser(userId);
    await cleanupUser(otherId);
  });

  it("stores a set with its ladder, in the dragged order, and refuses a clash or a foreign status", async () => {
    assert.deepEqual(await listCertificatePresets(userId, d.collectionId), []);
    const standard = await createCertificatePreset(userId, d.collectionId, {
      name: " Standard certificates ",
      ladder: [
        { minValue: 1000, certificateStatusIds: [d.photo] },
        { minValue: 100, certificateStatusIds: [d.guarantee] },
      ],
    });
    const expensive = await createCertificatePreset(userId, d.collectionId, {
      name: "Expensive only",
      ladder: [{ minValue: 2000, certificateStatusIds: [d.photo] }],
    });
    const sets = await listCertificatePresets(userId, d.collectionId);
    assert.deepEqual(
      sets.map((s) => [s.id, s.name, s.ladder, s.goals]),
      [
        [
          standard,
          "Standard certificates",
          [
            { minValue: 100, certificateStatusIds: [d.guarantee] },
            { minValue: 1000, certificateStatusIds: [d.photo] },
          ],
          [],
        ],
        [expensive, "Expensive only", [{ minValue: 2000, certificateStatusIds: [d.photo] }], []],
      ]
    );
    await reorderCertificatePresets(userId, d.collectionId, [expensive, standard]);
    assert.deepEqual((await listCertificatePresets(userId, d.collectionId)).map((s) => s.id), [expensive, standard]);

    await assert.rejects(
      () => createCertificatePreset(userId, d.collectionId, { name: "Expensive only", ladder: [] }),
      CertificatePresetNameTakenError
    );
    await assert.rejects(
      () => createCertificatePreset(userId, d.collectionId, {
        name: "Foreign",
        ladder: [{ minValue: 1, certificateStatusIds: [other.photo] }],
      }),
      /not in this collection/
    );
    await assert.rejects(() => listCertificatePresets(otherId, d.collectionId), DENIED);
    await assert.rejects(() => deleteCertificatePreset(otherId, d.collectionId, standard), DENIED);
  });

  it("a goal on a set reads the set's ladder and keeps no rows of its own", async () => {
    const [, standard] = await listCertificatePresets(userId, d.collectionId);
    const goalId = await createCollectingGoal(
      userId,
      d.collectionId,
      goalInput(d, {
        name: "On the set",
        certPresetId: standard.id,
        // Ignored: a goal on a set has no ladder of its own.
        ladder: [{ minValue: 5, certificateStatusIds: [d.guarantee] }],
      })
    );
    const goal = await getCollectingGoal(userId, d.collectionId, goalId);
    assert.equal(goal.certPresetId, standard.id);
    assert.equal(goal.certPresetName, "Standard certificates");
    assert.deepEqual(goal.ladder, standard.ladder);
    assert.equal(await prisma.collectingGoalCertStep.count({ where: { goalId } }), 0);
    // The set names the goals that use it.
    assert.deepEqual(
      (await listCertificatePresets(userId, d.collectionId)).find((s) => s.id === standard.id)?.goals,
      [{ id: goalId, name: "On the set" }]
    );
    // A set from another collection is refused.
    const foreign = await createCertificatePreset(otherId, other.collectionId, { name: "Theirs", ladder: [] });
    await assert.rejects(
      () => createCollectingGoal(userId, d.collectionId, goalInput(d, { name: "Foreign set", certPresetId: foreign })),
      /certificate requirement set is not in this collection/
    );
  });

  it("changing a set changes every goal that names it, at once", async () => {
    const [, standard] = await listCertificatePresets(userId, d.collectionId);
    const second = await createCollectingGoal(
      userId,
      d.collectionId,
      goalInput(d, { name: "Also on the set", certPresetId: standard.id })
    );
    await updateCertificatePreset(userId, d.collectionId, standard.id, {
      name: "Standard certificates",
      ladder: [{ minValue: 300, certificateStatusIds: [d.photo, d.guarantee] }],
    });
    const onSet = (await listCollectingGoals(userId, d.collectionId)).filter((g) => g.certPresetId === standard.id);
    assert.deepEqual(onSet.map((g) => g.name), ["On the set", "Also on the set"]);
    for (const goal of onSet) {
      assert.deepEqual(goal.ladder, [{ minValue: 300, certificateStatusIds: [d.guarantee, d.photo] }]);
    }
    assert.ok(onSet.some((g) => g.id === second));
  });

  it("refuses to delete a set in use, and deletes it once no goal names it", async () => {
    const [, standard] = await listCertificatePresets(userId, d.collectionId);
    await assert.rejects(() => deleteCertificatePreset(userId, d.collectionId, standard.id), (err: unknown) => {
      assert.ok(err instanceof CertificatePresetInUseError);
      assert.deepEqual(err.goalNames, ["On the set", "Also on the set"]);
      return true;
    });
    // Both goals move to their own rows (one) or none (the other); then the set goes.
    for (const goal of (await listCollectingGoals(userId, d.collectionId)).filter((g) => g.certPresetId === standard.id)) {
      await updateCollectingGoal(
        userId,
        d.collectionId, goal.id,
        goalInput(d, {
          name: goal.name,
          certPresetId: null,
          ladder: goal.name === "On the set" ? [{ minValue: 50, certificateStatusIds: [d.guarantee] }] : [],
        })
      );
    }
    await deleteCertificatePreset(userId, d.collectionId, standard.id);
    const goals = await listCollectingGoals(userId, d.collectionId);
    assert.deepEqual(
      goals.map((g) => [g.name, g.certPresetId, g.certPresetName, g.ladder]),
      [
        ["On the set", null, null, [{ minValue: 50, certificateStatusIds: [d.guarantee] }]],
        ["Also on the set", null, null, []],
      ]
    );
  });

  it("a goal with its own rows reads them exactly as before", async () => {
    const id = await createCollectingGoal(
      userId,
      d.collectionId,
      goalInput(d, { name: "Own rows", ladder: [{ minValue: 700, certificateStatusIds: [d.photo] }] })
    );
    const goal = await getCollectingGoal(userId, d.collectionId, id);
    assert.equal(goal.certPresetId, null);
    assert.equal(goal.certPresetName, null);
    assert.deepEqual(goal.ladder, [{ minValue: 700, certificateStatusIds: [d.photo] }]);
  });
});

describe("collecting goals — the reads (#3124)", () => {
  let userId: string;
  let d: Dictionary;
  let catalogNameId: string;
  // 226 is an umbrella with the variants 226x and 226y; 227 and 300 are plain; 400 is German.
  let s226: string, s226x: string, s226y: string, s227: string, s300: string, s400: string, stray: string;
  let listStandard: string, listSpecialised: string, listLater: string, listGerman: string;
  let copy226y: string, copy227: string;

  before(async () => {
    userId = await seedUser("reads");
    // The base currency is not the catalogue's: a threshold is compared in the collection's own.
    d = await seedCollection(userId, "reads", "PLN");
    const { collectionId } = d;
    await prisma.exchangeRate.createMany({
      // The stored snapshot is a table against the euro, the euro's own row included.
      data: [
        { collectionId, fromCurrency: "EUR", toCurrency: "EUR", rate: 1, fetchedAt: new Date() },
        { collectionId, fromCurrency: "EUR", toCurrency: "PLN", rate: 4, fetchedAt: new Date() },
      ],
    });
    const vendor = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    catalogNameId = (
      await prisma.catalogName.create({ data: { vendorId: vendor.id, name: "Michel Europa", currency: "EUR" } })
    ).id;
    await prisma.catalogEdition.create({ data: { catalogNameId, year: 2025 } });
    await prisma.collectionArea.updateMany({
      where: { id: { in: [d.poland, d.germany] } },
      data: { primaryCatalogNameId: catalogNameId },
    });
    const variantSubtypeId = (
      await prisma.stampSubtype.create({
        data: { collectionId, name: "Paper", actsAsVariant: true, isDefault: true, sortOrder: 0 },
      })
    ).id;

    let issueNo = 9700;
    const issue = async (areaId: string, name: string, year: number) =>
      (await prisma.issue.create({ data: { collectionId, issueNo: issueNo++, collectionAreaId: areaId, name, year } })).id;
    const stamp = async (areaId: string, number: string, issuedYear: number, parentId?: string) =>
      (
        await prisma.stamp.create({
          data: {
            collectionId,
            name: number,
            issuedYear,
            parentId,
            subtypeId: parentId ? variantSubtypeId : undefined,
            catalogNumbers: { create: [{ catalogVendorId: vendor.id, number }] },
            stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
          },
        })
      ).id;
    const checklist = async (issueId: string, name: string, stampIds: string[], kind = "standard") => {
      await prisma.issueMember.createMany({
        data: stampIds.map((stampId, i) => ({ issueId, stampId, sortOrder: i })),
        skipDuplicates: true,
      });
      return (
        await prisma.checklist.create({
          data: { collectionId, issueId, name, kind, stamps: { create: stampIds.map((stampId, i) => ({ stampId, sortOrder: i })) } },
        })
      ).id;
    };

    const issueA = await issue(d.poland, "Definitives", 1925);
    const issueB = await issue(d.poland, "Reconstruction", 1950);
    const issueG = await issue(d.germany, "Posthorn", 1925);
    s226 = await stamp(d.poland, "226", 1925);
    s226x = await stamp(d.poland, "226x", 1925, s226);
    s226y = await stamp(d.poland, "226y", 1925, s226);
    s227 = await stamp(d.poland, "227", 1925);
    s300 = await stamp(d.poland, "300", 1950);
    s400 = await stamp(d.germany, "400", 1925);
    // In Poland and on no checklist at all.
    stray = await stamp(d.poland, "999", 1925);

    listStandard = await checklist(issueA, "Basic", [s226, s227]);
    listSpecialised = await checklist(issueA, "Papers", [s226x, s226y, s227], "specialised");
    listLater = await checklist(issueB, "Basic", [s300]);
    listGerman = await checklist(issueG, "Basic", [s400]);

    const copy = async (stampId: string, conditionId: string, flags: { inCollection?: boolean; forSale?: boolean } = { inCollection: true }) =>
      (
        await createItem(userId, collectionId, {
          stampId,
          conditionId,
          inCollection: flags.inCollection ?? false,
          forSale: flags.forSale ?? false,
          deliveryState: "delivered",
        })
      ).id;
    copy226y = await copy(s226y, d.mnh);
    copy227 = await copy(s227, d.used);
    // For sale only: held, and not in the collection.
    await copy(s300, d.mnh, { forSale: true });
    await copy(s400, d.mnh);
  });

  after(async () => cleanupUser(userId));

  it("says nothing while no goal is defined", async () => {
    const covering = await getGoalsCoveringStamps(userId, d.collectionId, [s226y, s227]);
    assert.deepEqual(covering.goals, []);
    assert.deepEqual([...covering.byStamp], [
      [s226y, []],
      [s227, []],
    ]);
    const readings = await readGoalsForStamps(userId, d.collectionId, [s226y]);
    assert.deepEqual(readings.goals, []);
  });

  it("counts a scope for its editor: positions, stamps on no counted checklist, stamps with no year (#3125)", async () => {
    const { collectionId } = d;
    // A Polish stamp with no year, on no checklist.
    const undated = (
      await prisma.stamp.create({
        data: {
          collectionId,
          name: "undated",
          issuedYear: null,
          stampAreaLinks: { create: [{ collectionAreaId: d.poland, isPrimary: true }] },
        },
      })
    ).id;
    const line = (over: Partial<CollectingGoalInput["lines"][number]> = {}) => ({
      areaId: d.poland,
      yearFrom: null,
      yearTo: null,
      except: false,
      checklistKinds: null,
      ...over,
    });
    const count = async (checklistKinds: ChecklistKind[], lines: CollectingGoalInput["lines"]) => {
      const counters = await getGoalScopeCounters(userId, collectionId, { checklistKinds, lines });
      // A scope of no lines has no figure, so no list to open.
      if (lines.length === 0) return counters;
      // The Stamps list opened from a figure holds as many stamps as the figure says (#3619): of the
      // whole scope and of each line, for every scope counted here.
      const listed = (at: number | null) =>
        countStamps(userId, collectionId, { gap: gapOf(checklistKinds, lines, at) });
      assert.equal(await listed(null), counters.uncounted);
      for (const [i, one] of counters.lines.entries()) assert.equal(await listed(i), one.uncounted, `line ${i}`);
      return counters;
    };
    // Through the address, as the link carries it.
    const gapOf = (checklistKinds: ChecklistKind[], lines: CollectingGoalInput["lines"], at: number | null) => {
      const gap = readGapFilter(
        gapFilterValue({
          checklistKinds,
          lines: lines.map((l) => ({ ...l, checklistKinds: l.checklistKinds as ChecklistKind[] | null })),
          line: at,
        })
      );
      assert.ok(gap);
      return gap;
    };

    try {
      // Standard checklists over all of Poland: 226, 227 and 300 are positions. The variants answer
      // 226's position, so only the stray stamp and the undated one are on no counted checklist; a
      // line without years holds the undated stamp, so it has no *no year* figure.
      assert.deepEqual(await count(["standard"], [line()]), {
        positions: 3,
        stamps: 3,
        uncounted: 2,
        lines: [{ uncounted: 2, noYear: null }],
      });
      // The same figure the goal's own positions give once it is saved.
      const saved = await createCollectingGoal(userId, collectionId, goalInput(d, { name: "Counted", lines: [line()] }));
      assert.equal((await getGoalPositions(userId, collectionId, saved)).length, 3);
      await deleteCollectingGoal(userId, collectionId, saved);

      // And they are those stamps, on the list and on both of its facet rails; a scope of another
      // collection's area keeps nothing.
      const gap = gapOf(["standard"], [line()], null);
      const listed = await listStampsPaginated(userId, collectionId, { gap, pageSize: 50 });
      const listedIds = listed.items.map((s) => s.id);
      assert.equal(listedIds.length, 2);
      assert.ok(listedIds.includes(undated));
      assert.ok(![s226, s226x, s226y, s227, s300].some((id) => listedIds.includes(id)));
      const total = (rows: { count: number }[]) => rows.reduce((sum, row) => sum + row.count, 0);
      assert.equal(total(await listStampYearFacets(userId, collectionId, { gap })), 2);
      assert.equal(total(await listStampAreaFacets(userId, collectionId, { gap })), 2);
      assert.equal(await countStamps(userId, collectionId, { gap: gapOf(["standard"], [line({ areaId: "elsewhere" })], 0) }), 0);

      // Specialised checklists, 1925 only: the two variants and 227. The umbrella 226 is named on
      // no specialised checklist, nor is the stray stamp; the undated stamp falls outside the years.
      assert.deepEqual(await count(["specialised"], [line({ yearFrom: 1925, yearTo: 1925 })]), {
        positions: 3,
        stamps: 3,
        uncounted: 2,
        lines: [{ uncounted: 2, noYear: 1 }],
      });

      // An except line removes 1950 and brings nothing in; with years, it does not remove the
      // undated stamp, and says so.
      assert.deepEqual(await count(["standard"], [line(), line({ yearFrom: 1950, yearTo: 1950, except: true })]), {
        positions: 2,
        stamps: 2,
        uncounted: 2,
        lines: [
          { uncounted: 2, noYear: null },
          { uncounted: 0, noYear: 1 },
        ],
      });

      // A line with its own choice of checklists: Germany on specialised ones, where 400 is named
      // on none. A stamp held by two lines is counted once for the goal.
      assert.deepEqual(
        await count(["standard"], [line(), line({ yearFrom: 1925, yearTo: 1925 }), line({ areaId: d.germany, checklistKinds: ["specialised"] })]),
        {
          positions: 3,
          stamps: 3,
          uncounted: 3,
          lines: [
            { uncounted: 2, noYear: null },
            { uncounted: 1, noYear: 1 },
            { uncounted: 1, noYear: null },
          ],
        }
      );

      // The parent area reaches its sub-areas.
      assert.equal((await count(["standard"], [line({ areaId: d.europe })])).positions, 4);
      // No line yet: nothing to count.
      assert.deepEqual(await count(["standard"], []), { positions: 0, stamps: 0, uncounted: 0, lines: [] });

      // What cannot be saved is refused in the same words, and another collector's collection is
      // not counted at all.
      await assert.rejects(count([], [line()]), GoalScopeError);
      await assert.rejects(count(["standard"], [line({ except: true, checklistKinds: ["standard"] })]), GoalScopeError);
      const stranger = await seedUser("counters-stranger");
      try {
        await assert.rejects(getGoalScopeCounters(stranger, collectionId, { checklistKinds: ["standard"], lines: [line()] }), DENIED);
      } finally {
        await cleanupUser(stranger);
      }
    } finally {
      await prisma.stamp.delete({ where: { id: undated } });
    }
  });

  it("reads the positions Completeness counts for the same checklists", async () => {
    const goalId = await createCollectingGoal(
      userId,
      d.collectionId,
      goalInput(d, {
        name: "Europe, every checklist",
        checklistKinds: ["standard", "specialised"],
        lines: [{ areaId: d.europe, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
      })
    );

    const positions = await getGoalPositions(userId, d.collectionId, goalId);
    // 227 is on two counted checklists and is one position; 999 is on none and has none.
    assert.deepEqual(positions.map((p) => p.stampId).sort(), [s226, s226x, s226y, s227, s300, s400].sort());
    assert.deepEqual(positions.find((p) => p.stampId === s227)?.checklistIds.sort(), [listStandard, listSpecialised].sort());
    assert.deepEqual(positions.find((p) => p.stampId === s400)?.checklistIds, [listGerman]);

    const reading = await readGoal(userId, d.collectionId, goalId);
    assert.deepEqual(
      Object.fromEntries(reading.positions.map((p) => [p.stampId, p.status])),
      {
        // The 226y copy fills the specialised list as itself and the standard one as 226 (#661).
        [s226]: "fine",
        [s226y]: "fine",
        [s226x]: "missing",
        [s227]: "fine",
        // Held for sale only: not in the collection.
        [s300]: "missing",
        [s400]: "fine",
      }
    );
    assert.deepEqual(reading.positions.find((p) => p.stampId === s226)?.copies.map((c) => c.itemId), [copy226y]);
    assert.deepEqual(reading.positions.find((p) => p.stampId === s226y)?.copies.map((c) => c.itemId), [copy226y]);

    // Checklist by checklist, what the goal reads is what the Completeness screen counts — it is
    // the goal's completeness (#3146).
    const required = new Map<string, number>();
    const owned = new Map<string, number>();
    for (const position of reading.positions) {
      for (const checklistId of position.checklistIds) {
        required.set(checklistId, (required.get(checklistId) ?? 0) + 1);
        if (position.status !== "missing") owned.set(checklistId, (owned.get(checklistId) ?? 0) + 1);
      }
    }
    const report = await getCompletenessReport(userId, d.collectionId, { goalId });
    assert.ok(report);
    const { summary, incomplete } = report;
    assert.equal(summary.checklists, required.size);
    // Each position once in the summary, however many checklists name it.
    assert.equal(summary.positions, reading.positions.length);
    assert.equal(summary.held, reading.positions.filter((p) => p.status !== "missing").length);
    assert.deepEqual(
      incomplete.map((c) => [c.checklistId, c.owned, c.requiredCount]).sort(),
      [
        [listSpecialised, 2, 3],
        [listLater, 0, 1],
      ].sort()
    );
    for (const c of incomplete) {
      assert.equal(owned.get(c.checklistId) ?? 0, c.owned);
      assert.equal(required.get(c.checklistId), c.requiredCount);
    }
    await deleteCollectingGoal(userId, d.collectionId, goalId);
  });

  it("covers stamps by scope and checklist kinds, batched over the stamps asked", async () => {
    const polandStandard = await createCollectingGoal(
      userId,
      d.collectionId,
      goalInput(d, { name: "Poland to 1939", lines: [{ areaId: d.poland, yearFrom: null, yearTo: 1939, except: false, checklistKinds: null }] })
    );
    const polandBoth = await createCollectingGoal(
      userId,
      d.collectionId,
      goalInput(d, {
        name: "Poland, papers too",
        checklistKinds: ["standard", "specialised"],
        lines: [{ areaId: d.europe, yearFrom: null, yearTo: null, except: false, checklistKinds: null },
          { areaId: d.germany, yearFrom: null, yearTo: null, except: true, checklistKinds: null }],
      })
    );
    const paused = await createCollectingGoal(
      userId,
      d.collectionId,
      goalInput(d, { name: "Paused", paused: true, lines: [{ areaId: d.europe, yearFrom: null, yearTo: null, except: false, checklistKinds: null }] })
    );

    const covering = await getGoalsCoveringStamps(userId, d.collectionId, [s226y, s226, s227, s300, s400, stray]);
    assert.deepEqual(covering.goals.map((g) => g.id), [polandStandard, polandBoth]);
    const of = (stampId: string) => covering.byStamp.get(stampId);
    // A copy of the variant answers 226 on the standard checklist; with papers counted it answers
    // itself first, the finest position.
    assert.deepEqual(of(s226y), [
      { goalId: polandStandard, inScope: true, positionIds: [s226] },
      { goalId: polandBoth, inScope: true, positionIds: [s226y, s226] },
    ]);
    assert.deepEqual(of(s226), [
      { goalId: polandStandard, inScope: true, positionIds: [s226] },
      { goalId: polandBoth, inScope: true, positionIds: [s226] },
    ]);
    // 300 is from 1950: outside the first goal's years.
    assert.deepEqual(of(s300), [{ goalId: polandBoth, inScope: true, positionIds: [s300] }]);
    // Germany is excepted from the second goal and never in the first.
    assert.deepEqual(of(s400), []);
    // In scope and on no checklist: no position, so nothing is missing.
    assert.deepEqual(of(stray), [
      { goalId: polandStandard, inScope: true, positionIds: [] },
      { goalId: polandBoth, inScope: true, positionIds: [] },
    ]);

    const withPaused = await getGoalsCoveringStamps(userId, d.collectionId, [s400], { includePaused: true });
    assert.deepEqual(withPaused.byStamp.get(s400), [{ goalId: paused, inScope: true, positionIds: [s400] }]);

    const readings = await readGoalsForStamps(userId, d.collectionId, [s226y, s300]);
    const both = readings.positions.get(polandBoth)!;
    assert.deepEqual([...both.keys()].sort(), [s226, s226y, s300].sort());
    // A goal of *Any format* reads each position once, in the one row null (#3173).
    assert.deepEqual(both.get(s226)?.map((r) => r.rowId), [null]);
    assert.equal(both.get(s226)?.[0].status, "fine");
    assert.deepEqual(both.get(s226)?.[0].copies.map((c) => c.itemId), [copy226y]);
    assert.deepEqual(both.get(s226)?.[0].checklistIds, [listStandard]);
    assert.equal(both.get(s300)?.[0].status, "missing");
    assert.deepEqual([...readings.positions.get(polandStandard)!.keys()], [s226]);

    const held = await getHeldCopiesForPositions(userId, d.collectionId, polandStandard, [s226, s227, s226y, s300]);
    // 226y is no position of a goal counting standard checklists only, and 300 is outside its years.
    assert.deepEqual([...held.keys()].sort(), [s226, s227].sort());
    assert.deepEqual(held.get(s227)?.[0].copies.map((c) => c.itemId), [copy227]);

    for (const id of [polandStandard, polandBoth, paused]) await deleteCollectingGoal(userId, d.collectionId, id);
  });

  it("holds for a position only copies in the collection, in hand, and not being replaced", async () => {
    const goalId = await createCollectingGoal(
      userId,
      d.collectionId,
      goalInput(d, { name: "Held", lines: [{ areaId: d.poland, yearFrom: null, yearTo: null, except: false, checklistKinds: null }] })
    );
    const heldFor = async (positionId: string) =>
      (await getHeldCopiesForPositions(userId, d.collectionId, goalId, [positionId])).get(positionId)![0];

    // On its way: listed by *You hold*, not yet held for the goal.
    const coming = await createItem(userId, d.collectionId, {
      stampId: s300,
      conditionId: d.mnh,
      inCollection: true,
      deliveryState: "in_transit",
    });
    assert.equal((await heldFor(s300)).status, "missing");
    // Being sorted with *to collection* chosen: held.
    await prisma.item.update({ where: { id: coming.id }, data: { deliveryState: "to_sort" } });
    assert.deepEqual((await heldFor(s300)).copies.map((c) => c.itemId), [coming.id]);
    assert.equal((await heldFor(s300)).status, "fine");

    // The old side of an open replacement pair is left out…
    const better = await createItem(userId, d.collectionId, {
      stampId: s227,
      conditionId: d.mnh,
      inCollection: true,
      deliveryState: "delivered",
    });
    assert.deepEqual((await heldFor(s227)).copies.map((c) => c.itemId), [copy227, better.id]);
    await recordReplacement(userId, d.collectionId, { newItemId: better.id, oldItemId: copy227 });
    assert.deepEqual((await heldFor(s227)).copies.map((c) => c.itemId), [better.id]);
    // …until the pair is moot: the new copy is gone, and the old one answers again.
    await disposeItem(userId, d.collectionId, better.id, { reason: "lost" });
    assert.deepEqual((await heldFor(s227)).copies.map((c) => c.itemId), [copy227]);

    await prisma.item.delete({ where: { id: coming.id } });
    await deleteCollectingGoal(userId, d.collectionId, goalId);
  });

  it("takes the threshold value from the reader behind the Set condition field", async () => {
    await quickSetCatalogPrices(userId, d.collectionId, s226y, d.mnh, null, [{ catalogNameId, amount: 350 }]);
    // A price with a certificate is another row: the threshold reads the one without.
    await quickSetCatalogPrices(userId, d.collectionId, s226y, d.mnh, d.photo, [{ catalogNameId, amount: 900 }]);
    await quickSetCatalogPrices(userId, d.collectionId, s227, d.used, null, [{ catalogNameId, amount: 12.5 }]);

    const values = await getGoalThresholdValues(userId, d.collectionId, [
      { stampId: s226y, conditionId: d.mnh },
      { stampId: s227, conditionId: d.used },
      { stampId: s227, conditionId: d.mnh },
      { stampId: s226y, conditionId: d.mnh },
    ]);
    assert.equal(values.size, 3);

    for (const [stampId, conditionId] of [
      [s226y, d.mnh],
      [s227, d.used],
    ]) {
      const shown = (await getQuickCatalogPriceContext(userId, d.collectionId, stampId, conditionId, null)).catalogs.find(
        (c) => c.isPrimary
      );
      assert.ok(shown?.amount);
      assert.equal(shown.currency, "EUR");
      // What the field shows, in the collection's base currency (EUR → PLN at 4).
      assert.equal(values.get(thresholdKey(stampId, conditionId)), Number(shown.amount) * 4);
    }
    assert.equal(values.get(thresholdKey(s226y, d.mnh)), 1400);
    assert.equal(values.get(thresholdKey(s227, d.used)), 50);
    // No price in that condition: no value, never zero.
    assert.equal(values.get(thresholdKey(s227, d.mnh)), null);
    assert.deepEqual([...(await getGoalThresholdValues(userId, d.collectionId, []))], []);
  });

  it("values an umbrella with no price of its own at its cheapest variant (#3145)", async () => {
    // 226 has no price; its variant 226y is worth 1,400 PLN in MNH (the test above).
    const umbrella = async (conditionId: string) =>
      (await getGoalThresholdValues(userId, d.collectionId, [{ stampId: s226, conditionId }])).get(
        thresholdKey(s226, conditionId)
      );
    assert.equal(await umbrella(d.mnh), 1400);
    // A cheaper variant is the value.
    await quickSetCatalogPrices(userId, d.collectionId, s226x, d.mnh, null, [{ catalogNameId, amount: 100 }]);
    assert.equal(await umbrella(d.mnh), 400);
    // No variant priced in that condition: still not checked.
    assert.equal(await umbrella(d.used), null);
    // The umbrella's own price, once there is one, is the value.
    await quickSetCatalogPrices(userId, d.collectionId, s226, d.mnh, null, [{ catalogNameId, amount: 500 }]);
    assert.equal(await umbrella(d.mnh), 2000);
    await prisma.stampCatalogPrice.deleteMany({ where: { stampId: { in: [s226, s226x] } } });
    assert.equal(await umbrella(d.mnh), 1400);
  });

  it("reads an older edition where the latest has nothing, and says which (#3207)", async () => {
    // A new edition of the primary catalogue, its figures not typed in yet.
    const newer = await prisma.catalogEdition.create({ data: { catalogNameId, year: 2027 } });
    try {
      const read = () =>
        getGoalThresholdReadings(userId, d.collectionId, [
          { stampId: s226y, conditionId: d.mnh },
          { stampId: s227, conditionId: d.used },
          { stampId: s227, conditionId: d.mnh },
          { stampId: s226, conditionId: d.mnh },
        ]);
      const at = (r: Awaited<ReturnType<typeof read>>, stampId: string, conditionId: string) => [
        r.values.get(thresholdKey(stampId, conditionId)),
        r.olderEditions.get(thresholdKey(stampId, conditionId)),
      ];

      // The 2025 figures answer, converted as before, and are said to be 2025's.
      let r = await read();
      assert.deepEqual(at(r, s226y, d.mnh), [1400, 2025]);
      assert.deepEqual(at(r, s227, d.used), [50, 2025]);
      // An umbrella takes its cheapest variant's value with that value's edition.
      assert.deepEqual(at(r, s226, d.mnh), [1400, 2025]);
      // Nothing on any edition: still no value, and no edition.
      assert.deepEqual(at(r, s227, d.mnh), [null, undefined]);

      // A figure on the new edition is the value, and is not marked.
      await quickSetCatalogPrices(userId, d.collectionId, s227, d.used, null, [{ catalogNameId, amount: 20 }]);
      r = await read();
      assert.deepEqual(at(r, s227, d.used), [80, undefined]);

      // A mark on the new edition is the catalogue's current word: no value, the older figure does
      // not stand in.
      await quickSetCatalogPrices(userId, d.collectionId, s226y, d.mnh, null, [{ catalogNameId, amount: "nonexistent" }]);
      r = await read();
      assert.deepEqual(at(r, s226y, d.mnh), [null, undefined]);
      assert.deepEqual(at(r, s226, d.mnh), [null, undefined]);
    } finally {
      // The rest of the suite reads the 2025 edition as the latest.
      await prisma.catalogEdition.delete({ where: { id: newer.id } });
    }
    assert.equal(
      (await getGoalThresholdValues(userId, d.collectionId, [{ stampId: s226y, conditionId: d.mnh }])).get(
        thresholdKey(s226y, d.mnh)
      ),
      1400
    );
  });

  it("judges the held copies against the goal: the certificate, then the tier, then keep this one", async () => {
    const presetId = await createConditionPreset(userId, d.collectionId, {
      name: "Mint only",
      tiers: [[d.mnh], [d.mh]],
      goodEnoughTiers: 1,
    });
    const goalId = await createCollectingGoal(
      userId,
      d.collectionId,
      goalInput(d, {
        name: "Judged",
        presetId,
        lines: [{ areaId: d.poland, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
        ladder: [{ minValue: 1000, certificateStatusIds: [d.guarantee] }],
      })
    );
    const position = async (stampId: string) =>
      (await getHeldCopiesForPositions(userId, d.collectionId, goalId, [stampId])).get(stampId)![0];

    // 226y MNH is worth 1,400 PLN and has no certificate: the 226 it fills lacks the required one.
    let p226 = await position(s226);
    assert.equal(p226.status, "without_certificate");
    assert.equal(p226.copies[0].value, 1400);
    assert.equal(p226.copies[0].judgement.lacksCertificate, true);
    assert.equal(p226.copies[0].judgement.tier, 0);

    await prisma.item.update({ where: { id: copy226y }, data: { certificateStatusId: d.guarantee } });
    assert.equal((await position(s226)).status, "fine");

    // Below the line once the tier is: MH is under a line drawn after MNH.
    await prisma.item.update({ where: { id: copy226y }, data: { conditionId: d.mh, certificateStatusId: null } });
    p226 = await position(s226);
    // No price in MH: the requirement is not checked, and that is not held against the copy.
    assert.deepEqual(p226.copies[0].judgement.certificate, { kind: "not_checked" });
    assert.equal(p226.status, "below_line");

    // A used copy is not on the preset's list: the position reads missing, and the copy is named.
    const p227 = await position(s227);
    assert.equal(p227.status, "missing");
    assert.deepEqual(p227.copies.map((c) => [c.itemId, c.judgement.offList, c.judgement.counts]), [
      [copy227, true, false],
    ]);

    // *Keep this one* reads fine in every goal, and only its owner may set it.
    await setItemKeepThisOne(userId, d.collectionId, copy227, true);
    assert.equal((await position(s227)).status, "fine");
    assert.equal((await position(s227)).copies[0].keepThisOne, true);
    const otherId = await seedUser("reads-other");
    await assert.rejects(() => setItemKeepThisOne(otherId, d.collectionId, copy227, false), DENIED);
    await prisma.user.delete({ where: { id: otherId } });
    await setItemKeepThisOne(userId, d.collectionId, copy227, false);
    assert.equal((await position(s227)).status, "missing");

    await prisma.item.update({ where: { id: copy226y }, data: { conditionId: d.mnh } });
    await deleteCollectingGoal(userId, d.collectionId, goalId);
    await deleteConditionPreset(userId, d.collectionId, presetId);
  });

  it("reads what the hint at intake needs for a run's stamps at once, and writes nothing (#3126)", async () => {
    const asked = [s226y, s227, s300, s400, stray];
    // No goal: an empty answer, and intake stays as it was.
    assert.deepEqual(await getIntakeGoalHints(userId, d.collectionId, asked), {
      baseCurrency: "",
      goals: [],
      formatNames: {},
      stamps: {},
    });

    const presetId = await createConditionPreset(userId, d.collectionId, {
      name: "Mint first",
      tiers: [[d.mnh], [d.mh], [d.used]],
      goodEnoughTiers: 1,
    });
    const goalId = await createCollectingGoal(
      userId,
      d.collectionId,
      goalInput(d, {
        name: "Hinted",
        presetId,
        checklistKinds: ["standard", "specialised"],
        lines: [{ areaId: d.poland, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
        ladder: [{ minValue: 1000, certificateStatusIds: [d.guarantee] }],
      })
    );
    const faultId = (await prisma.fault.create({ data: { collectionId: d.collectionId, name: "Thin", sortOrder: 0 } })).id;
    await prisma.itemFault.create({ data: { itemId: copy227, faultId } });

    const written = async () => ({
      items: await prisma.item.findMany({
        where: { collectionId: d.collectionId },
        orderBy: { itemNo: "asc" },
        select: { id: true, inCollection: true, forSale: true, keepThisOne: true, conditionId: true, certificateStatusId: true },
      }),
      pairs: await prisma.itemReplacement.count({ where: { collectionId: d.collectionId } }),
    });
    const before = await written();

    const hints = await getIntakeGoalHints(userId, d.collectionId, asked);
    assert.equal(hints.baseCurrency, "PLN");
    assert.deepEqual(
      hints.goals.map((g) => [g.id, g.name, g.standard.ladder.length]),
      [[goalId, "Hinted", 1]]
    );
    // One read for every stamp asked: the German stamp and the one on no checklist have no position.
    assert.deepEqual(Object.keys(hints.stamps).sort(), [s226y, s227, s300].sort());

    // The finest position naming the stamp: the variant's own, not the umbrella above it.
    const h226y = hints.stamps[s226y];
    assert.deepEqual(
      h226y.goals.map((g) => [g.goalId, g.positionId]),
      [[goalId, s226y]]
    );
    assert.deepEqual(
      h226y.goals[0].copies.map((c) => [c.itemId, c.stampId, c.conditionId, c.value, c.hasFaults]),
      [[copy226y, s226y, d.mnh, 1400, false]]
    );
    // The stamp's value in every condition a copy can be in, so the hint follows the pick; a price
    // column is not one. The catalogue's rate turns a figure typed in the step into base currency.
    assert.equal(h226y.values[d.mnh], 1400);
    assert.equal(h226y.values[d.used], null);
    assert.equal(d.priceOnly in h226y.values, false);
    assert.deepEqual(h226y.catalogue, { currency: "EUR", rate: 4 });

    const h227 = hints.stamps[s227];
    assert.deepEqual(
      h227.goals[0].copies.map((c) => [c.itemId, c.conditionId, c.value, c.hasFaults, c.keepThisOne]),
      [[copy227, d.used, 50, true, false]]
    );
    // Held for sale only: nothing fills the position.
    assert.deepEqual(hints.stamps[s300].goals[0].copies, []);

    // A hint that was only shown has written nothing.
    assert.deepEqual(await written(), before);

    /** The hint a step would draw for a copy of `stampId` in `conditionId`, from the read alone. */
    const hintFor = async (stampId: string, conditionId: string) => {
      const read = await getIntakeGoalHints(userId, d.collectionId, [stampId]);
      const stamp = read.stamps[stampId];
      return goalHint({
        standard: read.goals[0].standard,
        incoming: {
          conditionId,
          certificateStatusId: null,
          formatId: null,
          value: stamp.values[conditionId] ?? null,
          hasFaults: false,
        },
        held: stamp.goals[0].copies.map((c) => ({ ...c, replaceable: c.stampId === stampId })),
      });
    };

    assert.deepEqual((await hintFor(s300, d.mnh)).action, { kind: "to_collection" });
    // 226y MNH is worth 1,400 PLN: the goal asks a guarantee of the copy in hand, and it has none.
    const again = await hintFor(s226y, d.mnh);
    assert.equal(again.kind, "same");
    assert.equal(again.certificate.kind, "required");

    // *Replace #N* names a copy the *Replaces* button offers, and records the pair it records.
    const proposal = await hintFor(s227, d.mnh);
    assert.equal(proposal.kind, "better");
    assert.deepEqual(proposal.action, { kind: "replace", itemId: copy227, choose: false });
    assert.equal(proposal.keepMineItemId, copy227);
    const offered = await listReplaceableCopies(userId, d.collectionId, s227, null);
    assert.deepEqual(
      offered.map((c) => [c.id, c.unavailable]),
      [[copy227, null]]
    );
    const taken = await createItem(userId, d.collectionId, {
      stampId: s227,
      conditionId: d.mnh,
      inCollection: true,
      deliveryState: "delivered",
    });
    await recordReplacement(userId, d.collectionId, { newItemId: taken.id, oldItemId: copy227 });
    assert.deepEqual(
      (
        await prisma.itemReplacement.findMany({
          where: { collectionId: d.collectionId, status: "open" },
          select: { newItemId: true, oldItemId: true },
        })
      ).map((pair) => [pair.newItemId, pair.oldItemId]),
      [[taken.id, copy227]]
    );
    // The old copy is on its way out: the next piece is compared with the new one.
    const afterSwap = await hintFor(s227, d.mnh);
    assert.equal(afterSwap.kind, "same");
    assert.equal(afterSwap.against?.itemId, taken.id);
    await prisma.itemReplacement.deleteMany({ where: { collectionId: d.collectionId, newItemId: taken.id } });
    await prisma.item.delete({ where: { id: taken.id } });

    // *Keep mine* sets the marker, and that copy is not proposed for replacement again.
    await setItemKeepThisOne(userId, d.collectionId, copy227, true);
    const kept = await hintFor(s227, d.mnh);
    assert.equal(kept.kind, "kept");
    assert.equal(kept.action, null);
    assert.equal(kept.keepMineItemId, null);
    await setItemKeepThisOne(userId, d.collectionId, copy227, false);

    // A paused goal says nothing.
    await setCollectingGoalPaused(userId, d.collectionId, goalId, true);
    assert.deepEqual((await getIntakeGoalHints(userId, d.collectionId, asked)).stamps, {});

    const otherId = await seedUser("hints-other");
    await assert.rejects(() => getIntakeGoalHints(otherId, d.collectionId, asked), DENIED);
    await prisma.user.delete({ where: { id: otherId } });

    await prisma.fault.delete({ where: { id: faultId } });
    await deleteCollectingGoal(userId, d.collectionId, goalId);
    await deleteConditionPreset(userId, d.collectionId, presetId);
  });

  it("derives the stock work lists and takes their actions: suggested, to certify, keep mine (#3127)", async () => {
    const { collectionId } = d;
    // No goal: nothing is derived, and Replacements stays as it was.
    const none = await getGoalWorklists(userId, collectionId);
    assert.equal(none.hasGoals, false);
    assert.deepEqual([none.replace, none.toCollection, none.toCertify], [[], [], []]);
    assert.equal(await countCollectionCopiesOutsideGoals(userId, collectionId), null);
    assert.deepEqual(await getStackGoalBests(userId, collectionId, [{ key: "k", itemIds: [copy227] }]), {});

    const presetId = await createConditionPreset(userId, collectionId, {
      name: "Mint first",
      tiers: [[d.mnh], [d.mh], [d.used]],
      goodEnoughTiers: 1,
    });
    const goalId = await createCollectingGoal(
      userId,
      collectionId,
      goalInput(d, {
        name: "Stock",
        presetId,
        lines: [{ areaId: d.poland, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
        ladder: [{ minValue: 1000, certificateStatusIds: [d.guarantee] }],
      })
    );
    const signed = [{ id: goalId, name: "Stock" }];
    // A mint 227 held for sale: better than the used one in the collection.
    const stock227 = await createItem(userId, collectionId, {
      stampId: s227,
      conditionId: d.mnh,
      inCollection: false,
      forSale: true,
      deliveryState: "delivered",
    });
    // The 300 is held only for sale (the fixture's copy).
    const stock300 = await prisma.item.findFirstOrThrow({
      where: { collectionId, stampId: s300, forSale: true },
      select: { id: true },
    });

    const lists = await getGoalWorklists(userId, collectionId);
    assert.equal(lists.hasGoals, true);
    assert.equal(lists.baseCurrency, "PLN");
    assert.deepEqual(
      lists.replace.map((r) => [r.key, r.newCopy.id, r.oldCopy.id, r.by, r.goals]),
      [[`${stock227.id}:${copy227}`, stock227.id, copy227, "tier", signed]]
    );
    assert.deepEqual(
      lists.toCollection.map((r) => [r.key, r.copy.id, r.goals]),
      [[stock300.id, stock300.id, signed]]
    );
    // 226y MNH is worth 1,400 PLN and has no certificate; the used 227 at 50 PLN is asked nothing.
    assert.deepEqual(
      lists.toCertify.map((r) => [r.key, r.copy.id, r.goal, r.value, r.minValue, r.acceptedStatusIds]),
      [[`${goalId}:${copy226y}`, copy226y, signed[0], 1400, 1000, [d.guarantee]]]
    );
    assert.deepEqual(lists.totals, { replace: 1, toCollection: 1, toCertify: 1 });
    assert.equal(lists.notChecked, 0);
    // A copy in the collection with no price in its condition is not listed: it is counted apart.
    await prisma.item.update({ where: { id: copy226y }, data: { conditionId: d.mh } });
    const unpriced = await getGoalWorklists(userId, collectionId);
    assert.deepEqual([unpriced.toCertify.length, unpriced.notChecked], [0, 1]);
    await prisma.item.update({ where: { id: copy226y }, data: { conditionId: d.mnh } });

    // The German copy in the collection belongs to no goal; the Polish ones do.
    assert.equal(await countCollectionCopiesOutsideGoals(userId, collectionId), 1);

    // Scoped to the collection's owner.
    const otherId = await seedUser("worklists-other");
    await assert.rejects(() => getGoalWorklists(otherId, collectionId), DENIED);
    await assert.rejects(() => countCollectionCopiesOutsideGoals(otherId, collectionId), DENIED);
    await assert.rejects(
      () => acceptGoalReplacement(otherId, collectionId, { newItemId: stock227.id, oldItemId: copy227 }),
      DENIED
    );
    await prisma.user.delete({ where: { id: otherId } });

    // The duplicate review's hint: among two collection copies of one stamp, the one the goal ranks
    // best — and nothing for a stack the goal does not tell apart or does not cover.
    const twin = await createItem(userId, collectionId, {
      stampId: s227,
      conditionId: d.mnh,
      inCollection: true,
      deliveryState: "delivered",
    });
    const german = await prisma.item.findFirstOrThrow({ where: { collectionId, stampId: s400 }, select: { id: true } });
    assert.deepEqual(
      await getStackGoalBests(userId, collectionId, [
        { key: "227", itemIds: [copy227, twin.id] },
        { key: "alone", itemIds: [copy226y] },
        { key: "german", itemIds: [german.id] },
      ]),
      { "227": [{ goal: signed[0], itemIds: [twin.id] }] }
    );
    await prisma.item.delete({ where: { id: twin.id } });

    // *Keep mine* marks the held copy, and the row is gone for good — on this read and the next.
    await setItemKeepThisOne(userId, collectionId, copy227, true);
    assert.deepEqual((await getGoalWorklists(userId, collectionId)).replace, []);
    assert.deepEqual((await getGoalWorklists(userId, collectionId)).replace, []);
    await setItemKeepThisOne(userId, collectionId, copy227, false);
    assert.equal((await getGoalWorklists(userId, collectionId)).replace.length, 1);

    // Taking the suggestion records the pair the *Replaces* button records, and the copy from stock
    // takes the replacing copy's disposition: *In collection* alone. Nothing else moves.
    await acceptGoalReplacement(userId, collectionId, { newItemId: stock227.id, oldItemId: copy227 });
    assert.deepEqual(
      (
        await prisma.itemReplacement.findMany({
          where: { collectionId, status: "open" },
          select: { newItemId: true, oldItemId: true },
        })
      ).map((pair) => [pair.newItemId, pair.oldItemId]),
      [[stock227.id, copy227]]
    );
    assert.deepEqual(
      await prisma.item.findUniqueOrThrow({
        where: { id: stock227.id },
        select: { inCollection: true, forSale: true, forTrade: true },
      }),
      { inCollection: true, forSale: false, forTrade: false }
    );
    assert.deepEqual(
      await prisma.item.findUniqueOrThrow({ where: { id: copy227 }, select: { inCollection: true, forSale: true } }),
      { inCollection: true, forSale: false }
    );
    // The suggestion was derived, so it is gone — and a pair already open is refused, not doubled.
    assert.deepEqual((await getGoalWorklists(userId, collectionId)).replace, []);
    await assert.rejects(() =>
      acceptGoalReplacement(userId, collectionId, { newItemId: stock227.id, oldItemId: copy227 })
    );

    // *To collection* moves the disposition, and the position is no longer held only in stock.
    await moveCopyToCollection(userId, collectionId, stock300.id);
    assert.deepEqual(
      await prisma.item.findUniqueOrThrow({
        where: { id: stock300.id },
        select: { inCollection: true, forSale: true, forTrade: true },
      }),
      { inCollection: true, forSale: false, forTrade: false }
    );
    assert.deepEqual((await getGoalWorklists(userId, collectionId)).toCollection, []);
    await assert.rejects(() => moveCopyToCollection(userId, collectionId, "no-such-copy"), /Copy not found/);

    await prisma.itemReplacement.deleteMany({ where: { collectionId } });
    await prisma.item.delete({ where: { id: stock227.id } });
    await prisma.item.update({ where: { id: stock300.id }, data: { inCollection: false, forSale: true } });
    await deleteCollectingGoal(userId, collectionId, goalId);
    await deleteConditionPreset(userId, collectionId, presetId);
  });
});

// The board, the Goal filter and the goal mark (#3128): one reading three ways. The board counts a
// goal's positions by status, the four lists narrow to the positions reading a status, and the mark
// says the status of the position a row's stamp answers — so they are held against one another.
describe("collecting goals — the board, the Goal filter and the mark (#3128)", () => {
  let userId: string;
  let d: Dictionary;
  // p1 is an umbrella with the variant p1x; p2, p3 and p5 are plain; p4 is later; g1 is German; the
  // stray is in Poland and on no checklist.
  let p1: string, p1x: string, p2: string, p3: string, p4: string, p5: string, g1: string, stray: string;
  let issueA: string, issueB: string, issueG: string;
  let basicA: string, papers: string, basicB: string;
  let c1x: string, c2: string, c3: string, c5: string, stock4: string;
  let presetId: string;
  let goalId: string;

  const STATUSES: GoalFilterStatus[] = ["any", "missing", "below_line", "without_certificate", "fine"];

  before(async () => {
    userId = await seedUser("board");
    d = await seedCollection(userId, "board", "PLN");
    const { collectionId } = d;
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
      where: { id: { in: [d.poland, d.germany] } },
      data: { primaryCatalogNameId: catalogNameId },
    });
    const variantSubtypeId = (
      await prisma.stampSubtype.create({
        data: { collectionId, name: "Paper", actsAsVariant: true, isDefault: true, sortOrder: 0 },
      })
    ).id;

    let issueNo = 9800;
    const issue = async (areaId: string, name: string, year: number) =>
      (await prisma.issue.create({ data: { collectionId, issueNo: issueNo++, collectionAreaId: areaId, name, year } })).id;
    const stamp = async (areaId: string, number: string, issuedYear: number, parentId?: string) =>
      (
        await prisma.stamp.create({
          data: {
            collectionId,
            name: number,
            issuedYear,
            parentId,
            subtypeId: parentId ? variantSubtypeId : undefined,
            catalogNumbers: { create: [{ catalogVendorId: vendor.id, number }] },
            stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
          },
        })
      ).id;
    const checklist = async (issueId: string, name: string, stampIds: string[], kind = "standard") => {
      await prisma.issueMember.createMany({
        data: stampIds.map((stampId, i) => ({ issueId, stampId, sortOrder: i })),
        skipDuplicates: true,
      });
      return (
        await prisma.checklist.create({
          data: { collectionId, issueId, name, kind, stamps: { create: stampIds.map((stampId, i) => ({ stampId, sortOrder: i })) } },
        })
      ).id;
    };

    issueA = await issue(d.poland, "Definitives", 1925);
    issueB = await issue(d.poland, "Reconstruction", 1950);
    issueG = await issue(d.germany, "Posthorn", 1925);
    p1 = await stamp(d.poland, "1", 1925);
    p1x = await stamp(d.poland, "1x", 1925, p1);
    p2 = await stamp(d.poland, "2", 1925);
    p3 = await stamp(d.poland, "3", 1925);
    p5 = await stamp(d.poland, "5", 1925);
    p4 = await stamp(d.poland, "4", 1950);
    g1 = await stamp(d.germany, "100", 1925);
    stray = await stamp(d.poland, "999", 1925);

    basicA = await checklist(issueA, "Basic", [p1, p2, p3, p5]);
    papers = await checklist(issueA, "Papers", [p1x], "specialised");
    basicB = await checklist(issueB, "Basic", [p4]);
    await checklist(issueG, "Basic", [g1]);

    const copy = async (stampId: string, conditionId: string, inCollection = true) =>
      (
        await createItem(userId, collectionId, {
          stampId,
          conditionId,
          inCollection,
          forSale: !inCollection,
          deliveryState: "delivered",
        })
      ).id;
    // The variant, mint: it fills the specialised list as itself and the basic one as its umbrella.
    c1x = await copy(p1x, d.mnh);
    // Used is on the goal's list, below its line.
    c2 = await copy(p2, d.used);
    // A first day cover is off the goal's list: Completeness holds it, the goal does not.
    c3 = await copy(p3, d.fdc);
    // Mint and worth 1,400 PLN with no certificate.
    c5 = await copy(p5, d.mnh);
    // In stock, not in the collection.
    stock4 = await copy(p4, d.mnh, false);
    // In the collection, and outside the goal.
    await copy(g1, d.mnh);
    await quickSetCatalogPrices(userId, collectionId, p5, d.mnh, null, [{ catalogNameId, amount: 350 }]);

    presetId = await createConditionPreset(userId, collectionId, {
      name: "Mint first",
      tiers: [[d.mnh], [d.mh], [d.used]],
      goodEnoughTiers: 2,
    });
    goalId = await createCollectingGoal(
      userId,
      collectionId,
      goalInput(d, {
        name: "Poland, papers too",
        presetId,
        checklistKinds: ["standard", "specialised"],
        lines: [{ areaId: d.poland, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
        ladder: [{ minValue: 1000, certificateStatusIds: [d.guarantee] }],
      })
    );
  });

  after(async () => {
    // An auction sale's and a trade's lines hold their stamps (`Restrict`): they go first.
    await prisma.auctionSale.deleteMany({ where: { collectionId: d.collectionId } });
    await prisma.trade.deleteMany({ where: { collectionId: d.collectionId } });
    await cleanupUser(userId);
  });

  const stampsOf = async (status: GoalFilterStatus) =>
    (await listStampsPaginated(userId, d.collectionId, { goal: { goalId, status }, pageSize: 200 })).items
      .map((row) => row.id)
      .sort();
  const sorted = (ids: string[]) => [...ids].sort();

  it("counts each goal's positions by status", async () => {
    const reading = await readGoal(userId, d.collectionId, goalId);
    assert.deepEqual(
      Object.fromEntries(reading.positions.map((p) => [p.stampId, p.status])),
      {
        [p1]: "fine",
        [p1x]: "fine",
        [p2]: "below_line",
        [p3]: "missing",
        [p4]: "missing",
        [p5]: "without_certificate",
      }
    );
    // The variant is a position through the specialised list only.
    assert.deepEqual(reading.positions.find((p) => p.stampId === p1x)?.checklistIds, [papers]);
    assert.deepEqual(await getGoalBoard(userId, d.collectionId), [
      {
        goalId,
        positions: 6,
        stamps: 6,
        counts: { fine: 2, below_line: 1, without_certificate: 1, missing: 2 },
        rows: [],
      },
    ]);
    await assert.rejects(() => getGoalBoard("someone-else", d.collectionId), DENIED);
  });

  it("reads each goal of the board over its own areas, kinds and years, as if it were alone (#3634)", async () => {
    const line = (areaId: string, over = {}) => ({
      areaId,
      yearFrom: null,
      yearTo: null,
      except: false,
      checklistKinds: null,
      ...over,
    });
    const goal = (name: string, over: Partial<CollectingGoalInput>) =>
      createCollectingGoal(userId, d.collectionId, goalInput(d, { name, presetId, ...over }));
    // Together they reach every area and both kinds, which is what the one query reads.
    const wanted = new Map([
      [goalId, [p1, p1x, p2, p3, p4, p5]],
      [await goal("Germany", { lines: [line(d.germany)] }), [g1]],
      [await goal("Papers", { checklistKinds: ["specialised"], lines: [line(d.poland)] }), [p1x]],
      [await goal("Poland after 1945", { lines: [line(d.poland, { yearFrom: 1945 })] }), [p4]],
      [
        await goal("Europe but Poland", { lines: [line(d.europe), line(d.poland, { except: true })] }),
        [g1],
      ],
    ]);
    const board = await getGoalBoard(userId, d.collectionId);
    assert.equal(board.length, wanted.size);
    for (const row of board) {
      const { positions } = await readGoal(userId, d.collectionId, row.goalId);
      assert.deepEqual(sorted(positions.map((p) => p.stampId)), sorted(wanted.get(row.goalId)!));
      assert.equal(row.positions, positions.length);
      for (const status of ["fine", "below_line", "without_certificate", "missing"] as const) {
        assert.equal(row.counts[status], positions.filter((p) => p.status === status).length, status);
      }
    }
    await prisma.collectingGoal.deleteMany({ where: { id: { in: [...wanted.keys()].filter((id) => id !== goalId) } } });
  });

  it("lists under a goal and a status exactly the stamps the board counts — Stamps, Issues, Copies", async () => {
    const reading = await readGoal(userId, d.collectionId, goalId);
    const [row] = await getGoalBoard(userId, d.collectionId);
    const issueOf = new Map([
      [p1, issueA],
      [p1x, issueA],
      [p2, issueA],
      [p3, issueA],
      [p5, issueA],
      [p4, issueB],
    ]);

    for (const status of STATUSES) {
      const positions = reading.positions.filter((p) => status === "any" || p.status === status);
      const expected = sorted(positions.map((p) => p.stampId));
      const figure = status === "any" ? row.positions : row.counts[status];
      assert.equal(expected.length, figure, status);

      // Stamps: the positions themselves, and the count the agent API totals by.
      assert.deepEqual(await stampsOf(status), expected, `stamps: ${status}`);
      assert.equal(await countStamps(userId, d.collectionId, { goal: { goalId, status } }), figure);

      // Issues: those holding one of them.
      const issues = sorted([...new Set(expected.map((id) => issueOf.get(id)!))]);
      assert.deepEqual(sorted(await listIssueIds(userId, d.collectionId, { goal: { goalId, status } })), issues, `issues: ${status}`);
      assert.equal(await countIssues(userId, d.collectionId, { goal: { goalId, status } }), issues.length);

      // Copies: in the collection, the copies the goal reads for those positions.
      const copies = sorted([...new Set(positions.flatMap((p) => p.copies.map((c) => c.itemId)))]);
      assert.deepEqual(
        sorted(await filterItemIds(userId, d.collectionId, { goal: { goalId, status }, inCollection: true })),
        copies,
        `copies: ${status}`
      );
    }

    // Pinned, so the loop above cannot pass on an empty reading.
    assert.deepEqual(await stampsOf("fine"), sorted([p1, p1x]));
    assert.deepEqual(await stampsOf("missing"), sorted([p3, p4]));
    assert.deepEqual(
      sorted(await filterItemIds(userId, d.collectionId, { goal: { goalId, status: "any" }, inCollection: true })),
      sorted([c1x, c2, c3, c5])
    );
    // The filter narrows by the copy's stamp, so the other filters keep working beside it: without
    // the disposition, a missing position shows the copy held for it in stock.
    assert.deepEqual(
      sorted(await filterItemIds(userId, d.collectionId, { goal: { goalId, status: "missing" } })),
      sorted([c3, stock4])
    );
    // Area and years narrow beside it.
    assert.deepEqual(
      (await listStampsPaginated(userId, d.collectionId, { goal: { goalId, status: "any" }, year: 1950, pageSize: 200 })).items.map((r) => r.id),
      [p4]
    );
  });

  it("counts Completeness for the goal only, by its own rules, whole or by line (#3146)", async () => {
    const reading = await readGoal(userId, d.collectionId, goalId);
    const report = await getCompletenessReport(userId, d.collectionId, { goalId });
    assert.ok(report);
    assert.equal(report.goal.id, goalId);
    assert.equal(report.line, null);
    // The board's figures, by construction.
    const board = (await getGoalBoard(userId, d.collectionId)).find((row) => row.goalId === goalId);
    assert.ok(board);
    assert.equal(report.summary.positions, board.positions);
    assert.deepEqual(report.summary.statuses, board.counts);
    assert.equal(report.summary.positions, reading.positions.length);
    assert.equal(
      report.summary.held,
      reading.positions.filter((p) => p.status !== "missing").length
    );
    // The first day cover on 3 is held, but the goal's list leaves its condition out: missing here.
    assert.equal(report.summary.statuses.missing, 2);
    assert.deepEqual(
      report.incomplete.map((c) => [c.checklistId, c.owned, c.requiredCount]).sort(),
      [
        [basicA, 3, 4],
        [basicB, 0, 1],
      ].sort()
    );
    // The missing stamps of one checklist: the goal's missing positions on it, by catalogue number.
    const missingOnB = await getChecklistMissingStamps(userId, d.collectionId, basicB, { goalId });
    assert.equal(missingOnB.length, 1);
    assert.deepEqual(await getChecklistMissingStamps(userId, d.collectionId, papers, { goalId }), []);

    // One line of the goal: only the positions it holds.
    const goal = (await listCollectingGoals(userId, d.collectionId)).find((g) => g.id === goalId)!;
    const own = goal.lines.filter((l) => !l.except);
    for (const line of own) {
      const byLine = await getCompletenessReport(userId, d.collectionId, { goalId, lineId: line.id });
      assert.ok(byLine);
      assert.equal(byLine.line?.id, line.id);
      assert.ok(byLine.summary.positions <= report.summary.positions);
    }
    // The goal page's per-line figures (#3259): every own line in order, each the report's for it.
    const lineBoard = await getGoalLineBoard(userId, d.collectionId, goalId);
    assert.ok(lineBoard);
    assert.deepEqual(lineBoard.map((l) => l.lineId), own.map((l) => l.id));
    for (const row of lineBoard) {
      const byLine = await getCompletenessReport(userId, d.collectionId, { goalId, lineId: row.lineId });
      assert.equal(row.positions, byLine?.summary.positions);
      assert.deepEqual(row.counts, byLine?.summary.statuses);
    }
    assert.equal(await getGoalLineBoard(userId, d.collectionId, "nope"), null);
    // An except line, a line of nothing, a goal of nothing: no report.
    for (const line of goal.lines.filter((l) => l.except)) {
      assert.equal(await getCompletenessReport(userId, d.collectionId, { goalId, lineId: line.id }), null);
    }
    assert.equal(await getCompletenessReport(userId, d.collectionId, { goalId, lineId: "nope" }), null);
    assert.equal(await getCompletenessReport(userId, d.collectionId, { goalId: "nope" }), null);
    // Another collector's goal is not read.
    const stranger = await seedUser("completeness-stranger");
    try {
      await assert.rejects(getCompletenessReport(stranger, d.collectionId, { goalId }), DENIED);
    } finally {
      await cleanupUser(stranger);
    }
  });

  it("counts the Overview's coverage per goal, by the board's figures, never by area (#3156)", async () => {
    const { coverage } = await getOverviewProgress(userId, d.collectionId);
    const board = await getGoalBoard(userId, d.collectionId);
    const goals = await prisma.collectingGoal.findMany({
      where: { collectionId: d.collectionId },
      select: { id: true, paused: true },
    });
    const paused = new Set(goals.filter((g) => g.paused).map((g) => g.id));
    // Every goal that speaks and has a position is a row, with the board's own figures.
    const expected = board.filter((row) => !paused.has(row.goalId) && row.positions > 0);
    assert.deepEqual(
      coverage.goals.map((g) => g.goalId).sort(),
      expected.map((row) => row.goalId).sort()
    );
    for (const row of coverage.goals) {
      const onBoard = board.find((b) => b.goalId === row.goalId)!;
      assert.equal(row.positions, onBoard.positions);
      assert.equal(row.held, onBoard.positions - onBoard.counts.missing);
    }
    const ours = coverage.goals.find((g) => g.goalId === goalId);
    assert.ok(ours);
    assert.equal(ours.name, "Poland, papers too");
    // The Completeness screen reads the same figure.
    const report = await getCompletenessReport(userId, d.collectionId, { goalId });
    assert.equal(ours.held, report?.summary.held);
    assert.equal(ours.positions, report?.summary.positions);
    // Worst-covered first.
    const shares = coverage.goals.map((g) => g.held / g.positions);
    assert.deepEqual(shares, [...shares].sort((a, b) => a - b));
    assert.equal(coverage.pausedCount, paused.size);
    assert.equal(
      coverage.emptyCount,
      board.filter((row) => !paused.has(row.goalId) && row.positions === 0).length
    );

    // Paused, the goal leaves the rows and is counted apart.
    await prisma.collectingGoal.update({ where: { id: goalId }, data: { paused: true } });
    try {
      const resting = (await getOverviewProgress(userId, d.collectionId)).coverage;
      assert.equal(resting.goals.some((g) => g.goalId === goalId), false);
      assert.equal(resting.pausedCount, paused.size + 1);
    } finally {
      await prisma.collectingGoal.update({ where: { id: goalId }, data: { paused: false } });
    }
  });

  it("marks each stamp on screen in one read: status, the copy serving, the tier, what would be better, the certificate", async () => {
    const { baseCurrency, byStamp } = await getGoalMarks(userId, d.collectionId, [p1, p1x, p2, p3, p5, g1, stray]);
    assert.equal(baseCurrency, "PLN");
    // Outside the goal, and in scope on no checklist: no mark at all.
    assert.deepEqual(Object.keys(byStamp).sort(), [p1, p1x, p2, p3, p5].sort());

    const [variant] = byStamp[p1x];
    // The variant answers itself first — the finest position.
    assert.equal(variant.positionId, p1x);
    assert.equal(variant.status, "fine");
    assert.equal(variant.servingItemId, c1x);
    assert.equal(variant.tier, 0);
    assert.equal(variant.goalName, "Poland, papers too");
    assert.equal(variant.presetName, "Mint first");
    // The goal has a ladder and the stamp no price: stated, not counted against the copy.
    assert.deepEqual(variant.certificate, { kind: "not_checked" });
    assert.equal(byStamp[p1][0].positionId, p1);
    assert.equal(byStamp[p1][0].servingItemId, c1x);

    const [below] = byStamp[p2];
    assert.equal(below.status, "below_line");
    assert.equal(below.servingItemId, c2);
    assert.equal(below.conditionId, d.used);
    assert.equal(below.tier, 2);
    assert.deepEqual(below.betterConditionIds, [d.mnh, d.mh]);

    const [missing] = byStamp[p3];
    assert.equal(missing.status, "missing");
    assert.equal(missing.servingItemId, null);
    assert.deepEqual(missing.betterConditionIds, [d.mnh, d.mh]);

    const [lacking] = byStamp[p5];
    assert.equal(lacking.status, "without_certificate");
    assert.equal(lacking.servingItemId, c5);
    assert.equal(lacking.value, 1400);
    assert.equal(lacking.certificate.kind, "required");
    if (lacking.certificate.kind === "required") {
      assert.equal(lacking.certificate.step.minValue, 1000);
      assert.deepEqual(lacking.certificate.acceptedStatusIds, [d.guarantee]);
      assert.equal(lacking.certificate.met, false);
    }

    // A kept copy reads fine on the mark, on the board and under the filter alike.
    await setItemKeepThisOne(userId, d.collectionId, c2, true);
    assert.equal((await getGoalMarks(userId, d.collectionId, [p2])).byStamp[p2][0].status, "fine");
    assert.equal((await getGoalMarks(userId, d.collectionId, [p2])).byStamp[p2][0].kept, true);
    assert.equal((await getGoalBoard(userId, d.collectionId))[0].counts.fine, 3);
    assert.deepEqual(await stampsOf("below_line"), []);
    await setItemKeepThisOne(userId, d.collectionId, c2, false);
  });

  it("moves with the good enough line", async () => {
    // The line under the last tier — where a new preset has it: used is fine.
    await updateConditionPreset(userId, d.collectionId, presetId, { name: "Mint first", tiers: [[d.mnh], [d.mh], [d.used]], goodEnoughTiers: null });
    assert.deepEqual((await getGoalBoard(userId, d.collectionId))[0].counts, {
      fine: 3,
      below_line: 0,
      without_certificate: 1,
      missing: 2,
    });
    assert.deepEqual(await stampsOf("fine"), sorted([p1, p1x, p2]));
    await updateConditionPreset(userId, d.collectionId, presetId, { name: "Mint first", tiers: [[d.mnh], [d.mh], [d.used]], goodEnoughTiers: 2 });
    assert.deepEqual(await stampsOf("below_line"), [p2]);
  });

  it("reads the goals for an auction sale's lines and a trade's receive lines in one pass each (#3130)", async () => {
    const { collectionId } = d;
    const sellerId = (await prisma.contact.create({ data: { collectionId, name: "Philkam", seller: true } })).id;
    const platformId = (await prisma.platform.create({ data: { collectionId, name: "Allegro" } })).id;
    const saleId = await createAuctionSale(userId, collectionId, {
      sellerId,
      platformId,
      name: "Parcel",
      url: null,
      endsAt: null,
      currency: "PLN",
      shippingCost: null,
      premiumPercent: null,
      premiumFixed: null,
    });
    const lotId = await createAuctionLot(userId, collectionId, {
      auctionSaleId: saleId,
      lotNo: "1",
      url: null,
      title: "A lot",
      endsAt: new Date(Date.now() + 3_600_000),
      startingPrice: null,
      currentBid: null,
      myBid: null,
      maxBid: null,
      notes: null,
    });
    const lotLine = (stampId: string, conditionId: string | null, certificateStatusId: string | null = null) =>
      prisma.auctionLotLine.create({ data: { auctionLotId: lotId, stampId, conditionId, certificateStatusId } });
    await lotLine(p4, d.mnh);
    await lotLine(p2, d.mnh);
    await lotLine(p2, d.used);
    await lotLine(p5, d.mnh, d.guarantee);
    await lotLine(p5, d.mnh);
    await lotLine(p3, d.mnh);
    await lotLine(g1, d.mnh);
    // Not settled (#1623): no condition yet.
    await lotLine(p4, null);

    const sale = await getAuctionSaleLineGoals(userId, collectionId, saleId);
    // One answer for the sale, keyed by stamp; the German stamp is in no goal and is absent.
    assert.deepEqual(Object.keys(sale.stamps).sort(), sorted([p2, p3, p4, p5]));
    assert.equal(sale.baseCurrency, "PLN");
    const say = (hints: typeof sale, stampId: string, conditionId: string, certificateStatusId: string | null = null) =>
      goalLineReadings(hints, stampId, { conditionId, certificateStatusId, formatId: null }).map((r) => [
        r.verdict,
        r.certificate,
      ]);
    // p4 is held only in stock: the line would fill the position.
    // The goal has a ladder and these stamps no price: the requirement is stated as not checked.
    assert.deepEqual(say(sale, p4, d.mnh), [["fills", "not_checked"]]);
    // p2 is held used, below the line: mint ranks above it, used is the same tier.
    assert.deepEqual(say(sale, p2, d.mnh), [["better", "not_checked"]]);
    assert.deepEqual(say(sale, p2, d.used), [["same", "not_checked"]]);
    // p5 is worth 1,400 PLN mint and held without the guarantee the goal asks from 1,000: a line
    // stating the guarantee meets the requirement and ranks above; one without it does neither.
    assert.deepEqual(say(sale, p5, d.mnh, d.guarantee), [["better", "met"]]);
    assert.deepEqual(say(sale, p5, d.mnh), [["same", "unmet"]]);
    // p3 is held as a first day cover, off the goal's list: not compared.
    assert.deepEqual(say(sale, p3, d.mnh), [["not_compared", "not_checked"]]);
    assert.deepEqual(say(sale, g1, d.mnh), []);
    // The line with no condition is answered by the stamp's own mark — the desk's.
    assert.deepEqual(goalLineAnswer(sale, p4, { conditionId: null, certificateStatusId: null, formatId: null }), {
      by: "stamp",
    });
    assert.equal((await getGoalMarks(userId, collectionId, [p4])).byStamp[p4][0].status, "missing");

    // A trade: two receive lines; the give side is not read.
    const trade = await createTrade(userId, collectionId, {
      partnerId: null,
      partnerName: "Karel",
      currency: "PLN",
      notes: null,
      catalogVendorId: null,
      balanceByValue: false,
      countTolerance: 0,
      valueTolerancePct: 0,
      ownValueWarnPct: 25,
    });
    const sectionId = trade.sections[0].id;
    const receive = (stampId: string, conditionId: string) =>
      addTradeReceiveLines(userId, collectionId, sectionId, { stampId, conditionId, certificateStatusId: null, formatId: null, quantity: 2 });
    await receive(p4, d.mnh);
    await receive(p2, d.mh);
    await receive(g1, d.mnh);
    await addTradeGiveLines(userId, collectionId, sectionId, [stock4]);
    const coming = await getTradeReceiveLineGoals(userId, collectionId, trade.id);
    assert.deepEqual(Object.keys(coming.stamps).sort(), sorted([p2, p4]));
    assert.deepEqual(say(coming, p4, d.mnh), [["fills", "not_checked"]]);
    assert.deepEqual(say(coming, p2, d.mh), [["better", "not_checked"]]);

    // A purchase (#3391): one answer for its copies' stamps, and each copy's *now → with this copy*.
    const purchase = await createPurchase(userId, collectionId, { currency: "PLN", purchasedAt: "2026-12-18" });
    const intakeLot = await createLot(userId, collectionId, purchase.id, 10);
    const intakeCopy = async (stampId: string, conditionId: string, inCollection: boolean) => {
      const id = (
        await createItem(userId, collectionId, { stampId, conditionId, inCollection, deliveryState: "to_sort" })
      ).id;
      await prisma.item.update({ where: { id }, data: { lotId: intakeLot } });
      return id;
    };
    const mintP2 = await intakeCopy(p2, d.mnh, false);
    const mintP4 = await intakeCopy(p4, d.mnh, true);
    const bought = await getPurchaseCopyGoals(userId, collectionId, purchase.id);
    assert.deepEqual(Object.keys(bought.stamps).sort(), sorted([p2, p4]));
    const change = (stampId: string, itemId: string) =>
      goalChangeReadings(bought, stampId, {
        itemId,
        conditionId: d.mnh,
        certificateStatusId: null,
        formatId: null,
        keepThisOne: false,
      }).map((r) => [r.kind, r.now, r.after]);
    // p2 is held used, below the line: the mint copy lifts it.
    assert.deepEqual(change(p2, mintP2), [["improves", "below_line", "fine"]]);
    // The mint p4 is already marked In collection and being sorted: *now* still leaves it out.
    assert.deepEqual(change(p4, mintP4), [["improves", "missing", "fine"]]);

    // Scoped to the collection and its owner: anyone else, or another collection, reads nothing.
    const strangerId = await seedUser("board-stranger");
    const elsewhere = await seedCollection(strangerId, "board-stranger", "PLN");
    const nothing = { baseCurrency: "", goals: [], formatNames: {}, stamps: {} };
    assert.deepEqual(await getAuctionSaleLineGoals(strangerId, collectionId, saleId), nothing);
    assert.deepEqual(await getAuctionSaleLineGoals(strangerId, elsewhere.collectionId, saleId), nothing);
    assert.deepEqual(await getAuctionSaleLineGoals(userId, elsewhere.collectionId, saleId), nothing);
    assert.deepEqual(await getTradeReceiveLineGoals(strangerId, collectionId, trade.id), nothing);
    assert.deepEqual(await getTradeReceiveLineGoals(userId, elsewhere.collectionId, trade.id), nothing);
    assert.deepEqual(await getAuctionSaleLineGoals(userId, collectionId, "no-such-sale"), nothing);
    assert.deepEqual(await getPurchaseCopyGoals(strangerId, collectionId, purchase.id), nothing);
    assert.deepEqual(await getPurchaseCopyGoals(userId, elsewhere.collectionId, purchase.id), nothing);
    await cleanupUser(strangerId);

    // A paused goal says nothing about a line either; with no active goal the answer is empty.
    await setCollectingGoalPaused(userId, collectionId, goalId, true);
    assert.deepEqual(await getAuctionSaleLineGoals(userId, collectionId, saleId), nothing);
    assert.deepEqual(await getTradeReceiveLineGoals(userId, collectionId, trade.id), nothing);
    assert.deepEqual(await getPurchaseCopyGoals(userId, collectionId, purchase.id), nothing);
    await setCollectingGoalPaused(userId, collectionId, goalId, false);
    // The purchase's copies leave again: the tests after this one read p2 and p4 as they were.
    await prisma.item.deleteMany({ where: { id: { in: [mintP2, mintP4] } } });
  });

  it("gives the search endpoint the goals' say for a batch of stamps, in the token's collection (#3131)", async () => {
    const { collectionId } = d;
    const batch = [p1x, p2, p3, p4, p5, g1, stray];
    const goals = await loadSearchStampGoals(userId, collectionId, batch);
    // One read for the page of hits; a stamp no goal covers is absent.
    assert.deepEqual([...goals.keys()].sort(), sorted([p1x, p2, p3, p4, p5]));

    // The statuses are the desk's goal marks, stamp by stamp.
    const desk = await getGoalMarks(userId, collectionId, batch);
    for (const [stampId, rows] of goals) {
      assert.deepEqual(
        rows.map((row) => [row.goalName, row.status]),
        desk.byStamp[stampId].map((mark) => [mark.goalName, mark.status])
      );
    }
    const say = (stampId: string) => goals.get(stampId)![0];
    const itemNo = async (id: string) =>
      formatItemNo((await prisma.item.findUniqueOrThrow({ where: { id }, select: { itemNo: true } })).itemNo);

    // Missing, and nothing priced: what the goal looks for, and the rule that cannot be checked.
    assert.deepEqual(say(p3), {
      goalName: "Poland, papers too",
      status: "missing",
      headline: "Missing",
      lines: ["Looking for: MNH, MH."],
      certificate: ["No catalogue value, so the certificate rule cannot be checked (from 1000 PLN: Guarantee)."],
    });
    // Held below the line: the copy, and what would be better.
    assert.equal(say(p2).status, "below_line");
    assert.equal(say(p2).headline, "Held, looking for better");
    assert.deepEqual(say(p2).lines, [`You hold U, ${await itemNo(c2)}.`, "Better would be: MNH, MH."]);
    // Fine: sent too — the window decides not to list it.
    assert.equal(say(p1x).status, "fine");
    // Held without the certificate its value asks for, and the rule per priced condition.
    assert.equal(say(p5).status, "without_certificate");
    assert.deepEqual(say(p5).lines, [
      `You hold MNH, ${await itemNo(c5)}.`,
      `${await itemNo(c5)} is at 1400 PLN and has no such certificate — from 1000 PLN: Guarantee.`,
    ]);
    assert.deepEqual(say(p5).certificate, ["MNH, 1400 PLN — from 1000 PLN: Guarantee"]);

    // A token opens its own collection and no other; another collection never gets these goals.
    const strangerId = await seedUser("search-stranger");
    const elsewhere = await seedCollection(strangerId, "search-stranger", "PLN");
    const { token } = await createAssistantToken(userId, collectionId, { label: "find", scope: "read", kind: "extension" });
    assert.equal((await authorizeCollectionCaller(null, `Bearer ${token}`, collectionId))?.ownerId, userId);
    assert.equal(await authorizeCollectionCaller(null, `Bearer ${token}`, elsewhere.collectionId), null);
    assert.equal((await loadSearchStampGoals(strangerId, elsewhere.collectionId, batch)).size, 0);
    await assert.rejects(loadSearchStampGoals(strangerId, collectionId, batch));
    await cleanupUser(strangerId);

    // No stamps, a paused goal, no goal: an empty answer, never an error.
    assert.equal((await loadSearchStampGoals(userId, collectionId, [])).size, 0);
    await setCollectingGoalPaused(userId, collectionId, goalId, true);
    assert.equal((await loadSearchStampGoals(userId, collectionId, batch)).size, 0);
    await setCollectingGoalPaused(userId, collectionId, goalId, false);
  });

  it("gives the phone the desk's own marks, and the certificate rule's values (#3129)", async () => {
    const desk = await getGoalMarks(userId, d.collectionId, [p1, p1x, p2, p3, p4, p5, g1, stray]);
    // A page of stamps — the search's hits, a browsed issue: the same marks, stamp by stamp.
    assert.deepEqual(await getPhoneGoalMarks(userId, d.collectionId, [p1, p1x, p2, p3, p4, p5, g1, stray]), desk.byStamp);
    assert.deepEqual(await getPhoneGoalMarks(userId, d.collectionId, []), {});

    // The stamp screen: the same mark again, each status in turn.
    for (const stampId of [p1x, p2, p3, p5]) {
      const phone = await getPhoneStampGoals(userId, d.collectionId, stampId);
      assert.deepEqual(phone?.marks, desk.byStamp[stampId]);
      assert.equal(phone?.baseCurrency, "PLN");
    }
    assert.deepEqual(
      [p1x, p2, p3, p5].map((stampId) => desk.byStamp[stampId][0].status),
      ["fine", "below_line", "missing", "without_certificate"]
    );

    // The certificate rule before buying: the goal's ladder and the stamp's value per condition
    // that has a price — the value the mark compared the held copy with.
    const priced = await getPhoneStampGoals(userId, d.collectionId, p5);
    assert.deepEqual(priced?.rules, [
      {
        goalId,
        ladder: [{ minValue: 1000, certificateStatusId: d.guarantee }],
        values: [{ conditionId: d.mnh, value: 1400 }],
      },
    ]);
    assert.equal(priced?.rules[0].values[0].value, desk.byStamp[p5][0].value);
    // No price: the rule is still given, with no value to compare.
    const unpriced = await getPhoneStampGoals(userId, d.collectionId, p3);
    assert.deepEqual(unpriced?.rules.map((r) => r.values), [[]]);

    // A stamp no goal covers has no goals section — the German one, and the one on no checklist.
    assert.equal(await getPhoneStampGoals(userId, d.collectionId, g1), null);
    assert.equal(await getPhoneStampGoals(userId, d.collectionId, stray), null);

    // A second goal over the same stamp: one mark each, in the goals' order, and a rule only for
    // the goal that has a ladder.
    const second = await createCollectingGoal(
      userId,
      d.collectionId,
      goalInput(d, {
        name: "The twenties",
        lines: [{ areaId: d.poland, yearFrom: 1920, yearTo: 1929, except: false, checklistKinds: null }],
      })
    );
    const both = await getPhoneStampGoals(userId, d.collectionId, p5);
    assert.deepEqual(both?.marks, (await getGoalMarks(userId, d.collectionId, [p5])).byStamp[p5]);
    assert.equal(both?.marks.length, 2);
    assert.deepEqual(both?.rules.map((r) => r.goalId), [goalId]);
    await deleteCollectingGoal(userId, d.collectionId, second);

    // A paused goal says nothing on the phone either.
    await setCollectingGoalPaused(userId, d.collectionId, goalId, true);
    assert.equal(await getPhoneStampGoals(userId, d.collectionId, p5), null);
    assert.deepEqual(await getPhoneGoalMarks(userId, d.collectionId, [p5]), {});
    await setCollectingGoalPaused(userId, d.collectionId, goalId, false);
  });

  it("keeps a paused goal off the rows and on its own board, and changes nothing with no goal", async () => {
    const all = await countStamps(userId, d.collectionId, {});
    assert.equal(all, 8);

    await setCollectingGoalPaused(userId, d.collectionId, goalId, true);
    assert.deepEqual((await getGoalMarks(userId, d.collectionId, [p1, p2])).byStamp, {});
    assert.equal((await getGoalBoard(userId, d.collectionId))[0].positions, 6);
    // Its figures still open their lists.
    assert.deepEqual(await stampsOf("missing"), sorted([p3, p4]));
    await setCollectingGoalPaused(userId, d.collectionId, goalId, false);

    // A goal the collection does not have keeps nothing — it never falls back to every stamp.
    assert.equal(await countStamps(userId, d.collectionId, { goal: { goalId: "no-such-goal", status: "any" } }), 0);
    assert.deepEqual(await filterItemIds(userId, d.collectionId, { goal: { goalId: "no-such-goal", status: "any" } }), []);

    await deleteCollectingGoal(userId, d.collectionId, goalId);
    assert.deepEqual(await getGoalBoard(userId, d.collectionId), []);
    assert.deepEqual(await getGoalMarks(userId, d.collectionId, [p1, p2, p3]), { baseCurrency: "", byStamp: {}, otherFormats: {} });
    assert.equal(await countStamps(userId, d.collectionId, {}), all);
  });
});
