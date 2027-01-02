"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import type { ScanningSetup } from "@/lib/scanning-profile";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { flushSync } from "react-dom";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import { lookalikeText } from "@/lib/perceptual-hash";
import { useCollectionConditions } from "../shared/use-display-condition";
import {
  markCheckChipText,
  markCheckCounts,
  markCheckText,
  tilesToCheck,
  withMarkChecks,
  type CheckableCondition,
  type TileMarkCheck,
} from "@/lib/tile-mark-check";
import { MARK_CHECK_TONE, MarkMistakesDialog, type MarkMistakeRow } from "./mark-mistakes-dialog";
import { Icon, type IconSize } from "@/app/icons";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import {
  PhotoCompareLightbox,
  THUMB_OBJECT_FIT,
  ThumbPreview,
  type CompareSlide,
} from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import { useScanPreviews, type ScanPreview } from "./use-scan-previews";
import { scanPreviewTurn } from "@/lib/scan-preview";
import { recogniseBackTurnover, type ScannedCard } from "@/lib/scan-back-turnover";
import { replaceAddressParams } from "../shared/address-params";
import { usePurchaseScansUi } from "../shared/purchase-ui-state";
import { settledPictureJob } from "../shared/picture-job";
import { Segmented } from "../shared/segmented";
import {
  FILTER_MENU_Z_INDEX,
  filterMenuStyle,
  useFilterPopover,
} from "../shared/filter-popover";
import { createPortal } from "react-dom";
import { RowActionsMenu } from "../shared/row-actions-menu";
import { useScanTileSize } from "./use-scan-tile-size";
import {
  SCAN_TILE_CHROME,
  SCAN_TILE_SIZES,
  SCAN_TILE_SIZE_LABEL,
  SCAN_TILE_WIDTH_REM,
  type ScanTileChrome,
} from "@/lib/scan-tile-size";
import { CELL_GLYPH, CheckCell } from "../shared/cell-target";
import {
  ConfirmDialog,
  DIALOG_MAX_HEIGHT,
  DIALOG_MAX_WIDTH,
  DialogActions,
  DialogBody,
  DialogShell,
} from "@/app/dialog-shell";
import {
  commitCutAction,
  deleteBatchesAction,
  markCutReviewedAction,
  markTilesAction,
  pairTilesAction,
  proposeCutAction,
  recutBatchAction,
  removeBackScanAction,
  requestConditionChecksAction,
  requestWaitingSuggestionsAction,
  setBackTurnoverAction,
  setBatchKindAction,
  setBatchLabelAction,
  setCommitDetectedCutsAction,
} from "@/app/actions/scans";
import {
  BACK_TURNOVERS,
  BACK_TURNOVER_LABEL,
  type BackTurnover,
} from "@/lib/back-turnover";
import { formatItemNo } from "@/lib/item-number";
import {
  batchDeletion,
  batchDeletionRefusal,
  initialScanDeletionView,
  scanDeletionViewOf,
  tickRange,
  type ScanDeletionView,
} from "@/lib/scan-batch-deletion";
import {
  MAX_BATCH_LABEL_LENGTH,
  batchLabelsForFiles,
  scanTileNumber,
} from "@/lib/scan-batch-label";
import { isLockedTile } from "@/lib/scan-recut";
import type {
  BackTurnoverReport,
  CutBox,
  CutReport,
  ScanBatchData,
  ScanSheetData,
  ScanTileData,
  SheetKind,
} from "@/lib/scan-sheets";
import {
  cardSide,
  stripPicture,
  withCardSide,
  withSectionSide,
  type StripSides,
} from "@/lib/scan-strip-side";
import { tileSideViews, type TileSide } from "@/lib/scan-tile-view";
import { scrollIntoView } from "../shared/motion";
import { TILE_ARRIVAL_PARAM, tileArrival } from "./tile-arrival";
import {
  TILE_FILTER_PARAM,
  effectiveMarksFilter,
  effectiveTileFilter,
  isNarrowed,
  marksFilterCounts,
  matchesTileFilter,
  parseMarksFilter,
  parseTileFilter,
  reachesFinishedBatches,
  showsSetAsideBatches,
  tilesInView,
  type MarksFilter,
  type TileFilter,
} from "@/lib/scan-tile-filter";
import { takesDraggedBack } from "@/lib/late-backs";
import {
  batchBoxState,
  inTickOrder,
  isSelectableTile,
  pruneSelection,
  selectedInOrder,
  selectedInView,
  toggleBatch,
  toggleTile,
  type TileBoxState,
} from "@/lib/scan-tile-selection";
import { useInvalidateInventory } from "@/app/c/[collectionSlug]/inventory/use-inventory-query";
import type { CollectionAreaData } from "@/lib/areas";
import { candidateLabel, candidateShortLabel } from "@/lib/tile-candidates";
import {
  batchAiChipText,
  batchAiSummary,
  suggestCostText,
  noHurryCostText,
  tileAiBadgeText,
  waitsForAi,
  type StripTileAi,
  type TileAiSettings,
} from "@/lib/ai-suggestions/tile-ai";
import { identifyHistory, type IdentifyHistoryAnswers } from "@/lib/tile-identify-history";
import {
  ScanCutEditor,
  type ScanCutEditorSheet,
  type ScanCutLockedBox,
} from "./scan-cut-editor";
import {
  TileIdentifyDialog,
  identifiedPieceOf,
  type SelectedTile,
  type TileStampPick,
} from "../identify/tile-identify-dialog";
import type { IdentifiedPiece } from "../shared/tile-zoom-view";
import type { TileRunChecklist } from "../identify/tile-identify-chain";
import {
  AiSetsBand,
  AiSetsChip,
  aiGroupTilesOf,
  aiOrderGroupsOf,
  type AiGroupTarget,
} from "./ai-sets-band";
import {
  aiGroupsChipText,
  aiGroupsOnCard,
  type AiRunGroups,
} from "@/lib/ai-suggestions/run-groups";
import { useInvalidateLotCopies } from "@/app/c/[collectionSlug]/purchases/[purchaseId]/use-lot-copies-query";
import { useFollowAiReads, useInvalidateScans, useScans } from "../shared/use-scans-query";
import { followedTileIds } from "@/lib/ai-suggestions/follow-reads";
import {
  SheetUploadError,
  discardSheetUpload,
  retrySheetPreparation,
  uploadSheetAnyway,
} from "../shared/upload-sheet-chunks";
import { enqueueCardPairs, enqueueScans, onScanSent, useQueuedScans } from "../shared/scan-upload-queue";
import { usePersistentString } from "../shared/lot-view-prefs";
import {
  addableCards,
  arrangeCards,
  confirmCard,
  fileAfterFront,
  readsBackFirst,
  removeFiles,
  sayFront,
  sortByFileName,
  startPairing,
  swapCard,
  toggleNoBack,
  type CardCheck,
  type PairingState,
  type ScanPair,
} from "@/lib/alternating-scan-pairs";
import {
  duplicateOfText,
  isScanUploadPending,
  isScanUploadShown,
  newlyDoneUploads,
  newlyPreparedSheets,
  scanCardTitle,
  scanUploadStatusText,
  type ScanUploadCard,
} from "@/lib/scan-upload-status-rules";
import { TextInput } from "../shared/text-input";
import { useToast } from "@/app/toast-provider";
import { startNoHurrySuggestionsAction } from "@/app/actions/ai-suggestions";
import { keyPatch, unmarkedCounts, type MarkPatch, type TileMark } from "@/lib/tile-marks";
import { fillableTiles, sectionFill, sectionUnmarkedHint } from "@/lib/tile-mark-fill";
import {
  TileCopyConditionChips,
  TileMarkChips,
  TileMarkPicker,
  markText,
  unmarkedHint,
  useMarkDictionaries,
  useMarkTypeahead,
} from "./tile-mark-picker";

/** How long an arrived tile's square stays marked (#1924) — the order screen's figure for an arrived
 * lot card, a little past the 2s flash itself. */
const ARRIVAL_FLASH_MS = 2400;

/**
 * An order's card scans (#566, ADR-0033) and the tiles cut from them (#567).
 *
 * **The card belongs to the parcel, not to one of its lines** (#586). Twenty single stamps won at
 * one auction settle into twenty lots on one purchase, arrive in one envelope and are scanned on
 * one or two cards — so a section per lot could neither hold the card nor number it, *batch 1*
 * existing twenty times over in one order. It lives here beside the order's other views of its
 * copies, and a purchase with one lot reads exactly as it did.
 *
 * The whole ingest path in one section: upload a card, review and commit its cut, upload the back
 * and let it pair by position, drag what did not pair, and re-cut from the retained scan when the
 * cut was wrong — and then work through the tiles, each of which becomes a copy, joins a copy that
 * already exists, or is discarded with a note.
 *
 * A tile can also be **set aside to check** (#597), which is not one of those ends: the piece is
 * still to be identified and only leaves the queue until the collector has the colour key or the
 * lamp. So the header carries a second chip — *N to check* — and it is the same control as the
 * *unidentified* one: this section is where those pieces gather, because the strip is a map of the
 * card and a list of them anywhere else would be pictures with nothing saying which card to pull.
 *
 * Several tiles can also be **ticked and worked through in one pass** (#596), which is what a card
 * holding a run of one definitive comes to. The selection is a layer *over* the strip and never a
 * change to it: the box is a small control in a tile's free corner, the rest of the square still
 * opens the dialog, and a settled tile — which can take no identification — has no box at all. The
 * model is `scan-tile-selection.ts`, which says why this is a set of ids rather than #571's
 * containers.
 *
 * **The bar opens the same dialog a tile does**, and does not act by itself. It used to offer one
 * outcome — identify them as one stamp — and led straight into the picker, so a ticked run could
 * never be discarded or set aside, which are exactly the two answers a card of junk and a run of one
 * doubtful variant need. Growing a button per outcome on the bar would have restated the vocabulary
 * the tile dialog already is, in a place that cannot show the pictures the answer is read off. So the
 * bar counts the selection and opens it, and the outcomes stay in one place.
 *
 * Clicking a tile opens that question (`tile-identify-dialog.tsx`) — **whatever state it is in**
 * (#584), so nothing here navigates on a click. Two answers inside the dialog leave: *new copy*,
 * which is the lot card's own picker → condition chain entered from a tile instead of from the
 * **Add stamps** button, and *Open copy*, which is how a tile that has already become one is
 * followed. Both are asked for.
 */

interface Props {
  collectionId: string;
  /** The area tree, for the picker a parked tile's shortlist is built from (#607) — the same one
   * the identification opens, so a candidate is chosen exactly the way a stamp is. */
  areas: CollectionAreaData[];
  /** The intake document these cards belong to — a purchase order or an opening balance. */
  purchaseId: string;
  /** Scan tiles on this order still waiting to become something, and how many cards it holds —
   * server-rendered with the order (`getPurchaseDetail`), so the header can say what is inside
   * before the section is opened and the batches are fetched. */
  unidentifiedTileCount: number;
  /** Tiles on this order that are **parked** (#597) — set aside because the piece cannot be told
   * apart from its picture. Server-rendered beside the waiting count and drawn as its own chip,
   * because the two are different kinds of outstanding: one is work for now, the other is work for
   * the sitting with the colour key on the desk. */
  parkedTileCount: number;
  /** Tiles on this card that were **discarded** (#853) — taken out during identification. Not
   * outstanding work like the two above and it nags about nothing; it is here because the chip it
   * draws is a **worklist for the physical card**: the collector finishes identifying, then goes
   * back to the stockbook on the desk and pulls out exactly these pieces. Server-rendered beside
   * the other two, because the chip decides which batches the strip fetches at all and a count
   * read off the fetched batches would therefore settle after it. */
  discardedTileCount: number;
  /** Cards on this order cut from their detected boxes and not reviewed since (#2164) — the
   * *Cut not reviewed* chip, server-rendered beside the tile counts for the same reason. */
  unreviewedCutCount: number;
  /** The collection's *Commit detected cuts* switch (#2164), as the order was read. */
  commitDetectedCuts: boolean;
  scanSheetCount: number;
  /** The order as the panel of scans being added names it (#2099): *Order #12*. */
  documentName: string;
  /** Whether **any** lot of this order is still open (#586). A closed lot takes no new copies, but
   * a tile can still be assigned to one of its copies or discarded — closing froze the money, not
   * the photographs. An order whose every lot is closed is the one that cannot identify at all. */
  canIdentify: boolean;
  /** Take the *new copy* answer up to the order panel, which owns the stamp picker and the
   * condition dialog every other intake goes through — and, since #586, the lot question.
   *
   * The **piece** goes up with it, not just its id (#592): the chain that follows keeps the tile's
   * picture on screen the whole way, and which sides it has is `tileSideViews`' answer — already
   * computed where the batch's sheets are in hand.
   *
   * **A list of pieces** since #596: several tiles ticked on the strip are answered in one pass, and
   * one tile is a list of one. The pieces travel in the order they were ticked (#2526), which is the
   * order the copies are created and numbered in.
   *
   * **The stamp may already be known** (#607): a candidate pressed on a parked tile's shortlist, or
   * the parent offered in place of one — in which case `pick` rides along and the panel enters the
   * chain at the condition step instead of the picker, the picker's question having been answered.
   * Everything after that is identical, confirm included — except *Back* on that step, which
   * reopens the tile dialog the pick was made in through `backToDialog` (#3236), the picker never
   * having been seen. */
  onIdentifyTiles: (
    pieces: IdentifiedPiece[],
    pick?: TileStampPick,
    backToDialog?: () => void
  ) => void;
  /** *Identify as a piece* (#2401): the same handover, into the chain's piece mode. */
  onIdentifyAsPiece: (pieces: IdentifiedPiece[]) => void;
  /** *As the stamps of a checklist* (#1220, #1225): the ticked run handed up **in the order it was
   * ticked**, which is the order the pieces take the checklist's stamps in. */
  onIdentifyIssueRun: (pieces: IdentifiedPiece[], on?: TileRunChecklist) => void;
  /** A row of the identification history, pressed (#757): the same handover as `onIdentifyTiles`,
   * for a tile that is to be identified the way an earlier one of this screen was. The answers come
   * from **here** — they are read off the screen's own consumed tiles — and the panel above owns
   * only the chain they are dropped into. */
  onRepeatIdentification: (answers: IdentifyHistoryAnswers, pieces: IdentifiedPiece[]) => void;
  /** *Identify again*: the same handover, for a tile that has already become a copy. One piece and
   * the copy it became — the chain the panel runs is the identification's own, ending in a write
   * that re-answers that copy instead of creating one. */
  onReidentifyTile: (piece: IdentifiedPiece, copy: NonNullable<ScanTileData["item"]>) => void;
  onChanged: () => void;
  /** An outcome given in the tile window (#3758): the page behind it is the panel's to read again, once
   *  no window is open. `touchedCopy` as `refresh` has it. */
  onTileOutcome: (touchedCopy: boolean) => void;
  /** Whether the tile window is open, for the same. */
  onTileWindow: (open: boolean) => void;
  /** How far down the viewport the tile selection bar pins (#606): the height of whatever the page
   *  keeps pinned above this card — the purchase order's header and value summary (#1410). */
  stickyTop: number;
  /** The collection's stated scan resolution (#598) — the tile dialog's viewer measures with it. */
  scanning: ScanningSetup;
}

/** The editor's subject: a sheet, the boxes to open on, and the batch it belongs to. The boxes
 * carry their tiles' marks on a re-cut (#1550), so a box kept through it keeps its mark. */
interface EditorTarget {
  sheet: ScanCutEditorSheet;
  initialBoxes: CutBox[];
  frontTileCount: number | null;
  /** Reviewing a cut detection committed with no editor (#2164): the editor is open on the
   * committed front boxes and nothing has been thrown away yet. Committing re-cuts the card and then
   * opens the back on its committed boxes; *The cut is fine* leaves everything as it is. */
  review?: CutReview;
}

/** What a review of a detected cut carries past the re-cut it may end in (#2164) — read off the
 * tiles before they go, as a re-cut's previous boxes are. */
interface CutReview {
  batchNo: number;
  /** The back's committed boxes, to open the back on once the front is cut again; null when the
   * card has no back cut. */
  back: { sheet: ScanCutEditorSheet; initialBoxes: CutBox[] } | null;
  /** Copies whose back the re-cut keeps out of the pairing — fronts with no back among them still
   * count towards the back's fronts. */
  copiesWithoutBack: number;
  /** Whether a re-cut would take parked or discarded tiles with it, which is asked first. */
  asks: boolean;
}

export function ScansCard({
  collectionId,
  areas,
  scanning,
  purchaseId,
  unidentifiedTileCount,
  parkedTileCount,
  discardedTileCount,
  unreviewedCutCount,
  commitDetectedCuts,
  scanSheetCount,
  documentName,
  canIdentify,
  onIdentifyTiles,
  onIdentifyAsPiece,
  onIdentifyIssueRun,
  onReidentifyTile,
  onRepeatIdentification,
  onChanged,
  onTileOutcome,
  onTileWindow,
  stickyTop,
}: Props) {
  /** The card's own view state, remembered per order so an identification pass resumes where it
   * stopped — which section was open, what the strip was narrowed to, whether the worked-through
   * batches were showing, and which batches were opened against their default. */
  const [scansUi, patchScansUi] = usePurchaseScansUi(collectionId, purchaseId);
  /** Collapsed until asked for: a card of forty tiles is forty thumbnails and a carton is fifty
   * cards, so the section rests as one line naming what is inside. */
  const open = scansUi.open;
  const [tileSize, setTileSize] = useScanTileSize();
  const setOpen = (next: boolean) => patchScansUi({ open: next });
  /**
   * Which tiles the strip is narrowed to — a chip on the header, pressed (#567), and since #853
   * there are **three of them**: the tiles still waiting, the tiles parked for the trip to the
   * colour key, and the tiles discarded. One state rather than three booleans, because they are
   * three answers to one question and independent toggles could be pressed into a filter that shows
   * nothing. The vocabulary and the rules are `scan-tile-filter.ts`; what is here is where the
   * value is kept.
   *
   * **This is where the parked pieces gather** (#597). No new section: the strip is a map of the
   * card, the parked pieces sit in each parcel's own tray in that order, and a *to check* list that
   * left the strip would be a list of pictures with nothing saying which card to pull. The chip
   * narrows the strips that already exist, which is exactly what the *unidentified* chip does.
   *
   * **And this is where the discards gather** (#853), for the same reason and one more. The chip is
   * not a review screen — it is the worklist for the card on the desk: the collector finishes
   * identifying, then pulls the rejected pieces out of the stockbook physically, one tile at a time.
   * A list anywhere else would be pictures with nothing saying which card to pull, and any order but
   * the sheet's would make him walk the card twice.
   *
   * A chip retires with what it counts — derived rather than reset, because the chip is its own only
   * control, and working the last tile through would otherwise leave the section narrowed to nothing
   * with nothing to press to get out of it.
   *
   * **The address bar wins, and then carries it** (#844). A narrowing that is on screen is in the
   * URL: the parameter is read first, so a link somebody pasted means exactly what it says, and the
   * remembered choice is the fallback for a plain visit. Whichever one answered is then mirrored
   * back into the URL by the effect below — with `replace`, so restoring a remembered filter is not
   * a history entry to walk back through. Both are written on a press, so the memory that resumes
   * the next sitting and the address that can be sent to another window never disagree.
   */
  const searchParams = useSearchParams();
  const filterInUrl = searchParams.get(TILE_FILTER_PARAM);
  const filterChoice =
    filterInUrl != null ? parseTileFilter(filterInUrl) : parseTileFilter(scansUi.filter);
  const filter = effectiveTileFilter(filterChoice, {
    unidentified: unidentifiedTileCount,
    parked: parkedTileCount,
    discarded: discardedTileCount,
    unreviewed: unreviewedCutCount,
  });
  const filtered = isNarrowed(filter);
  /** Write one narrowing into the address bar, keeping every other parameter (`?lot=` on the order
   * screen) exactly as it was. `all` deletes it: a resting strip leaves nothing behind. */
  const writeFilterToUrl = (next: TileFilter) => {
    replaceAddressParams((params) => {
      if (next === "all") params.delete(TILE_FILTER_PARAM);
      else params.set(TILE_FILTER_PARAM, next);
    });
  };
  const setFilterChoice = (next: TileFilter) => {
    patchScansUi({ filter: next });
    writeFilterToUrl(next);
  };
  /**
   * Keep the address bar describing the strip that is actually on screen (#844).
   *
   * It has two jobs and they are the same write. **The restore**: a remembered narrowing that no URL
   * asked for is put into the address, so the next reload can read it back — which is the whole of
   * the bug #844 names. **The retirement**: a chip that stops counting anything un-narrows the strip
   * on its own, and the parameter that named it has to go with it, or a link would carry a filter
   * the screen has already left.
   *
   * Guarded on equality, so it writes once and never loops; and a press needs no help from it,
   * having written both halves itself.
   */
  const filterUrlRef = useRef(writeFilterToUrl);
  useEffect(() => {
    filterUrlRef.current = writeFilterToUrl;
  });
  useEffect(() => {
    if (parseTileFilter(filterInUrl) === filter) return;
    filterUrlRef.current(filter);
  }, [filter, filterInUrl]);
  const { data, isLoading, isError, refetch } = useScans(collectionId, purchaseId, open);
  const { invalidateScans, invalidateScansQuietly } = useInvalidateScans();
  /** The owner as the server actions name it. Built once here so the batch-level writes cannot each
   * spell it differently. */
  const owner = { collectionId, purchaseId };
  const { invalidateLotCopies } = useInvalidateLotCopies();
  const { invalidateList: invalidateInventory } = useInvalidateInventory();
  // Collection URLs are slug-addressed (`/c/[collectionSlug]/…`), and what this component is handed
  // is the internal id — so the slug for a link out to a copy comes from the route.
  const { collectionSlug } = useParams<{ collectionSlug: string }>();
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  /** Which tile's three outcomes are being asked. Held by id rather than by value so the dialog
   * re-reads the tile after a refetch instead of showing the state it had when it was opened. */
  const [tileId, setTileId] = useState<string | null>(null);
  /** Whether the dialog is open on the **selection** rather than on one tile (#596). A flag and not
   * a copy of the ticked ids: the selection is already held below and is pruned against the strip on
   * every render, so a second list here could name a tile that has since been worked through. */
  const [selectionOpen, setSelectionOpen] = useState(false);
  /** The files of this order the tab is sending (#1568). Held outside this component, so a batch
   * keeps going while the collector is on another screen, and **drawn by the panel of scans being
   * added** (#2099), not here — read here only to know a back is on its way and that the order is
   * not empty. Nothing here makes the section busy — a batch can take an hour. */
  const queued = useQueuedScans(collectionId, purchaseId);
  /** The scans this page has seen waiting or being prepared (#1567) — the ones whose cut editor
   * opens on its own when they are ready. A ref, not state: it changes nothing on screen, and a
   * scan that was ready before the page was opened is deliberately not in it. */
  const watchedUploads = useRef<Set<string>>(new Set());
  /** Watched scans that became ready while the cut editor was open on another (#1568), in the order
   * they became ready — the editor walks on to the next of them once a cut is committed, so a batch
   * is cut card after card while the rest are still being sent. Cancelling the editor ends the walk. */
  const readyToCut = useRef<string[]>([]);
  /** A batch of files being dragged over the section (#1568). */
  const [dropping, setDropping] = useState(false);
  /** The name to give the **next** card added (#587). Held here rather than remembered anywhere:
   * a name belongs to one card, and the last one typed is the wrong default for the next. */
  const [newLabel, setNewLabel] = useState("");
  /** What the next scan is scanned with (#1443), prefilled with the collection's default and kept
   * for the sitting — unlike the name, it is usually the same for every card of an evening. Offered
   * only when there is more than one profile, so a collector with one scanner is asked nothing. */
  const [newProfileId, setNewProfileId] = useState<string | null>(scanning.defaultProfileId);
  /** *Commit detected cuts* (#2164), the collection's switch — shown as pressed at once and written
   * behind it, since the next scan added reads it from the server. */
  const [quickCut, setQuickCut] = useState(commitDetectedCuts);
  /** A detection pass in flight. Its own state rather than the transition's: it is the one wait in
   * this section that happens *before* a dialog opens, so the button that started it has to say so. */
  const [detecting, setDetecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<CutReport | null>(null);
  /** A pending re-cut carries the cut it is about to destroy: the tiles hold the boxes, and
   * re-cutting deletes the tiles, so reopening the editor on the previous boxes means reading them
   * off the screen *before* the action runs. On a card of forty that is the difference between
   * correcting a cut and drawing one again. */
  const [confirm, setConfirm] = useState<
    | { kind: "recut"; batchNo: number; reopen: EditorTarget | null }
    /** Committing a reviewed cut (#2164) on a card holding parked or discarded tiles: it is a re-cut,
     * asked the way one is, and then the boxes in the editor are committed. */
    | { kind: "reviewRecut"; batchNo: number; boxes: CutBox[]; review: CutReview }
    | { kind: "delete"; batchNo: number }
    /** Changing what kind of card a batch is, on a batch that has already been cut (#1195). The
     * kind decides how the pieces are found, so the tiles standing there were found the other way
     * and every one of them has to go — which is the ordinary re-cut, reached from here. What it
     * carries is the **sheet**, not the previous boxes: the boxes are what is being thrown away, so
     * this is the one re-cut that reopens on a fresh proposal. */
    | { kind: "sheetKind"; batchNo: number; to: SheetKind; sheet: ScanCutEditorSheet | null }
    /** Taking the batch's back scan off it (#1915), or — with a file — replacing it: the removal
     * and then the ordinary back upload, made the way the removed back was. */
    | { kind: "removeBack"; batchNo: number; replaceWith: { file: File; turnover: BackTurnover } | null }
    | null
  >(null);
  /** The several-cards delete dialog (#1218), and what it was refused with — its own error rather
   * than the section's banner, which is behind the dialog while it is open. */
  const [deletingScans, setDeletingScans] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  /** How *Add card scans* takes the files chosen (#2163): each a front of its own card, or fronts
   * and backs scanned alternately and paired by file name. Remembered for the collection, since a
   * collector who scans both sides does it every sitting. */
  const [addModeStored, setAddMode] = usePersistentString(`${ADD_MODE_KEY}:${collectionId}`, "fronts");
  const addMode: AddMode = addModeStored === "alternating" ? "alternating" : "fronts";
  /** The files waiting in the pairs list before anything uploads (#2163). */
  const [pairingFiles, setPairingFiles] = useState<File[] | null>(null);

  /** The conditions with what each says about a piece (#3425), for checking the tiles' marks. */
  const { data: conditionList } = useCollectionConditions(collectionId);
  const checkConditions = useMemo(
    () =>
      new Map<string, CheckableCondition>(
        (conditionList ?? []).map((c) => [
          c.id,
          { id: c.id, abbreviation: c.abbreviation, name: c.name, expectations: c.expectations },
        ])
      ),
    [conditionList]
  );
  /** Every tile with its mark checked against what the AI saw (#3426): in code, at no cost, so a
   * changed mark or a changed expectation answers at once. */
  const batches = useMemo(
    () => withMarkChecks(data?.batches ?? [], checkConditions, data?.conditionCheck ?? null),
    [data?.batches, data?.conditionCheck, checkConditions]
  );
  /** The *Likely mark mistakes* list (#3426): over one card, or over every card (`null`). */
  const [mistakesFor, setMistakesFor] = useState<{ batchNo: number | null } | null>(null);
  const allChecks = markCheckCounts(batches.flatMap((b) => b.tiles));
  /** The Marks filter (#3004): every card's strip narrowed to the tiles still to be marked, or to
   * the marked ones, **together with** the chip in force. Remembered with the rest of the card's
   * view, and retired — derived, not reset — when its choice would show nothing. */
  const marksCounts = marksFilterCounts(
    batches.flatMap((b) => b.tiles),
    filter
  );
  const marks = effectiveMarksFilter(parseMarksFilter(scansUi.marks), marksCounts);
  const marksNarrowed = marks !== "all";
  /** Scans that did not become cards (#1567, #1568): could not be prepared, or never sent because
   * the page sending them closed. A lasting state of the order, so drawn here — what is still on its
   * way is the panel's (#2099). */
  const uploadCards = (data?.uploads ?? []).filter((u) => isScanUploadShown(u.status));
  /** Scans of this order the server will prepare or is preparing — drawn in the panel, and enough
   * that the section does not say it has no scans. */
  const preparingCount = (data?.uploads ?? []).filter((u) => isScanUploadPending(u.status)).length;
  const fromAuction = data?.fromAuction ?? false;
  /** How the collection's last back was made (#1555) — what every *Add back scan* offers until the
   * collector picks another for that card. */
  const lastBackTurnover: BackTurnover = data?.backTurnover ?? "in_place";
  // The screen's last identifications (#757), for the tile dialog's history panel. Derived from the
  // batches rather than remembered as each one happens: the copy a tile became **is** the record,
  // so this comes back with the strip after a reload and cannot drift from what the tiles say.
  const history = identifyHistory(batches);
  const expansion = useBatchExpansion(scansUi.batches, (batches) => patchScansUi({ batches }));
  // The tile and the batch it was cut from — the batch because the dialog looks *into* the tile
  // (#585) and the scans behind it are where anything past the tile photo's own resolution comes
  // from.
  const openBatch = batches.find((b) => b.tiles.some((t) => t.id === tileId)) ?? null;
  const openTile = openBatch?.tiles.find((t) => t.id === tileId) ?? null;
  // Tiles whose copy is on no line of the auction description. A signal worth surfacing, not a
  // problem to hide: the parcel holds something nobody announced.
  const undescribed = batches.flatMap((b) => b.tiles).filter((t) => t.outsideDescription).length;
  // A carton is fifty cards, and fifty header lines is still a wall to read past — so a
  // worked-through batch is not merely collapsed but **set aside**, behind the count below.
  const doneCount = batches.filter((b) => b.doneAt != null).length;
  const showDone = scansUi.showDone;
  const setShowDone = (next: boolean) => patchScansUi({ showDone: next });
  /** Which side the tiles show (#2350) — the section's, and the cards switched on their own. */
  const stripSides: StripSides = { side: scansUi.side, cardSides: scansUi.cardSides };
  const anyBack = batches.some((b) => b.back != null);
  /** The cards the strip draws, in card order. */
  const drawnBatches = batches
    // A batch with nothing matching the chip has nothing to show under it, and an empty
    // bordered box saying so would be the noise the chip was pressed to get away from.
    .filter(
      (b) =>
        (!filtered && !marksNarrowed) || b.tiles.some((t) => matchesTileFilter(t, filter, marks))
    )
    // Worked-through batches are set aside until asked for — and come back **in place** when
    // they are, never gathered at the end: batch order is card order, and the pile on the desk
    // is in the same order.
    //
    // **Except under the discards chip** (#853), which is the one narrowing whose tiles live
    // almost entirely on cards that are finished with — a card is *finished* precisely because
    // every tile on it reached an end, and a discard is one of the two ends. Left in force, the
    // pull list would answer the press with a blank screen on the ordinary case.
    .filter((b) => showDone || b.doneAt == null || showsSetAsideBatches(filter));
  /** *Mark all unmarked* over every card at once (#2456): each drawn card's open front tiles in
   * view, folded cards included — a fold is not a filter. */
  const fillAll = sectionFill(drawnBatches, filter, marks);
  const nothingUnmarkedAnywhere = fillAll.condition.tiles === 0 && fillAll.certificate.tiles === 0;

  /**
   * The tile a copy's scan marker asked for (#1924) — `?tile=<id>`, answered the way `?lot=` is
   * (#876): revealed, scrolled to, flashed once, and the param consumed. What reveals it, and why
   * those are the collector's own choices rather than a view held for the visit, is
   * `tile-arrival.ts`.
   *
   * The section loads its batches only while open, so opening it is the first step, and the rest
   * waits for the batches to be there. A tile this order does not hold answers nothing and leaves the
   * param where it is.
   */
  const requestedTileId = searchParams.get(TILE_ARRIVAL_PARAM);
  /** The tile whose square is flashing — set when the param is answered, released after the flash. */
  const [arrivedTileId, setArrivedTileId] = useState<string | null>(null);
  useEffect(() => {
    if (requestedTileId && !open) patchScansUi({ open: true });
  }, [requestedTileId, open, patchScansUi]);
  const answerArrival = () => {
    const found = tileArrival(requestedTileId, batches, {
      filter,
      marks,
      showDone,
      isExpanded: expansion.isExpanded,
    });
    if (!found) return;
    const patch: Partial<typeof scansUi> = {};
    if (found.clearFilter) patch.filter = "all";
    if (found.clearMarks) patch.marks = "all";
    if (found.showDone) patch.showDone = true;
    if (found.expand) patch.batches = { ...scansUi.batches, [String(found.batchNo)]: true };
    if (Object.keys(patch).length > 0) patchScansUi(patch);
    // One write to the address bar for both halves: the arrival is spent, and a chip lifted to show
    // the tile leaves with it.
    replaceAddressParams((params) => {
      params.delete(TILE_ARRIVAL_PARAM);
      if (found.clearFilter) params.delete(TILE_FILTER_PARAM);
    });
    setArrivedTileId(found.tileId);
  };
  const answerArrivalRef = useRef(answerArrival);
  useEffect(() => {
    answerArrivalRef.current = answerArrival;
  });
  useEffect(() => {
    if (requestedTileId && data) answerArrivalRef.current();
  }, [requestedTileId, data]);
  // Bring the square into view once it is drawn, then release the flash. `block: "center"` for the
  // reason the lot card gives: the section's header and the selection bar are sticky, and a square
  // scrolled to the top edge would sit under them.
  useEffect(() => {
    if (!arrivedTileId) return;
    scrollIntoView(document.querySelector(`[data-tile-id="${CSS.escape(arrivedTileId)}"]`), {
      block: "center",
    });
    const timer = setTimeout(() => setArrivedTileId(null), ARRIVAL_FLASH_MS);
    return () => clearTimeout(timer);
  }, [arrivedTileId]);

  /**
   * The tiles ticked to be identified as one stamp (#596) — a plain set of ids, and see
   * `scan-tile-selection.ts` for why it is not #571's containers: a batch's tiles are all loaded, so
   * the count is exact here and the write is handed the very ids that were ticked.
   *
   * **Pruned against what is on screen** on every render rather than cleaned up by each write:
   * a ticked tile can be consumed, discarded or re-cut away from the dialog beside it, and a bar
   * counting squares that are no longer there would be offering to identify nothing.
   */
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const allTiles = batches.flatMap((b) => b.tiles);
  /**
   * **The sets the AI's reads make, over every card of the order** (#3418): one grouping of all the
   * waiting tiles, so a set split over two cards of a parcel is one group. Each card's band shows
   * the groups that touch it (#3412); the band at the top of the section shows them all, when more
   * than one card has tiles to group. Worked out from the shortlists already here — nothing is asked
   * of the AI.
   */
  const orderAiGroups = aiOrderGroupsOf(batches);
  const tileCard = new Map(batches.flatMap((b) => b.tiles.map((t) => [t.id, b.batchNo] as const)));
  const aiCardCount = batches.filter((b) => aiGroupTilesOf(b.tiles).length > 0).length;
  const allSetsText =
    aiCardCount > 1 ? aiGroupsChipText(orderAiGroups.groups, "all") : null;
  const [allSetsOpen, setAllSetsOpen] = useState(false);
  /** The tiles of the band row under the pointer — outlined on every card they are on. */
  const [aiHovered, setAiHovered] = useState<ReadonlySet<string> | null>(null);
  const hoverAi = (ids: readonly string[] | null) => setAiHovered(ids ? new Set(ids) : null);
  const live = pruneSelection(selected, allTiles);
  if (live.size !== selected.size) setSelected(live);
  /** Every ticked tile, chip or no chip — the figure the bar counts *from*, and nothing else. */
  const tickedTiles = selectedInOrder(live, allTiles);
  /**
   * The ticked tiles the chip is **showing** — what the bar counts, labels and acts on (#1020).
   *
   * *A filter is a way of looking, so it never unticks anything — and a bulk action never reaches a
   * row the collector cannot see.* The pair above is the whole of it: `tickedTiles` survives every
   * chip, `selectedTiles` is what an identification is handed, and `pruneSelection` above stays
   * over `allTiles` because it answers a different question — *does this tile still exist*, not
   * *is it on screen*.
   */
  const selectedTiles = selectedInView(live, allTiles, filter, marks);
  /**
   * Each ticked tile's turn (#1220) — its place in the order it was ticked, among the ticked tiles in
   * view. Drawn in its tick box while ticking, because identifying a set as one issue's stamps hands
   * the first ticked tile the first stamp: the number on the square is the stamp it is about to take,
   * and a slip in the clicking is seen here rather than three dialogs on.
   */
  const tickOrdinals = new Map(inTickOrder(live, selectedTiles).map((t, i) => [t.id, i + 1]));
  // A selection worked through to nothing takes its dialog with it — and, more importantly, closes
  // the door behind it: a flag left standing would make the *next* tick open the dialog on its own.
  if (selectionOpen && selectedTiles.length === 0) setSelectionOpen(false);

  /**
   * Re-read what a write changed — **everywhere it is visible, not just on the surface that made
   * it.** A copy write shows up in three separate query namespaces, and each one missed is a screen
   * that keeps showing the collection as it was until a full page reload:
   *
   * - `purchase-scans` — the tile itself moved. Always stale after a write here.
   * - `lot-copies` — an assign hands a copy the tile's photos, so the copies list would keep showing
   *   no thumbnail and the assign list would keep offering the copy that just took the images.
   * - `inventory` — what the **catalogue** side says about the stamp that copy points at: the
   *   copies-held badge on every picker row (#348), the holdings line inside
   *   the intake step (#562), and the stamp's own thumbnail, which this copy's front may have just
   *   been promoted into (#149). Assigning a tile runs that auto-seed, so the picker opened for the
   *   *next* stamp was showing a stamp with no photo and no copies — both untrue by then.
   *
   * **A tile outcome that touches a copy invalidates all three; one that does not, invalidates only
   * the scans.** A discard, an un-discard and a note move no copy and say nothing about any stamp.
   *
   * `router.refresh()` is not a substitute for any of it: it re-renders the server components, and
   * all three of these stream from client queries (#172).
   */
  const refresh = (touchedCopy = false) => {
    void invalidateScans(collectionId);
    if (touchedCopy) {
      void invalidateLotCopies(collectionId);
      void invalidateInventory(collectionId);
    }
    onChanged();
  };
  /** The same after an outcome of the tile window (#3758): the strip at once, the rest when the
   *  collector has stopped going from tile to tile. The window is closed **before** anything is read
   *  again, or it would read itself again on its way out. */
  const settleOutcome = (touchedCopy: boolean, close: boolean) => {
    if (close) flushSync(closeDialog);
    void invalidateScansQuietly(collectionId);
    onTileOutcome(touchedCopy);
  };

  const { toast } = useToast();
  /**
   * Mark tiles' condition and certificate before they are identified (#1550), or clear them — one
   * tile from its chip area or the keyboard, the ticked ones from the bar, or every tile of a card
   * without that half from the batch's header (`onlyUnmarked`, #1556).
   *
   * Only the strip is re-read: a mark moves no copy and no figure the order shows, so the order
   * itself is not asked to refresh for one — on a card worked through key by key that would be forty
   * re-reads of a header that did not change.
   */
  const markTiles = (tileIds: string[], patch: MarkPatch, onlyUnmarked = false) => {
    if (tileIds.length === 0) return;
    setError(null);
    startTransition(async () => {
      const result = await markTilesAction(collectionId, tileIds, patch, { onlyUnmarked });
      if (result.status === "error") setError(result.message);
      else void invalidateScans(collectionId);
    });
  };
  const marking = useMarkDictionaries(collectionId);
  /** The tile the next typed abbreviation is aimed at — the one focused when the key came. */
  const keyTarget = useRef<string | null>(null);
  const markByKey = useMarkTypeahead(marking.keys, (key) => {
    const id = keyTarget.current;
    const tile = id ? allTiles.find((t) => t.id === id) : null;
    if (tile) markTiles([tile.id], keyPatch(key, [tile.mark]));
  });
  /** A key on a focused tile: its abbreviation marks it (#1550), ← and → step along the strip. */
  const onTileKey = (tile: ScanTileData, e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const squares = [...document.querySelectorAll<HTMLElement>("[data-tile-square]")];
      const at = squares.indexOf(e.currentTarget);
      const next = squares[at + (e.key === "ArrowRight" ? 1 : -1)];
      if (next) {
        e.preventDefault();
        next.focus();
      }
      return;
    }
    if (!isSelectableTile(tile)) return;
    keyTarget.current = tile.id;
    if (markByKey(e)) e.preventDefault();
  };

  /**
   * Hand the ticked tiles to the order panel as **pieces** (#596), the same handover one tile makes
   * (#592) with a list where there was one.
   *
   * `tileSideViews` is answered here, for every one of them, because this is where the batch a tile
   * came from is in hand — including whether its scan has been swept (#578), which is exactly what a
   * second derivation further down the chain would get wrong.
   */
  const withSides = (tile: ScanTileData): SelectedTile => {
    const batch = batches.find((b) => b.tiles.some((t) => t.id === tile.id));
    return {
      tile,
      sides: tileSideViews(tile, { front: batch?.front ?? null, back: batch?.back ?? null }),
      // The dialog opens on the side the strip shows it on (#2350) — its front, when it has no back.
      side: batch ? stripPicture(tile, cardSide(stripSides, batch.batchNo)).shown : undefined,
      card: batch?.batchNo,
    };
  };

  /**
   * What the dialog is about: the ticked run, or the one tile that was clicked.
   *
   * Re-derived from the live batches on every render rather than captured when the dialog opened, so
   * a refetch is what the dialog reads — a tile parked a moment ago comes back parked, and a run
   * whose tiles were consumed empties and closes rather than acting on ids that no longer stand for
   * anything.
   */
  const dialogTiles: SelectedTile[] = selectionOpen
    ? // In the order they were ticked (#2526) — the numbers on the squares — not the card's: the
      // collector set that order by clicking, and the dialog, its loupe and the copies it creates
      // all follow it. A batch box ticks in card order, so a run ticked that way stays in it.
      inTickOrder(live, selectedTiles).map(withSides)
    : openTile
      ? [withSides(openTile)]
      : [];
  /** The dialog's tiles waiting for, or in, an AI read are followed every second (#3191), alone —
   *  not the whole order — so its answer and what it is doing show as soon as the worker has them. */
  useFollowAiReads(collectionId, purchaseId, followedTileIds(dialogTiles.map((t) => t.tile)));

  /** Closing the dialog closes **whichever** way it was opened. The ticked run is deliberately left
   * ticked: what it names is pruned against the strip on every render, so an outcome that settled the
   * pieces empties the bar on its own, while a cancelled pass keeps the selection the collector made
   * rather than making them tick fifteen squares again. */
  const closeDialog = () => {
    setTileId(null);
    setSelectionOpen(false);
  };

  const tileWindowOpen = dialogTiles.length > 0;
  useEffect(() => onTileWindow(tileWindowOpen), [onTileWindow, tileWindowOpen]);

  /** *Identify as the set…* on the card's AI band (#3412): the group's tiles are ticked in card
   * order — the order the band lists them in — and handed on as the dialog would hand them, opening
   * the run on the chosen checklist placed by the AI (#3411), the checklist picker when the set has
   * no checklist, or the run of one stamp for a same-stamp group. */
  const identifyAiGroup = (tileIds: string[], target: AiGroupTarget) => {
    const tiles = tileIds.flatMap((id) => {
      const tile = allTiles.find((t) => t.id === id);
      return tile && isSelectableTile(tile) ? [tile] : [];
    });
    if (tiles.length === 0) return;
    closeDialog();
    setSelected(new Set(tiles.map((t) => t.id)));
    const pieces = tiles.map((t) => identifiedPieceOf(withSides(t)));
    if (target.kind === "one-stamp")
      onIdentifyTiles(pieces, { stampId: target.stampId, label: target.label });
    else if (target.kind === "checklist")
      onIdentifyIssueRun(pieces, {
        checklistId: target.checklistId,
        issue: target.issue,
        openedFromAi: true,
      });
    else onIdentifyIssueRun(pieces);
  };

  /**
   * Open the editor on a **proposal** (#574) — the boxes detection found, to be corrected rather
   * than drawn.
   *
   * The proposal never blocks the editor: one that failed is no boxes, and an empty canvas is exactly what this surface did before detection existed. Drawing
   * by hand is the primitive; this only decides how much of it is left to do.
   */
  const openProposed = async (sheet: ScanCutEditorSheet, frontTileCount: number | null) => {
    setDetecting(true);
    try {
      const proposed = await settledPictureJob(collectionId, proposeCutAction(collectionId, sheet.id));
      setEditor({ sheet, initialBoxes: proposed.status === "success" ? proposed.result : [], frontTileCount });
    } finally {
      setDetecting(false);
    }
  };

  /**
   * Send scans — several fronts chosen or dropped at once (#1568), or one back. The editor opens on
   * each when it is ready — the two halves of "add a card" are one act to the collector, and a sheet
   * uploaded with no cut drawn is exactly what a re-cut starts from anyway.
   *
   * The scans go up **in chunks** (#590): a 1200 dpi card is 100–200 MB and no ordinary proxy
   * passes a body that size. What that buys here, beyond the upload working at all, is a measure —
   * the chunks the server has acknowledged — so each file says how far it has got, in the panel of
   * scans being added (#2099) rather than in this section.
   *
   * **And they go at their own pace** (#1568): one after another from the tab's queue, each prepared
   * in the background (#1567) as soon as its last piece is in. Nothing here waits — the section stays
   * usable, and the collector may go anywhere in the app while the batch runs.
   */
  const upload = (
    files: readonly File[],
    side: "front" | "back",
    batchNo?: number,
    turnover?: BackTurnover
  ) => {
    if (files.length === 0) return;
    setError(null);
    enqueueScans({
      collectionId,
      purchaseId,
      documentName,
      files,
      // The name typed beside the button rides with the card it names (#587), and is cleared
      // afterwards: it is a name for *this* card, not a setting, and carrying it to the next one is
      // how three cards end up all called "Klaser Polska 1". Several files at once number it
      // (#1568); left blank, each card takes its file's own name (#603) — the naming the collector
      // already did at the scanner. The name is editable on the batch from then on, which is where a
      // wrong one is fixed.
      labels:
        side === "front"
          ? batchLabelsForFiles(
              newLabel,
              files.map((f) => f.name)
            )
          : files.map(() => null),
      side,
      batchNo,
      // The profile beside the button (#1443), for a back as for a front: a back scanned on another
      // scanner is the rare case, and the select is where it is said.
      scanningProfileId: newProfileId,
      // How the backs were made (#1555), chosen beside the batch's own button.
      turnover: side === "back" ? (turnover ?? null) : null,
    });
    if (side === "front") setNewLabel("");
    // Their progress is in the panel of scans being added (#2099), but each becomes a batch card
    // here and the editor opens on it from here — which only an open section reads the scans for.
    if (!open) setOpen(true);
  };

  /**
   * The files chosen or dropped on *Add card scans* — sent as fronts at once, or, fronts and backs
   * together (#2163), shown as cards first: which scan is which side is recognised (#3778), and a
   * mistake is caught in the list rather than on thirty cards.
   */
  const addCardScans = (files: readonly File[]) => {
    if (files.length === 0) return;
    if (addMode === "alternating") setPairingFiles([...files]);
    else upload(files, "front");
  };

  /** The pairs as the list left them (#2163): one card per front, its back right behind it, every
   * back made the one way asked for the batch. Named as fronts chosen together are. */
  const uploadPairs = (pairs: readonly ScanPair<File>[], turnover: BackTurnover) => {
    setPairingFiles(null);
    if (pairs.length === 0) return;
    setError(null);
    enqueueCardPairs({
      collectionId,
      purchaseId,
      documentName,
      pairs,
      labels: batchLabelsForFiles(
        newLabel,
        pairs.map((p) => p.front.name)
      ),
      scanningProfileId: newProfileId,
      turnover,
    });
    setNewLabel("");
    if (!open) setOpen(true);
  };

  /** A file of this order's batch is in the server's queue (#1568): watch it, so the editor opens on
   * it when it is ready, and read the order's scans again to draw it there. Subscribed only while the
   * section is on screen — a file sent while the collector is elsewhere is found as a scan being
   * prepared when they come back, and watched from that moment. */
  const refreshRef = useRef(() => {});
  useEffect(() => {
    refreshRef.current = () => refresh();
  });
  useEffect(
    () =>
      onScanSent((sent) => {
        if (sent.collectionId !== collectionId || sent.purchaseId !== purchaseId) return;
        watchedUploads.current.add(sent.uploadId);
        refreshRef.current();
      }),
    [collectionId, purchaseId]
  );

  /**
   * Open the cut editor on a scan this page watched being prepared, once it is a card (#1567) — what
   * used to happen straight after the upload. Only when nothing else is open over the section: an
   * editor thrown over a tile dialog the collector is in the middle of would be the app taking the
   * screen away from them, and a scan that is not opened here waits as a card with *Review the front
   * cut*. Every scan seen waiting is watched, so a reload or a visit elsewhere and back still opens
   * it when it is ready; one that was ready before the page was opened is not.
   */
  /**
   * Open the editor on the next ready card of the walk that is still uncut, if any.
   *
   * **A back waits for its front** (#2163): sent together, the back can be ready while the front is
   * still uncut, and cut first it would find nothing to pair with. It keeps its place in the walk and
   * opens once the front is cut — `justCut` being that front's cut, which the batches read before it
   * do not show yet.
   */
  const openNextReady = (justCut?: CutReport) => {
    const waiting: string[] = [];
    try {
      while (readyToCut.current.length > 0) {
        const sheetId = readyToCut.current.shift() as string;
        const batch = batches.find((b) => b.front?.id === sheetId || b.back?.id === sheetId);
        const sheet = batch?.front?.id === sheetId ? batch.front : batch?.back;
        if (!batch || !sheet || sheet.cut) continue;
        if (sheet.side === "back") {
          const frontJustCut = justCut?.side === "front" && justCut.batchNo === batch.batchNo;
          if (!frontJustCut && !batch.front?.cut) {
            waiting.push(sheetId);
            continue;
          }
          void openProposed(
            editorSheetOf(batch, sheet),
            frontJustCut ? justCut.frontWithoutBack.length : frontsAwaitingBack(batch)
          );
          return;
        }
        void openProposed(editorSheetOf(batch, sheet), null);
        return;
      }
    } finally {
      readyToCut.current = [...readyToCut.current, ...waiting];
    }
  };

  const uploads = data?.uploads;
  useEffect(() => {
    if (!uploads) return;
    for (const u of uploads) {
      if (isScanUploadPending(u.status)) watchedUploads.current.add(u.id);
    }
    const ready = newlyPreparedSheets(watchedUploads.current, uploads);
    // A scan cut in the background (#2164) opens no editor, but its tiles count in the order's
    // header — so the order is read again, as a commit made here would have it read.
    const cutInBackground = newlyDoneUploads(watchedUploads.current, uploads).some(
      (u) => u.commitDetectedCut
    );
    for (const u of uploads) {
      if (u.status === "done" || u.status === "failed") watchedUploads.current.delete(u.id);
    }
    if (cutInBackground) refresh();
    if (ready.length === 0) return;
    // The editor open on another card of the batch: these wait their turn in the walk (#1568).
    if (editor) {
      for (const id of ready) if (!readyToCut.current.includes(id)) readyToCut.current.push(id);
      return;
    }
    if (tileId || selectionOpen || confirm || detecting) return;
    readyToCut.current = [...ready];
    openNextReady();
    // `batches` and the dialogs are read as they are when the scans change, which is the only
    // moment a scan can become ready; re-running on each of them would reopen nothing new.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploads]);

  /** Try a failed preparation again, from the parts already on the server (#1567). */
  const retryPreparation = async (card: ScanUploadCard) => {
    setError(null);
    try {
      await retrySheetPreparation(collectionId, card.id);
      watchedUploads.current.add(card.id);
      refresh();
    } catch (err) {
      setError(err instanceof SheetUploadError ? err.message : "Failed to try the scan again.");
    }
  };

  /** *Upload anyway* (#3273): prepare a scan held because it looks like one already uploaded. */
  const uploadAnyway = async (card: ScanUploadCard) => {
    setError(null);
    try {
      await uploadSheetAnyway(collectionId, card.id);
      watchedUploads.current.add(card.id);
      refresh();
    } catch (err) {
      setError(err instanceof SheetUploadError ? err.message : "Failed to upload the scan anyway.");
    }
  };

  /** Throw away a scan that could not be prepared, or the report of one a closed page never sent. */
  const discardPreparation = async (card: ScanUploadCard) => {
    setError(null);
    try {
      await discardSheetUpload(collectionId, card.id);
      refresh();
    } catch (err) {
      setError(err instanceof SheetUploadError ? err.message : "Failed to discard the scan.");
    }
  };

  const commit = (boxes: CutBox[]) => {
    if (!editor) return;
    const review = editor.review;
    // A reviewed cut committed is a re-cut (#2164), and one that takes parked or discarded tiles
    // with it is asked first, as the Re-cut button asks.
    if (review?.asks) {
      setConfirm({ kind: "reviewRecut", batchNo: review.batchNo, boxes, review });
      return;
    }
    setError(null);
    startTransition(() => commitBoxes(editor, boxes));
  };

  /** Commit the editor's boxes — after the re-cut, when they are a reviewed detected cut (#2164). */
  const commitBoxes = async (target: EditorTarget, boxes: CutBox[]) => {
    const review = target.review;
    if (review) {
      const recut = await recutBatchAction(owner, review.batchNo);
      if (recut.status === "error") {
        setError(recut.message);
        return;
      }
    }
    const result = await settledPictureJob(collectionId, commitCutAction(collectionId, target.sheet.id, boxes));
    if (result.status === "error") {
      setError(result.message);
      // The re-cut has happened, so the editor is an ordinary cut of an uncut sheet from here.
      if (review) setEditor({ ...target, review: undefined });
      return;
    }
    setEditor(null);
    setReport(result.result);
    refresh();
    // A reviewed card's back is cut again too, opening on the boxes it had (#2055, #2164).
    if (review?.back) {
      setEditor({
        sheet: review.back.sheet,
        initialBoxes: review.back.initialBoxes,
        frontTileCount: result.result.created + review.copiesWithoutBack,
      });
      return;
    }
    // A front just cut whose back is already in (#2163) goes on to that back — the two sides of
    // one card are one act, however the back arrived.
    if (result.result.side === "front") {
      const back = batches.find((b) => b.batchNo === result.result.batchNo)?.back;
      if (back && !back.cut && !readyToCut.current.includes(back.id)) {
        readyToCut.current = [back.id, ...readyToCut.current];
      }
    }
    // On to the next card of the batch that became ready meanwhile (#1568).
    openNextReady(result.result);
  };

  /** *The cut is fine* (#2164): the card's detected cut stands, and its mark goes. */
  const acceptCut = (batchNo: number) => {
    setError(null);
    startTransition(async () => {
      const result = await markCutReviewedAction(owner, batchNo);
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      setEditor(null);
      refresh();
    });
  };

  /** Turn *Commit detected cuts* on or off (#2164); a refusal puts the switch back. */
  const changeQuickCut = (on: boolean) => {
    setQuickCut(on);
    setError(null);
    startTransition(async () => {
      const result = await setCommitDetectedCutsAction(collectionId, on);
      if (result.status === "error") {
        setQuickCut(!on);
        setError(result.message);
      }
    });
  };

  const pair = (backTileId: string, frontTileId: string) => {
    setError(null);
    startTransition(async () => {
      const result = await pairTilesAction(collectionId, backTileId, frontTileId);
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      refresh();
      // A back paired with its front is one tile, so the two marks became one (#1550). Where they
      // differed the mark given last won, and the pairing says which it replaced.
      const { mark, replaced } = result.marks;
      if (mark && replaced) {
        const position = allTiles.find((t) => t.id === frontTileId)?.position;
        toast({
          tone: "info",
          message: `Tile ${position != null ? position + 1 : ""} is marked ${markText(mark, marking.conditions, marking.certificateStatuses)}, given last — it replaced ${markText(replaced, marking.conditions, marking.certificateStatuses)}`,
        });
      }
    });
  };

  /**
   * Say how a batch's backs were made, after the back was added (#1555). On a back already cut the
   * server pairs the backs again — keeping the pairs made by hand — and the toast says what moved,
   * since the strip redrawing is otherwise the only sign anything did.
   */
  const changeTurnover = (batchNo: number, to: BackTurnover) => {
    setError(null);
    startTransition(async () => {
      const result = await settledPictureJob(collectionId, setBackTurnoverAction(owner, batchNo, to));
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      refresh();
      if (result.result.cut) toast({ tone: "info", message: turnoverReportText(result.result) });
    });
  };

  /** Name a card, or clear its name (#587) — the half that matters, since a card often turns out
   * to need naming only once the parcel has been left half-worked for a week. */
  const rename = (batchNo: number, label: string) => {
    setError(null);
    startTransition(async () => {
      const result = await setBatchLabelAction(owner, batchNo, label);
      if (result.status === "error") setError(result.message);
      else refresh();
    });
  };

  /** *Suggest for waiting tiles* (#3182): the card's tiles still without a shortlist go to the AI. */
  const suggestWaiting = (tileIds: string[]) => {
    setError(null);
    startTransition(async () => {
      const result = await requestWaitingSuggestionsAction(collectionId, tileIds);
      if (result.status === "error") setError(result.message);
      else refresh();
    });
  };

  /** *✦ Check marks* (#3427): the card's tiles with no condition read yet go to the check. */
  const checkMarks = (tileIds: string[]) => {
    setError(null);
    startTransition(async () => {
      const result = await requestConditionChecksAction(collectionId, tileIds);
      if (result.status === "error") setError(result.message);
      else {
        toast({
          tone: "info",
          message:
            result.queued === 0
              ? "Every tile's marks are already checked."
              : `Checking the marks of ${result.queued} ${result.queued === 1 ? "tile" : "tiles"}.`,
        });
        refresh();
      }
    });
  };

  /** *Suggest for waiting tiles (no hurry)* (#3271): the same tiles through the batch, at half price,
   *  answered within a day instead of now. */
  const suggestWaitingNoHurry = (tileIds: string[]) => {
    setError(null);
    startTransition(async () => {
      const result = await startNoHurrySuggestionsAction(collectionId, tileIds);
      if (result.status === "error") setError(result.message);
      else {
        toast({ tone: "info", message: result.message });
        refresh();
      }
    });
  };

  /**
   * Say what kind of card this batch is (#1195).
   *
   * Two paths, and which one it takes is decided by whether anything has been cut yet — not by the
   * collector, who is answering one question either way. On an **uncut** batch the kind is a fact
   * and nothing else: the next review proposes under it. On a **cut** batch the tiles standing
   * there were found under the old kind, so this goes through the confirm dialog and out through
   * the ordinary re-cut. Either way nothing is uploaded again.
   */
  const changeKind = (batch: ScanBatchData, to: SheetKind) => {
    if (batch.kind === to) return;
    const sheet = batch.front;
    if (batch.tiles.length > 0 && !(batch.front?.purged ?? batch.back?.purged ?? false)) {
      setConfirm({
        kind: "sheetKind",
        batchNo: batch.batchNo,
        to,
        sheet: sheet ? editorSheetOf(batch, sheet) : null,
      });
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await setBatchKindAction(owner, batch.batchNo, to);
      if (result.status === "error") setError(result.message);
      else refresh();
    });
  };

  /** Delete the worked-through cards ticked in the dialog (#1218). The dialog is its own
   * confirmation — it carries the same warning the single-batch one does — and it stays open on a
   * refusal so the collector can see which card stopped it. */
  const deleteScans = (batchNos: number[]) => {
    setDeleteError(null);
    startTransition(async () => {
      const result = await deleteBatchesAction(owner, batchNos);
      if (result.status === "error") {
        setDeleteError(result.message);
        return;
      }
      setDeletingScans(false);
      refresh(true);
    });
  };

  const runConfirmed = () => {
    if (!confirm) return;
    const target = confirm;
    setConfirm(null);
    setError(null);
    startTransition(async () => {
      // The kind first, then the re-cut: the re-cut is what throws the old tiles away, and a
      // re-cut that ran before the kind landed would draw the card again under the very kind that
      // was wrong.
      if (target.kind === "sheetKind") {
        const set = await setBatchKindAction(owner, target.batchNo, target.to);
        if (set.status === "error") {
          setError(set.message);
          return;
        }
      }
      if (target.kind === "reviewRecut") {
        if (editor) await commitBoxes(editor, target.boxes);
        return;
      }
      if (target.kind === "removeBack") {
        const removed = await removeBackScanAction(owner, target.batchNo);
        if (removed.status === "error") {
          setError(removed.message);
          return;
        }
        // A copy may have lost its back picture, and those rows are the lot's copies list.
        refresh(true);
        // Replacing is the removal and then the ordinary back upload: the new back is prepared, cut
        // and paired exactly as one added to a batch that never had one.
        if (target.replaceWith) {
          upload(
            [target.replaceWith.file],
            "back",
            target.batchNo,
            target.replaceWith.turnover
          );
        }
        return;
      }
      const result =
        target.kind === "delete"
          ? await deleteBatchesAction(owner, [target.batchNo])
          : await recutBatchAction(owner, target.batchNo);
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      // A deleted card takes the scan name off every copy made from it (#1188), and those rows are
      // the lot's copies list, not this section.
      refresh(target.kind === "delete");
      // Straight back into the editor on the cut that was just thrown away, so the correction is
      // one box moved rather than a card redrawn.
      if (target.kind === "recut" && target.reopen) setEditor(target.reopen);
      // A kind change reopens on a **fresh proposal** instead, which is the whole point of it: the
      // previous boxes are the ones that were found the wrong way round.
      if (target.kind === "sheetKind" && target.sheet) void openProposed(target.sheet, null);
    });
  };

  /** Whether a drag carries files from the desktop — and not a tile being dragged onto its front
   * (#1555), which the strip handles and this must leave alone. */
  const carriesFiles = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");

  return (
    <section
      // **Dropping several scans onto the section adds them** (#1568), exactly as choosing them
      // does: each becomes a card of its own, in the order given.
      onDragOver={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!dropping) setDropping(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDropping(false);
      }}
      onDrop={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        setDropping(false);
        addCardScans(Array.from(e.dataTransfer.files));
      }}
      style={{
        border: dropping
          ? "1px dashed var(--color-accent)"
          : "1px solid var(--color-border)",
        borderRadius: "0.75rem",
        background: "var(--color-bg-elevated)",
        padding: open ? "0.75rem 1.25rem 1rem" : "0.625rem 1.25rem",
        display: "flex",
        flexDirection: "column",
        gap: open ? "0.75rem" : 0,
      }}
    >
      {/* **One header row.** The name and the caret on the left, what is inside in the middle, and
          the way to add a card on the right — the controls belong beside the heading rather than on
          a line of their own, which on a collapsed section is a band of nothing. */}
      <header style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            background: "none",
            border: "none",
            padding: 0,
            font: "inherit",
            color: "inherit",
            cursor: "pointer",
          }}
        >
          <Icon name={open ? "collapse" : "expand"} size="sm" />
          <Icon name="scan" size="sm" />
          <strong style={{ fontSize: "0.9375rem" }}>Card scans</strong>
        </button>
        {scanSheetCount > 0 && (
          <span style={CHIP}>
            {scanSheetCount} {scanSheetCount === 1 ? "scan" : "scans"}
          </span>
        )}
        {/* Scan tiles still waiting to become something (#566/#567), on the **order** rather than on
            a lot: a card holds pieces of any number of lots, so this is a fact about the parcel.
            Pressing it opens the section, because a filter over something nobody can see is a click
            that appears to do nothing. Closing a lot while they wait is still allowed — a tile has
            no catalogue price and so no weight in any cost split — which is what the close dialog
            says. */}
        {unidentifiedTileCount > 0 && (
          <FilterChip
            on={filter === "waiting"}
            hint={
              filter === "waiting"
                ? "Showing only the tiles still waiting — click to show every tile"
                : "Scan tiles not yet identified into copies — click to work through just those"
            }
            onClick={() => {
              setFilterChoice(filterChoice === "waiting" ? "all" : "waiting");
              // Pressing a filter opens the section: a filter over something nobody can see is a
              // click that appears to do nothing. Releasing one leaves it as it was.
              if (filter !== "waiting") setOpen(true);
            }}
          >
            <Icon name="scan" size="sm" /> {unidentifiedTileCount} tile
            {unidentifiedTileCount === 1 ? "" : "s"} unidentified
          </FilterChip>
        )}
        {/* **The parked pieces, gathered** (#597). Its own chip beside the waiting one rather than
            a number folded into it: both are outstanding work, but only one of them can be done at
            this desk, and a collector who has just sat down with the colour key wants exactly this
            set and no other. Same chip, same filter behaviour, different question. */}
        {parkedTileCount > 0 && (
          <FilterChip
            on={filter === "parked"}
            hint={
              filter === "parked"
                ? "Showing only the tiles parked to be checked — click to show every tile"
                : "Tiles set aside because the piece cannot be told apart from its picture — click to work through just those"
            }
            onClick={() => {
              setFilterChoice(filterChoice === "parked" ? "all" : "parked");
              // Pressing a filter opens the section: a filter over something nobody can see is a
              // click that appears to do nothing. Releasing one leaves it as it was.
              if (filter !== "parked") setOpen(true);
            }}
          >
            <Icon name="pause" size="sm" /> {parkedTileCount} to check
          </FilterChip>
        )}
        {/* **The pull list** (#853). The third chip, and the first one that is not about work left
            in the app: it exists for the minutes *after* a card is identified, when the collector
            picks the stockbook back up and takes out the pieces he rejected on this screen. Every
            tile it shows is one stamp to pull.

            Named *discarded* and not *rejected*, which is the word the request used: exactly one
            state ends up under it (`scan_tile.state = discarded`), that state is called discarded
            on the badge, on the tile, in the batch summary line and in the dialog that sets it, and
            a chip that renamed it would be the only place in the app using a second word for one
            thing. The hint is where the purpose is said.

            In the plain chip rather than the warning hue the other two wear: those mean *this needs
            you*, and a discard needs nobody — it is a decision already taken, and this chip is a way
            of reading it back. */}
        {discardedTileCount > 0 && (
          <FilterChip
            tone="plain"
            on={filter === "discarded"}
            hint={
              filter === "discarded"
                ? "Showing only the tiles you discarded — click to show every tile"
                : "Tiles you took out during identification — click to show just those, in card order, and pull them off the physical card"
            }
            onClick={() => {
              setFilterChoice(filterChoice === "discarded" ? "all" : "discarded");
              // Pressing a filter opens the section: a filter over something nobody can see is a
              // click that appears to do nothing. Releasing one leaves it as it was.
              if (filter !== "discarded") setOpen(true);
            }}
          >
            <Icon name="excluded" size="sm" /> {discardedTileCount} discarded
          </FilterChip>
        )}
        {/* **The cards cut with no editor** (#2164), counted as cards: each was cut from its
            detected boxes and is still to be looked at. In the *this needs you* hue, since a wrong
            box found now is a stamp not yet broken out of the stockbook. */}
        {unreviewedCutCount > 0 && (
          <FilterChip
            on={filter === "unreviewed"}
            hint={
              filter === "unreviewed"
                ? "Showing only the cards whose cut is not reviewed — click to show every card"
                : "Cards cut from their detected boxes without the editor — click to show just those"
            }
            onClick={() => {
              setFilterChoice(filterChoice === "unreviewed" ? "all" : "unreviewed");
              if (filter !== "unreviewed") setOpen(true);
            }}
          >
            <Icon name="scan" size="sm" /> {unreviewedCutCount}{" "}
            {unreviewedCutCount === 1 ? "cut" : "cuts"} not reviewed
          </FilterChip>
        )}
        {/* **Likely mark mistakes** (#3426): the tiles whose condition mark the AI's reads
            contradict, over every card. Red, because a wrong mark is about to become a wrong copy;
            opening it lists them with their answers. */}
        {open && (allChecks.mistakes > 0 || allChecks.toCheck > 0) && !reachesFinishedBatches(filter) && (
          <MarkMistakesChip
            counts={allChecks}
            wording="section"
            onClick={() => setMistakesFor({ batchNo: null })}
          />
        )}
        {/* **Sets in all scans** (#3418): the AI's sets over every card of the order, a set split
            over two cards one row. Only with more than one card to group — on one card it is that
            card's own band. Opening it opens the section. */}
        {allSetsText && !reachesFinishedBatches(filter) && (
          <AiSetsChip
            text={allSetsText}
            open={open && allSetsOpen}
            onToggle={() => {
              const next = !(open && allSetsOpen);
              setAllSetsOpen(next);
              if (next) setOpen(true);
              setAiHovered(null);
            }}
          />
        )}
        <span style={{ flex: 1 }} />
        {/* **Marks** (#3004) — every card's strip narrowed to the tiles still to be marked, or to
            the marked ones, while a card's condition is being marked. On the line, beside *View*, because it is used
            on every sitting. Each side counts what it would
            show, and a side that would show nothing retires to All by itself; the control is
            greyed out rather than hidden while no tile can be marked. Not over the pull list, whose
            tiles can no longer be marked. */}
        {open && scanSheetCount > 0 && !reachesFinishedBatches(filter) && (
          <Tooltip content="Show only the tiles still to be identified that have no condition marked, or only those that have one. Copies and discarded tiles cannot be marked, so they hide under either.">
            <Segmented<MarksFilter>
              inline
              label="Marks"
              value={marks}
              disabled={marksCounts.unmarked + marksCounts.marked === 0}
              onChange={(next) => patchScansUi({ marks: next })}
              options={[
                { value: "all", label: "All" },
                {
                  value: "unmarked",
                  label: <MarksOptionLabel text="Unmarked" count={marksCounts.unmarked} />,
                },
                {
                  value: "marked",
                  label: <MarksOptionLabel text="Marked" count={marksCounts.marked} />,
                },
                // Only while a red frame stands anywhere (#3426): an option that always counts
                // nothing would be one more word to read past on every sitting.
                ...(marksCounts.mistakes > 0
                  ? [
                      {
                        value: "mistakes" as const,
                        label: <MarksOptionLabel text="Mistakes" count={marksCounts.mistakes} />,
                      },
                    ]
                  : []),
              ]}
            />
          </Tooltip>
        )}
        {/* **Mark all unmarked, on every scan** (#2456) — a stockbook of MNH is many cards of one
            condition, and the per-card pick repeated on each of them is the same answer given nine
            times. The per-card rule over every card drawn (`sectionFill`), greyed out rather than
            hidden once nothing in view is unmarked, as the per-card one is. */}
        {open && fillAll.tileIds.length > 0 && !reachesFinishedBatches(filter) && (
          <TileMarkPicker
            collectionId={collectionId}
            targets={fillAll.marks}
            fill={{
              condition: fillAll.condition.tiles,
              certificate: fillAll.certificate.tiles,
              noun: ["tile", "tiles"],
            }}
            disabled={pending || detecting || nothingUnmarkedAnywhere}
            ariaLabel="Mark all unmarked tiles on every scan"
            hint={sectionUnmarkedHint(fillAll, {
              hiddenByChip: filtered || marksNarrowed,
              preparing: preparingCount,
            })}
            triggerStyle={smallButtonStyle({
              disabled: pending || detecting || nothingUnmarkedAnywhere,
            })}
            onPatch={(patch) => markTiles(fillAll.tileIds, patch, true)}
          >
            <Icon name="mark" size="sm" /> Mark all unmarked…
          </TileMarkPicker>
        )}
        {/* **View** (#3006): how large the tiles are (#1922) and which side they show (#2350), for
            every card at once — settings picked now and then, not on every card, so they sit in one
            labelled menu with the current answers ticked rather than as two switches on the line.
            Only while there is a strip to see. *Backs* is greyed out while no card has a back scan. */}
        {open && scanSheetCount > 0 && (
          <RowActionsMenu
            ariaLabel="How the tiles are shown"
            trigger={{
              icon: "visible",
              label: "View",
              style: smallButtonStyle({}),
              hint: "Tile size, and whether every card shows its fronts or its backs",
            }}
            actions={[
              ...SCAN_TILE_SIZES.map((size, i) => ({
                key: `size-${size}`,
                label: SCAN_TILE_SIZE_LABEL[size],
                heading: i === 0 ? "Tile size" : undefined,
                checked: tileSize === size,
                onSelect: () => setTileSize(size),
              })),
              ...TILE_SIDE_OPTIONS.map((o, i) => ({
                key: `side-${o.value}`,
                label: o.label,
                heading: i === 0 ? "Show" : undefined,
                separatorBefore: i === 0,
                checked: stripSides.side === o.value,
                disabled: o.value === "back" && !anyBack,
                hint: o.value === "back" && !anyBack ? "No card has a back scan yet" : undefined,
                onSelect: () => patchScansUi(withSectionSide(o.value)),
              })),
            ]}
          />
        )}
        {/* **Add card scans**, with its settings behind the ▾ (#3006). The button is still one click
            — a step in front of it would make the frequent path pay for the rare one (#587) — and
            the settings it uploads with are kept as before: the name of the next card (#587), what
            the files are (#2163), the scanner (only with more than one profile) and *Commit
            detected cuts* (#2164). Its tooltip says what is set. */}
        <AddCardScansButton
          busy={detecting}
          onFiles={addCardScans}
          label={newLabel}
          onLabel={setNewLabel}
          profiles={scanning.profiles}
          profileId={newProfileId}
          onProfile={setNewProfileId}
          addMode={addMode}
          onAddMode={setAddMode}
          quickCut={quickCut}
          quickCutDisabled={pending}
          onQuickCut={changeQuickCut}
        />
      </header>

      {!open ? null : (
        <>
      {error && <Banner tone="error">{error}</Banner>}
      {report && (
        <CutReportBanner
          collectionId={collectionId}
          report={report}
          onDismiss={() => setReport(null)}
        />
      )}

      {/* A stamp the auction description never listed (#567). The counterpart of a line marked
          *not delivered*: between them they say exactly how the parcel differed from what was bid
          on, which is information the collector wants rather than a discrepancy to smooth over. */}
      {undescribed > 0 && (
        <Banner tone="warning">
          {undescribed === 1
            ? "1 tile became a stamp that is on none of this auction lot's lines."
            : `${undescribed} tiles became stamps that are on none of this auction lot's lines.`}{" "}
          The parcel holds more than its description said.
        </Banner>
      )}

      {filter === "waiting" && (
        <Banner tone="info">Showing only the tiles still waiting to be identified.</Banner>
      )}
      {filter === "unreviewed" && (
        <Banner tone="info">
          Showing only the cards cut from their detected boxes without the editor. Review the cut to
          correct the boxes, or say the cut is fine.
        </Banner>
      )}
      {/* Worth a sentence rather than only a pressed chip: this is the list the collector came back
          for, and what it is *for* — one trip to the colour key instead of thirty — is the reason
          each of these pieces was left. The note each one carries is inside its own dialog. */}
      {filter === "parked" && (
        <Banner tone="info">
          Showing only the tiles parked to be checked. Each one carries the note you left about what
          to look for, and the stamps you narrowed it to — click it to read them, then identify it in
          one press or through the picker as any other tile.
        </Banner>
      )}
      {/* Says what the list is *for*, because that is the half the pictures cannot say: this is the
          card in your hands, not a report. It also names the two things that change while it is on
          — the finished cards come back, and the pictures stop receding — so neither reads as the
          screen having gone odd. */}
      {filter === "discarded" && (
        <Banner tone="info">
          Showing only the tiles you discarded, in the order they sit on the card — walk each batch
          left to right and take those pieces out of the stockbook. Cards you had finished with come
          back for this, and the pictures are shown at full strength so you can match them against
          what is in your hand. Click any tile to read why you discarded it, or to put it back in the
          queue.
        </Banner>
      )}

      {isLoading && <Muted>Loading scans…</Muted>}
      {isError && !data && (
        <LoadFailed onRetry={() => void refetch()} style={{ fontSize: "0.8125rem" }}>
          The scans could not be loaded.
        </LoadFailed>
      )}

      {/* Only scans on their way: they are in the panel until they are ready to cut (#2099). */}
      {!isLoading &&
        batches.length === 0 &&
        uploadCards.length === 0 &&
        (queued.length > 0 || preparingCount > 0) && (
          <Muted>The scans being added appear here as soon as each is ready to cut.</Muted>
        )}

      {!isLoading &&
        !(isError && !data) &&
        batches.length === 0 &&
        uploadCards.length === 0 &&
        queued.length === 0 &&
        preparingCount === 0 && (
        <Muted>
          No scans yet. Lay the stamps out on a black stockbook card, leaving about one perforation
          tooth of gap between them, and scan the whole card. Turn each stamp over in place and scan
          it again for the backs.
        </Muted>
      )}

      {/* **The way back to the batches that are set aside** (#583). It lives here, in the card's
          own body above the list, and not on the batches themselves: with every worked batch
          hidden there is no header left to hang it on, and a control that disappears along with
          what it reveals is a section that has quietly lost its only door.

          Suppressed under either narrowing chip (#597 added the second), each of which already
          hides the same batches for its own reason and says so in the banner above — two controls
          answering one question, one of them contradicting the other, is worse than the wall of
          headers.

          Not persisted, for the reason the collapse rule is not: which batches are worth looking
          at is a fact about the work. Reaching for the record of a card you finished last week is
          a deliberate act, and it should start from the same place every time. */}
      {doneCount > 0 && !filtered && (
        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
          <SetAsideToggle count={doneCount} shown={showDone} onToggle={() => setShowDone(!showDone)} />
          {/* **Several finished cards at once** (#1218), beside the count of them because piling
              up is the problem it answers. A dialog that names each card rather than ticks on the
              batch lines: a finished batch is folded shut or set aside altogether, and a delete
              should never reach a card the collector cannot currently read. */}
          <SmallButton
            onClick={() => {
              setDeleteError(null);
              setDeletingScans(true);
            }}
            disabled={pending || detecting}
            danger
          >
            <Icon name="delete" size="sm" /> Delete scans…
          </SmallButton>
        </div>
      )}

      {/* **One bar for the whole card, above the batches** (#596), the copy list's own arrangement
          (#571) and for the same reason: a run of one definitive can cross two cards of a parcel,
          and a bar per batch would make the collector answer once per card for one decision.
          It says how many copies it is about to create before anything is created, as every other
          bulk action on this screen does. */}
      {/* Never over the pull list (#853): every tile it shows has already reached an end and can
          take no identification, so a bar offering to identify a selection would be about squares
          that are not on screen. The selection itself is left alone — release the chip and it is
          still ticked, exactly where it was.

          Since #1020 that guard is doubly true rather than newly redundant, and it is kept for the
          half `selectedTiles` does not state: the count below is already narrowed to the tiles the
          chip is showing, and under the discards chip no tile in view can be identified at all, so
          it comes out empty on its own. What the condition still says is *why* — a bar over the
          pull list would be a bar over squares that reached an end, which is a fact about that chip
          rather than an arithmetic accident. */}
      {/* It is up while **anything** is ticked rather than while anything is in view: with every
          ticked square hidden it reads `0 of 3`, which is the only place those three are visible
          and the only way left to untick them. A bar that vanished would leave a selection nothing
          on screen could reach, coming back later with nothing to explain it (#1021 settled the
          same question one list over). */}
      {allSetsOpen && allSetsText && !reachesFinishedBatches(filter) && (
        <AiSetsBand
          collectionId={collectionId}
          scope={{ kind: "all", cards: aiCardCount }}
          tiles={allTiles}
          cardOf={tileCard}
          grouped={orderAiGroups}
          busy={pending || detecting}
          onIdentify={canIdentify ? identifyAiGroup : null}
          onHover={hoverAi}
        />
      )}

      {tickedTiles.length > 0 && !reachesFinishedBatches(filter) && (
        <TileSelectionBar
          collectionId={collectionId}
          count={selectedTiles.length}
          tickedCount={tickedTiles.length}
          marks={selectedTiles.map((t) => t.mark)}
          onMark={(patch) => markTiles(selectedTiles.map((t) => t.id), patch)}
          busy={pending || detecting}
          onOpen={() => setSelectionOpen(true)}
          onClear={() => setSelected(new Set())}
          stickyTop={stickyTop}
        />
      )}

      {drawnBatches.map((batch) => (
        <BatchSection
          key={batch.batchNo}
          batch={batch}
          collectionId={collectionId}
          filter={filter}
          marks={marks}
          // A batch is folded shut when it has no work left in it (`useBatchExpansion`), which is
          // true of nearly every batch the discards chip selects — so under it the batches it chose
          // are drawn open and lose their caret (#853). The rule is not overruled and nothing is
          // written to the remembered choices: releasing the chip leaves every batch exactly as
          // folded as it was.
          pinnedOpen={reachesFinishedBatches(filter)}
          expanded={expansion.isExpanded(batch)}
          onToggleExpanded={() => expansion.toggle(batch)}
          side={cardSide(stripSides, batch.batchNo)}
          onSetSide={(side) => patchScansUi(withCardSide(stripSides, batch.batchNo, side))}
          onOpenTile={setTileId}
          onOpenMistakes={() => setMistakesFor({ batchNo: batch.batchNo })}
          arrivedTileId={arrivedTileId}
          selected={live}
          tickOrdinals={tickOrdinals}
          onToggleTile={(id) => setSelected((s) => toggleTile(s, id))}
          // The whole batch, and the chip that says how much of it is on screen (#863): a box
          // over "everything here" means everything the filter is showing, so a press under the
          // *waiting* chip cannot tick — or untick — the parked pieces it is hiding.
          onToggleBatchSelection={() =>
            setSelected((s) => toggleBatch(s, batch.tiles, filter, marks))
          }
          busy={pending || detecting}
          detecting={detecting}
          onReview={(sheet, frontTileCount) => void openProposed(sheet, frontTileCount)}
          lastBackTurnover={lastBackTurnover}
          backOnItsWay={
            queued.some(
              (q) =>
                q.side === "back" &&
                q.state !== "refused" &&
                (q.batchNo === batch.batchNo ||
                  // A back sent with its front (#2163) and still in this tab's queue: its card is
                  // the one the front's upload became.
                  (q.frontUploadId != null &&
                    batch.front != null &&
                    (data?.uploads ?? []).some(
                      (u) => u.id === q.frontUploadId && u.sheetId === batch.front?.id
                    )))
            ) ||
            uploadCards.some(
              (c) =>
                c.side === "back" &&
                c.batchNo === batch.batchNo &&
                (c.status === "queued" || c.status === "preparing")
            )
          }
          onUploadBack={(f, turnover) => upload([f], "back", batch.batchNo, turnover)}
          onSetTurnover={(to) => changeTurnover(batch.batchNo, to)}
          onRecut={(reopen) => setConfirm({ kind: "recut", batchNo: batch.batchNo, reopen })}
          onReviewCut={(target) => {
            setError(null);
            setEditor(target);
          }}
          onAcceptCut={() => acceptCut(batch.batchNo)}
          onDelete={() => setConfirm({ kind: "delete", batchNo: batch.batchNo })}
          onRemoveBack={() =>
            setConfirm({ kind: "removeBack", batchNo: batch.batchNo, replaceWith: null })
          }
          onReplaceBack={(file) =>
            setConfirm({
              kind: "removeBack",
              batchNo: batch.batchNo,
              // Made the way the back it replaces was: a second scan of the same card on the same
              // scanner is the usual reason, and the select stays on the batch to change it after.
              replaceWith: { file, turnover: batch.back?.turnover ?? lastBackTurnover },
            })
          }
          onRename={(label) => rename(batch.batchNo, label)}
          ai={data?.ai ?? null}
          onSuggestWaiting={suggestWaiting}
          onSuggestWaitingNoHurry={suggestWaitingNoHurry}
          markCheckOn={data?.conditionCheck != null}
          onCheckMarks={checkMarks}
          onIdentifyAiGroup={canIdentify ? identifyAiGroup : null}
          orderAiGroups={orderAiGroups}
          orderTiles={allTiles}
          tileCard={tileCard}
          aiHovered={aiHovered}
          onAiHover={hoverAi}
          onSetKind={(kind) => changeKind(batch, kind)}
          onPair={pair}
          onMark={markTiles}
          onTileKey={onTileKey}
        />
      ))}

      {/* Scans that did not become cards (#1567, #1568), under the batches (#1826) — batches read
          oldest first, and these are the newest of all. What is still on its way is in the panel of
          scans being added (#2099). */}
      {uploadCards.map((card) => (
        <PreparingScanCard
          key={card.id}
          card={card}
          busy={pending}
          onRetry={() => void retryPreparation(card)}
          onUploadAnyway={() => void uploadAnyway(card)}
          onDiscard={() => void discardPreparation(card)}
          duplicateHref={
            card.duplicateOf ? `/c/${collectionSlug}/purchases/${card.duplicateOf.purchaseId}` : null
          }
        />
      ))}
      {/* The header's *Add card scans* again, under the last scan (#1826): a stack is scanned in
          order, so the next card goes where the eye already is.
          The same button — the name and the profile in the header apply to it as well. With nothing
          listed yet the header's is the only one, a second one under the empty note being the same
          button twice in one glance. */}
      {(batches.length > 0 || uploadCards.length > 0 || queued.length > 0) && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <UploadButton
            label="Add card scans"
            busy={detecting}
            busyLabel="Finding the stamps…"
            multiple
            onFiles={addCardScans}
          />
        </div>
      )}

      {dialogTiles.length > 0 && (
        <TileIdentifyDialog
          collectionId={collectionId}
          areas={areas}
          scanning={scanning}
          purchaseId={purchaseId}
          // One tile, or the ticked run — one dialog either way (#596), with the sides worked out
          // here: `ScanSheetData` already answers both questions the deep look asks (which scan, and
          // whether the retention sweep has taken it, #578), and a run can cross two cards of the
          // parcel, so nothing downstream could derive them from one pair of sheets.
          tiles={dialogTiles}
          canIdentify={canIdentify}
          ai={data?.ai ?? null}
          fromAuction={fromAuction}
          // The copies list searches internal numbers, so a copy's own number is the address that
          // reaches it (#268) — the same route "Go to purchase" takes in the other direction. It
          // rides into the dialog now rather than onto the tile (#584): the tile no longer goes
          // anywhere, and *Open copy* inside is where the address is needed.
          copyHref={
            openTile?.state === "consumed" && openTile.item
              ? `/c/${collectionSlug}/inventory?search=${openTile.item.itemNo}`
              : null
          }
          onIdentifyNew={(pieces) => {
            // The order panel takes it from here: the picker and the condition dialog are the ones
            // every other intake goes through, and a second pair of them would be a second set of
            // remembered choices. The pieces ride along so they stay on screen for all of it
            // (#592) — this dialog is where they were worked out, and the only place they are free.
            closeDialog();
            onIdentifyTiles(pieces);
          }}
          // A cover or a fragment (#2401) — the same handover, into the chain's piece mode.
          onIdentifyAsPiece={(pieces) => {
            closeDialog();
            onIdentifyAsPiece(pieces);
          }}
          // A candidate off the shortlist, or the parent offered in its place (#607) — the same
          // handover with the picker's answer already given, so the chain resumes at the condition
          // step.
          onIdentifyAs={(pick, pieces) => {
            // *Back* on the step this leads to returns here (#3236) — the same tile, or the same
            // ticked run, which closing leaves ticked — since the pick was made here and the
            // picker was never seen.
            const reopenTileId = selectionOpen ? null : tileId;
            closeDialog();
            onIdentifyTiles(pieces, pick, () => {
              if (reopenTileId) setTileId(reopenTileId);
              else setSelectionOpen(true);
            });
          }}
          // The correction leaves this dialog the way every identification does — the chain it opens
          // shows the piece the whole way, so keeping the tile dialog under it would be the same
          // picture twice.
          onReidentify={(piece, copy) => {
            closeDialog();
            onReidentifyTile(piece, copy);
          }}
          // A set, not a run of duplicates (#1220): the pieces take the checklist's stamps in the
          // order they were ticked, which is already the order the dialog holds them in (#2526).
          onIdentifyIssueRun={(pieces, on) => {
            closeDialog();
            onIdentifyIssueRun(pieces, on);
          }}
          // What has already been identified on this screen (#757) — derived here, where the batches
          // are, rather than fetched by the dialog: a consumed tile carries the whole of what it
          // became, so the strip's own read already answers this and a second one would be a second
          // answer to it. Re-derived on every refetch, which is how a copy created a moment ago
          // reaches the top of the list.
          history={history}
          // The same handover, minus the picker (#757, #595 before it) — the panel drops these
          // pieces straight onto the condition step with that identification's answers in the
          // fields.
          onRepeat={(answers, pieces) => {
            closeDialog();
            onRepeatIdentification(answers, pieces);
          }}
          onDone={(touchedCopy) => settleOutcome(touchedCopy, true)}
          // Parking and its note (#597) leave the dialog where it is: the tiles are re-derived from
          // the refetch, so they come back parked with the note box already in front of the
          // collector who has the doubt in mind this second.
          onChanged={(touchedCopy) => settleOutcome(touchedCopy, false)}
          // A tile whose perforation says it is another stamp (#3806): unticked, as its box would.
          onUntick={(id) => setSelected((s) => toggleTile(s, id))}
          onClose={closeDialog}
        />
      )}

      {editor && (
        <ScanCutEditor
          // Remounted per sheet, so the boxes it opens with are re-read rather than carried over
          // from the last card reviewed.
          key={`${editor.sheet.id}:${editor.initialBoxes.length}`}
          collectionId={collectionId}
          sheet={editor.sheet}
          lockedBoxes={lockedBoxesOf(
            batches.find((b) => b.batchNo === editor.sheet.batchNo) ?? null,
            editor.sheet.side
          )}
          initialBoxes={editor.initialBoxes}
          frontTileCount={editor.frontTileCount}
          committing={pending}
          error={error}
          onCommit={commit}
          onAccept={editor.review ? () => acceptCut(editor.review!.batchNo) : undefined}
          onClose={() => {
            setEditor(null);
            setError(null);
            // Cancelling is "not these now": the cards that became ready behind it wait as cards.
            readyToCut.current = [];
          }}
        />
      )}

      {confirm && (
        <ConfirmDialog
          title={
            confirm.kind === "sheetKind"
              ? `Cut this batch as ${confirm.to === "album" ? "an album page" : "a stockbook card"}?`
              : confirm.kind === "recut" || confirm.kind === "reviewRecut"
                ? "Re-cut this batch?"
                : confirm.kind === "removeBack"
                  ? confirm.replaceWith
                    ? "Replace this batch's back scan?"
                    : "Remove this batch's back scan?"
                  : "Delete this batch?"
          }
          actionLabel={
            confirm.kind === "sheetKind"
              ? "Change and re-cut"
              : confirm.kind === "recut" || confirm.kind === "reviewRecut"
                ? "Re-cut"
                : confirm.kind === "removeBack"
                  ? confirm.replaceWith
                    ? "Replace"
                    : "Remove"
                  : "Delete"
          }
          isPending={pending}
          message={
            confirm.kind === "sheetKind" ? (
              <>
                The stamps are found a different way on the two kinds of card, so this batch&rsquo;s
                tiles and their images are thrown away and the scan is cut again. The scans
                themselves are kept — nothing has to be scanned a second time.
                {discardedInBatch(batches, confirm.batchNo) > 0 && (
                  <>
                    {" "}
                    <strong>
                      {discardedInBatch(batches, confirm.batchNo)} discarded tile
                      {discardedInBatch(batches, confirm.batchNo) === 1 ? "" : "s"}
                    </strong>{" "}
                    and their notes go with them — the only record of what the parcel held.
                  </>
                )}
              </>
            ) : confirm.kind === "recut" || confirm.kind === "reviewRecut" ? (
              <>
                The batch&rsquo;s tiles and their images are thrown away. The scans themselves are
                kept, so the cut can be drawn again over the same card.
                {/* The copies stay (#2055): said, because "the tiles are thrown away" would
                    otherwise read as taking them too. */}
                {copiesInBatch(batches, confirm.batchNo) > 0 && (
                  <>
                    {" "}
                    The{" "}
                    <strong>
                      {copiesInBatch(batches, confirm.batchNo)} tile
                      {copiesInBatch(batches, confirm.batchNo) === 1 ? "" : "s"} that became copies
                    </strong>{" "}
                    stay as they are, with their images and numbers; their boxes are locked.
                  </>
                )}
                {/* Named rather than assumed: a discarded tile is the record of something the
                    parcel held and nothing else keeps it (#567). Re-cutting is still allowed —
                    the card is being drawn again, discards included — but not silently. */}
                {discardedInBatch(batches, confirm.batchNo) > 0 && (
                  <>
                    {" "}
                    <strong>
                      {discardedInBatch(batches, confirm.batchNo)} discarded tile
                      {discardedInBatch(batches, confirm.batchNo) === 1 ? "" : "s"}
                    </strong>{" "}
                    and their notes go with them — the only record of what the parcel held.
                  </>
                )}
              </>
            ) : confirm.kind === "removeBack" ? (
              <BackRemovalMessage
                batch={batches.find((b) => b.batchNo === confirm.batchNo) ?? null}
                replacing={confirm.replaceWith?.file.name ?? null}
              />
            ) : (
              <DeletionMessage
                batches={batches.filter((b) => b.batchNo === confirm.batchNo)}
              />
            )
          }
          onConfirm={runConfirmed}
          onClose={() => setConfirm(null)}
        />
      )}

      {mistakesFor && (
        <MarkMistakesDialog
          collectionId={collectionId}
          title={
            mistakesFor.batchNo == null
              ? "Likely mark mistakes"
              : `Likely mark mistakes · Batch ${mistakesFor.batchNo}`
          }
          rows={markMistakeRows(batches, mistakesFor.batchNo)}
          onShow={(id) => {
            setMistakesFor(null);
            setTileId(id);
          }}
          onClose={() => setMistakesFor(null)}
        />
      )}

      {deletingScans && (
        <DeleteScansDialog
          batches={batches.filter((b) => b.doneAt != null)}
          busy={pending}
          error={deleteError}
          onDelete={deleteScans}
          onClose={() => setDeletingScans(false)}
        />
      )}
        </>
      )}

      {/* The pairs to check (#2163), outside the open section on purpose (#2348): the header's *Add
          card scans* is in view while the section is collapsed, and the files chosen there must
          still show their pairs — the section is left folded as it was. */}
      {pairingFiles && (
        <AlternatingPairsDialog
          files={pairingFiles}
          lastBackTurnover={lastBackTurnover}
          dpi={scanning.profiles.find((p) => p.id === newProfileId)?.nominalDpi ?? null}
          onAdd={uploadPairs}
          onClose={() => setPairingFiles(null)}
        />
      )}
    </section>
  );
}

/**
 * Which batches are open (#583) — **derived from the work, never remembered.**
 *
 * A stockbook of five hundred pieces is a dozen cards or more, so after a week the section is
 * mostly strips nobody needs to look at any more. A worked-through batch therefore collapses to its
 * header line — it does not *disappear*: the strip is the record of a card that came in, position
 * *n* on screen was position *n* on the card, and a batch that vanished when finished would take
 * that record with it. So it stays openable, and opens on every tile it ever held.
 *
 * The rule reads **`ScanSheet.batchDoneAt`** (#567), which is stamped when the last tile of a batch
 * leaves `unidentified` and cleared when a discard is put back or the batch is re-cut. Nothing here
 * recomputes "no tile is still waiting" beside it: two rules for one question is how the header and
 * the layout come to disagree about whether a card is finished.
 *
 * Neither shared expansion hook fits, which is why this one is local:
 *
 *  - `useCardExpansion` (#382) is collapsed-by-default plus "a card that appears while the screen is
 *    open opens itself". Here the baseline is the opposite — a batch with work left in it is open —
 *    and it is a fact about the batch, not about when it turned up.
 *  - `useGroupExpansion` (#538) carries one mode for the whole list. Here every batch answers for
 *    itself.
 *
 * Toggles are held as **explicit choices**, not as a XOR against the default: a collector who opens
 * a finished batch and then puts one of its discards back has said "keep this open", and flipping it
 * shut because the derived default moved underneath would be the app arguing with them. A batch
 * finished while the screen is open and never touched here does fold itself away — that is the rule
 * working, and the caret is one click.
 *
 * Storing the **choices** rather than the resulting open set is what lets this survive a reload
 * without going stale: a batch finished since the last sitting folds away on its own, because the
 * default moved and nothing was ever recorded against it, while a batch the collector deliberately
 * kept open is still open. An open set would have frozen last week's defaults into the entry.
 */
function useBatchExpansion(
  choices: Record<string, boolean>,
  setChoices: (next: Record<string, boolean>) => void
) {
  const isExpanded = (batch: ScanBatchData) =>
    choices[String(batch.batchNo)] ?? batch.doneAt == null;
  return {
    isExpanded,
    toggle: (batch: ScanBatchData) =>
      setChoices({ ...choices, [String(batch.batchNo)]: !isExpanded(batch) }),
  };
}

/**
 * The door back to the batches that have been set aside (#583).
 *
 * Worded as a **count of what is there**, not as a filter that is on — "12 worked-through batches"
 * is a fact about the parcel and reads as one whether or not they happen to be showing, whereas
 * *Hide finished* would leave a collector who has never pressed it wondering what it is hiding.
 * The caret is the same one the batches themselves open on, one level up.
 */
function SetAsideToggle({
  count,
  shown,
  onToggle,
}: {
  count: number;
  shown: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.375rem",
        alignSelf: "flex-start",
        padding: "0.25rem 0.5rem",
        marginLeft: "-0.5rem",
        background: "none",
        border: "none",
        borderRadius: "0.375rem",
        font: "inherit",
        fontSize: "0.8125rem",
        color: "var(--color-text-muted)",
        cursor: "pointer",
      }}
    >
      <Icon name={shown ? "collapse" : "expand"} size="sm" />
      {count} worked-through {count === 1 ? "batch" : "batches"}
      <span style={{ color: "var(--color-text-secondary)" }}>{shown ? "— hide" : "— show"}</span>
    </button>
  );
}

/**
 * What deleting card scans does, said before it is done (#1218) — one wording for the single
 * batch's confirmation and the several-cards dialog, which describe the same act.
 *
 * Three things it must say, because the card image is a **source**: that it is permanent, that
 * nothing can be cut from the card again, and — whenever copies were made from it — that those copies
 * and their photos are kept. The discards are named too, as a re-cut's warning names them: for a
 * sight-unseen stockbook they are the only record of what the parcel held.
 */
function DeletionMessage({ batches }: { batches: ScanBatchData[] }) {
  const one = batches.length === 1;
  const it = one ? "it" : "them";
  let copies = 0;
  let discarded = 0;
  for (const b of batches) {
    const d = batchDeletion(b.tiles);
    copies += d.copies;
    discarded += d.discarded;
  }
  // Re-cutting is the better answer only while there is still a card to cut and nothing has been
  // made from it — the one case the old warning was written for.
  const recuttable =
    one &&
    copies === 0 &&
    batches[0].tiles.length > 0 &&
    !(batches[0].front?.purged ?? false) &&
    !(batches[0].back?.purged ?? false);
  return (
    <>
      {one ? "The card scan and its tiles are" : `These ${batches.length} card scans and their tiles are`}{" "}
      <strong>deleted permanently</strong>. Nothing can be cut from {it} again, and a stockbook that
      has been broken up cannot be scanned again.
      {copies > 0 && (
        <>
          {" "}
          <strong>
            The {copies === 1 ? "copy" : `${copies} copies`} made from {it}{" "}
            {copies === 1 ? "is" : "are"} kept
          </strong>
          , with all {copies === 1 ? "its" : "their"} photos — {copies === 1 ? "it" : "they"} simply
          stop{copies === 1 ? "s" : ""} naming a scan.
        </>
      )}
      {discarded > 0 && (
        <>
          {" "}
          <strong>
            {discarded} discarded tile{discarded === 1 ? "" : "s"}
          </strong>{" "}
          and their notes go with {it} — the only record of what the parcel held.
        </>
      )}
      {recuttable && " Re-cut instead if the cut is what was wrong."}
    </>
  );
}

/**
 * What removing — or replacing — a batch's back scan does, said before it is done (#1915).
 *
 * **The copies come first**, by name: they are the one thing outside the card that changes, and a
 * picture taken off a copy is the part a collector could not guess from the batch line. Then what
 * happens on the card — backs off their tiles, the fronts and everything known about them kept — and
 * that the scan itself is deleted.
 */
function BackRemovalMessage({
  batch,
  replacing,
}: {
  batch: ScanBatchData | null;
  /** The new file's name when this is a replacement, else null. */
  replacing: string | null;
}) {
  const back = batch?.back ?? null;
  const tiles = batch?.tiles ?? [];
  const copies = back ? tiles.filter((t) => t.item?.backPhotoSheetId === back.id) : [];
  const paired = tiles.filter((t) => t.frontBox != null && t.backBox != null).length;
  const backOnly = tiles.filter((t) => t.frontBox == null).length;
  return (
    <>
      {copies.length > 0 && (
        <span style={{ display: "block", marginBottom: "0.5rem" }}>
          <strong>
            {copies.length === 1 ? "This copy loses" : `These ${copies.length} copies lose`} the
            back picture this scan gave {copies.length === 1 ? "it" : "them"}:
          </strong>{" "}
          {copies
            .map(
              (t) =>
                `copy ${formatItemNo(t.item!.itemNo)} (tile ${t.position + 1}` +
                (t.item!.stampName ? `, ${t.item!.stampName})` : ")")
            )
            .join("; ")}
          . Nothing else about {copies.length === 1 ? "it" : "them"} changes.
        </span>
      )}
      {paired > 0
        ? `${paired === 1 ? "The back comes off the tile it is on" : `The backs come off the ${paired} tiles they are on`}; each keeps its front, its identification and its marks. `
        : "The front scan, its cut and its tiles stay as they are. "}
      {backOnly > 0 && (
        <>
          <strong>
            {backOnly} {backOnly === 1 ? "back" : "backs"} on no tile
          </strong>{" "}
          {backOnly === 1 ? "goes" : "go"} with the scan, with any mark given on{" "}
          {backOnly === 1 ? "it" : "them"}.{" "}
        </>
      )}
      The back scan is <strong>deleted permanently</strong>.
      {replacing != null && (
        <>
          {" "}
          <strong>{replacing}</strong> is then added as the back and cut, and its backs pair with the
          fronts as any back does.
        </>
      )}
    </>
  );
}

/**
 * Delete several worked-through card scans in one decision (#1218), laid out as a table (#2948).
 *
 * Offers only batches that are finished with — the same `doneAt` the *worked-through* count reads,
 * so the dialog lists exactly the cards that count is counting. Nothing is ticked when it opens: a
 * deletion that cannot be undone is chosen card by card, or all at once on purpose, never accepted by
 * default. Each card is named the way its batch line names it, since a folded or set-aside batch
 * is not on screen to be recognised from.
 *
 * #2948 split the list by whether the scan is still stored. A card the retention sweep (#578) has
 * already emptied is still deletable — its row, tiles and discard notes are what is left — but
 * deleting it frees nothing, and on a purchase of a few dozen cards those lines buried the few worth
 * acting on. So the dialog opens on the stored ones and keeps the rest one switch away; ticks are
 * kept across views, and the button and the warning count every ticked card, seen or not. The
 * header box ticks the **current view** only, which is what the collector is looking at.
 */
function DeleteScansDialog({
  batches,
  busy,
  error,
  onDelete,
  onClose,
}: {
  batches: ScanBatchData[];
  busy: boolean;
  error: string | null;
  onDelete: (batchNos: number[]) => void;
  onClose: () => void;
}) {
  const purgedOf = (b: ScanBatchData) =>
    (b.front?.purged ?? false) || (b.back?.purged ?? false);
  const [view, setView] = useState<ScanDeletionView>(() =>
    initialScanDeletionView(batches.map(purgedOf)),
  );
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [anchor, setAnchor] = useState<number | null>(null);
  const storedCount = batches.filter((b) => !purgedOf(b)).length;
  const purgedCount = batches.length - storedCount;
  const visible = batches.filter(
    (b) => view === "all" || scanDeletionViewOf(purgedOf(b)) === view,
  );
  const visibleNos = visible.map((b) => b.batchNo);
  const chosen = batches.filter((b) => ticked.has(b.batchNo));
  const tickedVisible = visible.filter((b) => ticked.has(b.batchNo)).length;
  const allState: TileBoxState =
    tickedVisible === 0
      ? "off"
      : tickedVisible === visible.length
        ? "on"
        : "partial";
  const tickRow = (batchNo: number, shift: boolean) => {
    setTicked((s) => {
      const next = new Set(s);
      if (shift && anchor != null) {
        // A range takes the clicked row's new state, the way a file list's Shift+click does.
        const on = !s.has(batchNo);
        for (const n of tickRange(visibleNos, anchor, batchNo)) {
          if (on) next.add(n);
          else next.delete(n);
        }
      } else if (next.has(batchNo)) next.delete(batchNo);
      else next.add(batchNo);
      return next;
    });
    setAnchor(batchNo);
  };
  const toggleVisible = () =>
    setTicked((s) => {
      const next = new Set(s);
      for (const n of visibleNos) {
        if (allState === "on") next.delete(n);
        else next.add(n);
      }
      return next;
    });

  const cell: React.CSSProperties = {
    padding: "0.3rem 0.5rem",
    borderTop: "1px solid var(--color-border)",
    whiteSpace: "nowrap",
  };
  const num: React.CSSProperties = {
    ...cell,
    textAlign: "right",
    fontVariantNumeric: "tabular-nums",
  };
  const head: React.CSSProperties = {
    position: "sticky",
    top: 0,
    zIndex: 1,
    background: "var(--color-bg-page)",
    padding: "0.4rem 0.5rem",
    fontSize: "0.75rem",
    fontWeight: 600,
    color: "var(--color-text-muted)",
    textAlign: "left",
    whiteSpace: "nowrap",
  };
  const muted = { color: "var(--color-text-muted)" };

  return (
    <DialogShell
      title="Delete worked-through card scans"
      onClose={onClose}
      maxWidth="42rem"
    >
      <DialogBody>
        <div
          style={{ display: "flex", flexDirection: "column", gap: "0.625rem" }}
        >
          <div>
            <Segmented<ScanDeletionView>
              value={view}
              onChange={(v) => {
                setView(v);
                setAnchor(null);
              }}
              disabled={busy}
              options={[
                {
                  value: "stored",
                  label: (
                    <>
                      Scan stored{" "}
                      <span style={{ opacity: 0.75 }}>{storedCount}</span>
                    </>
                  ),
                },
                {
                  value: "purged",
                  label: (
                    <>
                      Scan already deleted{" "}
                      <span style={{ opacity: 0.75 }}>{purgedCount}</span>
                    </>
                  ),
                },
                {
                  value: "all",
                  label: (
                    <>
                      All{" "}
                      <span style={{ opacity: 0.75 }}>{batches.length}</span>
                    </>
                  ),
                },
              ]}
            />
          </div>
          <p style={{ margin: 0, fontSize: "0.8125rem", ...muted }}>
            {view === "purged"
              ? "The retention sweep already removed these scans, so deleting them frees no space. It removes what is left: the batch record, its tiles, and the discarded tiles with their notes."
              : "Finished cards only. A card with a tile still waiting stays until it is finished."}
          </p>
          {visible.length === 0 ? (
            <p style={{ margin: 0, fontSize: "0.8125rem", ...muted }}>
              No cards in this view.
            </p>
          ) : (
            <div
              style={{
                border: "1px solid var(--color-border)",
                borderRadius: "0.5rem",
                maxHeight: "min(26rem, 50vh)",
                overflowY: "auto",
              }}
            >
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: "0.8125rem",
                }}
              >
                <thead>
                  <tr>
                    <th style={{ ...head, width: "2rem" }}>
                      <TickBox
                        state={allState}
                        label={
                          allState === "on"
                            ? "Untick every card shown"
                            : "Tick every card shown"
                        }
                        disabled={busy}
                        onToggle={toggleVisible}
                      />
                    </th>
                    <th style={head}>Batch</th>
                    <th style={head}>Card</th>
                    <th style={{ ...head, textAlign: "right" }}>Tiles</th>
                    <th style={{ ...head, textAlign: "right" }}>Copies</th>
                    <th style={{ ...head, textAlign: "right" }}>Discarded</th>
                    <th style={head}>Done</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((b) => {
                    const d = batchDeletion(b.tiles);
                    const on = ticked.has(b.batchNo);
                    return (
                      <tr
                        key={b.batchNo}
                        onClick={(e) => {
                          if (busy) return;
                          // Shift+click would otherwise select the row's text as well.
                          if (e.shiftKey)
                            window.getSelection()?.removeAllRanges();
                          tickRow(b.batchNo, e.shiftKey);
                        }}
                        style={{
                          cursor: busy ? "default" : "pointer",
                          background: on
                            ? "var(--color-error-soft)"
                            : undefined,
                        }}
                      >
                        <td style={cell}>
                          <TickBox
                            state={on ? "on" : "off"}
                            label={`Delete the scan of batch ${b.batchNo}`}
                            disabled={busy}
                            onToggle={() => tickRow(b.batchNo, false)}
                          />
                        </td>
                        <td style={{ ...cell, fontWeight: 600 }}>
                          {b.batchNo}
                        </td>
                        <td style={cell}>
                          {b.label ?? <span style={muted}>—</span>}
                        </td>
                        <td style={num}>{b.tiles.length}</td>
                        <td style={num}>
                          {d.copies > 0 ? (
                            d.copies
                          ) : (
                            <span style={muted}>–</span>
                          )}
                        </td>
                        <td style={num}>
                          {d.discarded > 0 ? (
                            d.discarded
                          ) : (
                            <span style={muted}>–</span>
                          )}
                        </td>
                        <td style={cell}>
                          {b.doneAt?.slice(0, 10)}
                          {view === "all" && purgedOf(b) && (
                            <span
                              style={{
                                marginLeft: "0.5rem",
                                fontSize: "0.6875rem",
                                padding: "0.05rem 0.4rem",
                                borderRadius: "999px",
                                background: "var(--color-tag-slate-soft)",
                                color: "var(--color-tag-slate)",
                              }}
                            >
                              scan deleted
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {chosen.length > 0 && (
            <p
              style={{
                margin: 0,
                fontSize: "0.8125rem",
                lineHeight: 1.55,
                padding: "0.5rem 0.75rem",
                borderRadius: "0.5rem",
                border: "1px solid var(--color-error-border)",
                background: "var(--color-error-soft)",
              }}
            >
              <DeletionMessage batches={chosen} />
            </p>
          )}
        </div>
      </DialogBody>
      <DialogActions
        variant="destructive"
        actionLabel={
          chosen.length === 0
            ? "Delete"
            : `Delete ${chosen.length} ${chosen.length === 1 ? "scan" : "scans"}`
        }
        disabled={busy || chosen.length === 0}
        cancelDisabled={busy}
        error={error}
        onCancel={onClose}
        onAction={() => onDelete(chosen.map((b) => b.batchNo))}
      />
    </DialogShell>
  );
}

/** What the cut editor needs to know about one sheet: the sheet's own dimensions, plus which batch
 * and side it is. Module-level because two places build it — the batch's own buttons, and a kind
 * change, which reopens the editor from outside the batch it is about (#1195). */
function editorSheetOf(batch: ScanBatchData, sheet: ScanSheetData): ScanCutEditorSheet {
  return {
    id: sheet.id,
    side: sheet.side,
    batchNo: batch.batchNo,
    width: sheet.width,
    height: sheet.height,
    viewWidth: sheet.viewWidth,
    viewHeight: sheet.viewHeight,
  };
}

/** What a kind of card is called on screen. One place, because it is said on the batch line, in the
 * chip that changes it and in the dialog that warns what changing it costs. */
const KIND_LABEL: Record<SheetKind, string> = {
  stockbook: "Stockbook card",
  album: "Album page",
};

/** How many of a batch's tiles became copies — what a re-cut keeps (#2055). */
function copiesInBatch(batches: ScanBatchData[], batchNo: number): number {
  return batches.find((b) => b.batchNo === batchNo)?.tiles.filter(isLockedTile).length ?? 0;
}

/** The copies' boxes on one side of a batch (#2055) — locked in the cut editor, never edited. */
function lockedBoxesOf(batch: ScanBatchData | null, side: "front" | "back"): ScanCutLockedBox[] {
  return (batch?.tiles ?? []).filter(isLockedTile).flatMap((t) => {
    const box = side === "back" ? t.backBox : t.frontBox;
    return box ? [{ box, number: scanTileNumber(t.position) }] : [];
  });
}

/** How many front tiles a back cut pairs with: those still without a back. On a fresh card that is
 * every one; after a re-cut around copies (#2055) the copies that kept a back are not looking. */
function frontsAwaitingBack(batch: ScanBatchData): number {
  return batch.tiles.filter((t) => t.frontBox != null && t.backBox == null).length;
}

/** How many of a batch's tiles were discarded — what a re-cut is about to take with it. */
function discardedInBatch(batches: ScanBatchData[], batchNo: number): number {
  return (
    batches.find((b) => b.batchNo === batchNo)?.tiles.filter((t) => t.state === "discarded")
      .length ?? 0
  );
}

// ── One batch ────────────────────────────────────────────────────────────────────────────────

function BatchSection({
  batch,
  collectionId,
  filter,
  marks,
  pinnedOpen,
  expanded,
  onToggleExpanded,
  side,
  onSetSide,
  onOpenTile,
  onOpenMistakes,
  arrivedTileId,
  selected,
  tickOrdinals,
  onToggleTile,
  onToggleBatchSelection,
  busy,
  detecting,
  onReview,
  lastBackTurnover,
  backOnItsWay,
  onUploadBack,
  onSetTurnover,
  onRecut,
  onReviewCut,
  onAcceptCut,
  onDelete,
  onRemoveBack,
  onReplaceBack,
  onRename,
  ai,
  onSuggestWaiting,
  onSuggestWaitingNoHurry,
  markCheckOn,
  onCheckMarks,
  onIdentifyAiGroup,
  orderAiGroups,
  orderTiles,
  tileCard,
  aiHovered,
  onAiHover,
  onSetKind,
  onPair,
  onMark,
  onTileKey,
}: {
  batch: ScanBatchData;
  collectionId: string;
  /** What the whole card is narrowed to, applied to this batch's tiles. */
  filter: TileFilter;
  /** The Marks filter (#3004), ANDed with `filter`. */
  marks: MarksFilter;
  /** Held open regardless of `expanded`, with no caret (#853). The discards chip selects batches
   * that are almost all finished with, and a finished batch is folded shut — so a pull list that
   * honoured the fold would be a column of one-line headers with the tiles it was pressed for
   * behind each of them. The caret goes with it rather than becoming a control that does nothing;
   * the fold is not overruled, only suspended, and releasing the chip restores it. */
  pinnedOpen: boolean;
  /** Whether this batch shows its tiles, or only its summary line (#583). Derived from
   * `batchDoneAt` by the section above, which owns the rule for the whole card. */
  expanded: boolean;
  onToggleExpanded: () => void;
  /** The side this card's tiles show (#2350) — the section's, unless switched here. */
  side: TileSide;
  /** This card's own switch: only its tiles turn. */
  onSetSide: (side: TileSide) => void;
  onOpenTile: (tileId: string) => void;
  /** Open the *Likely mark mistakes* list on this card (#3426). */
  onOpenMistakes: () => void;
  /** The tile a copy's scan marker opened the card on (#1924), flashing while this is set. */
  arrivedTileId: string | null;
  /** The tiles ticked to be identified together (#596) — the whole card's, since one selection
   * spans the batches. */
  selected: ReadonlySet<string>;
  /** Each ticked tile's place in the order it was ticked (#1220). */
  tickOrdinals: ReadonlyMap<string, number>;
  onToggleTile: (tileId: string) => void;
  /** Tick every tile of this batch that is still waiting, or untick them all. */
  onToggleBatchSelection: () => void;
  busy: boolean;
  /** Whether the wait the buttons are in is a detection pass, so they can say which wait it is. */
  detecting: boolean;
  /** Open the editor on this sheet, proposing its cut first (#574). Only ever called for a sheet
   * nothing has been cut from — a re-cut reopens on the previous boxes through `onRecut` instead,
   * because the cut that is being corrected beats a fresh proposal of it. */
  onReview: (sheet: ScanCutEditorSheet, frontTileCount: number | null) => void;
  /** How the collection's last back was made (#1555) — what *Add back scan* offers here until the
   * collector picks another. */
  lastBackTurnover: BackTurnover;
  /** Add the back scan, made the way chosen beside the button. */
  onUploadBack: (file: File, turnover: BackTurnover) => void;
  /** A back of this batch is already on its way — being sent or prepared (#1568) — so it is not
   * offered a second time; the card above says where that one is. */
  backOnItsWay: boolean;
  /** Say how this batch's backs were made, once the back is here (#1555). */
  onSetTurnover: (turnover: BackTurnover) => void;
  /** Handed the editor target to reopen once the tiles are gone — the previous cut, read off the
   * tiles while they still exist. Null when there is no front scan to reopen on. */
  onRecut: (reopen: EditorTarget | null) => void;
  /** Open the editor on the cut detection committed (#2164), nothing thrown away until a commit. */
  onReviewCut: (target: EditorTarget) => void;
  /** *The cut is fine* (#2164): the mark goes and the tiles stay exactly as they are. */
  onAcceptCut: () => void;
  onDelete: () => void;
  /** Take the back scan off the batch (#1915); the parent confirms. */
  onRemoveBack: () => void;
  /** Replace the back scan with this file (#1915) — the removal, then the ordinary back upload. */
  onReplaceBack: (file: File) => void;
  /** Name this card, or clear its name (#587). */
  onRename: (label: string) => void;
  /** The collection's AI suggestions (#3182), or null when it has never set them up. */
  ai: TileAiSettings | null;
  /** Send these tiles — the card's still waiting for a shortlist — to the AI. */
  onSuggestWaiting: (tileIds: string[]) => void;
  /** The same tiles through the batch at half price, answered within a day (#3271). */
  onSuggestWaitingNoHurry: (tileIds: string[]) => void;
  /** Whether the condition mark check is on (#3427) — what offers *✦ Check marks*. */
  markCheckOn: boolean;
  /** *✦ Check marks*: put this card's unchecked tiles in line for the condition check. */
  onCheckMarks: (tileIds: string[]) => void;
  /** Open a group of the card's AI band (#3412) — null where nothing can be identified (no open
   * lot), and the band then only shows the groups. */
  onIdentifyAiGroup: ((tileIds: string[], target: AiGroupTarget) => void) | null;
  /** The AI's groups over every card of the order (#3418) — this card's band shows those that touch
   * it, a set that continues on another card included, whole. */
  orderAiGroups: AiRunGroups;
  /** Every tile of the order, for the thumbnails of a group's other cards. */
  orderTiles: readonly ScanTileData[];
  tileCard: ReadonlyMap<string, number>;
  /** The tiles of the band row under the pointer, on any card — outlined here (#3412, #3418). */
  aiHovered: ReadonlySet<string> | null;
  onAiHover: (tileIds: readonly string[] | null) => void;
  /** Say what kind of card this is (#1195). On a batch already cut, the parent confirms and re-cuts;
   * this only reports the press. */
  onSetKind: (kind: SheetKind) => void;
  onPair: (backTileId: string, frontTileId: string) => void;
  /** Mark tiles' condition and certificate before they are identified (#1550) — with
   * `onlyUnmarked`, only the halves each tile has none of (#1556). */
  onMark: (tileIds: string[], patch: MarkPatch, onlyUnmarked?: boolean) => void;
  /** A key on a focused tile — its abbreviation marks it. */
  onTileKey: (tile: ScanTileData, e: React.KeyboardEvent<HTMLElement>) => void;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  /** The way the back about to be added was made (#1555), or null for the collection's last — held
   * as a choice over the default rather than a copy of it, so a back added on another card moves
   * what this one offers until the collector picks here. */
  const [chosenTurnover, setChosenTurnover] = useState<BackTurnover | null>(null);
  const newBackTurnover = chosenTurnover ?? lastBackTurnover;
  const open = pinnedOpen || expanded;
  // Read here rather than handed down: the header's switch and every batch read the one stored
  // size, and the hook keeps them in step.
  const [tileSize] = useScanTileSize();
  const tileWidth = `${SCAN_TILE_WIDTH_REM[tileSize]}rem`;
  // What sits on each tile's frame grows with it (#1971).
  const tileChrome = SCAN_TILE_CHROME[tileSize];
  /** Whether the name is being typed. Off by default: the name is read far more often than it is
   * written, and a text box standing where a name should be reads as a form rather than as a card
   * that is called something. */
  const [naming, setNaming] = useState(false);

  const shown = tilesInView(batch.tiles, filter, marks);
  const frontTiles = shown.filter((t) => t.frontBox != null);
  const backOnly = shown.filter((t) => t.frontBox == null);
  // The pieces the **card** holds, whatever the chip is showing — which is a different question
  // from `frontTiles` above and is asked wherever the answer shapes a write over the card itself
  // rather than something drawn on screen (#863).
  const frontTilesHeld = batch.tiles.filter((t) => t.frontBox != null);
  // Counted off every tile, not the filtered ones: what the batch says about itself must not
  // change because a chip is pressed — and when the batch is collapsed (#583) this line is the
  // whole of it, so it has to say how many tiles the card held and what became of them.
  const held = frontTilesHeld.length;
  const waiting = batch.tiles.filter((t) => t.state === "unidentified").length;
  // **Counted apart from the waiting ones** (#597) — *12 waiting · 3 to check*. Both are still to
  // be identified, so a batch with either is not finished with; what differs is that only the first
  // can be done at this desk, and a single number would send the collector looking for work they
  // cannot do.
  const parked = batch.tiles.filter((t) => t.state === "parked").length;
  const consumed = batch.tiles.filter((t) => t.state === "consumed").length;
  const discarded = batch.tiles.filter((t) => t.state === "discarded").length;
  // Over the tiles **on screen** (#863), because this is what the box's own label promises to
  // select — a count taken off the whole batch would name pieces the chip is hiding, and the box
  // beside it would then act on a different set than the number it is standing next to.
  const selectableCount = shown.filter(isSelectableTile).length;
  // What *Mark all unmarked* reaches (#1556): the card's open front tiles **in view** — the rule
  // the section header's fill over every card reads too (#2456, `tile-mark-fill.ts`).
  const fillable = fillableTiles(batch.tiles, filter, marks);
  const unmarked = unmarkedCounts(fillable.map((t) => t.mark));
  const nothingUnmarked = unmarked.condition === 0 && unmarked.certificate === 0;
  // The retention sweep has taken this batch's scans (#578). The tiles are all still here — what is
  // gone is the ability to draw the cut again, so Re-cut stops being offered rather than being
  // offered and refused. The server refuses it too; this is only the part that keeps a collector
  // from reaching for a button that cannot work.
  const scansPurged = (batch.front?.purged ?? false) || (batch.back?.purged ?? false);
  // Why this card cannot be deleted yet, or null (#1218) — the server's own sentence, from the
  // same rule, so the hint and a refusal can never disagree.
  const deletionRefusal = batchDeletionRefusal(batch.batchNo, batchDeletion(batch.tiles));
  /** Whether a tile on the card is not a copy yet — a re-cut keeps the copies (#2055), so a card of
   * nothing else has nothing left for it to cut. */
  const hasOpenTile = batch.tiles.some((t) => !isLockedTile(t));
  /** Whether the card can be cut again — by *Re-cut*, or by a commit in *Review the cut* (#2164). */
  const canRecut = hasOpenTile && !scansPurged;
  /** The file picker behind *Replace back scan…* in the Back scan menu (#1915, #3004). */
  const replaceBackInput = useRef<HTMLInputElement>(null);
  // **The AI's reads** (#3182), over every tile of the card like the counts beside them: the chip
  // says how far the card's shortlists are, and the menu what is still waiting for one.
  const aiOn = ai != null && ai.hasKey && ai.enabled;
  const aiTiles = batch.tiles.map((t) => ({ id: t.id, strip: stripTileAi(t) }));
  const aiSummary = batchAiSummary(aiTiles.map((t) => t.strip));
  const aiChip = batchAiChipText(aiSummary);
  /** The card's red and amber mark checks (#3426), over every tile like the counts beside them. */
  const cardChecks = markCheckCounts(batch.tiles);
  /** The tiles *✦ Check marks* would put in line (#3427): no read of their front yet. */
  const uncheckedIds = markCheckOn ? tilesToCheck(batch.tiles) : [];
  const aiWaitingIds = aiOn ? aiTiles.filter((t) => waitsForAi(t.strip)).map((t) => t.id) : [];
  // **The sets the reads make** (#3412): the card's waiting tiles grouped by the issue of their
  // first AI row — worked out from the shortlists already here, nothing asked of the AI.
  // Since #3418 the grouping is the order's, so a set that continues on another card is one group.
  const aiGroups = aiGroupsOnCard(
    orderAiGroups,
    batch.batchNo,
    aiGroupTilesOf(batch.tiles, batch.batchNo),
  );
  const aiSetsText = aiGroupsChipText(aiGroups.groups);
  const [aiSetsOpen, setAiSetsOpen] = useState(false);

  const editorSheet = (sheet: ScanSheetData): ScanCutEditorSheet =>
    editorSheetOf(batch, sheet);

  return (
    <div
      style={{
        border: "1px solid var(--color-border)",
        borderRadius: "0.5rem",
        padding: "0.75rem",
        display: "flex",
        flexDirection: "column",
        gap: "0.625rem",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
        {/* The lot card's own caret (#382), one level down. Batch order is card order and the pile
            on the desk is in the same order, so a worked batch folds up where it stands and is
            never moved to the bottom — the numbering exists for that one correspondence. */}
        {!pinnedOpen && (
          <button
            type="button"
            onClick={onToggleExpanded}
            aria-label={expanded ? "Collapse this batch" : "Show this batch's tiles"}
            style={{
              background: "none",
              border: "none",
              cursor: "pointer",
              color: "var(--color-text-muted)",
              padding: 0,
              display: "inline-flex",
            }}
          >
            <Icon name={expanded ? "collapse" : "expand"} size="sm" />
          </button>
        )}
        {/* Tick the whole card (#596), the copy list's group box one level down: it ticks what is
            beneath it and shows a dash while only part of it is. Only over tiles still waiting —
            a settled tile can take no identification, which is also why a batch with nothing left
            waiting has no box at all rather than a box that does nothing. */}
        {/* Over every tile that can still be identified, parked ones included (#597) — the batch
            box has to tick exactly what the tile boxes beneath it offer, or it would claim to be
            *on* while a square with a box of its own sat unticked. Which is also why it is not
            drawn over the pull list (#853): none of the squares there has a box. */}
        {open && selectableCount > 0 && !reachesFinishedBatches(filter) && (
          <TickBox
            state={batchBoxState(selected, batch.tiles, filter, marks)}
            label={`Select the ${selectableCount} tile${selectableCount === 1 ? "" : "s"} still to be identified in batch ${batch.batchNo}`}
            disabled={busy}
            onToggle={onToggleBatchSelection}
          />
        )}
        <strong style={{ fontSize: "0.8125rem" }}>Batch {batch.batchNo}</strong>
        {/* The card's own name, beside the number and never instead of it (#587): the number is
            assigned rather than chosen and is what makes a batch findable, so two cards both
            called "Polska" stay tellable apart. It sits on this line deliberately — for a
            collapsed batch this line is the whole of the batch (#583), which is exactly the case
            the name exists for. */}
        <BatchName
          label={batch.label}
          naming={naming}
          busy={busy}
          onStart={() => setNaming(true)}
          onCancel={() => setNaming(false)}
          onSave={(value) => {
            setNaming(false);
            if (value !== (batch.label ?? "")) onRename(value);
          }}
        />
        {/* **What kind of card this is** (#1195), and the way to correct it. On the batch line
            rather than behind the Re-cut confirmation, because it decides how the pieces are found
            and a card cut under the wrong kind comes out visibly wrong — the collector needs to see
            what the app believed before they can tell it otherwise. Shown whether the batch is
            folded or not, for the same reason the name is: on a collapsed batch this line is the
            whole of it. */}
        <BatchKind kind={batch.kind} busy={busy} onSet={onSetKind} />
        {/* Cut from its detected boxes with no editor (#2164). On the batch line, which is the
            whole of a folded batch, so the mark is never behind a caret. */}
        {/* …with its two answers inside it (#3004), so the question and the way to settle it are one
            thing: the eye opens the editor on the committed boxes (#2164) — only a commit there
            re-cuts, so looking costs nothing — and the tick says the cut stands. The answers fold
            away with the tiles; the eye is not offered where a re-cut cannot happen (a card of
            nothing but copies, or a swept scan), where the tick alone is left. */}
        {batch.cutUnreviewed && (
          <CutReviewChip
            busy={busy}
            onReview={open && batch.front?.cut && canRecut ? () =>
                onReviewCut({
                  sheet: editorSheet(batch.front!),
                  // The re-cut's own previous boxes, marks and all — see Re-cut below.
                  initialBoxes: frontTilesHeld.flatMap((t) =>
                    t.frontBox && !isLockedTile(t)
                      ? [{ ...t.frontBox, mark: t.mark, markedAt: t.markedAt }]
                      : []
                  ),
                  frontTileCount: null,
                  review: {
                    batchNo: batch.batchNo,
                    back: batch.back?.cut
                      ? {
                          sheet: editorSheet(batch.back),
                          // A paired tile's mark is the front box's, so only a back on no tile
                          // carries its own back into the back's cut.
                          initialBoxes: batch.tiles.flatMap((t) =>
                            t.backBox && !isLockedTile(t)
                              ? [
                                  t.frontBox == null
                                    ? { ...t.backBox, mark: t.mark, markedAt: t.markedAt }
                                    : { ...t.backBox },
                                ]
                              : []
                          ),
                        }
                      : null,
                    copiesWithoutBack: batch.tiles.filter(
                      (t) => isLockedTile(t) && t.frontBox != null && t.backBox == null
                    ).length,
                    asks: batch.tiles.some((t) => t.state === "parked" || t.state === "discarded"),
                  },
                })
               : null}
            onAccept={open ? onAcceptCut : null}
          />
        )}
        <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
          {held} {held === 1 ? "tile" : "tiles"}
          {backOnly.length > 0 && ` · ${backOnly.length} unpaired ${backOnly.length === 1 ? "back" : "backs"}`}
          {/* What is left leads, as it does everywhere else on this screen. */}
          {waiting > 0 && ` · ${waiting} waiting`}
          {parked > 0 && ` · ${parked} to check`}
          {consumed > 0 && ` · ${consumed} ${consumed === 1 ? "copy" : "copies"}`}
          {discarded > 0 && ` · ${discarded} discarded`}
          {/* The moment the batch was finished with. Shown because it is also the moment its
              retained scan stopped being able to do anything (#578 is what acts on it). A batch
              with a parked tile never reaches it (#597), which is the guarantee that the picture
              the collector is coming back for is still there. */}
          {batch.doneAt && waiting === 0 && parked === 0 && ` · done ${batch.doneAt.slice(0, 10)}`}
          {/* Said on the summary line, which is the whole of a finished batch when it is
              collapsed: the card is still listed and its tiles are still here, and the one thing
              that changed is that the scan itself is not. */}
          {scansPurged && " · scan deleted"}
        </span>
        {aiChip && <BatchAiChip text={aiChip} />}
        {/* **This card's likely mark mistakes** (#3426): red frames, and amber ones when the weaker
            cases are shown. Opens the list on this card. */}
        {open && (cardChecks.mistakes > 0 || cardChecks.toCheck > 0) && !reachesFinishedBatches(filter) && (
          <MarkMistakesChip counts={cardChecks} wording="card" onClick={onOpenMistakes} />
        )}
        {open && aiSetsText && !reachesFinishedBatches(filter) && (
          <AiSetsChip
            text={aiSetsText}
            open={aiSetsOpen}
            onToggle={() => {
              setAiSetsOpen((v) => !v);
              onAiHover(null);
            }}
          />
        )}
        <span style={{ flex: 1 }} />

        {/* **This card's fronts or backs** (#2350) — the section's switch, for one card. Greyed out
            on a card with no back scan, which has nothing to turn to. */}
        {open && frontTiles.length > 0 && (
          <Tooltip content={batch.back ? null : "This card has no back scan"}>
            <Segmented<TileSide>
              inline
              label="Show"
              value={side}
              disabled={busy || !batch.back}
              onChange={onSetSide}
              options={TILE_SIDE_OPTIONS}
            />
          </Tooltip>
        )}
        {/* The buttons belong to the batch's contents, so they fold away with them: a finished
            batch is one line, and Re-cut / Delete on a line that shows nothing would be a
            destructive click over a card the collector cannot currently see. */}
        {/* **Mark all unmarked** (#1556) — a card is mostly one condition, so the exceptions are
            marked first and the rest of it here, in one pick. Greyed out rather than hidden once
            every tile in view is marked, with that in the hint, so the control does not seem to
            have gone missing at exactly the moment its work is done. */}
        {open && fillable.length > 0 && !reachesFinishedBatches(filter) && (
          <TileMarkPicker
            collectionId={collectionId}
            targets={fillable.map((t) => t.mark)}
            fill={{ ...unmarked, noun: ["tile", "tiles"] }}
            disabled={busy || nothingUnmarked}
            ariaLabel={`Mark all unmarked tiles in batch ${batch.batchNo}`}
            hint={
              unmarkedHint(unmarked, fillable.length, ["tile", "tiles"]) +
              (shown.length < batch.tiles.length
                ? " — the tiles the chip is hiding are not reached"
                : "")
            }
            triggerStyle={smallButtonStyle({ disabled: busy || nothingUnmarked })}
            onPatch={(patch) => onMark(fillable.map((t) => t.id), patch, true)}
          >
            <Icon name="mark" size="sm" /> Mark all unmarked…
          </TileMarkPicker>
        )}
        {open && batch.front && !batch.front.cut && (
          <SmallButton
            onClick={() => onReview(editorSheet(batch.front!), null)}
            disabled={busy}
          >
            {detecting ? "Finding the stamps…" : "Review the front cut"}
          </SmallButton>
        )}
        {/* How the backs were made (#1555), asked beside the button that adds them and kept on the
            batch afterwards, where changing it pairs the backs again. */}
        {open && batch.front?.cut && !batch.back && !backOnItsWay && (
          <BackTurnoverSelect
            value={newBackTurnover}
            busy={busy}
            label={`How the backs of batch ${batch.batchNo} are scanned`}
            onChange={setChosenTurnover}
          />
        )}
        {open && batch.back && (
          <BackTurnoverSelect
            value={batch.back.turnover}
            busy={busy}
            label={`How the backs of batch ${batch.batchNo} were scanned`}
            onChange={(to) => {
              if (to !== batch.back?.turnover) onSetTurnover(to);
            }}
          />
        )}
        {open && batch.front?.cut && !batch.back && !backOnItsWay && (
          <UploadButton
            label="Add back scan"
            small
            busy={busy}
            busyLabel={detecting ? "Finding the stamps…" : undefined}
            onFiles={([file]) => onUploadBack(file, newBackTurnover)}
          />
        )}
        {/* Not before the front is cut (#2163): a back sent with its front can be in first, and its
            pieces are paired with the stamps cut from the front. */}
        {open && batch.back && !batch.back.cut && batch.front?.cut && (
          <SmallButton
            // How many pieces the **front of the card** holds, never how many of them are on
            // screen (#863): since #647 this count is not a report but the thing that decides
            // whether the commit pairs by position at all, so a chip narrowing it would hand a
            // perfectly ordinary card to manual pairing and say *front 3, back 12* about it. Only
            // the fronts still without a back, which is every front on a fresh card and leaves out
            // the copies a re-cut kept with their backs (#2055) — the ones the commit pairs with.
            onClick={() => onReview(editorSheet(batch.back!), frontsAwaitingBack(batch))}
            disabled={busy}
          >
            {detecting ? "Finding the stamps…" : "Review the back cut"}
          </SmallButton>
        )}
        {/* **Back scan** (#3004): how the backs were scanned (#1555) — changing it pairs them again —
            and the two corrections of a wrong back (#1915), in one labelled menu once a back is
            here. Before that, the select and *Add back scan* above are the next step and stay on
            the line. Replacing or removing is not offered while another back of this batch is on
            its way, which would land on the batch the removal just emptied. */}
        {open && batch.back && (
          <>
            <RowActionsMenu
              ariaLabel={`Back scan of batch ${batch.batchNo}`}
              trigger={{
                icon: "scan",
                label: "Back scan",
                style: smallButtonStyle({}),
                hint: "How the backs were scanned — changing it pairs the backs again; pairs made by hand are kept — and replacing or removing the back scan.",
              }}
              actions={[
                ...BACK_TURNOVERS.map((t, i) => ({
                  key: `turnover-${t}`,
                  label: BACK_TURNOVER_LABEL[t],
                  heading: i === 0 ? "How the backs were scanned" : undefined,
                  checked: batch.back?.turnover === t,
                  disabled: busy,
                  onSelect: () => {
                    if (t !== batch.back?.turnover) onSetTurnover(t);
                  },
                })),
                {
                  key: "replace-back",
                  label: "Replace back scan…",
                  icon: "scan" as const,
                  separatorBefore: true,
                  disabled: busy || backOnItsWay,
                  hint: backOnItsWay ? "Another back scan of this card is on its way" : undefined,
                  onSelect: () => replaceBackInput.current?.click(),
                },
                {
                  key: "remove-back",
                  label: "Remove back scan",
                  icon: "delete" as const,
                  danger: true,
                  disabled: busy || backOnItsWay,
                  hint: backOnItsWay ? "Another back scan of this card is on its way" : undefined,
                  onSelect: onRemoveBack,
                },
              ]}
            />
            <input
              ref={replaceBackInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                // Cleared so choosing the same file twice still fires.
                e.target.value = "";
                if (file) onReplaceBack(file);
              }}
            />
          </>
        )}
        {/* **The card's own ⋮** (#3004): Re-cut, and Delete batch set apart below it. Both act on
            the whole card and are reached for rarely, so they leave the line. An entry that cannot
            act is greyed with the reason rather than hidden (#273): a card of nothing but copies
            has nothing for a re-cut to cut (#2055), a swept scan cannot be cut again (#578), and a
            card with copies made and a tile still open cannot be deleted yet (#1218). The menu
            folds away with the tiles, as the buttons did: a destructive click over a card the
            collector cannot see is what the fold prevents. */}
        {open && (
          <RowActionsMenu
            ariaLabel={`More actions for batch ${batch.batchNo}`}
            actions={[
              // **Suggest for waiting tiles** (#3182): an older card, or one cut while suggestions
              // were off, read in one go. Only with suggestions on and a tile waiting; the hint is
              // what it will cost, so the press is never a surprise on the bill.
              ...(aiWaitingIds.length > 0 && ai
                ? [
                    {
                      key: "ai-suggest",
                      label: `Suggest for waiting tiles (${aiWaitingIds.length})`,
                      icon: "aiSuggestion" as const,
                      disabled: busy,
                      hint: `${suggestCostText(aiWaitingIds.length, ai.model)} · stamps you ruled out stay ruled out`,
                      onSelect: () => onSuggestWaiting(aiWaitingIds),
                    },
                    // **No hurry** (#3271): the same tiles through the batch at half price, for a
                    // card nobody is waiting on; each tile says it is in a batch until it is back.
                    {
                      key: "ai-suggest-batch",
                      label: "Suggest for waiting tiles (no hurry)",
                      icon: "aiSuggestion" as const,
                      disabled: busy,
                      hint: noHurryCostText(aiWaitingIds.length, ai.model),
                      onSelect: () => onSuggestWaitingNoHurry(aiWaitingIds),
                    },
                  ]
                : []),
              // **✦ Check marks** (#3427): a card cut before the condition check existed, or while it
              // was off, checked in one go. Only with the check on and a tile not read yet.
              ...(uncheckedIds.length > 0
                ? [
                    {
                      key: "ai-check-marks",
                      label: `Check marks (${uncheckedIds.length})`,
                      icon: "aiSuggestion" as const,
                      disabled: busy,
                      hint: `About ${(uncheckedIds.length * 0.0004).toFixed(2)} USD: the AI says what it sees on each tile, and a mark that disagrees is flagged`,
                      onSelect: () => onCheckMarks(uncheckedIds),
                    },
                  ]
                : []),
              {
                key: "recut",
                separatorBefore: (aiWaitingIds.length > 0 && ai != null) || uncheckedIds.length > 0,
                label: "Re-cut…",
                icon: "refresh",
                disabled: busy || !canRecut,
                hint: scansPurged
                  ? "The scan was deleted after the card was finished, so it cannot be cut again"
                  : !hasOpenTile
                    ? "Every tile on this card is a copy, so there is nothing left to cut"
                    : undefined,
                onSelect: () =>
              onRecut(
                batch.front
                  ? {
                      sheet: editorSheet(batch.front),
                      // The **whole** previous cut (#863). A re-cut draws the card again and
                      // destroys every tile on it, discarded ones included, so reopening on the
                      // boxes the chip happens to be showing would silently drop the rest and
                      // leave them to be drawn by hand.
                      // …with their marks (#1550): a box kept through the re-cut keeps its tile's
                      // mark, and the time it was given, so a later pairing can still tell which
                      // of two marks came last.
                      // The copies' boxes are not among them (#2055): those are locked, drawn by
                      // the editor from the batch itself.
                      initialBoxes: frontTilesHeld.flatMap((t) =>
                        t.frontBox && !isLockedTile(t)
                          ? [{ ...t.frontBox, mark: t.mark, markedAt: t.markedAt }]
                          : []
                      ),
                      frontTileCount: null,
                    }
                  : null
              )
            ,
              },
              {
                key: "delete",
                label: "Delete batch",
                icon: "delete",
                danger: true,
                separatorBefore: true,
                disabled: busy || deletionRefusal != null,
                hint: deletionRefusal ?? undefined,
                onSelect: onDelete,
              },
            ]}
          />
        )}
      </div>

      {open && batch.tiles.length === 0 && batch.front && !batch.front.cut && (
        <Muted>
          The scan is stored. Review the proposed boxes — correcting them, and drawing any the
          detection missed — to cut it into tiles.
        </Muted>
      )}

      {open && aiSetsOpen && aiSetsText && !reachesFinishedBatches(filter) && (
        <AiSetsBand
          collectionId={collectionId}
          scope={{ kind: "card", card: batch.batchNo }}
          tiles={orderTiles}
          cardOf={tileCard}
          grouped={aiGroups}
          busy={busy}
          onIdentify={onIdentifyAiGroup}
          onHover={onAiHover}
        />
      )}

      {open && frontTiles.length > 0 && (
        <div
          style={{
            display: "grid",
            // The size is each column's minimum (#1922): the strip wraps across the window at every
            // size, and nothing on it scrolls sideways.
            gridTemplateColumns: `repeat(auto-fill, minmax(${tileWidth}, 1fr))`,
            gap: "0.5rem",
          }}
        >
          {frontTiles.map((tile) => (
            // Outlined while its row of the AI's sets band is under the pointer (#3412).
            <div
              key={tile.id}
              style={{
                display: "flex",
                flexDirection: "column",
                borderRadius: "0.5rem",
                outline: aiHovered?.has(tile.id) ? "2px dashed var(--color-tag-violet)" : undefined,
                outlineOffset: "2px",
              }}
            >
            <TileCell
              tile={tile}
              collectionId={collectionId}
              side={side}
              chrome={tileChrome}
              // The strip is the pull list (#853): every square on it is a discard, so the tile
              // stops drawing the state it is in and draws what finds the stamp on the card.
              worklist={reachesFinishedBatches(filter)}
              // A parked tile takes a dragged back like any other outstanding one (#597) — and is
              // one of the likeliest to want it, the doubt that parked it often being something the
              // other side settles. So does a tile that has become a copy with no back picture
              // (#1995): the back becomes the copy's.
              droppable={dragging != null && takesDraggedBack(tile)}
              arrived={tile.id === arrivedTileId}
              selected={selected.has(tile.id)}
              ordinal={tickOrdinals.get(tile.id)}
              onToggleSelected={() => onToggleTile(tile.id)}
              onOpen={() => onOpenTile(tile.id)}
              onDropBack={(backTileId) => {
                setDragging(null);
                onPair(backTileId, tile.id);
              }}
              onMark={(patch) => onMark([tile.id], patch)}
              onKey={(e) => onTileKey(tile, e)}
              busy={busy}
            />
            </div>
          ))}
        </div>
      )}

      {open && backOnly.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
          {/* Deliberately says nothing about *why* a back is here. Three routes lead to this strip
              — a back that found no front, a whole card the counts sent to manual pairing (#647),
              and a back taken off a tile it did not belong to (#648) — and the one instruction is
              the same for all three. The report banner above says which route it was, on the one
              occasion that is news. */}
          {/* Not over the pull list (#853): an unpaired back that was discarded is on that strip
              because of its state, and *drag it onto the tile it belongs to* is an instruction about
              a tile still to be identified. The squares stay — the strip is the record of the card —
              but the sentence would be telling the collector to do something the piece is past. */}
          {!reachesFinishedBatches(filter) && (
            <span style={{ fontSize: "0.8125rem", color: "var(--color-warning)" }}>
              These backs are not on a tile yet. Drag each one onto the tile it belongs to.
            </span>
          )}
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            {backOnly.map((tile) => (
              <BackOnlyTile
                key={tile.id}
                tile={tile}
                collectionId={collectionId}
                width={tileWidth}
                chrome={tileChrome}
                onDragStart={() => setDragging(tile.id)}
                onDragEnd={() => setDragging(null)}
                onMark={(patch) => onMark([tile.id], patch)}
                busy={busy}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * A card's name, on the batch's own header line (#587).
 *
 * **Read first, written second.** A name is looked at every time the section is opened and typed
 * once, so the resting state is the name itself — or, when there is none, a quiet *Name this card*
 * that says the affordance exists without turning every batch header into a form. Clicking either
 * one opens the input in place.
 *
 * Escape abandons and Enter commits, which is what an inline edit of one short field owes: a name
 * given by mistake should cost one key to undo, not a second visit to clear it. Blur commits too —
 * clicking away from a field with a name typed into it and losing the name is the interaction
 * everyone has been burned by.
 *
 * Clearing it is simply saving an empty field, so *un-naming* needs no control of its own; the
 * write stores blank as no name rather than as an empty string.
 */
/**
 * What kind of card this batch is, and the one press that corrects it (#1195).
 *
 * There are two kinds and a scan is one of them, so the control is the **answer itself**, pressed to
 * become the other — not a menu, which would be a list of two with one already chosen. The kind is
 * guessed from the scan's own border when it is uploaded, so what this chip usually does is confirm
 * silently; it exists for the times the guess was wrong, and its whole job is to make that cheap.
 *
 * It is drawn on every batch, including one whose scan has been swept. The kind is a fact about the
 * card either way, and a chip that disappeared once the bytes were gone would take the record of how
 * the card was cut with it — the press is what is refused there, by the re-cut the parent reaches
 * for.
 */
function BatchKind({
  kind,
  busy,
  onSet,
}: {
  kind: SheetKind;
  busy: boolean;
  onSet: (kind: SheetKind) => void;
}) {
  const other: SheetKind = kind === "album" ? "stockbook" : "album";
  return (
    <Tooltip
      content={
        kind === "album"
          ? `A light page with the stamps in mounts. Press to cut this card as a ${KIND_LABEL[other].toLowerCase()} instead.`
          : `A black card with the stamps laid on it. Press to cut this card as ${"an " + KIND_LABEL[other].toLowerCase()} instead.`
      }
    >
      <button
        type="button"
        onClick={() => onSet(other)}
        disabled={busy}
        style={{ ...PRESSABLE_CHIP, cursor: busy ? "default" : "pointer" }}
      >
        <Icon name={kind === "album" ? "albums" : "scan"} size="sm" />
        {KIND_LABEL[kind]}
      </button>
    </Tooltip>
  );
}

function BatchName({
  label,
  naming,
  busy,
  onStart,
  onCancel,
  onSave,
}: {
  label: string | null;
  naming: boolean;
  busy: boolean;
  onStart: () => void;
  onCancel: () => void;
  onSave: (label: string) => void;
}) {
  const [draft, setDraft] = useState(label ?? "");
  // Re-seeded whenever the stored name moves under it — a rename that landed, or the batch being
  // re-read — so the box never opens on a value the card no longer has.
  const [seed, setSeed] = useState(label);
  if (seed !== label) {
    setSeed(label);
    setDraft(label ?? "");
  }

  if (naming) {
    return (
      <TextInput
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        maxLength={MAX_BATCH_LABEL_LENGTH}
        placeholder="Name this card"
        aria-label="Name for this card"
        disabled={busy}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onSave(draft.trim());
          } else if (e.key === "Escape") {
            e.preventDefault();
            setDraft(label ?? "");
            onCancel();
          }
        }}
        onBlur={() => onSave(draft.trim())}
        style={LABEL_INPUT_STYLE}
      />
    );
  }

  return (
    <Tooltip content={label ? "Rename this card" : "Give this card a name"}>
      <button
        type="button"
        onClick={onStart}
        disabled={busy}
        style={{
          background: "none",
          border: "none",
          padding: "0 0.125rem",
          font: "inherit",
          fontSize: "0.8125rem",
          fontStyle: label ? undefined : "italic",
          color: label ? "var(--color-text-primary)" : "var(--color-text-muted)",
          cursor: busy ? "default" : "pointer",
          maxWidth: "16rem",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {label ?? "Name this card"}
      </button>
    </Tooltip>
  );
}

/**
 * A count on the section header that is also a filter (#567, and a second one since #597).
 *
 * One component for both, because they are one control in two instances: same hue — the app's
 * *this needs you* — same pressed treatment, same rule that pressing it opens the section, since a
 * filter over something nobody can see is a click that appears to do nothing.
 */
function FilterChip({
  on,
  tone = "warning",
  hint,
  onClick,
  children,
}: {
  on: boolean;
  /** Which hue this chip wears. `warning` is the app's *this needs you* — what a count of
   * outstanding work is drawn in. `plain` (#853) is for a chip counting something already
   * decided: the discards are not work, and colouring them like work would put a permanent
   * demand on the header of every card ever finished. The pressed state is the same shape in
   * both, so the two read as one control. */
  tone?: "warning" | "plain";
  /** The hover hint, in the shared `Tooltip` — never the browser's `title`, which cannot be styled,
   * cannot be read on a touch device and appears a second and a half after the pointer stops.
   * Named `hint` for that reason: `title` would read as the attribute it deliberately is not. */
  hint: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const warning = tone === "warning";
  return (
    <Tooltip content={hint}>
      <button
        type="button"
        onClick={onClick}
        aria-pressed={on}
        style={{
          ...(warning ? WARNING_CHIP : PRESSABLE_CHIP),
          cursor: "pointer",
          fontWeight: on ? 700 : 500,
          boxShadow: on
            ? `0 0 0 1px ${warning ? "var(--color-warning)" : "var(--color-border-strong)"}`
            : undefined,
        }}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** The order screen's chip, restated here rather than imported: `purchase-detail-panel.tsx` is a
 * client page module and this is a component it renders, so a constant travelling that way would be
 * an import cycle for eight declarations. */
const CHIP: React.CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 500,
  padding: "0.125rem 0.5rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border)",
  color: "var(--color-text-secondary)",
  background: "var(--color-bg-page)",
  whiteSpace: "nowrap",
};

/** The same chip in the app's *this needs you* hue — what every count-and-filter chip on the order
 * header wears. */
const WARNING_CHIP: React.CSSProperties = {
  ...CHIP,
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  color: "var(--color-warning)",
  borderColor: "var(--color-warning-border, var(--color-border))",
  background: "var(--color-warning-soft, var(--color-bg-page))",
};

/** The plain chip, laid out to hold an icon beside its count the way the warning one is — what a
 * chip counting something already settled wears (#853). */
const PRESSABLE_CHIP: React.CSSProperties = {
  ...CHIP,
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
};

/** The fronts / backs switch (#2350), the same two answers for the section and for a card. */
/**
 * *Cut not reviewed* with its two answers inside it (#2164, #3004): an eye that opens the editor on
 * the committed boxes, and a tick that says the cut stands. Icons with their names in the tooltip
 * and the accessible name, so the pair costs the width of a chip and not of two sentences. Either
 * answer is left out where it is not offered (`null`), and the chip alone stays — on a folded batch
 * it is the whole of it.
 */
function CutReviewChip({
  busy,
  onReview,
  onAccept,
}: {
  busy: boolean;
  onReview: (() => void) | null;
  onAccept: (() => void) | null;
}) {
  return (
    <span
      style={{
        ...WARNING_CHIP,
        padding: 0,
        overflow: "hidden",
        alignItems: "stretch",
      }}
    >
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "0.25rem",
          padding: "0.125rem 0.5rem",
        }}
      >
        <Icon name="warning" size="sm" /> Cut not reviewed
      </span>
      {onReview && (
        <ChipAnswer label="Review the cut" icon="visible" busy={busy} onClick={onReview} />
      )}
      {onAccept && (
        <ChipAnswer label="The cut is fine" icon="check" busy={busy} onClick={onAccept} />
      )}
    </span>
  );
}

/** An answer inside a warning chip: an icon with its name in the tooltip and the accessible name. */
function ChipAnswer({
  label,
  icon,
  busy = false,
  onClick,
}: {
  label: string;
  icon: "visible" | "check";
  busy?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        disabled={busy}
        style={{
          display: "inline-flex",
          alignItems: "center",
          alignSelf: "stretch",
          padding: "0 0.4rem",
          border: "none",
          borderLeft: "1px solid var(--color-warning-border, var(--color-border))",
          background: "var(--color-bg-elevated)",
          color: "var(--color-text-secondary)",
          cursor: busy ? "not-allowed" : "pointer",
          opacity: busy ? 0.5 : 1,
        }}
      >
        <Icon name={icon} size="sm" />
      </button>
    </Tooltip>
  );
}

/** One side of the Marks filter (#3004), with what it would show. */
function MarksOptionLabel({ text, count }: { text: string; count: number }) {
  return (
    <>
      {text}
      <span style={{ marginLeft: "0.3rem", opacity: 0.7, fontVariantNumeric: "tabular-nums" }}>
        {count}
      </span>
    </>
  );
}

const TILE_SIDE_OPTIONS: { value: TileSide; label: string }[] = [
  { value: "front", label: "Fronts" },
  { value: "back", label: "Backs" },
];

/**
 * *Add card scans* with its settings behind a ▾ (#3006) — a split button. The main part opens the
 * file picker at once, with the settings as they stand, so adding cards stays the one click it was
 * (#587); the ▾ opens a panel holding the name of the next card, what the files are (#2163), the
 * scanner when there is more than one profile, and *Commit detected cuts* (#2164). A popover, not a
 * layer (`useFilterPopover`): it owns its Escape and outside click, and a pick does not close it,
 * since it holds four settings. The tooltip on the main part says what is set, so the settings are
 * never out of sight for a collector about to upload.
 */
function AddCardScansButton({
  busy,
  onFiles,
  label,
  onLabel,
  profiles,
  profileId,
  onProfile,
  addMode,
  onAddMode,
  quickCut,
  quickCutDisabled,
  onQuickCut,
}: {
  busy: boolean;
  onFiles: (files: File[]) => void;
  label: string;
  onLabel: (label: string) => void;
  profiles: ScanningSetup["profiles"];
  profileId: string | null;
  onProfile: (id: string | null) => void;
  addMode: AddMode;
  onAddMode: (mode: string) => void;
  quickCut: boolean;
  quickCutDisabled: boolean;
  onQuickCut: (on: boolean) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { open, setOpen, pos, triggerRef, menuRef } = useFilterPopover<HTMLButtonElement>();
  const profile = profiles.find((p) => p.id === profileId);
  const summary = [
    label.trim() ? `Named “${label.trim()}”` : "Named after the file",
    ADD_MODE_LABEL[addMode],
    profiles.length > 1 && profile ? `${profile.name}, ${profile.nominalDpi} dpi` : null,
    quickCut ? "Commit detected cuts" : "Cut in the editor",
  ]
    .filter(Boolean)
    .join(" · ");
  const base = smallButtonStyle({ disabled: busy, large: true });
  const fieldLabel: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "0.25rem",
    fontSize: "0.75rem",
    fontWeight: 500,
    color: "var(--color-text-muted)",
  };
  return (
    <span style={{ display: "inline-flex" }}>
      <Tooltip content={`Choose the scans to add — ${summary}`}>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          style={{ ...base, borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
        >
          <Icon name="scan" size="sm" /> {busy ? "Finding the stamps…" : "Add card scans"}
        </button>
      </Tooltip>
      <Tooltip content="How the next scans are added">
        <button
          ref={triggerRef}
          type="button"
          aria-label="How the next card scans are added"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          style={{
            ...smallButtonStyle({ large: true }),
            borderLeft: "none",
            borderTopLeftRadius: 0,
            borderBottomLeftRadius: 0,
            padding: "0.375rem 0.4rem",
          }}
        >
          <Icon name="caret" size="sm" />
        </button>
      </Tooltip>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          // Cleared so choosing the same file twice — after a cut was thrown away — still fires.
          e.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
      {pos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="dialog"
            aria-label="How the next card scans are added"
            style={{
              ...filterMenuStyle(pos, FILTER_MENU_Z_INDEX),
              width: "20rem",
              padding: "0.75rem 0.875rem",
              gap: "0.625rem",
            }}
          >
            <label style={fieldLabel}>
              Name of the next card
              <TextInput
                value={label}
                onChange={(e) => onLabel(e.target.value)}
                maxLength={MAX_BATCH_LABEL_LENGTH}
                // The placeholder names the fallback rather than saying "optional": left blank the
                // card is not nameless (#603), and a field whose blank state does something says what.
                placeholder="File name if blank"
                aria-label="Name for the card being added"
                style={{ ...LABEL_INPUT_STYLE, width: "100%" }}
              />
            </label>
            <label style={fieldLabel}>
              The files are
              <select
                value={addMode}
                onChange={(e) => onAddMode(e.target.value)}
                aria-label="What the card scans being added are"
                title="Fronts only: each file is a card. Fronts and backs: the app recognises which is which and pairs them in file-name order — the cards are shown to check before anything uploads."
                style={{ ...LABEL_INPUT_STYLE, width: "100%" }}
              >
                {ADD_MODES.map((m) => (
                  <option key={m} value={m}>
                    {ADD_MODE_LABEL[m]}
                  </option>
                ))}
              </select>
            </label>
            {profiles.length > 1 && (
              <label style={fieldLabel}>
                Scanner
                <select
                  value={profileId ?? ""}
                  onChange={(e) => onProfile(e.target.value || null)}
                  aria-label="Scanning profile for the scans being added"
                  title="What the scans you add are scanned with — the measuring tool opens on it. Profiles are set up in Settings → Scanners."
                  style={{ ...LABEL_INPUT_STYLE, width: "100%" }}
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}, {p.nominalDpi} dpi
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "0.45rem",
                fontSize: "0.8125rem",
                color: "var(--color-text-primary)",
              }}
            >
              <input
                type="checkbox"
                checked={quickCut}
                disabled={quickCutDisabled}
                onChange={(e) => onQuickCut(e.target.checked)}
                style={{ marginTop: "0.2rem" }}
              />
              <span>
                Commit detected cuts
                <span
                  style={{
                    display: "block",
                    fontSize: "0.75rem",
                    color: "var(--color-text-muted)",
                  }}
                >
                  Cut each scan from the boxes found on it as soon as it is ready, without the cut
                  editor. The card is marked Cut not reviewed, to correct later.
                </span>
              </span>
            </label>
          </div>,
          document.body
        )}
    </span>
  );
}

const ADD_MODE_KEY = "stamporama:scans:addMode";
const ADD_MODES = ["fronts", "alternating"] as const;
type AddMode = (typeof ADD_MODES)[number];
const ADD_MODE_LABEL: Record<AddMode, string> = {
  fronts: "Fronts only",
  alternating: "Fronts and backs",
};

/**
 * The cards, before anything uploads (#2163): the files in file-name order, each front beside its back.
 *
 * **How the backs were scanned is one answer for every card, and is recognised too** (#3786,
 * `scan-back-turnover.ts`): once every scan is read, from where the pieces lie on each front and its back.
 * Where the scans do not tell, the collection's last answer stands and says that it was not recognised.
 * What the collector picks is theirs from then on, whatever they correct in the list.
 *
 * **Which scan is a front and which a back is recognised** (#3778, `scan-side-recognition.ts`) from the
 * small picture made of each, so a front scanned without a back stands alone at once. The cards appear
 * as the scans are read, and can be added when all of them are. What the app is not sure of is laid out
 * by its place in the order and **marked**, with the count in the header, so only those need looking at;
 * saying the card is right, or correcting it, takes the mark off. A back that no front claims is a card
 * with an empty front place, and holds the whole list until it is said to be a front or taken off:
 * added as it is, it would become a card to delete.
 *
 * **Laid out for checking by eye** (#3059): almost the whole window wide at a **fixed height**, so the
 * cards scroll inside it and the header and footer never move; each card a tile with its front and
 * back side by side and large, the file names small beneath. A click on either picture shows the
 * card's two sides enlarged together (← → step through the cards). A whole card, or one stray file,
 * can be taken off the list (`removeFiles`).
 */
function AlternatingPairsDialog({
  files,
  lastBackTurnover,
  dpi,
  onAdd,
  onClose,
}: {
  files: readonly File[];
  lastBackTurnover: BackTurnover;
  /** What the scanner chosen for these scans works at, or null when there is none. */
  dpi: number | null;
  onAdd: (pairs: ScanPair<File>[], turnover: BackTurnover) => void;
  onClose: () => void;
}) {
  const [sorted] = useState<File[]>(() => sortByFileName(files));
  const [pairing, setPairing] = useState<PairingState<File>>(() => startPairing(sorted));
  const [chosenTurnover, setChosenTurnover] = useState<BackTurnover | null>(null);
  const [enlarged, setEnlarged] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const previews = useScanPreviews(sorted, dpi);
  const reading = previews.size < sorted.length;
  // Only the scans read so far are laid out. They are read in this order, so what the next one can
  // still change is, in an ordinary stack, the last card on screen.
  const shown: PairingState<File> = {
    ...pairing,
    order: pairing.order.filter((f) => previews.has(f)),
  };
  const cards = arrangeCards(shown, new Map([...previews].map(([file, p]) => [file, p.side])));
  const pairs = addableCards(cards);
  const backs = pairs.filter((p) => p.back != null).length;
  const toCheck = cards.filter((c) => c.check != null).length;
  const frontless = cards.filter((c) => c.check === "no-front").length;
  const recognisedTurnover = useMemo(
    () => (reading ? null : recogniseBackTurnover(scannedCards(pairing, previews), lastBackTurnover)),
    [reading, pairing, previews, lastBackTurnover]
  );
  const turnover = chosenTurnover ?? recognisedTurnover ?? lastBackTurnover;
  /** A correction is made to the cards on screen, and the scans still being read follow them. */
  const correct = (next: PairingState<File>) =>
    setPairing({ ...next, order: [...next.order, ...pairing.order.filter((f) => !previews.has(f))] });
  const srcOf = (file: File) => previews.get(file)?.src ?? null;
  const slides: CompareSlide[] = cards.map((card, i) => ({
    key: `${i}:${(card.front ?? card.back)?.name}`,
    label: `Card ${i + 1}`,
    panels: [
      card.front
        ? {
            key: "front",
            label: `Front · ${card.front.name}`,
            src: srcOf(card.front),
            empty: "No preview",
          }
        : { key: "front", label: "Front", src: null, empty: "No front" },
      card.back
        ? {
            key: "back",
            label: `Back · ${card.back.name}`,
            src: srcOf(card.back),
            empty: "No preview",
            turn: scanPreviewTurn("back", turnover),
          }
        : { key: "back", label: "Back", src: null, empty: "No back" },
    ],
  }));

  return (
    <DialogShell
      title="Fronts and backs"
      onClose={onClose}
      maxWidth={PAIRS_DIALOG_WIDTH}
      height={DIALOG_MAX_HEIGHT}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "0.5rem 1rem",
          padding: "0.875rem 1.5rem",
          borderBottom: "1px solid var(--color-border)",
          fontSize: "0.875rem",
          color: "var(--color-text-secondary)",
          flexShrink: 0,
        }}
      >
        <span>
          {readsBackFirst(shown, cards)
            ? "Sorted by file name; these look scanned back first. Check the cards before they are uploaded."
            : "Sorted by file name, fronts and backs recognised. Check the cards before they are uploaded."}
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
          How the backs are scanned
          <BackTurnoverSelect
            value={turnover}
            busy={false}
            label="How the backs of these cards are scanned"
            onChange={setChosenTurnover}
          />
          {!reading && backs > 0 && chosenTurnover == null && (
            <TurnoverOrigin recognised={recognisedTurnover != null} />
          )}
        </span>
        <span
          style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: "0.75rem" }}
        >
          {toCheck > 0 && (
            <Tooltip content="Go to the first card to check">
              <button
                type="button"
                onClick={() =>
                  listRef.current
                    ?.querySelector("[data-to-check]")
                    ?.scrollIntoView({ block: "center", behavior: "smooth" })
                }
                style={{ ...WARNING_CHIP, cursor: "pointer" }}
              >
                <Icon name="warning" size="sm" /> {toCheck} to check
              </button>
            </Tooltip>
          )}
          <span
            style={{
              color: "var(--color-text-primary)",
              fontWeight: 500,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {reading
              ? `Reading the scans… ${previews.size} of ${sorted.length}`
              : `${cards.length} ${cards.length === 1 ? "card" : "cards"} · ${pairing.order.length} ${
                  pairing.order.length === 1 ? "file" : "files"
                }`}
          </span>
        </span>
      </div>
      <div
        ref={listRef}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: "1.25rem 1.5rem",
          background: "var(--color-bg-page)",
        }}
      >
        {cards.length === 0 ? (
          !reading && <Muted>Every file has been removed from the list.</Muted>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(auto-fill, minmax(${PAIR_TILE_MIN}, 1fr))`,
              gap: "1rem",
            }}
          >
            {cards.map((card, i) => {
              const { front, back, check } = card;
              const unsure = (file: File | null) =>
                file != null && !pairing.said.has(file) && previews.get(file)?.side === "unsure";
              return (
                <div
                  key={`${i}:${(front ?? back)?.name}`}
                  data-to-check={check ? "" : undefined}
                  style={{
                    background: "var(--color-bg-elevated)",
                    border: `1px solid ${check ? "var(--color-warning)" : "var(--color-border)"}`,
                    boxShadow: check ? "0 0 0 1px var(--color-warning)" : undefined,
                    borderRadius: "0.625rem",
                    padding: "0.75rem",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.625rem",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "0.5rem",
                      minHeight: "1.625rem",
                    }}
                  >
                    <span style={{ fontWeight: 600, fontSize: "0.9375rem" }}>Card {i + 1}</span>
                    {check && (
                      <CardCheckChip
                        check={check}
                        onConfirm={front ? () => correct(confirmCard(shown, card)) : null}
                      />
                    )}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.625rem" }}>
                    <PairScan
                      file={front}
                      side="front"
                      unsure={unsure(front)}
                      preview={front ? previews.get(front) : undefined}
                      turnover={turnover}
                      onOpen={() => setEnlarged(i)}
                      onRemove={() => front && correct(removeFiles(shown, [front]))}
                    />
                    <PairScan
                      file={back}
                      side="back"
                      unsure={unsure(back)}
                      preview={back ? previews.get(back) : undefined}
                      turnover={turnover}
                      onOpen={() => setEnlarged(i)}
                      onRemove={() => back && correct(removeFiles(shown, [back]))}
                    />
                  </div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "0.5rem",
                      fontSize: "0.8125rem",
                      borderTop: "1px solid var(--color-border)",
                      paddingTop: "0.5rem",
                    }}
                  >
                    {front ? (
                      <>
                        <TickBox
                          state={back ? "off" : "on"}
                          label={
                            back || fileAfterFront(shown, card)
                              ? `${front.name} has no back`
                              : `${front.name} has no back: no file comes after it`
                          }
                          disabled={!back && !fileAfterFront(shown, card)}
                          onToggle={() => correct(toggleNoBack(shown, card))}
                        />
                        <span>No back</span>
                        {back && (
                          <SmallButton onClick={() => correct(swapCard(shown, card))}>Swap</SmallButton>
                        )}
                      </>
                    ) : (
                      back && (
                        <SmallButton onClick={() => correct(sayFront(shown, back))}>
                          This is a front
                        </SmallButton>
                      )
                    )}
                    <span style={{ flex: 1 }} />
                    <SmallButton
                      danger
                      onClick={() =>
                        correct(removeFiles(shown, [front, back].filter((f) => f != null)))
                      }
                    >
                      Remove card
                    </SmallButton>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <DialogActions
        actionLabel={`Add ${pairs.length} ${pairs.length === 1 ? "card" : "cards"}${
          backs > 0 ? `, ${backs} with a back` : ""
        }`}
        disabled={reading || frontless > 0 || pairs.length === 0}
        cancelDisabled={false}
        leading={
          frontless > 0 && !reading ? (
            <span style={{ fontSize: "0.8125rem", color: "var(--color-warning)" }}>
              {frontless === 1 ? "1 back has no front" : `${frontless} backs have no front`}
            </span>
          ) : undefined
        }
        onCancel={onClose}
        onAction={() => onAdd(pairs, turnover)}
      />
      {enlarged != null && slides.length > 0 && (
        <PhotoCompareLightbox
          slides={slides}
          index={Math.min(enlarged, slides.length - 1)}
          onIndex={setEnlarged}
          onClose={() => setEnlarged(null)}
        />
      )}
    </DialogShell>
  );
}

/** The cards with both their scans, as the recognition of how the backs were scanned reads them (#3786). */
function scannedCards(
  pairing: PairingState<File>,
  previews: ReadonlyMap<File, ScanPreview>
): ScannedCard[] {
  const sides = new Map([...previews].map(([file, p]) => [file, p.side]));
  return addableCards(arrangeCards(pairing, sides)).flatMap(({ front, back }) => {
    const f = previews.get(front)?.pieces;
    const b = back && previews.get(back)?.pieces;
    return f && b ? [{ front: f, back: b }] : [];
  });
}

/** Where the answer to *How the backs are scanned* came from (#3786), until the collector picks one. */
function TurnoverOrigin({ recognised }: { recognised: boolean }) {
  return recognised ? (
    <Tooltip content="Worked out from where the stamps lie on the fronts and on the backs.">
      <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>recognised</span>
    </Tooltip>
  ) : (
    <Tooltip content="The stamps lie so that more than one way fits. This is the answer used last time.">
      <span style={WARNING_CHIP}>
        <Icon name="warning" size="sm" /> Not recognised
      </span>
    </Tooltip>
  );
}

const CARD_CHECK_TEXT: Record<CardCheck, { label: string; hint: string }> = {
  unsure: {
    label: "Front or back?",
    hint: "The app is not sure which side a scan of this card shows, so it went by the file order.",
  },
  "other-way": {
    label: "Scanned the other way round?",
    hint: "The two scans of this card came in the opposite order to the other cards.",
  },
  "no-front": {
    label: "No front",
    hint: "This looks like a back, and no front comes before it.",
  },
};

/** Why a card of the pairs list should be looked at (#3778), with the tick that says it is right. A
 * back with no front has no such tick: it cannot be added as it stands. */
function CardCheckChip({ check, onConfirm }: { check: CardCheck; onConfirm: (() => void) | null }) {
  const { label, hint } = CARD_CHECK_TEXT[check];
  return (
    <span style={{ ...WARNING_CHIP, padding: 0, overflow: "hidden", alignItems: "stretch" }}>
      <Tooltip content={hint}>
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.25rem",
            padding: "0.125rem 0.5rem",
          }}
        >
          <Icon name="warning" size="sm" /> {label}
        </span>
      </Tooltip>
      {onConfirm && <ChipAnswer label="This card is right" icon="check" onClick={onConfirm} />}
    </span>
  );
}

/** The pairs dialog's width (#3059): wide enough for three card tiles across on an ordinary screen,
 * never wider than the window allows. */
const PAIRS_DIALOG_WIDTH = `min(80rem, ${DIALOG_MAX_WIDTH})`;

/** The narrowest a card tile gets (#3059) — its two pictures still large enough to tell one card
 * from the next and a front from its back by eye. */
const PAIR_TILE_MIN = "22rem";

/**
 * One side of a card in the pairs list (#2599, #3059): a large square picture with the file name
 * small beneath. A back is drawn turned as its cut will be (`scanPreviewTurn`), so it appears as it
 * will sit on the card and follows *How the backs are scanned* at once. While the picture is being
 * made the frame is empty; a scan the browser cannot draw keeps a plain frame that says so. A click
 * enlarges the card's two sides together; the × on hover takes this one file off the list. A card
 * with no back, or a back with no front, shows a dashed frame that says so. The side the app is not sure
 * of says so above its picture (#3778).
 */
function PairScan({
  file,
  side,
  unsure,
  preview,
  turnover,
  onOpen,
  onRemove,
}: {
  file: File | null;
  side: "front" | "back";
  unsure: boolean;
  preview: ScanPreview | undefined;
  turnover: BackTurnover;
  onOpen: () => void;
  onRemove: () => void;
}) {
  const [hover, setHover] = useState(false);
  const src = preview?.src ?? null;
  const turn = scanPreviewTurn(side, turnover);
  const sideLabel = side === "front" ? "Front" : "Back";
  const frame: React.CSSProperties = {
    position: "relative",
    width: "100%",
    aspectRatio: "1 / 1",
    borderRadius: "0.375rem",
    overflow: "hidden",
    background: "var(--color-bg-page)",
    border: file ? "1px solid var(--color-border)" : "1px dashed var(--color-border)",
    boxSizing: "border-box",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
    cursor: file ? "zoom-in" : "default",
    color: "var(--color-text-muted)",
    fontSize: "0.8125rem",
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", minWidth: 0 }}>
      <span
        style={{
          fontSize: "0.6875rem",
          fontWeight: 600,
          textTransform: "uppercase",
          letterSpacing: "0.04em",
          color: unsure ? "var(--color-warning)" : "var(--color-text-muted)",
        }}
      >
        {sideLabel}
        {unsure && " · not sure"}
      </span>
      {file ? (
        <div
          style={{ position: "relative" }}
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
        >
          <button
            type="button"
            onClick={onOpen}
            aria-label={`Enlarge ${file.name} — ${side}`}
            style={frame}
          >
            {src ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={src}
                alt={`${file.name} — ${side}`}
                draggable={false}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: THUMB_OBJECT_FIT,
                  display: "block",
                  transform: turn ? `rotate(${turn}deg)` : undefined,
                }}
              />
            ) : (
              <span>{preview ? "No preview" : null}</span>
            )}
          </button>
          {hover && (
            <button
              type="button"
              onClick={onRemove}
              aria-label={`Remove ${file.name} from the list`}
              title="Remove this file only"
              style={{
                position: "absolute",
                top: "0.375rem",
                right: "0.375rem",
                width: "1.75rem",
                height: "1.75rem",
                borderRadius: "999px",
                border: "1px solid var(--color-border)",
                background: "var(--color-bg-elevated)",
                color: "var(--color-text-secondary)",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                padding: 0,
              }}
            >
              <Icon name="close" size="sm" />
            </button>
          )}
        </div>
      ) : (
        <div style={frame}>No {side}</div>
      )}
      <span
        title={file?.name}
        style={{
          fontSize: "0.75rem",
          color: "var(--color-text-muted)",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          minHeight: "1rem",
        }}
      >
        {file?.name ?? ""}
      </span>
    </div>
  );
}

/**
 * How a card's backs were made (#1555) — each stamp turned over in place, or the whole card turned
 * over left to right or top to bottom, which mirrors where each back sits and decides how the backs
 * are paired. A select of three, since none of them is the other of any one.
 */
function BackTurnoverSelect({
  value,
  busy,
  label,
  onChange,
}: {
  value: BackTurnover;
  busy: boolean;
  label: string;
  onChange: (turnover: BackTurnover) => void;
}) {
  return (
    <Tooltip content="How the backs were scanned. Turning the whole card over mirrors where each back lies, and the backs are paired with their fronts accordingly. Changing it after the backs are cut pairs them again; pairs made by hand are kept.">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as BackTurnover)}
        aria-label={label}
        disabled={busy}
        style={{ ...LABEL_INPUT_STYLE, width: "auto" }}
      >
        {BACK_TURNOVERS.map((t) => (
          <option key={t} value={t}>
            {BACK_TURNOVER_LABEL[t]}
          </option>
        ))}
      </select>
    </Tooltip>
  );
}

/** What pairing a card's backs again did, in one sentence (#1555). */
function turnoverReportText(report: BackTurnoverReport): string {
  if (report.pairingMode === "manual") {
    return "The two sides hold different numbers of stamps, so the backs are on the strip to be paired by hand.";
  }
  const parts = [`${report.paired} paired by position`];
  if (report.toCopies > 0) parts.push(`${report.toCopies} of them given to copies already made`);
  if (report.backOnly > 0) {
    parts.push(
      report.copyHadBack > 0
        ? `${report.backOnly} left to pair by hand (${report.copyHadBack} because the copy already has a back picture)`
        : `${report.backOnly} left to pair by hand`
    );
  }
  if (report.kept > 0) parts.push(`${report.kept} kept as ${report.kept === 1 ? "it was" : "they were"}`);
  const marks =
    report.marksReplaced.length > 0
      ? ` — ${report.marksReplaced.length} ${report.marksReplaced.length === 1 ? "mark" : "marks"} replaced by the one given last`
      : "";
  return `Backs paired again: ${parts.join(", ")}${marks}.`;
}

const LABEL_INPUT_STYLE: React.CSSProperties = {
  width: "12rem",
  padding: "0.25rem 0.5rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border-strong)",
  background: "var(--color-bg-page)",
  color: "var(--color-text-primary)",
  font: "inherit",
  fontSize: "0.8125rem",
};

// ── Tiles ────────────────────────────────────────────────────────────────────────────────────

/**
 * One tile on the card.
 *
 * **The strip is a map of the card on the desk**: position *n* here is position *n* on the
 * stockbook, and that correspondence is how a tile is matched to the piece in the tweezers. So a
 * worked tile never disappears and never moves — it steps back, keeps its square, and keeps its
 * picture. Narrowing to what is left is the *N tiles unidentified* chip's job, not the layout's.
 *
 * A **consumed** tile shows its copy's front, which is the tile's own front row under its new owner
 * (consuming reassigns `tileId → itemId`, so no picture ever went anywhere). A tile that went well
 * must not look more broken than one that became nothing.
 *
 * **Every state opens the tile dialog, and none of them navigates** (#584). A consumed tile used to
 * be an `<a>` to its copy, which made it the one tile that could not be inspected — and took the
 * collector off the purchase screen mid-pass, which on a card of forty worked in one sitting is
 * exactly when leaving costs most. The way to the copy is *Open copy* inside the dialog: a real
 * link, so it still opens in a tab beside the card, but taken when it is meant.
 *
 * **The emphasis is on the tiles still waiting, and the state is *marked* rather than shaded**
 * (#582). The strip is read to answer what is *left*, so the queue is what stands out: a waiting
 * tile wears the accent edge this app uses everywhere for "this needs you", and a settled one
 * simply lets its picture recede. It used to be the other way round — everything drawn alike with
 * the done pile at 60% — and on a strip of forty that is not a difference the eye can find, because
 * the scans themselves vary in brightness far more than the fade does: a pale stamp on a dark card
 * already read as handled.
 *
 * A tile **set aside to check** (#597) sits between the two: it wears its own mark and its own
 * coloured edge, but its picture does not recede, because it is outstanding work and not a piece
 * that has been finished with.
 *
 * A fade also cannot say **which** end a tile reached, and the two are not degrees of one thing —
 * one piece became a copy, the other deliberately became nothing. So each carries a badge,
 * `photo-thumb.tsx`'s own device for exactly this problem: an opaque mark with a hairline ring,
 * which says the same thing whatever sits behind it — drawn in the card's chrome strip and never
 * over the scan (#628). They differ on three axes at once — filled versus outlined, accent versus
 * neutral, `check` versus `excluded` — so that at thumbnail size neither can be mistaken for a
 * weaker version of the other. The copy number in the
 * footer stays as the consumed tile's own anchor; the badge is what is legible at a glance, and the
 * number is what is legible when you look.
 */
function TileCell({
  tile,
  collectionId,
  side,
  chrome,
  worklist,
  droppable,
  arrived,
  selected,
  ordinal,
  onToggleSelected,
  onOpen,
  onDropBack,
  onMark,
  onKey,
  busy,
}: {
  tile: ScanTileData;
  collectionId: string;
  /** The side the square shows (#2350). Nothing else on it changes with the side. */
  side: TileSide;
  /** The sizes of what sits on the frame, from the strip's tile size (#1971). */
  chrome: ScanTileChrome;
  /** Drawn as one line of the **pull list** (#853) — the strip narrowed to the discards, read with
   * a stamp in the other hand. Two things change, and both are the same change: what is on the
   * square stops describing the app and starts describing the piece. The picture is at full
   * strength, because there is nothing here for a discard to recede *from* any more and a dimmed
   * scan is the harder one to match against the card; and the note is on the square rather than
   * only in the hover, because it is what confirms this is the right piece to take out. The word
   * *discarded* goes the other way — twelve squares all saying it is twelve things to read past. */
  worklist: boolean;
  droppable: boolean;
  /** The square a copy's scan marker came for (#1924) — flashed once, as an arrived lot card is. */
  arrived: boolean;
  /** Ticked to be identified with the others (#596). */
  selected: boolean;
  /** Its place in the order the ticked tiles were ticked (#1220), while it is ticked. */
  ordinal?: number;
  onToggleSelected: () => void;
  onOpen: () => void;
  onDropBack: (backTileId: string) => void;
  /** Mark this tile's condition and certificate (#1550). */
  onMark: (patch: MarkPatch) => void;
  /** A key pressed with the square focused — its abbreviation marks it. */
  onKey: (e: React.KeyboardEvent<HTMLElement>) => void;
  busy: boolean;
}) {
  const [over, setOver] = useState(false);
  /** Reached an end: became a copy, or deliberately became nothing. A **parked** tile is not one of
   * them (#597) — it is a waiting tile that cannot be settled today, so its picture does not recede
   * and its square keeps every affordance a waiting one has. */
  const settled = tile.state === "consumed" || tile.state === "discarded";
  const parked = tile.state === "parked";
  /** Whether this tile can be ticked at all — a settled one has already reached an end. */
  const selectable = isSelectableTile(tile);
  // The picture follows the photo row to whoever owns it now — on the side the strip shows, or the
  // front of a tile with no back (#2350).
  const picture = stripPicture(tile, side);
  const photoId = picture.photoId;
  const aiBadge = tileAiBadgeText(stripTileAi(tile));
  /** The mark check (#3426): a red frame where the AI saw what the marked condition rules out. */
  const check = selectable ? (tile.markCheck ?? null) : null;
  const overprint = selectable ? (tile.overprintNote ?? null) : null;

  const style: React.CSSProperties = {
    display: "block",
    // **The frame is the cell, never the picture** (#1976). A button sizes to its content even as a
    // block, so without these a narrow, tall picture drew a frame only as wide as itself, and the
    // tick box — placed against the cell — floated in the gap beside it. Filling the cell both ways
    // makes every frame in a row the same size, the picture fitted and centred in it.
    width: "100%",
    flex: 1,
    padding: 0,
    textAlign: "left",
    font: "inherit",
    color: "inherit",
    textDecoration: "none",
    cursor: "pointer",
    // Always two pixels, so nothing shifts by a pixel as a tile settles — only the colour moves.
    // A tile still waiting takes the accent edge; a settled one drops back to the plain border,
    // and the warning edge of a copy nobody described (#567) outranks both, being the one thing
    // here that is news rather than state.
    // A **parked** tile (#597) keeps a coloured edge because it is still outstanding, but not the
    // accent one: the accent means *this needs you now*, and the whole point of parking is that this
    // piece does not, until the lamp is on the desk.
    // A **likely mark mistake** (#3426) outranks them all, red and with a glow drawn outside the
    // two pixels, so the frame still does not shift; an amber case is the same edge, dashed.
    border: `2px ${check?.level === "amber" ? "dashed" : "solid"} ${
      check
        ? MARK_CHECK_TONE[check.level].border
        : tile.outsideDescription
        ? "var(--color-warning-border)"
        : settled
          ? "var(--color-border)"
          : parked
            ? "var(--color-warning-border)"
            : "var(--color-accent)"
    }`,
    // The drop target needs its own signal now that waiting tiles are accent-edged already —
    // and a droppable tile is by definition one of them, so a halo rather than a fourth colour.
    // A **ticked** tile (#596) wears the solid version of that halo: the tick in the corner is what
    // says which square is in, and the ring is what makes a run of them legible across the strip at
    // a glance, which is the whole point of ticking them together.
    boxShadow: over
      ? "0 0 0 3px var(--color-accent-soft)"
      : selected
        ? "0 0 0 3px var(--color-accent)"
        : check?.level === "red"
          ? `0 0 0 2px ${MARK_CHECK_TONE.red.border}, 0 0 12px ${MARK_CHECK_TONE.red.border}`
          : undefined,
    borderRadius: "0.375rem",
    overflow: "hidden",
    background: droppable ? "var(--color-bg-subtle)" : "transparent",
    position: "relative",
  };

  const body = (
    <>
      {/* **The tile's chrome strip** (#628) — an empty band across the top of the card, reserved so
          that the marks anchored to its corners land *beside* the picture rather than on it. Both
          of them used to sit over the scan: the tick over the top-right corner of the stamp, the
          state badge over the top-left. A stamp is judged from this square — and an opaque box
          covering a corner reads as a torn one, which is the one thing a scan of a stamp must never
          be able to say by accident.

          The band is on **every** tile, not only the ones currently wearing a mark, for the same
          reason the border is always two pixels: nothing may shift by a pixel as a tile settles.
          Its height clears the corner marks with their inset, and grows with them as the tile does
          (#1971) — the marks get larger by the band getting taller, never by reaching over the scan. */}
      <div style={{ height: `${chrome.bandRem}rem` }} />
      {/* The crop is inset from the frame rather than flush with it. A tile is a scan of a stamp
          on a black card, so its own edges are often dark — and an edge drawn right up against
          them merges into the picture, which is exactly the legibility the coloured edge is here
          to provide. The gap is what makes it read as a frame at all. */}
      <div style={{ padding: "0 0.25rem" }}>
        <TileImage
          photoId={photoId}
          collectionId={collectionId}
          alt={`Tile ${tile.position + 1}, ${picture.shown}`}
          // A tile that has been dealt with steps back without disappearing: it is still part of
          // the record of the card, and a discarded one is the only record there is. The *picture*
          // is what recedes, never the badge or the label over it — a mark that faded with the
          // scan would be the fade this replaced, wearing a shape.
          dimmed={settled && !worklist}
          // The one honest placeholder: the copy this tile became has been deleted, so its images
          // went with it and there is nothing left to show. Said in words, because a broken-looking
          // square is what every consumed tile used to look like.
          emptyLabel={tile.state === "consumed" ? "copy deleted" : undefined}
        />
      </div>
      {/* Backs asked for and this tile has none (#2350): its front stays, so the grid keeps its
          shape, and the words say which side it is — under the picture, never over the stamp. */}
      {picture.noBack && photoId && (
        <div
          style={{
            padding: "0.15rem 0.3rem 0",
            fontSize: `${chrome.labelFontRem}rem`,
            lineHeight: 1.3,
            color: "var(--color-text-muted)",
            textAlign: "center",
          }}
        >
          no back
        </div>
      )}
      {(settled || parked) && <TileStateBadge state={tile.state} chrome={chrome} />}
      {/* The label row is frame too, under the picture: its number and the handled tick are read
          across a strip at a glance, so they are set at the tile's own size (#1971), the number in
          the secondary ink rather than the muted one. */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.25rem",
          padding: "0.15rem 0.3rem",
          fontSize: `${chrome.labelFontRem}rem`,
          lineHeight: 1.3,
          color: "var(--color-text-muted)",
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem", minWidth: 0 }}>
          <span style={{ fontWeight: 600, color: "var(--color-text-secondary)", fontVariantNumeric: "tabular-nums" }}>
            {tile.position + 1}
          </span>
          {/* **What the AI made of it** (#3182): how many stamps are on its shortlist, or *none
              fits* — read across the strip, it says which squares already have an answer waiting
              in their dialog. Only on a tile still waiting; a settled one says what it became. */}
          {aiBadge && <TileAiBadge text={aiBadge} />}
          {/* **Looks like another tile on this card** (#3273): near-identical fronts, by perceptual
              hash — a hint for ticking them together, never an action. Only on a tile still to be
              identified; the read sends nothing for any other. */}
          {tile.looksLike && tile.looksLike.length > 0 && <TileLookalikeBadge positions={tile.looksLike} />}
        </span>
        {tile.state === "consumed" ? (
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {tile.item ? formatItemNo(tile.item.itemNo) : "copy deleted"}
          </span>
        ) : tile.state === "discarded" ? (
          // Silent on the pull list, where every square is a discard and the word is the noise the
          // chip was pressed to get away from. The corner mark stays either way.
          worklist ? null : (
            <span>discarded</span>
          )
        ) : parked ? (
          // In words as well as in the corner mark, for the same reason a discard says so: the
          // badge is what is legible at a glance across a strip of forty, and the label is what is
          // legible when the collector stops on one square.
          <span>to check</span>
        ) : (
          // A tile with no back is the ordinary case, not a fault: backs are optional and a card
          // may never be turned over at all. Marked quietly rather than warned about.
          <Icon name={tile.backPhotoId ? "check" : "noPhoto"} size={chrome.icon} />
        )}
      </div>
      {/* **An overprint the AI told apart from a postmark** (#3426), so a mint stamp with a violet
          handstamp is seen to have been looked at, not missed. Only under a tile whose marked
          condition expects no postmark (#3791): anywhere else there is nothing to mistake. */}
      {overprint && (
        <div
          data-testid="tile-overprint-note"
          style={{
            padding: "0 0.25rem 0.25rem",
            fontSize: "0.625rem",
            lineHeight: 1.3,
            color: "var(--color-tag-violet)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          overprint {overprint} · not a cancel
        </div>
      )}
      {/* **The shortlist, on the strip** (#607) — because that is what makes a return sitting
          plannable: five pieces narrowed to the same pair is one comparison at the colour key, not
          five, and reading that off the strip is what says so. Short labels, one catalogue number
          each: a square can be as narrow as 5.5 rem (#1922) and the full identity is a hover and a click away. */}
      {parked && tile.candidates.length > 0 && (
        <div
          style={{
            padding: "0 0.25rem 0.25rem",
            fontSize: "0.625rem",
            lineHeight: 1.3,
            color: "var(--color-text-muted)",
            overflow: "hidden",
          }}
        >
          {tile.candidates.map(candidateShortLabel).join(" · ")}
        </div>
      )}
      {/* **Why this one was taken out** (#853), on the square and not only in the hover — the same
          place and the same shape the parked tile's shortlist takes, for the same reason: on a strip
          of a dozen it is what tells them apart, and hovering twelve squares one at a time is not
          something to do with a stamp in the other hand. Only on the pull list; on the full strip a
          discard's note stays in the hover, where a settled tile's detail belongs. */}
      {worklist && tile.state === "discarded" && tile.note && (
        <div
          style={{
            padding: "0 0.25rem 0.25rem",
            fontSize: "0.625rem",
            lineHeight: 1.3,
            color: "var(--color-text-muted)",
            overflow: "hidden",
          }}
        >
          {tile.note}
        </div>
      )}
    </>
  );

  return (
    // The square and its tick box are **siblings**, not one inside the other (#596): the cell has
    // been one button since #584 and a control nested in a button is neither valid nor clickable
    // without fighting it. So the box sits over the corner and the rest of the square keeps meaning
    // exactly what it meant — click it and the tile's dialog opens, in every state.
    // A column, so the square can stretch to the row's height (#1976): a tile wearing a shortlist or a
    // discard note is taller, and its neighbours' frames grow to match rather than stopping short.
    <div style={{ position: "relative", display: "flex", flexDirection: "column" }} data-tile-id={tile.id}>
      {/* The square's own hint — what the tile is and what became of it, and for a parked one the
          note saying what to check. The wrapper is a stretching column rather than the tooltip's
          `inline-flex` span, which would let the square shrink to its picture (#1976). */}
      <ThumbPreview
        src={photoId ? `/api/collections/${collectionId}/photos/${photoId}/full` : null}
        thumbSrc={photoId ? `/api/collections/${collectionId}/photos/${photoId}/thumb` : null}
        label={tileTitle(tile)}
        style={{ display: "flex", flexDirection: "column", flex: 1 }}
      >
        <button
          type="button"
          data-tile-square
          // The settings field's flash rather than the lot card's (#1470): a square has no surface
          // of its own to fade back to, and its resting ring is drawn inline, which an animation
          // outranks only while it runs.
          className={arrived ? "field-arrival-flash" : undefined}
          onClick={onOpen}
          onKeyDown={onKey}
          onDragOver={(e) => {
            if (!droppable) return;
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            if (!droppable) return;
            e.preventDefault();
            setOver(false);
            const id = e.dataTransfer.getData("text/x-scan-tile");
            if (id) onDropBack(id);
          }}
          style={style}
        >
          {body}
        </button>
      </ThumbPreview>
      {/* Only where identifying is still possible. A settled tile has reached an end, so a box on
          it would be an offer the write refuses — and the strip's right end is free precisely
          because its left end is where a settled tile says which end it reached (#582). Both marks
          sit in the chrome band above the picture (#628), never over the stamp itself. */}
      {/* **The tile's mark** (#1550) — its condition and certificate, given before it is identified
          — in the chrome band between the state badge and the tick, so a card can be checked at a
          glance before identifying and the stamp itself is never covered (#628). The chip area is
          the picker's trigger. Only on a tile still to be identified: once it has reached an end,
          the mark has nothing left to seed and the copy says what it is. */}
      {selectable && (
        <TileMarkSlot
          collectionId={collectionId}
          mark={tile.mark}
          check={check}
          chrome={chrome}
          disabled={busy}
          onMark={onMark}
          // Between the two corners, which are the band's height square — a parked tile wears the
          // badge in the left one and the box in the right.
          style={{
            position: "absolute",
            top: 0,
            height: `${chrome.bandRem}rem`,
            alignItems: "center",
            left: `${chrome.boxRem + 2 * chrome.insetRem}rem`,
            right: `${chrome.boxRem + 2 * chrome.insetRem}rem`,
          }}
        />
      )}
      {/* **What it was identified as** (#3293) — the copy's condition, in the same place and the
          same chips a waiting tile's mark wears, so a worked card still reads at a glance. Read-only
          and click-through: a press on it opens the tile, as anywhere else on the band. */}
      {tile.state === "consumed" && tile.item && (
        <span
          data-testid="tile-copy-condition"
          style={{
            position: "absolute",
            top: 0,
            height: `${chrome.bandRem}rem`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            minWidth: 0,
            overflow: "hidden",
            pointerEvents: "none",
            left: `${chrome.boxRem + 2 * chrome.insetRem}rem`,
            right: `${chrome.boxRem + 2 * chrome.insetRem}rem`,
          }}
        >
          <TileCopyConditionChips
            collectionId={collectionId}
            conditionId={tile.item.conditionId}
            certificateStatusId={tile.item.certificateStatusId}
            chipStyle={{ fontSize: `${chrome.markFontRem}rem`, padding: chrome.markPadding }}
          />
        </span>
      )}
      {selectable && (
        // **The whole corner ticks it** (#1971, #1589's rule): the band's height square at the
        // tile's top right, not the box alone — the same label cell a list row's checkbox sits in,
        // so a near miss on the corner still lands, and never opens the tile beneath it.
        <CheckCell
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            width: `${chrome.boxRem + 2 * chrome.insetRem}rem`,
            height: `${chrome.bandRem}rem`,
            justifyContent: "flex-end",
            alignItems: "flex-start",
            // The glyph box the cell hover-lights has a padding of its own; the inset is measured
            // from the frame to the tick box, so that padding comes out of it.
            padding: `calc(${chrome.insetRem}rem - ${CELL_GLYPH.padding})`,
            borderTopRightRadius: "0.375rem",
          }}
        >
          <TickBox
            state={selected ? "on" : "off"}
            ordinal={selected ? ordinal : undefined}
            label={
              selected && ordinal != null
                ? `Ticked ${ordinal}${ordinalSuffix(ordinal)} — untick to leave it out`
                : `Identify tile ${tile.position + 1} together with the others`
            }
            sizeRem={chrome.boxRem}
            icon={chrome.icon}
            onToggle={onToggleSelected}
          />
        </CheckCell>
      )}
    </div>
  );
}

/**
 * The tick box the tile strip's selection is made of (#596) — on a tile, and on a batch header for
 * everything still waiting under it.
 *
 * Drawn rather than `<input type="checkbox">` for the one reason a native box could not manage: the
 * batch's third state. *Partial* is a fact the collector needs on a card being worked through in
 * runs, and `indeterminate` is a DOM property with no attribute, so a native box would need an
 * effect to set it and would still be styled by the platform rather than by this app's tokens.
 *
 * The mark is the strip's own device — an opaque badge with a hairline ring, `photo-thumb`'s
 * reserved-slot marker (#582) — so it says the same thing wherever the caller puts it: in a batch
 * header, or in the chrome band a tile reserves for it above the picture (#628).
 */
function TickBox({
  state,
  ordinal,
  label,
  disabled,
  sizeRem = 1.05,
  icon = "xs",
  onToggle,
  style,
}: {
  state: TileBoxState;
  /** The tile's turn in the order ticked (#1220) — drawn in place of the tick, so the strip reads as
   * the sequence the pieces will take an issue's stamps in. Absent on a batch box. */
  ordinal?: number;
  label: string;
  disabled?: boolean;
  /** The box's side — a tile's grows with the tile (#1971); a batch header's stays at its line's. */
  sizeRem?: number;
  icon?: IconSize;
  onToggle: () => void;
  style?: React.CSSProperties;
}) {
  const on = state === "on";
  return (
    // The wrapper carries the positioning the caller asked for (the tile corner is absolute), not
    // the button: a tooltip measures its trigger, and an absolutely-positioned child would leave it
    // measuring an empty span somewhere else in the flow.
    <Tooltip content={label} style={style}>
      <button
        type="button"
        role="checkbox"
        aria-checked={state === "partial" ? "mixed" : on}
        aria-label={label}
        disabled={disabled}
        onClick={(e) => {
          // The tile's own square is a button that opens its dialog (#584), and this sits on top of
          // it: without stopping here, ticking a tile would also open it.
          e.stopPropagation();
          onToggle();
        }}
        style={{
          minWidth: `${sizeRem}rem`,
          height: `${sizeRem}rem`,
          flexShrink: 0,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          padding: ordinal != null && ordinal > 9 ? `0 ${sizeRem * 0.2}rem` : 0,
          borderRadius: "0.25rem",
          border: "none",
          background: on ? "var(--color-accent)" : "var(--color-bg-elevated)",
          color: on ? "#fff" : "var(--color-accent)",
          boxShadow: on
            ? "0 0 0 1px rgba(0,0,0,0.25)"
            : "0 0 0 1px var(--color-border-strong)",
          cursor: disabled ? "default" : "pointer",
          opacity: disabled ? 0.5 : 1,
        }}
      >
        {state === "on" && ordinal != null ? (
          <span style={{ fontSize: `${sizeRem * 0.6}rem`, fontWeight: 700, lineHeight: 1 }}>{ordinal}</span>
        ) : state === "on" ? (
          <Icon name="check" size={icon} />
        ) : state === "partial" ? (
          // The dash every level of #571's selection shows while only part of it is in.
          <span
            style={{
              width: `${sizeRem * 0.5}rem`,
              height: "2px",
              borderRadius: "1px",
              background: "var(--color-accent)",
            }}
          />
        ) : null}
      </button>
    </Tooltip>
  );
}

/**
 * What is ticked, and the one press that opens it (#596).
 *
 * **The count is stated before anything happens**, as every other bulk action on this screen does: a
 * collector who ticked a run across two batches should not have to count the ring-marked squares to
 * know how many pieces the answer will be about.
 *
 * **It opens the tile dialog rather than acting.** It used to offer exactly one outcome — identify
 * them as one stamp — which left a ticked run with no way to be discarded or set aside, the two
 * answers a card of junk and a run of one doubtful variant need most. The fix is not a button per
 * outcome here: the outcomes are a vocabulary that already exists one surface over, together with the
 * pictures they are chosen from, and this bar cannot show a picture. So it counts and opens, and
 * `tile-identify-dialog.tsx` stays the one place a tile's fate is decided.
 *
 * **It stays in view while the tiles scroll under it.** Ticking a run that crosses two cards means
 * scrolling — a parcel can hold a dozen batches of thirty squares — and a bar pinned to the top of
 * the card would be a bar the collector has to scroll back up to every time, having lost sight of
 * both the count and the button that acts on it. It pins to the top of the viewport, like every
 * other header on this screen, and travels no further than the card it belongs to.
 *
 * **It counts what the chip is showing, and says so in as many words while that is fewer than what
 * is ticked** (#1020). This is the wording the whole change turns on, and it is the accepted cost
 * of the rule rather than a detail of it: pressing a chip moves the number without anything being
 * deselected, so *3 tiles selected* becomes *1 of 3 ticked tiles in view*, and a collector who does
 * not already hold the distinction between *ticked* and *in view* would otherwise read the drop as
 * the app having lost his selection. Three things carry it. The headline names **both** figures, so
 * the 3 he built is still on screen. A second line says what became of the other two in the only
 * terms that matter — they are still ticked, and the chip is what is hiding them. And the button
 * names the number it will actually act on, which is the half a bare *Work through* would leave him
 * to infer from a headline that now has two numbers in it.
 *
 * **Clear clears the whole selection, hidden squares included**, and its hint says so while any are
 * hidden. The alternative — unticking only what is on screen — empties the bar and leaves ticks
 * standing that no control on screen can then reach, which is a worse thing to do to a collector
 * than a wide clear he was warned about. The rule's second half is about an **identification**
 * reaching a square nobody looked at; clearing writes nothing to a tile.
 */
/** `1st`, `2nd`, `3rd`, `11th` — the tick box's hint names a tile's turn the way it is said. */
function ordinalSuffix(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return "th";
  return n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
}

function TileSelectionBar({
  collectionId,
  count,
  tickedCount,
  marks,
  onMark,
  busy,
  onOpen,
  onClear,
  stickyTop,
}: {
  collectionId: string;
  /** Ticked **and on screen** — what the button acts on. */
  count: number;
  /** Ticked in the whole card, chip or no chip. Equal to `count` while nothing is hidden. */
  tickedCount: number;
  /** The marks of the tiles in view (#1550), so the picker can say what they already are. */
  marks: (TileMark | null)[];
  /** Mark the ticked tiles in view — the same rule as the button beside it: never a hidden one. */
  onMark: (patch: MarkPatch) => void;
  busy: boolean;
  onOpen: () => void;
  onClear: () => void;
  stickyTop: number;
}) {
  const hidden = tickedCount - count;
  const { barRef, stuck } = useStuck(stickyTop);
  return (
    <div
      ref={barRef}
      style={{
        position: "sticky",
        // The whole page scrolls, so this is measured from the app's own top edge
        // (`STICKY_TOOLBAR_STYLE`), under whatever the page pins above the card (#1410). The
        // z-index sits above the tiles but below the portalled menus and dialogs that must cover it.
        top: stickyTop,
        zIndex: 5,
        display: "flex",
        alignItems: "center",
        gap: "0.625rem",
        flexWrap: "wrap",
        padding: "0.5rem 0.75rem",
        borderRadius: "0.5rem",
        border: "1px solid var(--color-accent)",
        // Opaque, because tiles now pass beneath it.
        background: "var(--color-accent-soft)",
        boxShadow: stuck ? "0 6px 8px -6px rgba(0, 0, 0, 0.28)" : undefined,
        fontSize: "0.8125rem",
      }}
    >
      <strong>
        {hidden > 0
          ? // The noun follows the **total**, not the number in view: `0 of 1 ticked tiles` is the
            // reachable case (tick one square, press a chip that hides it) and it reads as a
            // template rather than as a sentence.
            `${count} of ${tickedCount} ticked ${tickedCount === 1 ? "tile" : "tiles"} in view`
          : `${count} ${count === 1 ? "tile" : "tiles"} selected`}
      </strong>
      <span style={{ color: "var(--color-text-secondary)" }}>
        {[
          // What can be done with them, in the order the collector will want it: identifying them
          // together is what ticking is for, and the other two are why they are named here at all.
          // Omitted with nothing in view, where there is no pass on offer to describe.
          count > 0
            ? "Identify them as one stamp or as the stamps of a checklist, set them aside to check, or discard them — together."
            : null,
          // And where the chip is hiding some, what became of them — in the two terms that stop the
          // number reading as a loss: still ticked, and back when the chip goes.
          hidden === 0
            ? null
            : hidden === 1
              ? "The other one is still ticked and comes back when the chip is released."
              : `The other ${hidden} are still ticked and come back when the chip is released.`,
        ]
          .filter(Boolean)
          .join(" ")}
      </span>
      <span style={{ flex: 1 }} />
      <Tooltip
        content={
          hidden > 0
            ? `Untick all ${tickedCount}, including the ${hidden} the chip is hiding`
            : ""
        }
      >
        <SmallButton onClick={onClear} disabled={busy}>
          Clear
        </SmallButton>
      </Tooltip>
      {/* Marking the ticked tiles at once (#1550) — a run read off the card as all MNG is one pick
          rather than one per square. Over the tiles in view only, as the pass beside it is. */}
      {count > 0 && (
        <TileMarkPicker
          collectionId={collectionId}
          targets={marks}
          disabled={busy}
          ariaLabel="Mark the ticked tiles"
          hint={`Mark the condition, certificate, faults and tags of the ${count} ticked ${count === 1 ? "tile" : "tiles"} in view, before identifying them`}
          triggerStyle={smallButtonStyle({ disabled: busy })}
          onPatch={onMark}
        >
          <Icon name="mark" size="sm" /> Mark…
        </TileMarkPicker>
      )}
      {/* Absent rather than disabled at nothing-in-view: there is no pass to offer over squares
          the chip is hiding, and a dead button beside a live *Clear* reads as a fault. */}
      {count > 0 && (
        <SmallButton onClick={onOpen} disabled={busy} primary>
          <Icon name="scan" size="sm" /> Work through {count} {count === 1 ? "tile" : "tiles"}
        </SmallButton>
      )}
    </div>
  );
}

/**
 * Whether the selection bar is currently pinned, so the drop shadow appears only then — at rest it
 * is one more box in the column and needs no lift.
 *
 * The bar watches itself against a viewport shortened at the top to one pixel past its pin line:
 * while it flows with the column it is fully inside that box, and the moment it pins at
 * `stickyTop` that pixel is cut off. No sentinel element, which in this flex column would have
 * carried a gap of its own.
 */
function useStuck(stickyTop: number) {
  const barRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => setStuck(entry.intersectionRatio < 1),
      // The bottom edge is pushed far out of the way so a bar scrolling up into view from below —
      // clipped by the viewport's foot, not pinned at its head — is not mistaken for a stuck one.
      { threshold: [1], rootMargin: `-${Math.max(0, Math.round(stickyTop)) + 1}px 0px 9999px 0px` }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [stickyTop]);
  return { barRef, stuck };
}

/**
 * What became of a settled tile, said at the left end of its chrome strip (#582).
 *
 * `photo-thumb.tsx`'s reserved-slot marker is the pattern: a small badge rather than a coloured
 * frame, opaque and hairline-ringed, so it says the same thing whatever sits behind it. That
 * independence from the photograph is the whole point — the thing a fade could never manage on a
 * strip where the scans vary more than the fade did. It sits in the band the card reserves above
 * the picture (#628) rather than over the scan, so a mark can never be read as a torn corner.
 *
 * The two ends are drawn as **different kinds of mark, not two strengths of one**: a copy is a
 * filled accent tick — something was made — and a discard is an outlined neutral `excluded` — the
 * app's own glyph for a thing deliberately set aside. Filled versus outlined survives being 15 px
 * across, which two hues of the same badge would not.
 *
 * `aria-hidden`: the cell's `title` already names the outcome in words, and a screen reader reading
 * "became copy #42" does not also need "check".
 */
/** A tile as the AI's card strip counts it (#3182). */
function stripTileAi(tile: ScanTileData): StripTileAi {
  return {
    state: tile.state,
    hasFront: tile.frontPhotoId != null,
    aiStatus: tile.aiSuggestion?.status ?? null,
    aiRows: tile.candidates.filter((c) => c.ai != null).length,
  };
}

/** A mark check as the tile chip's hint: its sentences and notes, one line. */
function markCheckSentence(check: TileMarkCheck): string {
  const { sentences, notes } = markCheckText(check);
  return [...sentences, ...notes].join(" ");
}

/** The list's rows: every tile with a mark check, on one card or on every card (`batchNo` null). */
function markMistakeRows(batches: readonly ScanBatchData[], batchNo: number | null): MarkMistakeRow[] {
  return batches
    .filter((b) => batchNo == null || b.batchNo === batchNo)
    .flatMap((b) =>
      b.tiles.flatMap((tile) =>
        tile.markCheck
          ? [{ tile: { ...tile, markCheck: tile.markCheck }, card: batchNo == null ? `Batch ${b.batchNo}` : null }]
          : []
      )
    );
}

/**
 * The red chip that opens the *Likely mark mistakes* list (#3426): *✦ 2 likely mark mistakes* at the
 * top of Card scans, *✦ 2 mark mistakes* on a card, with the amber cases after it as *1 to check*.
 * Red outranks everything else on the line, because a wrong mark is about to become a wrong copy.
 */
function MarkMistakesChip({
  counts,
  wording,
  onClick,
}: {
  counts: { mistakes: number; toCheck: number };
  wording: "section" | "card";
  onClick: () => void;
}) {
  const noun = wording === "section" ? "likely mark mistake" : "mark mistake";
  return (
    <Tooltip content="The AI saw something on these tiles that the condition marked rules out. Click to see the list and answer each one.">
      <button
        type="button"
        data-testid="mark-mistakes-chip"
        onClick={onClick}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "0.35rem",
          padding: "0.05rem 0.5rem",
          borderRadius: "999px",
          font: "inherit",
          fontSize: "0.75rem",
          fontWeight: 600,
          whiteSpace: "nowrap",
          cursor: "pointer",
          border: `1px solid ${counts.mistakes > 0 ? MARK_CHECK_TONE.red.border : MARK_CHECK_TONE.amber.border}`,
          background: counts.mistakes > 0 ? MARK_CHECK_TONE.red.border : MARK_CHECK_TONE.amber.soft,
          color: counts.mistakes > 0 ? "#fff" : MARK_CHECK_TONE.amber.ink,
        }}
      >
        {counts.mistakes > 0 && (
          <span>
            ✦ {counts.mistakes} {noun}
            {counts.mistakes === 1 ? "" : "s"}
          </span>
        )}
        {counts.toCheck > 0 && (
          <span
            style={
              counts.mistakes > 0
                ? { padding: "0 0.35rem", borderRadius: "999px", background: MARK_CHECK_TONE.amber.soft, color: MARK_CHECK_TONE.amber.ink }
                : undefined
            }
          >
            {counts.mistakes > 0 ? "" : "✦ "}
            {counts.toCheck} to check
          </span>
        )}
      </button>
    </Tooltip>
  );
}

/** The batch header's ✦ chip (#3182): *34 of 34 suggested*, *reading 12 of 34…*. */
function BatchAiChip({ text }: { text: string }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "0.25rem",
        padding: "0.05rem 0.45rem",
        borderRadius: "999px",
        border: "1px solid var(--color-tag-violet-border)",
        background: "var(--color-tag-violet-soft)",
        color: "var(--color-tag-violet)",
        fontSize: "0.75rem",
        fontWeight: 600,
        whiteSpace: "nowrap",
      }}
    >
      <Icon name="aiSuggestion" size="sm" />
      {text}
    </span>
  );
}

/** A waiting tile's ✦ count on its label row (#3182). */
function TileAiBadge({ text }: { text: string }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "0.15rem",
        color: "var(--color-tag-violet)",
        fontWeight: 600,
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
      }}
    >
      <span aria-hidden>✦</span>
      {text}
    </span>
  );
}

/** A tile's *looks like tile N* on its label row (#3273): ≈ and the first tile it looks like, with a
 * + when there are more; the whole list is in the square's hover and the tile's dialog. */
function TileLookalikeBadge({ positions }: { positions: readonly number[] }) {
  return (
    <span
      aria-label={lookalikeText(positions)}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "0.1rem",
        color: "var(--color-text-secondary)",
        fontWeight: 600,
        whiteSpace: "nowrap",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      <span aria-hidden>≈</span>
      <span aria-hidden>
        {scanTileNumber(positions[0])}
        {positions.length > 1 ? "+" : ""}
      </span>
    </span>
  );
}

function TileStateBadge({ state, chrome }: { state: ScanTileData["state"]; chrome: ScanTileChrome }) {
  // The third mark (#597) is **parked**, and it is drawn like the other two rather than as a
  // variation of either: filled, so it reads as something that was decided, in the *this is waiting
  // on you* hue rather than the accent, with `pause` — the app's own glyph for something set going
  // again later. A discard's outlined `excluded` and a copy's accent `check` stay exactly as they
  // were; three marks that differ in glyph, fill and hue at once are three that survive 15 px.
  const badge =
    state === "consumed"
      ? { icon: "check" as const, background: "var(--color-accent)", color: "#fff", ring: "0 0 0 1px rgba(0,0,0,0.25)" }
      : state === "discarded"
        ? {
            icon: "excluded" as const,
            background: "var(--color-bg-elevated)",
            color: "var(--color-text-muted)",
            ring: "0 0 0 1px var(--color-border-strong)",
          }
        : state === "parked"
          ? {
              icon: "pause" as const,
              background: "var(--color-warning)",
              color: "#fff",
              ring: "0 0 0 1px rgba(0,0,0,0.25)",
            }
          : null;
  if (!badge) return null;
  return (
    <span
      aria-hidden="true"
      style={{
        position: "absolute",
        // The tick box's corner, mirrored, at the tick box's size (#1971).
        top: `${chrome.insetRem}rem`,
        left: `${chrome.insetRem}rem`,
        width: `${chrome.boxRem}rem`,
        height: `${chrome.boxRem}rem`,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: "0.25rem",
        background: badge.background,
        color: badge.color,
        boxShadow: badge.ring,
      }}
    >
      <Icon name={badge.icon} size={chrome.icon} />
    </span>
  );
}

function tileTitle(tile: ScanTileData): string {
  // Near-identical tiles on the card (#3273) are named in the head, so every open tile's hover says it.
  const head = `Tile ${tile.position + 1}${
    tile.looksLike && tile.looksLike.length > 0 ? ` (${lookalikeText(tile.looksLike).toLowerCase()})` : ""
  }`;
  if (tile.state === "consumed") {
    if (!tile.item) {
      return `${head} · became a copy that has since been deleted, so its images went with it`;
    }
    const copy = `copy ${formatItemNo(tile.item.itemNo)}`;
    return tile.outsideDescription
      ? `${head} · became ${copy}, which is on none of the auction lot's lines`
      : `${head} · became ${copy}`;
  }
  if (tile.state === "discarded") {
    return tile.note ? `${head} · discarded: ${tile.note}` : `${head} · discarded`;
  }
  // The note is the whole reason the tile was parked with one, so the hover says it before the
  // dialog is opened — on a strip of thirty parked pieces that is what tells them apart.
  if (tile.state === "parked") {
    // …and what it was narrowed down to (#607), which is what makes the *to check* list plannable
    // without opening thirty dialogs: five pieces shortlisted to the same pair is one comparison.
    const could =
      tile.candidates.length > 0
        ? ` · could be ${tile.candidates.map(candidateLabel).join(" or ")}`
        : "";
    return tile.note
      ? `${head} · to check: ${tile.note}${could} — click to identify it or put it back`
      : `${head} · set aside to check${could} — click to identify it or put it back`;
  }
  return `${head}${tile.backPhotoId ? " · front and back" : " · front only"} — click to identify`;
}

function BackOnlyTile({
  tile,
  collectionId,
  width,
  chrome,
  onDragStart,
  onDragEnd,
  onMark,
  busy,
}: {
  tile: ScanTileData;
  collectionId: string;
  /** The strip's tile size (#1922), so a back reads at the size of the fronts it is matched to. */
  width: string;
  chrome: ScanTileChrome;
  onDragStart: () => void;
  onDragEnd: () => void;
  /** An unpaired back can be marked too (#1550): the back is often where the condition shows, and
   * the mark becomes its tile's once it is paired. */
  onMark: (patch: MarkPatch) => void;
  busy: boolean;
}) {
  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/x-scan-tile", tile.id);
        e.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      style={{
        width,
        border: "2px solid var(--color-warning-border)",
        borderRadius: "0.375rem",
        overflow: "hidden",
        cursor: "grab",
        // Inset for the same reason a tile's crop is (#582): a scan's own dark edge merging into
        // the frame is what makes the frame stop saying anything.
        padding: "0.25rem",
      }}
    >
      {isSelectableTile(tile) && (
        <TileMarkSlot
          collectionId={collectionId}
          mark={tile.mark}
          chrome={chrome}
          disabled={busy}
          onMark={onMark}
          style={{ marginBottom: "0.2rem" }}
        />
      )}
      <TileImage
        photoId={tile.backPhotoId}
        collectionId={collectionId}
        alt="Unpaired back"
      />
    </div>
  );
}

/**
 * A tile's mark on the strip, and the picker behind it (#1550). Marked, it is the dictionary's own
 * chips; unmarked, a faint glyph that says the chip area is there to be pressed — on a strip of forty
 * squares anything louder would be forty things to read past.
 */
function TileMarkSlot({
  collectionId,
  mark,
  check,
  chrome,
  disabled,
  onMark,
  style,
}: {
  collectionId: string;
  mark: TileMark | null;
  /** The mark check (#3426): when it flags the mark, the chip turns red (or amber) and asks. */
  check?: TileMarkCheck | null;
  /** The mark is set at the tile's size (#1971) — at *Small*, a list row's condition chip. */
  chrome: ScanTileChrome;
  disabled: boolean;
  onMark: (patch: MarkPatch) => void;
  style?: React.CSSProperties;
}) {
  return (
    // The band around the chip stays the tile's own: only the chip area is a control, so a press
    // beside it still opens the tile as it always did.
    <span
      style={{ display: "flex", justifyContent: "center", minWidth: 0, pointerEvents: "none", ...style }}
    >
      <TileMarkPicker
        collectionId={collectionId}
        targets={[mark]}
        disabled={disabled}
        ariaLabel={mark ? "Change this tile's marked condition" : "Mark this tile's condition"}
        hint={
          check
            ? `${markCheckSentence(check)} Click to change the mark; the card's ✦ mark mistakes list also has Mark is right.`
            : mark
            ? "Marked before identifying — click to change it, or type another abbreviation with the tile focused"
            : "Mark the condition, certificate, faults and tags from the card in hand — or type the abbreviation with the tile focused"
        }
        triggerStyle={{
          display: "inline-flex",
          alignItems: "center",
          maxWidth: "100%",
          height: `${chrome.boxRem}rem`,
          padding: mark ? 0 : "0 0.2rem",
          border: "none",
          borderRadius: "0.25rem",
          background: "transparent",
          color: "var(--color-text-muted)",
          opacity: mark ? 1 : 0.55,
          cursor: disabled ? "default" : "pointer",
          overflow: "hidden",
          pointerEvents: "auto",
        }}
        onPatch={onMark}
      >
        {check ? (
          <span
            data-testid="tile-mark-check"
            style={{
              fontSize: `${chrome.markFontRem}rem`,
              padding: chrome.markPadding,
              fontWeight: 700,
              borderRadius: "0.25rem",
              whiteSpace: "nowrap",
              border: `1px solid ${MARK_CHECK_TONE[check.level].border}`,
              background: check.level === "red" ? MARK_CHECK_TONE.red.border : MARK_CHECK_TONE.amber.soft,
              color: check.level === "red" ? "#fff" : MARK_CHECK_TONE.amber.ink,
            }}
          >
            {markCheckChipText(check)}
          </span>
        ) : mark ? (
          <TileMarkChips
            collectionId={collectionId}
            mark={mark}
            chipStyle={{ fontSize: `${chrome.markFontRem}rem`, padding: chrome.markPadding }}
          />
        ) : (
          <Icon name="mark" size={chrome.icon} />
        )}
      </TileMarkPicker>
    </span>
  );
}

function TileImage({
  photoId,
  collectionId,
  alt,
  dimmed,
  emptyLabel,
}: {
  photoId: string | null;
  collectionId: string;
  alt: string;
  /** Let the picture recede — a tile that has been dealt with (#582). Only the image: the badge
   * and the label sit outside it, and the whole point of them is that they do not fade. */
  dimmed?: boolean;
  /** Said instead of the bare icon when there is a *reason* the square is empty, rather than
   * merely no image — a consumed tile whose copy was deleted took its pictures with it. */
  emptyLabel?: string;
}) {
  if (!photoId) {
    return (
      <div
        style={{
          aspectRatio: "1",
          display: "grid",
          placeItems: "center",
          gap: "0.125rem",
          background: "var(--color-bg-subtle)",
          padding: "0.25rem",
          textAlign: "center",
          opacity: dimmed ? 0.55 : 1,
        }}
      >
        <Icon name="noPhoto" size={emptyLabel ? "sm" : "lg"} />
        {emptyLabel && (
          <span style={{ fontSize: "0.625rem", color: "var(--color-text-muted)" }}>
            {emptyLabel}
          </span>
        )}
      </div>
    );
  }
  // A tile is served by an authenticated route at whatever size the stamp was, which is exactly
  // what `next/image`'s loader cannot size or optimise — the same call every other photo here makes.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/api/collections/${collectionId}/photos/${photoId}/thumb`}
      alt={alt}
      style={{
        display: "block",
        width: "100%",
        aspectRatio: "1",
        objectFit: "contain",
        opacity: dimmed ? 0.55 : 1,
      }}
    />
  );
}

// ── Small pieces ─────────────────────────────────────────────────────────────────────────────

function CutReportBanner({
  collectionId,
  report,
  onDismiss,
}: {
  collectionId: string;
  report: CutReport;
  onDismiss: () => void;
}) {
  const { conditions, certificateStatuses } = useMarkDictionaries(collectionId);
  // A count mismatch is a signal, not a failure: it means a stamp fell out, two were drawn as one,
  // backs were scanned for only some of the stamps, or the wrong file was uploaded. Which fronts
  // found no back is named, because that is what turns the number into something to look at.
  const mismatch = report.side === "back" && report.frontCount !== report.backCount;
  // It also decides how the cut paired (#647). On `manual` nothing was paired by position at all,
  // so naming the fronts that "found no back" would be describing a search that never ran — the
  // one thing to say is that the whole card is waiting to be paired by hand.
  const byHand = report.side === "back" && report.pairingMode === "manual";
  return (
    <Banner tone={mismatch || report.backOnly > 0 ? "warning" : "info"}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem" }}>
        <span style={{ flex: 1 }}>
          {report.side === "front" ? (
            <>
              Cut into <strong>{report.created}</strong>{" "}
              {report.created === 1 ? "tile" : "tiles"}.
            </>
          ) : byHand ? (
            <>
              Front {report.frontCount}, back {report.backCount} — the two sides hold different
              numbers of pieces, so <strong>nothing was paired by position</strong>: matching across
              the gaps would have put most backs on the wrong stamp. Drag each of the{" "}
              {report.backCount} {report.backCount === 1 ? "back" : "backs"} below onto the tile it
              belongs to.
            </>
          ) : (
            <>
              Front {report.frontCount}, back {report.backCount}.{" "}
              <strong>{report.paired}</strong> paired by position
              {/* A back added after identifying (#1995): the copies already made took theirs. */}
              {report.toCopies > 0 && (
                <>
                  , {report.toCopies} of them given to{" "}
                  {report.toCopies === 1 ? "the copy" : "copies"} already made from the card
                </>
              )}
              .
              {report.frontWithoutBack.length > 0 && (
                <>
                  {" "}
                  No back found for{" "}
                  {report.frontWithoutBack.length > 8
                    ? `${report.frontWithoutBack.length} tiles`
                    : `tile ${report.frontWithoutBack.map((p) => p + 1).join(", ")}`}
                  .
                </>
              )}
              {report.copyHadBack > 0 && (
                <>
                  {" "}
                  {report.copyHadBack} {report.copyHadBack === 1 ? "back was" : "backs were"} left
                  unpaired because the copy already has a back picture, which it keeps.
                </>
              )}
              {report.backOnly - report.copyHadBack > 0 && (
                <>
                  {" "}
                  {report.backOnly - report.copyHadBack}{" "}
                  {report.backOnly - report.copyHadBack === 1 ? "back" : "backs"} found no front —
                  drag {report.backOnly - report.copyHadBack === 1 ? "it" : "them"} onto the right
                  tile below.
                </>
              )}
            </>
          )}
          {/* A front and its back marked differently (#1550): they are one tile, so the mark given
              last won — said here rather than settled silently. */}
          {report.marksReplaced.map((r) => (
            <span key={r.position} style={{ display: "block", marginTop: "0.25rem" }}>
              Tile {r.position + 1} is marked{" "}
              <strong>{markText(r.mark, conditions, certificateStatuses)}</strong>, the mark given
              last — it replaced {markText(r.replaced, conditions, certificateStatuses)}.
            </span>
          ))}
        </span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          style={{ background: "none", border: "none", cursor: "pointer", color: "inherit" }}
        >
          <Icon name="close" size="sm" />
        </button>
      </div>
    </Banner>
  );
}

/**
 * A scan whose bytes are in and that **could not be prepared** (#1567) — with the reason, a retry that
 * prepares it again from what is already on the server, and a way to throw it away. Drawn as a batch
 * is, because it is the batch-to-be. Waiting its turn and being prepared are progress, and drawn in
 * the panel of scans being added since #2099.
 *
 * Or, since #1568, it **never arrived**: the page sending it closed first. Nothing of it was kept, so
 * there is nothing to retry — the note says which file to choose again, and is dismissed once read.
 *
 * Or, since #3273, it is **held because it looks like a scan already uploaded**: the card names where
 * that one went (order, batch, date, with a link) and offers *Upload anyway* beside *Discard*. A
 * warning, never a refusal — the collector decides.
 */
function PreparingScanCard({
  card,
  busy,
  onRetry,
  onUploadAnyway,
  onDiscard,
  duplicateHref,
}: {
  card: ScanUploadCard;
  busy: boolean;
  onRetry: () => void;
  onUploadAnyway: () => void;
  onDiscard: () => void;
  /** Where the scan a held one looks like went (#3273), or null. */
  duplicateHref: string | null;
}) {
  const failed = card.status === "failed";
  const interrupted = card.status === "interrupted";
  const duplicate = card.status === "duplicate";
  const title = scanCardTitle(card);
  return (
    <div
      style={{
        border: `1px solid ${
          failed || interrupted
            ? "var(--color-error-border)"
            : duplicate
              ? "var(--color-warning-border)"
              : "var(--color-border)"
        }`,
        borderRadius: "0.5rem",
        padding: "0.75rem",
        display: "flex",
        flexDirection: "column",
        gap: "0.5rem",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
        <strong style={{ fontSize: "0.8125rem" }}>{title}</strong>
        <span
          style={{
            fontSize: "0.8125rem",
            color: failed || interrupted
              ? "var(--color-error)"
              : duplicate
                ? "var(--color-warning)"
                : "var(--color-text-muted)",
          }}
        >
          {scanUploadStatusText(card.status)}
        </span>
        <span style={{ flex: 1 }} />
        {failed && (
          <>
            <SmallButton onClick={onRetry} disabled={busy}>
              Try again
            </SmallButton>
            <SmallButton onClick={onDiscard} disabled={busy} danger>
              <Icon name="delete" size="sm" /> Discard
            </SmallButton>
          </>
        )}
        {interrupted && (
          <SmallButton onClick={onDiscard} disabled={busy}>
            Dismiss
          </SmallButton>
        )}
        {duplicate && (
          <>
            <SmallButton onClick={onUploadAnyway} disabled={busy}>
              Upload anyway
            </SmallButton>
            <SmallButton onClick={onDiscard} disabled={busy} danger>
              <Icon name="delete" size="sm" /> Discard
            </SmallButton>
          </>
        )}
      </div>
      {failed && card.error && (
        <span style={{ fontSize: "0.8125rem", color: "var(--color-error)" }}>{card.error}</span>
      )}
      {duplicate && (
        <span style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
          {duplicateOfText(
            card.duplicateOf,
            card.duplicateOf
              ? new Date(card.duplicateOf.uploadedAt).toLocaleDateString(undefined, { dateStyle: "medium" })
              : ""
          )}{" "}
          {duplicateHref && (
            <Link href={duplicateHref} style={{ color: "var(--color-accent)" }}>
              Open it
            </Link>
          )}
        </span>
      )}
    </div>
  );
}

function UploadButton({
  label,
  busy,
  busyLabel,
  small,
  multiple,
  onFiles,
}: {
  label: string;
  busy: boolean;
  /** What the wait is — a card scan goes from being prepared to being searched for stamps, and the
   * button that will open the editor says so. */
  busyLabel?: string;
  small?: boolean;
  /** Several files at once (#1568), each a card of its own. */
  multiple?: boolean;
  /** The files chosen, in the order the browser lists them. */
  onFiles: (files: File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <SmallButton onClick={() => inputRef.current?.click()} disabled={busy} large={!small}>
        <Icon name="scan" size="sm" /> {busy ? (busyLabel ?? "Uploading…") : label}
      </SmallButton>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple={multiple}
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          // Cleared so choosing the same file twice — after a cut was thrown away — still fires.
          e.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
    </>
  );
}

function SmallButton({
  children,
  onClick,
  disabled,
  danger,
  primary,
  large,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** The action a surface exists for, in the dialogs' primary colours (`DialogPrimaryButton`) so it
   *  reads as the same thing it is everywhere else (#1360). Never combined with `danger`: the loud
   *  button and the dangerous one must not look alike. */
  primary?: boolean;
  large?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={smallButtonStyle({ disabled, danger, primary, large })}
    >
      {children}
    </button>
  );
}

/** {@link SmallButton}'s look, for a trigger that has to be its own button — the mark picker's. */
function smallButtonStyle({
  disabled,
  danger,
  primary,
  large,
}: {
  disabled?: boolean;
  danger?: boolean;
  primary?: boolean;
  large?: boolean;
}): React.CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.375rem",
    padding: large ? "0.375rem 0.75rem" : "0.25rem 0.5rem",
    borderRadius: "0.375rem",
    fontSize: "0.8125rem",
    // Transparent rather than no border, so a primary sits at the same height as its neighbours.
    border: primary ? "1px solid transparent" : "1px solid var(--color-border-strong)",
    background: primary ? "var(--color-action-primary)" : "var(--color-bg-elevated)",
    color: primary ? "#fff" : danger ? "var(--color-error)" : "var(--color-text-secondary)",
    fontWeight: primary ? 600 : undefined,
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.5 : 1,
  };
}

function Banner({
  tone,
  children,
}: {
  tone: "error" | "warning" | "info";
  children: React.ReactNode;
}) {
  const palette = {
    error: ["var(--color-error-soft)", "var(--color-error)", "var(--color-error-border)"],
    warning: ["var(--color-warning-soft)", "var(--color-warning)", "var(--color-warning-border)"],
    info: ["var(--color-bg-subtle)", "var(--color-text-secondary)", "var(--color-border)"],
  }[tone];
  return (
    <div
      style={{
        padding: "0.5rem 0.75rem",
        borderRadius: "0.375rem",
        fontSize: "0.8125rem",
        background: palette[0],
        color: palette[1],
        border: `1px solid ${palette[2]}`,
      }}
    >
      {children}
    </div>
  );
}

function Muted({ children }: { children: React.ReactNode }) {
  return (
    <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>{children}</p>
  );
}
