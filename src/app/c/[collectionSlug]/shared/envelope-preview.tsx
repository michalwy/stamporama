"use client";

import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  draggedPlace,
  ENVELOPE_FONT,
  FRAME,
  LINE_HEIGHT,
  PRIORITY_BLUE,
  type EnvelopeSize,
  type PlacedBlock,
  type PrintedRule,
  type PrintLayout,
  type TextBlock,
} from "@/lib/envelope-layout";

/** Paper is paper: white with black print in the dark theme too. */
const PAPER: CSSProperties = {
  position: "relative",
  overflow: "hidden",
  background: "#fffdf7",
  color: "#111",
  borderRadius: "0.1875rem",
  boxShadow: "0 0.25rem 1.25rem rgb(0 0 0 / 0.3)",
  // The children are measured in the paper's own width, so the picture needs no script to scale.
  containerType: "inline-size",
};
const GUIDE = "#94a3b8";

/** A length on paper as a length on the picture of it. */
function toPicture(page: EnvelopeSize) {
  return (mm: number) => `${(mm / page.widthMm) * 100}cqw`;
}

/** The place of a rectangle given in millimetres, on a {@link PaperPicture} of `page`. */
export function onPaper(page: EnvelopeSize, at: PrintedRule): CSSProperties {
  const length = toPicture(page);
  return {
    position: "absolute",
    left: length(at.leftMm),
    top: length(at.topMm),
    width: length(at.widthMm),
    height: length(at.heightMm),
  };
}

/**
 * What will be on the paper (#3722), to scale: the same layout the print is made of, with
 * the areas the post wants free drawn as dashed lines that are not printed. `maxHeight` is a CSS length;
 * the picture is as large as it and the width of its place allow. `children` are drawn under the print.
 * With `onDrag` the addresses can be moved with the pointer (#3744); the fields beside it do for the keyboard.
 */
export function EnvelopePreview({
  layout,
  maxHeight,
  label,
  children,
  onDrag,
}: {
  layout: PrintLayout;
  maxHeight: string;
  label: string;
  children?: ReactNode;
  onDrag?: EnvelopeDrag;
}) {
  const { page } = layout;
  return (
    <div
      role="group"
      aria-label={label}
      style={{
        ...PAPER,
        width: `min(100%, calc(${maxHeight} * ${page.widthMm / page.heightMm}))`,
        aspectRatio: `${page.widthMm} / ${page.heightMm}`,
      }}
    >
      {children}
      {layout.guides.map((guide) => (
        <div
          key={guide.label}
          style={{
            ...onPaper(page, guide),
            border: `1px dashed ${GUIDE}`,
            color: GUIDE,
            fontSize: "0.6875rem",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {guide.label}
        </div>
      ))}
      {layout.rules.map((rule, i) => (
        <div key={i} style={{ ...onPaper(page, rule), minWidth: 1, minHeight: 1, background: "#999", pointerEvents: "none" }} />
      ))}
      {layout.blocks.map((block) => (
        <PrintedBlock key={block.key} page={page} block={block} onDrag={onDrag} />
      ))}
    </div>
  );
}

/** An address or the priority mark was dragged to a place, from its own corner; `done` once it was let go. */
export type EnvelopeDrag = (what: PlacedBlock, at: { xMm: number; yMm: number }, done: boolean) => void;

function PrintedBlock({ page, block, onDrag }: { page: EnvelopeSize; block: TextBlock; onDrag?: EnvelopeDrag }) {
  const length = toPicture(page);
  const start = useRef<{ x: number; y: number; from: TextBlock; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);

  /** Where the block stands with the pointer where it is now. */
  function placeAt(e: React.PointerEvent<HTMLDivElement>, from: { x: number; y: number; from: TextBlock }) {
    const own = e.currentTarget.getBoundingClientRect();
    const paper = e.currentTarget.parentElement!.getBoundingClientRect();
    const toMm = page.widthMm / paper.width;
    return draggedPlace(
      from.from,
      { rightMm: (e.clientX - from.x) * toMm, downMm: (e.clientY - from.y) * toMm },
      { widthMm: page.widthMm - own.width * toMm, heightMm: page.heightMm - own.height * toMm }
    );
  }

  function end(e: React.PointerEvent<HTMLDivElement>) {
    const from = start.current;
    start.current = null;
    setDragging(false);
    if (from?.moved && block.key !== "note") onDrag?.(block.key, { xMm: block.xMm, yMm: block.yMm }, true);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  }

  function begin(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, y: e.clientY, from: block, moved: false };
    setDragging(true);
  }

  function move(e: React.PointerEvent<HTMLDivElement>) {
    const from = start.current;
    if (!from || block.key === "note") return;
    const at = placeAt(e, from);
    if (at.xMm === block.xMm && at.yMm === block.yMm) return;
    from.moved = true;
    onDrag?.(block.key, at, false);
  }

  const canDrag = !!onDrag && block.key !== "note";
  return (
    <div
      title={canDrag ? "Drag to move" : undefined}
      onPointerDown={canDrag ? begin : undefined}
      onPointerMove={canDrag ? move : undefined}
      onPointerUp={canDrag ? end : undefined}
      onPointerCancel={canDrag ? end : undefined}
      style={{
        position: "absolute",
        ...(block.corner === "top-left"
          ? { left: length(block.xMm), top: length(block.yMm) }
          : { right: length(block.xMm), bottom: length(block.yMm) }),
        fontSize: length(block.fontMm),
        fontFamily: ENVELOPE_FONT,
        lineHeight: LINE_HEIGHT,
        whiteSpace: "nowrap",
        ...(block.framed
          ? {
              border: `${FRAME.line}em solid ${PRIORITY_BLUE}`,
              borderRadius: "0.2em",
              padding: `${FRAME.downPad}em ${FRAME.acrossPad}em`,
              color: PRIORITY_BLUE,
              textAlign: "center",
            }
          : {}),
        ...(canDrag
          ? {
              cursor: dragging ? "grabbing" : "grab",
              outline: dragging ? "1px solid var(--color-accent)" : "none",
              outlineOffset: "0.1875rem",
              touchAction: "none",
              userSelect: "none",
            }
          : { pointerEvents: "none" }),
      }}
    >
      {block.lines.map((line, i) => (
        <div key={i} style={line.strong ? { fontWeight: 700 } : undefined}>
          {line.text}
        </div>
      ))}
    </div>
  );
}
