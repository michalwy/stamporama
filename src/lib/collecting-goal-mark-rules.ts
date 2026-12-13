import type { CertificateRequirement } from "./collecting-goal-certificate-rules";
import {
  judgeCopy,
  positionStatus,
  type CopyJudgement,
  type GoalCopy,
  type GoalStandard,
  type PositionStatus,
} from "./collecting-goal-judging-rules";
import { goodEnoughTierCount, higherConditions, presetTiers } from "./condition-preset-rules";

// What a goal says of one of its positions on a list row (#3128; ADR-0087 §10) — the pure rules of
// the **goal mark** and of the **Goal filter's** status choice. No Prisma, no I/O; nothing here is
// stored, so the mark, the board's figures and the filtered lists are one reading of the same
// copies (`positionStatus`) and cannot disagree.

// ── The Goal filter ──────────────────────────────────────────────────────────

/** The status a list is narrowed to under a goal: every position, or those reading one status. */
export type GoalFilterStatus = "any" | PositionStatus;

/** A list narrowed to a goal. */
export interface GoalFilter {
  goalId: string;
  status: GoalFilterStatus;
}

/** The URL parameters the lists carry the filter in — beside `areaId` and `year`, and like them
 *  not part of a saved filter preset (#2535). */
export const GOAL_PARAM = "goal";
export const GOAL_STATUS_PARAM = "goalStatus";

export const GOAL_FILTER_STATUSES: readonly GoalFilterStatus[] = [
  "any",
  "missing",
  "below_line",
  "without_certificate",
  "fine",
] as const;

export const GOAL_FILTER_STATUS_LABEL: Record<GoalFilterStatus, string> = {
  any: "Any status",
  missing: "Missing",
  below_line: "Below the line",
  without_certificate: "Without the required certificate",
  fine: "Fine",
};

export function asGoalFilterStatus(value: string | null | undefined): GoalFilterStatus {
  return GOAL_FILTER_STATUSES.find((s) => s === value) ?? "any";
}

/** The filter a request carries, or undefined for none. An unknown status reads *any*. */
export function readGoalFilter(
  goalId: string | null | undefined,
  status?: string | null
): GoalFilter | undefined {
  if (!goalId) return undefined;
  return { goalId, status: asGoalFilterStatus(status) };
}

/** Whether a position reading `status` is one the filter keeps. */
export function matchesGoalFilter(filter: GoalFilterStatus, status: PositionStatus): boolean {
  return filter === "any" || filter === status;
}

/** Writes the filter onto `params` — `goal=…` and, for a status, `goalStatus=…` — or clears both
 *  when there is none. The inverse of {@link readGoalFilter}. */
export function appendGoalFilterParams(params: URLSearchParams, filter: GoalFilter | undefined): void {
  params.delete(GOAL_PARAM);
  params.delete(GOAL_STATUS_PARAM);
  if (!filter) return;
  params.set(GOAL_PARAM, filter.goalId);
  if (filter.status !== "any") params.set(GOAL_STATUS_PARAM, filter.status);
}

/** The query string of a list narrowed to a goal: `goal=…` and, for a status, `goalStatus=…`. */
export function goalFilterQuery(filter: GoalFilter): string {
  const params = new URLSearchParams();
  appendGoalFilterParams(params, filter);
  return params.toString();
}

/**
 * The address of a list opened **on a goal** — from a figure of the board or from a goal mark. Area
 * and years are set to *all* outright: the lists remember the last area and year chosen, and a
 * figure counted over the whole goal has to open the whole goal.
 */
export function goalListHref(listPath: string, filter: GoalFilter): string {
  const params = new URLSearchParams({ areaId: "all", year: "all" });
  appendGoalFilterParams(params, filter);
  return `${listPath}?${params.toString()}`;
}

// ── The board ────────────────────────────────────────────────────────────────

/** A goal's four figures: how many of its positions read each status. */
export type GoalBoardCounts = Record<PositionStatus, number>;

/** The four figures over the statuses of a goal's positions. */
export function boardCounts(statuses: Iterable<PositionStatus>): GoalBoardCounts {
  const counts: GoalBoardCounts = { missing: 0, without_certificate: 0, below_line: 0, fine: 0 };
  for (const status of statuses) counts[status] += 1;
  return counts;
}

// ── The goal mark ────────────────────────────────────────────────────────────

/** A copy held for a position, as the mark names it. */
export interface MarkCopy extends GoalCopy {
  itemId: string;
  itemNo: number;
}

const STANDING_ORDER = { without_certificate: 1, below_line: 2, fine: 3 } as const;

/**
 * **The copy that serves a position**: of the copies that count, the one whose standing the
 * position reads — the highest standing first (*fine*, *below the line*, *without the required
 * certificate*), then the higher tier, then the first given (the oldest). One copy, whatever its
 * format: a position is a stamp, and a stamp held as a block is held.
 *
 * A copy marked *keep this one* reads *fine* and so serves ahead of any copy that is not; among
 * *fine* copies the tier still decides, and a kept copy whose condition the goal's list leaves out
 * has no tier and comes after those that have one.
 */
export function servingCopy<T extends GoalCopy>(
  standard: GoalStandard,
  copies: readonly T[]
): { copy: T; judgement: CopyJudgement } | null {
  let best: { copy: T; judgement: CopyJudgement } | null = null;
  for (const copy of copies) {
    const judgement = judgeCopy(standard, copy);
    if (!judgement.counts || judgement.standing === null) continue;
    if (best === null || before(judgement, best.judgement)) best = { copy, judgement };
  }
  return best;
}

function before(a: CopyJudgement, b: CopyJudgement): boolean {
  const sa = STANDING_ORDER[a.standing ?? "without_certificate"];
  const sb = STANDING_ORDER[b.standing ?? "without_certificate"];
  if (sa !== sb) return sa > sb;
  if (a.tier !== null && b.tier !== null) return a.tier < b.tier;
  return a.tier !== null && b.tier === null;
}

/** What the mark says of one position of one goal. */
export interface GoalMarkReading<T extends MarkCopy = MarkCopy> {
  /** *Missing*, *without the required certificate*, *below the line* or *fine*. */
  status: PositionStatus;
  /** The copy serving the goal at this position; null when the position is missing. */
  serving: T | null;
  /** The serving copy is marked *keep this one*. */
  kept: boolean;
  /** The condition held — the serving copy's. */
  conditionId: string | null;
  /** Its tier on the goal's preset, 0 the highest; null with no preset, or off its list. */
  tier: number | null;
  /**
   * **What would be better**: the conditions in a higher tier than the one held, highest first —
   * and for a missing position the conditions on or above the *good enough* line, what the goal is
   * looking for. Empty with no preset, at the top tier, and for a kept copy (nothing is looked
   * for).
   */
  betterConditionIds: string[];
  /** What the goal's ladder asks at the serving copy's value; `none` for a missing position. */
  certificate: CertificateRequirement;
  /** The value the ladder was asked at; null with no ladder, no copy or no catalogue value. */
  value: number | null;
}

/**
 * **The mark of one position**: its status — the board's, by the same function — the copy that
 * serves it, the tier held, what would be better and the certificate requirement at this value.
 *
 * `copies` in the order ties are broken in (the oldest first).
 */
export function goalMarkReading<T extends MarkCopy>(
  standard: GoalStandard,
  copies: readonly T[]
): GoalMarkReading<T> {
  const status = positionStatus(copies.map((c) => judgeCopy(standard, c)));
  const serving = servingCopy(standard, copies);
  const { preset } = standard;
  if (!serving) {
    return {
      status,
      serving: null,
      kept: false,
      conditionId: null,
      tier: null,
      betterConditionIds: preset ? presetTiers(preset).slice(0, goodEnoughTierCount(preset)).flat() : [],
      certificate: { kind: "none" },
      value: null,
    };
  }
  const { copy, judgement } = serving;
  return {
    status,
    serving: copy,
    kept: judgement.kept,
    conditionId: copy.conditionId,
    tier: judgement.tier,
    betterConditionIds:
      preset && copy.conditionId !== null && !judgement.kept
        ? higherConditions(preset, copy.conditionId)
        : [],
    certificate: judgement.certificate,
    value: copy.value,
  };
}

/** The colour each status wears — on the desk's mark and its panel, the board's figures and the
 *  phone's rows (CSS variables, as `WANT_PRIORITY_CHIP` holds the want chip's). */
export const GOAL_STATUS_CHIP: Record<
  PositionStatus,
  { background: string; color: string; border: string }
> = {
  fine: {
    background: "var(--color-success-soft)",
    color: "var(--color-success)",
    border: "var(--color-success-border)",
  },
  below_line: {
    background: "var(--color-tag-amber-soft)",
    color: "var(--color-tag-amber)",
    border: "var(--color-tag-amber-border)",
  },
  without_certificate: {
    background: "var(--color-tag-violet-soft)",
    color: "var(--color-tag-violet)",
    border: "var(--color-tag-violet-border)",
  },
  missing: {
    background: "var(--color-tag-slate-soft)",
    color: "var(--color-tag-slate)",
    border: "var(--color-tag-slate-border)",
  },
};

const WORST_FIRST: Record<PositionStatus, number> = {
  missing: 0,
  without_certificate: 1,
  below_line: 2,
  fine: 3,
};

/** The status a mark over several goals is coloured by: the one furthest from *fine*. Null for no
 *  goal — no mark. */
export function worstStatus(statuses: readonly PositionStatus[]): PositionStatus | null {
  let worst: PositionStatus | null = null;
  for (const status of statuses) {
    if (worst === null || WORST_FIRST[status] < WORST_FIRST[worst]) worst = status;
  }
  return worst;
}
