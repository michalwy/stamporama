import type { CSSProperties } from "react";

export const RAIL_BUTTON_SIZE = "2.25rem";

/**
 * How large the footer row's buttons are when there are `count` of them. The width stays the same: six
 * always, *My feedback* where the installation takes feedback (#3640), *Account* where an external
 * provider keeps the accounts (#3479).
 */
export function footerButtonSizeFor(count: number): string {
  return count <= 6 ? "2rem" : count === 7 ? "1.75rem" : "1.5rem";
}

/** The count on an icon's corner, in `color`: the notification bell's and *My feedback*'s. On the icon and
 *  not beside it, so that nothing moves when it appears. */
export function countBubbleStyle(color: string): CSSProperties {
  return {
    position: "absolute",
    top: "-0.125rem",
    right: "-0.25rem",
    minWidth: "1rem",
    padding: "0 0.2rem",
    borderRadius: "0.5rem",
    background: color,
    color: "var(--color-bg-elevated)",
    fontSize: "0.625rem",
    lineHeight: "1rem",
    fontWeight: 700,
    fontVariantNumeric: "tabular-nums",
    textAlign: "center",
  };
}

/**
 * An icon button on the folded sidebar's rail (#2505): the jump box's search icon and every other
 * one the rail draws in `collection-sidebar.tsx`, so the column is one size and one hover throughout.
 *
 * The expanded sidebar's footer row (#2778) draws the same buttons a step smaller, `footerButtonSizeFor`:
 * all of them have to fit across the sidebar even when a classic scrollbar takes part of its width.
 */
export function railIconButtonStyle(pressed: boolean, size: string = RAIL_BUTTON_SIZE): CSSProperties {
  return {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: size,
    height: size,
    padding: 0,
    border: "none",
    borderRadius: "0.375rem",
    background: pressed ? "var(--color-bg-muted)" : "transparent",
    color: "var(--color-text-muted)",
    cursor: "pointer",
    flexShrink: 0,
  };
}
