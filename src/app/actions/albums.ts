"use server";

import { AlbumOrnamentError } from "@/lib/album-ornament-store";
import { AlbumPictureError, deleteAlbumPicture } from "@/lib/album-pictures";
import {
  ALBUM_FREE_POSITION_MAX_MM,
  ALBUM_FREE_POSITION_MIN_MM,
  ALBUM_FREE_WIDTH_MAX_MM,
  ALBUM_FREE_WIDTH_MIN_MM,
  asAlbumFreeElementKind,
  asAlbumFreeTextAlign,
  parseAlbumFreeMm,
  parseAlbumFreeSizePt,
} from "@/lib/album-free-page";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  addAlbumEntry,
  addAlbumFreePage,
  addAlbumFreePageElement,
  addAlbumTextBlock,
  deleteAlbumFreePage,
  deleteAlbumFreePageElement,
  reorderAlbumFreePages,
  restackAlbumFreePageElement,
  updateAlbumFreePage,
  updateAlbumFreePageElement,
  type AlbumFreeElementInput,
  clearAlbumBoxAdjustments,
  clearAlbumEntryStampOrder,
  countAlbumGoalChecklists,
  createAlbum,
  deleteAlbum,
  deleteAlbumTextBlock,
  gatherAlbumEntries,
  linkAlbumToGoal,
  setAlbumChecklistKinds,
  dismissAlbumNameSuggestion,
  getAlbum,
  getAlbumEntries,
  removeAlbumEntry,
  renameAlbum,
  reorderAlbumEntries,
  reorderAlbumTextBlocks,
  reseedAlbumFromTemplate,
  setAlbumBoxAdjustment,
  setAlbumEntryLayout,
  setAlbumEntryStampOrder,
  setAlbumRowBreak,
  updateAlbum,
  updateAlbumBoxGaps,
  updateAlbumPreset,
  updateAlbumPrintPhotos,
  updateAlbumTextBlock,
  AlbumFreePageError,
  AlbumNameTakenError,
  AlbumPrintModeError,
  type AlbumBlockLayoutInput,
  type AlbumEntryData,
} from "@/lib/albums";
import {
  asAlbumBlockBreak,
  asAlbumTextBlockSide,
  asAlbumTextRole,
  parseAlbumCorrectionMm,
  ALBUM_BOX_DELTA_MAX_MM,
  ALBUM_BOX_DELTA_MIN_MM,
  ALBUM_SPACE_MAX_MM,
  ALBUM_SPACE_MIN_MM,
} from "@/lib/album-corrections";
import {
  albumRenderPreset,
  asAlbumPagePlacement,
  parseAlbumBoxGaps,
  parseAlbumRenderPreset,
  readAlbumPresetFields,
} from "@/lib/album-template-rules";
import {
  cancelAlbumReprint,
  closeAlbumContinuation,
  countAlbumPresetDivergence,
  countAlbumRenameDivergence,
  describeAlbumUnprint,
  markAlbumPagesPrinted,
  openAlbumContinuation,
  reprintAlbumPage,
  unprintAlbumPage,
  AlbumPrintError,
} from "@/lib/album-printing";
import { albumPlanContext } from "@/lib/album-plan";
import {
  addChaptersForOutsideEntries,
  mergeAlbumChapters,
  removeAlbumChapter,
  reorderAlbumChapters,
  setAlbumChapterTitlePage,
  splitAlbumChapter,
} from "@/lib/album-chapter-edits";
import { AlbumChapterError } from "@/lib/album-chapter-rules";
import { AlbumGoalError, albumChoiceKinds, isAlbumKindChoice } from "@/lib/album-goal-rules";
import { GoalScopeError, parseScopeYears } from "@/lib/collecting-goal-scope-rules";
import { asAlbumPrintMode } from "@/lib/album-print-mode";
import { readIncludeSpecialised } from "@/lib/specialised-checklists-preference";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

// Server actions for albums (#767), `actions/hawid-stock.ts`'s shape: `FormData` in, a state out,
// every rule in the library beneath.

export type AlbumActionState =
  | { status: "idle" }
  | { status: "success"; message?: string }
  | { status: "error"; message: string };

/** Marking printed, with the cards it made — the page editor goes on to the one it had open (#1487). */
export type AlbumMarkPrintedState =
  | { status: "success"; message: string; cards: { sheet: number; id: string }[] }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

/** A duplicate name is reported in its own words — an album is printed by name, so two of one name
 *  is worth a sentence rather than a "please try again". */
function toErrorState(
  err: unknown,
  fallback: string
): Extract<AlbumActionState, { status: "error" }> {
  if (err instanceof AlbumNameTakenError) return { status: "error", message: err.message };
  // An uploaded corner ornament that is no longer the collection's (#1427).
  if (err instanceof AlbumOrnamentError) return { status: "error", message: err.message };
  // A free page on a card, or a picture that is not the collection's (#1429).
  if (err instanceof AlbumFreePageError) return { status: "error", message: err.message };
  // A printing refusal always says something the collector has to act on — a stale listing, half a
  // checklist chosen, a sheet already on paper — so its own words reach them rather than a "please
  // try again" they cannot act on.
  if (err instanceof AlbumPrintError) return { status: "error", message: err.message };
  // A mode a checklist spanning issues cannot take (#1509).
  if (err instanceof AlbumPrintModeError) return { status: "error", message: err.message };
  // A goal, years or a checklist choice an album cannot take (#3261).
  if (err instanceof AlbumGoalError || err instanceof GoalScopeError) {
    return { status: "error", message: err.message };
  }
  // A change to the album's chapters that cannot be made (#3262).
  if (err instanceof AlbumChapterError) return { status: "error", message: err.message };
  return { status: "error", message: fallback };
}

function readAlbumForm(formData: FormData) {
  const str = (key: string) => ((formData.get(key) as string | null) ?? "").trim();
  return {
    name: str("name"),
    goalId: str("goalId") || null,
    collectionAreaId: str("collectionAreaId"),
    /** The album's years as typed, or null when the form has no such field. */
    years: formData.has("years") ? str("years") : null,
    language: str("language"),
    templateId: str("templateId") || null,
  };
}

const ALBUM_YEARS_HELP =
  "Years are a year (1928), a span (1918-1926) or an open span (1927-, -1918); leave them empty for all the goal's years.";

export async function createAlbumAction(
  collectionId: string,
  formData: FormData
): Promise<AlbumActionState> {
  const session = await getSession();
  const input = readAlbumForm(formData);
  if (!input.name) return { status: "error", message: "Name is required." };
  if (!input.goalId && !input.collectionAreaId) {
    return { status: "error", message: "Choose a collecting goal, or an area for an album without one." };
  }
  if (!input.language) return { status: "error", message: "A language is required." };
  const years = input.goalId ? parseScopeYears(input.years ?? "") : { yearFrom: null, yearTo: null };
  if (!years) return { status: "error", message: ALBUM_YEARS_HELP };
  try {
    await createAlbum(
      session.user.id,
      collectionId,
      input.goalId
        ? { name: input.name, language: input.language, goalId: input.goalId, ...years }
        : { name: input.name, language: input.language, collectionAreaId: input.collectionAreaId },
      input.templateId,
      await readIncludeSpecialised(collectionId)
    );
    countUse(collectionId, used("album_created"));
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to create the album. Please try again.");
  }
}

export async function updateAlbumAction(
  collectionId: string,
  albumId: string,
  formData: FormData
): Promise<AlbumActionState> {
  const session = await getSession();
  const input = readAlbumForm(formData);
  if (!input.name) return { status: "error", message: "Name is required." };
  if (!input.language) return { status: "error", message: "A language is required." };
  // Only an album on a goal has the field; without it the years are left as they are.
  const years = input.years === null ? {} : parseScopeYears(input.years);
  if (!years) return { status: "error", message: ALBUM_YEARS_HELP };
  try {
    await updateAlbum(session.user.id, collectionId, albumId, {
      name: input.name,
      language: input.language,
      ...years,
    });
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to save the album. Please try again.");
  }
}

/** What *New album* says a goal would give it (#3261): the checklists it would gather under the
 *  years typed, or why those years cannot be read. Counted by the rule that gathers. */
export async function countAlbumGoalChecklistsAction(
  collectionId: string,
  goalId: string,
  yearsText: string
): Promise<{ status: "counted"; count: number } | { status: "error"; message: string }> {
  const session = await getSession();
  const years = parseScopeYears(yearsText);
  if (!years) return { status: "error", message: ALBUM_YEARS_HELP };
  try {
    const count = await countAlbumGoalChecklists(session.user.id, collectionId, goalId, years);
    return { status: "counted", count };
  } catch (err) {
    return toErrorState(err, "Could not count the goal's checklists.");
  }
}

/**
 * Link an album still gathering from its area to a goal covering that area (#3261) — the
 * collector's own press, per album. It only adds: the checklists the goal names and the album lacks.
 */
export async function linkAlbumToGoalAction(
  collectionId: string,
  albumId: string,
  goalId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    const added = await linkAlbumToGoal(session.user.id, collectionId, albumId, goalId);
    return {
      status: "success",
      message:
        added === 0
          ? "Linked. The goal names no checklist this album lacks."
          : `Linked. ${added === 1 ? "One checklist" : `${added} checklists`} of the goal added.`,
    };
  } catch (err) {
    return toErrorState(err, "Failed to link the album. Please try again.");
  }
}

/** The album's own choice of checklist kinds, or *as the goal* (#3261). Moves no entry. */
export async function setAlbumChecklistKindsAction(
  collectionId: string,
  albumId: string,
  choice: string
): Promise<AlbumActionState> {
  const session = await getSession();
  if (!isAlbumKindChoice(choice)) return { status: "error", message: "Unknown checklist choice." };
  try {
    await setAlbumChecklistKinds(session.user.id, collectionId, albumId, albumChoiceKinds(choice));
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to save the checklist choice. Please try again.");
  }
}

/** What saving an album's own template values can come back with (#1215). `confirm` is not an error:
 *  the values are valid and nothing was written, because the collector has not yet been told how many
 *  printed sheets that match today the change will make diverge. */
export type AlbumPresetActionState =
  | AlbumActionState
  | { status: "confirm"; diverging: number };

/**
 * Change this album's own template values — the album's copy, never the template's (#1215).
 *
 * **Nothing is saved until the collector has seen the count.** `acknowledgedDiverging` is the figure
 * they confirmed, and the count is taken again here rather than trusted: if it is zero the save goes
 * through, and if it is anything other than the figure confirmed the action answers `confirm` with
 * the current one. Checked on the server, so the rule does not depend on a dialog remembering to ask
 * — and a card printed in another tab between the question and the answer is asked about again.
 *
 * The values go through the template's own parser, so an album cannot be given a figure its template
 * would have refused.
 */
export async function updateAlbumPresetAction(
  collectionId: string,
  albumId: string,
  formData: FormData,
  acknowledgedDiverging: number | null
): Promise<AlbumPresetActionState> {
  const session = await getSession();
  const parsed = parseAlbumRenderPreset(readAlbumPresetFields(formData));
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    const diverging = await countAlbumPresetDivergence(session.user.id, collectionId, albumId, parsed.value);
    if (diverging > 0 && acknowledgedDiverging !== diverging) {
      return { status: "confirm", diverging };
    }
    await updateAlbumPreset(session.user.id, collectionId, albumId, parsed.value);
    return { status: "success", message: savedToAlbumMessage(diverging) };
  } catch (err) {
    return toErrorState(err, "Failed to save the album's values. Please try again.");
  }
}

function savedToAlbumMessage(diverging: number): string {
  return diverging === 0
    ? "Saved to this album. Its live sheets are re-planned under the new values."
    : `Saved to this album. ${
        diverging === 1 ? "One printed card now reports" : `${diverging} printed cards now report`
      } the difference under Printed cards.`;
}

/**
 * Change the gaps between this album's boxes from the page editor (#836) — the album's copy of two
 * of the values **Page template…** edits, and through the same count before the save.
 *
 * A gap is not different from a margin where paper is concerned: it moves boxes between rows, so a
 * printed card set under the old figure stops matching the plan. So the acknowledgement is the one
 * `updateAlbumPresetAction` enforces, counted over the album's current values with only the two gaps
 * substituted, and taken again here rather than trusted.
 */
export async function updateAlbumBoxGapsAction(
  collectionId: string,
  albumId: string,
  formData: FormData,
  acknowledgedDiverging: number | null
): Promise<AlbumPresetActionState> {
  const session = await getSession();
  const parsed = parseAlbumBoxGaps({
    boxGapXMm: ((formData.get("boxGapXMm") as string | null) ?? "").trim(),
    boxGapYMm: ((formData.get("boxGapYMm") as string | null) ?? "").trim(),
  });
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    const album = await getAlbum(session.user.id, collectionId, albumId);
    if (!album) return { status: "error", message: "This album no longer exists." };
    const diverging = await countAlbumPresetDivergence(session.user.id, collectionId, albumId, {
      ...albumRenderPreset(album),
      ...parsed.value,
    });
    if (diverging > 0 && acknowledgedDiverging !== diverging) {
      return { status: "confirm", diverging };
    }
    await updateAlbumBoxGaps(session.user.id, collectionId, albumId, parsed.value);
    return { status: "success", message: savedToAlbumMessage(diverging) };
  } catch (err) {
    return toErrorState(err, "Failed to save the spacing. Please try again.");
  }
}

/**
 * Show or hide this album's stamp photos from the page editor (#1307) — the album's copy of the one
 * value, and the printed setting rather than a screen-only view: the PDF reads the same column.
 *
 * Through #836's count. A card set with photos does not match a plan that prints none, so the
 * acknowledgement is `updateAlbumPresetAction`'s, counted over the album's current values with only
 * this one substituted, and taken again here rather than trusted.
 */
export async function updateAlbumPrintPhotosAction(
  collectionId: string,
  albumId: string,
  printPhotos: boolean,
  acknowledgedDiverging: number | null
): Promise<AlbumPresetActionState> {
  const session = await getSession();
  try {
    const album = await getAlbum(session.user.id, collectionId, albumId);
    if (!album) return { status: "error", message: "This album no longer exists." };
    const diverging = await countAlbumPresetDivergence(session.user.id, collectionId, albumId, {
      ...albumRenderPreset(album),
      printPhotos,
    });
    if (diverging > 0 && acknowledgedDiverging !== diverging) {
      return { status: "confirm", diverging };
    }
    await updateAlbumPrintPhotos(session.user.id, collectionId, albumId, printPhotos);
    return { status: "success", message: savedToAlbumMessage(diverging) };
  } catch (err) {
    return toErrorState(err, "Failed to save the photo setting. Please try again.");
  }
}

/**
 * Take the name the album is offered (#1311): the area's name in the album's language, in place of
 * the default-language name it still carries.
 *
 * **The offer is established here, not taken from the screen.** `suggestion` is what the collector
 * saw; if the album is no longer offered exactly that — a translation changed in another tab, the
 * album renamed since — nothing is written. And the count comes first, as for **Page template…**
 * (#1215): the name is printed at the top of every card, so printed cards that match today and would
 * stop matching are counted and confirmed before the rename, and counted again here rather than
 * trusted.
 */
export async function acceptAlbumNameSuggestionAction(
  collectionId: string,
  albumId: string,
  suggestion: string,
  acknowledgedDiverging: number | null
): Promise<AlbumPresetActionState> {
  const session = await getSession();
  try {
    const context = await albumPlanContext(session.user.id, collectionId, albumId);
    if (!context) return { status: "error", message: "This album no longer exists." };
    const offered = context.nameState.suggestion;
    if (!offered || offered !== suggestion.trim()) {
      return {
        status: "error",
        message: "This album is no longer offered that name. Reload to see where it stands.",
      };
    }
    const diverging = await countAlbumRenameDivergence(session.user.id, collectionId, albumId, offered);
    if (diverging > 0 && acknowledgedDiverging !== diverging) {
      return { status: "confirm", diverging };
    }
    await renameAlbum(session.user.id, collectionId, albumId, offered);
    return {
      status: "success",
      message:
        diverging === 0
          ? `Renamed to ${offered}.`
          : `Renamed to ${offered}. ${
              diverging === 1 ? "One printed card now reports" : `${diverging} printed cards now report`
            } the difference under Printed cards.`,
    };
  } catch (err) {
    return toErrorState(err, "Failed to rename the album. Please try again.");
  }
}

/** Keep the album's name and stop offering this translation of it (#1311). A different translation,
 *  written later, is offered again. */
export async function dismissAlbumNameSuggestionAction(
  collectionId: string,
  albumId: string,
  suggestion: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await dismissAlbumNameSuggestion(session.user.id, collectionId, albumId, suggestion);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to keep the name. Please try again.");
  }
}

/** Re-seed the album's render values from a template — a **copy**, again (#308): nothing links back,
 *  and the album stays free to be edited away from where it started. */
export async function reseedAlbumAction(
  collectionId: string,
  albumId: string,
  templateId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await reseedAlbumFromTemplate(session.user.id, collectionId, albumId, templateId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to apply the template. Please try again." };
  }
}

export async function deleteAlbumAction(
  collectionId: string,
  albumId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await deleteAlbum(session.user.id, collectionId, albumId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to delete the album. Please try again." };
  }
}

/** Pick up checklists the album's goal — or, with none, its area — names since the album was made.
 *  Additive: nothing an entry says is removed, because an entry is a decision about a card. */
export async function gatherAlbumEntriesAction(
  /** The album's collection, whose specialised-checklists switch decides what an album with no goal
   *  gathers (#1617); an album on a goal counts by the kinds stored (#3261). */
  collectionId: string,
  albumId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    const added = await gatherAlbumEntries(
      session.user.id,
      collectionId,
      albumId,
      await readIncludeSpecialised(collectionId)
    );
    return {
      status: "success",
      message:
        added === 0
          ? "No new checklists to gather."
          : added === 1
            ? "One checklist added."
            : `${added} checklists added.`,
    };
  } catch {
    return { status: "error", message: "Failed to gather entries. Please try again." };
  }
}

export async function addAlbumEntryAction(
  collectionId: string,
  albumId: string,
  checklistId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await addAlbumEntry(session.user.id, collectionId, albumId, checklistId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to add the checklist. Please try again." };
  }
}

export async function removeAlbumEntryAction(
  collectionId: string,
  entryId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await removeAlbumEntry(session.user.id, collectionId, entryId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to remove the entry. Please try again." };
  }
}

export async function reorderAlbumEntriesAction(
  collectionId: string,
  albumId: string,
  orderedIds: string[]
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await reorderAlbumEntries(session.user.id, collectionId, albumId, orderedIds);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to reorder the entries. Please try again." };
  }
}

// ── Chapters by area (#3262) ─────────────────────────────────────────────────
// Each is one gesture of the album's **Chapters…** dialog. None of them files an entry in a chapter
// — that is derived from the entry's area — and none touches a printed card.

/** Store the order the chapters were dragged into. */
export async function reorderAlbumChaptersAction(
  collectionId: string,
  albumId: string,
  orderedIds: string[]
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await reorderAlbumChapters(session.user.id, collectionId, albumId, orderedIds);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to reorder the chapters. Please try again.");
  }
}

/** Merge the chosen chapters into one, which then reads by year. */
export async function mergeAlbumChaptersAction(
  collectionId: string,
  albumId: string,
  chapterIds: string[]
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await mergeAlbumChapters(session.user.id, collectionId, albumId, chapterIds);
    return { status: "success", message: "Chapters merged. The merged chapter reads by year." };
  } catch (err) {
    return toErrorState(err, "Failed to merge the chapters. Please try again.");
  }
}

/** Split a chapter into its areas, or into the areas under its one area. */
export async function splitAlbumChapterAction(
  collectionId: string,
  albumId: string,
  chapterId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await splitAlbumChapter(session.user.id, collectionId, albumId, chapterId);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to split the chapter. Please try again.");
  }
}

/** A chapter's title page, on or off (*No title page*). */
export async function setAlbumChapterTitlePageAction(
  collectionId: string,
  albumId: string,
  chapterId: string,
  titlePage: boolean
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await setAlbumChapterTitlePage(session.user.id, collectionId, albumId, chapterId, titlePage);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to change the title page. Please try again.");
  }
}

/** Remove a chapter; its checklists stay in the album, in no chapter. */
export async function removeAlbumChapterAction(
  collectionId: string,
  albumId: string,
  chapterId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await removeAlbumChapter(session.user.id, collectionId, albumId, chapterId);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to remove the chapter. Please try again.");
  }
}

/** Give the checklists no chapter holds chapters of their own, one per area. */
export async function addAlbumChaptersForOutsideAction(
  collectionId: string,
  albumId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    const added = await addChaptersForOutsideEntries(session.user.id, collectionId, albumId);
    return {
      status: "success",
      message: added === 1 ? "One chapter added." : `${added} chapters added.`,
    };
  } catch (err) {
    return toErrorState(err, "Failed to add the chapters. Please try again.");
  }
}

/** Give one entry an order of its own. Written whole — a partial override cannot define an order. */
export async function setAlbumEntryStampOrderAction(
  collectionId: string,
  entryId: string,
  orderedStampIds: string[]
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await setAlbumEntryStampOrder(session.user.id, collectionId, entryId, orderedStampIds);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to save the order. Please try again." };
  }
}

/** Return an entry to the checklist's own order (#764). Deleting the rows *is* the reset. */
export async function clearAlbumEntryStampOrderAction(
  collectionId: string,
  entryId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await clearAlbumEntryStampOrder(session.user.id, collectionId, entryId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to reset the order. Please try again." };
  }
}

export async function getAlbumEntriesAction(
  collectionId: string,
  albumId: string
): Promise<AlbumEntryData[]> {
  const session = await getSession();
  return getAlbumEntries(session.user.id, collectionId, albumId);
}

// -- Printed sheets (#778) ----------------------------------------------------

/**
 * Say that these sheets went onto paper.
 *
 * **A deliberate act, never a side effect.** Downloading the PDF marks nothing: a draft is generated
 * to be looked at, and an album that froze itself on the first preview would be a trap.
 *
 * `sheets` are positions in the listing on screen and `fingerprint` is that listing's own — a
 * position means something only against the plan that produced it, and this is a write, so a plan
 * that has moved since is refused rather than frozen at the wrong places.
 */
export async function markAlbumPagesPrintedAction(
  collectionId: string,
  albumId: string,
  sheets: number[],
  fingerprint: string
): Promise<AlbumMarkPrintedState> {
  const session = await getSession();
  try {
    const { ranges, cards } = await markAlbumPagesPrinted(
      session.user.id,
      collectionId,
      albumId,
      sheets,
      fingerprint
    );
    countUse(collectionId, used("album_pages_printed"));
    return {
      status: "success",
      cards,
      message:
        ranges.length === 1
          ? `${ranges[0] || "One sheet"} is now a printed card.`
          : `${ranges.length} sheets are now printed cards.`,
    };
  } catch (err) {
    return toErrorState(err, "Failed to mark the sheets printed. Please try again.");
  }
}

/** What un-printing will throw away, said **before** it is done. */
export async function describeAlbumUnprintAction(
  collectionId: string,
  printedPageId: string
): Promise<string[]> {
  const session = await getSession();
  try {
    return await describeAlbumUnprint(session.user.id, collectionId, printedPageId);
  } catch {
    return ["This sheet cannot be read; un-printing it will discard whatever it holds."];
  }
}

export async function unprintAlbumPageAction(
  collectionId: string,
  printedPageId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await unprintAlbumPage(session.user.id, collectionId, printedPageId);
    return { status: "success", message: "The stored sheet is gone; its checklists are back in the plan." };
  } catch (err) {
    return toErrorState(err, "Failed to un-print the sheet. Please try again.");
  }
}

/** Answer a divergence with a reprint. Takes the card's **own identity**, never a position. */
export async function reprintAlbumPageAction(
  collectionId: string,
  printedPageId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await reprintAlbumPage(session.user.id, collectionId, printedPageId);
    return {
      status: "success",
      message:
        "This card is back in the plan and will be re-planned in full. The stored sheet stands until " +
        "the replacement is marked printed in its turn.",
    };
  } catch (err) {
    return toErrorState(err, "Failed to start the reprint. Please try again.");
  }
}

export async function cancelAlbumReprintAction(
  collectionId: string,
  printedPageId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await cancelAlbumReprint(session.user.id, collectionId, printedPageId);
    return { status: "success", message: "The card in the binder stands; nothing was discarded." };
  } catch (err) {
    return toErrorState(err, "Failed to cancel the reprint. Please try again.");
  }
}

/** Answer a divergence with a continuation page: the stamps on no sheet yet get one of their own. */
export async function openAlbumContinuationAction(
  collectionId: string,
  entryId: string,
  printedPageId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await openAlbumContinuation(session.user.id, collectionId, entryId, printedPageId);
    return {
      status: "success",
      message: "A continuation sheet is now in the plan, filed after the card it continues.",
    };
  } catch (err) {
    return toErrorState(err, "Failed to open a continuation page. Please try again.");
  }
}

export async function closeAlbumContinuationAction(
  collectionId: string,
  entryId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await closeAlbumContinuation(session.user.id, collectionId, entryId);
    return { status: "success", message: "The continuation is withdrawn." };
  } catch (err) {
    return toErrorState(err, "Failed to withdraw the continuation. Please try again.");
  }
}

// ── The page editor's corrections (#769) ─────────────────────────────────────
//
// Every one of these stores a **delta** against what the automatic layout produced, never a
// position. That is what lets a correction survive the next stamp the collector buys, and it is why
// there is no "save the page" action anywhere below: a page is a derivation with no row (ADR-0045
// §3), so there is nothing to save.
//
// The millimetres arrive as **strings**, through the same parser the field uses, because a collector
// typing `2,5` means `2.5` everywhere else in this app and a `number` on the wire would have already
// lost that. Blank reads as zero: clearing the field is how a correction is taken back.

/** One millimetre field, parsed and bounded, or the message the collector reads. */
function readCorrectionMm(
  raw: string | null,
  label: string,
  min: number,
  max: number
): { ok: true; value: number | undefined } | { ok: false; message: string } {
  // Absent is **not** zero: a drag that moved one handle sends one field, and a whole-object save
  // would let an untouched field overwrite a correction made a second earlier on the canvas.
  if (raw === null) return { ok: true, value: undefined };
  const parsed = parseAlbumCorrectionMm(raw, label, min, max);
  return parsed.ok ? { ok: true, value: parsed.value } : parsed;
}

function readBlockLayout(
  formData: FormData
): { ok: true; value: AlbumBlockLayoutInput } | { ok: false; message: string } {
  const raw = (key: string) => formData.get(key) as string | null;
  const before = readCorrectionMm(
    raw("spaceBeforeMm"),
    "Space before",
    ALBUM_SPACE_MIN_MM,
    ALBUM_SPACE_MAX_MM
  );
  if (!before.ok) return before;
  const after = readCorrectionMm(
    raw("spaceAfterMm"),
    "Space after",
    ALBUM_SPACE_MIN_MM,
    ALBUM_SPACE_MAX_MM
  );
  if (!after.ok) return after;
  const breakRaw = raw("breakBefore");
  // Start a band of its own (#1421): absent leaves it alone, like every field here.
  const bandBreakRaw = raw("bandBreakBefore");
  // A page's own placement (#1419): absent leaves it alone, blank takes it back so the page follows
  // the album again, and a word this build does not know is refused rather than read as blank.
  const placementRaw = raw("pagePlacement");
  const pagePlacement =
    placementRaw === null || placementRaw.trim() === ""
      ? null
      : asAlbumPagePlacement(placementRaw.trim());
  if (placementRaw !== null && placementRaw.trim() !== "" && pagePlacement === null) {
    return { ok: false, message: "That is not a placement a page can have." };
  }
  return {
    ok: true,
    value: {
      spaceBeforeMm: before.value,
      spaceAfterMm: after.value,
      breakBefore: breakRaw === null ? undefined : asAlbumBlockBreak(breakRaw),
      bandBreakBefore: bandBreakRaw === null ? undefined : bandBreakRaw === "true",
      pagePlacement: placementRaw === null ? undefined : pagePlacement,
    },
  };
}

/** Space before, space after, where a page may break above one checklist, and how it prints relative
 *  to its issue (#1509). */
export async function setAlbumEntryLayoutAction(
  collectionId: string,
  entryId: string,
  formData: FormData
): Promise<AlbumActionState> {
  const session = await getSession();
  const layout = readBlockLayout(formData);
  if (!layout.ok) return { status: "error", message: layout.message };
  // Absent leaves it alone, blank follows the default again, and a word this build does not know is
  // refused rather than read as the default.
  const modeRaw = (formData.get("printMode") as string | null)?.trim() ?? null;
  const printMode = modeRaw ? asAlbumPrintMode(modeRaw) : null;
  if (modeRaw && printMode === null) {
    return { status: "error", message: "That is not a way a checklist can be printed." };
  }
  try {
    await setAlbumEntryLayout(session.user.id, collectionId, entryId, {
      ...layout.value,
      ...(modeRaw === null ? {} : { printMode }),
    });
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Could not change how this block is laid out.");
  }
}

/**
 * Correct one box's size, or take the correction back with two blanks.
 *
 * The height moves in **strip steps** (#765): the figure typed here is millimetres on the piece, and
 * the box is still the shortest strip in the drawer that piece fits into. That is deliberate and is
 * why the screen redraws to something other than what was dragged — a box drawn at a height no strip
 * has is a page that disagrees with the hawid on the desk.
 */
export async function setAlbumBoxAdjustmentAction(
  collectionId: string,
  entryId: string,
  stampId: string,
  formData: FormData
): Promise<AlbumActionState> {
  const session = await getSession();
  const width = parseAlbumCorrectionMm(
    ((formData.get("widthDeltaMm") as string | null) ?? "").trim(),
    "Width",
    ALBUM_BOX_DELTA_MIN_MM,
    ALBUM_BOX_DELTA_MAX_MM
  );
  if (!width.ok) return { status: "error", message: width.message };
  const height = parseAlbumCorrectionMm(
    ((formData.get("heightDeltaMm") as string | null) ?? "").trim(),
    "Height",
    ALBUM_BOX_DELTA_MIN_MM,
    ALBUM_BOX_DELTA_MAX_MM
  );
  if (!height.ok) return { status: "error", message: height.message };
  try {
    await setAlbumBoxAdjustment(session.user.id, collectionId, entryId, stampId, {
      widthDeltaMm: width.value,
      heightDeltaMm: height.value,
    });
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Could not correct that box.");
  }
}

/** Start a new row of boxes at one stamp, or take the break back (#1214). A break is on the box, so
 *  it stays in front of this stamp however the rest of the checklist changes. */
export async function setAlbumRowBreakAction(
  collectionId: string,
  entryId: string,
  stampId: string,
  on: boolean
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await setAlbumRowBreak(session.user.id, collectionId, entryId, stampId, on);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Could not change where that row breaks.");
  }
}

export async function clearAlbumBoxAdjustmentsAction(
  collectionId: string,
  entryId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await clearAlbumBoxAdjustments(session.user.id, collectionId, entryId);
    return { status: "success", message: "Every box on that checklist is back to its cut size." };
  } catch (err) {
    return toErrorState(err, "Could not undo those corrections.");
  }
}

// ── The collector's own notes (#769) ─────────────────────────────────────────

export async function addAlbumTextBlockAction(
  collectionId: string,
  albumId: string,
  formData: FormData
): Promise<AlbumActionState> {
  const session = await getSession();
  const anchor = ((formData.get("anchorAlbumEntryId") as string | null) ?? "").trim();
  const text = ((formData.get("text") as string | null) ?? "").trim();
  if (!text) return { status: "error", message: "A note needs something in it." };
  try {
    await addAlbumTextBlock(session.user.id, collectionId, albumId, {
      anchorAlbumEntryId: anchor || null,
      side: asAlbumTextBlockSide(((formData.get("side") as string | null) ?? "").trim()),
      role: asAlbumTextRole(((formData.get("role") as string | null) ?? "").trim()),
      text,
    });
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Could not add that note.");
  }
}

export async function updateAlbumTextBlockAction(
  collectionId: string,
  textBlockId: string,
  formData: FormData
): Promise<AlbumActionState> {
  const session = await getSession();
  const layout = readBlockLayout(formData);
  if (!layout.ok) return { status: "error", message: layout.message };
  const text = formData.get("text") as string | null;
  const role = formData.get("role") as string | null;
  const anchor = formData.get("anchorAlbumEntryId") as string | null;
  const side = formData.get("side") as string | null;
  if (text !== null && !text.trim()) {
    return { status: "error", message: "A note needs something in it." };
  }
  try {
    await updateAlbumTextBlock(session.user.id, collectionId, textBlockId, {
      ...layout.value,
      ...(text === null ? {} : { text: text.trim() }),
      ...(role === null ? {} : { role: asAlbumTextRole(role.trim()) }),
      ...(anchor === null ? {} : { anchorAlbumEntryId: anchor.trim() || null }),
      ...(side === null ? {} : { side: asAlbumTextBlockSide(side.trim()) }),
    });
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Could not change that note.");
  }
}

export async function deleteAlbumTextBlockAction(
  collectionId: string,
  textBlockId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await deleteAlbumTextBlock(session.user.id, collectionId, textBlockId);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Could not remove that note.");
  }
}

export async function reorderAlbumTextBlocksAction(
  collectionId: string,
  albumId: string,
  anchorAlbumEntryId: string | null,
  side: string,
  orderedIds: string[]
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await reorderAlbumTextBlocks(
      session.user.id,
      collectionId,
      albumId,
      anchorAlbumEntryId,
      asAlbumTextBlockSide(side),
      orderedIds
    );
    return { status: "success" };
  } catch {
    return { status: "error", message: "Could not reorder those notes." };
  }
}

// ── Pages without stamps (#1429) ─────────────────────────────────────────────
//
// A free page is filed like a note — an anchor and a side — and its elements are placed at
// millimetres from the sheet's top-left corner. The millimetres arrive as strings through the same
// reading the fields use; **blank is not zero** here, because a position is not a delta.

/** A free page just added, so the editor can go straight to its sheet. */
export type AlbumFreePageCreatedState = AlbumActionState | { status: "created"; id: string };

export async function addAlbumFreePageAction(
  collectionId: string,
  albumId: string,
  formData: FormData
): Promise<AlbumFreePageCreatedState> {
  const session = await getSession();
  const anchor = ((formData.get("anchorAlbumEntryId") as string | null) ?? "").trim();
  try {
    const id = await addAlbumFreePage(session.user.id, collectionId, albumId, {
      anchorAlbumEntryId: anchor || null,
      side: asAlbumTextBlockSide(((formData.get("side") as string | null) ?? "").trim()),
    });
    return { status: "created", id };
  } catch (err) {
    return toErrorState(err, "Could not add that page.");
  }
}

/** Re-file a free page, or switch one of the frame's heads on it. Only the fields sent change. */
export async function updateAlbumFreePageAction(
  collectionId: string,
  freePageId: string,
  formData: FormData
): Promise<AlbumActionState> {
  const session = await getSession();
  const raw = (key: string) => formData.get(key) as string | null;
  const flag = (key: string) => {
    const value = raw(key);
    return value === null ? undefined : value === "true";
  };
  const anchor = raw("anchorAlbumEntryId");
  const side = raw("side");
  try {
    await updateAlbumFreePage(session.user.id, collectionId, freePageId, {
      ...(anchor === null ? {} : { anchorAlbumEntryId: anchor.trim() || null }),
      ...(side === null ? {} : { side: asAlbumTextBlockSide(side.trim()) }),
      printTitle: flag("printTitle"),
      printChapter: flag("printChapter"),
      printFooter: flag("printFooter"),
    });
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Could not change that page.");
  }
}

export async function deleteAlbumFreePageAction(
  collectionId: string,
  freePageId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await deleteAlbumFreePage(session.user.id, collectionId, freePageId);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Could not remove that page.");
  }
}

export async function reorderAlbumFreePagesAction(
  collectionId: string,
  albumId: string,
  anchorAlbumEntryId: string | null,
  side: string,
  orderedIds: string[]
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await reorderAlbumFreePages(
      session.user.id,
      collectionId,
      albumId,
      anchorAlbumEntryId,
      asAlbumTextBlockSide(side),
      orderedIds
    );
    return { status: "success" };
  } catch {
    return { status: "error", message: "Could not reorder those pages." };
  }
}

/** The fields of one element that were sent, parsed and bounded — or the message the collector reads.
 *  Absent fields stay absent: a drag sends its position and nothing else. */
function readFreeElement(
  formData: FormData
):
  | { ok: true; value: Partial<Omit<AlbumFreeElementInput, "kind">> }
  | { ok: false; message: string } {
  const raw = (key: string) => formData.get(key) as string | null;
  const value: Partial<Omit<AlbumFreeElementInput, "kind">> = {};
  const mm = (key: "xMm" | "yMm" | "widthMm", label: string, min: number, max: number) => {
    const typed = raw(key);
    if (typed === null) return null;
    const parsed = parseAlbumFreeMm(typed, label, min, max);
    if (!parsed.ok) return parsed.message;
    value[key] = parsed.value;
    return null;
  };
  const problem =
    mm("xMm", "Across", ALBUM_FREE_POSITION_MIN_MM, ALBUM_FREE_POSITION_MAX_MM) ??
    mm("yMm", "Down", ALBUM_FREE_POSITION_MIN_MM, ALBUM_FREE_POSITION_MAX_MM) ??
    mm("widthMm", "Width", ALBUM_FREE_WIDTH_MIN_MM, ALBUM_FREE_WIDTH_MAX_MM);
  if (problem) return { ok: false, message: problem };
  const size = raw("sizePt");
  if (size !== null) {
    const parsed = parseAlbumFreeSizePt(size);
    if (!parsed.ok) return parsed;
    value.sizePt = parsed.value;
  }
  const text = raw("text");
  if (text !== null) value.text = text.trim();
  const role = raw("role");
  if (role !== null) value.role = asAlbumTextRole(role.trim());
  const align = raw("align");
  if (align !== null) value.align = asAlbumFreeTextAlign(align.trim());
  const pictureId = raw("pictureId");
  if (pictureId !== null) value.pictureId = pictureId.trim() || null;
  return { ok: true, value };
}

/** Put a picture or a text on a free page. Every field is required here: a new element has to be
 *  somewhere, at some width. */
export async function addAlbumFreeElementAction(
  collectionId: string,
  freePageId: string,
  formData: FormData
): Promise<AlbumFreePageCreatedState> {
  const session = await getSession();
  const kind = asAlbumFreeElementKind(((formData.get("kind") as string | null) ?? "").trim());
  if (!kind) return { status: "error", message: "A page holds pictures and texts." };
  const read = readFreeElement(formData);
  if (!read.ok) return { status: "error", message: read.message };
  const v = read.value;
  if (v.xMm === undefined || v.yMm === undefined || v.widthMm === undefined) {
    return { status: "error", message: "A new element needs a position and a width." };
  }
  if (kind === "text" && !v.text) return { status: "error", message: "A text needs something in it." };
  if (kind === "picture" && !v.pictureId) return { status: "error", message: "Choose a picture." };
  try {
    const id = await addAlbumFreePageElement(session.user.id, collectionId, freePageId, {
      kind,
      xMm: v.xMm,
      yMm: v.yMm,
      widthMm: v.widthMm,
      text: v.text ?? "",
      role: v.role ?? "heading",
      sizePt: v.sizePt ?? 12,
      align: v.align ?? "center",
      pictureId: v.pictureId ?? null,
    });
    return { status: "created", id };
  } catch (err) {
    return toErrorState(err, "Could not put that on the page.");
  }
}

export async function updateAlbumFreeElementAction(
  collectionId: string,
  elementId: string,
  formData: FormData
): Promise<AlbumActionState> {
  const session = await getSession();
  const read = readFreeElement(formData);
  if (!read.ok) return { status: "error", message: read.message };
  if (read.value.text !== undefined && !read.value.text) {
    return { status: "error", message: "A text needs something in it — remove it instead." };
  }
  try {
    await updateAlbumFreePageElement(session.user.id, collectionId, elementId, read.value);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Could not change that.");
  }
}

export async function deleteAlbumFreeElementAction(
  collectionId: string,
  elementId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await deleteAlbumFreePageElement(session.user.id, collectionId, elementId);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Could not take that off the page.");
  }
}

export async function restackAlbumFreeElementAction(
  collectionId: string,
  elementId: string,
  to: "front" | "back"
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await restackAlbumFreePageElement(session.user.id, collectionId, elementId, to === "back" ? "back" : "front");
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Could not change the drawing order.");
  }
}

/** Delete a picture from the collection's library. Refused, naming them, while a page or a card
 *  prints it. */
export async function deleteAlbumPictureAction(
  collectionId: string,
  pictureId: string
): Promise<AlbumActionState> {
  const session = await getSession();
  try {
    await deleteAlbumPicture(session.user.id, collectionId, pictureId);
    return { status: "success" };
  } catch (err) {
    if (err instanceof AlbumPictureError) return { status: "error", message: err.message };
    return toErrorState(err, "Could not delete that picture.");
  }
}
