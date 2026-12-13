import {
  goalHint,
  goalHintText,
  type GoalHint,
  type GoalHintNames,
} from "./collecting-goal-hint-rules";
import { SINGLE_FORMAT_NAME } from "./collecting-goal-format-rules";
import type { IntakeGoalHints } from "./collecting-goal-reads";

// What a collecting goal says about a **line** that is not a copy yet (#3130; ADR-0087): a line of
// an auction lot's composition, or of the receive side of a trade — a stamp in a stated condition,
// certificate and format, offered to the collector before anything is bought or agreed.
//
// **No rule of its own.** The verdict is `goalHint` (#3126) — the same function that judges the
// copy in hand at intake — fed the line as the incoming copy and the copies held for the goal's
// position, from the same batched read (`getIntakeGoalHints`). This module only names the verdicts
// for a line, picks the one a chip shows, and adds the sentence for a certificate requirement that
// the line's stated certificate **meets** (intake says nothing then; before buying it is worth
// saying).
//
// A line whose condition is not settled (#1623) is not judged here at all: it carries the stamp's
// own goal mark (#3128) instead.

/** A line as it states the piece: a settled condition, a certificate or none, a format or single. */
export interface GoalLine {
  conditionId: string;
  /** Null is no certificate. */
  certificateStatusId: string | null;
  /** Null is a single. */
  formatId: string | null;
}

/**
 * What taking the line would do at the goal's position:
 * - `fills` — nothing that counts is held: the line would fill a missing position;
 * - `better` — it would rank above the best copy held;
 * - `kept` — it would, but that copy is marked *keep this one*, so the goal asks for nothing;
 * - `same` — the same tier as the copy held;
 * - `worse` — the copy held ranks above it;
 * - `not_compared` — the line's condition or the held copy's is off the goal's list, the formats
 *   differ, or the held copy is not settled between several stamps;
 * - `not_collected` — the goal has format rows and the line's format is in none that applies to the
 *   stamp (#3173): the goal does not collect the stamp in that format.
 */
export type GoalLineVerdict =
  | "fills"
  | "better"
  | "kept"
  | "same"
  | "worse"
  | "not_compared"
  | "not_collected";

/** The goal's certificate requirement at the line's value, against what the line states. */
export type GoalLineCertificate = "none" | "met" | "unmet" | "not_checked";

export interface GoalLineReading {
  goalId: string;
  goalName: string;
  verdict: GoalLineVerdict;
  certificate: GoalLineCertificate;
  /** The stamp's catalogue value in the line's condition — a single without a certificate, in the
   *  collection's base currency: what the ladder is compared with. Null is no price. */
  value: number | null;
  /** The intake rule's own answer, for the words. */
  hint: GoalHint;
}

const VERDICT: Record<GoalHint["kind"], GoalLineVerdict> = {
  missing: "fills",
  better: "better",
  kept: "kept",
  same: "same",
  worse: "worse",
  not_comparable: "not_compared",
  // A line read here always has a condition; kept for the type's sake.
  no_condition: "not_compared",
  format_not_collected: "not_collected",
};

/**
 * **What each goal covering the stamp says about the line** — one reading per goal that has a
 * position a copy of the stamp answers, in the goals' own order. Empty when no goal covers the
 * stamp, and when the read has not answered yet.
 */
export function goalLineReadings(
  hints: IntakeGoalHints | undefined,
  stampId: string,
  line: GoalLine
): GoalLineReading[] {
  const stamp = hints?.stamps[stampId];
  if (!hints || !stamp) return [];
  const value = stamp.values[line.conditionId] ?? null;
  const out: GoalLineReading[] = [];
  for (const entry of stamp.goals) {
    const goal = hints.goals.find((g) => g.id === entry.goalId);
    if (!goal) continue;
    const hint = goalHint({
      standard: goal.standard,
      incoming: {
        conditionId: line.conditionId,
        certificateStatusId: line.certificateStatusId,
        formatId: line.formatId,
        value,
        // A line states no faults; the comparison is by certificate step and tier alone.
        hasFaults: false,
      },
      // Nothing is replaced from a line, so no held copy is offered for it.
      held: entry.copies.map((copy) => ({ ...copy, replaceable: false })),
      rows: entry.rows,
    });
    const certificate: GoalLineCertificate =
      hint.certificate.kind === "required"
        ? hint.certificate.met
          ? "met"
          : "unmet"
        : hint.certificate.kind === "not_checked"
          ? "not_checked"
          : "none";
    out.push({
      goalId: goal.id,
      goalName: goal.name,
      verdict: VERDICT[hint.kind],
      certificate,
      value,
      hint,
    });
  }
  return out;
}

/**
 * The names a hint's format sentence is written with (#3173), out of the read: a format by the
 * collection's name for it (`Single` for the single), a goal's row by its short name (`Pair`). The
 * intake hint and the lines' marks take the same, so a sentence reads the same on every screen.
 */
export function hintFormatNames(
  hints: Pick<IntakeGoalHints, "formatNames" | "goals">
): Required<Pick<GoalHintNames, "format" | "formatRow">> {
  return {
    format: (formatId) => (formatId === null ? SINGLE_FORMAT_NAME : (hints.formatNames[formatId] ?? "this format")),
    formatRow: (rowId) => {
      for (const goal of hints.goals) {
        const name = goal.rowNames[rowId];
        if (name) return name;
      }
      return "another format";
    },
  };
}

/** A line as a row holds it: the condition is null while the line is not settled (#1623). */
export interface GoalLineStated {
  conditionId: string | null;
  certificateStatusId: string | null;
  formatId: string | null;
}

/**
 * **Who answers for a line.** While its condition is not settled nothing can be said of the line
 * itself — any condition is still possible — so the **stamp's own goal mark** (#3128) answers:
 * *missing*, *below line*, *fine*. Once the condition is known the line is judged, and the answer
 * is one reading per goal covering the stamp (none: no goal covers it, or nothing is read yet).
 */
export type GoalLineAnswer = { by: "stamp" } | { by: "line"; line: GoalLine; readings: GoalLineReading[] };

export function goalLineAnswer(
  hints: IntakeGoalHints | undefined,
  stampId: string,
  stated: GoalLineStated
): GoalLineAnswer {
  if (stated.conditionId === null) return { by: "stamp" };
  const line: GoalLine = { ...stated, conditionId: stated.conditionId };
  return { by: "line", line, readings: goalLineReadings(hints, stampId, line) };
}

/** Loudest first: what is worth acting on before what merely informs. */
const VERDICT_ORDER: readonly GoalLineVerdict[] = [
  "fills",
  "better",
  "not_compared",
  "same",
  "kept",
  "worse",
  "not_collected",
];
const CERTIFICATE_ORDER: readonly GoalLineCertificate[] = ["unmet", "not_checked", "met", "none"];

/**
 * **The reading the chip shows** when several goals cover the stamp: the loudest verdict, and among
 * equals the one whose certificate requirement the line does not meet. Null with no reading.
 */
export function loudestLineReading(readings: readonly GoalLineReading[]): GoalLineReading | null {
  let shown: GoalLineReading | null = null;
  for (const reading of readings) {
    if (!shown) {
      shown = reading;
      continue;
    }
    const byVerdict = VERDICT_ORDER.indexOf(reading.verdict) - VERDICT_ORDER.indexOf(shown.verdict);
    const byCertificate =
      CERTIFICATE_ORDER.indexOf(reading.certificate) - CERTIFICATE_ORDER.indexOf(shown.certificate);
    if (byVerdict < 0 || (byVerdict === 0 && byCertificate < 0)) shown = reading;
  }
  return shown;
}

/** The chip's own words — short; the panel spells the reading out. */
export function goalLineChipText(reading: GoalLineReading): string {
  let text: string;
  switch (reading.verdict) {
    case "fills":
      text = "Fills gap";
      break;
    case "better":
      text = "Better";
      break;
    case "kept":
      text = "Kept copy";
      break;
    case "same":
      text = "Same tier";
      break;
    case "worse":
      text = "Held better";
      break;
    case "not_compared":
      text = reading.hint.reason === "off_list_incoming" ? "Off list" : "Compare";
      break;
    case "not_collected":
      text = "Not this format";
      break;
  }
  if (reading.certificate === "unmet") text += " · cert. needed";
  else if (reading.certificate === "met") text += " · cert. ok";
  return text;
}

/** `a`, `a or b`, `a, b or c`. */
function anyOf(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}`;
}

/**
 * **The reading in words**, after the goal's name: the intake hint's own sentence, and one about
 * the certificate — what the goal requires at this value and whether what the line states meets
 * it; that a requirement cannot be checked for want of a price; nothing when none is asked.
 */
export function goalLineText(
  reading: GoalLineReading,
  line: GoalLine,
  names: GoalHintNames
): { line: string; certificate: string | null } {
  const text = goalHintText(reading.hint, line, names);
  const requirement = reading.hint.certificate;
  if (requirement.kind === "required" && requirement.met) {
    const statuses = anyOf(requirement.acceptedStatusIds.map(names.certificateStatus));
    return {
      line: text.line,
      certificate: `requires ${statuses} from ${names.amount(requirement.step.minValue)}; the certificate stated meets it`,
    };
  }
  return text;
}
