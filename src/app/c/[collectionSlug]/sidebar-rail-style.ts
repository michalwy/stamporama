import type { CSSProperties } from "react";

export const RAIL_BUTTON_SIZE = "2.25rem";
export const FOOTER_BUTTON_SIZE = "2rem";
/** The footer row with *Account* in it (#3479): seven buttons in the width six have otherwise. */
export const FOOTER_BUTTON_SIZE_OF_SEVEN = "1.75rem";

/**
 * An icon button on the folded sidebar's rail (#2505): the jump box's search icon and every other
 * one the rail draws in `collection-sidebar.tsx`, so the column is one size and one hover throughout.
 *
 * The expanded sidebar's footer row (#2778) draws the same buttons a step smaller, `FOOTER_BUTTON_SIZE`:
 * six of them have to fit across the sidebar even when a classic scrollbar takes part of its width.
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
