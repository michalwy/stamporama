/**
 * *Does the condition marked on a tile contradict what the AI saw on it?* (#3426) — the pure half of
 * the red frame, the chips, the *Mistakes* filter and the *Likely mark mistakes* list.
 *
 * The server hands each waiting or parked tile its stored reads, already cut down to the pictures
 * the tile has now (`ScanTileData.conditionCheck`), and the collection's two display switches
 * (`ScansData.conditionCheck`). The conditions' expectations are the client's own query. Comparing
 * the three here, in code, is what lets a changed mark — or a changed expectation — show its answer
 * at once and at no cost: no model is asked anything on this path (ADR-0089 §17).
 */
import {
  fittingConditions,
  flagSentence,
  flagsOfCurrentReads,
  saysAnything,
  visibleFlags,
  type ConditionExpectations,
  type ConditionFlag,
  type TileConditionReads,
} from "./condition-traits";

/** A tile's stored check, as the card screen is given it. */
export interface TileConditionCheck {
  /** Reads of the pictures the tile has now; a read of an older cut is already null. */
  reads: TileConditionReads;
  /** The traits the collector said *Mark is right* for; never raised again on this tile. */
  dismissed: string[];
  /** A read is queued or running for this tile. */
  reading: boolean;
  /** Whether the tile has a back picture at all, so the list can say the gum was not checked. */
  backScanned: boolean;
  /** The collection's display switches, carried with each tile so a dialog handed one piece can
   * check it the way the strip does. */
  settings: MarkCheckSettings;
}

/** The collection's display switches; null on `ScansData` when the check is off. */
export interface MarkCheckSettings {
  askSecond: boolean;
  showWeaker: boolean;
}

/** A condition as the check needs it: what it is called and what it says about the piece. */
export interface CheckableCondition {
  id: string;
  abbreviation: string;
  name: string;
  expectations: ConditionExpectations;
}

/** What the check says about one tile. */
export interface TileMarkCheck {
  /** The condition marked on the tile. */
  condition: CheckableCondition;
  /** The flags the screen draws (red, and amber when the weaker cases are shown). */
  flags: ConditionFlag[];
  /** The strongest of them: what colour the frame is. */
  level: "red" | "amber";
  /** The conditions that fit what was seen — what *Change to* offers. */
  fits: CheckableCondition[];
  /** An overprint the AI told apart from a postmark, if it saw one. */
  overprint: string | null;
  backScanned: boolean;
}

/** A tile as the check reads it, and the two fields it fills in. */
export interface MarkCheckedTile {
  state: string;
  mark?: { conditionId?: string | null } | null;
  conditionCheck?: TileConditionCheck | null;
  markCheck?: TileMarkCheck | null;
  markMistake?: boolean;
  overprintNote?: string | null;
}

/** The tile states a mark is still worth checking on: the two that a mark can seed. */
function checkable(state: string): boolean {
  return state === "unidentified" || state === "parked";
}

/**
 * The check for one tile, or null when there is nothing to show: the check is off, the tile is not
 * waiting or parked, has no condition marked, the condition says nothing, nothing was read yet, or
 * nothing read contradicts the mark.
 */
export function tileMarkCheck(
  tile: { state: string; mark?: { conditionId?: string | null } | null; conditionCheck?: TileConditionCheck | null },
  conditions: ReadonlyMap<string, CheckableCondition>,
  settings: MarkCheckSettings | null
): TileMarkCheck | null {
  if (!settings || !checkable(tile.state) || !tile.conditionCheck) return null;
  const conditionId = tile.mark?.conditionId;
  const condition = conditionId ? conditions.get(conditionId) : undefined;
  if (!condition || !saysAnything(condition.expectations)) return null;
  const { reads, dismissed, backScanned } = tile.conditionCheck;
  const flags = visibleFlags(
    flagsOfCurrentReads({ expectations: condition.expectations, reads, dismissed, askSecond: settings.askSecond }),
    settings.showWeaker
  );
  if (flags.length === 0) return null;
  return {
    condition,
    flags,
    level: flags.some((f) => f.level === "red") ? "red" : "amber",
    fits: fittingConditions([...conditions.values()], reads, condition.id),
    overprint: overprintOf(reads),
    backScanned,
  };
}

/** The overprint a tile's front read names, if any. */
export function overprintOf(reads: TileConditionReads | null | undefined): string | null {
  return reads?.frontSecond?.overprint ?? reads?.front?.overprint ?? null;
}

/**
 * The overprint to name under a tile, or null (#3791): only where the marked condition expects **no
 * postmark**, since only there can an overprint be mistaken for one. That is read off what the
 * condition says, never its name — conditions are the collector's own vocabulary — so an unmarked
 * tile, or a condition that says nothing about a postmark, has no note.
 */
export function tileOverprintNote(
  tile: Pick<MarkCheckedTile, "state" | "mark" | "conditionCheck">,
  conditions: ReadonlyMap<string, CheckableCondition>
): string | null {
  const conditionId = tile.mark?.conditionId;
  if (!conditionId || !checkable(tile.state)) return null;
  if (conditions.get(conditionId)?.expectations.postmark !== "none") return null;
  return overprintOf(tile.conditionCheck?.reads);
}

/** How many tiles carry a red frame, and how many an amber one. */
export function markCheckCounts(tiles: readonly { markCheck?: TileMarkCheck | null }[]): {
  mistakes: number;
  toCheck: number;
} {
  let mistakes = 0;
  let toCheck = 0;
  for (const t of tiles) {
    if (t.markCheck?.level === "red") mistakes += 1;
    else if (t.markCheck?.level === "amber") toCheck += 1;
  }
  return { mistakes, toCheck };
}

/**
 * Every tile of every batch with its check attached (`markCheck`), the one bit the *Mistakes* filter
 * reads (`markMistake`: a red frame) and the overprint to name under it (`overprintNote`). Batches and tiles nothing changed for are returned as
 * they were, so a screen memoising on them does not redraw for nothing.
 */
export function withMarkChecks<B extends { tiles: readonly MarkCheckedTile[] }>(
  batches: readonly B[],
  conditions: ReadonlyMap<string, CheckableCondition>,
  settings: MarkCheckSettings | null
): B[] {
  return batches.map((batch) => {
    let changed = false;
    const tiles = batch.tiles.map((tile) => {
      const markCheck = tileMarkCheck(tile, conditions, settings);
      const overprintNote = settings ? tileOverprintNote(tile, conditions) : null;
      if (!markCheck && !overprintNote) return tile;
      changed = true;
      return { ...tile, markCheck, markMistake: markCheck?.level === "red", overprintNote };
    });
    return changed ? ({ ...batch, tiles } as B) : batch;
  });
}

/** The flags in words: the first line names the mark and what was seen against it, the notes say
 *  how sure the check is and what it could not look at. Shared by the tile's hint and the list. */
export function markCheckText(check: TileMarkCheck): { sentences: string[]; notes: string[] } {
  const sentences = check.flags.map((f) => flagSentence(check.condition.abbreviation, f));
  const notes: string[] = [];
  if (check.flags.some((f) => f.confirmed)) notes.push("A second read agreed.");
  if (check.level === "amber") notes.push("A weaker case: worth a look, not certain.");
  if (check.overprint) notes.push(`Overprint seen (${check.overprint}), not taken for a postmark.`);
  if (!check.backScanned) notes.push("Back not scanned, so gum and hinge were not checked.");
  return { sentences, notes };
}

/** The tile chip's text: the marked abbreviation with a question mark, "✦ MNH?". */
export function markCheckChipText(check: TileMarkCheck): string {
  return `✦ ${check.condition.abbreviation}?`;
}

/**
 * The tiles *✦ Check marks* puts in line (#3427): waiting or parked, with a front picture, and with
 * no read of that front yet and none in line — a card cut before the check existed, or while it was
 * off. The server asks again whether each still needs a call, so a stale list costs nothing.
 */
export function tilesToCheck(
  tiles: readonly { id: string; state: string; frontPhotoId: string | null; conditionCheck?: TileConditionCheck | null }[]
): string[] {
  return tiles
    .filter(
      (t) =>
        checkable(t.state) &&
        t.frontPhotoId != null &&
        !t.conditionCheck?.reading &&
        t.conditionCheck?.reads.front == null
    )
    .map((t) => t.id);
}
