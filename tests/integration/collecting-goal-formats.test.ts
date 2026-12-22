import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import {
  createCollectingGoal,
  getCollectingGoal,
  updateCollectingGoal,
  type CollectingGoalInput,
} from "../../src/lib/collecting-goals";
import { GoalFormatsError } from "../../src/lib/collecting-goal-format-rules";
import { GoalScopeError } from "../../src/lib/collecting-goal-scope-rules";
import {
  countCollectionCopiesOutsideGoals,
  getGoalBoard,
  getGoalMarks,
  getGoalScopeCounters,
  readGoal,
} from "../../src/lib/collecting-goal-reads";
import { createItem } from "../../src/lib/holdings/copies";
import { filterItemIds } from "../../src/lib/holdings/copy-list";
import { countStamps } from "../../src/lib/shell/stamp-reads";
import { deleteStampFormat, FormatInUseError } from "../../src/lib/stamp-formats";

// Formats as a second axis of a collecting goal (#3173; ADR-0087): a goal's format rows, each a
// position of its own per stamp and filled by any format in the row; a line's own choice of rows;
// and every read — the board, the Goal filter, the marks, the copies outside goals — counting by row.

const ts = Date.now();

describe("collecting goals by format (#3173)", () => {
  let userId: string;
  let collectionId: string;
  let poland: string;
  let mnh: string;
  let hpair: string, vpair: string, margin: string, block: string, cover: string;
  let s1: string, s2: string, s3: string;
  let single1: string, pair1: string, block2: string, vpair3: string;
  let goalId: string;
  let singles: string, pairs: string;

  const sorted = (ids: readonly string[]) => [...ids].sort();

  function input(over: Partial<CollectingGoalInput> = {}): CollectingGoalInput {
    return {
      name: "Poland in singles and pairs",
      presetId: null,
      checklistKinds: ["standard"],
      lines: [
        { areaId: poland, yearFrom: 1920, yearTo: 1932, except: false, checklistKinds: null },
        // The later years in singles only: the line's own choice of the goal's rows, by position.
        { areaId: poland, yearFrom: 1933, yearTo: 1939, except: false, checklistKinds: null, formatRows: [0] },
      ],
      ladder: [],
      formats: [{ formatIds: [null, margin] }, { formatIds: [hpair, vpair] }],
      ...over,
    };
  }

  before(async () => {
    userId = `test-user-goal-formats-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Test User goal formats",
        email: `test-goal-formats-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-goal-formats-${ts}`, name: "Goal formats", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    mnh = (await prisma.stampCondition.create({ data: { collectionId, name: "MNH", abbreviation: "MNH", sortOrder: 0 } })).id;
    poland = (await prisma.collectionArea.create({ data: { collectionId, name: "Poland" } })).id;
    const format = async (name: string, sortOrder: number, pieceKind: string | null = null) =>
      (await prisma.stampFormat.create({ data: { collectionId, name, abbreviation: name.slice(0, 3), sortOrder, pieceKind } })).id;
    hpair = await format("Horizontal pair", 0);
    vpair = await format("Vertical pair", 1);
    margin = await format("Margin copy", 2);
    block = await format("Block of four", 3);
    cover = await format("Cover", 4, "on_cover");

    const vendor = await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } });
    let issueNo = 7700;
    const issue = async (name: string, year: number) =>
      (await prisma.issue.create({ data: { collectionId, issueNo: issueNo++, collectionAreaId: poland, name, year } })).id;
    const stamp = async (number: string, issuedYear: number) =>
      (
        await prisma.stamp.create({
          data: {
            collectionId,
            name: number,
            issuedYear,
            catalogNumbers: { create: [{ catalogVendorId: vendor.id, number }] },
            stampAreaLinks: { create: [{ collectionAreaId: poland, isPrimary: true }] },
          },
        })
      ).id;
    const checklist = async (issueId: string, stampIds: string[]) => {
      await prisma.issueMember.createMany({ data: stampIds.map((stampId, i) => ({ issueId, stampId, sortOrder: i })) });
      await prisma.checklist.create({
        data: { collectionId, issueId, name: "Basic", kind: "standard", stamps: { create: stampIds.map((stampId, i) => ({ stampId, sortOrder: i })) } },
      });
    };
    const early = await issue("Definitives", 1925);
    const late = await issue("Castles", 1935);
    s1 = await stamp("1", 1925);
    s2 = await stamp("2", 1925);
    s3 = await stamp("3", 1935);
    await checklist(early, [s1, s2]);
    await checklist(late, [s3]);

    const copy = async (stampId: string, formatId: string | null) =>
      (await createItem(userId, collectionId, { stampId, conditionId: mnh, formatId, inCollection: true, deliveryState: "delivered" })).id;
    single1 = await copy(s1, null);
    pair1 = await copy(s1, hpair);
    // A block fills neither a single nor a pair: it is in no row.
    block2 = await copy(s2, block);
    // A pair of a stamp whose line collects singles only.
    vpair3 = await copy(s3, vpair);

    goalId = await createCollectingGoal(userId, collectionId, input());
    const stored = await getCollectingGoal(userId, collectionId, goalId);
    [singles, pairs] = stored.formats!.map((r) => r.id);
  });

  after(async () => {
    await prisma.item.deleteMany({ where: { collectionId } });
    await prisma.checklist.deleteMany({ where: { collectionId } });
    await prisma.issueMember.deleteMany({ where: { issue: { collectionId } } });
    await prisma.issue.deleteMany({ where: { collectionId } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.collection.delete({ where: { id: collectionId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("stores the rows in order and a line's own choice of them, and keeps a row's id across an edit", async () => {
    const goal = await getCollectingGoal(userId, collectionId, goalId);
    assert.deepEqual(
      goal.formats!.map((r) => r.formatIds),
      [
        [null, margin],
        [hpair, vpair],
      ]
    );
    assert.deepEqual(
      goal.lines.map((l) => l.formatRowIds ?? null),
      [null, [singles]]
    );

    // Handed back with its id, a row keeps it — a link narrowed to the row stays good; a new row
    // gets its own; a line naming a row by position follows it.
    await updateCollectingGoal(
      userId,
      collectionId, goalId,
      input({
        formats: [{ id: pairs, formatIds: [hpair, vpair] }, { id: singles, formatIds: [null, margin] }],
        lines: [{ areaId: poland, yearFrom: 1920, yearTo: 1939, except: false, checklistKinds: null, formatRows: [1] }],
      })
    );
    const reordered = await getCollectingGoal(userId, collectionId, goalId);
    assert.deepEqual(reordered.formats!.map((r) => r.id), [pairs, singles]);
    assert.deepEqual(reordered.lines[0].formatRowIds, [singles]);

    // Back to the goal the reads below expect, the rows' ids unchanged.
    await updateCollectingGoal(
      userId,
      collectionId, goalId,
      input({ formats: [{ id: singles, formatIds: [null, margin] }, { id: pairs, formatIds: [hpair, vpair] }] })
    );
    assert.deepEqual((await getCollectingGoal(userId, collectionId, goalId)).formats!.map((r) => r.id), [singles, pairs]);

    // Without formats the goal reads *Any format*, as every goal before #3173 does.
    const anyId = await createCollectingGoal(userId, collectionId, input({ name: "Any format", formats: undefined, lines: [input().lines[0]] }));
    assert.equal((await getCollectingGoal(userId, collectionId, anyId)).formats, null);
    await prisma.collectingGoal.delete({ where: { id: anyId } });
  });

  it("refuses what a goal's formats cannot be", async () => {
    const refused = (over: Partial<CollectingGoalInput>, error: typeof GoalFormatsError | typeof GoalScopeError) =>
      assert.rejects(() => createCollectingGoal(userId, collectionId, input({ name: `Refused ${Math.random()}`, ...over })), error);
    // A format in two rows; the single in two rows.
    await refused({ formats: [{ formatIds: [hpair] }, { formatIds: [hpair, vpair] }] }, GoalFormatsError);
    await refused({ formats: [{ formatIds: [null] }, { formatIds: [null] }] }, GoalFormatsError);
    // A piece, a format of another collection, an empty row, no row at all.
    await refused({ formats: [{ formatIds: [cover] }] }, GoalFormatsError);
    await refused({ formats: [{ formatIds: ["no-such-format"] }] }, GoalFormatsError);
    await refused({ formats: [{ formatIds: [] }] }, GoalFormatsError);
    await refused({ formats: [] }, GoalFormatsError);
    // A line naming a row the goal does not have, an except line with rows of its own, a line
    // choosing none.
    await refused({ lines: [{ areaId: poland, yearFrom: null, yearTo: null, except: false, checklistKinds: null, formatRows: [2] }] }, GoalScopeError);
    await refused({ lines: [{ areaId: poland, yearFrom: null, yearTo: null, except: true, checklistKinds: null, formatRows: [0] }] }, GoalScopeError);
    await refused({ lines: [{ areaId: poland, yearFrom: null, yearTo: null, except: false, checklistKinds: null, formatRows: [] }] }, GoalScopeError);

    // A format a goal collects is not deleted from under it.
    await assert.rejects(() => deleteStampFormat(userId, collectionId, hpair), FormatInUseError);
  });

  it("reads a position per stamp and row, each filled only by a copy in one of the row's formats", async () => {
    const reading = await readGoal(userId, collectionId, goalId);
    const status = Object.fromEntries(reading.positions.map((p) => [`${p.stampId}~${p.rowId}`, p.status]));
    assert.deepEqual(status, {
      [`${s1}~${singles}`]: "fine",
      [`${s1}~${pairs}`]: "fine",
      // The block fills no row.
      [`${s2}~${singles}`]: "missing",
      [`${s2}~${pairs}`]: "missing",
      // The later line collects singles only: no pair position, and the pair held fills nothing.
      [`${s3}~${singles}`]: "missing",
    });
    const filled = Object.fromEntries(reading.positions.map((p) => [`${p.stampId}~${p.rowId}`, p.copies.map((c) => c.itemId)]));
    assert.deepEqual(filled[`${s1}~${singles}`], [single1]);
    assert.deepEqual(filled[`${s1}~${pairs}`], [pair1]);

    // The board counts positions, the stamps behind them apart, and each row on its own.
    const [row] = await getGoalBoard(userId, collectionId);
    assert.equal(row.positions, 5);
    assert.equal(row.stamps, 3);
    assert.deepEqual(row.counts, { fine: 2, below_line: 0, without_certificate: 0, missing: 3 });
    assert.deepEqual(row.rows, [
      { rowId: singles, positions: 3, counts: { fine: 1, below_line: 0, without_certificate: 0, missing: 2 } },
      { rowId: pairs, positions: 2, counts: { fine: 1, below_line: 0, without_certificate: 0, missing: 1 } },
    ]);

    // The editor's counter agrees before the goal is saved.
    const goal = await getCollectingGoal(userId, collectionId, goalId);
    const counters = await getGoalScopeCounters(userId, collectionId, {
      checklistKinds: goal.checklistKinds,
      formats: input().formats,
      lines: input().lines,
    });
    assert.equal(counters.positions, 5);
    assert.equal(counters.stamps, 3);
  });

  it("narrows the lists by a row, and leaves out of goals a copy in a format no row there collects", async () => {
    // A stamp missing in some row is listed once; narrowed to the pairs row, only that row speaks.
    assert.equal(await countStamps(userId, collectionId, { goal: { goalId, status: "missing" } }), 2);
    assert.equal(await countStamps(userId, collectionId, { goal: { goalId, status: "missing", row: pairs } }), 1);
    assert.equal(await countStamps(userId, collectionId, { goal: { goalId, status: "fine", row: singles } }), 1);
    // A row the goal does not have keeps nothing.
    assert.equal(await countStamps(userId, collectionId, { goal: { goalId, status: "any", row: "no-such-row" } }), 0);
    // Copies: only those in the row's formats.
    assert.deepEqual(
      sorted(await filterItemIds(userId, collectionId, { goal: { goalId, status: "any", row: pairs }, inCollection: true })),
      [pair1]
    );

    // The marks: a mark per row, and the copies held in a format no row there collects.
    const marks = await getGoalMarks(userId, collectionId, [s1, s2, s3]);
    assert.deepEqual(
      marks.byStamp[s1].map((m) => [m.rowId, m.status]),
      [
        [singles, "fine"],
        [pairs, "fine"],
      ]
    );
    assert.deepEqual(marks.byStamp[s3].map((m) => [m.rowId, m.status]), [[singles, "missing"]]);
    assert.deepEqual(marks.otherFormats[s2]?.map((c) => [c.itemId, c.formatId]), [[block2, block]]);
    assert.deepEqual(marks.otherFormats[s3]?.map((c) => [c.itemId, c.formatId]), [[vpair3, vpair]]);
    assert.equal(marks.otherFormats[s1], undefined);

    // The block and the late pair belong to no goal.
    assert.equal(await countCollectionCopiesOutsideGoals(userId, collectionId), 2);
  });
});
