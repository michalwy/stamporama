"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { Screen } from "@/app/screen";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ConfirmDialog,
  DialogShell,
  DialogBody,
  DialogActions,
  LabelWithError,
} from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import type { AnchorRect } from "@/app/anchored-placement";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import {
  TranslationGapsPanel,
  TranslationGapPopover,
} from "@/app/c/[collectionSlug]/shared/translation-gaps";
import type { TitleFallback } from "@/lib/offer-title-template";
import type {
  AlbumEditorBlock,
  AlbumEditorBox,
  AlbumEditorData,
  AlbumEditorSheet,
} from "@/lib/album-editor";
import {
  ALBUM_BLOCK_BREAKS,
  ALBUM_BOX_DELTA_MAX_MM,
  ALBUM_BOX_DELTA_MIN_MM,
  ALBUM_CORRECTION_STEP_MM,
  ALBUM_SPACE_MAX_MM,
  ALBUM_SPACE_MIN_MM,
  ALBUM_TEXT_BLOCK_ROLES,
  ALBUM_TEXT_BLOCK_SIDES,
} from "@/lib/album-corrections";
import { insertBefore } from "@/lib/album-drag";
import {
  addAlbumFreeElementAction,
  addAlbumFreePageAction,
  addAlbumTextBlockAction,
  deleteAlbumFreeElementAction,
  deleteAlbumFreePageAction,
  reorderAlbumFreePagesAction,
  restackAlbumFreeElementAction,
  updateAlbumFreeElementAction,
  updateAlbumFreePageAction,
  type AlbumFreePageCreatedState,
  clearAlbumBoxAdjustmentsAction,
  clearAlbumEntryStampOrderAction,
  deleteAlbumTextBlockAction,
  markAlbumPagesPrintedAction,
  reorderAlbumEntriesAction,
  reorderAlbumTextBlocksAction,
  setAlbumBoxAdjustmentAction,
  setAlbumEntryLayoutAction,
  setAlbumEntryStampOrderAction,
  setAlbumRowBreakAction,
  updateAlbumBoxGapsAction,
  updateAlbumPrintPhotosAction,
  updateAlbumTextBlockAction,
  type AlbumActionState,
} from "@/app/actions/albums";
import {
  ALBUM_VERTICAL_PLACEMENTS,
  albumVerticalPlacementLabel,
  MAX_SPACING_MM,
  MIN_SPACING_MM,
  type AlbumVerticalPlacement,
} from "@/lib/album-template-rules";
import { languageLabel } from "@/lib/languages";
import {
  blockBoxesOnSheet,
  selectedBoxRefs,
  sizeSubjectStampIds,
  type AlbumBoxRef,
} from "@/lib/album-selection";
import {
  formatSizeMm,
  formatStampSize,
  parseCorrectedSize,
  parseSizeMm,
  type StampSize,
  type StampSizeFields,
} from "@/lib/stamp-size";
import {
  getStampSizeSourcesAction,
  setMeasuredStampSizeAction,
} from "@/app/actions/photo-measure";
import type { PhotoSummary } from "@/lib/photos";
import { useToast } from "@/app/toast-provider";
import { ApplySizePresetDialog } from "@/app/c/[collectionSlug]/shared/apply-size-preset-dialog";
import { StampSizePresetPicker } from "@/app/c/[collectionSlug]/shared/stamp-size-preset-picker";
import { NO_AUTOFILL } from "@/app/c/[collectionSlug]/shared/no-autofill";
import { PhotoMeasureDialog } from "@/app/c/[collectionSlug]/inventory/photo-measure-dialog";
import {
  photoThumbUrl,
  THUMB_OBJECT_FIT,
} from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import {
  AlbumPageCanvas,
  BOX_FLAGS,
  boxFlag,
  type CanvasDrag,
  type CanvasSelection,
} from "./page-canvas";
import { AlbumNameSuggestion } from "../album-name-suggestion";
import { MarkPrintedDialog } from "../mark-printed-dialog";
import { ALBUM_PRINT_MODE_DEFAULTS_HINT, PrintModeSelect } from "../print-mode-select";
import type { AlbumPrintMode } from "@/lib/album-print-mode";
import { albumYearAloneName } from "@/lib/album-print-rules";
import { TextArea, TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { BTN, CHIP, FRAME, Hint, INPUT, MUTED, mm, PanelHeading } from "./editor-styles";
import {
  AddFreePageDialog,
  FreeElementPanel,
  FreePagePanel,
  PicturePickerDialog,
} from "./free-page-panels";
import { ALBUM_FREE_TEXT_STARTS, albumCentredXMm } from "@/lib/album-free-page";
import { ALBUM_VIEW_PARAM, albumScreenReturnHref } from "@/lib/album-screen-view";
import type { AlbumPictureData } from "@/lib/album-pictures";

// The page editor (#769): where the collector overrules the automatic layout.
//
// ## Dragging writes the number, and typing moves the drawing
//
// Neither is the real interface with the other a fallback, and the code says so structurally: both
// go through one **preview** — a geometric offset in millimetres applied to what is drawn — and both
// commit through the same server action, which re-plans. A handle held on the canvas sets the
// preview from the pointer; a figure typed in the panel sets the same preview from the difference
// between what is typed and what is stored. Neither ever re-plans in the browser, because the client
// is not a planner (ADR-0045 §7).
//
// ## Corrections are relative, so they survive a content change
//
// Nothing stored here is a coordinate: *this box 2 mm wider*, *5 mm more before this series*, *break
// here*, this block before that one, these stamps in this order, this note here. Adding a stamp
// re-flows the page and every one of them still means what it meant — which is the whole reason the
// automatic layout is still running underneath.
//
// ## A printed sheet is read-only, and this screen defers to #778 entirely
//
// A card in a binder opens showing what went onto the paper, with its divergences beside it.
// Correcting one is not an edit but a decision — a continuation page or a reprint — and that
// decision is made on the album screen. Nothing here offers it a second time.

/** The card every area-picking screen in this app is (`ui-patterns.md`): one bordered box with the
 *  rail inside it, not a floating rail beside a separate panel — and, this being a workbench rather
 *  than a document, the card **fills what the screen's heading leaves** (#815). It is the lot
 *  builder's spelling (`offers/lot-builder/lot-builder-panel.tsx`), the app's other three-region
 *  screen: `flex: 1` in the screen's column, with a floor below which the column scrolls instead of
 *  squeezing the card to nothing. The three columns then take their height from *this* box rather
 *  than from a constant repeated three times, which is what keeps them level.
 *
 *  **The floor is not what used to make the page scroll**, and it is worth saying because the
 *  obvious repair is to attack the wrong number. Under `minHeight: 100vh` the column's height was
 *  indefinite, so `flex: 1` had no space to distribute and the card sized to its *content* — a sheet
 *  of A4 drawn at 1:1 is 1122 px — which is far past any floor. A definite height is what fixes it;
 *  `24rem` only ever bit below a window of roughly 580 px. It is `18rem` now so that the exception
 *  is rarer still: below about 480 px of window, which on the desktop browsers this app supports is
 *  a window nobody works in. A card that short still leaves the canvas ~250 px, half a sheet at the
 *  50% zoom. */
const SCREEN_CARD: React.CSSProperties = {
  display: "flex",
  gap: 0,
  border: "1px solid var(--color-border)",
  borderRadius: "0.75rem",
  overflow: "clip",
  flex: 1,
  minHeight: "18rem",
  background: "var(--color-bg-elevated)",
};

/** The two side columns keep their widths — they are column widths, not a cap on the screen — and
 *  carry no height of their own: stretched to the card, each scrolls inside itself. */
const RAIL: React.CSSProperties = {
  width: "13rem",
  flexShrink: 0,
  overflowY: "auto",
};

const PANEL: React.CSSProperties = {
  width: "20rem",
  flexShrink: 0,
  borderLeft: "1px solid var(--color-border)",
  padding: "0.875rem 1.25rem",
  overflowY: "auto",
};

const ZOOMS = [0.5, 0.75, 1, 1.5, 2];

interface AlbumPageEditorProps {
  collectionSlug: string;
  data: AlbumEditorData;
}

export function AlbumPageEditor({ collectionSlug, data }: AlbumPageEditorProps) {
  const router = useRouter();
  const search = useSearchParams();
  const { album, sheet } = data;
  // The album screen's view rides along in the address (#1489) and survives every move between
  // sheets, which keep the address's other parameters, so the way back lands where it was left.
  const albumHref = `/c/${collectionSlug}/albums/${album.id}`;
  const carriedView = search.get(ALBUM_VIEW_PARAM);

  const [zoom, setZoom] = useState(1);
  const [selection, setSelection] = useState<CanvasSelection>(null);
  /** The one preview both a drag and a typed figure feed. See the note at the top of the file. */
  const [preview, setPreview] = useState<CanvasDrag | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gapPopover, setGapPopover] = useState<{
    gaps: TitleFallback[];
    at: AnchorRect;
  } | null>(null);
  const [addingNote, setAddingNote] = useState(false);
  /** Adding a page without stamps (#1429). The page just added is gone to by its own id, since that
   *  is where its contents will be placed and its position is the re-plan's to decide. */
  const [addingPage, setAddingPage] = useState(false);
  /** The picture library open, to put a picture on the page or to replace one. */
  const [picking, setPicking] = useState<{ replace: string | null } | null>(null);
  /** A size being given to several stamps at once (#1309) — a block's, or the boxes selected. */
  const [sizeGroup, setSizeGroup] = useState<{ stampIds: string[]; label: string } | null>(null);
  /** *Mark printed* asked about for the open sheet (#1487), and what the server said when it refused. */
  const [markingPrinted, setMarkingPrinted] = useState(false);
  const [markError, setMarkError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const { toast } = useToast();

  // The open sheet as a PDF (#1487) — the album screen's *Download this sheet*, chosen by the same
  // position. It prints what the editor shows: a figure typed and then left for this link commits on
  // the blur, which comes before the click, so a click that lands while that save is on its way is
  // held and made again once it has landed rather than fetching the plan from before it.
  const downloadRef = useRef<HTMLAnchorElement>(null);
  const downloadHeld = useRef(false);
  useEffect(() => {
    if (isPending || !downloadHeld.current) return;
    downloadHeld.current = false;
    downloadRef.current?.click();
  }, [isPending]);
  const sheetRow = sheet ? data.sheets[sheet.position - 1] : undefined;
  const runNames = (sheetRow?.runWith ?? []).map((position) => {
    const row = data.sheets[position - 1];
    return row?.free?.label ?? ((row && sheetName(row)) || `sheet ${position}`);
  });

  function markPrinted() {
    if (!sheetRow) return;
    setMarkError(null);
    startTransition(async () => {
      const result = await markAlbumPagesPrintedAction(album.collectionId, album.id, sheetRow.runWith, data.fingerprint);
      if (result.status === "error") {
        setMarkError(result.message);
        return;
      }
      setMarkingPrinted(false);
      setSelection(null);
      setPreview(null);
      toast({ message: result.message });
      // To the card this sheet became, by its id: a position is only true of the plan it was read
      // from, and marking re-plans.
      const card = result.cards.find((c) => c.sheet === sheetRow.position);
      if (!card) {
        router.refresh();
        return;
      }
      const params = new URLSearchParams(search.toString());
      params.delete("sheet");
      params.delete("page");
      params.set("card", card.id);
      router.replace(`/c/${collectionSlug}/albums/${album.id}/pages?${params.toString()}`);
    });
  }

  // The album's two box gaps as typed (#836), re-synced whenever the stored figures change — after a
  // save re-plans, or after **Page template…** changed them in another tab.
  const [gapX, setGapX] = useState(String(album.boxGapXMm));
  const [gapY, setGapY] = useState(String(album.boxGapYMm));
  const storedGaps = `${album.boxGapXMm}|${album.boxGapYMm}`;
  const [gapsSyncedFrom, setGapsSyncedFrom] = useState(storedGaps);
  if (gapsSyncedFrom !== storedGaps) {
    setGapsSyncedFrom(storedGaps);
    setGapX(String(album.boxGapXMm));
    setGapY(String(album.boxGapYMm));
  }
  /** The server's count of printed cards that match today and would not after this save, waiting on
   *  the collector — with the figures it was counted for, so what is confirmed is what was counted. */
  const [gapConfirm, setGapConfirm] = useState<{ diverging: number; x: string; y: string } | null>(
    null
  );

  // Whether the album prints its stamp photos (#1307), as the switch shows it. Set the moment the
  // switch is clicked so the canvas follows at once, and re-synced from the stored value after a
  // save re-plans, or after **Page template…** changed it in another tab.
  const [photosShown, setPhotosShown] = useState(album.printPhotos);
  const [photosSyncedFrom, setPhotosSyncedFrom] = useState(album.printPhotos);
  if (photosSyncedFrom !== album.printPhotos) {
    setPhotosSyncedFrom(album.printPhotos);
    setPhotosShown(album.printPhotos);
  }
  const [photoConfirm, setPhotoConfirm] = useState<{ diverging: number; on: boolean } | null>(
    null
  );
  /** The sheet as drawn: a live one under the switch's state rather than the stored value, which is
   *  the only difference. A printed card keeps the preset it was set under. */
  const drawnSheet =
    sheet && !sheet.readOnly && sheet.preset.printPhotos !== photosShown
      ? { ...sheet, preset: { ...sheet.preset, printPhotos: photosShown } }
      : sheet;

  /**
   * Save the gaps. Like **Page template…** (#1215), the first press sends no acknowledgement, and if
   * printed cards that match today would stop matching the server answers with how many and writes
   * nothing until that figure is confirmed. Unchanged figures send nothing at all: leaving the fields
   * is how a save is made, and leaving them untouched is not a request.
   */
  function saveGaps(x: string, y: string, acknowledged: number | null) {
    const same = (typed: string, stored: number) =>
      typed.trim() !== "" && Number(typed.trim().replace(",", ".")) === stored;
    if (acknowledged === null) {
      // The dialog taking focus blurs the fields, and a save already on its way is already asking.
      if (isPending || gapConfirm) return;
      if (same(x, album.boxGapXMm) && same(y, album.boxGapYMm)) return;
    }
    setError(null);
    startTransition(async () => {
      const form = new FormData();
      form.set("boxGapXMm", x);
      form.set("boxGapYMm", y);
      const result = await updateAlbumBoxGapsAction(album.collectionId, album.id, form, acknowledged);
      if (result.status === "confirm") {
        setGapConfirm({ diverging: result.diverging, x, y });
        return;
      }
      setGapConfirm(null);
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      router.refresh();
    });
  }

  function cancelGaps() {
    if (isPending) return;
    setGapConfirm(null);
    setGapX(String(album.boxGapXMm));
    setGapY(String(album.boxGapYMm));
  }

  /**
   * Show or hide the album's stamp photos (#1307). The canvas takes the new state at once; the save
   * asks about printed cards exactly as the gaps do, and a cancelled or refused save puts the switch
   * and the canvas back to what is stored.
   */
  function savePhotos(on: boolean, acknowledged: number | null) {
    if (acknowledged === null && (isPending || photoConfirm)) return;
    setError(null);
    setPhotosShown(on);
    startTransition(async () => {
      const result = await updateAlbumPrintPhotosAction(album.collectionId, album.id, on, acknowledged);
      if (result.status === "confirm") {
        setPhotoConfirm({ diverging: result.diverging, on });
        return;
      }
      setPhotoConfirm(null);
      if (result.status === "error") {
        setPhotosShown(album.printPhotos);
        setError(result.message);
        return;
      }
      router.refresh();
    });
  }

  function cancelPhotos() {
    if (isPending) return;
    setPhotoConfirm(null);
    setPhotosShown(album.printPhotos);
  }

  /**
   * Give this sheet a placement of its own, or take it back (#1419). Written to the block that opens
   * the sheet — an entry or a note, the same two rows every other correction here goes to — so it
   * follows that content when the pages re-flow. Blank follows the album.
   */
  function savePagePlacement(
    opener: NonNullable<AlbumEditorSheet["placement"]["opener"]>,
    value: AlbumVerticalPlacement | ""
  ) {
    const form = new FormData();
    form.set("pagePlacement", value);
    run(() =>
      opener.kind === "text"
        ? updateAlbumTextBlockAction(album.collectionId, opener.id, form)
        : setAlbumEntryLayoutAction(album.collectionId, opener.id, form)
    );
  }

  function run(action: () => Promise<AlbumActionState>) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      setAddingNote(false);
      router.refresh();
    });
  }

  /** {@link run} for an action that creates something the screen should then go to — a free page's
   *  sheet, or a new element, selected so it can be typed into at once. */
  function runCreate(
    action: () => Promise<AlbumFreePageCreatedState>,
    then: (id: string) => void
  ) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      if (result.status === "created") then(result.id);
      router.refresh();
    });
  }

  /** Put a text on the free page being looked at — a heading across the content, or a text a little
   *  narrower — starting in the template's own face at its own size, and selected to be typed into. */
  function addFreeText(kind: keyof typeof ALBUM_FREE_TEXT_STARTS) {
    const free = sheet?.free;
    if (!sheet || !free) return;
    const start = ALBUM_FREE_TEXT_STARTS[kind];
    const content = sheet.content;
    const widthMm = kind === "heading" ? content.widthMm : mm(content.widthMm * 0.8);
    const form = new FormData();
    form.set("kind", "text");
    form.set("text", kind === "heading" ? "Heading" : "Text");
    form.set("role", start.role);
    form.set(
      "sizePt",
      String(start.role === "chapter" ? sheet.preset.chapterSizePt : sheet.preset.headingSizePt)
    );
    form.set("align", "center");
    form.set("xMm", String(albumCentredXMm(content, widthMm)));
    form.set("yMm", String(mm(content.yMm + (kind === "heading" ? 40 : 80))));
    form.set("widthMm", String(widthMm));
    runCreate(
      () => addAlbumFreeElementAction(album.collectionId, free.id, form),
      (id) => setSelection({ kind: "element", id })
    );
  }

  /** Put a picture from the library on the page, 60 mm wide and centred across — or swap the one in
   *  an element for it. */
  function placePicture(picture: AlbumPictureData, replace: string | null) {
    const free = sheet?.free;
    setPicking(null);
    if (!sheet || !free) return;
    if (replace) {
      const form = new FormData();
      form.set("pictureId", picture.id);
      run(() => updateAlbumFreeElementAction(album.collectionId, replace, form));
      return;
    }
    const widthMm = Math.min(60, sheet.content.widthMm);
    const form = new FormData();
    form.set("kind", "picture");
    form.set("pictureId", picture.id);
    form.set("xMm", String(albumCentredXMm(sheet.content, widthMm)));
    form.set("yMm", String(mm(sheet.content.yMm + 20)));
    form.set("widthMm", String(widthMm));
    runCreate(
      () => addAlbumFreeElementAction(album.collectionId, free.id, form),
      (id) => setSelection({ kind: "element", id })
    );
  }

  /** Every checklist in the album, for a note's anchor — not only the ones on this sheet: the
   *  anchor is where a note is *filed*, and a note about a series two sheets on is an ordinary thing
   *  to write while looking at this one. */
  const anchorChoices = data.entries.map((e) => ({ id: e.id, name: e.checklistName }));

  function sheetHref(position: number): string {
    const params = new URLSearchParams(search.toString());
    params.delete("page");
    params.delete("card");
    params.set("sheet", String(position));
    return `/c/${collectionSlug}/albums/${album.id}/pages?${params.toString()}`;
  }

  /** The selected boxes that are on the sheet. A re-plan can move one off it, so what the panel
   *  describes is what is still here — and a group down to one box is described as that box. */
  const selectedBoxes: AlbumEditorBox[] = sheet
    ? selectedBoxRefs(selection).flatMap((ref) => {
        const box = sheet.boxes.find(
          (b) => b.stampId === ref.stampId && b.entryId === ref.entryId
        );
        return box ? [box] : [];
      })
    : [];
  const selectedBox: AlbumEditorBox | null =
    selectedBoxes.length === 1 ? selectedBoxes[0] : null;
  const selectedBlock: AlbumEditorBlock | null =
    sheet && selection?.kind === "block"
      ? (sheet.blocks.find((b) => b.id === selection.id) ?? null)
      : null;
  const selectedElement =
    sheet?.free && selection?.kind === "element"
      ? (sheet.free.elements.find((el) => el.id === selection.id) ?? null)
      : null;
  /** The free pages filed at the same anchor and side as the one on this sheet, in their order. */
  const freeSiblings = (() => {
    const own = sheet?.free ? data.freePages.find((p) => p.id === sheet.free!.id) : undefined;
    if (!own) return [];
    return data.freePages
      .filter(
        (p) =>
          // A chapter's title page (#3262) is filed with its chapter, not at the start of the album —
          // which is where its blank anchor would otherwise put it.
          p.chapterId === own.chapterId &&
          p.anchorAlbumEntryId === own.anchorAlbumEntryId &&
          p.side === own.side
      )
      .map((p) => p.id);
  })();

  /** Commit a space correction — on a checklist or on one of the collector's own notes. The two are
   *  different rows and the same correction, which is why the block carries its kind. */
  function commitSpace(
    block: AlbumEditorBlock,
    // One field, never both. A drag moved one handle, and sending the other would let whatever is
    // in an open panel overwrite a correction made a second earlier on the canvas.
    value: { spaceBeforeMm: number } | { spaceAfterMm: number }
  ) {
    const form = new FormData();
    if ("spaceBeforeMm" in value) form.set("spaceBeforeMm", String(mm(value.spaceBeforeMm)));
    else form.set("spaceAfterMm", String(mm(value.spaceAfterMm)));
    run(() =>
      block.kind === "text"
        ? updateAlbumTextBlockAction(album.collectionId, block.id, form)
        : setAlbumEntryLayoutAction(album.collectionId, block.id, form)
    );
  }

  function commitSize(box: AlbumEditorBox, widthDeltaMm: number, heightDeltaMm: number) {
    const form = new FormData();
    form.set("widthDeltaMm", String(mm(widthDeltaMm)));
    form.set("heightDeltaMm", String(mm(heightDeltaMm)));
    run(() => setAlbumBoxAdjustmentAction(album.collectionId, box.entryId, box.stampId, form));
  }

  /** Start a new row at a box, or stop (#1214) — from the canvas's tab or the panel's checkbox, one
   *  write either way. */
  function commitRowBreak(entryId: string, stampId: string, on: boolean) {
    run(() => setAlbumRowBreakAction(album.collectionId, entryId, stampId, on));
  }

  /** Start a block on its own line rather than beside the one before it, or stop (#1421) — from the
   *  canvas's tab or the panel's checkbox. One field, for {@link commitSpace}'s reason: an open
   *  panel's other numbers must not ride along and overwrite a correction made on the canvas. */
  function commitBandBreak(block: Pick<AlbumEditorBlock, "id" | "kind">, on: boolean) {
    const form = new FormData();
    form.set("bandBreakBefore", on ? "true" : "false");
    run(() =>
      block.kind === "text"
        ? updateAlbumTextBlockAction(album.collectionId, block.id, form)
        : setAlbumEntryLayoutAction(album.collectionId, block.id, form)
    );
  }

  /**
   * A stamp dropped onto another stamp of the same block.
   *
   * The order is written **whole** (ADR-0045 §6) and over the entry's *own* stamp list rather than
   * the sheet's: a checklist too tall for a page runs across two or three cards, and reordering from
   * what happens to be on the sheet in front of you would drop everything on the others.
   *
   * The splice itself is `insertBefore` (`album-drag.ts`) — **insert-before, not swap** — which is
   * the same function the canvas draws its insertion mark from, so what the collector was shown and
   * what is written cannot describe two different rules (#816).
   */
  function reorderStamps(blockId: string, fromStampId: string, toStampId: string) {
    const entry = data.entries.find((e) => e.id === blockId);
    if (!entry) return;
    const next = insertBefore(entry.stampIds, fromStampId, toStampId);
    if (!next) return;
    run(() => setAlbumEntryStampOrderAction(album.collectionId, blockId, next));
  }

  /**
   * The order the album prints its blocks in — one heading dropped onto another.
   *
   * It is written over the **whole album's** entries and not over the sheet's, because that is what
   * the order is: an album-level sequence the packer falls out of. Moving a checklist can therefore
   * move it onto a different sheet, which is the point of moving it.
   *
   * A note is not moved this way. It is **anchored** to a checklist rather than positioned among
   * them, so where it goes is its anchor, and that is set in its own panel.
   */
  function reorderBlocks(fromBlockId: string, toBlockId: string) {
    // A **note** dropped somewhere is re-anchored rather than reordered: where a note goes is which
    // checklist it is filed against and on which side, so dropping it on a block writes *before that
    // block*. That is the gesture reading as a sequence while the model stays an anchor — which is
    // what makes the note travel when the collector later drags that checklist somewhere else.
    const note = data.textBlocks.find((n) => n.id === fromBlockId);
    if (note) {
      const ontoNote = data.textBlocks.find((n) => n.id === toBlockId);
      if (ontoNote) {
        // Two notes filed against the same checklist on the same side are ordered among themselves,
        // and a note dropped on one filed elsewhere joins it there. Both are the same gesture, so
        // neither is a second way of saying where a note goes.
        if (
          ontoNote.anchorAlbumEntryId === note.anchorAlbumEntryId &&
          ontoNote.side === note.side
        ) {
          const siblings = data.textBlocks
            .filter(
              (n) =>
                n.anchorAlbumEntryId === note.anchorAlbumEntryId && n.side === note.side
            )
            .map((n) => n.id);
          const next = insertBefore(siblings, note.id, ontoNote.id);
          if (!next) return;
          run(() =>
            reorderAlbumTextBlocksAction(
              album.collectionId,
              album.id,
              note.anchorAlbumEntryId,
              note.side,
              next
            )
          );
          return;
        }
        const form = new FormData();
        form.set("anchorAlbumEntryId", ontoNote.anchorAlbumEntryId ?? "");
        form.set("side", ontoNote.side);
        run(() => updateAlbumTextBlockAction(album.collectionId, note.id, form));
        return;
      }
      const onto = data.entries.find((e) => e.id === toBlockId);
      if (!onto) return;
      const form = new FormData();
      form.set("anchorAlbumEntryId", onto.id);
      form.set("side", "before");
      run(() => updateAlbumTextBlockAction(album.collectionId, note.id, form));
      return;
    }
    const next = insertBefore(data.entries.map((e) => e.id), fromBlockId, toBlockId);
    if (!next) return;
    run(() => reorderAlbumEntriesAction(album.collectionId, album.id, next));
  }

  return (
    // A workbench, not a document: the screen takes the window (#815). The heading, the zoom and the
    // paragraph stay put at the top and the card below them takes the rest, so the three columns are
    // as tall as the window allows and each scrolls its own contents. There was a `maxWidth: 84rem`
    // here and it was the only one in the application — on the one screen whose whole subject is
    // looking at a sheet of paper at 1:1.
    //
    // **`Screen`'s `window` — a `height`, not a `minHeight` — and that one word is the whole of #815's
    // amendment.** A floor leaves the column's height indefinite, and a flex child with `flex: 1` in
    // an indefinite column has no space to distribute: the card sized to its own content instead,
    // which is a 297 mm sheet — so the *page* scrolled, and the sheet list and the panel scrolled away with it. Only the
    // canvas is supposed to move. A definite height is what gives the card a share to take and the
    // side columns a height to be stretched to.
    //
    // The same frame's `overflow: auto` is where the exception goes. The card keeps a floor (`SCREEN_CARD`), so a
    // window too short for it overflows this column — and it scrolls *here* rather than at the
    // document, which keeps the app's own sidebar where it is and means the browser never grows a
    // second scrollbar beside the canvas's.
    <Screen height="window">
      <Link
        href={albumScreenReturnHref(albumHref, carriedView)}
        style={{
          ...MUTED,
          textDecoration: "none",
          display: "inline-block",
          // The parent is a column now, and a stretched link would be a full-window click target.
          alignSelf: "flex-start",
          marginBottom: "0.5rem",
        }}
      >
        ← {album.name}
      </Link>
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          gap: "1rem",
          marginBottom: "0.25rem",
        }}
      >
        <h2 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600 }}>Pages</h2>
        <div style={{ display: "flex", gap: "0.375rem", alignItems: "center" }}>
          {sheet && (
            // The open sheet, onto paper (#1487): the two gestures the album screen's ⋮ offers, kept
            // apart as they are there — downloading marks nothing, and marking comes after the printer.
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.375rem",
                marginRight: "0.75rem",
              }}
            >
              <Tooltip
                content={
                  sheet.readOnly
                    ? "Drawn from what was stored when it was printed."
                    : "This sheet as the PDF draws it, with every correction made here."
                }
              >
                <a
                  ref={downloadRef}
                  href={`/api/collections/${album.collectionId}/albums/${album.id}/pdf?sheets=${sheet.position}`}
                  // The file's name comes from the server's Content-Disposition.
                  download
                  onClick={(e) => {
                    if (!isPending) return;
                    e.preventDefault();
                    downloadHeld.current = true;
                  }}
                  style={BTN}
                >
                  ↓ {sheet.readOnly ? "Download this card" : "Download this sheet"}
                </a>
              </Tooltip>
              <Tooltip
                align="end"
                content="The print dialog defaults to Fit to page, which shrinks the sheet by a few percent — and nothing on the card shows it except a ruler. Set 100% / Actual size, and measure one box."
              >
                <span
                  style={{
                    ...MUTED,
                    fontSize: "0.75rem",
                    color: "var(--color-warning)",
                    whiteSpace: "nowrap",
                  }}
                >
                  print at 100 %
                </span>
              </Tooltip>
              {!sheet.readOnly && sheetRow && sheetRow.runWith.length > 0 && (
                <Tooltip
                  content={
                    sheetRow.runWith.length > 1
                      ? `One checklist runs across ${runNames.join(", ")}, so they go onto paper together.`
                      : "Say that this sheet has gone onto paper. The album stores what was on it; downloading marks nothing."
                  }
                >
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => {
                      setMarkError(null);
                      setMarkingPrinted(true);
                    }}
                    style={{ ...BTN, cursor: isPending ? "default" : "pointer" }}
                  >
                    {sheetRow.runWith.length > 1
                      ? `Mark ${sheetRow.runWith.length} sheets printed…`
                      : "Mark printed…"}
                  </button>
                </Tooltip>
              )}
            </span>
          )}
          <span style={MUTED}>Zoom</span>
          {ZOOMS.map((z) => (
            <button
              key={z}
              type="button"
              onClick={() => setZoom(z)}
              style={{
                ...BTN,
                padding: "0.1875rem 0.5rem",
                fontSize: "0.75rem",
                background: z === zoom ? "var(--color-accent-soft)" : "transparent",
                borderColor: z === zoom ? "var(--color-accent-border)" : "var(--color-border-strong)",
              }}
            >
              {z === 1 ? "1:1" : `${z * 100}%`}
            </button>
          ))}
        </div>
      </div>
      <p style={{ ...MUTED, margin: "0 0 1.25rem", lineHeight: 1.6, maxWidth: "48rem" }}>
        The same plan the PDF draws, at 1:1. Every correction here is a <strong>delta</strong> — 2 mm
        wider, 5 mm more before this series, break here — so adding a stamp re-flows the page and
        keeps them. Drag a handle or type the millimetre; both write the same number.{" "}
        <strong>1:1 on a screen proves nothing about the card</strong>: a viewer applies its own zoom
        and the print dialog applies another.
      </p>

      {error && (
        <p style={{ color: "var(--color-error)", fontSize: "0.8125rem", marginBottom: "1rem" }}>
          {error}
        </p>
      )}
      {data.emptyStock && (
        <p
          style={{
            ...MUTED,
            marginBottom: "1rem",
            padding: "0.75rem 1rem",
            border: "1px solid var(--color-warning-border)",
            background: "var(--color-warning-soft)",
            borderRadius: "0.5rem",
            lineHeight: 1.6,
          }}
        >
          This collection has no hawid stock, so every box below is a pocket. Add the strips you own
          in Settings → Hawid stock and the boxes will be cut from them.
        </p>
      )}
      {data.nameSuggestion && (
        <AlbumNameSuggestion
          collectionId={album.collectionId}
          albumId={album.id}
          name={album.name}
          suggestion={data.nameSuggestion}
          language={album.language}
        />
      )}
      {data.untranslated.texts > 0 && (
        // The whole album, not only the sheet in view (#1308): a gap on another sheet is otherwise
        // found with the card in hand. Each sheet is a link, and the sheet's own panel lists what to
        // translate.
        <p
          style={{
            ...MUTED,
            marginBottom: "1rem",
            padding: "0.5rem 1rem",
            border: "1px solid var(--color-warning-border)",
            background: "var(--color-warning-soft)",
            borderRadius: "0.5rem",
            lineHeight: 1.6,
          }}
        >
          {data.untranslated.texts === 1
            ? "1 text in this album"
            : `${data.untranslated.texts} texts in this album`}{" "}
          would print in the collection&apos;s default language, not in{" "}
          {languageLabel(album.language)}, on{" "}
          {data.untranslated.sheets.length === 1 ? "sheet" : "sheets"}{" "}
          {data.untranslated.sheets.map((position, i) => (
            <span key={position}>
              {i > 0 ? ", " : ""}
              <Link href={sheetHref(position)} style={{ color: "var(--color-text-primary)" }}>
                {(data.sheets[position - 1] && sheetName(data.sheets[position - 1])) || position}
              </Link>
            </span>
          ))}
          . Each is marked with a dotted outline on its sheet.
        </p>
      )}

      <div style={SCREEN_CARD}>
        {/* ── The sheets ── */}
        <div style={RAIL}>
          <div
            style={{
              padding: "0.625rem 0.875rem",
              borderBottom: "1px solid var(--color-border)",
              fontSize: "0.6875rem",
              fontWeight: 700,
              textTransform: "uppercase",
              letterSpacing: "0.03em",
              color: "var(--color-text-muted)",
            }}
          >
            Sheets
          </div>
          {data.sheets.length === 0 && (
            <p style={{ ...MUTED, padding: "0.875rem" }}>Nothing to lay out yet.</p>
          )}
          {data.sheets.map((row) => (
            <Link
              key={row.position}
              href={sheetHref(row.position)}
              style={{
                display: "block",
                padding: "0.5rem 0.875rem",
                textDecoration: "none",
                borderBottom: "1px solid var(--color-border)",
                background:
                  row.position === sheet?.position ? "var(--color-accent-soft)" : "transparent",
                color: "var(--color-text-primary)",
                fontSize: "0.8125rem",
              }}
            >
              <span style={{ fontWeight: row.position === sheet?.position ? 600 : 400 }}>
                {row.free ? row.free.label : sheetName(row) || "(no catalog numbers)"}
              </span>
              <span style={{ ...MUTED, display: "block", fontSize: "0.75rem" }}>
                {row.free ? "page without stamps · " : ""}
                {row.chapterKey || "no year"}
                {row.printed ? " · on paper" : ""}
              </span>
            </Link>
          ))}
        </div>

        {/* ── The sheet ── */}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            borderLeft: "1px solid var(--color-border)",
            padding: "1.25rem",
            background: "var(--color-bg-page)",
            // The sheet is drawn in real millimetres and an A4 page is 297 mm tall, so this viewport
            // scrolls whatever height it has. What it must not do is stop short of the window (#815).
            overflow: "auto",
            display: "flex",
            // **`safe` centre, not plain centre** (#820). A sheet wider than this viewport — a
            // narrow window at 150% or 200% — overflows it on *both* sides under plain centring,
            // and only the right side can be reached: a scroll container will not scroll to a
            // negative position, so the left edge of the page is simply unreachable. `safe` falls
            // back to start alignment exactly when centring would overflow, which is the one case
            // it goes wrong; a sheet that fits is still centred.
            justifyContent: "safe center",
          }}
        >
          {drawnSheet ? (
            <AlbumPageCanvas
              sheet={drawnSheet}
              collectionId={album.collectionId}
              zoom={zoom}
              selection={selection}
              onSelect={setSelection}
              drag={preview}
              onDrag={setPreview}
              onDragEnd={(d) => {
                // A free page's element (#1429): the offset is the new position, or the new width.
                if ((d.kind === "move" || d.kind === "width") && d.elementId) {
                  const el = drawnSheet.free?.elements.find((e) => e.id === d.elementId);
                  if (!el) return;
                  const form = new FormData();
                  if (d.kind === "move") {
                    form.set("xMm", String(mm(el.xMm + d.dxMm)));
                    form.set("yMm", String(mm(el.yMm + d.dyMm)));
                  } else {
                    form.set("widthMm", String(Math.max(1, mm(el.widthMm + d.dxMm))));
                  }
                  run(() => updateAlbumFreeElementAction(album.collectionId, el.id, form));
                  return;
                }
                if (d.kind === "space" || d.kind === "spaceAfter") {
                  const block = drawnSheet.blocks.find((b) => b.id === d.blockId);
                  if (!block?.correction) return;
                  commitSpace(
                    block,
                    d.kind === "space"
                      ? { spaceBeforeMm: block.correction.spaceBeforeMm + d.dyMm }
                      : { spaceAfterMm: block.correction.spaceAfterMm + d.dyMm }
                  );
                  return;
                }
                const box = drawnSheet.boxes.find(
                  (b) => b.stampId === d.stampId && b.entryId === d.blockId
                );
                if (!box) return;
                commitSize(
                  box,
                  (box.adjustment?.widthDeltaMm ?? 0) + d.dxMm,
                  (box.adjustment?.heightDeltaMm ?? 0) + d.dyMm
                );
              }}
              onReorder={reorderStamps}
              onReorderBlocks={reorderBlocks}
              onToggleRowBreak={commitRowBreak}
              onToggleBandBreak={(blockId, on) => {
                const block = drawnSheet.blocks.find((b) => b.id === blockId);
                if (block) commitBandBreak(block, on);
              }}
              onOpenGaps={(text, at) => setGapPopover({ gaps: text.gaps, at })}
            />
          ) : (
            <p style={MUTED}>This album has no sheets to lay out yet.</p>
          )}
        </div>

        {/* ── The numbers ── */}
        <div style={PANEL}>
          {sheet ? (
            sheet.readOnly ? (
              <PrintedSheetPanel
                sheet={sheet}
                albumHref={albumScreenReturnHref(albumHref, carriedView, { tab: "printed" })}
              />
            ) : sheet.free && selectedElement ? (
              <FreeElementPanel
                el={selectedElement}
                content={sheet.content}
                disabled={isPending}
                onPreview={(d) =>
                  setPreview(d ? { ...d, blockId: sheet.free!.id, elementId: selectedElement.id } : null)
                }
                onSave={(form) => {
                  setPreview(null);
                  run(() => updateAlbumFreeElementAction(album.collectionId, selectedElement.id, form));
                }}
                onRestack={(to) => run(() => restackAlbumFreeElementAction(album.collectionId, selectedElement.id, to))}
                onDelete={() => {
                  setSelection(null);
                  run(() => deleteAlbumFreeElementAction(album.collectionId, selectedElement.id));
                }}
                onReplacePicture={() => setPicking({ replace: selectedElement.id })}
                onDone={() => setSelection(null)}
              />
            ) : sheet.free ? (
              <FreePagePanel
                sheet={sheet}
                free={sheet.free}
                anchors={anchorChoices}
                siblings={freeSiblings.length}
                disabled={isPending}
                onSave={(form) => run(() => updateAlbumFreePageAction(album.collectionId, sheet.free!.id, form))}
                onAddText={addFreeText}
                onAddPicture={() => setPicking({ replace: null })}
                onMove={(by) => {
                  const own = data.freePages.find((p) => p.id === sheet.free!.id);
                  const at = freeSiblings.indexOf(sheet.free!.id);
                  const to = at + by;
                  if (!own || at === -1 || to < 0 || to >= freeSiblings.length) return;
                  const next = freeSiblings.filter((id) => id !== own.id);
                  next.splice(to, 0, own.id);
                  run(() =>
                    reorderAlbumFreePagesAction(album.collectionId, album.id, own.anchorAlbumEntryId, own.side, next)
                  );
                }}
                onDelete={() => run(() => deleteAlbumFreePageAction(album.collectionId, sheet.free!.id))}
              />
            ) : selectedBoxes.length > 1 ? (
              <BoxesPanel
                boxes={selectedBoxes}
                onApplySize={() =>
                  setSizeGroup({
                    stampIds: sizeSubjectStampIds(selectedBoxes),
                    label: `${selectedBoxes.length} selected boxes`,
                  })
                }
                onClear={() => setSelection(null)}
              />
            ) : selectedBox ? (
              <BoxPanel
                box={selectedBox}
                collectionId={album.collectionId}
                disabled={isPending}
                onPreview={(dx, dy) =>
                  setPreview(
                    dx === 0 && dy === 0
                      ? null
                      : {
                          kind: "size",
                          blockId: selectedBox.entryId,
                          stampId: selectedBox.stampId,
                          dxMm: dx,
                          dyMm: dy,
                        }
                  )
                }
                onCommit={(w, h) => {
                  setPreview(null);
                  commitSize(selectedBox, w, h);
                }}
                onRowBreak={(on) =>
                  commitRowBreak(selectedBox.entryId, selectedBox.stampId, on)
                }
                onSelectBlock={() =>
                  setSelection({ kind: "block", id: selectedBox.entryId })
                }
              />
            ) : selectedBlock ? (
              <BlockPanel
                block={selectedBlock}
                disabled={isPending}
                onPreview={(kind, dy) =>
                  setPreview(
                    dy === 0 ? null : { kind, blockId: selectedBlock.id, dxMm: 0, dyMm: dy }
                  )
                }
                onSave={(form) => {
                  setPreview(null);
                  run(() =>
                    selectedBlock.kind === "text"
                      ? updateAlbumTextBlockAction(album.collectionId, selectedBlock.id, form)
                      : setAlbumEntryLayoutAction(album.collectionId, selectedBlock.id, form)
                  );
                }}
                onBandBreak={(on) => commitBandBreak(selectedBlock, on)}
                onPrintMode={(mode) => {
                  // One field, for `commitSpace`'s reason; blank follows the default again (#1509).
                  const form = new FormData();
                  form.set("printMode", mode ?? "");
                  run(() => setAlbumEntryLayoutAction(album.collectionId, selectedBlock.id, form));
                }}
                onClearStampOrder={() =>
                  run(() => clearAlbumEntryStampOrderAction(album.collectionId, selectedBlock.id))
                }
                onClearBoxes={() => run(() => clearAlbumBoxAdjustmentsAction(album.collectionId, selectedBlock.id))}
                onDelete={() => run(() => deleteAlbumTextBlockAction(album.collectionId, selectedBlock.id))}
                onApplySize={
                  selectedBlock.kind === "entry"
                    ? () => {
                        const boxes = blockBoxesOnSheet<AlbumBoxRef>(
                          sheet.blocks,
                          sheet.boxes,
                          selectedBlock.id
                        );
                        if (boxes.length === 0) return;
                        setSizeGroup({
                          stampIds: sizeSubjectStampIds(boxes),
                          label: selectedBlock.name,
                        });
                      }
                    : undefined
                }
                anchors={anchorChoices}
                onMove={(by) => {
                  const order = data.entries.map((e) => e.id);
                  const at = order.indexOf(selectedBlock.id);
                  const to = at + by;
                  if (at === -1 || to < 0 || to >= order.length) return;
                  const next = order.filter((id) => id !== selectedBlock.id);
                  next.splice(to, 0, selectedBlock.id);
                  run(() => reorderAlbumEntriesAction(album.collectionId, album.id, next));
                }}
              />
            ) : (
              <SheetPanel
                sheet={sheet}
                collectionId={album.collectionId}
                language={album.language}
                onAddNote={() => setAddingNote(true)}
                onAddPage={() => setAddingPage(true)}
                onSaved={() => router.refresh()}
                printedCards={data.sheets.some((row) => row.printed)}
                gaps={{
                  x: gapX,
                  y: gapY,
                  onChangeX: setGapX,
                  onChangeY: setGapY,
                  onSave: () => saveGaps(gapX, gapY, null),
                  disabled: isPending,
                }}
                photos={{
                  on: photosShown,
                  onChange: (on) => savePhotos(on, null),
                  disabled: isPending,
                }}
                placement={{
                  albumPlacement: album.verticalPlacement,
                  onChange: (opener, value) => savePagePlacement(opener, value),
                  disabled: isPending,
                }}
              />
            )
          ) : null}
        </div>
      </div>

      {gapPopover && (
        <TranslationGapPopover
          collectionId={album.collectionId}
          language={album.language}
          gaps={gapPopover.gaps}
          anchor={gapPopover.at}
          onSaved={() => router.refresh()}
          onClose={() => setGapPopover(null)}
        />
      )}

      {sizeGroup && (
        // #806's dialog, unchanged (#1309): the same preview of stamps without a size and stamps
        // that state one, the same unchecked overwrite box, the same variant subtree. The subject is
        // the stamps the boxes hold, each once. Applying re-plans the pages.
        <ApplySizePresetDialog
          scope={{
            collectionId: album.collectionId,
            subject: { kind: "stamps", stampIds: sizeGroup.stampIds },
            subjectLabel: sizeGroup.label,
            onApplied: () => router.refresh(),
          }}
          onClose={() => setSizeGroup(null)}
        />
      )}

      {addingPage && (
        <AddFreePageDialog
          anchors={anchorChoices}
          // Offered after the last checklist on the sheet being looked at, which is where a page added
          // "here" is most likely meant to go.
          defaultAnchor={
            [...(sheet?.blocks ?? [])].reverse().find((b) => b.kind === "entry")?.id ?? null
          }
          isPending={isPending}
          error={error ?? undefined}
          onClose={() => !isPending && setAddingPage(false)}
          onSubmit={(form) =>
            runCreate(
              () => addAlbumFreePageAction(album.collectionId, album.id, form),
              (id) => {
                setAddingPage(false);
                setSelection(null);
                const params = new URLSearchParams({ page: id });
                if (carriedView) params.set(ALBUM_VIEW_PARAM, carriedView);
                router.push(`${albumHref}/pages?${params.toString()}`);
              }
            )
          }
        />
      )}

      {picking && (
        <PicturePickerDialog
          collectionId={album.collectionId}
          pictures={data.pictures}
          onPick={(picture) => placePicture(picture, picking.replace)}
          onClose={() => setPicking(null)}
        />
      )}

      {addingNote && sheet && (
        <AddNoteDialog
          anchors={anchorChoices}
          isPending={isPending}
          error={error ?? undefined}
          onClose={() => !isPending && setAddingNote(false)}
          onSubmit={(form) => run(() => addAlbumTextBlockAction(album.collectionId, album.id, form))}
        />
      )}

      {markingPrinted && sheetRow && (
        <MarkPrintedDialog
          label={
            sheetRow.runWith.length > 1
              ? `sheets ${runNames.join(", ")}`
              : sheetName(sheetRow) || "this sheet"
          }
          count={sheetRow.runWith.length}
          together={sheetRow.runWith.length > 1}
          yearApart={
            sheetRow.yearSheetApart !== null
              ? `${albumYearAloneName(sheetRow.chapterKey)} (sheet ${sheetRow.yearSheetApart})`
              : null
          }
          isPending={isPending}
          error={markError ?? undefined}
          onClose={() => !isPending && setMarkingPrinted(false)}
          onConfirm={markPrinted}
        />
      )}

      {gapConfirm && (
        <ConfirmDialog
          title="Printed cards will report a difference"
          message={
            gapConfirm.diverging === 1
              ? "One printed card that matches this album today will stop matching: it stays exactly as printed, and Printed cards on the album screen will say what differs. Change the spacing anyway?"
              : `${gapConfirm.diverging} printed cards that match this album today will stop matching: they stay exactly as printed, and Printed cards on the album screen will say what differs on each. Change the spacing anyway?`
          }
          actionLabel="Change it anyway"
          pendingLabel="Saving…"
          variant="primary"
          isPending={isPending}
          error={error ?? undefined}
          onClose={cancelGaps}
          onConfirm={() => saveGaps(gapConfirm.x, gapConfirm.y, gapConfirm.diverging)}
        />
      )}

      {photoConfirm && (
        <ConfirmDialog
          title="Printed cards will report a difference"
          message={`${
            photoConfirm.diverging === 1
              ? "One printed card that matches this album today will stop matching: it stays exactly as printed, and Printed cards on the album screen will say what differs."
              : `${photoConfirm.diverging} printed cards that match this album today will stop matching: they stay exactly as printed, and Printed cards on the album screen will say what differs on each.`
          } ${photoConfirm.on ? "Print stamp photos anyway?" : "Hide stamp photos anyway?"}`}
          actionLabel={photoConfirm.on ? "Print them anyway" : "Hide them anyway"}
          pendingLabel="Saving…"
          variant="primary"
          isPending={isPending}
          error={error ?? undefined}
          onClose={cancelPhotos}
          onConfirm={() => savePhotos(photoConfirm.on, photoConfirm.diverging)}
        />
      )}
    </Screen>
  );
}

// ── The panels ───────────────────────────────────────────────────────────────

/** Nothing selected: what is on the sheet, what needs attention before it is printed, and the way to
 *  add a note. */
function SheetPanel({
  sheet,
  collectionId,
  language,
  onAddNote,
  onAddPage,
  onSaved,
  gaps,
  photos,
  placement,
  printedCards,
}: {
  sheet: AlbumEditorSheet;
  collectionId: string;
  language: string;
  onAddNote: () => void;
  onAddPage: () => void;
  onSaved: () => void;
  /** Whether any sheet of the album is on paper — the one case the album-wide settings' note about
   *  printed cards concerns. */
  printedCards: boolean;
  gaps: BoxGapFieldsProps;
  photos: PhotoSwitchProps;
  placement: Omit<PagePlacementFieldProps, "sheet">;
}) {
  const counts = new Map<string, number>();
  for (const box of sheet.boxes) {
    const flag = boxFlag(box);
    if (flag) counts.set(flag, (counts.get(flag) ?? 0) + 1);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <div>
        <PanelHeading>Sheet {sheet.position}</PanelHeading>
        <div style={{ fontSize: "0.9375rem", fontWeight: 600 }}>
          {sheet.range ||
            (isYearAlone(sheet) ? albumYearAloneName(sheet.chapterKey) : "(no catalog numbers on this sheet)")}
        </div>
        <p style={{ ...MUTED, margin: "0.25rem 0 0", lineHeight: 1.5 }}>
          {sheet.boxes.length === 1 ? "1 box" : `${sheet.boxes.length} boxes`} ·{" "}
          {sheet.blocks.length === 1 ? "1 block" : `${sheet.blocks.length} blocks`}
          {sheet.chapterKey ? ` · ${sheet.chapterKey}` : ""}
        </p>
      </div>

      {sheet.blocks.some((b) => b.separated) && (
        <div style={{ ...FRAME, borderLeft: "3px solid var(--color-warning)" }}>
          <PanelHeading>A request the layout could not grant</PanelHeading>
          {/* Said here as well as on the block, and for the flags' own reason: a constraint dropped
              silently is one the collector discovers with the card in his hand. */}
          <div style={{ fontSize: "0.8125rem", lineHeight: 1.5 }}>
            {sheet.blocks
              .filter((b) => b.separated)
              .map((b) => b.name)
              .join(", ")}{" "}
            asked to stay with the block above and opens this sheet — nothing could hold both.
          </div>
        </div>
      )}

      {counts.size > 0 && (
        <div style={FRAME}>
          <PanelHeading>Before it is printed</PanelHeading>
          {/* These are exactly the staleness-prone facts a card may not carry (ADR-0047 §9). They
              are shown here, on screen, before the sheet goes into the printer — which is the one
              moment they are worth anything, because a hawid cut wrong is gone. */}
          <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
            {(Object.keys(BOX_FLAGS) as (keyof typeof BOX_FLAGS)[]).map((flag) =>
              counts.get(flag) ? (
                <div
                  key={flag}
                  style={{ display: "flex", gap: "0.5rem", alignItems: "baseline" }}
                >
                  <span
                    aria-hidden
                    style={{
                      width: "0.625rem",
                      height: "0.625rem",
                      flexShrink: 0,
                      borderRadius: "0.125rem",
                      border: `2px solid ${BOX_FLAGS[flag].colour}`,
                    }}
                  />
                  <span style={{ fontSize: "0.8125rem", lineHeight: 1.4 }}>
                    {counts.get(flag)} — {BOX_FLAGS[flag].label}
                  </span>
                </div>
              ) : null
            )}
          </div>
        </div>
      )}

      {sheet.gaps.length > 0 && (
        <div style={FRAME}>
          {/* A text that fell back to the default language is a small annoyance on a screen and
              permanent on a card, so it is worth knowing about at the same moment as an inherited
              size — before the sheet goes into the printer (#298/#299/#300). */}
          <TranslationGapsPanel
            collectionId={collectionId}
            language={language}
            gaps={sheet.gaps}
            onSaved={onSaved}
            note="Would print in the collection's default language until translated."
            maxHeight="22rem"
            stacked
          />
        </div>
      )}

      <PagePlacementField sheet={sheet} {...placement} />

      <BoxGapFields {...gaps} />

      <PhotoSwitch {...photos} />

      {/* Said once, here, rather than under each album-wide control (#1459) — and only for an album
          that has a card in the binder, the one case it concerns. The save asks first as well. */}
      {printedCards && (
        <p style={{ ...MUTED, fontSize: "0.75rem", margin: 0, lineHeight: 1.45 }}>
          A printed card stays as printed and reports the difference.
        </p>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
        <Tooltip content="A block of your own words, set in one of the template's voices and filed before or after a checklist, so it travels with it.">
          <button type="button" onClick={onAddNote} style={BTN}>
            <Icon name="add" size="sm" /> Add a note
          </button>
        </Tooltip>
        <Tooltip content="A title page, a section divider or a map: a sheet of its own inside the album's frame, with pictures, headings and texts placed where you put them.">
          <button type="button" onClick={onAddPage} style={BTN}>
            <Icon name="add" size="sm" /> Add a page without stamps
          </button>
        </Tooltip>
      </div>

      <p style={{ ...MUTED, margin: 0, lineHeight: 1.5 }}>
        Click a box or a heading to correct it. Shift-click boxes to select several and give them
        one size.
      </p>
    </div>
  );
}

interface BoxGapFieldsProps {
  x: string;
  y: string;
  onChangeX: (value: string) => void;
  onChangeY: (value: string) => void;
  onSave: () => void;
  disabled: boolean;
}

/**
 * The gaps between boxes, for the whole album (#836).
 *
 * **In the sheet's own panel rather than beside the zoom.** The zoom row changes how the sheet is
 * looked at and stores nothing; this is a stored value of the album's that re-plans every sheet and
 * can ask about printed cards first, so it sits with the other things said about the page as a whole
 * — and a click on the paper outside any block is all it takes to get back to it.
 *
 * **Typed, never dragged.** Every other correction here has a drag because it is a geometric offset
 * the canvas can draw before the release. A gap is not: one figure for every box on every sheet, and
 * changing it re-fills rows — a box moves up a row or down onto the next sheet. A drag would have to
 * draw a picture the drop does not produce, and a mark that promises something other than what the
 * drop does is the thing #816 took out of this screen. So the re-plan on saving is the preview.
 *
 * **Saved when focus leaves the pair**, or on Enter — not when it moves from one field to the other,
 * which would save half an edit and could ask about printed cards in the middle of typing it.
 */
function BoxGapFields({ x, y, onChangeX, onChangeY, onSave, disabled }: BoxGapFieldsProps) {
  const field = (
    id: string,
    label: string,
    value: string,
    onChange: (value: string) => void
  ) => (
    <div style={{ flex: 1 }}>
      <LabelWithError htmlFor={id}>{label}</LabelWithError>
      <input
        id={id}
        type="number"
        step={ALBUM_CORRECTION_STEP_MM}
        min={MIN_SPACING_MM}
        max={MAX_SPACING_MM}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && onSave()}
        style={INPUT}
      />
    </div>
  );

  return (
    <div>
      <PanelHeading scope="album">Spacing between boxes</PanelHeading>
      <div
        style={{ display: "flex", gap: "0.5rem" }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onSave();
        }}
      >
        {field("box-gap-x", "Across, mm", x, onChangeX)}
        {field("box-gap-y", "Between rows, mm", y, onChangeY)}
      </div>
      <Hint more="Saving re-plans every sheet of the album, so a box can move to another row or onto another sheet.">
        Boxes may move to another row or sheet.
      </Hint>
    </div>
  );
}

interface PhotoSwitchProps {
  on: boolean;
  onChange: (on: boolean) => void;
  disabled: boolean;
}

/**
 * Whether the album's boxes print their stamp photos (#1307).
 *
 * **The printed setting, not a view.** It is the album's own `printPhotos`, the value **Page
 * template…** edits and the PDF reads, so what the canvas shows is what the printer gets. It sits
 * beside the gaps for #836's reason: it is judged by looking at the page. Only on or off — how
 * strongly a photo prints stays under **Page template…**, with the other thirty-odd values.
 *
 * Saved on the click, where a gap waits for focus to leave: a switch has no half-typed state.
 */
function PhotoSwitch({ on, onChange, disabled }: PhotoSwitchProps) {
  return (
    <div>
      <PanelHeading scope="album">Stamp photos</PanelHeading>
      <label
        style={{
          display: "flex",
          gap: "0.5rem",
          alignItems: "center",
          fontSize: "0.8125rem",
          cursor: disabled ? "default" : "pointer",
        }}
      >
        <input
          type="checkbox"
          checked={on}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        Print stamp photos in the boxes
      </label>
      <Hint>How strongly they print is under Page template….</Hint>
    </div>
  );
}

interface PagePlacementFieldProps {
  sheet: AlbumEditorSheet;
  /** The album's own placement, which a sheet without one of its own follows. */
  albumPlacement: AlbumVerticalPlacement;
  onChange: (
    opener: NonNullable<AlbumEditorSheet["placement"]["opener"]>,
    value: AlbumVerticalPlacement | ""
  ) => void;
  disabled: boolean;
}

/**
 * Where this sheet's content sits vertically (#1419): the album's placement, or one of its own.
 *
 * **This sheet only**, unlike the gaps and the photos below it — and kept on the block that opens the
 * sheet, because a live sheet has no row of its own to keep it on (ADR-0045 §3). The panel names that
 * block, so the collector knows what the choice travels with when the pages re-flow.
 *
 * Saved on the change, as the photo switch is: a choice has no half-typed state. Nothing is drawn
 * ahead of the save — the placement spends the space the plan left, which is the server's to measure.
 */
function PagePlacementField({ sheet, albumPlacement, onChange, disabled }: PagePlacementFieldProps) {
  const opener = sheet.placement.opener;
  if (!opener) return null;
  const chosen = opener.override ?? albumPlacement;
  return (
    <div>
      <PanelHeading scope="sheet">Placement</PanelHeading>
      <select
        aria-label="Placement on this sheet"
        value={opener.override ?? ""}
        disabled={disabled}
        onChange={(e) => onChange(opener, e.target.value as AlbumVerticalPlacement | "")}
        style={INPUT}
      >
        <option value="">As the album: {albumVerticalPlacementLabel(albumPlacement).toLowerCase()}</option>
        {ALBUM_VERTICAL_PLACEMENTS.map((p) => (
          <option key={p.key} value={p.key}>
            {p.label}
          </option>
        ))}
      </select>
      {/* One line: what the choice could not do here, when that is the case — without it the
          select would look broken — else what it travels with. The rest is a hover away. */}
      <Hint
        more={
          <>
            {sheet.placement.acted !== chosen &&
              "With one band on this sheet there is no gap between series to share the space into. "}
            Kept with {opener.name}, which opens this sheet, so it stays with that block when the
            pages re-flow. The running head, the year and the footer do not move. The album&apos;s own
            placement is under Page template….
          </>
        }
      >
        {sheet.placement.acted !== chosen ? (
          <>
            Placed {albumVerticalPlacementLabel(sheet.placement.acted).toLowerCase()}: one band, no
            gap to share.
          </>
        ) : (
          <>
            Kept with <strong>{opener.name}</strong>
          </>
        )}
      </Hint>
    </div>
  );
}

/** A card in a binder. Read-only, with what has changed under it since. */
function PrintedSheetPanel({
  sheet,
  albumHref,
}: {
  sheet: AlbumEditorSheet;
  albumHref: string;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <div>
        <PanelHeading>On paper</PanelHeading>
        <div style={{ fontSize: "0.9375rem", fontWeight: 600 }}>
          {sheet.range ||
            (isYearAlone(sheet) ? albumYearAloneName(sheet.chapterKey) : "(no catalog numbers on this card)")}
        </div>
        <p style={{ ...MUTED, margin: "0.25rem 0 0", lineHeight: 1.5 }}>
          {sheet.printedAt
            ? `Printed on ${new Date(sheet.printedAt).toLocaleDateString()}.`
            : "A stored sheet."}
        </p>
        <Hint more="This draws what went onto the paper, in the faces and margins it was set in, whatever has changed since.">
          Drawn as it went onto the paper.
        </Hint>
      </div>

      <div style={FRAME}>
        <PanelHeading>What has changed since</PanelHeading>
        {sheet.divergences.length === 0 ? (
          <p style={{ ...MUTED, margin: 0, lineHeight: 1.5 }}>
            Nothing. The card still says what the data would now produce.
          </p>
        ) : (
          <ul
            style={{
              listStyle: "none",
              margin: 0,
              padding: 0,
              display: "flex",
              flexDirection: "column",
              gap: "0.375rem",
            }}
          >
            {sheet.divergences.map((d, i) => (
              <li key={i} style={{ fontSize: "0.8125rem", lineHeight: 1.5 }}>
                <span style={{ ...CHIP, marginRight: "0.375rem" }}>{d.kind}</span>
                {d.detail}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <Link href={albumHref} style={BTN}>
          Printed cards on the album screen →
        </Link>
        <Hint more="Putting a card right is a decision rather than an edit: a continuation page carrying the new stamps with a range of its own, or a reprint of the whole card.">
          A card is not corrected here, but continued or reprinted there.
        </Hint>
      </div>
    </div>
  );
}

/** One box: its numbers, the two millimetres the collector may correct, and whether a row starts at
 *  it. */
function BoxPanel({
  box,
  collectionId,
  disabled,
  onPreview,
  onCommit,
  onRowBreak,
  onSelectBlock,
}: {
  box: AlbumEditorBox;
  collectionId: string;
  disabled: boolean;
  onPreview: (dxMm: number, dyMm: number) => void;
  onCommit: (widthDeltaMm: number, heightDeltaMm: number) => void;
  onRowBreak: (on: boolean) => void;
  onSelectBlock: () => void;
}) {
  const stored = box.adjustment ?? { widthDeltaMm: 0, heightDeltaMm: 0 };
  const [width, setWidth] = useState(String(stored.widthDeltaMm));
  const [height, setHeight] = useState(String(stored.heightDeltaMm));
  // Re-synced when the selection moves to a different box, the pattern the album screen's optimistic
  // entry list uses: a keyed local draft plus the value it was taken from.
  const [syncedFrom, setSyncedFrom] = useState(box);
  if (syncedFrom !== box) {
    setSyncedFrom(box);
    setWidth(String(stored.widthDeltaMm));
    setHeight(String(stored.heightDeltaMm));
  }

  const flag = boxFlag(box);
  const commit = () =>
    onCommit(Number(width) || 0, Number(height) || 0);
  const previewFrom = (w: string, h: string) =>
    onPreview(
      (Number(w) || 0) - stored.widthDeltaMm,
      (Number(h) || 0) - stored.heightDeltaMm
    );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <div>
        <PanelHeading>Box</PanelHeading>
        <div style={{ fontSize: "0.9375rem", fontWeight: 600 }}>
          {box.catalogNumber || "(no catalog number)"}
        </div>
        <p style={{ ...MUTED, margin: "0.25rem 0 0", lineHeight: 1.5 }}>
          {mm(box.widthMm)} × {mm(box.heightMm)} mm ·{" "}
          {box.stripLabel ? `from the ${box.stripLabel} strip` : "pocket — no strip fits"}
        </p>
      </div>

      {flag && (
        <div style={{ ...FRAME, borderLeft: `3px solid ${BOX_FLAGS[flag].colour}` }}>
          <div style={{ fontSize: "0.8125rem", lineHeight: 1.5 }}>
            {BOX_FLAGS[flag].label}
            {flag === "inherited" && box.sizeFromCatalogNumber
              ? ` — from ${box.sizeFromCatalogNumber}`
              : ""}
            .
          </div>
        </div>
      )}

      {/* Keyed on the stamp, so a draft typed for one stamp is never offered to the next. */}
      <StampSizeSection key={box.stampId} collectionId={collectionId} box={box} />

      <div>
        <PanelHeading>Corrected by</PanelHeading>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <div style={{ flex: 1 }}>
            <LabelWithError htmlFor="box-width">Width, mm</LabelWithError>
            <input
              id="box-width"
              type="number"
              step={ALBUM_CORRECTION_STEP_MM}
              min={ALBUM_BOX_DELTA_MIN_MM}
              max={ALBUM_BOX_DELTA_MAX_MM}
              value={width}
              disabled={disabled}
              onChange={(e) => {
                setWidth(e.target.value);
                previewFrom(e.target.value, height);
              }}
              onBlur={commit}
              onKeyDown={(e) => e.key === "Enter" && commit()}
              style={INPUT}
            />
          </div>
          <div style={{ flex: 1 }}>
            <LabelWithError htmlFor="box-height">Height, mm</LabelWithError>
            <input
              id="box-height"
              type="number"
              step={ALBUM_CORRECTION_STEP_MM}
              min={ALBUM_BOX_DELTA_MIN_MM}
              max={ALBUM_BOX_DELTA_MAX_MM}
              value={height}
              disabled={disabled}
              onChange={(e) => {
                setHeight(e.target.value);
                previewFrom(width, e.target.value);
              }}
              onBlur={commit}
              onKeyDown={(e) => e.key === "Enter" && commit()}
              style={INPUT}
            />
          </div>
        </div>
        <Hint more="Millimetres on the piece, not on the box. The width is the cut and moves with what you type; the height is the shortest strip the piece fits into, so it may not move at all.">
          The height moves in strip steps.
        </Hint>
      </div>

      <div>
        <PanelHeading>Row</PanelHeading>
        {box.rowBreakable ? (
          <label
            style={{
              display: "flex",
              gap: "0.5rem",
              alignItems: "center",
              fontSize: "0.8125rem",
              cursor: disabled ? "default" : "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={box.rowBreakBefore}
              disabled={disabled}
              onChange={(e) => onRowBreak(e.target.checked)}
            />
            Start a new row at this box
          </label>
        ) : null}
        {box.rowBreakable ? (
          <Hint more="The row before it ends here, and the break stays in front of this stamp when others are added to the checklist or taken off it. It only adds a row: if what follows is still wider than the page, it wraps as usual. The corner tab on the sheet does the same.">
            Stays with this stamp; only adds a row.
          </Hint>
        ) : (
          <Hint>The first box of its checklist, so a row already starts here.</Hint>
        )}
      </div>

      <button type="button" onClick={onSelectBlock} style={BTN}>
        The block this is on →
      </button>
    </div>
  );
}

/**
 * The size **of the stamp** a box holds, set from the box (#1309).
 *
 * Not a correction to the box — that is *Corrected by* below it, #769's millimetres on this album's
 * slot. This is the stamp's own width and height (#763), so it reaches every album and every other
 * screen, and the page re-plans at once: a box that was sized from a neighbour is then sized from the
 * stamp, and loses its flag.
 *
 * ## Two ways, one write
 *
 * - **Measured on a photo**, in the viewer the copy and stamp pages open (#1290) — the same tools, the
 *   same correction before setting (#1299), the same scale rules (#598). It is not a second measuring
 *   tool, so it is not built here: a photo is clicked and that dialog opens.
 * - **From a preset or typed**, with the same picker the stamp form and the apply dialog use (#805).
 *
 * Both go through `writeMeasuredStampSize`, whose gate is the whole of *replacing a size asks first*:
 * a stamp stating a different size comes back as `confirm`, and nothing is written until the
 * collector has seen what it states and said so. Only this stamp is written — a group, and the
 * variant subtree with it, is the apply dialog's, from a block or several boxes.
 *
 * ## Measuring needs a photo whose scale can be known
 *
 * The photos offered are the stamp's own and its copies' that have a measuring frame. Where there are
 * none, the panel says which of the two reasons it is — no photo at all, or photos stored without the
 * size they were taken at — because *nothing to measure* reads the same as a feature that is missing.
 */
function StampSizeSection({ collectionId, box }: { collectionId: string; box: AlbumEditorBox }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const queryKey = ["album-box-size-sources", box.stampId];
  const sources = useQuery({
    queryKey,
    staleTime: 0,
    queryFn: async () => {
      const state = await getStampSizeSourcesAction(collectionId, box.stampId);
      if (state.status === "error") throw new Error(state.message);
      return state.sources;
    },
  });
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");
  const [presetId, setPresetId] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState<PhotoSummary | null>(null);
  const [confirm, setConfirm] = useState<{ size: StampSize; current: StampSizeFields } | null>(
    null
  );
  const [error, setError] = useState<string | undefined>();
  const [pending, startTransition] = useTransition();

  const typed = parseCorrectedSize(width, height);

  function refreshAfterWrite() {
    void queryClient.invalidateQueries({ queryKey });
    router.refresh();
  }

  function write(size: StampSize, replace: boolean) {
    setError(undefined);
    startTransition(async () => {
      const state = await setMeasuredStampSizeAction(
        collectionId,
        box.stampId,
        size.widthMm,
        size.heightMm,
        replace
      );
      if (state.status === "error") {
        setError(state.message);
        return;
      }
      if (state.status === "confirm") {
        setConfirm({ size: state.size, current: state.current });
        return;
      }
      setConfirm(null);
      if (state.status === "same") {
        toast({ message: `The stamp already states ${formatStampSize(state.size)}`, tone: "info" });
        return;
      }
      toast({ message: `Stamp size set to ${formatStampSize(state.size)}` });
      setWidth("");
      setHeight("");
      setPresetId(null);
      refreshAfterWrite();
    });
  }

  const stated = sources.data ? formatStampSize(sources.data.size) : null;
  const where = box.catalogNumber || "this stamp";

  return (
    <div>
      <PanelHeading>The stamp&apos;s size</PanelHeading>
      <p style={{ fontSize: "0.8125rem", margin: 0, lineHeight: 1.5 }}>
        {sources.isError ? (
          <span style={{ color: "var(--color-error)" }}>
            {sources.error instanceof Error ? sources.error.message : "Could not read the stamp."}
          </span>
        ) : !sources.data ? (
          <span style={MUTED}>Reading the stamp…</span>
        ) : stated ? (
          <>
            {where} states <strong>{stated}</strong>.
          </>
        ) : box.sizeSource === "inherited" ? (
          <>
            {where} states no size; this box borrows{" "}
            {box.sizeFromCatalogNumber ? `${box.sizeFromCatalogNumber}'s` : "a neighbour's"}.
          </>
        ) : (
          <>{where} states no size, and nothing on its checklist does.</>
        )}
      </p>

      {sources.data && (
        <div style={{ marginTop: "0.625rem" }}>
          <div style={{ ...MUTED, fontSize: "0.75rem", marginBottom: "0.375rem" }}>
            Measure on a photo
          </div>
          {sources.data.photos.length > 0 ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem" }}>
              {sources.data.photos.map((photo) => (
                <Tooltip key={photo.id} content={`Measure on ${photoLabel(photo)}`}>
                  <button
                    type="button"
                    onClick={() => setMeasuring(photo)}
                    aria-label={`Measure on ${photoLabel(photo)}`}
                    style={{
                      width: "3.25rem",
                      height: "3.25rem",
                      padding: 0,
                      border: "1px solid var(--color-border)",
                      borderRadius: "0.375rem",
                      overflow: "hidden",
                      background: "var(--color-bg-page)",
                      cursor: "pointer",
                    }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photoThumbUrl(collectionId, photo.id)}
                      alt=""
                      style={{
                        width: "100%",
                        height: "100%",
                        objectFit: THUMB_OBJECT_FIT,
                        display: "block",
                      }}
                    />
                  </button>
                </Tooltip>
              ))}
            </div>
          ) : (
            <p style={{ ...MUTED, margin: 0, lineHeight: 1.5 }}>
              {/* Which of the two reasons (#1309): *nothing to measure* reads the same as a
                  feature that is missing. */}
              {sources.data.unmeasurable > 0
                ? "Not offered: its photos were stored without a scale."
                : "Not offered: it has no photo to measure on."}
            </p>
          )}
        </div>
      )}

      <form
        style={{ marginTop: "0.75rem" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (typed && !pending) write(typed, false);
        }}
      >
        <div style={{ ...MUTED, fontSize: "0.75rem", marginBottom: "0.375rem" }}>
          Or from a preset, or typed
        </div>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "flex-end" }}>
          {(
            [
              ["stamp-size-width", "Width, mm", width, setWidth],
              ["stamp-size-height", "Height, mm", height, setHeight],
            ] as const
          ).map(([id, label, value, set]) => {
            const unreadable = value.trim() !== "" && !parseSizeMm(value).ok;
            return (
              <div key={id} style={{ flex: 1 }}>
                <LabelWithError htmlFor={id}>{label}</LabelWithError>
                <TextInput
                  id={id}
                  inputMode="decimal"
                  value={value}
                  disabled={pending}
                  onChange={(e) => {
                    set(e.target.value);
                    // Editing a figure after a pick lets the preset go, as in the apply dialog.
                    setPresetId(null);
                  }}
                  aria-invalid={unreadable || undefined}
                  {...NO_AUTOFILL}
                  style={{
                    ...INPUT,
                    ...(unreadable ? { borderColor: "var(--color-error)" } : null),
                  }}
                />
              </div>
            );
          })}
        </div>
        <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.5rem", flexWrap: "wrap" }}>
          <StampSizePresetPicker
            collectionId={collectionId}
            selectedId={presetId}
            triggerLabel="Fill from a preset"
            width="11rem"
            disabled={pending}
            onPick={(p) => {
              setPresetId(p.id);
              setWidth(formatSizeMm(p.widthMm));
              setHeight(formatSizeMm(p.heightMm));
            }}
          />
          <button type="submit" disabled={pending || !typed} style={BTN}>
            {pending ? "Saving…" : "Set as the stamp's size"}
          </button>
        </div>
        {error && !confirm && (
          <p style={{ color: "var(--color-error)", fontSize: "0.8125rem", margin: "0.375rem 0 0" }}>
            {error}
          </p>
        )}
      </form>
      <Hint more="Written onto the stamp, not this box, so every album and every other screen takes it, and the pages are re-planned. A size it already states is replaced only once you say so. For a whole series, select its heading or shift-click several boxes.">
        Written onto the stamp, for every album.
      </Hint>

      {measuring && sources.data && (
        <PhotoMeasureDialog
          collectionId={collectionId}
          photo={measuring}
          label={`${where} · ${photoLabel(measuring)}`}
          context={{ scanning: sources.data.scanning, stampId: box.stampId }}
          onClose={() => {
            setMeasuring(null);
            // The dialog refreshes the page itself after a write; the stated figure above is read
            // through its own query, so it is read again too.
            void queryClient.invalidateQueries({ queryKey });
          }}
        />
      )}

      {confirm && (
        <ConfirmDialog
          title="Replace the stamp's size?"
          message={
            <>
              {where} states <strong>{formatStampSize(confirm.current)}</strong> now. Replace it
              with <strong>{formatStampSize(confirm.size)}</strong>?
            </>
          }
          actionLabel="Replace"
          pendingLabel="Replacing…"
          variant="primary"
          isPending={pending}
          error={error}
          onConfirm={() => write(confirm.size, true)}
          onClose={() => !pending && setConfirm(null)}
        />
      )}
    </div>
  );
}

/** A photo named the way its strip names it: the slot, else its title. */
function photoLabel(photo: PhotoSummary): string {
  if (photo.role === "front") return "Front";
  if (photo.role === "back") return "Back";
  if (photo.role === "main") return "Main";
  return photo.title || "Photo";
}

/** Several boxes, selected together to be given one size (#1309). */
function BoxesPanel({
  boxes,
  onApplySize,
  onClear,
}: {
  boxes: AlbumEditorBox[];
  onApplySize: () => void;
  onClear: () => void;
}) {
  const stamps = sizeSubjectStampIds(boxes).length;
  const inherited = boxes.filter((b) => b.sizeSource === "inherited").length;
  const unsized = boxes.filter((b) => b.sizeSource === null).length;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <div>
        <PanelHeading>{boxes.length} boxes</PanelHeading>
        <div style={{ fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.35 }}>
          {boxes.map((b) => b.catalogNumber || "(no number)").join(", ")}
        </div>
        <p style={{ ...MUTED, margin: "0.25rem 0 0", lineHeight: 1.5 }}>
          {stamps === boxes.length
            ? `${stamps} stamps`
            : `${stamps} stamps — a stamp on two checklists has a box on each`}
          {inherited > 0 ? ` · ${inherited} sized from a neighbour` : ""}
          {unsized > 0 ? ` · ${unsized} with no size` : ""}
        </p>
      </div>

      <div>
        <PanelHeading>The stamps&apos; size</PanelHeading>
        <button type="button" onClick={onApplySize} style={BTN}>
          <Icon name="sizePreset" size="sm" /> Apply size…
        </button>
        <Hint more="One size, from a preset or typed, for these stamps and their variants, so every album takes it. You see how many already state a size before anything is written, and those are left alone unless you say otherwise. Measuring is one stamp at a time: select a single box for that.">
          Written onto the stamps and their variants.
        </Hint>
      </div>

      <p style={{ ...MUTED, margin: 0, lineHeight: 1.5 }}>
        Shift-click a box to add it or take it off.
      </p>
      <button type="button" onClick={onClear} style={BTN}>
        Clear the selection
      </button>
    </div>
  );
}

/** One block: the space around it, where a page may break above it, and — for a note — its words. */
function BlockPanel({
  block,
  disabled,
  onPreview,
  onSave,
  onBandBreak,
  onPrintMode,
  onClearStampOrder,
  onClearBoxes,
  onDelete,
  onApplySize,
  anchors,
  onMove,
}: {
  block: AlbumEditorBlock;
  disabled: boolean;
  /** The live offset while a figure is being typed — the same preview a handle held on the canvas
   *  feeds, which is what makes typing and dragging one interface rather than two. */
  onPreview: (kind: "space" | "spaceAfter", dyMm: number) => void;
  onSave: (form: FormData) => void;
  /** Start on its own line rather than beside the block before it, or stop (#1421). Saved on the
   *  click: a switch has no half-typed state. */
  onBandBreak: (on: boolean) => void;
  /** How the checklist prints relative to its issue, or null to follow the default (#1509). Saved on
   *  the change. */
  onPrintMode: (mode: AlbumPrintMode | null) => void;
  onClearStampOrder: () => void;
  onClearBoxes: () => void;
  onDelete: () => void;
  /** Opens the apply dialog over the stamps this block has on the sheet (#1309). Absent for a note. */
  onApplySize?: () => void;
  /** Every checklist in the album, for a note's anchor. */
  anchors: { id: string; name: string }[];
  /** One step earlier or later in the album's own block order. The keyboard route to what dragging a
   *  heading does — an order is the one override here that is not a millimetre, so *typing it* is a
   *  pair of buttons rather than a field. */
  onMove?: (by: -1 | 1) => void;
}) {
  const correction = block.correction ?? {
    spaceBeforeMm: 0,
    spaceAfterMm: 0,
    breakBefore: "auto" as const,
    bandBreakBefore: false,
  };
  const [before, setBefore] = useState(String(correction.spaceBeforeMm));
  const [after, setAfter] = useState(String(correction.spaceAfterMm));
  const [breakBefore, setBreakBefore] = useState<string>(correction.breakBefore);
  const [text, setText] = useState(block.text);
  const [role, setRole] = useState<string>(block.role);
  const [side, setSide] = useState<string>(block.anchor?.side ?? "after");
  const [anchor, setAnchor] = useState<string>(block.anchor?.albumEntryId ?? "");
  const [syncedFrom, setSyncedFrom] = useState(block);
  if (syncedFrom !== block) {
    setSyncedFrom(block);
    setBefore(String(correction.spaceBeforeMm));
    setAfter(String(correction.spaceAfterMm));
    setBreakBefore(correction.breakBefore);
    setText(block.text);
    setRole(block.role);
    setSide(block.anchor?.side ?? "after");
    setAnchor(block.anchor?.albumEntryId ?? "");
  }

  function save() {
    const form = new FormData();
    form.set("spaceBeforeMm", before);
    form.set("spaceAfterMm", after);
    form.set("breakBefore", breakBefore);
    if (block.kind === "text") {
      form.set("text", text);
      form.set("role", role);
      form.set("side", side);
      form.set("anchorAlbumEntryId", anchor);
    }
    onSave(form);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <div>
        <PanelHeading>{block.kind === "text" ? "Note" : "Checklist"}</PanelHeading>
        <div style={{ fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.35 }}>{block.name}</div>
        <p style={{ ...MUTED, margin: "0.25rem 0 0", lineHeight: 1.5 }}>
          {block.part > 1 ? `Sheet ${block.part} of this block · ` : ""}
          {block.boxCount === 1 ? "1 box" : `${block.boxCount} boxes`} on this sheet
        </p>
      </div>

      {block.printMode && (
        <div>
          <LabelWithError htmlFor="print-mode">Printed as</LabelWithError>
          <PrintModeSelect
            id="print-mode"
            chosen={block.printMode.chosen}
            defaultMode={block.printMode.defaultMode}
            offered={block.printMode.offered}
            disabled={disabled}
            onChange={onPrintMode}
            style={INPUT}
          />
          {block.printMode.offered && (
            <Hint more={ALBUM_PRINT_MODE_DEFAULTS_HINT}>Under its own heading or its issue&apos;s.</Hint>
          )}
        </div>
      )}

      {block.separated && (
        <div style={{ ...FRAME, borderLeft: "3px solid var(--color-warning)" }}>
          <div style={{ fontSize: "0.8125rem", lineHeight: 1.5 }}>
            Asked to stay with the block above and could not: it opens this sheet, and nothing could
            hold both.
          </div>
        </div>
      )}

      {block.kind === "text" && (
        <div>
          <LabelWithError htmlFor="note-text">Words</LabelWithError>
          <TextArea
            id="note-text"
            value={text}
            rows={3}
            disabled={disabled}
            onChange={(e) => setText(e.target.value)}
            style={{ ...INPUT, resize: "vertical" }}
          />
          <div style={{ marginTop: "0.5rem" }}>
            <LabelWithError htmlFor="note-role">Set in</LabelWithError>
            <select
              id="note-role"
              value={role}
              disabled={disabled}
              onChange={(e) => setRole(e.target.value)}
              style={INPUT}
            >
              {ALBUM_TEXT_BLOCK_ROLES.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label} — {r.hint}
                </option>
              ))}
            </select>
          </div>
          <div style={{ marginTop: "0.5rem", display: "flex", gap: "0.5rem" }}>
            <div style={{ flex: "0 0 6rem" }}>
              <LabelWithError htmlFor="note-side">Filed</LabelWithError>
              <select
                id="note-side"
                value={side}
                disabled={disabled}
                onChange={(e) => setSide(e.target.value)}
                style={INPUT}
              >
                {ALBUM_TEXT_BLOCK_SIDES.map((sd) => (
                  <option key={sd.key} value={sd.key}>
                    {sd.label}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <LabelWithError htmlFor="note-anchor">this</LabelWithError>
              <select
                id="note-anchor"
                value={anchor}
                disabled={disabled}
                onChange={(e) => setAnchor(e.target.value)}
                style={INPUT}
              >
                <option value="">
                  {side === "before" ? "the head of the album" : "everything in the album"}
                </option>
                {anchors.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <Hint more="An anchor, not a place on a sheet. Before and after are two different statements once the album is reordered, which is why a note that opens a year is filed before its first checklist rather than after the one that happens to precede it. Dragging its heading onto another block files it before that one.">
            It goes where its checklist goes.
          </Hint>
        </div>
      )}

      <div>
        <PanelHeading>Space around it</PanelHeading>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <div style={{ flex: 1 }}>
            <LabelWithError htmlFor="space-before">Before, mm</LabelWithError>
            <input
              id="space-before"
              type="number"
              step={ALBUM_CORRECTION_STEP_MM}
              min={ALBUM_SPACE_MIN_MM}
              max={ALBUM_SPACE_MAX_MM}
              value={before}
              disabled={disabled}
              onChange={(e) => {
                setBefore(e.target.value);
                onPreview("space", (Number(e.target.value) || 0) - correction.spaceBeforeMm);
              }}
              onBlur={save}
              onKeyDown={(e) => e.key === "Enter" && save()}
              style={INPUT}
            />
          </div>
          <div style={{ flex: 1 }}>
            <LabelWithError htmlFor="space-after">After, mm</LabelWithError>
            <input
              id="space-after"
              type="number"
              step={ALBUM_CORRECTION_STEP_MM}
              min={ALBUM_SPACE_MIN_MM}
              max={ALBUM_SPACE_MAX_MM}
              value={after}
              disabled={disabled}
              onChange={(e) => {
                setAfter(e.target.value);
                onPreview("spaceAfter", (Number(e.target.value) || 0) - correction.spaceAfterMm);
              }}
              onBlur={save}
              onKeyDown={(e) => e.key === "Enter" && save()}
              style={INPUT}
            />
          </div>
        </div>
        <Hint more="Negative closes the gap; it stops at nothing rather than printing one block over another.">
          Added to the space the layout already leaves.
        </Hint>
      </div>

      <div>
        <LabelWithError htmlFor="break-before">A page may break above it</LabelWithError>
        <select
          id="break-before"
          value={breakBefore}
          disabled={disabled}
          onChange={(e) => {
            setBreakBefore(e.target.value);
          }}
          onBlur={save}
          style={INPUT}
        >
          {ALBUM_BLOCK_BREAKS.map((b) => (
            <option key={b.key} value={b.key}>
              {b.label} — {b.hint}
            </option>
          ))}
        </select>
      </div>

      {block.bandBreakable && (
        <div>
          <PanelHeading>Line</PanelHeading>
          <label
            style={{
              display: "flex",
              gap: "0.5rem",
              alignItems: "center",
              fontSize: "0.8125rem",
              cursor: disabled ? "default" : "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={correction.bandBreakBefore}
              disabled={disabled}
              onChange={(e) => onBandBreak(e.target.checked)}
            />
            Start on its own line, not beside the one before
          </label>
          <Hint more="It moves below instead of sharing the line, and stays that way when the album re-flows. If it no longer fits on this sheet it goes to the next, as any series does. What follows it may still sit beside it. The corner tab on the sheet does the same.">
            Not a page break.
          </Hint>
        </div>
      )}

      <button type="button" onClick={save} disabled={disabled} style={BTN}>
        Save these numbers
      </button>

      {block.kind === "entry" && onApplySize && block.boxCount > 0 && (
        <div>
          <PanelHeading>The stamps&apos; size</PanelHeading>
          <button type="button" onClick={onApplySize} disabled={disabled} style={BTN}>
            <Icon name="sizePreset" size="sm" /> Apply size to this block…
          </button>
          <Hint
            more={`One size, from a preset or typed, for ${
              block.boxCount === 1 ? "the stamp" : `the ${block.boxCount} stamps`
            } this checklist has on this sheet — and their variants. Written onto the stamps, so every album takes it. Stamps that already state a size are left alone unless you say otherwise.`}
          >
            Written onto the stamps and their variants.
          </Hint>
        </div>
      )}

      {block.kind === "entry" && onMove && (
        <div>
          <PanelHeading>Where it prints</PanelHeading>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button
              type="button"
              onClick={() => onMove(-1)}
              disabled={disabled}
              style={{ ...BTN, flex: 1 }}
            >
              <Icon name="previous" size="sm" /> Earlier
            </button>
            <button
              type="button"
              onClick={() => onMove(1)}
              disabled={disabled}
              style={{ ...BTN, flex: 1 }}
            >
              Later <Icon name="next" size="sm" />
            </button>
          </div>
          <Hint more="The album's own order, so a checklist can move onto another sheet. Dragging a heading onto another does the same thing.">
            One step in the album&apos;s order.
          </Hint>
        </div>
      )}

      {block.kind === "entry" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          {block.ordersItsOwn && (
            <Tooltip content="Back to the order the checklist itself is in (#764). Drag one box onto another on the sheet to set an order of your own again.">
              <button type="button" onClick={onClearStampOrder} disabled={disabled} style={BTN}>
                <Icon name="revert" size="sm" /> Follow the checklist&apos;s order
              </button>
            </Tooltip>
          )}
          <button type="button" onClick={onClearBoxes} disabled={disabled} style={BTN}>
            <Icon name="revert" size="sm" /> Undo every box correction here
          </button>
        </div>
      )}

      {block.kind === "text" && (
        <button
          type="button"
          onClick={onDelete}
          disabled={disabled}
          style={{ ...BTN, color: "var(--color-error)", borderColor: "var(--color-error-border)" }}
        >
          <Icon name="delete" size="sm" /> Remove this note
        </button>
      )}
    </div>
  );
}

/** Adding one of the collector's own notes. Anchored to a checklist rather than dropped at a
 *  position, so it travels with the series it is about. */
function AddNoteDialog({
  anchors,
  isPending,
  error,
  onClose,
  onSubmit,
}: {
  anchors: { id: string; name: string }[];
  isPending: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (form: FormData) => void;
}) {
  return (
    <DialogShell title="Add a note" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(new FormData(e.currentTarget));
        }}
      >
        <DialogBody>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.875rem" }}>
            <div>
              <LabelWithError htmlFor="new-note-text">Words</LabelWithError>
              <TextArea
                id="new-note-text"
                name="text"
                rows={3}
                required
                autoFocus
                disabled={isPending}
                style={{ ...INPUT, resize: "vertical" }}
              />
            </div>
            <div>
              <LabelWithError htmlFor="new-note-role">Set in</LabelWithError>
              <select id="new-note-role" name="role" disabled={isPending} style={INPUT}>
                {ALBUM_TEXT_BLOCK_ROLES.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.label} — {r.hint}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <div style={{ flex: "0 0 7rem" }}>
                <LabelWithError htmlFor="new-note-side">Filed</LabelWithError>
                <select id="new-note-side" name="side" disabled={isPending} style={INPUT}>
                  {ALBUM_TEXT_BLOCK_SIDES.map((sd) => (
                    <option key={sd.key} value={sd.key}>
                      {sd.label}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
              <LabelWithError htmlFor="new-note-anchor">this</LabelWithError>
              <select
                id="new-note-anchor"
                name="anchorAlbumEntryId"
                disabled={isPending}
                style={INPUT}
              >
                <option value="">everything (the head or the end of the album)</option>
                {anchors.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              </div>
            </div>
            <p style={{ ...MUTED, margin: "-0.375rem 0 0", lineHeight: 1.5 }}>
              An anchor, not a place on a sheet. Reorder the album and the note goes with the
              checklist it is filed against. <em>Before</em> and <em>after</em> are two different
              statements once that happens — a note opening a chapter belongs <em>before</em> that
              chapter&apos;s first checklist, not after the one that happens to precede it today.
              Anchored to nothing, <em>before</em> is the head of the album and <em>after</em> is
              the end of it.
            </p>
          </div>
        </DialogBody>
        {/* No `onAction`, so the shared action button stays a real `type="submit"` and the form's
            own validation runs — a note with nothing in it is refused by the browser rather than by
            a round trip. */}
        <DialogActions
          actionLabel="Add it"
          disabled={isPending}
          cancelDisabled={isPending}
          error={error}
          onCancel={onClose}
        />
      </form>
    </DialogShell>
  );
}

/** A sheet's name in the editor: its range, or — for a sheet carrying only its chapter's year, which
 *  has none (#1498) — the year. Blank for anything else without a range, which each caller words. */
function sheetName(row: { range: string; chapterKey: string; yearAlone: boolean }): string {
  return row.range || (row.yearAlone ? albumYearAloneName(row.chapterKey) : "");
}

/** A sheet drawn in the editor that carries only its chapter's year (#1498). */
function isYearAlone(sheet: AlbumEditorSheet): boolean {
  return !!sheet.chapter && sheet.blocks.length === 0 && !sheet.free;
}
