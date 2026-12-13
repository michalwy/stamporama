// **Browsing a line's choices in one viewer** (#3150; the owner, 2026-12-13) — the pure half.
//
// On the buyer's page every picture of a line opens one viewer for the whole line. A set opens
// **whole** (every stamp at once); a stamp of it opens alone; a line of single copies opens straight
// on the copy. ‹ › move between the line's choices, and in the one-stamp view they **keep the stamp**:
// GG 118 of set 2, then GG 118 of set 3 — one stamp compared across every set. No wrap-around, as in
// the app's own run stepping (#1442): the last choice is a fact worth feeling.
//
// Here is only where the viewer stands and where a step takes it, so it can be asserted rather than
// clicked through. The component (`choice-viewer.tsx`) draws it.

/** A choice as the rules need it: per stamp, whether it can open alone — it has a front or a back
 *  the measuring viewer takes. */
export interface ViewerChoiceShape {
  stamps: { canOpen: boolean }[];
}

/** Where the viewer stands: which choice, and which stamp of it alone (null: the whole set). */
export interface ViewerAt {
  choice: number;
  stamp: number | null;
}

/** A choice of several stamps is a set, and opens whole. */
export function isSetChoice(choice: ViewerChoiceShape | undefined): boolean {
  return (choice?.stamps.length ?? 0) > 1;
}

/** Where a click on a choice's picture opens: a set whole (the owner: the first click shows every
 *  stamp), a single copy straight on itself where it can open alone, else its pictures as they are
 *  (the whole view of one column). Null for a choice that is not there. */
export function openViewerAt(choices: readonly ViewerChoiceShape[], choice: number): ViewerAt | null {
  const target = choices[choice];
  if (!target || target.stamps.length === 0) return null;
  if (isSetChoice(target)) return { choice, stamp: null };
  return { choice, stamp: target.stamps[0].canOpen ? 0 : null };
}

/** The place a step of `delta` choices leads to, or null at either end (no wrap-around). The stamp
 *  open alone stays open on the next choice where that choice has it and it can open; otherwise the
 *  next choice opens as a click on it would. */
export function stepViewer(
  choices: readonly ViewerChoiceShape[],
  at: ViewerAt,
  delta: number
): ViewerAt | null {
  const next = at.choice + delta;
  if (delta === 0 || next < 0 || next >= choices.length) return null;
  if (at.stamp !== null && choices[next].stamps[at.stamp]?.canOpen) {
    return { choice: next, stamp: at.stamp };
  }
  return openViewerAt(choices, next);
}

/** Where Escape (and *Whole set*) goes from here: from one stamp of a set back to the whole set;
 *  from anywhere else, out — null closes the viewer. */
export function backFromViewer(choices: readonly ViewerChoiceShape[], at: ViewerAt): ViewerAt | null {
  if (at.stamp !== null && isSetChoice(choices[at.choice])) return { choice: at.choice, stamp: null };
  return null;
}

/** A picture's size on paper, millimetres, where its scale is known. */
export interface PaperSize {
  width: number;
  height: number;
}

/** A picture's size on paper from its pixels and its resolution, or null where either is unknown. */
export function paperSize(
  frame: { width: number; height: number } | null,
  dpi: number | null
): PaperSize | null {
  if (!frame || !dpi || dpi <= 0 || frame.width <= 0 || frame.height <= 0) return null;
  return { width: (frame.width / dpi) * 25.4, height: (frame.height / dpi) * 25.4 };
}

/**
 * The display pixels per millimetre that draw every picture of the whole-set view **at one scale**:
 * the largest scale at which each picture fits its column (`columnWidth`) and the tallest fits a row
 * (`rowHeight`). Null when any picture's paper size is unknown — the view then fits each picture to
 * its own box, since a common scale over a guess would present sizes nobody stated.
 */
export function commonScale(
  sizes: readonly (PaperSize | null)[],
  columnWidth: number,
  rowHeight: number
): number | null {
  if (sizes.length === 0 || columnWidth <= 0 || rowHeight <= 0) return null;
  let scale = Infinity;
  for (const size of sizes) {
    if (!size) return null;
    scale = Math.min(scale, columnWidth / size.width, rowHeight / size.height);
  }
  return Number.isFinite(scale) ? scale : null;
}

/** The viewer's title: the line's stamp names, each once, in the line's order — a set of one issue
 *  shares one name. Empty where no stamp has one; the bar still says which copies are shown. */
export function viewerTitle(stamps: readonly { name: string | null }[]): string {
  const names: string[] = [];
  for (const stamp of stamps) {
    const name = stamp.name?.trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names.join(" · ");
}
