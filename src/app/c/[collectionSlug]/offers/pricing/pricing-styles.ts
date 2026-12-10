import type { CSSProperties } from "react";

// The pricing strategy editor's own styles (#2952). A rule is a line of small controls — an editor
// inside a list row, which `control-style.ts` leaves at its own size — so they are declared once
// here and every token of every rule is the same height.

/** A token's height: every select, field and chip on a rule's line. */
export const TOKEN_HEIGHT = "1.75rem";

/** A small caption over a pane or a group of lines. */
export const CAP: CSSProperties = {
  margin: 0,
  fontSize: "0.6875rem",
  fontWeight: 700,
  letterSpacing: "0.05em",
  textTransform: "uppercase",
  color: "var(--color-text-muted)",
};

/** One of the editor's three panes. */
export const PANE: CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
  background: "var(--color-bg-elevated)",
  padding: "1rem",
  minWidth: 0,
};

/** A dropdown on a rule's line. */
export const TOKEN_SELECT: CSSProperties = {
  boxSizing: "border-box",
  height: TOKEN_HEIGHT,
  maxWidth: "100%",
  padding: "0 0.375rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  background: "var(--color-bg-page)",
  color: "var(--color-text-primary)",
  fontSize: "0.8125rem",
  cursor: "pointer",
};

/** A dropdown that names a figure — tinted, so the figures of a rule read apart from its verbs. */
export const TOKEN_FIGURE: CSSProperties = {
  ...TOKEN_SELECT,
  border: "1px solid var(--color-info-border)",
  background: "var(--color-info-soft)",
  color: "var(--color-info)",
  fontWeight: 600,
};

/** An amount or a percentage typed into a rule. */
export const TOKEN_INPUT: CSSProperties = {
  boxSizing: "border-box",
  height: TOKEN_HEIGHT,
  width: "4.25rem",
  padding: "0 0.375rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  background: "var(--color-bg-page)",
  color: "var(--color-text-primary)",
  fontSize: "0.8125rem",
  textAlign: "right",
  fontVariantNumeric: "tabular-nums",
};

/** What a field shows while its text is not a value the rule can keep. */
export const TOKEN_INPUT_INVALID: CSSProperties = {
  border: "1px solid var(--color-error)",
  background: "var(--color-error-soft)",
};

/** A text action on a rule's line: *+ and*, *+ change*, *+ Add rule*. */
export const LINK_BUTTON: CSSProperties = {
  padding: 0,
  border: "none",
  background: "none",
  color: "var(--color-accent)",
  fontSize: "0.8125rem",
  fontWeight: 500,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

/** The small × that takes one token off a line. */
export const TOKEN_REMOVE: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "1.25rem",
  height: "1.25rem",
  padding: 0,
  border: "none",
  borderRadius: "999px",
  background: "none",
  color: "var(--color-text-muted)",
  cursor: "pointer",
  flexShrink: 0,
};

/** A word of a rule's own grammar: IF, PRICE, OTHERWISE. */
export const KEYWORD: CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 700,
  letterSpacing: "0.05em",
  textTransform: "uppercase",
  color: "var(--color-text-muted)",
  whiteSpace: "nowrap",
};

/** A line of tokens that wraps rather than running off the pane. */
export const TOKEN_LINE: CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "0.375rem",
  minWidth: 0,
};
