// The issue list and issue page read models (#3308, ADR-0092), split out of `issues.ts`: the list
// rows, their facets and counts, the members of an issue, and a checklist's price details. They join
// the catalogue with what sits above it — copy counts, collecting goals, format pricing, conditions
// and certificates — so they live in the composition layer; `issues.ts` keeps the issue's writes and
// the reads that need only the catalogue.

import "server-only";
import { numberFacetsOf, type NumberFacets } from "../catalog-number-ranges";
import { issueNumberPlaces, issueNumbersWhere, issuesSpanningInto } from "./issue-numbers";
import { goalFilterStampIds } from "../collecting-goal-filter";
import { issueInGoalScopeWhere, speakingGoalScopes } from "../collecting-goal-facet-where";
import { searchTextFilter } from "../search-fields";
import { nameSearchClauses } from "../search-fold";
import { catalogVendorWhere } from "../catalog-search-scope";
import { COUNTING_CHECKLIST_MEMBER } from "../issue-format-series";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import type { AreaFacet } from "../area-facets";
import { orderTagSummaries, TAG_SUMMARY_SELECT, type TagSummary } from "../tags";
import { tagFilterWhere } from "../tag-filter";
import { getStampConditions } from "../conditions";
import { getCertificateStatuses } from "../certificate-statuses";
import type { CatalogPriceMark } from "../catalog-price-mark";
import {
  childIsVariant,
  isUnknownVariantStamp,
  subtypeLabel,
  VARIANT_FLAG_SELECT,
  type SubtypeLabel,
} from "../variant-classification";
import { sortPhotos, type PhotoRole, type PhotoSummary } from "../photos";
import { computeIssueRangeSuggestions } from "../catalog-number";
import { translationsByLanguage } from "../translations";
import {
  STAMP_ATTRIBUTE_DISPLAY_SELECT,
  stampAttributeLabels,
  type StampAttributeDisplayRow,
} from "../stamp-attributes";
import { type StampAttributeLabels } from "../stamp-attribute-kinds";
import { makeFormatFactorResolver } from "../format-pricing";
import {
  loadStampCopyCounts,
  NO_COPIES,
  type StampCopyCountMaps,
  type StampCopyCounts,
} from "../copy-counts";
import { asChecklistKind, shownChecklists, shownChecklistWhere } from "../checklist-kind";
import { ENTITY_NO_PREFIX, parseEntityNoSearch } from "../quick-jump";
import type { IssueSearchField } from "../issue-search-fields";
import {
  type MoneyDisplay,
  type RawCatalogPrice,
  pickHeadlineCatalogPrice,
  getLatestEditionYearByName,
  safeRateMap,
  applyConversion,
  baseValueOf,
  averageOf,
  getCollectionBaseCurrency,
  getHeadlineBasis,
} from "../pricing";
import { issueFormatStampWhere } from "../issue-format-filter";
import {
  HEADLINE_PRICE_SELECT,
  type IssueChecklistTotals,
  type IssueListFilterOpts,
  type IssueListItem,
  type PaginatedIssuesResult,
  type UmbrellaVariantPrices,
  type YearFacet,
  computeChecklistPriceTotal,
  loadVariantPricesForUmbrellas,
  resolveIssueArea,
} from "../issues";
import { NotFoundError } from "../platform/not-found";

/** Prisma select for a photo summary carried on a stamp node/issue row (#137). */
const PHOTO_SUMMARY_SELECT = {
  id: true,
  role: true,
  title: true,
  sortOrder: true,
} as const;

/** Map raw photo rows to sorted `PhotoSummary`s (front→back→main→extras by sortOrder). */
function toPhotoSummaries(
  rows: { id: string; role: string | null; title: string | null; sortOrder: number }[]
): PhotoSummary[] {
  return rows
    .map((p) => ({
      id: p.id,
      role: (p.role === "main" || p.role === "front" || p.role === "back"
        ? p.role
        : null) as PhotoRole,
      title: p.title,
      sortOrder: p.sortOrder,
    }))
    .sort(sortPhotos);
}

export interface StampNodeData {
  stampId: string;
  /** The stamp's short number (#1574) — drawn before its catalogue numbers, taken by `st` in the
   *  quick-jump box. */
  stampNo: number;
  parentId: string | null;
  name: string | null;
  issuedDay: number | null;
  issuedMonth: number | null;
  issuedYear: number | null;
  /** Checklists of *this issue* the stamp is on (#531) — empty means an optional extra, which is
   *  what `requiredForCompleteness = false` used to say. A stamp on a checklist of some other
   *  issue is not reported here: the tree belongs to one issue and answers for that one. */
  checklistIds: string[];
  catalogNumbers: { catalogVendorId: string; number: string }[];
  /** Colnect Marketplace item-ID (#247), or null when unset. */
  colnectId: string | null;
  /** The stamp's issue format (#2439), drawn as its chip (#2441); null is an ordinary stamp. */
  issueFormatId: string | null;
  mainCatalogPrice: MoneyDisplay | null;
  /** True when the displayed main price is on a non-latest edition of its catalog name. */
  mainCatalogPriceStale: boolean;
  /** True when the displayed main price was rolled up from the lowest variant child because
   *  this stamp is an unknown-variant umbrella with no own price (#238) — an estimate. */
  mainCatalogPriceUncertain: boolean;
  /** True when the displayed main price was **derived** from the single's by a format multiplier
   *  rather than recorded for the displayed format (#343) — also an estimate. */
  mainCatalogPriceDerived: boolean;
  /** Set instead of a price when the catalogue gives none on purpose (#1615) — the stamp's own cell,
   *  or every variant of an umbrella (then {@link mainCatalogPriceUncertain} is true too). */
  mainCatalogPriceMark: CatalogPriceMark | null;
  /** Effective actsAsVariant (ADR-0010 §3): override ?? subtype flag; false if none.
   *  A base stamp is an unknown-variant umbrella iff a child has this true. */
  actsAsVariant: boolean;
  /** True when the stamp is an unknown-variant umbrella (`isUnknownVariantStamp`): it has variants
   *  of its own, at any depth — read off every variant child, not only the ones on this issue. A copy
   *  of it is an unknown-variant copy (#130), which is what a series run warns about (#1247). */
  isUmbrella: boolean;
  /** The stamp's subtype for display (#340), or null for a base stamp. The collection default is
   *  reported as stored and dropped by the chip, not here. */
  subtype: SubtypeLabel | null;
  /** Catalog-level photos (#137), ordered main then extras — shown under the expanded row. */
  photos: PhotoSummary[];
  /** Copies held of this stamp (#348), counted for this stamp exactly — a variant child's copies
   *  belong to the child's own badge. Zero for every stamp when the caller loaded no counts. */
  copies: StampCopyCounts;
  /** Copies held under this stamp's variant-kind descendants (#528), at any depth — the second
   *  number beside {@link copies}, broken down by disposition the same way. Zero when the caller
   *  loaded no counts. */
  variantCopies: StampCopyCounts;
  /** Copies that might be this stamp — one of several candidates across variant trees (#1651) —
   *  counted apart from both figures above. */
  possibleCopies: number;
  /** The stamp's six catalogue attributes (#736/#737), dictionary references already resolved to
   *  their names — what tells `240a` from `240b` without opening either. */
  attributes: StampAttributeLabels;
  /** The collector's own labels on this stamp (#152), alphabetically. Nothing is inherited — the
   *  issue's own tags are not here, and neither are the parent stamp's. */
  tags: TagSummary[];
}

const MEMBER_SELECT = {
  stampId: true,
  // The collector's own position in the tree (#549). Selected as well as ordered by: the one query
  // reading this select applies it in SQL (`sortOrder` then `stampId`, so a group still sharing the
  // seeded value reads the same on every request), and the field rides along for the row itself.
  sortOrder: true,
  stamp: {
    select: {
      // Every checklist the stamp is on, anywhere in the collection (#531). The mapper narrows
      // them to the issue being rendered — a static select cannot name the issue it will be run
      // for, and a stamp sits on a handful of checklists at most.
      checklistEntries: { where: COUNTING_CHECKLIST_MEMBER, select: { checklistId: true } },
      stampNo: true,
      parentId: true,
      name: true,
      issuedDay: true,
      issuedMonth: true,
      issuedYear: true,
      colnectId: true,
      issueFormatId: true,
      catalogNumbers: { select: { catalogVendorId: true, number: true } },
      catalogPrices: { select: HEADLINE_PRICE_SELECT },
      photos: { select: PHOTO_SUMMARY_SELECT },
      // Own flags → this member's `actsAsVariant`; children flags → whether it is an
      // unknown-variant umbrella whose price rolls up from its variants (#238).
      ...VARIANT_FLAG_SELECT,
      variants: { select: VARIANT_FLAG_SELECT },
      // The stamp's own tags (#152) — the issue's are the issue's, and nothing is inherited.
      tags: TAG_SUMMARY_SELECT,
      ...STAMP_ATTRIBUTE_DISPLAY_SELECT,
    },
  },
} as const;

function toStampNode(
  m: {
    stampId: string;
    stamp: {
      checklistEntries: { checklistId: string }[];
      stampNo: number;
      parentId: string | null;
      name: string | null;
      issuedDay: number | null;
      issuedMonth: number | null;
      issuedYear: number | null;
      colnectId: string | null;
      issueFormatId: string | null;
      catalogNumbers: { catalogVendorId: string; number: string }[];
      catalogPrices: RawCatalogPrice[];
      photos: { id: string; role: string | null; title: string | null; sortOrder: number }[];
      actsAsVariantOverride: boolean | null;
      subtype: { actsAsVariant: boolean; name: string; isDefault: boolean } | null;
      variants: {
        actsAsVariantOverride: boolean | null;
        subtype: { actsAsVariant: boolean } | null;
      }[];
      tags: { tag: { id: string; name: string; color: string | null } }[];
    } & StampAttributeDisplayRow;
  },
  pricing?: {
    primaryNameId: string | null;
    baseCurrency: string;
    latestYearByName: Map<string, number>;
    displayConditionId: string | null;
    /** Format the list is showing (#343); null is the single. */
    displayFormatId?: string | null;
    /** Multiplier applying to that format for this issue — one lookup per issue, because every
     *  member shares the issue's area and the issue itself. */
    formatFactor?: number | null;
    rates: Map<string, number | null>;
    /** Variant-kind descendant prices for umbrella members, keyed by stamp id (#238). */
    variantPricesByStamp: Map<string, UmbrellaVariantPrices>;
  },
  /** Copies held per stamp — its own (#348) and its variant descendants' (#528). Absent stamps
   *  read as none; an absent map means the caller loaded no counts at all. */
  copyCounts?: StampCopyCountMaps,
  /** The issue's own checklist ids (#531), used to narrow the stamp's memberships to this issue.
   *  Absent means the caller loaded no checklists, and every node reports none. */
  issueChecklistIds?: ReadonlySet<string>
): StampNodeData {
  const headline = pricing
    ? pickHeadlineCatalogPrice({
        ownPrices: m.stamp.catalogPrices,
        variantPrices: pricing.variantPricesByStamp.get(m.stampId),
        isUmbrella: isUnknownVariantStamp(m.stamp),
        primaryCatalogNameId: pricing.primaryNameId,
        displayConditionId: pricing.displayConditionId,
        displayFormatId: pricing.displayFormatId ?? null,
        formatFactor: pricing.formatFactor ?? null,
        baseCurrency: pricing.baseCurrency,
        rates: pricing.rates,
      })
    : { picked: null, mark: null, uncertain: false, derived: false };
  const main = headline.picked;
  const mainCatalogPriceStale =
    main && pricing
      ? (pricing.latestYearByName.get(main.catalogNameId) ?? main.editionYear) > main.editionYear
      : false;
  return {
    stampId: m.stampId,
    stampNo: m.stamp.stampNo,
    parentId: m.stamp.parentId,
    name: m.stamp.name,
    issuedDay: m.stamp.issuedDay,
    issuedMonth: m.stamp.issuedMonth,
    issuedYear: m.stamp.issuedYear,
    checklistIds: issueChecklistIds
      ? m.stamp.checklistEntries
          .map((e) => e.checklistId)
          .filter((id) => issueChecklistIds.has(id))
      : [],
    catalogNumbers: m.stamp.catalogNumbers,
    colnectId: m.stamp.colnectId,
    issueFormatId: m.stamp.issueFormatId,
    mainCatalogPrice:
      main && pricing
        ? {
            amount: main.amount.toFixed(2),
            currency: main.currency,
            convertedAmount: applyConversion(
              main.amount,
              main.currency,
              pricing.baseCurrency,
              pricing.rates
            ),
            baseCurrency: pricing.baseCurrency,
          }
        : null,
    mainCatalogPriceStale,
    mainCatalogPriceUncertain: headline.uncertain,
    mainCatalogPriceDerived: headline.derived,
    mainCatalogPriceMark: headline.mark,
    actsAsVariant: childIsVariant(m.stamp),
    isUmbrella: isUnknownVariantStamp(m.stamp),
    subtype: subtypeLabel(m.stamp),
    photos: toPhotoSummaries(m.stamp.photos),
    copies: copyCounts?.direct.get(m.stampId) ?? NO_COPIES,
    variantCopies: copyCounts?.variant.get(m.stampId) ?? NO_COPIES,
    possibleCopies: copyCounts?.possible.get(m.stampId) ?? 0,
    attributes: stampAttributeLabels(m.stamp),
    tags: orderTagSummaries(m.stamp.tags),
  };
}

/** An issue's checklists as both list selects load them — ordered in memory (see the select). */
interface ChecklistRow {
  id: string;
  name: string;
  kind: string;
  sortOrder: number;
  createdAt: Date;
  stamps: { stampId: string }[];
}

/** Display order: the collector's `sortOrder`, then age. The first entry is what a single-checklist
 *  badge shows and what a new stamp joins by default, so ties must not reorder between reads. */
function orderChecklists(rows: ChecklistRow[]): ChecklistRow[] {
  return [...rows].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.createdAt.getTime() - b.createdAt.getTime()
  );
}

const ISSUE_LIST_SELECT = {
  id: true,
  collectionId: true,
  issueNo: true,
  collectionAreaId: true,
  name: true,
  year: true,
  isAutoCreated: true,
  createdAt: true,
  stillValidForPostage: true,
  catalogNumbers: { select: { catalogVendorId: true, firstNumber: true, lastNumber: true } },
  // Per-vendor prefix overrides (#377) — at most one row per vendor the issue overrides, and none
  // at all for the ordinary issue that follows its area's prefix.
  catalogPrefixes: { select: { catalogVendorId: true, areaPrefix: true, prefixJoined: true } },
  // Per-language names (#295), so the edit dialog can seed its translation fields from the row it
  // already has. At most one row per translation language — a handful, not a payload concern.
  translations: { select: { language: true, name: true } },
  members: {
    select: {
      stampId: true,
      stamp: {
        select: {
          // Member catalog numbers drive the declared-range coverage check.
          catalogNumbers: { select: { catalogVendorId: true, number: true } },
          catalogPrices: { select: HEADLINE_PRICE_SELECT },
          // Children's variant flags decide whether a checklist stamp is an unknown-variant
          // umbrella whose headline price rolls up from its lowest variant child (#238).
          variants: { select: VARIANT_FLAG_SELECT },
          // Only the main photo represents the stamp on the issue-level gallery (#137).
          photos: { where: { role: "main" }, select: PHOTO_SUMMARY_SELECT },
        },
      },
    },
  },
  // Which of those members each checklist claims (#531). Membership is ids only — the row's price
  // total and gallery read the member rows above, which are already loaded.
  // Ordered in the mapper rather than by the query: this select is `as const`, and a readonly
  // `orderBy` tuple is not assignable to Prisma's mutable input type. An issue carries a handful
  // of checklists, so sorting them in memory costs nothing.
  // Every kind is read and the specialised ones dropped in `buildIssueListItems` (#1617): this select
  // is a constant, and the switch is a request's.
  checklists: {
    select: {
      id: true,
      name: true,
      kind: true,
      sortOrder: true,
      createdAt: true,
      stamps: { where: COUNTING_CHECKLIST_MEMBER, select: { stampId: true } },
    },
  },
  // The collector's own labels on the issue itself (#152). The issue's tags are the issue's: they
  // say nothing about its stamps, which carry their own.
  tags: TAG_SUMMARY_SELECT,
} as const;

function toIssueListItem(
  issue: {
    id: string;
    collectionId: string;
    issueNo: number;
    collectionAreaId: string;
    name: string | null;
    year: number | null;
    isAutoCreated: boolean;
    createdAt: Date;
    stillValidForPostage: boolean | null;
    translations: { language: string; name: string | null }[];
    catalogNumbers: { catalogVendorId: string; firstNumber: string; lastNumber: string | null }[];
    catalogPrefixes: { catalogVendorId: string; areaPrefix: string; prefixJoined: boolean }[];
    members: {
      stampId: string;
      stamp: {
        catalogNumbers: { catalogVendorId: string; number: string }[];
        catalogPrices: RawCatalogPrice[];
        variants: {
          actsAsVariantOverride: boolean | null;
          subtype: { actsAsVariant: boolean } | null;
        }[];
        photos: { id: string; role: string | null; title: string | null; sortOrder: number }[];
      };
    }[];
    checklists: ChecklistRow[];
    /** The checklists the declared range is read against — the standard ones, whatever the switch
     *  says (#1617). Absent means `checklists`. */
    rangeChecklists?: ChecklistRow[];
    tags: { tag: { id: string; name: string; color: string | null } }[];
  },
  primaryCatalogByArea: Map<string, string | null>,
  baseCurrency: string,
  latestYearByName: Map<string, number>,
  displayConditionId: string | null,
  vendorAbbrev: ReadonlyMap<string, string>,
  rates: Map<string, number | null>,
  variantPricesByStamp: Map<string, UmbrellaVariantPrices>,
  displayFormatId: string | null,
  factorFor: (areaId: string | null, issueId: string | null) => number | null
): IssueListItem {
  const memberByStamp = new Map(issue.members.map((m) => [m.stampId, m]));
  const primaryNameId = primaryCatalogByArea.get(issue.collectionAreaId) ?? null;
  // Every member of an issue shares the issue's area and the issue itself, so the multiplier is
  // one lookup for the whole row rather than one per member.
  const formatFactor = factorFor(issue.collectionAreaId, issue.id);

  // A checklist may name a stamp that is not an `IssueMember` of this issue — a cross-issue
  // checklist anchored here, or a member removed after the checklist was built. Only members can
  // be priced or photographed from this row's data, so unknown stamps are skipped rather than
  // faked; they still count towards the checklist's size, which is read from the checklist itself.
  const checklists: IssueChecklistTotals[] = orderChecklists(issue.checklists).map((c) => {
    const stamps = c.stamps
      .map((s) => memberByStamp.get(s.stampId))
      .filter((m): m is (typeof issue.members)[number] => m !== undefined);
    const priceTotal = computeChecklistPriceTotal(
      stamps,
      primaryNameId,
      baseCurrency,
      latestYearByName,
      displayConditionId,
      rates,
      variantPricesByStamp,
      displayFormatId,
      formatFactor
    );
    return {
      id: c.id,
      name: c.name,
      kind: asChecklistKind(c.kind),
      stampCount: c.stamps.length,
      priceTotal,
      priceStale: priceTotal?.usesOlderEdition ?? false,
    };
  });

  // The union across checklists: what any goal of this issue asks for, each stamp once.
  const requiredStampIds = new Set(
    issue.checklists.flatMap((c) => c.stamps.map((s) => s.stampId))
  );
  const requiredMembers = issue.members.filter((m) => requiredStampIds.has(m.stampId));

  // The issue's own catalogue value (#2659): the same union, each stamp once, priced by the rule
  // each checklist's total is priced by. With one checklist it is that checklist's total.
  const priceTotal =
    issue.checklists.length === 0
      ? null
      : computeChecklistPriceTotal(
          requiredMembers,
          primaryNameId,
          baseCurrency,
          latestYearByName,
          displayConditionId,
          rates,
          variantPricesByStamp,
          displayFormatId,
          formatFactor
        );

  // One representative main photo per checklist stamp (already filtered to role="main").
  const photos = toPhotoSummaries(requiredMembers.flatMap((m) => m.stamp.photos));

  // Declared-range coverage: only stamps on a checklist define the range — optional extras
  // (blocks, varieties) never widen it. Read against the union, because an issue publishes one
  // range of catalog numbers however many goals are collected inside it — the union of the
  // **standard** checklists (#1617): the declared range is stored, and the grid recomputes it from
  // those, so a suggestion read from anything else would be undone by the next edit.
  const rangeStampIds = new Set(
    (issue.rangeChecklists ?? issue.checklists).flatMap((c) => c.stamps.map((s) => s.stampId))
  );
  const rangeSuggestions = computeIssueRangeSuggestions(
    issue.catalogNumbers,
    issue.members
      .filter((m) => rangeStampIds.has(m.stampId))
      .flatMap((m) => m.stamp.catalogNumbers),
    vendorAbbrev
  );

  return {
    id: issue.id,
    collectionId: issue.collectionId,
    issueNo: issue.issueNo,
    collectionAreaId: issue.collectionAreaId,
    name: issue.name,
    nameByLanguage: translationsByLanguage(issue.translations, (t) => t.name),
    year: issue.year,
    isAutoCreated: issue.isAutoCreated,
    createdAt: issue.createdAt.toISOString(),
    catalogNumbers: issue.catalogNumbers,
    catalogPrefixes: issue.catalogPrefixes,
    memberCount: issue.members.length,
    requiredCount: requiredStampIds.size,
    priceTotal,
    priceStale: priceTotal?.usesOlderEdition ?? false,
    checklists,
    rangeSuggestions,
    photos,
    tags: orderTagSummaries(issue.tags),
    stillValidForPostage: issue.stillValidForPostage,
  };
}

/** Map issues to list items and attach base-currency conversions in one batched rate fetch. */
async function buildIssueListItems(
  rows: Parameters<typeof toIssueListItem>[0][],
  collectionId: string,
  primaryCatalogByArea: Map<string, string | null>,
  baseCurrency: string,
  displayConditionId: string | null,
  displayFormatId: string | null,
  /** Whether the rows list, count and value their specialised checklists too (#1617). Without them
   *  a row reads as if they did not exist: its badge, its totals, its gallery and its range
   *  suggestions are all the standard checklists'. */
  includeSpecialised: boolean
): Promise<IssueListItem[]> {
  const issues = rows.map((i) => ({
    ...i,
    checklists: shownChecklists(i.checklists, includeSpecialised),
    rangeChecklists: i.checklists.filter((c) => c.kind === "standard"),
  }));
  const [latestYearByName, vendors, factorFor] = await Promise.all([
    getLatestEditionYearByName(collectionId),
    collectionDb(collectionId).catalogVendor.findMany({
      where: { collectionId },
      select: { id: true, abbreviation: true },
    }),
    makeFormatFactorResolver(collectionId, displayFormatId, displayConditionId),
  ]);
  const vendorAbbrev = new Map(vendors.map((v) => [v.id, v.abbreviation]));

  // Roll umbrella checklist stamps up from their variant children (#238): gather those
  // stamps across the page, load their variant prices, and build one rate map spanning
  // every currency in play (members' own prices and the variant candidates) so the
  // lowest-by-base comparison and the base-currency conversion both have their rates.
  // Read against the union of the row's checklists — a stamp priced for one checklist is priced
  // for every other one that also claims it.
  const onAnyChecklist = (i: Parameters<typeof toIssueListItem>[0]) => {
    const ids = new Set(i.checklists.flatMap((c) => c.stamps.map((s) => s.stampId)));
    return i.members.filter((m) => ids.has(m.stampId));
  };
  const umbrellaStampIds = issues.flatMap((i) =>
    onAnyChecklist(i)
      .filter((m) => isUnknownVariantStamp(m.stamp))
      .map((m) => m.stampId)
  );
  const { variantPricesByStamp, currencies: variantCurrencies } =
    await loadVariantPricesForUmbrellas(collectionId, umbrellaStampIds);
  const currencies = [
    ...issues.flatMap((i) =>
      onAnyChecklist(i).flatMap((m) => m.stamp.catalogPrices.map((p) => p.currency))
    ),
    ...variantCurrencies,
  ];
  const rates = await safeRateMap(collectionId, baseCurrency, currencies);

  return issues.map((i) =>
    toIssueListItem(
      i,
      primaryCatalogByArea,
      baseCurrency,
      latestYearByName,
      displayConditionId,
      vendorAbbrev,
      rates,
      variantPricesByStamp,
      displayFormatId,
      factorFor
    )
  );
}

/** The filters with what a `where` cannot ask resolved to ids: the Goal filter (#3128) to the stamps it
 *  keeps, a stretch of numbers (#3822) to the issues running into it. Untouched without either. */
async function withResolvedIds<
  T extends Pick<IssueListFilterOpts, "goal" | "goalStampIds" | "numbers" | "numberSpanIssueIds">,
>(collectionId: string, opts: T): Promise<T> {
  if (!opts.goal && !opts.numbers) return opts;
  const [goalStampIds, numberSpanIssueIds] = await Promise.all([
    opts.goal ? goalFilterStampIds(collectionId, opts.goal) : opts.goalStampIds,
    opts.numbers ? issuesSpanningInto(collectionId, opts.numbers) : undefined,
  ]);
  return { ...opts, goalStampIds, numberSpanIssueIds };
}

/** Build the Prisma `where` for the issue list from the active filters.
 *  Reused by the paginated list and the year-facet aggregation; the latter
 *  omits `opts.year` so the year counts stay stable while a year is selected. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildIssueListWhere(collectionId: string, opts: IssueListFilterOpts): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const conditions: any[] = [];

  if (opts.areaIds && opts.areaIds.length > 0) {
    conditions.push({ collectionAreaId: { in: opts.areaIds } });
  }

  // The Goal filter (#3128): an issue is kept for a position among its own stamps, or one a
  // checklist of its own names — a variant on a specialised checklist is not always a member.
  if (opts.goalStampIds) {
    const stampId = { in: opts.goalStampIds };
    conditions.push({
      OR: [
        { members: { some: { stampId } } },
        { checklists: { some: { stamps: { some: { stampId } } } } },
      ],
    });
  }

  // `#12` is the issue's own number and nothing else (#2239), whatever fields are ticked — the way
  // the number reads on its row, and what the quick-jump box puts here to land on one issue. A bare
  // `12` stays ambiguous below.
  const onlyIssueNo =
    opts.search?.trim().startsWith(ENTITY_NO_PREFIX) ? parseEntityNoSearch(opts.search) : null;
  if (onlyIssueNo !== null) {
    conditions.push({ issueNo: onlyIssueNo });
  } else if (opts.search) {
    const s = opts.search;
    // The fields the collector ticked beside the Issues list's box (#2239); absent is every one.
    const ticked = opts.searchFields ? new Set(opts.searchFields) : null;
    const on = (field: IssueSearchField) => !ticked || ticked.has(field);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const or: any[] = [];
    // Contained in a field, or — typed in double quotes (#2545) — equal to it.
    const text = searchTextFilter(s, opts.searchExact);
    // A name is also matched folded (#3274) — case, diacritics and punctuation aside, in the row's
    // own name or any of its translations — beside the plain match, never instead of it.
    if (on("issueName")) or.push(...nameSearchClauses(text, s, opts.searchExact));
    if (on("stampName")) {
      or.push({ members: { some: { stamp: { OR: nameSearchClauses(text, s, opts.searchExact) } } } });
    }
    if (on("catalogNumber")) {
      // In the ticked catalogues only (#2529); a prefix typed with the number is read below.
      const scoped = catalogVendorWhere(null, opts.catalogScope);
      or.push(
        { catalogNumbers: { some: { ...scoped, firstNumber: text } } },
        { catalogNumbers: { some: { ...scoped, lastNumber: text } } },
        { members: { some: { stamp: { catalogNumbers: { some: { ...scoped, number: text } } } } } }
      );
      // Prefixed catalog numbers in the quick search (#289): the raw text of "Mi PL 200"
      // never appears in a stored number, so the caller also hands us the number parsed out
      // of it (`parseCatalogSearch`, #146) plus the vendor when its abbreviation led the
      // input. Matching stays `contains`, like the rest of the quick search — that is what
      // lets "Fi BL31" reach a stored "BL31" through its digit run — and, in quotes (#2545), equality.
      if (opts.searchCatalogNumber) {
        const n = searchTextFilter(opts.searchCatalogNumber, opts.searchExact);
        const vendorClause = catalogVendorWhere(opts.searchCatalogVendorId, opts.catalogScope);
        or.push(
          { catalogNumbers: { some: { ...vendorClause, firstNumber: n } } },
          { catalogNumbers: { some: { ...vendorClause, lastNumber: n } } },
          { members: { some: { stamp: { catalogNumbers: { some: { ...vendorClause, number: n } } } } } }
        );
      }
    }

    // The issue's own short number (#432), on exactly the copy search's rule (#268): matched *in
    // addition to* the text, never instead of it, because `200` is also a perfectly good catalog
    // number.
    if (on("issueNumber")) {
      const issueNo = parseEntityNoSearch(s);
      if (issueNo !== null) or.push({ issueNo });
    }

    // Only *Issue number* ticked and text that is no number: nothing can match, said outright
    // rather than left to how an empty `OR` happens to read.
    conditions.push(or.length > 0 ? { OR: or } : { id: { in: [] } });
  }

  // Catalog filter (#146): a number is matched in the vendor its typed prefix named, else in the
  // ticked catalogues (#2529), else in every one. Matches the issue's own first/last range numbers
  // or any member stamp's number. A vendor without a number does not filter alone.
  if (opts.catalogNumber) {
    const vendorClause = catalogVendorWhere(opts.catalogVendorId, opts.catalogScope);
    conditions.push({
      OR: [
        { catalogNumbers: { some: { ...vendorClause, firstNumber: opts.catalogNumber } } },
        { catalogNumbers: { some: { ...vendorClause, lastNumber: opts.catalogNumber } } },
        { members: { some: { stamp: { catalogNumbers: { some: { ...vendorClause, number: opts.catalogNumber } } } } } },
      ],
    });
  }

  if (opts.numberedInVendorId) {
    const vendorId = opts.numberedInVendorId;
    conditions.push({
      OR: [
        { catalogNumbers: { some: { catalogVendorId: vendorId } } },
        { members: { some: { stamp: { catalogNumbers: { some: { catalogVendorId: vendorId } } } } } },
      ],
    });
  }

  if (opts.year !== undefined) {
    conditions.push({ year: opts.year === "none" ? null : opts.year });
  }

  if (opts.yearFrom !== undefined || opts.yearTo !== undefined) {
    conditions.push({
      year: {
        ...(opts.yearFrom !== undefined ? { gte: opts.yearFrom } : {}),
        ...(opts.yearTo !== undefined ? { lte: opts.yearTo } : {}),
      },
    });
  }

  if (opts.numbers) conditions.push(issueNumbersWhere(opts.numbers, opts.numberSpanIssueIds));

  // The collector's own labels (#1182). Goes in the `AND` list rather than at the top level: under
  // *all* it is itself an `AND`, and the search's own `OR` already sits here — two clauses on one
  // key would have the second spread silently replacing the first.
  const tags = tagFilterWhere(opts);
  if (tags) conditions.push(tags);

  // The issue format (#2440): an issue is kept when one of its stamps is in a ticked format — the
  // way the stamp-name and catalogue-number filters above reach an issue through its members.
  const issueFormats = issueFormatStampWhere(opts.issueFormatIds);
  if (issueFormats) conditions.push({ members: { some: { stamp: issueFormats } } });

  return {
    collectionId,
    ...(conditions.length === 1 ? conditions[0] : conditions.length > 1 ? { AND: conditions } : {}),
  };
}

/** Distinct years present in the issue list for the given filters (year filter
 *  itself is ignored), each with a count. Sorted ascending, null ("No year")
 *  last (#703). */
export async function listIssueYearFacets(
  ownerId: string,
  collectionId: string,
  opts: Omit<IssueListFilterOpts, "year" | "offset" | "pageSize" | "sortBy" | "sortDir" | "displayConditionId">
): Promise<YearFacet[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const where = buildIssueListWhere(collectionId, await withResolvedIds(collectionId, opts));
  const [groups, scopes] = await Promise.all([
    collectionDb(collectionId).issue.groupBy({
      by: ["year"],
      where,
      _count: { _all: true },
    }),
    speakingGoalScopes(collectionId, opts.goal?.goalId),
  ]);
  // The issues of each year inside a speaking goal's scope (#3169) — only while one speaks.
  const inGoals =
    scopes.length === 0
      ? null
      : new Map(
          (
            await collectionDb(collectionId).issue.groupBy({
              by: ["year"],
              where: { AND: [where, issueInGoalScopeWhere(scopes)] },
              _count: { _all: true },
            })
          ).map((g) => [g.year, g._count._all] as const)
        );
  return groups
    .map((g) => ({
      year: g.year,
      count: g._count._all,
      ...(inGoals ? { goalCount: inGoals.get(g.year) ?? 0 } : {}),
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

/** The number ranges of the Issues rail (#3822), over the same narrowing as
 *  {@link listIssueYearFacets}. An issue is counted in every range it reaches (`issue-numbers.ts`), so
 *  each count is what choosing that range lists, and a hundred is not the sum of its tens. */
export async function listIssueNumberFacets(
  ownerId: string,
  collectionId: string,
  opts: Omit<IssueListFilterOpts, "numbers" | "offset" | "pageSize" | "sortBy" | "sortDir" | "displayConditionId">
): Promise<NumberFacets> {
  await assertCollectionOwner(ownerId, collectionId);
  const where = buildIssueListWhere(collectionId, await withResolvedIds(collectionId, opts));
  const db = collectionDb(collectionId);
  const scopes = await speakingGoalScopes(collectionId, opts.goal?.goalId);
  const [issues, covered] = await Promise.all([
    db.issue.findMany({ where, select: { id: true, primaryCatalogSortKey: true } }),
    scopes.length === 0
      ? null
      : db.issue.findMany({ where: { AND: [where, issueInGoalScopeWhere(scopes)] }, select: { id: true } }),
  ]);
  const inGoals = covered && new Set(covered.map((i) => i.id));
  const places = await issueNumberPlaces(collectionId, issues);
  return numberFacetsOf(
    issues.map(({ id }) => ({
      places: places.get(id) ?? [null],
      ...(inGoals ? { goalCount: inGoals.has(id) ? 1 : 0 } : {}),
    }))
  );
}

/**
 * Rows per area for the area rail's counts (#843), each area's **own** issues — the roll-up onto
 * parents is the client's (`rollUpAreaCounts`), because what a parent shows depends on the
 * collector's subtree scope (#385) and the server does not hold that.
 *
 * `areaIds` is deliberately **not** in the options: a facet is counted against every filter except
 * its own dimension, so that clicking a row shows exactly the number the row promised. That is the
 * mirror of {@link listIssueYearFacets}, which drops `year` and keeps the areas — and it is what
 * makes the two rails agree: with no year selected they are two `groupBy`s over one `where`, so an
 * area's count *is* the sum of the years drawn under it.
 */
export async function listIssueAreaFacets(
  ownerId: string,
  collectionId: string,
  opts: Omit<
    IssueListFilterOpts,
    "areaIds" | "offset" | "pageSize" | "sortBy" | "sortDir" | "displayConditionId"
  >
): Promise<AreaFacet[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const where = buildIssueListWhere(collectionId, await withResolvedIds(collectionId, opts));
  const groups = await collectionDb(collectionId).issue.groupBy({
    by: ["collectionAreaId"],
    where,
    _count: { _all: true },
  });
  return groups.map((g) => ({ areaId: g.collectionAreaId, count: g._count._all }));
}

export async function listIssuesPaginated(
  ownerId: string,
  collectionId: string,
  opts: IssueListFilterOpts
): Promise<PaginatedIssuesResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const pageSize = opts.pageSize ?? 50;
  const offset = opts.offset ?? 0;
  const dir = opts.sortDir ?? "asc";
  const sortBy = opts.sortBy ?? "year";
  const { primaryCatalogByArea, baseCurrency, displayConditionId } = await getHeadlineBasis(
    collectionId,
    opts.displayConditionId
  );
  // Null is the single (ADR-0020); there is no "first format" to resolve to.
  const displayFormatId = opts.displayFormatId ?? null;

  const where = buildIssueListWhere(collectionId, await withResolvedIds(collectionId, opts));

  // The primary catalog number is the implicit secondary (tiebreaker) sort key everywhere (#181),
  // served by the denormalized `primaryCatalogSortKey` column (ADR-0012) so the sort stays an
  // indexed ORDER BY + LIMIT/OFFSET. Number-less rows sort last (NULLS LAST). `year` keeps its
  // prior default null ordering.
  const tieBreak = { primaryCatalogSortKey: { sort: "asc", nulls: "last" } } as const;
  const orderBy =
    sortBy === "name"
      ? [{ name: dir }, tieBreak, { id: "asc" as const }]
      : sortBy === "catalogNumber"
        ? [
            { primaryCatalogSortKey: { sort: dir, nulls: "last" } } as const,
            { name: "asc" as const },
            { id: "asc" as const },
          ]
        : [{ year: dir }, tieBreak, { name: "asc" as const }, { id: "asc" as const }];

  const issues = await collectionDb(collectionId).issue.findMany({
    where,
    orderBy,
    select: ISSUE_LIST_SELECT,
    take: pageSize + 1,
    skip: offset,
  });
  const hasMore = issues.length > pageSize;

  const items = await buildIssueListItems(
    hasMore ? issues.slice(0, pageSize) : issues,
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

/** How many issues {@link listIssuesPaginated} would list over every page, for the same filters —
 *  the agent API's `total` (#2167). One `where` for both, so the count and the rows cannot disagree. */
export async function countIssues(
  ownerId: string,
  collectionId: string,
  opts: Omit<IssueListFilterOpts, "offset" | "pageSize" | "sortBy" | "sortDir" | "displayConditionId" | "displayFormatId">
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  return collectionDb(collectionId).issue.count({ where: buildIssueListWhere(collectionId, await withResolvedIds(collectionId, opts)) });
}

/** The ids of every issue {@link listIssuesPaginated} would list over all its pages, for the same
 *  narrowing — the set a run over *the issues the list shows* covers (#2664). One `where` with the
 *  list, so the run and the rows on screen cannot disagree about which issues there are. */
export async function listIssueIds(
  ownerId: string,
  collectionId: string,
  opts: Omit<IssueListFilterOpts, "offset" | "pageSize" | "sortBy" | "sortDir" | "displayConditionId" | "displayFormatId">
): Promise<string[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).issue.findMany({
    where: buildIssueListWhere(collectionId, await withResolvedIds(collectionId, opts)),
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/**
 * One issue enriched exactly as the Issues list enriches a row — same required-stamps total, same
 * range suggestions, same representative gallery. The issue detail screen (#519) reads through
 * this rather than assembling its own header, so the page and the row it was opened from cannot
 * describe one issue differently. Returns null when the id is not this collection's.
 */
export async function getIssueListItem(
  ownerId: string,
  collectionId: string,
  issueId: string,
  opts?: {
    displayConditionId?: string | null;
    displayFormatId?: string | null;
    /** As the list's own option (#1617). Off by default. */
    includeSpecialised?: boolean;
  }
): Promise<IssueListItem | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const [{ primaryCatalogByArea, baseCurrency, displayConditionId }, issue] = await Promise.all([
    getHeadlineBasis(collectionId, opts?.displayConditionId),
    collectionDb(collectionId).issue.findFirst({ where: { id: issueId, collectionId }, select: ISSUE_LIST_SELECT }),
  ]);
  if (!issue) return null;
  const [item] = await buildIssueListItems(
    [issue],
    collectionId,
    primaryCatalogByArea,
    baseCurrency,
    displayConditionId,
    opts?.displayFormatId ?? null,
    opts?.includeSpecialised ?? false
  );
  return item;
}

export async function listIssueMembers(
  ownerId: string,
  collectionId: string,
  issueId: string,
  /** Condition whose price fills each member's headline price. Mirrors the issue list's
   *  price column (#95); when omitted, defaults to the collection's first condition so
   *  the expanded member rows track the list's condition switcher (#238). */
  requestedDisplayConditionId?: string | null,
  /** Format whose price fills each member's headline price, tracking the list's format switcher
   *  (#343). Null is the single. */
  displayFormatId: string | null = null,
  /** Whether a node names the issue's specialised checklists too (#1617). Without them a stamp on
   *  none but specialised ones reads as on no checklist, and the tree files it so. */
  includeSpecialised = false
): Promise<StampNodeData[]> {
  const { collectionAreaId } = await resolveIssueArea(collectionId, issueId);
  await assertCollectionOwner(ownerId, collectionId);
  const [members, issueChecklists] = await Promise.all([
    collectionDb(collectionId).issueMember.findMany({
      where: { issueId },
      select: MEMBER_SELECT,
      // The manual order (#549), the tiebreak matching `orderIssueMembers` so the two readers of
      // this select can never disagree about a group whose members share a seeded value.
      orderBy: [{ sortOrder: "asc" }, { stampId: "asc" }],
    }),
    collectionDb(collectionId).checklist.findMany({
      where: { collectionId, issueId, ...shownChecklistWhere(includeSpecialised) },
      select: { id: true },
    }),
  ]);
  const issueChecklistIds = new Set(issueChecklists.map((c) => c.id));

  const [{ primaryCatalogByArea, baseCurrency, displayConditionId }, latestYearByName] = await Promise.all([
    getHeadlineBasis(collectionId, requestedDisplayConditionId),
    getLatestEditionYearByName(collectionId),
  ]);
  const primaryNameId = primaryCatalogByArea.get(collectionAreaId) ?? null;
  const factorFor = await makeFormatFactorResolver(collectionId, displayFormatId, displayConditionId);
  const formatFactor = factorFor(collectionAreaId, issueId);

  // Umbrella members (unknown-variant base stamps) roll their headline price up from the
  // lowest variant child, so load those descendant prices and build one rate map covering
  // every currency in play — members' own prices and the variant candidates (#238).
  const umbrellaStampIds = members
    .filter((m) => isUnknownVariantStamp(m.stamp))
    .map((m) => m.stampId);
  const { variantPricesByStamp, currencies: variantCurrencies } =
    await loadVariantPricesForUmbrellas(collectionId, umbrellaStampIds);
  const currencies = [
    ...members.flatMap((m) => m.stamp.catalogPrices.map((p) => p.currency)),
    ...variantCurrencies,
  ];
  const [rates, copyCounts] = await Promise.all([
    safeRateMap(collectionId, baseCurrency, currencies),
    loadStampCopyCounts(collectionId, members.map((m) => m.stampId)),
  ]);

  return members.map((m) =>
    toStampNode(m, {
      primaryNameId,
      baseCurrency,
      latestYearByName,
      displayConditionId,
      displayFormatId,
      formatFactor,
      rates,
      variantPricesByStamp,
    }, copyCounts, issueChecklistIds)
  );
}

/** Axes shared by every issue price/average cell so the dialog can lay them out as a matrix. */
interface IssueCellAxes {
  conditionId: string;
  conditionName: string;
  conditionAbbreviation: string;
  conditionSortOrder: number;
  certificateStatusId: string | null;
  certificateStatusName: string | null;
  certificateStatusAbbreviation: string | null;
  /** Certificate sort order; -1 for "None" so it always leads. */
  certificateSortOrder: number;
}

/** One catalog's required-stamps total at a (condition × certificate) intersection. */
export interface IssueCatalogCell extends IssueCellAxes {
  /** Sum in the catalog's currency, 2 decimals. */
  sumCatalog: string;
  catalogCurrency: string;
  /** Sum converted to the collection base currency, or null when same currency / no rate. */
  convertedSum: string | null;
  baseCurrency: string;
  pricedCount: number;
  requiredCount: number;
  /** True when this catalog prices every required member for this intersection. */
  complete: boolean;
}

export interface IssueCatalogGroup {
  catalogNameId: string;
  catalogName: string;
  vendorAbbreviation: string;
  catalogNameCurrency: string;
  /** Every (condition × certificate) intersection this catalog prices at least one member for. */
  cells: IssueCatalogCell[];
}

/** A catalog excluded from an intersection's average because it does not price every required member. */
export interface IssueIncompleteCatalog {
  catalogNameId: string;
  catalogName: string;
  vendorAbbreviation: string;
  pricedCount: number;
  requiredCount: number;
}

/** Cross-catalog average at a (condition × certificate) intersection. */
export interface IssueAverageCell extends IssueCellAxes {
  /** Mean of the complete catalogs' base-currency totals, 2 decimals; null when none can be averaged. */
  averageBase: string | null;
  baseCurrency: string;
  completeCatalogCount: number;
  /** Catalogs that priced some but not all required members (excluded from the average). */
  incompleteCatalogs: IssueIncompleteCatalog[];
}

export interface ChecklistPriceDetails {
  baseCurrency: string;
  /** The checklist this breaks down (#531) — the dialog names it, since an issue may have several
   *  and the row opens one entry per checklist. */
  checklistName: string;
  requiredCount: number;
  /** Per (condition × certificate) average of the complete catalogs' totals, always in the base currency. */
  averageCells: IssueAverageCell[];
  /** Per-catalog breakdown using only each catalog's newest (current) edition. */
  catalogsLatest: IssueCatalogGroup[];
  /** Per-catalog breakdown using each member's newest priced edition (older-edition fallback). */
  catalogsAll: IssueCatalogGroup[];
}

/**
 * One checklist's totals broken down per catalog and averaged across
 * catalogs, shaped for the price-details dialog. The subject is a **checklist** rather than an
 * issue (#531): with several goals in one publication, "the total for this set" had no single
 * answer, and a checklist is what restores one. Two per-catalog breakdowns are
 * returned: `catalogsLatest` sums each stamp's price on the catalog's newest
 * (current) edition only; `catalogsAll` sums each stamp's newest priced edition
 * (older-edition fallback) — the dialog's latest/all toggle chooses between them.
 * Averages are always computed from the latest-edition totals (toggle-independent):
 * per (condition × certificate), the mean of the base-currency totals of catalogs
 * that price *all* the checklist's stamps in that variant; incomplete catalogs are always
 * reported so the gap is visible. Totals are broken down per certificate status
 * (plus "None"), mirroring the stamp matrix. See price-details dialog.
 */
export async function getChecklistPriceDetails(
  ownerId: string,
  collectionId: string,
  checklistId: string
): Promise<ChecklistPriceDetails> {
  await assertCollectionOwner(ownerId, collectionId);
  const checklist = await collectionDb(collectionId).checklist.findFirst({
    where: { id: checklistId, collectionId },
    select: { name: true },
  });
  if (!checklist) throw new NotFoundError("Checklist not found.");

  const [members, conditions, certificateStatuses, baseCurrency, latestYearByName] =
    await Promise.all([
      collectionDb(collectionId).checklistStamp.findMany({
        where: { checklistId, ...COUNTING_CHECKLIST_MEMBER },
        select: {
          stamp: {
            select: {
              // Figures only: a cell the catalogue marks as giving no price (#1615) adds nothing
              // to a total and does not make a catalogue's sum complete.
              catalogPrices: {
                where: { price: { not: null } },
                select: {
                  price: true,
                  currency: true,
                  conditionId: true,
                  certificateStatusId: true,
                  catalogEdition: {
                    select: {
                      year: true,
                      catalogNameId: true,
                      catalogName: {
                        select: {
                          name: true,
                          currency: true,
                          vendor: { select: { abbreviation: true } },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      }),
      // Price cells, so the price columns only too (#2374).
      getStampConditions(ownerId, collectionId, { withPriceOnly: true }),
      getCertificateStatuses(ownerId, collectionId),
      getCollectionBaseCurrency(collectionId),
      getLatestEditionYearByName(collectionId),
    ]);

  const requiredCount = members.length;

  // Axis metadata for cells: condition + certificate (with "None" = null → key "").
  const condMeta = new Map(
    conditions.map((c) => [c.id, { name: c.name, abbreviation: c.abbreviation, sort: c.sortOrder }])
  );
  const certMeta = new Map<string, { name: string | null; abbreviation: string | null; sort: number }>();
  certMeta.set("", { name: null, abbreviation: null, sort: -1 });
  for (const cs of certificateStatuses) {
    certMeta.set(cs.id, { name: cs.name, abbreviation: cs.abbreviation, sort: cs.sortOrder });
  }
  const axesFor = (comboKey: string): IssueCellAxes => {
    const [conditionId, certKey] = comboKey.split("~");
    const cm = condMeta.get(conditionId);
    const cert = certMeta.get(certKey) ?? { name: null, abbreviation: null, sort: -1 };
    return {
      conditionId,
      conditionName: cm?.name ?? "",
      conditionAbbreviation: cm?.abbreviation ?? "",
      conditionSortOrder: cm?.sort ?? 0,
      certificateStatusId: certKey === "" ? null : certKey,
      certificateStatusName: cert.name,
      certificateStatusAbbreviation: cert.abbreviation,
      certificateSortOrder: cert.sort,
    };
  };

  // Catalog metadata (name/currency/vendor) discovered from the priced members.
  const catalogMeta = new Map<
    string,
    { catalogName: string; vendorAbbreviation: string; catalogNameCurrency: string }
  >();
  type Acc = { sum: number; priced: number };
  // catalogNameId → `${conditionId}~${certKey}` → { sum, priced }, for each edition-selection variant.
  const latestSums = new Map<string, Map<string, Acc>>();
  const allSums = new Map<string, Map<string, Acc>>();
  const addTo = (
    target: Map<string, Map<string, Acc>>,
    catId: string,
    comboKey: string,
    amount: number
  ) => {
    let byCombo = target.get(catId);
    if (!byCombo) {
      byCombo = new Map();
      target.set(catId, byCombo);
    }
    const acc = byCombo.get(comboKey) ?? { sum: 0, priced: 0 };
    acc.sum += amount;
    acc.priced += 1;
    byCombo.set(comboKey, acc);
  };

  for (const m of members) {
    // Per (catalog, condition, certificate): the member's newest priced edition
    // (for "all") and, separately, its price on the catalog's current edition ("latest").
    const bestAll = new Map<string, { year: number; amount: number }>();
    const latestHit = new Map<string, number>();
    for (const p of m.stamp.catalogPrices) {
      const catId = p.catalogEdition.catalogNameId;
      if (!catalogMeta.has(catId)) {
        catalogMeta.set(catId, {
          catalogName: p.catalogEdition.catalogName.name,
          vendorAbbreviation: p.catalogEdition.catalogName.vendor.abbreviation,
          catalogNameCurrency: p.catalogEdition.catalogName.currency,
        });
      }
      const certKey = p.certificateStatusId ?? "";
      const key = `${catId}~${p.conditionId}~${certKey}`;
      const cur = bestAll.get(key);
      if (!cur || p.catalogEdition.year > cur.year) {
        bestAll.set(key, { year: p.catalogEdition.year, amount: Number(p.price) });
      }
      if (p.catalogEdition.year === latestYearByName.get(catId)) {
        latestHit.set(key, Number(p.price));
      }
    }
    const toCombo = (key: string) => {
      const first = key.indexOf("~");
      return { catId: key.slice(0, first), comboKey: key.slice(first + 1) };
    };
    for (const [key, best] of bestAll) {
      const { catId, comboKey } = toCombo(key);
      addTo(allSums, catId, comboKey, best.amount);
    }
    for (const [key, amount] of latestHit) {
      const { catId, comboKey } = toCombo(key);
      addTo(latestSums, catId, comboKey, amount);
    }
  }

  const rates = await safeRateMap(
    collectionId,
    baseCurrency,
    [...catalogMeta.values()].map((c) => c.catalogNameCurrency)
  );

  const comboSort = (a: IssueCellAxes, b: IssueCellAxes) =>
    a.conditionSortOrder - b.conditionSortOrder || a.certificateSortOrder - b.certificateSortOrder;

  // Per-catalog breakdown: one cell per priced (condition × certificate) intersection.
  const buildCatalogs = (sums: Map<string, Map<string, Acc>>): IssueCatalogGroup[] =>
    [...sums.entries()]
      .map(([catId, byCombo]) => {
        const meta = catalogMeta.get(catId)!;
        const cells: IssueCatalogCell[] = [...byCombo.entries()]
          .map(([comboKey, acc]) => ({
            ...axesFor(comboKey),
            sumCatalog: acc.sum.toFixed(2),
            catalogCurrency: meta.catalogNameCurrency,
            convertedSum: applyConversion(acc.sum, meta.catalogNameCurrency, baseCurrency, rates),
            baseCurrency,
            pricedCount: acc.priced,
            requiredCount,
            complete: acc.priced === requiredCount,
          }))
          .sort(comboSort);
        return {
          catalogNameId: catId,
          catalogName: meta.catalogName,
          vendorAbbreviation: meta.vendorAbbreviation,
          catalogNameCurrency: meta.catalogNameCurrency,
          cells,
        };
      })
      .sort((a, b) => a.catalogName.localeCompare(b.catalogName));

  const catalogsLatest = buildCatalogs(latestSums);
  const catalogsAll = buildCatalogs(allSums);

  // Per (condition × certificate) average over the latest-edition complete catalogs.
  const comboKeys = new Set<string>();
  for (const byCombo of latestSums.values()) for (const k of byCombo.keys()) comboKeys.add(k);
  const averageCells: IssueAverageCell[] = [...comboKeys]
    .map((comboKey) => {
      const completeValues: number[] = [];
      const incompleteCatalogs: IssueIncompleteCatalog[] = [];
      for (const [catId, byCombo] of latestSums) {
        const acc = byCombo.get(comboKey);
        if (!acc) continue;
        const meta = catalogMeta.get(catId)!;
        if (acc.priced === requiredCount) {
          const bv = baseValueOf(acc.sum, meta.catalogNameCurrency, baseCurrency, rates);
          if (bv != null) completeValues.push(bv);
        } else {
          incompleteCatalogs.push({
            catalogNameId: catId,
            catalogName: meta.catalogName,
            vendorAbbreviation: meta.vendorAbbreviation,
            pricedCount: acc.priced,
            requiredCount,
          });
        }
      }
      const avg = averageOf(completeValues);
      return {
        ...axesFor(comboKey),
        averageBase: avg == null ? null : avg.toFixed(2),
        baseCurrency,
        completeCatalogCount: completeValues.length,
        incompleteCatalogs: incompleteCatalogs.sort((a, b) =>
          a.catalogName.localeCompare(b.catalogName)
        ),
      };
    })
    .sort(comboSort);

  return {
    baseCurrency,
    checklistName: checklist.name,
    requiredCount,
    averageCells,
    catalogsLatest,
    catalogsAll,
  };
}
