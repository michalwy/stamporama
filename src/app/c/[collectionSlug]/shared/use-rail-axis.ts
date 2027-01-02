"use client";

import { readNumberSelection } from "@/lib/catalog-number-ranges";
import { usePersistedFlag } from "./use-persisted-flag";

/**
 * Whether the rail's year column stands on **years or on catalogue numbers** (#3822) — one answer for
 * the panel that draws it and the screen that fetches its counts, so only the half on screen is read.
 *
 * What is selected decides: a list opened on a year by a link shows its years whatever the collector
 * last chose. With nothing selected it is that choice, kept per browser as the panel's collapsed state
 * is. `yearsInForce` says years narrow the list from outside the rail (the structure screen's decade).
 */
export function useRailAxis(
  selected: string | null,
  yearsInForce = false
): { byNumber: boolean; setByNumber: (next: boolean) => void } {
  const [preferred, setByNumber] = usePersistedFlag("stamporama:year-filter-by-number", false);
  const byNumber =
    selected || yearsInForce ? readNumberSelection(selected) !== null : preferred;
  return { byNumber, setByNumber };
}
