/**
 * A checklist run placed by the AI's reads (#3411; ADR-0089) — the pure half.
 *
 * The AI reads every tile after the cut (#3181) and its first row is usually right; a checklist run
 * (`issue-run.ts`, #1225) starts each tile on that row when the run can assign the stamp, and says
 * what the AI said beside each pair. Nothing is asked of the AI here: the reads already sit on the
 * tiles. Kept apart from `issue-run.ts` because that file is the catalogue's and the reads are the
 * AI module's (platform.md, *Module boundaries*); `assignInTurn` takes the placements as plain ids.
 */

import type { RunAssignment, RunChecklist } from "../issue-run";
import { candidateLabel, type TileCandidate } from "../tile-candidates";
import { AI_LIKELIHOOD_TEXT, type AiLikelihood } from "./tile-ai";

/**
 * One row of a tile's AI shortlist (#3181) as the run reads it. The tile's read already sits on the
 * card; the run only places tiles by it and says what it said, so nothing new is asked of the AI.
 */
export interface RunTileAiPick {
  stampId: string;
  /** The issue the stamp is reported under (the first membership, as `TileCandidate` has it) — what
   * says whether this run can assign the stamp before the issues' stamps are read. */
  issueId: string | null;
  likelihood: AiLikelihood;
  reason: string | null;
  /** The stamp in one line — its raw numbers, then its name — for a stamp the run does not list. */
  label: string;
}

/** A tile's AI rows, in the AI's own order — what a piece carries into the run. Empty for a tile with
 * no read, or one whose read found nothing. The collector's own rows are not the AI's word. */
export function runTileAiPicks(candidates: readonly TileCandidate[]): RunTileAiPick[] {
  return candidates
    .flatMap((c) => (c.ai ? [{ c, ai: c.ai }] : []))
    .sort((a, b) => a.ai.rank - b.ai.rank)
    .map(({ c, ai }) => ({
      stampId: c.stampId,
      issueId: c.issueId,
      likelihood: ai.likelihood,
      reason: ai.reason,
      label: candidateLabel(c),
    }));
}

/** Whether the run can give a tile this stamp: one of the checklist's, or of the issues it covers —
 * exactly what the stamp list on the right offers. */
export function runCanAssign(
  checklist: Pick<RunChecklist, "stampIds" | "issues">,
  pick: Pick<RunTileAiPick, "stampId" | "issueId">
): boolean {
  return (
    checklist.stampIds.includes(pick.stampId) ||
    (pick.issueId != null && checklist.issues.some((i) => i.id === pick.issueId))
  );
}

/**
 * Where the AI's reads place the run's tiles (#3411): each tile on the **first** row of its read,
 * when that stamp is one the run can assign. A tile whose first row is elsewhere — another issue —
 * or that has no read is left out, and starts without a stamp: the run never reaches down the list
 * for a lesser row to fill a gap, since the first row is the one the read stands behind.
 */
export function aiPlacements(
  tiles: readonly { tileId: string; ai?: readonly RunTileAiPick[] | null }[],
  canAssign: (pick: RunTileAiPick) => boolean
): Map<string, string> {
  const placed = new Map<string, string>();
  for (const t of tiles) {
    const first = t.ai?.[0];
    if (first && canAssign(first)) placed.set(t.tileId, first.stampId);
  }
  return placed;
}

/**
 * The placements a checklist run **starts** on (#3433): the AI's (`aiPlacements`) only for a run
 * opened from an AI action — *Identify as the set…* on the AI sets band (#3412, #3418) or in the
 * ticked tiles' window (#3420), *Its stamps, as the AI read them* in the checklist picker (#3413).
 * A checklist the collector picked by hand starts as it did before #3411 (the owner, 2026-12-20):
 * none, so `runStart` falls to the #1526 count rule and the rows keep the tick order.
 */
export function runStartPlacements(
  tiles: readonly { tileId: string; ai?: readonly RunTileAiPick[] | null }[],
  canAssign: (pick: RunTileAiPick) => boolean,
  openedFromAi: boolean
): Map<string, string> {
  return openedFromAi ? aiPlacements(tiles, canAssign) : new Map();
}

/** What the AI said of this stamp on this tile, or null when the stamp is not on its read. */
export function aiPickFor(
  picks: readonly RunTileAiPick[] | null | undefined,
  stampId: string | null
): RunTileAiPick | null {
  if (!picks || !stampId) return null;
  return picks.find((p) => p.stampId === stampId) ?? null;
}

/** A tile placed by the AI on a row it was less than sure of (#3411): flagged *check*, the way a
 * tile on an umbrella is (#1247) — a signal, never a block. */
export function aiToCheck(
  assignment: RunAssignment,
  picks: readonly RunTileAiPick[] | null | undefined
): boolean {
  if (!assignment.placed) return false;
  const pick = aiPickFor(picks, assignment.stampId);
  return pick != null && pick.likelihood !== "most_likely";
}

/** The note above a run placed by the AI (#3411): how many tiles stand where its reads put them, how
 * many of those it was sure of, how many to check, and how many still have no stamp. */
export interface AiPlacedCounts {
  placed: number;
  mostLikely: number;
  toCheck: number;
  withoutStamp: number;
}

export function aiPlacedCounts(
  assignments: readonly RunAssignment[],
  picksOf: (tileId: string) => readonly RunTileAiPick[] | null | undefined
): AiPlacedCounts {
  const counts: AiPlacedCounts = { placed: 0, mostLikely: 0, toCheck: 0, withoutStamp: 0 };
  for (const a of assignments) {
    if (!a.stampId) counts.withoutStamp++;
    if (!a.placed) continue;
    counts.placed++;
    if (aiToCheck(a, picksOf(a.tileId))) counts.toCheck++;
    else counts.mostLikely++;
  }
  return counts;
}

/** The likelihood as a run row says it: *most likely*, *possible — check*. */
export function aiPickText(pick: Pick<RunTileAiPick, "likelihood">, check: boolean): string {
  const word = AI_LIKELIHOOD_TEXT[pick.likelihood];
  return check ? `${word} — check` : word;
}

/**
 * The order of a run placed by the AI (#3417): its rows follow the **catalogue**, not the card. A
 * set often sits on a card out of order — backwards, or wrapped over two strips — and the values are
 * typed down the rows against a price list in catalogue order, so the rows take the order of the
 * stamps they were placed on: tiles on a stamp of the checklist's `sequence` in that sequence's
 * order, then tiles on a stamp of a covered issue outside it, then tiles left without a stamp. Ties
 * — two tiles on one stamp, and everything in the last two groups — keep the order they were ticked
 * in. Decided once, when the run starts placed; a run ticked by hand keeps its tick order (#1220).
 */
export function aiRunOrder(
  tileIds: readonly string[],
  placed: ReadonlyMap<string, string>,
  sequence: readonly string[]
): string[] {
  const at = new Map<string, number>();
  sequence.forEach((stampId, i) => {
    if (!at.has(stampId)) at.set(stampId, i);
  });
  const rank = (tileId: string): number => {
    const stampId = placed.get(tileId);
    if (!stampId) return sequence.length + 1;
    return at.get(stampId) ?? sequence.length;
  };
  return tileIds
    .map((tileId, i) => ({ tileId, i, rank: rank(tileId) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((t) => t.tileId);
}

/** `items` in the order `tileIds` gives them; anything not named keeps its place after them. */
export function inRunOrder<T extends { tileId: string }>(
  items: readonly T[],
  tileIds: readonly string[] | null
): T[] {
  if (!tileIds) return [...items];
  const at = new Map(tileIds.map((id, i) => [id, i]));
  return items
    .map((item, i) => ({ item, i, at: at.get(item.tileId) ?? tileIds.length + i }))
    .sort((a, b) => a.at - b.at)
    .map((x) => x.item);
}
