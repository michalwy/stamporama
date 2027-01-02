"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { lookalikeText } from "@/lib/perceptual-hash";
import type { ScanningSetup } from "@/lib/scanning-profile";
import { isSelectableTile } from "@/lib/scan-tile-selection";
import { runTileAiPicks } from "@/lib/ai-suggestions/run-placements";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
} from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { baseBtn } from "@/app/button-style";
import {
  AI_LIKELIHOOD_TEXT,
  MAX_AI_HINT_CHARS,
  aiShortlistState,
  type AiShortlistState,
  type TileAiSettings,
} from "@/lib/ai-suggestions/tile-ai";
import { Icon } from "@/app/icons";
import { useEscapeLayer } from "@/app/escape-stack";
import {
  DialogActions,
  DialogFooter,
  DialogLinkButton,
  DialogSecondaryButton,
  DialogShell,
  DIALOG_MAX_HEIGHT,
  DIALOG_MAX_WIDTH,
} from "@/app/dialog-shell";
import {
  addTileCandidateAction,
  assignTileAction,
  bumpTileSuggestionAction,
  discardTilesAction,
  noteTileAction,
  setTilePerforationAction,
  parkTilesAction,
  removeTileCandidateAction,
  requestTileSuggestionsAction,
  returnTilesToQueueAction,
  turnTileSideAction,
  unpairTileBackAction,
} from "@/app/actions/scans";
import type { CollectionAreaData } from "@/lib/areas";
import { catalogChipLabels, type CatalogChipLabel } from "@/lib/area-vendor";
import { formatItemNo } from "@/lib/item-number";
import type { ItemListItem } from "@/lib/holdings/copy-list";
import type { ScanTileData } from "@/lib/scan-sheets";
import type { IssueListItem } from "@/lib/issues";
import type { TileSideView } from "@/lib/scan-tile-view";
import {
  candidateLabel,
  candidateShortLabel,
  mergeTileCandidates,
  sharedVariantParent,
  type MergedTileCandidate,
  type TileCandidate,
} from "@/lib/tile-candidates";
import { tilePhotoRoles, describeFreeSlots, type TilePhotoRole } from "@/lib/tile-photo-roles";
import { perforationMatches, type PerforationMatch } from "@/lib/perforation";
import type { TilePerforation } from "@/lib/tile-perforation";
import { tilesPerforationMatches } from "@/lib/tile-perforation-compare";
import { StampPickerBrowser } from "@/app/c/[collectionSlug]/inventory/stamp-picker-browser";
import {
  ReferenceCompareDialog,
  piecePictures,
  type ReferenceSubject,
} from "../shared/reference-compare-dialog";
import { orderedCatalogLabels } from "@/app/c/[collectionSlug]/inventory/stamp-picker-shared";
import { PhotoThumb, photoFullUrl, photoThumbUrl } from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import { EntityNoChip } from "@/app/c/[collectionSlug]/shared/entity-no-chip";
import { useIssueMembers } from "@/app/c/[collectionSlug]/inventory/use-inventory-query";
import {
  StampDetailLine,
  StampTitle,
  type VendorMap,
} from "@/app/c/[collectionSlug]/shared/issue-view";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import {
  useAreaVendorMaps,
  type AreaVendorMaps,
} from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import type {
  IdentifyHistoryAnswers,
  IdentifyHistoryEntry,
} from "@/lib/tile-identify-history";
import { IdentifyHistory } from "./identify-history";
import { AiPickerHint } from "./ai-picker-hint";
import { useAssistantReadsColnectPhotos } from "./assistant-photo-handoff";
import { ColnectPhotoPanel, noteColnectOpened, type PanelScan } from "./colnect-photo-panel";
import { MeasuredMark, MeasuredNarrowing } from "../shared/measured-marks";
import { TilePerforationPanel, TilesPerforationPanel } from "../shared/tile-perforation-panel";
import {
  IDENTIFY_PIECE_MIN_WIDTH,
  IDENTIFY_SIDE_COLUMN_WIDTH,
  IdentifiedPieceAside,
  type IdentifiedPiece,
} from "../shared/tile-zoom-view";
import {
  usePurchaseCopiesInfinite,
  type LotCopiesParams,
} from "@/app/c/[collectionSlug]/purchases/[purchaseId]/use-lot-copies-query";
import { settledPictureJob } from "../shared/picture-job";
import { TextArea, TextInput } from "../shared/text-input";
import { CatalogNumberChips } from "../shared/catalog-number-chips";
import { ConditionChip } from "../shared/dictionary-chip";

/**
 * A tile — or a **run of them** — and what can become of it (#567) — three ends, and since #597 one
 * waiting room.
 *
 * **One dialog for one piece and for fifteen**, which is the correction #596 needed. Ticking tiles
 * on the strip offered exactly one thing, *identify them as one stamp*, and led straight into the
 * picker; so a run could be identified together but never discarded or set aside together, although
 * a card of junk and a run of one doubtful variant are precisely the cases a selection is made for.
 * Adding a button per outcome to the bar would have been a second, poorer statement of the vocabulary
 * this dialog already is — and the bar cannot show the pictures, which are what the answer is read
 * off. So the selection opens **here**, where the outcomes live, with the pieces beside them
 * (#592's aside, one piece being #585's viewer and several a grid with a loupe).
 *
 * What a run cannot do is what is genuinely about one piece: **assigning** to an existing copy —
 * front and back are singleton slots, so one copy takes one tile — and the panels of a **settled**
 * tile, which cannot be ticked in the first place. Everything else is the same control with a count
 * on it.
 *
 * **The tile is the dialog** (#585), not a thumbnail above the controls: a picture large enough to
 * be zoomed and panned, with the outcome beside it. That is the dialog's entire reason for
 * existing — the intake step that follows never shows the images, and a crop that took half a stamp
 * or a piece nobody could identify is only visible at this size. Since #585 it answers the harder
 * question too: at 1200 dpi the perforations, the watermark and the plate flaw are already in the
 * tile's own photo, so telling two variants apart is a pass at the keyboard rather than one under a
 * loupe. `tile-zoom-view.tsx` is the picture and `scan-viewport.ts` all of its arithmetic — this
 * file only decides what is *asked* about the tile.
 *
 * So the dialog **opens on an outcome, never on a menu of them**, and which one is *derived from
 * whether there is anything **this tile** can be assigned to* — not from where the order came from.
 * The candidate list is copies holding none of the roles the tile carries, so a non-empty one means
 * assigning is genuinely available: every line of a freshly settled auction sale, the handful of
 * hand-entered copies on a stockbook order, and nothing at all once they have been photographed.
 * That is right in both places the `fromAuction` flag was wrong — an auction order whose lines are
 * already photographed goes straight to identify, and a stockbook order with two hand-entered
 * copies offers them. The list is empty more often than a looser one would be, and lands on
 * identify more often as a result; that is the correct answer, not a reason to loosen it.
 *
 * Since #586 the list is the whole **order's** copies rather than one lot's, which is the point of
 * that move rather than a side effect: at a settlement the copies waiting for photographs are every
 * line of every won lot, they arrive in one envelope, and they are scanned on one card. Assigning
 * therefore asks nothing about lots — the copy already has one. Only *identify as a new copy* does,
 * and that question is asked one screen on, where every other intake answer is.
 *
 * The other two answers sit in the footer, one click from wherever it opened. A chooser standing in
 * front of them would be a screen whose whole content is three buttons, and a card of forty would
 * mean forty of them showing nothing. The footer is **the same in either mode** (#2131): *Identify
 * as a new copy* is always its primary, on the right — the opening outcome changes what the body
 * shows, never where the collector's hand goes.
 *
 * The candidate query is keyed by the order **and the slots asked for**, so a card of like tiles —
 * the ordinary case — is one fetch, served from cache for every tile after the first. The dialog
 * therefore **settles once and never jumps**: on the first tile it waits for the answer rather than
 * opening on identify and switching under the collector's hand when the list arrives.
 *
 * **Discard acts immediately**, with no note asked for. On a parcel full of junk it is the frequent
 * answer, and it is safe to make it cheap precisely because it is reversible — *Put back in the
 * queue* is right there, and the note can be written afterwards on the rare tile that earns one.
 *
 * **Set aside to check** (#597) sits beside it and says the opposite — a discard became nothing, a
 * parked piece is still going to become a copy — so a parked tile keeps every outcome this dialog
 * offers a waiting one, and what it gains is a note saying what to look for and a way back. It is
 * the one action here that **asks a question first**, and the reason is that its note is the
 * ordinary case rather than the rare one: the field opens in the footer where the button was, under
 * the cursor that just pressed it. Enter sets the tile aside, Escape abandons the question and not
 * the tile, and an empty field is a complete answer.
 *
 * A parked tile also carries a **shortlist** (#607) — what the piece could be — added from the very
 * picker the identification uses, offered on the way back as one-press choices, and never standing
 * in front of that picker: a narrowing can be wrong, so *Identify as a new copy* stays exactly where
 * it is for every tile. See {@link CandidateShortlist}, and `tile-candidates.ts` for the one case in
 * which a shortlist is the wrong answer altogether.
 *
 * **The back can also be taken off here** (#648), which is the one repair this surface owes the
 * pairing: a back on the wrong stamp is seen at this size and nowhere else, and until this existed
 * the only way to undo one was deleting the whole batch. *Unpair back* returns it to the batch's
 * unpaired backs, where the same drag that mis-placed it places it again — it is not a fourth
 * outcome, so it sits at the end of the row rather than among the three ends.
 *
 * **A consumed tile can be identified again from here**, which is the one thing #584 left out.
 * Settling a tile here rather than navigating to its copy was right, but it left the *wrong* answer
 * with nowhere to go: the mis-identification is discovered on this card — the piece two squares over
 * settles the shade, the gauge says 14 rather than 14½ — and acting on it meant leaving the pass,
 * finding that one copy among a parcel's hundreds in the copies list, and editing it there. On a
 * card of forty that costs as much as the mistake did.
 *
 * So *Identify again* hands upward exactly as *Identify as a new copy* does, and the order panel
 * runs **the whole chain** over it — picker, the issue and stamp dialogs it can open, then the
 * condition step, with the piece on screen throughout (#592). Not a stamp-only re-point, which was
 * the tempting shortcut and the wrong one: being wrong about which stamp this is usually means being
 * wrong about what was read *off* it, so a correction that could not touch the condition would send
 * the collector to the copies list for the other half of the same mistake — the trip this exists to
 * remove. What the chain does differently is only its ending: `reidentifyTileCopy` re-answers the
 * copy that exists instead of creating one, so the number, the lot and the images stay put and a
 * changed stamp lands in the copy's refinement history as it does from anywhere else.
 *
 * **Every state opens this dialog, and none of them navigates on the click itself** (#584). A
 * consumed tile used to be an `<a>` straight to its copy, which left the tile itself impossible to
 * inspect — which batch, which position, what it became — and threw the collector out of the
 * purchase mid-pass, when a card of forty is being worked in one sitting and getting back is most
 * expensive. So it settles here like a discard does, showing the copy it became, and *Open copy* is
 * a deliberate action in the footer: leaving is a choice, never a side effect of looking at a tile.
 */

/** A stamp this dialog hands upward to be identified as, without the picker having been opened for
 * it — a candidate pressed, or the parent offered in its place (#607). The label is what the chain
 * downstream would otherwise have taken from `PickedStamp`, to name the pick in the condition step.
 * The short form went with #595's button (#757): the history draws its own rows, off the copies. */
export interface TileStampPick {
  stampId: string;
  label: string;
  /** The stamp's numbers as chips (#1525), for the condition step's box — present where the row
   * pressed had the stamp's own numbers to hand, absent where the label is all there is. */
  chips?: CatalogChipLabel[];
  name?: string | null;
}

/** A tile as the identification chain carries it (#592) — built here and by the card's AI sets band
 * (#3412), so a set opened from the band is the same piece the dialog would have handed on. */
export function identifiedPieceOf(t: SelectedTile): IdentifiedPiece {
  return {
    tileId: t.tile.id,
    sides: t.sides,
    side: t.side,
    position: t.tile.position,
    card: t.card ?? null,
    // The mark seeds the identification (#1550) only while the tile is still to be identified —
    // identifying a consumed one again opens on what its copy is.
    mark: isSelectableTile(t.tile) ? t.tile.mark : null,
    // What the AI read on it (#3411) — a checklist run starts each tile on its first row.
    ai: isSelectableTile(t.tile) ? runTileAiPicks(t.tile.candidates) : null,
    // What the AI saw (#3426), for the condition step's red line.
    conditionCheck: isSelectableTile(t.tile) ? (t.tile.conditionCheck ?? null) : null,
    // What was read of its perforation (#3805), for the run's row (#3806).
    perforation: isSelectableTile(t.tile) ? (t.tile.perforation ?? null) : null,
  };
}

/**
 * A tile this dialog is about, with **the sides already worked out** (#592).
 *
 * `tileSideViews` is answered in `purchase-scans-card.tsx`, where the batch a tile came from — and
 * therefore whether its scan has been swept (#578) — is in hand. That matters more for a selection
 * than for one tile: a run can cross two cards of a parcel, so the sides cannot be derived here from
 * one pair of sheets at all.
 */
export interface SelectedTile {
  tile: ScanTileData;
  sides: TileSideView[];
  /** The side the strip shows it on (#2350) — the viewer opens on it. */
  side?: TileSideView["side"];
  /** The card it is on — its batch number (#3418). */
  card?: number;
}

interface Props {
  collectionId: string;
  /** The area tree the stamp picker needs (#607) — the shortlist is built from the **same** picker
   * the identification uses, opened over this dialog rather than in place of it, so a candidate and
   * an identification are one act of choosing a stamp and not two vocabularies. */
  areas: CollectionAreaData[];
  /** What this collection scans at (#598) — the scale the viewer's ruler and perforation gauge
   * convert with, prefilled into the measuring bar and correctable there for this sitting. */
  scanning: ScanningSetup;
  /** The intake document the card belongs to — the scope of the assign list, which narrows to the
   * parcel's copies. */
  purchaseId: string;
  /** The tiles this dialog is about: one opened from the strip, or the run ticked on it **in the
   * order it was ticked** (#2526) — the order the pieces are shown, stepped through and created in. Never empty. A run holds only tiles that are still to be identified, since those are the
   * only ones that get a tick box (`scan-tile-selection.ts`). */
  tiles: SelectedTile[];
  /** Whether **any** lot of this order is still open (#586). A closed lot takes no new copies (its
   * pool has been split across the copies it had), but a photograph is not money — assigning and
   * discarding stay. Which lot the new copy goes onto is asked at the condition step, so all this
   * decides is whether creating one is possible at all. */
  canIdentify: boolean;
  /** The collection's AI suggestion settings (#3181), or null when it never set them up: whether
   * the shortlist offers *✦ Suggest*, says it is reading, or says why it cannot. */
  ai: TileAiSettings | null;
  /** Whether this order was settled from a won auction sale. Used **only to word** the assign
   * list's explanation — that those copies are the lines that were described in order to bid.
   * It decides nothing, which was always its real job. */
  fromAuction: boolean;
  /** Where the copy a consumed tile became lives (#584). Null for every other state, and for a
   * consumed tile whose copy has since been deleted — there is nothing to open. */
  copyHref: string | null;
  /**
   * *Identify as a new copy*, carrying **the sides this dialog is already showing** (#592). The
   * chain that follows — picker, sometimes a create-issue and a create-stamp dialog, then the
   * condition step — keeps the piece on screen throughout, and `tileSideViews` has already answered
   * which sides there are and which still have a retained card behind them. Handing that answer on
   * rather than a tile id keeps it computed once, where the batch's sheets are in hand.
   */
  onIdentifyNew: (pieces: IdentifiedPiece[]) => void;
  /**
   * *Identify as a piece* (#2401) — the same handover, for a cover or a fragment: the picker ticks
   * every stamp on it and the condition step opens as a piece's. One tile only, a piece being one
   * piece of paper; with several ticked the button is there, disabled, saying why.
   */
  onIdentifyAsPiece: (pieces: IdentifiedPiece[]) => void;
  /**
   * *As the stamps of a checklist* (#1220, #1225) — a ticked run handed on to be given one checklist's stamps in
   * turn, rather than one stamp for all of it (#596). Offered only for a run: one tile is one stamp,
   * which is the picker's own question.
   */
  onIdentifyIssueRun: (
    pieces: IdentifiedPiece[],
    /** `openedFromAi`: the AI's *Identify as the set…* (#3420), so the run starts placed (#3433). */
    on?: { checklistId: string; issue: IssueListItem; openedFromAi?: true },
  ) => void;
  /**
   * The screen's last identifications, newest first (#757) — drawn beside the piece, each with its
   * picture, and each a press away from identifying this tile the same way.
   *
   * It **replaces** #595's *Same as the last*, which is why nothing in the footer repeats anything
   * any more: one identification deep is short by a few exactly when a run of duplicates resumes
   * after another stamp, and the same action in a footer button and a list would have been two
   * things to keep in step. The first row is that button, with the piece drawn instead of described.
   *
   * Repeating **skips the picker and stops at the condition step's ordinary confirm**, which is the
   * whole of the saving: the stamp is the one answer the intake step does not remember, everything
   * around it comes back on its own, and a consumed tile has no undo short of deleting the copy.
   */
  history: IdentifyHistoryEntry[];
  /** Identify this tile the way a history row was identified — the same handover `onIdentifyNew`
   * makes, with the picker's answer and the whole of the condition step already given. The answers
   * arrive complete from the panel, which is where the catalogue prefixes are resolved and so the
   * only place the stamp's label can be worded the way the picker words it. */
  onRepeat: (answers: IdentifyHistoryAnswers, pieces: IdentifiedPiece[]) => void;
  /**
   * *Identify as this stamp* with the picker skipped (#607) — a candidate off the shortlist, or the
   * parent offered in place of a shortlist that is all variants of one node.
   *
   * The same handover `onIdentifyNew` makes, with the picker's answer already given: picking a
   * candidate identifies the tile **exactly as picking that stamp from the picker would**, stopping
   * at the condition step's ordinary confirm like every other route into it. Nothing here creates a
   * copy in one press — a consumed tile has no undo short of deleting the copy.
   */
  onIdentifyAs: (pick: TileStampPick, pieces: IdentifiedPiece[]) => void;
  /**
   * *Identify again* — the same handover `onIdentifyNew` makes, for a tile that has **already**
   * become a copy.
   *
   * One piece, never a run: a settled tile takes no tick box, so a correction is always about the
   * single tile this dialog is showing. It carries the copy as well as the piece, because the chain
   * it opens has to start from **what the copy is now** — the condition step prefills from it, and a
   * correction that opened on the collection's remembered defaults would quietly re-answer every
   * field that was never wrong.
   */
  onReidentify: (piece: IdentifiedPiece, copy: NonNullable<ScanTileData["item"]>) => void;
  /**
   * An outcome was written. `touchedCopy` says whether a **copy** changed, which decides what has to
   * be re-read: assigning gives a copy the tile's photos, so the copies list is stale; discarding
   * touches no copy at all, so invalidating them would be re-fetching a lot's whole copy list to
   * learn that nothing about it moved.
   */
  onDone: (touchedCopy: boolean) => void;
  /**
   * A write landed and the dialog **stays open** (#597) — editing the note on a tile that is already
   * parked.
   *
   * That note is not an outcome: the tile is still to be identified and this dialog is still where
   * it would be, so closing on a saved sentence would put the collector back where they started for
   * nothing. Parking itself does close, its question having been answered at the button.
   */
  onChanged: (touchedCopy: boolean) => void;
  /** Untick one of a run's tiles (#3806), for one whose perforation says it is another stamp: it stays
   * on the card, and the dialog stays on the rest. */
  onUntick: (tileId: string) => void;
  onClose: () => void;
}

/** The outcome the dialog is *showing*. Discard is not one of them — it is a button that acts. */
type Mode = "identify" | "assign";

/**
 * How long the candidate list stays fresh, so tile after tile opens from cache instead of pausing
 * on a refetch the latch below would wait for.
 *
 * Short on purpose. Every write **on this screen** invalidates the namespace and so beats this
 * outright (`isInvalidated` short-circuits ahead of `staleTime`) — intake, attach, assign, removing
 * a copy. What does not reach it is a photo added to one of these copies from the *Copies* screen,
 * since nothing there invalidates `lot-copies`. Half a minute keeps a card's tiles instant while
 * bounding that window to something shorter than walking between two screens; the cost of being
 * wrong is one candidate offered that the write then refuses by name, or one missing that a reopen
 * brings back.
 */
const ASSIGN_LIST_STALE_MS = 30 * 1000;

/**
 * The copies a tile could be assigned to: the **order's**, holding **none of the roles this tile
 * carries**.
 *
 * Derived from the tile rather than restated, and it is the same question `assignTileToCopy` asks
 * before it refuses (`tile-photo-roles.ts` owns the comparison). A list that offers what the write
 * refuses is the defect: asking the weaker *"has any free slot"* offered a front-only tile copies
 * that merely lacked a back, and picking one failed.
 *
 * Not `no-photos` either, which is a different and wrong set — a copy with a back and no front can
 * take a front-only tile, and `no-photos` would hide it.
 *
 * The params object is what the query is keyed by, so tiles needing the same slots — a whole card of
 * front-only tiles, the ordinary case — share one fetch, and a tile needing different slots gets its
 * own list rather than a wrongly cached one.
 */
function assignParams(tile: ScanTileData | null): LotCopiesParams {
  return {
    sort: "catalog",
    sortDir: "asc",
    // A run has no answer to this — one copy takes one tile — so the query is disabled and the slots
    // are a stable placeholder rather than a key that would vary per selection.
    freePhotoSlots: tile ? tilePhotoRoles(tile) : ["front"],
  };
}

export function TileIdentifyDialog({
  collectionId,
  areas,
  scanning,
  purchaseId,
  tiles,
  canIdentify,
  ai,
  fromAuction,
  copyHref,
  onIdentifyNew,
  onIdentifyIssueRun,
  onIdentifyAsPiece,
  history,
  onRepeat,
  onIdentifyAs,
  onReidentify,
  onDone,
  onChanged,
  onUntick,
  onClose,
}: Props) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // The catalogue prefixes, for the one place on this dialog that names a stamp without a query of
  // its own to draw it from: a consumed tile's identity (#584). The shortlist and the history panel
  // resolve their own through the same shared, cached query.
  const vendorMaps = useAreaVendorMaps(areas, collectionId);

  /** The one tile this dialog is about, or null when it is about a run. Everything that is genuinely
   * about a single piece — the assign list, the settled panels, the note editor — reads this and is
   * simply absent for a selection, rather than being generalised into something that would have to
   * pick one piece to stand for the rest. */
  const tile = tiles.length === 1 ? tiles[0].tile : null;
  const ids = tiles.map((t) => t.tile.id);
  const count = tiles.length;
  /** What the identification chain carries (#592/#596): the pieces themselves, so every dialog after
   * this one shows the very pictures the outcome was chosen from. */
  const pieces: IdentifiedPiece[] = tiles.map(identifiedPieceOf);

  /** What these pieces could be (#607) — one shortlist over the run, as a **union** with how many
   * tiles carry each possibility. The tiles arrive with lists of their own (one narrowed yesterday,
   * another parked with nothing listed), and an intersection would drop exactly the narrowing the
   * collector came back to read. `tile-candidates.ts` owns the merge. */
  const merged = mergeTileCandidates(tiles.map((t) => t.tile));
  /** What the AI has to say beside the shortlist (#3181) — reading, read, or why not. */
  const aiState = aiShortlistState({ settings: ai, tiles: tiles.map((t) => t.tile) });
  /** A tile still waiting in the card's AI queue was opened: it is read next, ahead of the card. */
  const bumpTileId = tile && tile.aiSuggestion?.status === "queued" ? tile.id : null;
  useEffect(() => {
    if (bumpTileId) void bumpTileSuggestionAction(collectionId, bumpTileId);
  }, [collectionId, bumpTileId]);
  /** Whether anything is drawn beside the outcomes at all — a swept batch's back-only tile can have
   * no picture left, and the column then takes the whole dialog rather than sitting beside a gap. */
  const hasPictures = pieces.some((p) => p.sides.length > 0);

  /** Reached an end. A **parked** tile (#597) has not: it is a waiting tile whose answer is not at
   * this desk, so this dialog stays the working surface it is for a waiting one — identify, assign,
   * discard — with the note and the way back added. Only a single tile can be settled at all: the
   * strip gives a tick box to the two outstanding states alone. */
  const settled = tile != null && (tile.state === "consumed" || tile.state === "discarded");
  /** The copy a consumed tile became, when there still is one — what a correction re-points, and the
   * only thing that decides whether correcting is offered at all. Null on a tile whose copy was
   * deleted afterwards: there is nothing to re-identify, which is what that panel already says. */
  const consumedItem = tile?.state === "consumed" ? tile.item : null;
  /** Every piece in hand is parked, which is what decides between *set aside* and *put back*. A
   * **mixed** run is not put back on one press — some of it was never set aside — so it keeps
   * offering the park, which is the move that makes the run uniform. */
  const parked = tiles.every((t) => t.tile.state === "parked");

  /** Whether *Set aside to check* has been pressed and is asking what to check (#597) — the note
   * being the ordinary case, not the exception, so it is asked for at the button rather than left
   * to be found afterwards on a surface the collector would have to cross the screen to reach. */
  const [parking, setParking] = useState(false);
  const [parkNote, setParkNote] = useState("");

  /** Whether the picker is open **over** this dialog to add a candidate (#607). The same
   * `StampPickerBrowser` the identification opens one screen on, stacked rather than navigated to:
   * the tile, its note and the rest of the shortlist are what the collector is choosing against, and
   * a shortlist built on a screen that had put the piece away would be built from memory. */
  const [addingCandidate, setAddingCandidate] = useState(false);

  /** The comparison with a reference, when one is open (#1004/#1005) — from a shortlisted stamp, with
   * every shortlisted stamp's references on offer, or from a row of the picker over this dialog, with
   * that stamp's. Nothing is written from it; closing it is back where it was opened. */
  const [comparing, setComparing] = useState<{
    subjects: ReferenceSubject[];
    initialStampId: string;
  } | null>(null);

  /**
   * The gauge the viewer is reading right now (#740), or null when it is reading nothing.
   *
   * Held here rather than in the shortlist because the two halves of the comparison sit on opposite
   * sides of this dialog — the picture on the left measures, the candidate list on the right is what
   * a measurement narrows — and this is the one component that holds both. It is **state and not a
   * ref**: the marks moving has to redraw the marks on the rows.
   *
   * Nothing is written and nothing is chosen from it. The collector's own press on a candidate stays
   * the only write, exactly as #614's counted teeth stay a hand-editable number.
   */
  const [gauge, setGauge] = useState<number | null>(null);
  const onGauge = useCallback((next: number | null) => setGauge(next), []);
  /** *Measure by hand* (#3806): asks the viewer for its Perforation tool. */
  const [perforationAsk, setPerforationAsk] = useState(0);

  /**
   * Whether *Discard* has been pressed on a **run** and is asking to be confirmed.
   *
   * One tile keeps its single press, which #567 made cheap on purpose: on a parcel of junk it is the
   * frequent answer and it is reversible one click later. A run is the same act at a scale where the
   * way back is not: putting fifteen pieces back is fifteen presses on fifteen squares, because a
   * discarded tile takes no tick box. So the count is confirmed once, and the sentence says the
   * pictures are kept — which is the part that makes a mis-press survivable.
   */
  const [discarding, setDiscarding] = useState(false);

  // Lifted out of the assign list, because *whether the list holds anything* is what chooses the
  // opening mode. TanStack hashes the key structurally, so rebuilding the params per render is
  // free: two tiles needing the same slots hash to the same key and share one fetch.
  //
  // The `staleTime` is what keeps that true now the latch below waits for a fetch to finish: at the
  // screen's default of 0 the cached answer is stale the instant it arrives, so every tile of a card
  // would re-ask and wait on it.
  //
  // **A run does not ask it at all.** Front and back are singleton slots per copy, so a copy takes
  // one tile and "assign these fifteen" names no move; the query is disabled and the mode is
  // identify without waiting for anything.
  const roles = tile ? tilePhotoRoles(tile) : [];
  const copies = usePurchaseCopiesInfinite(
    collectionId,
    purchaseId,
    assignParams(tile),
    !settled && tile != null,
    ASSIGN_LIST_STALE_MS
  );
  const candidates = copies.data?.pages.flatMap((p) => p.items) ?? [];

  // Latched, never re-derived: the query could refetch and answer differently, and a dialog that
  // changed mode under the collector's hand mid-tile is exactly what waiting for the first answer
  // exists to avoid. A query error latches as "nothing to assign to", which is the safe reading.
  //
  // **`isFetching`, not just `isPending`.** A closed dialog leaves an *inactive* query, and
  // invalidating one only marks it stale — nothing refetches until an observer mounts again. So
  // reopening the dialog after copies were added elsewhere ("Add stamps") hands this render the old
  // answer with `isPending` already false, and latching there pinned the mode to the state of the
  // lot before those copies existed: the list stayed empty until a full page reload. Waiting for the
  // refetch that the mount itself kicks off is what makes the answer current.
  //
  // Race-free rather than hopefully-ordered: the observer computes its optimistic result with
  // `fetchState` applied whenever it will fetch on mount, so `isFetching` is already true on the
  // first render after an invalidation — never briefly false with stale data in hand.
  const [mode, setMode] = useState<Mode | null>(null);
  if (mode === null && (tile == null || (!copies.isPending && !copies.isFetching))) {
    setMode(tile != null && candidates.length > 0 ? "assign" : "identify");
  }

  /** `touchedCopy` rides with each call rather than being inferred afterwards: the action itself is
   *  the only thing that knows whether a copy changed hands. `keepOpen` is the parking path (#597),
   *  where the write is not the end of what the collector is doing with this tile. */
  const run = (
    fn: () => Promise<{ status: string; message?: string }>,
    touchedCopy: boolean,
    keepOpen = false
  ) => {
    setError(null);
    startTransition(async () => {
      const result = await fn();
      if (result.status === "error") setError(result.message ?? "That did not work.");
      else if (keepOpen) onChanged(touchedCopy);
      else onDone(touchedCopy);
    });
  };

  /** Correct what was read of a tile's perforation, or go back to the reading (#3806). The dialog stays:
   * the piece is still to be identified, now with that value. */
  const correctPerforation = (tileId: string, text: string | null) =>
    run(() => setTilePerforationAction(collectionId, tileId, text), false, true);

  const discard = (
    <DialogSecondaryButton
      // A discard changes the tiles and nothing else — their images stay where they are. One tile
      // acts on the press; a run asks once, for the reason `discarding` states.
      onClick={() => (count === 1 ? run(() => discardTilesAction(collectionId, ids, ""), false) : setDiscarding(true))}
      disabled={pending}
    >
      <Icon name="delete" size="sm" />{" "}
      {pending ? "Working…" : count === 1 ? "Discard" : `Discard ${count} pieces`}
    </DialogSecondaryButton>
  );

  /** The one question a bulk discard stops to ask. It replaces the other actions for the reason the
   *  park prompt does: a confirmation standing beside the outcomes it is confirming is a row of
   *  buttons where one is expected. */
  const discardPrompt = (
    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
      <span style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
        Discard all {count} pieces? They keep their pictures and stay on the card as the record of
        what the parcel held — but putting them back is one press each.
      </span>
      <DialogSecondaryButton
        onClick={() => run(() => discardTilesAction(collectionId, ids, ""), false)}
        disabled={pending}
      >
        <Icon name="delete" size="sm" /> {pending ? "Working…" : `Discard ${count} pieces`}
      </DialogSecondaryButton>
      <DialogSecondaryButton onClick={() => setDiscarding(false)} disabled={pending}>
        Cancel
      </DialogSecondaryButton>
    </div>
  );

  /**
   * *Set aside to check* (#597) — the piece whose variant a picture cannot settle.
   *
   * Beside *Discard*, and it is the one outcome here that is **two presses rather than one**,
   * because a parked piece nearly always comes with a doubt to name: *watermark?*, *dark or light
   * blue?*, *check perf against Mi 200*. That sentence is the whole value of the state — it is what
   * the collector reads when they come back with the lamp instead of deriving the doubt again from
   * the picture that could not settle it — so the field opens **where the button was**, under the
   * cursor that just pressed it, and not somewhere else on a screen this wide.
   *
   * A discard is the opposite bargain and keeps its one press: it is the frequent answer on a parcel
   * of junk and its note is the rare one, so it acts and the note is written afterwards. Here the
   * note is the ordinary case, so it is asked for — but never *required*: Enter on an empty field
   * parks the tile, because *something is off here* is a complete thought.
   *
   * The prompt **replaces the other actions** while it is open rather than sitting among them. It is
   * a question with two answers, and leaving *Discard* next to a focused field would put the one
   * irreversible-ish outcome one stray click from a piece being set aside.
   */
  const park = !parked ? (
    <DialogSecondaryButton onClick={() => setParking(true)} disabled={pending}>
      <Icon name="pause" size="sm" />{" "}
      {count === 1 ? "Set aside to check" : `Set aside ${count} pieces to check`}
    </DialogSecondaryButton>
  ) : null;

  // One note for the whole run, written onto each of its tiles: thirty pieces of one definitive in
  // two shades pose *one* question, and *dark or light blue?* is as true of the thirtieth as of the
  // first. It is written to every tile rather than held anywhere shared because it is read months
  // later off whichever square the collector opens.
  const commitPark = () => run(() => parkTilesAction(collectionId, ids, parkNote), false);

  /** The parent the shortlist has turned out to be variants of, if it has (#607). Read here as well
   * as inside the shortlist because **this is the moment the issue asked for**: a collector reaching
   * for *park* with two watermark variants listed does not need to park at all, and the sentence is
   * worth more before the piece goes into the tray than after. */
  const parkShortcut = sharedVariantParent(merged.map((m) => m.candidate));

  const parkPrompt = (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", width: "100%" }}>
      {parkShortcut && (
        <ParentInsteadNotice
          parent={parkShortcut}
          disabled={pending || !canIdentify}
          onIdentifyAs={(pick) => onIdentifyAs(pick, pieces)}
        />
      )}
      <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
      <label style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
        {/* One question for the run, since that is what a run of one definitive poses — and the
            count says how many pieces the sentence is about to be written on. */}
        {count === 1 ? "What to check?" : `What to check on all ${count}?`}
        <TextInput
          autoFocus
          value={parkNote}
          onChange={(e) => setParkNote(e.target.value)}
          disabled={pending}
          placeholder="watermark? · dark or light blue? · perf vs Mi 200"
          // Enter sets it aside and Escape abandons the whole thing: the collector's hands are on
          // the keyboard the moment this opens, and a note this short should never need the mouse
          // to be picked up again.
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitPark();
            } else if (e.key === "Escape") {
              // Reaches here because the dialog steps out of the escape layer while this is open
              // (see `dismissable` below) — otherwise the shared document-level listener would have
              // closed the whole dialog before this ran.
              e.preventDefault();
              setParking(false);
              setParkNote("");
            }
          }}
          style={{
            marginLeft: "0.5rem",
            width: "22rem",
            padding: "0.3125rem 0.5rem",
            borderRadius: "0.375rem",
            border: "1px solid var(--color-border-strong)",
            background: "var(--color-bg-page)",
            color: "var(--color-text-primary)",
            font: "inherit",
            fontSize: "0.8125rem",
          }}
        />
      </label>
      <DialogSecondaryButton onClick={commitPark} disabled={pending}>
        <Icon name="pause" size="sm" />{" "}
        {pending ? "Working…" : count === 1 ? "Set aside" : `Set aside ${count} pieces`}
      </DialogSecondaryButton>
      <DialogSecondaryButton
        onClick={() => {
          setParking(false);
          setParkNote("");
        }}
        disabled={pending}
      >
        Cancel
      </DialogSecondaryButton>
      </div>
    </div>
  );

  /** The way back out of both waiting-room states — a mis-clicked discard, or a parked piece whose
   * answer is now known. On a parked tile it is the *ordinary* end of the wait rather than an undo,
   * which is why it says what it says rather than *Un-park*. */
  const putBack = (
    <DialogSecondaryButton
      onClick={() => run(() => returnTilesToQueueAction(collectionId, ids), false)}
      disabled={pending}
    >
      <Icon name="restore" size="sm" />{" "}
      {count === 1 ? "Put back in the queue" : `Put ${count} pieces back in the queue`}
    </DialogSecondaryButton>
  );

  /**
   * *Unpair back* (#648) — take the back off this tile and stand it back up among the batch's
   * unpaired backs, where the drag that placed it wrongly places it again.
   *
   * **Here because here is where the mis-pairing is seen.** The strip shows a 5.5 rem square; a back
   * on the wrong stamp is noticed when the piece is on screen at the size this dialog gives it, with
   * its front and its back one flip apart. Before this, that observation had nowhere to go — the
   * only undo was deleting the batch, taking every identified tile beside it.
   *
   * **Last in the row and not among the three ends**, because it is not one: identify, discard and
   * set aside are what becomes of the piece, and this is a repair of the cut that leaves the tile
   * exactly where it was, still waiting to be identified. Which is also why it needs no
   * confirmation — the back is one drag from being back, and it is what the strip is showing.
   *
   * Only on a tile that has a back of **its own**: a consumed tile's pictures went with the copy,
   * and a settled tile takes no action from this footer anyway.
   */
  const unpairBack =
    tile && tile.backPhotoId != null && !settled ? (
      <DialogSecondaryButton
        // `keepOpen`: the collector is not done with this tile — the back came off so that the
        // right one can go on, and the piece is still to be identified. The strip behind refreshes
        // and the picture here loses its back side, both from the same re-read.
        onClick={() => run(() => unpairTileBackAction(collectionId, tile.id), false, true)}
        disabled={pending}
      >
        <Icon name="unlink" size="sm" /> Unpair back
      </DialogSecondaryButton>
    ) : null;

  return (
    <>
    <DialogShell
      // One piece is named by where it lies on the card, which is how it is found in the tray; a run
      // is named by its size, there being no one position to name it after.
      title={tile ? `Tile ${tile.position + 1}` : `${count} tiles selected`}
      onClose={onClose}
      // All the room the window has, up to the shell's margin, in both directions (#1598) — the
      // Measure and mark window's size (#1388), and for its reason: the perforation, the watermark
      // and the size are read off the piece, and only as well as the piece is large. The outcome
      // column keeps its own width, so everything gained is the viewer's and *Fit* fills it; as a
      // size of the window it follows the window when that is resized, and on a small one the
      // viewer gives way first and the form keeps its column.
      maxWidth={DIALOG_MAX_WIDTH}
      height={DIALOG_MAX_HEIGHT}
      // While the *what to check* field is open, Escape belongs to **it** (#597): abandoning the
      // note is not abandoning the tile, and a collector three words into a doubt who presses
      // Escape means "not like that", not "close everything". The shared layer stack listens on the
      // document in the capture phase, so a handler on the input cannot stop it — stepping this
      // dialog out of the stack is the documented way to hand the key over. It also stops a stray
      // backdrop click from taking the sentence with it.
      // …and while the picker is stacked over this dialog (#607), for the reason `StampSelect` hands
      // the key over the same way: one Escape must close the picker and leave the tile where it is.
      // The bulk-discard confirmation deliberately does **not** take the key: it holds nothing the
      // collector typed, so Escape closing the whole dialog abandons it at no cost — where the note
      // field is three words someone meant.
      dismissable={!parking && !addingCandidate}
    >
      {/* The picture takes the room and the outcome sits beside it in a column of its own, which
          scrolls on its own so a lot's whole copy list can never push the tile off screen. */}
      <div
        style={{
          display: "flex",
          flex: 1,
          minHeight: 0,
          // 1.5 rem, the gap `DialogShell` leaves between an aside and the form on *Set condition*
          // (#3195), so the column's content lines up with that step's form.
          gap: "1.5rem",
          padding: "1.25rem 1.5rem",
        }}
      >
        {/* One piece is #585's viewer, exactly as before; a run is the grid of them with a loupe
            one click away and ‹ / › between neighbours (#596's aside, which is already the shape
            this needs — it is drawn beside the condition step for the same selection). Answering
            *show the first one* would be one photograph standing in for fifteen pieces of paper. */}
        <IdentifiedPieceAside
          collectionId={collectionId}
          pieces={pieces}
          scanning={scanning}
          onGauge={onGauge}
          perforationAsk={perforationAsk}
          // Standing a sideways piece the right way up (#1006) — here, where the tile is still being
          // worked, and on no step after it. Not on a consumed tile: its pictures went to the copy
          // it became. The dialog stays open, since turning a piece is how looking at it starts.
          onTurn={
            tile?.state === "consumed"
              ? undefined
              : (tileId, side, turn) =>
                  run(() => settledPictureJob(collectionId, turnTileSideAction(collectionId, tileId, side, turn)), false, true)
          }
          turning={pending}
        />

        <div
          style={{
            // As wide as the form beside the piece on *Set condition*, the next step (#3195): the
            // shared column less this row's gap and right padding, so the picture keeps its place
            // from one step to the other. It was 24 rem, then 32 (#3189) for the *It could be* rows;
            // the viewer gives up the room and keeps the same floor as on *Set condition*.
            width: hasPictures
              ? `min(calc(${IDENTIFY_SIDE_COLUMN_WIDTH} - 3rem), calc(100% - ${IDENTIFY_PIECE_MIN_WIDTH} - 1.5rem))`
              : "100%",
            flexShrink: 0,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
          }}
        >
          {/* The perforation the app read off the scan (#3806), before anything is chosen: one value
              for one tile, and one each for a run, where tiles that differ are said to. */}
          {tile && !settled && tile.perforation && (
            <TilePerforationPanel
              key={tile.id}
              perforation={tile.perforation}
              gauge={gauge}
              disabled={pending}
              // Only where the viewer can measure: a side with no box has no scale.
              onMeasure={
                pieces[0].sides.some((s) => s.box) ? () => setPerforationAsk((n) => n + 1) : undefined
              }
              onCorrect={(text) => correctPerforation(tile.id, text)}
            />
          )}
          {count > 1 && (
            <TilesPerforationPanel
              tiles={tiles.map(({ tile: t }) => ({
                id: t.id,
                front: t.frontPhotoId
                  ? {
                      src: photoFullUrl(collectionId, t.frontPhotoId),
                      thumbSrc: photoThumbUrl(collectionId, t.frontPhotoId),
                    }
                  : null,
                perforation: t.perforation ?? null,
              }))}
              disabled={pending}
              onCorrect={correctPerforation}
              onTakeOut={onUntick}
            />
          )}
          {/* **A set, said at once** (#3420): ticked tiles whose AI reads put them on different
              stamps of one issue are a set rather than one stamp, and the line opens the run on its
              checklist placed by the AI (#3411) — the picker's hint (#3413), moved up to here. */}
          {count > 1 && !settled && canIdentify && (
            <AiPickerHint
              inDialog
              collectionId={collectionId}
              pieces={pieces}
              onOpen={(checklistId, issue) =>
                onIdentifyIssueRun(pieces, { checklistId, issue, openedFromAi: true })
              }
            />
          )}
          {/* A parked tile's note sits **above** the outcomes, not instead of them (#597): it is
              what the collector wrote to themselves about this piece, so it is the first thing to
              read on coming back — and the identification it was waiting for is right underneath,
              which is the whole point of the tile staying workable while parked. */}
          {parked && tile && (
            <ParkedNote
              note={tile.note}
              disabled={pending}
              onSave={(n) => run(() => noteTileAction(collectionId, tile.id, n), false, true)}
            />
          )}
          {/* A run's notes are **read here and edited on the piece**. Each parked tile carries its
              own sentence, and one field over fifteen of them would either overwrite fourteen or
              have to invent a merge; what the return sitting needs from this surface is to see the
              doubts that were written, which is what this says. */}
          {parked && !tile && <ParkedRunNotes tiles={tiles.map((t) => t.tile)} />}
          {/* Near-identical pieces on the same card (#3273): a hint, never an action — ticking
              them together on the strip is how they are identified in one go. */}
          {tile && !settled && tile.looksLike && tile.looksLike.length > 0 && (
            <p
              style={{
                margin: "0 0 0.875rem",
                fontSize: "0.8125rem",
                color: "var(--color-text-secondary)",
              }}
            >
              <strong>≈ {lookalikeText(tile.looksLike)}</strong> on this card. Tick them together on
              the strip to identify them in one go.
            </p>
          )}
          {/* What the piece could be (#607) — under the note, because the note says what to check and
              the shortlist says what to check it *against*. Both above the outcomes, since coming
              back to a parked tile is reading those two and then answering.
              **On every tile still to be identified, not only a parked one**: the narrowing happens
              while the piece is on screen and *before* the collector concludes it cannot be settled
              here, so a list that only appeared after parking meant setting the tile aside, closing
              the dialog and opening it again to write down what was already in mind. On a waiting
              tile with nothing listed it is one quiet line and no panel. */}
          {!settled && (
            <CandidateShortlist
              collectionId={collectionId}
              areas={areas}
              candidates={merged}
              gauge={gauge}
              perforations={tiles.map((t) => t.tile.perforation ?? null)}
              tileCount={count}
              parked={parked}
              canIdentify={canIdentify}
              disabled={pending}
              onAdd={() => setAddingCandidate(true)}
              onRemove={(stampId) =>
                run(() => removeTileCandidateAction(collectionId, ids, stampId), false, true)
              }
              aiState={aiState}
              tilesKey={ids.join(",")}
              onSuggest={(hint) => run(() => requestTileSuggestionsAction(collectionId, ids, hint), false, true)}
              onIdentifyAs={(pick) => onIdentifyAs(pick, pieces)}
              scan={panelScanOf(pieces)}
              // Only with a picture to compare: a swept back-only tile can have none left.
              onCompare={
                hasPictures
                  ? (stampId) =>
                      setComparing({
                        subjects: merged.map((m) => ({
                          stampId: m.candidate.stampId,
                          issueId: m.candidate.issueId,
                        })),
                        initialStampId: stampId,
                      })
                  : undefined
              }
            />
          )}
          {/* What has just been identified (#757) — under the shortlist, because the shortlist is
              about *this* piece and the history is about what the collector has been doing, and the
              narrower question is the one to read first. Above the outcomes for the same reason the
              shortlist is: both are one-press identifications, and the assign list below can run to
              a lot's whole copy list. */}
          {!settled && (
            <IdentifyHistory
              collectionId={collectionId}
              areas={areas}
              entries={history}
              tiles={pieces.length}
              canIdentify={canIdentify}
              disabled={pending}
              onRepeat={(answers) => onRepeat(answers, pieces)}
            />
          )}
          {settled && tile ? (
            <SettledTile
              tile={tile}
              maps={vendorMaps}
              disabled={pending}
              onSaveNote={(n) => run(() => noteTileAction(collectionId, tile.id, n), false)}
            />
          ) : mode === null ? (
            // The first tile of a card, waiting on the one lot-wide query. Deliberately not opening
            // on identify meanwhile: a mode that arrives a moment later is a dialog that moves under
            // the hand of someone already reading it.
            <Muted>Checking what this lot already holds…</Muted>
          ) : mode === "assign" ? (
            <AssignList
              collectionId={collectionId}
              maps={vendorMaps}
              copies={candidates}
              retry={copies.isError ? () => void copies.refetch() : null}
              roles={roles}
              fromAuction={fromAuction}
              disabled={pending}
              hasMore={copies.hasNextPage ?? false}
              loadingMore={copies.isFetchingNextPage}
              onLoadMore={() => void copies.fetchNextPage()}
              onPick={(itemId) => tile && run(() => assignTileAction(collectionId, tile.id, itemId), true)}
            />
          ) : (
            <IdentifyIntro canIdentify={canIdentify} count={count} />
          )}

          {error && (
            <p style={{ margin: "0.75rem 0 0", fontSize: "0.8125rem", color: "var(--color-error)" }}>
              {error}
            </p>
          )}
        </div>
      </div>

      {settled && tile ? (
        <DialogFooter>
          {/* The settled states' one way onward, each on the left where the other outcomes sit:
              a discard goes back into the queue, and a consumed tile leads to what it became
              (#584) — the click that used to happen by itself, now asked for. */}
          {tile.state === "discarded" && <div style={{ marginRight: "auto" }}>{putBack}</div>}
          {tile.state === "consumed" && (consumedItem || copyHref) && (
            <div
              style={{ marginRight: "auto", display: "flex", alignItems: "center", gap: "0.5rem" }}
            >
              {/* The identification corrected where it is found to be wrong, beside the way to the
                  copy rather than instead of it: one leaves this pass, the other is this pass. */}
              {consumedItem && (
                <DialogSecondaryButton
                  // Never gated on `canIdentify`: that flag is about a **new** copy on a closed
                  // lot, and this creates none. The pool a closed lot was split across is the same
                  // set of copies after a correction as before it.
                  onClick={() => onReidentify(pieces[0], consumedItem)}
                  disabled={pending}
                >
                  <Icon name="edit" size="sm" /> Identify again
                </DialogSecondaryButton>
              )}
              {copyHref && (
                <DialogLinkButton href={copyHref}>
                  <Icon name="open" size="sm" /> Open copy
                </DialogLinkButton>
              )}
            </div>
          )}
          <DialogSecondaryButton onClick={onClose}>Close</DialogSecondaryButton>
        </DialogFooter>
      ) : discarding ? (
        // The same treatment the park prompt gets, and for the same reason: a confirmation with the
        // other outcomes still standing beside it is a row of buttons where one answer is expected.
        <DialogFooter>{discardPrompt}</DialogFooter>
      ) : parking ? (
        // The whole footer while the question is open (#597): it is a question, and a question with
        // the other outcomes still standing beside it is a row of buttons one stray click from
        // discarding the piece that was about to be set aside.
        <DialogFooter>{parkPrompt}</DialogFooter>
      ) : mode === null ? (
        // Nothing to offer until the mode is known — offering an action that might be the wrong one
        // is what waiting is for.
        <DialogFooter>
          <DialogSecondaryButton onClick={onClose}>Cancel</DialogSecondaryButton>
        </DialogFooter>
      ) : (
        // **One footer for both modes** (#2131). Which mode the dialog opens on depends on the
        // document — a purchase of fresh pieces lands on identify, an opening balance of hand-entered
        // copies on assign — so a footer per mode moved *Identify as a new copy* from the primary on
        // the right to a grey button on the left between one document and the next, and the hand
        // went to the wrong place. Assigning is a pick from the list above and never needed the
        // primary; the footer stays put and only the *Assign…* switch drops out once it is shown.
        <DialogActions
          // The count is stated before anything is created, as every bulk action on this screen
          // does — and it says *one stamp*, which is the assertion ticking the tiles made.
          actionLabel={
            count === 1 ? "Identify as a new copy" : `Identify ${count} tiles as one stamp`
          }
          cancelLabel="Cancel"
          disabled={pending || !canIdentify}
          cancelDisabled={pending}
          onCancel={onClose}
          onAction={() => onIdentifyNew(pieces)}
          // A set rather than a run of duplicates (#1220): the tiles take one checklist's stamps
          // (#1225) in the order they were ticked. **Right beside the one-stamp primary** (#2216):
          // the two are the two answers to *what are these tiles*, and on the left it stood among
          // setting the pieces aside and throwing them away. A single tile has no run to give.
          // *Identify as a piece* (#2401) beside them for the same reason: a cover or a fragment is a
          // third answer to the same question, and it is known before the picker opens. It comes
          // **before** the checklist run (#2405), the collector's order.
          beforeAction={
            <>
              {count > 1 ? (
                <Tooltip content="A piece is one piece of paper — tick one tile to identify it as a piece">
                  <DialogSecondaryButton disabled>
                    <Icon name="piece" size="sm" /> Identify as a piece…
                  </DialogSecondaryButton>
                </Tooltip>
              ) : (
                <DialogSecondaryButton
                  onClick={() => onIdentifyAsPiece(pieces)}
                  disabled={pending || !canIdentify}
                >
                  <Icon name="piece" size="sm" /> Identify as a piece…
                </DialogSecondaryButton>
              )}
              {count > 1 ? (
                <DialogSecondaryButton
                  onClick={() => onIdentifyIssueRun(pieces)}
                  disabled={pending || !canIdentify}
                >
                  <Icon name="list" size="sm" /> As the stamps of a checklist…
                </DialogSecondaryButton>
              ) : null}
            </>
          }
          leading={
            <>
              {parked ? putBack : park}
              {discard}
              {/* Only when there is something to assign to — which is the very condition that chose
                  identify over assign, so this is one expression rather than a second rule. Without
                  it the button is always here and always opens an empty list. Gone while the list
                  is already showing: it would open what is open. */}
              {mode === "identify" && tile && candidates.length > 0 && (
                <DialogSecondaryButton onClick={() => setMode("assign")} disabled={pending}>
                  <Icon name="link" size="sm" />{" "}
                  Assign to a copy on this order
                </DialogSecondaryButton>
              )}
              {unpairBack}
            </>
          }
        />
      )}
    </DialogShell>

    {/* Adding a candidate is **the identification's own picker**, opened over this dialog (#607).
        Not a second, lighter chooser: a shortlist entry and an identification name the same kind of
        thing, and two ways of naming a stamp would drift in what they can reach — a variant deep in
        a tree, a stamp that has to be created on the spot, the copies-held badge that says the
        collector already owns one. The piece stays on screen through it (#592's slot), because the
        shortlist is being built *from* the picture. */}
    {addingCandidate && (
      <StampPickerBrowser
        collectionId={collectionId}
        areas={areas}
        aside={
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              gap: "0.625rem",
            }}
          >
            <IdentifiedPieceAside collectionId={collectionId} pieces={pieces} scanning={scanning} />
            {/* The shortlist as it stands, beside the piece — which is what lets the picker stay
                open across several picks: a stamp added is visibly added, so a second pick reads as
                *and this one* rather than as a press that may not have registered. */}
            <ShortlistSoFar candidates={merged.map((m) => m.candidate)} />
          </div>
        }
        asideWidth="26rem"
        // **What is already on the list is marked on its own row.** A picker that closes on the pick
        // never has to answer *which of these have I taken*; this one stays open, so without the mark
        // the collector is reading the tree against a list on the other side of the screen and
        // pressing a stamp twice to be sure. It names the list rather than showing a bare tick,
        // because a catalogue row already carries badges for *held* and for its goals.
        // Marked when **any** piece in hand carries it, not only when every one does: the question the
        // mark answers is *have I already picked this*, and the answer is yes. Pressing it again is
        // still meaningful on a mixed run — it writes the stamp to the pieces missing it — which is
        // why the hint says that rather than promising nothing happens.
        marked={{
          stampIds: new Set(merged.map((m) => m.candidate.stampId)),
          label: "shortlisted",
          hint:
            count === 1
              ? "Already on this piece's shortlist"
              : "Already shortlisted — pressing it again adds it to any ticked piece still missing it",
        }}
        // **It stays open.** The case this exists for is *watermark A or B*, which is two picks, and
        // a chooser that closes on the first turns listing three stamps into three trips through
        // the area tree. Nothing is lost by staying: each pick is written on its own, the shortlist
        // beside the piece says so, and closing is the ordinary Escape.
        // Written to **every** ticked tile: a shortlist built through a selection is a statement
        // about the run, which is the saving — five pieces narrowed to the same pair is one trip to
        // the colour key rather than five.
        onPick={(picked) => run(() => addTileCandidateAction(collectionId, ids, picked.stampId), false, true)}
        onCompare={
          hasPictures
            ? (stamp) => setComparing({ subjects: [stamp], initialStampId: stamp.stampId })
            : undefined
        }
        onClose={() => setAddingCandidate(false)}
      />
    )}

    {comparing && (
      <ReferenceCompareDialog
        collectionId={collectionId}
        pictures={piecePictures(pieces)}
        subjects={comparing.subjects}
        initialStampId={comparing.initialStampId}
        onClose={() => setComparing(null)}
      />
    )}

    </>
  );
}

// ── The identify outcome, as it arrives ──────────────────────────────────────────────────────

/** What the dialog says when it opens on *identify*: one line, because the images above it are the
 * thing being read and the action is in the footer. */
function IdentifyIntro({
  canIdentify,
  count,
}: {
  canIdentify: boolean;
  count: number;
}) {
  return (
    <p
      style={{
        margin: 0,
        fontSize: "0.8125rem",
        color: canIdentify ? "var(--color-text-secondary)" : "var(--color-error)",
      }}
    >
      {canIdentify
        ? count === 1
          ? "Identify the piece from the catalogue — the lot it belongs to, condition, certificate and location follow, and these images move onto the copy it creates."
          : // What the run's own answer creates, said before anything is created: one stamp, one
            // condition, one lot — and one copy per piece, each keeping its own pictures.
            `Identify these ${count} pieces as one stamp — the lot, condition, certificate and location are answered once, and each piece becomes its own copy with its own images. A set of one issue instead? Its stamps can go onto the pieces in the order you ticked them.`
        : count === 1
          ? "Every lot on this order is closed, so none of them takes a new copy. Reopen one to identify this tile, or assign the images to a copy the order already holds."
          : "Every lot on this order is closed, so none of them takes a new copy. Reopen one to identify these pieces — setting them aside and discarding them still work."}
    </p>
  );
}

// ── Assigning to a copy already on the lot ───────────────────────────────────────────────────

function AssignList({
  collectionId,
  maps,
  copies,
  retry,
  roles,
  fromAuction,
  disabled,
  hasMore,
  loadingMore,
  onLoadMore,
  onPick,
}: {
  collectionId: string;
  /** For the rows' catalogue chips — the dialog already holds them for the history panel. */
  maps: AreaVendorMaps;
  /** Already narrowed to copies holding none of `roles` — the dialog above owns the query, because
   * whether this list holds anything is what chose to show it. */
  copies: ItemListItem[];
  /** Asks for the copies again, after a read that failed. */
  retry: (() => void) | null;
  /** The slots this tile needs, for the sentence that explains who is missing and why. */
  roles: TilePhotoRole[];
  fromAuction: boolean;
  disabled: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onPick: (itemId: string) => void;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
        {fromAuction
          ? "This order was settled from an auction sale, so its copies are the lines that were described in order to bid — across every lot won. Pick the one this tile shows."
          : "Pick the copy this tile shows. Its images move onto that copy."}
      </p>
      {/* Why a copy the collector knows is on this order may not be here — and it is about *this*
          tile, not about free slots in general. Said up front, because the alternative is
          concluding the list is broken and going looking for a bug. */}
      <Muted>{listScope(roles)}</Muted>
      {retry && copies.length === 0 && (
        <LoadFailed onRetry={retry} style={{ fontSize: "0.8125rem" }}>
          The copies could not be loaded.
        </LoadFailed>
      )}
      {!retry && copies.length === 0 && (
        <Muted>No copy on this order can take it. Identify the tile as a new copy instead.</Muted>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
        {copies.map((copy) => (
          <CopyRow
            key={copy.id}
            collectionId={collectionId}
            maps={maps}
            copy={copy}
            disabled={disabled}
            onPick={() => onPick(copy.id)}
          />
        ))}
      </div>
      {hasMore && (
        <button
          type="button"
          onClick={onLoadMore}
          disabled={loadingMore}
          style={{
            alignSelf: "flex-start",
            background: "none",
            border: "none",
            padding: 0,
            fontSize: "0.8125rem",
            color: "var(--color-action-primary)",
            cursor: "pointer",
          }}
        >
          {loadingMore ? "Loading…" : "Show more copies"}
        </button>
      )}
      {/* A tile that matches none of the lines is the parcel disagreeing with its description —
          which is information, not a problem to hide, so the way out of this list says so. */}
      {fromAuction && (
        <Muted>
          None of these? Then the parcel holds something its description never listed — press{" "}
          <em>Identify as a new copy</em> below.
        </Muted>
      )}
    </div>
  );
}

/** What this tile carries, and therefore which copies cannot take it. Worded from the roles in
 * hand, so it says the same thing the filter did rather than a general claim about free slots. */
function listScope(roles: TilePhotoRole[]): string {
  if (roles.length === 2) {
    return "This tile carries a front and a back, so only copies with neither are listed — one that already has either side cannot take it.";
  }
  if (roles[0] === "back") {
    return "This tile carries a back, so only copies without one are listed — a copy that already has a back cannot take it.";
  }
  return "This tile carries a front, so only copies without one are listed — a copy that already has a front cannot take it.";
}

function CopyRow({
  collectionId,
  maps,
  copy,
  disabled,
  onPick,
}: {
  collectionId: string;
  maps: AreaVendorMaps;
  copy: ItemListItem;
  disabled: boolean;
  onPick: () => void;
}) {
  /** Every number as the prefixed chips every stamp and copy row draws (#1525, #2595) — the main
   * catalogue's first and highlighted. Bare numbers joined by dots could not say which catalogue a
   * number came from, and two copies' *28*s could not be told apart. */
  const chips = catalogChipLabels(
    copy.catalogNumbers,
    maps.vendorMapFor(copy.areaId, copy.issueId),
    copy.areaId ? (maps.primaryVendorByArea.get(copy.areaId) ?? null) : null
  );
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={disabled}
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.625rem",
        textAlign: "left",
        padding: "0.375rem 0.625rem",
        borderRadius: "0.375rem",
        border: "1px solid var(--color-border)",
        background: "var(--color-bg-elevated)",
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.6 : 1,
      }}
    >
      <span
        style={{
          fontSize: "0.75rem",
          fontVariantNumeric: "tabular-nums",
          color: "var(--color-text-muted)",
        }}
      >
        {formatItemNo(copy.itemNo)}
      </span>
      <span
        style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "0.3rem",
          fontSize: "0.8125rem",
        }}
      >
        <CatalogNumberChips chips={chips} />
        {copy.stampName ? (
          <span>{copy.stampName}</span>
        ) : (
          chips.length === 0 && <span>Unnamed stamp</span>
        )}
        {/* The condition in its dictionary colour, as on every other list (#728) — a piece has
            none (#2383). */}
        {copy.conditionAbbreviation && (
          <ConditionChip
            collectionId={collectionId}
            conditionId={copy.conditionId}
            label={copy.conditionAbbreviation}
          />
        )}
      </span>
      {/* What the copy already holds — the reason this path exists at all. From the shared helper,
          so the row and the filter above it describe slots the same way. */}
      <span style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)" }}>
        {describeFreeSlots(copy.photos)}
      </span>
    </button>
  );
}

// ── A tile parked to be checked (#597) ───────────────────────────────────────────────────────

/**
 * What the collector wrote about a parked piece, and where they change it.
 *
 * **The note is the point of the state.** *Watermark?* — *dark or light blue?* — *check perf against
 * Mi 200*: written while the doubt is fresh, read months later by someone who would otherwise have
 * to derive the doubt again from the very picture that could not settle it. So it leads this panel
 * rather than sitting under the outcomes, and it is a field rather than a line of text, because the
 * doubt narrows as it is worked on.
 *
 * **Optional, and it stays optional.** *Something is off here* is a complete thought — the same
 * call the discard note makes, and for the same reason: parking has to stay cheaper than the
 * interruption it prevents.
 */
function ParkedNote({
  note,
  disabled,
  onSave,
}: {
  note: string | null;
  disabled: boolean;
  onSave: (note: string) => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "0.5rem",
        marginBottom: "0.875rem",
        padding: "0.625rem 0.75rem",
        borderRadius: "0.375rem",
        border: "1px solid var(--color-warning-border)",
        background: "var(--color-warning-soft)",
      }}
    >
      <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
        <strong>Set aside to check.</strong> It is still to be identified — it is only out of the
        queue until you have the answer. Identify it below when you do, or put it back.
      </p>
      <TileNote
        label="What to check (optional)"
        placeholder="e.g. watermark? · dark or light blue? · check perf against Mi 200"
        note={note}
        disabled={disabled}
        onSave={onSave}
      />
    </div>
  );
}

/**
 * The doubts a **run** of parked pieces is carrying — read here, written on the piece.
 *
 * A run put back in front of the collector months later is answered by the sentences that were
 * written when it was set aside, so this panel has to show them; what it must not do is offer one
 * field over fifteen tiles, which could only overwrite fourteen sentences or invent a merge of them.
 * Editing stays where the note belongs — the tile's own dialog — and the distinct ones are listed
 * because a run parked together usually wrote the same doubt on all of them, and saying it fifteen
 * times would bury the one piece whose note differs.
 */
function ParkedRunNotes({ tiles }: { tiles: ScanTileData[] }) {
  const notes = [...new Set(tiles.map((t) => t.note?.trim()).filter(Boolean))] as string[];
  const unwritten = tiles.filter((t) => !t.note?.trim()).length;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "0.375rem",
        marginBottom: "0.875rem",
        padding: "0.625rem 0.75rem",
        borderRadius: "0.375rem",
        border: "1px solid var(--color-warning-border)",
        background: "var(--color-warning-soft)",
      }}
    >
      <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
        <strong>
          {tiles.length} pieces set aside to check.
        </strong>{" "}
        They are still to be identified. Identify them together below when you have the answer, or
        put them back.
      </p>
      {notes.length > 0 && (
        <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
          {notes.join(" · ")}
          {unwritten > 0 && (
            <span style={{ color: "var(--color-text-muted)" }}>
              {" "}
              · {unwritten} with no note
            </span>
          )}
        </p>
      )}
      <Muted>Open a piece on the strip to change what its note says.</Muted>
    </div>
  );
}

/**
 * What the piece **could be** (#607), and the one press that settles it.
 *
 * Discovering that a tile cannot be identified from its picture is not free: to know that a
 * watermark or a shade decides it, the collector has already worked out which stamps it could be.
 * #597 kept the note and threw that away, so the return sitting started from the catalogue again.
 * These are the possibilities, and pressing one identifies the tile as that stamp **exactly as
 * picking it from the picker would** — the same condition step, the same confirm, nothing created by
 * the press itself.
 *
 * **The ordinary picker is never replaced by this.** A narrowing can be wrong, and the piece under
 * the lamp may turn out to be neither of the two stamps it was shortlisted to; if the shortlist stood
 * where *Identify as a new copy* stands, the wrong case would be the expensive one. So the footer is
 * untouched and this sits above it.
 *
 * **Nothing survives the identification** — the rows are deleted when the tile becomes a copy, and
 * with the note when it is put back — so this list never has to be reconciled with what the copy
 * actually is. `scan-tiles.ts` owns that.
 */
function CandidateShortlist({
  collectionId,
  areas,
  candidates,
  gauge,
  perforations,
  tileCount,
  parked,
  canIdentify,
  disabled,
  onAdd,
  onRemove,
  aiState,
  tilesKey,
  onSuggest,
  onIdentifyAs,
  scan,
  onCompare,
}: {
  collectionId: string;
  areas: CollectionAreaData[];
  /** The shortlist over whatever this dialog is about — one tile's, or the union across a run with
   * how many of them carry each possibility (`mergeTileCandidates`). */
  candidates: MergedTileCandidate[];
  /** What the viewer's perforation gauge reads right now (#740), or null for no reading. */
  gauge: number | null;
  /** What was read of each tile's perforation (#3805), which marks the rows while nothing is gauged by
   * hand (#3806). */
  perforations: readonly (TilePerforation | null)[];
  /** How many tiles the shortlist is being read for, so a possibility written on only some of them
   * can say so. One is the ordinary case and says nothing. */
  tileCount: number;
  /** Whether the tile has been set aside. Decides only how much of this is drawn: a waiting tile
   * with nothing listed gets one line, because most tiles are identified where they stand and a
   * panel on every one of them would be a form in front of the ordinary answer. */
  parked: boolean;
  /** Whether this order can take a new copy at all — an order whose every lot is closed cannot, so
   * the one-press choices are offered disabled rather than absent: the shortlist is still what the
   * collector came back to read. */
  canIdentify: boolean;
  disabled: boolean;
  onAdd: () => void;
  onRemove: (stampId: string) => void;
  /** What the AI has to say here (#3181); `none` draws the shortlist exactly as it was. */
  aiState: AiShortlistState;
  /** Which tiles the dialog is on: the hint field (#3206) starts afresh on other tiles, so a hint
   *  typed for one piece is never left standing for the next. */
  tilesKey: string;
  /** *✦ Suggest what it could be* / *Suggest again*: read the tile (or the run) now — with the
   *  collector's hint when they gave one (#3206). */
  onSuggest: (hint?: string) => void;
  onIdentifyAs: (pick: TileStampPick) => void;
  /** The piece's picture, held beside Colnect's when a row's *Photo* spot is hovered (#3788). */
  scan: PanelScan | null;
  /** Open the reference comparison on a possibility (#1005); absent where there is no picture of the
   * piece to compare. */
  onCompare?: (stampId: string) => void;
}) {
  const parent = sharedVariantParent(candidates.map((c) => c.candidate));
  // One derivation for the whole list, not one per row: the vendor maps come off a shared query and
  // every candidate resolves through the same (area, issue) lookup the picker's rows do (#377).
  const { vendorMapFor, primaryVendorByArea } = useAreaVendorMaps(areas, collectionId);

  /**
   * The watermark the collector says they can see (#740), or `""` for *not said*.
   *
   * A watermark is a **pick, not a measurement**: #625's view makes it visible and the eye reads it,
   * so there is no figure to compare — which is why this is a control and the gauge is not. The
   * choices are **the watermarks these candidates state**, not the collection's whole dictionary:
   * picking a watermark none of them carries would narrow to nothing, and a list of forty rows to
   * choose from would be a worse question than the one already on the screen.
   *
   * A pick the candidates no longer offer — the row it belonged to was ruled out, or the dialog
   * moved to the next tile — reads as **no pick**, derived rather than cleared: the shortlist is
   * what the pick is about, and a pick outliving the candidate that offered it would mark rows on
   * evidence about a different question.
   */
  const [pickedWatermark, setPickedWatermark] = useState("");
  const watermarks: { id: string; name: string }[] = [];
  for (const { candidate } of candidates) {
    if (candidate.watermark && !watermarks.some((w) => w.id === candidate.watermark!.id)) {
      watermarks.push(candidate.watermark);
    }
  }
  const watermarkId = watermarks.some((w) => w.id === pickedWatermark) ? pickedWatermark : "";

  /** Whether a measurement could narrow anything at all — some candidate states the attribute. A
   * shortlist of stamps that state neither gets no narrowing row and no marks: there is nothing for
   * a reading to say about it, and a control that can only ever answer *no idea* is furniture. */
  const anyPerforation = candidates.some((c) => c.candidate.perforation);
  /** A gauge taken by hand wins while it is there: it was taken to settle what the scan did not. */
  const perforationOf = (printed: string | null): PerforationMatch =>
    gauge !== null ? perforationMatches(gauge, printed) : tilesPerforationMatches(perforations, printed);
  const markedByScan = gauge === null && candidates.some((c) => perforationOf(c.candidate.perforation) !== "unknown");

  const add = (
    <button
      type="button"
      onClick={onAdd}
      disabled={disabled}
      style={{
        alignSelf: "flex-start",
        background: "none",
        border: "none",
        padding: 0,
        fontSize: "0.8125rem",
        color: "var(--color-action-primary)",
        cursor: disabled ? "not-allowed" : "pointer",
      }}
    >
      <Icon name="add" size="sm" />{" "}
      {candidates.length === 0 ? "Cannot tell? List what it could be…" : "Add another it could be…"}
    </button>
  );

  // A waiting tile with nothing listed: one quiet line and no panel. This is the ordinary tile —
  // identified where it stands — and the line is here rather than only on a parked one so the
  // narrowing can be written down **while the piece is on screen**, which is when it is in mind.
  const aiRows = candidates.some((c) => c.candidate.ai);
  // The AI's part, in one place: the sentence it has for this piece, under the rows it filled.
  const aiLine = <AiShortlistLine key={tilesKey} state={aiState} disabled={disabled} onSuggest={onSuggest} />;

  if (candidates.length === 0 && !parked && aiState.kind !== "reading") {
    // Never read, or read with nothing to show: the offer or the sentence, then the quiet line.
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginBottom: "0.875rem" }}>
        {aiState.kind !== "none" && aiLine}
        {add}
      </div>
    );
  }

  return (
    <div
      style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginBottom: "0.875rem" }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: "0.5rem" }}>
        <strong style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
          {(aiRows || aiState.kind === "reading") && (
            <span style={{ color: "var(--color-tag-violet)" }} aria-hidden>
              <Icon name="aiSuggestion" size="sm" />{" "}
            </span>
          )}
          It could be
        </strong>
        <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
          {aiState.kind === "reading"
            ? // What the read is doing right now, when the worker has said (#3191).
              `— ${aiState.progress ?? "reading this tile…"}`
            : candidates.length === 0
              ? "— the narrowing you have already done, kept for the trip back"
              : "— press one to identify it as that stamp"}
        </span>
      </div>

      {/* What was read off the piece, above the rows it marks (#740). It **proposes**: a row that
          fits is marked, nothing is picked, nothing is written, and the collector's press on a
          candidate stays the only write — exactly as #614's counted teeth stay a number that can be
          typed over. Absent entirely when there is nothing to compare, which is the ordinary
          shortlist. */}
      {(anyPerforation || watermarks.length > 0) && (
        <MeasuredNarrowing
          gauge={gauge}
          marked={
            !markedByScan
              ? null
              : tileCount === 1
                ? "Marked by the perforation above."
                : "Marked where the tiles’ perforations agree."
          }
          anyPerforation={anyPerforation}
          watermarks={watermarks}
          watermarkId={watermarkId}
          onWatermark={setPickedWatermark}
        />
      )}

      {/* **A list of fixed height that scrolls inside** (#3189): about three rows, so a long
          shortlist never pushes *Just identified* and the copy list below it off the column. */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "0.5rem",
          maxHeight: "24rem",
          overflowY: "auto",
          padding: "0.5rem",
          borderRadius: "0.5rem",
          border: "1px solid var(--color-border)",
          background: "var(--color-bg-page)",
        }}
      >
        {candidates.map(({ candidate: c, onCount }) => (
        <CandidateRow
          key={c.stampId}
          collectionId={collectionId}
          candidate={c}
          perforation={perforationOf(c.perforation)}
          // A watermark is compared by identity — one dictionary row against another — so there is
          // no tolerance and no parser. A candidate stating none is `unknown` rather than ruled out:
          // an attribute nobody has filled in yet is not evidence against the stamp.
          watermark={
            !watermarkId || !c.watermark
              ? "unknown"
              : c.watermark.id === watermarkId
                ? "fits"
                : "differs"
          }
          // Said only when it is not true of the whole run: a possibility carried by three of five
          // ticked pieces is a fact about how they were narrowed, and smoothing it over would be the
          // union pretending to be an intersection. Adding or removing from here settles it.
          partial={onCount < tileCount ? `on ${onCount} of ${tileCount}` : null}
          vendorMap={vendorMapFor(c.collectionAreaId, c.issueId)}
          primaryVendorId={
            c.collectionAreaId ? primaryVendorByArea.get(c.collectionAreaId) ?? null : null
          }
          canIdentify={canIdentify}
          disabled={disabled}
          onRemove={() => onRemove(c.stampId)}
          onIdentifyAs={onIdentifyAs}
          scan={scan}
          // A stamp on no issue has no tree to read its references from.
          onCompare={onCompare && c.issueId ? () => onCompare(c.stampId) : undefined}
        />
        ))}
      </div>

      {/* Under the rows; while reading, only the hint the read was asked with, if any (#3206). */}
      {aiState.kind !== "none" && aiLine}
      {add}

      {parent && (
        <ParentInsteadNotice
          parent={parent}
          disabled={disabled || !canIdentify}
          onIdentifyAs={onIdentifyAs}
        />
      )}
    </div>
  );
}

/** The violet ✦ every AI mark carries (#3181): rows the AI filled, its line, its offer. */
function AiSpark() {
  return (
    <span style={{ color: "var(--color-tag-violet)" }} aria-hidden>
      <Icon name="aiSuggestion" size="sm" />
    </span>
  );
}

const aiLinkStyle: CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  font: "inherit",
  color: "var(--color-action-primary)",
  cursor: "pointer",
};

/** The collector's hint as the line under the rows quotes it (#3206). */
function HintQuote({ hint }: { hint: string }) {
  return <span style={{ fontStyle: "italic", color: "var(--color-text-secondary)" }}>“{hint}”</span>;
}

/**
 * What the AI says beside the shortlist (#3181), in one quiet line: who suggested the rows above
 * and what it cost, that nothing in the catalogue fits and what the piece reads as, why it is not
 * reading — or, on a tile it never read, the offer to. The rows themselves stay the collector's to
 * press; nothing here identifies anything.
 *
 * Beside every *Suggest again* (and the first offer) is *with a hint…* (#3206): a one-line field for
 * what the collector knows that the picture may not say — *only postage dues*, *1970s*. The hint goes
 * with that one read, is quoted under the rows it produced, and is offered again, filled in, only on
 * the same tile; plain *Suggest again* sends none.
 */
function AiShortlistLine({
  state,
  disabled,
  onSuggest,
}: {
  state: AiShortlistState;
  disabled: boolean;
  onSuggest: (hint?: string) => void;
}) {
  const { collectionSlug } = useParams<{ collectionSlug: string }>();
  const settingsHref = collectionSlug ? `/c/${collectionSlug}/settings?tab=ai-suggestions` : null;
  const [hinting, setHinting] = useState(false);
  const lastHint = "hint" in state && state.hint ? state.hint : "";
  const again = (
    <button type="button" onClick={() => onSuggest()} disabled={disabled} style={aiLinkStyle}>
      Suggest again
    </button>
  );
  const withHint = (
    <button type="button" onClick={() => setHinting(true)} disabled={disabled || hinting} style={aiLinkStyle}>
      with a hint…
    </button>
  );
  const hintField = hinting && (
    <AiHintField
      initial={lastHint}
      disabled={disabled}
      first={state.kind === "offer"}
      onSend={(hint) => {
        setHinting(false);
        onSuggest(hint);
      }}
      onCancel={() => setHinting(false)}
    />
  );
  const line: CSSProperties = { fontSize: "0.75rem", color: "var(--color-text-muted)" };
  const notice: CSSProperties = {
    fontSize: "0.8125rem",
    color: "var(--color-text-secondary)",
    padding: "0.5rem 0.625rem",
    borderRadius: "0.375rem",
    border: "1px solid var(--color-tag-violet-border)",
    background: "var(--color-tag-violet-soft)",
  };
  switch (state.kind) {
    case "none":
      return null;
    case "reading":
      return state.hint ? (
        <div style={line}>
          <AiSpark /> Reading with your hint <HintQuote hint={state.hint} />
        </div>
      ) : null;
    case "offer":
      return (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: "0.625rem" }}>
            <button
              type="button"
              onClick={() => onSuggest()}
              disabled={disabled}
              style={{
                ...baseBtn,
                fontSize: "0.8125rem",
                color: "var(--color-tag-violet)",
                background: "var(--color-tag-violet-soft)",
                border: "1px solid var(--color-tag-violet-border)",
                cursor: disabled ? "not-allowed" : "pointer",
              }}
            >
              <Icon name="aiSuggestion" size="sm" /> Suggest what it could be
            </button>
            <span style={{ fontSize: "0.8125rem" }}>{withHint}</span>
          </div>
          {hintField}
        </>
      );
    case "done":
      return (
        <>
          <div style={line}>
            <AiSpark /> {state.meta}
            {state.hint && (
              <>
                {" · hint "}
                <HintQuote hint={state.hint} />
              </>
            )}{" "}
            · {again} · {withHint}
          </div>
          {hintField}
        </>
      );
    case "nothing":
      return (
        <>
          <div style={notice}>
            <AiSpark /> <strong>No stamp in your catalogue fits.</strong>
            {state.readout && <> It reads: {state.readout.replace(/[.\s]+$/, "")}.</>} Add the issue to
            the catalogue, then {again} · {withHint}
            <div style={{ ...line, marginTop: "0.25rem" }}>
              {state.meta}
              {state.hint && (
                <>
                  {" · hint "}
                  <HintQuote hint={state.hint} />
                </>
              )}
            </div>
          </div>
          {hintField}
        </>
      );
    case "blocked":
      return (
        <div style={notice}>
          <AiSpark /> {state.text}
          {settingsHref && (
            <>
              {" "}
              <Link href={settingsHref} style={{ color: "var(--color-action-primary)" }}>
                {state.fix === "change" ? "Change it" : "Check it"} in Settings → AI suggestions
              </Link>
            </>
          )}
        </div>
      );
    case "failed":
      return (
        <>
          <div style={line}>
            <AiSpark /> {state.text} {again} · {withHint}
          </div>
          {hintField}
        </>
      );
  }
}

/**
 * The one-line hint field under the shortlist (#3206). Enter sends, Escape closes it — this field,
 * not the dialog: it is an escape layer of its own while it is open. Up to {@link MAX_AI_HINT_CHARS}
 * characters, any language; an empty field sends no hint at all.
 */
function AiHintField({
  initial,
  disabled,
  first,
  onSend,
  onCancel,
}: {
  initial: string;
  disabled: boolean;
  /** A tile never read: the button asks for the first read rather than another. */
  first: boolean;
  onSend: (hint: string) => void;
  onCancel: () => void;
}) {
  const [hint, setHint] = useState(initial);
  useEscapeLayer(onCancel);
  const send = () => {
    if (!disabled) onSend(hint.trim());
  };
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "0.5rem",
        padding: "0.625rem 0.75rem",
        borderRadius: "0.5rem",
        border: "1px solid var(--color-tag-violet-border)",
        background: "var(--color-tag-violet-soft)",
      }}
    >
      <label style={{ display: "flex", flexDirection: "column", gap: "0.375rem", fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-text-secondary)" }}>
        <span>
          <AiSpark /> Hint for the next read
        </span>
        <div style={{ position: "relative" }}>
          <TextInput
            autoFocus
            value={hint}
            maxLength={MAX_AI_HINT_CHARS}
            onChange={(e) => setHint(e.target.value)}
            disabled={disabled}
            placeholder="only postage dues · from the 1970s · it has a left tab"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                send();
              }
            }}
            style={{
              width: "100%",
              padding: "0.3125rem 3.75rem 0.3125rem 0.5rem",
              borderRadius: "0.375rem",
              border: "1px solid var(--color-border-strong)",
              background: "var(--color-bg-page)",
              color: "var(--color-text-primary)",
              font: "inherit",
              fontWeight: 400,
              fontSize: "0.8125rem",
            }}
          />
          <span
            aria-hidden
            style={{
              position: "absolute",
              right: "0.5rem",
              top: "50%",
              transform: "translateY(-50%)",
              fontSize: "0.6875rem",
              fontWeight: 400,
              color: "var(--color-text-muted)",
            }}
          >
            {[...hint].length} / {MAX_AI_HINT_CHARS}
          </span>
        </div>
      </label>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
        <button
          type="button"
          onClick={send}
          disabled={disabled}
          style={{
            ...baseBtn,
            fontSize: "0.8125rem",
            color: "var(--color-tag-violet)",
            background: "var(--color-tag-violet-soft)",
            border: "1px solid var(--color-tag-violet-border)",
            cursor: disabled ? "not-allowed" : "pointer",
          }}
        >
          <Icon name="aiSuggestion" size="sm" /> {first ? "Suggest with this hint" : "Suggest again with this hint"}
        </button>
        <DialogSecondaryButton onClick={onCancel} disabled={disabled}>
          Cancel
        </DialogSecondaryButton>
        <span style={{ marginLeft: "auto", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
          Sent with the picture; not kept for other tiles.
        </span>
      </div>
    </div>
  );
}

/**
 * One possibility, drawn **as the picker draws a stamp** (#607).
 *
 * A shortlist is compared against a piece under a lamp, and a bare catalogue number is not enough to
 * do that with: the thumbnail is what the piece is held against, the subtype is what separates two
 * siblings sharing a number, the catalogue price is what says whether the difference is worth the
 * trip, and the copies-held badge and goal mark say whether this one is already in the box or
 * still being looked for. Those are exactly the things the picker's row carries — so the row *is*
 * the picker's, from the same query (`useIssueMembers`, one fetch per issue and shared with the
 * picker's own cache) through the same components (`PhotoThumb`, `StampTitle`, `StampDetailLine`).
 * Restating them here in a smaller form would be a second, poorer rendering of one thing.
 *
 * It degrades rather than blocks: until the issue's members arrive — and permanently for a stamp on
 * no issue — the row is the plain label the read model always carries, and it is pressable
 * throughout. What must never happen is the row being *absent* while a fetch is in flight, since the
 * collector came back to this tile to press it.
 */
function CandidateRow({
  collectionId,
  candidate,
  partial,
  perforation,
  watermark,
  vendorMap,
  primaryVendorId,
  canIdentify,
  disabled,
  onRemove,
  onIdentifyAs,
  scan,
  onCompare,
}: {
  collectionId: string;
  candidate: TileCandidate;
  /** *on 3 of 5*, when this possibility is written on only some of the ticked pieces — null for the
   * ordinary case, which is one tile or a run that agrees. */
  partial: string | null;
  /** What the piece's measured perforation and the watermark the collector says they can see make of
   * this row (#740). `unknown` — nothing read, or nothing stated — draws nothing at all, which is
   * what keeps the shortlist of a collection that has filled none of this in exactly as it was. */
  perforation: PerforationMatch;
  watermark: PerforationMatch;
  vendorMap: VendorMap;
  primaryVendorId: string | null;
  canIdentify: boolean;
  disabled: boolean;
  onRemove: () => void;
  onIdentifyAs: (pick: TileStampPick) => void;
  scan: PanelScan | null;
  onCompare?: () => void;
}) {
  const readsColnectPhotos = useAssistantReadsColnectPhotos();
  const { data: members = [] } = useIssueMembers(
    collectionId,
    candidate.issueId ?? "",
    !!candidate.issueId
  );
  const node = members.find((m) => m.stampId === candidate.stampId) ?? null;
  const label = candidateLabel(candidate);
  /** The stamp of this issue that carries a Colnect item-ID, by its leading number: what Colnect's
   * page names only by that ID (#3812). */
  const nameOnColnect = (colnectId: string) => {
    const other = members.find((m) => m.colnectId?.trim() === colnectId);
    return other ? (catalogChipLabels(other.catalogNumbers, vendorMap, primaryVendorId)[0]?.label ?? null) : null;
  };
  /** A row the AI filled (#3181): how sure it was, as a word beside the title, and what it saw, as
   * one line under it — the row presses the same as any other. */
  const ai = candidate.ai ?? null;
  const likelihood = ai && (
    <span
      style={{
        marginLeft: "0.4rem",
        padding: "0 0.4rem",
        borderRadius: "999px",
        fontSize: "0.6875rem",
        whiteSpace: "nowrap",
        color: "var(--color-tag-violet)",
        background: "var(--color-tag-violet-soft)",
      }}
    >
      {AI_LIKELIHOOD_TEXT[ai.likelihood]}
    </span>
  );
  /** The AI's reason, **two lines and then *more*** (#3189): the sentence says why this stamp and
   * not its neighbour, so cutting it mid-word at a fixed height hid exactly the part that decides.
   * Clamped by default so three suggestions still fit the list's height; unfolded in place. */
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reasonClipped, setReasonClipped] = useState(false);
  const reasonRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    // Measured only while clamped: unfolded, the text is as tall as it is, and *less* is what is
    // offered — which needs the clamped answer to still stand.
    if (reasonOpen) return;
    const el = reasonRef.current;
    setReasonClipped(!!el && el.scrollHeight > el.clientHeight + 1);
  }, [ai?.reason, node, reasonOpen]);
  const reason = ai?.reason ? (
    <span
      ref={reasonRef}
      style={{
        marginTop: "0.3rem",
        fontSize: "0.75rem",
        lineHeight: 1.45,
        color: "var(--color-text-muted)",
        ...(reasonOpen
          ? { display: "block" }
          : {
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }),
      }}
    >
      {ai.reason}
    </span>
  ) : null;

  /** What the readings say about this row (#740) — on its own line under the numbers, because it is
   * evidence *about* the row rather than part of naming it. Nothing is drawn where nothing was read
   * or nothing is stated, so a shortlist that cannot be narrowed this way looks exactly as it did. */
  const marks =
    perforation === "unknown" && watermark === "unknown" ? null : (
      <span
        style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem", marginTop: "0.3rem" }}
      >
        {perforation !== "unknown" && candidate.perforation && (
          <MeasuredMark
            match={perforation}
            label={candidate.perforation}
            what="perforation"
          />
        )}
        {watermark !== "unknown" && candidate.watermark && (
          <MeasuredMark match={watermark} label={candidate.watermark.name} what="watermark" />
        )}
      </span>
    );

  /** The title line: date and name, how the row came to be here, how sure the AI was — and the
   * stamp's own number on the right, taken off the numbers line so that line has room (#3189).
   * The right padding keeps it clear of the two small buttons laid over the row's corner. */
  const titleLine = (
    <span
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.4rem",
        minWidth: 0,
        paddingRight: ROW_CORNER_ROOM,
      }}
    >
      <span
        style={{
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {node ? <StampTitle node={node} /> : label}
        {candidate.unknownVariant && (
          <span style={{ color: "var(--color-text-muted)" }}> — unknown variant</span>
        )}
        {partial && <span style={{ color: "var(--color-text-muted)" }}> — {partial}</span>}
      </span>
      {likelihood}
      {node && (
        <span style={{ marginLeft: "auto", flexShrink: 0, display: "inline-flex" }}>
          <EntityNoChip entity="stamp" no={node.stampNo} prefix="st" />
        </span>
      )}
    </span>
  );

  const cornerBtn: CSSProperties = {
    width: "1.75rem",
    height: "1.625rem",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
    borderRadius: "0.3125rem",
    border: "1px solid var(--color-border)",
    background: "var(--color-bg-page)",
    color: "var(--color-text-muted)",
  };

  return (
    // **One card, its buttons in the corner** (#3189). *Compare* and *Rule out* used to be two
    // full-height columns beside the row, which took ~5 rem off every row's text and are now two
    // small buttons over its top-right corner. They are the card's siblings of the row's own button,
    // never inside it: a button inside a button is not a button.
    <div
      style={{
        position: "relative",
        borderRadius: "0.4375rem",
        border: "1px solid var(--color-border)",
        // The AI's rows carry a violet edge, so whose row it is reads at a glance (#3181).
        ...(ai && { borderLeft: "3px solid var(--color-tag-violet)" }),
        background: "var(--color-bg-elevated)",
        opacity: disabled ? 0.6 : 1,
      }}
    >
      <Tooltip content="Identify this tile as this stamp" align="start" style={{ display: "block" }}>
        <button
          type="button"
          onClick={() =>
            onIdentifyAs({
              stampId: candidate.stampId,
              label,
              // The row's own numbers, once its issue tree has loaded — the same chips the row draws.
              ...(node && {
                chips: catalogChipLabels(node.catalogNumbers, vendorMap, primaryVendorId),
                name: node.name,
              }),
            })
          }
          disabled={disabled || !canIdentify}
          style={{
            display: "block",
            width: "100%",
            textAlign: "left",
            padding: `0.625rem ${ROW_PAD_X}`,
            border: "none",
            borderRadius: "0.4375rem",
            background: "transparent",
            color: "var(--color-text-primary)",
            font: "inherit",
            fontSize: "0.8125rem",
            cursor: disabled || !canIdentify ? "not-allowed" : "pointer",
          }}
        >
          <span style={{ display: "flex", alignItems: "flex-start", gap: ROW_THUMB_GAP }}>
            {/* The catalogue photo is the whole reason this row is not a line of text: it is what
                the piece in the tweezers is held against — so it is drawn large (#3189). Not a
                button of its own here — the row is one, and a lightbox inside it would be a click
                that does not identify. Until the issue's tree arrives the slot is held empty, so
                the row does not jump when it does. */}
            {node ? (
              <PhotoThumb
                collectionId={collectionId}
                photos={node.photos}
                reserveWhenEmpty
                size={ROW_THUMB}
              />
            ) : candidate.issueId ? (
              <PhotoThumb collectionId={collectionId} photos={[]} reserveWhenEmpty size={ROW_THUMB} />
            ) : null}
            <span style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
              {titleLine}
              {node && (
                <StampDetailLine
                  collectionId={collectionId}
                  node={node}
                  vendorMap={vendorMap}
                  primaryVendorId={primaryVendorId}
                  compact
                  colnectPhoto={
                    readsColnectPhotos && node.colnectId?.trim()
                      ? {
                          content: (
                            <ColnectPhotoPanel
                              collectionId={collectionId}
                              colnectId={node.colnectId.trim()}
                              scan={scan}
                              nameOf={nameOnColnect}
                            />
                          ),
                          onOpen: noteColnectOpened,
                        }
                      : null
                  }
                />
              )}
              {marks}
              {reason}
            </span>
          </span>
        </button>
      </Tooltip>
      {/* *more* / *less* under the reason — outside the row's button for the same reason as the
          corner buttons, and offered only where the two lines actually cut something. */}
      {reason && (reasonClipped || reasonOpen) && (
        <button
          type="button"
          onClick={() => setReasonOpen((o) => !o)}
          style={{
            ...aiLinkStyle,
            display: "block",
            fontSize: "0.75rem",
            margin: `-0.5rem 0 0.5rem ${node || candidate.issueId ? ROW_TEXT_INSET : ROW_PAD_X}`,
          }}
        >
          {reasonOpen ? "less" : "more"}
        </button>
      )}
      <span
        style={{
          position: "absolute",
          top: "0.5rem",
          right: "0.5rem",
          display: "flex",
          gap: "0.25rem",
        }}
      >
        {/* The piece beside this possibility's references and its children's (#1005) — the
            forgeries among them. Its own button, like ruling out: the row's press identifies. */}
        {onCompare && (
          <Tooltip content="Compare the piece with this stamp's reference photos and those of every stamp under it">
            <button
              type="button"
              onClick={onCompare}
              aria-label={`Compare with the references of ${label}`}
              style={{ ...cornerBtn, cursor: "pointer" }}
            >
              <Icon name="compare" size="sm" />
            </button>
          </Tooltip>
        )}
        {/* Ruling one out is the ordinary progress of the work parking exists for, so it costs
            exactly what adding it did — and it is a button of its own rather than a menu, there
            being one thing to do to a possibility that is no longer one. */}
        <Tooltip content="Rule this one out">
          <button
            type="button"
            onClick={onRemove}
            disabled={disabled}
            aria-label={`Rule out ${label}`}
            style={{ ...cornerBtn, cursor: disabled ? "not-allowed" : "pointer" }}
          >
            <Icon name="close" size="sm" />
          </button>
        </Tooltip>
      </span>
    </div>
  );
}

/** The picture that stands for what is being identified beside Colnect's (#3788): the front of the
 * first piece that has one, else whatever side there is. A run says which tile it is showing. */
function panelScanOf(pieces: readonly IdentifiedPiece[]): PanelScan | null {
  const sides = pieces.flatMap((piece) => piece.sides.map((side) => ({ piece, side })));
  const shown = sides.find(({ side }) => side.side === "front") ?? sides[0];
  if (!shown) return null;
  return {
    photoId: shown.side.photoId,
    label: pieces.length > 1 ? `Your scan — tile ${shown.piece.position + 1}` : "Your scan",
  };
}

/** The *It could be* row's geometry (#3189), named once because the *more* link under the reason
 * lines up with the text column by adding them up. */
const ROW_PAD_X = "0.75rem";
const ROW_THUMB = "5rem";
const ROW_THUMB_GAP = "0.75rem";
const ROW_TEXT_INSET = `calc(${ROW_PAD_X} + ${ROW_THUMB} + ${ROW_THUMB_GAP})`;
/** Room on the title line for the two corner buttons (2 × 1.75 rem and the gap between them). */
const ROW_CORNER_ROOM = "4rem";

/** The shortlist as it stands, under the piece in the picker's aside (#607) — what makes a chooser
 * that stays open legible: a pick lands here, so the next one reads as *and this one* rather than as
 * a press that may not have registered. Plain labels, since the rows themselves are two feet away in
 * the tree the collector is picking from. */
function ShortlistSoFar({ candidates }: { candidates: TileCandidate[] }) {
  if (candidates.length === 0) {
    return (
      <Muted>Pick everything this piece could be — the popup stays open until you close it.</Muted>
    );
  }
  return (
    <div
      style={{
        flexShrink: 0,
        padding: "0.5rem 0.625rem",
        borderRadius: "0.375rem",
        border: "1px solid var(--color-border)",
        background: "var(--color-bg-page)",
        fontSize: "0.8125rem",
        color: "var(--color-text-secondary)",
      }}
    >
      <strong>It could be:</strong>{" "}
      {candidates.map((c) => candidateShortLabel(c)).join(" · ")}
    </div>
  );
}

/**
 * **Much of the case this feature serves already has a better answer, and this is where the app says
 * so** (#607).
 *
 * A copy may point at a stamp at any level of the variant tree, and pointing at the *parent* is the
 * statement "I know which stamp, not which variant": the copy is created, flagged unknown-variant,
 * valued cautiously, given an internal number and a place in the box, and *Identify variant*
 * re-points it later with the change recorded in its refinement history. So *it is Mi 200, but
 * watermark A or B?* needs **no parking at all** — a parked tile keeps the piece loose in a tray
 * instead, which is worse in every respect.
 *
 * **Said once, quietly, and never as a nag.** It appears only when the shortlist has in fact become
 * *these variants of one node* — which is the whole of its condition, and `sharedVariantParent`
 * insists on the effective `actsAsVariant` of every candidate, because an error, a plate flaw or an
 * overprint is its own collectible and the parent is a concrete stamp in its own right. On such a
 * shortlist the parent would be **one of the answers rather than the question**, and this must not
 * appear. It is a sentence with an action, not a warning: the collector may still have reasons to
 * keep the piece in the tray, and nothing here undoes the parking on their behalf.
 */
function ParentInsteadNotice({
  parent,
  disabled,
  onIdentifyAs,
}: {
  parent: NonNullable<TileCandidate["parent"]>;
  disabled: boolean;
  onIdentifyAs: (pick: TileStampPick) => void;
}) {
  const label = candidateLabel(parent);
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "0.375rem",
        padding: "0.5rem 0.625rem",
        borderRadius: "0.375rem",
        border: "1px dashed var(--color-border-strong)",
        background: "var(--color-bg-page)",
        fontSize: "0.8125rem",
        color: "var(--color-text-secondary)",
      }}
    >
      <span>
        These are all variants of <strong>{label}</strong>. You do not have to keep this piece in the
        tray: identify it as {label} and it is recorded as <em>variant not yet known</em> — a copy
        with a number and a place in the box, valued cautiously, and <em>Identify variant</em> settles
        it whenever the lamp comes out.
      </span>
      <button
        type="button"
        onClick={() =>
          onIdentifyAs({
            stampId: parent.stampId,
            label,
          })
        }
        disabled={disabled}
        style={{
          alignSelf: "flex-start",
          padding: "0.25rem 0.625rem",
          borderRadius: "0.375rem",
          border: "1px solid var(--color-border-strong)",
          background: "var(--color-bg-elevated)",
          color: "var(--color-text-secondary)",
          fontSize: "0.8125rem",
          cursor: disabled ? "not-allowed" : "pointer",
        }}
      >
        Identify as {label} instead
      </button>
    </div>
  );
}

/**
 * The note field both waiting-room states carry — a discard's *what the parcel held*, a parked
 * tile's *what to check*. One component, because they are one control: a small textarea that only
 * offers to save once what is in it differs from what is stored, so a tile whose note has not been
 * touched shows no button to press.
 */
function TileNote({
  label,
  placeholder,
  note,
  disabled,
  onSave,
}: {
  label: string;
  placeholder: string;
  note: string | null;
  disabled: boolean;
  onSave: (note: string) => void;
}) {
  const [draft, setDraft] = useState(note ?? "");
  // Re-seeded when the stored note moves underneath — a save that landed, or the tile being
  // re-read — so the box never sits on a value the tile no longer has.
  const [seed, setSeed] = useState(note);
  if (seed !== note) {
    setSeed(note);
    setDraft(note ?? "");
  }
  const dirty = draft.trim() !== (note ?? "");

  return (
    <label style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
      {label}
      <TextArea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        disabled={disabled}
        rows={2}
        placeholder={placeholder}
        style={{
          marginTop: "0.25rem",
          width: "100%",
          padding: "0.375rem 0.5rem",
          borderRadius: "0.375rem",
          border: "1px solid var(--color-border-strong)",
          background: "var(--color-bg-page)",
          color: "var(--color-text-primary)",
          fontSize: "0.8125rem",
          resize: "vertical",
        }}
      />
      {dirty && (
        <button
          type="button"
          onClick={() => onSave(draft)}
          disabled={disabled}
          style={{
            marginTop: "0.375rem",
            padding: "0.25rem 0.625rem",
            borderRadius: "0.375rem",
            border: "1px solid var(--color-border-strong)",
            background: "var(--color-bg-elevated)",
            color: "var(--color-text-secondary)",
            fontSize: "0.8125rem",
            cursor: disabled ? "not-allowed" : "pointer",
          }}
        >
          {disabled ? "Saving…" : "Save the note"}
        </button>
      )}
    </label>
  );
}

// ── A tile that is already done with ─────────────────────────────────────────────────────────

/** Where a discard's note is written, since discarding itself never stopped to ask for one. Also
 * where a consumed tile says what it became. */
function SettledTile({
  tile,
  maps,
  disabled,
  onSaveNote,
}: {
  tile: ScanTileData;
  /** For the consumed tile's catalogue numbers — derived once by the dialog, since the shortlist
   * beside it already needs the same maps. */
  maps: AreaVendorMaps;
  disabled: boolean;
  onSaveNote: (note: string) => void;
}) {
  if (tile.state === "consumed") {
    return (
      <div
        style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}
      >
        {tile.item ? (
          <>
            <p style={{ margin: 0 }}>
              This tile became copy <strong>{formatItemNo(tile.item.itemNo)}</strong>, which now owns
              the images above.
            </p>
            {/* **Which** copy, not merely that there is one (#584). A number alone cannot be
                checked against the piece in the tweezers; the stamp it was identified as can, and
                that is what makes opening the copy a decision rather than a way of finding out. The
                numbers are the copy's own, drawn the way the assign list one screen back draws
                them. */}
            <ConsumedIdentity item={tile.item} maps={maps} />
          </>
        ) : (
          <p style={{ margin: 0 }}>
            This tile became a copy that has since been <strong>deleted</strong>, and its images went
            with it. There is nothing to restore — the tile stays as the record that it was worked
            through.
          </p>
        )}
        {tile.outsideDescription && (
          <p style={{ margin: "0.5rem 0 0" }}>
            Its stamp is on <strong>none of the auction lot&rsquo;s lines</strong> — the parcel holds
            something its description never listed.
          </p>
        )}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
        <strong>Discarded.</strong> The image is kept and the tile no longer counts as
        unidentified. It survives the lot closing: for a card bought sight-unseen these tiles are
        the only record of what was actually inside.
      </p>
      <TileNote
        label="Note (optional)"
        placeholder="e.g. thinned, heavy crease, faked overprint"
        note={tile.note}
        disabled={disabled}
        onSave={onSaveNote}
      />
    </div>
  );
}

/** What the copy a tile became *is*, in one line — its numbers, its name and its condition, the
 *  three the assign list's own rows lead with, so a tile before and after being worked through
 *  describes its copy the same way.
 *
 *  The numbers are **prefix-formatted** (#757): the copy's numbers began travelling with their
 *  vendor for the history panel a few inches away, and the same dialog printing `68` here and
 *  `Mi·DE-BM 68` there would be two answers to what this stamp is called. */
function ConsumedIdentity({
  item,
  maps,
}: {
  item: NonNullable<ScanTileData["item"]>;
  maps: AreaVendorMaps;
}) {
  const numbers = orderedCatalogLabels(
    item.catalogNumbers,
    maps.vendorMapFor(item.collectionAreaId, item.issueId),
    item.collectionAreaId ? (maps.primaryVendorByArea.get(item.collectionAreaId) ?? null) : null
  ).join(" · ");
  return (
    <p style={{ margin: "0.375rem 0 0", color: "var(--color-text-primary)" }}>
      {numbers && <strong>{numbers}</strong>}
      {numbers && item.stampName ? " — " : ""}
      {item.stampName ?? (numbers ? "" : "Unnamed stamp")}
      {item.conditionAbbreviation && (
        <span style={{ color: "var(--color-text-muted)" }}> · {item.conditionAbbreviation}</span>
      )}
    </p>
  );
}

function Muted({ children }: { children: React.ReactNode }) {
  return (
    <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>{children}</p>
  );
}
