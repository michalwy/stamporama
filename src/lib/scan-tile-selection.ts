/**
 * *Which tiles the strip's action bar is about* (#596).
 *
 * Ticking several tiles is the collector **asserting** that they are the same stamp in the same
 * condition — fifteen of a definitive on one card is an ordinary find — so that one answer can be
 * given once and become fifteen copies. This module is the pure half of that: the state the
 * checkboxes produce, and the three questions the strip asks of it.
 *
 * **It is deliberately not `lot-selection.ts`.** That module's containers, exclusions and
 * server-resolved count all exist for one reason: the copies list streams in pages, so a ticked lot
 * or issue group names copies that have not loaded and can never be expanded into ids. A batch's
 * tiles are **all in hand** — `usePurchaseScans` answers with whole batches and their tiles — so a
 * plain set of ids is not a simplification of that model, it is the correct one: the count is
 * `size`, exact and free, and the write is handed the very ids that were ticked. Reaching for
 * containers here would buy nothing and cost a scope the screen would then have to re-resolve.
 *
 * What it *does* keep from #571 is the shape: a box per tile, a box per batch that ticks what is
 * beneath it and shows a dash while only part of it is in, and **one bar for the whole card**
 * rather than one per batch — a run of one definitive can cross two cards of the same parcel, and a
 * selection per batch would make the collector answer twice for one decision.
 *
 * **Only a tile that can still be identified can be ticked.** A consumed tile has already become a
 * copy and a discarded one deliberately became nothing; neither can take an identification, so
 * neither gets a box. That is what keeps the tri-state box on a batch honest — it is *on* when every
 * tile that could be identified is, not when the batch is somehow entirely selected.
 *
 * **A parked tile (#597) is one of them**, and this is where that state earns its keep rather than
 * merely being tolerated: the return sitting — colour key on the desk, lamp on — is exactly when
 * several settle at once, and five parked pieces that turn out to be the same variant should be one
 * pass and not five. Leaving them out would have made the state a way of *removing* work from the
 * screen instead of deferring it.
 *
 * **And the batch box is about the tiles the chip is showing, not the ones the batch holds**
 * (#863) — which is why the two batch-level functions take the filter rather than a list somebody
 * narrowed first. `tilesInView` in `scan-tile-filter.ts` states that rule in general; here it is
 * the difference between a box that says *partial* over a strip whose every square is ticked and
 * one that can be read.
 *
 * **Since #1020 the bar reads the same way, and the selection is deliberately three sets rather
 * than one.** What is *ticked* (`selectedInOrder`) outlives every chip; what is *in view*
 * (`selectedInView`) is what the bar counts and what an action is handed; and what still *exists*
 * (`pruneSelection`) is the only one of the three computed over the whole card. Keeping them apart
 * is the whole of the rule — collapse the second into the third and a chip silently deletes a
 * selection, which is exactly what #853 was written to prevent.
 */

import { tilesInView, type MarksFilter, type TileFilter } from "./scan-tile-filter";

/** A tile as the selection sees it: its id, and what state it is in. */
export interface SelectableTile {
  id: string;
  state: string;
}

/** Can this tile be identified at all? The only tiles that get a checkbox — the two outstanding
 * states, waiting and parked. Stated here rather than imported from `scan-sheets.ts`, which is a
 * `server-only` module and cannot be what a client component reads a constant from. */
export function isSelectableTile(tile: SelectableTile): boolean {
  return tile.state === "unidentified" || tile.state === "parked";
}

/**
 * The tiles one batch box is about: the ones still to be identified **among those the chip is
 * showing** (#863).
 *
 * The filter is a required argument rather than something the caller applies first, because the
 * mistake this corrects is exactly a caller handing over the whole batch — the box then reported a
 * state computed from parked tiles the *waiting* chip was hiding, and one press ticked them.
 * `all` makes it the whole batch again, so nothing is lost by there being no unfiltered spelling.
 */
function boxTiles<T extends SelectableTile>(
  tiles: readonly T[],
  filter: TileFilter,
  marks: MarksFilter
): T[] {
  return tilesInView(tiles, filter, marks).filter(isSelectableTile);
}

export type TileBoxState = "on" | "off" | "partial";

/** Tick or untick one tile. */
export function toggleTile(selected: ReadonlySet<string>, tileId: string): Set<string> {
  const next = new Set(selected);
  if (!next.delete(tileId)) next.add(tileId);
  return next;
}

/**
 * The state of the box standing for a batch: **on** when every tile of it that could be identified
 * *and is on screen* is ticked, **partial** while only some are, **off** otherwise. A batch with
 * nothing left to identify is `off` and draws no box at all — there is nothing under it to tick.
 */
export function batchBoxState(
  selected: ReadonlySet<string>,
  tiles: readonly SelectableTile[],
  filter: TileFilter,
  marks: MarksFilter = "all"
): TileBoxState {
  const waiting = boxTiles(tiles, filter, marks);
  if (waiting.length === 0) return "off";
  const ticked = waiting.filter((t) => selected.has(t.id)).length;
  if (ticked === 0) return "off";
  return ticked === waiting.length ? "on" : "partial";
}

/** Tick every tile of a batch that is still waiting **and on screen**, or untick all of them.
 *  Partial counts as not yet on, so one press from a half-ticked batch fills it rather than
 *  clearing it. A tile the chip is hiding is neither ticked nor unticked: the collector cannot see
 *  it, so the press says nothing about it either way, and the selection it is already part of
 *  survives the chip (#853). */
export function toggleBatch(
  selected: ReadonlySet<string>,
  tiles: readonly SelectableTile[],
  filter: TileFilter,
  marks: MarksFilter = "all"
): Set<string> {
  const waiting = boxTiles(tiles, filter, marks);
  const next = new Set(selected);
  if (batchBoxState(selected, tiles, filter, marks) === "on") {
    for (const t of waiting) next.delete(t.id);
  } else {
    for (const t of waiting) next.add(t.id);
  }
  return next;
}

/**
 * Drop whatever is no longer there to identify.
 *
 * A selection outlives the writes made around it — a tile ticked here can be consumed, discarded or
 * re-cut away from the tile dialog next to it — and a stale id in the set would put a number on the
 * bar that no longer stands for anything on screen. Re-derived from the tiles themselves after
 * every refetch, so the bar can only ever count squares the collector can see.
 */
export function pruneSelection(
  selected: ReadonlySet<string>,
  tiles: readonly SelectableTile[]
): Set<string> {
  const live = new Set(tiles.filter(isSelectableTile).map((t) => t.id));
  const next = new Set<string>();
  for (const id of selected) if (live.has(id)) next.add(id);
  return next;
}

/** The ticked tiles, in the order the strip draws them — which is the order of the card on the
 *  desk, and therefore the order the created copies are numbered in.
 *
 *  **This is every ticked tile, including ones the chip is hiding.** It is what the bar counts
 *  *from* — the `3` in *1 of 3 ticked tiles in view* — and never what an action is handed; that is
 *  `selectedInView` below. */
export function selectedInOrder<T extends SelectableTile>(
  selected: ReadonlySet<string>,
  tiles: readonly T[]
): T[] {
  return tiles.filter((t) => selected.has(t.id) && isSelectableTile(t));
}

/**
 * The ticked tiles the chip is **showing** — what the bar acts on (#1020).
 *
 * *A filter is a way of looking, so it never unticks anything — and a bulk action never reaches a
 * row the collector cannot see.* The two rules this reconciles were written pointing in opposite
 * directions: #853 said a chip must not throw a selection away, #863 said a control over
 * "everything here" means everything the filter is showing. Counting the visible ones satisfies
 * both — nothing is unticked, and no identification reaches a square nobody looked at.
 *
 * **Its cost is that the number moves when a chip is pressed**, with nothing deselected, which is
 * why this is a *second* function rather than a narrowing of `selectedInOrder`: the bar has to be
 * able to say both figures, or the collector reads the drop as a lost selection.
 *
 * **And it is not `pruneSelection`.** Pruning is about tiles that no longer *exist* and must stay
 * over the whole card; this is about tiles that are merely not *shown*. Narrowing the prune to the
 * filtered set would delete a selection because a chip was pressed, which is #853's failure
 * arriving by another route — the one place this change can go quietly wrong.
 */
export function selectedInView<T extends SelectableTile>(
  selected: ReadonlySet<string>,
  tiles: readonly T[],
  filter: TileFilter,
  marks: MarksFilter = "all"
): T[] {
  return selectedInOrder(selected, tilesInView(tiles, filter, marks));
}

/**
 * The ticked tiles in the order they were **ticked** (#1220) — not the order of the card.
 *
 * Identifying a run as the stamps of a checklist hands the first ticked tile the checklist's first
 * stamp, the second the second, so the collector who clicks the pieces in the set's order gets the right
 * assignment even when the set lies scattered across the card. The order needs no state of its own:
 * a `Set` iterates in insertion order, `toggleTile` appends a tick and drops an untick, and
 * `pruneSelection` keeps what survives in the order it was ticked — so the selection already *is*
 * the sequence. A batch box ticks what it adds in card order, which is the order a whole card of a
 * set laid out in catalogue order wants.
 *
 * `tiles` is whichever set the caller is about (`selectedInView`'s answer, for the run); anything
 * in it that is not ticked is left out.
 */
export function inTickOrder<T extends SelectableTile>(
  selected: ReadonlySet<string>,
  tiles: readonly T[]
): T[] {
  const byId = new Map(tiles.map((t) => [t.id, t]));
  const out: T[] = [];
  for (const id of selected) {
    const tile = byId.get(id);
    if (tile && isSelectableTile(tile)) out.push(tile);
  }
  return out;
}
