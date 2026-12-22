import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import { CHECKLIST_KINDS, type ChecklistKind } from "./checklist-kind";
import {
  ladderSteps,
  normalizeLadder,
  type CertStepRow,
  type LadderStep,
  type LadderStepInput,
} from "./collecting-goal-certificate-rules";
import {
  GoalFormatsError,
  normalizeFormatRows,
  type FormatId,
  type GoalFormatRow,
} from "./collecting-goal-format-rules";
import {
  GoalScopeError,
  normalizeChecklistKinds,
  normalizeScopeLine,
  type GoalScope,
  type GoalScopeLine,
} from "./collecting-goal-scope-rules";

// Collecting goals (#3124; ADR-0087; nav label *Goals*) — the storage of what the collector collects
// and to what standard. The rules a goal means are in the `collecting-goal-*-rules.ts` modules and
// what it says about stamps and copies is read, never stored, by `collecting-goal-reads.ts`; this
// module only keeps the goal's own rows and answers for whose they are.
//
// A goal writes **nothing** besides itself: no copy assignments, no status. The one thing
// kept on a copy is the collector's own *keep this one* marker, which is not a goal's.

async function assertCollectionOwner(
  ownerId: string,
  collectionId: string,
  db: DbTransaction = collectionDb(collectionId)
): Promise<void> {
  const col = await db.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

async function assertGoalInCollection(collectionId: string, goalId: string): Promise<void> {
  const goal = await collectionDb(collectionId).collectingGoal.findFirst({
    where: { id: goalId, collectionId },
    select: { id: true },
  });
  if (!goal) throw new Error("Collecting goal not found.");
}

/** Raised on `@@unique([collectionId, name])`. */
export class CollectingGoalNameTakenError extends Error {
  constructor(name: string) {
    super(`A goal called "${name}" already exists.`);
    this.name = "CollectingGoalNameTakenError";
  }
}

/** One scope line as a screen reads it: the rules' line with the row's id. */
export interface CollectingGoalLineData extends GoalScopeLine {
  id: string;
}

/** A goal as every screen reads it. */
export interface CollectingGoalData {
  id: string;
  name: string;
  /** Kept and silent: a paused goal covers nothing until it is resumed. */
  paused: boolean;
  /** The condition priority preset; null is *collected, no condition preference*. */
  presetId: string | null;
  /** The kinds of checklists the goal counts — at least one. A line may state its own. */
  checklistKinds: ChecklistKind[];
  /** The scope lines in the editor's order, which means nothing to the rules. */
  lines: CollectingGoalLineData[];
  /** The certificate requirement set the goal names (#3171); null is its own ladder, possibly none. */
  certPresetId: string | null;
  /** That set's name, for the screens that name it; null with `certPresetId`. */
  certPresetName: string | null;
  /** The certificate ladder the goal reads — its set's, or its own — lowest threshold first, in the
   *  collection's base currency. */
  ladder: LadderStep[];
  /**
   * The goal's formats (#3173): null is *Any format*; otherwise its format rows in order, each a
   * position of its own per stamp (`formatIds` null is the single). A line's own choice is its
   * `formatRowIds`.
   */
  formats: GoalFormatRow[] | null;
}

/** What an editor hands in: the whole goal, lines and ladder included. */
export interface CollectingGoalInput {
  name: string;
  presetId: string | null;
  checklistKinds: readonly string[];
  /** Absent leaves a goal as it is, and creates one running. */
  paused?: boolean;
  lines: readonly {
    areaId: string;
    yearFrom: number | null;
    yearTo: number | null;
    except: boolean;
    checklistKinds: readonly string[] | null;
    /** The line's own format rows, as **positions in `formats`**; null or absent is *as the goal*.
     *  Not read under *Any format*. */
    formatRows?: readonly number[] | null;
  }[];
  /** The certificate requirement set (#3171). Absent or null: the goal's own `ladder`. With a set,
   *  `ladder` is ignored and the goal keeps no rows of its own. */
  certPresetId?: string | null;
  ladder: readonly LadderStepInput[];
  /**
   * The goal's format rows (#3173), in order; null or absent is *Any format*. A row handed back
   * with the `id` it was read with keeps it, so a link narrowed to that row stays good.
   */
  formats?: readonly { id?: string; formatIds: readonly FormatId[] }[] | null;
}

const LADDER_ORDER = [
  { minValue: "asc" },
  { certificateStatus: { sortOrder: "asc" } },
  { id: "asc" },
] as const;

export const GOAL_SELECT = {
  id: true,
  name: true,
  paused: true,
  presetId: true,
  countStandard: true,
  countSpecialised: true,
  scopes: {
    select: {
      id: true,
      collectionAreaId: true,
      yearFrom: true,
      yearTo: true,
      isExcept: true,
      countStandard: true,
      countSpecialised: true,
      ownFormats: true,
      formatRows: { select: { rowId: true } },
    },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
  },
  byFormat: true,
  formatRows: {
    select: {
      id: true,
      formats: { select: { formatId: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] },
    },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
  },
  certPresetId: true,
  certSteps: {
    select: { minValue: true, certificateStatusId: true },
    orderBy: [...LADDER_ORDER],
  },
  // The set's rows are read here, with the goal's own, so that every read resolves one ladder in
  // one place — `goalLadderRows` (#3171).
  certPreset: {
    select: {
      name: true,
      steps: { select: { minValue: true, certificateStatusId: true }, orderBy: [...LADDER_ORDER] },
    },
  },
} satisfies Prisma.CollectingGoalSelect;

export type GoalRow = Prisma.CollectingGoalGetPayload<{ select: typeof GOAL_SELECT }>;

/** The stored pair of flags as the vocabulary's kinds, in its order. */
function kindsOf(standard: boolean, specialised: boolean): ChecklistKind[] {
  return CHECKLIST_KINDS.filter((kind) => (kind === "standard" ? standard : specialised));
}

/**
 * The ladder a stored goal reads, as the rules read it — **the one resolver** (#3171): a goal that
 * names a certificate requirement set reads the set's rows, shared with every goal that names it;
 * one that names none reads its own rows, possibly none. Never both.
 */
export function goalLadderRows(row: Pick<GoalRow, "certSteps" | "certPreset">): CertStepRow[] {
  const steps = row.certPreset ? row.certPreset.steps : row.certSteps;
  return steps.map((step) => ({
    minValue: step.minValue.toNumber(),
    certificateStatusId: step.certificateStatusId,
  }));
}

/**
 * A stored goal's formats as the rules read them (#3173): null while it is not `byFormat`; else its
 * rows, **a row left with no format** — its formats deleted since — **read as no row**.
 */
export function goalFormats(row: Pick<GoalRow, "byFormat" | "formatRows">): GoalFormatRow[] | null {
  if (!row.byFormat) return null;
  return row.formatRows
    .map((r) => ({ id: r.id, formatIds: r.formats.map((f) => f.formatId) }))
    .filter((r) => r.formatIds.length > 0);
}

/** A stored goal's scope as the rules read it. */
export function goalScope(
  row: Pick<GoalRow, "countStandard" | "countSpecialised" | "scopes" | "byFormat" | "formatRows">
): GoalScope {
  return {
    checklistKinds: kindsOf(row.countStandard, row.countSpecialised),
    formats: goalFormats(row),
    lines: row.scopes.map(toLineData),
  };
}

function toLineData(scope: GoalRow["scopes"][number]): CollectingGoalLineData {
  return {
    id: scope.id,
    areaId: scope.collectionAreaId,
    yearFrom: scope.yearFrom,
    yearTo: scope.yearTo,
    except: scope.isExcept,
    // Both flags are null together (CHECK): the line has no choice of its own.
    checklistKinds:
      scope.countStandard === null || scope.countSpecialised === null
        ? null
        : kindsOf(scope.countStandard, scope.countSpecialised),
    formatRowIds: scope.ownFormats ? scope.formatRows.map((link) => link.rowId) : null,
  };
}

export function toGoalData(row: GoalRow): CollectingGoalData {
  return {
    id: row.id,
    name: row.name,
    paused: row.paused,
    presetId: row.presetId,
    checklistKinds: kindsOf(row.countStandard, row.countSpecialised),
    lines: row.scopes.map(toLineData),
    certPresetId: row.certPresetId,
    certPresetName: row.certPreset?.name ?? null,
    ladder: ladderSteps(goalLadderRows(row)),
    formats: goalFormats(row),
  };
}

/** The collection's goals in the order they were dragged into, paused ones included. */
export async function listCollectingGoals(
  ownerId: string,
  collectionId: string
): Promise<CollectingGoalData[]> {
  return collectionDb(collectionId).$transaction(async (tx) => {
    await assertCollectionOwner(ownerId, collectionId, tx);
    const rows = await tx.collectingGoal.findMany({
      where: { collectionId },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: GOAL_SELECT,
    });
    return rows.map(toGoalData);
  });
}

/** One goal, for its editor. */
export async function getCollectingGoal(
  ownerId: string,
  collectionId: string,
  goalId: string
): Promise<CollectingGoalData> {
  await assertCollectionOwner(ownerId, collectionId);
  const row = await collectionDb(collectionId).collectingGoal.findFirst({
    where: { id: goalId, collectionId },
    select: GOAL_SELECT,
  });
  if (!row) throw new Error("Collecting goal not found.");
  return toGoalData(row);
}

/** A goal handed in, normalised by the rules and checked against the collection. */
interface ValidatedGoal {
  name: string;
  presetId: string | null;
  checklistKinds: ChecklistKind[];
  /** Each line with its own format rows as positions in `formats`, or null for *as the goal*. */
  lines: (GoalScopeLine & { formatRowIndexes: number[] | null })[];
  certPresetId: string | null;
  /** The goal's own rows: none when it names a set. */
  ladder: CertStepRow[];
  /** Null is *Any format*. */
  formats: { id?: string; formatIds: FormatId[] }[] | null;
}

/**
 * The goal to store: the shape is the rules' to settle (`normalizeChecklistKinds`,
 * `normalizeScopeLine`, `normalizeLadder`), and **every row it names must be this collection's** —
 * its preset, each line's area, each step's certificate status. A goal with no lines, or with no
 * ladder, is stored as it is: it covers nothing, or asks for no certificate.
 */
async function validateGoal(collectionId: string, input: CollectingGoalInput): Promise<ValidatedGoal> {
  const name = input.name.trim();
  if (!name) throw new Error("Name is required.");
  const checklistKinds = normalizeChecklistKinds(input.checklistKinds);
  const certPresetId = input.certPresetId || null;
  const ladder = certPresetId ? [] : normalizeLadder(input.ladder);
  const formats = await validateFormats(collectionId, input.formats ?? null);
  const lines = input.lines.map((line) => {
    // Under *Any format* a line has no format choice to keep; with rows it names them by position.
    const own = formats === null ? null : (line.formatRows ?? null);
    if (own !== null && own.some((i) => !Number.isInteger(i) || i < 0 || i >= formats!.length)) {
      throw new GoalScopeError("A line names a format row the goal does not have.");
    }
    const normalized = normalizeScopeLine({
      ...line,
      formatRowIds: own === null ? null : own.map(String),
    });
    return {
      ...normalized,
      formatRowIndexes: normalized.formatRowIds === null || normalized.formatRowIds === undefined
        ? null
        : normalized.formatRowIds.map(Number),
    };
  });

  const areaIds = [...new Set(lines.map((l) => l.areaId))];
  const statusIds = [...new Set(ladder.map((r) => r.certificateStatusId))];
  const [preset, certPreset, areas, statuses] = await Promise.all([
    input.presetId
      ? collectionDb(collectionId).conditionPreset.count({ where: { id: input.presetId, collectionId } })
      : 1,
    certPresetId ? collectionDb(collectionId).certificatePreset.count({ where: { id: certPresetId, collectionId } }) : 1,
    areaIds.length
      ? collectionDb(collectionId).collectionArea.count({ where: { collectionId, id: { in: areaIds } } })
      : 0,
    statusIds.length
      ? collectionDb(collectionId).certificateStatus.count({ where: { collectionId, id: { in: statusIds } } })
      : 0,
  ]);
  if (preset !== 1) throw new Error("The condition priority preset is not in this collection.");
  if (certPreset !== 1) throw new Error("The certificate requirement set is not in this collection.");
  if (areas !== areaIds.length) throw new Error("An area is not in this collection.");
  if (statuses !== statusIds.length) {
    throw new Error("A certificate status is not in this collection.");
  }
  return { name, presetId: input.presetId || null, checklistKinds, lines, certPresetId, ladder, formats };
}

/**
 * The format rows handed in (#3173), checked against the collection: every format is this
 * collection's and has no piece kind (a piece counts towards no stamp, #2383), each at most once in
 * the goal (`normalizeFormatRows`). Null is *Any format*.
 */
async function validateFormats(
  collectionId: string,
  rows: CollectingGoalInput["formats"] | null
): Promise<ValidatedGoal["formats"]> {
  if (rows === null || rows === undefined) return null;
  if (rows.length === 0) throw new GoalFormatsError("Add a format row, or choose Any format.");
  const named = [...new Set(rows.flatMap((r) => r.formatIds).filter((id): id is string => id !== null))];
  const usable = named.length
    ? await collectionDb(collectionId).stampFormat.findMany({
        where: { collectionId, id: { in: named }, pieceKind: null },
        select: { id: true },
      })
    : [];
  const normalized = normalizeFormatRows(rows, new Set(usable.map((f) => f.id)));
  return normalized.map((row, i) => ({ id: rows[i].id, formatIds: row.formatIds }));
}

function kindFlags(kinds: readonly ChecklistKind[]) {
  return {
    countStandard: kinds.includes("standard"),
    countSpecialised: kinds.includes("specialised"),
  };
}

/**
 * The format rows written (#3173): rows handed back with an id of this goal keep it, the others are
 * created, and rows not handed back are deleted with their links. Returns the rows' ids in the order
 * given — what the lines' choices are written against.
 */
async function writeFormatRows(
  tx: DbTransaction,
  goalId: string,
  formats: ValidatedGoal["formats"]
): Promise<string[]> {
  await tx.collectingGoalFormat.deleteMany({ where: { goalId } });
  const rows = formats ?? [];
  const existing = new Set(
    (await tx.collectingGoalFormatRow.findMany({ where: { goalId }, select: { id: true } })).map((r) => r.id)
  );
  const kept = new Set(rows.map((r) => r.id).filter((id): id is string => !!id && existing.has(id)));
  await tx.collectingGoalFormatRow.deleteMany({ where: { goalId, id: { notIn: [...kept] } } });
  const ids: string[] = [];
  for (const [i, row] of rows.entries()) {
    if (row.id && kept.has(row.id)) {
      await tx.collectingGoalFormatRow.update({ where: { id: row.id }, data: { sortOrder: i } });
      ids.push(row.id);
    } else {
      const created = await tx.collectingGoalFormatRow.create({
        data: { goalId, sortOrder: i },
        select: { id: true },
      });
      ids.push(created.id);
    }
  }
  const entries = rows.flatMap((row, i) =>
    row.formatIds.map((formatId, j) => ({ goalId, rowId: ids[i], formatId, sortOrder: j }))
  );
  if (entries.length > 0) await tx.collectingGoalFormat.createMany({ data: entries });
  return ids;
}

/** The lines, the ladder and the format rows written as one replacement: the editor owns them and
 *  hands them back whole. */
async function writeGoalRows(tx: DbTransaction, goalId: string, goal: ValidatedGoal): Promise<void> {
  await tx.collectingGoalScope.deleteMany({ where: { goalId } });
  await tx.collectingGoalCertStep.deleteMany({ where: { goalId } });
  const rowIds = await writeFormatRows(tx, goalId, goal.formats);
  for (const [i, line] of goal.lines.entries()) {
    const own = goal.formats === null ? null : line.formatRowIndexes;
    await tx.collectingGoalScope.create({
      data: {
        goalId,
        collectionAreaId: line.areaId,
        yearFrom: line.yearFrom,
        yearTo: line.yearTo,
        isExcept: line.except,
        ...(line.checklistKinds === null
          ? { countStandard: null, countSpecialised: null }
          : kindFlags(line.checklistKinds)),
        ownFormats: own !== null,
        ...(own !== null
          ? { formatRows: { create: own.map((index) => ({ rowId: rowIds[index] })) } }
          : {}),
        sortOrder: i,
      },
    });
  }
  if (goal.ladder.length > 0) {
    await tx.collectingGoalCertStep.createMany({
      data: goal.ladder.map((row) => ({
        goalId,
        minValue: new Prisma.Decimal(row.minValue.toFixed(2)),
        certificateStatusId: row.certificateStatusId,
      })),
    });
  }
}

function rethrowNameClash(err: unknown, name: string): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    throw new CollectingGoalNameTakenError(name);
  }
  throw err;
}

export async function createCollectingGoal(
  ownerId: string,
  collectionId: string,
  input: CollectingGoalInput
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  const goal = await validateGoal(collectionId, input);

  // New rows sort to the end; `createdAt` orders a tie.
  const count = await collectionDb(collectionId).collectingGoal.count({ where: { collectionId } });
  try {
    return await collectionDb(collectionId).$transaction(async (tx) => {
      const created = await tx.collectingGoal.create({
        data: {
          collectionId,
          name: goal.name,
          sortOrder: count,
          presetId: goal.presetId,
          certPresetId: goal.certPresetId,
          ...kindFlags(goal.checklistKinds),
          byFormat: goal.formats !== null,
          paused: input.paused ?? false,
        },
        select: { id: true },
      });
      await writeGoalRows(tx, created.id, goal);
      return created.id;
    });
  } catch (err) {
    rethrowNameClash(err, goal.name);
  }
}

/**
 * Replace a goal: its name, preset, checklist kinds, lines and ladder.
 *
 * **What the goal says changes at once and nothing else does** — everything it says is derived, so
 * there is nothing to bring up to date, and an open replacement pair stays as it was recorded.
 */
export async function updateCollectingGoal(
  ownerId: string,
  collectionId: string,
  goalId: string,
  input: CollectingGoalInput
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertGoalInCollection(collectionId, goalId);
  const goal = await validateGoal(collectionId, input);

  try {
    await collectionDb(collectionId).$transaction(async (tx) => {
      await tx.collectingGoal.update({
        where: { id: goalId },
        data: {
          name: goal.name,
          presetId: goal.presetId,
          certPresetId: goal.certPresetId,
          ...kindFlags(goal.checklistKinds),
          byFormat: goal.formats !== null,
          ...(input.paused !== undefined ? { paused: input.paused } : {}),
        },
      });
      await writeGoalRows(tx, goalId, goal);
    });
  } catch (err) {
    rethrowNameClash(err, goal.name);
  }
}

/** Rename a goal, leaving the rest of it as it is. */
export async function renameCollectingGoal(
  ownerId: string,
  collectionId: string,
  goalId: string,
  newName: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertGoalInCollection(collectionId, goalId);
  const name = newName.trim();
  if (!name) throw new Error("Name is required.");
  try {
    await collectionDb(collectionId).collectingGoal.update({ where: { id: goalId }, data: { name } });
  } catch (err) {
    rethrowNameClash(err, name);
  }
}

/** Pause a goal, or resume it. A paused goal keeps everything and says nothing. */
export async function setCollectingGoalPaused(
  ownerId: string,
  collectionId: string,
  goalId: string,
  paused: boolean
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertGoalInCollection(collectionId, goalId);
  await collectionDb(collectionId).collectingGoal.update({ where: { id: goalId }, data: { paused } });
}

/** Delete a goal with its lines and its ladder. Nothing else was ever written from it — no copy and
 *  no replacement pair changes. */
export async function deleteCollectingGoal(
  ownerId: string,
  collectionId: string,
  goalId: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertGoalInCollection(collectionId, goalId);
  await collectionDb(collectionId).collectingGoal.delete({ where: { id: goalId } });
}

export async function reorderCollectingGoals(
  ownerId: string,
  collectionId: string,
  orderedIds: string[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const existing = await collectionDb(collectionId).collectingGoal.findMany({
    where: { collectionId },
    select: { id: true },
  });
  const existingIds = new Set(existing.map((g) => g.id));
  if (
    orderedIds.length !== existingIds.size ||
    new Set(orderedIds).size !== orderedIds.length ||
    !orderedIds.every((id) => existingIds.has(id))
  ) {
    throw new Error("Reorder list does not match the collection's goals.");
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [i, id] of orderedIds.entries()) {
      await tx.collectingGoal.update({ where: { id }, data: { sortOrder: i } });
    }
  });
}

/**
 * Set or clear a copy's *keep this one* marker (ADR-0087 §9) — the collector's own word that this
 * copy stays, whatever a goal's rules would say: it reads *fine*, and gets no replacement proposal
 * and no *To certify* entry, in every goal. A flag on the copy, not on a goal: it says something
 * about the piece of paper.
 */
export async function setItemKeepThisOne(
  ownerId: string,
  collectionId: string,
  itemId: string,
  keep: boolean
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const item = await collectionDb(collectionId).item.findFirst({
    where: { id: itemId, collectionId },
    select: { id: true },
  });
  if (!item) throw new Error("Item not found.");
  await collectionDb(collectionId).item.update({ where: { id: itemId }, data: { keepThisOne: keep } });
}
