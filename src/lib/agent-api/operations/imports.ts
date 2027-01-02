import "server-only";
import type { DbTransaction } from "../../db";
import { collectionDb } from "../../db-handles";
import { appBaseUrl } from "../../app-url";
import { agentFileLinkUrl } from "../../agent-file-link-rules";
import { mintAgentFileLink } from "../../agent-file-links";
import {
  countAgentImportRows,
  createAgentImport,
  deleteAgentImport,
  findAgentImport,
  firstAgentImportApplyProblems,
  firstAgentImportProblems,
  firstAgentImportRevertProblems,
  holdAgentImport,
  loadAgentImportLines,
  nextAgentImportReverts,
  nextAgentImportWrites,
  readAgentImportRows,
  recordAgentImportOutcome,
  recordAgentImportRevert,
  releaseAgentImport,
  storeAgentImportVerdicts,
  sweepAgentImports,
  type AgentImportRecord,
} from "../../agent-imports";
import { catalogPriceMarkOf } from "../../catalog-price-mark";
import { NotFoundError } from "../../platform/not-found";
import { isStampAttributeKind, type StampAttributeKind } from "../../stamp-attribute-kinds";
import { getStampAttributeLists, stampAttributeExists } from "../../stamp-attributes";
import { writeStampFacts, type StampFacts } from "../../stamps";
import { findCatalogDuplicatesForContexts, findCatalogDuplicatesForStamps, type StampDuplicateCheck } from "../../duplicate-catalog";
import { variantPriceCellKey } from "../../variant-price-cells";
import { checkTranslationLanguage, duplicateCatalogNumbers, type DuplicateHolder } from "../catalog-edits";
import { resolveAxisValue, resolveEdition, type EditionSource } from "../catalog-prices";
import type { ColnectIdHolder } from "../colnect-ids";
import { invalidRequest, isApiError, notFound } from "../errors";
import {
  IMPORT_APPLY_BUDGET_MS,
  IMPORT_REVERT_BUDGET_MS,
  IMPORT_REVERT_OUTCOMES,
  IMPORT_REVERTIBLE_STATUSES,
  IMPORT_ROW_NOT_REVERTIBLE,
  IMPORT_KINDS,
  IMPORT_KIND_TOOL,
  IMPORT_MAX_ROWS,
  IMPORT_OUTCOMES,
  IMPORT_ROW_EXAMPLE,
  IMPORT_VERDICTS,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_PROBLEMS,
  MAX_IMPORT_ROWS,
  MAX_IMPORT_UNKNOWN_VALUES,
  STAMP_ATTRIBUTE_ROW_FIELDS,
  catalogNumberImportConflict,
  changedSinceImport,
  changedSincePreview,
  checklistChangedSincePreview,
  checklistRowSpelling,
  colnectIdImportConflict,
  countImportRows,
  importApplyProblem,
  importApplyStep,
  importApplySteps,
  importAttributeGone,
  importChecklistStampsUnknown,
  importCurrencyMismatch,
  importDetailWithMade,
  importIssueFormatGone,
  importIssueFormatId,
  importListStampText,
  importMadeIds,
  importRevertProblem,
  importRevertStep,
  importRevertSteps,
  importRevertibleUntil,
  importProblem,
  importResultLine,
  importStampRefsDisagree,
  importStampUnknown,
  importTargetNamedTwice,
  importUnknownValues,
  isImportKind,
  issueImportConflict,
  issueRowSpelling,
  parseCatalogNumbersRow,
  parseChecklistRow,
  parseColnectIdRow,
  parseIssueRow,
  parsePriceRow,
  parseIssueFormatRow,
  parseIssueStampsRow,
  parseStampAttributesRow,
  parseStampNamesRow,
  parseStampVariantsRow,
  parseTranslationRow,
  priceAmountOf,
  readCatalogNumbersPayload,
  readChecklistPayload,
  readColnectIdPayload,
  readIssuePayload,
  readPricePayload,
  readIssueFormatPayload,
  readIssueStampsPayload,
  readStampAttributesPayload,
  readStampNamesPayload,
  readStampVariantsPayload,
  readTranslationPayload,
  sameVariantRun,
  simulateCatalogNumberRows,
  simulateColnectIdRows,
  simulateIssueRows,
  simulateVariantRows,
  stampAttributeLabel,
  stampAttributesKept,
  stampAttributesShown,
  stampAttributeStep,
  stampNameStep,
  stampNamesKept,
  translationKept,
  VARIANT_RUN_CHANGED,
  type AgentImportApply,
  type AgentImportCreated,
  type AgentImportPreview,
  type AgentImportRevert,
  type CatalogNumbersPayload,
  type ChecklistImportRow,
  type ChecklistPayload,
  type ColnectIdPayload,
  type ImportFileRow,
  type ImportKind,
  type ImportListStamp,
  type ImportOutcome,
  type ImportRevertOutcome,
  type ImportRowVerdict,
  type ImportStampRef,
  type ImportUnknownValues,
  type ImportWarning,
  type IssuePayload,
  type IssueSimVerdict,
  type IssueStampsPayload,
  type NumberSimRow,
  type ParsedImportRow,
  type PricePayload,
  type IssueFormatPayload,
  type StampAttributeRowField,
  type StampAttributesImportRow,
  type StampAttributesPayload,
  type StampAttributeValue,
  type StampAttributeWant,
  type StampNameStep,
  type StampNameWant,
  type StampNamesImportRow,
  type StampNamesPayload,
  type StampVariantsPayload,
  type TranslationPayload,
} from "../imports";
import { parseParameters, requiredString } from "../params";
import {
  parseTranslationKey,
  translationKey,
  unknownTranslationTargets,
  untranslatableTargets,
  type TranslationTarget,
} from "../translations";
import {
  checklistRefusalSentence,
  sameChecklistState,
  type ChecklistState,
  type ChecklistUpdate,
  type ChecklistUpdateRefusal,
} from "../../checklist-update-rules";
import type { TranslationValueMap } from "../../translations";
import {
  applyChecklistImportRow,
  checklistImportState,
  checklistUpdateOf,
  deleteImportedChecklist,
  previewChecklistImportRows,
  readChecklistUpdateFields,
  type ReadChecklistEntry,
} from "./checklists";
import { matchingVocabularyEntries, resolveVocabularyValue, type VocabularyEntry } from "../vocabulary";
import {
  addIssueStampsOperation,
  addPlannedIssueStamps,
  addPlannedStampVariants,
  addStampVariantsOperation,
  baseNotAnUmbrella,
  createIssueOperation,
  createPlannedIssue,
  loadAddSources,
  loadCatalogueWorld,
  planIssueCreation,
  planIssueStamps,
  planStampVariants,
  pricedStampsWithoutVariants,
  readStampCatalogNumbers,
  restoreBaseMainType,
  restoreStampCatalogNumbers,
  translationLanguages,
  writeStampCatalogNumbers,
  writeStampIssueFormat,
  writeStampNames,
  type CatalogueWorld,
  type IssueCreationPlan,
  type IssueStampsPlan,
  type StampVariantsPlan,
} from "./catalog-edits";
import { UNSETTLED_NEEDS_MAIN_TYPE, loadAxes, loadEditions, mainTypeUmbrellaIds, saveCatalogPriceCell } from "./catalog-prices";
import { writeStampColnectId } from "./colnect-ids";
import { loadIssueFormatEntries } from "./issue-formats";
import { loadStampLabels, type StampLabel } from "./stamp-refs";
import { readTranslationLanguage, readTranslationTexts, restoreTranslationText, writeTranslationText } from "./translations";
import { checkImportedIssueRevert, deleteRevertedIssue } from "./issue-tree";
import { checkImportedStampsRevert, deleteImportedStamps, importedStampsHeldMessage } from "./variant-tree";
import type { Operation, OperationContext, ParsedParams } from "../types";
import { logError } from "../../platform/server-log";

// Thousands of changes sent as a file (#3108): `create_import`, `preview_import`, `apply_import`.
//
// **The rows never pass through the model.** `create_import` answers a one-time link (#3107) the
// assistant's sandbox sends a JSONL file to; `preview_import` answers the counts and the first
// problems, with the full result behind another link; `apply_import` answers what was written.
//
// **Each kind is its tool, said a row at a time.** A row's value is read by the tool's own reader
// (`parseAgentColnectId`, `readStampCatalogNumbers`, `parseCellPrice` and the price axes'
// resolvers), a conflict is the tool's own refusal, and the write is the tool's own write
// (`writeStampColnectId`, `writeStampCatalogNumbers`, `saveCatalogPriceCell`) — which checks again
// at the apply, so the preview decides which rows are tried and never whether a write is allowed.
//
// **The preview writes nothing to the catalogue** — only the import's own rows, each with its
// verdict and, for a row to write, what its target held (`payload.before`). The apply compares the
// target with that and leaves alone a row whose target has changed since (`changed_since_preview`),
// records an outcome on every row it reaches, and so writes nothing a second time. It works in the
// order of the file, for a bounded time, and says when it has not finished.
//
// All three operations write (the import's own rows, then the catalogue), so all three need a
// `read_write` token: an import cannot be so much as started on a `read` one.

/** How many ids one statement asks about. */
const ID_BATCH = 1_000;

function batches<T>(items: readonly T[], size: number = ID_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// -- Reading the rows ---------------------------------------------------------------------------

/** The stamp a row names, once found. */
interface RowStamp {
  readonly stampId: string;
  readonly stampNo: number;
}

/** A row that was read and whose stamp was found. */
interface ReadRow<R> {
  readonly line: number;
  readonly row: R;
  readonly stamp: RowStamp;
}

function refusedRow(line: number, reason: string, detail: Record<string, unknown> = {}): ImportRowVerdict {
  return { line, status: "refused", reason, detail };
}

/** The refusal an `ApiError` carries, as a row's reason and the ids it names. Anything else is a
 *  defect, not a row's fault, and fails the call. */
function refusalOf(err: unknown): { reason: string; accepted: string[] } {
  if (!isApiError(err)) throw err;
  return { reason: err.message, accepted: [...(err.accepted ?? [])] };
}

function stampDetail(stamp: RowStamp): Record<string, unknown> {
  return { stampId: stamp.stampId, stampNo: stamp.stampNo };
}

/**
 * Every line read as a row of its kind and its stamp found in this collection — by id or by short
 * number, and by both only where they agree. A line that is not a row, or names no stamp here, is
 * refused on its own; the rest come back in the order of the file.
 */
async function readRows<R extends ImportStampRef>(
  context: OperationContext,
  lines: readonly ImportFileRow[],
  parse: (raw: string) => ParsedImportRow<R>
): Promise<{ verdicts: Map<number, ImportRowVerdict>; rows: ReadRow<R>[] }> {
  const verdicts = new Map<number, ImportRowVerdict>();
  const parsed: { line: number; row: R }[] = [];
  for (const line of lines) {
    const read = parse(line.raw);
    if (read.ok) parsed.push({ line: line.line, row: read.row });
    else verdicts.set(line.line, refusedRow(line.line, read.reason));
  }

  const byId = new Map<string, RowStamp>();
  const byNo = new Map<number, RowStamp>();
  const ids = [...new Set(parsed.flatMap(({ row }) => (row.stampId !== null ? [row.stampId] : [])))];
  const nos = [...new Set(parsed.flatMap(({ row }) => (row.stampNo !== null ? [row.stampNo] : [])))];
  const select = { id: true, stampNo: true } as const;
  for (const chunk of batches(ids)) {
    const found = await collectionDb(context.collectionId).stamp.findMany({ where: { collectionId: context.collectionId, id: { in: chunk } }, select });
    for (const stamp of found) byId.set(stamp.id, { stampId: stamp.id, stampNo: stamp.stampNo });
  }
  for (const chunk of batches(nos)) {
    const found = await collectionDb(context.collectionId).stamp.findMany({ where: { collectionId: context.collectionId, stampNo: { in: chunk } }, select });
    for (const stamp of found) byNo.set(stamp.stampNo, { stampId: stamp.id, stampNo: stamp.stampNo });
  }

  const rows: ReadRow<R>[] = [];
  for (const { line, row } of parsed) {
    const named = row.stampId !== null ? byId.get(row.stampId) : undefined;
    const numbered = row.stampNo !== null ? byNo.get(row.stampNo) : undefined;
    if (row.stampId !== null && !named) {
      verdicts.set(line, refusedRow(line, importStampUnknown({ stampId: row.stampId, stampNo: null })));
    } else if (row.stampNo !== null && !numbered) {
      verdicts.set(line, refusedRow(line, importStampUnknown({ stampId: null, stampNo: row.stampNo })));
    } else if (named && numbered && named.stampId !== numbered.stampId) {
      verdicts.set(line, refusedRow(line, importStampRefsDisagree(row)));
    } else {
      rows.push({ line, row, stamp: (named ?? numbered)! });
    }
  }
  return { verdicts, rows };
}

/** The rows that are the first to name their target; a later row naming it again is refused, as
 *  the batch tools refuse a stamp or a cell named twice. */
function firstPerTarget<T extends { readonly line: number; readonly stamp: RowStamp }>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  what: "stamp" | "cell",
  verdicts: Map<number, ImportRowVerdict>
): T[] {
  const firstLine = new Map<string, number>();
  const kept: T[] = [];
  for (const row of rows) {
    const key = keyOf(row);
    const earlier = firstLine.get(key);
    if (earlier !== undefined) {
      verdicts.set(row.line, refusedRow(row.line, importTargetNamedTwice(what, earlier), stampDetail(row.stamp)));
      continue;
    }
    firstLine.set(key, row.line);
    kept.push(row);
  }
  return kept;
}

function inFileOrder(lines: readonly ImportFileRow[], verdicts: ReadonlyMap<number, ImportRowVerdict>): ImportRowVerdict[] {
  return lines.map((line) => {
    const verdict = verdicts.get(line.line);
    if (!verdict) throw new Error(`Line ${line.line} was given no verdict.`);
    return verdict;
  });
}

async function labelsOf(context: OperationContext, stampIds: readonly string[], db?: DbTransaction): Promise<Map<string, StampLabel>> {
  const labels = new Map<string, StampLabel>();
  for (const chunk of batches(stampIds)) {
    for (const [id, label] of await loadStampLabels(context, chunk, db)) labels.set(id, label);
  }
  return labels;
}

// -- colnect_ids: `set_stamp_colnect_ids` ---------------------------------------------------------

async function previewColnectIds(context: OperationContext, lines: readonly ImportFileRow[]): Promise<ImportRowVerdict[]> {
  const { verdicts, rows } = await readRows(context, lines, parseColnectIdRow);
  const kept = firstPerTarget(rows, (row) => row.stamp.stampId, "stamp", verdicts);

  // The ID each stamp carries now, and every stamp carrying an ID a row wants.
  const current = new Map<string, string | null>();
  for (const chunk of batches(kept.map((row) => row.stamp.stampId))) {
    const found = await collectionDb(context.collectionId).stamp.findMany({
      where: { collectionId: context.collectionId, id: { in: chunk } },
      select: { id: true, colnectId: true },
    });
    for (const stamp of found) current.set(stamp.id, stamp.colnectId);
  }
  const holdersInDb = new Map<string, string[]>();
  for (const chunk of batches([...new Set(kept.map((row) => row.row.colnectId))])) {
    const found = await collectionDb(context.collectionId).stamp.findMany({
      where: { collectionId: context.collectionId, colnectId: { in: chunk } },
      select: { id: true, colnectId: true },
      orderBy: { id: "asc" },
    });
    for (const stamp of found) {
      if (stamp.colnectId === null) continue;
      holdersInDb.set(stamp.colnectId, [...(holdersInDb.get(stamp.colnectId) ?? []), stamp.id]);
    }
  }

  const walked = simulateColnectIdRows(
    kept.map((row) => ({
      line: row.line,
      stampId: row.stamp.stampId,
      colnectId: row.row.colnectId,
      current: current.get(row.stamp.stampId) ?? null,
    })),
    holdersInDb
  );
  const labels = await labelsOf(context, [...new Set(walked.flatMap((verdict) => verdict.holders.map((holder) => holder.stampId)))]);
  const describe = (stampId: string): ColnectIdHolder => ({
    stampId,
    name: labels.get(stampId)?.name ?? null,
    catalogNumbers: labels.get(stampId)?.catalogNumbers ?? [],
  });

  kept.forEach((row, i) => {
    const verdict = walked[i];
    const before = current.get(row.stamp.stampId) ?? null;
    const detail = {
      ...stampDetail(row.stamp),
      colnectId: row.row.colnectId,
      ...(before !== null ? { before: { colnectId: before } } : {}),
    };
    if (verdict.status === "conflict") {
      const conflict = colnectIdImportConflict(row.row.colnectId, verdict.holders, describe);
      verdicts.set(row.line, { line: row.line, status: "conflict", reason: conflict.reason, detail: { ...detail, accepted: conflict.accepted } });
    } else if (verdict.status === "unchanged") {
      verdicts.set(row.line, { line: row.line, status: "unchanged", detail });
    } else {
      const payload: ColnectIdPayload = { stampId: row.stamp.stampId, colnectId: row.row.colnectId, before };
      verdicts.set(row.line, { line: row.line, status: "write", detail, payload });
    }
  });
  return inFileOrder(lines, verdicts);
}

/** What the apply did with a row. */
interface Applied {
  readonly outcome: ImportOutcome;
  readonly reason?: string;
}

const UNREADABLE_PREVIEW: Applied = {
  outcome: "refused",
  reason: "What the preview kept of this row could not be read back, so nothing of it was written. Preview a new import.",
};

const STAMP_GONE: Applied = {
  outcome: "changed_since_preview",
  reason: "The stamp is no longer in this collection, so the row was left alone.",
};

/** A write's failure as the row's outcome: the tool's own refusal, or — for a defect, which is
 *  logged — a sentence the agent can act on. Earlier rows are already written, so the call goes on. */
function failedWrite(err: unknown, tool: string): Applied {
  if (isApiError(err)) return { outcome: "refused", reason: err.message };
  logError(`[api/v1] apply_import ${tool} row failed`, err);
  return {
    outcome: "refused",
    reason: `It failed inside Stamporama and nothing of it was written. Send it alone with \`${tool}\`; if that fails too, report it.`,
  };
}

async function applyColnectId(context: OperationContext, payload: ColnectIdPayload | null): Promise<Applied> {
  if (!payload) return UNREADABLE_PREVIEW;
  const stamp = await collectionDb(context.collectionId).stamp.findFirst({
    where: { id: payload.stampId, collectionId: context.collectionId },
    select: { colnectId: true },
  });
  if (!stamp) return STAMP_GONE;
  const step = importApplyStep({ now: stamp.colnectId, before: payload.before, wanted: payload.colnectId });
  if (step === "unchanged") return { outcome: "unchanged" };
  if (step === "changed_since_preview") {
    return { outcome: step, reason: changedSincePreview("The stamp's Colnect ID", payload.before, stamp.colnectId) };
  }
  try {
    await writeStampColnectId(context, payload.stampId, payload.colnectId);
    return { outcome: "written" };
  } catch (err) {
    return failedWrite(err, IMPORT_KIND_TOOL.colnect_ids);
  }
}

// -- catalog_numbers: `update_stamps` -------------------------------------------------------------

/** The name of the row's field in a refusal — the file's spelling of `catalog_numbers`. */
const NUMBERS_FIELD = "catalogNumbers";

async function previewCatalogNumbers(context: OperationContext, lines: readonly ImportFileRow[]): Promise<ImportRowVerdict[]> {
  const { verdicts, rows } = await readRows(context, lines, parseCatalogNumbersRow);
  const kept = firstPerTarget(rows, (row) => row.stamp.stampId, "stamp", verdicts);
  const world = await loadCatalogueWorld(context);
  const vendorName = new Map(world.vendors.map((vendor) => [vendor.id, vendor.abbreviation ?? vendor.name]));

  interface StampRow {
    readonly name: string | null;
    readonly catalogNumbers: { catalogVendorId: string; number: string }[];
    readonly stampAreaLinks: { collectionAreaId: string; isPrimary: boolean }[];
    readonly issueMemberships: { issue: { name: string | null; year: number | null } }[];
  }
  const stamps = new Map<string, StampRow>();
  for (const chunk of batches(kept.map((row) => row.stamp.stampId))) {
    const found = await collectionDb(context.collectionId).stamp.findMany({
      where: { collectionId: context.collectionId, id: { in: chunk } },
      select: {
        id: true,
        name: true,
        catalogNumbers: { select: { catalogVendorId: true, number: true } },
        stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
        issueMemberships: { select: { issue: { select: { name: true, year: true } } }, take: 1 },
      },
    });
    for (const stamp of found) stamps.set(stamp.id, stamp);
  }

  // Each row's numbers read on `update_stamp`'s rules; what it refuses, the row is refused with.
  interface NumbersRow {
    readonly row: (typeof kept)[number];
    readonly stamp: StampRow;
    readonly sent: { catalogVendorId: string; number: string }[];
    readonly numbers: Map<string, string>;
  }
  const read: NumbersRow[] = [];
  for (const row of kept) {
    const stamp = stamps.get(row.stamp.stampId);
    if (!stamp) {
      verdicts.set(row.line, refusedRow(row.line, importStampUnknown({ stampId: row.stamp.stampId, stampNo: null })));
      continue;
    }
    try {
      const { sent, numbers } = readStampCatalogNumbers(world, stamp, row.row.entries, NUMBERS_FIELD);
      read.push({ row, stamp, sent, numbers });
    } catch (err) {
      const { reason, accepted } = refusalOf(err);
      verdicts.set(row.line, refusedRow(row.line, reason, { ...stampDetail(row.stamp), ...(accepted.length > 0 ? { accepted } : {}) }));
    }
  }

  const checks = await findCatalogDuplicatesForStamps(
    context.ownerId,
    context.collectionId,
    read.map(({ row, sent }) => ({ stampId: row.stamp.stampId, candidates: sent }))
  );
  const currentOf = (stamp: StampRow, catalogVendorId: string): string | null =>
    stamp.catalogNumbers.find((number) => number.catalogVendorId === catalogVendorId)?.number.trim() ?? null;
  const walked = simulateCatalogNumberRows(
    read.map(({ row, stamp }): NumberSimRow => {
      const issue = stamp.issueMemberships[0]?.issue;
      return {
        line: row.line,
        self: { stampId: row.stamp.stampId, name: stamp.name, issueName: issue?.name ?? null, issueYear: issue?.year ?? null },
        checks: (checks.get(row.stamp.stampId) ?? []).map((check) => ({
          catalogVendorId: check.catalogVendorId,
          identityKey: check.identityKey,
          label: check.label,
          holders: check.stamps.map(
            (holder): DuplicateHolder => ({
              stampId: holder.stampId,
              name: holder.name,
              issueName: holder.issueName,
              issueYear: holder.issueYear,
            })
          ),
          changed: currentOf(stamp, check.catalogVendorId) !== check.number,
        })),
      };
    })
  );

  read.forEach(({ row, stamp, sent, numbers }, i) => {
    const verdict = walked[i];
    const named = [...new Set(sent.map((number) => number.catalogVendorId))];
    const detail = {
      ...stampDetail(row.stamp),
      catalogNumbers: row.row.entries,
      before: Object.fromEntries(named.map((vendorId) => [vendorName.get(vendorId) ?? vendorId, currentOf(stamp, vendorId)])),
    };
    if (verdict.status === "conflict") {
      const conflict = catalogNumberImportConflict(verdict.conflicts);
      verdicts.set(row.line, { line: row.line, status: "conflict", reason: conflict.reason, detail: { ...detail, accepted: conflict.accepted } });
    } else if (verdict.status === "unchanged") {
      verdicts.set(row.line, { line: row.line, status: "unchanged", detail });
    } else {
      const payload: CatalogNumbersPayload = {
        stampId: row.stamp.stampId,
        entries: row.row.entries,
        numbers: named.map((catalogVendorId) => ({
          catalogVendorId,
          number: numbers.get(catalogVendorId)!.trim(),
          before: currentOf(stamp, catalogVendorId),
        })),
      };
      verdicts.set(row.line, { line: row.line, status: "write", detail, payload });
    }
  });
  return inFileOrder(lines, verdicts);
}

async function applyCatalogNumbers(
  context: OperationContext,
  world: CatalogueWorld,
  payload: CatalogNumbersPayload | null
): Promise<Applied> {
  if (!payload) return UNREADABLE_PREVIEW;
  const stamp = await collectionDb(context.collectionId).stamp.findFirst({
    where: { id: payload.stampId, collectionId: context.collectionId },
    select: { catalogNumbers: { select: { catalogVendorId: true, number: true } } },
  });
  if (!stamp) return STAMP_GONE;
  const now = new Map(stamp.catalogNumbers.map((number) => [number.catalogVendorId, number.number.trim()]));
  const targets = payload.numbers.map((number) => ({
    now: now.get(number.catalogVendorId) ?? null,
    before: number.before,
    wanted: number.number,
  }));
  const step = importApplySteps(targets);
  if (step === "unchanged") return { outcome: "unchanged" };
  if (step === "changed_since_preview") {
    const moved = targets.find((target) => target.now !== target.wanted && target.now !== target.before)!;
    return { outcome: step, reason: changedSincePreview("The stamp's catalogue number", moved.before, moved.now) };
  }
  try {
    const written = await writeStampCatalogNumbers(context, world, payload.stampId, payload.entries, NUMBERS_FIELD);
    return { outcome: written };
  } catch (err) {
    return failedWrite(err, IMPORT_KIND_TOOL.catalog_numbers);
  }
}

// -- prices: `set_catalog_prices` -----------------------------------------------------------------

/** A cell's key in a file: the grid's own, and whether it is the umbrella's unsettled price. */
function importCellKey(cell: {
  stampId: string;
  editionId: string;
  conditionId: string;
  certificateStatusId: string | null;
  formatId: string | null;
  unsettled: boolean;
}): string {
  const key = variantPriceCellKey(cell.stampId, cell.editionId, cell.conditionId, cell.certificateStatusId, cell.formatId);
  return `${key}~${cell.unsettled ? "unsettled" : "own"}`;
}

const CELL_SELECT = { stampId: true, catalogEditionId: true, conditionId: true, certificateStatusId: true, formatId: true, price: true, mark: true } as const;

/** What a stored cell holds, as a write's text compares with it: a mark by its name, a figure to cents. */
function cellText(row: { price: { toFixed(digits: number): string } | null; mark: string | null }): string {
  return catalogPriceMarkOf(row.mark) ?? row.price?.toFixed(2) ?? "";
}

/** A figure or a mark as an answer names it. */
function held(text: string): { amount: string } | { mark: string } {
  const mark = catalogPriceMarkOf(text);
  return mark ? { mark } : { amount: text };
}

async function previewPrices(context: OperationContext, lines: readonly ImportFileRow[]): Promise<ImportRowVerdict[]> {
  const { verdicts, rows } = await readRows(context, lines, parsePriceRow);
  const [editions, axes] = await Promise.all([loadEditions(context), loadAxes(context, { forPrices: true })]);
  const nameOf = (entries: VocabularyEntry[], id: string) => entries.find((entry) => entry.id === id)?.name ?? id;

  // Each row's cell, its axes resolved as `set_catalog_prices` resolves them.
  interface Cell {
    readonly line: number;
    readonly stamp: RowStamp;
    readonly edition: EditionSource;
    readonly conditionId: string;
    readonly certificateStatusId: string | null;
    readonly formatId: string | null;
    readonly unsettled: boolean;
    readonly text: string;
  }
  const resolved: Cell[] = [];
  for (const { line, row, stamp } of rows) {
    let cell: Cell;
    try {
      cell = {
        line,
        stamp,
        edition: resolveEdition(row.edition, editions, "edition"),
        conditionId: resolveVocabularyValue(row.condition, axes.conditions, { vocabulary: "condition", parameter: "condition" }),
        certificateStatusId: resolveAxisValue(row.certificate, axes.certificates, "none", {
          vocabulary: "certificate status",
          parameter: "certificate",
        }),
        formatId: resolveAxisValue(row.format, axes.formats, "single", { vocabulary: "format", parameter: "format" }),
        unsettled: row.unsettled,
        text: row.text,
      };
    } catch (err) {
      const { reason, accepted } = refusalOf(err);
      verdicts.set(line, refusedRow(line, reason, { ...stampDetail(stamp), ...(accepted.length > 0 ? { accepted } : {}) }));
      continue;
    }
    if (row.currency !== null && row.currency.toLocaleUpperCase() !== cell.edition.currency.toLocaleUpperCase()) {
      const edition = `${cell.edition.catalogName} ${cell.edition.year}`;
      verdicts.set(line, refusedRow(line, importCurrencyMismatch(row.currency, edition, cell.edition.currency), stampDetail(stamp)));
      continue;
    }
    resolved.push(cell);
  }
  const keyOf = (cell: Cell) => importCellKey({ ...cell, stampId: cell.stamp.stampId, editionId: cell.edition.id });
  const cells = firstPerTarget(resolved, keyOf, "cell", verdicts);

  // What each cell holds now, and which stamps take an unsettled price at all.
  const current = new Map<string, string>();
  const editionIds = [...new Set(cells.map((cell) => cell.edition.id))];
  const anyUnsettled = cells.some((cell) => cell.unsettled);
  const mainTypes = new Set<string>();
  for (const chunk of batches([...new Set(cells.map((cell) => cell.stamp.stampId))])) {
    const where = { stampId: { in: chunk }, catalogEditionId: { in: editionIds }, stamp: { collectionId: context.collectionId } };
    const [own, unsettled] = await Promise.all([
      collectionDb(context.collectionId).stampCatalogPrice.findMany({ where, select: CELL_SELECT }),
      anyUnsettled ? collectionDb(context.collectionId).stampUnsettledPrice.findMany({ where, select: CELL_SELECT }) : [],
    ]);
    for (const [rowsOf, isUnsettled] of [[own, false], [unsettled, true]] as const) {
      for (const row of rowsOf) {
        current.set(importCellKey({ ...row, editionId: row.catalogEditionId, unsettled: isUnsettled }), cellText(row));
      }
    }
  }
  for (const chunk of batches([...new Set(cells.filter((cell) => cell.unsettled).map((cell) => cell.stamp.stampId))])) {
    for (const id of await mainTypeUmbrellaIds(context, chunk)) mainTypes.add(id);
  }

  for (const cell of cells) {
    const before = current.get(keyOf(cell)) ?? null;
    const detail = {
      ...stampDetail(cell.stamp),
      edition: `${cell.edition.catalogName} ${cell.edition.year}`,
      condition: nameOf(axes.conditions, cell.conditionId),
      ...(cell.certificateStatusId ? { certificate: nameOf(axes.certificates, cell.certificateStatusId) } : {}),
      ...(cell.formatId ? { format: nameOf(axes.formats, cell.formatId) } : {}),
      ...held(cell.text),
      currency: cell.edition.currency,
      ...(cell.unsettled ? { unsettled: true } : {}),
      ...(before !== null ? { before: held(before) } : {}),
    };
    if (cell.unsettled && !mainTypes.has(cell.stamp.stampId)) {
      verdicts.set(cell.line, refusedRow(cell.line, UNSETTLED_NEEDS_MAIN_TYPE, detail));
    } else if (before === cell.text) {
      verdicts.set(cell.line, { line: cell.line, status: "unchanged", detail });
    } else {
      const payload: PricePayload = {
        stampId: cell.stamp.stampId,
        editionId: cell.edition.id,
        conditionId: cell.conditionId,
        certificateStatusId: cell.certificateStatusId,
        formatId: cell.formatId,
        unsettled: cell.unsettled,
        text: cell.text,
        before,
      };
      verdicts.set(cell.line, { line: cell.line, status: "write", detail, payload });
    }
  }
  return inFileOrder(lines, verdicts);
}

async function applyPrice(context: OperationContext, payload: PricePayload | null): Promise<Applied> {
  if (!payload) return UNREADABLE_PREVIEW;
  const stamp = await collectionDb(context.collectionId).stamp.findFirst({ where: { id: payload.stampId, collectionId: context.collectionId }, select: { id: true } });
  if (!stamp) return STAMP_GONE;
  const where = {
    stampId: payload.stampId,
    catalogEditionId: payload.editionId,
    conditionId: payload.conditionId,
    certificateStatusId: payload.certificateStatusId,
    formatId: payload.formatId,
  };
  const select = { price: true, mark: true } as const;
  const cell = payload.unsettled
    ? await collectionDb(context.collectionId).stampUnsettledPrice.findFirst({ where, select })
    : await collectionDb(context.collectionId).stampCatalogPrice.findFirst({ where, select });
  const now = cell ? cellText(cell) : null;
  const step = importApplyStep({ now, before: payload.before, wanted: payload.text });
  if (step === "unchanged") return { outcome: "unchanged" };
  if (step === "changed_since_preview") return { outcome: step, reason: changedSincePreview("The cell", payload.before, now) };
  if (payload.unsettled && !(await mainTypeUmbrellaIds(context, [payload.stampId])).has(payload.stampId)) {
    return { outcome: "refused", reason: UNSETTLED_NEEDS_MAIN_TYPE };
  }
  try {
    await saveCatalogPriceCell(context, {
      stampId: payload.stampId,
      catalogEditionId: payload.editionId,
      conditionId: payload.conditionId,
      certificateStatusId: payload.certificateStatusId,
      formatId: payload.formatId,
      unsettled: payload.unsettled,
      amount: priceAmountOf(payload.text),
    });
    return { outcome: "written" };
  } catch (err) {
    // The grid's write throws plain errors for an axis that is gone; the tool says only that the
    // cell could not be saved, and so does a row.
    if (!isApiError(err)) logError("[api/v1] apply_import set_catalog_prices row failed", err);
    return { outcome: "refused", reason: "The price could not be saved. Nothing changed in this cell." };
  }
}

// -- checklists: `update_checklists` (#3109) ------------------------------------------------------
//
// **A row is one entry of `update_checklists`, and the file is one call of it.** The row's fields
// are read by that tool's own reader (`readChecklistUpdateFields`), and the preview is the tool's
// own preview over every row at once (`previewChecklistImportRows` — the many-checklists core, one
// transaction rolled back), so a later row sees what an earlier one would do, and the warnings are
// the tool's, read off where the stamps would be after the whole file. The apply then runs a row at
// a time through the same core, each row carrying the checklist as the preview found it: the core
// refuses a checklist that is no longer that (`changed`), and writes the import's record of the row
// in the row's own transaction — a new checklist is never made twice.

/** A stamp as the tools name one in a sentence: `st 123 (Mi 12a)`. */
function stampLabelText(labels: ReadonlyMap<string, StampLabel>, stampId: string): string {
  const found = labels.get(stampId);
  if (!found) return stampId;
  return found.catalogNumbers[0] ? `st ${found.stampNo} (${found.catalogNumbers[0]})` : `st ${found.stampNo}`;
}

function refusalStampIds(refusal: ChecklistUpdateRefusal): readonly string[] {
  return "stampIds" in refusal ? refusal.stampIds : [];
}

/** A warning as a row's detail carries it: ids, for the program that reads the result file. */
interface RowWarning {
  readonly warning: "on_two_checklists" | "on_no_checklist";
  readonly stampId: string;
  readonly type?: string;
  readonly issueId?: string;
  readonly checklists?: readonly { readonly checklistId?: string; readonly name: string; readonly line?: number }[];
}

/** What a preview answers beside the rows' verdicts: its tool's warnings, where it has any. */
interface PreviewOutput {
  readonly verdicts: ImportRowVerdict[];
  readonly warnings?: ImportWarning[];
  readonly unknownValues?: ImportUnknownValues[];
}

async function previewChecklists(context: OperationContext, lines: readonly ImportFileRow[]): Promise<PreviewOutput> {
  const verdicts = new Map<number, ImportRowVerdict>();

  // Each row read as the entry it is. One after another: the reader looks the collection's
  // languages up for a row that carries translated names.
  const read: { line: number; entry: Extract<ReadChecklistEntry, { ok: true }>; lists: ChecklistImportRow["lists"] }[] = [];
  for (const line of lines) {
    const parsed = parseChecklistRow(line.raw);
    if (!parsed.ok) {
      verdicts.set(line.line, refusedRow(line.line, parsed.reason));
      continue;
    }
    const entry = await readChecklistUpdateFields(context, parsed.row.body);
    if (!entry.ok) {
      const accepted = entry.accepted && entry.accepted.length > 0 ? { accepted: [...entry.accepted] } : {};
      verdicts.set(line.line, refusedRow(line.line, checklistRowSpelling(entry.reason), accepted));
      continue;
    }
    read.push({ line: line.line, entry, lists: parsed.row.lists });
  }

  // The stamps of every list, found once over the whole file — by id or by short number.
  const ids = new Set<string>();
  const nos = new Set<number>();
  for (const { lists } of read) {
    for (const list of Object.values(lists)) {
      for (const stamp of list) {
        if ("stampId" in stamp) ids.add(stamp.stampId);
        else nos.add(stamp.stampNo);
      }
    }
  }
  const knownIds = new Set<string>();
  const idByNo = new Map<number, string>();
  for (const chunk of batches([...ids])) {
    const found = await collectionDb(context.collectionId).stamp.findMany({ where: { collectionId: context.collectionId, id: { in: chunk } }, select: { id: true } });
    for (const stamp of found) knownIds.add(stamp.id);
  }
  for (const chunk of batches([...nos])) {
    const found = await collectionDb(context.collectionId).stamp.findMany({
      where: { collectionId: context.collectionId, stampNo: { in: chunk } },
      select: { id: true, stampNo: true },
    });
    for (const stamp of found) idByNo.set(stamp.stampNo, stamp.id);
  }
  const idOf = (stamp: ImportListStamp): string | null =>
    "stampId" in stamp ? (knownIds.has(stamp.stampId) ? stamp.stampId : null) : (idByNo.get(stamp.stampNo) ?? null);

  // Each row's update. A stamp put on a checklist must be one of the collection's, as the tool
  // refuses an entry over a stamp it cannot name; one to take off that names nothing is reported.
  const updates: ChecklistUpdate[] = [];
  const lineOf: number[] = [];
  const notFoundOf = new Map<number, string[]>();
  for (const { line, entry, lists } of read) {
    const strangers = (["stamps", "add", "set"] as const).flatMap((name) => {
      const unknown = (lists[name] ?? []).filter((stamp) => idOf(stamp) === null);
      return unknown.length > 0 ? [importChecklistStampsUnknown(name, unknown)] : [];
    });
    if (strangers.length > 0) {
      verdicts.set(line, refusedRow(line, strangers[0]));
      continue;
    }
    const strict = (name: "stamps" | "add" | "set"): string[] | undefined => lists[name]?.flatMap((stamp) => idOf(stamp) ?? []);
    const stamps = strict("stamps");
    const add = strict("add");
    const set = strict("set");
    let remove: string[] | undefined;
    if (lists.remove) {
      remove = [];
      for (const stamp of lists.remove) {
        const id = idOf(stamp);
        if (id !== null) remove.push(id);
        else notFoundOf.set(line, [...(notFoundOf.get(line) ?? []), importListStampText(stamp)]);
      }
    }
    updates.push(checklistUpdateOf(entry, { stamps, add, remove, set }));
    lineOf.push(line);
  }

  // The whole file as one preview of `update_checklists`.
  const result = await previewChecklistImportRows(context, updates);

  // The warnings, each on the rows that brought it about: the rows that took the stamp off, or
  // that put it on one of the checklists named — or changed that checklist's type.
  const rowWarnings = new Map<number, RowWarning[]>();
  const warn = (line: number, warning: RowWarning) => rowWarnings.set(line, [...(rowWarnings.get(line) ?? []), warning]);
  for (const warning of result.warnings) {
    for (const outcome of result.outcomes) {
      if (outcome.status === "refused") continue;
      const line = lineOf[outcome.index];
      if (warning.warning === "on_no_checklist") {
        if (outcome.removed.includes(warning.stampId)) warn(line, { warning: warning.warning, stampId: warning.stampId });
        continue;
      }
      const among = warning.checklists.some((checklist) =>
        checklist.entry !== undefined ? checklist.entry === outcome.index : checklist.checklistId === outcome.checklistId
      );
      if (!among || !(outcome.added.includes(warning.stampId) || outcome.changed.includes("type"))) continue;
      warn(line, {
        warning: warning.warning,
        stampId: warning.stampId,
        type: warning.type,
        ...(warning.issueId ? { issueId: warning.issueId } : {}),
        checklists: warning.checklists.map((checklist) => ({
          ...(checklist.checklistId ? { checklistId: checklist.checklistId } : {}),
          name: checklist.name,
          ...(checklist.entry !== undefined ? { line: lineOf[checklist.entry] } : {}),
        })),
      });
    }
  }

  const named = new Set<string>();
  for (const outcome of result.outcomes) {
    if (outcome.status === "refused") for (const id of refusalStampIds(outcome.refusal)) named.add(id);
  }
  for (const warnings of rowWarnings.values()) for (const warning of warnings) named.add(warning.stampId);
  const labels = await labelsOf(context, [...named]);
  const label = (stampId: string) => stampLabelText(labels, stampId);

  for (const outcome of result.outcomes) {
    const line = lineOf[outcome.index];
    if (outcome.status === "refused") {
      const stampIds = refusalStampIds(outcome.refusal);
      verdicts.set(
        line,
        refusedRow(line, checklistRowSpelling(checklistRefusalSentence(outcome.refusal, label)), stampIds.length > 0 ? { accepted: [...stampIds] } : {})
      );
      continue;
    }
    const notFound = notFoundOf.get(line);
    const warnings = rowWarnings.get(line);
    const detail: Record<string, unknown> = {
      ...(outcome.checklistId ? { checklistId: outcome.checklistId } : {}),
      name: outcome.name,
      ...(outcome.status === "created" ? { creates: true } : {}),
      ...(outcome.changed.length > 0 ? { changed: outcome.changed } : {}),
      added: outcome.added,
      removed: outcome.removed,
      ...(outcome.notOnChecklist.length > 0 ? { notOnChecklist: outcome.notOnChecklist } : {}),
      ...(notFound ? { notFound } : {}),
      ...(warnings ? { warnings } : {}),
    };
    if (outcome.status === "unchanged") {
      verdicts.set(line, { line, status: "unchanged", detail });
      continue;
    }
    const update = updates[outcome.index];
    if (update.kind === "change" && !outcome.before) throw new Error(`Line ${line}: a changed checklist came back without what it was.`);
    verdicts.set(line, {
      line,
      status: "write",
      detail,
      payload: { update: update.kind === "change" ? { ...update, expect: outcome.before } : update },
    });
  }

  const warnings: ImportWarning[] = [];
  for (const line of lines) {
    for (const warning of rowWarnings.get(line.line) ?? []) {
      warnings.push({ line: line.line, ...warning, stamp: label(warning.stampId) });
    }
  }
  return { verdicts: inFileOrder(lines, verdicts), warnings };
}

/** What the core did with a row, as the import records it. */
async function checklistApplied(
  context: OperationContext,
  update: ChecklistUpdate,
  outcome: Awaited<ReturnType<typeof applyChecklistImportRow>>,
  tx?: DbTransaction
): Promise<Applied> {
  if (outcome.status === "unchanged") return { outcome: "unchanged" };
  if (outcome.status !== "refused") return { outcome: "written" };
  const refusal = outcome.refusal;
  if (refusal.code === "changed") {
    return { outcome: "changed_since_preview", reason: checklistChangedSincePreview(refusal.checklistName) };
  }
  if (refusal.code === "unknown_checklist" && update.kind === "change") {
    return { outcome: "changed_since_preview", reason: "The checklist is no longer in this collection, so the row was left alone." };
  }
  const labels = await labelsOf(context, [...refusalStampIds(refusal)], tx);
  return {
    outcome: "refused",
    reason: checklistRowSpelling(checklistRefusalSentence(refusal, (stampId) => stampLabelText(labels, stampId))),
  };
}

/** The row was answered for while this call was writing it, so this call's writes are given up. */
class RowAnsweredAlready extends Error {}

/**
 * One row through the many-checklists core, **its outcome recorded in the transaction that writes
 * it**: were the record written afterwards, a call cut off between the two would leave a new
 * checklist made and its row unanswered, and the next call would make it again. And a row some
 * other call answered meanwhile is not written a second time: the record refuses, and the
 * transaction goes with it. Exported for the tests, which answer for a row behind its back.
 */
export async function applyChecklistRow(
  context: OperationContext,
  importId: string,
  row: { readonly line: number; readonly detail: string | null },
  payload: ChecklistPayload | null
): Promise<Applied> {
  if (!payload) return UNREADABLE_PREVIEW;
  try {
    let recorded: Applied | null = null;
    const outcome = await applyChecklistImportRow(context, payload.update, async (tx, written) => {
      const applied = await checklistApplied(context, payload.update, written, tx);
      // A checklist the row made is named in the row's detail from here on (#3110).
      const made = written.status === "created" && written.checklistId ? { checklistId: written.checklistId } : null;
      const detail = made ? importDetailWithMade(row.detail, made) : undefined;
      // And the checklist as the row's write left it is kept beside the write, for a revert (#3111).
      let kept: string | undefined;
      if (applied.outcome === "written" && written.status !== "refused" && written.checklistId) {
        const after = await checklistImportState(context, written.checklistId, tx);
        if (after) kept = JSON.stringify({ ...payload, after, checklistId: written.checklistId } satisfies ChecklistPayload);
      }
      if (!(await recordAgentImportOutcome(context.collectionId, importId, row.line, applied.outcome, applied.reason ?? null, tx, detail, kept))) {
        throw new RowAnsweredAlready();
      }
      recorded = applied;
    });
    return recorded ?? (await checklistApplied(context, payload.update, outcome));
  } catch (err) {
    // Nothing of this call's was written, and the row keeps the outcome it has: what is answered
    // here is recorded nowhere.
    if (err instanceof RowAnsweredAlready) return { outcome: "unchanged" };
    return failedWrite(err, IMPORT_KIND_TOOL.checklists);
  }
}

// -- issues: `create_issues` (#3110) ----------------------------------------------------------------
//
// **A row is one issue of `create_issues`** — the body of one `create_issue` call. The preview reads
// it with that tool's own parser and runs everything the tool checks before it writes
// (`planIssueCreation`); what is left is the one check that looks at the collection's stamps — a
// generated stamp the collection already has — which the preview makes for the whole file at once
// and walks in the order of the file, so a row whose stamps an earlier row creates is seen too. The
// apply is the tool's own write (`createPlannedIssue`), which checks all of it again, with the
// import's record of the row written in the transaction that creates the issue: an issue is not
// safe to create twice.

function issueDetail(body: Record<string, unknown>, plan: IssueCreationPlan): Record<string, unknown> {
  return {
    area: plan.areaName,
    ...(body.year !== undefined ? { year: body.year } : {}),
    ...(body.name !== undefined ? { name: body.name } : {}),
    ...(body.catalog_numbers !== undefined ? { catalogNumbers: body.catalog_numbers } : {}),
    stamps: plan.stampCount,
  };
}

function issueParams(body: Record<string, unknown>): ParsedParams {
  return parseParameters(createIssueOperation.parameters, { path: {}, query: new URLSearchParams(), body });
}

async function previewIssues(context: OperationContext, lines: readonly ImportFileRow[]): Promise<PreviewOutput> {
  const verdicts = new Map<number, ImportRowVerdict>();
  const world = await loadCatalogueWorld(context);

  // Each row as the issue `create_issue` would make of it — or that tool's refusal.
  const planned: { line: number; body: Record<string, unknown>; plan: IssueCreationPlan }[] = [];
  for (const line of lines) {
    const parsed = parseIssueRow(line.raw);
    if (!parsed.ok) {
      verdicts.set(line.line, refusedRow(line.line, parsed.reason));
      continue;
    }
    try {
      const plan = await planIssueCreation(context, world, issueParams(parsed.row.body));
      planned.push({ line: line.line, body: parsed.row.body, plan });
    } catch (err) {
      verdicts.set(line.line, refusedCreation(line.line, err));
    }
  }

  // The stamps every row would generate, against the collection's — once for the whole file — and
  // against the rows before it.
  const checks = await findCatalogDuplicatesForContexts(
    context.ownerId,
    context.collectionId,
    planned.map(({ plan }) => ({ context: plan.prefixContext, candidates: plan.candidates }))
  );
  const walked = simulateIssueRows(
    planned.map(({ line }, at) => ({
      line,
      held: checks[at].some((check) => check.stamps.length > 0),
      identities: checks[at].map((check) => ({ key: check.identityKey, label: check.label })),
    }))
  );

  planned.forEach(({ line, body, plan }, at) => {
    const detail = issueDetail(body, plan);
    const payload: IssuePayload = { body };
    verdicts.set(line, numbersTaken(line, checks[at], walked[at].taken, detail) ?? { line, status: "write", detail, payload });
  });
  return { verdicts: inFileOrder(lines, verdicts) };
}

/** The conflict of a row that would create a number the collection has, or that an earlier row of
 *  the file creates — null when it takes neither. */
function numbersTaken(
  line: number,
  checks: readonly StampDuplicateCheck[],
  taken: IssueSimVerdict["taken"],
  detail: Record<string, unknown>
): ImportRowVerdict | null {
  const held = checks.filter((check) => check.stamps.length > 0);
  if (held.length > 0) {
    // The tool's own refusal of a number the collection has, counted as the collision it is.
    const duplicate = duplicateCatalogNumbers(held);
    return { line, status: "conflict", reason: duplicate.message, detail: { ...detail, accepted: [...(duplicate.accepted ?? [])] } };
  }
  return taken.length > 0 ? { line, status: "conflict", reason: issueImportConflict(taken), detail } : null;
}

/** A tool's refusal of a row that creates, in the row's own spelling. */
function refusedCreation(line: number, err: unknown, detail: Record<string, unknown> = {}): ImportRowVerdict {
  const refusal = refusalOf(err);
  return refusedRow(line, issueRowSpelling(refusal.reason), { ...detail, ...(refusal.accepted.length > 0 ? { accepted: refusal.accepted } : {}) });
}

/**
 * One row of issues through `create_issue`'s own write, **its outcome and the ids of what it made
 * recorded in the transaction that creates the issue** — for the reason `applyChecklistRow` gives:
 * an issue written twice is there twice. A number the collection took since the preview is the
 * tool's refusal, answered on the row. Exported for the tests, as `applyChecklistRow` is.
 */
export async function applyIssueRow(
  context: OperationContext,
  world: CatalogueWorld,
  importId: string,
  row: { readonly line: number; readonly detail: string | null },
  payload: IssuePayload | null
): Promise<Applied> {
  if (!payload) return UNREADABLE_PREVIEW;
  try {
    await createPlannedIssue(context, world, issueParams(payload.body), async (tx, created) => {
      const detail = importDetailWithMade(row.detail, { issueId: created.id, stampIds: created.stampIds });
      if (!(await recordAgentImportOutcome(context.collectionId, importId, row.line, "written", null, tx, detail))) throw new RowAnsweredAlready();
    });
    return { outcome: "written" };
  } catch (err) {
    return failedCreation(err, "create_issue");
  }
}

// -- issue_stamps: `add_issue_stamps`, and stamp_variants: `add_stamp_variants` (#3789) --------------
//
// **A row is the body of one call**, previewed and applied as a row of issues is: the tool's own
// parser and plan over the whole file's issues and stamps read at once (`loadAddSources`), the numbers
// looked up for the whole file and walked in its order, and at the apply the tool's own write with
// the row's outcome and the new stamps' ids recorded in the transaction that creates them. A row
// cannot name a stamp the same file creates: variants of new stamps go in a second file, made from
// the first one's result.

async function previewIssueStamps(context: OperationContext, lines: readonly ImportFileRow[]): Promise<PreviewOutput> {
  const verdicts = new Map<number, ImportRowVerdict>();
  const rows: { line: number; issueId: string; body: Record<string, unknown> }[] = [];
  for (const line of lines) {
    const parsed = parseIssueStampsRow(line.raw);
    if (parsed.ok) rows.push({ line: line.line, ...parsed.row });
    else verdicts.set(line.line, refusedRow(line.line, parsed.reason));
  }
  const [world, sources] = await Promise.all([loadCatalogueWorld(context), loadAddSources(context, { issueIds: rows.map((row) => row.issueId) })]);

  const planned: { line: number; body: Record<string, unknown>; plan: IssueStampsPlan }[] = [];
  for (const { line, issueId, body } of rows) {
    try {
      planned.push({ line, body, plan: await planIssueStamps(context, world, sources, issueStampsParams(body)) });
    } catch (err) {
      verdicts.set(line, refusedCreation(line, err, { issueId }));
    }
  }
  const checks = await findCatalogDuplicatesForContexts(
    context.ownerId,
    context.collectionId,
    planned.map(({ plan }) => ({ context: plan.prefixContext, candidates: plan.candidates }))
  );
  const walked = simulateIssueRows(planned.map(({ line }, at) => ({ line, ...numbersOf(checks[at]) })));

  planned.forEach(({ line, body, plan }, at) => {
    const detail = {
      issueId: plan.issueId,
      catalogNumbers: body.catalog_numbers,
      ...(body.checklist !== undefined ? { checklist: body.checklist } : {}),
      stamps: plan.input.count,
    };
    const payload: IssueStampsPayload = { body };
    verdicts.set(line, numbersTaken(line, checks[at], walked[at].taken, detail) ?? { line, status: "write", detail, payload });
  });
  return { verdicts: inFileOrder(lines, verdicts) };
}

function issueStampsParams({ issue_id, ...body }: Record<string, unknown>): ParsedParams {
  return parseParameters(addIssueStampsOperation.parameters, { path: { issue_id: String(issue_id) }, query: new URLSearchParams(), body });
}

function stampVariantsParams(stampId: string, body: Record<string, unknown>): ParsedParams {
  return parseParameters(addStampVariantsOperation.parameters, { path: { stamp_id: stampId }, query: new URLSearchParams(), body });
}

/** A row's numbers as the walks read them. */
function numbersOf(checks: readonly StampDuplicateCheck[]) {
  return {
    held: checks.some((check) => check.stamps.length > 0),
    identities: checks.map((check) => ({ key: check.identityKey, label: check.label })),
  };
}

/**
 * One row through `add_issue_stamps`' own write, recorded as {@link applyIssueRow} records one. The
 * checklist the stamps joined is named on the row, and one made for them is kept as the row left it,
 * for a revert. Exported for the tests, as `applyChecklistRow` is.
 */
export async function applyIssueStampsRow(
  context: OperationContext,
  world: CatalogueWorld,
  importId: string,
  row: { readonly line: number; readonly detail: string | null },
  payload: IssueStampsPayload | null
): Promise<Applied> {
  if (!payload) return UNREADABLE_PREVIEW;
  try {
    const sources = await loadAddSources(context, { issueIds: [String(payload.body.issue_id)] });
    const plan = await planIssueStamps(context, world, sources, issueStampsParams(payload.body));
    await addPlannedIssueStamps(context, plan, async (tx, { stampIds, checklist }) => {
      const detail = importDetailWithMade(row.detail, {
        stampIds,
        checklistId: checklist?.id ?? null,
        ...(checklist?.created ? { checklistCreated: true } : {}),
      });
      const after = checklist?.created ? await checklistImportState(context, checklist.id, tx) : null;
      const kept = after
        ? JSON.stringify({ ...payload, madeChecklist: { checklistId: checklist!.id, after } } satisfies IssueStampsPayload)
        : undefined;
      if (!(await recordAgentImportOutcome(context.collectionId, importId, row.line, "written", null, tx, detail, kept))) throw new RowAnsweredAlready();
    });
    return { outcome: "written" };
  } catch (err) {
    return failedCreation(err, IMPORT_KIND_TOOL.issue_stamps);
  }
}

/** Why a row that creates was not written: answered for meanwhile, the tool's refusal in the row's
 *  own spelling, or a defect. */
function failedCreation(err: unknown, tool: string): Applied {
  if (err instanceof RowAnsweredAlready) return { outcome: "unchanged" };
  if (isApiError(err)) return { outcome: "refused", reason: issueRowSpelling(err.message) };
  return failedWrite(err, tool);
}

async function previewStampVariants(context: OperationContext, lines: readonly ImportFileRow[]): Promise<PreviewOutput> {
  const { verdicts, rows } = await readRows(context, lines, parseStampVariantsRow);
  const [world, sources] = await Promise.all([
    loadCatalogueWorld(context),
    loadAddSources(context, { stampIds: rows.map((row) => row.stamp.stampId) }),
  ]);

  const planned: { row: (typeof rows)[number]; plan: StampVariantsPlan }[] = [];
  for (const row of rows) {
    try {
      const params = stampVariantsParams(row.stamp.stampId, row.row.body);
      planned.push({ row, plan: planStampVariants(world, sources, row.stamp.stampId, params) });
    } catch (err) {
      verdicts.set(row.line, refusedCreation(row.line, err, stampDetail(row.stamp)));
    }
  }
  const checks = await findCatalogDuplicatesForContexts(
    context.ownerId,
    context.collectionId,
    planned.map(({ plan }) => ({ context: plan.prefixContext, candidates: plan.candidates }))
  );
  const walked = simulateVariantRows(
    planned.map(({ row, plan }, at) => ({
      line: row.line,
      stampId: plan.stampId,
      makesUmbrella: plan.makesUmbrella,
      needsUmbrella: plan.needsUmbrella,
      ...numbersOf(checks[at]),
    }))
  );
  // A base stamp's own prices stay in place over its first variants, and the tool says so — unless
  // the row says that they are the main type's.
  const keeps = planned.map(({ plan }, at) => walked[at].firstVariants && plan.baseCanBeMainType !== true);
  const priced = await pricedStampsWithoutVariants(context, planned.flatMap(({ plan }, at) => (keeps[at] ? [plan.stampId] : [])));
  const labels = await labelsOf(context, [...priced.keys()]);

  const warnings: ImportWarning[] = [];
  planned.forEach(({ row, plan }, at) => {
    const { line } = row;
    const kept = keeps[at] ? priced.get(plan.stampId) : undefined;
    const detail = {
      ...stampDetail(row.stamp),
      issueId: plan.issueId,
      numbers: plan.numbers,
      ...(kept ? { ownPricesKept: kept } : {}),
    };
    if (walked[at].notUmbrella) {
      verdicts.set(line, refusedCreation(line, baseNotAnUmbrella(), detail));
      return;
    }
    const { issueId, catalogVendorId, subtypeId, numbers } = plan;
    const payload: StampVariantsPayload = { stampId: plan.stampId, body: row.row.body, run: { issueId, catalogVendorId, subtypeId, numbers } };
    verdicts.set(line, numbersTaken(line, checks[at], walked[at].taken, detail) ?? { line, status: "write", detail, payload });
    if (kept) warnings.push({ line, warning: "own_prices_kept", stampId: plan.stampId, stamp: stampLabelText(labels, plan.stampId) });
  });
  return { verdicts: inFileOrder(lines, verdicts), warnings };
}

/**
 * One row through `add_stamp_variants`' own write, recorded as {@link applyIssueRow} records one.
 * Suffixes hang off the base stamp's number, so a row that no longer comes to the run the preview
 * showed is left alone. The base stamp's own prices left in place are said on the row as they were at
 * the write, and a main-type option the row changed is kept for a revert. Exported for the tests, as
 * `applyChecklistRow` is.
 */
export async function applyStampVariantsRow(
  context: OperationContext,
  world: CatalogueWorld,
  importId: string,
  row: { readonly line: number; readonly detail: string | null },
  payload: StampVariantsPayload | null
): Promise<Applied> {
  if (!payload) return UNREADABLE_PREVIEW;
  try {
    const sources = await loadAddSources(context, { stampIds: [payload.stampId] });
    if (!sources.stamps.has(payload.stampId)) return STAMP_GONE;
    const plan = planStampVariants(world, sources, payload.stampId, stampVariantsParams(payload.stampId, payload.body));
    if (!sameVariantRun(plan, payload.run)) return { outcome: "changed_since_preview", reason: VARIANT_RUN_CHANGED };
    await addPlannedStampVariants(context, plan, async (tx, { stampIds, ownPricesKept, mainTypeChanged }) => {
      const detail = importDetailWithMade(row.detail, {
        stampIds,
        ownPricesKept: ownPricesKept ? { priceCount: ownPricesKept.priceCount, editions: ownPricesKept.editions } : undefined,
      });
      const kept =
        mainTypeChanged && plan.baseCanBeMainType !== null
          ? JSON.stringify({ ...payload, mainTypeSet: plan.baseCanBeMainType } satisfies StampVariantsPayload)
          : undefined;
      if (!(await recordAgentImportOutcome(context.collectionId, importId, row.line, "written", null, tx, detail, kept))) throw new RowAnsweredAlready();
    });
    return { outcome: "written" };
  } catch (err) {
    return failedCreation(err, IMPORT_KIND_TOOL.stamp_variants);
  }
}

// -- translations: `set_translations` (#3110) -------------------------------------------------------
//
// **A row is one entry of `set_translations`, with the language its call would carry** — a file may
// span languages, as a file of prices spans editions. The key is read by that tool's own reader, the
// language checked as it checks one, and the texts read as it reads them; a text that has another
// translation is kept unless the row says `replace`, as the tool keeps it unless its call does. The
// apply is the first three kinds' step: the translation as wanted is `unchanged`, one that is no
// longer what the preview found is left alone, and the write is the tool's.

const TEXT_GONE: Applied = {
  outcome: "changed_since_preview",
  reason: "The text is no longer in this collection, so the row was left alone.",
};

/** A language as a row names it, checked once a call: the checked code, or the tool's refusal. */
type CheckedLanguage = string | { readonly reason: string; readonly accepted: string[] };

async function checkedLanguage(context: OperationContext, known: Map<string, CheckedLanguage>, raw: string): Promise<CheckedLanguage> {
  let language = known.get(raw);
  if (language === undefined) {
    try {
      language = await readTranslationLanguage(context, raw);
    } catch (err) {
      language = refusalOf(err);
    }
    known.set(raw, language);
  }
  return language;
}

async function previewTranslations(context: OperationContext, lines: readonly ImportFileRow[]): Promise<PreviewOutput> {
  const verdicts = new Map<number, ImportRowVerdict>();
  const languages = new Map<string, CheckedLanguage>();
  const firstLine = new Map<string, number>();
  const read: { line: number; key: string; language: string; text: string; replace: boolean; target: TranslationTarget }[] = [];
  for (const line of lines) {
    const parsed = parseTranslationRow(line.raw);
    if (!parsed.ok) {
      verdicts.set(line.line, refusedRow(line.line, parsed.reason));
      continue;
    }
    const language = await checkedLanguage(context, languages, parsed.row.language);
    if (typeof language !== "string") {
      verdicts.set(line.line, refusedRow(line.line, language.reason, language.accepted.length > 0 ? { accepted: language.accepted } : {}));
      continue;
    }
    let target: TranslationTarget;
    try {
      target = parseTranslationKey(parsed.row.key, "key");
    } catch (err) {
      const refusal = refusalOf(err);
      verdicts.set(line.line, refusedRow(line.line, refusal.reason, refusal.accepted.length > 0 ? { accepted: refusal.accepted } : {}));
      continue;
    }
    const key = translationKey(target);
    const named = `${language} ${key}`;
    const earlier = firstLine.get(named);
    if (earlier !== undefined) {
      verdicts.set(line.line, refusedRow(line.line, importTargetNamedTwice("text", earlier), { key, language }));
      continue;
    }
    firstLine.set(named, line.line);
    read.push({ line: line.line, key, language, text: parsed.row.text, replace: parsed.row.replace, target });
  }

  // Every text's own value and its translation, a language at a time.
  const texts = new Map<string, Awaited<ReturnType<typeof readTranslationTexts>>>();
  for (const language of new Set(read.map((row) => row.language))) {
    const targets = read.filter((row) => row.language === language).map((row) => row.target);
    texts.set(language, await readTranslationTexts(context, language, targets));
  }

  for (const row of read) {
    const found = texts.get(row.language)?.get(row.key);
    const detail = { key: row.key, language: row.language, text: row.text };
    if (!found) {
      verdicts.set(row.line, refusedRow(row.line, unknownTranslationTargets([row.key]).message, detail));
    } else if (found.text === "") {
      verdicts.set(row.line, refusedRow(row.line, untranslatableTargets([row.key]).message, detail));
    } else if (found.current === row.text) {
      verdicts.set(row.line, { line: row.line, status: "unchanged", detail });
    } else if (found.current !== null && !row.replace) {
      verdicts.set(row.line, {
        line: row.line,
        status: "unchanged",
        reason: translationKept(found.current),
        detail: { ...detail, current: found.current },
      });
    } else {
      const payload: TranslationPayload = { key: row.key, language: row.language, text: row.text, before: found.current };
      verdicts.set(row.line, {
        line: row.line,
        status: "write",
        detail: { ...detail, ...(found.current !== null ? { before: found.current } : {}) },
        payload,
      });
    }
  }
  return { verdicts: inFileOrder(lines, verdicts) };
}

async function applyTranslation(
  context: OperationContext,
  languages: Map<string, CheckedLanguage>,
  payload: TranslationPayload | null
): Promise<Applied> {
  if (!payload) return UNREADABLE_PREVIEW;
  let target: TranslationTarget;
  try {
    target = parseTranslationKey(payload.key, "key");
  } catch {
    return UNREADABLE_PREVIEW;
  }
  // The language again, as the tool checks it on every call: one the collection no longer keeps
  // translations in is that tool's refusal.
  const language = await checkedLanguage(context, languages, payload.language);
  if (typeof language !== "string") return { outcome: "refused", reason: language.reason };
  const found = (await readTranslationTexts(context, language, [target])).get(payload.key);
  if (!found) return TEXT_GONE;
  // Emptied in the collection's own language since the preview: the tool's refusal of such a text.
  if (found.text === "") return { outcome: "refused", reason: untranslatableTargets([payload.key]).message };
  const step = importApplyStep({ now: found.current, before: payload.before, wanted: payload.text });
  if (step === "unchanged") return { outcome: "unchanged" };
  if (step === "changed_since_preview") {
    return { outcome: step, reason: changedSincePreview("The translation", payload.before, found.current) };
  }
  try {
    await writeTranslationText(context, target, language, payload.text);
    return { outcome: "written" };
  } catch (err) {
    return failedWrite(err, IMPORT_KIND_TOOL.translations);
  }
}

// -- stamp_names: `update_stamp`'s `name` and `names` (#3193) ------------------------------------------
//
// **A row is one stamp's names, on `update_stamp`'s rules** — its own name, its translated names in
// the languages the collection keeps, and `clear` for what to take off — **with the `translations`
// kind's rule for a name that is there** (the owner, 2026-12-13): a different name is kept, counted
// `unchanged` with its current value in the result file, unless the row says `replace`. The apply
// and the revert are the other kinds' steps over every name the row changes, and the write is the
// stamp form's (`writeStampNames`).

/** A stamp's own name and its translated names, as the preview and the apply compare them. */
interface StampNamesNow {
  readonly name: string | null;
  readonly names: Readonly<Record<string, string>>;
}

/** Every stamp's names, by id; a stamp not in this collection is absent. */
async function readStampNames(context: OperationContext, stampIds: readonly string[]): Promise<Map<string, StampNamesNow>> {
  const out = new Map<string, StampNamesNow>();
  for (const chunk of batches([...new Set(stampIds)])) {
    const found = await collectionDb(context.collectionId).stamp.findMany({
      where: { collectionId: context.collectionId, id: { in: chunk } },
      select: { id: true, name: true, translations: { select: { language: true, name: true } } },
    });
    for (const stamp of found) {
      const names: Record<string, string> = {};
      for (const translation of stamp.translations) {
        const name = (translation.name ?? "").trim();
        if (name !== "") names[translation.language] = name;
      }
      out.set(stamp.id, { name: (stamp.name ?? "").trim() || null, names });
    }
  }
  return out;
}

function stampNameNow(now: StampNamesNow, language: string | null): string | null {
  return language === null ? now.name : (now.names[language] ?? null);
}

/** The names a row asks for, its languages checked as `update_stamp` checks `names` and
 *  `clear_names` — a refusal throws. */
function stampNameWants(row: StampNamesImportRow, languages: readonly string[], defaultLanguage: string): StampNameWant[] {
  const wants: StampNameWant[] = [];
  if (row.name !== null) wants.push({ language: null, wanted: row.name });
  if (row.clearName) wants.push({ language: null, wanted: null });
  const named = new Set<string>();
  for (const entry of row.names) {
    const language = checkTranslationLanguage(entry.language, "names", languages, defaultLanguage);
    if (named.has(language)) throw invalidRequest(`"names" names the language "${language}" twice. Send one entry per language.`);
    named.add(language);
    wants.push({ language, wanted: entry.name });
  }
  for (const raw of row.clearLanguages) {
    const language = checkTranslationLanguage(raw, "clear", languages, defaultLanguage);
    if (named.has(language)) throw invalidRequest(`The language "${language}" is both in "names" and in "clear". Send one or the other.`);
    named.add(language);
    wants.push({ language, wanted: null });
  }
  return wants;
}

/** Names as the result file shows them: the stamp's own as `name`, the rest under `names`. */
function namesShown(entries: readonly { readonly language: string | null; readonly value: string | null }[]): Record<string, unknown> {
  const own = entries.find((entry) => entry.language === null);
  const translated = entries.filter((entry) => entry.language !== null);
  return {
    ...(own ? { name: own.value } : {}),
    ...(translated.length > 0 ? { names: Object.fromEntries(translated.map((entry) => [entry.language, entry.value])) } : {}),
  };
}

async function previewStampNames(context: OperationContext, lines: readonly ImportFileRow[]): Promise<PreviewOutput> {
  const { verdicts, rows } = await readRows(context, lines, parseStampNamesRow);
  const kept = firstPerTarget(rows, (row) => row.stamp.stampId, "stamp", verdicts);
  const { languages, defaultLanguage } = await translationLanguages(context);

  const wanted: { line: number; stamp: (typeof kept)[number]["stamp"]; row: StampNamesImportRow; wants: StampNameWant[] }[] = [];
  for (const { line, row, stamp } of kept) {
    try {
      wanted.push({ line, stamp, row, wants: stampNameWants(row, languages, defaultLanguage) });
    } catch (err) {
      const refusal = refusalOf(err);
      verdicts.set(line, refusedRow(line, refusal.reason, { ...stampDetail(stamp), ...(refusal.accepted.length > 0 ? { accepted: refusal.accepted } : {}) }));
    }
  }

  const names = await readStampNames(context, wanted.map((entry) => entry.stamp.stampId));
  for (const { line, stamp, row, wants } of wanted) {
    const now = names.get(stamp.stampId);
    if (!now) {
      verdicts.set(line, refusedRow(line, importStampUnknown({ stampId: stamp.stampId, stampNo: null })));
      continue;
    }
    const steps: StampNameStep[] = wants.map((want) => stampNameStep(want, stampNameNow(now, want.language), row.replace));
    const detail = {
      ...stampDetail(stamp),
      ...namesShown(wants.map((want) => ({ language: want.language, value: want.wanted }))),
    };
    const writes = steps.flatMap((step) => (step.step === "write" ? [step] : []));
    const keptNames = steps.flatMap((step) => (step.step === "kept" ? [step] : []));
    const current =
      keptNames.length > 0 ? { current: namesShown(keptNames.map((step) => ({ language: step.language, value: step.current }))) } : {};
    if (writes.length === 0) {
      verdicts.set(line, {
        line,
        status: "unchanged",
        ...(keptNames.length > 0 ? { reason: stampNamesKept(keptNames) } : {}),
        detail: { ...detail, ...current },
      });
      continue;
    }
    const replaced = writes.filter((write) => write.before !== null);
    const payload: StampNamesPayload = {
      stampId: stamp.stampId,
      values: writes.map((write) => ({ language: write.language, wanted: write.wanted, before: write.before })),
    };
    verdicts.set(line, {
      line,
      status: "write",
      detail: {
        ...detail,
        ...(replaced.length > 0 ? { before: namesShown(replaced.map((write) => ({ language: write.language, value: write.before }))) } : {}),
        ...current,
      },
      payload,
    });
  }
  return { verdicts: inFileOrder(lines, verdicts) };
}

/** The write of a stamp's names: each value's name — wanted at the apply, before at the revert. */
function stampNamesWrite(
  values: StampNamesPayload["values"],
  pick: (value: StampNamesPayload["values"][number]) => string | null
): { name?: string | null; translations?: TranslationValueMap } {
  const own = values.find((value) => value.language === null);
  const translated = values.filter((value) => value.language !== null);
  return {
    ...(own ? { name: pick(own) } : {}),
    ...(translated.length > 0 ? { translations: Object.fromEntries(translated.map((value) => [value.language!, { name: pick(value) }])) } : {}),
  };
}

function stampNameLabel(language: string | null): string {
  return language === null ? "The stamp's name" : `The stamp's ${language} name`;
}

async function applyStampNames(context: OperationContext, payload: StampNamesPayload | null): Promise<Applied> {
  if (!payload) return UNREADABLE_PREVIEW;
  const now = (await readStampNames(context, [payload.stampId])).get(payload.stampId);
  if (!now) return STAMP_GONE;
  const targets = payload.values.map((value) => ({ ...value, now: stampNameNow(now, value.language) }));
  const step = importApplySteps(targets);
  if (step === "unchanged") return { outcome: "unchanged" };
  if (step === "changed_since_preview") {
    const moved = targets.find((target) => target.now !== target.wanted && target.now !== target.before)!;
    return { outcome: step, reason: changedSincePreview(stampNameLabel(moved.language), moved.before, moved.now) };
  }
  // The languages again, as `update_stamp` checks them on every call: one the collection no longer
  // keeps translations in is that tool's refusal.
  try {
    const { languages, defaultLanguage } = await translationLanguages(context);
    for (const value of payload.values) {
      if (value.language !== null && value.wanted !== null) checkTranslationLanguage(value.language, "names", languages, defaultLanguage);
    }
    await writeStampNames(context, payload.stampId, stampNamesWrite(payload.values, (value) => value.wanted));
    return { outcome: "written" };
  } catch (err) {
    return failedWrite(err, IMPORT_KIND_TOOL.stamp_names);
  }
}

// -- issue_formats: `update_stamps`' `issue_format` (#3728) --------------------------------------------
//
// **A row is one stamp's issue format, on that tool's rules**: another one that is there is replaced,
// as the tool replaces it — the row in the result file names it under `before` — and only the named
// stamp changes, never its variants. An issue format the collection does not have is refused with the
// ones it has, and `none` is refused too: no row clears. Compared by id, so one renamed meanwhile is
// still the same.

/** Every stamp's issue format, by the stamp's id — null on an ordinary stamp; a stamp not in this
 *  collection is absent. */
async function readStampIssueFormats(
  context: OperationContext,
  stampIds: readonly string[]
): Promise<Map<string, { id: string; name: string } | null>> {
  const out = new Map<string, { id: string; name: string } | null>();
  for (const chunk of batches(stampIds)) {
    const found = await collectionDb(context.collectionId).stamp.findMany({
      where: { collectionId: context.collectionId, id: { in: chunk } },
      select: { id: true, issueFormat: { select: { id: true, name: true } } },
    });
    for (const stamp of found) out.set(stamp.id, stamp.issueFormat);
  }
  return out;
}

async function previewIssueFormats(context: OperationContext, lines: readonly ImportFileRow[]): Promise<ImportRowVerdict[]> {
  const { verdicts, rows } = await readRows(context, lines, parseIssueFormatRow);
  const kept = firstPerTarget(rows, (row) => row.stamp.stampId, "stamp", verdicts);
  const formats = await loadIssueFormatEntries(context);
  const nameOf = new Map(formats.map((format) => [format.id, format.name]));
  const current = await readStampIssueFormats(context, kept.map((row) => row.stamp.stampId));

  for (const { line, row, stamp } of kept) {
    let issueFormatId: string;
    try {
      issueFormatId = importIssueFormatId(row.issueFormat, formats);
    } catch (err) {
      const refusal = refusalOf(err);
      verdicts.set(line, refusedRow(line, refusal.reason, { ...stampDetail(stamp), ...(refusal.accepted.length > 0 ? { accepted: refusal.accepted } : {}) }));
      continue;
    }
    const before = current.get(stamp.stampId) ?? null;
    const issueFormat = nameOf.get(issueFormatId)!;
    const detail = { ...stampDetail(stamp), issueFormat };
    if (before?.id === issueFormatId) {
      verdicts.set(line, { line, status: "unchanged", detail });
      continue;
    }
    const payload: IssueFormatPayload = { stampId: stamp.stampId, issueFormatId, issueFormat, before };
    verdicts.set(line, {
      line,
      status: "write",
      detail: { ...detail, ...(before ? { before: { issueFormat: before.name } } : {}) },
      payload,
    });
  }
  return inFileOrder(lines, verdicts);
}

const STAMP_ISSUE_FORMAT = "The stamp's issue format";

async function applyIssueFormat(context: OperationContext, payload: IssueFormatPayload | null): Promise<Applied> {
  if (!payload) return UNREADABLE_PREVIEW;
  const now = (await readStampIssueFormats(context, [payload.stampId])).get(payload.stampId);
  if (now === undefined) return STAMP_GONE;
  const step = importApplyStep({ now: now?.id ?? null, before: payload.before?.id ?? null, wanted: payload.issueFormatId });
  if (step === "unchanged") return { outcome: "unchanged" };
  if (step === "changed_since_preview") {
    return { outcome: step, reason: changedSincePreview(STAMP_ISSUE_FORMAT, payload.before?.name ?? null, now?.name ?? null) };
  }
  try {
    if (!(await loadIssueFormatEntries(context)).some((format) => format.id === payload.issueFormatId)) {
      return { outcome: "refused", reason: importIssueFormatGone(payload.issueFormat, "preview") };
    }
    await writeStampIssueFormat(context, payload.stampId, payload.issueFormatId);
    return { outcome: "written" };
  } catch (err) {
    return failedWrite(err, IMPORT_KIND_TOOL.issue_formats);
  }
}

// -- stamp_attributes: `update_stamp`'s printed facts, dictionary values and date (#3809) ---------------
//
// **A row is one stamp's facts, on `update_stamp`'s rules for those fields, with the `stamp_names`
// kind's rule field by field**: an empty field is filled, a different value is kept — and told under
// `current` — unless the row says `replace`, and `clear` empties. A dictionary's value the collection
// does not have refuses the row; nothing is added to a dictionary, and the preview names each such
// value once. Only the named stamp changes, not its variants.
//
// **The write is its own** (`writeStampFacts`), not the stamp form's: it touches only the fields the
// row changes, and only while each still holds what this call read.

const STAMP_FACT: Record<StampAttributeRowField, keyof StampFacts> = {
  denomination: "denomination",
  perforation: "perforation",
  color: "colorId",
  watermark: "watermarkId",
  paper: "paperId",
  printing: "printingId",
  issuedYear: "issuedYear",
  issuedMonth: "issuedMonth",
  issuedDay: "issuedDay",
};

interface StampFactsNow {
  /** The columns as stored, for the write's own check. */
  readonly stored: StampFacts;
  readonly values: Readonly<Record<StampAttributeRowField, StampAttributeValue | null>>;
}

const NAMED = { select: { name: true } } as const;

/** Every stamp's facts, by id; a stamp not in this collection is absent. */
async function readStampFacts(context: OperationContext, stampIds: readonly string[]): Promise<Map<string, StampFactsNow>> {
  const out = new Map<string, StampFactsNow>();
  for (const chunk of batches(stampIds)) {
    const found = await collectionDb(context.collectionId).stamp.findMany({
      where: { collectionId: context.collectionId, id: { in: chunk } },
      select: {
        id: true,
        denomination: true,
        perforation: true,
        colorId: true,
        watermarkId: true,
        paperId: true,
        printingId: true,
        issuedYear: true,
        issuedMonth: true,
        issuedDay: true,
        color: NAMED,
        watermark: NAMED,
        paper: NAMED,
        printing: NAMED,
      },
    });
    for (const { id, color, watermark, paper, printing, ...stored } of found) {
      const plain = (value: string | number | null): StampAttributeValue | null => {
        const text = value === null ? "" : String(value).trim();
        return text === "" ? null : { key: text, text };
      };
      const named = (key: string | null, row: { name: string } | null): StampAttributeValue | null =>
        key === null ? null : { key, text: row?.name ?? key };
      out.set(id, {
        stored,
        values: {
          denomination: plain(stored.denomination),
          perforation: plain(stored.perforation),
          color: named(stored.colorId, color),
          watermark: named(stored.watermarkId, watermark),
          paper: named(stored.paperId, paper),
          printing: named(stored.printingId, printing),
          issuedYear: plain(stored.issuedYear),
          issuedMonth: plain(stored.issuedMonth),
          issuedDay: plain(stored.issuedDay),
        },
      });
    }
  }
  return out;
}

async function previewStampAttributes(context: OperationContext, lines: readonly ImportFileRow[]): Promise<PreviewOutput> {
  const { verdicts, rows } = await readRows(context, lines, parseStampAttributesRow);
  const kept = firstPerTarget(rows, (row) => row.stamp.stampId, "stamp", verdicts);
  const lists = await getStampAttributeLists(context.ownerId, context.collectionId);

  // A file names the same few values over and over, so each is looked up once.
  const resolved = new Map<string, { value: StampAttributeValue } | { refusal: { reason: string; accepted: string[] }; unknown: boolean }>();
  const resolve = (kind: StampAttributeKind, value: string) => {
    const key = `${kind}\n${value}`;
    const known = resolved.get(key);
    if (known) return known;
    let answer: NonNullable<ReturnType<typeof resolved.get>>;
    try {
      const id = resolveVocabularyValue(value, lists[kind], { vocabulary: kind, parameter: kind });
      answer = { value: { key: id, text: lists[kind].find((entry) => entry.id === id)!.name } };
    } catch (err) {
      answer = { refusal: refusalOf(err), unknown: matchingVocabularyEntries(value, lists[kind]).length === 0 };
    }
    resolved.set(key, answer);
    return answer;
  };

  const unknown: { field: StampAttributeKind; value: string }[] = [];
  const wanted: { line: number; stamp: RowStamp; row: StampAttributesImportRow; wants: StampAttributeWant[] }[] = [];
  for (const { line, row, stamp } of kept) {
    const wants: StampAttributeWant[] = [];
    const refusals: { reason: string; accepted: string[] }[] = [];
    for (const { field, value } of row.sets) {
      if (!isStampAttributeKind(field)) {
        wants.push({ field, wanted: { key: value, text: value } });
        continue;
      }
      const answer = resolve(field, value);
      if ("value" in answer) wants.push({ field, wanted: answer.value });
      else {
        refusals.push(answer.refusal);
        if (answer.unknown) unknown.push({ field, value });
      }
    }
    if (refusals.length > 0) {
      // Every reason; the accepted values of the first alone, since two dictionaries' names in one
      // list would not say which is which.
      const { accepted } = refusals[0];
      const reason = refusals.map((refusal) => refusal.reason).join(" ");
      verdicts.set(line, refusedRow(line, reason, { ...stampDetail(stamp), ...(accepted.length > 0 ? { accepted } : {}) }));
      continue;
    }
    for (const field of row.clear) wants.push({ field, wanted: null });
    wanted.push({ line, stamp, row, wants });
  }

  const facts = await readStampFacts(context, wanted.map((entry) => entry.stamp.stampId));
  for (const { line, stamp, row, wants } of wanted) {
    const now = facts.get(stamp.stampId);
    if (!now) {
      verdicts.set(line, refusedRow(line, importStampUnknown({ stampId: stamp.stampId, stampNo: null })));
      continue;
    }
    const steps = wants.map((want) => stampAttributeStep(want, now.values[want.field], row.replace));
    const writes = steps.flatMap((step) => (step.step === "write" ? [step] : []));
    const keptValues = steps.flatMap((step) => (step.step === "kept" ? [step] : []));
    const replaced = writes.filter((write) => write.before !== null);
    const detail = {
      ...stampDetail(stamp),
      ...stampAttributesShown(wants.map((want) => ({ field: want.field, value: want.wanted }))),
      ...(replaced.length > 0 ? { before: stampAttributesShown(replaced.map((write) => ({ field: write.field, value: write.before }))) } : {}),
      ...(keptValues.length > 0 ? { current: stampAttributesShown(keptValues.map((step) => ({ field: step.field, value: step.current }))) } : {}),
    };
    const reason = keptValues.length > 0 ? { reason: stampAttributesKept(keptValues) } : {};
    if (writes.length === 0) {
      verdicts.set(line, { line, status: "unchanged", ...reason, detail });
      continue;
    }
    const payload: StampAttributesPayload = {
      stampId: stamp.stampId,
      values: writes.map(({ field, wanted: value, before }) => ({ field, wanted: value, before })),
    };
    verdicts.set(line, { line, status: "write", ...reason, detail, payload });
  }
  return { verdicts: inFileOrder(lines, verdicts), unknownValues: importUnknownValues(unknown) };
}

/** What a write of a stamp's facts came to: done, overtaken by another change, or a dictionary's
 *  value that is no longer there. */
type FactsWritten = { readonly done: true } | { readonly done: false; readonly gone?: { readonly field: StampAttributeRowField; readonly name: string } };

/** Write each value's `pick` — wanted at the apply, before at the revert — over what `now` read. */
async function writeAttributeValues(
  context: OperationContext,
  payload: StampAttributesPayload,
  now: StampFactsNow,
  pick: (value: StampAttributesPayload["values"][number]) => StampAttributeValue | null
): Promise<FactsWritten> {
  const entries = payload.values.map((value) => ({ field: value.field, value: pick(value) }));
  const facts = Object.fromEntries(
    entries.map(({ field, value }) => [
      STAMP_FACT[field],
      value === null ? null : field === "issuedYear" || field === "issuedMonth" || field === "issuedDay" ? Number(value.key) : value.key,
    ])
  ) as Partial<StampFacts>;
  const expected = Object.fromEntries(entries.map(({ field }) => [STAMP_FACT[field], now.stored[STAMP_FACT[field]]])) as Partial<StampFacts>;
  try {
    return { done: await writeStampFacts(context.ownerId, context.collectionId, payload.stampId, facts, expected) };
  } catch (err) {
    if (!(err instanceof NotFoundError)) throw err;
    // A dictionary's row can be deleted in Settings once no stamp carries it.
    for (const { field, value } of entries) {
      if (value === null || !isStampAttributeKind(field)) continue;
      if (!(await stampAttributeExists(context.collectionId, field, value.key))) return { done: false, gone: { field, name: value.text } };
    }
    return { done: false };
  }
}

const CHANGED_MEANWHILE = "The stamp was changed while the row was being written, so the row was left alone.";

async function applyStampAttributes(context: OperationContext, payload: StampAttributesPayload | null): Promise<Applied> {
  if (!payload) return UNREADABLE_PREVIEW;
  const now = (await readStampFacts(context, [payload.stampId])).get(payload.stampId);
  if (!now) return STAMP_GONE;
  const targets = payload.values.map(({ field, wanted, before }) => ({
    now: now.values[field]?.key ?? null,
    before: before?.key ?? null,
    wanted: wanted?.key ?? null,
  }));
  const step = importApplySteps(targets);
  if (step === "unchanged") return { outcome: "unchanged" };
  if (step === "changed_since_preview") {
    const moved = payload.values[targets.findIndex((target) => target.now !== target.wanted && target.now !== target.before)];
    return { outcome: step, reason: changedSincePreview(stampAttributeLabel(moved.field), moved.before?.text ?? null, now.values[moved.field]?.text ?? null) };
  }
  try {
    const written = await writeAttributeValues(context, payload, now, (value) => value.wanted);
    if (written.done) return { outcome: "written" };
    if (written.gone) return { outcome: "refused", reason: importAttributeGone(written.gone.field, written.gone.name, "preview") };
    return { outcome: "changed_since_preview", reason: CHANGED_MEANWHILE };
  } catch (err) {
    return failedWrite(err, IMPORT_KIND_TOOL.stamp_attributes);
  }
}

// -- Reverting an import (#3111) ------------------------------------------------------------------
//
// **A revert is the apply turned round, a row at a time, from the last line back.** Each row the
// apply wrote kept what its target held before (`payload.before`, `numbers[].before`) or, for a row
// that created something, what it made (`issueId` and `stampIds`, `checklistId`) and — for a
// checklist — the checklist as the write left it (`after`). A target that still holds what the
// import wrote is put back through its tool's own write; one that holds what it held before is
// `unchanged`; one that holds anything else was changed after the import and is left alone
// (`changed_since_import`), as the apply leaves a row changed since its preview. **What a row
// created is deleted** — the owner's decision (2026-12-13): a revert is whole — **but never
// anything that has since gained copies** (or any other record `delete_stamp` refuses a stamp for):
// that row is `refused`, reported, and stays as it is.

/** What the revert did with a row. */
interface Reverted {
  readonly outcome: ImportRevertOutcome;
  readonly reason?: string;
}

const UNREADABLE_RECORD: Reverted = {
  outcome: "refused",
  reason: "What the import kept of this row could not be read back, so nothing of it was put back. Change it back with its own tool.",
};

const STAMP_GONE_SINCE: Reverted = {
  outcome: "changed_since_import",
  reason: "The stamp is no longer in this collection, so the row was left alone.",
};

/** A write's failure as the row's revert outcome, as {@link failedWrite} is the apply's. */
function failedRevert(err: unknown, tool: string): Reverted {
  if (isApiError(err)) return { outcome: "refused", reason: err.message };
  logError(`[api/v1] revert_import ${tool} row failed`, err);
  return {
    outcome: "refused",
    reason: `Putting it back failed inside Stamporama and nothing of it was changed. Change it back with \`${tool}\`; if that fails too, report it.`,
  };
}

async function revertColnectId(context: OperationContext, payload: ColnectIdPayload | null): Promise<Reverted> {
  if (!payload) return UNREADABLE_RECORD;
  const stamp = await collectionDb(context.collectionId).stamp.findFirst({
    where: { id: payload.stampId, collectionId: context.collectionId },
    select: { colnectId: true },
  });
  if (!stamp) return STAMP_GONE_SINCE;
  const step = importRevertStep({ now: stamp.colnectId, written: payload.colnectId, original: payload.before });
  if (step === "unchanged") return { outcome: "unchanged" };
  if (step === "changed_since_import") {
    return { outcome: step, reason: changedSinceImport("The stamp's Colnect ID", payload.colnectId, stamp.colnectId) };
  }
  try {
    // An ID the stamp had before that another stamp holds now is `set_stamp_colnect_ids`' refusal.
    await writeStampColnectId(context, payload.stampId, payload.before);
    return { outcome: "reverted" };
  } catch (err) {
    return failedRevert(err, IMPORT_KIND_TOOL.colnect_ids);
  }
}

async function revertCatalogNumbers(context: OperationContext, payload: CatalogNumbersPayload | null): Promise<Reverted> {
  if (!payload) return UNREADABLE_RECORD;
  const stamp = await collectionDb(context.collectionId).stamp.findFirst({
    where: { id: payload.stampId, collectionId: context.collectionId },
    select: { catalogNumbers: { select: { catalogVendorId: true, number: true } } },
  });
  if (!stamp) return STAMP_GONE_SINCE;
  const now = new Map(stamp.catalogNumbers.map((number) => [number.catalogVendorId, number.number.trim()]));
  const targets = payload.numbers.map((number) => ({
    now: now.get(number.catalogVendorId) ?? null,
    written: number.number,
    original: number.before,
  }));
  const step = importRevertSteps(targets);
  if (step === "unchanged") return { outcome: "unchanged" };
  if (step === "changed_since_import") {
    const moved = targets.find((target) => target.now !== target.original && target.now !== target.written)!;
    return { outcome: step, reason: changedSinceImport("The stamp's catalogue number", moved.written, moved.now) };
  }
  try {
    const restored = await restoreStampCatalogNumbers(
      context,
      payload.stampId,
      payload.numbers.map((number) => ({ catalogVendorId: number.catalogVendorId, number: number.before }))
    );
    return { outcome: restored === "written" ? "reverted" : "unchanged" };
  } catch (err) {
    return failedRevert(err, IMPORT_KIND_TOOL.catalog_numbers);
  }
}

async function revertPrice(context: OperationContext, payload: PricePayload | null): Promise<Reverted> {
  if (!payload) return UNREADABLE_RECORD;
  const stamp = await collectionDb(context.collectionId).stamp.findFirst({ where: { id: payload.stampId, collectionId: context.collectionId }, select: { id: true } });
  if (!stamp) return STAMP_GONE_SINCE;
  const where = {
    stampId: payload.stampId,
    catalogEditionId: payload.editionId,
    conditionId: payload.conditionId,
    certificateStatusId: payload.certificateStatusId,
    formatId: payload.formatId,
  };
  const select = { price: true, mark: true } as const;
  const cell = payload.unsettled
    ? await collectionDb(context.collectionId).stampUnsettledPrice.findFirst({ where, select })
    : await collectionDb(context.collectionId).stampCatalogPrice.findFirst({ where, select });
  const now = cell ? cellText(cell) : null;
  const step = importRevertStep({ now, written: payload.text, original: payload.before });
  if (step === "unchanged") return { outcome: "unchanged" };
  if (step === "changed_since_import") return { outcome: step, reason: changedSinceImport("The cell", payload.text, now) };
  try {
    // A cell that held nothing before is emptied, as `clear_catalog_prices` empties one.
    await saveCatalogPriceCell(context, {
      stampId: payload.stampId,
      catalogEditionId: payload.editionId,
      conditionId: payload.conditionId,
      certificateStatusId: payload.certificateStatusId,
      formatId: payload.formatId,
      unsettled: payload.unsettled,
      amount: payload.before === null ? null : priceAmountOf(payload.before),
    });
    return { outcome: "reverted" };
  } catch (err) {
    if (!isApiError(err)) logError("[api/v1] revert_import set_catalog_prices row failed", err);
    return { outcome: "refused", reason: "The price could not be put back. Nothing changed in this cell." };
  }
}

async function revertTranslation(
  context: OperationContext,
  languages: Map<string, CheckedLanguage>,
  payload: TranslationPayload | null
): Promise<Reverted> {
  if (!payload) return UNREADABLE_RECORD;
  let target: TranslationTarget;
  try {
    target = parseTranslationKey(payload.key, "key");
  } catch {
    return UNREADABLE_RECORD;
  }
  const language = await checkedLanguage(context, languages, payload.language);
  if (typeof language !== "string") return { outcome: "refused", reason: language.reason };
  const found = (await readTranslationTexts(context, language, [target])).get(payload.key);
  if (!found) return { outcome: "changed_since_import", reason: TEXT_GONE.reason };
  const step = importRevertStep({ now: found.current, written: payload.text, original: payload.before });
  if (step === "unchanged") return { outcome: "unchanged" };
  if (step === "changed_since_import") {
    return { outcome: step, reason: changedSinceImport("The translation", payload.text, found.current) };
  }
  try {
    await restoreTranslationText(context, target, language, payload.before);
    return { outcome: "reverted" };
  } catch (err) {
    return failedRevert(err, IMPORT_KIND_TOOL.translations);
  }
}

async function revertIssueFormat(context: OperationContext, payload: IssueFormatPayload | null): Promise<Reverted> {
  if (!payload) return UNREADABLE_RECORD;
  const { before } = payload;
  const now = (await readStampIssueFormats(context, [payload.stampId])).get(payload.stampId);
  if (now === undefined) return STAMP_GONE_SINCE;
  const step = importRevertStep({ now: now?.id ?? null, written: payload.issueFormatId, original: before?.id ?? null });
  if (step === "unchanged") return { outcome: "unchanged" };
  if (step === "changed_since_import") {
    return { outcome: step, reason: changedSinceImport(STAMP_ISSUE_FORMAT, payload.issueFormat, now?.name ?? null) };
  }
  try {
    // One no stamp carried once the import had replaced it can be deleted in Settings meanwhile.
    if (before && !(await loadIssueFormatEntries(context)).some((format) => format.id === before.id)) {
      return { outcome: "refused", reason: importIssueFormatGone(before.name, "import") };
    }
    await writeStampIssueFormat(context, payload.stampId, before?.id ?? null);
    return { outcome: "reverted" };
  } catch (err) {
    return failedRevert(err, IMPORT_KIND_TOOL.issue_formats);
  }
}

async function revertStampNames(context: OperationContext, payload: StampNamesPayload | null): Promise<Reverted> {
  if (!payload) return UNREADABLE_RECORD;
  const now = (await readStampNames(context, [payload.stampId])).get(payload.stampId);
  if (!now) return STAMP_GONE_SINCE;
  const targets = payload.values.map((value) => ({
    language: value.language,
    now: stampNameNow(now, value.language),
    written: value.wanted,
    original: value.before,
  }));
  const step = importRevertSteps(targets);
  if (step === "unchanged") return { outcome: "unchanged" };
  if (step === "changed_since_import") {
    const moved = targets.find((target) => target.now !== target.original && target.now !== target.written)!;
    return { outcome: step, reason: changedSinceImport(stampNameLabel(moved.language), moved.written, moved.now) };
  }
  try {
    // Back to what the stamp had — a name it had none of is taken off again (#3193; the owner,
    // 2026-12-13: a revert puts back the previous name or its absence).
    await writeStampNames(context, payload.stampId, stampNamesWrite(payload.values, (value) => value.before));
    return { outcome: "reverted" };
  } catch (err) {
    return failedRevert(err, IMPORT_KIND_TOOL.stamp_names);
  }
}

async function revertStampAttributes(context: OperationContext, payload: StampAttributesPayload | null): Promise<Reverted> {
  if (!payload) return UNREADABLE_RECORD;
  const now = (await readStampFacts(context, [payload.stampId])).get(payload.stampId);
  if (!now) return STAMP_GONE_SINCE;
  const targets = payload.values.map(({ field, wanted, before }) => ({
    now: now.values[field]?.key ?? null,
    written: wanted?.key ?? null,
    original: before?.key ?? null,
  }));
  const step = importRevertSteps(targets);
  if (step === "unchanged") return { outcome: "unchanged" };
  if (step === "changed_since_import") {
    const moved = payload.values[targets.findIndex((target) => target.now !== target.original && target.now !== target.written)];
    return { outcome: step, reason: changedSinceImport(stampAttributeLabel(moved.field), moved.wanted?.text ?? null, now.values[moved.field]?.text ?? null) };
  }
  try {
    const written = await writeAttributeValues(context, payload, now, (value) => value.before);
    if (written.done) return { outcome: "reverted" };
    if (written.gone) return { outcome: "refused", reason: importAttributeGone(written.gone.field, written.gone.name, "import") };
    return { outcome: "changed_since_import", reason: CHANGED_MEANWHILE };
  } catch (err) {
    return failedRevert(err, IMPORT_KIND_TOOL.stamp_attributes);
  }
}

/** The translated names that put `after`'s back to `before`'s: each language of either, its name
 *  as it was — a language that had none losing the one the import gave it. */
function namesBack(after: ChecklistState["names"], before: ChecklistState["names"]): TranslationValueMap | undefined {
  const languages = [...new Set([...Object.keys(after), ...Object.keys(before)])].filter((language) => after[language] !== before[language]);
  if (languages.length === 0) return undefined;
  return Object.fromEntries(languages.map((language) => [language, { name: before[language] ?? null }]));
}

/** The revert is recorded in the transaction that puts the checklist back, as the apply is; a row
 *  answered for meanwhile takes this call's writes back with it. */
class RevertAnsweredAlready extends Error {}

/**
 * One `checklists` row reverted. A checklist the row created is deleted while it is still as the
 * row left it — on `delete_checklist`'s rule, so one an album prints stays. A checklist the row
 * changed is put back — its name, type, translated names and stamps in their order — through the
 * many-checklists core, carrying the checklist as the row left it (`expect`), so one changed since is
 * refused by the core itself; the revert is recorded in that transaction.
 */
export async function revertChecklistRow(
  context: OperationContext,
  importId: string,
  row: { readonly line: number },
  payload: ChecklistPayload | null
): Promise<Reverted> {
  if (!payload) return UNREADABLE_RECORD;
  const { update, after } = payload;
  const checklistId = update.kind === "change" ? update.checklistId : payload.checklistId;
  if (!after || !checklistId) return { outcome: "refused", reason: IMPORT_ROW_NOT_REVERTIBLE };
  const name = after.name;
  const now = await checklistImportState(context, checklistId);

  if (update.kind === "create") {
    if (!now) return { outcome: "unchanged" };
    if (!sameChecklistState(now, after)) return { outcome: "changed_since_import", reason: checklistChangedSinceImport(name) };
    try {
      await deleteImportedChecklist(context, checklistId);
      return { outcome: "reverted" };
    } catch (err) {
      return failedRevert(err, "delete_checklist");
    }
  }

  const before = update.expect!;
  if (!now) return { outcome: "changed_since_import", reason: "The checklist is no longer in this collection, so the row was left alone." };
  if (sameChecklistState(now, before)) return { outcome: "unchanged" };
  if (!sameChecklistState(now, after)) return { outcome: "changed_since_import", reason: checklistChangedSinceImport(name) };
  const names = namesBack(after.names, before.names);
  const back: ChecklistUpdate = {
    kind: "change",
    checklistId,
    expect: after,
    ...(before.name !== after.name ? { name: before.name } : {}),
    ...(before.type !== after.type ? { type: before.type } : {}),
    ...(names ? { translations: names } : {}),
    set: before.stampIds,
    order: before.stampIds,
  };
  try {
    let recorded: Reverted | null = null;
    const outcome = await applyChecklistImportRow(context, back, async (tx, written) => {
      if (written.status === "refused") return;
      if (!(await recordAgentImportRevert(context.collectionId, importId, row.line, "reverted", null, tx))) throw new RevertAnsweredAlready();
      recorded = { outcome: "reverted" };
    });
    if (recorded) return recorded;
    if (outcome.status !== "refused") return { outcome: "reverted" };
    if (outcome.refusal.code === "changed" || outcome.refusal.code === "unknown_checklist") {
      return { outcome: "changed_since_import", reason: checklistChangedSinceImport(name) };
    }
    const labels = await labelsOf(context, [...refusalStampIds(outcome.refusal)]);
    return {
      outcome: "refused",
      reason: checklistRowSpelling(checklistRefusalSentence(outcome.refusal, (stampId) => stampLabelText(labels, stampId))),
    };
  } catch (err) {
    if (err instanceof RevertAnsweredAlready) return { outcome: "unchanged" };
    return failedRevert(err, IMPORT_KIND_TOOL.checklists);
  }
}

function checklistChangedSinceImport(name: string): string {
  return `"${name}" is not as the import left it: its name, type, translated names or stamps have changed since, so the row was left alone.`;
}

/**
 * One `issues` row reverted: the issue it created is deleted with the stamps it made — the owner's
 * full revert — unless the collector has worked on it since in a way a delete would undo (a stamp
 * the import did not create, or one of its stamps filed elsewhere: `changed_since_import`), or a
 * stamp it made is held by a copy or any other record `delete_stamp` refuses one for, or an album
 * prints its checklist (`refused`). Nothing is deleted until every check has passed.
 */
async function revertIssueRow(context: OperationContext, row: { readonly detail: string | null }): Promise<Reverted> {
  const made = importMadeIds(row.detail);
  if (!made.issueId || !made.stampIds) return { outcome: "refused", reason: IMPORT_ROW_NOT_REVERTIBLE };
  const check = await checkImportedIssueRevert(context, made.issueId, made.stampIds);
  if (check.state === "changed") return { outcome: "changed_since_import", reason: check.reason };
  if (check.state === "refused") return { outcome: "refused", reason: check.reason };
  const left = await collectionDb(context.collectionId).stamp.count({ where: { id: { in: made.stampIds }, collectionId: context.collectionId } });
  if (check.state === "gone") {
    return left === 0
      ? { outcome: "unchanged" }
      : {
          outcome: "changed_since_import",
          reason: "The issue is no longer in this collection, but stamps the import created with it are, so the row was left alone.",
        };
  }
  const held = await importedStampsHeldMessage(context, made.stampIds);
  if (held) return { outcome: "refused", reason: held };
  try {
    await deleteImportedStamps(context, made.stampIds);
    await deleteRevertedIssue(context, made.issueId);
    return { outcome: "reverted" };
  } catch (err) {
    return failedRevert(err, "delete_issue");
  }
}

/**
 * Take back the stamps a row added to what was already there — all of them or none — saying whether
 * the row goes on: an answer ends it, and `deleted` says whether there were any left to delete.
 */
async function revertAddedStamps(
  context: OperationContext,
  stampIds: readonly string[],
  filed: { readonly issueId: string; readonly parentId: string | null },
  tool: string
): Promise<Reverted | { readonly deleted: boolean }> {
  const check = await checkImportedStampsRevert(context, stampIds, filed);
  if (check.state === "changed") return { outcome: "changed_since_import", reason: check.reason };
  if (check.state === "refused") return { outcome: "refused", reason: check.reason };
  if (check.state === "gone") return { deleted: false };
  try {
    await deleteImportedStamps(context, stampIds);
    return { deleted: true };
  } catch (err) {
    return failedRevert(err, tool);
  }
}

/**
 * One `issue_stamps` row reverted (#3789): the stamps it added are taken off their checklists and
 * deleted, and a checklist the row made for them is deleted too — while it is empty and otherwise as
 * the row left it, and no album prints it. One that is not stays, and the row says so: the stamps are
 * gone all the same.
 */
async function revertIssueStampsRow(
  context: OperationContext,
  row: { readonly detail: string | null },
  payload: IssueStampsPayload | null
): Promise<Reverted> {
  if (!payload) return UNREADABLE_RECORD;
  const { stampIds } = importMadeIds(row.detail);
  if (!stampIds) return { outcome: "refused", reason: IMPORT_ROW_NOT_REVERTIBLE };
  const filed = { issueId: String(payload.body.issue_id), parentId: null };
  const stamps = await revertAddedStamps(context, stampIds, filed, "delete_stamp");
  if ("outcome" in stamps) return stamps;

  const made = payload.madeChecklist;
  const now = made ? await checklistImportState(context, made.checklistId) : null;
  if (!made || !now) return { outcome: stamps.deleted ? "reverted" : "unchanged" };
  const kept = (why: string): Reverted => ({
    outcome: stamps.deleted ? "reverted" : "unchanged",
    reason: `The checklist "${now.name}", made for these stamps, was kept: ${why}`,
  });
  if (!sameChecklistState(now, { ...made.after, stampIds: [] })) return kept("it holds other stamps, or its name or type has changed since.");
  try {
    await deleteImportedChecklist(context, made.checklistId);
    return { outcome: "reverted" };
  } catch (err) {
    if (!isApiError(err)) logError("[api/v1] revert_import delete_checklist failed", err);
    return kept(isApiError(err) ? err.message : "deleting it failed inside Stamporama. Delete it with `delete_checklist`.");
  }
}

/**
 * One `stamp_variants` row reverted (#3789): the variants it added are deleted, and the base stamp's
 * main-type option is put back where the row changed it and it still has the row's value.
 */
async function revertStampVariantsRow(
  context: OperationContext,
  row: { readonly detail: string | null },
  payload: StampVariantsPayload | null
): Promise<Reverted> {
  if (!payload) return UNREADABLE_RECORD;
  const { stampIds } = importMadeIds(row.detail);
  if (!stampIds) return { outcome: "refused", reason: IMPORT_ROW_NOT_REVERTIBLE };
  const filed = { issueId: payload.run.issueId, parentId: payload.stampId };
  const variants = await revertAddedStamps(context, stampIds, filed, "delete_stamp_variant");
  if ("outcome" in variants) return variants;

  const done: Reverted = { outcome: variants.deleted ? "reverted" : "unchanged" };
  const set = payload.mainTypeSet;
  if (set === undefined) return done;
  const base = await collectionDb(context.collectionId).stamp.findFirst({
    where: { id: payload.stampId, collectionId: context.collectionId },
    select: { canBeMainType: true },
  });
  if (base?.canBeMainType !== set) return done;
  try {
    await restoreBaseMainType(context, payload.stampId, !set);
    return { outcome: "reverted" };
  } catch (err) {
    if (!isApiError(err)) logError("[api/v1] revert_import base_can_be_main_type failed", err);
    return { ...done, reason: "The base stamp's main-type option could not be put back. Set it with `update_stamp`." };
  }
}

// -- The three operations -------------------------------------------------------------------------

const PREVIEWERS: Record<ImportKind, (context: OperationContext, lines: readonly ImportFileRow[]) => Promise<PreviewOutput>> = {
  colnect_ids: async (context, lines) => ({ verdicts: await previewColnectIds(context, lines) }),
  catalog_numbers: async (context, lines) => ({ verdicts: await previewCatalogNumbers(context, lines) }),
  prices: async (context, lines) => ({ verdicts: await previewPrices(context, lines) }),
  checklists: previewChecklists,
  issues: previewIssues,
  translations: previewTranslations,
  stamp_names: previewStampNames,
  issue_formats: async (context, lines) => ({ verdicts: await previewIssueFormats(context, lines) }),
  issue_stamps: previewIssueStamps,
  stamp_variants: previewStampVariants,
  stamp_attributes: previewStampAttributes,
};

function parsePayload(payload: string | null): unknown {
  if (payload === null) return null;
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

async function loadImport(context: OperationContext, params: ParsedParams): Promise<AgentImportRecord & { kind: ImportKind }> {
  const importId = requiredString(params, "import_id").trim();
  const found = await findAgentImport(context.collectionId, importId);
  if (!found || !isImportKind(found.kind)) {
    throw notFound(`No import "${importId}" is in this token's collection. \`create_import\` starts one and answers its importId.`);
  }
  return { ...found, kind: found.kind };
}

const BUSY = "Another call is previewing or applying this import right now. Wait a few seconds and call again.";

async function resultLink(context: OperationContext, importId: string): Promise<{ resultUrl: string; resultExpiresAt: string }> {
  const { key, expiresAt } = await mintAgentFileLink({ collectionId: context.collectionId, purpose: "import_result", spec: { importId } });
  return { resultUrl: agentFileLinkUrl(appBaseUrl(), key), resultExpiresAt: expiresAt.toISOString() };
}

async function createImport(context: OperationContext, params: ParsedParams): Promise<AgentImportCreated> {
  const kind = requiredString(params, "kind").trim();
  if (!isImportKind(kind)) throw invalidRequest(`"kind" must be one of ${IMPORT_KINDS.join(", ")}.`, IMPORT_KINDS);
  const importId = await createAgentImport(context.collectionId, kind);
  const { key, expiresAt } = await mintAgentFileLink({
    collectionId: context.collectionId,
    purpose: "import_upload",
    spec: { importId, kind },
  });
  return {
    importId,
    kind,
    uploadUrl: agentFileLinkUrl(appBaseUrl(), key),
    uploadExpiresAt: expiresAt.toISOString(),
    maxRows: IMPORT_MAX_ROWS[kind],
    maxBytes: MAX_IMPORT_BYTES,
    rowExample: IMPORT_ROW_EXAMPLE[kind],
  };
}

async function previewAnswer(
  context: OperationContext,
  found: { id: string; kind: ImportKind; rowCount: number },
  { warnings, unknownValues }: PreviewOutput
): Promise<AgentImportPreview> {
  const [{ statuses }, problems, link] = await Promise.all([
    countAgentImportRows(context.collectionId, found.id),
    firstAgentImportProblems(context.collectionId, found.id),
    resultLink(context, found.id),
  ]);
  const counts = countImportRows(statuses, IMPORT_VERDICTS);
  return {
    importId: found.id,
    kind: found.kind,
    rows: found.rowCount,
    write: counts.write,
    unchanged: counts.unchanged,
    refused: counts.refused,
    conflicts: counts.conflict,
    problemCount: counts.refused + counts.conflict,
    problems: problems.map(importProblem),
    ...(warnings ? { warningCount: warnings.length, warnings: warnings.slice(0, MAX_IMPORT_PROBLEMS) } : {}),
    ...(unknownValues ? { unknownValues } : {}),
    ...link,
  };
}

async function previewImport(context: OperationContext, params: ParsedParams): Promise<AgentImportPreview> {
  const found = await loadImport(context, params);
  if (found.status === "awaiting_upload") {
    throw invalidRequest(
      "No file has reached this import yet. Send the file to the `uploadUrl` that `create_import` answered — `curl -T changes.jsonl \"<uploadUrl>\"` — and preview again; if that link has run out, start a new import."
    );
  }
  if (found.status === "applying" || found.status === "applied" || found.status === "reverting" || found.status === "reverted") {
    throw invalidRequest(
      "This import has been applied, so its preview stands as it is: `apply_import` answers what was written. Rows it left out go in a new import."
    );
  }
  if (!(await holdAgentImport(context.collectionId, found.id, ["uploaded", "previewed"]))) throw invalidRequest(BUSY);
  let previewed: PreviewOutput | null = null;
  try {
    const lines = await loadAgentImportLines(context.collectionId, found.id);
    const output = await PREVIEWERS[found.kind](context, lines);
    await storeAgentImportVerdicts(context.collectionId, found.id, lines, output.verdicts);
    previewed = output;
  } finally {
    await releaseAgentImport(context.collectionId, found.id, previewed ? { status: "previewed", previewedAt: new Date() } : {});
  }
  return previewAnswer(context, found, previewed);
}

async function applyAnswer(context: OperationContext, found: { id: string; kind: ImportKind }): Promise<AgentImportApply> {
  const [{ outcomes }, problems, link, record] = await Promise.all([
    countAgentImportRows(context.collectionId, found.id),
    firstAgentImportApplyProblems(context.collectionId, found.id),
    resultLink(context, found.id),
    findAgentImport(context.collectionId, found.id),
  ]);
  const counts = countImportRows(outcomes, IMPORT_OUTCOMES);
  const remaining = outcomes.find((row) => row.value === null)?.count ?? 0;
  const revertible = record !== null && counts.written > 0 && (record.status === "applying" || record.status === "applied");
  return {
    importId: found.id,
    kind: found.kind,
    complete: remaining === 0,
    written: counts.written,
    unchanged: counts.unchanged,
    changedSincePreview: counts.changed_since_preview,
    refused: counts.refused,
    remaining,
    problemCount: counts.changed_since_preview + counts.refused,
    problems: problems.map(importApplyProblem),
    ...(revertible ? { revertibleUntil: importRevertibleUntil(record).toISOString() } : {}),
    ...link,
  };
}

/** How many rows the apply takes from the database at a time. */
const APPLY_BATCH = 100;

/**
 * `apply_import`'s work, with the time it may take stated — the operation gives it
 * {@link IMPORT_APPLY_BUDGET_MS}. Rows are written in the order of the file; the time is looked at
 * after each row, so a call always gets at least one row further.
 */
export async function applyImportRows(
  context: OperationContext,
  importId: string,
  budgetMs: number = IMPORT_APPLY_BUDGET_MS
): Promise<AgentImportApply> {
  const found = await loadImport(context, Object.freeze({ import_id: importId }));
  if (found.status === "awaiting_upload" || found.status === "uploaded") {
    throw invalidRequest(
      "This import has not been previewed. Call `preview_import` first, show the collector what it would write and what it would not, and apply after that."
    );
  }
  if (found.status === "applied") return applyAnswer(context, found);
  if (found.status === "reverting" || found.status === "reverted") {
    throw invalidRequest(
      "This import has been reverted, so nothing more of it is written. `revert_import` answers what was put back; to write these rows after all, start a new import."
    );
  }
  if (!(await holdAgentImport(context.collectionId, found.id, ["previewed", "applying"]))) throw invalidRequest(BUSY);

  const started = Date.now();
  let finished = false;
  try {
    // From here the import is being applied, whatever becomes of this call: a preview is no longer
    // taken, so what is applied is what was previewed.
    await collectionDb(context.collectionId).agentImport.update({ where: { id: found.id }, data: { status: "applying" } });
    let world: CatalogueWorld | null = null;
    const languages = new Map<string, CheckedLanguage>();
    let inTime = true;
    while (inTime) {
      const rows = await nextAgentImportWrites(context.collectionId, found.id, APPLY_BATCH);
      if (rows.length === 0) {
        finished = true;
        break;
      }
      for (const row of rows) {
        const payload = parsePayload(row.payload);
        let applied: Applied;
        if (found.kind === "colnect_ids") {
          applied = await applyColnectId(context, readColnectIdPayload(payload));
        } else if (found.kind === "catalog_numbers") {
          world ??= await loadCatalogueWorld(context);
          applied = await applyCatalogNumbers(context, world, readCatalogNumbersPayload(payload));
        } else if (found.kind === "checklists") {
          applied = await applyChecklistRow(context, found.id, row, readChecklistPayload(payload));
        } else if (found.kind === "issues") {
          world ??= await loadCatalogueWorld(context);
          applied = await applyIssueRow(context, world, found.id, row, readIssuePayload(payload));
        } else if (found.kind === "translations") {
          applied = await applyTranslation(context, languages, readTranslationPayload(payload));
        } else if (found.kind === "stamp_names") {
          applied = await applyStampNames(context, readStampNamesPayload(payload));
        } else if (found.kind === "issue_formats") {
          applied = await applyIssueFormat(context, readIssueFormatPayload(payload));
        } else if (found.kind === "stamp_attributes") {
          applied = await applyStampAttributes(context, readStampAttributesPayload(payload));
        } else if (found.kind === "issue_stamps") {
          world ??= await loadCatalogueWorld(context);
          applied = await applyIssueStampsRow(context, world, found.id, row, readIssueStampsPayload(payload));
        } else if (found.kind === "stamp_variants") {
          world ??= await loadCatalogueWorld(context);
          applied = await applyStampVariantsRow(context, world, found.id, row, readStampVariantsPayload(payload));
        } else {
          applied = await applyPrice(context, readPricePayload(payload));
        }
        await recordAgentImportOutcome(context.collectionId, found.id, row.line, applied.outcome, applied.reason ?? null);
        if (Date.now() - started >= budgetMs) {
          inTime = false;
          break;
        }
      }
    }
    if (!finished) finished = (await nextAgentImportWrites(context.collectionId, found.id, 1)).length === 0;
  } finally {
    await releaseAgentImport(context.collectionId, found.id, finished ? { status: "applied", appliedAt: new Date() } : {});
  }
  return applyAnswer(context, found);
}

async function revertAnswer(context: OperationContext, found: { id: string; kind: ImportKind }): Promise<AgentImportRevert> {
  const [{ reverts }, problems, link] = await Promise.all([
    countAgentImportRows(context.collectionId, found.id),
    firstAgentImportRevertProblems(context.collectionId, found.id),
    resultLink(context, found.id),
  ]);
  const counts = countImportRows(reverts, IMPORT_REVERT_OUTCOMES);
  const remaining = reverts.find((row) => row.value === null)?.count ?? 0;
  return {
    importId: found.id,
    kind: found.kind,
    complete: remaining === 0,
    reverted: counts.reverted,
    unchanged: counts.unchanged,
    changedSinceImport: counts.changed_since_import,
    refused: counts.refused,
    remaining,
    problemCount: counts.changed_since_import + counts.refused,
    problems: problems.map(importRevertProblem),
    ...link,
  };
}

/**
 * `revert_import`'s work (#3111), with the time it may take stated — the operation gives it
 * {@link IMPORT_REVERT_BUDGET_MS}. The rows the apply wrote are put back from the last line to the
 * first; the time is looked at after each row, so a call always gets at least one row further. From
 * the first call on, the import is being reverted: `apply_import` writes nothing more of it, and an
 * apply that had not finished stops where it was.
 */
export async function revertImportRows(
  context: OperationContext,
  importId: string,
  budgetMs: number = IMPORT_REVERT_BUDGET_MS,
  now: Date = new Date()
): Promise<AgentImportRevert> {
  const found = await loadImport(context, Object.freeze({ import_id: importId }));
  if (found.status === "awaiting_upload" || found.status === "uploaded" || found.status === "previewed") {
    throw invalidRequest("Nothing of this import has been applied, so there is nothing to revert. An import never applied is simply left alone.");
  }
  if (importRevertibleUntil(found) <= now) {
    // Past its seven days (the owner, 2026-12-13): its record goes, as the next sweep would take it.
    await deleteAgentImport(context.collectionId, found.id);
    throw invalidRequest(
      "This import was applied more than 7 days ago, so it can no longer be reverted and its record has been deleted. Change what it wrote back with the tools that write it."
    );
  }
  await sweepAgentImports(context.collectionId, now);
  if (found.status === "reverted") return revertAnswer(context, found);
  if (!(await holdAgentImport(context.collectionId, found.id, IMPORT_REVERTIBLE_STATUSES))) throw invalidRequest(BUSY);

  const started = Date.now();
  let finished = false;
  try {
    await collectionDb(context.collectionId).agentImport.update({ where: { id: found.id }, data: { status: "reverting" } });
    const languages = new Map<string, CheckedLanguage>();
    let inTime = true;
    while (inTime) {
      const rows = await nextAgentImportReverts(context.collectionId, found.id, APPLY_BATCH);
      if (rows.length === 0) {
        finished = true;
        break;
      }
      for (const row of rows) {
        const payload = parsePayload(row.payload);
        let reverted: Reverted;
        if (found.kind === "colnect_ids") {
          reverted = await revertColnectId(context, readColnectIdPayload(payload));
        } else if (found.kind === "catalog_numbers") {
          reverted = await revertCatalogNumbers(context, readCatalogNumbersPayload(payload));
        } else if (found.kind === "checklists") {
          reverted = await revertChecklistRow(context, found.id, row, readChecklistPayload(payload));
        } else if (found.kind === "issues") {
          reverted = await revertIssueRow(context, row);
        } else if (found.kind === "translations") {
          reverted = await revertTranslation(context, languages, readTranslationPayload(payload));
        } else if (found.kind === "stamp_names") {
          reverted = await revertStampNames(context, readStampNamesPayload(payload));
        } else if (found.kind === "issue_formats") {
          reverted = await revertIssueFormat(context, readIssueFormatPayload(payload));
        } else if (found.kind === "stamp_attributes") {
          reverted = await revertStampAttributes(context, readStampAttributesPayload(payload));
        } else if (found.kind === "issue_stamps") {
          reverted = await revertIssueStampsRow(context, row, readIssueStampsPayload(payload));
        } else if (found.kind === "stamp_variants") {
          reverted = await revertStampVariantsRow(context, row, readStampVariantsPayload(payload));
        } else {
          reverted = await revertPrice(context, readPricePayload(payload));
        }
        await recordAgentImportRevert(context.collectionId, found.id, row.line, reverted.outcome, reverted.reason ?? null);
        if (Date.now() - started >= budgetMs) {
          inTime = false;
          break;
        }
      }
    }
    if (!finished) finished = (await nextAgentImportReverts(context.collectionId, found.id, 1)).length === 0;
  } finally {
    await releaseAgentImport(context.collectionId, found.id, finished ? { status: "reverted", revertedAt: new Date() } : {});
  }
  return revertAnswer(context, found);
}

/** Every row of an import with its verdict and its outcome, a page of lines at a time — the file a
 *  result link serves. Nothing when the import is not this collection's. */
export async function* importResultFile(collectionId: string, importId: string): AsyncGenerator<string> {
  if (!(await findAgentImport(collectionId, importId))) return;
  let after = 0;
  for (;;) {
    const rows = await readAgentImportRows(collectionId, importId, after);
    if (rows.length === 0) return;
    yield rows.map(importResultLine).join("");
    after = rows[rows.length - 1].line;
  }
}

const IMPORT_ID_PARAMETER = {
  name: "import_id",
  in: "path",
  type: "string",
  required: true,
  description: "The import, by the `importId` that `create_import` answered.",
} as const;

export const createImportOperation: Operation = {
  name: "create_import",
  method: "POST",
  path: "/imports",
  description: `Start a file import: thousands of changes of one kind sent as a file, instead of a hundred at a time through the tools. It answers an \`importId\` and an \`uploadUrl\`. Have your code sandbox send a JSONL file — one JSON object on each line — to that address with a PUT or a POST and no token (\`curl -T changes.jsonl "<uploadUrl>"\`); the link takes one file, within 15 minutes, and the rows never pass through this conversation. Then call \`preview_import\`, show the collector what it would write and what it would not, and \`apply_import\`. Nothing in the catalogue changes before \`apply_import\`. \`kind\` says what every row changes, each on the rules of the tool that does the same a few at a time: \`colnect_ids\` (\`set_stamp_colnect_ids\`) — ${IMPORT_ROW_EXAMPLE.colnect_ids}; \`catalog_numbers\` (\`update_stamps\`) — ${IMPORT_ROW_EXAMPLE.catalog_numbers}, only the catalogues named change; \`prices\` (\`set_catalog_prices\`) — ${IMPORT_ROW_EXAMPLE.prices}, with \`certificate\`, \`format\` and \`unsettled\` where the price is not a plain single's own, and \`mark\` (\`nonexistent\`, \`undeterminable\`) in place of \`amount\` where the catalogue prints — or ?; \`checklists\` (\`update_checklists\`) — one entry of that tool a row, ${IMPORT_ROW_EXAMPLE.checklists}: a change names its \`checklistId\` and any of \`name\`, \`names\` ({"de": "…"}), \`clearNames\`, \`type\`, \`add\` and \`remove\` — or \`set\`, the checklist's whole new content (an export row's \`stampIds\`), alone; a new one names its \`issueId\` or \`"spanning": true\`, its \`name\` and its \`stamps\` — all of them, since no later row of the file can name a checklist the file itself creates; \`issues\` (\`create_issues\`) — one new issue a row, ${IMPORT_ROW_EXAMPLE.issues}, with \`create_issue\`'s other parameters where they are needed: \`names\` ({"de": "…"}), \`stampsFrom\`, \`generateStamps\`, \`sizePreset\`, \`prefixes\`, \`joinedPrefixes\` — the numbers generate the issue's stamps as they do there, and a row whose stamps the collection already has, or an earlier row creates, is a conflict; \`translations\` (\`set_translations\`) — one text a row, ${IMPORT_ROW_EXAMPLE.translations}, the \`key\` as \`find_missing_translations\` gives it; a text that already has another translation is kept unless the row says \`"replace": true\`; \`stamp_names\` (\`update_stamp\`'s \`name\` and \`names\`) — one stamp a row, ${IMPORT_ROW_EXAMPLE.stamp_names}: \`name\` in the collection's own language, \`names\` in the languages it keeps translations in, \`clear\` what to take off (\`["name"]\`, languages, or both); a stamp that already has another name — its own or in a language — keeps it unless the row says \`"replace": true\`, while what \`clear\` names is taken off either way; \`issue_formats\` (\`update_stamps\`' \`issue_format\`) — the form one stamp was issued in a row, ${IMPORT_ROW_EXAMPLE.issue_formats}, by name, abbreviation or id from \`issueFormats\` in the vocabulary, replacing another one that is there; only the named stamp changes, not its variants; \`issue_stamps\` (\`add_issue_stamps\`) — new stamps in an issue that is already there, one call of that tool a row, ${IMPORT_ROW_EXAMPLE.issue_stamps}, with \`sizePreset\` where it is needed: without \`checklist\` they join the issue's first standard checklist, created when it has none; \`stamp_variants\` (\`add_stamp_variants\`) — new variants under a stamp that is already there, one call of that tool a row, ${IMPORT_ROW_EXAMPLE.stamp_variants}, with \`numberMode\` (\`suffixes\`, \`full\`), \`catalogue\`, \`issueId\` and \`baseCanBeMainType\` where they are needed. In these two as well a number the collection already has, or an earlier row creates, is a conflict, and no row can name a stamp that its own file creates: put variants of new stamps in a second file, made from the \`stampIds\` in the first one's result file. \`stamp_attributes\` (\`update_stamp\`'s catalogue attributes and date of issue) — one stamp a row, ${IMPORT_ROW_EXAMPLE.stamp_attributes}, with any of ${STAMP_ATTRIBUTE_ROW_FIELDS.map((field) => `\`${field}\``).join(", ")}, as a stamp row of \`export_catalogue\` carries them: \`denomination\` and \`perforation\` as printed, \`color\`, \`watermark\`, \`paper\` and \`printing\` by name or id from the vocabulary — one the collection does not have refuses the row, and nothing is added — and \`clear\` the fields to empty (\`["color"]\`); field by field, a different value that is there is kept unless the row says \`"replace": true\`, and only the named stamp changes, not its variants. A row names its stamp by \`stampId\` or \`stampNo\`, as the rows of \`export_catalogue\` carry them — never by a catalogue number; in a checklist's lists a stamp id is text and a short number is written bare. A file takes at most ${MAX_IMPORT_ROWS} rows (${IMPORT_MAX_ROWS.checklists} of \`checklists\`). Rows are applied in the order of the file, and a later row sees what an earlier one wrote: renumber a run from its far end first.`,
  writes: true,
  parameters: [
    {
      name: "kind",
      in: "body",
      type: "string",
      required: true,
      description: "What every row of the file changes or creates: Colnect IDs, catalogue numbers, catalogue prices, checklists, new issues, translations, stamps' names, stamps' issue formats, new stamps in existing issues, or new variants under existing stamps.",
      values: IMPORT_KINDS,
    },
  ],
  result: {
    kind: "object",
    description:
      "`importId` and `kind`; `uploadUrl`, the address the file is sent to — once, until `uploadExpiresAt` — which answers the number of rows it took, or a sentence saying why it took none (the link then still works); `maxRows` and `maxBytes`, the most a file carries; and `rowExample`, one row as the file writes it.",
  },
  handler: async (context, params) => createImport(context, params),
};

export const previewImportOperation: Operation = {
  name: "preview_import",
  method: "POST",
  path: "/imports/{import_id}/preview",
  description: `Judge every row of an uploaded import without changing the catalogue: what \`apply_import\` would write, and what it would not and why. Each row is read on its tool's own rules and walked in the order of the file over what the collection holds now, so a row is \`write\`, \`unchanged\` (the stamp already has that value), \`refused\` (the row itself is wrong: not a row, no such stamp, a value its tool would refuse, a stamp or a cell named twice) or \`conflict\` (it is a well-formed row that collides with another stamp: a Colnect ID or a catalogue number another stamp has, or that an earlier line of the file takes). The answer carries the four counts and the first ${MAX_IMPORT_PROBLEMS} refused and conflicting rows by line; every row is in the file behind \`resultUrl\`. In a \`translations\` file a text that already has another translation counts as \`unchanged\` unless its row says \`"replace": true\`; its row in the result file says so. In a \`stamp_names\` file a stamp's other name that is there, its own or in a language, is kept unless its row says \`"replace": true\` — a row keeping all it names counts as \`unchanged\`, and its row in the result file gives the names kept under \`current\`; a row that writes gives the names it replaces under \`before\`. In an \`issue_formats\` file another issue format that is there is replaced, and the row gives it under \`before\`. A \`stamp_attributes\` file follows the names' rule field by field: one row can fill an empty colour and keep another perforation, and its result row says so (\`current\`, \`before\`, \`reason\`); the answer's \`unknownValues\` names each colour, watermark, paper and printing the collection does not have once: show them to the collector, add the ones they agree to with \`add_stamp_attribute_values\`, and preview this import again. A \`checklists\` file also answers \`update_checklists\`' warnings, which refuse nothing: a stamp a row puts on a checklist that would then be on two of one type of the same issue, and a stamp a row takes off that would then be on no checklist at all. A \`stamp_variants\` file warns (\`own_prices_kept\`) of a base stamp that gets its first variants while it has catalogue prices of its own: they are kept and override the value rolled up from the variants, so ask the collector whether to clear them with \`clear_catalog_prices\`. Show the collector the counts, the problems and the warnings before applying. Previewing again, before the import is applied, judges the rows afresh.`,
  writes: true,
  parameters: [IMPORT_ID_PARAMETER],
  result: {
    kind: "object",
    description: `\`importId\`, \`kind\`, \`rows\` (how many the file carried) and the counts \`write\`, \`unchanged\`, \`refused\` and \`conflicts\`, which add up to it; \`problemCount\` and \`problems\` — the first ${MAX_IMPORT_PROBLEMS} refused or conflicting rows, each with its \`line\` in the file, its \`status\`, the \`reason\` and, where the reason names stamps, their ids in \`accepted\`; for a \`checklists\` file \`warningCount\` and \`warnings\` — the first ${MAX_IMPORT_PROBLEMS}, each with the \`line\` of a row that brings it about, the \`warning\` (\`on_two_checklists\`, \`on_no_checklist\`), the \`stamp\` and its \`stampId\`, and for the first the \`type\`, the \`issueId\` and the \`checklists\` (each by \`checklistId\`, or by the \`line\` of the row that creates it); the same two for a \`stamp_variants\` file, each with the base \`stamp\`; for a \`stamp_attributes\` file \`unknownValues\` — for each of \`color\`, \`watermark\`, \`paper\` and \`printing\` (\`field\`) with values the collection does not have, their \`count\` and the first ${MAX_IMPORT_UNKNOWN_VALUES} \`values\`; and \`resultUrl\`, a one-time address (until \`resultExpiresAt\`, no token) of a JSONL file with every row: its \`line\`, \`status\`, \`reason\`, the stamp and the value it would write, and \`before\`, what is there now — for a checklist row its \`checklistId\` (or \`creates\`), \`name\`, the fields \`changed\`, the stamp ids \`added\` and \`removed\`, and its \`warnings\`; for a \`stamp_variants\` row the \`numbers\` its variants get, written in full, and \`ownPricesKept\` (\`priceCount\`, \`editions\`) where the base stamp keeps prices of its own.`,
  },
  handler: async (context, params) => previewImport(context, params),
};

export const applyImportOperation: Operation = {
  name: "apply_import",
  method: "POST",
  path: "/imports/{import_id}/apply",
  description:
    "Write what `preview_import` showed: the rows it counted as `write`, in the order of the file, each through its tool's own write. A row whose stamp, number, price, checklist, translation, name, issue format or attribute has changed since the preview is not written and is answered `changed_since_preview`; a row its tool refuses at the write is answered `refused` with the reason; neither stops the others. The call writes for about twenty seconds and then answers: while `complete` is false, call it again to go on from where it stopped. A row is never written twice — calling again after `complete` answers the same counts and writes nothing. In the result file, a row that created something names it: `issueId` and `stampIds` (in the order of its numbers) for a new issue, `checklistId` for a new checklist, `stampIds` for stamps added to an issue (with the `checklistId` they joined) and for variants — read them there to go on working with what the file made. Nothing is sent to Colnect or any other service.",
  writes: true,
  parameters: [IMPORT_ID_PARAMETER],
  result: {
    kind: "object",
    description: `\`importId\`, \`kind\` and \`complete\` — false while rows are still waiting, with their number in \`remaining\`; the counts so far over every call: \`written\`, \`unchanged\` (the stamp already held the value when the apply reached the row), \`changedSincePreview\` and \`refused\`; \`problemCount\` and \`problems\` — the first ${MAX_IMPORT_PROBLEMS} rows not written, each with its \`line\`, its \`outcome\` and the \`reason\`; and \`resultUrl\`, a one-time address (until \`resultExpiresAt\`) of the result file, now with each row's \`outcome\`.`,
  },
  handler: async (context, params) => applyImportRows(context, requiredString(params, "import_id")),
};

export const revertImportOperation: Operation = {
  name: "revert_import",
  method: "POST",
  path: "/imports/{import_id}/revert",
  description:
    "Undo an applied import: put back what `apply_import` wrote, row by row, from what the import kept of each row before it wrote — the last line first, each through its tool's own write. A Colnect ID, a catalogue number, a price, a translation, a stamp's name, its issue format, an attribute or a part of its date of issue goes back to what it was, and one that was empty is emptied again; a checklist the import changed gets back its name, type, translated names and stamps in their order; **what the import created is deleted**: a new checklist, a new issue with the stamps it made, and the stamps or variants it added — all of a row's or none. A checklist made for added stamps goes too if it is empty and unchanged, and a base stamp's main-type option goes back to what it was. A row whose target has been changed since the import is not touched and is answered `changed_since_import`. A created stamp that has since gained a copy — or an offer, an auction lot line, a price observation, a trade line or a variant of its own — is not deleted: its row is `refused` and the issue stays with all its stamps; so is a checklist an album prints. An added stamp that has since been filed elsewhere or has variants of its own is `changed_since_import`: revert the import that added the variants before the one that added their base stamps. Neither stops the others. An import can be reverted for 7 days after it was applied; after that its record is deleted and this answers that it can no longer be reverted. The call works for about twenty seconds and then answers: while `complete` is false, call it again to go on. A row is never put back twice — calling again after `complete` answers the same counts — and once a revert has started, `apply_import` writes nothing more of the import. Show the collector what the import wrote before reverting it. Nothing is sent to Colnect or any other service.",
  writes: true,
  parameters: [IMPORT_ID_PARAMETER],
  result: {
    kind: "object",
    description: `\`importId\`, \`kind\` and \`complete\` — false while written rows are still waiting, with their number in \`remaining\`; the counts so far over every call, of the rows the apply wrote: \`reverted\`, \`unchanged\` (the target already held again what it held before), \`changedSinceImport\` and \`refused\`; \`problemCount\` and \`problems\` — the first ${MAX_IMPORT_PROBLEMS} rows not put back, each with its \`line\`, its \`outcome\` and the \`reason\`; and \`resultUrl\`, a one-time address (until \`resultExpiresAt\`) of the result file, now with each written row's \`revertOutcome\` and \`revertReason\`.`,
  },
  handler: async (context, params) => revertImportRows(context, requiredString(params, "import_id")),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const importsOperations: readonly Operation[] = [
  createImportOperation,
  previewImportOperation,
  applyImportOperation,
  revertImportOperation,
];
