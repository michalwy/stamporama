import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { collectionDb } from "./db-handles";
import { compareChecklistOrder } from "./agent-api/checklist-reads";
import { catalogPriceMarkOf, type CatalogPriceMark } from "./catalog-price-mark";
import {
  exportYearSpan,
  inBatches,
  type CatalogueExportCounts,
  type CatalogueExportSelection,
} from "./catalogue-export-rules";
import { CHECKLIST_STAMP_ORDER } from "./checklists";
import { countCopiesByStampAndCondition, stampConditionKey } from "./copy-counts";
import { translationsByLanguage } from "./translations";
import { isUnknownVariantStamp } from "./variant-classification";

// The reads behind a catalogue export (#3107): which stamps, issues and checklists a selection
// covers, and their rows a batch at a time. What a selection is lives in the pure
// `catalogue-export-rules.ts`; how a row is spelled for an agent in `agent-api/catalogue-export.ts`.
//
// **Read by collection id alone, with no owner.** An export is written out by the route a file link
// opens, and the link — not a session or a token — is what authorised it: the link's row names the
// collection, and every query here is scoped to that id.
//
// **A plan first, rows after.** `planCatalogueExport` reads the ids a selection covers, in the
// file's order, and nothing else; the rows are then read for a run of those ids at a time. So a
// file of twenty thousand stamps holds twenty thousand ids and one batch of rows in memory, and
// the counts an answer states (`countCatalogueExport`) come off the same plan the file is written
// from.
//
// **Each kind is narrowed as its own list narrows it**: a stamp by the areas it is filed under and
// its year of issue (`buildStampListWhere`), an issue by its own area and year
// (`buildIssueListWhere`). The two usually agree and are not forced to: a stamp's row states its
// issue's id whether or not that issue's row is in the file.

/** How many ids one batch of rows is read for. */
export const CATALOGUE_EXPORT_BATCH = 500;

/** The stamps a selection covers. */
function stampWhere(collectionId: string, selection: CatalogueExportSelection): Prisma.StampWhereInput {
  const span = exportYearSpan(selection);
  const scope = selection.scope;
  return {
    collectionId,
    ...(scope.kind === "area"
      ? { stampAreaLinks: { some: { collectionAreaId: { in: [...scope.areaIds] } } } }
      : scope.kind === "issues"
        ? { issueMemberships: { some: { issueId: { in: [...scope.issueIds] } } } }
        : { checklistEntries: { some: { checklistId: scope.checklistId } } }),
    ...(span ? { issuedYear: span } : {}),
  };
}

/**
 * The issues a selection covers: an area's own, the ones named, or — for a checklist — its own
 * issue and every issue one of its stamps is filed under (`listSpanningChecklists`' reading of
 * what a checklist reaches).
 */
function issueWhere(collectionId: string, selection: CatalogueExportSelection): Prisma.IssueWhereInput {
  const span = exportYearSpan(selection);
  const scope = selection.scope;
  return {
    collectionId,
    ...(scope.kind === "area"
      ? { collectionAreaId: { in: [...scope.areaIds] } }
      : scope.kind === "issues"
        ? { id: { in: [...scope.issueIds] } }
        : {
            OR: [
              { checklists: { some: { id: scope.checklistId } } },
              { members: { some: { stamp: { checklistEntries: { some: { checklistId: scope.checklistId } } } } } },
            ],
          }),
    ...(span ? { year: span } : {}),
  };
}

/**
 * The checklists a selection covers: the one named; otherwise those anchored to an issue it covers
 * and those spanning issues (#1416) that hold a stamp it covers — standard ones, and specialised
 * ones (#1617) only when asked for.
 */
function checklistWhere(collectionId: string, selection: CatalogueExportSelection): Prisma.ChecklistWhereInput {
  if (selection.scope.kind === "checklist") return { collectionId, id: selection.scope.checklistId };
  return {
    collectionId,
    ...(selection.includeSpecialised ? {} : { kind: "standard" }),
    OR: [
      { issue: issueWhere(collectionId, selection) },
      { issueId: null, stamps: { some: { stamp: stampWhere(collectionId, selection) } } },
    ],
  };
}

/** The ids a selection covers, each list in the order its rows are written. */
export interface CatalogueExportPlan {
  readonly stampIds: readonly string[];
  readonly issueIds: readonly string[];
  readonly checklistIds: readonly string[];
}

/**
 * Read which stamps, issues and checklists a selection covers — only the lists its kinds need
 * (prices and copy counts are read per stamp, so they need the stamps).
 *
 * Stamps read as the Stamps list reads them — by date of issue, then by the leading catalogue's
 * number — and issues as the Issues list does; checklists read those spanning issues first, then
 * each issue's own in the collector's order, which is `list_checklists`' order.
 */
export async function planCatalogueExport(
  collectionId: string,
  selection: CatalogueExportSelection
): Promise<CatalogueExportPlan> {
  const kinds = new Set(selection.kinds);
  const needStamps = kinds.has("stamps") || kinds.has("prices") || kinds.has("copies");
  const [stamps, issues, checklists] = await Promise.all([
    needStamps
      ? collectionDb(collectionId).stamp.findMany({
          where: stampWhere(collectionId, selection),
          orderBy: [
            { issuedYear: "asc" },
            { issuedMonth: "asc" },
            { issuedDay: "asc" },
            { primaryCatalogSortKey: { sort: "asc", nulls: "last" } },
            { id: "asc" },
          ],
          select: { id: true },
        })
      : [],
    kinds.has("issues")
      ? collectionDb(collectionId).issue.findMany({
          where: issueWhere(collectionId, selection),
          orderBy: [
            { year: "asc" },
            { primaryCatalogSortKey: { sort: "asc", nulls: "last" } },
            { name: "asc" },
            { id: "asc" },
          ],
          select: { id: true },
        })
      : [],
    kinds.has("checklists")
      ? collectionDb(collectionId).checklist.findMany({
          where: checklistWhere(collectionId, selection),
          select: {
            id: true,
            sortOrder: true,
            createdAt: true,
            issue: { select: { id: true, year: true, issueNo: true } },
          },
        })
      : [],
  ]);
  checklists.sort(compareChecklistOrder);
  return {
    stampIds: stamps.map((row) => row.id),
    issueIds: issues.map((row) => row.id),
    checklistIds: checklists.map((row) => row.id),
  };
}

/** The recorded prices of `stampIds` — this collection's stamps — in one edition or in every one. */
function priceWhere(collectionId: string, stampIds: readonly string[], editionId: string | null) {
  return {
    stampId: { in: [...stampIds] },
    stamp: { collectionId },
    ...(editionId !== null ? { catalogEditionId: editionId } : {}),
  };
}

/**
 * How many rows of each kind the plan's file holds — counted by the reads that write them, over the
 * same ids, so a count and the rows under it cannot be two opinions.
 */
export async function countCatalogueExport(
  collectionId: string,
  selection: CatalogueExportSelection,
  plan: CatalogueExportPlan
): Promise<CatalogueExportCounts> {
  const kinds = new Set(selection.kinds);
  const counts: CatalogueExportCounts = {};
  if (kinds.has("issues")) counts.issues = plan.issueIds.length;
  if (kinds.has("stamps")) counts.stamps = plan.stampIds.length;
  if (kinds.has("checklists")) counts.checklists = plan.checklistIds.length;
  if (kinds.has("prices")) {
    let prices = 0;
    for (const batch of inBatches(plan.stampIds, CATALOGUE_EXPORT_BATCH)) {
      const where = priceWhere(collectionId, batch, selection.editionId);
      const [recorded, unsettled] = await Promise.all([
        collectionDb(collectionId).stampCatalogPrice.count({ where }),
        collectionDb(collectionId).stampUnsettledPrice.count({ where }),
      ]);
      prices += recorded + unsettled;
    }
    counts.prices = prices;
  }
  if (kinds.has("copies")) {
    let copies = 0;
    for (const batch of inBatches(plan.stampIds, CATALOGUE_EXPORT_BATCH)) {
      copies += (await countCopiesByStampAndCondition(collectionId, batch)).size;
    }
    counts.copies = copies;
  }
  return counts;
}

/** `rows` in the order of `ids`; an id whose row is gone since the plan was read is left out. */
function inOrder<T extends { id: string }>(ids: readonly string[], rows: readonly T[]): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
}

/** One stamp as an export reads it. */
export interface CatalogueExportStamp {
  readonly id: string;
  readonly stampNo: number;
  readonly parentId: string | null;
  readonly name: string | null;
  /** Its translated names by language (#3194); only languages with a name. */
  readonly nameByLanguage: Record<string, string>;
  readonly issuedYear: number | null;
  readonly issuedMonth: number | null;
  readonly issuedDay: number | null;
  /** What is printed on it and its dictionaries' values, by name (#3809). */
  readonly denomination: string | null;
  readonly perforation: string | null;
  readonly color: string | null;
  readonly watermark: string | null;
  readonly paper: string | null;
  readonly printing: string | null;
  readonly colnectId: string | null;
  /** The form it was issued in, by name; null on an ordinary stamp. */
  readonly issueFormat: string | null;
  /** An umbrella: one of its direct children acts as a variant (`isUnknownVariantStamp`). */
  readonly hasVariants: boolean;
  /** The area it is filed under first: its primary area, else the first of its areas by id. */
  readonly areaId: string | null;
  /** Its first issue — the earliest by year, a year-less one last, the id settling a tie: the
   *  Stamps list's rule for `issues[0]`. */
  readonly issueId: string | null;
  readonly catalogNumbers: readonly { readonly catalogVendorId: string; readonly number: string }[];
}

export async function readExportStamps(collectionId: string, ids: readonly string[]): Promise<CatalogueExportStamp[]> {
  if (ids.length === 0) return [];
  const rows = await collectionDb(collectionId).stamp.findMany({
    where: { id: { in: [...ids] }, collectionId },
    select: {
      id: true,
      stampNo: true,
      parentId: true,
      name: true,
      issuedYear: true,
      issuedMonth: true,
      issuedDay: true,
      denomination: true,
      perforation: true,
      color: { select: { name: true } },
      watermark: { select: { name: true } },
      paper: { select: { name: true } },
      printing: { select: { name: true } },
      colnectId: true,
      issueFormat: { select: { name: true } },
      catalogNumbers: { select: { catalogVendorId: true, number: true } },
      stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
      issueMemberships: { select: { issueId: true, issue: { select: { year: true } } } },
      variants: { select: { actsAsVariantOverride: true, subtype: { select: { actsAsVariant: true } } } },
      translations: { select: { language: true, name: true } },
    },
  });
  return inOrder(ids, rows).map((row) => {
    const areas = [...row.stampAreaLinks].sort((a, b) => a.collectionAreaId.localeCompare(b.collectionAreaId));
    const issues = [...row.issueMemberships].sort(
      (a, b) => (a.issue.year ?? Infinity) - (b.issue.year ?? Infinity) || a.issueId.localeCompare(b.issueId)
    );
    return {
      id: row.id,
      stampNo: row.stampNo,
      parentId: row.parentId,
      name: row.name,
      nameByLanguage: translationsByLanguage(row.translations, (t) => t.name),
      issuedYear: row.issuedYear,
      issuedMonth: row.issuedMonth,
      issuedDay: row.issuedDay,
      denomination: row.denomination,
      perforation: row.perforation,
      color: row.color?.name ?? null,
      watermark: row.watermark?.name ?? null,
      paper: row.paper?.name ?? null,
      printing: row.printing?.name ?? null,
      colnectId: row.colnectId,
      issueFormat: row.issueFormat?.name ?? null,
      hasVariants: isUnknownVariantStamp(row),
      areaId: (areas.find((link) => link.isPrimary) ?? areas[0])?.collectionAreaId ?? null,
      issueId: issues[0]?.issueId ?? null,
      catalogNumbers: row.catalogNumbers,
    };
  });
}

/** One issue as an export reads it. */
export interface CatalogueExportIssue {
  readonly id: string;
  readonly issueNo: number;
  readonly name: string | null;
  readonly nameByLanguage: Record<string, string>;
  readonly year: number | null;
  readonly collectionAreaId: string;
  readonly catalogNumbers: readonly {
    readonly catalogVendorId: string;
    readonly firstNumber: string;
    readonly lastNumber: string | null;
  }[];
  readonly catalogPrefixes: readonly {
    readonly catalogVendorId: string;
    readonly areaPrefix: string;
    readonly prefixJoined: boolean;
  }[];
}

export async function readExportIssues(collectionId: string, ids: readonly string[]): Promise<CatalogueExportIssue[]> {
  if (ids.length === 0) return [];
  const rows = await collectionDb(collectionId).issue.findMany({
    where: { id: { in: [...ids] }, collectionId },
    select: {
      id: true,
      issueNo: true,
      name: true,
      year: true,
      collectionAreaId: true,
      catalogNumbers: { select: { catalogVendorId: true, firstNumber: true, lastNumber: true } },
      catalogPrefixes: { select: { catalogVendorId: true, areaPrefix: true, prefixJoined: true } },
      translations: { select: { language: true, name: true } },
    },
  });
  return inOrder(ids, rows).map(({ translations, ...row }) => ({
    ...row,
    nameByLanguage: translationsByLanguage(translations, (t) => t.name),
  }));
}

/** One checklist as an export reads it, with every stamp on it in the checklist's own order. */
export interface CatalogueExportChecklist {
  readonly id: string;
  /** Null on a checklist spanning issues (#1416). */
  readonly issueId: string | null;
  readonly name: string;
  readonly kind: string;
  readonly nameByLanguage: Record<string, string>;
  readonly stampIds: readonly string[];
}

export async function readExportChecklists(
  collectionId: string,
  ids: readonly string[]
): Promise<CatalogueExportChecklist[]> {
  if (ids.length === 0) return [];
  const rows = await collectionDb(collectionId).checklist.findMany({
    where: { id: { in: [...ids] }, collectionId },
    select: {
      id: true,
      issueId: true,
      name: true,
      kind: true,
      translations: { select: { language: true, name: true } },
      stamps: { orderBy: [...CHECKLIST_STAMP_ORDER], select: { stampId: true } },
    },
  });
  return inOrder(ids, rows).map((row) => ({
    id: row.id,
    issueId: row.issueId,
    name: row.name,
    kind: row.kind,
    nameByLanguage: translationsByLanguage(row.translations, (t) => t.name),
    stampIds: row.stamps.map((entry) => entry.stampId),
  }));
}

/** One recorded catalogue price, by ids — named by {@link loadCatalogueExportNames}. */
export interface CatalogueExportPrice {
  readonly stampId: string;
  readonly catalogEditionId: string;
  readonly conditionId: string;
  readonly certificateStatusId: string | null;
  readonly formatId: string | null;
  /** 2-dp; null when the cell is a {@link mark}. */
  readonly amount: string | null;
  /** The catalogue gives no price here (#1615). */
  readonly mark: CatalogPriceMark | null;
  readonly currency: string;
  /** The price of a copy not yet settled under an umbrella that can also be the main type (#2873). */
  readonly unsettled: boolean;
}

const PRICE_SELECT = {
  stampId: true,
  catalogEditionId: true,
  conditionId: true,
  certificateStatusId: true,
  formatId: true,
  price: true,
  mark: true,
  currency: true,
} as const;

/**
 * The prices **recorded** on these stamps — `StampCatalogPrice` rows, and the unsettled prices
 * beside them — in no particular order. Nothing computed is here: an umbrella's lowest-variant
 * figure and a format's derived one are the grid's arithmetic over these rows, not rows.
 */
export async function readExportPrices(
  collectionId: string,
  stampIds: readonly string[],
  editionId: string | null
): Promise<CatalogueExportPrice[]> {
  if (stampIds.length === 0) return [];
  const where = priceWhere(collectionId, stampIds, editionId);
  const [recorded, unsettled] = await Promise.all([
    collectionDb(collectionId).stampCatalogPrice.findMany({ where, select: PRICE_SELECT }),
    collectionDb(collectionId).stampUnsettledPrice.findMany({ where, select: PRICE_SELECT }),
  ]);
  const row = (p: (typeof recorded)[number], isUnsettled: boolean): CatalogueExportPrice => ({
    stampId: p.stampId,
    catalogEditionId: p.catalogEditionId,
    conditionId: p.conditionId,
    certificateStatusId: p.certificateStatusId,
    formatId: p.formatId,
    amount: p.price === null ? null : p.price.toFixed(2),
    mark: catalogPriceMarkOf(p.mark),
    currency: p.currency,
    unsettled: isUnsettled,
  });
  return [...recorded.map((p) => row(p, false)), ...unsettled.map((p) => row(p, true))];
}

/** Copies held of one stamp in one condition. */
export interface CatalogueExportCopies {
  readonly stampId: string;
  readonly conditionId: string;
  readonly copies: number;
}

/**
 * Copies **held** of these stamps, per stamp and condition — `countCopiesByStampAndCondition`'s
 * count, so *held* means what the badge beside a stamp means by it. Numbers only: no copy is
 * named. In the order of `stampIds`, then of `conditionOrder`.
 */
export async function readExportCopies(
  collectionId: string,
  stampIds: readonly string[],
  conditionOrder: readonly string[]
): Promise<CatalogueExportCopies[]> {
  const counts = await countCopiesByStampAndCondition(collectionId, [...stampIds]);
  if (counts.size === 0) return [];
  const out: CatalogueExportCopies[] = [];
  for (const stampId of stampIds) {
    for (const conditionId of conditionOrder) {
      const copies = counts.get(stampConditionKey(stampId, conditionId));
      if (copies) out.push({ stampId, conditionId, copies });
    }
  }
  return out;
}

/** The names an export's ids are spelled with, read once per file. */
export interface CatalogueExportNames {
  /** Edition id → `"<book> <year>"`, which is how every price tool names an edition. */
  readonly edition: ReadonlyMap<string, string>;
  /** The editions' ids in the order `list_catalog_editions` reads them. */
  readonly editionOrder: readonly string[];
  readonly condition: ReadonlyMap<string, string>;
  /** Every condition's id in the collection's order of conditions. */
  readonly conditionOrder: readonly string[];
  readonly certificate: ReadonlyMap<string, string>;
  readonly format: ReadonlyMap<string, string>;
}

export async function loadCatalogueExportNames(collectionId: string): Promise<CatalogueExportNames> {
  const [editions, conditions, certificates, formats] = await Promise.all([
    collectionDb(collectionId).catalogEdition.findMany({
      where: { catalogName: { vendor: { collectionId } } },
      select: { id: true, year: true, catalogName: { select: { name: true, vendor: { select: { abbreviation: true } } } } },
    }),
    collectionDb(collectionId).stampCondition.findMany({
      where: { collectionId },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      select: { id: true, name: true },
    }),
    collectionDb(collectionId).certificateStatus.findMany({ where: { collectionId }, select: { id: true, name: true } }),
    collectionDb(collectionId).stampFormat.findMany({ where: { collectionId }, select: { id: true, name: true } }),
  ]);
  editions.sort(
    (a, b) =>
      a.catalogName.vendor.abbreviation.localeCompare(b.catalogName.vendor.abbreviation) ||
      a.catalogName.name.localeCompare(b.catalogName.name) ||
      b.year - a.year ||
      a.id.localeCompare(b.id)
  );
  const names = (rows: readonly { id: string; name: string }[]) => new Map(rows.map((row) => [row.id, row.name]));
  return {
    edition: new Map(editions.map((row) => [row.id, `${row.catalogName.name} ${row.year}`])),
    editionOrder: editions.map((row) => row.id),
    condition: names(conditions),
    conditionOrder: conditions.map((row) => row.id),
    certificate: names(certificates),
    format: names(formats),
  };
}
