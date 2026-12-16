// What the agent API says about the collecting goals (#3132; ADR-0087): the two vocabularies, the
// goal status on a stamp and on a copy, a goal's positions, the *To certify* list and the match
// read. Projections only.
//
// **No rule is decided here.** A status is the desk's goal mark (`goalMarkReading`, #3128), a
// match is the intake hint's rule fed a line (`goalLineReadings`, #3130, over `goalHint`, #3126),
// a *To certify* row is the work list's own (#3127). This module turns their answers — ids — into
// the names the agent was told to send, and drops what says nothing (`compact`).
//
// Pure, like every projection beside it (`agent-api.md`, *The module layout is the Prisma-free
// split*): the reads are in `operations/goals.ts`.

import type { CertificateRequirement, LadderStep } from "../collecting-goal-certificate-rules";
import { formatRowName, type GoalFormatRow } from "../collecting-goal-format-rules";
import type { GoalLineReading, GoalLineVerdict } from "../collecting-goal-line-rules";
import type { PositionStatus } from "../collecting-goal-judging-rules";
import { roundAmount } from "../decimal-input";
import type { AgentGoalAlbum } from "./album-reads";
import { catalogLabels, compact } from "./collection-reads";
import { invalidRequest } from "./errors";
import type { CatalogLabelRow } from "./collection-reads";
import type {
  CertificateRequirementSetVocabularyEntry,
  CollectingGoalVocabularyEntry,
  ConditionPriorityVocabularyEntry,
} from "./vocabulary";

/**
 * How the two **null** values of a stated line are spelled: no certificate, and a single.
 *
 * A null `certificateStatusId` is *no certificate* (#515) and a null `formatId` is the single
 * (ADR-0020); neither has a dictionary row, so neither has a name to send back.
 *
 * **The parentheses are load-bearing.** Nothing stops a collector naming a certificate status
 * literally `No certificate`, and a bare word would then be indistinguishable from that row's own
 * name. A parenthesised phrase is not a name any of these dictionaries can hold.
 */
export const NO_CERTIFICATE = "(no certificate)";
export const SINGLE_FORMAT = "(single)";

/** The dictionaries a goal's ids are read through — the vocabulary the agent was told to send. */
export interface GoalNames {
  readonly conditions: ReadonlyMap<string, string>;
  readonly certificateStatuses: ReadonlyMap<string, string>;
  readonly formats: ReadonlyMap<string, string>;
}

/** An id as its name; an id the dictionary no longer holds is stated as itself rather than lost. */
function named(names: ReadonlyMap<string, string>, id: string): string {
  return names.get(id) ?? id;
}

function nonEmpty<T>(list: readonly T[]): T[] | undefined {
  return list.length > 0 ? [...list] : undefined;
}

/** An amount in the collection's base currency, as every figure on this surface is written. */
export function goalAmount(value: number): string {
  return roundAmount(value);
}

// ── The vocabulary ───────────────────────────────────────────────────────────

/** A preset as `condition-presets.ts` reads it, narrowed to what is published. */
export interface ConditionPriorityRow {
  readonly id: string;
  readonly name: string;
  readonly tiers: readonly (readonly string[])[];
  readonly goodEnoughTiers: number | null;
}

/**
 * One condition priority preset: its tiers, best first, each the conditions of equal standing **by
 * name** — a tier of ids would have to be joined to `conditions` before a model could read it, and
 * a condition's name is what every operation takes.
 *
 * `goodEnoughTiers` is always a number: a preset whose line was never moved counts every tier.
 */
export function conditionPriorityEntry(
  row: ConditionPriorityRow,
  conditions: ReadonlyMap<string, string>
): ConditionPriorityVocabularyEntry {
  return {
    id: row.id,
    name: row.name,
    tiers: row.tiers.map((tier) => tier.map((id) => named(conditions, id))),
    goodEnoughTiers: row.goodEnoughTiers ?? row.tiers.length,
  };
}

/** A goal as `collecting-goals.ts` reads it, narrowed to what is published. */
export interface CollectingGoalRow {
  readonly id: string;
  readonly name: string;
  readonly paused: boolean;
  readonly presetId: string | null;
  /** The certificate requirement set's name (#3171); null when the goal keeps its own ladder. */
  readonly certPresetName?: string | null;
  readonly checklistKinds: readonly string[];
  readonly lines: readonly {
    /** The stored line's id — what `get_completeness_report`'s `line` takes. */
    readonly id?: string;
    readonly areaId: string;
    readonly yearFrom: number | null;
    readonly yearTo: number | null;
    readonly except: boolean;
    readonly checklistKinds: readonly string[] | null;
    /** The line's own format rows by id (#3173); null is *as the goal*. */
    readonly formatRowIds?: readonly string[] | null;
  }[];
  readonly ladder: readonly LadderStep[];
  /** The goal's format rows (#3173); null is *Any format*. */
  readonly formats?: readonly GoalFormatRow[] | null;
}

export interface CollectingGoalNames {
  readonly presets: ReadonlyMap<string, string>;
  readonly areas: ReadonlyMap<string, string>;
  readonly certificateStatuses: ReadonlyMap<string, string>;
  /** The collection's formats by id; a single has no row and is `(single)`. */
  readonly formats?: ReadonlyMap<string, string>;
}

/** A goal's format row by its name — the formats it holds joined with *or*: `Horizontal pair or
 *  Vertical pair`; a single is {@link SINGLE_FORMAT}, as everywhere on this surface (#3173). What
 *  `list_goal_positions`' `format` takes. */
export function goalRowName(row: GoalFormatRow, formats: ReadonlyMap<string, string> | undefined): string {
  return formatRowName(row, (id) => (id === null ? SINGLE_FORMAT : (formats?.get(id) ?? id)));
}

/**
 * One collecting goal. `paused` is stated only on a paused goal, and `conditionPriority` only on a
 * goal that names a preset — a goal with none collects a stamp in any condition. A scope line
 * carries its `areaId` beside the name because an area's name is not unique across the tree.
 * `albums` — the albums made from the goal (#3264) — is stated only on a goal that has one.
 */
export function collectingGoalEntry(
  row: CollectingGoalRow,
  names: CollectingGoalNames,
  albums: readonly AgentGoalAlbum[] = []
): CollectingGoalVocabularyEntry {
  const rows = row.formats ?? null;
  const rowName = new Map((rows ?? []).map((r) => [r.id, goalRowName(r, names.formats)]));
  return compact({
    id: row.id,
    name: row.name,
    paused: row.paused ? (true as const) : undefined,
    conditionPriority: row.presetId === null ? undefined : named(names.presets, row.presetId),
    checklistKinds: [...row.checklistKinds],
    scope: row.lines.map((line) =>
      compact({
        lineId: line.id,
        areaId: line.areaId,
        area: named(names.areas, line.areaId),
        yearFrom: line.yearFrom ?? undefined,
        yearTo: line.yearTo ?? undefined,
        except: line.except ? (true as const) : undefined,
        checklistKinds: line.checklistKinds === null ? undefined : [...line.checklistKinds],
        formats:
          rows === null || line.formatRowIds == null
            ? undefined
            : line.formatRowIds.flatMap((id) => (rowName.has(id) ? [rowName.get(id)!] : [])),
      })
    ),
    certificateRequirements: row.certPresetName ?? undefined,
    formats:
      rows === null
        ? undefined
        : rows.map((r) => ({
            id: r.id,
            name: rowName.get(r.id)!,
            formats: r.formatIds.map((id) => (id === null ? SINGLE_FORMAT : named(names.formats ?? new Map(), id))),
          })),
    certificateLadder: row.ladder.map((step) => ({
      fromValue: goalAmount(step.minValue),
      certificates: step.certificateStatusIds.map((id) => named(names.certificateStatuses, id)),
    })),
    albums: albums.length > 0 ? albums : undefined,
  });
}

/** A certificate requirement set as `certificate-presets.ts` reads it, narrowed to what is published. */
export interface CertificateRequirementSetRow {
  readonly id: string;
  readonly name: string;
  readonly ladder: readonly LadderStep[];
}

/** One certificate requirement set (#3171, #3177): its ladder, the statuses by name. */
export function certificateRequirementSetEntry(
  row: CertificateRequirementSetRow,
  certificateStatuses: ReadonlyMap<string, string>
): CertificateRequirementSetVocabularyEntry {
  return {
    id: row.id,
    name: row.name,
    certificateLadder: row.ladder.map((step) => ({
      fromValue: goalAmount(step.minValue),
      certificates: step.certificateStatusIds.map((id) => named(certificateStatuses, id)),
    })),
  };
}

/**
 * **The format row a read of a goal is narrowed to** (#3173). A goal of *Any format* has one
 * reading per stamp and takes no `format`. A goal collecting by format reads each row apart: `format`
 * names one — by its id, by its name in the vocabulary (`Horizontal pair or Vertical pair`), or by
 * any format in it (`Vertical pair`, `(single)`) — and may be left out only when the goal has a
 * single row. The refusals list the rows' names, so the agent corrects itself in one turn.
 */
export function resolveGoalRow(
  goal: { readonly name: string; readonly formats: readonly GoalFormatRow[] | null },
  value: string | null,
  formats: ReadonlyMap<string, string>
): GoalFormatRow | null {
  const rows = goal.formats;
  if (rows === null) {
    if (value === null) return null;
    throw invalidRequest(`The goal “${goal.name}” collects any format: leave out \`format\`.`);
  }
  const names = rows.map((row) => goalRowName(row, formats));
  if (value === null) {
    if (rows.length === 1) return rows[0];
    throw invalidRequest(
      `The goal “${goal.name}” collects by format, each row apart: name one in \`format\`.`,
      names
    );
  }
  const wanted = value.trim().toLocaleLowerCase();
  const formatName = (id: string | null) => (id === null ? SINGLE_FORMAT : (formats.get(id) ?? id));
  const row =
    rows.find((r) => r.id === value.trim()) ??
    rows.find((r, i) => names[i].toLocaleLowerCase() === wanted) ??
    rows.find((r) => r.formatIds.some((id) => formatName(id).toLocaleLowerCase() === wanted)) ??
    (wanted === "single" ? rows.find((r) => r.formatIds.includes(null)) : undefined);
  if (!row) {
    throw invalidRequest(`The goal “${goal.name}” has no format row “${value.trim()}”.`, names);
  }
  return row;
}

// ── The certificate requirement ──────────────────────────────────────────────

/**
 * What a goal's certificate ladder asks at a value, and whether it is answered. **Absent where
 * nothing is asked** — no ladder, or a value below its lowest threshold.
 *
 * `not_checked` is its own state and never a value of nought: the stamp has no catalogue price in
 * that condition, so no threshold could be compared with anything (the owner, 2026-12-13, #3123).
 */
export interface AgentGoalCertificate {
  readonly state: "met" | "unmet" | "not_checked";
  /** The certificate statuses that answer it — the step reached and every higher one. */
  readonly accepted?: string[];
  /** The threshold reached, in the collection's base currency. */
  readonly fromValue?: string;
  /** The stamp's catalogue value in the copy's condition — what the threshold was compared with. */
  readonly value?: string;
  /** The year of the older catalogue edition `value` was read on, because the primary catalogue's
   *  latest edition has no figure there (#3207). Absent when it is the latest edition's. */
  readonly valueEdition?: number;
}

export function goalCertificate(
  requirement: CertificateRequirement,
  value: number | null,
  certificateStatuses: ReadonlyMap<string, string>,
  /** The older edition `value` was read on (#3207); null or absent on the latest edition. */
  valueEdition: number | null = null
): AgentGoalCertificate | undefined {
  if (requirement.kind === "none") return undefined;
  if (requirement.kind === "not_checked") return { state: "not_checked" };
  return compact({
    state: requirement.met ? ("met" as const) : ("unmet" as const),
    accepted: requirement.acceptedStatusIds.map((id) => named(certificateStatuses, id)),
    fromValue: goalAmount(requirement.step.minValue),
    value: value === null ? undefined : goalAmount(value),
    valueEdition: value === null || valueEdition === null ? undefined : valueEdition,
  });
}

// ── The goal status on a stamp and on a copy ─────────────────────────────────

/** The desk's goal mark of one stamp in one goal (`StampGoalMark`), narrowed to what is read. */
export interface GoalMarkRow {
  readonly goalId: string;
  readonly goalName: string;
  readonly positionId: string;
  /** The goal's format row the mark is read in, by name; null under *Any format* (#3173). */
  readonly rowName: string | null;
  /** The formats of that row — a single is null inside the list; null is every format. */
  readonly rowFormatIds: readonly (string | null)[] | null;
  readonly status: PositionStatus;
  readonly servingItemId: string | null;
  readonly servingItemNo: number | null;
  readonly kept: boolean;
  readonly conditionId: string | null;
  readonly betterConditionIds: readonly string[];
  readonly certificate: CertificateRequirement;
  readonly value: number | null;
  /** The older edition `value` was read on (#3207); null on the latest edition. */
  readonly valueEdition: number | null;
}

/** What one goal says of one stamp. */
export interface AgentStampGoal {
  readonly goalId: string;
  readonly goal: string;
  /** The goal's format row the status is read in — `Horizontal pair or Vertical pair` — on a goal
   *  that collects by format (#3173), which says one entry per row applying to the stamp. Absent
   *  under *Any format*, where one entry speaks for every format. */
  readonly format?: string;
  /** `missing`, `below_line`, `without_certificate` or `fine`. */
  readonly status: PositionStatus;
  /** The position a copy of this stamp answers when that is **another stamp** — the one above a
   *  variant no counted checklist names. Absent when the stamp is its own position. */
  readonly positionStampId?: string;
  /** The copy serving the goal at the position. Absent while it is missing. */
  readonly servingCopyId?: string;
  readonly servingItemNo?: number;
  /** The serving copy is marked *keep this one*: the goal reads *fine* and looks for nothing. */
  readonly keepThisOne?: true;
  /** The serving copy's condition. */
  readonly condition?: string;
  /** The conditions the goal is looking for here, best first: on a missing position those on or
   *  above the *good enough* line, on a held one those in a higher tier than the copy held. */
  readonly lookingFor?: string[];
  /** What the ladder asks of the serving copy. */
  readonly certificate?: AgentGoalCertificate;
}

export function stampGoal(stampId: string, mark: GoalMarkRow, names: GoalNames): AgentStampGoal {
  return compact({
    goalId: mark.goalId,
    goal: mark.goalName,
    format: mark.rowName ?? undefined,
    status: mark.status,
    positionStampId: mark.positionId === stampId ? undefined : mark.positionId,
    servingCopyId: mark.servingItemId ?? undefined,
    servingItemNo: mark.servingItemNo ?? undefined,
    keepThisOne: mark.kept ? (true as const) : undefined,
    condition: mark.conditionId === null ? undefined : named(names.conditions, mark.conditionId),
    lookingFor: nonEmpty(mark.betterConditionIds.map((id) => named(names.conditions, id))),
    certificate: goalCertificate(mark.certificate, mark.value, names.certificateStatuses, mark.valueEdition),
  });
}

/** What one goal says of the stamp a copy is of, told from the copy's side. */
export interface AgentCopyGoal extends Omit<AgentStampGoal, "servingCopyId" | "servingItemNo"> {
  /** **This** copy is the one serving the goal. */
  readonly serves?: true;
  /** Another copy serves it. Absent when this one does, and while the position is missing. */
  readonly servingCopyId?: string;
  readonly servingItemNo?: number;
}

/**
 * Whether a goal's mark speaks for a copy: under *Any format* every mark does; a goal collecting by
 * format speaks for a copy only in the row its format is in (#3173) — a block says nothing of a
 * goal of singles and pairs, as a copy outside its scope says nothing.
 */
export function markSpeaksForCopy(mark: Pick<GoalMarkRow, "rowFormatIds">, formatId: string | null): boolean {
  return mark.rowFormatIds === null || mark.rowFormatIds.includes(formatId);
}

export function copyGoal(copy: { readonly id: string; readonly stampId: string }, mark: GoalMarkRow, names: GoalNames): AgentCopyGoal {
  const { servingCopyId, servingItemNo, ...rest } = stampGoal(copy.stampId, mark, names);
  if (servingCopyId === copy.id) return { ...rest, serves: true };
  return compact({ ...rest, servingCopyId, servingItemNo });
}

// ── A goal's positions ───────────────────────────────────────────────────────

/** A copy held in the collection for a position, as the goal judged it. */
export interface GoalHeldCopyRow {
  readonly itemId: string;
  readonly itemNo: number;
  readonly stampId: string;
  readonly conditionId: string | null;
  readonly certificateStatusId: string | null;
  readonly formatId: string | null;
  readonly keepThisOne: boolean;
  readonly judgement: { readonly offList: boolean };
}

export interface AgentGoalHeldCopy {
  readonly copyId: string;
  readonly itemNo: number;
  /** The copy's own stamp when it is a **variant under** the position's stamp. */
  readonly stampId?: string;
  readonly condition?: string;
  /** Absent on a copy with no certificate. */
  readonly certificate?: string;
  /** Absent on a single. */
  readonly format?: string;
  /** The copy the position's status is read from. */
  readonly serves?: true;
  readonly keepThisOne?: true;
  /** Its condition is not on the goal's list: held, and not counted by this goal. */
  readonly offList?: true;
}

export interface GoalPositionRow {
  readonly stampId: string;
  readonly stampNo: number;
  readonly name: string | null;
  readonly issuedYear: number | null;
  readonly issueName: string | null;
  readonly issueYear: number | null;
  readonly status: PositionStatus;
  readonly copies: readonly GoalHeldCopyRow[];
  readonly servingItemId: string | null;
  readonly betterConditionIds: readonly string[];
  readonly certificate: CertificateRequirement;
  readonly value: number | null;
  /** The older edition `value` was read on (#3207); null on the latest edition. */
  readonly valueEdition: number | null;
}

/** One position of a goal: the stamp, its status, and what is held in the collection for it. */
export interface AgentGoalPosition {
  readonly stampId: string;
  readonly stampNo: number;
  readonly stamp?: string;
  readonly issuedYear?: number;
  readonly catalogNumbers: string[];
  readonly area?: string;
  readonly issue?: string;
  readonly issueYear?: number;
  readonly status: PositionStatus;
  /** Every copy held in the collection for the position, the oldest first. Empty while missing. */
  readonly held: AgentGoalHeldCopy[];
  readonly lookingFor?: string[];
  readonly certificate?: AgentGoalCertificate;
  readonly path: string;
}

export function goalPosition(
  row: GoalPositionRow,
  context: {
    readonly catalogNumbers: readonly CatalogLabelRow[];
    readonly area: string | null;
    readonly path: string;
    readonly names: GoalNames;
  }
): AgentGoalPosition {
  const { names } = context;
  return compact({
    stampId: row.stampId,
    stampNo: row.stampNo,
    stamp: row.name ?? undefined,
    issuedYear: row.issuedYear ?? undefined,
    catalogNumbers: catalogLabels(context.catalogNumbers),
    area: context.area ?? undefined,
    issue: row.issueName ?? undefined,
    issueYear: row.issueYear ?? undefined,
    status: row.status,
    held: row.copies.map((copy) =>
      compact({
        copyId: copy.itemId,
        itemNo: copy.itemNo,
        stampId: copy.stampId === row.stampId ? undefined : copy.stampId,
        condition: copy.conditionId === null ? undefined : named(names.conditions, copy.conditionId),
        certificate:
          copy.certificateStatusId === null
            ? undefined
            : named(names.certificateStatuses, copy.certificateStatusId),
        format: copy.formatId === null ? undefined : named(names.formats, copy.formatId),
        serves: copy.itemId === row.servingItemId ? (true as const) : undefined,
        keepThisOne: copy.keepThisOne ? (true as const) : undefined,
        offList: copy.judgement.offList ? (true as const) : undefined,
      })
    ),
    lookingFor: nonEmpty(row.betterConditionIds.map((id) => named(names.conditions, id))),
    certificate: goalCertificate(row.certificate, row.value, names.certificateStatuses, row.valueEdition),
    path: context.path,
  });
}

// ── To certify ───────────────────────────────────────────────────────────────

/** A copy in the collection whose value calls for a certificate it lacks, in one goal. */
export interface AgentGoalToCertify {
  readonly goalId: string;
  readonly goal: string;
  readonly copyId: string;
  readonly itemNo: number;
  readonly stampId: string;
  readonly stamp?: string;
  readonly catalogNumbers: string[];
  readonly condition?: string;
  /** The certificate the copy carries, which does not answer the step. Absent with none. */
  readonly certificate?: string;
  readonly format?: string;
  readonly location?: string;
  readonly locationRef?: string;
  /** The stamp's catalogue value in the copy's condition, in base currency. */
  readonly value: string;
  /** The year of the older catalogue edition `value` was read on, because the primary catalogue's
   *  latest edition has no figure there (#3207). Absent when it is the latest edition's. */
  readonly valueEdition?: number;
  /** The threshold it reached. */
  readonly fromValue: string;
  /** The certificate statuses that would answer it. */
  readonly accepted: string[];
}

export interface GoalToCertifyRow {
  readonly goal: { readonly id: string; readonly name: string };
  readonly value: number;
  readonly valueEdition: number | null;
  readonly minValue: number;
  readonly acceptedStatusIds: readonly string[];
}

/** The copy as `list_holdings` states it — one copy, one spelling. */
export interface ToCertifyCopy {
  readonly copyId: string;
  readonly itemNo: number;
  readonly stampId: string;
  readonly stamp?: string;
  readonly catalogNumbers: string[];
  readonly condition?: string;
  readonly certificate?: string;
  readonly format?: string;
  readonly location?: string;
  readonly locationRef?: string;
}

export function goalToCertify(
  row: GoalToCertifyRow,
  copy: ToCertifyCopy,
  certificateStatuses: ReadonlyMap<string, string>
): AgentGoalToCertify {
  return compact({
    goalId: row.goal.id,
    goal: row.goal.name,
    copyId: copy.copyId,
    itemNo: copy.itemNo,
    stampId: copy.stampId,
    stamp: copy.stamp,
    catalogNumbers: copy.catalogNumbers,
    condition: copy.condition,
    certificate: copy.certificate,
    format: copy.format,
    location: copy.location,
    locationRef: copy.locationRef,
    value: goalAmount(row.value),
    valueEdition: row.valueEdition ?? undefined,
    fromValue: goalAmount(row.minValue),
    accepted: row.acceptedStatusIds.map((id) => named(certificateStatuses, id)),
  });
}

// ── The match read ───────────────────────────────────────────────────────────

/**
 * What taking the material would do at the goal's position — the intake hint's outcomes (#3126):
 * `fills` a missing position; `better` than the best copy held; the `same` tier; `lower` than the
 * copy held; `kept` — it would rank above the copy held, which is marked *keep this one*, so the
 * goal looks for nothing; `not_compared` — see `reason`; `format_not_collected` — the goal has
 * format rows and collects the stamp in none holding the stated format (#3173).
 */
export type AgentGoalOutcome =
  | "fills"
  | "better"
  | "same"
  | "lower"
  | "kept"
  | "not_compared"
  | "format_not_collected";

const OUTCOME: Record<GoalLineVerdict, AgentGoalOutcome> = {
  fills: "fills",
  better: "better",
  same: "same",
  worse: "lower",
  kept: "kept",
  not_compared: "not_compared",
  not_collected: "format_not_collected",
};

/** Why two copies are not compared, in the agent's words. */
const REASON = {
  format: "other_format",
  candidate_set: "held_copy_not_settled",
  off_list_held: "held_condition_not_on_list",
  off_list_incoming: "condition_not_on_list",
} as const;

export type AgentGoalMatchReason = (typeof REASON)[keyof typeof REASON];

/** What one goal says about the material offered. */
export interface AgentGoalMatchGoal {
  readonly goalId: string;
  readonly goal: string;
  readonly outcome: AgentGoalOutcome;
  /** On `better` and `lower`: what decided — the certificate requirement, or the tier. */
  readonly by?: "certificate" | "tier";
  /** On `not_compared`: why. */
  readonly reason?: AgentGoalMatchReason;
  /** The held copy the answer speaks about. */
  readonly heldCopyId?: string;
  readonly heldItemNo?: number;
  /** What the ladder asks at the stamp's value in the stated condition, against the certificate
   *  stated. Absent where nothing is asked. */
  readonly certificate?: AgentGoalCertificate;
  /** The hint in words, as the app writes it on a lot line. */
  readonly says: string;
}

/** One stamp asked about. */
export interface AgentGoalMatch {
  readonly stampId: string;
  readonly stamp?: string;
  readonly catalogNumbers: string[];
  readonly issue?: string;
  readonly issueYear?: number;
  /** The grade the question was asked at, echoed back — the caller sent one for the whole batch. */
  readonly condition: string;
  readonly certificate: string;
  readonly format: string;
  /** One entry per active goal covering the stamp; **empty** when none does. */
  readonly goals: AgentGoalMatchGoal[];
}

export function goalMatchGoal(
  reading: GoalLineReading,
  text: { readonly line: string; readonly certificate: string | null },
  certificateStatuses: ReadonlyMap<string, string>
): AgentGoalMatchGoal {
  const { hint } = reading;
  const held = hint.against;
  return compact({
    goalId: reading.goalId,
    goal: reading.goalName,
    outcome: OUTCOME[reading.verdict],
    by: reading.verdict === "better" || reading.verdict === "worse" ? (hint.by ?? undefined) : undefined,
    reason: reading.verdict === "not_compared" && hint.reason ? REASON[hint.reason] : undefined,
    heldCopyId: held?.itemId ?? undefined,
    heldItemNo: held?.itemNo ?? undefined,
    certificate: goalCertificate(hint.certificate, reading.value, certificateStatuses),
    says: text.certificate ? `${text.line}; ${text.certificate}` : text.line,
  });
}

export interface GoalMatchRow {
  readonly stampId: string;
  readonly stampName: string | null;
  readonly issueName: string | null;
  readonly issueYear: number | null;
  readonly goals: readonly AgentGoalMatchGoal[];
}

export function goalMatch(
  row: GoalMatchRow,
  context: {
    readonly catalogNumbers: readonly CatalogLabelRow[];
    readonly condition: string;
    readonly certificate: string;
    readonly format: string;
  }
): AgentGoalMatch {
  return compact({
    stampId: row.stampId,
    stamp: row.stampName ?? undefined,
    catalogNumbers: catalogLabels(context.catalogNumbers),
    issue: row.issueName ?? undefined,
    issueYear: row.issueYear ?? undefined,
    condition: context.condition,
    certificate: context.certificate,
    format: context.format,
    goals: [...row.goals],
  });
}
