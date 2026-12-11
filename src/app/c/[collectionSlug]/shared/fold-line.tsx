"use client";

import { useState } from "react";
import { Icon } from "@/app/icons";

// One line that folds a form's rarely used fields away (#2404, #3017): a chevron, a title, and what
// the fields hold beside it — so a folded value is named and never hidden. Folded, the fields stay
// mounted and are only not drawn, so a surrounding form still submits them and an uncontrolled field
// keeps what was typed. `forceOpen` (an error inside) holds it open: a refusal is never folded away.

export function FoldLine({
  title,
  summary,
  summaryInvalid = false,
  defaultOpen = false,
  forceOpen = false,
  gap = "0.375rem",
  children,
}: {
  title: string;
  /** What the folded fields hold, beside the title; null for nothing. */
  summary: React.ReactNode;
  /** The summary reads as a refusal (an invalid value), not a value. */
  summaryInvalid?: boolean;
  /** Open on arriving — the fields already hold something worth seeing. */
  defaultOpen?: boolean;
  /** Held open whatever was clicked — an error inside. */
  forceOpen?: boolean;
  /** The space between the line and the fields under it. */
  gap?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const shown = open || forceOpen;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap }}>
      <button
        type="button"
        aria-expanded={shown}
        onClick={() => setOpen(!shown)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.375rem",
          width: "fit-content",
          padding: 0,
          border: "none",
          background: "none",
          font: "inherit",
          fontSize: "0.875rem",
          fontWeight: 500,
          textAlign: "left",
          color: "var(--color-text-secondary)",
          cursor: "pointer",
        }}
      >
        <span style={{ display: "inline-flex", color: "var(--color-text-muted)" }}>
          <Icon name={shown ? "collapse" : "expand"} size="sm" />
        </span>
        <span>{title}</span>
        {summary != null && summary !== "" && (
          <span
            style={{
              fontWeight: 400,
              color: summaryInvalid ? "var(--color-error)" : "var(--color-text-primary)",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {summary}
          </span>
        )}
      </button>
      <div style={shown ? { display: "flex", flexDirection: "column", gap } : { display: "none" }}>
        {children}
      </div>
    </div>
  );
}
