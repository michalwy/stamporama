// What the collecting goals say about a stamp on the phone (#3129, ADR-0072) — the words. Pure, so
// the unit suite holds them. Nothing here decides a status: the marks are the desk's own
// (`getGoalMarks`, #3128), read through the same rules, and this only says them on a narrow screen
// that has no hover — so what the desk's mark keeps in its panel is spelled out here.
//
// At a dealer's table the question is *do I take it*: whether the stamp is missing from a goal,
// held and still looked for in a better condition, or fine — and what certificate the goal asks
// for at this stamp's value, per condition, before anything is bought.

import {
  certificateRequirement,
  ladderSteps,
  statusesMeeting,
  type CertStepRow,
} from "./collecting-goal-certificate-rules";
import type { PositionStatus } from "./collecting-goal-judging-rules";
import { goalMarkRowSuffix, worstStatus } from "./collecting-goal-mark-rules";

/** One goal's say about a stamp, as the desk's mark reads it (`StampGoalMark`'s fields). */
export interface PhoneGoalMarkSource {
  goalId: string;
  goalName: string;
  /** The goal's format row the mark is read in (#3173) — its name and short name; null or absent
   *  under *Any format*. */
  rowName?: string | null;
  rowShortName?: string | null;
  status: PositionStatus;
  servingItemNo: number | null;
  kept: boolean;
  conditionId: string | null;
  betterConditionIds: readonly string[];
  certificate:
    | { kind: "none" }
    | { kind: "not_checked" }
    | { kind: "required"; step: { minValue: number }; acceptedStatusIds: readonly string[]; met: boolean };
  value: number | null;
  /** The year of the older edition the value was read on (#3207); null or absent on the latest. */
  valueEdition?: number | null;
}

/** A goal's certificate ladder and what the stamp is worth in each condition that has a price. */
export interface PhoneGoalRuleSource {
  goalId: string;
  /** The goal's ladder rows; empty asks for nothing. */
  ladder: readonly CertStepRow[];
  /** The stamp's catalogue value per condition, in the collection's base currency — only the
   *  conditions that have one, in the dictionary's order. */
  values: readonly { conditionId: string; value: number; edition?: number }[];
}

/** An amount, with the older edition it was read on where it is one (#3207): `1,400 PLN (2026 edition)`. */
function amountAt(value: number, edition: number | null | undefined, names: PhoneGoalNames): string {
  return edition == null ? names.amount(value) : `${names.amount(value)} (${edition} edition)`;
}

/** How a screen names things: abbreviations for conditions, names for certificate statuses. */
export interface PhoneGoalNames {
  condition: (conditionId: string) => string;
  certificateStatus: (statusId: string) => string;
  /** An amount in the collection's base currency, with it. */
  amount: (value: number) => string;
  /** A copy's number as rows show it (`#123`). */
  itemNo: (itemNo: number) => string;
}

/** What each status reads as on the phone — *held, looking for better* is the goal's question at
 *  a dealer's table, not the desk's shorthand. */
export const PHONE_GOAL_STATUS: Record<PositionStatus, string> = {
  missing: "Missing",
  below_line: "Held, looking for better",
  without_certificate: "Held without the required certificate",
  fine: "Fine",
};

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
  marks: readonly (Pick<PhoneGoalMarkSource, "status"> &
    Partial<Pick<PhoneGoalMarkSource, "goalId" | "rowShortName">>)[]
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

/** One goal on the stamp's screen — one per format row, for a goal collecting by format. */
export interface PhoneGoalSection {
  goalId: string;
  goalName: string;
  /** The format row the section reads (#3173): `Horizontal pair or Vertical pair`; null under *Any
   *  format*. */
  rowName: string | null;
  status: PositionStatus;
  /** The status in words. */
  headline: string;
  /** What is held and what would be better, one sentence a line. */
  lines: string[];
  /** The certificate rule before buying, per condition that has a price; empty when the goal has
   *  no ladder. */
  certificateLines: string[];
}

function list(items: readonly string[]): string {
  return items.join(", ");
}

/** `from 1,000 PLN: Photo certificate`, a step's own statuses and the higher steps' joined by *or*. */
function stepText(
  minValue: number,
  statusIds: readonly string[],
  names: PhoneGoalNames
): string {
  return `from ${names.amount(minValue)}: ${statusIds.map(names.certificateStatus).join(" or ")}`;
}

/**
 * **The certificate rule before buying**, for one goal: per condition that has a price, what the
 * goal asks for at that value — `MNH, 1,400 PLN — from 1,000 PLN: Photo certificate`. Conditions
 * under the lowest threshold are named together as asking for nothing; a stamp with no price in
 * any condition says the rule cannot be checked, and states the rule itself.
 */
export function phoneCertificateLines(rule: PhoneGoalRuleSource, names: PhoneGoalNames): string[] {
  if (rule.ladder.length === 0) return [];
  if (rule.values.length === 0) {
    const steps = ladderSteps(rule.ladder).map((step) =>
      stepText(step.minValue, statusesMeeting(rule.ladder, step), names)
    );
    return [`No catalogue value, so the certificate rule cannot be checked (${steps.join("; ")}).`];
  }
  const lines: string[] = [];
  const free: string[] = [];
  for (const { conditionId, value, edition } of rule.values) {
    const requirement = certificateRequirement(rule.ladder, value, null);
    if (requirement.kind !== "required") {
      free.push(names.condition(conditionId));
      continue;
    }
    lines.push(
      `${names.condition(conditionId)}, ${amountAt(value, edition, names)} — ${stepText(requirement.step.minValue, requirement.acceptedStatusIds, names)}`
    );
  }
  if (free.length > 0) lines.push(`${list(free)}: no certificate asked at this value.`);
  return lines;
}

/**
 * **The goals' section of the phone stamp screen**: one entry per goal that has a position for the
 * stamp, in the goals' own order — the status in words, what is held, what would be better (for a
 * missing stamp, what the goal is looking for), and the certificate rule per priced condition.
 * Empty for a stamp no goal covers: the screen then has no such section.
 */
export function phoneGoalSections(
  marks: readonly PhoneGoalMarkSource[],
  rules: readonly PhoneGoalRuleSource[],
  names: PhoneGoalNames
): PhoneGoalSection[] {
  return marks.map((mark) => {
    const lines: string[] = [];
    const copy = mark.servingItemNo !== null ? names.itemNo(mark.servingItemNo) : null;
    if (copy) {
      const held = [mark.conditionId ? names.condition(mark.conditionId) : null, copy].filter(Boolean).join(", ");
      lines.push(`You hold ${held}${mark.kept ? " — marked Keep this one" : ""}.`);
    }
    if (mark.betterConditionIds.length > 0) {
      const better = list(mark.betterConditionIds.map(names.condition));
      lines.push(mark.status === "missing" ? `Looking for: ${better}.` : `Better would be: ${better}.`);
    }
    if (mark.certificate.kind === "required" && !mark.certificate.met && copy) {
      const at = mark.value !== null ? ` is at ${amountAt(mark.value, mark.valueEdition, names)}` : "";
      lines.push(
        `${copy}${at} and has no such certificate — ${stepText(mark.certificate.step.minValue, mark.certificate.acceptedStatusIds, names)}.`
      );
    }
    const rule = rules.find((r) => r.goalId === mark.goalId);
    return {
      goalId: mark.goalId,
      goalName: mark.goalName,
      rowName: mark.rowName ?? null,
      status: mark.status,
      headline: PHONE_GOAL_STATUS[mark.status],
      lines,
      certificateLines: rule ? phoneCertificateLines(rule, names) : [],
    };
  });
}
