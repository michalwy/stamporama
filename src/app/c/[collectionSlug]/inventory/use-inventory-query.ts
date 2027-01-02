"use client";

import type { NumberFacets } from "@/lib/catalog-number-ranges";
import { appendGoalFilterParams, type GoalFilter } from "@/lib/collecting-goal-mark-rules";
import { useInfiniteQuery, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { CATALOG_SCOPE_PARAM } from "@/lib/catalog-search-scope";
import { useCatalogSearchScope } from "@/app/c/[collectionSlug]/shared/catalog-search-scope";
import type {
  CopyGroupRow,
  LocationGroupRow,
  IssueGroupRow,
} from "@/lib/holdings/copy-list-groups";
import type {
  IssueGroupCompleteness,
  ItemListItem,
  ItemSortBy,
  ItemYearFacet,
} from "@/lib/holdings/copy-list";
import type { ItemStampsRead, ItemVariantHistoryData } from "@/lib/holdings/copies";
import type { AreaFacet } from "@/lib/area-facets";
import type { CopyGroupAxes } from "@/lib/copy-groups";
import type { LocationGroupBy } from "@/lib/location-groups";
import type { HoldingsSummary } from "@/lib/valuation";
import type { ContactData } from "@/lib/contacts";
import type { StampNodeData } from "@/lib/shell/issue-reads";
import type { StampSearchItem } from "@/lib/stamps";
import type { StampHoldings } from "@/lib/stamp-holdings";
import type { HoldingCounts, HoldingState } from "@/lib/copy-card-states";
import type { HeldCopyPicture } from "@/lib/held-copies";
import type { StampFormatData } from "@/lib/stamp-formats";
import type { LocationData } from "@/lib/locations";
import { appendTagFilterParams, type TagFilterOpts } from "@/lib/tag-filter";
import { appendFaultFilterParams, type FaultFilterOpts } from "@/lib/fault-filter";
import type { MultiStampFilter, MultiStampGroupRow, PieceFilter } from "@/lib/multi-stamp";
import type { CompletenessFilter } from "@/lib/completeness-filter";
import { heldSplitParam, type HeldFilter } from "@/lib/held-filter";
import { SEARCH_FIELDS_PARAM } from "@/lib/search-fields";
import type { CopySearchField } from "@/lib/copy-search-fields";

interface InventoryItemsPage {
  items: ItemListItem[];
  nextCursor: string | null;
}

interface CopyGroupsPage {
  groups: CopyGroupRow[];
  nextCursor: string | null;
  /** The multi-stamp bucket (#748) — present on the last page only, when the filter holds a carrier. */
  multiStampGroup: MultiStampGroupRow | null;
}

interface LocationGroupsPage {
  groups: LocationGroupRow[];
  nextCursor: string | null;
}

interface IssueGroupsPage {
  groups: IssueGroupRow[];
  nextCursor: string | null;
  /** The multi-stamp bucket (#748), after `No issue` — present on the last page only. */
  multiStampGroup: MultiStampGroupRow | null;
}

export interface InventoryItemFilters extends TagFilterOpts, FaultFilterOpts {
  /** The Goal filter (#3128), beside area and years: the copies of the stamps filling a position
   *  of this goal that reads this status. */
  goal?: GoalFilter;
  /** The conditions in scope (#425) — an OR, absent meaning every condition. A list because the
   * filter is a multi-select; a duplicate group addressing its members passes the single condition
   * it grouped on through the same field. */
  conditionIds?: string[];
  /** The certificate statuses in scope (#428) — an OR, absent meaning every status. `"none"` is a
   * tickable value like any other and matches the copies with no certificate: null *is* a value here
   * (ADR-0006 §2), which an absent filter cannot express. */
  certificateStatusIds?: string[];
  /** The physical formats in scope (#343, #427) — an OR, absent meaning every format. `"single"` is
   * a tickable value like any other and matches the copies with no format set: null *is* the single
   * (ADR-0020), which an absent filter cannot express. */
  formatIds?: string[];
  /** The linked stamp's subtypes in scope (#1002) — an OR, absent meaning every subtype. `"none"` is
   * a tickable value like any other and matches the copies of a base stamp, which carries no subtype
   * (ADR-0010 §2). */
  subtypeIds?: string[];
  /** The stamps' issue formats in scope (#2440) — an OR, absent meaning every one;
   * `ORDINARY_STAMP_ISSUE_FORMAT` matches the ordinary stamps. A several-stamp piece matches on any
   * of its stamps. */
  issueFormatIds?: string[];
  /** Restrict to copies whose linked stamp belongs to any of these areas (selected area
   * plus descendants). Mirrors the stamps list area sidebar (#106). */
  areaIds?: string[];
  /** Free-text search over the linked stamp's name, issue name, and catalog numbers (#106). */
  search?: string;
  /** Parsed catalog number + optional vendor when the search box reads as a prefixed
   * catalog number ("Mi PL 200", #146). */
  catalogVendorId?: string;
  catalogNumber?: string;
  /** The catalogues a number is searched in (#2529); absent is every one. */
  catalogScope?: string[];
  /** The fields the search box matches, when the collector narrowed it beside the box (#2238);
   * absent is every field. */
  searchFields?: CopySearchField[];
  /** Restrict to copies of a single stamp (stamp-level inventory popup, #110). */
  stampId?: string;
  /** Restrict to copies of any of these stamps — a stamp's family on the copy page (#2282). */
  stampIds?: string[];
  /** Leave these copies out — the copy whose page lists its other copies (#2282). */
  excludeIds?: string[];
  /** Restrict to copies of any stamp in an issue (issue-level inventory popup, #110). */
  issueId?: string;
  /** Restrict to copies of a checklist's stamps (a checklist branch's copies popup, #1520). */
  checklistId?: string;
  /** Restrict to copies stored in a location or its descendants (subtree, #56). */
  locationId?: string;
  /** Narrow {@link locationId} to that location alone, dropping its descendants (#385). */
  locationExact?: boolean;
  /** Restrict to copies carrying this exact in-location ref (#421); `"none"` is the copies with
   * none. Set by a ref group to address its own members. */
  locationRef?: string;
  /** Restrict to copies whose linked stamp has this issued year. "none" for the
   * no-year bucket, otherwise a numeric year string (#142). */
  year?: string;
  inCollection?: boolean;
  forSale?: boolean;
  forTrade?: boolean;
  /** Restrict to copies with no attached photos (#177). */
  noPhotos?: boolean;
  /** Restrict to copies with at least one attached photo (#2491). */
  withPhotos?: boolean;
  /** Restrict to copies missing a catalog value — unpriced for their condition (#229). */
  missingCatalogValue?: boolean;
  /** Restrict to copies whose variant is still to settle (#1651). */
  variantToSettle?: boolean;
  /** Restrict to copies the agent API wrote on and the collector has not confirmed (#2985). */
  toReview?: boolean;
  /** Restrict to copies on no open offer, on any platform (#2338). */
  notOnOpenOffer?: boolean;
  /** Restrict to for-sale copies not yet offered on this platform (#259) — no non-terminal offer
   * on it, and not set aside from it (#506). Implies "for sale". */
  notOfferedPlatformId?: string;
  /** Restrict to the copies deliberately kept off this platform (#506) — the review read that makes
   * an exclusion reversible. Carries no disposition of its own. */
  excludedPlatformId?: string;
  /** The physical delivery states in scope (ADR-0009 §5, #272, #427) — an OR, absent meaning every
   * state, so "everything still on its way to me" is one filter rather than three passes. */
  deliveryStates?: string[];
  /** Show copies that have already sold (#207). Sold copies are hidden by default; set true to
   * include them. */
  includeGone?: boolean;
  /** Show copies no longer held (#394/#395) — lost, damaged in storage, discarded. Hidden by
   * default, since the list answers "what do I have". */
  includeDisposed?: boolean;
  /** The holding states wanted, by name (#2281) — held, gone, written off, any of them. Set, it
   *  replaces {@link includeGone} and {@link includeDisposed}: the Copies card's chips may want the
   *  copies that have left without the held ones. */
  holdingStates?: HoldingState[];
  /** For or against the multi-stamp copies (#748): `only` the carriers, `exclude` them, absent both. */
  multiStamp?: MultiStampFilter;
  /** For or against the pieces (#2383): a grouped list's members — `exclude` under a stamp's group,
   *  `only` in the pieces bucket. Never on the bar. */
  piece?: PieceFilter;
  /** The issue's completeness (#1884): `any`, `one` or `incomplete`; absent is *All*. */
  complete?: CompletenessFilter;
  /** How many times a stamp is held (#1932): `once` or `several`; absent is *Any*. */
  held?: HeldFilter;
  /** The *Split by …* switches {@link held} counts a stack under — set only while the list is
   *  grouped by duplicates, the one grouping they apply to. */
  heldAxes?: CopyGroupAxes;
  /** A group's member read: the list's own filters, which {@link held} counts its stacks over in
   *  place of the narrower set the read pins — see {@link withHeldScope}. */
  heldWithin?: InventoryItemFilters;
  /** The copies that might be this stamp — candidates across variant trees (#1651). */
  possibleStampId?: string;
  /** The copies with a candidate in this issue, across variant trees (#1651). */
  possibleIssueId?: string;
  sortBy?: ItemSortBy;
  sortDir?: "asc" | "desc";
}

/** Filters that affect the year facet counts (everything except year itself). */
export interface InventoryYearFacetFilters extends TagFilterOpts, FaultFilterOpts {
  /** The Goal filter (#3128), beside area and years. */
  goal?: GoalFilter;
  conditionIds?: string[];
  certificateStatusIds?: string[];
  formatIds?: string[];
  subtypeIds?: string[];
  issueFormatIds?: string[];
  areaIds?: string[];
  search?: string;
  catalogVendorId?: string;
  catalogNumber?: string;
  /** The catalogues a number is searched in (#2529); absent is every one. */
  catalogScope?: string[];
  searchFields?: CopySearchField[];
  stampId?: string;
  issueId?: string;
  locationId?: string;
  locationExact?: boolean;
  inCollection?: boolean;
  forSale?: boolean;
  forTrade?: boolean;
  noPhotos?: boolean;
  withPhotos?: boolean;
  missingCatalogValue?: boolean;
  /** Restrict to copies whose variant is still to settle (#1651). */
  variantToSettle?: boolean;
  /** Restrict to copies the agent API wrote on and the collector has not confirmed (#2985). */
  toReview?: boolean;
  /** Restrict to copies on no open offer, on any platform (#2338). */
  notOnOpenOffer?: boolean;
  /** Restrict to for-sale copies not yet offered on this platform (#259). */
  notOfferedPlatformId?: string;
  /** Restrict to the copies deliberately kept off this platform (#506). */
  excludedPlatformId?: string;
  /** The physical delivery states in scope (ADR-0009 §5, #272, #427) — an OR, absent meaning every
   * state, so "everything still on its way to me" is one filter rather than three passes. */
  deliveryStates?: string[];
  /** Include already-sold copies in the facet counts (#207); hidden by default. */
  includeGone?: boolean;
  /** Include copies no longer held in the facet counts (#395); hidden by default. */
  includeDisposed?: boolean;
  /** The multi-stamp filter (#748). */
  multiStamp?: MultiStampFilter;
  /** The *Complete* filter (#1884). */
  complete?: CompletenessFilter;
  /** The *Held* filter (#1932), and the switches it counts under. */
  held?: HeldFilter;
  heldAxes?: CopyGroupAxes;
}

/** Filters that affect the area facet counts (#843) — everything except the area selection itself,
 *  which is why `year` is in here and `areaIds` is not. */
export interface InventoryAreaFacetFilters
  extends Omit<InventoryYearFacetFilters, "areaIds"> {
  /** "none" for the no-year bucket, otherwise a numeric year string. */
  year?: string;
}

export const inventoryKeys = {
  all: (collectionId: string) => ["inventory", collectionId] as const,
  list: (collectionId: string, filters: InventoryItemFilters) =>
    ["inventory", collectionId, "list", filters] as const,
  groups: (
    collectionId: string,
    filters: InventoryItemFilters,
    axes: CopyGroupAxes
  ) => ["inventory", collectionId, "groups", filters, axes] as const,
  locationGroups: (
    collectionId: string,
    filters: InventoryItemFilters,
    by: LocationGroupBy
  ) => ["inventory", collectionId, "locationGroups", filters, by] as const,
  issueGroups: (collectionId: string, filters: InventoryItemFilters) =>
    ["inventory", collectionId, "issueGroups", filters] as const,
  issueGroupCompleteness: (
    collectionId: string,
    filters: InventoryItemFilters,
    issueIds: string[]
  ) => ["inventory", collectionId, "issueGroupCompleteness", filters, issueIds] as const,
  years: (collectionId: string, filters: InventoryYearFacetFilters) =>
    ["inventory", collectionId, "years", filters] as const,
  numbers: (collectionId: string, filters: InventoryYearFacetFilters) =>
    ["inventory", collectionId, "numbers", filters] as const,
  areaFacets: (collectionId: string, filters: InventoryAreaFacetFilters) =>
    ["inventory", collectionId, "area-facets", filters] as const,
};

/** The copy-set half of the query string — everything that decides *which* copies, and nothing
 * about ordering or pagination. Shared by the flat list and the duplicate groups (#372), which
 * narrow the same set and must never disagree about it. */
export function itemFilterParams(filters: InventoryItemFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.conditionIds && filters.conditionIds.length > 0)
    params.set("conditionIds", filters.conditionIds.join(","));
  if (filters.certificateStatusIds && filters.certificateStatusIds.length > 0)
    params.set("certificateStatusIds", filters.certificateStatusIds.join(","));
  if (filters.formatIds && filters.formatIds.length > 0)
    params.set("formatIds", filters.formatIds.join(","));
  if (filters.subtypeIds && filters.subtypeIds.length > 0)
    params.set("subtypeIds", filters.subtypeIds.join(","));
  if (filters.issueFormatIds && filters.issueFormatIds.length > 0)
    params.set("issueFormatIds", filters.issueFormatIds.join(","));
  if (filters.areaIds && filters.areaIds.length > 0)
    params.set("areaIds", filters.areaIds.join(","));
  if (filters.search) params.set("search", filters.search);
  if (filters.catalogVendorId) params.set("catalogVendorId", filters.catalogVendorId);
  if (filters.catalogNumber) params.set("catalogNumber", filters.catalogNumber);
  if (filters.catalogScope) params.set(CATALOG_SCOPE_PARAM, filters.catalogScope.join(","));
  if (filters.searchFields) params.set(SEARCH_FIELDS_PARAM, filters.searchFields.join(","));
  if (filters.stampId) params.set("stampId", filters.stampId);
  if (filters.stampIds && filters.stampIds.length > 0)
    params.set("stampIds", filters.stampIds.join(","));
  if (filters.excludeIds && filters.excludeIds.length > 0)
    params.set("excludeIds", filters.excludeIds.join(","));
  if (filters.issueId) params.set("issueId", filters.issueId);
  if (filters.checklistId) params.set("checklistId", filters.checklistId);
  if (filters.possibleStampId) params.set("possibleStampId", filters.possibleStampId);
  if (filters.possibleIssueId) params.set("possibleIssueId", filters.possibleIssueId);
  if (filters.locationId) params.set("locationId", filters.locationId);
  if (filters.locationExact) params.set("locationExact", "true");
  if (filters.locationRef) params.set("locationRef", filters.locationRef);
  if (filters.year) params.set("year", filters.year);
  if (filters.inCollection) params.set("inCollection", "true");
  if (filters.goal) appendGoalFilterParams(params, filters.goal);
  if (filters.forSale) params.set("forSale", "true");
  if (filters.forTrade) params.set("forTrade", "true");
  if (filters.noPhotos) params.set("noPhotos", "true");
  if (filters.withPhotos) params.set("withPhotos", "true");
  if (filters.missingCatalogValue) params.set("missingCatalogValue", "true");
  if (filters.variantToSettle) params.set("variantToSettle", "true");
  if (filters.toReview) params.set("toReview", "true");
  if (filters.notOnOpenOffer) params.set("notOnOpenOffer", "true");
  if (filters.notOfferedPlatformId)
    params.set("notOfferedPlatformId", filters.notOfferedPlatformId);
  if (filters.excludedPlatformId)
    params.set("excludedPlatformId", filters.excludedPlatformId);
  if (filters.deliveryStates && filters.deliveryStates.length > 0)
    params.set("deliveryStates", filters.deliveryStates.join(","));
  if (filters.includeGone) params.set("includeGone", "true");
  if (filters.includeDisposed) params.set("includeDisposed", "true");
  if (filters.holdingStates && filters.holdingStates.length > 0)
    params.set("holdingStates", filters.holdingStates.join(","));
  if (filters.multiStamp) params.set("multiStamp", filters.multiStamp);
  if (filters.piece) params.set("piece", filters.piece);
  if (filters.complete) params.set("complete", filters.complete);
  appendHeldFilterParams(params, filters);
  appendTagFilterParams(params, filters);
  appendFaultFilterParams(params, filters);
  return params;
}

/** The *Held* filter's half of a query string (#1932) — nothing while it is off, so its switches
 *  never re-key a query that does not read them. */
function appendHeldFilterParams(
  params: URLSearchParams,
  filters: Pick<InventoryItemFilters, "held" | "heldAxes" | "heldWithin">
) {
  if (!filters.held) return;
  params.set("held", filters.held);
  const split = filters.heldAxes ? heldSplitParam(filters.heldAxes) : "";
  if (split) params.set("heldSplit", split);
  if (filters.heldWithin) params.set("heldWithin", itemFilterParams(filters.heldWithin).toString());
}

/**
 * A group's member filters, made to keep what the list kept (#1932): the *Held* filter counts a
 * stamp's stack over the copies the **list** shows, and a member read is narrower — one stamp, one
 * issue, one location — so a stamp held once here and once elsewhere would be judged held once.
 * Carrying the list's own filters lets the server count over those instead. Nothing while the
 * filter is off.
 */
export function withHeldScope(
  members: InventoryItemFilters,
  list: InventoryItemFilters
): InventoryItemFilters {
  return list.held ? { ...members, heldWithin: list } : members;
}

/** How many copies the filter holds in each holding state (#2281), for the Copies card's state
 * chips. Under the `inventory` key, so a copy write — a sale, a write-off — re-reads it with the
 * list. */
export function useCopyHoldingCounts(collectionId: string, filters: InventoryItemFilters) {
  return useQuery(copyHoldingCountsQuery(collectionId, filters));
}

/** {@link useCopyHoldingCounts} for several filters at once — one per group of the copy page's
 * Other copies card (#2282), whose number follows the stamps a cover carries. The same key per
 * filter, so the two hooks share what they have read. */
export function useCopyHoldingCountsMany(
  collectionId: string,
  filtersList: readonly InventoryItemFilters[]
) {
  return useQueries({ queries: filtersList.map((f) => copyHoldingCountsQuery(collectionId, f)) });
}

function copyHoldingCountsQuery(collectionId: string, filters: InventoryItemFilters) {
  return {
    queryKey: ["inventory", collectionId, "holdingCounts", filters] as const,
    queryFn: async (): Promise<HoldingCounts> => {
      const res = await fetch(
        `/api/collections/${collectionId}/items/holding-counts?${itemFilterParams(filters).toString()}`
      );
      if (!res.ok) throw new Error("Failed to count copies by state");
      const data: { counts: HoldingCounts } = await res.json();
      return data.counts;
    },
  };
}

/** How many copies the current filter holds (#845) — the whole set, which the infinite list itself
 * never learns. Keyed on the same filter set the list is, through `itemFilterParams`, so the two
 * cannot drift; a grouped view leaves it alone, grouping deciding what a *row* is and not which
 * copies are in scope. */
export function useItemCount(collectionId: string, filters: InventoryItemFilters, enabled = true) {
  return useQuery<{ count: number }>({
    queryKey: ["inventory", collectionId, "count", filters] as const,
    queryFn: async () => {
      const res = await fetch(
        `/api/collections/${collectionId}/items/count?${itemFilterParams(filters).toString()}`
      );
      if (!res.ok) throw new Error("Failed to count copies");
      return res.json();
    },
    enabled,
  });
}

/** Every copy matching the filters that select-all would tick (#2538) — under duplicate grouping
 * (`axes` set) without the groups' outliers. Asked only while the header box is ticked, which is
 * the only time the bar offers to extend to them; under `inventory/<id>` so every write that
 * invalidates the list re-asks it. */
export function useSelectableItemIds(
  collectionId: string,
  filters: InventoryItemFilters,
  axes: CopyGroupAxes | null,
  enabled: boolean
) {
  return useQuery<{ ids: string[] }>({
    queryKey: ["inventory", collectionId, "selectable", filters, axes] as const,
    queryFn: async () => {
      const params = itemFilterParams(filters);
      if (axes) {
        params.set("duplicates", "true");
        if (axes.condition) params.set("groupByCondition", "true");
        if (axes.format) params.set("groupByFormat", "true");
        if (axes.certificate) params.set("groupByCertificate", "true");
      }
      const res = await fetch(
        `/api/collections/${collectionId}/items/selectable?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to read the copies matching the filters");
      return res.json();
    },
    enabled,
  });
}

export function useInventoryItemsInfinite(
  collectionId: string,
  filters: InventoryItemFilters,
  enabled = true
) {
  return useInfiniteQuery<InventoryItemsPage>({
    queryKey: inventoryKeys.list(collectionId, filters),
    queryFn: async ({ pageParam }) => {
      const params = itemFilterParams(filters);
      if (pageParam) params.set("offset", pageParam as string);
      if (filters.sortBy) params.set("sortBy", filters.sortBy);
      if (filters.sortDir) params.set("sortDir", filters.sortDir);
      const res = await fetch(
        `/api/collections/${collectionId}/items?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch inventory items");
      return res.json();
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled,
  });
}

/** The same copy set collapsed to one row per duplicate key (#372). Grouped server-side because
 * the list is offset-paginated — a client-side grouping would split a group at a page boundary.
 * The group's members are read back through {@link useInventoryItemsInfinite} with the key's own
 * filters, so no second endpoint exists for them. */
export function useCopyGroupsInfinite(
  collectionId: string,
  filters: InventoryItemFilters,
  axes: CopyGroupAxes,
  enabled = true
) {
  return useInfiniteQuery<CopyGroupsPage>({
    queryKey: inventoryKeys.groups(collectionId, filters, axes),
    queryFn: async ({ pageParam }) => {
      const params = itemFilterParams(filters);
      if (pageParam) params.set("offset", pageParam as string);
      if (axes.condition) params.set("groupByCondition", "true");
      if (axes.format) params.set("groupByFormat", "true");
      if (axes.certificate) params.set("groupByCertificate", "true");
      const res = await fetch(
        `/api/collections/${collectionId}/items/groups?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch duplicate groups");
      return res.json();
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled,
  });
}

/** The same copy set collapsed to one row per storage location, or per `(location, ref)` pair
 * (#421). Server-side for the same reason as the duplicate groups, and its members come back
 * through {@link useInventoryItemsInfinite} with the group's own location / ref pinned. */
export function useLocationGroupsInfinite(
  collectionId: string,
  filters: InventoryItemFilters,
  by: LocationGroupBy,
  enabled = true
) {
  return useInfiniteQuery<LocationGroupsPage>({
    queryKey: inventoryKeys.locationGroups(collectionId, filters, by),
    queryFn: async ({ pageParam }) => {
      const params = itemFilterParams(filters);
      if (pageParam) params.set("offset", pageParam as string);
      params.set("by", by);
      const res = await fetch(
        `/api/collections/${collectionId}/items/location-groups?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch location groups");
      return res.json();
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled,
  });
}

/** The same copy set collapsed to one row per issue (#424). Server-side for the same reason as the
 * other two groupings, and its members come back through {@link useInventoryItemsInfinite} with the
 * group's own issue pinned — `NO_ISSUE` for the copies belonging to no series. */
export function useIssueGroupsInfinite(
  collectionId: string,
  filters: InventoryItemFilters,
  enabled = true
) {
  return useInfiniteQuery<IssueGroupsPage>({
    queryKey: inventoryKeys.issueGroups(collectionId, filters),
    queryFn: async ({ pageParam }) => {
      const params = itemFilterParams(filters);
      if (pageParam) params.set("offset", pageParam as string);
      const res = await fetch(
        `/api/collections/${collectionId}/items/issue-groups?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch issue groups");
      return res.json();
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled,
  });
}

/**
 * Per-checklist, per-condition completeness for the issue groups on screen (#594), keyed by issue
 * id.
 *
 * A second query rather than a field on the groups page: the figure is only drawn in this one
 * grouping, and it is read **whole for the groups loaded so far** rather than per row — the server
 * answers the whole screen in a handful of queries, which is what lets a completeness figure sit on
 * a list at all (#133's reason for keeping the full grid on the issue's own page still stands).
 * Scrolling on a page of groups therefore re-asks for the longer list; the alternative, one request
 * per group row, is the shape that reasoning rules out.
 *
 * It takes the list's own filters, because the figures are counted over the copies the list is
 * showing. `NO_ISSUE` is not among the ids: the copies belonging to no series are no set.
 */
export function useIssueGroupCompleteness(
  collectionId: string,
  filters: InventoryItemFilters,
  issueIds: string[],
  enabled = true
) {
  return useQuery<IssueGroupCompleteness>({
    queryKey: inventoryKeys.issueGroupCompleteness(collectionId, filters, issueIds),
    queryFn: async () => {
      const params = itemFilterParams(filters);
      params.set("issueIds", issueIds.join(","));
      const res = await fetch(
        `/api/collections/${collectionId}/items/issue-groups/completeness?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch issue group completeness");
      return res.json();
    },
    enabled: enabled && issueIds.length > 0,
  });
}

/** Holdings valuation total over the whole filtered copy set (ADR-0007 §7, #101).
 * Shares the list's disposition/condition/certificate filters (not sort/pagination)
 * so the figure tracks what the list is showing.
 *
 * `includeDisposed` is deliberately **not** among them (#396): the server always reads the whole
 * scope and splits it into held copies and a write-off line, so passing the flag would only cost a
 * refetch for an identical answer. */
export function useHoldingsValuation(
  collectionId: string,
  filters: InventoryItemFilters
) {
  return useQuery<HoldingsSummary>({
    queryKey: ["inventory", collectionId, "valuation", {
      goal: filters.goal,
      conditionIds: filters.conditionIds,
      certificateStatusIds: filters.certificateStatusIds,
      formatIds: filters.formatIds,
      subtypeIds: filters.subtypeIds,
      issueFormatIds: filters.issueFormatIds,
      areaIds: filters.areaIds,
      search: filters.search,
      catalogVendorId: filters.catalogVendorId,
      catalogNumber: filters.catalogNumber,
      catalogScope: filters.catalogScope,
      searchFields: filters.searchFields,
      issueId: filters.issueId,
      locationId: filters.locationId,
      locationExact: filters.locationExact,
      year: filters.year,
      inCollection: filters.inCollection,
      forSale: filters.forSale,
      forTrade: filters.forTrade,
      noPhotos: filters.noPhotos,
      withPhotos: filters.withPhotos,
      missingCatalogValue: filters.missingCatalogValue,
      variantToSettle: filters.variantToSettle,
      toReview: filters.toReview,
      notOnOpenOffer: filters.notOnOpenOffer,
      notOfferedPlatformId: filters.notOfferedPlatformId,
      excludedPlatformId: filters.excludedPlatformId,
      deliveryStates: filters.deliveryStates,
      includeGone: filters.includeGone,
      tagIds: filters.tagIds,
      tagMode: filters.tagMode,
      faultIds: filters.faultIds,
      multiStamp: filters.multiStamp,
      complete: filters.complete,
      held: filters.held,
      heldAxes: filters.held ? filters.heldAxes : undefined,
    }] as const,
    queryFn: async () => {
      const params = new URLSearchParams();
      if (filters.conditionIds && filters.conditionIds.length > 0)
        params.set("conditionIds", filters.conditionIds.join(","));
      if (filters.certificateStatusIds && filters.certificateStatusIds.length > 0)
        params.set("certificateStatusIds", filters.certificateStatusIds.join(","));
      if (filters.formatIds && filters.formatIds.length > 0)
        params.set("formatIds", filters.formatIds.join(","));
      if (filters.subtypeIds && filters.subtypeIds.length > 0)
        params.set("subtypeIds", filters.subtypeIds.join(","));
      if (filters.issueFormatIds && filters.issueFormatIds.length > 0)
        params.set("issueFormatIds", filters.issueFormatIds.join(","));
      if (filters.areaIds && filters.areaIds.length > 0)
        params.set("areaIds", filters.areaIds.join(","));
      if (filters.search) params.set("search", filters.search);
      if (filters.catalogVendorId) params.set("catalogVendorId", filters.catalogVendorId);
      if (filters.catalogNumber) params.set("catalogNumber", filters.catalogNumber);
      if (filters.catalogScope) params.set(CATALOG_SCOPE_PARAM, filters.catalogScope.join(","));
      if (filters.searchFields) params.set(SEARCH_FIELDS_PARAM, filters.searchFields.join(","));
      if (filters.issueId) params.set("issueId", filters.issueId);
      if (filters.locationId) params.set("locationId", filters.locationId);
      if (filters.locationExact) params.set("locationExact", "true");
      if (filters.year) params.set("year", filters.year);
      if (filters.inCollection) params.set("inCollection", "true");
  if (filters.goal) appendGoalFilterParams(params, filters.goal);
      if (filters.forSale) params.set("forSale", "true");
      if (filters.forTrade) params.set("forTrade", "true");
      if (filters.noPhotos) params.set("noPhotos", "true");
      if (filters.withPhotos) params.set("withPhotos", "true");
      if (filters.missingCatalogValue) params.set("missingCatalogValue", "true");
  if (filters.variantToSettle) params.set("variantToSettle", "true");
  if (filters.toReview) params.set("toReview", "true");
  if (filters.notOnOpenOffer) params.set("notOnOpenOffer", "true");
      if (filters.notOfferedPlatformId)
        params.set("notOfferedPlatformId", filters.notOfferedPlatformId);
      if (filters.excludedPlatformId)
        params.set("excludedPlatformId", filters.excludedPlatformId);
      if (filters.deliveryStates && filters.deliveryStates.length > 0)
        params.set("deliveryStates", filters.deliveryStates.join(","));
      if (filters.includeGone) params.set("includeGone", "true");
      if (filters.multiStamp) params.set("multiStamp", filters.multiStamp);
      if (filters.complete) params.set("complete", filters.complete);
      appendHeldFilterParams(params, filters);
      appendTagFilterParams(params, filters);
      appendFaultFilterParams(params, filters);
      const res = await fetch(
        `/api/collections/${collectionId}/items/valuation-summary?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch holdings valuation");
      return res.json();
    },
  });
}

/** What both halves of the rail's year column are counted under: every filter but the column's own. */
function itemRailParams(filters: InventoryYearFacetFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.conditionIds && filters.conditionIds.length > 0)
    params.set("conditionIds", filters.conditionIds.join(","));
  if (filters.certificateStatusIds && filters.certificateStatusIds.length > 0)
    params.set("certificateStatusIds", filters.certificateStatusIds.join(","));
  if (filters.formatIds && filters.formatIds.length > 0)
    params.set("formatIds", filters.formatIds.join(","));
  if (filters.subtypeIds && filters.subtypeIds.length > 0)
    params.set("subtypeIds", filters.subtypeIds.join(","));
  if (filters.issueFormatIds && filters.issueFormatIds.length > 0)
    params.set("issueFormatIds", filters.issueFormatIds.join(","));
  if (filters.areaIds && filters.areaIds.length > 0)
    params.set("areaIds", filters.areaIds.join(","));
  if (filters.search) params.set("search", filters.search);
  if (filters.catalogVendorId) params.set("catalogVendorId", filters.catalogVendorId);
  if (filters.catalogNumber) params.set("catalogNumber", filters.catalogNumber);
  if (filters.catalogScope) params.set(CATALOG_SCOPE_PARAM, filters.catalogScope.join(","));
  if (filters.searchFields) params.set(SEARCH_FIELDS_PARAM, filters.searchFields.join(","));
  if (filters.stampId) params.set("stampId", filters.stampId);
  if (filters.issueId) params.set("issueId", filters.issueId);
  if (filters.locationId) params.set("locationId", filters.locationId);
  if (filters.locationExact) params.set("locationExact", "true");
  if (filters.inCollection) params.set("inCollection", "true");
  if (filters.goal) appendGoalFilterParams(params, filters.goal);
  if (filters.forSale) params.set("forSale", "true");
  if (filters.forTrade) params.set("forTrade", "true");
  if (filters.noPhotos) params.set("noPhotos", "true");
  if (filters.withPhotos) params.set("withPhotos", "true");
  if (filters.missingCatalogValue) params.set("missingCatalogValue", "true");
  if (filters.variantToSettle) params.set("variantToSettle", "true");
  if (filters.toReview) params.set("toReview", "true");
  if (filters.notOnOpenOffer) params.set("notOnOpenOffer", "true");
  if (filters.notOfferedPlatformId)
    params.set("notOfferedPlatformId", filters.notOfferedPlatformId);
  if (filters.excludedPlatformId)
    params.set("excludedPlatformId", filters.excludedPlatformId);
  if (filters.deliveryStates && filters.deliveryStates.length > 0)
    params.set("deliveryStates", filters.deliveryStates.join(","));
  if (filters.includeGone) params.set("includeGone", "true");
  if (filters.includeDisposed) params.set("includeDisposed", "true");
  if (filters.multiStamp) params.set("multiStamp", filters.multiStamp);
  if (filters.complete) params.set("complete", filters.complete);
  appendHeldFilterParams(params, filters);
  appendTagFilterParams(params, filters);
  appendFaultFilterParams(params, filters);
  return params;
}

/** Distinct issued years present in the current copy set, with counts (#142).
 * Respects every active filter except the year selection itself, so the panel
 * stays stable while a year is selected. */
export function useItemYears(
  collectionId: string,
  filters: InventoryYearFacetFilters,
  enabled = true
) {
  return useQuery<ItemYearFacet[]>({
    enabled,
    queryKey: inventoryKeys.years(collectionId, filters),
    queryFn: async () => {
      const params = itemRailParams(filters);
      const res = await fetch(
        `/api/collections/${collectionId}/items/years?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch inventory years");
      const data = await res.json();
      return data.years;
    },
  });
}

/** The same column by catalogue number (#3822), asked only while the rail stands on numbers. */
export function useItemNumbers(collectionId: string, filters: InventoryYearFacetFilters, enabled: boolean) {
  return useQuery<NumberFacets>({
    enabled,
    queryKey: inventoryKeys.numbers(collectionId, filters),
    queryFn: async () => {
      const params = itemRailParams(filters);
      params.set("by", "number");
      const res = await fetch(`/api/collections/${collectionId}/items/years?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to fetch inventory numbers");
      return (await res.json()).numbers;
    },
  });
}

/** Copies per area, with counts (#843) — the mirror of {@link useItemYears}. Respects every active
 * filter except the area selection itself, the year included, so each row on the rail says what
 * selecting it would list.
 *
 * Built through `itemFilterParams`, the same builder the list uses, rather than a hand-written
 * query string beside it: the rail's numbers and the rows they promise have to be narrowed by one
 * question, and a filter added to the list later must reach this count without anyone remembering
 * to come here. `areaIds` is simply not on {@link InventoryAreaFacetFilters}, so the builder cannot
 * write it. */
export function useItemAreaFacets(
  collectionId: string,
  filters: InventoryAreaFacetFilters
) {
  return useQuery<AreaFacet[]>({
    queryKey: inventoryKeys.areaFacets(collectionId, filters),
    queryFn: async () => {
      const params = itemFilterParams(filters);
      const res = await fetch(
        `/api/collections/${collectionId}/items/areas?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch inventory area facets");
      const data = await res.json();
      return data.areas;
    },
  });
}

/** Stamp nodes (base + variants) that belong to an issue, for the stamp picker.
 *
 * The picker browser's rows are paged (#604), so a row's tree is read here when the row needs it —
 * on expand, or to work out which of its stamps a search matched — rather than riding along with
 * every row on the page. `enabled` is what the caller holds that back with. */
export function useIssueMembers(collectionId: string, issueId: string, enabled = true) {
  return useQuery<StampNodeData[]>({
    queryKey: ["inventory", collectionId, "issueMembers", issueId] as const,
    queryFn: async () => {
      const res = await fetch(
        `/api/collections/${collectionId}/issues/${issueId}/members`
      );
      if (!res.ok) throw new Error("Failed to fetch issue members");
      const data = await res.json();
      return data.members;
    },
    enabled: enabled && !!issueId,
  });
}

/**
 * {@link useIssueMembers} for several issues at once — a run built on a checklist that spans issues
 * (#1225) reads every issue it covers. The same query key per issue, so a stamp added to one of them
 * is re-read by whatever invalidates that issue's tree.
 */
export function useIssuesMembers(collectionId: string, issueIds: readonly string[]) {
  return useQueries({
    queries: issueIds.map((issueId) => ({
      queryKey: ["inventory", collectionId, "issueMembers", issueId] as const,
      queryFn: async (): Promise<StampNodeData[]> => {
        const res = await fetch(`/api/collections/${collectionId}/issues/${issueId}/members`);
        if (!res.ok) throw new Error("Failed to fetch issue members");
        const data = await res.json();
        return data.members;
      },
    })),
    combine: (results) => ({
      members: issueIds.map((issueId, i) => ({ issueId, members: results[i]?.data ?? [] })),
      isLoading: results.some((r) => r.isLoading),
      /** Asks again for the issues whose read failed; null when none did. */
      retry: results.some((r) => r.isError && !r.data)
        ? () => results.forEach((r) => void (r.isError && !r.data && r.refetch()))
        : null,
    }),
  });
}

/** Refinement history for a copy (#100). Fetched lazily when a history view is opened. */
export function useItemVariantHistory(
  collectionId: string,
  itemId: string | null,
  enabled: boolean
) {
  return useQuery<ItemVariantHistoryData[]>({
    queryKey: ["inventory", collectionId, "variantHistory", itemId] as const,
    queryFn: async () => {
      const res = await fetch(
        `/api/collections/${collectionId}/items/${itemId}/variant-history`
      );
      if (!res.ok) throw new Error("Failed to fetch variant history");
      const data = await res.json();
      return data.history;
    },
    enabled: enabled && !!itemId,
  });
}

/**
 * The stamps one copy carries (#746), for the copy dialog's stamp list.
 *
 * Fetched when the dialog opens rather than carried on the list row: a carrier is a small minority
 * of copies and its entries are needed by the one screen that edits them, so paying for a second
 * read per page of rows would be paying for every copy to answer a question about a few.
 *
 * Keyed under the inventory prefix, so a save's `invalidateList` re-reads it — the dialog can be
 * reopened on the same copy straight after a save, and a stale list of stamps there would be a list
 * of what the piece carried a moment ago.
 */
export function useItemStamps(collectionId: string, itemId: string | null, enabled = true) {
  return useQuery<ItemStampsRead>({
    queryKey: ["inventory", collectionId, "itemStamps", itemId] as const,
    queryFn: async () => {
      const { getItemStampsAction } = await import("@/app/actions/items");
      return getItemStampsAction(collectionId, itemId!);
    },
    enabled: enabled && !!itemId,
  });
}

/**
 * The copy numbered `itemNo` whatever the list's filters say, or null when the collection has none
 * (#2136). Read only for an empty `#123` search, so the list can say whether the copy exists and is
 * being hidden: the search alone, sold, traded-away and written-off copies included, no area, year
 * or other filter. Under the `inventory` key, so an edit refreshes it with the list.
 */
export function useCopyByNumber(collectionId: string, itemNo: number | null, enabled: boolean) {
  return useQuery<ItemListItem | null>({
    queryKey: ["inventory", collectionId, "copyByNumber", itemNo] as const,
    queryFn: async () => {
      const params = new URLSearchParams({
        search: `#${itemNo}`,
        includeGone: "true",
        includeDisposed: "true",
      });
      const res = await fetch(`/api/collections/${collectionId}/items?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to look up the copy");
      const data: InventoryItemsPage = await res.json();
      return data.items[0] ?? null;
    },
    enabled: enabled && itemNo !== null,
  });
}

/** Contact suggestions for the acquisition-source autocomplete (#108). Backed by the
 * #107 search API; disabled until the user types (the dropdown only opens then). */
export function useContactSearch(collectionId: string, query: string) {
  return useQuery<ContactData[]>({
    queryKey: ["inventory", collectionId, "contactSearch", query] as const,
    queryFn: async () => {
      const params = new URLSearchParams({ q: query });
      const res = await fetch(
        `/api/collections/${collectionId}/contacts/search?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to search contacts");
      const data = await res.json();
      return data.items;
    },
    // The dropdown only opens once the user types; skip the redundant empty-query
    // fetch on mount (matches useIssueSearch).
    enabled: query.length >= 1,
  });
}

export function useInvalidateContacts() {
  const queryClient = useQueryClient();
  return {
    invalidateContacts: (collectionId: string) =>
      queryClient.invalidateQueries({
        queryKey: ["inventory", collectionId, "contactSearch"],
      }),
  };
}

/** Stamp/variant suggestions for the inventory picker autocomplete (#104). Backed
 * by the stamp-search API; disabled until the user types (the dropdown only opens
 * then), matching {@link useContactSearch}. */
export function useStampPickerSearch(collectionId: string, query: string) {
  // The catalogues a number is searched in (#2529) — the one choice every list and picker shares.
  const { scope } = useCatalogSearchScope();
  return useQuery<StampSearchItem[]>({
    queryKey: ["inventory", collectionId, "stampSearch", query, scope] as const,
    queryFn: async () => {
      const params = new URLSearchParams({ q: query });
      if (scope) params.set(CATALOG_SCOPE_PARAM, scope.join(","));
      const res = await fetch(
        `/api/collections/${collectionId}/stamps/search?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to search stamps");
      const data = await res.json();
      return data.items;
    },
    enabled: query.length >= 1,
  });
}

/**
 * What the collection already holds of one stamp, and what it is still after (#562) — the intake
 * step's *what you already hold* line.
 *
 * Keyed under the inventory prefix so `invalidateList` covers it; nothing invalidates it after an
 * intake, and nothing needs to: the dialog mounts afresh on each pick and the query is stale by
 * then, so the line is re-read for the stamp being looked at rather than kept in step for the
 * hundreds that are not.
 */
export function useStampHoldings(collectionId: string, stampId: string | null) {
  return useQuery<StampHoldings | null>({
    queryKey: ["inventory", collectionId, "stampHoldings", stampId] as const,
    queryFn: async () => {
      const params = new URLSearchParams({ stampId: stampId! });
      const res = await fetch(
        `/api/collections/${collectionId}/stamps/holdings?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch what you hold of this stamp");
      const data = await res.json();
      return data.holdings;
    },
    enabled: !!stampId,
  });
}

/**
 * The held copies of one stamp **with their photos** (#1207), for the intake step's comparison —
 * the copies {@link useStampHoldings} counts, listed.
 *
 * Its own query rather than a field on the holdings: the line is read on every identification, the
 * pictures only when the collector opens them. Keyed under the inventory prefix for the same reason
 * the holdings are, so a copy write re-reads it.
 */
export function useHeldCopyPictures(
  collectionId: string,
  stampId: string,
  excludeItemId: string | null
) {
  return useQuery<HeldCopyPicture[]>({
    queryKey: ["inventory", collectionId, "heldCopyPictures", stampId, excludeItemId] as const,
    queryFn: async () => {
      const params = new URLSearchParams({ stampId });
      if (excludeItemId) params.set("exclude", excludeItemId);
      const res = await fetch(
        `/api/collections/${collectionId}/stamps/holdings/copies?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch the copies you hold of this stamp");
      const data = await res.json();
      return data.copies;
    },
  });
}

/** Certificate statuses for the add-copy dialog opened from list rows (#111). Mirrors
 * {@link useCollectionConditions}; both feed the add/edit dialog's selects client-side so
 * the stamp/issue lists don't have to thread server-loaded props down to every row.
 *
 * Re-exported from the shared hook rather than declared again: this file held a second copy under
 * its own query key, so a screen drawing coloured certificate chips (#728) and opening the copy
 * dialog would have fetched the same small dictionary twice and been able to show two answers. */
export { useCollectionCertificateStatuses } from "@/app/c/[collectionSlug]/shared/use-certificate-statuses";

/** Physical formats for the copy dialog's format select. Fetched client-side for the same
 * reason as {@link useCollectionCertificateStatuses}: the dialog is opened from four different
 * screens, and threading one more dictionary through every one of them buys nothing. */
export function useCollectionFormats(collectionId: string) {
  return useQuery<StampFormatData[]>({
    queryKey: ["stampFormats", collectionId] as const,
    queryFn: async () => {
      const { getStampFormatsAction } = await import("@/app/actions/stamp-formats");
      return getStampFormatsAction(collectionId);
    },
    staleTime: 60_000,
  });
}

/** Storage locations for the add-copy dialog opened from list rows and the read-only
 * popup (#56). Mirrors {@link useCollectionCertificateStatuses}: fetched client-side so
 * the stamp/issue lists don't thread server-loaded locations down to every row.
 *
 * Re-read on every window focus, unlike the other dictionaries (#624). A new location is created
 * *mid-task*, in the other tab, precisely because the copies in hand need somewhere to go — and the
 * collector comes straight back to file them, well inside any stale window. Refetching whenever the
 * tab regains focus is what makes the picker show it without a reload; the list is a handful of rows,
 * so asking again costs about as much as deciding not to. */
export function useCollectionLocations(collectionId: string) {
  return useQuery<LocationData[]>({
    queryKey: ["locations", collectionId] as const,
    queryFn: async () => {
      const { getLocationsAction } = await import("@/app/actions/locations");
      return getLocationsAction(collectionId);
    },
    staleTime: 60_000,
    refetchOnWindowFocus: "always",
  });
}

export function useInvalidateInventory() {
  const queryClient = useQueryClient();
  return {
    invalidateList: (collectionId: string) =>
      queryClient.invalidateQueries({
        queryKey: inventoryKeys.all(collectionId),
      }),
    /** Refresh the picker popup's area→issue→stamp data after an inline create
     * (#105), so a new issue/stamp shows without touching the inventory list. */
    invalidatePickerData: (collectionId: string) => {
      // The browser's pages and year facets are the issues list's own caches since #604, and a
      // prefix override an inline-created issue carries (#377) is keyed under the same root — one
      // invalidation covers the rows, the facets and the chips they render through.
      queryClient.invalidateQueries({
        queryKey: ["issues", collectionId],
      });
      queryClient.invalidateQueries({
        queryKey: ["inventory", collectionId, "issueMembers"],
      });
    },
  };
}
