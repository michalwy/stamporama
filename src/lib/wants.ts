import "server-only";
import { searchTextFilter } from "./search-fields";
import { catalogVendorWhere } from "./catalog-search-scope";
import { SERIES_FLAG_SELECT, stampCountsTowardsSeries } from "./issue-format-series";
import { COUNTING_CHECKLIST_MEMBER } from "./issue-format-series";
import { Prisma } from "@/generated/prisma/client";
import { prisma, type DbTransaction } from "./db";
import { COPY_CONDITION_WHERE } from "./condition-price-only";
import type { AreaFacet } from "./area-facets";
import { NOT_TRADED_AWAY } from "./trade-exit";
import { NOT_PIECE, PIECE } from "./multi-stamp";
import { NO_CANDIDATES } from "./candidate-set-predicates";
import { validateAcceptance, type AcceptanceInput } from "./acceptance";
import { copyDeliveryBucket, UNAVAILABLE_DELIVERY_STATES } from "./delivery-state";
import { subtypeLabel, VARIANT_FLAG_SELECT, type SubtypeLabel } from "./variant-classification";
import { sortPhotos, type PhotoSummary } from "./photos";
import {
  buildDescendantMap,
  buildEffectivePrimaryCatalogMap,
  getCollectionBaseCurrency,
  safeRateMap,
} from "./pricing";
import { makeFormatFactorLookup } from "./format-pricing";
import { wantCatalogRange, type WantCatalogRange } from "./want-valuation";
import {
  compareIssueGroups,
  issueGroupLabel,
  NO_ISSUE,
  type SortableIssueGroup,
} from "./issue-groups";
import { childIsVariant, isUnknownVariantStamp } from "./variant-classification";
import { loadChecklistVariantRollup, loadVariantChains } from "./checklist-variant-rollup";
import { wantDepthTargets, type WantDepth, type WantDepthTree } from "./want-depth-rules";
import type { WantSearchField } from "./want-search-fields";
import {
  wantMatchesCopy,
  acceptanceSetsEqual,
  wantPriorityFromRank,
  isWantPriority,
  WANT_PRIORITIES,
  WANT_PRIORITY_LABEL,
  WANT_PRIORITY_RANK,
  type ArrivingCopy,
  type WantAcceptance,
  type WantCandidateCopy,
  type WantPriority,
} from "./want-rules";
import { CHECKLIST_STAMP_ORDER } from "./checklists";
import { readYearFilter } from "./list-area-year-filter";
import { asChecklistKind, shownChecklistWhere, type ChecklistKind } from "./checklist-kind";
import { issueFormatStampWhere } from "./issue-format-filter";

// The priority vocabulary lives in the pure module, since the form and the list toolbar render it
// and this one is `server-only`. Re-exported here so a server caller has one import.
export { isWantPriority, WANT_PRIORITIES, WANT_PRIORITY_LABEL, WANT_PRIORITY_RANK };
export type { ArrivingCopy, WantPriority };

// The want list (#532; ADR-0032) — what the collector is *looking for*. Storage and reads; what a
// copy satisfies is the pure predicate in `want-rules.ts`, shared with every consumer so none of
// them can disagree about it.
//
// The one thing to keep in mind throughout: an acceptance set with **zero rows means "any"**, and a
// null *member* of the certificate or format set is a value of its own ("no certificate", "single").
// So `[]` and `[null]` are different answers everywhere below and neither may be normalized into
// the other.

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await prisma.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/** Resolve a want to its collection, so every write authorizes from the want id alone. */
async function resolveWantCollection(ownerId: string, wantId: string): Promise<string> {
  const row = await prisma.want.findUnique({
    where: { id: wantId },
    select: { collectionId: true, collection: { select: { ownerId: true } } },
  });
  if (!row || row.collection.ownerId !== ownerId) {
    throw new Error("Want not found or access denied.");
  }
  return row.collectionId;
}

// ── Reads ──────────────────────────────────────────────────────────────────

/** What the list row draws: the acceptance, plus enough of the stamp to say which one it is. */
export interface WantListItem {
  id: string;
  stampId: string;
  stampName: string | null;
  /** True when the want points at a base stamp that has variants — any of them would do. */
  unknownVariant: boolean;
  subtype: SubtypeLabel | null;
  issuedYear: number | null;
  /** The wanted stamp's issue format (#2439), drawn as its chip (#2441); null is an ordinary stamp. */
  issueFormatId: string | null;
  catalogNumbers: { catalogVendorId: string; number: string }[];
  colnectId: string | null;
  /** Area the stamp is primarily linked to, for resolving catalog-vendor display. */
  areaId: string | null;
  issueId: string | null;
  issueName: string | null;
  issueYear: number | null;
  /** Catalog-level photos of the wanted stamp (#137), front → back → extras. A want list is read
   *  to recognise a stamp on a dealer's table, so the picture is the point of the row. Metadata
   *  only; the bytes come from the collection-scoped serving route. */
  photos: PhotoSummary[];
  /**
   * What the catalogue says this want would cost — a **range**, because the acceptance sets stand
   * for a set of (condition, certificate, format) combinations and each has its own value. Null
   * when nothing the want accepts is priced. Only `listWantsPaginated` fills this: the intake
   * review and the edit form do not draw it, and it is the one figure on the row that costs a
   * pricing pass to work out.
   */
  catalogRange: WantCatalogRange | null;
  /** Empty = any condition. */
  conditionIds: string[];
  /** Empty = don't care; `null` is the "no certificate" member. */
  certificateStatusIds: (string | null)[];
  /** Empty = any format; `null` is the "single" member. */
  formatIds: (string | null)[];
  priority: WantPriority;
  notes: string | null;
  /** ISO-8601, or null while the want is open. */
  closedAt: string | null;
  createdAt: string;
  /** Copies of **the stamp**, whichever want they answer — the upgrade context: a mint-only want
   *  against a used copy in hand reads `1 held` here and `0 held` below, and both are true. */
  copies: WantCopyCounts;
  /** Copies that would satisfy **this** want. The only figure allowed to say *already on its way*:
   *  one is what stops the same stamp reading as an untouched gap at the next auction, and it must
   *  be about the want being looked at rather than about the stamp. */
  matchingCopies: WantCopyCounts;
}

/** The catalogue-price columns `RawCatalogPrice` is made of — the same select the stamps list uses,
 *  spelled once here so a want and a stamp are priced off identical rows. */
const CATALOG_PRICE_SELECT = {
  price: true,
  mark: true,
  currency: true,
  conditionId: true,
  certificateStatusId: true,
  formatId: true,
  catalogEdition: { select: { year: true, catalogNameId: true } },
} as const;

const WANT_SELECT = {
  id: true,
  stampId: true,
  closedAt: true,
  priority: true,
  notes: true,
  createdAt: true,
  conditions: { select: { conditionId: true } },
  certificateStatuses: { select: { certificateStatusId: true } },
  formats: { select: { formatId: true } },
  stamp: {
    select: {
      parentId: true,
      name: true,
      issuedYear: true,
      issueFormatId: true,
      catalogNumbers: { select: { catalogVendorId: true, number: true } },
      colnectId: true,
      stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
      photos: { select: { id: true, role: true, title: true, sortOrder: true } },
      variants: { select: VARIANT_FLAG_SELECT },
      subtype: { select: { name: true, isDefault: true } },
      issueMemberships: {
        orderBy: { issueId: "asc" },
        take: 1,
        select: { issue: { select: { id: true, name: true, year: true } } },
      },
    },
  },
} satisfies Prisma.WantSelect;

type WantRow = Prisma.WantGetPayload<{ select: typeof WANT_SELECT }>;

function toWantListItem(
  row: WantRow,
  copies: WantCopyCounts,
  matchingCopies: WantCopyCounts = NO_COPIES,
  catalogRange: WantCatalogRange | null = null
): WantListItem {
  const primaryLink = row.stamp.stampAreaLinks.find((l) => l.isPrimary);
  const firstIssue = row.stamp.issueMemberships[0]?.issue ?? null;
  return {
    id: row.id,
    stampId: row.stampId,
    stampName: row.stamp.name,
    unknownVariant: isUnknownVariantStamp(row.stamp),
    subtype: subtypeLabel(row.stamp),
    issuedYear: row.stamp.issuedYear,
    issueFormatId: row.stamp.issueFormatId,
    catalogNumbers: row.stamp.catalogNumbers,
    colnectId: row.stamp.colnectId,
    areaId: primaryLink?.collectionAreaId ?? row.stamp.stampAreaLinks[0]?.collectionAreaId ?? null,
    issueId: firstIssue?.id ?? null,
    issueName: firstIssue?.name ?? null,
    issueYear: firstIssue?.year ?? null,
    photos: row.stamp.photos
      .map((p) => ({
        id: p.id,
        // Stamps use the single `main` slot (#137); keep any known slot role, else it is an extra.
        role: (p.role === "main" || p.role === "front" || p.role === "back" ? p.role : null) as
          | "front"
          | "back"
          | "main"
          | null,
        title: p.title,
        sortOrder: p.sortOrder,
      }))
      .sort(sortPhotos),
    conditionIds: row.conditions.map((c) => c.conditionId),
    certificateStatusIds: row.certificateStatuses.map((c) => c.certificateStatusId),
    formatIds: row.formats.map((f) => f.formatId),
    priority: wantPriorityFromRank(row.priority),
    notes: row.notes,
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    copies,
    matchingCopies,
    catalogRange,
  };
}

/**
 * Copies of a wanted stamp, split by **where they physically are** (#532).
 *
 * One number was not enough. A want stays open until the collector closes it, which is right — but
 * a copy that has been *ordered* and not yet arrived then looks exactly like no copy at all, and the
 * same stamp coming up at the next auction reads as something still to chase. Splitting the figure
 * says the thing that was missing without inventing a state on the want or closing it early: you are
 * still looking for this, **and one is already on its way**.
 */
export interface WantCopyCounts {
  /** Sorted and filed — `delivered`. */
  held: number;
  /** Arrived but not yet sorted. Its own bucket rather than folded into `held`: it is the state a
   *  parcel sits in while it is being worked through, and "on the desk in a pile" is a different
   *  answer from "in the collection" to someone deciding whether to chase another one. */
  toSort: number;
  ordered: number;
  inTransit: number;
}

const NO_COPIES: WantCopyCounts = { held: 0, toSort: 0, ordered: 0, inTransit: 0 };

/** The four facts a copy is matched on, plus its id and where it is — what a per-want count needs.
 *  The id is carried so a surface **rendered on one copy** can leave that copy out of its own
 *  figures. */
interface CountedCopy extends WantCandidateCopy {
  itemId: string;
  deliveryState: string;
}

/** Every counted copy of these stamps, with the axes `wantMatchesCopy` reads. Bounded by the page's
 *  stamps, and the input to **both** figures below, so the per-stamp and per-want counts cannot be
 *  taken over different sets of copies. */
async function loadCountedCopies(
  collectionId: string,
  stampIds: string[]
): Promise<CountedCopy[]> {
  const ids = [...new Set(stampIds)];
  if (ids.length === 0) return [];
  const rows = await prisma.item.findMany({
    where: countedCopiesWhere(collectionId, ids),
    select: {
      id: true,
      stampId: true,
      conditionId: true,
      certificateStatusId: true,
      formatId: true,
      deliveryState: true,
    },
  });
  return rows.map(({ id, ...rest }) => ({ itemId: id, ...rest }));
}

/** Tally a set of copies into the three buckets. */
function tally(copies: CountedCopy[]): WantCopyCounts {
  const counts: WantCopyCounts = { ...NO_COPIES };
  for (const c of copies) counts[copyDeliveryBucket(c.deliveryState)] += 1;
  return counts;
}

/** The copies that count at all — `copy-counts.ts`'s exclusions exactly, so a want's badge and the
 *  inventory cannot disagree about what "having one" means. Sold, disposed of and
 *  never-usably-delivered copies are not counted anywhere here. */
function countedCopiesWhere(collectionId: string, stampIds: string[]): Prisma.ItemWhereInput {
  return {
    collectionId,
    stampId: { in: stampIds },
    saleLineItems: { none: {} },
    // Given to a partner is a third way of no longer having it (#644), read off the trade rather
    // than written on the copy — so the want list and the copies list cannot disagree about it.
    ...NOT_TRADED_AWAY,
    // A multi-stamp carrier answers no want (#745, ADR-0044 §3). A want for Mi 200 does not close
    // because a cover *bearing* Mi 200 arrived: the stamp is glued to a piece that will be sold
    // whole, so the gap the want names is still open.
    ...NOT_PIECE,
    // A copy with a candidate set answers no want (#1651, ADR-0065): it would only if every candidate
    // would, and a want names one stamp, matched exactly.
    ...NO_CANDIDATES,
    disposedAt: null,
    deliveryState: { notIn: [...UNAVAILABLE_DELIVERY_STATES] },
  };
}

/**
 * The split **per stamp**: everything the collection has of it, whichever want it does or does not
 * answer. Stamps with no copies at all are absent from the map.
 *
 * This is the *upgrade* figure. A mint-only want against a used copy in hand counts nothing per
 * want — the copy does not satisfy it — but "you already have one, just not that one" is exactly
 * what a collector standing at a dealer's table needs to know, and only this figure says it.
 */
export async function loadWantCopyCounts(
  collectionId: string,
  stampIds: string[]
): Promise<Map<string, WantCopyCounts>> {
  const result = new Map<string, WantCopyCounts>();
  const copies = await loadCountedCopies(collectionId, stampIds);
  for (const copy of copies) {
    const current = result.get(copy.stampId) ?? { ...NO_COPIES };
    current[copyDeliveryBucket(copy.deliveryState)] += 1;
    result.set(copy.stampId, current);
  }
  return result;
}

/** How the list narrows. Every field is optional; an absent one does not narrow. */
export interface WantListFilters {
  /** `open` (the list's subject) | `closed` | `all`. Defaults to `all` when unset. */
  status?: "open" | "closed" | "all";
  priorities?: WantPriority[];
  /** Wants that would take a copy in **any** of these conditions — an acceptance set that is empty
   *  ("any") matches every condition named, exactly as it does when a copy actually arrives. */
  conditionIds?: string[];
  /** The wanted stamp's issue format (#2440): any of these, `ORDINARY_STAMP_ISSUE_FORMAT` matching
   *  the stamps with none. Absent is every one. */
  issueFormatIds?: string[];
  /** The wanted stamp's own primary area, already expanded to descendants by the caller (#385). */
  areaIds?: string[];
  /** `"none"` is the no-year bucket; otherwise a numeric year string or a span of years (#2258),
   *  as `readYearFilter` reads it. Matched against the stamp's `issuedYear`, exactly as the stamps
   *  list matches it. */
  year?: string;
  /** One stamp's wants — what the stamp detail screen's card reads (#518). */
  stampId?: string;
  /** Exactly these wants — what the agent API reads back after writing them (#2981), so an answer
   *  carries the same tallies and catalogue range as `list_wants`. */
  wantIds?: string[];
  /** One issue's wants — what an expanded issue group reads its members with. `NO_ISSUE` is the
   *  wants whose stamp belongs to no issue, which an *absent* filter cannot ask for: absent means
   *  "any issue", the opposite question. Matches **any** membership, while a group is *counted* on
   *  the first — the same pair inventory's issue groups have carried since #172, and deliberately
   *  not a third rule. */
  issueId?: string;
  /** Free text over the stamp's name and catalog numbers, its issue's name, and the want's note. */
  search?: string;
  /** The catalog number parsed out of `search` by `parseCatalogSearch` (#146, #1261) — `3637` for
   *  `Mi SU 3637` — and the vendor when its abbreviation led the text. Only ever read alongside
   *  `search`, which they widen and never replace. */
  searchCatalogNumber?: string;
  searchCatalogVendorId?: string;
  /** The catalogues a catalogue number is searched in (#2529) — the collector's one shared choice;
   *  the typed prefix ({@link searchCatalogVendorId}) wins over it. Absent is every one. */
  searchCatalogScope?: string[];
  /** The fields {@link search} matches, when the collector has narrowed it beside the Want list's
   *  box (#2241); absent is every field. Only that box sends it. */
  searchFields?: WantSearchField[];
  /** {@link search} was typed in double quotes (#2545): a field must **equal** it rather than contain
   * it, letter case aside. Only the list's own routes set it. */
  searchExact?: boolean;
  offset?: number;
  pageSize?: number;
}

export interface PaginatedWantsResult {
  items: WantListItem[];
  /** The next page's offset as a string, or null at the end — the shape every list here uses. */
  nextCursor: string | null;
}

/**
 * The `where` behind both the page and the year facets, so a facet can never count a row the list
 * would not show. `omitYear` is what makes a facet say "how many rows would *this* year leave"
 * rather than "how many survive the year already picked" — the rule the stamps list follows.
 */
function buildWantListWhere(
  collectionId: string,
  filters: WantListFilters,
  omitYear = false
): Prisma.WantWhereInput {
  const where: Prisma.WantWhereInput = { collectionId };

  if (filters.stampId) where.stampId = filters.stampId;
  if (filters.wantIds) where.id = { in: filters.wantIds };

  if (filters.status === "open") where.closedAt = null;
  else if (filters.status === "closed") where.closedAt = { not: null };

  if (filters.priorities && filters.priorities.length > 0) {
    where.priority = { in: filters.priorities.map((p) => WANT_PRIORITY_RANK[p]) };
  }

  // "Would this want take a copy in one of these conditions?" — so a want with **no** conditions on
  // it qualifies, its empty set meaning "any" (ADR-0032 §1). Two branches ORed, not one `some`.
  if (filters.conditionIds && filters.conditionIds.length > 0) {
    where.OR = [
      { conditions: { none: {} } },
      { conditions: { some: { conditionId: { in: filters.conditionIds } } } },
    ];
  }

  const stamp: Prisma.StampWhereInput = {};
  if (filters.areaIds && filters.areaIds.length > 0) {
    // The stamp's own area link, the same one the row draws its catalog chips against. A stamp
    // linked to no area is outside every area's scope rather than inside all of them.
    stamp.stampAreaLinks = { some: { collectionAreaId: { in: filters.areaIds } } };
  }
  if (!omitYear && filters.year) {
    const { year, yearFrom, yearTo } = readYearFilter(filters.year);
    if (year !== undefined) stamp.issuedYear = year === "none" ? null : year;
    else if (yearFrom !== undefined || yearTo !== undefined)
      stamp.issuedYear = {
        ...(yearFrom !== undefined ? { gte: yearFrom } : {}),
        ...(yearTo !== undefined ? { lte: yearTo } : {}),
      };
  }
  if (filters.issueId) {
    stamp.issueMemberships =
      filters.issueId === NO_ISSUE ? { none: {} } : { some: { issueId: filters.issueId } };
  }
  // The wanted stamp's issue format (#2440). Its fragment may be an `OR` (an ordinary stamp beside a
  // real format); nothing else on `stamp` is one, so it merges in without colliding.
  const issueFormats = issueFormatStampWhere(filters.issueFormatIds);
  if (issueFormats) Object.assign(stamp, issueFormats);
  if (Object.keys(stamp).length > 0) where.stamp = stamp;

  const text = filters.search?.trim();
  if (text) {
    // Contained in a field, or — typed in double quotes (#2545) — equal to it.
    const contains = searchTextFilter(text, filters.searchExact);
    // The fields the collector ticked beside the box (#2241); absent is every one.
    const ticked = filters.searchFields ? new Set(filters.searchFields) : null;
    const on = (field: WantSearchField) => !ticked || ticked.has(field);
    const or: Prisma.WantWhereInput[] = [];
    if (on("note")) or.push({ notes: contains });
    if (on("stampName")) or.push({ stamp: { name: contains } });
    if (on("catalogNumber")) {
      // In the ticked catalogues only (#2529); a prefix typed with the number is read below.
      or.push({
        stamp: {
          catalogNumbers: {
            some: { number: contains, ...catalogVendorWhere(null, filters.searchCatalogScope) },
          },
        },
      });
      // Prefixed catalog numbers (#1261), on the Issues list's quick-search rule (#289): the raw text
      // of `Mi SU 3637` is never a substring of a stored `3637`, so the number parsed out of it — and
      // the vendor, when its abbreviation led — is matched as well. `contains`, like the rest of the
      // search, so `Fi BL31` still reaches a stored `BL31`.
      if (filters.searchCatalogNumber) {
        or.push({
          stamp: {
            catalogNumbers: {
              some: {
                number: searchTextFilter(filters.searchCatalogNumber, filters.searchExact),
                ...catalogVendorWhere(filters.searchCatalogVendorId, filters.searchCatalogScope),
              },
            },
          },
        });
      }
    }
    if (on("issueName")) {
      or.push({ stamp: { issueMemberships: { some: { issue: { name: contains } } } } });
    }
    // ANDed with the condition `OR` above rather than merged into it — two independent questions,
    // and one `OR` array holding both would make either alone enough to match.
    where.AND = [{ OR: or }];
  }
  return where;
}

/**
 * The list's order, and the reason each step is there.
 *
 * Open before closed — the list's subject is what is still being looked for. Then urgency, which the
 * stored rank puts in the right direction on its own. Then newest first, and finally `id`, because
 * an offset page over rows that tie is only stable if the order is total: without the last tiebreak
 * the same want can appear on two pages, or on none.
 */
const WANT_ORDER = [
  { closedAt: { sort: "asc", nulls: "first" } },
  { priority: "asc" },
  { createdAt: "desc" },
  { id: "desc" },
] satisfies Prisma.WantOrderByWithRelationInput[];

/**
 * One page of the want list.
 *
 * Paged on the server, unlike the address book it was first modelled on: a collection's contacts
 * are a few hundred at most, while a want list is a shopping list for a whole collecting plan and
 * runs to thousands. Every filter is therefore a `where` rather than a pass over rows already in
 * the browser, and the page carries only what the row draws.
 */
export async function listWantsPaginated(
  ownerId: string,
  collectionId: string,
  filters: WantListFilters = {}
): Promise<PaginatedWantsResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;

  const rows = await prisma.want.findMany({
    where: buildWantListWhere(collectionId, filters),
    select: WANT_SELECT,
    orderBy: WANT_ORDER,
    skip: offset,
    // One more than asked for, so "is there another page" needs no second count query.
    take: pageSize + 1,
  });
  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;

  // The copy badges, counted for this page's stamps only — the figures are per row, so a
  // collection-wide count would grow with the list while answering nothing extra.
  const stampIds = [...new Set(page.map((r) => r.stampId))];
  const [countedCopies, rangeByWant] = await Promise.all([
    loadCountedCopies(collectionId, stampIds),
    loadCatalogRanges(collectionId, page),
  ]);
  const copiesByStamp = new Map<string, CountedCopy[]>();
  for (const copy of countedCopies) {
    const list = copiesByStamp.get(copy.stampId);
    if (list) list.push(copy);
    else copiesByStamp.set(copy.stampId, [copy]);
  }

  return {
    items: page.map((r) => {
      const stampCopies = copiesByStamp.get(r.stampId) ?? [];
      const acceptance: WantAcceptance = {
        stampId: r.stampId,
        conditionIds: r.conditions.map((c) => c.conditionId),
        certificateStatusIds: r.certificateStatuses.map((c) => c.certificateStatusId),
        formatIds: r.formats.map((f) => f.formatId),
      };
      return toWantListItem(
        r,
        tally(stampCopies),
        tally(stampCopies.filter((c) => wantMatchesCopy(acceptance, c))),
        rangeByWant.get(r.id) ?? null
      );
    }),
    nextCursor: hasMore ? String(offset + pageSize) : null,
  };
}

/**
 * How many wants match, whatever a page holds (#712).
 *
 * Here rather than in the agent operation that needs it, beside the read it belongs with — the move
 * `countOffers` made for #711. It runs over `buildWantListWhere`, the *same* `where` the page and
 * the year facets already share, so a count that disagreed with the rows under it is not a thing
 * that can happen: `countItems`' own comment says such a count is worse than no count at all.
 *
 * The screen does not use it. The want list is cursor-scrolled and says *load more* rather than
 * *of N*, while `/api/v1` states the full `total` on every list (#706) — an agent handed
 * twenty-five rows and no total cannot tell a page from the whole want list, and answers
 * confidently about a slice.
 */
export async function countWants(
  ownerId: string,
  collectionId: string,
  filters: WantListFilters = {}
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  return prisma.want.count({ where: buildWantListWhere(collectionId, filters) });
}

/**
 * The catalogue range for one page of wants (#532), keyed by want id.
 *
 * Everything it loads is scoped to **the page**: the catalogue prices of the page's stamps and of
 * the descendant variants of the unknown-variant ones among them. The rest — the primary-catalog
 * map, the base currency, the format multipliers and the collection's dictionaries — is per
 * collection and loaded once, exactly as `listStampsPaginated` loads it for its own price column.
 * So a page of wants costs a page of stamps, not a query per row.
 */
async function loadCatalogRanges(
  collectionId: string,
  page: { id: string; stampId: string }[]
): Promise<Map<string, WantCatalogRange>> {
  const result = new Map<string, WantCatalogRange>();
  if (page.length === 0) return result;

  const stampIds = [...new Set(page.map((r) => r.stampId))];
  const [primaryCatalogByArea, baseCurrency, factorLookup, conditions, certificates, formats, stamps] =
    await Promise.all([
      buildEffectivePrimaryCatalogMap(collectionId),
      getCollectionBaseCurrency(collectionId),
      makeFormatFactorLookup(collectionId),
      prisma.stampCondition.findMany({ where: { collectionId, ...COPY_CONDITION_WHERE }, select: { id: true } }),
      prisma.certificateStatus.findMany({ where: { collectionId }, select: { id: true } }),
      prisma.stampFormat.findMany({ where: { collectionId }, select: { id: true } }),
      prisma.stamp.findMany({
        where: { id: { in: stampIds } },
        select: {
          id: true,
          parentId: true,
          catalogPrices: { select: CATALOG_PRICE_SELECT },
          stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
          variants: {
            select: {
              id: true,
              ...VARIANT_FLAG_SELECT,
              catalogPrices: { select: CATALOG_PRICE_SELECT },
            },
          },
          issueMemberships: { orderBy: { issueId: "asc" }, take: 1, select: { issueId: true } },
        },
      }),
    ]);

  // `null` is a member of these two — "no certificate" and "single" — not the absence of one.
  const dictionaries = {
    conditionIds: conditions.map((c) => c.id),
    certificateStatusIds: [null, ...certificates.map((c) => c.id)] as (string | null)[],
    formatIds: [null, ...formats.map((f) => f.id)] as (string | null)[],
  };

  const byStamp = new Map(stamps.map((s) => [s.id, s]));
  // Every currency that could contribute, fetched in one go rather than per row.
  const currencies = [
    ...new Set(
      stamps.flatMap((s) => [
        ...s.catalogPrices.map((p) => p.currency),
        ...s.variants.flatMap((v) => v.catalogPrices.map((p) => p.currency)),
      ])
    ),
  ];
  const rates = await safeRateMap(collectionId, baseCurrency, currencies);

  const wantsByStamp = new Map<string, string[]>();
  for (const row of page) {
    const list = wantsByStamp.get(row.stampId);
    if (list) list.push(row.id);
    else wantsByStamp.set(row.stampId, [row.id]);
  }

  // The acceptance is read back off the page's rows, which already carry it.
  const acceptanceByWant = new Map(
    (page as WantRow[]).map((r) => [
      r.id,
      {
        stampId: r.stampId,
        conditionIds: r.conditions.map((c) => c.conditionId),
        certificateStatusIds: r.certificateStatuses.map((c) => c.certificateStatusId),
        formatIds: r.formats.map((f) => f.formatId),
      },
    ])
  );

  for (const [stampId, wantIds] of wantsByStamp) {
    const stamp = byStamp.get(stampId);
    if (!stamp) continue;
    const areaId =
      stamp.stampAreaLinks.find((l) => l.isPrimary)?.collectionAreaId ??
      stamp.stampAreaLinks[0]?.collectionAreaId ??
      null;
    const issueId = stamp.issueMemberships[0]?.issueId ?? null;
    const valuationStamp = {
      unknownVariant: isUnknownVariantStamp(stamp),
      primaryCatalogNameId: areaId ? (primaryCatalogByArea.get(areaId) ?? null) : null,
      ownPrices: stamp.catalogPrices,
      variantPrices: stamp.variants.map((v) => ({ stampId: v.id, prices: v.catalogPrices })),
    };
    // The multiplier depends on the stamp's area and issue, not on the want, so it is bound once
    // per stamp and the pure half only ever asks it about a format.
    const factorFor = (formatId: string | null) =>
      factorLookup(formatId, areaId, issueId, null);

    for (const wantId of wantIds) {
      const acceptance = acceptanceByWant.get(wantId);
      if (!acceptance) continue;
      const range = wantCatalogRange(
        acceptance,
        valuationStamp,
        dictionaries,
        baseCurrency,
        rates,
        factorFor
      );
      if (range) result.set(wantId, range);
    }
  }
  return result;
}

// ── The Overview's open-wants tile (#651) ────────────────────────────────────

/** The open-wants gap as the Overview tile states it (#651): how much of the want list nothing in
 * hand satisfies, and what the catalogue says that gap is worth. */
export interface OpenWantGapSummary {
  baseCurrency: string;
  /** Open wants, whatever is held against them. */
  openCount: number;
  /** Open wants with **no acceptable copy in hand** — nothing in `held` or `to_sort` satisfies the
   * acceptance. A want is an acceptance criterion, not a disposition (ADR-0032): "open" alone only
   * means the collector has not closed it, while this is the count of real gaps. */
  gapCount: number;
  /** …of which a satisfying copy is already ordered or in transit — a gap being closed by a parcel,
   * which is a different answer from an untouched one to "should I be bidding on this". */
  onTheWayCount: number;
  /** Σ of the gap wants' catalogue ranges, min and max — a want accepts a *set* of combinations,
   * so the gap's size is a range, not a number (`wantCatalogRange`'s own reasoning). */
  gapMinBase: string;
  gapMaxBase: string;
  /** Gap wants inside the range vs. those whose accepted combinations carry no usable price —
   * counted apart, never zeroed, so a catalogue gap cannot shrink the stated one. */
  pricedGapCount: number;
  unpricedGapCount: number;
}

/**
 * One pass over every open want: the matching copies decide which wants are gaps, and only the
 * gaps are priced (`loadCatalogRanges` batches per stamp, so this costs one pricing pass, not one
 * per want).
 */
export async function openWantGapSummary(
  ownerId: string,
  collectionId: string
): Promise<OpenWantGapSummary> {
  await assertCollectionOwner(ownerId, collectionId);
  const [rows, baseCurrency] = await Promise.all([
    prisma.want.findMany({ where: { collectionId, closedAt: null }, select: WANT_SELECT }),
    getCollectionBaseCurrency(collectionId),
  ]);

  const countedCopies = await loadCountedCopies(collectionId, rows.map((r) => r.stampId));
  const copiesByStamp = new Map<string, CountedCopy[]>();
  for (const copy of countedCopies) {
    const list = copiesByStamp.get(copy.stampId);
    if (list) list.push(copy);
    else copiesByStamp.set(copy.stampId, [copy]);
  }

  const gaps: WantRow[] = [];
  let onTheWayCount = 0;
  for (const row of rows) {
    const acceptance: WantAcceptance = {
      stampId: row.stampId,
      conditionIds: row.conditions.map((c) => c.conditionId),
      certificateStatusIds: row.certificateStatuses.map((c) => c.certificateStatusId),
      formatIds: row.formats.map((f) => f.formatId),
    };
    const matching = (copiesByStamp.get(row.stampId) ?? []).filter((c) =>
      wantMatchesCopy(acceptance, c)
    );
    const buckets = tally(matching);
    // In hand is held **or** to-sort — a copy on the desk answers "have I got this" either way,
    // the same fold the want chip makes.
    if (buckets.held + buckets.toSort > 0) continue;
    gaps.push(row);
    if (buckets.ordered + buckets.inTransit > 0) onTheWayCount += 1;
  }

  const ranges = await loadCatalogRanges(collectionId, gaps);
  let minCents = 0;
  let maxCents = 0;
  let pricedGapCount = 0;
  for (const gap of gaps) {
    const range = ranges.get(gap.id);
    if (!range) continue;
    pricedGapCount += 1;
    minCents += Math.round(Number(range.minBase) * 100);
    maxCents += Math.round(Number(range.maxBase) * 100);
  }

  return {
    baseCurrency,
    openCount: rows.length,
    gapCount: gaps.length,
    onTheWayCount,
    gapMinBase: (minCents / 100).toFixed(2),
    gapMaxBase: (maxCents / 100).toFixed(2),
    pricedGapCount,
    unpricedGapCount: gaps.length - pricedGapCount,
  };
}

// ── The want marker on the catalogue lists (#532) ────────────────────────────

/** One open want, as a catalogue row's popover states it: the three axes already resolved to words,
 *  plus what the row's own chips would show. Resolved **here** rather than on the row because it
 *  needs the collection's dictionaries, which a catalogue row has no other reason to load — and
 *  because the two surfaces must not word one want two ways. */
export interface StampWantSummaryEntry {
  /** Each axis in the want list's own wording, "any …" included: a blank axis and an unanswered
   *  one look identical and mean opposite things (ADR-0032 §1). */
  conditions: string;
  certificate: string;
  format: string;
  priority: WantPriority;
  notes: string | null;
  /** The same want as **ids**, so a surface holding a concrete `(condition, certificate, format)` —
   *  an auction lot line, a copy — can ask `wantMatchesCopy` whether *this one* would satisfy it.
   *  The words above are for reading; this is for deciding, and both come off one row so the two
   *  answers cannot disagree. */
  acceptance: WantAcceptance;
  /** Copies that would satisfy **this** want, split by where they are — the figure that answers
   *  "am I already getting one of these?". Distinct from the stamp-wide count on the summary: a
   *  mint-only want reads `0 held` here while the stamp shows a used copy in hand, and both are
   *  true. Only this one may carry an *already on its way* claim. */
  copies: WantCopyCounts;
}

/** What a catalogue row says about being wanted: a count, a colour and the detail behind them. */
export interface StampWantSummary {
  openCount: number;
  /** The most urgent among the open wants — what the chip's colour states. A row carries one chip
   *  however many wants sit behind it, so it shows the loudest of them rather than an average. */
  topPriority: WantPriority;
  /** The wants themselves, most urgent first. Structured rather than pre-joined text: the chip
   *  opens a popover that draws them as the want list draws them, and a sentence cannot be laid
   *  out as chips. */
  entries: StampWantSummaryEntry[];
  /** Copies of **the stamp**, whichever want they do or do not answer — the upgrade context, and
   *  deliberately not the basis of any "on its way" claim, which belongs per want on the entries
   *  above. Carried here so the chip's popover can say both without conflating them. */
  copies: WantCopyCounts;
}

/**
 * The open wants of a page's stamps, keyed by stamp id. Stamps with none are absent from the map.
 *
 * Scoped to the ids handed in — the same call `loadStampCopyCounts` makes, and for the same reason:
 * this is a per-row badge, so a collection-wide read would grow with the catalogue while answering
 * nothing extra. Closed wants are left out: a marker on a catalogue row is there to say *this is
 * still being looked for*, and a settled one would keep saying it for ever.
 */
export async function loadStampWantSummaries(
  collectionId: string,
  stampIds: string[]
): Promise<Map<string, StampWantSummary>> {
  const context = await loadWantSummaryContext(collectionId, stampIds);
  const result = new Map<string, StampWantSummary>();
  for (const stampId of new Set(stampIds)) {
    const summary = buildStampWantSummary(context, stampId);
    if (summary) result.set(stampId, summary);
  }
  return result;
}

/**
 * The same marker for a page of **copies**, keyed by copy id — each one leaving *itself* out.
 *
 * A copy row shows this beside the very copy whose delivery state it would otherwise count, so
 * without the exclusion a purchase order reported *one in transit* about the row you were reading.
 * A figure that exists to say "something else is already coming" must not be satisfied by the thing
 * in front of you. Keyed per copy rather than per stamp because two copies of one stamp can sit on
 * one page, and each must leave out a different one.
 */
export async function loadItemWantSummaries(
  collectionId: string,
  items: { itemId: string; stampId: string }[]
): Promise<Map<string, StampWantSummary>> {
  const context = await loadWantSummaryContext(collectionId, items.map((i) => i.stampId));
  const result = new Map<string, StampWantSummary>();
  for (const item of items) {
    const summary = buildStampWantSummary(context, item.stampId, item.itemId);
    if (summary) result.set(item.itemId, summary);
  }
  return result;
}

/** Everything both readers above need, loaded once for the whole page. */
interface WantSummaryContext {
  wantsByStamp: Map<string, WantSummaryRow[]>;
  copiesByStamp: Map<string, CountedCopy[]>;
  conditionName: Map<string, string>;
  certificateName: Map<string, string>;
  formatName: Map<string, string>;
}

type WantSummaryRow = {
  stampId: string;
  priority: number;
  notes: string | null;
  conditions: { conditionId: string }[];
  certificateStatuses: { certificateStatusId: string | null }[];
  formats: { formatId: string | null }[];
};

async function loadWantSummaryContext(
  collectionId: string,
  stampIds: string[]
): Promise<WantSummaryContext> {
  const ids = [...new Set(stampIds)];
  const empty: WantSummaryContext = {
    wantsByStamp: new Map(),
    copiesByStamp: new Map(),
    conditionName: new Map(),
    certificateName: new Map(),
    formatName: new Map(),
  };
  if (ids.length === 0) return empty;

  const [wants, conditions, certificates, formats, countedCopies] = await Promise.all([
    prisma.want.findMany({
      where: { collectionId, closedAt: null, stampId: { in: ids } },
      orderBy: [{ priority: "asc" }, { createdAt: "desc" }],
      select: {
        stampId: true,
        priority: true,
        notes: true,
        conditions: { select: { conditionId: true } },
        certificateStatuses: { select: { certificateStatusId: true } },
        formats: { select: { formatId: true } },
      },
    }),
    prisma.stampCondition.findMany({
      where: { collectionId },
      select: { id: true, name: true, abbreviation: true },
    }),
    prisma.certificateStatus.findMany({ where: { collectionId }, select: { id: true, name: true } }),
    prisma.stampFormat.findMany({ where: { collectionId }, select: { id: true, name: true } }),
    loadCountedCopies(collectionId, ids),
  ]);
  if (wants.length === 0) return empty;

  const wantsByStamp = new Map<string, WantSummaryRow[]>();
  for (const w of wants) {
    const list = wantsByStamp.get(w.stampId);
    if (list) list.push(w);
    else wantsByStamp.set(w.stampId, [w]);
  }
  const copiesByStamp = new Map<string, CountedCopy[]>();
  for (const copy of countedCopies) {
    const list = copiesByStamp.get(copy.stampId);
    if (list) list.push(copy);
    else copiesByStamp.set(copy.stampId, [copy]);
  }

  return {
    wantsByStamp,
    copiesByStamp,
    conditionName: new Map(conditions.map((c) => [c.id, c.abbreviation || c.name])),
    certificateName: new Map(certificates.map((c) => [c.id, c.name])),
    formatName: new Map(formats.map((f) => [f.id, f.name])),
  };
}

/** One stamp's marker, optionally leaving one copy out of every figure. Null when nothing is
 *  wanted — the chip is absent rather than drawn empty. */
function buildStampWantSummary(
  context: WantSummaryContext,
  stampId: string,
  excludeItemId?: string
): StampWantSummary | null {
  const wants = context.wantsByStamp.get(stampId);
  if (!wants || wants.length === 0) return null;

  const stampCopies = (context.copiesByStamp.get(stampId) ?? []).filter(
    (c) => c.itemId !== excludeItemId
  );
  // An empty axis says "any" out loud: a blank one and an unanswered one look identical and mean
  // opposite things (ADR-0032 §1). `null` is each axis's own "none" value, never "any" (§3).
  const axis = <T extends string | null>(
    ids: T[],
    nameFor: (id: T) => string,
    anyLabel: string
  ): string => (ids.length === 0 ? anyLabel : ids.map(nameFor).join(", "));

  const entries: StampWantSummaryEntry[] = wants.map((w) => {
    const acceptance: WantAcceptance = {
      stampId,
      conditionIds: w.conditions.map((c) => c.conditionId),
      certificateStatusIds: w.certificateStatuses.map((c) => c.certificateStatusId),
      formatIds: w.formats.map((f) => f.formatId),
    };
    return {
      conditions: axis(
        acceptance.conditionIds,
        (id) => context.conditionName.get(id) ?? "?",
        "Any condition"
      ),
      certificate: axis(
        acceptance.certificateStatusIds,
        (id) => (id === null ? "No certificate" : (context.certificateName.get(id) ?? "?")),
        "Certificate: any"
      ),
      format: axis(
        acceptance.formatIds,
        (id) => (id === null ? "Single" : (context.formatName.get(id) ?? "?")),
        "Any format"
      ),
      priority: wantPriorityFromRank(w.priority),
      notes: w.notes,
      acceptance,
      // The same predicate the intake review and the lot-line ring use, so "already on its way"
      // and "this one would satisfy it" cannot disagree about one copy.
      copies: tally(stampCopies.filter((c) => wantMatchesCopy(acceptance, c))),
    };
  });

  return {
    openCount: entries.length,
    // The query is ordered by rank, so the first want of a stamp is already its loudest.
    topPriority: entries[0].priority,
    entries,
    copies: tally(stampCopies),
  };
}

// ── Issue groups (#532) ──────────────────────────────────────────────────────

/**
 * One row of the want list collapsed to the issue its wanted stamps belong to.
 *
 * The list stays **flat by default** and this is a view of it, not its shape. A want's subject is a
 * *stamp* and its acceptance criteria are per stamp — a key value wanted MNH with a certificate, the
 * rest "anything" — so an issue heading over rows whose terms differ is a heading that overstates.
 * The reading it does serve is the other one: after a whole-series add (§5b) or a gap generator run
 * (§6), twelve rows say the same thing twelve times, and "what is left of this series" is the
 * question being asked.
 */
export interface WantIssueGroupRow {
  /** Stable per-group key — the React key, and the value the members are read back with: an issue
   *  id, or `NO_ISSUE` for the wants whose stamp is in no issue. */
  key: string;
  /** Null is the issue-less bucket. */
  issueId: string | null;
  /** Ready-made label (`Chopin (1949)`), written by the shared `issueGroupLabel`. */
  label: string;
  issueName: string | null;
  issueYear: number | null;
  /** Still being looked for, under this group. */
  openCount: number;
  /** Every want recorded under it, open or closed — the denominator of `openCount`. */
  totalCount: number;
}

export interface PaginatedWantIssueGroupsResult {
  groups: WantIssueGroupRow[];
  nextCursor: string | null;
}

/**
 * The want list as one row per series (#532), for "how much of this set am I still after".
 *
 * Grouped **server-side**, for the reason inventory's issue groups are (#424): the list is
 * offset-paginated, and grouping in the browser would split a group at a page boundary and report
 * two half-counts.
 *
 * The figures are `open / total`, and both are counted with the panel's filters **minus the
 * open/closed one**. That is the year facets' rule and it is here for the same reason: "8 of 12" has
 * to mean the same thing whichever side of the status toggle you are looking from, and a
 * denominator that moved when you flipped to *Closed* would be a fraction of nothing in particular.
 * Which groups appear still obeys the status filter — a series whose wants are all closed is not
 * part of a list showing open ones — and because status narrows on `closedAt` alone, that follows
 * from the two counts without a second query.
 *
 * A want is reported under **one** issue, its stamp's first membership, the same one
 * `WantListItem.issueId` states. One answer per want, so the groups partition the list and their
 * counts add up to it.
 */
export async function listWantIssueGroups(
  ownerId: string,
  collectionId: string,
  filters: WantListFilters = {}
): Promise<PaginatedWantIssueGroupsResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;

  const rows = await prisma.want.findMany({
    // Every filter but the status, which the two counts below express instead.
    where: buildWantListWhere(collectionId, { ...filters, status: "all" }),
    select: {
      closedAt: true,
      stamp: {
        select: {
          issueMemberships: {
            orderBy: { issueId: "asc" },
            take: 1,
            select: {
              issue: { select: { id: true, name: true, year: true, primaryCatalogSortKey: true } },
            },
          },
        },
      },
    },
  });

  const groups = new Map<string, WantIssueGroupRow & SortableIssueGroup>();
  for (const row of rows) {
    const issue = row.stamp.issueMemberships[0]?.issue ?? null;
    const key = issue?.id ?? NO_ISSUE;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        issueId: issue?.id ?? null,
        label: issueGroupLabel(issue?.id ?? null, issue?.name ?? null, issue?.year ?? null),
        issueName: issue?.name ?? null,
        issueYear: issue?.year ?? null,
        catalogSortKey: issue?.primaryCatalogSortKey ?? null,
        openCount: 0,
        totalCount: 0,
      };
      groups.set(key, group);
    }
    group.totalCount += 1;
    if (row.closedAt === null) group.openCount += 1;
  }

  const status = filters.status ?? "all";
  const shown = [...groups.values()].filter((g) =>
    status === "open"
      ? g.openCount > 0
      : status === "closed"
        ? g.totalCount > g.openCount
        : g.totalCount > 0
  );

  // Read whole and paged in memory, as inventory's are: the reading order is the Issues list's own
  // and the counts are the point, and the set is bounded by how many issues a collection has
  // entered rather than by how many wants it holds. The order is total, so paging over it can
  // neither repeat nor skip a group.
  const ordered = shown.sort(compareIssueGroups);
  const page = ordered.slice(offset, offset + pageSize);
  return {
    // `catalogSortKey` is an ordering input, not something a row states — it is a denormalized
    // column, and the screen has the catalog numbers themselves.
    groups: page.map(({ key, issueId, label, issueName, issueYear, openCount, totalCount }) => ({
      key,
      issueId,
      label,
      issueName,
      issueYear,
      openCount,
      totalCount,
    })),
    nextCursor: offset + pageSize < ordered.length ? String(offset + pageSize) : null,
  };
}

/** One year facet: how many wants that year would leave, given every *other* filter. */
export interface WantYearFacet {
  /** null is the "no year" bucket. */
  year: number | null;
  count: number;
}

/**
 * The year facets, over the wanted stamps' own `issuedYear` — the same year the stamps list facets.
 *
 * A projection rather than a `groupBy`: the year lives on the related `Stamp`, which Prisma cannot
 * group by, and one nullable int per matching want is small enough that reaching for raw SQL would
 * cost more than it saves. Oldest first, "no year" last, as everywhere else (#703).
 */
export async function listWantYearFacets(
  ownerId: string,
  collectionId: string,
  filters: WantListFilters = {}
): Promise<WantYearFacet[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.want.findMany({
    where: buildWantListWhere(collectionId, filters, true),
    select: { stamp: { select: { issuedYear: true } } },
  });
  const counts = new Map<number | null, number>();
  for (const r of rows) {
    const y = r.stamp.issuedYear;
    counts.set(y, (counts.get(y) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([year, count]) => ({ year, count }))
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
 * Rows per area for the area rail's counts (#843), each area's **own** wants — the roll-up onto
 * parents is the client's (`rollUpAreaCounts`), where the subtree scope (#385) lives.
 *
 * The mirror of {@link listWantYearFacets}: that one drops the year and keeps the areas, this one
 * drops the area selection and keeps the year, so each row promises what selecting it would list.
 * With no year picked the two are counted over one `where` and an area's number is the sum of the
 * years drawn under it.
 *
 * A projection rather than a `groupBy`, for the same reason the year facets are one and one more
 * besides: the area lives on the related `Stamp`, through a link table Prisma cannot group a want
 * by. A want whose stamp is filed in two areas is counted in both — each of those areas would show
 * it, so the rail's numbers need not add up to the length of the list.
 */
export async function listWantAreaFacets(
  ownerId: string,
  collectionId: string,
  filters: WantListFilters = {}
): Promise<AreaFacet[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.want.findMany({
    where: buildWantListWhere(collectionId, { ...filters, areaIds: undefined }),
    select: { stamp: { select: { stampAreaLinks: { select: { collectionAreaId: true } } } } },
  });
  const counts = new Map<string, number>();
  for (const r of rows) {
    for (const link of r.stamp.stampAreaLinks) {
      counts.set(link.collectionAreaId, (counts.get(link.collectionAreaId) ?? 0) + 1);
    }
  }
  return [...counts.entries()].map(([areaId, count]) => ({ areaId, count }));
}

/** One want, for the edit form.
 *
 *  The copy counts come back **all zero, meaning "not asked"** — they are the list row's badges and
 *  cost a grouped count, which a single-want read has no reason to pay for. Nothing that calls this
 *  renders them; a surface that wants them should read the list. */
export async function getWant(ownerId: string, wantId: string): Promise<WantListItem> {
  await resolveWantCollection(ownerId, wantId);
  const row = await prisma.want.findUniqueOrThrow({ where: { id: wantId }, select: WANT_SELECT });
  return toWantListItem(row, NO_COPIES);
}

// ── Writes ─────────────────────────────────────────────────────────────────

/** The acceptance a create or an edit submits — {@link AcceptanceInput} under the name this module
 *  and its callers already use. It is stated in `acceptance.ts` rather than here because a named
 *  profile (#533) is defined over the very same three axes and validated by the same rule. */
export type WantAcceptanceInput = AcceptanceInput;

export interface WantInput extends WantAcceptanceInput {
  stampId: string;
  priority: WantPriority;
  notes: string | null;
}

/**
 * What the add form submits: one stamp **or** a whole checklist (#532).
 *
 * A collector looking for a series is looking for every stamp on it on the same terms, and entering
 * that twelve times over is the same work the lot intake's *whole set* button already removes. The
 * fan-out is the same shape `intakeStamps` has — one named checklist, expanded here — rather than a
 * `Want` that points at a set: a want is per stamp, because each is found, priced and closed on its
 * own day, and a set-shaped want could never be half met.
 */
export type WantCreateInput = Omit<WantInput, "stampId"> & {
  stampId?: string | null;
  checklistId?: string | null;
};

/** What a create did. `skipped` is only ever non-zero for a checklist fan-out. */
export interface WantCreateResult {
  created: number;
  /** Stamps on the checklist that already carried an **open** want, so nothing was written. */
  skipped: number;
  /** The wants written, in the order their stamps came off the checklist. */
  ids: string[];
}

/** The three acceptance tables, written as one replacement — see {@link WantAcceptanceInput}. */
async function writeAcceptance(
  tx: DbTransaction,
  wantId: string,
  acceptance: WantAcceptanceInput
): Promise<void> {
  await tx.wantCondition.deleteMany({ where: { wantId } });
  await tx.wantCertificateStatus.deleteMany({ where: { wantId } });
  await tx.wantFormat.deleteMany({ where: { wantId } });

  if (acceptance.conditionIds.length) {
    await tx.wantCondition.createMany({
      data: acceptance.conditionIds.map((conditionId) => ({ wantId, conditionId })),
    });
  }
  if (acceptance.certificateStatusIds.length) {
    await tx.wantCertificateStatus.createMany({
      data: acceptance.certificateStatusIds.map((certificateStatusId) => ({
        wantId,
        certificateStatusId,
      })),
    });
  }
  if (acceptance.formatIds.length) {
    await tx.wantFormat.createMany({
      data: acceptance.formatIds.map((formatId) => ({ wantId, formatId })),
    });
  }
}

/**
 * Add one want, or one per stamp of a checklist, all on the same terms.
 *
 * The fan-out skips a stamp that already carries an **open** want and reports how many — the
 * collector asked for the set, not for a second copy of what is already on the list, and saying so
 * is what stops *Add whole set* from reading as "nothing happened". It deliberately does **not**
 * skip stamps you already hold: unlike the completeness generator (§6), which turns *gaps* into
 * wants, this is the collector naming what they are after, and wanting a better copy of something
 * held is the ordinary case.
 */
export async function createWant(
  ownerId: string,
  collectionId: string,
  input: WantCreateInput
): Promise<WantCreateResult> {
  await assertCollectionOwner(ownerId, collectionId);

  let stampIds: string[];
  if (input.checklistId) {
    const checklist = await prisma.checklist.findFirst({
      where: { id: input.checklistId, collectionId },
      select: {
        name: true,
        // The wants come out in the order the set reads (#764).
        stamps: { where: COUNTING_CHECKLIST_MEMBER, select: { stampId: true }, orderBy: [...CHECKLIST_STAMP_ORDER] },
      },
    });
    if (!checklist) throw new Error("Checklist not found in this collection.");
    stampIds = [...new Set(checklist.stamps.map((s) => s.stampId))];
    if (stampIds.length === 0) throw new Error(`"${checklist.name}" has no stamps on it yet.`);
  } else if (input.stampId) {
    const stamp = await prisma.stamp.findFirst({
      where: { id: input.stampId, collectionId },
      select: { id: true },
    });
    if (!stamp) throw new Error("Stamp not found in this collection.");
    stampIds = [input.stampId];
  } else {
    throw new Error("Select a stamp or a whole set to add.");
  }

  const acceptance = await validateAcceptance(collectionId, input);
  const notes = input.notes?.trim() || null;

  // Only the fan-out defers to what is already there. A single-stamp add is an explicit act on one
  // stamp, and refusing it because a want exists would be the app overruling the collector.
  let targets = stampIds;
  let skipped = 0;
  if (input.checklistId) {
    const open = await prisma.want.findMany({
      where: { collectionId, closedAt: null, stampId: { in: stampIds } },
      select: { stampId: true },
    });
    const already = new Set(open.map((w) => w.stampId));
    targets = stampIds.filter((id) => !already.has(id));
    skipped = stampIds.length - targets.length;
  }
  if (targets.length === 0) return { created: 0, skipped, ids: [] };

  const ids = await prisma.$transaction(async (tx) => {
    const wants = await tx.want.createManyAndReturn({
      data: targets.map((stampId) => ({
        collectionId,
        stampId,
        priority: WANT_PRIORITY_RANK[input.priority],
        notes,
      })),
      select: { id: true },
    });
    for (const want of wants) {
      await writeAcceptance(tx, want.id, acceptance);
    }
    return wants.map((w) => w.id);
  });
  return { created: ids.length, skipped, ids };
}

export async function updateWant(
  ownerId: string,
  wantId: string,
  input: WantInput
): Promise<void> {
  const collectionId = await resolveWantCollection(ownerId, wantId);
  const stamp = await prisma.stamp.findFirst({
    where: { id: input.stampId, collectionId },
    select: { id: true },
  });
  if (!stamp) throw new Error("Stamp not found in this collection.");

  const acceptance = await validateAcceptance(collectionId, input);

  await prisma.$transaction(async (tx) => {
    await tx.want.update({
      where: { id: wantId },
      data: {
        stampId: input.stampId,
        priority: WANT_PRIORITY_RANK[input.priority],
        notes: input.notes?.trim() || null,
      },
    });
    await writeAcceptance(tx, wantId, acceptance);
  });
}

/**
 * Narrow a want's acceptance and nothing else (ADR-0032 §7) — the intake review's middle choice.
 *
 * Its own verb rather than a call to {@link updateWant}: narrowing is a *refinement of the record*
 * made while a copy is being taken in, and it must not be able to move the want to another stamp,
 * rewrite its price or reopen it as a side effect of a dialog whose subject is the arriving copy.
 */
export async function narrowWant(
  ownerId: string,
  wantId: string,
  acceptance: WantAcceptanceInput
): Promise<void> {
  const collectionId = await resolveWantCollection(ownerId, wantId);
  const validated = await validateAcceptance(collectionId, acceptance);
  await prisma.$transaction(async (tx) => {
    await writeAcceptance(tx, wantId, validated);
  });
}

/** Close a want — the collector saying it is met. Idempotent: the first close keeps its moment. */
export async function closeWant(ownerId: string, wantId: string): Promise<void> {
  await resolveWantCollection(ownerId, wantId);
  await prisma.want.updateMany({
    where: { id: wantId, closedAt: null },
    data: { closedAt: new Date() },
  });
}

export async function reopenWant(ownerId: string, wantId: string): Promise<void> {
  await resolveWantCollection(ownerId, wantId);
  await prisma.want.update({ where: { id: wantId }, data: { closedAt: null } });
}

export async function deleteWant(ownerId: string, wantId: string): Promise<void> {
  await resolveWantCollection(ownerId, wantId);
  await prisma.want.delete({ where: { id: wantId } });
}

// ── Intake review ──────────────────────────────────────────────────────────

/** An open want a copy could satisfy, with the copy that could. */
export interface WantMatchForCopy {
  itemId: string;
  want: WantListItem;
}

/**
 * The open wants each of these copies could satisfy (ADR-0032 §7).
 *
 * Read, never write. Closing, narrowing or leaving each one open is the collector's decision, and
 * that is the whole reason this exists as a separate call rather than as a hook inside intake.
 *
 * A **multi-stamp carrier** is dropped before the question is asked (#745, ADR-0044 §3): a cover
 * franked with Mi 200 among others satisfies no want for Mi 200, so offering to close one would be
 * offering to record something false. This is the one place the rule cannot ride on a `where` — the
 * caller describes the material rather than naming a query — so the copies it *does* name are looked
 * up by id. {@link findWantsMatching} beneath it is deliberately left alone: it is asked about a
 * counterparty's list too (#712), where there is no `Item` and nothing to look up.
 */
export async function findWantsSatisfiedBy(
  ownerId: string,
  collectionId: string,
  copies: ArrivingCopy[]
): Promise<WantMatchForCopy[]> {
  const eligible = await withoutCarriers(collectionId, copies);
  if (eligible.length === 0) return [];
  const matches = await findWantsMatching(
    ownerId,
    collectionId,
    eligible.map((copy) => ({ ...copy, key: copy.itemId }))
  );
  return matches.map(({ key, want }) => ({ itemId: key, want }));
}

/** The copies among these that are not multi-stamp carriers. Only the carriers are read back, so an
 *  ordinary intake — where there are none, a copy never being *born* one — costs one narrow query
 *  that returns nothing. A copy whose id names nothing in this collection is left in and refused by
 *  `findWantsMatching`'s own authorization, rather than being silently dropped here. */
async function withoutCarriers(
  collectionId: string,
  copies: readonly ArrivingCopy[]
): Promise<ArrivingCopy[]> {
  const ids = [...new Set(copies.map((copy) => copy.itemId))];
  if (ids.length === 0) return [];
  const carriers = await prisma.item.findMany({
    // …and the copies with a candidate set (#1651), which answer no want either.
    where: { collectionId, id: { in: ids }, OR: [PIECE, { candidateTrees: { gt: 0 } }] },
    select: { id: true },
  });
  if (carriers.length === 0) return [...copies];
  const excluded = new Set(carriers.map((row) => row.id));
  return copies.filter((copy) => !excluded.has(copy.itemId));
}

/** A key to ask about, with a handle the caller gets back so it can tell the answers apart. */
export interface WantMatchCandidate extends WantCandidateCopy {
  key: string;
}

/** One open want a candidate would satisfy, against the caller's own handle for it. */
export interface WantMatchForKey {
  key: string;
  want: WantListItem;
}

/**
 * The open wants each of these **keys** would satisfy — the body of {@link findWantsSatisfiedBy},
 * asked about material that is not a copy in this collection.
 *
 * **Extracted rather than written a second time** (#712). The intake review asks it of copies
 * arriving in the collector's hands; the agent API asks it of a counterparty's list, where there is
 * no `Item` and so no `itemId` to key by. **A second implementation is the thing to avoid**: the
 * rule is `wantMatchesCopy` and a second reading of it would let the agent and the intake review
 * disagree about what satisfies a want, with nothing ever going red over it. So the key becomes the
 * caller's, and `findWantsSatisfiedBy` passes its own `itemId` as one.
 *
 * Read, never write: closing, narrowing or leaving each want open is the collector's decision.
 */
export async function findWantsMatching(
  ownerId: string,
  collectionId: string,
  candidates: readonly WantMatchCandidate[]
): Promise<WantMatchForKey[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const stampIds = [...new Set(candidates.map((c) => c.stampId))];
  if (stampIds.length === 0) return [];

  const rows = await prisma.want.findMany({
    where: { collectionId, closedAt: null, stampId: { in: stampIds } },
    select: WANT_SELECT,
  });
  if (rows.length === 0) return [];

  const matches: WantMatchForKey[] = [];
  for (const row of rows) {
    const acceptance: WantAcceptance = {
      stampId: row.stampId,
      conditionIds: row.conditions.map((c) => c.conditionId),
      certificateStatusIds: row.certificateStatuses.map((c) => c.certificateStatusId),
      formatIds: row.formats.map((f) => f.formatId),
    };
    for (const candidate of candidates) {
      if (wantMatchesCopy(acceptance, candidate)) {
        // Counts all zero = not asked, as in `getWant` — the caller names the material it asked
        // about, not the pile behind it.
        matches.push({ key: candidate.key, want: toWantListItem(row, NO_COPIES) });
      }
    }
  }
  return matches;
}

// ── The completeness generator ─────────────────────────────────────────────

/**
 * Write one want per stamp, each on its own terms, skipping every stamp that already carries an
 * **open** want. Owner-authorized. Returns what it wrote and what it stepped over.
 *
 * The bulk write behind adopting a list of wishes kept somewhere else (#688). It is here rather than
 * beside its caller because a want is written in one place in this app — the acceptance rows go in
 * the same transaction as the wants, `createWant`'s own shape, so a failure halfway cannot leave a
 * batch of wants quietly meaning "anything".
 *
 * **Already wanted is any open want, not one on matching terms.** The generator below compares terms
 * because it is filling a *gap the collector defined*; this one is importing somebody else's list,
 * and a second want for a stamp already being looked for says nothing the first does not.
 *
 * Entries are grouped by their terms, so a pass over hundreds of rows is a handful of statements
 * rather than one transaction per row.
 */
export async function createWantsForStamps(
  ownerId: string,
  collectionId: string,
  entries: readonly { stampId: string; conditionIds?: readonly string[] }[],
  priority: WantPriority = "normal"
): Promise<{ created: number; alreadyWanted: number }> {
  await assertCollectionOwner(ownerId, collectionId);
  const byStamp = new Map<string, readonly string[]>();
  for (const entry of entries) {
    if (!byStamp.has(entry.stampId)) byStamp.set(entry.stampId, entry.conditionIds ?? []);
  }
  const stampIds = [...byStamp.keys()];
  if (stampIds.length === 0) return { created: 0, alreadyWanted: 0 };

  const open = await prisma.want.findMany({
    where: { collectionId, closedAt: null, stampId: { in: stampIds } },
    select: { stampId: true },
  });
  const already = new Set(open.map((w) => w.stampId));
  const targets = stampIds.filter((id) => !already.has(id));
  if (targets.length === 0) return { created: 0, alreadyWanted: already.size };

  // Grouped by terms: a pass over hundreds of rows carries at most a handful of distinct grades, so
  // this is a few statements rather than one transaction per want.
  const groups = new Map<string, string[]>();
  for (const stampId of targets) {
    const key = [...(byStamp.get(stampId) ?? [])].sort().join(",");
    const group = groups.get(key);
    if (group) group.push(stampId);
    else groups.set(key, [stampId]);
  }

  let created = 0;
  await prisma.$transaction(async (tx) => {
    for (const [key, ids] of groups) {
      const conditionIds = key ? key.split(",") : [];
      const wants = await tx.want.createManyAndReturn({
        data: ids.map((stampId) => ({
          collectionId,
          stampId,
          priority: WANT_PRIORITY_RANK[priority],
        })),
        select: { id: true },
      });
      created += wants.length;
      // Wide-open terms are the absence of rows, so a run that states no grade writes the wants
      // alone rather than a delete-and-insert against a table it just did not fill.
      if (conditionIds.length) {
        await tx.wantCondition.createMany({
          data: wants.flatMap((want) =>
            conditionIds.map((conditionId) => ({ wantId: want.id, conditionId }))
          ),
        });
      }
    }
  });
  return { created, alreadyWanted: already.size };
}

/** "Anything will do" — the terms the completeness card's own button has always written, and the
 *  bulk dialog's default. Every axis empty, which is what an empty set means everywhere here. */
const ANY_ACCEPTANCE: WantAcceptanceInput = {
  conditionIds: [],
  certificateStatusIds: [],
  formatIds: [],
};

/**
 * Which of `stampIds` are missing **on these terms**, and which of those the generator would write.
 *
 * The two rules of ADR-0032 §6, stated once so the read that *previews* a bulk add and the write
 * that performs it cannot disagree — and both read *through the terms*, because a generator that
 * can be asked for MNH has to answer the two questions about MNH:
 *
 * - **Missing** is "no counted copy the terms would take", judged by `wantMatchesCopy` — the same
 *   predicate the intake review runs, so a want and the copy that answers it cannot drift. With
 *   the terms wide open every copy matches, which is the original rule unchanged.
 * - **Already wanted** is an open want *with the same terms* (`acceptanceSetsEqual`), not any open
 *   want at all. A second wide-open want beside a wide-open one says nothing the first does not,
 *   and that is what the skip is for; a used-for-sale want beside a mint-for-me one is two
 *   different intents about one stamp, which ADR-0032 §1 makes a want *per terms* to express.
 *
 * A closed want still skips nothing: the collector closed it, and a gap that is back is real.
 *
 * **Held is read the way the completeness card reads it** (#661): a copy filed under a variant of
 * one of these stamps is a copy of it, so the counting set reaches below `stampIds` and each copy
 * is attributed back to the stamp it answers for. The button sits on that card and says *add what
 * is missing*; a gap that disagreed with the fraction above it would want a stamp the card had
 * just called held.
 */
async function wantGapForStamps(
  collectionId: string,
  stampIds: string[],
  acceptance: WantAcceptanceInput
): Promise<{ missing: string[]; toCreate: string[] }> {
  return (await wantGapsForChecklists(collectionId, [stampIds], acceptance))[0];
}

/**
 * {@link wantGapForStamps} for many checklists at once — the gap of each, read in **three queries
 * whatever their number** (#2664). A run over an area's issues holds hundreds of checklists, and a
 * query per checklist was the one-issue shape scaled past what a connection pool takes.
 *
 * Each list is still judged **as its own membership**: the rollup is loaded over the union, but a
 * held stamp is attributed through `memberFor` with that one list's members, so a `226yw` copy
 * answers the basic list's `226` and the specialised list's `226yw` exactly as it does when the
 * lists are read one at a time. Loading over the union only lengthens chains past stamps that are
 * members of no list being judged, which `memberFor` never reaches.
 */
async function wantGapsForChecklists(
  collectionId: string,
  lists: readonly string[][],
  acceptance: WantAcceptanceInput
): Promise<{ missing: string[]; toCreate: string[] }[]> {
  const distinct = lists.map((l) => [...new Set(l)]);
  const all = [...new Set(distinct.flat())];
  if (all.length === 0) return distinct.map(() => ({ missing: [], toCreate: [] }));
  const rollup = await loadChecklistVariantRollup(collectionId, all);

  const [copies, openWants] = await Promise.all([
    prisma.item.findMany({
      where: countedCopiesWhere(collectionId, rollup.countingStampIds),
      select: {
        stampId: true,
        conditionId: true,
        certificateStatusId: true,
        formatId: true,
      },
    }),
    prisma.want.findMany({
      where: { collectionId, closedAt: null, stampId: { in: all } },
      select: {
        stampId: true,
        conditions: { select: { conditionId: true } },
        certificateStatuses: { select: { certificateStatusId: true } },
        formats: { select: { formatId: true } },
      },
    }),
  ]);

  // The stamps holding a copy these terms would take — attributed to a member per list below.
  const held = new Set(
    copies
      .filter((c) => wantMatchesCopy({ ...acceptance, stampId: c.stampId }, c))
      .map((c) => c.stampId)
  );
  const wantedOnTheseTerms = new Set(
    openWants
      .filter((w) =>
        acceptanceSetsEqual(acceptance, {
          conditionIds: w.conditions.map((c) => c.conditionId),
          certificateStatusIds: w.certificateStatuses.map((c) => c.certificateStatusId),
          formatIds: w.formats.map((f) => f.formatId),
        })
      )
      .map((w) => w.stampId)
  );

  return distinct.map((ids) => {
    const members = new Set(ids);
    const satisfied = new Set<string>();
    for (const stampId of held) {
      const member = rollup.memberFor(stampId, members);
      if (member !== null) satisfied.add(member);
    }
    const missing = ids.filter((id) => !satisfied.has(id));
    return { missing, toCreate: missing.filter((id) => !wantedOnTheseTerms.has(id)) };
  });
}

/** Writes one want per stamp of a gap, all on the terms the gap was taken against, and reports what
 *  it did in the two numbers every caller says out loud: how many rows appeared, and how large the
 *  gap was. The acceptance rows go in the same transaction as the wants, `createWant`'s shape, so a
 *  failure halfway cannot leave a batch of wants meaning "anything" by accident. */
async function writeGeneratedWants(
  collectionId: string,
  gap: { missing: string[]; toCreate: string[] },
  acceptance: WantAcceptanceInput,
  /** One urgency for the whole run (#695). `normal` is the column's default and what the
   *  completeness card's plain button, which asks nobody anything, has always written. */
  priority: WantPriority = "normal"
): Promise<{ created: number; missing: number }> {
  const hasTerms =
    acceptance.conditionIds.length > 0 ||
    acceptance.certificateStatusIds.length > 0 ||
    acceptance.formatIds.length > 0;
  if (gap.toCreate.length > 0) {
    await prisma.$transaction(async (tx) => {
      const wants = await tx.want.createManyAndReturn({
        data: gap.toCreate.map((stampId) => ({
          collectionId,
          stampId,
          priority: WANT_PRIORITY_RANK[priority],
        })),
        select: { id: true },
      });
      // Wide-open terms are the absence of rows, so a whole-issue run on the default writes the
      // wants alone. The wants are new, so there is nothing to delete first, and each axis is one
      // statement over the whole run — a run over an area writes hundreds of wants (#2664), and a
      // statement per want would outlast the transaction.
      if (hasTerms) {
        if (acceptance.conditionIds.length) {
          await tx.wantCondition.createMany({
            data: wants.flatMap((w) =>
              acceptance.conditionIds.map((conditionId) => ({ wantId: w.id, conditionId }))
            ),
          });
        }
        if (acceptance.certificateStatusIds.length) {
          await tx.wantCertificateStatus.createMany({
            data: wants.flatMap((w) =>
              acceptance.certificateStatusIds.map((certificateStatusId) => ({
                wantId: w.id,
                certificateStatusId,
              }))
            ),
          });
        }
        if (acceptance.formatIds.length) {
          await tx.wantFormat.createMany({
            data: wants.flatMap((w) =>
              acceptance.formatIds.map((formatId) => ({ wantId: w.id, formatId }))
            ),
          });
        }
      }
    });
  }
  return { created: gap.toCreate.length, missing: gap.missing.length };
}

/**
 * Maps each checklist's stamps to the depth a run wants them at (#1240), batched over every
 * checklist of the issue — one tree read for the lot, whichever mode.
 *
 * `null` is **the checklist as listed**: no mapping at all. No dialog offers it; it is what the
 * agent's `find_checklist_gaps` reads, since a checklist's gap reported against its own size is a
 * statement about the checklist rather than a run of wants.
 *
 * *Main stamps* climbs the variant chains the completeness rollup already walks. *Variants* reads
 * the whole subtree below the listed stamps — `buildDescendantMap`, the price rollup's walk — and
 * keeps only the variant edges, so an umbrella is expanded into variants the checklist does not name
 * while a distinct entry under it is left alone. Which stamps come out is `wantDepthTargets`.
 */
async function mapChecklistsToDepth<T extends { stamps: { stampId: string }[] }>(
  collectionId: string,
  checklists: T[],
  depth: WantDepth | null
): Promise<Map<T, string[]>> {
  const listed = new Map(checklists.map((c) => [c, c.stamps.map((s) => s.stampId)] as const));
  if (depth === null) return listed;
  const ids = [...new Set([...listed.values()].flat())];
  if (ids.length === 0) return listed;

  let tree: WantDepthTree;
  if (depth === "main") {
    tree = { chains: await loadVariantChains(collectionId, ids), variantChildren: new Map() };
  } else {
    const descendants = await buildDescendantMap(collectionId, new Set(ids));
    const subtree = new Set(ids);
    for (const set of descendants.values()) for (const id of set) subtree.add(id);
    const rows = await prisma.stamp.findMany({
      where: { id: { in: [...subtree] }, collectionId },
      select: { id: true, parentId: true, ...VARIANT_FLAG_SELECT, ...SERIES_FLAG_SELECT },
      orderBy: [{ primaryCatalogSortKey: { sort: "asc", nulls: "last" } }, { name: "asc" }, { id: "asc" }],
    });
    const variantChildren = new Map<string, string[]>();
    for (const row of rows) {
      if (row.parentId === null || !childIsVariant(row) || !stampCountsTowardsSeries(row)) continue;
      const children = variantChildren.get(row.parentId);
      if (children) children.push(row.id);
      else variantChildren.set(row.parentId, [row.id]);
    }
    tree = { chains: new Map(), variantChildren };
  }
  return new Map(checklists.map((c) => [c, wantDepthTargets(listed.get(c)!, depth, tree)] as const));
}

/** One checklist of an issue as the bulk-add dialog needs it (#548): named, and carrying the stamp
 *  ids behind its two numbers so the client can union a *selection* of checklists — a stamp on two
 *  of them is one want, and counts alone cannot say that. */
export interface IssueWantGapChecklist {
  checklistId: string;
  name: string;
  /** Standard or specialised (#1617). */
  kind: ChecklistKind;
  /** Stamps of this checklist with no counted copy — at the run's depth (#1240), so under *variants*
   *  an umbrella's variants rather than the umbrella the checklist names. */
  missingStampIds: string[];
  /** The subset of {@link missingStampIds} carrying no open want — what pressing Add would write. */
  toCreateStampIds: string[];
}

/**
 * The gap of every checklist of one issue (#548), for the confirmation that precedes a bulk add.
 *
 * Read per checklist rather than over the issue's whole membership, because the collector chooses
 * *which goals* to shop for when an issue holds several (#531) — and an issue's optional extras are
 * on no checklist at all, so "every stamp of the issue" was never the right set to want.
 *
 * `depth` is the run's *main stamps* or *variants* (#1240); left out, each checklist is read as
 * listed (see {@link mapChecklistsToDepth}).
 */
export async function previewIssueMissingWants(
  ownerId: string,
  collectionId: string,
  /** Null reads the checklists that span issues (#1416) — one of which the dialog then narrows to. */
  issueId: string | null,
  acceptance: WantAcceptanceInput = ANY_ACCEPTANCE,
  depth: WantDepth | null = null,
  /** Whether the specialised checklists are offered too (#1617). The run itself names its checklists
   *  by id and takes them whatever their kind. */
  includeSpecialised = false
): Promise<IssueWantGapChecklist[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const terms = await validateAcceptance(collectionId, acceptance);
  const checklists = await prisma.checklist.findMany({
    where: { collectionId, issueId, ...shownChecklistWhere(includeSpecialised) },
    orderBy: { sortOrder: "asc" },
    select: { id: true, name: true, kind: true, stamps: { where: COUNTING_CHECKLIST_MEMBER, select: { stampId: true } } },
  });

  const targets = await mapChecklistsToDepth(collectionId, checklists, depth);
  // One gap query per checklist: an issue carries a handful of them, and the alternative — one
  // query over the union, split afterwards — is the same rows read once and attributed twice.
  return Promise.all(
    checklists.map(async (c) => {
      const gap = await wantGapForStamps(collectionId, targets.get(c)!, terms);
      return {
        checklistId: c.id,
        name: c.name,
        kind: asChecklistKind(c.kind),
        missingStampIds: gap.missing,
        toCreateStampIds: gap.toCreate,
      };
    })
  );
}

/**
 * The bulk add itself (#548): wants for what the named checklists of one issue are missing.
 *
 * The gap is recomputed here rather than taken from the preview the collector confirmed — a copy
 * that arrived while the dialog was open is a copy held — against the same `acceptance` the preview
 * stated its count for, since on these terms both halves of the gap are different questions than on
 * any other.
 *
 * Taken **per checklist and unioned**, the preview's own shape, rather than over the merged
 * membership. Which stamp a variant copy answers for is a question about one checklist's membership
 * (#661): asked of the union, a `226yw` copy would answer for the specialized list that names it
 * and leave the basic list's `226` looking missing, wanting a stamp two screens report as held.
 * Unioning the *gaps* keeps the old property that a stamp on two of them is wanted once — a shared
 * stamp is one id in either set.
 *
 * `priority` is stated by the collector too (#695) and applies to every want the run writes: going
 * after a set is one decision about urgency, not twelve, and leaving it out meant a bulk run landed
 * a dozen rows that then had to be re-prioritised one at a time on the list.
 *
 * `depth` is the depth the set is wanted at (#1240) and is mapped **per checklist, before the gap**,
 * so every rule above — held, already wanted on these terms, the union — is read over the stamps the
 * mode selects rather than the ones the checklist names. Under *variants* no stamp that has variants
 * is wanted; under *main stamps* no variant is. Left out, the checklists are read as listed, which
 * is what the preview does by default too, so a caller naming neither cannot see the two disagree.
 */
export async function createWantsForIssue(
  ownerId: string,
  collectionId: string,
  /** Null scopes the run to checklists that span issues (#1416): the same gap, the same write, for
   *  a set no one issue owns. */
  issueId: string | null,
  checklistIds: string[],
  acceptance: WantAcceptanceInput = ANY_ACCEPTANCE,
  priority: WantPriority = "normal",
  depth: WantDepth | null = null
): Promise<{ created: number; missing: number }> {
  await assertCollectionOwner(ownerId, collectionId);
  const terms = await validateAcceptance(collectionId, acceptance);
  const checklists = await prisma.checklist.findMany({
    // Scoped by issue as well as collection: a checklist id that belongs to another issue is not a
    // goal of the issue this was raised from, whoever sent it. Null matches only the checklists
    // spanning issues, so an issue's own cannot be reached through that door either.
    where: { collectionId, issueId, id: { in: checklistIds } },
    select: { id: true, stamps: { where: COUNTING_CHECKLIST_MEMBER, select: { stampId: true } } },
  });
  if (checklists.length === 0) {
    throw new Error(
      issueId === null ? "The checklist was not found." : "No checklist of this issue was selected."
    );
  }

  const targets = await mapChecklistsToDepth(collectionId, checklists, depth);
  const gaps = await Promise.all(
    checklists.map((c) => wantGapForStamps(collectionId, targets.get(c)!, terms))
  );
  const gap = {
    missing: [...new Set(gaps.flatMap((g) => g.missing))],
    toCreate: [...new Set(gaps.flatMap((g) => g.toCreate))],
  };
  return writeGeneratedWants(collectionId, gap, terms, priority);
}

/**
 * What a run over many issues would want (#2664) — the Issues list's *Add missing to want list*,
 * over every issue the list is showing.
 *
 * The one-issue add (#548) taken over a set of issues, each read the way that add reads it: its own
 * checklists, standard ones only unless the specialised are switched on (#1617), each mapped to the
 * run's depth (#1240) and its gap taken **as its own membership**, then unioned — so a stamp on two
 * checklists, or on the checklists of two issues, is one want. A checklist spanning issues (#1416)
 * belongs to none of them and is not read.
 *
 * The figures are what the dialog states before anything is written: the issues covered, those
 * with something missing, and those with no checklist to want from — counted, because an issue that
 * contributes nothing should be seen to, not silently skipped.
 */
export interface IssuesWantGap {
  issueCount: number;
  /** Issues with no checklist the run reads — none at all, or (switched off) only specialised ones. */
  issuesWithoutChecklist: number;
  /** Issues with at least one missing stamp, wanted already or not. */
  issuesWithGaps: number;
  /** Distinct stamps missing over the run. */
  missingStampIds: string[];
  /** The subset with no open want on these terms — what the run writes. */
  toCreateStampIds: string[];
}

async function issuesWantGap(
  collectionId: string,
  issueIds: readonly string[],
  terms: WantAcceptanceInput,
  depth: WantDepth,
  includeSpecialised: boolean
): Promise<IssuesWantGap> {
  const ids = [...new Set(issueIds)];
  const checklists =
    ids.length === 0
      ? []
      : await prisma.checklist.findMany({
          where: { collectionId, issueId: { in: ids }, ...shownChecklistWhere(includeSpecialised) },
          select: {
            id: true,
            issueId: true,
            stamps: { where: COUNTING_CHECKLIST_MEMBER, select: { stampId: true } },
          },
        });
  const targets = await mapChecklistsToDepth(collectionId, checklists, depth);
  const gaps = await wantGapsForChecklists(
    collectionId,
    checklists.map((c) => targets.get(c)!),
    terms
  );

  const withChecklist = new Set(checklists.map((c) => c.issueId));
  const withGaps = new Set(
    checklists.filter((_, i) => gaps[i].missing.length > 0).map((c) => c.issueId)
  );
  return {
    issueCount: ids.length,
    issuesWithoutChecklist: ids.filter((id) => !withChecklist.has(id)).length,
    issuesWithGaps: withGaps.size,
    missingStampIds: [...new Set(gaps.flatMap((g) => g.missing))],
    toCreateStampIds: [...new Set(gaps.flatMap((g) => g.toCreate))],
  };
}

/** The confirmation's figures for a run over many issues (#2664) — see {@link IssuesWantGap}. */
export async function previewIssuesMissingWants(
  ownerId: string,
  collectionId: string,
  issueIds: readonly string[],
  acceptance: WantAcceptanceInput = ANY_ACCEPTANCE,
  depth: WantDepth = "main",
  includeSpecialised = false
): Promise<IssuesWantGap> {
  await assertCollectionOwner(ownerId, collectionId);
  const terms = await validateAcceptance(collectionId, acceptance);
  return issuesWantGap(collectionId, issueIds, terms, depth, includeSpecialised);
}

/**
 * The run over many issues itself (#2664). The gap is **recomputed here**, as the one-issue add does
 * — the figure the collector confirmed is what they agreed to, not what is trusted — and written on
 * the one set of terms, priority and depth the dialog asked once for the whole run. An existing want
 * is never closed or changed; one already open on these terms is skipped, which is what makes a
 * second run create nothing.
 */
export async function createWantsForIssues(
  ownerId: string,
  collectionId: string,
  issueIds: readonly string[],
  acceptance: WantAcceptanceInput = ANY_ACCEPTANCE,
  priority: WantPriority = "normal",
  depth: WantDepth = "main",
  includeSpecialised = false
): Promise<{ created: number; missing: number }> {
  await assertCollectionOwner(ownerId, collectionId);
  const terms = await validateAcceptance(collectionId, acceptance);
  const gap = await issuesWantGap(collectionId, issueIds, terms, depth, includeSpecialised);
  return writeGeneratedWants(
    collectionId,
    { missing: gap.missingStampIds, toCreate: gap.toCreateStampIds },
    terms,
    priority
  );
}
