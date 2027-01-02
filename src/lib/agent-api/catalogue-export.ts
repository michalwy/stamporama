// `export_catalogue` (#3107): what an export file's rows say, how a file is written, and which
// calls make an export.
//
// Pure: no Prisma. The rows come off `src/lib/catalogue-export.ts`'s reads, typed structurally
// here; this module decides what each row states — in the words the list tools use for the same
// things, so a stamp read out of a file is the stamp `list_stamps` would have answered — and how a
// row becomes a line of JSONL or CSV.

import {
  CATALOGUE_EXPORT_KINDS,
  isCatalogueExportKind,
  orderedExportKinds,
  type CatalogueExportKind,
  type CatalogueExportScope,
  type CatalogueExportSelection,
} from "../catalogue-export-rules";
import type { CatalogPriceMark } from "../catalog-price-mark";
import { asChecklistKind, type ChecklistKind } from "../checklist-kind";
import { compact } from "./collection-reads";
import { invalidRequest } from "./errors";

// -- The call ----------------------------------------------------------------------------

/** The file formats. JSONL carries every kind in one file; CSV is one table, so one kind. */
export const CATALOGUE_EXPORT_FORMATS = ["jsonl", "csv"] as const;

export type CatalogueExportFormat = (typeof CATALOGUE_EXPORT_FORMATS)[number];

/** The most issues one call may name. An area is the way to ask for more. */
export const MAX_EXPORT_ISSUE_IDS = 200;

/** What a call's scope parameters came to, before anything is looked up. */
export type ExportScopeRequest =
  | { readonly kind: "area"; readonly area: string; readonly subAreas: boolean }
  | { readonly kind: "issues"; readonly issueIds: readonly string[] }
  | { readonly kind: "checklist"; readonly checklistId: string };

/**
 * Which part of the catalogue a call asks for: exactly one of `area`, `issue_ids` and
 * `checklist_id`. None is refused rather than read as *everything* — a whole collection is asked
 * for by naming its top areas, on purpose.
 */
export function exportScopeRequest(input: {
  readonly area: string | null;
  readonly subAreas: boolean | null;
  readonly issueIds: readonly string[];
  readonly checklistId: string | null;
}): ExportScopeRequest {
  const named = [
    input.area !== null ? "area" : null,
    input.issueIds.length > 0 ? "issue_ids" : null,
    input.checklistId !== null ? "checklist_id" : null,
  ].filter((name): name is string => name !== null);
  if (named.length !== 1) {
    throw invalidRequest(
      named.length === 0
        ? 'Say which part of the catalogue to export: send "area", "issue_ids" or "checklist_id", one of them.'
        : `Send one of "area", "issue_ids" and "checklist_id", not ${named.map((name) => `"${name}"`).join(" and ")}: an export covers one part of the catalogue. Ask for the other in a second call.`,
      ["area", "issue_ids", "checklist_id"]
    );
  }
  if (input.subAreas !== null && input.area === null) {
    throw invalidRequest('"sub_areas" goes with "area" only: it says whether the areas under it are exported too.');
  }
  if (input.area !== null) return { kind: "area", area: input.area, subAreas: input.subAreas ?? true };
  if (input.checklistId !== null) return { kind: "checklist", checklistId: input.checklistId };
  const issueIds = [...new Set(input.issueIds)];
  if (issueIds.length > MAX_EXPORT_ISSUE_IDS) {
    throw invalidRequest(
      `"issue_ids" names ${issueIds.length} issues; one export takes at most ${MAX_EXPORT_ISSUE_IDS}. Export their area instead, or split the list.`
    );
  }
  return { kind: "issues", issueIds };
}

/** The kinds a call asks for, once each and in the file's order. */
export function exportKinds(include: readonly string[]): CatalogueExportKind[] {
  const kinds = include.filter(isCatalogueExportKind);
  if (kinds.length === 0 || kinds.length !== include.length) {
    throw invalidRequest(
      '"include" says which rows the file carries: send one or more of the accepted values.',
      CATALOGUE_EXPORT_KINDS
    );
  }
  return orderedExportKinds(kinds);
}

/** A year span the right way round, or a refusal. */
export function checkExportYears(yearFrom: number | null, yearTo: number | null): void {
  if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) {
    throw invalidRequest(`"year_from" (${yearFrom}) is after "year_to" (${yearTo}). Swap them, or send one.`);
  }
}

/**
 * The format asked for, JSONL unless said. **A CSV file is one table**, so it carries one kind:
 * several kinds in one CSV would be several headers in one file, which no reader expects.
 */
export function exportFormat(format: string | null, kinds: readonly CatalogueExportKind[]): CatalogueExportFormat {
  const value = format ?? "jsonl";
  if (!(CATALOGUE_EXPORT_FORMATS as readonly string[]).includes(value)) {
    throw invalidRequest(`"format" is "${value}"; send one of the accepted values.`, CATALOGUE_EXPORT_FORMATS);
  }
  if (value === "csv" && kinds.length > 1) {
    throw invalidRequest(
      `A csv file is one table, so it carries one kind of row and "include" names ${kinds.length} (${kinds.join(", ")}). Send "format": "jsonl" for all of them in one file, or ask for one kind per call.`
    );
  }
  return value as CatalogueExportFormat;
}

/** `edition` narrows the prices, so it is refused where no prices were asked for. */
export function checkExportEdition(edition: string | null, kinds: readonly CatalogueExportKind[]): void {
  if (edition !== null && !kinds.includes("prices")) {
    throw invalidRequest('"edition" says which edition\'s prices to export; add "prices" to "include", or drop it.');
  }
}

// -- What a link stores ------------------------------------------------------------------

/** What a catalogue export's file link serves: the selection, already resolved to ids, and the format. */
export interface CatalogueExportSpec extends CatalogueExportSelection {
  readonly format: CatalogueExportFormat;
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function readScope(value: unknown): CatalogueExportScope | null {
  if (typeof value !== "object" || value === null) return null;
  const scope = value as Record<string, unknown>;
  if (scope.kind === "area" && isStringList(scope.areaIds)) return { kind: "area", areaIds: scope.areaIds };
  if (scope.kind === "issues" && isStringList(scope.issueIds)) return { kind: "issues", issueIds: scope.issueIds };
  if (scope.kind === "checklist" && typeof scope.checklistId === "string") {
    return { kind: "checklist", checklistId: scope.checklistId };
  }
  return null;
}

/**
 * A stored spec read back, or null when it is not one. The row was written by this module's own
 * caller, so a failure here is a row from another build — and the answer to that is to serve
 * nothing, never to guess at a selection.
 */
export function readCatalogueExportSpec(value: unknown): CatalogueExportSpec | null {
  if (typeof value !== "object" || value === null) return null;
  const spec = value as Record<string, unknown>;
  const scope = readScope(spec.scope);
  const year = (v: unknown): v is number | null => v === null || (typeof v === "number" && Number.isSafeInteger(v));
  if (
    scope === null ||
    !year(spec.yearFrom) ||
    !year(spec.yearTo) ||
    !Array.isArray(spec.kinds) ||
    spec.kinds.length === 0 ||
    !spec.kinds.every(isCatalogueExportKind) ||
    !(spec.editionId === null || typeof spec.editionId === "string") ||
    typeof spec.includeSpecialised !== "boolean" ||
    !(CATALOGUE_EXPORT_FORMATS as readonly unknown[]).includes(spec.format)
  ) {
    return null;
  }
  return {
    scope,
    yearFrom: spec.yearFrom,
    yearTo: spec.yearTo,
    kinds: orderedExportKinds(spec.kinds),
    editionId: spec.editionId,
    includeSpecialised: spec.includeSpecialised,
    format: spec.format as CatalogueExportFormat,
  };
}

// -- The rows ----------------------------------------------------------------------------

/** One stamp, in `list_stamps`' words — and its issue by id rather than by name, since the issue's
 *  own row is in the file to look it up in. */
export interface ExportStampRow {
  readonly kind: "stamp";
  readonly stampId: string;
  /** Its short number, `st 123`. */
  readonly stampNo: number;
  /** The stamp it is a variant of; absent on a stamp that is no one's variant. */
  readonly parentStampId?: string;
  /** An umbrella — it has variants under it, and a copy filed on it is of an unknown variant. */
  readonly hasVariants: boolean;
  readonly name?: string;
  /** Per-language names, keyed by ISO 639-1 code; absent when none is recorded (#3194). */
  readonly translatedNames?: Readonly<Record<string, string>>;
  readonly issuedYear?: number;
  readonly issuedMonth?: number;
  readonly issuedDay?: number;
  /** The face value and the perforation as printed, and the dictionaries' values by name (#3809) —
   *  under the names a `stamp_attributes` file takes them. */
  readonly denomination?: string;
  readonly perforation?: string;
  readonly color?: string;
  readonly watermark?: string;
  readonly paper?: string;
  readonly printing?: string;
  /** Every catalogue's number, labelled as everywhere (`Mi·PL 200`), the area's primary first. */
  readonly catalogNumbers: readonly string[];
  /** The Colnect item-ID; absent when the stamp carries none. */
  readonly colnectId?: string;
  /** The form it was issued in, by name; absent on an ordinary stamp. */
  readonly issueFormat?: string;
  /** Its first issue. */
  readonly issueId?: string;
  readonly area?: string;
}

export interface ExportStampSource {
  readonly id: string;
  readonly stampNo: number;
  readonly parentId: string | null;
  readonly name: string | null;
  readonly nameByLanguage: Readonly<Record<string, string>>;
  readonly issuedYear: number | null;
  readonly issuedMonth: number | null;
  readonly issuedDay: number | null;
  readonly denomination: string | null;
  readonly perforation: string | null;
  readonly color: string | null;
  readonly watermark: string | null;
  readonly paper: string | null;
  readonly printing: string | null;
  readonly colnectId: string | null;
  readonly issueFormat: string | null;
  readonly hasVariants: boolean;
  readonly issueId: string | null;
}

export function exportStampRow(
  row: ExportStampSource,
  extra: { readonly catalogNumbers: readonly string[]; readonly area: string | null }
): ExportStampRow {
  return compact({
    kind: "stamp" as const,
    stampId: row.id,
    stampNo: row.stampNo,
    parentStampId: row.parentId ?? undefined,
    hasVariants: row.hasVariants,
    name: row.name ?? undefined,
    translatedNames: Object.keys(row.nameByLanguage).length > 0 ? { ...row.nameByLanguage } : undefined,
    issuedYear: row.issuedYear ?? undefined,
    issuedMonth: row.issuedMonth ?? undefined,
    issuedDay: row.issuedDay ?? undefined,
    denomination: row.denomination ?? undefined,
    perforation: row.perforation ?? undefined,
    color: row.color ?? undefined,
    watermark: row.watermark ?? undefined,
    paper: row.paper ?? undefined,
    printing: row.printing ?? undefined,
    catalogNumbers: [...extra.catalogNumbers],
    colnectId: row.colnectId ?? undefined,
    issueFormat: row.issueFormat ?? undefined,
    issueId: row.issueId ?? undefined,
    area: extra.area ?? undefined,
  });
}

/** One issue, as `list_issues` names it — without the counts, which are a question about copies. */
export interface ExportIssueRow {
  readonly kind: "issue";
  readonly issueId: string;
  readonly issueNo: number;
  readonly name?: string;
  /** Per-language names, keyed by ISO 639-1 code; absent when none is recorded. */
  readonly translatedNames?: Readonly<Record<string, string>>;
  readonly year?: number;
  readonly area?: string;
  /** The declared range per catalogue, `Mi·PL 1384–1388`. */
  readonly catalogRanges: readonly string[];
  /** The prefixes the issue sets itself, `"Mi: GG"`; absent where it follows its area. */
  readonly prefixes?: readonly string[];
  /** The catalogues among `prefixes` whose prefix joins the number with no space; absent when none. */
  readonly joinedPrefixes?: readonly string[];
}

export interface ExportIssueSource {
  readonly id: string;
  readonly issueNo: number;
  readonly name: string | null;
  readonly nameByLanguage: Readonly<Record<string, string>>;
  readonly year: number | null;
}

export function exportIssueRow(
  row: ExportIssueSource,
  extra: {
    readonly area: string | null;
    readonly catalogRanges: readonly string[];
    readonly prefixes: readonly string[];
    readonly joinedPrefixes: readonly string[];
  }
): ExportIssueRow {
  return compact({
    kind: "issue" as const,
    issueId: row.id,
    issueNo: row.issueNo,
    name: row.name ?? undefined,
    translatedNames: Object.keys(row.nameByLanguage).length > 0 ? { ...row.nameByLanguage } : undefined,
    year: row.year ?? undefined,
    area: extra.area ?? undefined,
    catalogRanges: [...extra.catalogRanges],
    prefixes: extra.prefixes.length > 0 ? [...extra.prefixes] : undefined,
    joinedPrefixes: extra.joinedPrefixes.length > 0 ? [...extra.joinedPrefixes] : undefined,
  });
}

/** One checklist with **every** stamp on it, in its own order — whether or not each is in the file. */
export interface ExportChecklistRow {
  readonly kind: "checklist";
  readonly checklistId: string;
  /** Its own issue; absent on a checklist spanning issues. */
  readonly issueId?: string;
  readonly name: string;
  readonly translatedNames?: Readonly<Record<string, string>>;
  /** `standard` or `specialised`. */
  readonly type: ChecklistKind;
  readonly stampIds: readonly string[];
}

export interface ExportChecklistSource {
  readonly id: string;
  readonly issueId: string | null;
  readonly name: string;
  readonly kind: string;
  readonly nameByLanguage: Readonly<Record<string, string>>;
  readonly stampIds: readonly string[];
}

export function exportChecklistRow(row: ExportChecklistSource): ExportChecklistRow {
  return compact({
    kind: "checklist" as const,
    checklistId: row.id,
    issueId: row.issueId ?? undefined,
    name: row.name,
    translatedNames: Object.keys(row.nameByLanguage).length > 0 ? { ...row.nameByLanguage } : undefined,
    type: asChecklistKind(row.kind),
    stampIds: [...row.stampIds],
  });
}

/** One recorded catalogue price — a cell of the price grid, named as `get_catalog_prices` names one. */
export interface ExportPriceRow {
  readonly kind: "price";
  readonly stampId: string;
  /** The book and the year, `Michel Polen 2024` — what `edition` takes everywhere. */
  readonly edition: string;
  readonly condition: string;
  /** Absent for *no certificate*. */
  readonly certificate?: string;
  /** Absent for the *single*. */
  readonly format?: string;
  /** The figure, with its `currency`; both absent when the cell is a `mark`. */
  readonly amount?: string;
  readonly currency?: string;
  /** The catalogue gives no price here: `nonexistent` (it prints —) or `undeterminable` (?). */
  readonly mark?: CatalogPriceMark;
  /** The price of a copy not yet settled under an umbrella that can also be the main type. */
  readonly unsettled?: true;
}

export interface ExportPriceSource {
  readonly stampId: string;
  readonly catalogEditionId: string;
  readonly conditionId: string;
  readonly certificateStatusId: string | null;
  readonly formatId: string | null;
  readonly amount: string | null;
  readonly mark: CatalogPriceMark | null;
  readonly currency: string;
  readonly unsettled: boolean;
}

/** The names a price's ids are spelled with; an id with no name left reads as the id. */
export interface ExportPriceNames {
  readonly edition: ReadonlyMap<string, string>;
  readonly condition: ReadonlyMap<string, string>;
  readonly certificate: ReadonlyMap<string, string>;
  readonly format: ReadonlyMap<string, string>;
}

export function exportPriceRow(row: ExportPriceSource, names: ExportPriceNames): ExportPriceRow {
  return compact({
    kind: "price" as const,
    stampId: row.stampId,
    edition: names.edition.get(row.catalogEditionId) ?? row.catalogEditionId,
    condition: names.condition.get(row.conditionId) ?? row.conditionId,
    certificate: row.certificateStatusId
      ? (names.certificate.get(row.certificateStatusId) ?? row.certificateStatusId)
      : undefined,
    format: row.formatId ? (names.format.get(row.formatId) ?? row.formatId) : undefined,
    ...(row.mark ? { mark: row.mark } : { amount: row.amount ?? undefined, currency: row.currency }),
    unsettled: row.unsettled ? (true as const) : undefined,
  });
}

/**
 * The order one stamp's prices are written in: by edition as `list_catalog_editions` lists them,
 * the unsettled prices after the stamp's own, then by certificate, format and the collection's
 * order of conditions. Stable and nothing more — a reader keys on the fields, not the order.
 */
export function compareExportPrices(
  rank: { readonly edition: ReadonlyMap<string, number>; readonly condition: ReadonlyMap<string, number> }
): (a: ExportPriceSource, b: ExportPriceSource) => number {
  const of = (ranks: ReadonlyMap<string, number>, id: string) => ranks.get(id) ?? Number.MAX_SAFE_INTEGER;
  return (a, b) =>
    of(rank.edition, a.catalogEditionId) - of(rank.edition, b.catalogEditionId) ||
    Number(a.unsettled) - Number(b.unsettled) ||
    (a.certificateStatusId ?? "").localeCompare(b.certificateStatusId ?? "") ||
    (a.formatId ?? "").localeCompare(b.formatId ?? "") ||
    of(rank.condition, a.conditionId) - of(rank.condition, b.conditionId) ||
    a.conditionId.localeCompare(b.conditionId);
}

/** Copies held of one stamp in one condition — a number, never the copies. */
export interface ExportCopiesRow {
  readonly kind: "copies";
  readonly stampId: string;
  readonly condition: string;
  readonly copies: number;
}

export function exportCopiesRow(
  row: { readonly stampId: string; readonly conditionId: string; readonly copies: number },
  conditionName: ReadonlyMap<string, string>
): ExportCopiesRow {
  return {
    kind: "copies",
    stampId: row.stampId,
    condition: conditionName.get(row.conditionId) ?? row.conditionId,
    copies: row.copies,
  };
}

export type CatalogueExportRow = ExportStampRow | ExportIssueRow | ExportChecklistRow | ExportPriceRow | ExportCopiesRow;

/** The `kind` a row of each kind of the selection carries. */
export const EXPORT_ROW_KIND: Record<CatalogueExportKind, CatalogueExportRow["kind"]> = {
  issues: "issue",
  stamps: "stamp",
  checklists: "checklist",
  prices: "price",
  copies: "copies",
};

// -- The file ----------------------------------------------------------------------------

/** One row as a line of JSONL: one JSON object, `kind` first, and a line feed. */
export function jsonlLine(row: CatalogueExportRow): string {
  return `${JSON.stringify(row)}\n`;
}

/** A CSV file's columns per kind, in order. There is no `kind` column: a CSV carries one kind. */
export const CSV_COLUMNS: Record<CatalogueExportKind, readonly string[]> = {
  issues: ["issueId", "issueNo", "name", "translatedNames", "year", "area", "catalogRanges", "prefixes", "joinedPrefixes"],
  stamps: [
    "stampId",
    "stampNo",
    "parentStampId",
    "hasVariants",
    "name",
    "translatedNames",
    "issuedYear",
    "catalogNumbers",
    "colnectId",
    "issueFormat",
    "issueId",
    "area",
    // Added later (#3809), so after the columns a program may already read by position.
    "denomination",
    "perforation",
    "color",
    "watermark",
    "paper",
    "printing",
    "issuedMonth",
    "issuedDay",
  ],
  checklists: ["checklistId", "issueId", "name", "translatedNames", "type", "stampIds"],
  prices: ["stampId", "edition", "condition", "certificate", "format", "amount", "currency", "mark", "unsettled"],
  copies: ["stampId", "condition", "copies"],
};

/** What separates the items of a list inside one CSV cell. */
export const CSV_LIST_SEPARATOR = "; ";

/**
 * One value as a CSV cell's text: a list joined by {@link CSV_LIST_SEPARATOR}, a map (the
 * translated names) as a JSON object, an absent value as nothing.
 */
function cellText(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (Array.isArray(value)) return value.map((item) => String(item)).join(CSV_LIST_SEPARATOR);
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** A cell quoted as RFC 4180 quotes one: only where it holds a quote, a comma, a line break, or
 *  space at an end — and then with every quote doubled. */
export function csvCell(value: unknown): string {
  const text = cellText(value);
  return /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function csvHeader(kind: CatalogueExportKind): string {
  return `${CSV_COLUMNS[kind].join(",")}\r\n`;
}

export function csvLine(kind: CatalogueExportKind, row: CatalogueExportRow): string {
  const fields = row as unknown as Record<string, unknown>;
  return `${CSV_COLUMNS[kind].map((column) => csvCell(fields[column])).join(",")}\r\n`;
}

/** The media type a file of each format is served as. */
export const CATALOGUE_EXPORT_CONTENT_TYPE: Record<CatalogueExportFormat, string> = {
  jsonl: "application/x-ndjson; charset=utf-8",
  csv: "text/csv; charset=utf-8",
};

/** The name a downloaded file is saved under: what it is, when it was made, and its format. */
export function catalogueExportFileName(format: CatalogueExportFormat, now: Date): string {
  const stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
  return `catalogue-export-${stamp}.${format}`;
}
