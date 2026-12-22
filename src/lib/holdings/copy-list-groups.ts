// The Copies list's grouped views (#3307, split out of `items.ts`): duplicate groups (#372), filing
// groups by location and by ref (#421), issue groups (#424) and their checklist completeness. Reads
// only, over the list's own filters (`copy-list.ts`).

import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { type CopyValuation } from "../valuation";
import { COPY_VALUATION_SELECT, copyValuationOf, valuateItemRows } from "../item-valuation";
import {
  isUnknownVariantCopy,
  isUnknownVariantStamp,
  subtypeLabel,
  VARIANT_FLAG_SELECT,
  type SubtypeLabel,
} from "../variant-classification";
import { ACROSS_TREES, NOT_ACROSS_TREES } from "../candidate-set-predicates";
import { MULTI_STAMP_GROUP_KEY, NOT_PIECE, PIECE, type MultiStampGroupRow } from "../multi-stamp";
import { CLOSED_OFFER_STATES } from "../offer-rules";
import {
  copyGroupKey,
  encodeCopyGroupKey,
  mixedAxes,
  DEFAULT_GROUP_AXES,
  type CopyGroupAxes,
  type CopyGroupKey,
} from "../copy-groups";
import { compareLocationGroups, locationGroupKey, type LocationGroupBy } from "../location-groups";
import {
  compareIssueGroups,
  issueGroupLabel,
  NO_ISSUE,
  type SortableIssueGroup,
} from "../issue-groups";
import { buildLocationPath } from "../location-path";
import { FIRST_ISSUE_MEMBERSHIP } from "./copies";
import {
  type IssueGroupCompleteness,
  type ItemListFiltersPaginated,
  buildItemWhere,
  readIssueGroupCompleteness,
  resolveLocationScope,
  withDerivedFilters,
} from "./copy-list";

// ── Duplicate groups (#372) ──────────────────────────────────────────────────

/** One row of the grouped Copies list: a bag of copies of one stamp (see `copy-groups.ts` for which
 * axes can split it, and why condition became one of them in #1537). Carries the stamp identity a
 * copy row shows, plus what the group adds — how many, in which conditions, how many are already
 * listed, and where its members disagree. */
export interface CopyGroupRow {
  /** Encoded {@link CopyGroupKey} + axes — the React key, and the token the row action expands. */
  key: string;
  stampId: string;
  stampName: string | null;
  unknownVariant: boolean;
  subtype: SubtypeLabel | null;
  issuedDay: number | null;
  issuedMonth: number | null;
  issuedYear: number | null;
  /** The group's stamp's issue format (#2439), drawn as its chip (#2441); null is an ordinary stamp. */
  issueFormatId: string | null;
  catalogNumbers: { catalogVendorId: string; number: string }[];
  colnectId: string | null;
  areaId: string | null;
  issueId: string | null;
  issueName: string | null;
  issueYear: number | null;
  /** Set only when the Condition axis joins the key (#1537). */
  conditionId: string | null;
  /** The conditions the members are in, each with how many — one entry whenever the Condition axis
   *  joins the key, and as many as there are when it does not. Most copies first, then the
   *  collection's own condition order, so `MNH ×2 · MH ×1` reads the same on every row. */
  conditions: CopyGroupCondition[];
  /** Set only when the Format axis joins the key; null both for "single" and for "not grouped on". */
  formatId: string | null;
  formatName: string | null;
  formatAbbreviation: string | null;
  /** Set only when the Certificate axis joins the key. */
  certificateStatusId: string | null;
  certificateStatusName: string | null;
  /** How many eligible copies the group holds. */
  count: number;
  /** How many of them already sit in a non-terminal offer (any platform) — `3 of 10 already
   * listed`. Informational: which are free *for a given platform* is the listing dialog's question,
   * and it asks the copies query with `notOfferedPlatformId`. */
  listedCount: number;
  /** Members disagree on an axis currently set to *any*. Derived, never stored: with the axis
   * joined to the key this cannot occur by construction. */
  mixedCondition: boolean;
  mixedFormat: boolean;
  mixedCertificate: boolean;
  /** The per-copy catalog value, when every member values identically — which every axis joined
   * guarantees for the catalogue, the key then being the key `valuateItemRows` is computed on,
   * unless members carry different fault reductions (#1560), which are the copy's own. Null when
   * the members disagree; {@link CopyGroupRow.valueVaries} tells that apart from "no members". */
  value: CopyValuation | null;
  valueVaries: boolean;
}

/** One of the conditions a duplicate group's members are in (#1537). */
export interface CopyGroupCondition {
  id: string;
  name: string;
  abbreviation: string;
  count: number;
}

export interface PaginatedCopyGroupsResult {
  groups: CopyGroupRow[];
  nextCursor: string | null;
  /** The multi-stamp bucket (#748), on the **last** page only and only when the filter holds a
   *  carrier — null everywhere else, so a list reading every page meets it exactly once, after the
   *  groups it is not one of. */
  multiStampGroup: MultiStampGroupRow | null;
}

/** The stamp identity a group row shows — the stamp half of {@link ITEM_LIST_SELECT}, resolved once
 * per page of groups rather than per member copy. */
const GROUP_STAMP_SELECT = {
  id: true,
  parentId: true,
  name: true,
  issuedDay: true,
  issuedMonth: true,
  issuedYear: true,
  issueFormatId: true,
  catalogNumbers: { select: { catalogVendorId: true, number: true } },
  colnectId: true,
  stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
  canBeMainType: true, variants: { select: VARIANT_FLAG_SELECT },
  subtype: { select: { name: true, isDefault: true } },
  issueMemberships: {
    ...FIRST_ISSUE_MEMBERSHIP,
    select: { issue: { select: { id: true, name: true, year: true } } },
  },
} satisfies Prisma.StampSelect;

/** Two valuations describing the same figure. Compared field by field rather than by identity —
 * the members are valued independently, so a group agrees when the *results* agree. */
function sameValuation(a: CopyValuation, b: CopyValuation): boolean {
  return (
    a.unpriced === b.unpriced &&
    a.mark === b.mark &&
    a.uncertain === b.uncertain &&
    a.amount === b.amount &&
    a.currency === b.currency &&
    a.baseAmountDisplay === b.baseAmountDisplay &&
    // The group's shared figure carries its fault reduction (#1560), so the members must agree on it
    // too, or the row would mark — or fail to mark — a figure some of them do not have.
    (a.faultReduction?.percent ?? null) === (b.faultReduction?.percent ?? null) &&
    // …and its value modifier (#2357), for the same reason, note included: the row names it.
    (a.valueModifier?.percent ?? null) === (b.valueModifier?.percent ?? null) &&
    (a.valueModifier?.amount ?? null) === (b.valueModifier?.amount ?? null) &&
    (a.valueModifier?.note ?? null) === (b.valueModifier?.note ?? null)
  );
}

/**
 * The Copies list collapsed to **one row per duplicate key** (#372). Grouping is computed here and
 * not in the client because the list is offset-paginated: a client-side grouping would split a
 * group across a page boundary and report two half-counts.
 *
 * Ordered **count descending**, then the key's own columns — deterministic under pagination, and
 * the order the feature exists for (biggest stack of duplicates first). Which axes join the key comes from
 * `axes`; the panel's own condition / format / certificate *filters* still narrow which copies are
 * grouped at all, since grouping and filtering answer different questions.
 *
 * The groups are computed over **exactly the filtered set** — no eligibility of its own (#692).
 * Until then a group was forced to *for sale, delivered, unsold*, the offer picker's eligibility,
 * because listing the group was the only thing a group was for; since #682 that question belongs to
 * the *selection* and not to the row, and the filing and issue groupings (#421/#424) never forced
 * anything. A grouping mode must not silently decide which copies are being looked at.
 *
 * The page's member copies are read once (bounded: a page of groups is a page of copies) and carry
 * three things at once — the counts, the mixed markers, and the valuation agreement — so no
 * per-group query exists.
 */
export async function listItemDuplicateGroups(
  ownerId: string,
  collectionId: string,
  filters: ItemListFiltersPaginated & { axes?: CopyGroupAxes } = {}
): Promise<PaginatedCopyGroupsResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const axes = filters.axes ?? DEFAULT_GROUP_AXES;
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;

  const locationIds = await resolveLocationScope(collectionId, filters);
  const filtered = await withDerivedFilters(
    collectionId,
    filters,
    buildItemWhere(collectionId, filters, locationIds)
  );

  // A duplicate group is keyed **on a stamp**, so a piece cannot be in one (#748, #2383; ADR-0044
  // §3, ADR-0079): filed under its leading stamp it would be counted as a duplicate of a stamp it is
  // not a copy of — a cover carrying one stamp as much as one carrying several. The pieces are
  // counted into one bucket of their own below instead. Narrowed here, once, so the group counts and
  // the member read that follows agree about it.
  const where = { AND: [filtered, NOT_PIECE] };

  // `by` is chosen at runtime from the axes, which Prisma's generic `groupBy` signature cannot
  // express — the alternative is four literal call sites of the same query.
  const by = [
    "stampId",
    ...(axes.condition ? ["conditionId"] : []),
    ...(axes.format ? ["formatId"] : []),
    ...(axes.certificate ? ["certificateStatusId"] : []),
  ];
  const grouped: {
    stampId: string;
    conditionId?: string;
    formatId?: string | null;
    certificateStatusId?: string | null;
  }[] =
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (collectionDb(collectionId).item.groupBy as any)({
      by,
      where,
      // Selected because it is what the ordering reads: biggest stack of duplicates first, then
      // every key column so the order is total and pagination cannot repeat or skip a group — the
      // stamp alone is not, once a split puts two groups of one stamp at the same count.
      _count: { id: true },
      orderBy: [{ _count: { id: "desc" } }, ...by.map((field) => ({ [field]: "asc" }))],
      take: pageSize + 1,
      skip: offset,
    });

  const hasMore = grouped.length > pageSize;
  const page = hasMore ? grouped.slice(0, pageSize) : grouped;
  const nextCursor = hasMore ? String(offset + pageSize) : null;
  const multiStampGroup = hasMore ? null : await readMultiStampGroup(collectionId, filtered);
  if (page.length === 0) return { groups: [], nextCursor, multiStampGroup };

  const keys: CopyGroupKey[] = page.map((g) => ({
    stampId: g.stampId,
    conditionId: axes.condition ? (g.conditionId ?? null) : null,
    formatId: axes.format ? (g.formatId ?? null) : null,
    certificateStatusId: axes.certificate ? (g.certificateStatusId ?? null) : null,
  }));

  // Every member of this page's groups, in one read narrowed by the same `where` — so a member can
  // never be one the filters excluded. `offerSetMemberships` is probed (take 1) rather than
  // counted: the row reports *how many copies* are listed, not how many listings each is in.
  const members = await collectionDb(collectionId).item.findMany({
    where: { AND: [where, { OR: keys.map((k) => memberWhere(k, axes)) }] },
    select: {
      id: true,
      stampId: true,
      conditionId: true,
      formatId: true,
      certificateStatusId: true,
      ...COPY_VALUATION_SELECT,
      stamp: { select: { parentId: true, canBeMainType: true, variants: { select: VARIANT_FLAG_SELECT } } },
      offerSetMemberships: {
        where: { offerSet: { offer: { state: { notIn: [...CLOSED_OFFER_STATES] } } } },
        select: { itemId: true },
        take: 1,
      },
    },
  });

  const valuations = await valuateItemRows(
    collectionId,
    members.map((m) => ({
      id: m.id,
      stampId: m.stampId,
      conditionId: m.conditionId,
      certificateStatusId: m.certificateStatusId,
      formatId: m.formatId,
      unknownVariant: isUnknownVariantCopy(m.stamp, m.asMainType),
      ...copyValuationOf(m),
    }))
  );

  const membersByKey = new Map<string, typeof members>();
  for (const m of members) {
    const encoded = encodeCopyGroupKey(copyGroupKey(m, axes), axes);
    const bucket = membersByKey.get(encoded);
    if (bucket) bucket.push(m);
    else membersByKey.set(encoded, [m]);
  }

  const [stamps, conditions, formats, certificates] = await Promise.all([
    collectionDb(collectionId).stamp.findMany({
      where: { id: { in: [...new Set(keys.map((k) => k.stampId))] } },
      select: GROUP_STAMP_SELECT,
    }),
    // Read from the members rather than the keys: with the Condition axis off a key names no
    // condition, and the row still says which ones it holds (#1537).
    collectionDb(collectionId).stampCondition.findMany({
      where: { id: { in: compactIds(members.map((m) => m.conditionId)) } },
      select: { id: true, name: true, abbreviation: true, sortOrder: true },
    }),
    axes.format
      ? collectionDb(collectionId).stampFormat.findMany({
          where: { id: { in: compactIds(keys.map((k) => k.formatId)) } },
          select: { id: true, name: true, abbreviation: true },
        })
      : Promise.resolve([]),
    axes.certificate
      ? collectionDb(collectionId).certificateStatus.findMany({
          where: { id: { in: compactIds(keys.map((k) => k.certificateStatusId)) } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ]);
  const stampById = new Map(stamps.map((s) => [s.id, s]));
  const conditionById = new Map(conditions.map((c) => [c.id, c]));
  const formatById = new Map(formats.map((f) => [f.id, f]));
  const certificateById = new Map(certificates.map((c) => [c.id, c]));

  const groups: CopyGroupRow[] = [];
  for (const key of keys) {
    const encoded = encodeCopyGroupKey(key, axes);
    const bucket = membersByKey.get(encoded) ?? [];
    const stamp = stampById.get(key.stampId);
    const conditionCounts = groupConditions(bucket, conditionById);
    // A group whose stamp or members vanished between the two reads has nothing to render.
    if (!stamp || conditionCounts.length === 0) continue;
    const firstIssue = stamp.issueMemberships[0]?.issue ?? null;
    const primaryLink = stamp.stampAreaLinks.find((l) => l.isPrimary);
    const format = key.formatId ? formatById.get(key.formatId) : undefined;
    const certificate = key.certificateStatusId
      ? certificateById.get(key.certificateStatusId)
      : undefined;
    const mixed = mixedAxes(bucket, axes);
    const values = bucket.map((m) => valuations.get(m.id)!).filter(Boolean);
    const agreed = values.length > 0 && values.every((v) => sameValuation(v, values[0]));
    groups.push({
      key: encoded,
      stampId: key.stampId,
      stampName: stamp.name,
      unknownVariant: isUnknownVariantStamp(stamp),
      subtype: subtypeLabel(stamp),
      issuedDay: stamp.issuedDay,
      issuedMonth: stamp.issuedMonth,
      issuedYear: stamp.issuedYear,
      issueFormatId: stamp.issueFormatId,
      catalogNumbers: stamp.catalogNumbers,
      colnectId: stamp.colnectId,
      areaId:
        primaryLink?.collectionAreaId ?? stamp.stampAreaLinks[0]?.collectionAreaId ?? null,
      issueId: firstIssue?.id ?? null,
      issueName: firstIssue?.name ?? null,
      issueYear: firstIssue?.year ?? null,
      conditionId: key.conditionId,
      conditions: conditionCounts,
      formatId: key.formatId,
      formatName: format?.name ?? null,
      formatAbbreviation: format?.abbreviation ?? null,
      certificateStatusId: key.certificateStatusId,
      certificateStatusName: certificate?.name ?? null,
      count: bucket.length,
      listedCount: bucket.filter((m) => m.offerSetMemberships.length > 0).length,
      mixedCondition: mixed.condition,
      mixedFormat: mixed.format,
      mixedCertificate: mixed.certificate,
      value: agreed ? values[0] : null,
      valueVaries: values.length > 0 && !agreed,
    });
  }
  return { groups, nextCursor, multiStampGroup };
}

/**
 * The multi-stamp bucket of a grouped Copies list (#748): how many carriers the list's own filtered
 * `where` holds, or null when it holds none. One count, taken by the grouping reads on their **last**
 * page — the bucket sorts after every group it is not one of, the way `No issue` does, and a page
 * boundary cannot split a group that is a single row.
 */
async function readMultiStampGroup(
  collectionId: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  filtered: any
): Promise<MultiStampGroupRow | null> {
  const count = await collectionDb(collectionId).item.count({ where: { AND: [filtered, PIECE] } });
  return count > 0 ? { key: MULTI_STAMP_GROUP_KEY, count } : null;
}

// ── Filing groups: by location and by ref (#421) ─────────────────────────────

/** One row of the Copies list grouped by where its copies are filed. Deliberately thin next to
 * {@link CopyGroupRow}: a filing group is a *place*, so the row states the place and how many
 * copies are in it, and the copies themselves are what the expanded members show. */
export interface LocationGroupRow {
  /** Stable per-group key — the React key. Built, never parsed: members are addressed by the
   * row's own fields. */
  key: string;
  /** Null is the unfiled bucket — copies with no location at all. */
  locationId: string | null;
  /** Breadcrumb path (`Szafa 1 › Klaser A`), resolved once for the whole page. */
  locationPath: string | null;
  /** The location's own name, for the row's lead line. */
  locationName: string | null;
  /** Set in `ref` mode only; null is "no ref written on these copies". */
  locationRef: string | null;
  /** How many copies of the *filtered* set this group holds. */
  count: number;
}

export interface PaginatedLocationGroupsResult {
  groups: LocationGroupRow[];
  nextCursor: string | null;
}

/**
 * The Copies list collapsed to **one row per storage location** — or, in `ref` mode, per
 * `(location, ref)` pair (#421). Grouped server-side for the same reason duplicate groups are
 * (#372): the list is offset-paginated, and a client-side grouping would split a group at a page
 * boundary and report two half-counts.
 *
 * Unlike duplicate grouping this forces **no eligibility**. Where a copy is filed is a question
 * about the whole list — the sold copy still on the shelf is exactly the one being looked for — so
 * the panel's own filters are all that narrow it, `Include sold` and `Include no longer held`
 * included.
 *
 * The groups are read **whole** and paged in memory, because the reading order is by location path
 * and then by {@link compareLocationRef}'s prefix-then-number rule (#330), neither of which SQL can
 * express. That is affordable and bounded: a collection has as many groups as it has locations
 * (times the refs actually in use), not as many as it has copies. The order is total, so paging over
 * it can neither repeat nor skip a group.
 */
export async function listItemLocationGroups(
  ownerId: string,
  collectionId: string,
  filters: ItemListFiltersPaginated & { by?: LocationGroupBy } = {}
): Promise<PaginatedLocationGroupsResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const by: LocationGroupBy = filters.by ?? "location";
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;

  const locationIds = await resolveLocationScope(collectionId, filters);
  const where = await withDerivedFilters(
    collectionId,
    filters,
    buildItemWhere(collectionId, filters, locationIds)
  );

  const [grouped, locations] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (collectionDb(collectionId).item.groupBy as any)({
      by: by === "ref" ? ["locationId", "locationRef"] : ["locationId"],
      where,
      _count: { id: true },
    }) as Promise<
      { locationId: string | null; locationRef?: string | null; _count: { id: number } }[]
    >,
    collectionDb(collectionId).location.findMany({
      where: { collectionId },
      select: { id: true, name: true, parentId: true },
    }),
  ]);

  const locationById = new Map(locations.map((l) => [l.id, l]));

  // Fold the raw buckets into the rows the list shows. A blank ref and a null one are one group —
  // "nothing is written on these" — which the database cannot merge for us.
  const rows = new Map<string, LocationGroupRow>();
  for (const g of grouped) {
    const locationRef = by === "ref" ? (g.locationRef?.trim() || null) : null;
    const key = locationGroupKey({ locationId: g.locationId, locationRef }, by);
    const existing = rows.get(key);
    if (existing) {
      existing.count += g._count.id;
      continue;
    }
    rows.set(key, {
      key,
      locationId: g.locationId,
      locationPath: buildLocationPath(locations, g.locationId),
      locationName: g.locationId ? (locationById.get(g.locationId)?.name ?? null) : null,
      locationRef,
      count: g._count.id,
    });
  }

  const ordered = [...rows.values()].sort(compareLocationGroups);
  const page = ordered.slice(offset, offset + pageSize);
  const nextCursor = offset + pageSize < ordered.length ? String(offset + pageSize) : null;
  return { groups: page, nextCursor };
}

// ── Issue groups (#424) ──────────────────────────────────────────────────────

/** One row of the Copies list grouped by the issue its copies belong to. Thin like a filing group
 * (#421) and for the same reason: a series is a *subject*, so the row names it and counts what is
 * held under it, and what those copies are is the question the member rows answer. */
export interface IssueGroupRow {
  /** Stable per-group key — the React key, and the value the members are read back with: an issue
   * id, or `NO_ISSUE` for the copies whose stamp is in no issue. */
  key: string;
  /** Null is the issue-less bucket. */
  issueId: string | null;
  /** Ready-made label (`Chopin (1949)`), written by the shared `issueGroupLabel`. */
  label: string;
  issueName: string | null;
  issueYear: number | null;
  /** How many copies of the *filtered* set this group holds. */
  count: number;
  /** How many more **might** belong here (#1651, ADR-0065 §8): copies whose candidates span variant
   *  trees, one of them in this issue. Counted apart, and in every candidate's issue — a copy that
   *  is *Mi 85 or Mi 101* is possibly in both and certainly in neither, so it is in no `count`. */
  possibleCount: number;
}

export interface PaginatedIssueGroupsResult {
  groups: IssueGroupRow[];
  nextCursor: string | null;
  /** The multi-stamp bucket (#748) — on the last page, after `No issue`. See
   *  {@link PaginatedCopyGroupsResult.multiStampGroup}. */
  multiStampGroup: MultiStampGroupRow | null;
}

/**
 * The Copies list collapsed to **one row per issue** (#424) — "what have I got of this series",
 * which is the reading a collector works a set through. Grouped server-side for the same reason the
 * duplicate (#372) and filing (#421) groups are: the list is offset-paginated, and a client-side
 * grouping would split a group at a page boundary and report two half-counts.
 *
 * Like the filing groups and unlike the duplicate ones this forces **no eligibility** — what a
 * collector holds of a series includes the copy that has sold and the one no longer held, if the
 * panel's own filters let them through.
 *
 * A group is *counted* on the first membership and its members are *read back* through the ordinary
 * `issueId` filter, which matches **any** membership — the same pair the lot intake's issue groups
 * have carried since #172, and deliberately not a third rule. They differ only for a stamp filed in
 * two issues, which is not how the model is used in practice (the valuation read says as much), and
 * the alternative — an issue filter meaning "and no earlier one" — would make the sidebar's own
 * issue filter answer a question nobody asks of it.
 *
 * The issue lives on the *stamp*, which `groupBy` cannot reach, so the matching copies are read and
 * counted in memory — the same shape `listItemYearFacets` uses for the year, which is on the stamp
 * for the same reason. Only the two ids come back per row, so the cost is one narrow scan of the
 * filtered set rather than a page of enriched copies.
 *
 * A copy whose candidates span variant trees (#1651, ADR-0065 §8) is in no group's `count` and in each
 * of its candidates' issues' `possibleCount`, so the counts partition the list **less** those copies.
 *
 * The groups are then read **whole** and paged in memory, because the reading order is the Issues
 * list's own (`compareIssueGroups`) and the counts are the whole point. That is bounded by the
 * number of issues a collection has entered, not by its copies. The order is total, so paging over
 * it can neither repeat nor skip a group.
 */
export async function listItemIssueGroups(
  ownerId: string,
  collectionId: string,
  filters: ItemListFiltersPaginated = {}
): Promise<PaginatedIssueGroupsResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;

  const locationIds = await resolveLocationScope(collectionId, filters);
  const where = await withDerivedFilters(
    collectionId,
    filters,
    buildItemWhere(collectionId, filters, locationIds)
  );

  // A piece is filed under **no** issue (#748, #2383; ADR-0044 §3, ADR-0079). Its leading stamp's
  // series is a claim about one of its stamps, and a cover franked from three series would otherwise
  // sit under whichever was put first — and a cover carrying one stamp is no copy of it either. The
  // pieces are one bucket after the issue-less one instead, so the groups still partition the list
  // and their counts still add up to it.
  // A copy whose candidates span variant trees (#1651) is in no group's own count either: it is
  // counted below as *possibly* in each of its candidates' issues, so the groups' own counts and the
  // carriers' bucket still partition the rest of the list.
  const rows = await collectionDb(collectionId).item.findMany({
    where: { AND: [where, NOT_PIECE, NOT_ACROSS_TREES] },
    select: {
      stamp: {
        select: {
          // A copy is reported under **one** issue — its stamp's first membership, the same one
          // `ItemListItem.issueId` reports and the lot intake groups on (#172) — so the groups
          // partition the list and their counts add up to it.
          issueMemberships: {
            ...FIRST_ISSUE_MEMBERSHIP,
            select: {
              issue: {
                select: { id: true, name: true, year: true, primaryCatalogSortKey: true },
              },
            },
          },
        },
      },
    },
  });

  const groups = new Map<string, IssueGroupRow & SortableIssueGroup>();
  for (const row of rows) {
    const issue = row.stamp.issueMemberships[0]?.issue ?? null;
    const key = issue?.id ?? NO_ISSUE;
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
      continue;
    }
    groups.set(key, {
      key,
      issueId: issue?.id ?? null,
      label: issueGroupLabel(issue?.id ?? null, issue?.name ?? null, issue?.year ?? null),
      issueName: issue?.name ?? null,
      issueYear: issue?.year ?? null,
      catalogSortKey: issue?.primaryCatalogSortKey ?? null,
      count: 1,
      possibleCount: 0,
    });
  }

  // …and the copies that might be in an issue (#1651): each counted once per issue its candidates
  // are in, however many of its candidates share it. An issue only such a copy reaches still gets a
  // group, holding nothing certain.
  const possible = await collectionDb(collectionId).item.findMany({
    where: { AND: [where, NOT_PIECE, ACROSS_TREES] },
    select: {
      candidates: {
        select: {
          stamp: {
            select: {
              issueMemberships: {
                ...FIRST_ISSUE_MEMBERSHIP,
                select: {
                  issue: { select: { id: true, name: true, year: true, primaryCatalogSortKey: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  for (const row of possible) {
    const issues = new Map(
      row.candidates.map((c) => {
        const issue = c.stamp.issueMemberships[0]?.issue ?? null;
        return [issue?.id ?? NO_ISSUE, issue] as const;
      })
    );
    for (const [key, issue] of issues) {
      const existing = groups.get(key);
      if (existing) {
        existing.possibleCount += 1;
        continue;
      }
      groups.set(key, {
        key,
        issueId: issue?.id ?? null,
        label: issueGroupLabel(issue?.id ?? null, issue?.name ?? null, issue?.year ?? null),
        issueName: issue?.name ?? null,
        issueYear: issue?.year ?? null,
        catalogSortKey: issue?.primaryCatalogSortKey ?? null,
        count: 0,
        possibleCount: 1,
      });
    }
  }

  const ordered = [...groups.values()].sort(compareIssueGroups);
  const page = ordered.slice(offset, offset + pageSize);
  const nextCursor = offset + pageSize < ordered.length ? String(offset + pageSize) : null;
  const multiStampGroup = nextCursor ? null : await readMultiStampGroup(collectionId, where);
  // `catalogSortKey` is an ordering input, not something a row states — it is a denormalized
  // column, and a screen has the catalog numbers themselves.
  return {
    groups: page.map(({ key, issueId, label, issueName, issueYear, count, possibleCount }) => ({
      key,
      issueId,
      label,
      issueName,
      issueYear,
      count,
      possibleCount,
    })),
    nextCursor,
    multiStampGroup,
  };
}

/**
 * How complete each checklist of the issue groups on screen is, per condition (#594).
 *
 * **Counted over the copies the list is showing** — the same `where` the group rows themselves are
 * built from, narrowed to the checklist's stamps. A group header describes the rows under it, so a
 * figure taken over a wider set would contradict them: a list filtered to one location would report
 * a series as complete out of copies filed three rooms away. That is the deliberate opposite of
 * #563's lot header, whose fraction ranges over the whole for-sale stock precisely because it is
 * about acting on stock that is *not* on screen. The consequence to know is that the fraction moves
 * with the filters, which is why the chip's hover says what it ranged over.
 *
 * **Batched over the issues, never per row**, on `getLotSetCompleteness`' reasoning: the groups are
 * offset-paged fifty at a time, so the whole screen's answer is a fixed handful of queries however
 * many copies scroll past. This is what #133 meant by keeping the expensive breakdown off the base
 * list query — the grid is still one issue's question, asked on its own page.
 *
 * Membership is the **checklist's**, not the grouping's: a stamp on this issue's checklist whose
 * *first* issue is another one is counted here while its copies sit in that other group (#172's
 * pair again). A completeness figure is about the set, and a set does not stop being incomplete
 * because one of its stamps is filed under a neighbouring series.
 */
export async function listIssueGroupCompleteness(
  ownerId: string,
  collectionId: string,
  issueIds: string[],
  filters: ItemListFiltersPaginated = {},
  /** Whether specialised checklists are counted too (#1617). */
  includeSpecialised = false
): Promise<IssueGroupCompleteness> {
  await assertCollectionOwner(ownerId, collectionId);

  const ids = [...new Set(issueIds)];
  if (ids.length === 0) return {};

  // The *Complete* filter (#1884) is left out of the copies these figures count: it is decided
  // **from** them, so counting under it would let it narrow its own evidence — a checklist stamp
  // whose copies sit under another issue's group would drop out, and the chip would contradict the
  // filter that kept it.
  //
  // *Held* (#1932) still narrows them, its stacks counted over the list as it stands, *Complete*
  // included — which leaves the copies whose candidates span trees out of them.
  const counted = { ...filters, heldScope: filters.heldScope ?? filters };
  delete counted.complete;
  delete counted.completeIncludesSpecialised;
  const locationIds = await resolveLocationScope(collectionId, counted);
  const where = await withDerivedFilters(
    collectionId,
    counted,
    buildItemWhere(collectionId, counted, locationIds)
  );
  return readIssueGroupCompleteness(collectionId, ids, where, includeSpecialised);
}

/** The conditions one group's members are in, each with its count — most copies first, then the
 * collection's own condition order. A condition deleted between the two reads drops out. */
function groupConditions(
  // Never a piece: the groups leave them out (`NOT_PIECE`, #2383), and a null would count nowhere.
  members: { conditionId: string | null }[],
  conditionById: Map<string, { id: string; name: string; abbreviation: string; sortOrder: number }>
): CopyGroupCondition[] {
  const counts = new Map<string, number>();
  for (const m of members) {
    if (m.conditionId !== null) counts.set(m.conditionId, (counts.get(m.conditionId) ?? 0) + 1);
  }
  return [...counts]
    .flatMap(([id, count]) => {
      const condition = conditionById.get(id);
      return condition ? [{ condition, count }] : [];
    })
    .sort((a, b) => b.count - a.count || a.condition.sortOrder - b.condition.sortOrder)
    .map(({ condition, count }) => ({
      id: condition.id,
      name: condition.name,
      abbreviation: condition.abbreviation,
      count,
    }));
}

/** The `where` addressing exactly one group's members. Only the axes that joined the key are
 * constrained — an axis set to *any* must not narrow, or the group's own members would be split. */
function memberWhere(key: CopyGroupKey, axes: CopyGroupAxes): Prisma.ItemWhereInput {
  return {
    stampId: key.stampId,
    ...(axes.condition ? { conditionId: key.conditionId ?? undefined } : {}),
    ...(axes.format ? { formatId: key.formatId } : {}),
    ...(axes.certificate ? { certificateStatusId: key.certificateStatusId } : {}),
  };
}

function compactIds(ids: (string | null)[]): string[] {
  return [...new Set(ids.filter((id): id is string => !!id))];
}
