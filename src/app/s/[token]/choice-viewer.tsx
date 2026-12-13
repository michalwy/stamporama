"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DIALOG_MAX_HEIGHT, DIALOG_MAX_WIDTH, DialogShell } from "@/app/dialog-shell";
import { useEscapeLayer } from "@/app/escape-stack";
import { pictureDpi } from "@/lib/compare-scale";
import type { ScanningSetup } from "@/lib/scanning-profile";
import type { SaleSharePieceView, SaleShareSideView } from "@/lib/sale-share-choice";
import type { SaleShareLabels } from "@/lib/sale-share-labels";
import {
  backFromViewer,
  commonScale,
  isSetChoice,
  paperSize,
  stepViewer,
  type ViewerAt,
  type ViewerChoiceShape,
} from "@/lib/sale-share-viewer";
import { viewerWords } from "@/lib/viewer-words";
import { TileZoomView } from "@/app/c/[collectionSlug]/shared/tile-zoom-view";
import { useFinePointer, useLocalScanning, zoomSides } from "./copy-viewer";
import { MissingPill, UnknownVariant } from "./copy-pieces";

// **One viewer for a whole line** (#3150; the owner, 2026-12-13). Clicking any picture of a choice
// opens it here, and from here the buyer goes through every choice of the line without closing
// anything:
//
// - **A set opens whole** — every stamp of it at once, enlarged, front over back (or one side alone,
//   bigger, for a long set), all at one scale where the scans say their scale.
// - **One stamp of it opens alone** on a click, in the look-only measuring viewer (#2898); ‹ › then
//   keep the stamp, so GG 118 of one set is followed by GG 118 of the next.
// - **A line of single copies** opens straight on the copy.
// - **The choices strip** shows every choice small, the current one outlined and the buyer's pick
//   marked, so the fifth of six sets is one click away; on a phone it is dots.
// - **Choose this set / copy** picks it exactly as the radio does, and the viewer stays open.
//
// Where it stands and where a step leads are pure (`sale-share-viewer.ts`). Nothing here is stored
// but the pick, through the page's own save.

/** One choice of the line as the viewer draws it. */
export interface ViewerChoice {
  key: string;
  /** Its copy numbers, `#1 · #2 · #3`, for the bar and a single copy's tile in the strip. */
  label: string;
  /** Every copy of it, in the set's order (#3120). */
  pieces: SaleSharePieceView[];
}

type SideMode = "front" | "back" | "both";

/** What a whole-set column shows for one side: the copy's front or back as the measuring viewer has
 *  it, or — for a copy with neither — its first picture as a front, at no known scale. */
function pieceSide(piece: SaleSharePieceView, side: "front" | "back"): SaleShareSideView | null {
  const own = piece.copy?.sides.find((s) => s.side === side);
  if (own) return own;
  if (!piece.copy && side === "front" && piece.photoIds[0]) {
    return { side: "front", photoId: piece.photoIds[0], frame: null, scanningProfileId: null };
  }
  return null;
}

function photoUrl(token: string, photoId: string, variant: "thumb" | "full"): string {
  return `/api/s/${encodeURIComponent(token)}/photos/${photoId}/${variant}`;
}

/** The space a box takes on screen, followed as the window changes. */
function useBoxSize<T extends HTMLElement>(): [React.RefObject<T | null>, { width: number; height: number }] {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}

/** Room under each column for its caption, and between the columns and rows. */
const CAPTION_HEIGHT = 56;
const COLUMN_GAP = 24;
const ROW_GAP = 12;
const COLUMN_PADDING = 16;

/** The whole set: a column per stamp, each a button that opens it alone where it can. */
function WholeSet({
  token,
  pieces,
  mode,
  scanning,
  labels,
  onOpen,
  onSwipe,
}: {
  token: string;
  pieces: SaleSharePieceView[];
  mode: SideMode;
  scanning: ScanningSetup;
  labels: SaleShareLabels;
  onOpen: (stamp: number) => void;
  onSwipe: (delta: number) => void;
}) {
  const [ref, box] = useBoxSize<HTMLDivElement>();
  const rows: ("front" | "back")[] = mode === "both" ? ["front", "back"] : [mode];
  const shownRows = rows.filter((side) => pieces.some((piece) => pieceSide(piece, side)));
  const rowCount = Math.max(1, shownRows.length);
  const columnWidth = Math.max(
    0,
    (box.width - COLUMN_GAP * (pieces.length - 1)) / pieces.length - COLUMN_PADDING
  );
  const rowHeight = Math.max(0, (box.height - CAPTION_HEIGHT - ROW_GAP * (rowCount - 1)) / rowCount - COLUMN_PADDING);

  // One scale for every picture on screen where each states its own; each fitted alone otherwise.
  const sides = pieces.flatMap((piece) =>
    shownRows.map((side) => pieceSide(piece, side)).filter((s): s is SaleShareSideView => !!s)
  );
  const sizeOf = (side: SaleShareSideView) =>
    paperSize(side.frame, side.scanningProfileId ? pictureDpi(scanning, side) : null);
  const scale = commonScale(sides.map(sizeOf), columnWidth, rowHeight);

  // A swipe on a touch screen moves between the choices; a mouse drag does nothing.
  const swipe = useRef<{ x: number; y: number } | null>(null);

  return (
    <div
      ref={ref}
      className="ss-cv-set"
      style={{ gap: COLUMN_GAP }}
      onPointerDown={(e) => {
        swipe.current = e.pointerType === "touch" ? { x: e.clientX, y: e.clientY } : null;
      }}
      onPointerUp={(e) => {
        const start = swipe.current;
        swipe.current = null;
        if (!start) return;
        const dx = e.clientX - start.x;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - start.y)) onSwipe(dx < 0 ? 1 : -1);
      }}
    >
      {box.width > 0 &&
        pieces.map((piece, index) => {
          const canOpen = !!piece.copy;
          const content = (
            <>
              {canOpen && <span className="ss-cv-look">{labels.viewerLookClosely}</span>}
              {shownRows.map((sideName) => {
                const side = pieceSide(piece, sideName);
                const size = side ? sizeOf(side) : null;
                const style =
                  scale && size
                    ? { width: size.width * scale, height: size.height * scale }
                    : { maxWidth: columnWidth, maxHeight: rowHeight };
                return side ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={sideName}
                    className="ss-cv-pic"
                    src={photoUrl(token, side.photoId, "full")}
                    alt={`${piece.caption ?? piece.label} ${sideName === "front" ? labels.front : labels.back}`}
                    style={style}
                    draggable={false}
                  />
                ) : (
                  <span
                    key={sideName}
                    className="ss-cv-nopic"
                    style={{ width: Math.min(columnWidth, rowHeight * 0.8), height: rowHeight }}
                  >
                    {labels.noScan}
                  </span>
                );
              })}
              <span className="ss-cv-cap">
                {piece.caption && <b>{piece.caption}</b>}
                <span>{piece.label}</span>
                {piece.unknownVariant && <UnknownVariant labels={labels} />}
                {piece.missing && <MissingPill labels={labels} />}
              </span>
            </>
          );
          return canOpen ? (
            <button
              key={piece.label}
              type="button"
              className="ss-cv-col"
              aria-label={`${labels.viewerLookClosely}: ${piece.caption ?? ""} ${piece.label}`.trim()}
              onClick={() => onOpen(index)}
            >
              {content}
            </button>
          ) : (
            <div key={piece.label} className="ss-cv-col" data-shut="true">
              {content}
            </div>
          );
        })}
    </div>
  );
}

/** One choice in the strip: its stamps' fronts, small, and what it is called. */
function StripChoice({
  token,
  choice,
  index,
  set,
  current,
  chosen,
  labels,
  onGo,
}: {
  token: string;
  choice: ViewerChoice;
  index: number;
  set: boolean;
  current: boolean;
  chosen: boolean;
  labels: SaleShareLabels;
  onGo: () => void;
}) {
  const MAX = 4;
  const fronts = choice.pieces.map((piece) => pieceSide(piece, "front"));
  const shown = fronts.slice(0, MAX);
  const name = set ? labels.viewerSet.replace("{n}", String(index + 1)) : choice.label;
  return (
    <button
      type="button"
      className="ss-cv-opt"
      data-current={current ? "true" : undefined}
      aria-current={current ? "true" : undefined}
      aria-label={chosen ? `${name} — ${labels.picked}` : name}
      onClick={onGo}
    >
      {chosen && <span className="ss-cv-opt-ok">✓ {labels.picked}</span>}
      <span className="ss-cv-opt-pics">
        {shown.map((side, i) =>
          side ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={i} src={photoUrl(token, side.photoId, "thumb")} alt="" />
          ) : (
            <span key={i} className="ss-cv-opt-none" />
          )
        )}
        {fronts.length > MAX && <span className="ss-cv-opt-more">+{fronts.length - MAX}</span>}
      </span>
      <span className="ss-cv-opt-name">{name}</span>
    </button>
  );
}

export function ChoiceViewer({
  token,
  title,
  choices,
  start,
  chosen,
  onChoose,
  saving,
  saveNote,
  scanning,
  labels,
  language,
  onClose,
}: {
  token: string;
  /** The line's stamp names, for the window's title. */
  title: string;
  choices: ViewerChoice[];
  /** Where the click opened it (`openViewerAt`). */
  start: ViewerAt;
  /** The choice the buyer picked, by index; null while none is. */
  chosen: number | null;
  /** Picks a choice, as the radio does — absent where nothing can be picked: the choice is locked,
   *  closed or expired, or the line has nothing to choose. */
  onChoose?: (index: number) => void;
  /** A pick is on its way. */
  saving?: boolean;
  /** The page's own save state, said beside the button once a pick is asked for here (*Saved*, or
   *  what went wrong). */
  saveNote?: { text: string; bad: boolean } | null;
  scanning: ScanningSetup;
  labels: SaleShareLabels;
  language: string;
  onClose: () => void;
}) {
  const [at, setAt] = useState<ViewerAt>(start);
  const [mode, setMode] = useState<SideMode>("both");
  /** A pick was asked for here: only then does the page's save state belong beside the button. */
  const [asked, setAsked] = useState(false);
  const fine = useFinePointer();
  const words = useMemo(() => viewerWords(language), [language]);
  const localScanning = useLocalScanning(scanning, labels);

  const shapes: ViewerChoiceShape[] = useMemo(
    () => choices.map((choice) => ({ stamps: choice.pieces.map((piece) => ({ canOpen: !!piece.copy })) })),
    [choices]
  );
  const choice = choices[at.choice];
  const set = isSetChoice(shapes[at.choice]);
  const many = choices.length > 1;
  const piece = at.stamp !== null ? choice.pieces[at.stamp] : null;

  const step = useCallback(
    (delta: number) => {
      const next = stepViewer(shapes, at, delta);
      if (next) setAt(next);
    },
    [at, shapes]
  );
  const back = backFromViewer(shapes, at);

  // Escape steps back from one stamp to its set before it closes anything; the shell's own layer,
  // beneath this one, closes the window.
  useEscapeLayer(() => back && setAt(back), back !== null);

  // ← → between the choices, as the ‹ › buttons. Not while a field has focus — the measuring bar
  // has one — nor with a modifier held.
  useEffect(() => {
    if (!many) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return;
      e.preventDefault();
      step(e.key === "ArrowRight" ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [many, step]);

  // The neighbouring choices' pictures are fetched ahead, so a step shows its pictures at once.
  useEffect(() => {
    for (const neighbour of [choices[at.choice - 1], choices[at.choice + 1]]) {
      for (const p of neighbour?.pieces ?? []) {
        for (const side of p.copy?.sides ?? []) new Image().src = photoUrl(token, side.photoId, "full");
      }
    }
  }, [at.choice, choices, token]);

  const hasBack = choice.pieces.some((p) => pieceSide(p, "back"));
  const where = many
    ? (set ? labels.viewerSetOf : labels.viewerCopyOf)
        .replace("{i}", String(at.choice + 1))
        .replace("{n}", String(choices.length))
    : null;
  const isChosen = chosen === at.choice;

  if (typeof document === "undefined") return null;
  return createPortal(
    <DialogShell title={title} onClose={onClose} maxWidth={DIALOG_MAX_WIDTH} height={DIALOG_MAX_HEIGHT}>
      <div className="ss-cv-bar">
        {piece && set && (
          <>
            <button type="button" className="ss-btn" onClick={() => setAt({ choice: at.choice, stamp: null })}>
              ‹ {labels.viewerWholeSet}
            </button>
            <span className="ss-cv-tabs" role="tablist">
              {choice.pieces.map((p, index) => (
                <button
                  key={p.label}
                  type="button"
                  role="tab"
                  className="ss-btn"
                  aria-selected={index === at.stamp}
                  data-on={index === at.stamp ? "true" : undefined}
                  disabled={!p.copy}
                  onClick={() => setAt({ choice: at.choice, stamp: index })}
                >
                  {p.caption ?? p.label}
                </button>
              ))}
            </span>
          </>
        )}
        <span className="ss-cv-gap" />
        {where && <b>{where}</b>}
        <span className="ss-cv-labels">{piece ? piece.label : choice.label}</span>
        {piece?.unknownVariant && <UnknownVariant labels={labels} />}
        {piece?.missing && <MissingPill labels={labels} />}
        {!piece && hasBack && (
          <span className="ss-cv-seg">
            {(["front", "back", "both"] as const).map((m) => (
              <button
                key={m}
                type="button"
                className="ss-btn"
                aria-pressed={mode === m}
                data-on={mode === m ? "true" : undefined}
                onClick={() => setMode(m)}
              >
                {m === "front" ? labels.front : m === "back" ? labels.back : labels.viewerBoth}
              </button>
            ))}
          </span>
        )}
      </div>

      <div className="ss-cv-stage" data-stamp={piece ? "true" : undefined}>
        {piece?.copy ? (
          <div className="ss-cv-zoom">
            <TileZoomView
              // A new stamp is a new picture: the viewer starts fresh on it rather than carrying the
              // last one's zoom and marks over.
              key={`${choice.key}:${piece.label}`}
              collectionId=""
              photoBase={`/api/s/${encodeURIComponent(token)}/photos`}
              lookOnly
              words={words}
              largeWindow
              sides={zoomSides(piece.copy, labels, fine)}
              position={at.stamp ?? 0}
              scanning={localScanning}
              subject="photo"
            />
          </div>
        ) : (
          <WholeSet
            key={choice.key}
            token={token}
            pieces={choice.pieces}
            mode={hasBack ? mode : "front"}
            scanning={scanning}
            labels={labels}
            onOpen={(stamp) => setAt({ choice: at.choice, stamp })}
            onSwipe={step}
          />
        )}
        {many && (
          <>
            <button
              type="button"
              className="ss-cv-arrow"
              data-side="left"
              aria-label={labels.viewerPrevious}
              title={labels.viewerPrevious}
              disabled={!stepViewer(shapes, at, -1)}
              onClick={() => step(-1)}
            >
              ‹
            </button>
            <button
              type="button"
              className="ss-cv-arrow"
              data-side="right"
              aria-label={labels.viewerNext}
              title={labels.viewerNext}
              disabled={!stepViewer(shapes, at, 1)}
              onClick={() => step(1)}
            >
              ›
            </button>
          </>
        )}
      </div>

      {(many || onChoose) && (
        <div className="ss-cv-foot">
          {many && (
            <>
              <div className="ss-cv-strip" role="group" aria-label={labels.viewerChoices}>
                {choices.map((c, index) => (
                  <StripChoice
                    key={c.key}
                    token={token}
                    choice={c}
                    index={index}
                    set={isSetChoice(shapes[index])}
                    current={index === at.choice}
                    chosen={chosen === index}
                    labels={labels}
                    onGo={() => {
                      const next = stepViewer(shapes, at, index - at.choice);
                      if (next) setAt(next);
                    }}
                  />
                ))}
              </div>
              <div className="ss-cv-dots" aria-hidden="true">
                {choices.map((c, index) => (
                  <span
                    key={c.key}
                    data-current={index === at.choice ? "true" : undefined}
                    data-chosen={chosen === index ? "true" : undefined}
                  />
                ))}
              </div>
            </>
          )}
          <span className="ss-cv-gap" />
          {many && (
            <span className="ss-cv-hint">
              {fine ? (piece && set ? labels.viewerKeysStamp : labels.viewerKeys) : labels.viewerSwipe}
            </span>
          )}
          {asked && saveNote && (
            <span className={saveNote.bad ? "ts-fb-state ts-fb-bad" : "ts-fb-state"}>{saveNote.text}</span>
          )}
          {onChoose &&
            (isChosen ? (
              <span className="ss-cv-chosen">✓ {labels.picked}</span>
            ) : (
              <button
                type="button"
                className="ss-btn ss-btn-primary ss-cv-choose"
                disabled={saving}
                onClick={() => {
                  setAsked(true);
                  onChoose(at.choice);
                }}
              >
                {set ? labels.viewerChooseSet : labels.viewerChooseCopy}
              </button>
            ))}
          {!onChoose && chosen !== null && isChosen && many && (
            <span className="ss-cv-chosen">✓ {labels.picked}</span>
          )}
        </div>
      )}
    </DialogShell>,
    document.body
  );
}
