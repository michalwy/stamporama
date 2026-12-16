import type { CertificateRequirement } from "./collecting-goal-certificate-rules";
import {
  judgeCopy,
  positionStatus,
  ranksAbove,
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
  /** One of the goal's format rows (#3173): the positions of that row only. Absent is every row —
   *  and the only reading of a goal of *Any format*. */
  row?: string;
  /** Only the positions **no album made from the goal names** (#3263) — the gap between its
   *  volumes. Absent is every position, in an album or not. */
  noAlbum?: true;
}

/** The URL parameters the lists carry the filter in — beside `areaId` and `year`, and like them
 *  not part of a saved filter preset (#2535). */
export const GOAL_PARAM = "goal";
export const GOAL_STATUS_PARAM = "goalStatus";
export const GOAL_FORMAT_PARAM = "goalFormat";
/** `goalAlbum=none`: the goal's positions in no album made from it (#3263). */
export const GOAL_ALBUM_PARAM = "goalAlbum";
export const GOAL_ALBUM_NONE = "none";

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
  status?: string | null,
  row?: string | null,
  album?: string | null
): GoalFilter | undefined {
  if (!goalId) return undefined;
  return {
    goalId,
    status: asGoalFilterStatus(status),
    ...(row ? { row } : {}),
    ...(album === GOAL_ALBUM_NONE ? { noAlbum: true as const } : {}),
  };
}

/** {@link readGoalFilter} over a request's parameters: `goal`, `goalStatus`, `goalFormat` and
 *  `goalAlbum`. */
export function readGoalFilterParams(params: { get(name: string): string | null }): GoalFilter | undefined {
  return readGoalFilter(
    params.get(GOAL_PARAM),
    params.get(GOAL_STATUS_PARAM),
    params.get(GOAL_FORMAT_PARAM),
    params.get(GOAL_ALBUM_PARAM)
  );
}

/** Whether a position reading `status` is one the filter keeps. */
export function matchesGoalFilter(filter: GoalFilterStatus, status: PositionStatus): boolean {
  return filter === "any" || filter === status;
}

/** Writes the filter onto `params` — `goal=…`, for a status `goalStatus=…`, for a format row
 *  `goalFormat=…`, for the positions in no album `goalAlbum=none` — or clears them all when there
 *  is none. The inverse of {@link readGoalFilter}. */
export function appendGoalFilterParams(params: URLSearchParams, filter: GoalFilter | undefined): void {
  params.delete(GOAL_PARAM);
  params.delete(GOAL_STATUS_PARAM);
  params.delete(GOAL_FORMAT_PARAM);
  params.delete(GOAL_ALBUM_PARAM);
  if (!filter) return;
  params.set(GOAL_PARAM, filter.goalId);
  if (filter.status !== "any") params.set(GOAL_STATUS_PARAM, filter.status);
  if (filter.row) params.set(GOAL_FORMAT_PARAM, filter.row);
  if (filter.noAlbum) params.set(GOAL_ALBUM_PARAM, GOAL_ALBUM_NONE);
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

/**
 * Which format rows a chip names beside its status (#3173): when a goal collecting by format reads
 * the status in some of its rows and not in all — *Missing: pair* — the short names of those rows,
 * lower case; null when every mark reads it, or one of them is of *Any format*, which needs no name.
 */
export function goalMarkRowSuffix(
  marks: readonly { status: PositionStatus; rowShortName: string | null }[],
  status: PositionStatus
): string | null {
  const atStatus = marks.filter((m) => m.status === status);
  if (atStatus.length === marks.length) return null;
  const rows: string[] = [];
  for (const mark of atStatus) {
    if (mark.rowShortName === null) return null;
    const name = mark.rowShortName.toLowerCase();
    if (!rows.includes(name)) rows.push(name);
  }
  return rows.length > 0 ? rows.join(", ") : null;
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

/**
 * **The copy that serves a position**: of the copies that count, the best by the goal's one ranking
 * (`ranksAbove`) — a copy marked *keep this one* first, then the higher tier, then, within a tier,
 * the copy that meets the certificate requirement — and then the first given (the oldest). One copy,
 * whatever its format: a position is a stamp, and a stamp held as a block is held. Its standing is
 * the position's status (`positionStatus`, the same order).
 *
 * A kept copy whose condition the goal's list leaves out has no tier and comes after the kept copies
 * that have one.
 */
export function servingCopy<T extends GoalCopy>(
  standard: GoalStandard,
  copies: readonly T[]
): { copy: T; judgement: CopyJudgement } | null {
  let best: { copy: T; judgement: CopyJudgement } | null = null;
  for (const copy of copies) {
    const judgement = judgeCopy(standard, copy);
    if (!judgement.counts || judgement.standing === null) continue;
    if (best === null || ranksAbove(judgement, best.judgement)) best = { copy, judgement };
  }
  return best;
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
 *  phone's rows (CSS variables). */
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
