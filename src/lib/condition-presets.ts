import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import { COPY_CONDITION_WHERE } from "./condition-price-only";
import {
  normalizePresetTiers,
  presetTiersInput,
  type PresetRanking,
  type PresetTiersInput,
} from "./condition-preset-rules";

// Condition priority presets (#3124; ADR-0087 §2, §3) — the storage of the collector's own rankings
// of the collection's conditions. The rules a preset means are in `condition-preset-rules.ts`; this
// module only keeps the rows and answers for whose they are.
//
// A preset is **referenced** by the goals that name it (ADR-0087 §10; the retired acceptance
// profiles seeded instead, ADR-0032 §9): editing one changes every such goal at once, and that is
// safe because everything a goal says is derived on read. For the same reason a preset in use is not
// deleted from under its goals.

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

async function assertPresetInCollection(collectionId: string, presetId: string): Promise<void> {
  const preset = await collectionDb(collectionId).conditionPreset.findFirst({
    where: { id: presetId, collectionId },
    select: { id: true },
  });
  if (!preset) throw new Error("Condition priority preset not found.");
}

/** Raised on `@@unique([collectionId, name])`. */
export class ConditionPresetNameTakenError extends Error {
  constructor(name: string) {
    super(`A preset called "${name}" already exists.`);
    this.name = "ConditionPresetNameTakenError";
  }
}

/** The refusal to delete a preset a goal names. */
export class ConditionPresetInUseError extends Error {
  constructor(readonly goalNames: string[]) {
    super(
      goalNames.length === 1
        ? `This preset is used by the goal "${goalNames[0]}". Choose another preset there first.`
        : `This preset is used by ${goalNames.length} goals: ${goalNames.join(", ")}. Choose another preset there first.`
    );
    this.name = "ConditionPresetInUseError";
  }
}

/** A preset as every screen reads it. */
export interface ConditionPresetData {
  id: string;
  name: string;
  /** The tiers, highest first, each holding condition ids — in the dictionary's display order
   *  within a tier, which is of equal standing and so has no order of its own. */
  tiers: string[][];
  /** How many tiers, from the top, are good enough; null is the default — every one. */
  goodEnoughTiers: number | null;
  /** The goals that name this preset, in their own order. A preset with any cannot be deleted. */
  goals: { id: string; name: string }[];
}

/** What an editor hands in: a name over the ranking. */
export interface ConditionPresetInput extends PresetTiersInput {
  name: string;
}

const PRESET_SELECT = {
  id: true,
  name: true,
  goodEnoughRank: true,
  entries: {
    select: { conditionId: true, rank: true },
    // Display order within a tier only; the rank is what the rules read.
    orderBy: [{ rank: "asc" }, { condition: { sortOrder: "asc" } }, { conditionId: "asc" }],
  },
  goals: {
    select: { id: true, name: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  },
} satisfies Prisma.ConditionPresetSelect;

type PresetRow = Prisma.ConditionPresetGetPayload<{ select: typeof PRESET_SELECT }>;

/** A stored preset as the rules read it. */
export function presetRanking(row: {
  goodEnoughRank: number | null;
  entries: readonly { conditionId: string; rank: number }[];
}): PresetRanking {
  return { entries: row.entries, goodEnoughRank: row.goodEnoughRank };
}

function toPresetData(row: PresetRow): ConditionPresetData {
  const { tiers, goodEnoughTiers } = presetTiersInput(presetRanking(row));
  return { id: row.id, name: row.name, tiers, goodEnoughTiers, goals: row.goals };
}

/** The collection's presets in the order they were dragged into. */
export async function listConditionPresets(
  ownerId: string,
  collectionId: string
): Promise<ConditionPresetData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).conditionPreset.findMany({
    where: { collectionId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: PRESET_SELECT,
  });
  return rows.map(toPresetData);
}

/**
 * The ranking to store, checked against the collection's dictionary: every condition is this
 * collection's and may describe a copy — **a price column only (#2374) is refused**, since no copy
 * can be in it and so there is nothing for it to rank.
 */
async function validateRanking(collectionId: string, input: PresetTiersInput): Promise<PresetRanking> {
  const ranking = normalizePresetTiers(input);
  const ids = ranking.entries.map((e) => e.conditionId);
  if (ids.length > 0) {
    const found = await collectionDb(collectionId).stampCondition.count({
      where: { collectionId, id: { in: ids }, ...COPY_CONDITION_WHERE },
    });
    if (found !== ids.length) {
      throw new Error("A condition is not in this collection, or is a price column only.");
    }
  }
  return ranking;
}

/** The entries written as one replacement: the editor owns the whole ranking and hands it back
 *  whole. */
async function writeRanking(tx: DbTransaction, presetId: string, ranking: PresetRanking): Promise<void> {
  await tx.conditionPresetEntry.deleteMany({ where: { presetId } });
  if (ranking.entries.length > 0) {
    await tx.conditionPresetEntry.createMany({
      data: ranking.entries.map((e) => ({ presetId, conditionId: e.conditionId, rank: e.rank })),
    });
  }
}

function rethrowNameClash(err: unknown, name: string): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    throw new ConditionPresetNameTakenError(name);
  }
  throw err;
}

export async function createConditionPreset(
  ownerId: string,
  collectionId: string,
  input: ConditionPresetInput
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  const name = input.name.trim();
  if (!name) throw new Error("Name is required.");
  const ranking = await validateRanking(collectionId, input);

  // New rows sort to the end; `createdAt` orders a tie.
  const count = await collectionDb(collectionId).conditionPreset.count({ where: { collectionId } });
  try {
    return await collectionDb(collectionId).$transaction(async (tx) => {
      const preset = await tx.conditionPreset.create({
        data: { collectionId, name, sortOrder: count, goodEnoughRank: ranking.goodEnoughRank },
        select: { id: true },
      });
      await writeRanking(tx, preset.id, ranking);
      return preset.id;
    });
  } catch (err) {
    rethrowNameClash(err, name);
  }
}

/**
 * Rename a preset and replace its tiers and its line.
 *
 * **Every goal that names it reads the new ranking at once** — nothing was written from the old one,
 * so there is nothing to bring up to date and no open replacement pair is touched.
 */
export async function updateConditionPreset(
  ownerId: string,
  collectionId: string,
  presetId: string,
  input: ConditionPresetInput
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertPresetInCollection(collectionId, presetId);
  const name = input.name.trim();
  if (!name) throw new Error("Name is required.");
  const ranking = await validateRanking(collectionId, input);

  try {
    await collectionDb(collectionId).$transaction(async (tx) => {
      await tx.conditionPreset.update({
        where: { id: presetId },
        data: { name, goodEnoughRank: ranking.goodEnoughRank },
      });
      await writeRanking(tx, presetId, ranking);
    });
  } catch (err) {
    rethrowNameClash(err, name);
  }
}

/** Rename a preset, leaving its ranking as it is. */
export async function renameConditionPreset(
  ownerId: string,
  collectionId: string,
  presetId: string,
  newName: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertPresetInCollection(collectionId, presetId);
  const name = newName.trim();
  if (!name) throw new Error("Name is required.");
  try {
    await collectionDb(collectionId).conditionPreset.update({ where: { id: presetId }, data: { name } });
  } catch (err) {
    rethrowNameClash(err, name);
  }
}

/**
 * Delete a preset — **refused while a goal names it** ({@link ConditionPresetInUseError}), paused
 * goals included: a goal silently left with no condition preference would change what it says
 * without anyone having said so. The foreign key (`NO ACTION`) is the backstop for a goal that
 * takes the preset between the check and the delete.
 */
export async function deleteConditionPreset(
  ownerId: string,
  collectionId: string,
  presetId: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertPresetInCollection(collectionId, presetId);
  const goals = await collectionDb(collectionId).collectingGoal.findMany({
    where: { collectionId, presetId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { name: true },
  });
  if (goals.length > 0) throw new ConditionPresetInUseError(goals.map((g) => g.name));
  try {
    await collectionDb(collectionId).conditionPreset.delete({ where: { id: presetId } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      const now = await collectionDb(collectionId).collectingGoal.findMany({
        where: { collectionId, presetId },
        select: { name: true },
      });
      throw new ConditionPresetInUseError(now.map((g) => g.name));
    }
    throw err;
  }
}

export async function reorderConditionPresets(
  ownerId: string,
  collectionId: string,
  orderedIds: string[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const existing = await collectionDb(collectionId).conditionPreset.findMany({
    where: { collectionId },
    select: { id: true },
  });
  const existingIds = new Set(existing.map((p) => p.id));
  if (
    orderedIds.length !== existingIds.size ||
    new Set(orderedIds).size !== orderedIds.length ||
    !orderedIds.every((id) => existingIds.has(id))
  ) {
    throw new Error("Reorder list does not match the collection's condition priority presets.");
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [i, id] of orderedIds.entries()) {
      await tx.conditionPreset.update({ where: { id }, data: { sortOrder: i } });
    }
  });
}
