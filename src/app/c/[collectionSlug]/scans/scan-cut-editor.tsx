"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pickBoxAction } from "@/app/actions/scans";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import {
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
  DialogShell,
  DIALOG_MAX_HEIGHT,
  DIALOG_MAX_WIDTH,
} from "@/app/dialog-shell";
import { DIALOG_FOOTER_LEADING } from "@/app/dialog-footer-style";
import {
  MIN_BOX_EDGE_PX,
  mergeBoxes,
  normalizeBox,
  readingOrder,
  splitBox,
  type Box,
} from "@/lib/scan-boxes";
import {
  ZOOM_STEP,
  actualSizeViewport,
  clampOffsets,
  fitViewport,
  panBy,
  toSheetPoint,
  zoomBy,
  type Viewport,
  type ViewportSize,
} from "@/lib/scan-viewport";
import { Icon } from "@/app/icons";
import { settledPictureJob } from "../shared/picture-job";
import { ScanToolButton, scanToolButtonStyle } from "../shared/scan-tool-button";
import { useSheetRegion } from "../shared/use-sheet-region";
import type { CutBox } from "@/lib/scan-sheets";
import { freePositions } from "@/lib/scan-recut";
import {
  applyMarkPatch,
  fillPatch,
  isEmptyPatch,
  keyPatch,
  mergedMark,
  normalizeMark,
  unmarkedCounts,
  type MarkPatch,
  type TileMark,
} from "@/lib/tile-marks";
import {
  TileMarkChips,
  TileMarkPicker,
  unmarkedHint,
  useMarkDictionaries,
  useMarkTypeahead,
} from "./tile-mark-picker";

/**
 * The cut review editor (#566, ADR-0033), zoomable since #579.
 *
 * **The primitive, not a fallback.** However good detection gets (#574), it will sometimes take two
 * touching stamps for one, halve a dark one, or find a shadow along the card's edge — and a bad cut
 * on a parcel already broken up cannot be undone by re-scanning. So the graphical repair exists
 * first and unconditionally; detection quality decides how often it is reached, never whether it
 * exists. Since #574 the boxes usually arrive proposed, and this surface cannot tell: a proposed
 * box and a drawn one are the same four numbers, moved, split, merged and deleted the same way.
 *
 * It works in **rectangles** — not because stamps are rectangular, which triangles and diamonds are
 * not, but because a crop is. Nothing here paints a mask or edits an outline.
 *
 * Nothing is created until Commit, so the whole review is free to be wrong.
 *
 * ## Pointing at a stamp, since #1196
 *
 * Placing two corners precisely on a small object is the laborious half of drawing a box, and it is
 * the half the collector has no doubt about: they know where the stamp is, what is slow is saying
 * where it *ends*. **Pick** arms a mode where one click inside a stamp asks the server for the box
 * around it — the same separation the proposal came out of, read at that one point.
 *
 * **An addition and never a replacement.** A click can fail, and drawing by hand is untouched
 * underneath it. A click that cannot find the edges says so and creates nothing, and a click inside
 * a box that already exists selects it instead of laying a second one over it: a wrong box is worse
 * than no box, because it looks like a right one and is found long after the card has been cut.
 *
 * Coordinates are the **sheet's original pixels** throughout, converted for display by one scale
 * factor. That is what `sharp.extract` is handed, it survives the browser being resized mid-cut,
 * and it means a box means the same number here and in the database.
 *
 * ## Zoom is what makes the review able to answer its own question
 *
 * The likeliest bad cut is the quietest: a box clipping a stamp's perforation by a few pixels. At
 * fit-to-window on a whole card that is invisible, so this surface can only be trusted if it can be
 * looked into. Hence wheel zoom **to the cursor**, panning, and a **1:1** that means one screen
 * pixel to one *sheet* pixel — never to one view pixel, which would have the control lie about the
 * very thing it is there for.
 *
 * And zooming alone would not be enough. The image on screen is the `view` derivative, capped at
 * 2500 px against a 600 dpi card's ~7000, so magnifying it shows a larger blur rather than more
 * stamp. Past the view's own scale the visible region is therefore fetched from the **scan
 * at its full size** and drawn over it (`detail` below). The view stays underneath at every zoom, so a
 * region still in flight is a soft edge rather than a blank card.
 *
 * The transform is a view transform and nothing more: every box is whole sheet pixels at every
 * zoom. The arithmetic lives in `scan-viewport.ts`, whose one conversion back towards the sheet is
 * fractional by design and always passes through `normalizeBox`, which rounds.
 *
 * ## Marking a box, since #1550
 *
 * The boxes sit at their places on the physical card, so this is where a condition is most easily
 * given: point at the place on the card in hand, and mark it — with the picker, or by typing the
 * abbreviation with the box selected. **A box's mark is its tile's**: it is written onto the tile at
 * the commit, and a re-cut reopens on the tiles' boxes with their marks. A box can be marked while
 * the cut is still being corrected; a moved or resized box keeps its mark, a new or split one has
 * none, and a merged one keeps a mark only when every half had the same one (`tile-marks.ts`).
 *
 * **Mark all unmarked** (#1556) gives a condition to every box without one, or a certificate to
 * every box without one, so the exceptions are marked first and the rest of the card in one pick.
 * **The front scan only**: a back box's mark meets its front's at the commit and the one given last
 * wins, and this editor cannot know which front each back box will pair with — so filling every back
 * box would undo the exceptions marked on the fronts. Those are marked on the strip once paired.
 *
 * ## Re-cutting around copies, since #2055
 *
 * A re-cut keeps every tile that has become a copy, because the copy holds that tile's images. Their
 * boxes are **locked**: drawn on the card, numbered and marked as copies, and outside the editing
 * altogether — not regions, so nothing can select, move, resize, merge, split or delete them, and a
 * pick inside one adds nothing. The editable boxes take the numbers no copy holds, in reading order,
 * which is what the commit gives their tiles (`scan-recut.ts`).
 */

export interface ScanCutEditorSheet {
  id: string;
  side: "front" | "back";
  batchNo: number;
  /** Original dimensions — the coordinate space every box lives in. */
  width: number;
  height: number;
  viewWidth: number;
  viewHeight: number;
}

/** A box on this sheet whose tile has become a copy (#2055): shown, numbered, never edited. */
export interface ScanCutLockedBox {
  box: Box;
  /** The tile's number, as the strip and the copy show it (#1924). */
  number: number;
}

interface Props {
  collectionId: string;
  sheet: ScanCutEditorSheet;
  /** The copies' boxes a re-cut keeps (#2055) — empty on any other cut. */
  lockedBoxes: readonly ScanCutLockedBox[];
  /** The boxes to open on: a proposal from detection (#574), or a previous cut's boxes when
   * re-cutting — with their tiles' marks (#1550). Empty is still an ordinary case — a scan detection
   * could not read, or a card it found nothing on, opens on an empty canvas and is drawn by hand. */
  initialBoxes: CutBox[];
  /** How many front tiles the batch already holds, shown while cutting a back so the two counts
   * can be compared *before* committing rather than only in the report afterwards. */
  frontTileCount: number | null;
  committing: boolean;
  error: string | null;
  onCommit: (boxes: CutBox[]) => void;
  onClose: () => void;
  /** Reviewing a cut detection committed with no editor (#2164): the editor opens on the committed
   * boxes and this says they are fine as they stand, leaving the tiles exactly as they are. Committing
   * instead re-cuts the card. Absent on any other cut. */
  onAccept?: () => void;
}

/** What the next pointer-down will do. `select` is the resting state; the other modes are armed by
 * a toolbar button and disarmed by pressing Escape.
 *
 * The two splits also disarm themselves after one cut, and `pick` deliberately does not: a split is
 * aimed at one box the collector has already selected, while picking is the answer to *the proposal
 * missed several*, and on a card of forty re-arming it between each would be the cost the tool
 * exists to remove. */
type Mode = "select" | "split-v" | "split-h" | "pick";

type Drag =
  | { kind: "draw"; originX: number; originY: number; current: Box | null }
  | { kind: "move"; ids: string[]; startX: number; startY: number; origin: Map<string, Box> }
  | { kind: "resize"; id: string; handle: Handle; start: Box }
  /** Panning, in display pixels — the one drag that is about the view rather than about a box. */
  | { kind: "pan"; lastX: number; lastY: number };

/** The eight grips. Named by the edges they move, so the maths below is the same for all of them. */
type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

interface Region {
  id: string;
  box: Box;
  /** The box's mark (#1550), which becomes its tile's. */
  mark: TileMark | null;
  /** When that mark was given, for one carried in from a tile on a re-cut and left unchanged; null
   * for one given here, which the commit stamps with its own time. */
  markedAt: string | null;
}

let nextRegionId = 0;
const newRegion = (box: Box, mark: TileMark | null = null, markedAt: string | null = null): Region => ({
  id: `r${nextRegionId++}`,
  box,
  mark,
  markedAt: mark ? markedAt : null,
});
const regionOf = (box: CutBox): Region =>
  newRegion(
    { x: box.x, y: box.y, w: box.w, h: box.h },
    normalizeMark(box.mark),
    box.markedAt ?? null
  );

export function ScanCutEditor({
  collectionId,
  sheet,
  lockedBoxes,
  initialBoxes,
  frontTileCount,
  committing,
  error,
  onCommit,
  onClose,
  onAccept,
}: Props) {
  const [regions, setRegions] = useState<Region[]>(() => initialBoxes.map(regionOf));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<Mode>("select");
  const [drag, setDrag] = useState<Drag | null>(null);
  /** Where the split guide currently sits, in sheet pixels, while a split mode is armed. */
  const [splitAt, setSplitAt] = useState<number | null>(null);
  /** A click is out at the server, working out where the stamp under it ends (#1196). One at a
   * time: the answer takes a second or so, and a second click while the first is in flight would
   * be aimed at a card that is about to change under it. */
  const [picking, setPicking] = useState(false);
  /** What the last click had to say for itself, if anything — the refusal, or the box that was
   * already there. Cleared by the next click, so it reads as an answer to this one. */
  const [pickNote, setPickNote] = useState<string | null>(null);

  /** The window onto the card. Everything is drawn inside it and nothing scrolls: this surface owns
   * the wheel, because on a card of forty the wheel is the zoom. */
  const viewportRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<ViewportSize>({ width: 0, height: 0 });
  /** Display pixels per sheet pixel, and where the card's top-left sits — the single display
   * conversion, now under the collector's hand rather than derived from the layout. */
  const [view, setView] = useState<Viewport>({ scale: 1, offsetX: 0, offsetY: 0 });
  /** Whether the view is still the fitted one. Tracked rather than recomputed, because the question
   * a resize asks is about the view *before* the resize: a chosen zoom must survive the window
   * changing, and a fitted one must follow it. Held twice — as state for the lit control, and as a
   * ref for the resize observer, which fires outside React's render and must read the current
   * answer rather than the one captured when it was subscribed. */
  const [fitted, setFitted] = useState(true);
  const fittedRef = useRef(true);
  /** Space is the hand tool, as everywhere else that draws on an image. */
  const [spaceHeld, setSpaceHeld] = useState(false);
  /** A mark picker is open: its Escape is its own then, even with a split armed (#1554). One flag
   * per picker, since each reports only its own menu. */
  const [markMenuOpen, setMarkMenuOpen] = useState(false);
  const [markAllMenuOpen, setMarkAllMenuOpen] = useState(false);

  const sheetSize = useMemo(
    () => ({ width: sheet.width, height: sheet.height }),
    [sheet.width, sheet.height]
  );
  const markFitted = useCallback((value: boolean) => {
    fittedRef.current = value;
    setFitted(value);
  }, []);

  // Measuring and re-fitting are one step, in the observer's own callback: fit is the default and
  // what a resize keeps while nothing has been zoomed, and a chosen zoom is only re-clamped, so
  // widening the dialog never throws away the detail being looked at. `ResizeObserver` delivers a
  // first observation of its own, which is where the initial fit comes from.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const next = { width: el.clientWidth, height: el.clientHeight };
      if (next.width === 0 || next.height === 0) return;
      setSize(next);
      setView((v) =>
        fittedRef.current ? fitViewport(sheetSize, next) : clampOffsets(v, sheetSize, next)
      );
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [sheetSize]);

  const fit = useCallback(() => {
    setView(fitViewport(sheetSize, size));
    markFitted(true);
  }, [markFitted, sheetSize, size]);

  const actualSize = useCallback(() => {
    setView(actualSizeViewport(sheetSize, size));
    markFitted(false);
  }, [markFitted, sheetSize, size]);

  /** Zoom a step about a point in the viewport, defaulting to its centre — which is what a control
   * or a keystroke means by "here" when there is no cursor to speak of. */
  const zoomStep = useCallback(
    (factor: number, anchor?: { x: number; y: number }) => {
      setView((v) =>
        zoomBy(v, factor, anchor ?? { x: size.width / 2, y: size.height / 2 }, sheetSize, size)
      );
      markFitted(false);
    },
    [markFitted, sheetSize, size]
  );

  /** A pointer's position inside the viewport, in display pixels. */
  const toLocal = useCallback((clientX: number, clientY: number) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: clientX - rect.left, y: clientY - rect.top };
  }, []);

  /** …and the same position as a **fractional** sheet coordinate. Fractional on purpose: every
   * caller hands it to `normalizeBox` or `splitBox`, which round. Rounding here instead would
   * quantise the gesture to whole sheet pixels — at 8× zoom, one pixel of stamp per eight of
   * mouse — and would still not be the number that gets stored. */
  const toSheet = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const local = toLocal(clientX, clientY);
      return toSheetPoint(view, local.x, local.y);
    },
    [toLocal, view]
  );

  // The wheel is bound by hand rather than through `onWheel`, because React's is passive and a
  // passive listener cannot call `preventDefault` — the page would scroll under the zoom.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || size.width === 0) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const anchor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      // Continuous rather than notched, so a trackpad's small deltas zoom smoothly and a mouse's
      // one notch is one `ZOOM_STEP`. Line-mode deltas are converted to pixels first.
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      setView((v) => zoomBy(v, Math.pow(ZOOM_STEP, -delta / 100), anchor, sheetSize, size));
      markFitted(false);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [markFitted, sheetSize, size]);

  // ── Detail from the original ───────────────────────────────────────────────────────────────

  // The whole card is the picture, so its origin on the sheet is zero and the hook's translation is
  // the identity — which is the point of it living outside this file: the tile dialog (#585) shows
  // one rectangle of the same scan and needs the same effects around a different origin.
  const detail = useSheetRegion({
    collectionId,
    sheetId: sheet.id,
    width: sheet.width,
    height: sheet.height,
    viewWidth: sheet.viewWidth,
    view,
    size,
  });

  const selectedRegions = useMemo(
    () => regions.filter((r) => selected.has(r.id)),
    [regions, selected]
  );
  const soleSelected = selectedRegions.length === 1 ? selectedRegions[0] : null;

  // Reading order drives the number drawn in each box, so the collector sees the order the tiles
  // will actually be created in — which is the order they will then be worked through in #567. Around
  // copies (#2055) the boxes take the numbers no copy holds, as the commit will.
  const order = useMemo(() => {
    const numbers = freePositions(
      lockedBoxes.map((l) => l.number - 1),
      regions.length
    );
    const positions = new Map<string, number>();
    readingOrder(regions.map((r) => r.box)).forEach((regionIndex, i) => {
      positions.set(regions[regionIndex].id, numbers[i] + 1);
    });
    return positions;
  }, [lockedBoxes, regions]);

  // ── Editing ────────────────────────────────────────────────────────────────────────────────

  const replaceSelection = useCallback((next: Region[], select: string[]) => {
    setRegions(next);
    setSelected(new Set(select));
  }, []);

  const deleteSelected = useCallback(() => {
    if (selected.size === 0) return;
    replaceSelection(
      regions.filter((r) => !selected.has(r.id)),
      []
    );
  }, [regions, selected, replaceSelection]);

  const mergeSelected = useCallback(() => {
    if (selectedRegions.length < 2) return;
    const merged = mergeBoxes(selectedRegions.map((r) => r.box));
    if (!merged) return;
    // A mark survives only when every half had the same one (#1550) — and keeps its time only when
    // every half carried the same stored time, so a mark agreed on here counts as given now.
    const mark = mergedMark(selectedRegions.map((r) => r.mark));
    const times = new Set(selectedRegions.map((r) => r.markedAt));
    const replacement = newRegion(merged, mark, times.size === 1 ? selectedRegions[0].markedAt : null);
    replaceSelection(
      [...regions.filter((r) => !selected.has(r.id)), replacement],
      [replacement.id]
    );
  }, [regions, selected, selectedRegions, replaceSelection]);

  const commitSplit = useCallback(
    (at: number) => {
      if (!soleSelected || (mode !== "split-v" && mode !== "split-h")) return;
      const halves = splitBox(soleSelected.box, mode === "split-v" ? "vertical" : "horizontal", at);
      // A cut that would leave a sliver is simply refused; the guide stays up so the collector can
      // aim again, rather than producing a box they then have to notice and delete.
      if (!halves) return;
      // A split box has no mark (#1550): which half the mark was about is the question being answered.
      const created = halves.map((half) => newRegion(half));
      replaceSelection(
        [...regions.filter((r) => r.id !== soleSelected.id), ...created],
        created.map((r) => r.id)
      );
      setMode("select");
      setSplitAt(null);
    },
    [mode, regions, soleSelected, replaceSelection]
  );

  /**
   * One click inside a stamp, answered with the box around it (#1196).
   *
   * **A click inside a box that already exists creates nothing** — it selects that box instead, so
   * the gesture that would have laid a second box over the first is the gesture that picks up the
   * first. Two overlapping tiles on one stamp is the kind of mistake nothing downstream can see.
   *
   * Everything else is the server's answer, and a refusal is shown rather than swallowed: a click
   * that quietly does nothing is indistinguishable from a click that never registered.
   */
  const pickAt = useCallback(
    async (p: { x: number; y: number }) => {
      if (picking) return;
      setPickNote(null);

      const hit = [...regions].reverse().find((r) => inside(r.box, p));
      if (hit) {
        setSelected(new Set([hit.id]));
        setPickNote("That point is already inside a box, so nothing was added.");
        return;
      }
      if (lockedBoxes.some((l) => inside(l.box, p))) {
        setPickNote("That stamp has already become a copy, so nothing was added.");
        return;
      }

      setPicking(true);
      try {
        const point = { x: Math.round(p.x), y: Math.round(p.y) };
        const result = await settledPictureJob(collectionId, pickBoxAction(collectionId, sheet.id, point));
        if (result.status === "error") {
          setPickNote(result.message);
          return;
        }
        if (!result.result) {
          setPickNote(
            "Could not work out where this stamp ends. Draw the box by hand, or click further inside it."
          );
          return;
        }
        // An ordinary box from here on, indistinguishable from a drawn or a proposed one — and
        // selected, because the next thing to do with a box the app found for you is look at it.
        const created = newRegion(result.result);
        setRegions((rs) => [...rs, created]);
        setSelected(new Set([created.id]));
      } finally {
        setPicking(false);
      }
    },
    [collectionId, lockedBoxes, picking, regions, sheet.id]
  );

  // ── Marking (#1550) ────────────────────────────────────────────────────────────────────────

  /** Mark the selected boxes — a mark given here is given now, so it drops any stored time. */
  const markSelected = useCallback(
    (patch: MarkPatch) => {
      if (selected.size === 0) return;
      setRegions((rs) =>
        rs.map((r) => {
          if (!selected.has(r.id)) return r;
          const mark = applyMarkPatch(r.mark, patch);
          return { ...r, mark, markedAt: null };
        })
      );
    },
    [selected]
  );
  /** Mark all unmarked (#1556): each half only where a box has none. A box the pick leaves alone
   * keeps its mark's time; one it reaches is marked now. */
  const markAllUnmarked = useCallback((patch: MarkPatch) => {
    setRegions((rs) =>
      rs.map((r) => {
        const own = fillPatch(r.mark, patch);
        if (isEmptyPatch(own)) return r;
        return { ...r, mark: applyMarkPatch(r.mark, own), markedAt: null };
      })
    );
  }, []);
  const unmarked = unmarkedCounts(regions.map((r) => r.mark));
  const { keys: markKeyList } = useMarkDictionaries(collectionId);
  const markByKey = useMarkTypeahead(markKeyList, (key) =>
    markSelected(keyPatch(key, selectedRegions.map((r) => r.mark)))
  );

  // ── Pointer ────────────────────────────────────────────────────────────────────────────────

  const onSurfacePointerDown = (e: React.PointerEvent) => {
    // Panning comes first and works in every mode, including while a split is armed: the seam being
    // aimed at is often the reason the card is zoomed in the first place.
    if (e.button === 1 || (e.button === 0 && spaceHeld)) {
      e.preventDefault();
      setDrag({ kind: "pan", lastX: e.clientX, lastY: e.clientY });
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const p = toSheet(e.clientX, e.clientY);

    if (mode === "pick") {
      void pickAt(p);
      return;
    }
    if (mode !== "select") {
      commitSplit(mode === "split-v" ? p.x : p.y);
      return;
    }

    // Topmost box under the pointer wins, so a box drawn inside another is still reachable.
    const hit = [...regions].reverse().find((r) => inside(r.box, p));
    if (hit) {
      const nextSelected = e.shiftKey
        ? toggled(selected, hit.id)
        : selected.has(hit.id)
          ? selected
          : new Set([hit.id]);
      setSelected(nextSelected);
      const ids = [...nextSelected];
      setDrag({
        kind: "move",
        ids,
        startX: p.x,
        startY: p.y,
        origin: new Map(regions.filter((r) => nextSelected.has(r.id)).map((r) => [r.id, r.box])),
      });
    } else {
      if (!e.shiftKey) setSelected(new Set());
      setDrag({ kind: "draw", originX: p.x, originY: p.y, current: null });
    }
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };

  const onSurfacePointerMove = (e: React.PointerEvent) => {
    if (drag?.kind === "pan") {
      const dx = e.clientX - drag.lastX;
      const dy = e.clientY - drag.lastY;
      setView((v) => panBy(v, dx, dy, sheetSize, size));
      setDrag({ kind: "pan", lastX: e.clientX, lastY: e.clientY });
      return;
    }

    if (mode === "pick") return;

    const p = toSheet(e.clientX, e.clientY);

    if (mode !== "select") {
      setSplitAt(mode === "split-v" ? p.x : p.y);
      return;
    }
    if (!drag) return;

    if (drag.kind === "draw") {
      setDrag({
        ...drag,
        current: normalizeBox(
          { x: drag.originX, y: drag.originY, w: p.x - drag.originX, h: p.y - drag.originY },
          sheet
        ),
      });
      return;
    }
    if (drag.kind === "move") {
      const dx = p.x - drag.startX;
      const dy = p.y - drag.startY;
      setRegions((rs) =>
        rs.map((r) => {
          const origin = drag.origin.get(r.id);
          if (!origin) return r;
          // Clamped as a whole rather than per edge: a box dragged past the card's edge stops
          // there keeping its size, instead of being squashed against it.
          return {
            ...r,
            box: {
              ...origin,
              x: Math.round(clamp(origin.x + dx, 0, sheet.width - origin.w)),
              y: Math.round(clamp(origin.y + dy, 0, sheet.height - origin.h)),
            },
          };
        })
      );
      return;
    }
    setRegions((rs) =>
      rs.map((r) => (r.id === drag.id ? { ...r, box: resized(drag.start, drag.handle, p, sheet) } : r))
    );
  };

  const onSurfacePointerUp = () => {
    if (drag?.kind === "draw" && drag.current) {
      const created = newRegion(drag.current);
      setRegions((rs) => [...rs, created]);
      setSelected(new Set([created.id]));
    }
    setDrag(null);
  };

  const onHandlePointerDown = (e: React.PointerEvent, region: Region, handle: Handle) => {
    if (e.button !== 0 || mode !== "select") return;
    e.stopPropagation();
    setSelected(new Set([region.id]));
    setDrag({ kind: "resize", id: region.id, handle, start: region.box });
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };

  // ── Keyboard ───────────────────────────────────────────────────────────────────────────────

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteSelected();
      } else if (e.key === "Escape" && mode !== "select" && !markMenuOpen && !markAllMenuOpen) {
        // Taken before the dialog's own Escape layer sees it: the first Escape disarms the split,
        // a second one closes the editor. Closing while aiming a cut would lose the whole cut.
        e.preventDefault();
        e.stopPropagation();
        setMode("select");
        setSplitAt(null);
        setPickNote(null);
      } else if (e.key === "a" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setSelected(new Set(regions.map((r) => r.id)));
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        zoomStep(ZOOM_STEP);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        zoomStep(1 / ZOOM_STEP);
      } else if (e.key === "0") {
        e.preventDefault();
        fit();
      } else if (e.key === " ") {
        // Held, not toggled: the hand tool is a modifier on the drag that follows it.
        e.preventDefault();
        setSpaceHeld(true);
      } else if (selected.size > 0 && markByKey(e)) {
        // The abbreviation typed with boxes selected marks them (#1550), as on the strip.
        e.preventDefault();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === " ") setSpaceHeld(false);
    };
    // A window that loses focus mid-drag would otherwise come back still holding the hand tool.
    const onBlur = () => setSpaceHeld(false);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [
    deleteSelected,
    fit,
    markAllMenuOpen,
    markByKey,
    markMenuOpen,
    mode,
    regions,
    selected,
    zoomStep,
  ]);

  // ── Render ─────────────────────────────────────────────────────────────────────────────────

  const drawing = drag?.kind === "draw" ? drag.current : null;
  // Since #647 this is not only a signal to look at but the thing that **decides** how the commit
  // pairs: equal counts pair by position, anything else pairs by hand. So it is said before the
  // commit rather than only in the report — the collector can still fix the cut here, and a card
  // whose two sides genuinely hold different numbers of pieces is one they meant to pair by hand.
  const countMismatch =
    sheet.side === "back" && frontTileCount != null && frontTileCount !== regions.length;

  // One strip, and what it says is decided in one place. A commit error outranks everything because
  // it is about the press the collector just made; a click's answer outranks the count because the
  // count is about the card as a whole and will still be there in a second.
  const notice: { tone: "error" | "warning" | "info"; body: React.ReactNode } | null = error
    ? { tone: "error", body: error }
    : picking
      ? { tone: "info", body: "Working out where this stamp ends…" }
      : pickNote
        ? { tone: "warning", body: pickNote }
        : countMismatch
          ? {
              tone: "warning",
              body: (
                <>
                  <strong>
                    Front {frontTileCount}, back {regions.length}.
                  </strong>{" "}
                  A stamp fell out, two were drawn as one, backs were scanned for only some of the
                  stamps, or this is the wrong file. Committing is allowed — but with the counts
                  differing <strong>nothing is paired by position</strong>: every back lands in the
                  unpaired backs below the tiles, to be dragged onto the stamp it belongs to.
                </>
              ),
            }
          : lockedBoxes.length > 0
            ? {
                tone: "info",
                body: (
                  <>
                    <strong>
                      {lockedBoxes.length} {lockedBoxes.length === 1 ? "box is" : "boxes are"} locked
                    </strong>{" "}
                    — {lockedBoxes.length === 1 ? "its stamp has" : "their stamps have"} become copies,
                    which keep their images and numbers. Everything else is cut again.
                  </>
                ),
              }
            : null;

  return (
    <DialogShell
      title={`${sheet.side === "front" ? "Front" : "Back"} of batch ${sheet.batchNo} — review the cut`}
      onClose={onClose}
      // The window less the shell's margin, as Measure and mark (#1388) and the tile dialog (#1598):
      // a box clipping a perforation is only visible as large as the card is, so every rem past the
      // toolbar is the viewport's, and its `ResizeObserver` re-fits the card to it (#1824).
      maxWidth={DIALOG_MAX_WIDTH}
      height={DIALOG_MAX_HEIGHT}
      // The editor owns Escape while a split is armed, and a stray backdrop click mid-drag must not
      // throw away a card's worth of boxes.
      dismissable={false}
    >
      <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
        <Toolbar
          count={regions.length}
          selectedCount={selectedRegions.length}
          mode={mode}
          picking={picking}
          onMode={(m) => {
            setMode(m);
            setSplitAt(null);
            setPickNote(null);
          }}
          onDelete={deleteSelected}
          onMerge={mergeSelected}
          markPicker={
            <TileMarkPicker
              collectionId={collectionId}
              targets={selectedRegions.map((r) => r.mark)}
              disabled={selectedRegions.length === 0}
              ariaLabel="Mark the selected boxes"
              hint="Mark the condition, certificate, faults and tags of the selected boxes from the card in hand — or type the abbreviation"
              triggerStyle={scanToolButtonStyle({ disabled: selectedRegions.length === 0 })}
              onPatch={markSelected}
              onOpenChange={setMarkMenuOpen}
            >
              <Icon name="mark" size="sm" /> Mark…
            </TileMarkPicker>
          }
          markAllPicker={
            sheet.side === "front" && (
              <TileMarkPicker
                collectionId={collectionId}
                targets={regions.map((r) => r.mark)}
                fill={{ ...unmarked, noun: ["box", "boxes"] }}
                disabled={unmarked.condition === 0 && unmarked.certificate === 0}
                ariaLabel="Mark all unmarked boxes"
                hint={unmarkedHint(unmarked, regions.length, ["box", "boxes"])}
                triggerStyle={scanToolButtonStyle({
                  disabled: unmarked.condition === 0 && unmarked.certificate === 0,
                })}
                onPatch={markAllUnmarked}
                onOpenChange={setMarkAllMenuOpen}
              >
                <Icon name="mark" size="sm" /> Mark all unmarked…
              </TileMarkPicker>
            )
          }
          onClear={() => replaceSelection([], [])}
          zoom={view.scale}
          fitted={fitted}
          detailed={detail != null}
          onZoomIn={() => zoomStep(ZOOM_STEP)}
          onZoomOut={() => zoomStep(1 / ZOOM_STEP)}
          onFit={fit}
          onActualSize={actualSize}
        />

        {notice && (
          <div
            style={{
              padding: "0.625rem 1.25rem",
              fontSize: "0.8125rem",
              background: `var(--color-${notice.tone}-soft)`,
              color: `var(--color-${notice.tone})`,
              borderBottom: "1px solid var(--color-border)",
            }}
          >
            {notice.body}
          </div>
        )}

        {/* The viewport. It does not scroll — the wheel is the zoom — and the card is placed inside
            it by the transform rather than by the layout, which is what lets one scale serve every
            zoom the same way it served the fitted one. */}
        <div
          ref={viewportRef}
          onPointerDown={onSurfacePointerDown}
          onPointerMove={onSurfacePointerMove}
          onPointerUp={onSurfacePointerUp}
          // Middle-button down starts the browser's own autoscroll, which `onPointerDown` is too
          // late to stop.
          onMouseDown={(e) => {
            if (e.button === 1) e.preventDefault();
          }}
          style={{
            flex: 1,
            minHeight: 0,
            position: "relative",
            overflow: "hidden",
            background: "var(--color-bg-subtle)",
            cursor:
              drag?.kind === "pan"
                ? "grabbing"
                : spaceHeld
                  ? "grab"
                  : mode === "pick"
                    ? picking
                      ? "progress"
                      : "cell"
                    : mode === "select"
                      ? "crosshair"
                      : mode === "split-v"
                        ? "col-resize"
                        : "row-resize",
            userSelect: "none",
            touchAction: "none",
          }}
        >
          <div
            style={{
              position: "absolute",
              left: view.offsetX,
              top: view.offsetY,
              width: sheet.width * view.scale,
              height: sheet.height * view.scale,
              boxShadow: "0 0 0 1px var(--color-border)",
            }}
          >
            {/* A scan is served by an authenticated route at whatever size the card was, which is
                exactly the case `next/image`'s loader cannot size or optimise. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/collections/${collectionId}/scan-sheets/${sheet.id}/view`}
              alt={`${sheet.side} scan of batch ${sheet.batchNo}`}
              draggable={false}
              style={{ display: "block", width: "100%", height: "100%", objectFit: "fill" }}
            />

            {/* The visible region at full resolution, drawn over the derivative it magnifies. Kept
                underneath the boxes and above the view, and never the only thing on screen: the
                same pixels through the same `.rotate()` and the same `extract` the cut itself uses,
                so it lines up with the card exactly rather than nearly. */}
            {detail && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={detail.url}
                alt=""
                draggable={false}
                style={{
                  position: "absolute",
                  left: detail.box.x * view.scale,
                  top: detail.box.y * view.scale,
                  width: detail.box.w * view.scale,
                  height: detail.box.h * view.scale,
                  objectFit: "fill",
                  pointerEvents: "none",
                }}
              />
            )}

            {lockedBoxes.map((l) => (
              <LockedRect key={`locked-${l.number}`} locked={l} scale={view.scale} />
            ))}

            {regions.map((r) => (
              <RegionRect
                key={r.id}
                collectionId={collectionId}
                region={r}
                position={order.get(r.id) ?? 0}
                selected={selected.has(r.id)}
                scale={view.scale}
                interactive={mode === "select"}
                onHandlePointerDown={onHandlePointerDown}
              />
            ))}

            {drawing && (
              <div
                style={{
                  position: "absolute",
                  left: drawing.x * view.scale,
                  top: drawing.y * view.scale,
                  width: drawing.w * view.scale,
                  height: drawing.h * view.scale,
                  border: "1px dashed var(--color-action-primary)",
                  background: "rgb(59 130 246 / 0.12)",
                  pointerEvents: "none",
                }}
              />
            )}

            {(mode === "split-v" || mode === "split-h") && soleSelected && splitAt != null && (
              <SplitGuide box={soleSelected.box} axis={mode} at={splitAt} scale={view.scale} />
            )}
          </div>
        </div>
      </div>

      <DialogFooter>
        <span
          style={{
            ...DIALOG_FOOTER_LEADING,
            fontSize: "0.8125rem",
            color: "var(--color-text-muted)",
          }}
        >
          {mode === "pick" ? (
            <>
              Click inside a stamp and the box finds its own edges · <kbd>Esc</kbd> goes back to
              drawing · wheel or <kbd>+</kbd>/<kbd>−</kbd> zooms, <kbd>0</kbd> fits · hold space or
              the middle button to pan
            </>
          ) : (
            <>
              Drag on the card to draw · click a box to select · shift-click to add · Delete removes
              · type an abbreviation to mark the selected boxes · wheel or <kbd>+</kbd>/<kbd>−</kbd>{" "}
              zooms, <kbd>0</kbd> fits · hold space or the middle button to pan
            </>
          )}
        </span>
        <DialogSecondaryButton onClick={onClose} disabled={committing}>
          Cancel
        </DialogSecondaryButton>
        {onAccept && (
          <DialogSecondaryButton onClick={onAccept} disabled={committing}>
            The cut is fine
          </DialogSecondaryButton>
        )}
        <DialogPrimaryButton
          type="button"
          onClick={() => onCommit(orderedBoxes(regions))}
          // Around copies an empty cut is a real one (#2055): the boxes deleted were the mistake.
          disabled={committing || (regions.length === 0 && lockedBoxes.length === 0)}
        >
          {committing
            ? "Cutting…"
            : `Cut ${regions.length} ${regions.length === 1 ? "tile" : "tiles"}`}
        </DialogPrimaryButton>
      </DialogFooter>
    </DialogShell>
  );
}

/** Boxes in reading order — the order the tiles are created in, and the order the numbers on
 * screen have been promising all along — each with its mark (#1550). */
function orderedBoxes(regions: readonly Region[]): CutBox[] {
  const boxes = regions.map((r) => r.box);
  return readingOrder(boxes).map((i) => ({
    ...boxes[i],
    mark: regions[i].mark,
    markedAt: regions[i].markedAt,
  }));
}

// ── Pieces ───────────────────────────────────────────────────────────────────────────────────

function Toolbar({
  count,
  selectedCount,
  mode,
  picking,
  onMode,
  onDelete,
  onMerge,
  markPicker,
  markAllPicker,
  onClear,
  zoom,
  fitted,
  detailed,
  onZoomIn,
  onZoomOut,
  onFit,
  onActualSize,
}: {
  count: number;
  selectedCount: number;
  mode: Mode;
  picking: boolean;
  onMode: (m: Mode) => void;
  onDelete: () => void;
  onMerge: () => void;
  /** The mark picker over the selected boxes (#1550), built by the editor that holds them. */
  markPicker: React.ReactNode;
  /** *Mark all unmarked* (#1556) — the front scan only, so nothing on a back. */
  markAllPicker: React.ReactNode;
  onClear: () => void;
  zoom: number;
  fitted: boolean;
  detailed: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  onActualSize: () => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.5rem",
        padding: "0.75rem 1.25rem",
        borderBottom: "1px solid var(--color-border)",
        flexWrap: "wrap",
      }}
    >
      <strong style={{ fontSize: "0.875rem" }}>
        {count} {count === 1 ? "box" : "boxes"}
      </strong>
      <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
        {selectedCount > 0 ? `${selectedCount} selected` : "nothing selected"}
      </span>
      <span style={{ flex: 1 }} />
      <ScanToolButton icon="zoomOut" label="−" hint="Zoom out (−)" onClick={onZoomOut} />
      {/* The percentage is against the *sheet*, so it says what it is worth saying: whether what is
          on screen is the card's own resolution. The dot marks the region being served from the
          retained original rather than magnified out of the display copy. */}
      <Tooltip
        content={
          detailed
            ? "Showing the visible region at full resolution from the retained scan"
            : "Showing the display copy of the scan"
        }
      >
      <span
        style={{
          fontSize: "0.8125rem",
          color: detailed ? "var(--color-text-secondary)" : "var(--color-text-muted)",
          minWidth: "3.25rem",
          textAlign: "center",
        }}
      >
        {Math.round(zoom * 100)}%{detailed ? " ·" : ""}
      </span>
      </Tooltip>
      <ScanToolButton icon="zoomIn" label="+" hint="Zoom in (+)" onClick={onZoomIn} />
      <ScanToolButton
        icon="zoomFit"
        label="Fit"
        hint="The whole card on screen (0)"
        active={fitted}
        onClick={onFit}
      />
      <ScanToolButton
        label="1:1"
        hint="One screen pixel per pixel of the scan itself — the size a crop is actually taken at"
        active={!fitted && Math.abs(zoom - 1) < 1e-6}
        onClick={onActualSize}
      />
      <ScanToolButton
        icon="pick"
        label={picking ? "Picking…" : "Pick"}
        hint="Click inside a stamp and the box finds its own edges — for one the proposal missed"
        active={mode === "pick"}
        onClick={() => onMode(mode === "pick" ? "select" : "pick")}
      />
      <ScanToolButton
        icon="merge"
        label="Merge"
        hint="Two boxes that halved one stamp become the rectangle holding both"
        disabled={selectedCount < 2}
        onClick={onMerge}
      />
      <ScanToolButton
        icon="splitColumns"
        label="Split ↔"
        hint="Cut the selected box into a left and a right — click where the seam is"
        disabled={selectedCount !== 1}
        active={mode === "split-v"}
        onClick={() => onMode(mode === "split-v" ? "select" : "split-v")}
      />
      <ScanToolButton
        icon="splitRows"
        label="Split ↕"
        hint="Cut the selected box into a top and a bottom"
        disabled={selectedCount !== 1}
        active={mode === "split-h"}
        onClick={() => onMode(mode === "split-h" ? "select" : "split-h")}
      />
      {markPicker}
      {markAllPicker}
      <ScanToolButton
        icon="delete"
        label="Delete"
        hint="Remove the selected boxes — a shadow, a fibre, the card's edge"
        disabled={selectedCount === 0}
        onClick={onDelete}
      />
      <ScanToolButton
        icon="clear"
        label="Clear all"
        hint="Start the cut again from an empty card"
        disabled={count === 0}
        onClick={onClear}
      />
    </div>
  );
}

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

function RegionRect({
  collectionId,
  region,
  position,
  selected,
  scale,
  interactive,
  onHandlePointerDown,
}: {
  collectionId: string;
  region: Region;
  position: number;
  selected: boolean;
  scale: number;
  interactive: boolean;
  onHandlePointerDown: (e: React.PointerEvent, region: Region, handle: Handle) => void;
}) {
  const { box } = region;
  return (
    <div
      style={{
        position: "absolute",
        left: box.x * scale,
        top: box.y * scale,
        width: box.w * scale,
        height: box.h * scale,
        boxShadow: regionOutline(selected),
        background: selected ? "rgb(59 130 246 / 0.16)" : "transparent",
        pointerEvents: "none",
      }}
    >
      <span
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          padding: "0 0.25rem",
          fontSize: "0.6875rem",
          fontWeight: 600,
          lineHeight: 1.4,
          background: selected ? "var(--color-action-primary)" : "rgb(0 0 0 / 0.6)",
          color: "#fff",
        }}
      >
        {position}
      </span>
      {/* The box's mark (#1550), in the corner opposite its number — the place on the card is the
          point of marking here, so the mark is drawn where the piece is. */}
      {region.mark && (
        <span style={{ position: "absolute", top: 0, right: 0, display: "inline-flex" }}>
          <TileMarkChips collectionId={collectionId} mark={region.mark} small />
        </span>
      )}
      {selected &&
        interactive &&
        HANDLES.map((h) => (
          <span
            key={h}
            onPointerDown={(e) => onHandlePointerDown(e, region, h)}
            style={{
              position: "absolute",
              width: 10,
              height: 10,
              marginLeft: -5,
              marginTop: -5,
              borderRadius: 2,
              background: "var(--color-action-primary)",
              border: "1px solid #fff",
              cursor: `${h}-resize`,
              pointerEvents: "auto",
              ...handleOffset(h),
            }}
          />
        ))}
    </div>
  );
}

/**
 * A box's outline (#2054): a bright line between two dark edges, so it shows on a black stockbook
 * card, on a light album page and over a stamp of any colour — one tone always contrasts. It is
 * drawn as rings **outside** the box, never over it: the line's inner edge is the cut, and
 * everything inside it is exactly the tile, perforation tips included. Its widths are screen
 * pixels — the box is placed by `scale` but the rings are not — so zooming in does not thin it and
 * zooming out does not let it cover the stamp. Screen only: the cut reads the box, not this.
 */
function regionOutline(selected: boolean): string {
  const dark = "rgb(0 0 0 / 0.85)";
  const line = selected ? 3 : 2;
  const bright = selected ? "var(--color-action-primary)" : "#fff";
  return `0 0 0 1px ${dark}, 0 0 0 ${1 + line}px ${bright}, 0 0 0 ${2 + line}px ${dark}`;
}

/** A copy's box (#2055): dimmed, with a lock beside its number, and no pointer events — it is not
 * a region, so nothing in the editor can reach it. Outlined like a region (#2054), outside the box
 * and in screen pixels, but **dashed** — white dashes on a dark band, so it shows on any card and
 * never reads as a box that can be picked up. */
function LockedRect({ locked, scale }: { locked: ScanCutLockedBox; scale: number }) {
  const { box } = locked;
  return (
    <div
      style={{
        position: "absolute",
        left: box.x * scale,
        top: box.y * scale,
        width: box.w * scale,
        height: box.h * scale,
        boxShadow: "0 0 0 4px rgb(0 0 0 / 0.85)",
        outline: "2px dashed #fff",
        outlineOffset: 1,
        background: "rgb(0 0 0 / 0.35)",
        pointerEvents: "none",
      }}
    >
      <span
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          padding: "0 0.25rem",
          display: "inline-flex",
          alignItems: "center",
          gap: "0.1875rem",
          fontSize: "0.6875rem",
          fontWeight: 600,
          lineHeight: 1.4,
          background: "rgb(0 0 0 / 0.6)",
          color: "#fff",
        }}
      >
        <Icon name="locked" size="xs" /> {locked.number} · copy
      </span>
    </div>
  );
}

function handleOffset(h: Handle): React.CSSProperties {
  const left = h.includes("w") ? "0%" : h === "n" || h === "s" ? "50%" : "100%";
  const top = h.includes("n") ? "0%" : h === "e" || h === "w" ? "50%" : "100%";
  return { left, top };
}

/** The line the next click will cut along, drawn inside the box it would cut. */
function SplitGuide({
  box,
  axis,
  at,
  scale,
}: {
  box: Box;
  axis: "split-v" | "split-h";
  at: number;
  scale: number;
}) {
  const vertical = axis === "split-v";
  const within =
    vertical
      ? at > box.x + MIN_BOX_EDGE_PX && at < box.x + box.w - MIN_BOX_EDGE_PX
      : at > box.y + MIN_BOX_EDGE_PX && at < box.y + box.h - MIN_BOX_EDGE_PX;
  return (
    <div
      style={{
        position: "absolute",
        left: vertical ? at * scale : box.x * scale,
        top: vertical ? box.y * scale : at * scale,
        width: vertical ? 0 : box.w * scale,
        height: vertical ? box.h * scale : 0,
        // Red where the cut would leave a sliver and so would be refused — the refusal is visible
        // before the click rather than as nothing happening after it.
        borderLeft: vertical ? `2px solid ${within ? "#fff" : "var(--color-error)"}` : undefined,
        borderTop: vertical ? undefined : `2px solid ${within ? "#fff" : "var(--color-error)"}`,
        pointerEvents: "none",
      }}
    />
  );
}

// ── Geometry helpers ─────────────────────────────────────────────────────────────────────────

function inside(box: Box, p: { x: number; y: number }): boolean {
  return p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;
}

function clamp(n: number, lo: number, hi: number): number {
  return n < lo ? lo : n > hi ? hi : n;
}

function toggled(set: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** A box with one grip dragged to `p`. Each handle moves the edges its name contains; the result
 * goes back through `normalizeBox`, so dragging an edge past its opposite flips the box rather
 * than inverting it, and the sheet's bounds are respected the same way everywhere. */
function resized(
  start: Box,
  handle: Handle,
  p: { x: number; y: number },
  sheet: { width: number; height: number }
): Box {
  let { x, y, w, h } = start;
  if (handle.includes("w")) {
    const right = x + w;
    x = p.x;
    w = right - x;
  }
  if (handle.includes("e")) w = p.x - x;
  if (handle.includes("n")) {
    const bottom = y + h;
    y = p.y;
    h = bottom - y;
  }
  if (handle.includes("s")) h = p.y - y;
  return normalizeBox({ x, y, w, h }, sheet) ?? start;
}
