"use server";

import { isValuationMethod, type ValuationMethod } from "@/lib/piece-valuation";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import {
  bumpTileSuggestion,
  requestConditionChecks,
  requestTileSuggestions,
  requestWaitingSuggestions,
} from "@/lib/ai-suggestions/requests";
import { auth } from "@/lib/auth";
import {
  deleteBatches,
  markCutReviewed,
  pairTilesManually,
  recutBatch,
  removeBackScan,
  setBatchKind,
  setBatchLabel,
  setCommitDetectedCuts,
  resolveTileMarkFlag,
  setTileMarks,
  unpairTileBack,
  type CutBox,
  type CutReport,
  type BackTurnoverReport,
  type PairingMarks,
  type SheetKind,
} from "@/lib/scan-sheets";
import type { PictureJobAnswer } from "@/lib/picture-jobs";
import {
  askForBackTurnover,
  askForCut,
  askForPieceAt,
  askForProposedCut,
  askForTileTurn,
} from "@/lib/scan-picture-jobs";
import { parseTileOwnAnswers, type MarkPatch } from "@/lib/tile-marks";
import { faultEntriesFrom, parseFaultEntries } from "@/lib/fault-entry";
import { parseValueModifierInput, valueModifierFrom } from "@/lib/value-modifier";
import { parseTagEntries, tagEntriesFrom } from "@/lib/tag-entry";
import type { Box } from "@/lib/scan-boxes";
import {
  addTileCandidate,
  assignTileToCopy,
  discardTiles,
  identifyTilesAsChecklistStamps,
  identifyTilesAsNewCopies,
  noteTile,
  parkTiles,
  reidentifyTileCopy,
  removeTileCandidate,
  returnTilesToQueue,
  setTilePerforation,
} from "@/lib/scan-tiles";
import {
  runCandidateStampIdsFrom,
  runStampPhotosFrom,
  type IssueRunIdentification,
} from "@/lib/issue-run";
import { parseItemStampEntries } from "@/lib/item-stamp-entries";
import {
  frankingOf,
  parseCandidateStampIds,
  stampPhotoTileIdOf,
  tileReidentificationFromForm,
} from "@/lib/tile-identify-form";
import type { ScanOwner } from "@/lib/scan-sheets";
import type { ArrivingCopy } from "@/lib/arriving-copy";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

// Scan sheet ingest actions (#566, ADR-0033). JSON-shaped, like everything else under
// `src/app/actions/`; the one binary boundary — uploading the scan itself — is a route handler
// (ADR-0011's rule, unchanged).
//
// The batch-level verbs take a `ScanOwner` naming the intake document the card belongs to. The
// tile-level ones take tile ids: a tile carries its own owner, and the server reads it rather than
// believing a caller.

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

export type ScanActionState =
  | { status: "success" }
  | { status: "error"; message: string };

/**
 * The answer to work that reads a whole scan (#3577): it is done in the background, and is nearly always
 * done by the time this answers. Where it is not, the screen asks on (`settledPictureJob`).
 */
async function answerOf<T>(asked: Promise<PictureJobAnswer<T>>, failed: string): Promise<PictureJobAnswer<T>> {
  try {
    return await asked;
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : failed };
  }
}

/** Turn the reviewed boxes into tiles. Nothing exists until this call, which is what makes the
 * whole review free to be wrong.
 *
 * A committed cut answers with what it did, not merely that it worked: a count mismatch between
 * the two sides is a **signal** the collector needs to see — a stamp fell out, two regions were
 * drawn as one, or the wrong file was uploaded — and the review step is where it gets fixed. */
export async function commitCutAction(
  collectionId: string,
  sheetId: string,
  boxes: CutBox[]
): Promise<PictureJobAnswer<CutReport>> {
  const session = await getSession();
  const answer = await answerOf(
    askForCut(session.user.id, collectionId, sheetId, boxes),
    "Failed to cut the scan. Please try again."
  );
  // A cut that takes longer is asked for already, and is as good as made.
  if (answer.status !== "error") countUse(collectionId, used("scan_cut", { how_many: boxes.length }));
  return answer;
}

/**
 * Say what kind of card a batch is, or correct it (#1195).
 *
 * Only the fact. The tiles already cut were found the other way round, so the caller follows this
 * with the ordinary re-cut and reopens the editor on a **fresh** proposal — the one place a re-cut
 * does not reopen on the previous boxes, because those boxes are exactly what is being thrown away.
 */
export async function setBatchKindAction(
  owner: ScanOwner,
  batchNo: number,
  kind: SheetKind
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await setBatchKind(session.user.id, owner, batchNo, kind);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message:
        e instanceof Error ? e.message : "Failed to change the kind of card. Please try again.",
    };
  }
}

/**
 * Say how a batch's backs were made (#1555) — each stamp turned over in place, or the whole card
 * turned left to right or top to bottom. On a back already cut this pairs the backs again, keeping
 * the pairs made by hand, and answers with what it did.
 */
export async function setBackTurnoverAction(
  owner: ScanOwner,
  batchNo: number,
  turnover: string
): Promise<PictureJobAnswer<BackTurnoverReport>> {
  const session = await getSession();
  return answerOf(
    askForBackTurnover(session.user.id, owner, batchNo, turnover),
    "Failed to pair the backs again. Please try again."
  );
}

/**
 * Propose the cut for a scan that has not been cut yet (#574): the boxes the editor opens on
 * instead of an empty card.
 *
 * **It cannot fail loudly**, and the screen opens on no boxes when this answers with an error. A scan detection could not read, or found nothing on, still opens the
 * editor — on an empty canvas, exactly as before this existed. Drawing the boxes by hand is the
 * primitive and stays a guaranteed path; a proposal is a saving on it, so a failure here costs the
 * collector the saving and nothing else. An error banner over a card that can still be cut would be
 * telling them about a problem they have no move to make about.
 */
export async function proposeCutAction(
  collectionId: string,
  sheetId: string
): Promise<PictureJobAnswer<Box[]>> {
  const session = await getSession();
  return answerOf(
    askForProposedCut(session.user.id, collectionId, sheetId),
    "Failed to read the scan. Please try again."
  );
}

/**
 * What one **click** on a scan proposes (#1196): the box around the piece under that point.
 *
 * Unlike a proposal this one **says so when it cannot**. A proposal that quietly fails costs
 * the collector a saving and nothing else, so it swallows its failure into an empty card; a click
 * that quietly fails is indistinguishable from a click that never registered, and the collector
 * would go on clicking. So *no edges found* is an answer, null, that the editor says, and the one
 * thing it must never do is guess: a wrong box looks exactly like a right one and is discovered long
 * after the card has been broken up.
 */
export async function pickBoxAction(
  collectionId: string,
  sheetId: string,
  point: { x: number; y: number }
): Promise<PictureJobAnswer<Box | null>> {
  const session = await getSession();
  return answerOf(
    askForPieceAt(session.user.id, collectionId, sheetId, point),
    "Failed to read the scan. Please try again."
  );
}

/** A manual pairing answers with what it did to the tile's mark (#1550), so the screen can say which
 * mark it replaced when front and back disagreed. */
export type PairTilesActionState =
  | { status: "success"; marks: PairingMarks }
  | { status: "error"; message: string };

/** Drop a back-only tile's image onto a front tile — the sparse-case pairing, done by dragging. */
export async function pairTilesAction(
  collectionId: string,
  backTileId: string,
  frontTileId: string
): Promise<PairTilesActionState> {
  const session = await getSession();
  try {
    const marks = await pairTilesManually(session.user.id, collectionId, backTileId, frontTileId);
    return { status: "success", marks };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to pair the tiles. Please try again.",
    };
  }
}

/**
 * Take a back off the tile it is paired to (#648) — it goes back to the batch's unpaired backs,
 * where the same drag puts it on the right tile.
 *
 * The way out of a mis-pairing that used to cost the whole batch: nothing else about the card
 * moves, and every tile already identified beside it stays exactly as it is.
 */
export async function unpairTileBackAction(
  collectionId: string,
  tileId: string
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await unpairTileBack(session.user.id, collectionId, tileId);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to unpair the back. Please try again.",
    };
  }
}

/**
 * Mark tiles' condition, certificate, faults and tags before they are identified, or clear them
 * (#1550, #1558, #1599) — one tile or the ticked ones, from the strip or from the boxes of the cut
 * editor. With `onlyUnmarked`, every tile handed over is given only the halves it has none of (#1556).
 */
export async function markTilesAction(
  collectionId: string,
  tileIds: string[],
  patch: MarkPatch,
  options: { onlyUnmarked?: boolean } = {}
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await setTileMarks(session.user.id, collectionId, tileIds, patch, {
      onlyUnmarked: options.onlyUnmarked === true,
    });
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to mark the tiles. Please try again.",
    };
  }
}

/**
 * Answer a likely mark mistake on a tile (#3426): change its condition to one that fits what the AI
 * saw, or keep the mark for the traits named (*Mark is right*).
 */
export async function resolveTileMarkFlagAction(
  collectionId: string,
  tileId: string,
  answer: { changeTo: string; red: boolean } | { keep: string[]; red: boolean }
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await resolveTileMarkFlag(session.user.id, collectionId, tileId, answer);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to answer the mark check. Please try again.",
    };
  }
}

/** Throw away a batch's tiles, keeping its scans, so the cut can be drawn again. The tiles that
 * became copies stay, their boxes locked (#2055) — see `recutBatch`. */
export async function recutBatchAction(
  owner: ScanOwner,
  batchNo: number
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await recutBatch(session.user.id, owner, batchNo);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to re-cut the batch. Please try again.",
    };
  }
}

/**
 * Take a batch's back scan off it (#1915) — every back cut from it comes off its tile, copies lose
 * the back picture it gave them, and the front, its cut and its tiles stay. *Replace back scan…* is
 * this followed by the ordinary back upload.
 */
export async function removeBackScanAction(
  owner: ScanOwner,
  batchNo: number
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await removeBackScan(session.user.id, owner, batchNo);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to remove the back scan. Please try again.",
    };
  }
}

// ── Identifying a tile (#567) ─────────────────────────────────────────────────────────────────

/** A tile that became a copy answers with which one, so the screen can name it instead of saying
 * only that something happened. */
export type TileOutcomeActionState =
  | { status: "success"; itemId: string; itemNo: number }
  | { status: "error"; message: string };

/**
 * The same, for a pass over several tiles (#596): one copy per tile, in the order the pieces are
 * laid out on the card.
 *
 * Each outcome is the created copy (`ArrivingCopy`, #1262): the screen reads off it which lot and
 * which stamps the pass touched (#1409).
 */
export type TilesOutcomeActionState =
  | { status: "success"; outcomes: ArrivingCopy[] }
  | { status: "error"; message: string };

/**
 * Identify one or several tiles into **new copies** — the stockbook path, and ordinary intake
 * entered from a tile instead of from a stamp picker.
 *
 * `FormData` rather than a JSON argument because it is the very form the condition dialog already
 * submits to `intakeStampsAction`: same fields, same remembered choices, one shape — `lotId`
 * included, which since #586 is one more remembered intake answer rather than something the sheet
 * carried. Deliberately **no** `photoChangeSet` — a tile's crops are its own copy's front and back.
 *
 * **A list of tiles, not one** (#596): ticking several on the strip asserts they are the same stamp
 * in the same condition, so the step is answered once and each tile becomes its own copy with its
 * own images. One tile is a list of one, so there is a single door rather than two that could drift.
 */
export async function identifyTilesAction(
  collectionId: string,
  tileIds: string[],
  formData: FormData
): Promise<TilesOutcomeActionState> {
  const session = await getSession();
  const str = (name: string): string | null => {
    const v = formData.get(name);
    return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
  };
  const stampId = str("stampId");
  if (!stampId) {
    return {
      status: "error",
      message:
        tileIds.length === 1
          ? "Select a stamp to identify this tile as."
          : "Select a stamp to identify these tiles as.",
    };
  }
  // No condition is a piece's answer (#2383); the domain refuses a loose stamp without one.
  const conditionId = str("conditionId");
  // The value modifier (#2398) — the copy dialog's three fields and reading; blank is none.
  const modifier = parseValueModifierInput(
    str("valueModifierPercent") ?? "",
    str("valueModifierAmount") ?? "",
    str("valueModifierNote") ?? ""
  );
  if (!modifier.ok) return { status: "error", message: modifier.message };
  try {
    const copies = await identifyTilesAsNewCopies(session.user.id, collectionId, tileIds, {
      // Which lot the created copies belong to (#586). Absent is a complete answer on a purchase
      // with one lot, which is the stockbook case and must keep asking nothing.
      lotId: str("lotId"),
      stampId,
      // The stamps the piece might be (#1651), when the step was given a set.
      candidateStampIds: parseCandidateStampIds(formData.get("candidateStampIds")),
      conditionId,
      certificateStatusId: str("certificateStatusId"),
      locationId: str("locationId"),
      locationRef: str("locationRef"),
      formatId: str("formatId"),
      inCollection: formData.get("inCollection") === "true",
      forSale: formData.get("forSale") === "true",
      forTrade: formData.get("forTrade") === "true",
      // Every stamp on the piece, when the tile was identified as one carrying several (#750). The
      // copy dialog's own field and reading (#746): one list, one vocabulary.
      stamps: parseItemStampEntries(formData.get("stamps")),
      // How the piece was franked (#2359) and its own method (#2369), asked beside the stamps on it.
      franking: frankingOf(formData),
      valuationMethod: valuationMethodOf(formData),
      stampPhotoTileId: stampPhotoTileIdOf(formData),
      // The tiles keeping their own marked condition, certificate or faults (#1550, #1558), as the
      // step said.
      tileAnswers: parseTileOwnAnswers(formData.get("tileAnswers")),
      // The copies' faults (#1558) — the copy dialog's own field and reading. Absent is none.
      faults: parseFaultEntries(formData.get("copyFaults")) ?? [],
      // The copies' tags (#1599) — the copy dialog's own field and reading. Absent is none.
      tags: parseTagEntries(formData.get("copyTags")) ?? [],
      valueModifier: modifier.value,
    });
    countUse(collectionId, used("scan_tiles_identified", { how_many: copies.length }));
    return { status: "success", outcomes: copies };
  } catch (e) {
    return {
      status: "error",
      message:
        e instanceof Error
          ? e.message
          : tileIds.length === 1
            ? "Failed to identify the tile. Please try again."
            : "Failed to identify the tiles. Please try again.",
    };
  }
}

/** The `valuationMethod` field (#2369): absent unless the step describes a piece, `""` for *As
 *  inherited*. */
function valuationMethodOf(formData: FormData): ValuationMethod | null | undefined {
  if (!formData.has("valuationMethod")) return undefined;
  const raw = formData.get("valuationMethod");
  return isValuationMethod(raw) ? raw : null;
}

/**
 * Identify a ticked run **as the stamps of a checklist** (#1220, #1225): each tile the stamp it was
 * given, each copy with the shared answers and whatever that tile holds of its own.
 *
 * JSON rather than `FormData`, unlike `identifyTilesAction`: there is no single form behind this — the
 * dialog holds one answer per field for the run and one per tile where it differs, and flattening
 * that into form fields would be inventing a naming scheme for a structure JSON already has. The
 * success shape is `identifyTilesAction`'s own, `outcomes` and not `copies` for the same reason.
 */
export async function identifyTilesAsChecklistStampsAction(
  collectionId: string,
  input: IssueRunIdentification
): Promise<TilesOutcomeActionState> {
  const session = await getSession();
  try {
    const outcomes = await identifyTilesAsChecklistStamps(session.user.id, collectionId, {
      ...input,
      // Each tile's faults (#1558), read as the copy dialog's field is read — a JSON argument is no
      // more trusted than a form field.
      tiles: input.tiles.map((t) => ({
        ...t,
        faults: faultEntriesFrom(t.faults) ?? [],
        // And its tags (#1599), read the same way.
        tags: tagEntriesFrom(t.tags) ?? [],
        // And its value modifier (#3215), read as the condition step's three fields are.
        valueModifier: valueModifierFrom(t.valueModifier),
      })),
      // Each stamp's picture (#3212), read the same way.
      stampPhotos: runStampPhotosFrom(input.stampPhotos),
      // And the stamps the tiles might be (#1651, #3217).
      candidateStampIds: runCandidateStampIdsFrom(input.candidateStampIds),
    });
    countUse(collectionId, used("scan_tiles_identified", { how_many: outcomes.length }));
    return { status: "success", outcomes };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to identify the tiles. Please try again.",
    };
  }
}

/** Give a tile's images to a copy already on the order — the auction path, where settlement has
 * already created identified copies that need photographs rather than identification. */
export async function assignTileAction(
  collectionId: string,
  tileId: string,
  itemId: string
): Promise<TileOutcomeActionState> {
  const session = await getSession();
  try {
    const outcome = await assignTileToCopy(session.user.id, collectionId, tileId, itemId);
    countUse(collectionId, used("scan_tiles_identified", { how_many: 1 }));
    return { status: "success", ...outcome };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to assign the tile. Please try again.",
    };
  }
}

/**
 * Identify a consumed tile's copy **again** — the same form the identification submits, applied to
 * the copy that already exists instead of creating one.
 *
 * `FormData` for exactly the reason `identifyTilesAction` takes it: this is the very form the
 * condition dialog submits, reached through the very picker, so the correction and the
 * identification are one vocabulary rather than two — and the form the run's one row is turned into
 * when *Identify again* goes through the run (#3218, `runCorrectionFormFields`). What it does **not** read is `lotId` — the copy
 * has a lot, and moving it between lots is a decision about money rather than about what the piece
 * is — nor a `photoChangeSet`, the tile's crops already being this copy's front and back.
 */
export async function reidentifyTileAction(
  collectionId: string,
  tileId: string,
  formData: FormData
): Promise<ScanActionState> {
  const session = await getSession();
  // The form's own reading (`tile-identify-form`), shared by both screens that submit it (#3218).
  const correction = tileReidentificationFromForm(formData);
  if (!correction) return { status: "error", message: "Select the stamp this piece actually is." };
  try {
    await reidentifyTileCopy(session.user.id, collectionId, tileId, correction);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message:
        e instanceof Error ? e.message : "Failed to change the identification. Please try again.",
    };
  }
}

/**
 * Record that one or several tiles became nothing, and why. The images stay; the tiles leave the
 * unidentified count and survive the lot closing, because they are evidence rather than queue items.
 *
 * **A list, like every other outcome on this screen.** A card of junk is discarded a run at a time,
 * and one tile is a list of one so there is a single door rather than two that could drift.
 */
export async function discardTilesAction(
  collectionId: string,
  tileIds: string[],
  note: string
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await discardTiles(session.user.id, collectionId, tileIds, note);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message:
        e instanceof Error
          ? e.message
          : tileIds.length === 1
            ? "Failed to discard the tile. Please try again."
            : "Failed to discard the tiles. Please try again.",
    };
  }
}

/**
 * Set a tile aside as still to be identified (#597) — the piece a picture cannot settle.
 *
 * Acts immediately and takes whatever note there is, exactly as a discard does: what it costs to
 * park has to stay smaller than what parking saves, or the interruption it exists to prevent simply
 * moves into this button. The note is written or changed afterwards through `noteTileAction`.
 */
export async function parkTilesAction(
  collectionId: string,
  tileIds: string[],
  note: string
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await parkTiles(session.user.id, collectionId, tileIds, note);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message:
        e instanceof Error
          ? e.message
          : tileIds.length === 1
            ? "Failed to park the tile. Please try again."
            : "Failed to park the tiles. Please try again.",
    };
  }
}

/** Stand one side of a tile the right way up (#1006). The side is cut again, turned; the tile's
 * box on the card does not move, which is what keeps every measurement on it true. */
export async function turnTileSideAction(
  collectionId: string,
  tileId: string,
  side: "front" | "back",
  turn: number
): Promise<PictureJobAnswer<null>> {
  const session = await getSession();
  return answerOf(
    askForTileTurn(session.user.id, collectionId, tileId, side, turn),
    "Failed to turn the tile. Please try again."
  );
}

/** Write or clear a discarded or parked tile's note. Neither outcome stops to ask for one — this is
 * where the tile that deserves a sentence gets it: what the parcel held, or what to check. */
export async function noteTileAction(
  collectionId: string,
  tileId: string,
  note: string
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await noteTile(session.user.id, collectionId, tileId, note);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to save the note. Please try again.",
    };
  }
}

/** Correct the perforation the app read off a tile's picture (#3806), or take the correction back with
 * null, which leaves the reading. */
export async function setTilePerforationAction(
  collectionId: string,
  tileId: string,
  correction: string | null
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await setTilePerforation(session.user.id, collectionId, tileId, correction);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to save the perforation. Please try again.",
    };
  }
}

/**
 * Add a stamp to a tile's shortlist of what it could be (#607) — the narrowing that discovering
 * *this cannot be identified from its picture* already required, kept instead of thrown away.
 *
 * Its own door rather than a field on `parkTileAction`, because a shortlist is built and pruned over
 * the whole life of the wait: one candidate now, another when the collector remembers the reprint,
 * two struck off when the lamp settles them.
 */
export async function addTileCandidateAction(
  collectionId: string,
  tileIds: string[],
  stampId: string
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await addTileCandidate(session.user.id, collectionId, tileIds, stampId);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to add the candidate. Please try again.",
    };
  }
}

/** Take a possibility off a tile's shortlist — ruling one out is the ordinary progress of the work
 * parking exists for, so it costs exactly what adding it did. */
export async function removeTileCandidateAction(
  collectionId: string,
  tileIds: string[],
  stampId: string
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await removeTileCandidate(session.user.id, collectionId, tileIds, stampId);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to remove the candidate. Please try again.",
    };
  }
}

/** Have the AI read these tiles now (#3181) — *Suggest what it could be* on a collection that reads
 * on demand, or *Suggest again*, with the collector's hint when they gave one (#3206). The read
 * lands on the tiles' shortlists a few seconds later. */
export async function requestTileSuggestionsAction(
  collectionId: string,
  tileIds: string[],
  hint?: string
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await requestTileSuggestions(session.user.id, collectionId, tileIds, new Date(), hint);
    countUse(collectionId, used("ai_help_used", { kind: "stamps_identified" }));
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to ask for suggestions. Please try again.",
    };
  }
}

/** *Suggest for waiting tiles* on a card (#3182): the card's tiles still without a shortlist. */
export async function requestWaitingSuggestionsAction(
  collectionId: string,
  tileIds: string[]
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await requestWaitingSuggestions(session.user.id, collectionId, tileIds);
    countUse(collectionId, used("ai_help_used", { kind: "stamps_identified" }));
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to ask for suggestions. Please try again.",
    };
  }
}

/** *✦ Check marks* on a card (#3427): the card's tiles with no condition read yet. Says how many
 *  were put in line. */
export async function requestConditionChecksAction(
  collectionId: string,
  tileIds: string[]
): Promise<{ status: "success"; queued: number } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    const queued = await requestConditionChecks(session.user.id, collectionId, tileIds);
    if (queued > 0) countUse(collectionId, used("ai_help_used", { kind: "condition_checked" }));
    return { status: "success", queued };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to check the marks. Please try again.",
    };
  }
}

/** A tile still waiting in the card's AI queue was opened: read it next. Best-effort and silent. */
export async function bumpTileSuggestionAction(
  collectionId: string,
  tileId: string
): Promise<void> {
  const session = await getSession();
  await bumpTileSuggestion(session.user.id, collectionId, tileId).catch(() => {});
}

/** Put a discarded or parked tile back in the queue — a mis-clicked discard undone, or a parked
 * piece whose answer is now known. */
export async function returnTilesToQueueAction(
  collectionId: string,
  tileIds: string[]
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await returnTilesToQueue(session.user.id, collectionId, tileIds);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message:
        e instanceof Error
          ? e.message
          : tileIds.length === 1
            ? "Failed to restore the tile. Please try again."
            : "Failed to restore the tiles. Please try again.",
    };
  }
}

/** Delete batches outright — their tiles and their retained scans, keeping any copies made from
 * them (#1218). One batch or several, all or nothing: see `deleteBatches`. */
export async function deleteBatchesAction(
  owner: ScanOwner,
  batchNos: number[]
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await deleteBatches(session.user.id, owner, batchNos);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message:
        e instanceof Error
          ? e.message
          : batchNos.length === 1
            ? "Failed to delete the batch. Please try again."
            : "Failed to delete the batches. Please try again.",
    };
  }
}

/**
 * Name a card, or clear its name (#587).
 *
 * Its own action rather than a field on some other write, because the point of it is that it can be
 * done **afterwards** — a card often turns out to need naming only once a parcel has been left half
 * worked for a week and the strip of thumbnails is the only thing telling one from another.
 */
export async function setBatchLabelAction(
  owner: ScanOwner,
  batchNo: number,
  label: string
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await setBatchLabel(session.user.id, owner, batchNo, label);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to name the card. Please try again.",
    };
  }
}

/** Turn *Commit detected cuts* on or off for the collection (#2164): with it on, every scan added
 * is cut from its detected boxes as soon as it is ready, with no editor. */
export async function setCommitDetectedCutsAction(
  collectionId: string,
  on: boolean
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await setCommitDetectedCuts(session.user.id, collectionId, on);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to change the setting. Please try again.",
    };
  }
}

/** Say a card's detected cut is fine as it stands (#2164) — the *Cut not reviewed* mark goes. */
export async function markCutReviewedAction(
  owner: ScanOwner,
  batchNo: number
): Promise<ScanActionState> {
  const session = await getSession();
  try {
    await markCutReviewed(session.user.id, owner, batchNo);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Failed to mark the cut reviewed. Please try again.",
    };
  }
}
