import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import {
  ladderSteps,
  normalizeLadder,
  type CertStepRow,
  type LadderStep,
  type LadderStepInput,
} from "./collecting-goal-certificate-rules";

// Certificate requirement sets (#3171) — certificate ladders defined once in Settings and named by
// collecting goals, the way condition priority presets are (`condition-presets.ts`). The rules a
// ladder means are in `collecting-goal-certificate-rules.ts`, the same for a set's rows as for a
// goal's own; this module only keeps the rows and answers for whose they are.
//
// A set is **referenced** by the goals that name it (the owner, 2026-12-13, "Tak, zestaw wspólny"):
// editing one changes every such goal at once, which is safe because everything a goal says is
// derived on read. For the same reason a set in use is not deleted from under its goals.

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
  const preset = await collectionDb(collectionId).certificatePreset.findFirst({
    where: { id: presetId, collectionId },
    select: { id: true },
  });
  if (!preset) throw new Error("Certificate requirement set not found.");
}

/** Raised on `@@unique([collectionId, name])`. */
export class CertificatePresetNameTakenError extends Error {
  constructor(name: string) {
    super(`A set called "${name}" already exists.`);
    this.name = "CertificatePresetNameTakenError";
  }
}

/** The refusal to delete a set a goal names. */
export class CertificatePresetInUseError extends Error {
  constructor(readonly goalNames: string[]) {
    super(
      goalNames.length === 1
        ? `This set is used by the goal "${goalNames[0]}". Choose other certificate requirements there first.`
        : `This set is used by ${goalNames.length} goals: ${goalNames.join(", ")}. Choose other certificate requirements there first.`
    );
    this.name = "CertificatePresetInUseError";
  }
}

/** A set as every screen reads it. */
export interface CertificatePresetData {
  id: string;
  name: string;
  /** The ladder, lowest threshold first, in the collection's base currency. */
  ladder: LadderStep[];
  /** The goals that name this set, in their own order. A set with any cannot be deleted. */
  goals: { id: string; name: string }[];
}

/** What an editor hands in: a name over the ladder. */
export interface CertificatePresetInput {
  name: string;
  ladder: readonly LadderStepInput[];
}

const PRESET_SELECT = {
  id: true,
  name: true,
  steps: {
    select: { minValue: true, certificateStatusId: true },
    orderBy: [{ minValue: "asc" }, { certificateStatus: { sortOrder: "asc" } }, { id: "asc" }],
  },
  goals: {
    select: { id: true, name: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  },
} satisfies Prisma.CertificatePresetSelect;

type PresetRow = Prisma.CertificatePresetGetPayload<{ select: typeof PRESET_SELECT }>;

function toPresetData(row: PresetRow): CertificatePresetData {
  const rows: CertStepRow[] = row.steps.map((step) => ({
    minValue: step.minValue.toNumber(),
    certificateStatusId: step.certificateStatusId,
  }));
  return { id: row.id, name: row.name, ladder: ladderSteps(rows), goals: row.goals };
}

/** The collection's sets in the order they were dragged into. */
export async function listCertificatePresets(
  ownerId: string,
  collectionId: string
): Promise<CertificatePresetData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).certificatePreset.findMany({
    where: { collectionId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: PRESET_SELECT,
  });
  return rows.map(toPresetData);
}

/** The name and the ladder to store, normalised by the rules and checked against the collection:
 *  every certificate status named is this collection's. */
async function validatePreset(
  collectionId: string,
  input: CertificatePresetInput
): Promise<{ name: string; ladder: CertStepRow[] }> {
  const name = input.name.trim();
  if (!name) throw new Error("Name is required.");
  const ladder = normalizeLadder(input.ladder);
  const statusIds = [...new Set(ladder.map((r) => r.certificateStatusId))];
  if (statusIds.length > 0) {
    const found = await collectionDb(collectionId).certificateStatus.count({
      where: { collectionId, id: { in: statusIds } },
    });
    if (found !== statusIds.length) throw new Error("A certificate status is not in this collection.");
  }
  return { name, ladder };
}

/** The rows written as one replacement: the editor owns the whole ladder and hands it back whole. */
async function writeLadder(tx: DbTransaction, presetId: string, ladder: CertStepRow[]): Promise<void> {
  await tx.certificatePresetStep.deleteMany({ where: { presetId } });
  if (ladder.length > 0) {
    await tx.certificatePresetStep.createMany({
      data: ladder.map((row) => ({
        presetId,
        minValue: new Prisma.Decimal(row.minValue.toFixed(2)),
        certificateStatusId: row.certificateStatusId,
      })),
    });
  }
}

function rethrowNameClash(err: unknown, name: string): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    throw new CertificatePresetNameTakenError(name);
  }
  throw err;
}

/** A new set at the end of the list; its id, so *Save as a set…* can pick it at once. */
export async function createCertificatePreset(
  ownerId: string,
  collectionId: string,
  input: CertificatePresetInput
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);
  const preset = await validatePreset(collectionId, input);

  // New rows sort to the end; `createdAt` orders a tie.
  const count = await collectionDb(collectionId).certificatePreset.count({ where: { collectionId } });
  try {
    return await collectionDb(collectionId).$transaction(async (tx) => {
      const created = await tx.certificatePreset.create({
        data: { collectionId, name: preset.name, sortOrder: count },
        select: { id: true },
      });
      await writeLadder(tx, created.id, preset.ladder);
      return created.id;
    });
  } catch (err) {
    rethrowNameClash(err, preset.name);
  }
}

/**
 * Rename a set and replace its ladder.
 *
 * **Every goal that names it reads the new ladder at once** — nothing was written from the old one,
 * so there is nothing to bring up to date.
 */
export async function updateCertificatePreset(
  ownerId: string,
  collectionId: string,
  presetId: string,
  input: CertificatePresetInput
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertPresetInCollection(collectionId, presetId);
  const preset = await validatePreset(collectionId, input);
  try {
    await collectionDb(collectionId).$transaction(async (tx) => {
      await tx.certificatePreset.update({ where: { id: presetId }, data: { name: preset.name } });
      await writeLadder(tx, presetId, preset.ladder);
    });
  } catch (err) {
    rethrowNameClash(err, preset.name);
  }
}

/**
 * Delete a set — **refused while a goal names it** ({@link CertificatePresetInUseError}), paused goals
 * included: a goal silently left asking for no certificate would change what it says without anyone
 * having said so. The foreign key (`NO ACTION`) is the backstop for a goal that takes the set between
 * the check and the delete.
 */
export async function deleteCertificatePreset(
  ownerId: string,
  collectionId: string,
  presetId: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertPresetInCollection(collectionId, presetId);
  const goals = await collectionDb(collectionId).collectingGoal.findMany({
    where: { collectionId, certPresetId: presetId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { name: true },
  });
  if (goals.length > 0) throw new CertificatePresetInUseError(goals.map((g) => g.name));
  try {
    await collectionDb(collectionId).certificatePreset.delete({ where: { id: presetId } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      const now = await collectionDb(collectionId).collectingGoal.findMany({
        where: { collectionId, certPresetId: presetId },
        select: { name: true },
      });
      throw new CertificatePresetInUseError(now.map((g) => g.name));
    }
    throw err;
  }
}

export async function reorderCertificatePresets(
  ownerId: string,
  collectionId: string,
  orderedIds: string[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const existing = await collectionDb(collectionId).certificatePreset.findMany({
    where: { collectionId },
    select: { id: true },
  });
  const existingIds = new Set(existing.map((p) => p.id));
  if (
    orderedIds.length !== existingIds.size ||
    new Set(orderedIds).size !== orderedIds.length ||
    !orderedIds.every((id) => existingIds.has(id))
  ) {
    throw new Error("Reorder list does not match the collection's certificate requirement sets.");
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [i, id] of orderedIds.entries()) {
      await tx.certificatePreset.update({ where: { id }, data: { sortOrder: i } });
    }
  });
}
