import type { CertificateRequirement } from "./collecting-goal-certificate-rules";
import { formatRowOf, type FormatRowId } from "./collecting-goal-format-rules";
import {
  judgeCopy,
  positionStatus,
  ranksAbove,
  type CopyJudgement,
  type CopyStanding,
  type GoalCopy,
  type PositionStatus,
} from "./collecting-goal-judging-rules";
import type { GoalHintNames } from "./collecting-goal-hint-rules";
import type { IntakeGoalHints, IntakeHintCopy } from "./collecting-goal-reads";

// **How a copy being taken in would change its collecting goals** (#3391; the owner, 2026-12-18) —
// the chip on a purchase's copy rows: where the goal stands **now**, and where it would stand
// **with this copy** in the collection, e.g. *Below line → Fine*.
//
// **No rule of its own.** Both sides are `positionStatus` over `judgeCopy` (#3124, #3128) — the very
// reading of the goal mark — once over the copies held for the position, and once over those plus
// this copy. The copies come from the intake hint's batched read (`getIntakeGoalHints`, #3126).
//
// - ***Now* never counts this copy**, even once it is marked *In collection* (then it is among the
//   held copies the read returns, and it is taken out here): the chip keeps saying what the copy
//   does, instead of flipping to the mark of a goal it already serves.
// - **Other copies of the same purchase** count as the read finds them: only those already marked
//   *In collection* are held. Copies of one stamp in one lot are not compared with each other.
// - Where the goal has format rows (#3173) both sides are read in **the row of this copy's format**;
//   a format the goal does not collect there says so. Under *Any format* every format counts, as
//   it does for the mark.
// - Adding a copy can only lift a position (`positionStatus` takes the best by `ranksAbove`), so a
//   change of status is always an improvement; with the status unchanged the copy may still rank
//   above the copy held — *better copy* — or not — *no change*.

/** The copy on the row, as the rule reads it. */
export interface ChangeCopy {
  itemId: string;
  /** Null while no condition is set. */
  conditionId: string | null;
  certificateStatusId: string | null;
  /** Null is a single. */
  formatId: string | null;
  keepThisOne: boolean;
}

/**
 * What the copy would do in one goal:
 * - `improves` — the position's status would change (always for the better);
 * - `better_copy` — the status stays, but this copy would rank above the copy held and serve the goal;
 * - `no_change` — a copy held ranks as high or higher;
 * - `off_list` — the copy's condition is not on the goal's condition priorities: it would not count;
 * - `no_condition` — no condition is set yet, so nothing can be said of the copy;
 * - `not_collected` — the goal has format rows and collects this copy's format in none that applies.
 */
export type GoalChangeKind =
  | "improves"
  | "better_copy"
  | "no_change"
  | "off_list"
  | "no_condition"
  | "not_collected";

export interface GoalChangeReading {
  goalId: string;
  goalName: string;
  kind: GoalChangeKind;
  /** The position's status without this copy; null for `not_collected`. */
  now: PositionStatus | null;
  /** With this copy; null for `no_condition` and `not_collected`. Equal to `now` unless `improves`. */
  after: PositionStatus | null;
  /** The copy held that *now* is read from — the best by `ranksAbove`; null when nothing counts. */
  held: IntakeHintCopy | null;
  /** How this copy stands on its own; null with no condition, off the list, or not collected. */
  standing: CopyStanding | null;
  /** What the goal's certificate ladder asks of this copy at its value. */
  certificate: CertificateRequirement;
  /** The stamp's catalogue value in this copy's condition, base currency; null is no price. */
  value: number | null;
  /** The format row read; null under *Any format*. */
  rowId: FormatRowId;
}

const NO_REQUIREMENT: CertificateRequirement = { kind: "none" };

/**
 * **What the copy would change in each goal covering its stamp**, in the goals' own order. Empty
 * when no goal covers the stamp, and while the read has not answered.
 */
export function goalChangeReadings(
  hints: IntakeGoalHints | undefined,
  stampId: string,
  copy: ChangeCopy
): GoalChangeReading[] {
  const stamp = hints?.stamps[stampId];
  if (!hints || !stamp) return [];
  const value = copy.conditionId !== null ? (stamp.values[copy.conditionId] ?? null) : null;
  const out: GoalChangeReading[] = [];
  for (const entry of stamp.goals) {
    const goal = hints.goals.find((g) => g.id === entry.goalId);
    if (!goal) continue;
    const { standard } = goal;
    const formats = standard.formats ?? null;
    const base = { goalId: goal.id, goalName: goal.name, value };

    let rowId: FormatRowId = null;
    if (formats !== null) {
      const row = formatRowOf(formats, copy.formatId);
      if (row === undefined || row === null || !entry.rows.includes(row)) {
        out.push({
          ...base,
          kind: "not_collected",
          now: null,
          after: null,
          held: null,
          standing: null,
          certificate: NO_REQUIREMENT,
          rowId: null,
        });
        continue;
      }
      rowId = row;
    }

    const held = entry.copies
      .filter((c) => c.itemId !== copy.itemId)
      .filter((c) => formats === null || formatRowOf(formats, c.formatId) === rowId)
      .map((c) => ({ copy: c, judgement: judgeCopy(standard, c) }));
    const now = positionStatus(held.map((h) => h.judgement));
    let best: { copy: IntakeHintCopy; judgement: CopyJudgement } | null = null;
    for (const h of held) {
      if (h.judgement.standing === null) continue;
      if (best === null || ranksAbove(h.judgement, best.judgement)) best = h;
    }
    const reading = { ...base, now, held: best?.copy ?? null, rowId };

    if (copy.conditionId === null) {
      out.push({ ...reading, kind: "no_condition", after: null, standing: null, certificate: NO_REQUIREMENT });
      continue;
    }
    const incoming: GoalCopy = {
      conditionId: copy.conditionId,
      certificateStatusId: copy.certificateStatusId,
      formatId: copy.formatId,
      keepThisOne: copy.keepThisOne,
      value,
    };
    const judged = judgeCopy(standard, incoming);
    if (!judged.counts) {
      out.push({ ...reading, kind: "off_list", after: now, standing: null, certificate: judged.certificate });
      continue;
    }
    const after = positionStatus([...held.map((h) => h.judgement), judged]);
    const kind: GoalChangeKind =
      after !== now
        ? "improves"
        : best !== null && ranksAbove(judged, best.judgement)
          ? "better_copy"
          : "no_change";
    out.push({ ...reading, kind, after, standing: judged.standing, certificate: judged.certificate });
  }
  return out;
}

/** Most telling first: what the copy does before what it does not. */
const KIND_ORDER: readonly GoalChangeKind[] = [
  "improves",
  "better_copy",
  "no_condition",
  "no_change",
  "off_list",
  "not_collected",
];

/**
 * **The reading the chip shows** when several goals cover the stamp: the one this copy improves
 * most — a change of status before a better copy before nothing — and among equals the first goal.
 * Null with no reading.
 */
export function shownGoalChange(readings: readonly GoalChangeReading[]): GoalChangeReading | null {
  let shown: GoalChangeReading | null = null;
  for (const reading of readings) {
    if (shown === null || KIND_ORDER.indexOf(reading.kind) < KIND_ORDER.indexOf(shown.kind)) shown = reading;
  }
  return shown;
}

/** What a status chip says — short; the panel spells it out. Shared with the goal mark. */
export const GOAL_STATUS_SHORT_LABEL: Record<PositionStatus, string> = {
  fine: "Fine",
  below_line: "Below line",
  without_certificate: "No cert.",
  missing: "Missing",
};

/** The grey words beside a single chip, when the status does not change. */
export function goalChangeAside(reading: GoalChangeReading): string | null {
  switch (reading.kind) {
    case "better_copy":
      return "better copy";
    case "no_change":
    case "off_list":
      return "no change";
    default:
      return null;
  }
}

const STANDING_WORDS: Record<CopyStanding, string> = {
  fine: "good enough for the goal",
  below_line: "below the goal's line",
  without_certificate: "without the certificate the goal asks for at its value",
};

/** `a`, `a or b`, `a, b or c`. */
function anyOf(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}`;
}

/**
 * **The reading in words** for the chip's panel: where the goal stands now, what this copy would
 * make of it, and what the certificate ladder asks of the copy at its value (null when nothing is
 * asked).
 */
export function goalChangeText(
  reading: GoalChangeReading,
  copy: Pick<ChangeCopy, "conditionId">,
  names: GoalHintNames
): { now: string | null; after: string; certificate: string | null } {
  const heldWords = (held: IntakeHintCopy) =>
    `${names.itemNo(held.itemNo)}${held.conditionId ? ` in ${names.condition(held.conditionId)}` : ""}`;

  let now: string | null = null;
  if (reading.now === "missing") now = "nothing held counts for it";
  else if (reading.now !== null && reading.held) {
    const held = reading.held;
    now = held.keepThisOne
      ? `you hold ${heldWords(held)}, marked keep this one`
      : `you hold ${heldWords(held)}, ${STANDING_WORDS[reading.now]}`;
  }

  const condition = copy.conditionId !== null ? names.condition(copy.conditionId) : "";
  const standing = reading.standing ? STANDING_WORDS[reading.standing] : "";
  let after: string;
  switch (reading.kind) {
    case "improves":
      after =
        reading.now === "missing"
          ? `${condition} would fill the gap, ${standing}`
          : `${condition} is ${standing}; this copy would serve the goal`;
      break;
    case "better_copy":
      after = `${condition} ranks above ${reading.held ? names.itemNo(reading.held.itemNo) : "the copy held"} and would serve the goal, still ${standing}`;
      break;
    case "no_change":
      after = reading.held?.keepThisOne
        ? `no change: the copy held is marked keep this one`
        : `no change: ${reading.held ? names.itemNo(reading.held.itemNo) : "the copy held"} ranks as high or higher`;
      break;
    case "off_list":
      after = `no change: ${condition} is not on the goal's condition priorities`;
      break;
    case "no_condition":
      after = "set the condition to see what this copy would change";
      break;
    case "not_collected":
      after = "the goal does not collect this copy's format here";
      break;
  }

  let certificate: string | null = null;
  const requirement = reading.certificate;
  if (requirement.kind === "required") {
    const statuses = anyOf(requirement.acceptedStatusIds.map(names.certificateStatus));
    certificate = `requires ${statuses} from ${names.amount(requirement.step.minValue)}; ${
      requirement.met ? "this copy's certificate meets it" : "this copy has none that meets it"
    }`;
  } else if (requirement.kind === "not_checked") {
    certificate = `not checked: no catalogue value in ${condition}`;
  }
  return { now, after, certificate };
}
