// The stamp list and quick-price read models (#3308, ADR-0092), split out of `stamps.ts`: the list
// rows, their facets and counts, a stamp's relatives, and the context of the quick catalogue-price
// dialog. They join the catalogue with what sits above it — copy counts, collecting goals, format
// pricing, scanning profiles — so they live in the composition layer; `stamps.ts` keeps the stamp's
// writes and the reads that need only the catalogue.

import "server-only";
import { numberFacetsOfKeys, numberKeyWhere, type NumberFacets } from "../catalog-number-ranges";
import { gapFilterStampIds, goalFilterStampIds } from "../collecting-goal-filter";
import { speakingGoalScopes, stampInGoalScopeWhere } from "../collecting-goal-facet-where";
import { searchTextFilter } from "../search-fields";
import { nameSearchClauses } from "../search-fold";
import {
  STAMP_ISSUE_FORMAT_DISPLAY_SELECT,
  stampIssueFormatLabel,
  type StampIssueFormatDisplayRow,
} from "../stamp-issue-formats";
import { catalogPriceMarkOf } from "../catalog-price-mark";
import { SCANNING_PROFILE_SELECT, toScanningProfileView } from "../scanning-profiles";
import { profileLabel } from "../scanning-profile";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import type { AreaFacet } from "../area-facets";
import {
  type RawCatalogPrice,
  buildEffectiveAreaCatalogMap,
  buildEffectivePrimaryCatalogMap,
  pickFormatCatalogPrice,
  getLatestEditionYearByName,
  safeRateMap,
  applyConversion,
  getHeadlineBasis,
} from "../pricing";
import {
  isUnknownVariantStamp,
  subtypeLabel,
  VARIANT_FLAG_SELECT,
} from "../variant-classification";
import { sortPhotos } from "../photos";
import { compareCatalogSortKeys } from "../catalog-sort-key";
import { makeFormatFactorLookup, makeFormatFactorResolver } from "../format-pricing";
import { orderTagSummaries, TAG_SUMMARY_SELECT } from "../tags";
import { tagFilterWhere } from "../tag-filter";
import { loadStampCopyCounts, NO_COPIES, type StampCopyCountMaps } from "../copy-counts";
import { asChecklistKind, shownChecklists } from "../checklist-kind";
import {
  STAMP_ATTRIBUTE_DISPLAY_SELECT,
  STAMP_SIZE_SELECT,
  stampSizeFields,
  stampAttributeLabels,
  type StampAttributeDisplayRow,
} from "../stamp-attributes";
import type { StampSearchField } from "../stamp-search-fields";
import type { Prisma } from "@/generated/prisma/client";
import { issueFormatStampWhere } from "../issue-format-filter";
import { catalogVendorWhere } from "../catalog-search-scope";
import {
  type PaginatedStampsResult,
  type QuickCatalogPriceContext,
  STAMP_CHILD_ACTS_AS_VARIANT,
  type StampListFilterOpts,
  type StampListItem,
  priceCellInput,
  assertStampOwner,
} from "../stamps";

const STAMP_LIST_SELECT = {
  id: true,
  stampNo: true,
  collectionId: true,
  parentId: true,
  subtypeId: true,
  // Name + default-ness for the row's subtype chip (#340).
  subtype: { select: { name: true, isDefault: true } },
  actsAsVariantOverride: true,
  name: true,
  issuedDay: true,
  issuedMonth: true,
  issuedYear: true,
  createdAt: true,
  colnectId: true,
  colnectAsParent: true,
  catalogNumbers: { select: { catalogVendorId: true, number: true } },
  catalogPrices: {
    select: {
      price: true,
      mark: true,
      currency: true,
      conditionId: true,
      certificateStatusId: true,
      formatId: true,
      catalogEdition: { select: { year: true, catalogNameId: true } },
    },
  },
  stampAreaLinks: {
    select: { collectionAreaId: true, isPrimary: true },
  },
  issueMemberships: {
    select: {
      issueId: true,
      // The issue's own checklists, so the row can say which sets claim this stamp (#531). Paired
      // with `checklistEntries` below, which says which of them it is actually on.
      issue: {
        select: {
          name: true,
          year: true,
          // Every kind; the specialised ones are dropped in the mapper unless switched on (#1617).
          checklists: { select: { id: true, name: true, kind: true } },
        },
      },
    },
  },
  checklistEntries: { select: { checklistId: true } },
  photos: { select: { id: true, role: true, title: true, sortOrder: true } },
  // The collector's own labels (#152) — this stamp's own rows and nothing else: a tag on its
  // parent, on one of its variants or on its issue is not on this stamp.
  tags: TAG_SUMMARY_SELECT,
  ...STAMP_ATTRIBUTE_DISPLAY_SELECT,
  aiFilledFields: true,
  ...STAMP_ISSUE_FORMAT_DISPLAY_SELECT,
  ...STAMP_SIZE_SELECT,
  sizeScanningProfile: { select: SCANNING_PROFILE_SELECT },
} as const;

function toStampListItem(
  stamp: {
    id: string;
    stampNo: number;
    collectionId: string;
    parentId: string | null;
    subtypeId: string | null;
    subtype: { name: string; isDefault: boolean } | null;
    actsAsVariantOverride: boolean | null;
    name: string | null;
    aiFilledFields: string[];
    issuedDay: number | null;
    issuedMonth: number | null;
    issuedYear: number | null;
    createdAt: Date;
    colnectId: string | null;
    colnectAsParent: boolean;
    catalogNumbers: { catalogVendorId: string; number: string }[];
    catalogPrices: RawCatalogPrice[];
    stampAreaLinks: { collectionAreaId: string; isPrimary: boolean }[];
    issueMemberships: {
      issueId: string;
      issue: {
        name: string | null;
        year: number | null;
        checklists: { id: string; name: string; kind: string }[];
      };
    }[];
    checklistEntries: { checklistId: string }[];
    photos: { id: string; role: string | null; title: string | null; sortOrder: number }[];
    tags: { tag: { id: string; name: string; color: string | null } }[];
  } & StampAttributeDisplayRow & StampIssueFormatDisplayRow & {
      widthMm: Prisma.Decimal | null;
      heightMm: Prisma.Decimal | null;
      sizeScanningProfile: Parameters<typeof toScanningProfileView>[0] | null;
    },
  primaryCatalogByArea: Map<string, string | null>,
  baseCurrency: string,
  latestYearByName: Map<string, number>,
  displayConditionId: string | null,
  displayFormatId: string | null,
  factorFor: (areaId: string | null, issueId: string | null) => number | null,
  copyCounts: StampCopyCountMaps,
  /** Whether a membership lists its issue's specialised checklists too (#1617). */
  includeSpecialised: boolean
): StampListItem {
  const primaryLink = stamp.stampAreaLinks.find((l) => l.isPrimary);
  const areaId = primaryLink?.collectionAreaId ?? stamp.stampAreaLinks[0]?.collectionAreaId ?? null;
  const primaryNameId = areaId ? (primaryCatalogByArea.get(areaId) ?? null) : null;
  const onChecklist = new Set(stamp.checklistEntries.map((e) => e.checklistId));
  // A format's price is explicit or derived (#343): the recorded row for the format wins, else the
  // single's price × the multiplier resolved for this stamp's area and issue.
  const {
    picked: main,
    mark: mainCatalogPriceMark,
    derived: mainCatalogPriceDerived,
  } = pickFormatCatalogPrice(
    stamp.catalogPrices,
    primaryNameId,
    displayConditionId,
    null,
    displayFormatId,
    factorFor(areaId, stamp.issueMemberships[0]?.issueId ?? null)
  );
  const mainCatalogPriceStale = main
    ? (latestYearByName.get(main.catalogNameId) ?? main.editionYear) > main.editionYear
    : false;
  return {
    id: stamp.id,
    stampNo: stamp.stampNo,
    collectionId: stamp.collectionId,
    parentId: stamp.parentId,
    subtypeId: stamp.subtypeId,
    subtype: subtypeLabel(stamp),
    actsAsVariantOverride: stamp.actsAsVariantOverride,
    name: stamp.name,
    issuedDay: stamp.issuedDay,
    issuedMonth: stamp.issuedMonth,
    issuedYear: stamp.issuedYear,
    createdAt: stamp.createdAt.toISOString(),
    colnectId: stamp.colnectId,
    colnectAsParent: stamp.colnectAsParent,
    catalogNumbers: stamp.catalogNumbers,
    areaId,
    issues: stamp.issueMemberships
      .map((m) => ({
        issueId: m.issueId,
        issueName: m.issue.name,
        issueYear: m.issue.year,
        // Each membership answers for its own issue: a stamp on two issues is on each one's
        // checklists separately, exactly as the old per-membership boolean was.
        checklists: shownChecklists(m.issue.checklists, includeSpecialised).map((c) => ({
          id: c.id,
          name: c.name,
          kind: asChecklistKind(c.kind),
          on: onChecklist.has(c.id),
        })),
      }))
      // Sorted so `issues[0]` is a **rule** and not whatever Postgres handed back. Several readers
      // already call it *the first membership* and act on it — the stamp edit dialog picks the
      // checklists it edits from it (#531), the Variants card writes its tree against it (#630) —
      // and a stamp on two issues would otherwise have those two disagree between page loads. The
      // earliest issue reads as first, a year-less one last, and the id settles a tie. Sorted here
      // rather than in the select because `STAMP_LIST_SELECT` is `as const` and Prisma's `orderBy`
      // will not take a readonly array.
      .sort(
        (a, b) =>
          (a.issueYear ?? Infinity) - (b.issueYear ?? Infinity) ||
          a.issueId.localeCompare(b.issueId)
      ),
    // convertedAmount filled by buildStampListItems after rates are fetched
    mainCatalogPrice: main
      ? { amount: main.amount.toFixed(2), currency: main.currency, convertedAmount: null, baseCurrency }
      : null,
    mainCatalogPriceStale,
    mainCatalogPriceDerived,
    mainCatalogPriceMark,
    photos: stamp.photos
      .map((p) => ({
        id: p.id,
        // Stamps use the single `main` slot (#137); keep any known slot role, else it's an extra.
        role: (p.role === "main" || p.role === "front" || p.role === "back"
          ? p.role
          : null) as "front" | "back" | "main" | null,
        title: p.title,
        sortOrder: p.sortOrder,
      }))
      .sort(sortPhotos),
    copies: copyCounts.direct.get(stamp.id) ?? NO_COPIES,
    variantCopies: copyCounts.variant.get(stamp.id) ?? NO_COPIES,
    possibleCopies: copyCounts.possible.get(stamp.id) ?? 0,
    tags: orderTagSummaries(stamp.tags),
    attributes: stampAttributeLabels(stamp),
    aiFilledFields: stamp.aiFilledFields,
    issueFormat: stampIssueFormatLabel(stamp),
    size: stampSizeFields(stamp),
    sizeMeasuredWith: stamp.sizeScanningProfile
      ? profileLabel(toScanningProfileView(stamp.sizeScanningProfile))
      : null,
  };
}

/** Map stamps to list items and attach base-currency conversions in one batched rate fetch. */
async function buildStampListItems(
  stamps: Parameters<typeof toStampListItem>[0][],
  collectionId: string,
  primaryCatalogByArea: Map<string, string | null>,
  baseCurrency: string,
  displayConditionId: string | null,
  displayFormatId: string | null,
  includeSpecialised: boolean
): Promise<StampListItem[]> {
  const [latestYearByName, factorFor, copyCounts] = await Promise.all([
    getLatestEditionYearByName(collectionId),
    makeFormatFactorResolver(collectionId, displayFormatId, displayConditionId),
    // Only the page's stamps (#348) — this funnel is reached with the rows already sliced.
    loadStampCopyCounts(collectionId, stamps.map((s) => s.id)),
  ]);
  const items = stamps.map((s) =>
    toStampListItem(
      s,
      primaryCatalogByArea,
      baseCurrency,
      latestYearByName,
      displayConditionId,
      displayFormatId,
      factorFor,
      copyCounts,
      includeSpecialised
    )
  );
  const currencies = items
    .map((i) => i.mainCatalogPrice?.currency)
    .filter((c): c is string => !!c);
  const rates = await safeRateMap(collectionId, baseCurrency, currencies);
  for (const it of items) {
    const mp = it.mainCatalogPrice;
    if (mp) {
      mp.convertedAmount = applyConversion(Number(mp.amount), mp.currency, baseCurrency, rates);
    }
  }
  return items;
}


/** The filters with the Goal filter (#3128) and the gap filter (#3619) resolved to the stamps they
 *  keep; untouched without either. */
async function withGoalStamps<
  T extends Pick<StampListFilterOpts, "goal" | "goalStampIds" | "gap" | "gapStampIds">,
>(collectionId: string, opts: T): Promise<T> {
  if (!opts.goal && !opts.gap) return opts;
  const [goalStampIds, gapStampIds] = await Promise.all([
    goalFilterStampIds(collectionId, opts.goal),
    gapFilterStampIds(collectionId, opts.gap),
  ]);
  return { ...opts, goalStampIds, gapStampIds };
}

/** Build the Prisma `where` for the stamp list from the active filters.
 *  Reused by the paginated list and the year-facet aggregation; the latter
 *  omits `opts.year` so the year counts stay stable while a year is selected. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildStampListWhere(collectionId: string, opts: StampListFilterOpts): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const conditions: any[] = [];

  if (opts.areaIds && opts.areaIds.length > 0) {
    conditions.push({ stampAreaLinks: { some: { collectionAreaId: { in: opts.areaIds } } } });
  }

  if (opts.issueId) {
    conditions.push({ issueMemberships: { some: { issueId: opts.issueId } } });
  }

  if (opts.goalStampIds) {
    conditions.push({ id: { in: opts.goalStampIds } });
  }

  if (opts.gapStampIds) {
    conditions.push({ id: { in: opts.gapStampIds } });
  }

  if (opts.search) {
    const s = opts.search;
    // The fields the collector ticked beside the Stamps list's box (#2240); absent is every one.
    // Never empty: the control keeps one field ticked and the parser reads none as every field.
    const ticked = opts.searchFields ? new Set(opts.searchFields) : null;
    const on = (field: StampSearchField) => !ticked || ticked.has(field);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const or: any[] = [];
    // Contained in a field, or — typed in double quotes (#2545) — equal to it.
    const text = searchTextFilter(s, opts.searchExact);
    // A name is also matched folded (#3274) — case, diacritics and punctuation aside, in the row's
    // own name or any of its translations — beside the plain match, never instead of it.
    if (on("stampName")) {
      or.push(...nameSearchClauses(text, s, opts.searchExact));
      // What is printed on the stamp (#3265) is found where its name is.
      or.push({ inscriptions: text });
    }
    if (on("issueName"))
      or.push({ issueMemberships: { some: { issue: { OR: nameSearchClauses(text, s, opts.searchExact) } } } });
    if (on("catalogNumber"))
      or.push({
        catalogNumbers: {
          some: {
            number: text,
            ...catalogVendorWhere(null, opts.catalogScope),
          },
        },
      });
    // The two free-text attributes (#71 §6, #737): they get no filter control of their own, so
    // the search box is how `11½` or `10 gr` is asked for.
    if (on("denomination")) or.push({ denomination: text });
    if (on("perforation")) or.push({ perforation: text });
    conditions.push({ OR: or });
  }

  // The four dictionary attributes (#737). Each set narrows independently and they combine with
  // AND, because a collector asking for "carmine, on thin paper" means both.
  for (const [field, ids] of [
    ["colorId", opts.colorIds],
    ["watermarkId", opts.watermarkIds],
    ["paperId", opts.paperIds],
    ["printingId", opts.printingIds],
  ] as const) {
    if (ids && ids.length > 0) conditions.push({ [field]: { in: ids } });
  }

  // The issue format (#2440) — the fifth catalogue set, null being a tickable value (an ordinary
  // stamp), so it can be an `OR` and goes in the AND list.
  const issueFormats = issueFormatStampWhere(opts.issueFormatIds);
  if (issueFormats) conditions.push(issueFormats);

  // Catalog filter (#146): a number is matched in the vendor its typed prefix named, else in the
  // ticked catalogues (#2529), else in every one. A vendor without a number does not filter.
  if (opts.catalogNumber) {
    conditions.push({
      catalogNumbers: {
        some: {
          number: opts.catalogNumber,
          ...catalogVendorWhere(opts.catalogVendorId, opts.catalogScope),
        },
      },
    });
  }

  if (opts.year !== undefined) {
    conditions.push({ issuedYear: opts.year === "none" ? null : opts.year });
  }

  if (opts.yearFrom !== undefined || opts.yearTo !== undefined) {
    conditions.push({
      issuedYear: {
        ...(opts.yearFrom !== undefined ? { gte: opts.yearFrom } : {}),
        ...(opts.yearTo !== undefined ? { lte: opts.yearTo } : {}),
      },
    });
  }

  if (opts.numbers) conditions.push({ primaryCatalogSortKey: numberKeyWhere(opts.numbers) });

  // The collector's own labels (#1182) — `buildIssueListWhere`'s clause exactly, one level down, and
  // in the `AND` list for the same reason: under *all* it is itself an `AND`.
  const tags = tagFilterWhere(opts);
  if (tags) conditions.push(tags);

  if (opts.colnectId) {
    const c = opts.colnectId;
    conditions.push({
      colnectId: c.kind === "none" ? null : c.kind === "any" ? { not: null } : c.id,
    });
  }

  if (opts.hasVariants !== undefined) {
    conditions.push({
      variants: opts.hasVariants ? { some: STAMP_CHILD_ACTS_AS_VARIANT } : { none: STAMP_CHILD_ACTS_AS_VARIANT },
    });
  }

  return {
    collectionId,
    ...(conditions.length === 1 ? conditions[0] : conditions.length > 1 ? { AND: conditions } : {}),
  };
}

export interface StampYearFacet {
  /** null represents the "No year" bucket. */
  year: number | null;
  count: number;
  /** Of `count`, the stamps inside a speaking collecting goal's scope (#3169); absent while no
   *  goal speaks. */
  goalCount?: number;
}

/** Distinct issued years present in the stamp list for the given filters (year
 *  filter itself is ignored), each with a count. Sorted ascending, null
 *  ("No year") last (#703). */
export async function listStampYearFacets(
  ownerId: string,
  collectionId: string,
  opts: Omit<StampListFilterOpts, "year" | "offset" | "pageSize" | "sortBy" | "sortDir" | "displayConditionId">
): Promise<StampYearFacet[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const where = buildStampListWhere(collectionId, await withGoalStamps(collectionId, opts));
  const [groups, scopes] = await Promise.all([
    collectionDb(collectionId).stamp.groupBy({
      by: ["issuedYear"],
      where,
      _count: { _all: true },
    }),
    speakingGoalScopes(collectionId, opts.goal?.goalId),
  ]);
  // The rows of each year inside a speaking goal's scope (#3169) — only while one speaks.
  const inGoals =
    scopes.length === 0
      ? null
      : new Map(
          (
            await collectionDb(collectionId).stamp.groupBy({
              by: ["issuedYear"],
              where: { AND: [where, stampInGoalScopeWhere(scopes)] },
              _count: { _all: true },
            })
          ).map((g) => [g.issuedYear, g._count._all] as const)
        );
  return groups
    .map((g) => ({
      year: g.issuedYear,
      count: g._count._all,
      ...(inGoals ? { goalCount: inGoals.get(g.issuedYear) ?? 0 } : {}),
    }))
    .sort((a, b) => {
      // Oldest first (#703): the facet is a timeline of the collection, and a collector scanning it
      // for a period reads it the way the album is arranged. "No year" stays last either way — it is
      // not a point on that line.
      if (a.year === null) return 1;
      if (b.year === null) return -1;
      return a.year - b.year;
    });
}

/** The number ranges of the Stamps rail (#3822), counted over the same narrowing as
 *  {@link listStampYearFacets}: each stamp under the number its own area's primary catalogue gives it. */
export async function listStampNumberFacets(
  ownerId: string,
  collectionId: string,
  opts: Omit<StampListFilterOpts, "numbers" | "offset" | "pageSize" | "sortBy" | "sortDir" | "displayConditionId">
): Promise<NumberFacets> {
  await assertCollectionOwner(ownerId, collectionId);
  const where = buildStampListWhere(collectionId, await withGoalStamps(collectionId, opts));
  const scopes = await speakingGoalScopes(collectionId, opts.goal?.goalId);
  const db = collectionDb(collectionId);
  const count = (within: Prisma.StampWhereInput) =>
    db.stamp.groupBy({ by: ["primaryCatalogSortKey"], where: within, _count: { _all: true } });
  const [groups, covered] = await Promise.all([
    count(where),
    scopes.length === 0 ? null : count({ AND: [where, stampInGoalScopeWhere(scopes)] }),
  ]);
  const inGoals = covered && new Map(covered.map((g) => [g.primaryCatalogSortKey, g._count._all]));
  return numberFacetsOfKeys(
    groups.map((g) => ({
      key: g.primaryCatalogSortKey,
      count: g._count._all,
      ...(inGoals ? { goalCount: inGoals.get(g.primaryCatalogSortKey) ?? 0 } : {}),
    }))
  );
}

/**
 * Rows per area for the area rail's counts (#843), each area's **own** stamps — the roll-up onto
 * parents is the client's (`rollUpAreaCounts`), which is where the subtree scope (#385) lives.
 *
 * `areaIds` is deliberately not an option: a facet is counted against every filter except its own
 * dimension, the mirror of {@link listStampYearFacets} dropping `year`. With no year selected the
 * two are `groupBy`s over one `where`, so an area's count is the sum of the years drawn under it.
 *
 * Counted over the **link** rows, not the stamps: a stamp may be filed in more than one area
 * (#675's `stampAreaLinks`), and each of those areas would show it, so each of those areas counts
 * it. The rail's numbers therefore need not add up to the size of the list, and should not — that
 * is the same stamp seen from two places, not two stamps.
 */
export async function listStampAreaFacets(
  ownerId: string,
  collectionId: string,
  opts: Omit<
    StampListFilterOpts,
    "areaIds" | "offset" | "pageSize" | "sortBy" | "sortDir" | "displayConditionId"
  >
): Promise<AreaFacet[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const groups = await collectionDb(collectionId).stampCollectionArea.groupBy({
    by: ["collectionAreaId"],
    where: { stamp: buildStampListWhere(collectionId, await withGoalStamps(collectionId, opts)) },
    _count: { _all: true },
  });
  return groups.map((g) => ({ areaId: g.collectionAreaId, count: g._count._all }));
}

export async function listStampsPaginated(
  ownerId: string,
  collectionId: string,
  opts: StampListFilterOpts
): Promise<PaginatedStampsResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const pageSize = opts.pageSize ?? 50;
  const offset = opts.offset ?? 0;
  const dir = opts.sortDir ?? "asc";
  const sortBy = opts.sortBy ?? "issueDate";
  const { primaryCatalogByArea, baseCurrency, displayConditionId } = await getHeadlineBasis(
    collectionId,
    opts.displayConditionId
  );
  // Null is the single (ADR-0020) — no resolution step, unlike the condition, because there is no
  // "first format" row to fall back to.
  const displayFormatId = opts.displayFormatId ?? null;

  const where = buildStampListWhere(collectionId, await withGoalStamps(collectionId, opts));

  // The primary catalog number is the implicit secondary (tiebreaker) sort key everywhere (#181),
  // served by the denormalized `primaryCatalogSortKey` column (ADR-0014). Number-less rows sort
  // last (NULLS LAST); the date components keep their prior default null ordering.
  const tieBreak = { primaryCatalogSortKey: { sort: "asc", nulls: "last" } } as const;

  // The `issueName` sort orders by the stamp's issue, which lives across the to-many
  // `issueMemberships` relation Prisma can't `orderBy`; resolve it in memory. The stored sort key
  // still supplies the tiebreaker, so no catalog-number re-parsing is needed.
  if (sortBy === "issueName") {
    const rows = await collectionDb(collectionId).stamp.findMany({
      where,
      select: {
        id: true,
        name: true,
        primaryCatalogSortKey: true,
        issueMemberships: { select: { issue: { select: { name: true } } }, take: 1 },
      },
    });
    const s = dir === "desc" ? -1 : 1;
    const issueNameOf = (r: (typeof rows)[number]) => r.issueMemberships[0]?.issue.name ?? "";
    rows.sort((a, b) => {
      const primary = s * issueNameOf(a).localeCompare(issueNameOf(b));
      if (primary !== 0) return primary;
      // Tiebreaker: primary catalog number ascending, nulls last.
      const byCatalog = compareCatalogSortKeys(a.primaryCatalogSortKey, b.primaryCatalogSortKey);
      if (byCatalog !== 0) return byCatalog;
      const n = (a.name ?? "").localeCompare(b.name ?? "");
      if (n !== 0) return n;
      return a.id.localeCompare(b.id);
    });
    const pageRows = rows.slice(offset, offset + pageSize + 1);
    const hasMore = pageRows.length > pageSize;
    const finalIds = (hasMore ? pageRows.slice(0, pageSize) : pageRows).map((r) => r.id);
    const stamps = await collectionDb(collectionId).stamp.findMany({
      where: { id: { in: finalIds } },
      select: STAMP_LIST_SELECT,
    });
    const idOrder = new Map(finalIds.map((id, i) => [id, i]));
    stamps.sort((a, b) => (idOrder.get(a.id) ?? 0) - (idOrder.get(b.id) ?? 0));
    const items = await buildStampListItems(
      stamps,
      collectionId,
      primaryCatalogByArea,
      baseCurrency,
      displayConditionId,
      displayFormatId,
      opts.includeSpecialised ?? false
    );
    return { items, nextCursor: hasMore ? String(offset + pageSize) : null };
  }

  const orderBy =
    sortBy === "name"
      ? [{ name: dir }, tieBreak, { id: "asc" as const }]
      : sortBy === "catalogNumber"
        ? [
            { primaryCatalogSortKey: { sort: dir, nulls: "last" } } as const,
            { name: "asc" as const },
            { id: "asc" as const },
          ]
        : [
            { issuedYear: dir },
            { issuedMonth: dir },
            { issuedDay: dir },
            tieBreak,
            { id: "asc" as const },
          ];

  const stamps = await collectionDb(collectionId).stamp.findMany({
    where,
    orderBy,
    select: STAMP_LIST_SELECT,
    take: pageSize + 1,
    skip: offset,
  });
  const hasMore = stamps.length > pageSize;
  const items = await buildStampListItems(
    hasMore ? stamps.slice(0, pageSize) : stamps,
    collectionId,
    primaryCatalogByArea,
    baseCurrency,
    displayConditionId,
    displayFormatId,
    opts.includeSpecialised ?? false
  );
  const nextCursor = hasMore ? String(offset + pageSize) : null;
  return { items, nextCursor };
}

/** How many stamps the Stamps list's filters match — the agent API's `list_stamps` total (#2445),
 *  through the list's own `where`, so the count and the rows under it cannot disagree. */
export async function countStamps(
  ownerId: string,
  collectionId: string,
  opts: StampListFilterOpts
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  return collectionDb(collectionId).stamp.count({ where: buildStampListWhere(collectionId, await withGoalStamps(collectionId, opts)) });
}

/**
 * One stamp enriched exactly as the flat Stamps list enriches a row — same headline price, same
 * copy counts, same photos. The stamp detail screen (#518) reads through this rather than through
 * {@link getStamp} so the page and the row it was opened from cannot describe one stamp
 * differently. The `getItemListItem` precedent (#241).
 */
export async function getStampListItem(
  ownerId: string,
  collectionId: string,
  stampId: string,
  opts?: {
    displayConditionId?: string | null;
    displayFormatId?: string | null;
    /** List the memberships' specialised checklists too (#1617). Off by default. */
    includeSpecialised?: boolean;
  }
): Promise<StampListItem> {
  await assertStampOwner(ownerId, collectionId, stampId);
  const [{ primaryCatalogByArea, baseCurrency, displayConditionId }, stamp] = await Promise.all([
    getHeadlineBasis(collectionId, opts?.displayConditionId),
    collectionDb(collectionId).stamp.findUniqueOrThrow({ where: { id: stampId }, select: STAMP_LIST_SELECT }),
  ]);
  const [item] = await buildStampListItems(
    [stamp],
    collectionId,
    primaryCatalogByArea,
    baseCurrency,
    displayConditionId,
    opts?.displayFormatId ?? null,
    opts?.includeSpecialised ?? false
  );
  return item;
}

/** Where in the tree this stamp sits among the variants beside it (#630) — `1` of `5`, one-based,
 *  read in the very order the card lists a parent's children in. */
export interface StampSiblingPosition {
  index: number;
  total: number;
}

/** A stamp's place in the variant tree (#54): the base it hangs under, and the variants under it. */
export interface StampRelatives {
  parent: StampListItem | null;
  children: StampListItem[];
  /** This stamp's place among its siblings, or null when it hangs under no base stamp. */
  position: StampSiblingPosition | null;
  /**
   * The issue the Variants card writes against (#630): the stamp's **first** issue membership,
   * null when it belongs to none. Sibling order and issue membership are both per-issue facts
   * (`IssueMember.sortOrder`, #549), so a card that manages a tree has to settle on one issue —
   * the same first-membership rule the stamp edit dialog already edits checklists by. The card
   * *names* it rather than assuming it, so a stamp on two issues says which one is being changed.
   */
  treeIssueId: string | null;
  /**
   * Whether {@link children} are one **complete** sibling group of {@link treeIssueId} — the only
   * shape `reorderIssueMembers` accepts (#549). False when a variant belongs to some other issue
   * (or to none), where a drag here would send the server a partial group.
   */
  childrenOrderable: boolean;
}

/**
 * The parent and the direct children of a stamp, each enriched as a list row so the variant card
 * on the stamp detail screen (#518) reads like the issue tree it mirrors. One level in each
 * direction: the card manages *this* stamp's own level, and a whole subtree drawn on a detail page
 * is the issue screen's job (#519).
 *
 * Order is the tree's own, not the catalogue's: `IssueMember.sortOrder` within {@link
 * StampRelatives.treeIssueId} where the stamp is a member, then the denormalized catalog sort key
 * (ADR-0014) — the variant price grid's rule exactly (#618), so the two surfaces list one tree the
 * same way round and a drag here shows up there.
 */
export async function getStampRelatives(
  ownerId: string,
  collectionId: string,
  stampId: string,
  opts?: {
    displayConditionId?: string | null;
    displayFormatId?: string | null;
    includeSpecialised?: boolean;
  }
): Promise<StampRelatives> {
  await assertStampOwner(ownerId, collectionId, stampId);
  const self = await collectionDb(collectionId).stamp.findUniqueOrThrow({
    where: { id: stampId },
    select: {
      parentId: true,
      // The first membership, on `toStampListItem`'s own rule — earliest issue, id to settle a
      // tie — so the issue this card writes against is the one the header's Issues card leads with.
      issueMemberships: {
        select: { issueId: true, issue: { select: { year: true } } },
      },
    },
  });
  const treeIssueId =
    [...self.issueMemberships].sort(
      (a, b) =>
        (a.issue.year ?? Infinity) - (b.issue.year ?? Infinity) ||
        a.issueId.localeCompare(b.issueId)
    )[0]?.issueId ?? null;

  const [{ primaryCatalogByArea, baseCurrency, displayConditionId }, rows, memberOrder] =
    await Promise.all([
      getHeadlineBasis(collectionId, opts?.displayConditionId),
      collectionDb(collectionId).stamp.findMany({
        where: {
          collectionId,
          OR: [
            { parentId: stampId },
            ...(self.parentId ? [{ id: self.parentId }, { parentId: self.parentId }] : []),
          ],
        },
        orderBy: [{ primaryCatalogSortKey: { sort: "asc", nulls: "last" } }, { name: "asc" }],
        select: STAMP_LIST_SELECT,
      }),
      // Only the tree issue's positions are read: they are the order this card draws and the order
      // a drag from it writes back.
      treeIssueId
        ? collectionDb(collectionId).issueMember.findMany({
            where: { issueId: treeIssueId },
            select: { stampId: true, sortOrder: true },
          })
        : Promise.resolve([]),
    ]);

  const items = await buildStampListItems(
    rows,
    collectionId,
    primaryCatalogByArea,
    baseCurrency,
    displayConditionId,
    opts?.displayFormatId ?? null,
    opts?.includeSpecialised ?? false
  );
  const sortOrderByStamp = new Map(memberOrder.map((m) => [m.stampId, m.sortOrder]));
  /** The catalogue order the query returned, used as the tiebreak — and as the whole answer for a
   *  group the tree issue does not order. A stable sort keeps it under equal keys. */
  const catalogRank = new Map(items.map((i, rank) => [i.id, rank]));
  const inTreeOrder = (group: StampListItem[]): StampListItem[] =>
    [...group].sort((a, b) => {
      const sa = sortOrderByStamp.get(a.id);
      const sb = sortOrderByStamp.get(b.id);
      if (sa !== undefined && sb !== undefined && sa !== sb) return sa - sb;
      // A member always precedes a non-member: the manual order is the one the collector set.
      if ((sa === undefined) !== (sb === undefined)) return sa === undefined ? 1 : -1;
      return (catalogRank.get(a.id) ?? 0) - (catalogRank.get(b.id) ?? 0);
    });

  const children = inTreeOrder(items.filter((i) => i.parentId === stampId));
  const siblings = self.parentId
    ? inTreeOrder(items.filter((i) => i.parentId === self.parentId))
    : [];
  const selfIndex = siblings.findIndex((i) => i.id === stampId);

  return {
    parent: items.find((i) => i.id === self.parentId) ?? null,
    children,
    // The stamp is one of its parent's children, so it is in `siblings` by construction; the
    // guard is for a tree that changed under the read, not for an ordinary miss.
    position:
      self.parentId && selfIndex >= 0
        ? { index: selfIndex + 1, total: siblings.length }
        : null,
    treeIssueId,
    childrenOrderable:
      !!treeIssueId && children.length > 1 && children.every((c) => sortOrderByStamp.has(c.id)),
  };
}

/** Resolve the catalogs the quick-price editor can write to for a stamp: every catalog **effective**
 * on the stamp's primary area (#675 — its own books, or the nearest ancestor's where it attaches
 * none), unioned with the area's effective primary catalog, keeping only
 * catalogs that have at least one edition (a price needs an edition to land on). Latest edition
 * per catalog, primary first, then by vendor/catalog name. Throws if the stamp isn't linked to
 * an area. Returns the internal target shape (with `editionId` for price matching); the public
 * `QuickCatalogTarget` drops `editionId` and adds the recorded `amount`. */
async function resolveAreaCatalogTargets(
  collectionId: string,
  stampId: string
): Promise<
  Array<{
    catalogNameId: string;
    catalogLabel: string;
    vendorAbbreviation: string;
    editionId: string;
    editionYear: number;
    currency: string;
    isPrimary: boolean;
  }>
> {
  const stamp = await collectionDb(collectionId).stamp.findUnique({
    where: { id: stampId },
    select: { stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } } },
  });
  const link = stamp?.stampAreaLinks.find((l) => l.isPrimary) ?? stamp?.stampAreaLinks[0];
  const areaId = link?.collectionAreaId ?? null;
  if (!areaId) {
    throw new Error("This stamp isn't linked to an area, so it has no catalog.");
  }
  const [primaryByArea, booksByArea] = await Promise.all([
    buildEffectivePrimaryCatalogMap(collectionId),
    buildEffectiveAreaCatalogMap(collectionId),
  ]);
  const primaryCatalogNameId = primaryByArea.get(areaId) ?? null;
  const candidateIds = new Set<string>(booksByArea.get(areaId) ?? []);
  if (primaryCatalogNameId) candidateIds.add(primaryCatalogNameId);
  if (candidateIds.size === 0) return [];

  const catalogs = await collectionDb(collectionId).catalogName.findMany({
    where: { id: { in: [...candidateIds] } },
    select: {
      id: true,
      name: true,
      currency: true,
      vendor: { select: { abbreviation: true } },
      catalogEditions: { select: { id: true, year: true }, orderBy: { year: "desc" }, take: 1 },
    },
  });

  return catalogs
    .flatMap((c) => {
      const edition = c.catalogEditions[0];
      if (!edition) return [];
      return [
        {
          catalogNameId: c.id,
          catalogLabel: c.name,
          vendorAbbreviation: c.vendor.abbreviation,
          editionId: edition.id,
          editionYear: edition.year,
          currency: c.currency,
          isPrimary: c.id === primaryCatalogNameId,
        },
      ];
    })
    .sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      return (
        a.vendorAbbreviation.localeCompare(b.vendorAbbreviation) ||
        a.catalogLabel.localeCompare(b.catalogLabel)
      );
    });
}

export async function getQuickCatalogPriceContext(
  ownerId: string,
  collectionId: string,
  stampId: string,
  conditionId: string,
  certificateStatusId: string | null,
  /**
   * The format the caller is *showing* (#343) — a list's format switcher, or a copy's own format.
   * It never moves the row being read: the quick editor prices the **single**, and this only
   * decides what the dialog can say the typed figure works out at for the copy on screen. Null when
   * the caller is showing singles, which is most of them.
   */
  displayFormatId: string | null = null
): Promise<QuickCatalogPriceContext> {
  await assertStampOwner(ownerId, collectionId, stampId);
  const certId = certificateStatusId ?? null;
  const [targets, latestYearByName] = await Promise.all([
    resolveAreaCatalogTargets(collectionId, stampId),
    getLatestEditionYearByName(collectionId),
  ]);

  const prices = await collectionDb(collectionId).stampCatalogPrice.findMany({
    where: { stampId },
    select: {
      catalogEditionId: true,
      conditionId: true,
      certificateStatusId: true,
      formatId: true,
      price: true,
      mark: true,
      currency: true,
      condition: { select: { abbreviation: true } },
      certificateStatus: { select: { name: true } },
      format: { select: { abbreviation: true } },
      catalogEdition: {
        select: { year: true, catalogNameId: true, catalogName: { select: { name: true } } },
      },
    },
    orderBy: { catalogEdition: { year: "desc" } },
  });

  // The row every input reads from and writes to: the **single**, always. Not the format the caller
  // happens to be showing — a catalogue quotes singles, and a multiple's value is that figure times
  // the format's factor, so writing the shown format's row here would file a single's quotation as
  // the multiple's own price and stop the factor from ever applying. A price that genuinely deviates
  // from the derivation is an explicit row, entered on the stamp's Prices tab, which is the only
  // place with the grid to see what it is deviating from.
  const amountFor = (editionId: string, formatId: string | null) => {
    const existing = prices.find(
      (p) =>
        p.catalogEditionId === editionId &&
        p.conditionId === conditionId &&
        p.certificateStatusId === certId &&
        p.formatId === formatId
    );
    return existing ? priceCellInput(existing) : null;
  };
  const targetEditionIds = new Set(targets.map((t) => t.editionId));
  // `prices` is newest edition first, so the first match is the latest earlier edition.
  const previousEditionFor = (catalogNameId: string, editionId: string, editionYear: number) => {
    const p = prices.find(
      (r) =>
        r.catalogEdition.catalogNameId === catalogNameId &&
        r.catalogEditionId !== editionId &&
        r.catalogEdition.year < editionYear &&
        r.conditionId === conditionId &&
        r.certificateStatusId === certId &&
        r.formatId === null
    );
    return p
      ? {
          editionYear: p.catalogEdition.year,
          price: priceCellInput(p),
          mark: catalogPriceMarkOf(p.mark),
          currency: p.currency,
        }
      : null;
  };

  const areaName = await resolvePrimaryAreaName(collectionId, stampId);
  const variantFlags = await collectionDb(collectionId).stamp.findUnique({
    where: { id: stampId },
    select: { variants: { select: VARIANT_FLAG_SELECT } },
  });

  return {
    isUmbrella: variantFlags ? isUnknownVariantStamp(variantFlags) : false,
    catalogs: targets.map((t) => ({
      catalogNameId: t.catalogNameId,
      catalogLabel: t.catalogLabel,
      vendorAbbreviation: t.vendorAbbreviation,
      editionYear: t.editionYear,
      currency: t.currency,
      amount: amountFor(t.editionId, null),
      isPrimary: t.isPrimary,
      formatAmount: displayFormatId ? amountFor(t.editionId, displayFormatId) : null,
      previousEdition: previousEditionFor(t.catalogNameId, t.editionId, t.editionYear),
    })),
    areaName,
    otherPrices: prices.map((p) => ({
      catalogNameId: p.catalogEdition.catalogNameId,
      catalogLabel: p.catalogEdition.catalogName.name,
      editionYear: p.catalogEdition.year,
      conditionAbbreviation: p.condition.abbreviation,
      certificateStatusName: p.certificateStatus?.name ?? null,
      formatAbbreviation: p.format?.abbreviation ?? null,
      price: priceCellInput(p),
      mark: catalogPriceMarkOf(p.mark),
      currency: p.currency,
      // A recorded price is a "target" (the value an input prefills from) when it sits on one
      // of the editable editions for this condition × certificate, at the single.
      isTarget:
        targetEditionIds.has(p.catalogEditionId) &&
        p.conditionId === conditionId &&
        p.certificateStatusId === certId &&
        p.formatId === null,
      sameAxes: p.conditionId === conditionId && p.certificateStatusId === certId && p.formatId === null,
      olderEdition:
        (latestYearByName.get(p.catalogEdition.catalogNameId) ?? p.catalogEdition.year) > p.catalogEdition.year,
    })),
    displayFormat: await resolveDisplayFormat(collectionId, stampId, conditionId, displayFormatId),
  };
}

/** The shown format's name and the multiplier that derives its value from the single's, for the
 * read-only line the quick editor draws (#343). Null for the single, and for a format id that is
 * not this collection's — the dialog then simply says nothing about formats. */
async function resolveDisplayFormat(
  collectionId: string,
  stampId: string,
  conditionId: string,
  displayFormatId: string | null
): Promise<QuickCatalogPriceContext["displayFormat"]> {
  if (!displayFormatId) return null;
  const format = await collectionDb(collectionId).stampFormat.findFirst({
    where: { id: displayFormatId, collectionId },
    select: { id: true, abbreviation: true },
  });
  if (!format) return null;
  const [stamp, lookup] = await Promise.all([
    collectionDb(collectionId).stamp.findUnique({
      where: { id: stampId },
      select: {
        stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
        issueMemberships: { select: { issueId: true }, take: 1 },
      },
    }),
    makeFormatFactorLookup(collectionId),
  ]);
  // The **primary** area link, the one `areaPathIds` resolves a factor against everywhere else.
  const link = stamp?.stampAreaLinks.find((l) => l.isPrimary) ?? stamp?.stampAreaLinks[0];
  return {
    formatId: format.id,
    abbreviation: format.abbreviation,
    factor: lookup(
      format.id,
      link?.collectionAreaId ?? null,
      stamp?.issueMemberships[0]?.issueId ?? null,
      conditionId
    ),
  };
}

/** Name of the stamp's primary (or first) area, for read-only orientation in the quick
 * catalog-price editor. Null when the stamp isn't linked to any area. */
async function resolvePrimaryAreaName(collectionId: string, stampId: string): Promise<string | null> {
  const stamp = await collectionDb(collectionId).stamp.findUnique({
    where: { id: stampId },
    select: {
      stampAreaLinks: {
        select: { isPrimary: true, collectionArea: { select: { name: true } } },
      },
    },
  });
  const link =
    stamp?.stampAreaLinks.find((l) => l.isPrimary) ?? stamp?.stampAreaLinks[0];
  return link?.collectionArea.name ?? null;
}
