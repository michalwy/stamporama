import "server-only";
import { COUNTING_CHECKLIST_MEMBER } from "./issue-format-series";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";
import { assertAlbumFrameOrnament } from "./album-ornament-store";
import {
  ALBUM_SOURCE_SELECT,
  albumCandidates,
  albumOwnKinds,
  countGoalAlbumChecklists,
  getAlbumGoalChoice,
  goalCoversAlbumArea,
  goalsCoveringAreas,
  listAlbumGoalChoices,
  readAlbumGathering,
  type AlbumGathering,
  type AlbumGoalChoice,
} from "./album-goal";
import { AlbumGoalError, normalizeAlbumYears } from "./album-goal-rules";
import {
  appendAlbumChapters,
  ensureChapterTitlePages,
  goalChapterAreas,
  previewGoalChapters,
  spanningChecklistAreas,
  type AlbumChapterPreview,
} from "./album-chapters";
import { readCollectionAreas } from "./areas";
import { compareCatalogOrder } from "./album-chapter-rules";
import { orderedChecklistStampIds } from "./checklists";
import { normalizeLanguage } from "./languages";
import { translationsByLanguage } from "./translations";
import {
  asAlbumBorderStyle,
  asAlbumBoxBorderStyle,
  asAlbumLabelPosition,
  asAlbumTitlePlacement,
  asAlbumFooterPlacement,
  asAlbumVerticalPlacement,
  asAlbumPagePlacement,
  albumRenderPreset,
  DEFAULT_ALBUM_PRESET,
  type AlbumBoxGaps,
  type AlbumRenderPreset,
  type AlbumVerticalPlacement,
} from "./album-template-rules";
import {
  asAlbumBlockBreak,
  asAlbumTextBlockSide,
  asAlbumTextRole,
  isEmptyBoxAdjustment,
  type AlbumBoxAdjustmentValue,
  type AlbumTextBlockSide,
} from "./album-corrections";
import type { AlbumBlockBreak, AlbumTextRole } from "./album-layout";
import { albumPrintModeOffered, asAlbumPrintMode, type AlbumPrintMode } from "./album-print-mode";
import { asChecklistKind, type ChecklistKind } from "./checklist-kind";
import { normalizeChecklistKinds } from "./collecting-goal-scope-rules";
import {
  asAlbumFreeElementKind,
  asAlbumFreeTextAlign,
  type AlbumFreeElementKind,
  type AlbumFreeTextAlign,
} from "./album-free-page";

// Albums (#767) — the Prisma side. The design is #755; ADR-0045 states the model.
//
// **Seeded, never referenced** (#308, #766). Creating an album copies a template's values onto it
// and the link ends there, so an album carries no `albumTemplateId` and editing a template changes
// nothing that has already been planned. That rule matters more here than anywhere else it is
// applied: the thing already planned may be in a binder with stamps glued to it.
//
// The geometry itself is not in this file and must not arrive here. `album-layout.ts` is the plan,
// `album-plan.ts` is what feeds it from these rows, and this module only moves data.

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await prisma.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/** Resolve an album to its collection, so every write can be authorized from the id alone. */
async function resolveAlbumCollection(albumId: string): Promise<string> {
  const row = await prisma.album.findUnique({
    where: { id: albumId },
    select: { collectionId: true },
  });
  if (!row) throw new Error("Album not found.");
  return row.collectionId;
}

async function resolveEntryAlbum(entryId: string): Promise<{ albumId: string; collectionId: string }> {
  const row = await prisma.albumEntry.findUnique({
    where: { id: entryId },
    select: { albumId: true, album: { select: { collectionId: true } } },
  });
  if (!row) throw new Error("Album entry not found.");
  return { albumId: row.albumId, collectionId: row.album.collectionId };
}

/** Raised on `@@unique([collectionId, name])`. Its own error rather than a generic failed save
 *  (`AlbumTemplateNameTakenError`'s rule): an album is printed by name, and a footer naming one of
 *  two identically-titled binders is a card nobody can file. */
export class AlbumNameTakenError extends Error {
  constructor(name: string) {
    super(`An album called "${name}" already exists.`);
    this.name = "AlbumNameTakenError";
  }
}

/** The preset columns, listed once. The same list as `album-templates.ts`'s, and it has to stay the
 *  same list — `AlbumRenderPreset` is what makes that checkable. */
const PRESET_SELECT = {
  pageWidthMm: true,
  pageHeightMm: true,
  marginTopMm: true,
  marginRightMm: true,
  marginBottomMm: true,
  marginLeftMm: true,
  blocksPerBand: true,
  blockGapMm: true,
  borderStyle: true,
  borderWidthMm: true,
  borderInsetMm: true,
  borderGapMm: true,
  frameOrnament: true,
  frameOrnamentSizeMm: true,
  verticalPlacement: true,
  titlePlacement: true,
  titleFrameGapMm: true,
  footerPlacement: true,
  footerOffsetMm: true,
  footerFrameGapMm: true,
  boxGapXMm: true,
  boxGapYMm: true,
  headingSpaceAboveMm: true,
  headingSpaceBelowMm: true,
  labelGapMm: true,
  titleSpaceAboveMm: true,
  titleSpaceBelowMm: true,
  chapterSpaceAboveMm: true,
  chapterSpaceBelowMm: true,
  subheadingSpaceAboveMm: true,
  subheadingSpaceBelowMm: true,
  verticalClearanceMm: true,
  horizontalMarginMm: true,
  titleFace: true,
  titleSizePt: true,
  printTitle: true,
  chapterFace: true,
  chapterSizePt: true,
  headingFace: true,
  headingSizePt: true,
  subheadingFace: true,
  subheadingSizePt: true,
  labelFace: true,
  labelSizePt: true,
  footerFace: true,
  footerSizePt: true,
  boxBorderStyle: true,
  boxBorderWidthMm: true,
  labelPosition: true,
  printPhotos: true,
  photoOpacityPercent: true,
  chapterTemplate: true,
  checklistTemplate: true,
  boxLabelTemplate: true,
  footerTemplate: true,
} satisfies Prisma.AlbumSelect;

const ALBUM_SELECT = {
  id: true,
  collectionId: true,
  collectionAreaId: true,
  goalId: true,
  yearFrom: true,
  yearTo: true,
  countStandard: true,
  countSpecialised: true,
  name: true,
  language: true,
  dismissedNameSuggestion: true,
  ...PRESET_SELECT,
} satisfies Prisma.AlbumSelect;

type AlbumRow = Prisma.AlbumGetPayload<{ select: typeof ALBUM_SELECT }>;

/** An album as every surface reads one: its identity and the preset it prints under. */
export interface AlbumData extends AlbumRenderPreset {
  id: string;
  collectionId: string;
  /** The area the album is made on: what suggests its name and gives a page range its prefix — and
   *  what the album gathers from while it has no goal. */
  collectionAreaId: string;
  /** The collecting goal the album takes its contents from (#3261), or null — it gathers from its
   *  area's subtree, as every album did before. */
  goalId: string | null;
  /** The album's own span of years inside its goal; either end may be open, both null is every year
   *  of the goal. Read only with a goal. */
  yearFrom: number | null;
  yearTo: number | null;
  /** The album's own choice of checklist kinds; null is *as the goal*. Read only with a goal. */
  checklistKinds: ChecklistKind[] | null;
  name: string;
  language: string;
  /** The area's translated name this album was offered and turned down (#1311), or null. */
  dismissedNameSuggestion: string | null;
}

/** The six choice columns come back as `string`; everything else is already its own type. */
function toAlbumData({ countStandard, countSpecialised, ...row }: AlbumRow): AlbumData {
  return {
    ...row,
    checklistKinds: albumOwnKinds({ countStandard, countSpecialised }),
    borderStyle: asAlbumBorderStyle(row.borderStyle),
    boxBorderStyle: asAlbumBoxBorderStyle(row.boxBorderStyle),
    labelPosition: asAlbumLabelPosition(row.labelPosition),
    verticalPlacement: asAlbumVerticalPlacement(row.verticalPlacement),
    titlePlacement: asAlbumTitlePlacement(row.titlePlacement),
    footerPlacement: asAlbumFooterPlacement(row.footerPlacement),
  };
}

/** An album on the list screen: what it is, where its contents come from, and how much of it
 *  there is. */
export interface AlbumSummary {
  id: string;
  name: string;
  language: string;
  collectionAreaId: string;
  areaName: string;
  /** The goal the album takes its contents from (#3261), or null — it gathers from its area. */
  goal: { id: string; name: string } | null;
  /** The album's own years inside that goal; both null is every year of the goal. */
  yearFrom: number | null;
  yearTo: number | null;
  /** For an album with no goal: the goals covering its area, each offered as *Link*. Empty for an
   *  album on a goal. */
  linkGoals: { id: string; name: string }[];
  entryCount: number;
}

export async function getAlbums(ownerId: string, collectionId: string): Promise<AlbumSummary[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.album.findMany({
    where: { collectionId },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      language: true,
      collectionAreaId: true,
      collectionArea: { select: { name: true } },
      goal: { select: { id: true, name: true } },
      yearFrom: true,
      yearTo: true,
      _count: { select: { entries: true } },
    },
  });
  // What an album still gathering from its area could be linked to — never linked for the collector.
  const covering = await goalsCoveringAreas(
    collectionId,
    rows.filter((row) => row.goal === null).map((row) => row.collectionAreaId)
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    language: row.language,
    collectionAreaId: row.collectionAreaId,
    areaName: row.collectionArea.name,
    goal: row.goal,
    yearFrom: row.goal ? row.yearFrom : null,
    yearTo: row.goal ? row.yearTo : null,
    linkGoals: row.goal ? [] : (covering.get(row.collectionAreaId) ?? []),
    entryCount: row._count.entries,
  }));
}

export async function getAlbum(ownerId: string, albumId: string): Promise<AlbumData | null> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  const row = await prisma.album.findUnique({ where: { id: albumId }, select: ALBUM_SELECT });
  return row ? toAlbumData(row) : null;
}

/** What creating an album needs beyond its preset. */
export interface AlbumInput {
  name: string;
  language: string;
  /**
   * The collecting goal the album takes its contents from (#3261). With one, the album's area is
   * the goal's own (`albumAreaForGoal`) and `collectionAreaId` is not read.
   */
  goalId?: string | null;
  /** The album's own years inside the goal; read only with a goal. */
  yearFrom?: number | null;
  yearTo?: number | null;
  /** The area an album with no goal is made on and gathers from. Required without a goal. */
  collectionAreaId?: string;
}

function rethrowNameClash(err: unknown, name: string): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    throw new AlbumNameTakenError(name);
  }
  throw err;
}

/** Where a new album's contents come from: a goal with the area it gives, or an area alone. */
async function resolveNewAlbumSource(
  collectionId: string,
  input: AlbumInput
): Promise<{
  collectionAreaId: string;
  goalId: string | null;
  yearFrom: number | null;
  yearTo: number | null;
  /** The chapters the album starts with, one area each (#3262) — none for an album on an area. */
  chapterAreas: string[];
}> {
  if (input.goalId) {
    const goal = await getAlbumGoalChoice(collectionId, input.goalId);
    if (!goal) throw new AlbumGoalError("Collecting goal not found in this collection.");
    if (!goal.areaId) {
      throw new AlbumGoalError(
        `The goal "${goal.name}" has no scope line yet, so there is nothing to make an album of.`
      );
    }
    const years = normalizeAlbumYears(input.yearFrom ?? null, input.yearTo ?? null);
    const chapterAreas = await goalChapterAreas(
      collectionId,
      goal.lines,
      await readCollectionAreas(collectionId)
    );
    return { collectionAreaId: goal.areaId, goalId: goal.id, ...years, chapterAreas };
  }
  const area = input.collectionAreaId
    ? await prisma.collectionArea.findFirst({
        where: { id: input.collectionAreaId, collectionId },
        select: { id: true },
      })
    : null;
  if (!area) throw new Error("Area not found in this collection.");
  return { collectionAreaId: area.id, goalId: null, yearFrom: null, yearTo: null, chapterAreas: [] };
}

/**
 * Create an album on a collecting goal — or, with none, on an area — seeded from a template.
 *
 * `templateId` **copies** that template's values (#308's rule) and is then forgotten; null seeds
 * `DEFAULT_ALBUM_PRESET`, which is the geometry of the collector's own AlbumEasy sources rather than
 * a page size somebody made up (#766).
 *
 * The album's entries are gathered immediately, because an album with no entries is indistinguishable
 * from one whose source holds nothing, and the difference matters on the very first screen.
 */
export async function createAlbum(
  ownerId: string,
  collectionId: string,
  input: AlbumInput,
  templateId: string | null,
  /** Whether the first gathering takes specialised checklists too (#1617). Read only for an album
   *  with no goal: a goal counts by the kinds stored on it (#3261). */
  includeSpecialised = false
): Promise<string> {
  await assertCollectionOwner(ownerId, collectionId);

  const source = await resolveNewAlbumSource(collectionId, input);

  let preset: AlbumRenderPreset = DEFAULT_ALBUM_PRESET;
  if (templateId) {
    const template = await prisma.albumTemplate.findFirst({
      where: { id: templateId, collectionId },
      select: PRESET_SELECT,
    });
    if (!template) throw new Error("Album template not found in this collection.");
    preset = {
      ...template,
      borderStyle: asAlbumBorderStyle(template.borderStyle),
      boxBorderStyle: asAlbumBoxBorderStyle(template.boxBorderStyle),
      labelPosition: asAlbumLabelPosition(template.labelPosition),
      verticalPlacement: asAlbumVerticalPlacement(template.verticalPlacement),
      titlePlacement: asAlbumTitlePlacement(template.titlePlacement),
      footerPlacement: asAlbumFooterPlacement(template.footerPlacement),
    };
  }

  let albumId: string;
  try {
    albumId = await prisma.$transaction(async (tx) => {
      const created = await tx.album.create({
        data: {
          collectionId,
          collectionAreaId: source.collectionAreaId,
          goalId: source.goalId,
          yearFrom: source.yearFrom,
          yearTo: source.yearTo,
          name: input.name,
          language: normalizeLanguage(input.language) ?? input.language,
          ...preset,
        },
        select: { id: true },
      });
      // An album on a goal starts with a chapter per area of the goal (#3262). One made on an area
      // has none: it is one chapter of that area, as every album was.
      await appendAlbumChapters(tx, created.id, source.chapterAreas.map((areaId) => [areaId]));
      return created.id;
    });
  } catch (err) {
    rethrowNameClash(err, input.name);
  }

  // The first gathering makes each chapter's title page too, once the chapter holds something.
  await gatherAlbumEntries(ownerId, albumId, includeSpecialised);
  return albumId;
}

/** Rename an album, change the language it is printed in, or — for an album on a goal — its own
 *  years inside the goal (#3261).
 *
 *  A language change re-plans every live page — headings are longer in some languages and longer
 *  headings wrap (#755) — and leaves printed pages in the language they were printed in, where #778
 *  reports the divergence like any other. No rule of its own.
 *
 *  **Changing the years moves no entry**: gathering is the collector's own press of the button, and
 *  an entry the new years leave out stays, marked *outside the goal*. Years handed in for an album
 *  with no goal are not stored — there is no goal for them to narrow. */
export async function updateAlbum(
  ownerId: string,
  albumId: string,
  input: Pick<AlbumInput, "name" | "language" | "yearFrom" | "yearTo">
): Promise<void> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  const album = await prisma.album.findUnique({ where: { id: albumId }, select: { goalId: true } });
  const years =
    album?.goalId && (input.yearFrom !== undefined || input.yearTo !== undefined)
      ? normalizeAlbumYears(input.yearFrom ?? null, input.yearTo ?? null)
      : {};
  try {
    await prisma.album.update({
      where: { id: albumId },
      data: {
        name: input.name,
        language: normalizeLanguage(input.language) ?? input.language,
        ...years,
      },
    });
  } catch (err) {
    rethrowNameClash(err, input.name);
  }
}

/**
 * The album's own choice of checklist kinds (#3261): null follows the goal — its kinds, or a line's
 * where the line states its own — otherwise at least one kind. Like the years, it moves no entry:
 * what the choice leaves out stays, marked *outside the goal*, and what it adds waits for *Gather
 * new checklists*. Refused for an album with no goal, which gathers by the per-browser switch.
 */
export async function setAlbumChecklistKinds(
  ownerId: string,
  albumId: string,
  kinds: readonly string[] | null
): Promise<void> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  const album = await prisma.album.findUnique({ where: { id: albumId }, select: { goalId: true } });
  if (!album?.goalId) {
    throw new AlbumGoalError("Only an album made from a collecting goal has a checklist choice of its own.");
  }
  const chosen = kinds === null ? null : normalizeChecklistKinds(kinds);
  await prisma.album.update({
    where: { id: albumId },
    data: {
      countStandard: chosen === null ? null : chosen.includes("standard"),
      countSpecialised: chosen === null ? null : chosen.includes("specialised"),
    },
  });
}

/**
 * **Link** an album still gathering from its area to a collecting goal that covers that area (#3261)
 * — the collector's own act, one album at a time: nothing links an album for him, not a migration
 * and not a read (the owner, 2026-12-15).
 *
 * Linking sets the goal, with no years and no checklist choice of the album's own, **keeps the
 * area**, and gathers what the goal names and the album lacks. Additive, as gathering always is: no
 * entry is removed or moved, so no printed card changes, and *Printed cards* reports what the new
 * checklists move, as it does for any gathered one. An entry the goal does not cover stays, marked
 * *outside the goal*.
 *
 * Returns how many entries were added.
 */
export async function linkAlbumToGoal(ownerId: string, albumId: string, goalId: string): Promise<number> {
  const album = await prisma.album.findUnique({ where: { id: albumId }, select: ALBUM_SOURCE_SELECT });
  if (!album) throw new Error("Album not found.");
  await assertCollectionOwner(ownerId, album.collectionId);
  if (album.goalId !== null) {
    throw new AlbumGoalError("This album already takes its contents from a collecting goal.");
  }
  const covers = await goalCoversAlbumArea(album.collectionId, goalId, album.collectionAreaId);
  if (covers === null) throw new AlbumGoalError("Collecting goal not found in this collection.");
  if (!covers) throw new AlbumGoalError("That goal does not cover this album's area.");
  await prisma.album.update({
    where: { id: albumId },
    data: { goalId, yearFrom: null, yearTo: null, countStandard: null, countSpecialised: null },
  });
  return gatherAlbumEntries(ownerId, albumId);
}

/**
 * Take the name the album was offered (#1311) — the area's name in the album's language, in place of
 * the default-language one it was created with.
 *
 * Only the name. Whether this album is offered that name, and whether the collector has been told how
 * many printed cards it will make diverge, are the action's to establish before this runs; a printed
 * card keeps the running head it was printed with, and #778 reports the difference.
 */
export async function renameAlbum(ownerId: string, albumId: string, name: string): Promise<void> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  const trimmed = name.trim();
  if (!trimmed) throw new Error("An album needs a name.");
  try {
    await prisma.album.update({ where: { id: albumId }, data: { name: trimmed } });
  } catch (err) {
    rethrowNameClash(err, trimmed);
  }
}

/**
 * Turn down the name the album was offered (#1311). The offered name itself is what is stored, so the
 * same offer stays away and a different translation, written later, is offered afresh.
 */
export async function dismissAlbumNameSuggestion(
  ownerId: string,
  albumId: string,
  suggestion: string
): Promise<void> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.album.update({
    where: { id: albumId },
    data: { dismissedNameSuggestion: suggestion.trim() || null },
  });
}

/** Re-seed an album's render values from a template. A copy, again: nothing links back afterwards,
 *  and the album is free to be edited away from the template it came from. */
export async function reseedAlbumFromTemplate(
  ownerId: string,
  albumId: string,
  templateId: string
): Promise<void> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  const template = await prisma.albumTemplate.findFirst({
    where: { id: templateId, collectionId },
    select: PRESET_SELECT,
  });
  if (!template) throw new Error("Album template not found in this collection.");
  await prisma.album.update({ where: { id: albumId }, data: template });
}

/**
 * Change the album's **own** template values (#1215) — every one of them, for this album only.
 *
 * The write goes to the album's copy and nowhere else. The template it was seeded from is not read,
 * not named and not touched, and the album gains no link back to it: #766's copy-not-reference rule
 * (ADR-0045 §4) holds in both directions.
 *
 * No rule of its own for paper, like a language change: the live pages re-plan on the next read, and
 * a printed sheet keeps the preset it was set under in its snapshot, where #778 reports the
 * difference. Telling the collector how many sheets that will be is the action's job, before this
 * runs — see `countAlbumPresetDivergence`.
 */
export async function updateAlbumPreset(
  ownerId: string,
  albumId: string,
  preset: AlbumRenderPreset
): Promise<void> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  await assertAlbumFrameOrnament(collectionId, preset.frameOrnament);
  // `albumRenderPreset` so a caller holding a whole album row cannot write its id or its name.
  await prisma.album.update({ where: { id: albumId }, data: albumRenderPreset(preset) });
}

/**
 * Change the two gaps between an album's boxes, and nothing else (#836) — what the page editor sets.
 *
 * Two columns rather than the whole preset through `updateAlbumPreset`: the editor holds these two
 * numbers only, and a whole write built from what it happened to read would put back any other value
 * changed under **Page template…** in another tab since. The same album copy, the same rule — the
 * template is not read and not touched (ADR-0045 §4) — and the same count before it, in the action.
 */
export async function updateAlbumBoxGaps(
  ownerId: string,
  albumId: string,
  gaps: AlbumBoxGaps
): Promise<void> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.album.update({
    where: { id: albumId },
    data: { boxGapXMm: gaps.boxGapXMm, boxGapYMm: gaps.boxGapYMm },
  });
}

/**
 * Whether an album's boxes print their stamp photos, and nothing else (#1307) — the switch in the page
 * editor. One column for #836's reason: a whole-preset write built from the editor's read would put
 * back any value changed under **Page template…** since. The opacity is not here; it stays a template
 * value. The template is not read and not touched, and the count comes first, in the action.
 */
export async function updateAlbumPrintPhotos(
  ownerId: string,
  albumId: string,
  printPhotos: boolean
): Promise<void> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.album.update({ where: { id: albumId }, data: { printPhotos } });
}

export async function deleteAlbum(ownerId: string, albumId: string): Promise<void> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.album.delete({ where: { id: albumId } });
}

// ── Entries ──────────────────────────────────────────────────────────────────

/** One entry as the album screen reads it. */
export interface AlbumEntryData {
  id: string;
  checklistId: string;
  checklistName: string;
  /** Standard or specialised (#1617). An entry on a specialised checklist is listed and printed
   *  whatever the switch says — the album is built — and its row says what it is built on. */
  checklistKind: ChecklistKind;
  /** The checklist's own translations, language → name (#1308). */
  checklistNameByLanguage: Record<string, string>;
  issueId: string | null;
  issueName: string | null;
  /** The issue's translations, language → name — what a checklist still named after its issue prints
   *  in the album's language (#1308). */
  issueNameByLanguage: Record<string, string>;
  /** The year group this entry falls in — `Issue.year`, or null for a checklist that spans issues. */
  year: number | null;
  /** The area the entry is filed in (#3262) — its issue's, or for a checklist that spans issues the
   *  primary area of the first stamp it names. What its **chapter** is derived from
   *  (`album-chapter-rules.ts`); null when nothing says. */
  areaId: string | null;
  sortOrder: number;
  /** The collector's corrections to how this block is packed (#769). Deltas against what the layout
   *  produced, never positions, so they survive a re-flow — which is the whole reason the automatic
   *  layout is still running underneath them. */
  spaceBeforeMm: number;
  spaceAfterMm: number;
  breakBefore: AlbumBlockBreak;
  /** Start a band of its own rather than sit beside the block before it (#1421). */
  bandBreakBefore: boolean;
  /** How a page this block **opens** places its content (#1419), or null to follow the album. On the
   *  block rather than the page because a live page has no row, and this way the override follows
   *  the content through a re-flow. */
  pagePlacement: AlbumVerticalPlacement | null;
  /** How the entry prints relative to its issue (#1509) — the collector's own choice, or null to
   *  follow the default, which is derived from the album's other entries (`album-print-mode.ts`). */
  printMode: AlbumPrintMode | null;
  /** Per-box size corrections, by stamp (#769). Keyed inside the entry because a **box is a slot
   *  rather than a stamp** (ADR-0047 §2): one stamp on two checklists of one issue is two boxes, and
   *  correcting one must not correct the other. Absent means the box rule's own answer stands. */
  boxAdjustments: Record<string, AlbumBoxAdjustmentValue>;
  /** The stamps a new row of boxes starts at, by hand (#1214). On the box rather than at a position,
   *  so adding or removing another stamp leaves each break in front of the stamp it was set on. */
  rowBreaks: string[];
  /** The stamps of the entry, in the order this album prints them: the checklist's own order (#764)
   *  unless the album overrides it. */
  stampIds: string[];
  /** True when the order above is the album's own rather than the checklist's — what the page editor
   *  (#769) says out loud about a block. */
  ordersItsOwn: boolean;
  /** The printed sheet whose divergence the collector answered with a **continuation page** (#778),
   *  or null. Set, the stamps of this entry that are on no sheet yet are planned as a block filed
   *  after the sheets that already carry it; null — the ordinary state — they appear nowhere until
   *  the collector gives them a home. */
  continuesPrintedPageId: string | null;
}

const ENTRY_SELECT = {
  id: true,
  checklistId: true,
  sortOrder: true,
  continuesPrintedPageId: true,
  spaceBeforeMm: true,
  spaceAfterMm: true,
  breakBefore: true,
  bandBreakBefore: true,
  pagePlacement: true,
  printMode: true,
  stampOrder: { select: { stampId: true, sortOrder: true } },
  boxAdjustments: { select: { stampId: true, widthDeltaMm: true, heightDeltaMm: true } },
  rowBreaks: { select: { stampId: true } },
  checklist: {
    select: {
      name: true,
      kind: true,
      translations: { select: { language: true, name: true } },
      issueId: true,
      issue: {
        select: {
          name: true,
          year: true,
          collectionAreaId: true,
          primaryCatalogSortKey: true,
          translations: { select: { language: true, name: true } },
        },
      },
      stamps: { where: COUNTING_CHECKLIST_MEMBER, select: { stampId: true, sortOrder: true } },
    },
  },
} satisfies Prisma.AlbumEntrySelect;

type EntryRow = Prisma.AlbumEntryGetPayload<{ select: typeof ENTRY_SELECT }>;

/**
 * The order this album prints an entry's stamps in.
 *
 * The checklist's own order is the base (#764) and the album may override it. An override is
 * **total or absent**, so this is not a merge: rows present means the album has an opinion about the
 * whole block, rows absent means it is following the collection.
 *
 * A stamp that joined the checklist *after* an override was written has no row, and is appended
 * rather than dropped — a page that quietly omits a stamp is the one failure a want list must not
 * have.
 */
function orderedEntryStampIds(row: EntryRow): { stampIds: string[]; ordersItsOwn: boolean } {
  const base = orderedChecklistStampIds(row.checklist.stamps);
  if (row.stampOrder.length === 0) return { stampIds: base, ordersItsOwn: false };

  const rank = new Map(row.stampOrder.map((o) => [o.stampId, o.sortOrder]));
  const known = base.filter((id) => rank.has(id));
  known.sort((a, b) => rank.get(a)! - rank.get(b)! || a.localeCompare(b));
  const appended = base.filter((id) => !rank.has(id));
  return { stampIds: [...known, ...appended], ordersItsOwn: true };
}

function toEntryData(row: EntryRow, areaOfChecklist: ReadonlyMap<string, string>): AlbumEntryData {
  const { stampIds, ordersItsOwn } = orderedEntryStampIds(row);
  return {
    id: row.id,
    checklistId: row.checklistId,
    checklistName: row.checklist.name,
    checklistKind: asChecklistKind(row.checklist.kind),
    checklistNameByLanguage: translationsByLanguage(row.checklist.translations, (t) => t.name),
    issueId: row.checklist.issueId,
    issueName: row.checklist.issue?.name ?? null,
    issueNameByLanguage: translationsByLanguage(row.checklist.issue?.translations ?? [], (t) => t.name),
    year: row.checklist.issue?.year ?? null,
    areaId: row.checklist.issue?.collectionAreaId ?? areaOfChecklist.get(row.checklistId) ?? null,
    sortOrder: row.sortOrder,
    spaceBeforeMm: row.spaceBeforeMm,
    spaceAfterMm: row.spaceAfterMm,
    breakBefore: asAlbumBlockBreak(row.breakBefore),
    bandBreakBefore: row.bandBreakBefore,
    pagePlacement: asAlbumPagePlacement(row.pagePlacement),
    printMode: asAlbumPrintMode(row.printMode),
    boxAdjustments: Object.fromEntries(
      row.boxAdjustments.map((a) => [
        a.stampId,
        { widthDeltaMm: a.widthDeltaMm, heightDeltaMm: a.heightDeltaMm },
      ])
    ),
    rowBreaks: row.rowBreaks.map((b) => b.stampId),
    stampIds,
    ordersItsOwn,
    continuesPrintedPageId: row.continuesPrintedPageId,
  };
}

/** An album's entries in the order it prints them. */
export async function getAlbumEntries(
  ownerId: string,
  albumId: string
): Promise<AlbumEntryData[]> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.albumEntry.findMany({
    where: { albumId },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: ENTRY_SELECT,
  });
  // A checklist that spans issues has no issue to file it in an area (#3262): its first stamp says.
  const areaOfChecklist = await spanningChecklistAreas(
    rows.filter((row) => row.checklist.issueId === null).map((row) => row.checklistId)
  );
  return rows.map((row) => toEntryData(row, areaOfChecklist));
}

/**
 * Gather the checklists the album's source names that are not in it yet, appending them in catalog
 * order.
 *
 * **The source is the album's collecting goal** (#3261): a checklist naming at least one stamp of
 * the goal, inside the album's years, of a kind the album counts — a checklist spanning issues
 * included (`album-goal.ts`, `album-goal-rules.ts`). **With no goal it is the album's area**, every
 * album's rule before that: the checklists whose issue lies in the area's subtree. There a checklist
 * with **no issue** (`issueId` null — one that spans issues) has no area and cannot be gathered at
 * all; the screen states it rather than leaving it to be discovered.
 *
 * **Additive.** Nothing is removed: an entry the collector added by hand, or one the source has
 * since stopped naming, is a decision about a card and not a stale row. The one thing that removes
 * an entry is deleting the checklist, which the database cascades.
 *
 * Returns how many entries were added, so a refresh can say so.
 */
export async function gatherAlbumEntries(
  ownerId: string,
  albumId: string,
  /** Whether specialised checklists are gathered too (#1617) — **read only for an album with no
   *  goal**. Off, only the standard ones are: the switch decides what is offered, and an album
   *  gathering every colour-variant checklist of its area is the clutter it exists to keep out. An
   *  album on a goal counts by the kinds stored on the goal, its lines and the album. */
  includeSpecialised = false
): Promise<number> {
  const album = await prisma.album.findUnique({
    where: { id: albumId },
    select: ALBUM_SOURCE_SELECT,
  });
  if (!album) throw new Error("Album not found.");
  await assertCollectionOwner(ownerId, album.collectionId);

  const candidates = await albumCandidates(album, includeSpecialised);

  const existing = new Set(
    (
      await prisma.albumEntry.findMany({ where: { albumId }, select: { checklistId: true } })
    ).map((e) => e.checklistId)
  );
  const missing = candidates.filter((c) => !existing.has(c.id));
  if (missing.length === 0) {
    await makeOwedTitlePages(albumId);
    return 0;
  }

  // Catalog order — the order the album reads in before the collector has said otherwise: by year,
  // then by the issue's catalog sort key (#181), then by the checklist's own order within its issue.
  // A yearless issue sorts last rather than first: an unknown year is not year zero.
  // In an album with chapters (#3262) the plan reads the entries chapter by chapter, so a checklist
  // appended here lands at the end of **its chapter**, not of the album.
  const catalogOrdered = (c: (typeof missing)[number]) => ({
    year: c.issue?.year ?? null,
    catalogSortKey: c.issue?.primaryCatalogSortKey ?? null,
    checklistSortOrder: c.sortOrder,
    checklistId: c.id,
  });
  missing.sort((a, b) => compareCatalogOrder(catalogOrdered(a), catalogOrdered(b)));

  const last = await prisma.albumEntry.findFirst({
    where: { albumId },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });
  let next = last ? last.sortOrder + 1 : 0;
  await prisma.albumEntry.createMany({
    data: missing.map((c) => ({ albumId, checklistId: c.id, sortOrder: next++ })),
    skipDuplicates: true,
  });
  // A chapter that has just received its first entry is owed its title page (#3262).
  await makeOwedTitlePages(albumId);
  return missing.length;
}

/**
 * Make the title page of every chapter of the album that is owed one (#3262,
 * `ensureChapterTitlePages`): after a gathering, and after any change to the album's chapters. A
 * no-op — one query — for an album with no chapters.
 */
export async function makeOwedTitlePages(
  albumId: string,
  /** The chapters a merge or a split has just made into something else. */
  remade: ReadonlySet<string> = new Set()
): Promise<number> {
  if ((await prisma.albumChapter.count({ where: { albumId, titlePage: true } })) === 0) return 0;
  const row = await prisma.album.findUnique({ where: { id: albumId }, select: ALBUM_SELECT });
  return row ? ensureChapterTitlePages(toAlbumData(row), prisma, remade) : 0;
}

/**
 * Where an album's contents come from and what that leaves to do (#3261): its goal, how many
 * checklists *Gather new checklists* would add, and the entries the goal no longer names.
 * `includeSpecialised` is the per-browser switch, read only for an album with no goal.
 */
export async function getAlbumGathering(
  ownerId: string,
  albumId: string,
  includeSpecialised = false
): Promise<AlbumGathering | null> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  return readAlbumGathering(albumId, includeSpecialised);
}

/** A goal as *New album* offers it, with the chapters an album on it would start with (#3262). */
export interface AlbumGoalOffer extends AlbumGoalChoice {
  chapters: AlbumChapterPreview[];
}

/** The collection's collecting goals as *New album* offers them (#3261), in the goals' own order. */
export async function getAlbumGoalChoices(
  ownerId: string,
  collectionId: string
): Promise<AlbumGoalOffer[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const choices = await listAlbumGoalChoices(collectionId);
  const chapters = await previewGoalChapters(
    collectionId,
    choices.map((choice) => choice.lines)
  );
  return choices.map((choice, i) => ({ ...choice, chapters: chapters[i] ?? [] }));
}

/** How many checklists a new album on a goal would gather under these years (#3261) — counted
 *  before the album exists, by the rule that will gather them. */
export async function countAlbumGoalChecklists(
  ownerId: string,
  collectionId: string,
  goalId: string,
  years: { yearFrom: number | null; yearTo: number | null }
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  return countGoalAlbumChecklists(collectionId, goalId, normalizeAlbumYears(years.yearFrom, years.yearTo));
}

/** Add one checklist by hand — the only way a checklist that spans issues can get into an album. */
export async function addAlbumEntry(
  ownerId: string,
  albumId: string,
  checklistId: string
): Promise<void> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  const checklist = await prisma.checklist.findFirst({
    where: { id: checklistId, collectionId },
    select: { id: true },
  });
  if (!checklist) throw new Error("Checklist not found in this collection.");
  const last = await prisma.albumEntry.findFirst({
    where: { albumId },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });
  await prisma.albumEntry.createMany({
    data: [{ albumId, checklistId, sortOrder: last ? last.sortOrder + 1 : 0 }],
    skipDuplicates: true,
  });
}

/** Take an entry out of the album. The checklist itself is untouched — this says *not in this
 *  binder*, not *not a goal*. */
export async function removeAlbumEntry(ownerId: string, entryId: string): Promise<void> {
  const { collectionId } = await resolveEntryAlbum(entryId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.albumEntry.delete({ where: { id: entryId } });
}

/** Persist a new entry order. `orderedIds` must be exactly the album's entries; `sortOrder` is
 *  rewritten to match array position, as `reorderHawidStrips` and `reorderChecklistStamps` do. */
export async function reorderAlbumEntries(
  ownerId: string,
  albumId: string,
  orderedIds: string[]
): Promise<void> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  const existing = await prisma.albumEntry.findMany({ where: { albumId }, select: { id: true } });
  const existingIds = new Set(existing.map((e) => e.id));
  if (orderedIds.length !== existingIds.size || !orderedIds.every((id) => existingIds.has(id))) {
    throw new Error("Reorder list does not match the album's entries.");
  }
  await prisma.$transaction(
    orderedIds.map((id, i) => prisma.albumEntry.update({ where: { id }, data: { sortOrder: i } }))
  );
}

/**
 * Give one entry an order of its own, overriding the checklist's (#764).
 *
 * Written **whole**: `orderedStampIds` must be exactly the checklist's stamps, because a partial
 * override cannot define an order and the presence of rows is what says the album has an opinion.
 */
export async function setAlbumEntryStampOrder(
  ownerId: string,
  entryId: string,
  orderedStampIds: string[]
): Promise<void> {
  const { collectionId } = await resolveEntryAlbum(entryId);
  await assertCollectionOwner(ownerId, collectionId);
  const entry = await prisma.albumEntry.findUnique({
    where: { id: entryId },
    select: { checklist: { select: { stamps: { where: COUNTING_CHECKLIST_MEMBER, select: { stampId: true } } } } },
  });
  if (!entry) throw new Error("Album entry not found.");
  const members = new Set(entry.checklist.stamps.map((s) => s.stampId));
  if (
    orderedStampIds.length !== members.size ||
    !orderedStampIds.every((id) => members.has(id))
  ) {
    throw new Error("Reorder list does not match the checklist's stamps.");
  }
  await prisma.$transaction([
    prisma.albumEntryStampOrder.deleteMany({ where: { albumEntryId: entryId } }),
    prisma.albumEntryStampOrder.createMany({
      data: orderedStampIds.map((stampId, i) => ({
        albumEntryId: entryId,
        stampId,
        sortOrder: i,
      })),
    }),
  ]);
}

/** Drop an entry's override, returning it to the checklist's own order. Deleting the rows *is* the
 *  reset: an album with no rows is one that has never disagreed. */
export async function clearAlbumEntryStampOrder(
  ownerId: string,
  entryId: string
): Promise<void> {
  const { collectionId } = await resolveEntryAlbum(entryId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.albumEntryStampOrder.deleteMany({ where: { albumEntryId: entryId } });
}

// ── The collector's corrections (#769) ───────────────────────────────────────
//
// Every writer below stores a **delta**, and the automatic layout goes on running underneath it.
// That is not a style: a live page has no row and its identity is derived from its own contents
// (ADR-0045 §3), so a correction stored against a position would be undone by the next stamp bought.
// Adding a stamp re-flows the page and *5 mm more before this series* is still 5 mm more before that
// series.
//
// The geometry is not here either. These functions move numbers; `album-plan.ts` puts them on the
// specs and `album-layout.ts` packs them.

/** How a block is packed, as the editor sets it. Each field is optional so a drag that moved one
 *  handle writes one number — a whole-object save would let a stale field from an open panel
 *  overwrite a correction made on the canvas a second earlier. */
export interface AlbumBlockLayoutInput {
  spaceBeforeMm?: number;
  spaceAfterMm?: number;
  breakBefore?: AlbumBlockBreak;
  /** Start a band of its own rather than sit beside the block before it (#1421). */
  bandBreakBefore?: boolean;
  /** Null takes a page's own placement back, so it follows the album again (#1419). */
  pagePlacement?: AlbumVerticalPlacement | null;
}

/** How a checklist block is printed relative to its issue (#1509), as the editor and the Entries tab
 *  set it. Null follows the default again. A note carries none: it is not an issue. */
export interface AlbumEntryLayoutInput extends AlbumBlockLayoutInput {
  printMode?: AlbumPrintMode | null;
}

/** Thrown for a print mode an entry cannot take. The message reaches the collector. */
export class AlbumPrintModeError extends Error {}

export async function setAlbumEntryLayout(
  ownerId: string,
  entryId: string,
  input: AlbumEntryLayoutInput
): Promise<void> {
  const { collectionId } = await resolveEntryAlbum(entryId);
  await assertCollectionOwner(ownerId, collectionId);
  // A checklist spanning issues has no issue to be printed within (#1509): only its own mode, which is
  // what null already gives it, and the screens do not offer the others.
  if (input.printMode && input.printMode !== "own") {
    const entry = await prisma.albumEntry.findUnique({
      where: { id: entryId },
      select: { checklist: { select: { issueId: true } } },
    });
    if (!entry || !albumPrintModeOffered(entry.checklist)) {
      throw new AlbumPrintModeError(
        "This checklist spans issues, so it has no issue to be printed within."
      );
    }
  }
  await prisma.albumEntry.update({
    where: { id: entryId },
    data: {
      ...(input.spaceBeforeMm === undefined ? {} : { spaceBeforeMm: input.spaceBeforeMm }),
      ...(input.spaceAfterMm === undefined ? {} : { spaceAfterMm: input.spaceAfterMm }),
      ...(input.breakBefore === undefined ? {} : { breakBefore: input.breakBefore }),
      ...(input.bandBreakBefore === undefined ? {} : { bandBreakBefore: input.bandBreakBefore }),
      ...(input.pagePlacement === undefined ? {} : { pagePlacement: input.pagePlacement }),
      ...(input.printMode === undefined ? {} : { printMode: input.printMode }),
    },
  });
}

/**
 * Correct one box's size, or take the correction back.
 *
 * **Both deltas zero deletes the row**, which is `clearAlbumEntryStampOrder`'s rule one level down:
 * an album that has never disagreed with the box rule keeps nothing, so it is indistinguishable from
 * one that never could — and the editor reads the presence of a row as *this box was corrected by
 * hand*, which a row of two zeroes would make a lie.
 *
 * The stamp is checked against the entry's own checklist rather than against the album, because the
 * key is a **box** and a box is a slot: `(entry, stamp)` is the one pair that names exactly one box.
 */
export async function setAlbumBoxAdjustment(
  ownerId: string,
  entryId: string,
  stampId: string,
  value: AlbumBoxAdjustmentValue
): Promise<void> {
  const { collectionId } = await resolveEntryAlbum(entryId);
  await assertCollectionOwner(ownerId, collectionId);
  const entry = await prisma.albumEntry.findUnique({
    where: { id: entryId },
    select: { checklist: { select: { stamps: { where: COUNTING_CHECKLIST_MEMBER, select: { stampId: true } } } } },
  });
  if (!entry) throw new Error("Album entry not found.");
  if (!entry.checklist.stamps.some((s) => s.stampId === stampId)) {
    throw new Error("That stamp is not on this entry's checklist.");
  }

  if (isEmptyBoxAdjustment(value)) {
    await prisma.albumBoxAdjustment.deleteMany({
      where: { albumEntryId: entryId, stampId },
    });
    return;
  }
  await prisma.albumBoxAdjustment.upsert({
    where: { albumEntryId_stampId: { albumEntryId: entryId, stampId } },
    create: { albumEntryId: entryId, stampId, ...value },
    update: value,
  });
}

/**
 * Start a new row of boxes at one stamp of an entry, or take that break back (#1214).
 *
 * Presence is the statement, so taking it back deletes the row — the same rule as a box correction of
 * two zeroes. Checked against the entry's own checklist for the same reason too: `(entry, stamp)` is
 * the pair that names exactly one box.
 *
 * Deliberately not refused for a stamp whose card is printed. It changes nothing on that card — the
 * plan steps over a printed block before it measures a row — and it is waiting there if the card is
 * reprinted, exactly as a box correction is.
 */
export async function setAlbumRowBreak(
  ownerId: string,
  entryId: string,
  stampId: string,
  on: boolean
): Promise<void> {
  const { collectionId } = await resolveEntryAlbum(entryId);
  await assertCollectionOwner(ownerId, collectionId);
  const entry = await prisma.albumEntry.findUnique({
    where: { id: entryId },
    select: { checklist: { select: { stamps: { where: COUNTING_CHECKLIST_MEMBER, select: { stampId: true } } } } },
  });
  if (!entry) throw new Error("Album entry not found.");
  if (!entry.checklist.stamps.some((s) => s.stampId === stampId)) {
    throw new Error("That stamp is not on this entry's checklist.");
  }

  if (!on) {
    await prisma.albumRowBreak.deleteMany({ where: { albumEntryId: entryId, stampId } });
    return;
  }
  await prisma.albumRowBreak.createMany({
    data: [{ albumEntryId: entryId, stampId }],
    skipDuplicates: true,
  });
}

/** Drop every box correction on one entry, returning the block to the box rule's own answer. */
export async function clearAlbumBoxAdjustments(
  ownerId: string,
  entryId: string
): Promise<void> {
  const { collectionId } = await resolveEntryAlbum(entryId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.albumBoxAdjustment.deleteMany({ where: { albumEntryId: entryId } });
}

// ── Free text blocks (#769) ──────────────────────────────────────────────────

/** A block of the collector's own words, as the editor reads one. */
export interface AlbumTextBlockData {
  id: string;
  /** The entry it is filed against — an **anchor**, not a position, so a note travels with the series
   *  it is about when the album is reordered. Null with {@link side} `before` is the head of the
   *  album and null with `after` is the end of it. */
  anchorAlbumEntryId: string | null;
  /** Which side of that anchor. `after X` and `before Y` are the same gap today and different ones
   *  the moment the album is reordered, which is why a note that opens a chapter needs `before`. */
  side: AlbumTextBlockSide;
  sortOrder: number;
  role: AlbumTextRole;
  text: string;
  spaceBeforeMm: number;
  spaceAfterMm: number;
  breakBefore: AlbumBlockBreak;
  bandBreakBefore: boolean;
  pagePlacement: AlbumVerticalPlacement | null;
  /** The sheet it went onto, if it has been printed (#778). The plan steps over it there. */
  printedPageId: string | null;
}

const TEXT_BLOCK_SELECT = {
  id: true,
  anchorAlbumEntryId: true,
  side: true,
  sortOrder: true,
  role: true,
  text: true,
  spaceBeforeMm: true,
  spaceAfterMm: true,
  breakBefore: true,
  bandBreakBefore: true,
  pagePlacement: true,
  printedPageId: true,
} satisfies Prisma.AlbumTextBlockSelect;

function toTextBlockData(
  row: Prisma.AlbumTextBlockGetPayload<{ select: typeof TEXT_BLOCK_SELECT }>
): AlbumTextBlockData {
  return {
    ...row,
    role: asAlbumTextRole(row.role),
    side: asAlbumTextBlockSide(row.side),
    breakBefore: asAlbumBlockBreak(row.breakBefore),
    pagePlacement: asAlbumPagePlacement(row.pagePlacement),
  };
}

export async function getAlbumTextBlocks(
  ownerId: string,
  albumId: string
): Promise<AlbumTextBlockData[]> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.albumTextBlock.findMany({
    where: { albumId },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: TEXT_BLOCK_SELECT,
  });
  return rows.map(toTextBlockData);
}

async function resolveTextBlockAlbum(
  textBlockId: string
): Promise<{ albumId: string; collectionId: string }> {
  const row = await prisma.albumTextBlock.findUnique({
    where: { id: textBlockId },
    select: { albumId: true, album: { select: { collectionId: true } } },
  });
  if (!row) throw new Error("Text block not found.");
  return { albumId: row.albumId, collectionId: row.album.collectionId };
}

/** Where a note goes and what it says. The anchor is checked against this album, so a note cannot be
 *  filed after a checklist in a different binder. */
export interface AlbumTextBlockInput {
  anchorAlbumEntryId: string | null;
  side: AlbumTextBlockSide;
  role: AlbumTextRole;
  text: string;
}

async function assertAnchorInAlbum(
  albumId: string,
  anchorAlbumEntryId: string | null
): Promise<void> {
  if (!anchorAlbumEntryId) return;
  const anchor = await prisma.albumEntry.findFirst({
    where: { id: anchorAlbumEntryId, albumId },
    select: { id: true },
  });
  if (!anchor) throw new Error("That checklist is not in this album.");
}

export async function addAlbumTextBlock(
  ownerId: string,
  albumId: string,
  input: AlbumTextBlockInput
): Promise<string> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  await assertAnchorInAlbum(albumId, input.anchorAlbumEntryId);
  const last = await prisma.albumTextBlock.findFirst({
    where: { albumId, anchorAlbumEntryId: input.anchorAlbumEntryId, side: input.side },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });
  const created = await prisma.albumTextBlock.create({
    data: {
      albumId,
      anchorAlbumEntryId: input.anchorAlbumEntryId,
      side: input.side,
      role: input.role,
      text: input.text,
      sortOrder: last ? last.sortOrder + 1 : 0,
    },
    select: { id: true },
  });
  return created.id;
}

/**
 * Edit a note: its words, its voice, where it is filed, and how it is packed.
 *
 * **A note that is on a card may be edited, and the edit is a divergence rather than a refusal.**
 * That looks wrong for a moment and is the same shape as renaming an issue: what is on the paper is
 * in that sheet's snapshot and cannot change (ADR-0047 §1), while the live row goes on being live —
 * so the album says the note reads one way, the card says it reads another, and #778 reports the
 * difference like every other one. Refusing the edit would be a rule ADR-0047 does not have, and an
 * inconsistent one: an album whose *name* is changed re-writes a running head on every card without
 * anybody being stopped.
 *
 * **Deleting one is refused** while it is on a card, and the asymmetry is the point: an edited note
 * diverges *visibly*, where a deleted one would take the card's own account of it away with it. See
 * {@link deleteAlbumTextBlock}.
 */
export async function updateAlbumTextBlock(
  ownerId: string,
  textBlockId: string,
  input: Partial<AlbumTextBlockInput> & AlbumBlockLayoutInput
): Promise<void> {
  const { albumId, collectionId } = await resolveTextBlockAlbum(textBlockId);
  await assertCollectionOwner(ownerId, collectionId);
  const current = await prisma.albumTextBlock.findUnique({
    where: { id: textBlockId },
    select: { printedPageId: true, anchorAlbumEntryId: true },
  });
  if (!current) throw new Error("Text block not found.");
  if (
    input.anchorAlbumEntryId !== undefined &&
    input.anchorAlbumEntryId !== current.anchorAlbumEntryId
  ) {
    await assertAnchorInAlbum(albumId, input.anchorAlbumEntryId);
  }
  await prisma.albumTextBlock.update({
    where: { id: textBlockId },
    data: {
      ...(input.anchorAlbumEntryId === undefined
        ? {}
        : { anchorAlbumEntryId: input.anchorAlbumEntryId }),
      ...(input.side === undefined ? {} : { side: input.side }),
      ...(input.role === undefined ? {} : { role: input.role }),
      ...(input.text === undefined ? {} : { text: input.text }),
      ...(input.spaceBeforeMm === undefined ? {} : { spaceBeforeMm: input.spaceBeforeMm }),
      ...(input.spaceAfterMm === undefined ? {} : { spaceAfterMm: input.spaceAfterMm }),
      ...(input.breakBefore === undefined ? {} : { breakBefore: input.breakBefore }),
      ...(input.bandBreakBefore === undefined ? {} : { bandBreakBefore: input.bandBreakBefore }),
      ...(input.pagePlacement === undefined ? {} : { pagePlacement: input.pagePlacement }),
    },
  });
}

export async function deleteAlbumTextBlock(
  ownerId: string,
  textBlockId: string
): Promise<void> {
  const { collectionId } = await resolveTextBlockAlbum(textBlockId);
  await assertCollectionOwner(ownerId, collectionId);
  const current = await prisma.albumTextBlock.findUnique({
    where: { id: textBlockId },
    select: { printedPageId: true },
  });
  if (current?.printedPageId) {
    throw new Error(
      "This note is on a printed card, so it cannot be taken out of the album — the card would then " +
        "carry words nothing accounts for. Change what it says and the difference is reported, or " +
        "reprint the card."
    );
  }
  await prisma.albumTextBlock.delete({ where: { id: textBlockId } });
}

/** Reorder the notes filed after one anchor. Densely renumbered to array position, as every other
 *  order in this model is. */
export async function reorderAlbumTextBlocks(
  ownerId: string,
  albumId: string,
  anchorAlbumEntryId: string | null,
  side: AlbumTextBlockSide,
  orderedIds: string[]
): Promise<void> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  const existing = await prisma.albumTextBlock.findMany({
    where: { albumId, anchorAlbumEntryId, side },
    select: { id: true },
  });
  const existingIds = new Set(existing.map((b) => b.id));
  if (orderedIds.length !== existingIds.size || !orderedIds.every((id) => existingIds.has(id))) {
    throw new Error("Reorder list does not match the notes filed here.");
  }
  await prisma.$transaction(
    orderedIds.map((id, i) =>
      prisma.albumTextBlock.update({ where: { id }, data: { sortOrder: i } })
    )
  );
}

// ── Free pages (#1429) ───────────────────────────────────────────────────────

/** One picture or run of text on a free page, as the editor reads it. A position in millimetres from
 *  the sheet's top-left corner, and a width; the height is the plan's to work out. */
export interface AlbumFreePageElementData {
  id: string;
  kind: AlbumFreeElementKind;
  /** Drawing order: a later element is drawn over an earlier one. */
  sortOrder: number;
  xMm: number;
  yMm: number;
  widthMm: number;
  text: string;
  role: AlbumTextRole;
  sizePt: number;
  align: AlbumFreeTextAlign;
  pictureId: string | null;
}

/** A page without stamps, as the editor reads one. Filed like a note — see `AlbumTextBlockData`. */
export interface AlbumFreePageData {
  id: string;
  anchorAlbumEntryId: string | null;
  side: AlbumTextBlockSide;
  sortOrder: number;
  printTitle: boolean;
  printChapter: boolean;
  printFooter: boolean;
  /** The card it went onto, if it has been printed (#778). The plan steps over it there. */
  printedPageId: string | null;
  /** The chapter this page opens (#3262) — a chapter's title page, filed at the chapter's head
   *  rather than beside an entry. Null for every other page. */
  chapterId: string | null;
  elements: AlbumFreePageElementData[];
}

const FREE_PAGE_SELECT = {
  id: true,
  anchorAlbumEntryId: true,
  side: true,
  sortOrder: true,
  printTitle: true,
  printChapter: true,
  printFooter: true,
  printedPageId: true,
  chapterId: true,
  elements: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      kind: true,
      sortOrder: true,
      xMm: true,
      yMm: true,
      widthMm: true,
      text: true,
      role: true,
      sizePt: true,
      align: true,
      pictureId: true,
    },
  },
} satisfies Prisma.AlbumFreePageSelect;

function toFreePageData(
  row: Prisma.AlbumFreePageGetPayload<{ select: typeof FREE_PAGE_SELECT }>
): AlbumFreePageData {
  return {
    ...row,
    side: asAlbumTextBlockSide(row.side),
    elements: row.elements.flatMap((el) => {
      const kind = asAlbumFreeElementKind(el.kind);
      // A kind this build does not know is left off the page rather than drawn as something else.
      if (!kind) return [];
      return [
        {
          ...el,
          kind,
          role: asAlbumTextRole(el.role),
          align: asAlbumFreeTextAlign(el.align),
        },
      ];
    }),
  };
}

export async function getAlbumFreePages(
  ownerId: string,
  albumId: string
): Promise<AlbumFreePageData[]> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.albumFreePage.findMany({
    where: { albumId },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: FREE_PAGE_SELECT,
  });
  return rows.map(toFreePageData);
}

async function resolveFreePageAlbum(
  freePageId: string
): Promise<{ albumId: string; collectionId: string }> {
  const row = await prisma.albumFreePage.findUnique({
    where: { id: freePageId },
    select: { albumId: true, album: { select: { collectionId: true } } },
  });
  if (!row) throw new Error("Free page not found.");
  return { albumId: row.albumId, collectionId: row.album.collectionId };
}

async function resolveFreeElementPage(
  elementId: string
): Promise<{ freePageId: string; albumId: string; collectionId: string }> {
  const row = await prisma.albumFreePageElement.findUnique({
    where: { id: elementId },
    select: {
      freePageId: true,
      freePage: { select: { albumId: true, album: { select: { collectionId: true } } } },
    },
  });
  if (!row) throw new Error("That element is no longer on the page.");
  return {
    freePageId: row.freePageId,
    albumId: row.freePage.albumId,
    collectionId: row.freePage.album.collectionId,
  };
}

/** Where a free page is filed and which of the frame's heads it prints. */
export interface AlbumFreePageInput {
  anchorAlbumEntryId: string | null;
  side: AlbumTextBlockSide;
  printTitle: boolean;
  printChapter: boolean;
  printFooter: boolean;
}

export async function addAlbumFreePage(
  ownerId: string,
  albumId: string,
  input: Pick<AlbumFreePageInput, "anchorAlbumEntryId" | "side">
): Promise<string> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  await assertAnchorInAlbum(albumId, input.anchorAlbumEntryId);
  const last = await prisma.albumFreePage.findFirst({
    where: { albumId, chapterId: null, anchorAlbumEntryId: input.anchorAlbumEntryId, side: input.side },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });
  const created = await prisma.albumFreePage.create({
    data: {
      albumId,
      anchorAlbumEntryId: input.anchorAlbumEntryId,
      side: input.side,
      sortOrder: last ? last.sortOrder + 1 : 0,
    },
    select: { id: true },
  });
  return created.id;
}

/**
 * Re-file a free page, or switch one of the frame's heads on it.
 *
 * **A free page on a card may be edited, and the edit is a divergence** — a note's rule
 * (`updateAlbumTextBlock`), for a note's reason: the card keeps what it printed (ADR-0047 §1), the
 * page goes on being live, and #778 reports the difference.
 */
export async function updateAlbumFreePage(
  ownerId: string,
  freePageId: string,
  input: Partial<AlbumFreePageInput>
): Promise<void> {
  const { albumId, collectionId } = await resolveFreePageAlbum(freePageId);
  await assertCollectionOwner(ownerId, collectionId);
  if (input.anchorAlbumEntryId !== undefined) {
    await assertAnchorInAlbum(albumId, input.anchorAlbumEntryId);
  }
  // Re-filed beside an entry — or at the album's head or end — a chapter's title page (#3262) is a
  // page of the album like any other, and the chapter is left without one.
  const refiled = input.anchorAlbumEntryId !== undefined || input.side !== undefined;
  const before = refiled
    ? await prisma.albumFreePage.findUnique({ where: { id: freePageId }, select: { chapterId: true } })
    : null;
  await prisma.albumFreePage.update({
    where: { id: freePageId },
    data: {
      ...(refiled ? { chapterId: null } : {}),
      ...(input.anchorAlbumEntryId === undefined
        ? {}
        : { anchorAlbumEntryId: input.anchorAlbumEntryId }),
      ...(input.side === undefined ? {} : { side: input.side }),
      ...(input.printTitle === undefined ? {} : { printTitle: input.printTitle }),
      ...(input.printChapter === undefined ? {} : { printChapter: input.printChapter }),
      ...(input.printFooter === undefined ? {} : { printFooter: input.printFooter }),
    },
  });
  if (before?.chapterId) await chapterLostTitlePage(before.chapterId);
}

/**
 * A chapter whose last title page was taken away — deleted, or re-filed elsewhere — has **no title
 * page** (#3262): the switch goes off with it, so the next gathering does not make another one the
 * collector has just removed.
 */
async function chapterLostTitlePage(chapterId: string): Promise<void> {
  if ((await prisma.albumFreePage.count({ where: { chapterId } })) > 0) return;
  await prisma.albumChapter.updateMany({ where: { id: chapterId }, data: { titlePage: false } });
}

/** Thrown for a free-page gesture the collector has to do something else about. Its message reaches
 *  them. */
export class AlbumFreePageError extends Error {}

/** Take a free page out of the album. Refused while it is on a card, for a note's reason: the card
 *  would then carry a page nothing in the album accounts for. */
export async function deleteAlbumFreePage(ownerId: string, freePageId: string): Promise<void> {
  const { collectionId } = await resolveFreePageAlbum(freePageId);
  await assertCollectionOwner(ownerId, collectionId);
  const current = await prisma.albumFreePage.findUnique({
    where: { id: freePageId },
    select: { printedPageId: true, chapterId: true },
  });
  if (current?.printedPageId) {
    throw new AlbumFreePageError(
      "This page is on a printed card, so it cannot be taken out of the album — the card would then " +
        "be one nothing accounts for. Change what is on it and the difference is reported, or reprint " +
        "the card."
    );
  }
  await prisma.albumFreePage.delete({ where: { id: freePageId } });
  if (current?.chapterId) await chapterLostTitlePage(current.chapterId);
}

/** Reorder the free pages filed at one anchor and side. Densely renumbered, as every order here is. */
export async function reorderAlbumFreePages(
  ownerId: string,
  albumId: string,
  anchorAlbumEntryId: string | null,
  side: AlbumTextBlockSide,
  orderedIds: string[]
): Promise<void> {
  const collectionId = await resolveAlbumCollection(albumId);
  await assertCollectionOwner(ownerId, collectionId);
  const existing = await prisma.albumFreePage.findMany({
    // A chapter's title page (#3262) is filed by its chapter, not in an entry's slot.
    where: { albumId, chapterId: null, anchorAlbumEntryId, side },
    select: { id: true },
  });
  const existingIds = new Set(existing.map((p) => p.id));
  if (orderedIds.length !== existingIds.size || !orderedIds.every((id) => existingIds.has(id))) {
    throw new Error("Reorder list does not match the pages filed here.");
  }
  await prisma.$transaction(
    orderedIds.map((id, i) =>
      prisma.albumFreePage.update({ where: { id }, data: { sortOrder: i } })
    )
  );
}

/** One element's statements, as the editor sends them. A picture names one of the collection's own. */
export interface AlbumFreeElementInput {
  kind: AlbumFreeElementKind;
  xMm: number;
  yMm: number;
  widthMm: number;
  text: string;
  role: AlbumTextRole;
  sizePt: number;
  align: AlbumFreeTextAlign;
  pictureId: string | null;
}

async function assertPictureInCollection(collectionId: string, pictureId: string | null): Promise<void> {
  if (!pictureId) return;
  const found = await prisma.albumPicture.count({ where: { id: pictureId, collectionId } });
  if (found === 0) throw new AlbumFreePageError("That picture is not in this collection's library.");
}

export async function addAlbumFreePageElement(
  ownerId: string,
  freePageId: string,
  input: AlbumFreeElementInput
): Promise<string> {
  const { collectionId } = await resolveFreePageAlbum(freePageId);
  await assertCollectionOwner(ownerId, collectionId);
  if (input.kind === "picture" && !input.pictureId) {
    throw new AlbumFreePageError("A picture element needs a picture.");
  }
  await assertPictureInCollection(collectionId, input.pictureId);
  const last = await prisma.albumFreePageElement.findFirst({
    where: { freePageId },
    orderBy: { sortOrder: "desc" },
    select: { sortOrder: true },
  });
  const created = await prisma.albumFreePageElement.create({
    data: {
      freePageId,
      kind: input.kind,
      // A new element goes on top: it is the one the collector is about to look at.
      sortOrder: last ? last.sortOrder + 1 : 0,
      xMm: input.xMm,
      yMm: input.yMm,
      widthMm: input.widthMm,
      text: input.kind === "text" ? input.text : "",
      role: input.role,
      sizePt: input.sizePt,
      align: input.align,
      pictureId: input.kind === "picture" ? input.pictureId : null,
    },
    select: { id: true },
  });
  return created.id;
}

/** Move, resize or re-set one element. Only the fields sent change: a drag sends its position and
 *  nothing else, so an open panel's other figures cannot ride along and overwrite it. */
export async function updateAlbumFreePageElement(
  ownerId: string,
  elementId: string,
  input: Partial<Omit<AlbumFreeElementInput, "kind">>
): Promise<void> {
  const { collectionId } = await resolveFreeElementPage(elementId);
  await assertCollectionOwner(ownerId, collectionId);
  const current = await prisma.albumFreePageElement.findUnique({
    where: { id: elementId },
    select: { kind: true },
  });
  if (!current) throw new Error("That element is no longer on the page.");
  if (input.pictureId !== undefined) {
    if (current.kind !== "picture" || !input.pictureId) {
      throw new AlbumFreePageError("Only a picture can show a picture.");
    }
    await assertPictureInCollection(collectionId, input.pictureId);
  }
  await prisma.albumFreePageElement.update({
    where: { id: elementId },
    data: {
      ...(input.xMm === undefined ? {} : { xMm: input.xMm }),
      ...(input.yMm === undefined ? {} : { yMm: input.yMm }),
      ...(input.widthMm === undefined ? {} : { widthMm: input.widthMm }),
      ...(input.text === undefined || current.kind !== "text" ? {} : { text: input.text }),
      ...(input.role === undefined ? {} : { role: input.role }),
      ...(input.sizePt === undefined ? {} : { sizePt: input.sizePt }),
      ...(input.align === undefined ? {} : { align: input.align }),
      ...(input.pictureId === undefined ? {} : { pictureId: input.pictureId }),
    },
  });
}

export async function deleteAlbumFreePageElement(ownerId: string, elementId: string): Promise<void> {
  const { collectionId } = await resolveFreeElementPage(elementId);
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.albumFreePageElement.delete({ where: { id: elementId } });
}

/** Bring an element to the front of its page, or send it to the back — the drawing order. */
export async function restackAlbumFreePageElement(
  ownerId: string,
  elementId: string,
  to: "front" | "back"
): Promise<void> {
  const { freePageId, collectionId } = await resolveFreeElementPage(elementId);
  await assertCollectionOwner(ownerId, collectionId);
  const siblings = await prisma.albumFreePageElement.findMany({
    where: { freePageId },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  const rest = siblings.map((s) => s.id).filter((id) => id !== elementId);
  const ordered = to === "front" ? [...rest, elementId] : [elementId, ...rest];
  await prisma.$transaction(
    ordered.map((id, i) =>
      prisma.albumFreePageElement.update({ where: { id }, data: { sortOrder: i } })
    )
  );
}
