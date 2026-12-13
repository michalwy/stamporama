import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { prisma, type DbTransaction } from "./db";
import { CHECKLIST_KINDS, type ChecklistKind } from "./checklist-kind";
import {
  ladderSteps,
  normalizeLadder,
  type CertStepRow,
  type LadderStep,
  type LadderStepInput,
} from "./collecting-goal-certificate-rules";
import {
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

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await prisma.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

async function resolveGoalCollection(goalId: string): Promise<string> {
  const goal = await prisma.collectingGoal.findUnique({
    where: { id: goalId },
    select: { collectionId: true },
  });
  if (!goal) throw new Error("Collecting goal not found.");
  return goal.collectionId;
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
  }[];
  /** The certificate requirement set (#3171). Absent or null: the goal's own `ladder`. With a set,
   *  `ladder` is ignored and the goal keeps no rows of its own. */
  certPresetId?: string | null;
  ladder: readonly LadderStepInput[];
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

/** A stored goal's scope as the rules read it. */
export function goalScope(row: Pick<GoalRow, "countStandard" | "countSpecialised" | "scopes">): GoalScope {
  return {
    checklistKinds: kindsOf(row.countStandard, row.countSpecialised),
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
  };
}

/** The collection's goals in the order they were dragged into, paused ones included. */
export async function listCollectingGoals(
  ownerId: string,
  collectionId: string
): Promise<CollectingGoalData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.collectingGoal.findMany({
    where: { collectionId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: GOAL_SELECT,
  });
  return rows.map(toGoalData);
}

/** One goal, for its editor. */
export async function getCollectingGoal(ownerId: string, goalId: string): Promise<CollectingGoalData> {
  const collectionId = await resolveGoalCollection(goalId);
  await assertCollectionOwner(ownerId, collectionId);
  const row = await prisma.collectingGoal.findFirstOrThrow({
    where: { id: goalId, collectionId },
    select: GOAL_SELECT,
  });
  return toGoalData(row);
}

/** A goal handed in, normalised by the rules and checked against the collection. */
interface ValidatedGoal {
  name: string;
  presetId: string | null;
  checklistKinds: ChecklistKind[];
  lines: GoalScopeLine[];
  certPresetId: string | null;
  /** The goal's own rows: none when it names a set. */
  ladder: CertStepRow[];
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
  const lines = input.lines.map(normalizeScopeLine);
  const certPresetId = input.certPresetId || null;
  const ladder = certPresetId ? [] : normalizeLadder(input.ladder);

  const areaIds = [...new Set(lines.map((l) => l.areaId))];
  const statusIds = [...new Set(ladder.map((r) => r.certificateStatusId))];
  const [preset, certPreset, areas, statuses] = await Promise.all([
    input.presetId
      ? prisma.conditionPreset.count({ where: { id: input.presetId, collectionId } })
      : 1,
    certPresetId ? prisma.certificatePreset.count({ where: { id: certPresetId, collectionId } }) : 1,
    areaIds.length
      ? prisma.collectionArea.count({ where: { collectionId, id: { in: areaIds } } })
      : 0,
    statusIds.length
      ? prisma.certificateStatus.count({ where: { collectionId, id: { in: statusIds } } })
      : 0,
  ]);
  if (preset !== 1) throw new Error("The condition priority preset is not in this collection.");
  if (certPreset !== 1) throw new Error("The certificate requirement set is not in this collection.");
  if (areas !== areaIds.length) throw new Error("An area is not in this collection.");
  if (statuses !== statusIds.length) {
    throw new Error("A certificate status is not in this collection.");
  }
  return { name, presetId: input.presetId || null, checklistKinds, lines, certPresetId, ladder };
}

function kindFlags(kinds: readonly ChecklistKind[]) {
  return {
    countStandard: kinds.includes("standard"),
    countSpecialised: kinds.includes("specialised"),
  };
}

/** The lines and the ladder written as one replacement: the editor owns both and hands them back
 *  whole. */
async function writeGoalRows(tx: DbTransaction, goalId: string, goal: ValidatedGoal): Promise<void> {
  await tx.collectingGoalScope.deleteMany({ where: { goalId } });
  await tx.collectingGoalCertStep.deleteMany({ where: { goalId } });
  if (goal.lines.length > 0) {
    await tx.collectingGoalScope.createMany({
      data: goal.lines.map((line, i) => ({
        goalId,
        collectionAreaId: line.areaId,
        yearFrom: line.yearFrom,
        yearTo: line.yearTo,
        isExcept: line.except,
        ...(line.checklistKinds === null
          ? { countStandard: null, countSpecialised: null }
          : kindFlags(line.checklistKinds)),
        sortOrder: i,
      })),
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
  const count = await prisma.collectingGoal.count({ where: { collectionId } });
  try {
    return await prisma.$transaction(async (tx) => {
      const created = await tx.collectingGoal.create({
        data: {
          collectionId,
          name: goal.name,
          sortOrder: count,
          presetId: goal.presetId,
          certPresetId: goal.certPresetId,
          ...kindFlags(goal.checklistKinds),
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
  goalId: string,
  input: CollectingGoalInput
): Promise<void> {
  const collectionId = await resolveGoalCollection(goalId);
  await assertCollectionOwner(ownerId, collectionId);
  const goal = await validateGoal(collectionId, input);

  try {
    await prisma.$transaction(async (tx) => {
      await tx.collectingGoal.update({
        where: { id: goalId },
        data: {
          name: goal.name,
          presetId: goal.presetId,
          certPresetId: goal.certPresetId,
          ...kindFlags(goal.checklistKinds),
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
  goalId: string,
  newName: string
): Promise<void> {
  const collectionId = await resolveGoalCollection(goalId);
  await assertCollectionOwner(ownerId, collectionId);
  const name = newName.trim();
  if (!name) throw new Error("Name is required.");
  try {
    await prisma.collectingGoal.update({ where: { id: goalId }, data: { name } });
  } catch (err) {
    rethrowNameClash(err, name);
  }
}

/** Pause a goal, or resume it. A paused goal keeps everything and says nothing. */
export async function setCollectingGoalPaused(
  ownerId: string,
  goalId: string,
  paused: boolean
): Promise<void> {
  const collectionId = await resolveGoalCollection(goalId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.collectingGoal.update({ where: { id: goalId }, data: { paused } });
}

/** Delete a goal with its lines and its ladder. Nothing else was ever written from it — no copy and
 *  no replacement pair changes. */
export async function deleteCollectingGoal(ownerId: string, goalId: string): Promise<void> {
  const collectionId = await resolveGoalCollection(goalId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.collectingGoal.delete({ where: { id: goalId } });
}

export async function reorderCollectingGoals(
  ownerId: string,
  collectionId: string,
  orderedIds: string[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const existing = await prisma.collectingGoal.findMany({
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
  await prisma.$transaction(
    orderedIds.map((id, i) => prisma.collectingGoal.update({ where: { id }, data: { sortOrder: i } }))
  );
}

/**
 * Set or clear a copy's *keep this one* marker (ADR-0087 §9) — the collector's own word that this
 * copy stays, whatever a goal's rules would say: it reads *fine*, and gets no replacement proposal
 * and no *To certify* entry, in every goal. A flag on the copy, not on a goal: it says something
 * about the piece of paper.
 */
export async function setItemKeepThisOne(
  ownerId: string,
  itemId: string,
  keep: boolean
): Promise<void> {
  const item = await prisma.item.findUnique({
    where: { id: itemId },
    select: { collectionId: true },
  });
  if (!item) throw new Error("Item not found.");
  await assertCollectionOwner(ownerId, item.collectionId);
  await prisma.item.update({ where: { id: itemId }, data: { keepThisOne: keep } });
}
