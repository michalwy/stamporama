// The pure half of the collecting goal writes (#3177): how a scope line, a format row, a certificate
// step and a condition tier are spelled as one string each, how a line names the goal's format rows,
// how an order is completed, and the figures a write answers with.
//
// **Nothing here decides what a goal may be.** A spelling is parsed and its names resolved; whether
// the goal it makes can be stored — a line's years, a format in two rows, a step with no status, a
// condition twice in a ranking — is the domain's question (`collecting-goals.ts`, the rules modules),
// asked by the operation and relayed. A second rule here would let the assistant and the editor
// disagree about what a goal is.
//
// Pure: no Prisma, so `pnpm test:unit` holds every spelling here.

import { invalidRequest } from "./errors";
import { parsePairFields } from "./batch";
import { SINGLE_FORMAT } from "./goal-reads";

// ── A scope line ─────────────────────────────────────────────────────────────

const LINE_FIELDS = ["area", "from", "to", "except", "checklist_kinds", "formats"] as const;

/** How a scope line is written, for every sentence that refuses one. */
export const LINE_EXAMPLE = "`area=Poland; from=1944; to=1960`";

/** A scope line as sent: names still unresolved. */
export interface SentScopeLine {
  readonly area: string;
  readonly yearFrom: number | null;
  readonly yearTo: number | null;
  readonly except: boolean;
  /** The line's own checklist kinds; null is *as the goal*. */
  readonly checklistKinds: readonly string[] | null;
  /** The goal's format rows the line asks for, each named as the vocabulary names a row or by one
   *  of its formats; null is *as the goal*. */
  readonly formats: readonly string[] | null;
}

function lineYear(value: string | undefined, field: string, index: number): number | null {
  if (value === undefined) return null;
  if (!/^\d{1,4}$/.test(value)) {
    throw invalidRequest(`Scope line ${index + 1}: "${field}" is a year, such as 1944.`);
  }
  return Number(value);
}

function listValue(value: string | undefined): string[] | null {
  if (value === undefined) return null;
  return value.split(",").map((part) => part.trim()).filter((part) => part !== "");
}

const YES = ["true", "yes", "1"];
const NO = ["false", "no", "0"];

/**
 * One scope line, `name=value` pairs separated by `;`: `area` (required; its id or its name),
 * `from` / `to` (years, either or both), `except=true` (the line takes what it names out of the
 * goal), `checklist_kinds` (`standard`, `specialised`, comma-separated) and `formats` (the goal's
 * format rows this line asks for, comma-separated).
 */
export function parseScopeLine(entry: string, index: number): SentScopeLine {
  const parsed = parsePairFields(entry, LINE_FIELDS, LINE_EXAMPLE, ["area"]);
  if (!parsed.ok) throw invalidRequest(`Scope line ${index + 1}: ${parsed.reason}`);
  const fields = parsed.fields;
  const exceptValue = fields.get("except")?.toLocaleLowerCase();
  if (exceptValue !== undefined && !YES.includes(exceptValue) && !NO.includes(exceptValue)) {
    throw invalidRequest(`Scope line ${index + 1}: "except" is true or false.`, ["true", "false"]);
  }
  return {
    area: fields.get("area")!,
    yearFrom: lineYear(fields.get("from"), "from", index),
    yearTo: lineYear(fields.get("to"), "to", index),
    except: exceptValue !== undefined && YES.includes(exceptValue),
    checklistKinds: listValue(fields.get("checklist_kinds")),
    formats: listValue(fields.get("formats")),
  };
}

// ── A format row ─────────────────────────────────────────────────────────────

/**
 * A format row as sent: the formats it holds, as the vocabulary names a row — `Horizontal pair or
 * Vertical pair`, `(single)` for the single. **A name that is itself one of the collection's formats
 * is never split**, so a format called `Pair or strip` stays one format.
 */
export function splitFormatRow(entry: string, isFormatName: (name: string) => boolean): string[] {
  const whole = entry.trim();
  if (whole === "") throw invalidRequest("A format row names at least one format, such as `Horizontal pair or Vertical pair`.");
  if (isFormatName(whole) || isSingle(whole)) return [whole];
  return whole.split(/\s+or\s+/i).map((part) => part.trim()).filter((part) => part !== "");
}

/** The single — the copy cut from no multiple, which has no format row of its own (ADR-0020). */
export function isSingle(name: string): boolean {
  const folded = name.trim().toLocaleLowerCase();
  return folded === SINGLE_FORMAT || folded === "single";
}

/** A format row as the vocabulary names it: its formats joined with *or*. */
export function formatRowLabel(formatIds: readonly (string | null)[], nameOf: (id: string) => string): string {
  return formatIds.map((id) => (id === null ? SINGLE_FORMAT : nameOf(id))).join(" or ");
}

/**
 * **Which of the goal's rows a line's reference names**: a row by its id, by its name (the formats
 * joined with *or*), or by any format in it (`Vertical pair`, `(single)`). The refusal lists the
 * rows' names, so the agent corrects itself in one turn.
 */
export function resolveLineRow(
  reference: string,
  rows: readonly { readonly id?: string; readonly formatIds: readonly (string | null)[] }[],
  nameOf: (id: string) => string,
  index: number
): number {
  const wanted = reference.trim().toLocaleLowerCase();
  const labels = rows.map((row) => formatRowLabel(row.formatIds, nameOf));
  const formatName = (id: string | null) => (id === null ? SINGLE_FORMAT : nameOf(id)).toLocaleLowerCase();
  let found = rows.findIndex((row) => row.id !== undefined && row.id === reference.trim());
  if (found < 0) found = labels.findIndex((label) => label.toLocaleLowerCase() === wanted);
  if (found < 0) found = rows.findIndex((row) => row.formatIds.some((id) => formatName(id) === wanted));
  if (found < 0 && isSingle(reference)) found = rows.findIndex((row) => row.formatIds.includes(null));
  if (found < 0) {
    if (rows.length === 0) {
      throw invalidRequest(
        `Scope line ${index + 1} asks for formats, but the goal collects any format: send the goal's \`formats\` first.`
      );
    }
    throw invalidRequest(`Scope line ${index + 1}: the goal has no format row “${reference.trim()}”.`, labels);
  }
  return found;
}

// ── A certificate step ───────────────────────────────────────────────────────

/** How a certificate step is written. */
export const STEP_EXAMPLE = "`1000: Photo certificate, Guarantee`";

/**
 * One step of a certificate ladder, `<from value>: <status>, <status>` — from which catalogue value,
 * in the collection's base currency, which certificate statuses answer it. Split on the first colon.
 */
export function parseLadderStep(entry: string): { minValue: number; statuses: string[] } {
  const colon = entry.indexOf(":");
  if (colon < 0) throw invalidRequest(`"${entry.trim()}" is not a certificate step. Write it as ${STEP_EXAMPLE}.`);
  const amount = entry.slice(0, colon).trim().replace(/\s+/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(amount)) {
    throw invalidRequest(`"${entry.slice(0, colon).trim()}" is not an amount. Write a step as ${STEP_EXAMPLE}.`);
  }
  const statuses = entry
    .slice(colon + 1)
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  if (statuses.length === 0) {
    throw invalidRequest(`The step from ${amount} names no certificate status. Write it as ${STEP_EXAMPLE}.`);
  }
  return { minValue: Number(amount), statuses };
}

// ── A condition tier ─────────────────────────────────────────────────────────

/** A tier of a condition priority preset: its conditions of equal standing, comma-separated. */
export function splitTier(entry: string, index: number): string[] {
  const conditions = entry.split(",").map((part) => part.trim()).filter((part) => part !== "");
  if (conditions.length === 0) {
    throw invalidRequest(`Tier ${index + 1} names no condition. Write a tier as \`MNH\` or \`MNH, MH\`.`);
  }
  return conditions;
}

// ── An order ─────────────────────────────────────────────────────────────────

/**
 * **The order a reorder writes: those named first, in the order sent, the rest after them in the
 * order they had** — `set_area_order`'s rule. A name twice is refused; so is one that names nothing,
 * by the resolver before this is reached.
 */
export function namedFirst(current: readonly string[], named: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const id of named) {
    if (seen.has(id)) throw invalidRequest("The order names one entry twice; name each once.");
    seen.add(id);
  }
  return [...named, ...current.filter((id) => !seen.has(id))];
}

// ── The figures a write answers with ─────────────────────────────────────────

/** A goal's figures as the board reads them: positions and their four statuses. */
export interface AgentGoalFigures {
  readonly positions: number;
  readonly stamps: number;
  readonly statuses: {
    readonly fine: number;
    readonly below_line: number;
    readonly without_certificate: number;
    readonly missing: number;
  };
}

/** One goal board row as its figures — the board's own counts, restated in the snake_case statuses
 *  `get_completeness_report` uses. */
export function goalFigures(row: {
  readonly positions: number;
  readonly stamps: number;
  readonly counts: { readonly fine: number; readonly below_line: number; readonly without_certificate: number; readonly missing: number };
}): AgentGoalFigures {
  return {
    positions: row.positions,
    stamps: row.stamps,
    statuses: {
      fine: row.counts.fine,
      below_line: row.counts.below_line,
      without_certificate: row.counts.without_certificate,
      missing: row.counts.missing,
    },
  };
}
