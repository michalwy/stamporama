import { boardCounts, type GoalBoardCounts } from "./collecting-goal-mark-rules";
import type { PositionStatus } from "./collecting-goal-judging-rules";

// The Completeness screen — the pure half. **Completeness is a collecting goal's** (the owner,
// 2026-12-13, #3146): how many of a goal's positions — or of one of its lines — are held, counted by
// the goal's own rules, and which of the checklists it counts are still incomplete. An area no goal
// covers has no completeness. (The screen of #2266 summed every checklist under an area and years,
// counting copies by conditions and disposition chips chosen on the screen; that report is gone.)
//
// A position is **held** when it reads anything but *missing*: the goal's condition priorities and
// certificate ladder decide what fills it, exactly as on the goal board (`positionStatus`), so a
// copy in a condition the goal leaves out does not count here either.

/** The address-bar name of the line chosen; the goal is the lists' own `goal` (`GOAL_PARAM`). */
export const COMPLETENESS_LINE_PARAM = "line";
/** The goal's format row counted (#3173), beside the line; absent is every row. */
export const COMPLETENESS_FORMAT_PARAM = "format";

/** One position as the screen counts it. */
export interface CountedPosition {
  stampId: string;
  status: PositionStatus;
  /** The counted checklists naming it — one position however many. */
  checklistIds: readonly string[];
}

/** One checklist's figure. */
export interface ChecklistFigure {
  /** The goal's positions on the checklist that are held. */
  owned: number;
  /** The goal's positions on the checklist. */
  requiredCount: number;
}

export interface GoalCompletenessSummary {
  /** The goal's positions (in the line) — each stamp once, however many checklists name it. */
  positions: number;
  /** Positions held: reading anything but *missing*. */
  held: number;
  /** How many positions read each status — the board's four figures. */
  statuses: GoalBoardCounts;
  /** Checklists every position of which (in the goal, in the line) is held. */
  completeChecklists: number;
  /** Checklists the goal counts that name a position here. */
  checklists: number;
}

/** Whether a position is held for the goal. */
export function positionHeld(status: PositionStatus): boolean {
  return status !== "missing";
}

/**
 * The summary and the per-checklist figures over a goal's positions. A position counts once in the
 * summary; on each checklist naming it, it counts towards that checklist's figure.
 */
export function goalCompleteness(positions: readonly CountedPosition[]): {
  summary: GoalCompletenessSummary;
  figures: Map<string, ChecklistFigure>;
} {
  const figures = new Map<string, ChecklistFigure>();
  let held = 0;
  for (const position of positions) {
    const isHeld = positionHeld(position.status);
    if (isHeld) held += 1;
    for (const checklistId of position.checklistIds) {
      const figure = figures.get(checklistId) ?? { owned: 0, requiredCount: 0 };
      figure.requiredCount += 1;
      if (isHeld) figure.owned += 1;
      figures.set(checklistId, figure);
    }
  }
  let completeChecklists = 0;
  for (const figure of figures.values()) if (figure.owned >= figure.requiredCount) completeChecklists += 1;
  return {
    summary: {
      positions: positions.length,
      held,
      statuses: boardCounts(positions.map((p) => p.status)),
      completeChecklists,
      checklists: figures.size,
    },
    figures,
  };
}

/**
 * A share as a whole percentage, **rounded down**: 99.6 % is not 100 %, and the one figure on this
 * screen that must never read complete early is the one a collector stops looking at when it does.
 * Null when there is nothing to be a share of.
 */
export function completenessPercent(held: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.floor((held / total) * 100);
}

/** What the incomplete list needs to order a checklist. */
export interface RankedChecklist extends ChecklistFigure {
  issueYear: number | null;
  issueName: string | null;
  name: string;
}

/**
 * The checklists still missing something, **closest to complete first** — the larger share held
 * first (*11/12* before *1/2*), then the fewer stamps missing (*10/11* before *20/22*), then by
 * the issue's year, the issue's name and the checklist's name, so the order is stable.
 */
export function incompleteClosestFirst<T extends RankedChecklist>(rows: readonly T[]): T[] {
  return rows
    .filter((r) => r.requiredCount > 0 && r.owned < r.requiredCount)
    .sort((a, b) => {
      const share = b.owned / b.requiredCount - a.owned / a.requiredCount;
      if (share !== 0) return share;
      const missing = a.requiredCount - a.owned - (b.requiredCount - b.owned);
      if (missing !== 0) return missing;
      const yearA = a.issueYear ?? Number.MAX_SAFE_INTEGER;
      const yearB = b.issueYear ?? Number.MAX_SAFE_INTEGER;
      if (yearA !== yearB) return yearA - yearB;
      const issue = (a.issueName ?? "").localeCompare(b.issueName ?? "");
      if (issue !== 0) return issue;
      return a.name.localeCompare(b.name);
    });
}

/**
 * The goal the screen shows: the one the address names when it is one of the collection's, else
 * the first goal. Null with no goal at all — the screen then says completeness is counted for goals.
 */
export function chosenGoalId(
  goals: readonly { id: string }[],
  asked: string | null | undefined
): string | null {
  if (asked && goals.some((g) => g.id === asked)) return asked;
  return goals[0]?.id ?? null;
}

/** The line the screen narrows to: one of the goal's own lines that is not an *except* line, or
 *  null for the whole goal (also when the address names a line the goal does not have). */
/** The format row asked, when it is one of the goal's rows (#3173); anything else is every row. */
export function chosenFormatRowId(
  rows: readonly { id: string }[] | null,
  asked: string | null | undefined
): string | null {
  if (!asked || rows === null) return null;
  return rows.some((r) => r.id === asked) ? asked : null;
}

export function chosenLineId(
  lines: readonly { id: string; except: boolean }[],
  asked: string | null | undefined
): string | null {
  if (!asked) return null;
  return lines.some((l) => l.id === asked && !l.except) ? asked : null;
}
