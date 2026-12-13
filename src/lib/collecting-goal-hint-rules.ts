import {
  certificateRequirement,
  ladderSteps,
  type CertificateRequirement,
} from "./collecting-goal-certificate-rules";
import {
  bestCopy,
  compareCopies,
  judgeCopy,
  type GoalCopy,
  type GoalStandard,
} from "./collecting-goal-judging-rules";
import {
  formatRowOf,
  goalFormatRowIds,
  type FormatId,
  type FormatRowId,
} from "./collecting-goal-format-rules";
import type { IntakeGoalHints, IntakeHintStamp } from "./collecting-goal-reads";
import { higherConditions } from "./condition-preset-rules";
import { normalizeDecimalInput } from "./decimal-input";

// What a collecting goal says about a copy being taken in (#3126; ADR-0087 §9) — one pure function
// over the rules of #3124, and the words it is said in. The intake screens draw the answer and wire
// its one-click action to what they already do; nothing here writes, and nothing is automated.
//
// The hint is worked out **at one position of one goal** — the finest position the stamp answers —
// from the copies held for it and the copy in hand as it is being described. Where the goal has
// format rows (#3173) the position is read in **the row of the copy in hand**: only the held copies
// of that row are compared with it, and a format the goal does not collect there says so and offers
// nothing.

/** The copy in hand, as the form describes it so far. */
export interface HintIncoming {
  /** Null until a condition is picked. */
  conditionId: string | null;
  certificateStatusId: string | null;
  /** Null is a single. */
  formatId: string | null;
  /** The stamp's catalogue value in the picked condition, in base currency; null is no price. */
  value: number | null;
  hasFaults: boolean;
}

/** A copy that already fills — or is about to fill — the position. */
export interface HintHeldCopy extends GoalCopy {
  /** Null for **another piece of the same pass** marked *In collection* and not saved yet. */
  itemId: string | null;
  itemNo: number | null;
  hasFaults: boolean;
  /** A saved copy of the very stamp being taken in — what the *Replaces* picker offers (ADR-0070). */
  replaceable: boolean;
  /** The old side of an open replacement pair: on its way out, so it is not compared. */
  beingReplaced?: boolean;
}

/** Another goal the stamp has a position in — a swap must not worsen it. */
export interface HintOtherGoal {
  name: string;
  standard: GoalStandard;
}

export type GoalHintAction =
  /** Set the *In collection* chip. */
  | { kind: "to_collection" }
  /** Record the replacement pair as the *Replaces* button does; `choose` opens its picker instead,
   *  because more than one held copy could be replaced. */
  | { kind: "replace"; itemId: string; choose: boolean }
  /** Open the comparison with the held copies. */
  | { kind: "compare" };

export type GoalHintKind =
  | "missing"
  | "better"
  | "kept"
  | "same"
  | "worse"
  | "not_comparable"
  | "no_condition"
  /** The goal has format rows and the copy's format is in none that applies to this stamp (#3173). */
  | "format_not_collected";

export interface GoalHint {
  kind: GoalHintKind;
  /** The held copy the line speaks about — the best one comparable, or the one that is not. */
  against: HintHeldCopy | null;
  /** What decided *better* or *worse*: the certificate requirement, or the tier. */
  by: "certificate" | "tier" | null;
  /** Why the copies are not compared. */
  reason: "format" | "candidate_set" | "off_list_held" | "off_list_incoming" | null;
  /** At the same tier: what still tells the two apart. */
  remark: "incoming_faults" | "held_faults" | "stronger_certificate" | null;
  /** With no condition picked: the conditions that would rank above the held copy, best first. */
  betterConditionIds: string[];
  /** What the goal's ladder asks of the copy in hand at its value. */
  certificate: CertificateRequirement;
  action: GoalHintAction | null;
  /** The held copy *Keep mine* would mark — offered with every proposal to replace. */
  keepMineItemId: string | null;
  /** The other goal a replacement would worsen, which is why none is offered. */
  worsens: string | null;
  /** The format row the copy in hand is read in; null under *Any format* — and for
   *  *format_not_collected*, where it is in none. */
  rowId: FormatRowId;
  /** For *format_not_collected*: the rows the goal does collect for this stamp, in its order — empty
   *  when the stamp's lines collect it in none of them. */
  collectedRowIds: FormatRowId[];
  /** For *format_not_collected*: some row of the goal holds the format, only not for this stamp. */
  collectedElsewhere: boolean;
}

const NO_REQUIREMENT: CertificateRequirement = { kind: "none" };

/** How high on the ladder a status stands: the index of the highest step naming it, -1 for none. */
function ladderRank(standard: GoalStandard, statusId: string | null): number {
  if (statusId === null) return -1;
  const steps = ladderSteps(standard.ladder);
  let rank = -1;
  steps.forEach((step, i) => {
    if (step.certificateStatusIds.includes(statusId)) rank = i;
  });
  return rank;
}

/**
 * **What the goal says about the copy in hand.**
 *
 * - Nothing that counts is held for the position: *missing* — offer *To collection*.
 * - Otherwise the copy is compared with the **best held copy of its own format** (`bestCopy`):
 *   *better* (offer *Replace*, with *Keep mine*), *same tier* (a remark on faults or on a stronger
 *   certificate; offer *Compare*), or *worse* (nothing to offer).
 * - A condition off the goal's list, a copy with a candidate set, or only copies of another format:
 *   *not compared* — offer *Compare*.
 * - No condition picked yet: what is held, and which conditions would be better.
 * - A held copy marked *keep this one* is never proposed for replacement.
 * - *Replace* is offered only against a copy the picker offers (a saved copy of the same stamp), and
 *   only when the swap worsens **no other goal** the stamp has a position in.
 *
 * Copies being replaced are left out; another piece of the same pass (no `itemId`) stands as a held
 * copy, so three copies of a missing stamp do not all read *missing*.
 */
export function goalHint(input: {
  standard: GoalStandard;
  incoming: HintIncoming;
  held: readonly HintHeldCopy[];
  others?: readonly HintOtherGoal[];
  /** The format rows that apply at the position (its lines' choice, #3173); absent is every row of
   *  the goal. Not read under *Any format*. */
  rows?: readonly FormatRowId[];
}): GoalHint {
  const { standard, incoming } = input;
  const formats = standard.formats ?? null;
  let row: FormatRowId = null;
  let inRow: (copy: HintHeldCopy) => boolean = () => true;
  if (formats !== null) {
    const applying = input.rows ?? goalFormatRowIds(formats);
    const incomingRow = formatRowOf(formats, incoming.formatId);
    if (incomingRow === undefined || incomingRow === null || !applying.includes(incomingRow)) {
      return {
        kind: "format_not_collected",
        against: null,
        by: null,
        reason: null,
        remark: null,
        betterConditionIds: [],
        certificate: NO_REQUIREMENT,
        action: null,
        keepMineItemId: null,
        worsens: null,
        rowId: null,
        collectedRowIds: [...applying],
        collectedElsewhere: incomingRow !== undefined,
      };
    }
    row = incomingRow;
    inRow = (copy) => formatRowOf(formats, copy.formatId) === incomingRow;
  }
  const held = input.held.filter((c) => !c.beingReplaced && inRow(c));
  const counting = held.filter((c) => judgeCopy(standard, c).counts);
  const offList = held.filter((c) => !judgeCopy(standard, c).counts);

  const base: GoalHint = {
    kind: "missing",
    against: null,
    by: null,
    reason: null,
    remark: null,
    betterConditionIds: [],
    certificate: NO_REQUIREMENT,
    action: null,
    keepMineItemId: null,
    worsens: null,
    rowId: row,
    collectedRowIds: [],
    collectedElsewhere: false,
  };
  const compare = (against: HintHeldCopy | null): GoalHintAction | null =>
    against?.itemId ? { kind: "compare" } : null;

  // ── No condition yet: what is held, and what would be better ─────────────────
  if (incoming.conditionId === null) {
    if (counting.length === 0 && offList.length === 0) {
      return { ...base, kind: "missing", action: { kind: "to_collection" } };
    }
    if (counting.length === 0) {
      return { ...base, kind: "not_comparable", against: offList[0], reason: "off_list_held" };
    }
    const against = bestCopy(standard, counting, incoming.formatId).best ?? counting[0];
    return {
      ...base,
      kind: "no_condition",
      against,
      betterConditionIds:
        standard.preset && against.conditionId
          ? higherConditions(standard.preset, against.conditionId)
          : [],
    };
  }

  const copy: GoalCopy = {
    conditionId: incoming.conditionId,
    certificateStatusId: incoming.certificateStatusId,
    formatId: incoming.formatId,
    keepThisOne: false,
    value: incoming.value,
  };
  const certificate = certificateRequirement(
    standard.ladder,
    incoming.value,
    incoming.certificateStatusId
  );
  const withCertificate = { ...base, certificate };

  if (judgeCopy(standard, copy).offList) {
    const against = counting[0] ?? offList[0] ?? null;
    return {
      ...withCertificate,
      kind: "not_comparable",
      against,
      reason: "off_list_incoming",
      action: compare(against),
    };
  }
  if (counting.length === 0) {
    if (offList.length > 0) {
      return {
        ...withCertificate,
        kind: "not_comparable",
        against: offList[0],
        reason: "off_list_held",
        action: compare(offList[0]),
      };
    }
    return { ...withCertificate, kind: "missing", action: { kind: "to_collection" } };
  }

  const { best, notCompared } = bestCopy(standard, counting, incoming.formatId);
  if (!best) {
    const against = notCompared[0] ?? counting[0];
    return {
      ...withCertificate,
      kind: "not_comparable",
      against,
      reason: notCompared[0] ? (notCompared[0].candidateSet ? "candidate_set" : "off_list_held") : "format",
      action: compare(against),
    };
  }

  const comparison = compareCopies(standard, copy, best);
  if (comparison.result === "worse") {
    return { ...withCertificate, kind: "worse", against: best, by: comparison.by };
  }
  if (comparison.result === "same") {
    const remark =
      incoming.hasFaults && !best.hasFaults
        ? "incoming_faults"
        : !incoming.hasFaults && best.hasFaults
          ? "held_faults"
          : ladderRank(standard, incoming.certificateStatusId) > ladderRank(standard, best.certificateStatusId)
            ? "stronger_certificate"
            : null;
    return { ...withCertificate, kind: "same", against: best, remark, action: compare(best) };
  }
  if (comparison.result === "not_comparable") {
    return {
      ...withCertificate,
      kind: "not_comparable",
      against: best,
      reason: comparison.reason === "off_list" ? "off_list_held" : comparison.reason,
      action: compare(best),
    };
  }

  // ── Better ───────────────────────────────────────────────────────────────────
  if (best.keepThisOne) {
    return { ...withCertificate, kind: "kept", against: best, by: comparison.by };
  }
  const better: GoalHint = { ...withCertificate, kind: "better", against: best, by: comparison.by };
  if (!best.itemId || !best.replaceable) {
    // Another piece of this pass, or a copy of another stamp of the tree: nothing the *Replaces*
    // button could record — the collector compares and decides.
    return { ...better, action: compare(best) };
  }
  const worsened = (input.others ?? []).find((other) => {
    const result = compareCopies(other.standard, copy, best).result;
    return result === "worse" || result === "not_comparable";
  });
  if (worsened) return { ...better, action: compare(best), worsens: worsened.name };
  const replaceableCount = counting.filter(
    (c) =>
      c.itemId !== null &&
      c.replaceable &&
      !c.keepThisOne &&
      compareCopies(standard, copy, c).result === "better"
  ).length;
  return {
    ...better,
    action: { kind: "replace", itemId: best.itemId, choose: replaceableCount > 1 },
    keepMineItemId: best.itemId,
  };
}

// ── In words ─────────────────────────────────────────────────────────────────

/** The names the sentences are written with. */
export interface GoalHintNames {
  /** A condition as the holdings line abbreviates it: `MNH`. */
  condition: (conditionId: string) => string;
  certificateStatus: (statusId: string) => string;
  /** A threshold in the collection's base currency: `1,000 PLN`. */
  amount: (value: number) => string;
  /** A copy's number: `#123`. */
  itemNo: (itemNo: number) => string;
  /** A copy's format by name — `Block of 4`, `Single` for null (#3173). */
  format?: (formatId: FormatId) => string;
  /** A goal's format row by its short name — `Pair` (#3173). */
  formatRow?: (rowId: string) => string;
}

/** A held copy as the line names it. */
function ref(copy: HintHeldCopy, names: GoalHintNames): string {
  return copy.itemNo !== null ? names.itemNo(copy.itemNo) : "another piece of this batch";
}

function inCondition(copy: HintHeldCopy, names: GoalHintNames): string {
  return copy.conditionId ? ` (${names.condition(copy.conditionId)})` : "";
}

/** `a`, `a or b`, `a, b or c`. */
function anyOf(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}`;
}

/**
 * The hint as it is written after the goal's name: the line itself, and — when the copy's value
 * calls for a certificate it lacks, or cannot be checked — a second sentence about the certificate.
 */
export function goalHintText(
  hint: GoalHint,
  incoming: Pick<HintIncoming, "conditionId" | "certificateStatusId"> & { formatId?: FormatId },
  names: GoalHintNames
): { line: string; certificate: string | null } {
  const against = hint.against;
  const who = against ? ref(against, names) : "";
  let line: string;
  switch (hint.kind) {
    case "missing":
      line = "missing from the collection";
      break;
    case "better":
      line =
        hint.by === "certificate"
          ? `better than ${who}: has the required certificate`
          : `better than ${who}${against ? inCondition(against, names) : ""}, worth replacing`;
      if (hint.worsens) line += ` — but replacing it would worsen the goal “${hint.worsens}”`;
      break;
    case "kept":
      line = `${who}${against ? inCondition(against, names) : ""} is marked keep this one, so no replacement is proposed`;
      break;
    case "same":
      line = `same tier as ${who}`;
      if (hint.remark === "incoming_faults") line += "; this copy has faults";
      else if (hint.remark === "held_faults") line += `; ${who} has faults`;
      else if (hint.remark === "stronger_certificate") line += "; this copy has the stronger certificate";
      break;
    case "worse":
      line = `you hold a better one: ${who}${against ? inCondition(against, names) : ""}`;
      break;
    case "no_condition": {
      const better = hint.betterConditionIds.map(names.condition);
      line = `in collection: ${who}${against?.conditionId ? ` ${names.condition(against.conditionId)}` : ""}`;
      if (better.length > 0) line += `. Better would be: ${better.join(", ")}`;
      break;
    }
    case "not_comparable":
      if (hint.reason === "off_list_incoming") {
        line = `${incoming.conditionId ? names.condition(incoming.conditionId) : "this condition"} is not on this goal's list`;
        if (against) line += `: compare with ${who} yourself`;
      } else if (hint.reason === "off_list_held") {
        line = `${who}${against ? inCondition(against, names) : ""} is not on this goal's list: compare yourself`;
      } else if (hint.reason === "candidate_set") {
        line = `${who} is not settled between several stamps: compare yourself`;
      } else {
        line = `${who} is in another format: compare yourself`;
      }
      break;
    case "format_not_collected": {
      const format = names.format?.(incoming.formatId ?? null) ?? "this format";
      const rows = hint.collectedRowIds
        .filter((id): id is string => id !== null)
        .map((id) => names.formatRow?.(id) ?? id);
      line = hint.collectedElsewhere
        ? rows.length > 0
          ? `collected here as ${anyOf(rows)} only, not as ${format}`
          : `${format} is not collected for this stamp`
        : `${format} is not a format this goal collects`;
      break;
    }
  }

  let certificate: string | null = null;
  if (hint.certificate.kind === "not_checked") {
    certificate = "No price: certificate requirement not checked";
  } else if (hint.certificate.kind === "required" && !hint.certificate.met) {
    const statuses = anyOf(hint.certificate.acceptedStatusIds.map(names.certificateStatus));
    certificate = `requires ${statuses} from ${names.amount(hint.certificate.step.minValue)}; ${
      incoming.certificateStatusId ? "this copy's certificate does not meet it" : "this copy has none"
    }`;
  }
  return { line, certificate };
}

/** Whether a goal's ladder reaches the copy's value — the certificate field is then shown outright
 *  rather than folded under *More details* (#3017). */
export function certificateAsked(standard: GoalStandard, value: number | null): boolean {
  return certificateRequirement(standard.ladder, value, null).kind === "required";
}

// ── The piece as a form holds it ─────────────────────────────────────────────

/** The piece in hand as the form holds it; blank strings are *not picked* / *none* / *single*. */
export interface HintForm {
  conditionId: string;
  certificateStatusId: string;
  formatId: string;
  hasFaults: boolean;
  /** The figure in the step's catalogue value field, in the catalogue's own currency (#593). */
  typed?: { amount: string; currency: string | null };
}

/**
 * The value a threshold is compared with for the piece in hand: the figure typed in the step when it
 * is the plain price (no certificate chosen — the field is the price *with* the chosen certificate
 * otherwise), else what is on file for the condition. Null is no price.
 */
export function incomingThresholdValue(stamp: IntakeHintStamp, form: HintForm): number | null {
  if (!form.conditionId) return null;
  const typed = form.typed;
  if (typed && !form.certificateStatusId && typed.amount.trim() !== "" && stamp.catalogue) {
    const amount = Number(normalizeDecimalInput(typed.amount));
    const sameCurrency = typed.currency === null || typed.currency === stamp.catalogue.currency;
    if (Number.isFinite(amount) && amount >= 0 && sameCurrency && stamp.catalogue.rate !== null) {
      return Math.round(amount * stamp.catalogue.rate * 100) / 100;
    }
  }
  return stamp.values[form.conditionId] ?? null;
}

/**
 * Whether a goal that covers the stamp asks for a certificate at the piece's value — the step then
 * shows the certificate field outright rather than folded under *More details* (#3017).
 */
export function goalsAskCertificate(
  hints: IntakeGoalHints | undefined,
  stampId: string | null,
  form: HintForm
): boolean {
  const stamp = stampId ? hints?.stamps[stampId] : undefined;
  if (!hints || !stamp) return false;
  const value = incomingThresholdValue(stamp, form);
  return stamp.goals.some((g) => {
    const goal = hints.goals.find((x) => x.id === g.goalId);
    if (!goal) return false;
    // A goal that does not collect the piece's format there asks nothing of it (#3173).
    const formats = goal.standard.formats ?? null;
    if (formats !== null) {
      const row = formatRowOf(formats, form.formatId || null);
      if (row === undefined || !g.rows.includes(row)) return false;
    }
    return certificateAsked(goal.standard, value);
  });
}
