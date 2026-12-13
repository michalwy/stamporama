// Condition priority presets (#3124; ADR-0087 §2, §3) — the pure rules: what a tier is, where the
// *good enough* line sits, and how two conditions compare. No Prisma, no I/O; the one place these
// rules live, read by the storage (`condition-presets.ts`), by a goal's judging
// (`collecting-goal-judging-rules.ts`) and by every screen that names a tier.
//
// A preset is the collector's **own** ranking, and the only one there is. Nothing here reads
// `StampCondition.sortOrder`, which is display order (ADR-0032 §2): `U` above `MNG` is one collector's
// preference and the reverse another's, so a tier is a fact about a condition *on one preset* and
// never about the condition.

/** One condition's place on a preset, as stored: equal `rank` is one tier, a lower rank a higher tier. */
export interface PresetEntry {
  conditionId: string;
  rank: number;
}

/** A preset as the rules read it. */
export interface PresetRanking {
  entries: readonly PresetEntry[];
  /** The rank of the last tier that is still good enough; null is the default — after the last
   *  tier, so every condition on the list is good enough. */
  goodEnoughRank: number | null;
}

/**
 * The preset's tiers, highest first, each holding its conditions in the order given.
 *
 * Tiers are the **distinct ranks in ascending order**, whatever the numbers are: a rank left without
 * conditions (its condition was deleted from the dictionary) simply is not a tier, so the rules need
 * no renumbering to stay right.
 */
export function presetTiers(preset: Pick<PresetRanking, "entries">): string[][] {
  const byRank = new Map<number, string[]>();
  for (const entry of preset.entries) {
    const tier = byRank.get(entry.rank);
    if (tier) tier.push(entry.conditionId);
    else byRank.set(entry.rank, [entry.conditionId]);
  }
  return [...byRank.entries()].sort((a, b) => a[0] - b[0]).map(([, tier]) => tier);
}

/** The stored rank of a condition, or null when the preset does not list it. */
function rankOf(preset: Pick<PresetRanking, "entries">, conditionId: string): number | null {
  for (const entry of preset.entries) if (entry.conditionId === conditionId) return entry.rank;
  return null;
}

/**
 * The tier a condition is in — 0 is the highest — or null when the preset does not list it. A
 * condition off the list has **no** tier: it is not the lowest one, it is not comparable.
 */
export function conditionTier(
  preset: Pick<PresetRanking, "entries">,
  conditionId: string
): number | null {
  const rank = rankOf(preset, conditionId);
  if (rank === null) return null;
  const higher = new Set<number>();
  for (const entry of preset.entries) if (entry.rank < rank) higher.add(entry.rank);
  return higher.size;
}

/** How many tiers, from the top, are on or above the *good enough* line. */
export function goodEnoughTierCount(preset: PresetRanking): number {
  const ranks = new Set(preset.entries.map((e) => e.rank));
  if (preset.goodEnoughRank === null) return ranks.size;
  let count = 0;
  for (const rank of ranks) if (rank <= preset.goodEnoughRank) count += 1;
  return count;
}

/**
 * Whether a condition is on or above the *good enough* line — *held, not looking* — or below it —
 * *held, looking for better*. Null when the preset does not list the condition: the line says
 * nothing about it.
 */
export function isGoodEnough(preset: PresetRanking, conditionId: string): boolean | null {
  const rank = rankOf(preset, conditionId);
  if (rank === null) return null;
  return preset.goodEnoughRank === null || rank <= preset.goodEnoughRank;
}

/** How a condition stands against another on one preset. */
export type ConditionComparison = "higher" | "same" | "lower" | "not_comparable";

/**
 * How condition `a` stands against condition `b`: in a higher tier, the same tier, a lower tier —
 * or **not comparable** when either is not on the list. Two conditions of one tier are of equal
 * standing, and a condition is of its own tier.
 */
export function compareConditions(
  preset: Pick<PresetRanking, "entries">,
  a: string,
  b: string
): ConditionComparison {
  const rankA = rankOf(preset, a);
  const rankB = rankOf(preset, b);
  if (rankA === null || rankB === null) return "not_comparable";
  if (rankA === rankB) return "same";
  return rankA < rankB ? "higher" : "lower";
}

/** The conditions in a higher tier than `conditionId`, highest tier first — *better would be: MNH,
 *  MH*. Empty for the top tier and for a condition the preset does not list. */
export function higherConditions(
  preset: Pick<PresetRanking, "entries">,
  conditionId: string
): string[] {
  const rank = rankOf(preset, conditionId);
  if (rank === null) return [];
  return presetTiers({ entries: preset.entries.filter((e) => e.rank < rank) }).flat();
}

/** The conditions of the dictionary the preset leaves out, in the dictionary's order — what its
 *  editor shows beside the tiers. */
export function unlistedConditions(
  preset: Pick<PresetRanking, "entries">,
  dictionaryConditionIds: readonly string[]
): string[] {
  const listed = new Set(preset.entries.map((e) => e.conditionId));
  return dictionaryConditionIds.filter((id) => !listed.has(id));
}

// ── What an editor hands in ──────────────────────────────────────────────────

/** A preset's ranking as its editor states it: the tiers from the top, and the line. */
export interface PresetTiersInput {
  /** Highest tier first; a tier holds one condition or several of equal standing. */
  tiers: readonly (readonly string[])[];
  /** How many tiers, from the top, are good enough; null is after the last tier. */
  goodEnoughTiers: number | null;
}

/** Why a ranking handed in cannot be stored. */
export class PresetTiersError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PresetTiersError";
  }
}

/**
 * The ranking as it is stored, from what an editor handed in.
 *
 * - A tier left empty is dropped, and the ranks are written densely from 0.
 * - A condition named twice — in one tier or in two — is refused: a condition has one tier.
 * - The line sits after at least the first tier, and at most after the last; **after the last is
 *   stored as null**, the default, so there is one spelling of *every listed condition is good
 *   enough* and it keeps meaning that when a tier is added below.
 *
 * Whether each condition is the collection's and may be on a preset at all (a price-only condition
 * may not) is the storage's question, since it takes the dictionary to answer.
 */
export function normalizePresetTiers(input: PresetTiersInput): PresetRanking {
  const seen = new Set<string>();
  const entries: PresetEntry[] = [];
  // Where each tier handed in landed once the empty ones were dropped, so the line follows it.
  const rankOfInputTier: (number | null)[] = [];
  let rank = 0;
  for (const tier of input.tiers) {
    if (tier.length === 0) {
      rankOfInputTier.push(null);
      continue;
    }
    for (const conditionId of tier) {
      if (seen.has(conditionId)) {
        throw new PresetTiersError("A condition can be in one tier only.");
      }
      seen.add(conditionId);
      entries.push({ conditionId, rank });
    }
    rankOfInputTier.push(rank);
    rank += 1;
  }
  const tierCount = rank;

  let goodEnoughRank: number | null = null;
  if (input.goodEnoughTiers !== null) {
    const n = input.goodEnoughTiers;
    if (!Number.isInteger(n) || n < 1 || n > input.tiers.length) {
      throw new PresetTiersError("The good enough line must sit after one of the tiers.");
    }
    // The last tier at or above the line that still holds something.
    let last: number | null = null;
    for (let i = 0; i < n; i++) if (rankOfInputTier[i] !== null) last = rankOfInputTier[i];
    if (last === null) {
      throw new PresetTiersError("The good enough line must sit after one of the tiers.");
    }
    goodEnoughRank = last === tierCount - 1 ? null : last;
  }
  return { entries, goodEnoughRank };
}

/** A stored ranking as its editor reads it back — {@link normalizePresetTiers}'s inverse. */
export function presetTiersInput(preset: PresetRanking): {
  tiers: string[][];
  goodEnoughTiers: number | null;
} {
  const tiers = presetTiers(preset);
  const count = goodEnoughTierCount(preset);
  return {
    tiers,
    goodEnoughTiers: preset.goodEnoughRank === null || count >= tiers.length ? null : count,
  };
}
