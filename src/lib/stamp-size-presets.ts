import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { collectionDb, personDb } from "./db-handles";
import { buildDescendantMap } from "./pricing";
import { MAX_SIZE_MM, MIN_SIZE_MM, roundSizeMm } from "./stamp-size";

// The collection's stamp size presets (#803; ADR-0048) — the dictionary, and the one write that
// puts a preset's pair onto stamps.
//
// A collector planning an album page knows a stamp's size without having the stamp: an overprint run
// is the same impression as the base issue he measured years ago, on another checklist. #763 gave a
// stamp a size and two ways to obtain one, and **both need a scan** — the ruler in `TileZoomView`
// through a scanning profile (#1443), or an estimate off a `ScanTile`'s crop. Its fallback cannot reach
// the figure either: `resolveStampSize` walks one checklist, and a new overprint run *is* its own
// checklist, so every stamp in it resolves to nothing. A preset is the way to state a figure he
// already knows, for a whole series at once, without measuring anything.
//
// ## Copied, never referenced
//
// Applying writes `Stamp.widthMm` / `Stamp.heightMm` and the relationship ends there. There is no
// `stampSizePresetId` on `Stamp`, nothing resolves a preset at read time, and nothing downstream can
// tell a stamp sized from a preset from one sized with a ruler — because there is nothing to tell.
// `AlbumTemplate` (#766) is the precedent, and the reason is #763's
// own: a size is either set on this stamp or absent, one source of truth. A reference would be a
// third state — *set, but somewhere else, and liable to change under you* — and every surface that
// draws a box (#769) or cuts a strip (#770) would have to learn about it.
//
// The cost is real and accepted: **correcting a preset does not correct stamps already set from it**
// (ADR-0048 §1). Correcting one is an ordinary edit of this row — `updateStampSizePreset` takes the
// pair as well as the label — and the stamps it already sized keep the figures they hold, which is
// what §1 says the bargain is. #803 scoped this module to a rename and stated that the pair was not
// editable; #804 needed a panel where a preset can be *corrected*, and the reasoning for the change
// is on `updateStampSizePreset` itself rather than summarised here.
//
// ## `src/lib/stamp-size.ts` gains nothing
//
// The resolution rule, the parsing and the rounding are unchanged, and `resolveStampSize`'s
// checklist fallback stays as it is: it is what a collection that has not used presets still relies
// on, and what covers stamps a preset was never applied to. A preset simply means more stamps state
// their own size, which is the state the fallback was always the substitute for.

/** How a preset states a size: the pair, in millimetres, at `SIZE_DECIMALS`. */
export interface StampSizePresetPair {
  widthMm: number;
  heightMm: number;
}

/** A preset as it is created — the pair, and the optional label. */
export interface StampSizePresetInput extends StampSizePresetPair {
  name?: string | null;
}

/** A preset as the picker and the Settings panel read one. */
export interface StampSizePresetData extends StampSizePresetPair {
  id: string;
  name: string | null;
  sortOrder: number;
}

/**
 * Raised on `@@unique([collectionId, widthMm, heightMm])`.
 *
 * Its own error rather than a generic failed save — `HawidStripTakenError`'s convention, and
 * for the same reason one model up: the **numbers are the identity** (ADR-0048 §3), so a second
 * preset stating the same pair is not a save that went wrong, it is the pair the collector was
 * reaching for already being on the list. The message says so.
 */
export class StampSizePresetPairTakenError extends Error {
  constructor(pair: StampSizePresetPair) {
    super(`A ${formatPair(pair)} preset is already saved.`);
    this.name = "StampSizePresetPairTakenError";
  }
}

/**
 * Raised by a figure this app will not accept as a dimension.
 *
 * #763's asymmetry, one layer down: a size that cannot be read is **nothing at all**, and storing it
 * as *no size* would be worse than refusing it, because the stamp then borrows its checklist
 * neighbour's figure and a hawid is cut to a number nobody accepted. `parseStampSizeInput` makes
 * that call for a form; this makes it for every other door into the module.
 */
export class StampSizePresetFigureError extends Error {
  /** `ofPreset` is false for a typed size applied without one (#1291), which has no preset to name. */
  constructor(field: "width" | "height", ofPreset = true) {
    const subject = ofPreset ? `The preset's ${field}` : `The ${field}`;
    super(`${subject} must be a figure in millimetres between ${MIN_SIZE_MM} and ${MAX_SIZE_MM}.`);
    this.name = "StampSizePresetFigureError";
  }
}

/** `25 × 30 mm`, the way the picker and the errors both say it. Not `formatStampSize`: that reads a
 *  half-stated pair, and a preset is never half. */
function formatPair(pair: StampSizePresetPair): string {
  return `${pair.widthMm} × ${pair.heightMm} mm`;
}

/**
 * One figure as the module will store it: bounds first, then rounded to `SIZE_DECIMALS`.
 *
 * **In that order, because that is `parseSizeMm`'s order** (#763) and the two are the same gate seen
 * from two doors — a preset saved from the attributes tab goes through `parseStampSizeInput`, and
 * one saved from anywhere else comes through here. A figure the form refuses must not be a figure
 * this accepts, or the rule would depend on which screen the collector was standing on.
 */
function normalizeFigure(mm: number, field: "width" | "height", ofPreset = true): number {
  if (!Number.isFinite(mm)) throw new StampSizePresetFigureError(field, ofPreset);
  if (mm < MIN_SIZE_MM || mm > MAX_SIZE_MM) throw new StampSizePresetFigureError(field, ofPreset);
  return roundSizeMm(mm);
}

/** The pair as it is stored, and therefore the pair the unique index compares. Rounding on the way
 *  in is what makes the value shown in the picker byte-for-byte the value that lands on the stamp:
 *  a figure carrying more precision, stored and quietly truncated by `Decimal(5, 1)`, would come
 *  back different from the one the collector accepted. */
function normalizePair(input: StampSizePresetPair, ofPreset = true): StampSizePresetPair {
  return {
    widthMm: normalizeFigure(input.widthMm, "width", ofPreset),
    heightMm: normalizeFigure(input.heightMm, "height", ofPreset),
  };
}

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await personDb(ownerId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/** One preset of the caller's own collection; any other is not found. */
async function ownPreset(
  ownerId: string,
  collectionId: string,
  presetId: string
): Promise<StampSizePresetData> {
  await assertCollectionOwner(ownerId, collectionId);
  const preset = await collectionDb(collectionId).stampSizePreset.findFirst({
    where: { id: presetId, collectionId },
    select: PRESET_SELECT,
  });
  if (!preset) throw new Error("Stamp size preset not found.");
  return presetData(preset);
}

const PRESET_SELECT = {
  id: true,
  widthMm: true,
  heightMm: true,
  name: true,
  sortOrder: true,
} satisfies Prisma.StampSizePresetSelect;

type PresetRow = {
  id: string;
  widthMm: Prisma.Decimal;
  heightMm: Prisma.Decimal;
  name: string | null;
  sortOrder: number;
};

/** `Decimal` turned into the plain numbers every pure rule in the app is written against —
 *  `stampSizeFields`' job for a stamp, done here for a preset. */
function presetData(row: PresetRow): StampSizePresetData {
  return {
    id: row.id,
    widthMm: row.widthMm.toNumber(),
    heightMm: row.heightMm.toNumber(),
    name: row.name,
    sortOrder: row.sortOrder,
  };
}

/** The collection's presets in the collector's own dragged order — which is the order the picker
 *  reads them in. Deliberately not most-recently-used: a list that reorders itself cannot be found
 *  by muscle memory (ADR-0048, *Deliberately left out*). */
export async function getStampSizePresets(
  ownerId: string,
  collectionId: string
): Promise<StampSizePresetData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).stampSizePreset.findMany({
    where: { collectionId },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: PRESET_SELECT,
  });
  return rows.map(presetData);
}

function rethrowPairClash(err: unknown, pair: StampSizePresetPair): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    throw new StampSizePresetPairTakenError(pair);
  }
  throw err;
}

/**
 * Saves a pair, appended at the end of the collector's order.
 *
 * The name is optional on purpose (ADR-0048 §3): the button that calls this sits beside the width
 * and height fields on the attributes tab and saves **whatever is in them at that moment**, so a
 * required name would put a text field between finishing a measurement and keeping it — the exact
 * moment this feature exists to make cheap. Naming happens afterwards, in Settings.
 */
export async function createStampSizePreset(
  ownerId: string,
  collectionId: string,
  input: StampSizePresetInput
): Promise<StampSizePresetData> {
  await assertCollectionOwner(ownerId, collectionId);
  const pair = normalizePair(input);
  try {
    return await collectionDb(collectionId).$transaction(async (tx) => {
      const last = await tx.stampSizePreset.findFirst({
        where: { collectionId },
        orderBy: { sortOrder: "desc" },
        select: { sortOrder: true },
      });
      const row = await tx.stampSizePreset.create({
        data: {
          collectionId,
          ...pair,
          name: input.name?.trim() || null,
          sortOrder: last ? last.sortOrder + 1 : 0,
        },
        select: PRESET_SELECT,
      });
      return presetData(row);
    });
  } catch (err) {
    rethrowPairClash(err, pair);
  }
}

/**
 * Corrects a preset: the pair, the label, or both.
 *
 * **#803 scoped this as a rename and said the pair was not editable; #804 is where that stops
 * holding**, so the reasoning is recorded here rather than left as a silent widening. The argument
 * for immutability was that the numbers are the identity, so changing them changes which preset this
 * is — a delete and a create. Three things say otherwise once there is a panel:
 *
 * - **ADR-0048 §1 describes correcting a preset in place.** *"A preset saved as 25.0 × 30.0 and later
 *   found to be 25.0 × 29.5 leaves every stamp it touched holding the old pair."* That sentence needs
 *   an *it* that survives the correction; under a delete and a create there are two presets and
 *   nothing was corrected.
 * - **`HawidStrip` — the shape §3 borrowed for the identity rule — edits its identity height** through
 *   `updateHawidStrip`. Taking the precedent for what the identity *is* and refusing it for whether
 *   the identity may be fixed is half a precedent.
 * - **A delete and a create loses the collector's dragged position**, because {@link
 *   createStampSizePreset} appends at the end. ADR-0048 keeps a dragged order precisely so the list
 *   can be found by muscle memory, and correcting a typo by re-adding reproduces the very reordering
 *   that argument rules out.
 *
 * Nothing points at a preset, so correcting one writes to no stamp — the same property that makes
 * deleting safe. The stamps already set from the old pair keep it, which is ADR-0048 §1's accepted
 * cost and is unchanged by this.
 *
 * The duplicate-pair error stays a single error class: this path maps P2002 through the same
 * {@link rethrowPairClash} the create path uses, so correcting one preset onto another's pair reads
 * as *that pair is already saved* rather than as a save that went wrong.
 */
export async function updateStampSizePreset(
  ownerId: string,
  collectionId: string,
  presetId: string,
  input: StampSizePresetInput
): Promise<void> {
  await ownPreset(ownerId, collectionId, presetId);
  const pair = normalizePair(input);
  try {
    await collectionDb(collectionId).stampSizePreset.update({
      where: { id: presetId },
      data: { ...pair, name: input.name?.trim() || null },
    });
  } catch (err) {
    rethrowPairClash(err, pair);
  }
}

/** Deletes a preset. **Nothing points at one** — applying copies the pair onto the stamp — so there
 *  is no in-use check to make and nothing to warn about: the stamps it sized keep the figures they
 *  hold, which is the whole of decision 1. */
export async function deleteStampSizePreset(
  ownerId: string,
  collectionId: string,
  presetId: string
): Promise<void> {
  await ownPreset(ownerId, collectionId, presetId);
  await collectionDb(collectionId).stampSizePreset.delete({ where: { id: presetId } });
}

/** Persists a new order. `orderedIds` must be exactly the collection's presets; `sortOrder` is
 *  rewritten to match array position, as `reorderHawidStrips` does. */
export async function reorderStampSizePresets(
  ownerId: string,
  collectionId: string,
  orderedIds: string[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const existing = await collectionDb(collectionId).stampSizePreset.findMany({
    where: { collectionId },
    select: { id: true },
  });
  const existingIds = new Set(existing.map((p) => p.id));
  if (orderedIds.length !== existingIds.size || !orderedIds.every((id) => existingIds.has(id))) {
    throw new Error("Reorder list does not match the collection's stamp size presets.");
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [i, id] of orderedIds.entries()) {
      await tx.stampSizePreset.update({ where: { id }, data: { sortOrder: i } });
    }
  });
}

/**
 * A preset's pair, for a write that puts it on stamps **as they are created** — the stamp-range
 * dialog (#807), where the collector types `Mi 1-20`, picks the size, and the stamps are born with
 * it.
 *
 * That entry point takes the pair rather than calling {@link applyStampSizePreset}, and the reason is
 * that everything the apply exists to do is vacuous there: a stamp that does not exist yet has no
 * size to skip (§6) and no subtree to descend (§7), so there is nothing to preview either — #807
 * refuses the confirmation for exactly that reason. What is left is copying two numbers, and doing
 * it inside the creating transaction is what makes *born with it* true: an apply run afterwards
 * would be a second write that can fail after the first has landed, leaving a range on the issue
 * without the size the collector chose. Copied, not referenced (§1), either way.
 *
 * Scoped to the collection the stamps are being created in: a preset from another collection is an
 * error, not a size.
 */
export async function getStampSizePresetPair(
  collectionId: string,
  presetId: string
): Promise<StampSizePresetPair> {
  const preset = await collectionDb(collectionId).stampSizePreset.findFirst({
    where: { id: presetId, collectionId },
    select: PRESET_SELECT,
  });
  if (!preset) throw new Error("Stamp size preset not found.");
  const { widthMm, heightMm } = presetData(preset);
  return { widthMm, heightMm };
}

/**
 * What a preset is being applied to (ADR-0048 §4). Four entry points; three of them name an existing
 * set of stamps and come here — an issue and a checklist name themselves, the stamp tree's selection
 * names an explicit list. The fourth, the stamp-range dialog, names stamps that do not exist yet and
 * takes {@link getStampSizePresetPair} instead.
 */
export type StampSizePresetSubject =
  | { kind: "issue"; issueId: string }
  | { kind: "checklist"; checklistId: string }
  | { kind: "stamps"; stampIds: string[] };

/** What an apply does with its pair, whichever way the pair was named. */
interface ApplyStampSizeOptions {
  collectionId: string;
  subject: StampSizePresetSubject;
  /** Whether stamps that already state a figure are written over. **Defaults to false**, and the
   *  dialog's checkbox is unchecked (ADR-0048 §6). */
  overwriteStated?: boolean;
  /** Count and report, write nothing. What the dialog calls before the collector commits. */
  preview?: boolean;
}

export interface ApplyStampSizePresetInput extends ApplyStampSizeOptions {
  presetId: string;
}

/** A width × height typed into the apply dialog rather than chosen as a preset (#1291). */
export interface ApplyStampSizeInput extends ApplyStampSizeOptions, StampSizePresetPair {}

/**
 * What the apply did, or would do. The counts are what the dialog states before anything is written
 * — *17 stamps have no size and will get 25 × 30 mm; 3 already state one*.
 */
export interface StampSizePresetApplyResult extends StampSizePresetPair {
  /** Every stamp the subject reaches, variant descendants included. What the preview counts over. */
  total: number;
  /** Stamps storing neither figure. These take the pair whatever the checkbox says. */
  withoutSize: number;
  /** Stamps storing at least one figure. Skipped unless `overwriteStated`. */
  withStatedSize: number;
  /**
   * How many of `withStatedSize` state only **one** of the two figures.
   *
   * A subset, not a fourth bucket — the skipping rule does not distinguish them. It is here because
   * decision 6's dialog says *"3 already state one"*, and a collector reading that about a stamp
   * showing a width and no height cannot tell why it was skipped. Splitting the count in the write
   * lets #805 decide the wording with the fact in hand; a single number would leave the dialog no
   * way to be more precise than the sentence it was given.
   */
  withPartialSize: number;
  /** Rows actually written. **Zero on a preview**, which is how a caller tells the two apart. */
  written: number;
}

/** The subject's own stamps, before the subtree walk — and the check that it belongs to this
 *  collection at all, made explicitly rather than folded into the `where`: an issue in somebody
 *  else's collection must be an error, not an empty result reported as *nothing to do*. */
async function resolveSubjectRoots(
  collectionId: string,
  subject: StampSizePresetSubject
): Promise<string[]> {
  const db = collectionDb(collectionId);
  if (subject.kind === "issue") {
    const issue = await db.issue.findFirst({
      where: { id: subject.issueId, collectionId },
      select: { id: true },
    });
    if (!issue) throw new Error("Issue not found.");
    const members = await db.issueMember.findMany({
      where: { issueId: subject.issueId },
      select: { stampId: true },
    });
    return members.map((m) => m.stampId);
  }
  if (subject.kind === "checklist") {
    const checklist = await db.checklist.findFirst({
      where: { id: subject.checklistId, collectionId },
      select: { id: true },
    });
    if (!checklist) throw new Error("Checklist not found.");
    const entries = await db.checklistStamp.findMany({
      where: { checklistId: subject.checklistId },
      select: { stampId: true },
    });
    return entries.map((e) => e.stampId);
  }
  const wanted = [...new Set(subject.stampIds)];
  if (wanted.length === 0) return [];
  const found = await db.stamp.findMany({
    where: { id: { in: wanted }, collectionId },
    select: { id: true },
  });
  if (found.length !== wanted.length) throw new Error("Stamp not found in this collection.");
  return found.map((s) => s.id);
}

/**
 * Every stamp a subject reaches: its own, and **every descendant of every one of them, at any
 * depth** — `309`, `309A`, `309AP`, `309APa`.
 *
 * ADR-0048 §7, and it will look like a breach of #763's "nothing is inherited down the variant
 * tree", which is why it is spelled out here as well as there. That rule is about **resolution** —
 * a child does not *read* its parent's value, it states its own or none. This is a **write**: the
 * collector is asserting a figure about a printing, and a variant of an overprint is the same
 * impression on the same paper, so writing it to the subtree stores a real value on each stamp,
 * which is what every other size in the app is. Leaving the subtree out would leave exactly the
 * stamps that reach an album page sizeless — a specialized page is made of variants — and they
 * would then fall back to a checklist neighbour, which is the borrowing this feature exists to
 * avoid.
 *
 * **No `actsAsVariant` filter, and its absence is deliberate** — *decided with the collector,
 * 2026-09-06*, recorded in ADR-0048 §7. Say so here rather than only in the pull request, because
 * every other walk of these edges in this codebase filters — `checklist-variant-rollup.ts`, the
 * unknown-variant valuation, the headline-price rollup — so a reader who knows the codebase will
 * read an unfiltered descent as an oversight and restore the predicate.
 *
 * They filter because `actsAsVariant` decides whether *holding* a child is another way of holding
 * its parent (ADR-0010 §3), which is a question about **collecting** — and it is the collector's own
 * classification, per subtype and overridable per stamp (`variant-classification.ts`), not a fact the
 * app derives. This walk asks a question about **paper**: a plate flaw under `309` came off the same
 * press at the same size, and it is as much of a specialized page as `309A` is. Gating the write on
 * that flag would answer a question about millimetres with an answer about collecting, and leave
 * sizeless a stamp whose size nobody doubts. So the walk descends **through** a distinct entry as
 * well as into it — the flag is not consulted at any level.
 *
 * One recursive walk whatever the subject's size — `pricing.ts`'s `buildDescendantMap`, the walk the
 * price rollup and the completeness rollup already take.
 */
async function expandSubtree(collectionId: string, rootIds: string[]): Promise<string[]> {
  const ids = new Set(rootIds);
  if (ids.size === 0) return [];
  const descendantsByRoot = await buildDescendantMap(collectionId, ids);
  for (const set of descendantsByRoot.values()) for (const id of set) ids.add(id);
  return [...ids];
}

/**
 * Writes a preset's pair onto a subject's stamps, or reports what it would write.
 *
 * **Skipping a stated size is the default and the whole of ADR-0048 §6.** A stated size is either a
 * measurement taken with the ruler at a stated dpi or a figure the collector typed on purpose, and a
 * bulk write that silently replaced it would destroy the most expensive data in the feature with the
 * same click that fills in the cheapest. Overwriting stays possible — a series whose early figure
 * was wrong is exactly what a preset should be able to correct — but it is a second decision, taken
 * with the counts on screen.
 *
 * **A stamp storing *either* figure counts as stating one**, which is deliberately not
 * `statedStampSize`'s rule. That rule — half a size is no size — governs **resolution**: half a box
 * cannot be drawn, so a stamp holding only a width resolves through its checklist like one holding
 * nothing. The guard here is not about drawing a box, it is about what the collector typed, and a
 * lone width is as typed as a pair. Reading it as *no size* would let an unchecked checkbox erase
 * it, which is the one outcome §6 exists to prevent.
 *
 * There is nothing to preview about *inherited* sizes: #763 stores none, so a stamp resolving
 * through its checklist is, to this write, a stamp with no size.
 */
export async function applyStampSizePreset(
  ownerId: string,
  input: ApplyStampSizePresetInput
): Promise<StampSizePresetApplyResult> {
  const { widthMm, heightMm } = await ownPreset(ownerId, input.collectionId, input.presetId);
  return applyPairToSubject(input.collectionId, { widthMm, heightMm }, input);
}

/**
 * Writes a typed width × height onto a subject's stamps, or reports what it would write — the same
 * apply as {@link applyStampSizePreset} for a size that occurs in one series and nowhere else, which
 * the collector should not have to save as a preset just to use once (#1291).
 *
 * **It is the same write, not a second one.** The subject, the subtree, the skip-by-default and the
 * counts all come from the one function below; the only thing that differs is where the two figures
 * came from. The figures pass the preset's own gate — bounds, then rounding to `SIZE_DECIMALS` — so
 * a pair typed here lands on the stamp exactly as the same pair saved as a preset would.
 *
 * **Nothing is saved as a preset on the way.** Keeping the typed pair was not asked for, and a preset
 * nobody named would sit in the picker offering a size from one series to every other.
 */
export async function applyStampSize(
  ownerId: string,
  input: ApplyStampSizeInput
): Promise<StampSizePresetApplyResult> {
  await assertCollectionOwner(ownerId, input.collectionId);
  const pair = normalizePair({ widthMm: input.widthMm, heightMm: input.heightMm }, false);
  return applyPairToSubject(input.collectionId, pair, input);
}

async function applyPairToSubject(
  collectionId: string,
  { widthMm, heightMm }: StampSizePresetPair,
  input: ApplyStampSizeOptions
): Promise<StampSizePresetApplyResult> {
  const roots = await resolveSubjectRoots(collectionId, input.subject);
  const stampIds = await expandSubtree(collectionId, roots);

  const empty: StampSizePresetApplyResult = {
    widthMm,
    heightMm,
    total: 0,
    withoutSize: 0,
    withStatedSize: 0,
    withPartialSize: 0,
    written: 0,
  };
  if (stampIds.length === 0) return empty;

  const rows = await collectionDb(collectionId).stamp.findMany({
    where: { id: { in: stampIds }, collectionId },
    select: { id: true, widthMm: true, heightMm: true },
  });

  const sizeless: string[] = [];
  const stated: string[] = [];
  let partial = 0;
  for (const row of rows) {
    if (row.widthMm === null && row.heightMm === null) sizeless.push(row.id);
    else {
      stated.push(row.id);
      if (row.widthMm === null || row.heightMm === null) partial += 1;
    }
  }

  const result: StampSizePresetApplyResult = {
    widthMm,
    heightMm,
    total: rows.length,
    withoutSize: sizeless.length,
    withStatedSize: stated.length,
    withPartialSize: partial,
    written: 0,
  };
  if (input.preview) return result;

  const targets = input.overwriteStated ? [...sizeless, ...stated] : sizeless;
  if (targets.length === 0) return result;

  // Scoped by `collectionId` as well as by id: the ids came from this collection's own reads, and
  // repeating the tenancy bound on the write is what keeps that true of the write itself.
  const { count } = await collectionDb(collectionId).stamp.updateMany({
    where: { id: { in: targets }, collectionId },
    // A preset's figure was measured with no scanner, so whatever profile an earlier measurement
    // recorded goes with the size it described (#1443).
    data: { widthMm, heightMm, sizeScanningProfileId: null },
  });
  result.written = count;
  return result;
}
