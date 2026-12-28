"use client";

import type { CSSProperties, ReactNode } from "react";
import { ENVELOPE_FONT, LINE_HEIGHT, type EnvelopeSize, type PrintedRule, type PrintLayout } from "@/lib/envelope-layout";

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
 */
export function EnvelopePreview({
  layout,
  maxHeight,
  label,
  children,
}: {
  layout: PrintLayout;
  maxHeight: string;
  label: string;
  children?: ReactNode;
}) {
  const { page } = layout;
  const length = toPicture(page);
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
        <div
          key={block.key}
          style={{
            position: "absolute",
            ...(block.corner === "top-left"
              ? { left: length(block.xMm), top: length(block.yMm) }
              : { right: length(block.xMm), bottom: length(block.yMm) }),
            fontSize: length(block.fontMm),
            fontFamily: ENVELOPE_FONT,
            lineHeight: LINE_HEIGHT,
            whiteSpace: "nowrap",
            pointerEvents: "none",
          }}
        >
          {block.lines.map((line, i) => (
            <div key={i} style={line.strong ? { fontWeight: 700 } : undefined}>
              {line.text}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
