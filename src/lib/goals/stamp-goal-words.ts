// What the collecting goals say about a stamp, in words (#3129; moved out of the phone's files in
// #3318) — the phone stamp screen's goals section and the browser extension's *Find in Stamporama*
// window (#3131, `collection-search-goals.ts`). Pure, so the unit suite holds them. Nothing here
// decides a status: the marks are the desk's own (`getGoalMarks`, #3128), read through the same
// rules, and this only says them where there is no hover — so what the desk's mark keeps in its
// panel is spelled out here.
//
// At a dealer's table the question is *do I take it*: whether the stamp is missing from a goal,
// held and still looked for in a better condition, or fine — and what certificate the goal asks
// for at this stamp's value, per condition, before anything is bought.
import {
  certificateRequirement,
  ladderSteps,
  statusesMeeting,
  type CertStepRow,
} from "../collecting-goal-certificate-rules";
import type { PositionStatus } from "../collecting-goal-judging-rules";

/** One goal's say about a stamp, as the desk's mark reads it (`StampGoalMark`'s fields). */
export interface GoalMarkSource {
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
export interface GoalRuleSource {
  goalId: string;
  /** The goal's ladder rows; empty asks for nothing. */
  ladder: readonly CertStepRow[];
  /** The stamp's catalogue value per condition, in the collection's base currency — only the
   *  conditions that have one, in the dictionary's order. */
  values: readonly { conditionId: string; value: number; edition?: number }[];
}

/** An amount, with the older edition it was read on where it is one (#3207): `1,400 PLN (2026 edition)`. */
function amountAt(value: number, edition: number | null | undefined, names: GoalSayingNames): string {
  return edition == null ? names.amount(value) : `${names.amount(value)} (${edition} edition)`;
}

/** How a screen names things: abbreviations for conditions, names for certificate statuses. */
export interface GoalSayingNames {
  condition: (conditionId: string) => string;
  certificateStatus: (statusId: string) => string;
  /** An amount in the collection's base currency, with it. */
  amount: (value: number) => string;
  /** A copy's number as rows show it (`#123`). */
  itemNo: (itemNo: number) => string;
}

/** What each status reads as in words — *held, looking for better* is the goal's question at
 *  a dealer's table, not the desk's shorthand. */
export const GOAL_STATUS_HEADLINE: Record<PositionStatus, string> = {
  missing: "Missing",
  below_line: "Held, looking for better",
  without_certificate: "Held without the required certificate",
  fine: "Fine",
};

/** One goal on the stamp's screen — one per format row, for a goal collecting by format. */
export interface StampGoalSection {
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
  names: GoalSayingNames
): string {
  return `from ${names.amount(minValue)}: ${statusIds.map(names.certificateStatus).join(" or ")}`;
}

/**
 * **The certificate rule before buying**, for one goal: per condition that has a price, what the
 * goal asks for at that value — `MNH, 1,400 PLN — from 1,000 PLN: Photo certificate`. Conditions
 * under the lowest threshold are named together as asking for nothing; a stamp with no price in
 * any condition says the rule cannot be checked, and states the rule itself.
 */
export function goalCertificateLines(rule: GoalRuleSource, names: GoalSayingNames): string[] {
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
 * **The goals' section of a stamp** (the phone stamp screen, the extension's search window): one entry per goal that has a position for the
 * stamp, in the goals' own order — the status in words, what is held, what would be better (for a
 * missing stamp, what the goal is looking for), and the certificate rule per priced condition.
 * Empty for a stamp no goal covers: the screen then has no such section.
 */
export function stampGoalSections(
  marks: readonly GoalMarkSource[],
  rules: readonly GoalRuleSource[],
  names: GoalSayingNames
): StampGoalSection[] {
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
      headline: GOAL_STATUS_HEADLINE[mark.status],
      lines,
      certificateLines: rule ? goalCertificateLines(rule, names) : [],
    };
  });
}
