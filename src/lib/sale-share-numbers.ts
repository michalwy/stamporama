import type { CatalogNumberParts } from "./offer-labels";
import { compactCatalogNumbers } from "./offer-title-template";

// How a line of the buyer's copy-choice page names its stamps (#3147). A line can be a whole set —
// a series listed as one lot (#3120) — and one header row per stamp, each with its own *Also* row,
// ran an eight-stamp series to sixteen rows of consecutive numbers before the first picture (the
// owner, 2026-12-13: "should collapse into ranges, as we have elsewhere"). So the line is named
// **once**: per catalogue, the numbers collapse with the app's own collapsing — the one offer set and
// auction lot names use (`compactCatalogNumbers`, #210/#353/#400) — written with the en dash an
// issue's catalog chip uses. Each copy still says its own number under its picture.
//
// Pure and Prisma-free, so it runs in `test:unit`.

export interface SaleShareLineNumbers {
  /** The main catalogue's numbers, collapsed — one entry per catalogue, normally exactly one. */
  main: CatalogNumberParts[];
  /** The other catalogues' numbers, collapsed, one entry per catalogue in first-seen order. */
  others: CatalogNumberParts[];
  /** The stamps' names, each said once, in first-seen order. */
  names: string[];
}

/** On screen, not typed into a form: the issue chip's en dash, and a comma with a space. */
const SCREEN = { separator: "–", join: ", " } as const;

export function collapseLineNumbers(
  stamps: readonly { numbers: readonly CatalogNumberParts[]; name: string | null }[]
): SaleShareLineNumbers {
  // Keyed by catalogue *and* whether it leads, so a catalogue that leads for one stamp and follows
  // for another never folds a following number into the main chip.
  const groups = new Map<string, { catalog: string; main: boolean; numbers: string[] }>();
  const names: string[] = [];
  for (const stamp of stamps) {
    for (const parts of stamp.numbers) {
      const key = `${parts.main ? "1" : "0"}\u0000${parts.catalog}`;
      let group = groups.get(key);
      if (!group) {
        group = { catalog: parts.catalog, main: parts.main, numbers: [] };
        groups.set(key, group);
      }
      group.numbers.push(parts.number);
    }
    if (stamp.name && !names.includes(stamp.name)) names.push(stamp.name);
  }
  const collapsed = [...groups.values()].map((group) => ({
    catalog: group.catalog,
    number: compactCatalogNumbers(group.numbers, SCREEN),
    main: group.main,
  }));
  return {
    main: collapsed.filter((parts) => parts.main),
    others: collapsed.filter((parts) => !parts.main),
    names,
  };
}
