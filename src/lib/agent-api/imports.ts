// The pure half of the file import (#3108): what a file of changes may be, how one of its rows is
// spelled, how the rows of one file bear on each other, and what the three operations answer.
//
// **An import is the batch tools said ten thousand times, and nothing more.** Each kind is one
// existing tool's write — `colnect_ids` is `set_stamp_colnect_ids`, `catalog_numbers` is
// `update_stamps`, `prices` is `set_catalog_prices` — with that tool's reading of a value and that
// tool's refusals. What a file adds is where the rows travel: through a one-time link (#3107)
// instead of through the model, with only the counts and the first problems in an answer.
//
// **A row is one JSON object on a line**, in the words the export uses (`stampId`, `colnectId`,
// `edition`, `amount`), so a file `export_catalogue` wrote is most of the way to a file this reads.
// A stamp is named by `stampId` or `stampNo` and by nothing looser: a catalogue number is a search,
// and a file's rows come from a program that already holds the ids.
//
// **The preview is the apply, forecast.** Rows are applied in the order of the file, and a later
// row sees what an earlier one wrote — exactly as the batch tools apply their items — so the preview
// walks the file in that order over what the database holds, carrying what the earlier rows would
// have changed (`simulateColnectIdRows`, `simulateCatalogNumberRows`). The apply then runs each
// tool's own write, which checks again: the forecast decides which rows are tried, never whether a
// write is allowed.
//
// Pure: no Prisma, so `pnpm test:unit` holds every rule here.

import { catalogPriceMarkOf, isCatalogPriceMark, type CatalogPriceMark } from "../catalog-price-mark";
import { isChecklistKind } from "../checklist-kind";
import type { ChecklistState, ChecklistUpdate } from "../checklist-update-rules";
import { STAMP_ATTRIBUTE_KINDS, isStampAttributeKind, type StampAttributeKind } from "../stamp-attribute-kinds";
import { checkDatePart, duplicateCatalogNumbers, type DuplicateHolder } from "./catalog-edits";
import { parseCellPrice } from "./catalog-prices";
import { colnectIdHeld, parseAgentColnectId, type ColnectIdHolder } from "./colnect-ids";
import { invalidRequest, isApiError } from "./errors";
import { NO_ISSUE_FORMAT, resolveIssueFormatWrite } from "./issue-formats";
import type { VocabularyEntry } from "./vocabulary";

// -- What an import is ------------------------------------------------------------------------

/** What the rows of an import change. One kind per import: a file is one tool's rows. */
export const IMPORT_KINDS = ["colnect_ids", "catalog_numbers", "prices", "checklists", "issues", "translations", "stamp_names", "issue_formats", "issue_stamps", "stamp_variants", "stamp_attributes"] as const;

export type ImportKind = (typeof IMPORT_KINDS)[number];

export function isImportKind(value: unknown): value is ImportKind {
  return typeof value === "string" && (IMPORT_KINDS as readonly string[]).includes(value);
}

/** The tool whose rules each kind applies, for the sentences that send an agent to it. */
export const IMPORT_KIND_TOOL: Record<ImportKind, string> = {
  colnect_ids: "set_stamp_colnect_ids",
  catalog_numbers: "update_stamps",
  prices: "set_catalog_prices",
  checklists: "update_checklists",
  issues: "create_issues",
  translations: "set_translations",
  stamp_names: "update_stamp",
  issue_formats: "update_stamps",
  issue_stamps: "add_issue_stamps",
  stamp_variants: "add_stamp_variants",
  stamp_attributes: "update_stamp",
};

/** The most rows one file carries (#3108, the owner's figure). */
export const MAX_IMPORT_ROWS = 10_000;

/**
 * The most rows a file of each kind carries. A `checklists` row is a whole checklist's change, and
 * the preview runs every row of the file in one transaction that is rolled back (#3109) — so the
 * file is as long as one call can preview, not as long as one call can read.
 */
export const IMPORT_MAX_ROWS: Record<ImportKind, number> = {
  colnect_ids: MAX_IMPORT_ROWS,
  catalog_numbers: MAX_IMPORT_ROWS,
  prices: MAX_IMPORT_ROWS,
  checklists: 500,
  issues: MAX_IMPORT_ROWS,
  translations: MAX_IMPORT_ROWS,
  stamp_names: MAX_IMPORT_ROWS,
  issue_formats: MAX_IMPORT_ROWS,
  issue_stamps: MAX_IMPORT_ROWS,
  stamp_variants: MAX_IMPORT_ROWS,
  stamp_attributes: MAX_IMPORT_ROWS,
};

/** The most bytes one file carries: room for ten thousand rows of four hundred bytes each. */
export const MAX_IMPORT_BYTES = 4 * 1024 * 1024;

/** The longest line a file carries. A row is one short object; a line past this is not a row. */
export const MAX_IMPORT_LINE_CHARS = 2_000;

/** The longest line of each kind: a `checklists` row names every stamp of a checklist (#3109), and
 *  an `issues`, `issue_stamps` or `stamp_variants` row may list its numbers one by one (#3110, #3789). */
export const IMPORT_MAX_LINE_CHARS: Record<ImportKind, number> = {
  colnect_ids: MAX_IMPORT_LINE_CHARS,
  catalog_numbers: MAX_IMPORT_LINE_CHARS,
  prices: MAX_IMPORT_LINE_CHARS,
  checklists: 100_000,
  issues: 10_000,
  translations: MAX_IMPORT_LINE_CHARS,
  stamp_names: MAX_IMPORT_LINE_CHARS,
  issue_formats: MAX_IMPORT_LINE_CHARS,
  issue_stamps: 10_000,
  stamp_variants: 10_000,
  stamp_attributes: MAX_IMPORT_LINE_CHARS,
};

/** What a file of `kind` may be: its rows and its longest line. */
export interface ImportFileLimits {
  readonly maxRows: number;
  readonly maxLineChars: number;
}

export function importFileLimits(kind: ImportKind | null): ImportFileLimits {
  return kind === null
    ? { maxRows: MAX_IMPORT_ROWS, maxLineChars: MAX_IMPORT_LINE_CHARS }
    : { maxRows: IMPORT_MAX_ROWS[kind], maxLineChars: IMPORT_MAX_LINE_CHARS[kind] };
}

/** How many problems an answer lists; the rest are in the result file. */
export const MAX_IMPORT_PROBLEMS = 50;

/** How long one `apply_import` call writes before it answers and asks to be called again. */
export const IMPORT_APPLY_BUDGET_MS = 20_000;

/** How long a preview or an apply holds an import: its own time, and a margin for a slow last row. */
export const IMPORT_BUSY_MS = 2 * 60 * 1000;

/** How long an import that was never applied is kept. */
export const IMPORT_ABANDONED_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * How long an import that was applied can be reverted (#3111; the owner, 2026-12-13: seven days).
 * Counted from when its apply finished, or — for one whose apply never finished — from when it was
 * made; past it the import's record is deleted, and with it what a revert would read.
 */
export const IMPORT_REVERTIBLE_MS = 7 * 24 * 60 * 60 * 1000;

/** How long one `revert_import` call writes before it answers and asks to be called again. */
export const IMPORT_REVERT_BUDGET_MS = 20_000;

/** Where an import stands. It only ever moves forward: a revert (#3111) is its last step. */
export const IMPORT_STATUSES = ["awaiting_upload", "uploaded", "previewed", "applying", "applied", "reverting", "reverted"] as const;

export type ImportStatus = (typeof IMPORT_STATUSES)[number];

/** What the preview says of a row. */
export const IMPORT_VERDICTS = ["write", "unchanged", "refused", "conflict"] as const;

export type ImportVerdict = (typeof IMPORT_VERDICTS)[number];

/** What the apply did with a row the preview meant to write. */
export const IMPORT_OUTCOMES = ["written", "unchanged", "changed_since_preview", "refused"] as const;

export type ImportOutcome = (typeof IMPORT_OUTCOMES)[number];

/** What a revert (#3111) did with a row the apply wrote. */
export const IMPORT_REVERT_OUTCOMES = ["reverted", "unchanged", "changed_since_import", "refused"] as const;

export type ImportRevertOutcome = (typeof IMPORT_REVERT_OUTCOMES)[number];

/** The statuses an import may be reverted from: written to, and nobody else's to finish. */
export const IMPORT_REVERTIBLE_STATUSES: readonly ImportStatus[] = ["applying", "applied", "reverting"];

/** Until when an import can be reverted: {@link IMPORT_REVERTIBLE_MS} after its apply finished, or
 *  after it was made where its apply never finished. */
export function importRevertibleUntil(record: { readonly appliedAt: Date | null; readonly createdAt: Date }): Date {
  return new Date((record.appliedAt ?? record.createdAt).getTime() + IMPORT_REVERTIBLE_MS);
}

/** A row of each kind as it is written in the file. */
export const IMPORT_ROW_EXAMPLE: Record<ImportKind, string> = {
  colnect_ids: '{"stampId": "cmb1x…", "colnectId": "1133075"}',
  catalog_numbers: '{"stampId": "cmb1x…", "catalogNumbers": ["Mi: 124a", "Fi: 456"]}',
  prices: '{"stampId": "cmb1x…", "edition": "Michel Polen 2024", "condition": "MNH", "amount": "12.50"}',
  checklists: '{"checklistId": "cmc7k…", "add": ["cmb1x…", 345], "remove": [346]} or, for a new one, {"issueId": "cmi2p…", "name": "Imperforate", "stamps": ["cmb1x…"]}',
  issues: '{"area": "Poland", "year": 1950, "name": "Definitives", "catalogNumbers": ["Mi: 500-505", "Fi: 480-485"]}',
  translations: '{"key": "issue.name.cmi2p…", "language": "de", "text": "Freimarken"}',
  stamp_names: '{"stampId": "cmb1x…", "name": "Eagle", "names": {"pl": "Orzeł"}}',
  issue_formats: '{"stampId": "cmb1x…", "issueFormat": "Souvenir sheet"}',
  issue_stamps: '{"issueId": "cmi2p…", "catalogNumbers": ["Mi: 512Zf, 513Zf"], "checklist": "none"}',
  stamp_variants: '{"stampId": "cmb1x…", "numbers": "l, p, d", "subtype": "Perforation"}',
  stamp_attributes: '{"stampId": "cmb1x…", "denomination": "10 h", "perforation": "comb 11½", "color": "Red", "issuedDay": 1, "issuedMonth": 7}',
};

/** The printed facts, the dictionaries' values and the parts of the date of issue that a
 *  `stamp_attributes` row writes — each under the name a stamp row of `export_catalogue` carries it. */
export const STAMP_ATTRIBUTE_TEXT_FIELDS = ["denomination", "perforation"] as const;
export const STAMP_ATTRIBUTE_DATE_FIELDS = ["issuedYear", "issuedMonth", "issuedDay"] as const;
export const STAMP_ATTRIBUTE_ROW_FIELDS = [...STAMP_ATTRIBUTE_TEXT_FIELDS, ...STAMP_ATTRIBUTE_KINDS, ...STAMP_ATTRIBUTE_DATE_FIELDS] as const;

export type StampAttributeRowField = (typeof STAMP_ATTRIBUTE_ROW_FIELDS)[number];

/** The fields a row of each kind may carry. `kind` is the export's own tag and is read past. */
export const IMPORT_ROW_FIELDS: Record<ImportKind, readonly string[]> = {
  colnect_ids: ["stampId", "stampNo", "colnectId"],
  catalog_numbers: ["stampId", "stampNo", "catalogNumbers"],
  prices: ["stampId", "stampNo", "edition", "condition", "certificate", "format", "amount", "mark", "currency", "unsettled"],
  checklists: ["checklistId", "issueId", "spanning", "name", "names", "clearNames", "type", "stamps", "add", "remove", "set"],
  issues: ["area", "year", "name", "names", "catalogNumbers", "stampsFrom", "generateStamps", "sizePreset", "prefixes", "joinedPrefixes"],
  translations: ["key", "language", "text", "replace"],
  stamp_names: ["stampId", "stampNo", "name", "names", "clear", "replace"],
  issue_formats: ["stampId", "stampNo", "issueFormat"],
  issue_stamps: ["issueId", "catalogNumbers", "checklist", "sizePreset"],
  stamp_variants: ["stampId", "stampNo", "numbers", "numberMode", "catalogue", "subtype", "baseCanBeMainType", "issueId"],
  stamp_attributes: ["stampId", "stampNo", ...STAMP_ATTRIBUTE_ROW_FIELDS, "clear", "replace"],
};

// -- The file ---------------------------------------------------------------------------------

/** One line of the file that carries a row. */
export interface ImportFileRow {
  /** The line's number in the file, from 1 — blank lines counted, so it is the editor's number. */
  readonly line: number;
  readonly raw: string;
}

export type ImportFileReading =
  | { readonly ok: true; readonly rows: ImportFileRow[] }
  | { readonly ok: false; readonly status: 400 | 413; readonly reason: string };

/**
 * The rows of an uploaded file, or why it is not a file of rows. Only the file's **shape** is
 * judged here — text, lines, how many, how long — because a file that fails on shape was not what
 * the agent meant to send, and is refused whole with the link left good. What a line *says* is the
 * preview's to judge, a row at a time.
 */
export function readImportFile(bytes: Uint8Array, limits: ImportFileLimits = importFileLimits(null)): ImportFileReading {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, status: 400, reason: "The file is not UTF-8 text. Send a JSONL file: one JSON object on each line." };
  }
  const rows: ImportFileRow[] = [];
  const lines = text.replace(/^﻿/, "").split(/\r\n|\n|\r/);
  for (const [index, value] of lines.entries()) {
    const raw = value.trim();
    if (raw === "") continue;
    if (raw.length > limits.maxLineChars) {
      return {
        ok: false,
        status: 400,
        reason: `Line ${index + 1} is ${raw.length} characters long; a row is one short JSON object, at most ${limits.maxLineChars} characters. Write one row on each line.`,
      };
    }
    rows.push({ line: index + 1, raw });
    if (rows.length > limits.maxRows) {
      return {
        ok: false,
        status: 413,
        reason: `The file has more than ${limits.maxRows} rows; one import of this kind takes at most ${limits.maxRows}. Split it and upload the rest through a second import.`,
      };
    }
  }
  if (rows.length === 0) {
    return { ok: false, status: 400, reason: "The file has no rows. Send a JSONL file: one JSON object on each line." };
  }
  return { ok: true, rows };
}

// -- A row, read --------------------------------------------------------------------------------

/** How a row names its stamp: by id, by short number, or by both — which must then agree. */
export interface ImportStampRef {
  readonly stampId: string | null;
  readonly stampNo: number | null;
}

export interface ColnectIdImportRow extends ImportStampRef {
  /** The item-ID, already read as `set_stamp_colnect_id` reads one. */
  readonly colnectId: string;
}

export interface CatalogNumbersImportRow extends ImportStampRef {
  /** `"catalogue: number"` entries — `update_stamp`'s `catalog_numbers`, as sent. */
  readonly entries: readonly string[];
}

export interface PriceImportRow extends ImportStampRef {
  readonly edition: string;
  readonly condition: string;
  readonly certificate: string | null;
  readonly format: string | null;
  /** The figure, or the mark — as `set_catalog_prices` reads a cell's `price`. */
  readonly amount: number | CatalogPriceMark;
  /** The figure as it will be stored, or the mark's name. */
  readonly text: string;
  /** The currency the row states, if it states one; it must be the edition's. */
  readonly currency: string | null;
  readonly unsettled: boolean;
}

export type ParsedImportRow<R> = { readonly ok: true; readonly row: R } | { readonly ok: false; readonly reason: string };

function fail(reason: string): { ok: false; reason: string } {
  return { ok: false, reason };
}

/** The line as a JSON object carrying only the kind's fields, or why it is not one. */
function readRowObject(raw: string, kind: ImportKind): { ok: true; fields: Record<string, unknown> } | { ok: false; reason: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fail(`The line is not JSON. A row is one JSON object on a line of its own, such as ${IMPORT_ROW_EXAMPLE[kind]}.`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return fail(`The line is not a JSON object. A row is written as ${IMPORT_ROW_EXAMPLE[kind]}.`);
  }
  const fields = parsed as Record<string, unknown>;
  const allowed = IMPORT_ROW_FIELDS[kind];
  for (const name of Object.keys(fields)) {
    if (name === "kind" || allowed.includes(name)) continue;
    return fail(
      `"${name}" is not a field of ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind} row; a row takes ${allowed.join(", ")}. Write it as ${IMPORT_ROW_EXAMPLE[kind]}.`
    );
  }
  return { ok: true, fields };
}

/** A value that is absent: left out, or sent as null. */
function absent(value: unknown): boolean {
  return value === undefined || value === null;
}

function readStampRef(fields: Record<string, unknown>): ImportStampRef | { reason: string } {
  let stampId: string | null = null;
  if (!absent(fields.stampId)) {
    if (typeof fields.stampId !== "string" || fields.stampId.trim() === "") {
      return { reason: '"stampId" must be the stamp\'s id as text — the `stampId` a stamp row of `export_catalogue` carries.' };
    }
    stampId = fields.stampId.trim();
  }
  let stampNo: number | null = null;
  if (!absent(fields.stampNo)) {
    const value = fields.stampNo;
    const digits = typeof value === "string" ? /^(?:st\s*)?(\d{1,9})$/i.exec(value.trim())?.[1] : undefined;
    const no = typeof value === "number" ? value : digits !== undefined ? Number(digits) : Number.NaN;
    if (!Number.isInteger(no) || no <= 0) {
      return { reason: '"stampNo" must be the stamp\'s short number as a whole number — 123 for `st 123`.' };
    }
    stampNo = no;
  }
  if (stampId === null && stampNo === null) {
    return {
      reason:
        'The row names no stamp. Add "stampId" — the id a stamp row of `export_catalogue` carries — or "stampNo", its short number. A catalogue number does not name a stamp in a file.',
    };
  }
  return { stampId, stampNo };
}

/** A field that must be text — or, for an id or an amount, may be a number written bare. */
function textOf(value: unknown, allowNumber: boolean): string | null {
  if (typeof value === "string") return value.trim() === "" ? null : value.trim();
  if (allowNumber && typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

/** A `colnect_ids` row: a stamp and its Colnect item-ID. */
export function parseColnectIdRow(raw: string): ParsedImportRow<ColnectIdImportRow> {
  const object = readRowObject(raw, "colnect_ids");
  if (!object.ok) return object;
  const ref = readStampRef(object.fields);
  if ("reason" in ref) return fail(ref.reason);
  if (absent(object.fields.colnectId)) {
    return fail(
      'The row has no "colnectId". A row sets or changes an ID; to take one off, use `set_stamp_colnect_id` with `clear` — nobody clears a catalogue\'s IDs from a file.'
    );
  }
  const text = textOf(object.fields.colnectId, true);
  if (text === null) return fail('"colnectId" must be the Colnect item-ID as text or a number, such as "1133075".');
  try {
    return { ok: true, row: { ...ref, colnectId: parseAgentColnectId(text, "colnectId") } };
  } catch (err) {
    if (isApiError(err)) return fail(err.message);
    throw err;
  }
}

/** A `catalog_numbers` row: a stamp and its number in each catalogue named. */
export function parseCatalogNumbersRow(raw: string): ParsedImportRow<CatalogNumbersImportRow> {
  const object = readRowObject(raw, "catalog_numbers");
  if (!object.ok) return object;
  const ref = readStampRef(object.fields);
  if ("reason" in ref) return fail(ref.reason);
  const value = object.fields.catalogNumbers;
  const entries = Array.isArray(value) ? value.map((entry) => textOf(entry, false)) : null;
  if (entries === null || entries.length === 0 || entries.some((entry) => entry === null)) {
    return fail(
      '"catalogNumbers" must be a list of the stamp\'s number in each catalogue to change, each written "catalogue: number" — ["Mi: 124a", "Fi: 456"]. A catalogue not named keeps its number.'
    );
  }
  return { ok: true, row: { ...ref, entries: entries as string[] } };
}

/** A `prices` row: one cell of one edition, and the figure or the mark it holds. */
export function parsePriceRow(raw: string): ParsedImportRow<PriceImportRow> {
  const object = readRowObject(raw, "prices");
  if (!object.ok) return object;
  const { fields } = object;
  const ref = readStampRef(fields);
  if ("reason" in ref) return fail(ref.reason);

  const edition = textOf(fields.edition, false);
  if (edition === null) {
    return fail('The row has no "edition". Name the edition the price is from, as `list_catalog_editions` does — "Michel Polen 2024" — or by its id.');
  }
  const condition = textOf(fields.condition, false);
  if (condition === null) return fail('The row has no "condition". Name it by name, abbreviation or id, such as "MNH".');

  const optionalText = (name: "certificate" | "format" | "currency"): string | null | { reason: string } => {
    if (absent(fields[name])) return null;
    const text = textOf(fields[name], false);
    return text === null ? { reason: `"${name}" must be text; leave it out where the row has none.` } : text;
  };
  const certificate = optionalText("certificate");
  if (certificate !== null && typeof certificate === "object") return fail(certificate.reason);
  const format = optionalText("format");
  if (format !== null && typeof format === "object") return fail(format.reason);
  const currency = optionalText("currency");
  if (currency !== null && typeof currency === "object") return fail(currency.reason);

  const hasAmount = !absent(fields.amount);
  const hasMark = !absent(fields.mark);
  if (hasAmount === hasMark) {
    return fail(
      'Send exactly one of "amount" — the figure, such as "12.50" — and "mark": "nonexistent" where the catalogue prints — and "undeterminable" where it prints ?. A row records a price; to empty a cell, use `clear_catalog_prices`.'
    );
  }
  let price: ReturnType<typeof parseCellPrice>;
  if (hasMark) {
    if (!isCatalogPriceMark(fields.mark)) {
      return fail('"mark" must be "nonexistent" (the catalogue prints —) or "undeterminable" (it prints ?).');
    }
    price = { ok: true, amount: fields.mark, text: fields.mark };
  } else {
    const text = textOf(fields.amount, true);
    if (text === null) return fail('"amount" must be a figure of zero or more, as text or a number, such as "12.50".');
    price = parseCellPrice(text);
    if (!price.ok) return fail(price.reason);
  }

  if (!absent(fields.unsettled) && typeof fields.unsettled !== "boolean") {
    return fail('"unsettled" must be true or false; leave it out for a stamp\'s own price.');
  }
  return {
    ok: true,
    row: {
      ...ref,
      edition,
      condition,
      certificate,
      format,
      amount: price.amount,
      text: price.text,
      currency,
      unsettled: fields.unsettled === true,
    },
  };
}

// -- A `checklists` row (#3109) -------------------------------------------------------------------

/** A stamp as a list of a `checklists` row names it: its id as text, or its short number bare. */
export type ImportListStamp = { readonly stampId: string } | { readonly stampNo: number };

/** The four lists of stamps a `checklists` row may carry. */
export const CHECKLIST_ROW_LISTS = ["stamps", "add", "remove", "set"] as const;

export type ChecklistRowList = (typeof CHECKLIST_ROW_LISTS)[number];

/**
 * A `checklists` row: one entry of `update_checklists`, written as JSON. Everything but the stamps
 * is handed to that tool's own reader under the names its fields have there (`body`), so a row is
 * refused for exactly what the entry would be; the stamps are named as a file names them, by id or
 * short number, and resolved by the import.
 */
export interface ChecklistImportRow {
  /** The entry's fields under `update_checklists`' names. Each list of stamps is present as text,
   *  so that the reader's rules about which fields go together see it. */
  readonly body: Record<string, unknown>;
  readonly lists: Partial<Record<ChecklistRowList, readonly ImportListStamp[]>>;
}

function readStampList(name: ChecklistRowList, value: unknown): readonly ImportListStamp[] | { reason: string } {
  if (!Array.isArray(value)) {
    return { reason: `"${name}" must be a list of stamps — each a stamp id as text or a short number: ["cmb1x…", 345].` };
  }
  if (value.length === 0) {
    return {
      reason:
        name === "remove" || name === "add"
          ? `"${name}" is an empty list. Leave the field out.`
          : `"${name}" is an empty list. Leave the field out; to take stamps off a checklist, name them in "remove".`,
    };
  }
  const out: ImportListStamp[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim() !== "") out.push({ stampId: item.trim() });
    else if (typeof item === "number" && Number.isInteger(item) && item > 0) out.push({ stampNo: item });
    else {
      return {
        reason: `"${name}" holds ${JSON.stringify(item)}, which names no stamp: an entry is a stamp id as text or a short number — 345 for \`st 345\`. A catalogue number does not name a stamp in a file.`,
      };
    }
  }
  return out;
}

/** How a list's stamp reads where a sentence or the tool's reader needs it as text. */
export function importListStampText(stamp: ImportListStamp): string {
  return "stampId" in stamp ? stamp.stampId : `st ${stamp.stampNo}`;
}

/** `names` — an object of a language and the name in it — as the tools' `"language: name"` lines. */
function readNames(value: unknown, noName: string): string[] | { reason: string } {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { reason: '"names" must be an object of a language and the name in it — {"de": "Freimarken"}.' };
  }
  const lines: string[] = [];
  for (const [language, name] of Object.entries(value)) {
    if (typeof name !== "string" || name.trim() === "") return { reason: `"names" gives "${language}" no name.${noName}` };
    lines.push(`${language}: ${name}`);
  }
  return lines;
}

/** A `checklists` row: the fields of one `update_checklists` entry and its lists of stamps. */
export function parseChecklistRow(raw: string): ParsedImportRow<ChecklistImportRow> {
  const object = readRowObject(raw, "checklists");
  if (!object.ok) return object;
  const { fields } = object;
  const body: Record<string, unknown> = {};

  for (const [field, name] of [["checklistId", "checklist_id"], ["issueId", "issue_id"], ["name", "name"], ["type", "type"]] as const) {
    if (absent(fields[field])) continue;
    if (typeof fields[field] !== "string") return fail(`"${field}" must be text.`);
    body[name] = fields[field];
  }
  if (!absent(fields.spanning)) {
    if (typeof fields.spanning !== "boolean") return fail('"spanning" must be true or false, written bare.');
    body.spanning = fields.spanning;
  }
  if (!absent(fields.names)) {
    const lines = readNames(fields.names, ' A name is text; to take a language\'s name off, name the language in "clearNames".');
    if (!Array.isArray(lines)) return fail((lines as { reason: string }).reason);
    if (lines.length > 0) body.names = lines;
  }
  if (!absent(fields.clearNames)) {
    const cleared = fields.clearNames;
    if (!Array.isArray(cleared) || cleared.some((language) => typeof language !== "string")) {
      return fail('"clearNames" must be a list of languages — ["de"].');
    }
    if (cleared.length > 0) body.clear_names = cleared;
  }

  const lists: Partial<Record<ChecklistRowList, readonly ImportListStamp[]>> = {};
  for (const name of CHECKLIST_ROW_LISTS) {
    if (absent(fields[name])) continue;
    const list = readStampList(name, fields[name]);
    if (!Array.isArray(list)) return fail((list as { reason: string }).reason);
    lists[name] = list;
    body[name] = list.map(importListStampText);
  }
  return { ok: true, row: { body, lists } };
}

/**
 * A sentence of `update_checklists`' own reader, with its field names respelled as a file's row
 * writes them: the entry's `checklist_id`, `issue_id` and `clear_names` are a row's `checklistId`,
 * `issueId` and `clearNames`, and its `spanning=true` is `"spanning": true`. The line-per-field
 * example the tool ends some sentences with is replaced by a row's.
 */
export function checklistRowSpelling(sentence: string): string {
  return sentence
    .replace(/ Write it as "checklist_id=.*$/s, ` Write it as ${IMPORT_ROW_EXAMPLE.checklists}.`)
    .replace(/\bchecklist_id\b/g, "checklistId")
    .replace(/\bissue_id\b/g, "issueId")
    .replace(/\bclear_names\b/g, "clearNames")
    .replace(/`spanning=true`/g, '`"spanning": true`');
}

/** The refusal of a row that puts a stamp on a checklist the collection does not have. */
export function importChecklistStampsUnknown(field: ChecklistRowList, unknown: readonly ImportListStamp[]): string {
  const named = unknown.map((stamp) => ("stampId" in stamp ? `"${stamp.stampId}"` : `st ${stamp.stampNo}`)).join(", ");
  return `"${field}" names ${named}, which ${unknown.length === 1 ? "is no stamp" : "are no stamps"} of this collection. A stamp is named by the \`stampId\` or \`stampNo\` a stamp row of \`export_catalogue\` carries. Nothing of this row would be written.`;
}

/** A row whose text already has another translation, which only `"replace": true` writes over. */
export function translationKept(current: string): string {
  return `The text already has a translation — "${current}" — and is left as it is. A row replaces one only with "replace": true.`;
}

/** What the apply says of a checklist that is no longer what the preview found. */
export function checklistChangedSincePreview(name: string): string {
  return `The checklist "${name}" has changed since the preview — its name, type, translated names or stamps — so the row was left alone. Preview a new import to decide on what is there now.`;
}

// -- A row of issues (#3110) --------------------------------------------------------------------

/** An `issues` row: the body of one `create_issue` call, under that tool's own field names. */
export interface IssueImportRow {
  readonly body: Record<string, unknown>;
}

/** A row's field and the parameter it is, of the tools that create: `create_issue`,
 *  `add_issue_stamps` and `add_stamp_variants` (#3789). */
const ISSUE_ROW_PARAMETERS = [
  ["catalogNumbers", "catalog_numbers"],
  ["stampsFrom", "stamps_from"],
  ["generateStamps", "generate_stamps"],
  ["sizePreset", "size_preset"],
  ["joinedPrefixes", "joined_prefixes"],
  ["issueId", "issue_id"],
  ["stampId", "stamp_id"],
  ["numberMode", "number_mode"],
  ["baseCanBeMainType", "base_can_be_main_type"],
] as const;

/**
 * An `issues` row: one issue of `create_issues`, its fields `create_issue`'s parameters in the
 * file's spelling. Only the shapes are checked here — text, a bare number, a list of texts — and
 * the values are `create_issue`'s to judge, by its own parser and its own rules.
 */
export function parseIssueRow(raw: string): ParsedImportRow<IssueImportRow> {
  const object = readRowObject(raw, "issues");
  if (!object.ok) return object;
  const { fields } = object;
  const body: Record<string, unknown> = {};

  for (const [field, name] of [["area", "area"], ["name", "name"], ["sizePreset", "size_preset"]] as const) {
    if (absent(fields[field])) continue;
    if (typeof fields[field] !== "string") return fail(`"${field}" must be text.`);
    body[name] = fields[field];
  }
  if (!absent(fields.year)) {
    if (typeof fields.year !== "number" || !Number.isInteger(fields.year)) return fail('"year" must be a whole number, written bare — 1950.');
    body.year = fields.year;
  }
  if (!absent(fields.generateStamps)) {
    if (typeof fields.generateStamps !== "boolean") return fail('"generateStamps" must be true or false, written bare.');
    body.generate_stamps = fields.generateStamps;
  }
  if (!absent(fields.names)) {
    const lines = readNames(fields.names, " A name is text; leave the language out to give it none.");
    if (!Array.isArray(lines)) return fail((lines as { reason: string }).reason);
    if (lines.length > 0) body.names = lines;
  }
  for (const [field, name] of [
    ["catalogNumbers", "catalog_numbers"],
    ["stampsFrom", "stamps_from"],
    ["prefixes", "prefixes"],
    ["joinedPrefixes", "joined_prefixes"],
  ] as const) {
    if (absent(fields[field])) continue;
    const list = fields[field];
    if (!Array.isArray(list) || list.some((entry) => typeof entry !== "string")) {
      return fail(`"${field}" must be a list of texts — ${field === "catalogNumbers" ? '["Mi: 500-505", "Fi: 480-485"]' : '["Mi: …"]'}.`);
    }
    if (list.length > 0) body[name] = list;
  }
  return { ok: true, row: { body } };
}

/** A sentence of a tool that creates, with its parameter names respelled as a file's row writes them. */
export function issueRowSpelling(sentence: string): string {
  let out = sentence;
  for (const [field, name] of ISSUE_ROW_PARAMETERS) out = out.replace(new RegExp(`\\b${name}\\b`, "g"), field);
  return out;
}

/** The numbers of `identities` that an earlier row creates, each with that row's line. */
function takenBefore(createdBy: ReadonlyMap<string, number>, identities: IssueSimRow["identities"]): IssueSimVerdict["taken"] {
  return identities.flatMap((identity) => {
    const line = createdBy.get(identity.key);
    return line === undefined ? [] : [{ label: identity.label, line }];
  });
}

/** A new issue's stamp numbers as the walk reads them: each number's identity and how it reads. */
export interface IssueSimRow {
  readonly line: number;
  /** True when a stamp of the collection already has one of the numbers: the row creates nothing. */
  readonly held: boolean;
  readonly identities: readonly { readonly key: string; readonly label: string }[];
}

/** The numbers of a row that an earlier row of the file creates, each with that row's line. */
export interface IssueSimVerdict {
  readonly line: number;
  readonly taken: readonly { readonly label: string; readonly line: number }[];
}

/**
 * The rows of a file of issues walked in the order of the file, as the apply creates them: a row
 * creates its stamps unless a stamp of the collection has one of their numbers (`held`) or an
 * earlier row of the file creates one — and a row that creates nothing takes no number from a
 * later one.
 */
export function simulateIssueRows(rows: readonly IssueSimRow[]): IssueSimVerdict[] {
  const createdBy = new Map<string, number>();
  return rows.map((row) => {
    const taken = takenBefore(createdBy, row.identities);
    if (!row.held && taken.length === 0) for (const identity of row.identities) createdBy.set(identity.key, row.line);
    return { line: row.line, taken };
  });
}

/** The conflict of a row whose stamps an earlier row of the file creates. */
export function issueImportConflict(taken: IssueSimVerdict["taken"]): string {
  const shown = taken.slice(0, 5).map((entry) => `${entry.label} (line ${entry.line})`);
  const more = taken.length > shown.length ? ` and ${taken.length - shown.length} more` : "";
  return `An earlier line of this file already creates ${shown.join(", ")}${more}. A catalogue number names one stamp here: take the numbers out of one of the two rows, or leave this row out.`;
}

// -- Rows of stamps added to an issue and of variants added to a stamp (#3789) --------------------

/** An `issue_stamps` row: the body of one `add_issue_stamps` call, under that tool's own names. */
export interface IssueStampsImportRow {
  readonly issueId: string;
  readonly body: Record<string, unknown>;
}

/**
 * An `issue_stamps` row, read as {@link parseIssueRow} reads one: only the shapes are checked here,
 * and the values are `add_issue_stamps`' to judge. An issue is named by its id and nothing looser.
 */
export function parseIssueStampsRow(raw: string): ParsedImportRow<IssueStampsImportRow> {
  const object = readRowObject(raw, "issue_stamps");
  if (!object.ok) return object;
  const { fields } = object;
  const issueId = textOf(fields.issueId, false);
  if (issueId === null) {
    return fail('The row names no issue. Add "issueId" — the id an issue row of `export_catalogue`, or the result file of an `issues` import, carries.');
  }
  const numbers = fields.catalogNumbers;
  if (!Array.isArray(numbers) || numbers.length === 0 || numbers.some((entry) => typeof entry !== "string")) {
    return fail('"catalogNumbers" must be a list of texts, one a catalogue — ["Mi: 512Zf, 513Zf"].');
  }
  const body: Record<string, unknown> = { issue_id: issueId, catalog_numbers: numbers };
  for (const [field, name] of [["checklist", "checklist"], ["sizePreset", "size_preset"]] as const) {
    if (absent(fields[field])) continue;
    const value = textOf(fields[field], false);
    if (value === null) return fail(`"${field}" must be text.`);
    body[name] = value;
  }
  return { ok: true, row: { issueId, body } };
}

/** A `stamp_variants` row: the base stamp, and the body of one `add_stamp_variants` call without it. */
export interface StampVariantsImportRow extends ImportStampRef {
  readonly body: Record<string, unknown>;
}

/** A `stamp_variants` row, read as {@link parseIssueStampsRow} reads one; the base stamp is named as
 *  in every other kind. */
export function parseStampVariantsRow(raw: string): ParsedImportRow<StampVariantsImportRow> {
  const object = readRowObject(raw, "stamp_variants");
  if (!object.ok) return object;
  const { fields } = object;
  const ref = readStampRef(fields);
  if ("reason" in ref) return fail(ref.reason);
  if (absent(fields.numbers)) return fail('The row has no "numbers". Write the variants\' numbers as text — "a-f", or "l, p, d".');
  const body: Record<string, unknown> = {};
  for (const [field, name] of [
    ["numbers", "numbers"],
    ["numberMode", "number_mode"],
    ["catalogue", "catalogue"],
    ["subtype", "subtype"],
    ["issueId", "issue_id"],
  ] as const) {
    if (absent(fields[field])) continue;
    const value = textOf(fields[field], false);
    if (value === null) return fail(`"${field}" must be text.`);
    body[name] = value;
  }
  if (!absent(fields.baseCanBeMainType)) {
    if (typeof fields.baseCanBeMainType !== "boolean") return fail('"baseCanBeMainType" must be true or false, written bare.');
    body.base_can_be_main_type = fields.baseCanBeMainType;
  }
  return { ok: true, row: { ...ref, body } };
}

/** A run of variants as the walk reads it. */
export interface VariantSimRow extends IssueSimRow {
  /** The base stamp. */
  readonly stampId: string;
  /** The run would give a base stamp that has no variant its first ones. */
  readonly makesUmbrella: boolean;
  /** The row says the base stamp can also be the main type, and neither the base stamp as the
   *  collection has it nor the run makes it a stamp with variants. */
  readonly needsUmbrella: boolean;
}

export interface VariantSimVerdict extends IssueSimVerdict {
  /** `needsUmbrella`, and no earlier row gives the base stamp a variant either. */
  readonly notUmbrella: boolean;
  /** The row's variants are the base stamp's first. */
  readonly firstVariants: boolean;
}

/**
 * {@link simulateIssueRows} for a file of variants, which also bear on each other through the base
 * stamp: once an earlier row has given it a variant it is an umbrella, so a later row may say that it
 * can also be the main type, and is no longer the one that makes it one.
 */
export function simulateVariantRows(rows: readonly VariantSimRow[]): VariantSimVerdict[] {
  const createdBy = new Map<string, number>();
  const umbrellas = new Set<string>();
  return rows.map((row) => {
    const notUmbrella = row.needsUmbrella && !umbrellas.has(row.stampId);
    const taken = takenBefore(createdBy, row.identities);
    const creates = !row.held && !notUmbrella && taken.length === 0;
    const firstVariants = creates && row.makesUmbrella && !umbrellas.has(row.stampId);
    if (creates) {
      for (const identity of row.identities) createdBy.set(identity.key, row.line);
      if (row.makesUmbrella) umbrellas.add(row.stampId);
    }
    return { line: row.line, taken, notUmbrella, firstVariants };
  });
}

/** What a run of variants comes to, beyond what its row says: read off the base stamp, its area and
 *  the collection's subtypes. */
export interface VariantRun {
  readonly issueId: string;
  readonly catalogVendorId: string;
  /** The subtype the row names, or null for the collection's default. */
  readonly subtypeId: string | null;
  readonly numbers: readonly string[];
}

/** True when the row still comes to the run the preview showed. */
export function sameVariantRun(a: VariantRun, b: VariantRun): boolean {
  return (
    a.issueId === b.issueId &&
    a.catalogVendorId === b.catalogVendorId &&
    a.subtypeId === b.subtypeId &&
    a.numbers.length === b.numbers.length &&
    a.numbers.every((number, i) => number === b.numbers[i])
  );
}

export const VARIANT_RUN_CHANGED =
  "The base stamp's number, its issue or its area's leading catalogue has changed since the preview, so the row no longer makes the variants the preview showed and was left alone. Preview a new import.";

// -- A row of translations (#3110) --------------------------------------------------------------

/** A `translations` row: one entry of `set_translations`, with the language the call would carry. */
export interface TranslationImportRow {
  readonly key: string;
  readonly language: string;
  readonly text: string;
  /** `set_translations`' `replace`, a row at a time: write over a translation that is there. */
  readonly replace: boolean;
}

export function parseTranslationRow(raw: string): ParsedImportRow<TranslationImportRow> {
  const object = readRowObject(raw, "translations");
  if (!object.ok) return object;
  const { fields } = object;
  for (const field of ["key", "language", "text"] as const) {
    if (absent(fields[field])) return fail(`A translations row needs "${field}". Write it as ${IMPORT_ROW_EXAMPLE.translations}.`);
    if (typeof fields[field] !== "string") return fail(`"${field}" must be text.`);
  }
  if (!absent(fields.replace) && typeof fields.replace !== "boolean") return fail('"replace" must be true or false, written bare.');
  const text = (fields.text as string).trim();
  if (text === "") return fail('"text" is empty. A row writes a translation; a file takes none off.');
  return {
    ok: true,
    row: { key: (fields.key as string).trim(), language: (fields.language as string).trim(), text, replace: fields.replace === true },
  };
}

// -- A row of stamp names (#3193) -----------------------------------------------------------------

/**
 * A `stamp_names` row: one stamp's name in the collection's own language and its translated names,
 * on `update_stamp`'s rules for `name`, `names` and `clear_names`. The languages are as written:
 * the import checks them against the collection's, as `update_stamp` does.
 */
export interface StampNamesImportRow extends ImportStampRef {
  /** The name to give the stamp, or null where the row sends none. */
  readonly name: string | null;
  /** Each language the row names and the translated name to give the stamp in it. */
  readonly names: readonly { readonly language: string; readonly name: string }[];
  /** True when the row takes the stamp's own name off — `"clear": ["name"]`. */
  readonly clearName: boolean;
  /** The languages whose translated name the row takes off. */
  readonly clearLanguages: readonly string[];
  /** Write over a name that is there and differs — the `translations` kind's rule (#3110). */
  readonly replace: boolean;
}

export function parseStampNamesRow(raw: string): ParsedImportRow<StampNamesImportRow> {
  const object = readRowObject(raw, "stamp_names");
  if (!object.ok) return object;
  const { fields } = object;
  const ref = readStampRef(fields);
  if ("reason" in ref) return fail(ref.reason);

  let name: string | null = null;
  if (!absent(fields.name)) {
    if (typeof fields.name !== "string") return fail('"name" must be text — the stamp\'s name in the collection\'s own language.');
    name = fields.name.trim();
    if (name === "") return fail('"name" is empty. To take the stamp\'s name off, send "clear": ["name"].');
  }
  const names: { language: string; name: string }[] = [];
  if (!absent(fields.names)) {
    const lines = readNames(fields.names, ' A name is text; to take a language\'s name off, name the language in "clear".');
    if (!Array.isArray(lines)) return fail((lines as { reason: string }).reason);
    for (const [language, translated] of Object.entries(fields.names as Record<string, string>)) {
      names.push({ language: language.trim(), name: translated.trim() });
    }
  }
  let clearName = false;
  const clearLanguages: string[] = [];
  if (!absent(fields.clear)) {
    const cleared = fields.clear;
    if (!Array.isArray(cleared) || cleared.some((entry) => typeof entry !== "string" || entry.trim() === "")) {
      return fail('"clear" must be a list of what to take off: "name" for the stamp\'s own name, a language for its name in that language — ["name", "de"].');
    }
    for (const entry of cleared as string[]) {
      if (entry.trim().toLowerCase() === "name") clearName = true;
      else clearLanguages.push(entry.trim());
    }
  }
  if (name !== null && clearName) return fail('"name" is both sent and named in "clear". Send one or the other.');
  if (name === null && names.length === 0 && !clearName && clearLanguages.length === 0) {
    return fail(`The row names a stamp and nothing to change. Add "name", "names" or "clear": ${IMPORT_ROW_EXAMPLE.stamp_names}.`);
  }
  if (!absent(fields.replace) && typeof fields.replace !== "boolean") return fail('"replace" must be true or false, written bare.');
  return { ok: true, row: { ...ref, name, names, clearName, clearLanguages, replace: fields.replace === true } };
}

/** One name of a stamp a row asks for: its own (`language` null) or a translation, and the name
 *  wanted — null where the row takes it off. */
export interface StampNameWant {
  readonly language: string | null;
  readonly wanted: string | null;
}

/** What a row makes of one of a stamp's names, from what the stamp holds now. */
export type StampNameStep =
  | { readonly step: "write"; readonly language: string | null; readonly wanted: string | null; readonly before: string | null }
  | { readonly step: "unchanged"; readonly language: string | null }
  | { readonly step: "kept"; readonly language: string | null; readonly current: string };

/**
 * The owner's rule for a file of stamp names (#3193; the owner, 2026-12-13): a name the stamp
 * already has is `unchanged`; a stamp without one is given it; a **different** name that is there
 * is kept — counted unchanged, its current value told — unless the row says `replace`, as the
 * `translations` kind keeps a translation (#3110). A name the row takes off goes, `replace` or not:
 * taking a name off is what the row asks for in so many words.
 */
export function stampNameStep(want: StampNameWant, current: string | null, replace: boolean): StampNameStep {
  if (current === want.wanted) return { step: "unchanged", language: want.language };
  if (want.wanted !== null && current !== null && !replace) return { step: "kept", language: want.language, current };
  return { step: "write", language: want.language, wanted: want.wanted, before: current };
}

/** A row whose stamp already has other names, which only `"replace": true` writes over. */
export function stampNamesKept(kept: readonly { readonly language: string | null; readonly current: string }[]): string {
  const said = kept.map((entry) => (entry.language === null ? `the name "${entry.current}"` : `the ${entry.language} name "${entry.current}"`));
  return `The stamp already has ${said.join(" and ")}, ${kept.length === 1 ? "which is" : "which are"} left as ${kept.length === 1 ? "it is" : "they are"}. A row replaces a name only with "replace": true.`;
}

// -- A row of an issue format (#3728) --------------------------------------------------------------

/** An `issue_formats` row: a stamp and the form it was issued in, as written — the import names it
 *  against the collection's own issue formats ({@link importIssueFormatId}). */
export interface IssueFormatImportRow extends ImportStampRef {
  readonly issueFormat: string;
}

/** A row that would make its stamp an ordinary one: no row of a file clears. */
const ISSUE_FORMAT_NOT_CLEARED =
  "A row sets or changes a stamp's issue format; to make it an ordinary stamp again, use `update_stamps` with `issue_format=none` — nobody clears a catalogue's issue formats from a file.";

export function parseIssueFormatRow(raw: string): ParsedImportRow<IssueFormatImportRow> {
  const object = readRowObject(raw, "issue_formats");
  if (!object.ok) return object;
  const ref = readStampRef(object.fields);
  if ("reason" in ref) return fail(ref.reason);
  const value = object.fields.issueFormat;
  if (absent(value)) return fail(`The row has no "issueFormat". ${ISSUE_FORMAT_NOT_CLEARED}`);
  if (typeof value !== "string") {
    return fail('"issueFormat" must be text — the issue format\'s name, abbreviation or id, from `issueFormats` in `get_collection_vocabulary`.');
  }
  const issueFormat = value.trim();
  if (issueFormat === "") return fail(`"issueFormat" is empty. ${ISSUE_FORMAT_NOT_CLEARED}`);
  return { ok: true, row: { ...ref, issueFormat } };
}

/**
 * The issue format a row names, read by `update_stamps`' own resolver — so `none` is that tool's
 * word for an ordinary stamp here too, and is refused, as every row that would clear is. An issue
 * format the collection does not have is the resolver's refusal, with the ones it has.
 */
export function importIssueFormatId(value: string, entries: readonly VocabularyEntry[]): string {
  const id = resolveIssueFormatWrite(value, entries, "issueFormat");
  if (id === null) throw invalidRequest(`"issueFormat" is "${NO_ISSUE_FORMAT}", an ordinary stamp. ${ISSUE_FORMAT_NOT_CLEARED}`);
  return id;
}

/** An issue format a row names or its stamp had that was deleted since. */
export function importIssueFormatGone(name: string, when: "preview" | "import"): string {
  return when === "preview"
    ? `The issue format "${name}" has been deleted since the preview, so the row was not written.`
    : `The issue format "${name}", which the stamp had before the import, has been deleted since, so the stamp keeps the one the import gave it. Set another with \`update_stamps\`.`;
}

// -- A row of stamp attributes (#3809) --------------------------------------------------------------

/** One value of a field: what is compared and stored — the text as printed, the dictionary row's id,
 *  the number of a date's part — and how it reads in a file and in a sentence. */
export interface StampAttributeValue {
  readonly key: string;
  readonly text: string;
}

/**
 * A `stamp_attributes` row: one stamp's printed facts, its dictionary values and its date of issue,
 * on `update_stamp`'s rules for those fields. A dictionary's value is as written: the import names it
 * against the collection's own, as `update_stamp` does.
 */
export interface StampAttributesImportRow extends ImportStampRef {
  /** Each field the row sends and its value as text. */
  readonly sets: readonly { readonly field: StampAttributeRowField; readonly value: string }[];
  /** The fields the row empties. */
  readonly clear: readonly StampAttributeRowField[];
  /** Write over a value that is there and differs — field by field, the `stamp_names` kind's rule. */
  readonly replace: boolean;
}

function isStampAttributeRowField(value: unknown): value is StampAttributeRowField {
  return typeof value === "string" && (STAMP_ATTRIBUTE_ROW_FIELDS as readonly string[]).includes(value);
}

function isStampDateField(field: StampAttributeRowField): field is (typeof STAMP_ATTRIBUTE_DATE_FIELDS)[number] {
  return (STAMP_ATTRIBUTE_DATE_FIELDS as readonly string[]).includes(field);
}

const DATE_PART = { issuedYear: "year", issuedMonth: "month", issuedDay: "day" } as const;

export function parseStampAttributesRow(raw: string): ParsedImportRow<StampAttributesImportRow> {
  const object = readRowObject(raw, "stamp_attributes");
  if (!object.ok) return object;
  const { fields } = object;
  const ref = readStampRef(fields);
  if ("reason" in ref) return fail(ref.reason);

  const sets: { field: StampAttributeRowField; value: string }[] = [];
  for (const field of STAMP_ATTRIBUTE_ROW_FIELDS) {
    const value = fields[field];
    if (absent(value)) continue;
    if (isStampDateField(field)) {
      if (typeof value !== "number" || !Number.isInteger(value)) return fail(`"${field}" must be a whole number, written bare.`);
      try {
        checkDatePart(value, field, DATE_PART[field]);
      } catch (err) {
        if (isApiError(err)) return fail(err.message);
        throw err;
      }
      sets.push({ field, value: String(value) });
      continue;
    }
    if (typeof value !== "string") {
      return fail(
        isStampAttributeKind(field)
          ? `"${field}" must be text — its name or id from \`get_collection_vocabulary\`.`
          : `"${field}" must be text, as the catalogue prints it, in quotes.`
      );
    }
    if (value.trim() === "") return fail(`"${field}" is empty. To empty the stamp's field, send "clear": ["${field}"].`);
    sets.push({ field, value: value.trim() });
  }

  const clear: StampAttributeRowField[] = [];
  if (!absent(fields.clear)) {
    const named = fields.clear;
    const accepted = STAMP_ATTRIBUTE_ROW_FIELDS.join(", ");
    if (!Array.isArray(named)) return fail(`"clear" must be a list of the fields to empty, such as ["color"]; it takes ${accepted}.`);
    for (const entry of named as unknown[]) {
      const field = typeof entry === "string" ? entry.trim() : entry;
      if (!isStampAttributeRowField(field)) return fail(`"clear" names ${JSON.stringify(entry)}, which is no field this file empties; it takes ${accepted}.`);
      if (sets.some((set) => set.field === field)) return fail(`"${field}" is both sent and named in "clear". Send one or the other.`);
      if (!clear.includes(field)) clear.push(field);
    }
  }
  if (sets.length === 0 && clear.length === 0) {
    return fail(`The row names a stamp and nothing to change. Add one of ${STAMP_ATTRIBUTE_ROW_FIELDS.join(", ")}, or "clear": ${IMPORT_ROW_EXAMPLE.stamp_attributes}.`);
  }
  if (!absent(fields.replace) && typeof fields.replace !== "boolean") return fail('"replace" must be true or false, written bare.');
  return { ok: true, row: { ...ref, sets, clear, replace: fields.replace === true } };
}

/** One field a row asks for, and the value wanted — null where the row empties it. */
export interface StampAttributeWant {
  readonly field: StampAttributeRowField;
  readonly wanted: StampAttributeValue | null;
}

/** What a row makes of one field of its stamp, from what the stamp holds now. */
export type StampAttributeStep =
  | { readonly step: "write"; readonly field: StampAttributeRowField; readonly wanted: StampAttributeValue | null; readonly before: StampAttributeValue | null }
  | { readonly step: "unchanged"; readonly field: StampAttributeRowField }
  | { readonly step: "kept"; readonly field: StampAttributeRowField; readonly current: StampAttributeValue };

/**
 * {@link stampNameStep}'s rule, field by field (#3809): a field as wanted is `unchanged`; an empty one
 * is filled; a **different** value that is there is kept unless the row says `replace`; a field the
 * row empties is emptied, `replace` or not.
 */
export function stampAttributeStep(want: StampAttributeWant, current: StampAttributeValue | null, replace: boolean): StampAttributeStep {
  const { field, wanted } = want;
  if ((current?.key ?? null) === (wanted?.key ?? null)) return { step: "unchanged", field };
  if (wanted !== null && current !== null && !replace) return { step: "kept", field, current };
  return { step: "write", field, wanted, before: current };
}

/** What each field is called in a sentence about the stamp. */
const STAMP_ATTRIBUTE_NOUN: Record<StampAttributeRowField, string> = {
  denomination: "denomination",
  perforation: "perforation",
  color: "colour",
  watermark: "watermark",
  paper: "paper",
  printing: "printing method",
  issuedYear: "year of issue",
  issuedMonth: "month of issue",
  issuedDay: "day of issue",
};

export function stampAttributeLabel(field: StampAttributeRowField): string {
  return `The stamp's ${STAMP_ATTRIBUTE_NOUN[field]}`;
}

/** Values as the result file shows them: each under its field, a date's part as the number it is. */
export function stampAttributesShown(
  entries: readonly { readonly field: StampAttributeRowField; readonly value: StampAttributeValue | null }[]
): Record<string, unknown> {
  return Object.fromEntries(
    entries.map(({ field, value }) => [field, value === null ? null : isStampDateField(field) ? Number(value.key) : value.text])
  );
}

/** A row whose stamp already has other values, which only `"replace": true` writes over. */
export function stampAttributesKept(kept: readonly { readonly field: StampAttributeRowField; readonly current: StampAttributeValue }[]): string {
  const said = kept.map((entry) => `the ${STAMP_ATTRIBUTE_NOUN[entry.field]} "${entry.current.text}"`);
  return `The stamp already has ${said.join(" and ")}, ${kept.length === 1 ? "which is" : "which are"} left as ${kept.length === 1 ? "it is" : "they are"}. A row replaces a value only with "replace": true.`;
}

/** A dictionary's value a row names or its stamp had that was deleted since. */
export function importAttributeGone(field: StampAttributeRowField, name: string, when: "preview" | "import"): string {
  const noun = STAMP_ATTRIBUTE_NOUN[field];
  return when === "preview"
    ? `The ${noun} "${name}" has been deleted since the preview, so the row was not written.`
    : `The ${noun} "${name}", which the stamp had before the import, has been deleted since, so the row was left as the import wrote it. Set the stamp's fields with \`update_stamp\`.`;
}

/** The values of one dictionary that a file names and the collection does not have. */
export interface ImportUnknownValues {
  readonly field: StampAttributeKind;
  /** How many different ones the file names; `values` lists the first of them. */
  readonly count: number;
  readonly values: readonly string[];
}

/** The most unknown values of one dictionary an answer lists; the rest are in the result file. */
export const MAX_IMPORT_UNKNOWN_VALUES = 200;

/** Each unknown value once, as the file first spells it, by dictionary — read as the vocabulary is,
 *  whatever the capitals. A dictionary with none is left out. */
export function importUnknownValues(
  found: readonly { readonly field: StampAttributeKind; readonly value: string }[]
): ImportUnknownValues[] {
  return STAMP_ATTRIBUTE_KINDS.flatMap((field) => {
    const first = new Map<string, string>();
    for (const entry of found) {
      const key = entry.value.toLocaleLowerCase();
      if (entry.field === field && !first.has(key)) first.set(key, entry.value);
    }
    return first.size === 0 ? [] : [{ field, count: first.size, values: [...first.values()].slice(0, MAX_IMPORT_UNKNOWN_VALUES) }];
  });
}

// -- Sentences ----------------------------------------------------------------------------------

/** A row naming a target an earlier row of the file already named — the batch tools' own rule. */
export function importTargetNamedTwice(what: "stamp" | "cell" | "text", earlierLine: number): string {
  return `It names the same ${what} as line ${earlierLine}, which was read first. Send each ${what} once.`;
}

export function importStampUnknown(ref: ImportStampRef): string {
  const named = ref.stampId !== null ? `id "${ref.stampId}"` : `short number st ${ref.stampNo}`;
  return `No stamp with ${named} is in this collection. Take the id from a stamp row of \`export_catalogue\`, or find the stamp with \`search_collection\`.`;
}

export function importStampRefsDisagree(ref: ImportStampRef): string {
  return `"stampId" and "stampNo" name two different stamps: st ${ref.stampNo} is not the stamp with id "${ref.stampId}". Send one of them.`;
}

/** A price row stating a currency its edition is not priced in. */
export function importCurrencyMismatch(stated: string, edition: string, currency: string): string {
  return `The row states ${stated}, and ${edition} is priced in ${currency}. A price is recorded in its edition's currency, so nothing is converted — send the figure in ${currency}, or leave "currency" out.`;
}

// -- How the rows of one file bear on each other ------------------------------------------------

/** One `colnect_ids` row whose stamp and ID are known, for the walk. */
export interface ColnectIdSimRow {
  readonly line: number;
  readonly stampId: string;
  readonly colnectId: string;
  /** The ID the stamp carries in the database now. */
  readonly current: string | null;
}

/** Who holds an ID a row wants: a stamp in the database, or one an earlier line gave it to. */
export interface ColnectIdSimHolder {
  readonly stampId: string;
  /** The line that gave the ID to this stamp; absent when the database already has it there. */
  readonly line?: number;
  /** A line further down the file that moves this stamp to another ID — which, put first, would
   *  free the one wanted here. */
  readonly laterLine?: number;
}

export interface ColnectIdSimVerdict {
  readonly line: number;
  readonly status: "write" | "unchanged" | "conflict";
  readonly holders: readonly ColnectIdSimHolder[];
}

/**
 * `set_stamp_colnect_ids` over the whole file, without writing: each row in the order of the file,
 * against the IDs the database holds (`holdersInDb`: an ID → the stamps carrying it) as the earlier
 * rows would have left them. An ID a stamp already carries is `unchanged`; one another stamp holds
 * — still, or since an earlier line — is a `conflict`; anything else is a `write`, and a write moves
 * the stamp off the ID it had, which a later row may then take.
 *
 * `rows` name each stamp once: the caller refuses a second row for a stamp before the walk.
 */
export function simulateColnectIdRows(
  rows: readonly ColnectIdSimRow[],
  holdersInDb: ReadonlyMap<string, readonly string[]>
): ColnectIdSimVerdict[] {
  // Every line that gives a stamp another ID than it has, so a conflict can say that a line
  // further down would have freed the ID.
  const rewrittenAt = new Map<string, number>();
  for (const row of rows) {
    if (row.current !== row.colnectId) rewrittenAt.set(row.stampId, row.line);
  }
  /** Stamps an earlier row gave a new ID — so the ID the database shows them with is no longer theirs. */
  const rewritten = new Set<string>();
  /** An ID an earlier row gave to a stamp. */
  const takenBy = new Map<string, { stampId: string; line: number }>();
  return rows.map((row) => {
    if (row.current === row.colnectId) return { line: row.line, status: "unchanged", holders: [] };
    const holders: ColnectIdSimHolder[] = (holdersInDb.get(row.colnectId) ?? [])
      .filter((stampId) => stampId !== row.stampId && !rewritten.has(stampId))
      .map((stampId) => {
        const at = rewrittenAt.get(stampId);
        return at !== undefined && at > row.line ? { stampId, laterLine: at } : { stampId };
      });
    const taken = takenBy.get(row.colnectId);
    if (taken && taken.stampId !== row.stampId) holders.push(taken);
    if (holders.length > 0) return { line: row.line, status: "conflict", holders };
    rewritten.add(row.stampId);
    takenBy.set(row.colnectId, { stampId: row.stampId, line: row.line });
    return { line: row.line, status: "write", holders: [] };
  });
}

/** The conflict's sentence: `set_stamp_colnect_id`'s own refusal, and the line that took the ID
 *  where it was a line of this file. */
export function colnectIdImportConflict(
  colnectId: string,
  holders: readonly ColnectIdSimHolder[],
  describe: (stampId: string) => ColnectIdHolder
): { reason: string; accepted: string[] } {
  const refusal = colnectIdHeld(colnectId, holders.map((holder) => describe(holder.stampId)));
  const lines = holders.flatMap((holder) => (holder.line !== undefined ? [holder.line] : []));
  const later = holders.flatMap((holder) => (holder.laterLine !== undefined ? [holder.laterLine] : []));
  const tail =
    lines.length > 0
      ? ` Line ${lines.join(" and line ")} of this file gives it to that stamp first.`
      : later.length > 0
        ? ` Line ${later.join(" and line ")} of this file moves that stamp to another ID, and rows are applied in the order of the file — put ${later.length === 1 ? "that line" : "those lines"} before this one.`
        : "";
  return { reason: `${refusal.message}${tail}`, accepted: [...(refusal.accepted ?? [])] };
}

/** One number a `catalog_numbers` row sends, with who holds that catalogue identity now. */
export interface NumberSimCheck {
  readonly catalogVendorId: string;
  /** The identity the number would take on this stamp — catalogue, prefix and number as one key. */
  readonly identityKey: string;
  /** That identity as the collector reads it, `Mi·PL 200`. */
  readonly label: string;
  /** The other stamps the database has under that identity. */
  readonly holders: readonly DuplicateHolder[];
  /** Whether the number differs from the one the stamp has in this catalogue. */
  readonly changed: boolean;
}

export interface NumberSimRow {
  readonly line: number;
  /** The row's stamp, as a later row's conflict would name it. */
  readonly self: DuplicateHolder;
  readonly checks: readonly NumberSimCheck[];
}

export interface NumberSimConflict {
  readonly label: string;
  readonly holders: readonly DuplicateHolder[];
  /** Lines further down the file that renumber one of the holders — which, put first, would free
   *  the number. */
  readonly laterLines: readonly number[];
}

export interface NumberSimVerdict {
  readonly line: number;
  readonly status: "write" | "unchanged" | "conflict";
  readonly conflicts: readonly NumberSimConflict[];
}

function movedKey(stampId: string, catalogVendorId: string): string {
  return `${stampId}~${catalogVendorId}`;
}

/**
 * `update_stamps` over the whole file, without writing: each row in the order of the file, its
 * numbers checked against the catalogue identities the database holds as the earlier rows would
 * have left them. A number another stamp has — still, or since an earlier line — is a `conflict`,
 * **a number the stamp already has included**, which is the single call's rule; a row that changes
 * nothing is `unchanged`; anything else is a `write`, and a write frees the numbers the stamp had,
 * so a renumbering that runs down a series is written from its far end first.
 *
 * `rows` name each stamp once: the caller refuses a second row for a stamp before the walk.
 */
export function simulateCatalogNumberRows(rows: readonly NumberSimRow[]): NumberSimVerdict[] {
  // Every line that renumbers a stamp in a catalogue, so a conflict can say that a line further
  // down would have freed the number.
  const renumberedAt = new Map<string, number>();
  for (const row of rows) {
    for (const check of row.checks) {
      if (check.changed) renumberedAt.set(movedKey(row.self.stampId, check.catalogVendorId), row.line);
    }
  }
  /** Stamps whose number in a catalogue an earlier row changed: the database's holder is stale. */
  const moved = new Set<string>();
  /** A catalogue identity an earlier row gave to a stamp. */
  const taken = new Map<string, DuplicateHolder>();

  return rows.map((row) => {
    const conflicts: NumberSimConflict[] = [];
    for (const check of row.checks) {
      const holders = check.holders.filter((holder) => !moved.has(movedKey(holder.stampId, check.catalogVendorId)));
      const earlier = taken.get(check.identityKey);
      if (earlier && earlier.stampId !== row.self.stampId && !holders.some((holder) => holder.stampId === earlier.stampId)) {
        holders.push(earlier);
      }
      if (holders.length === 0) continue;
      const laterLines = holders.flatMap((holder) => {
        const at = renumberedAt.get(movedKey(holder.stampId, check.catalogVendorId));
        return at !== undefined && at > row.line ? [at] : [];
      });
      conflicts.push({ label: check.label, holders, laterLines });
    }
    if (conflicts.length > 0) return { line: row.line, status: "conflict", conflicts };
    const changes = row.checks.filter((check) => check.changed);
    if (changes.length === 0) return { line: row.line, status: "unchanged", conflicts: [] };
    for (const check of changes) {
      moved.add(movedKey(row.self.stampId, check.catalogVendorId));
      taken.set(check.identityKey, row.self);
    }
    return { line: row.line, status: "write", conflicts: [] };
  });
}

/** The conflict's sentence: `update_stamp`'s own refusal, and the lines that would free the number
 *  if they came first. */
export function catalogNumberImportConflict(conflicts: readonly NumberSimConflict[]): { reason: string; accepted: string[] } {
  const refusal = duplicateCatalogNumbers(conflicts.map((conflict) => ({ label: conflict.label, stamps: conflict.holders })));
  const later = [...new Set(conflicts.flatMap((conflict) => conflict.laterLines))].sort((a, b) => a - b);
  const tail =
    later.length > 0
      ? ` Line ${later.join(" and line ")} of this file renumbers that stamp, and rows are applied in the order of the file — put ${later.length === 1 ? "that line" : "those lines"} before this one.`
      : "";
  return { reason: `${refusal.message}${tail}`, accepted: [...(refusal.accepted ?? [])] };
}

// -- What the apply reads back ------------------------------------------------------------------

/** What a `colnect_ids` row writes, and the ID the stamp carried at the preview. */
export interface ColnectIdPayload {
  readonly stampId: string;
  readonly colnectId: string;
  readonly before: string | null;
}

/** What a `catalog_numbers` row writes, and the numbers its catalogues held at the preview. */
export interface CatalogNumbersPayload {
  readonly stampId: string;
  /** The row's entries as sent — what `update_stamp`'s own rules are run over at the apply. */
  readonly entries: readonly string[];
  /** Each catalogue named: the number sent, and the one the stamp had at the preview. */
  readonly numbers: readonly { readonly catalogVendorId: string; readonly number: string; readonly before: string | null }[];
}

/** What a `prices` row writes, and what the cell held at the preview. */
export interface PricePayload {
  readonly stampId: string;
  readonly editionId: string;
  readonly conditionId: string;
  readonly certificateStatusId: string | null;
  readonly formatId: string | null;
  readonly unsettled: boolean;
  /** The figure as it will be stored, or the mark's name — what the cell is compared against. */
  readonly text: string;
  /** What the cell held at the preview — a figure, a mark's name — or null when it held nothing. */
  readonly before: string | null;
}

/**
 * What a `checklists` row writes: the entry with its stamps resolved to ids, as the many-checklists
 * core takes it — and, for a change, carrying the checklist as the preview found it (`expect`), so
 * that the core itself refuses a checklist that has changed since.
 */
export interface ChecklistPayload {
  readonly update: ChecklistUpdate;
  /** The checklist as the row's write left it, kept by the apply in the writing transaction — what
   *  a revert (#3111) compares against before it puts the checklist back. */
  readonly after?: ChecklistState;
  /** The checklist a `create` row made, kept beside {@link after}. */
  readonly checklistId?: string;
}

/** What an `issues` row writes: the body `create_issue` is called with at the apply. */
export interface IssuePayload {
  readonly body: Record<string, unknown>;
}

/** What an `issue_stamps` row writes (#3789): the body `add_issue_stamps` is called with at the apply,
 *  and — kept by the apply, where the stamps' checklist was made for them — that checklist as the row
 *  left it, which is what a revert compares it with before it deletes it. */
export interface IssueStampsPayload {
  readonly body: Record<string, unknown>;
  readonly madeChecklist?: { readonly checklistId: string; readonly after: ChecklistState };
}

/** What a `stamp_variants` row writes (#3789): the body `add_stamp_variants` is called with, and the
 *  run the preview read it as. */
export interface StampVariantsPayload {
  readonly stampId: string;
  readonly body: Record<string, unknown>;
  readonly run: VariantRun;
  /** Kept by the apply where the row changed the base stamp's main-type option: what it set. */
  readonly mainTypeSet?: boolean;
}

/** What a `stamp_names` row writes (#3193): each of the stamp's names it changes — its own
 *  (`language` null) or a translation — the name wanted (null takes it off), and what the preview
 *  found there. */
export interface StampNamesPayload {
  readonly stampId: string;
  readonly values: readonly { readonly language: string | null; readonly wanted: string | null; readonly before: string | null }[];
}

/** What an `issue_formats` row writes (#3728): the issue format, and the one the stamp had at the
 *  preview, null on an ordinary stamp. By id, which is what is compared; the names beside them are
 *  for the sentences, since an issue format may be deleted once no stamp carries it. */
export interface IssueFormatPayload {
  readonly stampId: string;
  readonly issueFormatId: string;
  readonly issueFormat: string;
  readonly before: { readonly id: string; readonly name: string } | null;
}

/** What a `stamp_attributes` row writes (#3809): each field it changes, the value wanted (null empties
 *  it) and what the preview found there. Compared by `key` — a dictionary's value by id, so that one
 *  renamed meanwhile is still the same; the texts are for the sentences and the result file. */
export interface StampAttributesPayload {
  readonly stampId: string;
  readonly values: readonly {
    readonly field: StampAttributeRowField;
    readonly wanted: StampAttributeValue | null;
    readonly before: StampAttributeValue | null;
  }[];
}

/** What a `translations` row writes: the text, into the language, over what the preview found. */
export interface TranslationPayload {
  readonly key: string;
  readonly language: string;
  readonly text: string;
  readonly before: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isOptional(value: unknown, check: (value: unknown) => boolean): boolean {
  return value === undefined || check(value);
}

function isTranslationWrites(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.values(value).every((fields) => isRecord(fields) && (fields.name === null || typeof fields.name === "string"))
  );
}

function isChecklistState(value: unknown): value is ChecklistState {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    isChecklistKind(value.type) &&
    isRecord(value.names) &&
    Object.values(value.names).every((name) => typeof name === "string") &&
    isTextList(value.stampIds)
  );
}

/** A stored `checklists` payload read back, or null when it is not one. */
export function readChecklistPayload(value: unknown): ChecklistPayload | null {
  if (!isRecord(value) || !isRecord(value.update)) return null;
  const update = value.update;
  const common =
    isOptional(update.name, (name) => typeof name === "string") &&
    isOptional(update.translations, isTranslationWrites) &&
    isOptional(update.type, isChecklistKind);
  if (!common) return null;
  if (!isOptional(value.after, isChecklistState) || !isOptional(value.checklistId, (id) => typeof id === "string")) return null;
  const kept = {
    ...(value.after !== undefined ? { after: value.after as ChecklistState } : {}),
    ...(typeof value.checklistId === "string" ? { checklistId: value.checklistId } : {}),
  };
  if (update.kind === "create") {
    if (!(update.issueId === null || typeof update.issueId === "string")) return null;
    if (typeof update.name !== "string" || !isOptional(update.stampIds, isTextList)) return null;
    return { update: update as unknown as ChecklistUpdate, ...kept };
  }
  if (update.kind === "change") {
    if (typeof update.checklistId !== "string") return null;
    if (!isOptional(update.add, isTextList) || !isOptional(update.remove, isTextList) || !isOptional(update.set, isTextList)) return null;
    // A change without the checklist the preview found would be written over whatever is there.
    if (!isChecklistState(update.expect)) return null;
    return { update: update as unknown as ChecklistUpdate, ...kept };
  }
  return null;
}

function isTextOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

/** A tool's body as a payload keeps one: text, numbers, yes or no, and lists of texts. */
function isToolBody(value: unknown): value is Record<string, unknown> {
  const plain = (field: unknown) => typeof field === "string" || typeof field === "number" || typeof field === "boolean" || isTextList(field);
  return isRecord(value) && Object.values(value).every(plain);
}

/** A stored `issues` payload read back, or null when it is not one. */
export function readIssuePayload(value: unknown): IssuePayload | null {
  return isRecord(value) && isToolBody(value.body) ? { body: value.body } : null;
}

/** A stored `issue_stamps` payload read back, or null when it is not one. */
export function readIssueStampsPayload(value: unknown): IssueStampsPayload | null {
  if (!isRecord(value) || !isToolBody(value.body) || typeof value.body.issue_id !== "string") return null;
  const made = value.madeChecklist;
  if (made === undefined) return { body: value.body };
  if (!isRecord(made) || typeof made.checklistId !== "string" || !isChecklistState(made.after)) return null;
  return { body: value.body, madeChecklist: { checklistId: made.checklistId, after: made.after } };
}

/** A stored `stamp_variants` payload read back, or null when it is not one. */
export function readStampVariantsPayload(value: unknown): StampVariantsPayload | null {
  if (!isRecord(value) || typeof value.stampId !== "string" || !isToolBody(value.body) || !isRecord(value.run)) return null;
  const { issueId, catalogVendorId, subtypeId, numbers } = value.run;
  if (typeof issueId !== "string" || typeof catalogVendorId !== "string" || !isTextOrNull(subtypeId) || !isTextList(numbers)) return null;
  if (!isOptional(value.mainTypeSet, (set) => typeof set === "boolean")) return null;
  return {
    stampId: value.stampId,
    body: value.body,
    run: { issueId, catalogVendorId, subtypeId, numbers },
    ...(typeof value.mainTypeSet === "boolean" ? { mainTypeSet: value.mainTypeSet } : {}),
  };
}

/** A stored `translations` payload read back, or null when it is not one. */
export function readTranslationPayload(value: unknown): TranslationPayload | null {
  if (!isRecord(value)) return null;
  const { key, language, text, before } = value;
  if (typeof key !== "string" || typeof language !== "string" || typeof text !== "string" || !isTextOrNull(before)) return null;
  return { key, language, text, before };
}

/** A stored `stamp_names` payload read back, or null when it is not one. */
export function readStampNamesPayload(value: unknown): StampNamesPayload | null {
  if (!isRecord(value) || typeof value.stampId !== "string" || !Array.isArray(value.values) || value.values.length === 0) return null;
  const values: StampNamesPayload["values"][number][] = [];
  for (const item of value.values) {
    if (!isRecord(item) || !isTextOrNull(item.language) || !isTextOrNull(item.wanted) || !isTextOrNull(item.before)) return null;
    values.push({ language: item.language, wanted: item.wanted, before: item.before });
  }
  return { stampId: value.stampId, values };
}

/** A stored `issue_formats` payload read back, or null when it is not one. */
export function readIssueFormatPayload(value: unknown): IssueFormatPayload | null {
  if (!isRecord(value)) return null;
  const { stampId, issueFormatId, issueFormat, before } = value;
  if (typeof stampId !== "string" || typeof issueFormatId !== "string" || typeof issueFormat !== "string") return null;
  if (before === null) return { stampId, issueFormatId, issueFormat, before };
  if (!isRecord(before) || typeof before.id !== "string" || typeof before.name !== "string") return null;
  return { stampId, issueFormatId, issueFormat, before: { id: before.id, name: before.name } };
}

function readAttributeValue(value: unknown): StampAttributeValue | null | undefined {
  if (value === null) return null;
  return isRecord(value) && typeof value.key === "string" && typeof value.text === "string" ? { key: value.key, text: value.text } : undefined;
}

/** A stored `stamp_attributes` payload read back, or null when it is not one. */
export function readStampAttributesPayload(value: unknown): StampAttributesPayload | null {
  if (!isRecord(value) || typeof value.stampId !== "string" || !Array.isArray(value.values) || value.values.length === 0) return null;
  const values: StampAttributesPayload["values"][number][] = [];
  for (const item of value.values) {
    if (!isRecord(item) || !isStampAttributeRowField(item.field)) return null;
    const wanted = readAttributeValue(item.wanted);
    const before = readAttributeValue(item.before);
    if (wanted === undefined || before === undefined) return null;
    values.push({ field: item.field, wanted, before });
  }
  return { stampId: value.stampId, values };
}

/** A stored payload read back as its kind's, or null when it is not one — a row of another build. */
export function readColnectIdPayload(value: unknown): ColnectIdPayload | null {
  if (!isRecord(value)) return null;
  const { stampId, colnectId, before } = value;
  if (typeof stampId !== "string" || typeof colnectId !== "string" || !isTextOrNull(before)) return null;
  return { stampId, colnectId, before };
}

export function readCatalogNumbersPayload(value: unknown): CatalogNumbersPayload | null {
  if (!isRecord(value)) return null;
  const { stampId, entries, numbers } = value;
  if (typeof stampId !== "string" || !Array.isArray(entries) || !Array.isArray(numbers)) return null;
  if (!entries.every((entry): entry is string => typeof entry === "string")) return null;
  const read: CatalogNumbersPayload["numbers"][number][] = [];
  for (const item of numbers) {
    if (!isRecord(item)) return null;
    const { catalogVendorId, number, before } = item;
    if (typeof catalogVendorId !== "string" || typeof number !== "string" || !isTextOrNull(before)) return null;
    read.push({ catalogVendorId, number, before });
  }
  return { stampId, entries, numbers: read };
}

export function readPricePayload(value: unknown): PricePayload | null {
  if (!isRecord(value)) return null;
  const { stampId, editionId, conditionId, certificateStatusId, formatId, unsettled, text, before } = value;
  if (
    typeof stampId !== "string" ||
    typeof editionId !== "string" ||
    typeof conditionId !== "string" ||
    !isTextOrNull(certificateStatusId) ||
    !isTextOrNull(formatId) ||
    typeof unsettled !== "boolean" ||
    typeof text !== "string" ||
    !isTextOrNull(before)
  ) {
    return null;
  }
  return { stampId, editionId, conditionId, certificateStatusId, formatId, unsettled, text, before };
}

/** The amount a stored price text writes: a mark by its name, a figure as a number. */
export function priceAmountOf(text: string): number | CatalogPriceMark {
  return catalogPriceMarkOf(text) ?? Number(text);
}

/** What the apply does with a row, from what its target holds now. */
export type ImportApplyStep = "write" | "unchanged" | "changed_since_preview";

/**
 * The rule every kind's apply follows (#3108). A target that already holds what the row asks for
 * is `unchanged` — so a row whose write landed before its outcome was recorded is never written a
 * second time. A target that holds neither that nor what the preview saw has been **changed since
 * the preview**, and is left alone: the preview is what the collector agreed to, and it described
 * another value. Only a target still as the preview saw it is written.
 */
export function importApplyStep(target: { readonly now: string | null; readonly before: string | null; readonly wanted: string | null }): ImportApplyStep {
  if (target.now === target.wanted) return "unchanged";
  return target.now === target.before ? "write" : "changed_since_preview";
}

/** {@link importApplyStep} over several values that are written together — a stamp's numbers in
 *  several catalogues: unchanged when all are, changed when any is, written otherwise. */
export function importApplySteps(
  targets: readonly { readonly now: string | null; readonly before: string | null; readonly wanted: string | null }[]
): ImportApplyStep {
  if (targets.every((target) => target.now === target.wanted)) return "unchanged";
  // A value already as wanted is no change to refuse: only one that is neither is.
  return targets.every((target) => target.now === target.wanted || target.now === target.before)
    ? "write"
    : "changed_since_preview";
}

export function changedSincePreview(what: string, before: string | null, now: string | null): string {
  const said = (value: string | null) => (value === null ? "nothing" : `"${value}"`);
  return `${what} held ${said(before)} at the preview and holds ${said(now)} now, so the row was left alone. Preview a new import to decide on what is there now.`;
}

// -- What a revert does (#3111) -------------------------------------------------------------------

/** What a revert does with a row the apply wrote, from what its target holds now. */
export type ImportRevertStep = "revert" | "unchanged" | "changed_since_import";

/**
 * The rule every kind's revert follows (#3111), the apply's turned round. A target that holds again
 * what it held before the import is `unchanged` — so a row put back before its outcome was recorded
 * is never put back twice. A target that holds neither that nor what the import wrote has been
 * **changed since the import**, by the collector or by something else, and is left alone: putting
 * back the old value would undo work that is not the import's. Only a target still holding what the
 * import wrote is put back. `original` null is a target that held nothing.
 */
export function importRevertStep(target: {
  readonly now: string | null;
  readonly written: string | null;
  readonly original: string | null;
}): ImportRevertStep {
  if (target.now === target.original) return "unchanged";
  return target.now === target.written ? "revert" : "changed_since_import";
}

/** {@link importRevertStep} over several values a row wrote together — a stamp's numbers in several
 *  catalogues: unchanged when all are back, changed when any is neither, put back otherwise. */
export function importRevertSteps(
  targets: readonly { readonly now: string | null; readonly written: string | null; readonly original: string | null }[]
): ImportRevertStep {
  if (targets.every((target) => target.now === target.original)) return "unchanged";
  return targets.every((target) => target.now === target.original || target.now === target.written)
    ? "revert"
    : "changed_since_import";
}

export function changedSinceImport(what: string, written: string | null, now: string | null): string {
  const said = (value: string | null) => (value === null ? "nothing" : `"${value}"`);
  return `${what} was set to ${said(written)} by the import and holds ${said(now)} now, so the row was left alone: putting back what was there before would undo a later change.`;
}

/** The sentence for a row the apply wrote with a build that did not keep what a revert needs. */
export const IMPORT_ROW_NOT_REVERTIBLE =
  "This row was applied by an earlier version of Stamporama, which did not keep what a revert needs, so it was left alone. Change it back with its own tool.";

/** The ids of what a row made (#3110), read back off its stored detail — what a revert deletes. */
export function importMadeIds(detail: string | null): { issueId?: string; stampIds?: string[]; checklistId?: string } {
  const read = storedDetail(detail);
  return {
    ...(typeof read.issueId === "string" ? { issueId: read.issueId } : {}),
    ...(isTextList(read.stampIds) ? { stampIds: read.stampIds } : {}),
    ...(typeof read.checklistId === "string" ? { checklistId: read.checklistId } : {}),
  };
}

// -- What a row reads back as ---------------------------------------------------------------------

/** A row as the preview leaves it, ready to store. */
export interface ImportRowVerdict {
  readonly line: number;
  readonly status: ImportVerdict;
  readonly reason?: string;
  /** What the result file shows of the row beside its verdict. */
  readonly detail: Record<string, unknown>;
  /** What the apply writes — only on `write`. */
  readonly payload?:
    | ColnectIdPayload
    | CatalogNumbersPayload
    | PricePayload
    | ChecklistPayload
    | IssuePayload
    | TranslationPayload
    | StampNamesPayload
    | IssueFormatPayload
    | IssueStampsPayload
    | StampVariantsPayload
    | StampAttributesPayload;
}

/** A row of an import as it is stored. */
export interface StoredImportRow {
  readonly line: number;
  readonly status: string | null;
  readonly reason: string | null;
  readonly detail: string | null;
  readonly outcome: string | null;
  readonly outcomeReason: string | null;
  /** What a revert (#3111) did with the row, and why — absent where nothing has read them. */
  readonly revertOutcome?: string | null;
  readonly revertReason?: string | null;
}

function storedDetail(detail: string | null): Record<string, unknown> {
  if (detail === null) return {};
  try {
    const parsed: unknown = JSON.parse(detail);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * A row's stored detail with what the apply made of it added (#3110): the ids of the issue and the
 * stamps a row created, or of its checklist — what the result file hands the program that goes on
 * to work with them, and what a later revert of the import has to find.
 */
export function importDetailWithMade(detail: string | null, made: Record<string, unknown>): string {
  return JSON.stringify({ ...storedDetail(detail), ...made });
}

/** One line of the result file: the row's line in the uploaded file, its verdict and reason, what
 *  it would write and what was there, and — once applied — what the apply did. */
export function importResultLine(row: StoredImportRow): string {
  return `${JSON.stringify({
    line: row.line,
    status: row.status ?? "not_previewed",
    ...(row.reason !== null ? { reason: row.reason } : {}),
    ...storedDetail(row.detail),
    ...(row.outcome !== null ? { outcome: row.outcome } : {}),
    ...(row.outcomeReason !== null ? { outcomeReason: row.outcomeReason } : {}),
    ...(row.revertOutcome ? { revertOutcome: row.revertOutcome } : {}),
    ...(row.revertReason ? { revertReason: row.revertReason } : {}),
  })}\n`;
}

export const IMPORT_RESULT_CONTENT_TYPE = "application/x-ndjson; charset=utf-8";

/** The result file's name: when the file was fetched, to the minute, UTC. */
export function importResultFileName(now: Date): string {
  const stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
  return `import-result-${stamp}.jsonl`;
}

/** A row the preview would not write, as an answer lists it. */
export interface ImportProblem {
  readonly line: number;
  readonly status: "refused" | "conflict";
  readonly reason: string;
  /** The ids the reason names — the stamps that hold the ID or the number. */
  readonly accepted?: readonly string[];
}

export function importProblem(row: StoredImportRow): ImportProblem {
  const accepted = storedDetail(row.detail).accepted;
  return {
    line: row.line,
    status: row.status === "conflict" ? "conflict" : "refused",
    reason: row.reason ?? "",
    ...(Array.isArray(accepted) && accepted.length > 0 ? { accepted: accepted.filter((id): id is string => typeof id === "string") } : {}),
  };
}

/**
 * Something worth telling the agent about a row the preview would still write (#3109) — the
 * warnings of the kind's own tool, which never refuse. Today `update_checklists`': a stamp the row
 * puts on a checklist that is then on two of one type of the same issue (or two spanning ones), and
 * a stamp the row takes off that is then on no checklist at all; and `add_stamp_variants`' own (#3789):
 * a base stamp that keeps catalogue prices of its own over its first variants (`own_prices_kept`).
 */
export interface ImportWarning {
  readonly line: number;
  readonly warning: string;
  readonly stampId: string;
  /** The stamp as the tools name one: `st 123 (Mi 12a)`. */
  readonly stamp: string;
  readonly type?: string;
  readonly issueId?: string;
  /** The checklists the stamp is on: each by id, or by the `line` of the row that creates it. */
  readonly checklists?: readonly { readonly checklistId?: string; readonly name: string; readonly line?: number }[];
}

/** A row the apply did not write, as an answer lists it. */
export interface ImportApplyProblem {
  readonly line: number;
  readonly outcome: "changed_since_preview" | "refused";
  readonly reason: string;
}

export function importApplyProblem(row: StoredImportRow): ImportApplyProblem {
  return {
    line: row.line,
    outcome: row.outcome === "changed_since_preview" ? "changed_since_preview" : "refused",
    reason: row.outcomeReason ?? "",
  };
}

/** A row the revert did not put back, as an answer lists it (#3111). */
export interface ImportRevertProblem {
  readonly line: number;
  readonly outcome: "changed_since_import" | "refused";
  readonly reason: string;
}

export function importRevertProblem(row: StoredImportRow): ImportRevertProblem {
  return {
    line: row.line,
    outcome: row.revertOutcome === "changed_since_import" ? "changed_since_import" : "refused",
    reason: row.revertReason ?? "",
  };
}

// -- What the operations answer -------------------------------------------------------------------

/** What `create_import` answers. */
export interface AgentImportCreated {
  readonly importId: string;
  readonly kind: ImportKind;
  /** Where the file is sent — once, within a quarter of an hour. */
  readonly uploadUrl: string;
  readonly uploadExpiresAt: string;
  readonly maxRows: number;
  readonly maxBytes: number;
  /** One row, as the file writes it. */
  readonly rowExample: string;
}

/** What `preview_import` answers. */
export interface AgentImportPreview {
  readonly importId: string;
  readonly kind: ImportKind;
  /** How many rows the file carried — the four counts add up to it. */
  readonly rows: number;
  readonly write: number;
  readonly unchanged: number;
  readonly refused: number;
  readonly conflicts: number;
  /** How many rows are refused or in conflict; `problems` lists the first of them. */
  readonly problemCount: number;
  readonly problems: readonly ImportProblem[];
  /** Where the kind's tool warns: how many warnings the rows to write carry, and the first of them. */
  readonly warningCount?: number;
  readonly warnings?: readonly ImportWarning[];
  /** For `stamp_attributes` (#3809): the colours, watermarks, papers and printings the file names and
   *  the collection does not have, each once — what to add before the file is sent again. */
  readonly unknownValues?: readonly ImportUnknownValues[];
  /** Every row with its verdict, as a file — once, within a quarter of an hour. */
  readonly resultUrl: string;
  readonly resultExpiresAt: string;
}

/** What `apply_import` answers. */
export interface AgentImportApply {
  readonly importId: string;
  readonly kind: ImportKind;
  /** False while rows are still waiting: call `apply_import` again to go on. */
  readonly complete: boolean;
  readonly written: number;
  /** Rows whose target already held the value when the apply reached them. */
  readonly unchanged: number;
  readonly changedSincePreview: number;
  readonly refused: number;
  /** Rows the preview meant to write that no apply has reached yet. */
  readonly remaining: number;
  readonly problemCount: number;
  readonly problems: readonly ImportApplyProblem[];
  /** Until when `revert_import` can undo what this import wrote (#3111) — once anything is written. */
  readonly revertibleUntil?: string;
  readonly resultUrl: string;
  readonly resultExpiresAt: string;
}

/** What `revert_import` answers (#3111). */
export interface AgentImportRevert {
  readonly importId: string;
  readonly kind: ImportKind;
  /** False while written rows are still waiting: call `revert_import` again to go on. */
  readonly complete: boolean;
  /** The counts so far over every call, of the rows the apply wrote. */
  readonly reverted: number;
  /** Rows whose target already held again what it held before the import. */
  readonly unchanged: number;
  readonly changedSinceImport: number;
  readonly refused: number;
  /** Written rows no revert has reached yet. */
  readonly remaining: number;
  readonly problemCount: number;
  readonly problems: readonly ImportRevertProblem[];
  readonly resultUrl: string;
  readonly resultExpiresAt: string;
}

/** The link spec of an import's two links: which import the file belongs to, and — on an upload
 *  link — its kind, which decides how long a file and a line may be before anything is stored. */
export interface ImportLinkSpec {
  readonly importId: string;
  readonly kind: ImportKind | null;
}

export function readImportLinkSpec(value: unknown): ImportLinkSpec | null {
  if (!isRecord(value) || typeof value.importId !== "string" || value.importId === "") return null;
  return { importId: value.importId, kind: isImportKind(value.kind) ? value.kind : null };
}

/** What the upload answers once the file is in. */
export interface ImportUploadAnswer {
  readonly importId: string;
  readonly kind: string;
  readonly rows: number;
  readonly next: string;
}

export function importUploadAnswer(importId: string, kind: string, rows: number): ImportUploadAnswer {
  return { importId, kind, rows, next: "Call `preview_import` with this importId." };
}

/** How many rows carry each of `statuses`, every one stated — a zero is a count too. */
export function countImportRows<S extends string>(
  counts: readonly { readonly value: string | null; readonly count: number }[],
  statuses: readonly S[]
): Record<S, number> {
  const out = Object.fromEntries(statuses.map((status) => [status, 0])) as Record<S, number>;
  for (const { value, count } of counts) {
    if (value !== null && value in out) out[value as S] += count;
  }
  return out;
}
