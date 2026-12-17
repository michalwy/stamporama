import "server-only";
import { goalFilterStampIds } from "./collecting-goal-filter";
import { issueInGoalScopeWhere, speakingGoalScopes } from "./collecting-goal-facet-where";
import type { GoalFilter } from "./collecting-goal-mark-rules";
import { searchTextFilter } from "./search-fields";
import { nameSearchClauses } from "./search-fold";
import { catalogVendorWhere } from "./catalog-search-scope";
import { COUNTING_CHECKLIST_MEMBER } from "./issue-format-series";
import { assertIssueFormatInCollection } from "./stamp-issue-formats";
import { stampSizeProfileWrite } from "./scanning-profiles";
import { prisma, type DbTransaction } from "./db";
import { refreshCandidateCopiesTx } from "./item-candidates";
import type { AreaFacet } from "./area-facets";
import { orderTagSummaries, TAG_SUMMARY_SELECT, type TagSummary } from "./tags";
import { tagFilterWhere, type TagFilterMode } from "./tag-filter";
import { getStampConditions } from "./conditions";
import { getCertificateStatuses } from "./certificate-statuses";
import type { CatalogPriceMark } from "./catalog-price-mark";
import {
  childIsVariant,
  isUnknownVariantStamp,
  subtypeLabel,
  VARIANT_FLAG_SELECT,
  type SubtypeLabel,
} from "./variant-classification";
import { sortPhotos, type PhotoRole, type PhotoSummary } from "./photos";
import {
  AUTO_CREATE_MAX_STAMPS,
  computeIssueRangeSuggestions,
  type IssueRangeSuggestion,
} from "./catalog-number";
import {
  recomputeIssueSortKeys,
  recomputeStampSortKeys,
} from "./catalog-sort-key-recompute";
import {
  syncEntityTranslations,
  translationsByLanguage,
  type TranslationValueMap,
} from "./translations";
import { syncStampTranslations } from "./stamps";
import {
  STAMP_ATTRIBUTE_DISPLAY_SELECT,
  stampAttributeLabels,
  type StampAttributeDisplayRow,
} from "./stamp-attributes";
import {
  pickStampAttributeWrites,
  type StampAttributeInput,
  type StampAttributeLabels,
} from "./stamp-attribute-kinds";
import { makeFormatFactorResolver } from "./format-pricing";
import {
  loadStampCopyCounts,
  NO_COPIES,
  type StampCopyCountMaps,
  type StampCopyCounts,
} from "./copy-counts";
import { allocateEntityNumber } from "./holdings/copies";
import {
  assertIssueChecklist,
  ensureIssueChecklist,
  putStampOnChecklists,
  syncChecklistsToIssueOrder,
} from "./checklists";
import {
  asChecklistKind,
  shownChecklists,
  shownChecklistWhere,
  type ChecklistKind,
} from "./checklist-kind";
import { ENTITY_NO_PREFIX, parseEntityNoSearch } from "./quick-jump";
import type { IssueSearchField } from "./issue-search-fields";
import { checkSiblingGroup, siblingsOf, sortOrderAssignments } from "./issue-member-order";
import {
  applyParentMainTypeOption,
  settleUmbrellaPrices,
  umbrellaPolicyWithMainType,
  wouldActAsVariant,
} from "./umbrella-prices";
import type { UmbrellaPricesPolicy, UmbrellaWithOwnPrices } from "./umbrella-prices-question";
import { getStampSizePresetPair, type StampSizePresetPair } from "./stamp-size-presets";
import {
  levelsToReorder,
  resolveVariantTree,
  type ExistingVariant,
  type VariantTreeNode,
} from "./variant-tree";

/** The issue's translatable fields (#295). Kept beside the domain module so the action parsing the
 * submitted `<field>:<lang>` inputs and the form rendering them cannot drift apart. */
export const ISSUE_TRANSLATION_FIELDS = ["name"] as const;

export type { IssueRangeSuggestion } from "./catalog-number";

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
import {
  type IssuePriceTotal,
  type MoneyDisplay,
  type RawCatalogPrice,
  buildDescendantMap,
  buildEffectivePrimaryCatalogMap,
  pickHeadlineCatalogPrice,
  getLatestEditionYearByName,
  safeRateMap,
  applyConversion,
  baseValueOf,
  averageOf,
  getCollectionBaseCurrency,
  resolveDisplayConditionId,
} from "./pricing";
import { foldChecklistPrices, type ChecklistPricePick } from "./catalog-price";
import { issueFormatStampWhere } from "./issue-format-filter";

async function assertCollectionOwner(
  ownerId: string,
  collectionId: string
): Promise<void> {
  const col = await prisma.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

async function resolveIssueArea(issueId: string): Promise<{ collectionId: string; collectionAreaId: string }> {
  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    select: { collectionId: true, collectionAreaId: true },
  });
  if (!issue) throw new Error("Issue not found.");
  return issue;
}

/** The area an issue belongs to, or null if the issue is missing. Used to resolve the
 * catalog-number prefix context for duplicate detection when adding a stamp (#85). */
export async function getIssueAreaId(issueId: string): Promise<string | null> {
  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    select: { collectionAreaId: true },
  });
  return issue?.collectionAreaId ?? null;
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

export interface IssueCatalogNumberData {
  catalogVendorId: string;
  firstNumber: string;
  lastNumber: string | null;
}

/** One vendor's per-issue override of the area-resolved catalog prefix (#377). */
export interface IssueCatalogPrefixData {
  catalogVendorId: string;
  areaPrefix: string;
  /** Whether the prefix joins the number with no space (#2657): `DR D12` rather than `PL 123`. */
  prefixJoined: boolean;
}

/** One per-vendor prefix override as a write states it (#377). `prefixJoined` (#2657) omitted keeps
 * what the vendor's stored row had, so a caller restating the prefixes for another reason cannot
 * split a prefix from its joining. */
export interface IssueCatalogPrefixInput {
  catalogVendorId: string;
  areaPrefix: string;
  prefixJoined?: boolean;
}

/** A checklist as a list row needs it: named, counted, and identified so an action can act on it. */
export interface IssueChecklistSummary {
  id: string;
  name: string;
  /** Standard or specialised (#1617) — a specialised one is listed only with the switch on, and
   *  marked when it is. */
  kind: ChecklistKind;
  /** How many stamps it carries — the denominator of every completeness figure. */
  stampCount: number;
}

/** Prisma select producing a {@link RawCatalogPrice} — the fields the headline price picker
 *  needs (amount, currency, condition/certificate, edition year + catalog name). */
const HEADLINE_PRICE_SELECT = {
  price: true,
  mark: true,
  currency: true,
  conditionId: true,
  certificateStatusId: true,
  // Required by `RawCatalogPrice` (ADR-0020). A headline price is the *single's*, so the picker
  // has to be able to tell a format's price apart rather than treating it as another candidate.
  formatId: true,
  catalogEdition: { select: { year: true, catalogNameId: true } },
} as const;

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

/** One umbrella's variant-kind descendants, each with its prices and whether it is fully identified. */
type UmbrellaVariantPrices = { prices: RawCatalogPrice[]; identified: boolean }[];

/** For a set of umbrella stamps (unknown-variant base stamps), the variant-kind descendants'
 *  prices, so the headline catalog price can roll up from the lowest variant (#238). Mirrors
 *  the copy-valuation descendant gather (ADR-0007 §7): only descendants whose effective
 *  actsAsVariant is true contribute. Returns per-stamp variant price arrays plus every currency
 *  seen (so the caller can widen its rate map). */
async function loadVariantPricesForUmbrellas(
  collectionId: string,
  umbrellaStampIds: string[]
): Promise<{ variantPricesByStamp: Map<string, UmbrellaVariantPrices>; currencies: string[] }> {
  const variantPricesByStamp = new Map<string, UmbrellaVariantPrices>();
  const currencies: string[] = [];
  if (umbrellaStampIds.length === 0) return { variantPricesByStamp, currencies };

  const descendantsByStamp = await buildDescendantMap(collectionId, new Set(umbrellaStampIds));
  const descendantIds = new Set<string>();
  for (const set of descendantsByStamp.values()) for (const id of set) descendantIds.add(id);
  if (descendantIds.size === 0) return { variantPricesByStamp, currencies };

  const stamps = await prisma.stamp.findMany({
    where: { id: { in: [...descendantIds] } },
    select: {
      id: true,
      // Which descendants have variant children of their own — the intermediate umbrellas, valued by
      // those children and never a gap themselves (#617). The whole subtree is in this result, so
      // the parent edges are enough, as in `valuateItemRows`.
      parentId: true,
      catalogPrices: { select: HEADLINE_PRICE_SELECT },
      ...VARIANT_FLAG_SELECT,
    },
  });
  const pricesByStamp = new Map<string, RawCatalogPrice[]>();
  const isVariantByStamp = new Map<string, boolean>();
  const umbrellaIds = new Set<string>();
  for (const s of stamps) {
    pricesByStamp.set(s.id, s.catalogPrices);
    isVariantByStamp.set(s.id, childIsVariant(s));
    if (s.parentId && childIsVariant(s)) umbrellaIds.add(s.parentId);
    for (const p of s.catalogPrices) currencies.push(p.currency);
  }

  for (const stampId of umbrellaStampIds) {
    const variantDescendants = [
      ...(descendantsByStamp.get(stampId) ?? new Set<string>()),
    ].filter((id) => isVariantByStamp.get(id) ?? false);
    variantPricesByStamp.set(
      stampId,
      variantDescendants.map((id) => ({
        prices: pricesByStamp.get(id) ?? [],
        identified: !umbrellaIds.has(id),
      }))
    );
  }
  return { variantPricesByStamp, currencies };
}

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

/** A lightweight reference to an existing issue that shares a proposed name, for the
 * create-issue duplicate warning (#178). */
export interface DuplicateIssueMatch {
  id: string;
  name: string | null;
  year: number | null;
}

/** Existing issues in `areaId` whose name equals `name` (trimmed, case-insensitive) — the
 * source for the non-blocking "duplicate name" warning shown while creating an issue (#178).
 * Scoped **per area** (a name may legitimately repeat across areas, e.g. different countries).
 * Returns `[]` for a blank name (an unnamed issue can't collide) or when nothing matches. */
export async function findDuplicateIssuesByName(
  ownerId: string,
  collectionId: string,
  areaId: string,
  name: string
): Promise<DuplicateIssueMatch[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const trimmed = name.trim();
  if (!trimmed) return [];
  return prisma.issue.findMany({
    where: {
      collectionId,
      collectionAreaId: areaId,
      name: { equals: trimmed, mode: "insensitive" },
    },
    orderBy: [{ year: "asc" }, { createdAt: "asc" }],
    select: { id: true, name: true, year: true },
  });
}


/** Just the fields needed to render an issue header (title, catalog chips, counts) —
 * used by the lot intake view's grouped-by-issue mode (#121) so a lot's issue rows read
 * like the issues list without loading each issue's stamp tree. */
export interface IssueHeader {
  id: string;
  name: string | null;
  year: number | null;
  collectionAreaId: string;
  catalogNumbers: IssueCatalogNumberData[];
  memberCount: number;
  /** Distinct stamps on any of the issue's checklists (#531) — the union, because the header's
   *  badge answers "how much of this issue is a goal", not "which goal". */
  requiredCount: number;
}

/** Fetch issue headers for a set of ids, collection-scoped. Ids not found are omitted. */
export async function getIssueHeadersByIds(
  ownerId: string,
  collectionId: string,
  issueIds: string[],
  /** Whether specialised checklists count towards `requiredCount` (#1617). */
  includeSpecialised: boolean
): Promise<IssueHeader[]> {
  await assertCollectionOwner(ownerId, collectionId);
  if (issueIds.length === 0) return [];
  const rows = await prisma.issue.findMany({
    where: { id: { in: issueIds }, collectionId },
    select: {
      id: true,
      name: true,
      year: true,
      collectionAreaId: true,
      catalogNumbers: {
        select: { catalogVendorId: true, firstNumber: true, lastNumber: true },
      },
      members: { select: { stampId: true } },
      checklists: {
        where: shownChecklistWhere(includeSpecialised),
        select: { stamps: { where: COUNTING_CHECKLIST_MEMBER, select: { stampId: true } } },
      },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    year: r.year,
    collectionAreaId: r.collectionAreaId,
    catalogNumbers: r.catalogNumbers,
    memberCount: r.members.length,
    requiredCount: new Set(r.checklists.flatMap((c) => c.stamps.map((s) => s.stampId))).size,
  }));
}

// ── Paginated queries (used by API routes) ─────────────────────────────────

export type IssueSortBy = "year" | "name" | "catalogNumber";

export interface IssueListItem {
  id: string;
  collectionId: string;
  /** The short per-collection issue number (#432) — what the quick-jump box takes after `iss`. */
  issueNo: number;
  collectionAreaId: string;
  /** Default-language name (#295); {@link nameByLanguage} overrides it per language. */
  name: string | null;
  /** Per-language overrides of {@link name} (#295), keyed by ISO 639-1 code. Only languages with a
   * stored, non-blank value appear — the edit dialog seeds its translation fields from this. */
  nameByLanguage: Record<string, string>;
  year: number | null;
  isAutoCreated: boolean;
  createdAt: string;
  catalogNumbers: IssueCatalogNumberData[];
  /** Per-vendor overrides of the area-resolved catalog prefix (#377). Sparse — only vendors this
   * issue overrides appear, and an absent vendor inherits the area's prefix. Carried on the row so
   * the edit dialog prefills its Prefix inputs without a second read. */
  catalogPrefixes: IssueCatalogPrefixData[];
  memberCount: number;
  /** Distinct stamps on any of the issue's checklists (#531) — the union. With one checklist this
   *  is that checklist's size, which is exactly what the badge showed before checklists existed. */
  requiredCount: number;
  /** The issue's catalogue value (#2659): its checklists' stamps — the {@link requiredCount} union,
   *  so the same stamps the completeness count is taken from — each counted **once**, priced as a
   *  checklist's total is. With one checklist this is that checklist's total; null with none. */
  priceTotal: IssuePriceTotal | null;
  /** True when at least one price counted in {@link priceTotal} is on a non-latest edition. */
  priceStale: boolean;
  /** The issue's checklists with their own counts and totals (#531), in display order. Empty for
   *  an issue nothing is a goal on yet; one entry is the ordinary case. The row shows the single
   *  entry as before, and collapses several into one `N checklists` badge. */
  checklists: IssueChecklistTotals[];
  /** Per-vendor suggestions where checklist stamps extend the declared catalog range
   *  (empty when every declared range still covers them). Read against the **union**: an issue
   *  publishes one range of numbers however many goals are collected inside it. */
  rangeSuggestions: IssueRangeSuggestion[];
  /** Main photos of the checklists' stamps (#137), deduped across checklists, shown on the
   * collapsed issue row as a representative gallery of the issue. */
  photos: PhotoSummary[];
  /** The collector's own labels on this issue (#152), alphabetically. Empty is the normal case,
   *  and the issue's tags say nothing about its stamps — nothing is inherited. */
  tags: TagSummary[];
  /** Whether this issue's stamps are still valid for postage (#2358), as set **on the issue** — null
   *  follows its area. */
  stillValidForPostage: boolean | null;
}

/** One checklist on a list row: what it is called, how big it is, and what it is worth. */
export interface IssueChecklistTotals extends IssueChecklistSummary {
  /** Sum of this checklist's stamps' main catalog prices — this checklist's own. The issue's value,
   *  each stamp once across every checklist, is `IssueListItem.priceTotal` (#2659). */
  priceTotal: IssuePriceTotal | null;
  /** True when at least one counted price is on a non-latest edition. */
  priceStale: boolean;
}

export interface PaginatedIssuesResult {
  items: IssueListItem[];
  nextCursor: string | null;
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

/**
 * Sum of one checklist's stamps' main catalog prices for one display condition
 * (certificate = none). Stamps priced only on an older edition are handled the
 * same way as the list total: if any is priced on the current edition the
 * total uses only those, otherwise it falls back to older-edition prices.
 *
 * `primaryNameId` and `formatFactor` are one value for an issue's checklist — every member shares
 * the issue's area — and a per-stamp lookup for a checklist spanning issues (#1416), whose stamps may
 * each be read through a different area's leading catalogue. How several currencies then add up is
 * `foldChecklistPrices`.
 */
function computeChecklistPriceTotal(
  requiredMembers: {
    stampId: string;
    stamp: {
      catalogPrices: RawCatalogPrice[];
      variants: {
        actsAsVariantOverride: boolean | null;
        subtype: { actsAsVariant: boolean } | null;
      }[];
    };
  }[],
  primaryNameId: string | null | ((stampId: string) => string | null),
  baseCurrency: string,
  latestYearByName: Map<string, number>,
  displayConditionId: string | null,
  rates: Map<string, number | null>,
  variantPricesByStamp: Map<string, UmbrellaVariantPrices>,
  displayFormatId: string | null = null,
  formatFactor: number | null | ((stampId: string) => number | null) = null
): IssuePriceTotal | null {
  const picks: ChecklistPricePick[] = [];
  let markedCount = 0;
  for (const m of requiredMembers) {
    // Each required member's headline price applies the unknown-variant rollup (#238): an
    // umbrella with no own price contributes its lowest variant child's price instead. When a
    // format is on screen (#343) the same pick derives from the single where nothing explicit was
    // recorded, so a format column totals to something rather than to nothing.
    const { picked: main, mark, uncertain, derived } = pickHeadlineCatalogPrice({
      ownPrices: m.stamp.catalogPrices,
      variantPrices: variantPricesByStamp.get(m.stampId),
      isUmbrella: isUnknownVariantStamp(m.stamp),
      primaryCatalogNameId:
        typeof primaryNameId === "function" ? primaryNameId(m.stampId) : primaryNameId,
      displayConditionId,
      displayFormatId,
      formatFactor: typeof formatFactor === "function" ? formatFactor(m.stampId) : formatFactor,
      baseCurrency,
      rates,
    });
    if (!main) {
      if (mark) markedCount++;
      continue;
    }
    picks.push({
      amount: main.amount,
      currency: main.currency,
      older: (latestYearByName.get(main.catalogNameId) ?? main.editionYear) > main.editionYear,
      estimated: uncertain,
      derived,
    });
  }
  return foldChecklistPrices(picks, requiredMembers.length, baseCurrency, rates, markedCount);
}

/** A checklist spanning issues, valued (#1416) — `IssueChecklistTotals`' two figures. */
export interface SpanningChecklistTotals {
  priceTotal: IssuePriceTotal | null;
  priceStale: boolean;
}

/**
 * The catalogue value of checklists that span issues (#1416), by the rule an issue's checklist is
 * valued by on the Issues list: each stamp's headline price on its leading catalogue at the
 * collection's first condition, the single, the unknown-variant rollup (#238), the edition fallback.
 *
 * What differs is only **whose** leading catalogue: an issue's checklist is read through its issue's
 * area, and a checklist spanning issues has none — so each stamp is read through its own primary
 * area, as the Stamps list reads it. Several areas can mean several currencies, which
 * `foldChecklistPrices` states in the base currency. One read for every checklist given, since the
 * screen listing them lists them all.
 *
 * Not owner-checked: the caller has authorized the collection.
 */
export async function getSpanningChecklistTotals(
  collectionId: string,
  checklists: readonly { id: string; stampIds: readonly string[] }[]
): Promise<Map<string, SpanningChecklistTotals>> {
  const out = new Map<string, SpanningChecklistTotals>();
  const stampIds = [...new Set(checklists.flatMap((c) => c.stampIds))];
  if (stampIds.length === 0) {
    for (const c of checklists) out.set(c.id, { priceTotal: null, priceStale: false });
    return out;
  }
  const [primaryCatalogByArea, baseCurrency, latestYearByName, displayConditionId, stamps] =
    await Promise.all([
      buildEffectivePrimaryCatalogMap(collectionId),
      getCollectionBaseCurrency(collectionId),
      getLatestEditionYearByName(collectionId),
      resolveDisplayConditionId(collectionId, null),
      prisma.stamp.findMany({
        where: { id: { in: stampIds }, collectionId },
        select: {
          id: true,
          catalogPrices: { select: HEADLINE_PRICE_SELECT },
          variants: { select: VARIANT_FLAG_SELECT },
          stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
        },
      }),
    ]);
  const byId = new Map(stamps.map((s) => [s.id, s]));
  const primaryNameOf = (stampId: string): string | null => {
    const links = byId.get(stampId)?.stampAreaLinks ?? [];
    const areaId = (links.find((l) => l.isPrimary) ?? links[0])?.collectionAreaId;
    return areaId ? (primaryCatalogByArea.get(areaId) ?? null) : null;
  };
  const { variantPricesByStamp, currencies: variantCurrencies } =
    await loadVariantPricesForUmbrellas(
      collectionId,
      stamps.filter((s) => isUnknownVariantStamp(s)).map((s) => s.id)
    );
  const rates = await safeRateMap(collectionId, baseCurrency, [
    ...stamps.flatMap((s) => s.catalogPrices.map((p) => p.currency)),
    ...variantCurrencies,
  ]);
  for (const c of checklists) {
    const members = c.stampIds
      .map((id) => byId.get(id))
      .filter((s): s is (typeof stamps)[number] => s !== undefined)
      .map((stamp) => ({ stampId: stamp.id, stamp }));
    const priceTotal = computeChecklistPriceTotal(
      members,
      primaryNameOf,
      baseCurrency,
      latestYearByName,
      displayConditionId,
      rates,
      variantPricesByStamp
    );
    out.set(c.id, { priceTotal, priceStale: priceTotal?.usesOlderEdition ?? false });
  }
  return out;
}

/**
 * Replace an issue's per-vendor prefix overrides (#377). `undefined` leaves them untouched (a
 * caller that did not render the fields cannot mean "clear them"); an array replaces the whole set,
 * so a vendor left out of it goes back to inheriting the area's prefix — which is what a field the
 * collector blanked out submits. Runs on the caller's transaction client.
 */
async function writeIssueCatalogPrefixes(
  tx: DbTransaction,
  issueId: string,
  prefixes: IssueCatalogPrefixInput[] | undefined
): Promise<void> {
  if (prefixes === undefined) return;
  const previouslyJoined = new Set(
    (
      await tx.issueCatalogPrefix.findMany({
        where: { issueId, prefixJoined: true },
        select: { catalogVendorId: true },
      })
    ).map((r) => r.catalogVendorId)
  );
  const clean = prefixes
    .map((p) => ({
      catalogVendorId: p.catalogVendorId,
      areaPrefix: p.areaPrefix.trim(),
      prefixJoined: p.prefixJoined ?? previouslyJoined.has(p.catalogVendorId),
    }))
    .filter((p) => p.catalogVendorId && p.areaPrefix);
  await tx.issueCatalogPrefix.deleteMany({ where: { issueId } });
  if (clean.length > 0) {
    await tx.issueCatalogPrefix.createMany({
      data: clean.map((p) => ({ issueId, ...p })),
      skipDuplicates: true,
    });
  }
}

/** Per-language `name` rows for an issue (#295). Runs on the caller's transaction client, since
 * both create and update already wrap their writes in one. Shared blank / delete / untouched rules
 * live in {@link syncEntityTranslations}. */
async function syncIssueTranslations(
  tx: DbTransaction,
  issueId: string,
  values: TranslationValueMap | undefined
): Promise<void> {
  await syncEntityTranslations(values, {
    upsert: async (language, fields) => {
      const name = fields.name ?? null;
      await tx.issueTranslation.upsert({
        where: { issueId_language: { issueId, language } },
        create: { issueId, language, name },
        update: { name },
      });
    },
    remove: async (language) => {
      await tx.issueTranslation.deleteMany({ where: { issueId, language } });
    },
  });
}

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
    prisma.catalogVendor.findMany({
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


/** Mark an issue's stamps still valid for postage, or not (#2358) — null follows its area, so an
 *  issue can be unmarked under a marked area. Set by the issue's Edit dialog (#2385). */
export async function setIssueStillValidForPostage(
  ownerId: string,
  issueId: string,
  value: boolean | null
): Promise<void> {
  const issue = await prisma.issue.findUnique({ where: { id: issueId }, select: { collectionId: true } });
  if (!issue) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, issue.collectionId);
  await prisma.issue.update({ where: { id: issueId }, data: { stillValidForPostage: value } });
}

export interface IssueListFilterOpts {
  /** The Goal filter (#3128): only the issues holding a stamp that is a position of this goal
   *  reading this status. Resolved inside each read (`goalFilterStampIds`), so the list and both
   *  facet rails agree. */
  goal?: GoalFilter;
  /** The stamps {@link goal} keeps — set by the reads themselves, never by a caller. */
  goalStampIds?: string[];
  areaIds?: string[];
  offset?: number;
  pageSize?: number;
  search?: string;
  /** Vendor resolved from a catalog prefix typed into the *quick search* box (#289),
   *  e.g. the "Mi" of "Mi PL 200". Narrows {@link searchCatalogNumber} to one vendor;
   *  without it the number matches across every vendor. */
  searchCatalogVendorId?: string;
  /** Bare catalog number parsed out of the quick search text (#289) — "Mi PL 200" and
   *  "PL200" both yield "200". Widens the quick search, never narrows it. */
  searchCatalogNumber?: string;
  /** The fields {@link search} matches, when the collector has narrowed it (#2239); absent is every
   *  field. Only the Issues list's box sends it — the agent API and the picker read them all. A
   *  `#12` search is the issue number whatever is here. */
  searchFields?: IssueSearchField[];
  /** {@link search} was typed in double quotes (#2545): a field must **equal** it rather than contain
   * it, letter case aside. Only the list's own routes set it. */
  searchExact?: boolean;
  /** The vendor a prefix typed into the catalogue box named (`Mi 200`, #146) — it wins over
   *  {@link catalogScope}. */
  catalogVendorId?: string;
  catalogNumber?: string;
  /** The catalogues a catalogue number is searched in (#2529) — the collector's one shared choice,
   *  for the catalogue box and the search box's *Catalogue number* field alike; a typed prefix still
   *  wins. Absent is every one. */
  catalogScope?: string[];
  /** Narrow to the issues with numbers in this catalogue (#2170): a declared range in it, or a stamp
   *  of the issue numbered in it. Unlike {@link catalogVendorId} it filters alone. */
  numberedInVendorId?: string;
  /** Restrict to a single year. A number matches `issue.year`; `"none"`
   *  matches issues with no year. Omitted means no year filter. */
  year?: number | "none";
  /** Restrict to a span of years, both ends included (#2167) — either end may be left open. An
   *  issue with no year is outside every span. The screen narrows by one year; the agent API by a
   *  span, because a catalogue period is entered a few years at a time. */
  yearFrom?: number;
  yearTo?: number;
  sortBy?: IssueSortBy;
  sortDir?: "asc" | "desc";
  /** Condition whose price fills the list price column / issue totals. When
   *  omitted, defaults to the collection's first condition by sortOrder. */
  displayConditionId?: string | null;
  /** Physical format whose price fills the list price column / issue totals (#343). Null or
   *  omitted is the single — the default, and the only value a collection with no formats has. */
  displayFormatId?: string | null;
  /** Narrow to the issues carrying these tags (#1182), under `tagMode`'s reading — *any of them*
   *  by default, *all of them* on request. Empty or omitted is *every tag*, the absence of the
   *  filter. The issue's **own** tags: nothing is inherited, so an issue matches on what is hung on
   *  it and never on what is hung on its stamps. */
  tagIds?: string[];
  tagMode?: TagFilterMode;
  /** Keep the issues holding a stamp in any of these issue formats (#2440);
   *  `ORDINARY_STAMP_ISSUE_FORMAT` is a stamp with none. Empty or omitted is every issue. */
  issueFormatIds?: string[];
  /** List, count and value the issues' specialised checklists too (#1617). Off by default. */
  includeSpecialised?: boolean;
}

/** The filters with the Goal filter (#3128) resolved to the stamps it keeps; untouched without one. */
async function withGoalStamps<T extends Pick<IssueListFilterOpts, "goal" | "goalStampIds">>(
  collectionId: string,
  opts: T
): Promise<T> {
  if (!opts.goal) return opts;
  return { ...opts, goalStampIds: await goalFilterStampIds(collectionId, opts.goal) };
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

export interface YearFacet {
  /** null represents the "No year" bucket. */
  year: number | null;
  count: number;
  /** Of `count`, the issues inside a speaking collecting goal's scope (#3169); absent while no
   *  goal speaks. */
  goalCount?: number;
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
  const where = buildIssueListWhere(collectionId, await withGoalStamps(collectionId, opts));
  const [groups, scopes] = await Promise.all([
    prisma.issue.groupBy({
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
            await prisma.issue.groupBy({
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
  const where = buildIssueListWhere(collectionId, await withGoalStamps(collectionId, opts));
  const groups = await prisma.issue.groupBy({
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
  const [primaryCatalogByArea, baseCurrency, displayConditionId] = await Promise.all([
    buildEffectivePrimaryCatalogMap(collectionId),
    getCollectionBaseCurrency(collectionId),
    resolveDisplayConditionId(collectionId, opts.displayConditionId),
  ]);
  // Null is the single (ADR-0020); there is no "first format" to resolve to.
  const displayFormatId = opts.displayFormatId ?? null;

  const where = buildIssueListWhere(collectionId, await withGoalStamps(collectionId, opts));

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

  const issues = await prisma.issue.findMany({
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
  return prisma.issue.count({ where: buildIssueListWhere(collectionId, await withGoalStamps(collectionId, opts)) });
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
  const rows = await prisma.issue.findMany({
    where: buildIssueListWhere(collectionId, await withGoalStamps(collectionId, opts)),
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
  const [primaryCatalogByArea, baseCurrency, displayConditionId, issue] = await Promise.all([
    buildEffectivePrimaryCatalogMap(collectionId),
    getCollectionBaseCurrency(collectionId),
    resolveDisplayConditionId(collectionId, opts?.displayConditionId),
    prisma.issue.findFirst({ where: { id: issueId, collectionId }, select: ISSUE_LIST_SELECT }),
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

export interface IssueSearchItem {
  id: string;
  name: string | null;
  year: number | null;
}

export async function searchIssues(
  ownerId: string,
  collectionId: string,
  query: string,
  areaIds?: string[]
): Promise<IssueSearchItem[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const issues = await prisma.issue.findMany({
    where: {
      collectionId,
      ...(areaIds && areaIds.length > 0 ? { collectionAreaId: { in: areaIds } } : {}),
      // Folded too (#3274): `lodz` finds *Łódź*, in the name or a translation.
      OR: nameSearchClauses({ contains: query, mode: "insensitive" }, query),
    },
    select: { id: true, name: true, year: true },
    orderBy: [{ name: "asc" }, { year: "asc" }],
    take: 20,
  });
  return issues;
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
  const { collectionId: issueCollection, collectionAreaId } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);
  const [members, issueChecklists] = await Promise.all([
    prisma.issueMember.findMany({
      where: { issueId },
      select: MEMBER_SELECT,
      // The manual order (#549), the tiebreak matching `orderIssueMembers` so the two readers of
      // this select can never disagree about a group whose members share a seeded value.
      orderBy: [{ sortOrder: "asc" }, { stampId: "asc" }],
    }),
    prisma.checklist.findMany({
      where: { collectionId, issueId, ...shownChecklistWhere(includeSpecialised) },
      select: { id: true },
    }),
  ]);
  const issueChecklistIds = new Set(issueChecklists.map((c) => c.id));

  const [primaryCatalogByArea, baseCurrency, latestYearByName, displayConditionId] = await Promise.all([
    buildEffectivePrimaryCatalogMap(collectionId),
    getCollectionBaseCurrency(collectionId),
    getLatestEditionYearByName(collectionId),
    resolveDisplayConditionId(collectionId, requestedDisplayConditionId),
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
  const checklist = await prisma.checklist.findFirst({
    where: { id: checklistId, collectionId },
    select: { name: true },
  });
  if (!checklist) throw new Error("Checklist not found.");

  const [members, conditions, certificateStatuses, baseCurrency, latestYearByName] =
    await Promise.all([
      prisma.checklistStamp.findMany({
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

// ── Mutations ───────────────────────────────────────────────────────────────

export interface AutoCreateVendorRange {
  catalogVendorId: string;
  /** Pre-generated catalog numbers, one per stamp position (length === count). */
  numbers: string[];
}

export interface AutoCreateStampsInput {
  /** Number of stamps to create; every vendor's numbering spans this many positions. */
  count: number;
  /** Each selected vendor with its generated catalog number for each position. */
  vendors: AutoCreateVendorRange[];
}

/** Validate a range auto-create request before any writes. Shared by issue creation
 *  (#70) and post-creation bulk add (#219).
 *
 *  `maxStamps` is a parameter rather than the constant because the ceiling is a property of the
 *  *door*, not of the write: `AUTO_CREATE_MAX_STAMPS` exists because a long positionally-matched
 *  run is a poor idea in a dialog where every stamp is about to be typed over, which says nothing
 *  about a CSV import (#716), whose whole point is the bulk path and which brings its own
 *  per-row ceiling. */
function assertAutoCreateInput(
  input: AutoCreateStampsInput,
  maxStamps: number = AUTO_CREATE_MAX_STAMPS
): void {
  const { count, vendors } = input;
  if (count < 1) throw new Error("Range must include at least one stamp.");
  if (count > maxStamps) throw new Error(`Range cannot exceed ${maxStamps} stamps.`);
  if (vendors.length === 0) throw new Error("At least one catalog vendor must be selected.");
  if (vendors.some((v) => v.numbers.length !== count)) {
    throw new Error("Each vendor must supply one catalog number per stamp.");
  }
}

/** Create `input.count` stamps as root nodes of `issueId` in `areaId`, tagging each with
 *  the area (primary), putting it on the issue's checklist, and writing every vendor's
 *  generated catalog number. Shared by issue creation (#70) and add-range (#219); runs
 *  inside an existing transaction. Caller must have validated `input`.
 *
 *  A generated range **is** the issue's set — that is what auto-creating from a catalog range
 *  means — so it lands on the issue's first checklist, creating one named after the issue when
 *  there is none. This is the flag's old `requiredForCompleteness: true` in checklist terms.
 *
 *  Unless it hangs under a stamp: `parent` makes the same run a **variant range** (#722), and a
 *  variant is not the issue's set. It is the *one* thing that changes — the checklist entry the
 *  paragraph above is about is the only write the branch skips — which is why this is one function
 *  and not two, and why the single add dialog leaves a child's checklists unticked for the same
 *  reason. */
async function createRangeStamps(
  tx: DbTransaction,
  params: {
    collectionId: string;
    areaId: string;
    issueId: string;
    issuedYear: number | null;
    input: AutoCreateStampsInput;
    /** The stamp the run hangs under, with the subtype every one of its children carries.
     *  Absent for a root-level range. */
    parent?: { stampId: string; subtypeId: string | null };
    /** A size preset's pair, written onto every stamp as it is created (#807). Absent, the stamps
     *  state no size — exactly as before presets existed. */
    size?: StampSizePresetPair | null;
    /** The checklist of this issue the run joins in place of the first (#1520) — a range added
     *  from a checklist's branch on the Issues list. Ignored under a parent, as the default is. */
    checklistId?: string | null;
  }
): Promise<string[]> {
  const { collectionId, areaId, issueId, issuedYear, input, parent, size } = params;
  const { count, vendors } = input;
  const stampIds: string[] = [];

  for (let n = 0; n < count; n++) {
    const stamp = await tx.stamp.create({
      data: {
        collectionId,
        issuedYear,
        parentId: parent?.stampId ?? null,
        subtypeId: parent?.subtypeId ?? null,
        widthMm: size?.widthMm ?? null,
        heightMm: size?.heightMm ?? null,
      },
      select: { id: true },
    });
    stampIds.push(stamp.id);
  }

  await tx.stampCollectionArea.createMany({
    data: stampIds.map((stampId) => ({
      stampId,
      collectionAreaId: areaId,
      isPrimary: true,
    })),
  });

  const rangeBase = await nextIssueSortOrder(tx, issueId);
  await tx.issueMember.createMany({
    // The range is numbered in the order it was generated, which is the order the numbers were
    // typed — a bulk add is one insertion, not `count` of them (#549).
    data: stampIds.map((stampId, i) => ({ issueId, stampId, sortOrder: rangeBase + i })),
  });

  if (!parent) {
    const checklistId = params.checklistId
      ? await assertIssueChecklist(tx, issueId, params.checklistId)
      : await ensureIssueChecklist(tx, collectionId, issueId);
    // Appended after whatever the checklist already carries, in the order the numbers were typed
    // (#764) — the same reading of a bulk add as the members above.
    const last = await tx.checklistStamp.aggregate({
      where: { checklistId },
      _max: { sortOrder: true },
    });
    const base = (last._max.sortOrder ?? -1) + 1;
    await tx.checklistStamp.createMany({
      data: stampIds.map((stampId, i) => ({ checklistId, stampId, sortOrder: base + i })),
      skipDuplicates: true,
    });
  }
  // A checklist following the issue (#2208) reads the new stamps where the issue's tree has them.
  await syncChecklistsToIssueOrder(tx, [issueId]);

  const catalogNumberRows: { stampId: string; catalogVendorId: string; number: string }[] = [];
  for (let i = 0; i < stampIds.length; i++) {
    for (const v of vendors) {
      catalogNumberRows.push({
        stampId: stampIds[i],
        catalogVendorId: v.catalogVendorId,
        number: v.numbers[i],
      });
    }
  }
  if (catalogNumberRows.length > 0) {
    await tx.stampCatalogNumber.createMany({ data: catalogNumberRows });
  }
  return stampIds;
}

export async function createIssue(
  ownerId: string,
  collectionId: string,
  areaId: string,
  data: {
    name?: string | null;
    year?: number | null;
    catalogNumbers?: { catalogVendorId: string; firstNumber: string; lastNumber?: string | null }[];
    /** Per-vendor overrides of the area-resolved catalog prefix (#377). Blank values are dropped —
     * a blank field means "inherit the area's prefix", which is the absence of a row. */
    catalogPrefixes?: IssueCatalogPrefixInput[];
    /** Per-language `name` overrides (#295), keyed by ISO 639-1 code then field key. A blank / null
     * value removes that language's row; languages absent from the record are left untouched. */
    translations?: TranslationValueMap;
    autoCreateStamps?: AutoCreateStampsInput;
    /** Ceiling on `autoCreateStamps.count`; see {@link assertAutoCreateInput}. Defaults to the
     * dialog's `AUTO_CREATE_MAX_STAMPS`. */
    maxAutoCreateStamps?: number;
    /** A size preset whose pair every generated stamp is created with (#807) — the add-range
     * dialog's option, reached at creation by the agent API (#1438). Resolved before anything is
     * written, so a preset from another collection creates no issue at all. Ignored without
     * `autoCreateStamps`: there is nothing to size. */
    sizePresetId?: string | null;
  },
  options: {
    /** Run in the creating transaction once the issue and its stamps are written, before it
     * commits (#3110): what must be there exactly when the issue is — a file import's record that
     * its row was written, since an issue is not safe to create twice. If it throws, no issue is
     * created. */
    alongside?: (tx: DbTransaction, created: { id: string; stampIds: string[] }) => Promise<void>;
  } = {}
): Promise<{ id: string; stampIds: string[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const area = await prisma.collectionArea.findUnique({
    where: { id: areaId },
    select: { collectionId: true, assignable: true },
  });
  if (!area || area.collectionId !== collectionId) {
    throw new Error("Collection area not found.");
  }
  if (!area.assignable) {
    throw new Error(
      "This is a grouping-only area and can't hold issues. Pick a specific area."
    );
  }

  if (data.autoCreateStamps) assertAutoCreateInput(data.autoCreateStamps, data.maxAutoCreateStamps);
  const size =
    data.autoCreateStamps && data.sizePresetId
      ? await getStampSizePresetPair(collectionId, data.sizePresetId)
      : null;

  const created = await prisma.$transaction(async (tx) => {
    const issue = await tx.issue.create({
      data: {
        collectionId,
        // #432, inside the creating transaction so a rolled-back issue also retires the number.
        issueNo: await allocateEntityNumber(tx, collectionId, "issue"),
        collectionAreaId: areaId,
        name: data.name ?? null,
        year: data.year ?? null,
      },
      select: { id: true },
    });
    await syncIssueTranslations(tx, issue.id, data.translations);
    if (data.catalogNumbers && data.catalogNumbers.length > 0) {
      await tx.issueCatalogNumber.createMany({
        data: data.catalogNumbers.map((cn) => ({
          issueId: issue.id,
          catalogVendorId: cn.catalogVendorId,
          firstNumber: cn.firstNumber,
          lastNumber: cn.lastNumber ?? null,
        })),
        skipDuplicates: true,
      });
    }
    await writeIssueCatalogPrefixes(tx, issue.id, data.catalogPrefixes);

    let stampIds: string[] = [];
    if (data.autoCreateStamps) {
      stampIds = await createRangeStamps(tx, {
        collectionId,
        areaId,
        issueId: issue.id,
        issuedYear: data.year ?? null,
        input: data.autoCreateStamps,
        size,
      });
    }

    if (options.alongside) await options.alongside(tx, { id: issue.id, stampIds });
    return { id: issue.id, stampIds };
  });
  // Populate the denormalized catalog sort key for the issue and any auto-created stamps (#181).
  await recomputeIssueSortKeys(collectionId, [created.id]);
  await recomputeStampSortKeys(collectionId, created.stampIds);
  return { id: created.id, stampIds: created.stampIds };
}

/**
 * Add a catalog-number range of stamps to an existing issue (#219) — the post-creation
 * equivalent of {@link createIssue}'s `autoCreateStamps` (#70). New stamps are appended as
 * additional root nodes in the issue's own area, alongside anything already there. The
 * generated numbers and per-vendor spans are prepared by the caller (same generation as
 * creation); duplicate-catalog enforcement (#85) also happens in the action layer.
 *
 * `sizePresetId` (#807; ADR-0048) puts that preset's pair on every stamp the call creates, in the
 * creating transaction — see `getStampSizePresetPair` for why this is not `applyStampSizePreset`.
 * Only stamps created here are sized: a catalog number that duplicates one already held still makes
 * a **new** stamp in a warning collection and makes nothing in a blocking one, so no existing stamp
 * is ever reached. The preset is resolved before anything is written, so a preset from another
 * collection fails the whole add rather than leaving an unsized range behind.
 *
 * Answers the created stamps' ids, in the order the numbers were generated.
 */
export async function addStampRangeToIssue(
  ownerId: string,
  collectionId: string,
  issueId: string,
  input: AutoCreateStampsInput,
  options: {
    maxStamps?: number;
    sizePresetId?: string | null;
    /** The checklist the run joins instead of the issue's first (#1520). */
    checklistId?: string | null;
  } = {}
): Promise<string[]> {
  const { collectionId: issueCollection, collectionAreaId } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);
  assertAutoCreateInput(input, options.maxStamps);
  const size = options.sizePresetId
    ? await getStampSizePresetPair(collectionId, options.sizePresetId)
    : null;

  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    select: { year: true },
  });

  const stampIds = await prisma.$transaction((tx) =>
    createRangeStamps(tx, {
      collectionId,
      areaId: collectionAreaId,
      issueId,
      issuedYear: issue?.year ?? null,
      input,
      size,
      checklistId: options.checklistId,
    })
  );
  await recomputeStampSortKeys(collectionId, stampIds);
  return stampIds;
}

/**
 * Add a run of **variants** under one base stamp (#722) — {@link addStampRangeToIssue} one level
 * down. The numbers are prepared by the caller (`parseVariantNumberSpec`, which understands both
 * `240a-240f` and the bare `a-f`), and every stamp created carries the same subtype, the way the
 * single add dialog classifies one child at a time.
 *
 * The base stamp must be a member of `issueId`, the issue every tree operation is scoped to: a
 * variant is filed where its parent is filed, and `IssueMember.sortOrder` is per-issue (#549).
 * Beyond that the children come out exactly as the single dialog leaves them — the parent's year
 * (#360), no name, no checklist entry — because it is the same stamp, typed once instead of six
 * times.
 *
 * Answers the created variants' ids, in the order the numbers were generated.
 */
export async function addVariantRangeToStamp(
  ownerId: string,
  collectionId: string,
  issueId: string,
  parentStampId: string,
  input: {
    catalogVendorId: string;
    /** Pre-generated catalog numbers, one per variant. */
    numbers: string[];
    /** The subtype every variant carries; the collection's default when null/omitted. */
    subtypeId?: string | null;
    /** What becomes of the base stamp's own catalogue prices when the run is its first variants
     *  (#1573) — see {@link settleUmbrellaPrices}. Omitted, they are kept, as before. */
    umbrellaPrices?: UmbrellaPricesPolicy;
    /** The base stamp's "can also be the main type" option, set with the run (#2877) — see
     *  {@link applyParentMainTypeOption}. Omitted, it is left alone. */
    parentCanBeMainType?: boolean;
  }
): Promise<{ stampIds: string[]; umbrellas: UmbrellaWithOwnPrices[] }> {
  const { collectionId: issueCollection, collectionAreaId } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);
  assertAutoCreateInput(
    { count: input.numbers.length, vendors: [{ catalogVendorId: input.catalogVendorId, numbers: input.numbers }] }
  );

  const parent = await prisma.stamp.findFirst({
    where: { id: parentStampId, collectionId },
    select: { id: true, issuedYear: true, issueMemberships: { where: { issueId }, select: { issueId: true } } },
  });
  if (!parent) throw new Error("Base stamp not found.");
  if (parent.issueMemberships.length === 0) {
    throw new Error("Base stamp is not a member of this issue.");
  }

  // The subtype the whole run carries, resolved once: the one chosen, or the collection's default
  // — {@link addStampToIssue}'s own rule for a child stamp.
  let subtypeId = input.subtypeId ?? null;
  if (subtypeId) {
    const sub = await prisma.stampSubtype.findFirst({
      where: { id: subtypeId, collectionId },
      select: { id: true },
    });
    if (!sub) throw new Error("Subtype not found in this collection.");
  } else {
    const def = await prisma.stampSubtype.findFirst({
      where: { collectionId, isDefault: true },
      select: { id: true },
    });
    subtypeId = def?.id ?? null;
  }

  const { stampIds, umbrellas } = await prisma.$transaction(async (tx) => {
    const umbrellas = (await wouldActAsVariant(tx, subtypeId, null))
      ? await settleUmbrellaPrices(
          tx,
          collectionId,
          [parentStampId],
          umbrellaPolicyWithMainType(input.umbrellaPrices, input.parentCanBeMainType)
        )
      : [];
    const stampIds = await createRangeStamps(tx, {
      collectionId,
      areaId: collectionAreaId,
      issueId,
      issuedYear: parent.issuedYear,
      input: {
        count: input.numbers.length,
        vendors: [{ catalogVendorId: input.catalogVendorId, numbers: input.numbers }],
      },
      parent: { stampId: parentStampId, subtypeId },
    });
    await applyParentMainTypeOption(tx, parentStampId, input.parentCanBeMainType);
    return { stampIds, umbrellas };
  });
  await recomputeStampSortKeys(collectionId, stampIds);
  return { stampIds, umbrellas };
}

/** A variant stored under a stamp, as the tree write needs it: {@link ExistingVariant} plus what
 *  is dated from it and where it stands in the issue's order. */
interface StoredVariant extends ExistingVariant {
  issuedYear: number | null;
  /** Whether the variant is a member of the tree's issue, which is what has an order (#549). */
  onIssue: boolean;
  children: StoredVariant[];
}

/**
 * Every variant under `rootStampId`, at any depth, numbered in `catalogVendorId` — each level in
 * the issue's order (#549), the way the grid and the stamp page read it (#618, #630): members by
 * `sortOrder`, then any variant filed on some other issue, each group by id.
 *
 * A variant on another issue is still read, because its number is still taken and a line naming
 * it must match it rather than make a second one.
 */
async function loadStoredVariants(
  collectionId: string,
  issueId: string,
  rootStampId: string,
  catalogVendorId: string
): Promise<StoredVariant[]> {
  const byParent = new Map<string, (StoredVariant & { sortOrder: number | null })[]>();
  const seen = new Set<string>([rootStampId]);
  let frontier = [rootStampId];
  while (frontier.length > 0) {
    const rows = await prisma.stamp.findMany({
      where: { collectionId, parentId: { in: frontier } },
      select: {
        id: true,
        parentId: true,
        subtypeId: true,
        issuedYear: true,
        catalogNumbers: { where: { catalogVendorId }, select: { number: true } },
        issueMemberships: { where: { issueId }, select: { sortOrder: true } },
      },
    });
    frontier = [];
    for (const r of rows) {
      // Nothing at the database level forbids a cycle; a stamp is read once whatever the data says.
      if (seen.has(r.id) || !r.parentId) continue;
      seen.add(r.id);
      frontier.push(r.id);
      const node = {
        stampId: r.id,
        number: r.catalogNumbers[0]?.number ?? null,
        subtypeId: r.subtypeId,
        issuedYear: r.issuedYear,
        onIssue: r.issueMemberships.length > 0,
        sortOrder: r.issueMemberships[0]?.sortOrder ?? null,
        children: [],
      };
      const list = byParent.get(r.parentId);
      if (list) list.push(node);
      else byParent.set(r.parentId, [node]);
    }
  }

  const levelOf = (parentId: string): StoredVariant[] =>
    (byParent.get(parentId) ?? [])
      .sort(
        (a, b) =>
          (a.sortOrder === null ? 1 : 0) - (b.sortOrder === null ? 1 : 0) ||
          (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
          a.stampId.localeCompare(b.stampId)
      )
      .map((v) => ({
        stampId: v.stampId,
        number: v.number,
        subtypeId: v.subtypeId,
        issuedYear: v.issuedYear,
        onIssue: v.onIssue,
        children: levelOf(v.stampId),
      }));
  return levelOf(rootStampId);
}

/** The stamp a tree is entered under, checked the way {@link addVariantRangeToStamp} checks it:
 *  in the collection, and a member of the issue every tree operation is scoped to. */
async function loadTreeBase(
  ownerId: string,
  collectionId: string,
  issueId: string,
  stampId: string,
  catalogVendorId: string
) {
  const { collectionId: issueCollection, collectionAreaId } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);
  const base = await prisma.stamp.findFirst({
    where: { id: stampId, collectionId },
    select: {
      id: true,
      issuedYear: true,
      catalogNumbers: { where: { catalogVendorId }, select: { number: true } },
      issueMemberships: { where: { issueId }, select: { issueId: true } },
    },
  });
  if (!base) throw new Error("Base stamp not found.");
  if (base.issueMemberships.length === 0) {
    throw new Error("Base stamp is not a member of this issue.");
  }
  return {
    collectionAreaId,
    issuedYear: base.issuedYear,
    baseNumber: base.catalogNumbers[0]?.number ?? "",
  };
}

/**
 * What the variant tree dialog (#1447) opens on: the stamp's number in the catalogue the tree is
 * numbered in, and every variant already under it, at any depth, in order.
 */
export async function getVariantTree(
  ownerId: string,
  collectionId: string,
  issueId: string,
  stampId: string,
  catalogVendorId: string
): Promise<{ baseNumber: string; variants: ExistingVariant[] }> {
  const { baseNumber } = await loadTreeBase(ownerId, collectionId, issueId, stampId, catalogVendorId);
  const strip = (v: StoredVariant): ExistingVariant => ({
    stampId: v.stampId,
    number: v.number,
    subtypeId: v.subtypeId,
    children: v.children.map(strip),
  });
  const stored = await loadStoredVariants(collectionId, issueId, stampId, catalogVendorId);
  return { baseNumber, variants: stored.map(strip) };
}

/**
 * Enter a stamp's whole variant tree at once, as indented text (#1447) — {@link
 * addVariantRangeToStamp} for a tree instead of one level.
 *
 * The text is **read here**, against the tree as stored, rather than trusting the preview the
 * dialog drew: which lines are new is a fact about stored stamps. Every line that names no stored
 * variant becomes one, numbered its parent's number plus its suffix, carrying the kind the preview
 * chose for it (`kinds`, by {@link variantPathKey}) or else the collection's default subtype — and
 * otherwise exactly what a variant from the single dialog is: filed under `issueId`, dated from its
 * parent (#360), no name, no checklist entry.
 *
 * **The lines' order is the variants' order** (#549): each level the text adds to, or reorders, is
 * stored in the order it reads. Nothing stored is renamed or deleted.
 *
 * **All or nothing**: any mistake in the text refuses the whole tree, and the write is one
 * transaction. Answers the created variants' ids, each after its parent.
 */
export async function addVariantTreeToStamp(
  ownerId: string,
  collectionId: string,
  issueId: string,
  stampId: string,
  input: {
    catalogVendorId: string;
    text: string;
    kinds?: Record<string, string>;
    /** What becomes of the own catalogue prices of every stored stamp the tree gives its first
     *  variant (#1573) — one answer for all of them. Omitted, they are kept, as before. */
    umbrellaPrices?: UmbrellaPricesPolicy;
  }
): Promise<string[]> {
  const { collectionAreaId, issuedYear, baseNumber } = await loadTreeBase(
    ownerId,
    collectionId,
    issueId,
    stampId,
    input.catalogVendorId
  );
  if (!baseNumber) {
    throw new Error("This stamp has no number in that catalogue, so a suffix has nothing to follow.");
  }
  const stored = await loadStoredVariants(collectionId, issueId, stampId, input.catalogVendorId);
  const tree = resolveVariantTree(input.text, stored, baseNumber);
  if (tree.problems.length > 0) {
    const [first] = tree.problems;
    throw new Error(`Line ${first.line}: ${first.message}`);
  }
  if (tree.created.length === 0) throw new Error("The text adds no variants.");

  // Every kind resolved before anything is written: a subtype of another collection refuses the
  // whole tree, and a variant with none takes the collection's default, as any new child does.
  const kinds = input.kinds ?? {};
  const chosen = [...new Set(tree.created.map((n) => kinds[n.key]).filter(Boolean))];
  if (chosen.length > 0) {
    const found = await prisma.stampSubtype.count({
      where: { collectionId, id: { in: chosen } },
    });
    if (found !== chosen.length) throw new Error("Subtype not found in this collection.");
  }
  const defaultSubtypeId =
    (
      await prisma.stampSubtype.findFirst({
        where: { collectionId, isDefault: true },
        select: { id: true },
      })
    )?.id ?? null;

  // The year and order each stored variant has, by id, for the write below.
  const storedById = new Map<string, StoredVariant>();
  const storedOrder = new Map<string, string[]>([[stampId, stored.map((v) => v.stampId)]]);
  const index = (level: StoredVariant[]) => {
    for (const v of level) {
      storedById.set(v.stampId, v);
      storedOrder.set(v.stampId, v.children.map((c) => c.stampId));
      index(v.children);
    }
  };
  index(stored);

  const createdIds = await prisma.$transaction(
    async (tx) => {
      // Parents are created before their children (`created` is in that order), so a new line's
      // parent always has an id by the time the line is written.
      const idByKey = new Map<string, string>();
      const yearByKey = new Map<string, number | null>();
      const ids: string[] = [];
      const parentOf = new Map<string, VariantTreeNode | null>();
      const walk = (parent: VariantTreeNode | null, level: VariantTreeNode[]) => {
        for (const node of level) {
          parentOf.set(node.key, parent);
          walk(node, node.children);
        }
      };
      walk(null, tree.roots);

      // A stored stamp this tree hangs a variant under — the base, or a variant already there — may
      // become an umbrella whose own prices would override its variants' (#1573). A new line's
      // parent is new too, and has no prices to ask about.
      const variantKinds = new Set(
        (
          await tx.stampSubtype.findMany({
            where: { collectionId, actsAsVariant: true },
            select: { id: true },
          })
        ).map((s) => s.id)
      );
      const gainingVariants = tree.created
        .filter((node) => variantKinds.has(kinds[node.key] || defaultSubtypeId || ""))
        .map((node) => {
          const parent = parentOf.get(node.key) ?? null;
          return parent ? parent.stampId : stampId;
        })
        .filter((id): id is string => id !== null);
      await settleUmbrellaPrices(tx, collectionId, gainingVariants, input.umbrellaPrices ?? "keep");

      for (const node of tree.created) {
        const parent = parentOf.get(node.key) ?? null;
        const parentId = parent ? (parent.stampId ?? idByKey.get(parent.key)) : stampId;
        if (!parentId) throw new Error("A variant's parent was not written.");
        const year = !parent
          ? issuedYear
          : parent.stampId
            ? (storedById.get(parent.stampId)?.issuedYear ?? null)
            : (yearByKey.get(parent.key) ?? null);
        const created = await tx.stamp.create({
          data: {
            collectionId,
            issuedYear: year,
            parentId,
            subtypeId: kinds[node.key] || defaultSubtypeId,
          },
          select: { id: true },
        });
        idByKey.set(node.key, created.id);
        yearByKey.set(node.key, year);
        ids.push(created.id);
      }

      await tx.stampCollectionArea.createMany({
        data: ids.map((id) => ({ stampId: id, collectionAreaId, isPrimary: true })),
      });
      await tx.stampCatalogNumber.createMany({
        data: tree.created.map((node) => ({
          stampId: idByKey.get(node.key) as string,
          catalogVendorId: input.catalogVendorId,
          number: node.number as string,
        })),
      });

      // Each level that changes is stored in the order it now reads, densely over the variants
      // this issue orders — `sortOrderAssignments`' own numbering, which is only ever read within
      // one level (#549). A variant filed on some other issue has no order here to write.
      const memberSortOrder = new Map<string, number>();
      for (const { children } of levelsToReorder(tree.roots, stampId, storedOrder)) {
        const ordered = children
          .filter((n) => (n.stampId ? storedById.get(n.stampId)?.onIssue : true))
          .map((n) => n.stampId ?? (idByKey.get(n.key) as string));
        for (const { stampId: id, sortOrder } of sortOrderAssignments(ordered)) {
          memberSortOrder.set(id, sortOrder);
        }
      }
      const createdSet = new Set(ids);
      await tx.issueMember.createMany({
        data: ids.map((id) => ({ issueId, stampId: id, sortOrder: memberSortOrder.get(id) ?? 0 })),
      });
      for (const [id, sortOrder] of memberSortOrder) {
        if (createdSet.has(id)) continue;
        await tx.issueMember.update({
          where: { issueId_stampId: { issueId, stampId: id } },
          data: { sortOrder },
        });
      }
      // The levels just renumbered are read by every checklist following the issue (#2208).
      await syncChecklistsToIssueOrder(tx, [issueId]);
      return ids;
    },
    { timeout: 60_000, maxWait: 10_000 }
  );
  await recomputeStampSortKeys(collectionId, createdIds);
  return createdIds;
}

export async function updateIssue(
  ownerId: string,
  collectionId: string,
  issueId: string,
  data: {
    name?: string | null;
    year?: number | null;
    catalogNumbers?: { catalogVendorId: string; firstNumber: string; lastNumber?: string | null }[];
    /** Per-vendor prefix overrides (#377); see {@link createIssue}. Passing an array replaces the
     * issue's whole set, so a vendor left out of it goes back to inheriting the area's prefix. */
    catalogPrefixes?: IssueCatalogPrefixInput[];
    /** Per-language `name` overrides (#295); see {@link createIssue}. */
    translations?: TranslationValueMap;
  }
): Promise<void> {
  const { collectionId: issueCollection } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.$transaction(async (tx) => {
    await tx.issue.update({
      where: { id: issueId },
      data: { name: data.name ?? null, year: data.year ?? null },
    });
    await syncIssueTranslations(tx, issueId, data.translations);
    if (data.catalogNumbers !== undefined) {
      await tx.issueCatalogNumber.deleteMany({ where: { issueId } });
      if (data.catalogNumbers.length > 0) {
        await tx.issueCatalogNumber.createMany({
          data: data.catalogNumbers.map((cn) => ({
            issueId,
            catalogVendorId: cn.catalogVendorId,
            firstNumber: cn.firstNumber,
            lastNumber: cn.lastNumber ?? null,
          })),
          skipDuplicates: true,
        });
      }
    }
    await writeIssueCatalogPrefixes(tx, issueId, data.catalogPrefixes);
  });
  if (data.catalogNumbers !== undefined) {
    await recomputeIssueSortKeys(collectionId, [issueId]);
  }
}

/**
 * Fill an issue's **empty** name / year and touch nothing else (#717).
 *
 * The CSV import's fill rule: a file may supply what an issue never had, and may never overwrite
 * what it has. {@link updateIssue} cannot express that — it is the edit dialog's write and replaces
 * the whole record, catalog ranges and prefixes included — so a "fill" through it would silently
 * blank an issue's numbering because the file's row said nothing about it.
 *
 * The emptiness test lives in the `where` clause rather than in a read before the write, so the
 * never-overwrite rule holds by construction rather than by how close together the two ran. A field
 * passed as null is simply not written: the file said nothing there.
 */
export async function fillIssueDetails(
  ownerId: string,
  collectionId: string,
  issueId: string,
  data: { name?: string | null; year?: number | null }
): Promise<void> {
  const { collectionId: issueCollection } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);
  const name = data.name?.trim() || null;
  if (name) {
    // An issue "has no name" when the column is null *or* blank — the same test the plan applied.
    await prisma.issue.updateMany({
      where: { id: issueId, OR: [{ name: null }, { name: "" }] },
      data: { name },
    });
  }
  if (data.year != null) {
    await prisma.issue.updateMany({ where: { id: issueId, year: null }, data: { year: data.year } });
  }
}

/**
 * Declared-range coverage suggestions for one issue: for each vendor whose member
 * stamps extend the issue's First–Last range, a proposal to widen it. Empty when
 * every declared range still covers its members. See {@link computeIssueRangeSuggestions}.
 */
export async function getIssueRangeSuggestions(
  ownerId: string,
  collectionId: string,
  issueId: string
): Promise<IssueRangeSuggestion[]> {
  const { collectionId: issueCollection } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);

  const [issue, vendors] = await Promise.all([
    prisma.issue.findUnique({
      where: { id: issueId },
      select: {
        catalogNumbers: { select: { catalogVendorId: true, firstNumber: true, lastNumber: true } },
        // The declared range is measured against the issue's **set**, which since #531 is its
        // checklists' stamps — a member on no checklist of this issue is the optional extra that
        // `requiredForCompleteness = false` used to mark. That column was selected here until #717
        // needed this function to work: it went away with #531, and Prisma rejects the query
        // outright, so every suggestion this ever offered was an exception the action swallowed.
        // Same leftover `moveStampNode` carried until #549's tests reached it.
        // The standard checklists only (#1617): the declared range is stored, and every reader of it —
        // the list row, the catalogue-number grid's recompute, a catalogue import — reads those.
        checklists: {
          where: { kind: "standard" },
          select: {
            stamps: {
              where: COUNTING_CHECKLIST_MEMBER,
              select: {
                stamp: { select: { catalogNumbers: { select: { catalogVendorId: true, number: true } } } },
              },
            },
          },
        },
      },
    }),
    prisma.catalogVendor.findMany({ where: { collectionId }, select: { id: true, abbreviation: true } }),
  ]);
  if (!issue) return [];
  const vendorAbbrev = new Map(vendors.map((v) => [v.id, v.abbreviation]));
  // Deduped: one stamp may sit on two of the issue's checklists (basic and specialized), and its
  // number would otherwise be listed twice as falling outside the declared range.
  const memberNumbers = new Map<string, { catalogVendorId: string; number: string }>();
  for (const checklist of issue.checklists) {
    for (const entry of checklist.stamps) {
      for (const cn of entry.stamp.catalogNumbers) {
        memberNumbers.set(`${cn.catalogVendorId} ${cn.number}`, cn);
      }
    }
  }
  return computeIssueRangeSuggestions(issue.catalogNumbers, [...memberNumbers.values()], vendorAbbrev);
}

/** Upsert a single vendor's declared First–Last range on an issue (used to apply a
 *  coverage suggestion without touching the issue's other vendor ranges). */
export async function setIssueCatalogRange(
  ownerId: string,
  collectionId: string,
  issueId: string,
  catalogVendorId: string,
  firstNumber: string,
  lastNumber: string | null
): Promise<void> {
  const { collectionId: issueCollection } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);
  const first = firstNumber.trim();
  if (!first) throw new Error("First catalog number is required.");
  const last = lastNumber?.trim() || null;
  // Guard the vendor belongs to this collection before writing.
  const vendor = await prisma.catalogVendor.findFirst({
    where: { id: catalogVendorId, collectionId },
    select: { id: true },
  });
  if (!vendor) throw new Error("Catalog vendor not found.");
  await prisma.issueCatalogNumber.upsert({
    where: { issueId_catalogVendorId: { issueId, catalogVendorId } },
    create: { issueId, catalogVendorId, firstNumber: first, lastNumber: last },
    update: { firstNumber: first, lastNumber: last },
  });
  // The vendor's First may be the primary catalog number driving this issue's sort key (#181).
  await recomputeIssueSortKeys(collectionId, [issueId]);
}

export async function deleteIssue(
  ownerId: string,
  collectionId: string,
  issueId: string,
  /** Refuse, inside the transaction, an issue that has any stamp (#2172): a caller that checked it
   *  empty must not take stamps added since. The screen deletes them with it. */
  options: { onlyIfEmpty?: boolean } = {}
): Promise<void> {
  const { collectionId: issueCollection } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);

  await prisma.$transaction(async (tx) => {
    const members = await tx.issueMember.findMany({
      where: { issueId },
      select: { stampId: true },
    });
    if (options.onlyIfEmpty && members.length > 0) throw new Error("The issue has stamps.");

    if (members.length > 0) {
      const stampIds = members.map((m) => m.stampId);
      const shared = await tx.issueMember.groupBy({
        by: ["stampId"],
        where: { stampId: { in: stampIds }, issueId: { not: issueId } },
      });
      const sharedIds = new Set(shared.map((s) => s.stampId));
      const exclusiveIds = stampIds.filter((id) => !sharedIds.has(id));

      if (exclusiveIds.length > 0) {
        await deleteStampsDepthFirst(tx, exclusiveIds);
      }
    }

    await tx.issue.delete({ where: { id: issueId } });
  });
}

async function deleteStampsDepthFirst(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  stampIds: string[]
): Promise<void> {
  const idSet = new Set(stampIds);
  const stamps = await tx.stamp.findMany({
    where: { id: { in: stampIds } },
    select: { id: true, parentId: true },
  });

  const childMap = new Map<string | null, string[]>();
  for (const s of stamps) {
    const parentKey = s.parentId && idSet.has(s.parentId) ? s.parentId : null;
    const list = childMap.get(parentKey) ?? [];
    list.push(s.id);
    childMap.set(parentKey, list);
  }

  const order: string[] = [];
  function visit(id: string) {
    for (const child of childMap.get(id) ?? []) visit(child);
    order.push(id);
  }
  for (const root of childMap.get(null) ?? []) visit(root);
  for (const id of stampIds) {
    if (!order.includes(id)) order.push(id);
  }

  for (const id of order) {
    await tx.stamp.delete({ where: { id } });
  }
}

export interface IssueDeletionPreview {
  totalMembers: number;
  exclusiveCount: number;
  sharedCount: number;
}

export async function previewIssueDeletion(
  ownerId: string,
  collectionId: string,
  issueId: string
): Promise<IssueDeletionPreview> {
  const { collectionId: issueCollection } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);

  const members = await prisma.issueMember.findMany({
    where: { issueId },
    select: { stampId: true },
  });

  if (members.length === 0) {
    return { totalMembers: 0, exclusiveCount: 0, sharedCount: 0 };
  }

  const stampIds = members.map((m) => m.stampId);
  const shared = await prisma.issueMember.groupBy({
    by: ["stampId"],
    where: { stampId: { in: stampIds }, issueId: { not: issueId } },
  });
  const sharedCount = shared.length;

  return {
    totalMembers: members.length,
    exclusiveCount: members.length - sharedCount,
    sharedCount,
  };
}

export interface AddStampData extends StampAttributeInput {
  name?: string | null;
  issuedDay?: number | null;
  issuedMonth?: number | null;
  issuedYear?: number | null;
  parentStampId?: string | null;
  // Child-only subtype classification (ADR-0010). For a child, `subtypeId` defaults
  // to the collection's default subtype when omitted; `actsAsVariantOverride` is the
  // tri-state per-stamp override (null = inherit from the subtype). Ignored for
  // top-level stamps, which stay unclassified.
  subtypeId?: string | null;
  actsAsVariantOverride?: boolean | null;
  /** Which of the issue's checklists the new stamp joins (#531). The sentinel
   *  {@link DEFAULT_CHECKLIST} stands for "the issue's first checklist, created from the issue's
   *  name if it has none" — what ticking *Required for completeness* meant before checklists
   *  existed, and what an issue being started from scratch needs. Empty = an optional extra. */
  checklistIds: string[];
  /** Colnect item-ID (#247), or null/omitted when unset. */
  colnectId?: string | null;
  /** Per-language `name` overrides (#296), keyed by ISO 639-1 code then field key. See
   * {@link syncStampTranslations}. */
  translations?: TranslationValueMap;
  catalogNumbers: { catalogVendorId: string; number: string }[];
  catalogPrices?: {
    catalogEditionId: string;
    conditionId: string;
    certificateStatusId: string | null;
    formatId?: string | null;
    /** Null exactly when {@link mark} is set (#1615). */
    price: string | null;
    mark?: CatalogPriceMark | null;
    currency: string;
  }[];
  /** What becomes of the parent's own catalogue prices when this child is its first variant
   *  (#1573) — see {@link settleUmbrellaPrices}. Omitted, they are kept, as before. */
  umbrellaPrices?: UmbrellaPricesPolicy;
  /** The parent's "can also be the main type" option, set with the new child (#2877) — see
   *  {@link applyParentMainTypeOption}. Omitted, or with no parent, it is left alone. */
  parentCanBeMainType?: boolean;
}

export async function addStampToIssue(
  ownerId: string,
  collectionId: string,
  issueId: string,
  data: AddStampData
): Promise<{ stampId: string }> {
  const { collectionId: issueCollection, collectionAreaId } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);
  await assertIssueFormatInCollection(collectionId, data.issueFormatId);

  if (data.parentStampId) {
    const parentMember = await prisma.issueMember.findUnique({
      where: { issueId_stampId: { issueId, stampId: data.parentStampId } },
    });
    if (!parentMember) {
      throw new Error("Parent stamp is not a member of this issue.");
    }
  }

  const result = await prisma.$transaction(async (tx) => {
    // Children carry a subtype (chosen or the collection default) and an optional
    // per-stamp actsAsVariant override; top-level stamps stay unclassified.
    let subtypeId: string | null = null;
    let actsAsVariantOverride: boolean | null = null;
    if (data.parentStampId) {
      subtypeId = data.subtypeId ?? null;
      if (subtypeId) {
        const sub = await tx.stampSubtype.findFirst({
          where: { id: subtypeId, collectionId },
          select: { id: true },
        });
        if (!sub) throw new Error("Subtype not found in this collection.");
      } else {
        const def = await tx.stampSubtype.findFirst({
          where: { collectionId, isDefault: true },
          select: { id: true },
        });
        subtypeId = def?.id ?? null;
      }
      actsAsVariantOverride = data.actsAsVariantOverride ?? null;
      // A variant child may make the parent an umbrella, whose own prices would then override the
      // value rolled up from its variants (#1573) — settled before the child is written.
      if (await wouldActAsVariant(tx, subtypeId, actsAsVariantOverride)) {
        await settleUmbrellaPrices(
          tx,
          collectionId,
          [data.parentStampId],
          umbrellaPolicyWithMainType(data.umbrellaPrices, data.parentCanBeMainType)
        );
      }
    }

    const stamp = await tx.stamp.create({
      data: {
        collectionId,
        name: data.name ?? null,
        issuedDay: data.issuedDay ?? null,
        issuedMonth: data.issuedMonth ?? null,
        issuedYear: data.issuedYear ?? null,
        parentId: data.parentStampId ?? null,
        subtypeId,
        actsAsVariantOverride,
        colnectId: data.colnectId || null,
        // The six catalogue attributes (#736) and the issue format (#2439); an unsupplied one is
        // simply not set.
        ...pickStampAttributeWrites(data),
        // A size accepted from a measurement records what it was measured with (#1443).
        ...(await stampSizeProfileWrite(tx, collectionId, null, data)),
      },
      select: { id: true },
    });

    await syncStampTranslations(tx, stamp.id, data.translations);

    if (data.parentStampId) {
      await applyParentMainTypeOption(tx, data.parentStampId, data.parentCanBeMainType);
    }

    await tx.stampCollectionArea.create({
      data: { stampId: stamp.id, collectionAreaId, isPrimary: true },
    });

    await tx.issueMember.create({
      data: { issueId, stampId: stamp.id, sortOrder: await nextIssueSortOrder(tx, issueId) },
    });

    // Every kind (#1617): a new stamp is on nothing yet, so there is no hidden place to keep, and
    // the form names only what it offered.
    await putStampOnChecklists(tx, collectionId, issueId, stamp.id, data.checklistIds, true);

    if (data.catalogNumbers.length > 0) {
      await tx.stampCatalogNumber.createMany({
        data: data.catalogNumbers.map((cn) => ({
          stampId: stamp.id,
          catalogVendorId: cn.catalogVendorId,
          number: cn.number,
        })),
        skipDuplicates: true,
      });
    }

    if (data.catalogPrices && data.catalogPrices.length > 0) {
      await tx.stampCatalogPrice.createMany({
        data: data.catalogPrices.map((cp) => ({
          stampId: stamp.id,
          catalogEditionId: cp.catalogEditionId,
          conditionId: cp.conditionId,
          certificateStatusId: cp.certificateStatusId,
          formatId: cp.formatId ?? null,
          price: cp.mark ? null : cp.price,
          mark: cp.mark ?? null,
          currency: cp.currency,
        })),
        skipDuplicates: true,
      });
    }

    return { stampId: stamp.id };
  });

  await recomputeStampSortKeys(collectionId, [result.stampId]);
  return result;
}

/**
 * Where a stamp joining this issue goes: past everything already in it (#549).
 *
 * One number for the whole issue rather than one per sibling group, because it only has to be past
 * the group the newcomer lands in and the issue-wide maximum is past every group at once. That is
 * also what makes it right for a stamp whose parent is picked *after* the position is taken.
 */
async function nextIssueSortOrder(
  tx: DbTransaction,
  issueId: string
): Promise<number> {
  const highest = await tx.issueMember.aggregate({
    where: { issueId },
    _max: { sortOrder: true },
  });
  return (highest._max.sortOrder ?? -1) + 1;
}

/**
 * Put one **sibling group** of an issue's stamp tree in the order given (#549) — the issue's root
 * stamps, or one parent's variants. The request names the whole group, and
 * {@link checkSiblingGroup} is what refuses anything else: a partial group would move a stamp past
 * a sibling the collector could not see.
 */
export async function reorderIssueMembers(
  ownerId: string,
  collectionId: string,
  issueId: string,
  orderedStampIds: string[]
): Promise<void> {
  const { collectionId: issueCollection } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);

  const members = await prisma.issueMember.findMany({
    where: { issueId },
    select: { stampId: true, stamp: { select: { parentId: true } } },
  });
  const check = checkSiblingGroup(
    members.map((m) => ({ stampId: m.stampId, parentId: m.stamp.parentId })),
    orderedStampIds
  );
  if (!check.ok) throw new Error(check.reason);

  await prisma.$transaction(async (tx) => {
    for (const { stampId, sortOrder } of sortOrderAssignments(orderedStampIds)) {
      await tx.issueMember.update({
        where: { issueId_stampId: { issueId, stampId } },
        data: { sortOrder },
      });
    }
    // Every checklist of the issue that follows it (#2208) reads in the new order.
    await syncChecklistsToIssueOrder(tx, [issueId]);
  });
}

export async function removeStampFromIssue(
  ownerId: string,
  collectionId: string,
  issueId: string,
  stampId: string
): Promise<void> {
  const { collectionId: issueCollection } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);
  await prisma.issueMember.delete({
    where: { issueId_stampId: { issueId, stampId } },
  });
}

/** What {@link moveStampNode} may also do, for a caller that asks (#2169). The screen asks for the
 *  checklist places (#2184), never a position. */
export interface MoveStampNodeOptions {
  /** Where the stamp lands among its siblings in the target issue's tree, 0-based — its sibling
   *  group there is renumbered densely around it. Omitted, it lands at the end, as on the screen. */
  position?: number;
  /** Carry the moved stamps' checklist places over: each leaves the source issue's checklists, and
   *  the stamp itself — with any variant that was on a standard checklist there — joins the target's
   *  first standard checklist, created from the issue's name when it has none. A checklist spanning
   *  issues is not the source issue's and keeps them. */
  moveChecklistPlaces?: boolean;
}

/** What a move did, for a caller that reports it. The screen ignores it. */
export interface MovedStampNode {
  /** The stamp and the variants that came with it, the stamp first. */
  stampIds: string[];
  /** Each source checklist the moved stamps left, with the ones that left it. Empty unless asked. */
  checklistsLeft: { checklistId: string; stampIds: string[] }[];
  /** The target checklist they joined, null unless asked. `created` when the move created it. */
  checklistJoined: { checklistId: string; created: boolean; stampIds: string[] } | null;
}

export async function moveStampNode(
  ownerId: string,
  collectionId: string,
  issueId: string,
  stampId: string,
  targetIssueId: string,
  options: MoveStampNodeOptions = {}
): Promise<MovedStampNode> {
  const { collectionId: issueCollection } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  const { collectionId: targetCollection } = await resolveIssueArea(targetIssueId);
  if (targetCollection !== collectionId) throw new Error("Target issue not found.");
  await assertCollectionOwner(ownerId, collectionId);

  // Collect the stamp and all its descendants that are members of this issue
  const allMembers = await prisma.issueMember.findMany({
    where: { issueId },
    // `requiredForCompleteness` was selected here until #549's tests reached this path: the column
    // went away with #531's checklists, the value was never read, and Prisma rejects the query.
    select: { stampId: true, stamp: { select: { parentId: true } } },
    // The tree's own order, so the subtree is collected — and renumbered in the target — the way its
    // variants stood here. Without it the rows came back in whatever order the plan gave (#2366).
    orderBy: [{ sortOrder: "asc" }, { stampId: "asc" }],
  });

  const memberSet = new Map(allMembers.map((m) => [m.stampId, m]));

  function collectSubtree(rootId: string): string[] {
    const ids: string[] = [rootId];
    for (const [sid, member] of memberSet) {
      if (member.stamp.parentId === rootId) {
        ids.push(...collectSubtree(sid));
      }
    }
    return ids;
  }

  const stampIds = collectSubtree(stampId);

  return prisma.$transaction(async (tx) => {
    // The subtree lands at the end of the target issue, keeping its own internal order (#549) —
    // arriving stamps are the newest members there, whatever position they held where they came
    // from, and a position is a statement about one issue's tree.
    const base = await nextIssueSortOrder(tx, targetIssueId);
    for (const [i, sid] of stampIds.entries()) {
      await tx.issueMember.update({
        where: { issueId_stampId: { issueId, stampId: sid } },
        data: { issueId: targetIssueId, sortOrder: base + i },
      });
    }

    // A position asked for (#2169) is one among the stamp's new siblings: the group it joined is
    // renumbered densely with it at that place, and every other group keeps its values.
    if (options.position !== undefined) {
      const members = await tx.issueMember.findMany({
        where: { issueId: targetIssueId },
        select: { stampId: true, sortOrder: true, stamp: { select: { parentId: true } } },
        orderBy: [{ sortOrder: "asc" }, { stampId: "asc" }],
      });
      const orderable = members.map((m) => ({ stampId: m.stampId, parentId: m.stamp.parentId }));
      const ids = new Set(orderable.map((m) => m.stampId));
      const moving = orderable.find((m) => m.stampId === stampId)!;
      const parent = moving.parentId && ids.has(moving.parentId) ? moving.parentId : null;
      const group = siblingsOf(orderable, parent).map((m) => m.stampId).filter((id) => id !== stampId);
      group.splice(Math.max(0, Math.min(options.position, group.length)), 0, stampId);
      for (const { stampId: sid, sortOrder } of sortOrderAssignments(group)) {
        await tx.issueMember.update({
          where: { issueId_stampId: { issueId: targetIssueId, stampId: sid } },
          data: { sortOrder },
        });
      }
    }

    if (!options.moveChecklistPlaces) {
      await syncChecklistsToIssueOrder(tx, [issueId, targetIssueId]);
      return { stampIds, checklistsLeft: [], checklistJoined: null };
    }

    const places = await tx.checklistStamp.findMany({
      where: { stampId: { in: stampIds }, checklist: { collectionId, issueId } },
      select: { checklistId: true, stampId: true, checklist: { select: { kind: true } } },
    });
    const left = new Map<string, string[]>();
    for (const place of places) left.set(place.checklistId, [...(left.get(place.checklistId) ?? []), place.stampId]);
    await tx.checklistStamp.deleteMany({
      where: { stampId: { in: stampIds }, checklist: { collectionId, issueId } },
    });

    // The stamp itself always joins; a variant only when it was on a standard checklist of the
    // source — new variants join no checklist, so one that was on none stays on none (2026-10-25).
    const onStandard = new Set(places.filter((p) => p.checklist.kind === "standard").map((p) => p.stampId));
    const joining = stampIds.filter((sid) => sid === stampId || onStandard.has(sid));
    const existed = await tx.checklist.findFirst({
      where: { collectionId, issueId: targetIssueId, kind: "standard" },
      select: { id: true },
    });
    const checklistId = await ensureIssueChecklist(tx, collectionId, targetIssueId);
    const last = await tx.checklistStamp.aggregate({ where: { checklistId }, _max: { sortOrder: true } });
    const after = (last._max.sortOrder ?? -1) + 1;
    await tx.checklistStamp.createMany({
      data: joining.map((sid, i) => ({ checklistId, stampId: sid, sortOrder: after + i })),
      skipDuplicates: true,
    });
    // Both issues' trees changed; a checklist following either (#2208) reads it as it now stands —
    // the joining stamps where the target's tree has them, not at the end.
    await syncChecklistsToIssueOrder(tx, [issueId, targetIssueId]);
    return {
      stampIds,
      checklistsLeft: [...left].map(([id, ids]) => ({ checklistId: id, stampIds: ids })),
      checklistJoined: { checklistId, created: existed === null, stampIds: joining },
    };
  });
}

/**
 * Reassign a stamp to a different **parent** within its issue (#656) — or to no parent at all.
 *
 * #54 already moves a node between issues; this is the finer-grained correction beside it: a stamp
 * filed at the top level that turns out to be a sub-variant of another, or one filed under the wrong
 * base. Only its position in the tree changes. Its catalog numbers, its name and its subtype are
 * facts about the stamp, not about where it hangs, and its copies point at `stampId` — so every copy,
 * offer line and checklist entry it is named on stays exactly as it was.
 *
 * **Within one issue**, because that is the rule a parent already obeys: `addStampToIssue` refuses a
 * parent that is not a member of the issue, and `buildStampTree` makes a root of any member whose
 * parent is absent from it — so a cross-issue parent would leave the child rendering as a root in a
 * tree whose shape no longer said what the data does. Moving a node to another issue first, then
 * reparenting it there, is the two-step way to say that; each step is one intelligible change.
 *
 * The **subtree comes along**: children of the moved stamp are still its children, and reparenting is
 * a statement about one edge. Nothing is written to them.
 *
 * Everything derived from the tree — unknown-variant detection (#239), the headline-price rollup
 * (#238), checklist completeness (#133/#661) — is computed on **read**, off the very `parentId` this
 * writes. There is nothing to recompute afterwards: both the old parent and the new one answer
 * differently the moment the row lands, which is exactly why the derivations were never cached.
 */
export async function reparentStampNode(
  ownerId: string,
  collectionId: string,
  issueId: string,
  stampId: string,
  /** The stamp to file this one under, or null to take it back to the issue's top level. */
  parentStampId: string | null,
  /** What becomes of the new parent's own catalogue prices when this stamp is its first variant
   *  (#1573) — see {@link settleUmbrellaPrices}. Omitted, they are kept, as before. */
  umbrellaPrices: UmbrellaPricesPolicy = "keep"
): Promise<UmbrellaWithOwnPrices[]> {
  const { collectionId: issueCollection } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);

  if (parentStampId === stampId) throw new Error("A stamp cannot be its own parent.");

  const members = await prisma.issueMember.findMany({
    where: { issueId },
    select: {
      stampId: true,
      stamp: { select: { parentId: true, subtypeId: true, actsAsVariantOverride: true } },
    },
  });
  const byId = new Map(members.map((m) => [m.stampId, m.stamp]));
  const moving = byId.get(stampId);
  if (!moving) throw new Error("Stamp is not a member of this issue.");
  if (parentStampId && !byId.has(parentStampId)) {
    throw new Error("Parent stamp is not a member of this issue.");
  }
  if (moving.parentId === parentStampId) return [];

  // The cycle guard, walked **upwards** from the proposed parent: a parent that has this stamp
  // somewhere above it would be filed under its own descendant, and the tree would close into a ring
  // no reader could get out of. Climbing the ancestry answers it in one pass whatever the depth, and
  // it climbs through stamps outside the issue too — a chain leaving the issue and coming back is
  // still a chain. `seen` is the belt to that braces: a ring already in the data must not hang here.
  const seen = new Set<string>();
  let ancestorId = parentStampId;
  while (ancestorId) {
    if (ancestorId === stampId) throw new Error("A stamp cannot be moved under its own variant.");
    if (seen.has(ancestorId)) break;
    seen.add(ancestorId);
    const known = byId.get(ancestorId);
    ancestorId =
      known !== undefined
        ? known.parentId
        : ((
            await prisma.stamp.findFirst({
              where: { id: ancestorId, collectionId },
              select: { parentId: true },
            })
          )?.parentId ?? null);
  }

  return prisma.$transaction(async (tx) => {
    // A child carries a subtype and a top-level stamp does not (ADR-0010 §2a, the rule
    // `addStampToIssue` writes by). So a stamp arriving at a parent with none takes the collection
    // default, and one keeping the subtype it already has keeps it: that subtype is the collector's
    // own classification of this stamp, and re-deriving it would quietly discard it.
    let subtypeId = moving.subtypeId;
    if (parentStampId && !subtypeId) {
      subtypeId =
        (
          await tx.stampSubtype.findFirst({
            where: { collectionId, isDefault: true },
            select: { id: true },
          })
        )?.id ?? null;
    }
    // Arriving as a variant may make the new parent an umbrella, whose own prices would then
    // override the value rolled up from its variants (#1573) — settled before the edge is written.
    // Returned, as `addVariantRangeToStamp` returns them, for a caller that cannot ask (#2140).
    const umbrellas =
      parentStampId && (await wouldActAsVariant(tx, subtypeId, moving.actsAsVariantOverride))
        ? await settleUmbrellaPrices(tx, collectionId, [parentStampId], umbrellaPrices)
        : [];
    await tx.stamp.update({
      where: { id: stampId },
      data: { parentId: parentStampId, subtypeId },
    });
    // A stamp moved under another parent can join or split the variant trees a copy's candidate set
    // spans (#1651).
    await refreshCandidateCopiesTx(tx, collectionId);
    // It lands at the end of its new sibling group, the way an arriving stamp does (#549): the
    // position it held among its old siblings was a statement about that group, and there is no
    // reading of it that carries over to this one.
    await tx.issueMember.update({
      where: { issueId_stampId: { issueId, stampId } },
      data: { sortOrder: await nextIssueSortOrder(tx, issueId) },
    });
    // The tree reads differently down the page now (#2208).
    await syncChecklistsToIssueOrder(tx, [issueId]);
    return umbrellas;
  });
}

/** A catalog identity that both the source and target issue's stamps already carry —
 *  merging would place two stamps with the same number under one issue (#218, #85). */
export interface IssueMergeConflict {
  catalogVendorId: string;
  vendorAbbreviation: string;
  number: string;
  /** Display label, e.g. "Mi 200". */
  label: string;
}

export interface IssueMergePreview {
  sourceName: string | null;
  targetName: string | null;
  /** Stamp nodes that will be reassigned from source to target. */
  stampCount: number;
  /** Catalog-number collisions between the two issues' stamps (advisory, non-blocking). */
  conflicts: IssueMergeConflict[];
}

/** Catalog identities (vendor + number) shared by the source and target issues' member
 *  stamps. Both issues are expected to share an area, so a plain vendor+number match is
 *  the effective identity (prefix is area-derived). */
async function computeMergeConflicts(
  collectionId: string,
  sourceIssueId: string,
  targetIssueId: string
): Promise<IssueMergeConflict[]> {
  const [sourceNumbers, targetNumbers] = await Promise.all([
    prisma.stampCatalogNumber.findMany({
      where: { stamp: { issueMemberships: { some: { issueId: sourceIssueId } } } },
      select: { catalogVendorId: true, number: true },
    }),
    prisma.stampCatalogNumber.findMany({
      where: { stamp: { issueMemberships: { some: { issueId: targetIssueId } } } },
      select: { catalogVendorId: true, number: true },
    }),
  ]);

  const targetKeys = new Set(targetNumbers.map((n) => `${n.catalogVendorId}\u0000${n.number}`));
  const conflictKeys = new Map<string, { catalogVendorId: string; number: string }>();
  for (const n of sourceNumbers) {
    const key = `${n.catalogVendorId}\u0000${n.number}`;
    if (targetKeys.has(key)) {
      conflictKeys.set(key, { catalogVendorId: n.catalogVendorId, number: n.number });
    }
  }
  if (conflictKeys.size === 0) return [];

  const vendorIds = [...new Set([...conflictKeys.values()].map((c) => c.catalogVendorId))];
  const vendors = await prisma.catalogVendor.findMany({
    where: { id: { in: vendorIds }, collectionId },
    select: { id: true, abbreviation: true },
  });
  const abbrevById = new Map(vendors.map((v) => [v.id, v.abbreviation]));

  return [...conflictKeys.values()]
    .map((c) => {
      const abbreviation = abbrevById.get(c.catalogVendorId) ?? "";
      return {
        catalogVendorId: c.catalogVendorId,
        vendorAbbreviation: abbreviation,
        number: c.number,
        label: `${abbreviation} ${c.number}`.trim(),
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Summarize what merging `sourceIssueId` into `targetIssueId` would do (#218): how many
 * stamp nodes move and which catalog numbers collide between the two issues. Read-only —
 * drives the confirmation dialog before the irreversible merge.
 */
export async function previewIssueMerge(
  ownerId: string,
  collectionId: string,
  sourceIssueId: string,
  targetIssueId: string
): Promise<IssueMergePreview> {
  if (sourceIssueId === targetIssueId) throw new Error("Cannot merge an issue into itself.");
  const { collectionId: sourceCollection } = await resolveIssueArea(sourceIssueId);
  if (sourceCollection !== collectionId) throw new Error("Issue not found.");
  const { collectionId: targetCollection } = await resolveIssueArea(targetIssueId);
  if (targetCollection !== collectionId) throw new Error("Target issue not found.");
  await assertCollectionOwner(ownerId, collectionId);

  const [source, target, stampCount, conflicts] = await Promise.all([
    prisma.issue.findUnique({ where: { id: sourceIssueId }, select: { name: true } }),
    prisma.issue.findUnique({ where: { id: targetIssueId }, select: { name: true } }),
    prisma.issueMember.count({ where: { issueId: sourceIssueId } }),
    computeMergeConflicts(collectionId, sourceIssueId, targetIssueId),
  ]);

  return {
    sourceName: source?.name ?? null,
    targetName: target?.name ?? null,
    stampCount,
    conflicts,
  };
}

/**
 * Merge `sourceIssueId` into `targetIssueId` (#218): reassign every stamp node under the
 * source to the target and delete the now-empty source issue. Stamp tree structure is
 * preserved (each stamp keeps its `parentId`), so the source's root nodes become root
 * nodes of the target. Stamps already shared with the target keep their existing target
 * membership; their duplicate source membership is dropped when the source issue is
 * deleted (its `IssueMember` / `IssueCatalogNumber` rows cascade). Inventory items are
 * unaffected — they reference the stamp, which now belongs to the target. Irreversible.
 */
export async function mergeIssues(
  ownerId: string,
  collectionId: string,
  sourceIssueId: string,
  targetIssueId: string
): Promise<void> {
  if (sourceIssueId === targetIssueId) throw new Error("Cannot merge an issue into itself.");
  const { collectionId: sourceCollection } = await resolveIssueArea(sourceIssueId);
  if (sourceCollection !== collectionId) throw new Error("Issue not found.");
  const { collectionId: targetCollection } = await resolveIssueArea(targetIssueId);
  if (targetCollection !== collectionId) throw new Error("Target issue not found.");
  await assertCollectionOwner(ownerId, collectionId);

  const [sourceMembers, targetMembers] = await Promise.all([
    prisma.issueMember.findMany({
      where: { issueId: sourceIssueId },
      select: { stampId: true, sortOrder: true },
      orderBy: [{ sortOrder: "asc" }, { stampId: "asc" }],
    }),
    prisma.issueMember.findMany({ where: { issueId: targetIssueId }, select: { stampId: true } }),
  ]);
  const targetStampIds = new Set(targetMembers.map((m) => m.stampId));
  // Stamps not already in the target move over; stamps already shared with the target
  // keep that membership and their source row is cascade-deleted with the source issue.
  const stampIdsToMove = sourceMembers
    .map((m) => m.stampId)
    .filter((stampId) => !targetStampIds.has(stampId));

  await prisma.$transaction(async (tx) => {
    if (stampIdsToMove.length > 0) {
      // The source's stamps append after the target's, keeping the order they had among
      // themselves (#549) — the same rule moving a single node follows, applied to a whole issue.
      const base = await nextIssueSortOrder(tx, targetIssueId);
      for (const [i, stampId] of stampIdsToMove.entries()) {
        await tx.issueMember.update({
          where: { issueId_stampId: { issueId: sourceIssueId, stampId } },
          data: { issueId: targetIssueId, sortOrder: base + i },
        });
      }
    }
    await tx.issue.delete({ where: { id: sourceIssueId } });
    await syncChecklistsToIssueOrder(tx, [targetIssueId]);
  });
}

export interface IssueReferencedVendor {
  catalogVendorId: string;
  name: string;
  abbreviation: string;
}

/**
 * Distinct catalog vendors referenced by an issue — its own catalog numbers plus
 * every member stamp's catalog numbers. Used to warn, before moving the issue to a
 * different area, which vendors the target area does not surface (#156). Vendors are
 * collection-scoped, so the numbers stay valid after a move; this only drives the UI
 * warning about display coverage.
 */
export async function listIssueReferencedVendors(
  ownerId: string,
  collectionId: string,
  issueId: string
): Promise<IssueReferencedVendor[]> {
  const { collectionId: issueCollection } = await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);

  const [issueNumbers, memberNumbers] = await Promise.all([
    prisma.issueCatalogNumber.findMany({
      where: { issueId },
      select: { catalogVendorId: true },
    }),
    prisma.stampCatalogNumber.findMany({
      where: { stamp: { issueMemberships: { some: { issueId } } } },
      select: { catalogVendorId: true },
    }),
  ]);

  const vendorIds = new Set<string>([
    ...issueNumbers.map((n) => n.catalogVendorId),
    ...memberNumbers.map((n) => n.catalogVendorId),
  ]);
  if (vendorIds.size === 0) return [];

  const vendors = await prisma.catalogVendor.findMany({
    where: { id: { in: [...vendorIds] }, collectionId },
    select: { id: true, name: true, abbreviation: true },
    orderBy: { name: "asc" },
  });
  return vendors.map((v) => ({
    catalogVendorId: v.id,
    name: v.name,
    abbreviation: v.abbreviation,
  }));
}

/**
 * Move an issue (with its stamp tree) to a different collecting area (#156).
 *
 * The issue's `collectionAreaId` is updated and each member stamp's area tag
 * (`StampCollectionArea`) is re-pointed from the old area to the target: the target
 * link is upserted (carrying `isPrimary` from the old link) and the old-area link is
 * removed only when the stamp is not a member of another issue that stays in the old
 * area — so stamps shared across issues keep resolving in both places. Catalog numbers
 * are untouched (vendors are collection-scoped); the UI warns separately about vendors
 * the target area does not surface. No-ops when the issue is already in the target area.
 */
export async function moveIssueToArea(
  ownerId: string,
  collectionId: string,
  issueId: string,
  targetAreaId: string
): Promise<void> {
  const { collectionId: issueCollection, collectionAreaId: currentAreaId } =
    await resolveIssueArea(issueId);
  if (issueCollection !== collectionId) throw new Error("Issue not found.");
  await assertCollectionOwner(ownerId, collectionId);

  if (targetAreaId === currentAreaId) return;

  const targetArea = await prisma.collectionArea.findUnique({
    where: { id: targetAreaId },
    select: { collectionId: true, assignable: true },
  });
  if (!targetArea || targetArea.collectionId !== collectionId) {
    throw new Error("Target area not found.");
  }
  if (!targetArea.assignable) {
    throw new Error(
      "This is a grouping-only area and can't hold issues. Pick a specific area."
    );
  }

  const members = await prisma.issueMember.findMany({
    where: { issueId },
    select: {
      stampId: true,
      stamp: {
        select: {
          stampAreaLinks: {
            where: { collectionAreaId: currentAreaId },
            select: { isPrimary: true },
          },
        },
      },
    },
  });

  await prisma.$transaction(async (tx) => {
    await tx.issue.update({
      where: { id: issueId },
      data: { collectionAreaId: targetAreaId },
    });

    for (const m of members) {
      const oldLink = m.stamp.stampAreaLinks[0];
      const isPrimary = oldLink?.isPrimary ?? false;

      await tx.stampCollectionArea.upsert({
        where: {
          stampId_collectionAreaId: {
            stampId: m.stampId,
            collectionAreaId: targetAreaId,
          },
        },
        create: { stampId: m.stampId, collectionAreaId: targetAreaId, isPrimary },
        update: isPrimary ? { isPrimary: true } : {},
      });

      // Keep the old-area link if another issue that stays in the old area still
      // contains this stamp; otherwise the stamp fully follows the issue.
      const stillInOldArea = await tx.issueMember.count({
        where: {
          stampId: m.stampId,
          issueId: { not: issueId },
          issue: { collectionAreaId: currentAreaId },
        },
      });
      if (stillInOldArea === 0) {
        await tx.stampCollectionArea.deleteMany({
          where: { stampId: m.stampId, collectionAreaId: currentAreaId },
        });
      }
    }
  });
  // The issue and its re-tagged stamps changed area → their effective primary vendor, and thus
  // the sort key, may differ (#181).
  await recomputeIssueSortKeys(collectionId, [issueId]);
  await recomputeStampSortKeys(
    collectionId,
    members.map((m) => m.stampId)
  );
}
