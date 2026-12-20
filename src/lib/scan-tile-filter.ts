/**
 * *Which tiles the card-scans strip is narrowed to* (#567, #597, #853) — the pure half of the
 * header's filter chips.
 *
 * Every chip answers **one** question — *which tiles do I want to see* — so this is a single value
 * and never a set of independent toggles: pressing one releases the other, and no combination can
 * narrow a strip to nothing. `all` is the resting state and what a chip retires to when it stops
 * counting anything.
 *
 * The fourth value, `discarded` (#853), is the odd one and the reason this left `scans-card.tsx`:
 * the other three narrow to work that is **outstanding**, and every rule the strip has for hiding
 * things — a finished batch is set aside, a finished batch is folded shut — was written knowing
 * that. A discard is the opposite: it is the *end* a tile reached, so it lives almost entirely in
 * batches the screen has decided are done with, and a filter that respected those rules would show
 * the collector an empty screen. `reachesFinishedBatches` is that exception, stated once here
 * rather than repeated as an `=== "discarded"` at each of the three places that has to lift.
 *
 * **What the `discarded` filter is for** is a worklist for the physical cards, not a review screen:
 * having identified a card, the collector goes back to the stockbook on the desk and pulls out the
 * pieces he rejected here. Every tile it shows is one card to pull, read with a stamp in the other
 * hand — which is what decides that the tiles keep their sheet order and that their pictures stop
 * receding while it is on (`scans-card.tsx` draws both).
 *
 * The fifth, `unreviewed` (#2164), narrows to **cards** rather than to tile states: the cards cut
 * from their detected boxes with no editor and not looked at since. Every tile of such a card
 * matches, read off the tile's own `cutUnreviewed` (the batch's answer), so the strip's selection,
 * its batch boxes and an arrival all keep asking one question of one tile.
 */

/** The state a tile is in, as the strip reads one — `scan_tile.state`. */
export interface FilterableTile {
  state: string;
  /** Whether the card the tile is on carries *Cut not reviewed* (#2164). Absent reads as no. */
  cutUnreviewed?: boolean;
  /** The tile's mark (#1550), read by the Marks filter (#3004) for its condition alone. Absent reads
   * as unmarked. */
  mark?: { conditionId?: string | null } | null;
  /** Whether the tile's mark carries a red frame (#3426) — what the Marks filter's *Mistakes* reads.
   * Worked out on the client (`tile-mark-check.ts`); absent reads as no. */
  markMistake?: boolean;
}

export type TileFilter = "all" | "waiting" | "parked" | "discarded" | "unreviewed";

export const TILE_FILTERS: readonly TileFilter[] = [
  "all",
  "waiting",
  "parked",
  "discarded",
  "unreviewed",
];

/** How many tiles each chip is counting. A chip with nothing to count is not drawn, and the filter
 * it would apply retires — see `effectiveTileFilter`. */
export interface TileFilterCounts {
  unidentified: number;
  parked: number;
  discarded: number;
  /** Cards, not tiles: the cuts not reviewed (#2164). Absent reads as none. */
  unreviewed?: number;
}

/** The address-bar name for this narrowing (#844): a filter that reaches the screen reaches the
 * URL. `all` is absence — a resting strip leaves no parameter behind. */
export const TILE_FILTER_PARAM = "tiles";

/** Read a stored chip or a URL parameter back, falling to the unnarrowed strip for anything
 * unrecognised — a filter only ever narrows, so an unknown one is a wider answer and never the
 * wrong tiles. */
export function parseTileFilter(raw: string | null | undefined): TileFilter {
  return TILE_FILTERS.find((f) => f === raw) ?? "all";
}

export function matchesTileFilter(
  tile: FilterableTile,
  filter: TileFilter,
  marks: MarksFilter = "all"
): boolean {
  return matchesMarksFilter(tile, marks) && matchesChip(tile, filter);
}

function matchesChip(tile: FilterableTile, filter: TileFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "waiting":
      return tile.state === "unidentified";
    case "parked":
      return tile.state === "parked";
    case "discarded":
      // The one state that means *I took this out during identification* (#567). `consumed` became
      // a copy and `parked` is still to be answered, so nothing else can end up under this chip and
      // the chip can be named after exactly what it shows.
      return tile.state === "discarded";
    case "unreviewed":
      return tile.cutUnreviewed === true;
  }
}

/**
 * The tiles a narrowed strip is actually showing.
 *
 * **A control over "everything here" means everything the filter is showing, not everything the
 * data holds** (#863) — so any control that acts on a whole batch reads its tiles through this,
 * and never off `batch.tiles`. A box that reports *partial* while every square beneath it is
 * ticked, or that ticks pieces the chip is hiding, is describing rows the collector is not looking
 * at; #853 met the same mismatch one step further along, where a filter that ignored what the
 * screen showed answered a press with a blank strip.
 *
 * It is deliberately **not** the whole of the `batch.tiles` / `shown` distinction: a batch's own
 * summary line counts every tile on purpose, since what a card held must not change because a chip
 * is pressed, and so does anything shaping a write over the card itself — the cut being redrawn,
 * the pieces a back scan is paired against. The question this answers is only *what is on screen*.
 */
export function tilesInView<T extends FilterableTile>(
  tiles: readonly T[],
  filter: TileFilter,
  marks: MarksFilter = "all"
): T[] {
  return tiles.filter((t) => matchesTileFilter(t, filter, marks));
}

/**
 * The narrowing actually in force.
 *
 * **A chip retires with what it counts.** The chip is its own only control, so working the last
 * waiting tile through — or putting the last discard back — would otherwise leave the strip
 * narrowed to nothing with nothing on screen to press to get out of it. Derived rather than reset,
 * so the choice is still there when the count comes back.
 */
export function effectiveTileFilter(choice: TileFilter, counts: TileFilterCounts): TileFilter {
  if (choice === "waiting" && counts.unidentified === 0) return "all";
  if (choice === "parked" && counts.parked === 0) return "all";
  if (choice === "discarded" && counts.discarded === 0) return "all";
  if (choice === "unreviewed" && (counts.unreviewed ?? 0) === 0) return "all";
  return choice;
}

/** Whether the strip is narrowed at all. */
export function isNarrowed(filter: TileFilter): boolean {
  return filter !== "all";
}

/**
 * Whether this narrowing reaches into batches the screen has finished with (#853).
 *
 * The three ways a worked-through batch is kept out of the way — set aside behind *N
 * worked-through batches*, and folded shut by `useBatchExpansion` — all rest on the same
 * assumption: what you are looking for is what is left to do, and a finished card has none of it.
 * That holds for `waiting` and `parked`, whose every matching batch is by definition unfinished.
 * It is false for `discarded`, whose tiles are mostly on cards that were finished weeks ago — so
 * under it the set-aside pile opens and the matching batches are drawn open, or the filter would
 * answer a press with a blank screen.
 */
export function reachesFinishedBatches(filter: TileFilter): boolean {
  return filter === "discarded";
}

/**
 * Whether this narrowing brings the set-aside batches back (#853, #2164) — the worked-through cards
 * behind *N worked-through batches*, whose toggle is not drawn while a chip is pressed.
 *
 * `discarded` for the reason above. `unreviewed` because a card is worked through by identifying
 * it, not by looking at its cut: a card identified to the last tile can still carry *Cut not
 * reviewed*, and hiding it would answer the chip with a blank strip. Unlike `discarded` it changes
 * nothing else — the batches it shows fold as usual and their tiles draw their states.
 */
export function showsSetAsideBatches(filter: TileFilter): boolean {
  return reachesFinishedBatches(filter) || filter === "unreviewed";
}

// ── The Marks filter (#3004) ─────────────────────────────────────────────────────────────────────

/**
 * *Show only the tiles still to be marked, or only the marked ones* (#3004) — the section header's
 * second narrowing, beside the chips and **ANDed** with them rather than one more chip: *3 cuts not
 * reviewed* and *Unmarked* are two questions asked at once, which a single-valued chip cannot hold.
 *
 * **Marked means a condition is marked.** The condition is what a card is marked for and what
 * *Mark all unmarked* fills first; a certificate, a fault or a tag alone does not make a tile
 * marked. And only a tile a mark can still seed (#1550) — waiting or parked — is either: a copy or a
 * discard hides under both, since neither can be marked any more and the filter is a worklist for
 * marking.
 *
 * **Mistakes** (#3426) narrows to the marked tiles whose mark carries a red frame: the AI saw
 * something the marked condition rules out, and a second model agreed. Amber cases are not under it;
 * they are in the *Likely mark mistakes* list.
 */
export type MarksFilter = "all" | "unmarked" | "marked" | "mistakes";

export const MARKS_FILTERS: readonly MarksFilter[] = ["all", "unmarked", "marked", "mistakes"];

/** A stored choice read back; anything unrecognised is the unnarrowed strip. */
export function parseMarksFilter(raw: unknown): MarksFilter {
  return MARKS_FILTERS.find((f) => f === raw) ?? "all";
}

/** Whether a mark can still be given to this tile — the two outstanding states. */
function markable(tile: FilterableTile): boolean {
  return tile.state === "unidentified" || tile.state === "parked";
}

export function isMarkedTile(tile: FilterableTile): boolean {
  return Boolean(tile.mark?.conditionId);
}

export function matchesMarksFilter(tile: FilterableTile, marks: MarksFilter): boolean {
  switch (marks) {
    case "all":
      return true;
    case "unmarked":
      return markable(tile) && !isMarkedTile(tile);
    case "marked":
      return markable(tile) && isMarkedTile(tile);
    case "mistakes":
      return markable(tile) && isMarkedTile(tile) && tile.markMistake === true;
  }
}

/** How many tiles each side of the Marks filter would show, under the chip in force. */
export function marksFilterCounts(
  tiles: readonly FilterableTile[],
  filter: TileFilter
): { unmarked: number; marked: number; mistakes: number } {
  let unmarked = 0;
  let marked = 0;
  let mistakes = 0;
  for (const t of tiles) {
    if (!matchesTileFilter(t, filter)) continue;
    if (matchesMarksFilter(t, "unmarked")) unmarked += 1;
    else if (matchesMarksFilter(t, "marked")) marked += 1;
    if (matchesMarksFilter(t, "mistakes")) mistakes += 1;
  }
  return { unmarked, marked, mistakes };
}

/** The Marks narrowing in force: **it retires with what it counts**, as a chip does, so marking the
 * last unmarked tile does not leave the strip narrowed to nothing. Derived, not reset, so the choice
 * is still there when the count comes back. */
export function effectiveMarksFilter(
  choice: MarksFilter,
  counts: { unmarked: number; marked: number; mistakes?: number }
): MarksFilter {
  if (choice === "unmarked" && counts.unmarked === 0) return "all";
  if (choice === "marked" && counts.marked === 0) return "all";
  if (choice === "mistakes" && (counts.mistakes ?? 0) === 0) return "all";
  return choice;
}
