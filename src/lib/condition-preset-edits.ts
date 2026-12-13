import type { PresetTiersInput } from "./condition-preset-rules";

// The moves of the condition priorities editor (#3125) — pure, so the screen only draws them.
//
// The editor holds what `PresetTiersInput` hands in: the tiers from the top, and the *good enough*
// line as **how many tiers stand above it**. While editing the line is always a number — *after the
// last tier* is simply the count of tiers — and {@link tiersForSaving} turns that back into the
// stored default (null), so a preset whose line was never moved keeps following its last tier.

/** The ranking as the editor holds it: no empty tier, and the line a count of tiers above it. */
export interface PresetDraft {
  tiers: string[][];
  /** How many tiers, from the top, are good enough — from 1 (0 only while there are no tiers). */
  line: number;
}

/** The draft of a stored ranking; a new preset is `{ tiers: [], goodEnoughTiers: null }`. */
export function presetDraft(input: PresetTiersInput): PresetDraft {
  const tiers = input.tiers.map((tier) => [...tier]).filter((tier) => tier.length > 0);
  const line = input.goodEnoughTiers === null ? tiers.length : input.goodEnoughTiers;
  return { tiers, line: clampLine(line, tiers.length) };
}

/** What *Save* hands in: the line after the last tier is the default, stored as null. */
export function tiersForSaving(draft: PresetDraft): { tiers: string[][]; goodEnoughTiers: number | null } {
  return {
    tiers: draft.tiers,
    goodEnoughTiers: draft.line >= draft.tiers.length ? null : draft.line,
  };
}

/** The line sits after at least the first tier and at most after the last. */
function clampLine(line: number, tierCount: number): number {
  if (tierCount === 0) return 0;
  return Math.min(Math.max(line, 1), tierCount);
}

/**
 * The draft without a condition — and without its tier, when that leaves it empty. A tier that goes
 * from above the line takes the line up with it, so the tiers below stay below.
 */
function lift(draft: PresetDraft, conditionId: string): PresetDraft & { liftedFrom: number | null } {
  const from = draft.tiers.findIndex((tier) => tier.includes(conditionId));
  if (from < 0) return { ...draft, tiers: draft.tiers.map((t) => [...t]), liftedFrom: null };
  const wasAtEnd = draft.line >= draft.tiers.length;
  const tiers = draft.tiers.map((tier) => tier.filter((id) => id !== conditionId));
  let line = draft.line;
  let liftedFrom: number | null = null;
  if (tiers[from].length === 0) {
    tiers.splice(from, 1);
    liftedFrom = from;
    if (from < line) line -= 1;
  }
  // A line that stood after the last tier keeps standing there: it is the default, not a place.
  if (wasAtEnd) line = tiers.length;
  return { tiers, line, liftedFrom };
}

/** Leave a condition out of the preset. */
export function removeCondition(draft: PresetDraft, conditionId: string): PresetDraft {
  const { tiers, line } = lift(draft, conditionId);
  return { tiers, line: clampLine(line, tiers.length) };
}

/**
 * Put a condition into an existing tier — from another tier, or from the conditions left out — as
 * one of equal standing with what is there. `tierIndex` counts the tiers as they are drawn now.
 */
export function moveToTier(draft: PresetDraft, conditionId: string, tierIndex: number): PresetDraft {
  const target = draft.tiers[tierIndex];
  if (!target) return draft;
  if (target.includes(conditionId)) return draft;
  const { tiers, line, liftedFrom } = lift(draft, conditionId);
  const at = liftedFrom !== null && liftedFrom < tierIndex ? tierIndex - 1 : tierIndex;
  tiers[at] = [...tiers[at], conditionId];
  return { tiers, line: clampLine(line, tiers.length) };
}

/**
 * Give a condition a tier of its own in the gap before tier `gapIndex` (the count of tiers is the
 * gap after the last). In the gap the line stands in, `aboveLine` says which side of the line the
 * new tier lands on; elsewhere the gap's own place says it.
 */
export function moveToNewTier(
  draft: PresetDraft,
  conditionId: string,
  gapIndex: number,
  aboveLine: boolean
): PresetDraft {
  const wasAtEnd = draft.line >= draft.tiers.length;
  const goodEnough = gapIndex < draft.line || (gapIndex === draft.line && aboveLine);
  const { tiers, line: liftedLine, liftedFrom } = lift(draft, conditionId);
  const gap = liftedFrom !== null && liftedFrom < gapIndex ? gapIndex - 1 : gapIndex;
  tiers.splice(Math.min(Math.max(gap, 0), tiers.length), 0, [conditionId]);
  // A new tier above the line moves the line down with it. The default line (after the last tier)
  // stays the default only while the new tier is good enough too.
  let line = goodEnough ? liftedLine + 1 : liftedLine;
  if (wasAtEnd && goodEnough) line = tiers.length;
  return { tiers, line: clampLine(line, tiers.length) };
}

/** Move a whole tier one place up or down; the line stays where it is counted from the top. */
export function moveTier(draft: PresetDraft, tierIndex: number, by: -1 | 1): PresetDraft {
  const to = tierIndex + by;
  if (!draft.tiers[tierIndex] || !draft.tiers[to]) return draft;
  const tiers = draft.tiers.map((t) => [...t]);
  [tiers[tierIndex], tiers[to]] = [tiers[to], tiers[tierIndex]];
  return { tiers, line: draft.line };
}

/** Merge a tier into the one above it: their conditions become of equal standing. */
export function mergeTierUp(draft: PresetDraft, tierIndex: number): PresetDraft {
  if (tierIndex <= 0 || !draft.tiers[tierIndex]) return draft;
  const wasAtEnd = draft.line >= draft.tiers.length;
  const tiers = draft.tiers.map((t) => [...t]);
  tiers[tierIndex - 1] = [...tiers[tierIndex - 1], ...tiers[tierIndex]];
  tiers.splice(tierIndex, 1);
  const line = wasAtEnd ? tiers.length : tierIndex < draft.line ? draft.line - 1 : draft.line;
  return { tiers, line: clampLine(line, tiers.length) };
}

/** Put the line after `tiersAbove` tiers. */
export function moveLine(draft: PresetDraft, tiersAbove: number): PresetDraft {
  return { tiers: draft.tiers, line: clampLine(tiersAbove, draft.tiers.length) };
}
