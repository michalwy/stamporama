// A stamp row's goal chip on the phone (#3129, ADR-0072). Pure, so the unit suite holds it. The
// goals' sentences about a stamp are not the phone's: they are `goals/stamp-goal-words.ts` (#3318).

import type { PositionStatus } from "./collecting-goal-judging-rules";
import { goalMarkRowSuffix, worstStatus } from "./collecting-goal-mark-rules";
import type { GoalMarkSource } from "./goals/stamp-goal-words";

/** The short word on a row's chip. */
const ROW_WORD: Record<PositionStatus, string> = {
  missing: "missing",
  below_line: "looking for better",
  without_certificate: "no certificate",
  fine: "fine",
};

/** A row's goal chip: what the goals make of the stamp, at a glance. */
export interface PhoneGoalRowMark {
  text: string;
  /** The status the chip is coloured by: the one furthest from *fine* among the goals. */
  status: PositionStatus;
}

/**
 * **The chip on a search hit or a browsed stamp**: `Goal: missing`, `Goal: looking for better`,
 * `Goal: no certificate`, `Goal: fine` — with several goals the status furthest from fine and how
 * many goals there are. Null when no goal has a position for the stamp: no chip. A goal collecting
 * by format has a mark per row (#3173): it counts once, and the chip names the rows reading the
 * status when not all of them do — `Goal: missing (pair)`.
 */
export function phoneGoalRowMark(
  marks: readonly (Pick<GoalMarkSource, "status"> &
    Partial<Pick<GoalMarkSource, "goalId" | "rowShortName">>)[]
): PhoneGoalRowMark | null {
  const status = worstStatus(marks.map((m) => m.status));
  if (status === null) return null;
  const goals = new Set(marks.map((m, i) => m.goalId ?? String(i))).size;
  const suffix = goalMarkRowSuffix(
    marks.map((m) => ({ status: m.status, rowShortName: m.rowShortName ?? null })),
    status
  );
  const word = `${ROW_WORD[status]}${suffix ? ` (${suffix})` : ""}`;
  return {
    text: goals === 1 ? `Goal: ${word}` : `${goals} goals: ${word}`,
    status,
  };
}
