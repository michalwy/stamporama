"use client";

import type { NumberFacets } from "@/lib/catalog-number-ranges";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { CATALOG_SCOPE_PARAM } from "@/lib/catalog-search-scope";
import type { IssueListItem, IssueSortBy, YearFacet } from "@/lib/issues";
import type { StampNodeData } from "@/lib/shell/issue-reads";
import type { AreaFacet } from "@/lib/area-facets";
import { appendTagFilterParams, type TagFilterOpts } from "@/lib/tag-filter";
import { appendGoalFilterParams, type GoalFilter } from "@/lib/collecting-goal-mark-rules";
import { appendIssueFormatParam } from "@/lib/issue-format-filter";
import { SEARCH_FIELDS_PARAM } from "@/lib/search-fields";
import type { IssueSearchField } from "@/lib/issue-search-fields";
import { appendIssueListScopeParams, type IssueListScope } from "@/lib/issue-list-params";
import {
  keepRowsAcrossTreeChange,
  type AreaSelection,
} from "@/app/c/[collectionSlug]/shared/area-scope-placeholder";
import type { SortOption } from "@/app/c/[collectionSlug]/shared/list-toolbar";

/** The orders an issue list can be read in — the Issues list's and the stamp picker's (#2669), one
 *  list so the picker offers exactly what the Issues list does and nothing of its own. */
export const ISSUE_SORT_KEYS: readonly IssueSortBy[] = ["year", "name", "catalogNumber"];
export const ISSUE_SORT_OPTIONS: readonly SortOption[] = [
  { value: "year", label: "Year" },
  { value: "name", label: "Name" },
  { value: "catalogNumber", label: "Catalog number" },
];

interface IssuesPage {
  items: IssueListItem[];
  nextCursor: string | null;
}

/** The list's narrowing (`IssueListScope`, the one shape the route and the run over the shown issues
 *  read, #2664) and how its rows are drawn. */
export interface IssueListFilters extends IssueListScope {
  sortBy?: IssueSortBy;
  sortDir?: "asc" | "desc";
  /** Condition whose price fills the price column / issue totals. */
  displayConditionId?: string | null;
  /** Format whose price fills the price column / issue totals (#343); null is the single. */
  displayFormatId?: string | null;
}

/** Filters that affect the year facet counts (everything except year itself). */
export interface IssueYearFacetFilters extends TagFilterOpts {
  /** The Goal filter (#3128), beside area and years. */
  goal?: GoalFilter;
  /** The issue format filter (#2440): issues holding a stamp in one of these. */
  issueFormatIds?: string[];
  areaIds?: string[];
  search?: string;
  searchCatalogVendorId?: string;
  searchCatalogNumber?: string;
  searchFields?: IssueSearchField[];
  catalogVendorId?: string;
  catalogNumber?: string;
  /** The catalogues a number is searched in (#2529); absent is every one. */
  catalogScope?: string[];
}

/** Filters that affect the area facet counts (#843) — everything except the area selection itself,
 *  which is why `year` is in here and out of {@link IssueYearFacetFilters}. */
export interface IssueAreaFacetFilters extends TagFilterOpts {
  /** The Goal filter (#3128), beside area and years. */
  goal?: GoalFilter;
  /** The issue format filter (#2440): issues holding a stamp in one of these. */
  issueFormatIds?: string[];
  search?: string;
  searchCatalogVendorId?: string;
  searchCatalogNumber?: string;
  searchFields?: IssueSearchField[];
  catalogVendorId?: string;
  catalogNumber?: string;
  /** The catalogues a number is searched in (#2529); absent is every one. */
  catalogScope?: string[];
  /** "none" for the no-year bucket, otherwise a numeric year string. */
  year?: string;
}

export const issueKeys = {
  all: (collectionId: string) => ["issues", collectionId] as const,
  list: (collectionId: string, filters: IssueListFilters) =>
    ["issues", collectionId, "list", filters] as const,
  years: (collectionId: string, filters: IssueYearFacetFilters) =>
    ["issues", collectionId, "years", filters] as const,
  numbers: (collectionId: string, filters: IssueYearFacetFilters) =>
    ["issues", collectionId, "numbers", filters] as const,
  areaFacets: (collectionId: string, filters: IssueAreaFacetFilters) =>
    ["issues", collectionId, "area-facets", filters] as const,
  members: (
    collectionId: string,
    issueId: string,
    displayConditionId?: string | null,
    displayFormatId?: string | null
  ) =>
    [
      "issues",
      collectionId,
      "members",
      issueId,
      displayConditionId ?? null,
      displayFormatId ?? null,
    ] as const,
};

export function useIssuesInfinite(
  collectionId: string,
  filters: IssueListFilters,
  /** Pass it where the area ids are resolved client-side against the tree — the stamp picker —
   *  so an area added under the selection does not blank the rows (#977). */
  areaSelection?: AreaSelection
) {
  return useInfiniteQuery<IssuesPage>({
    queryKey: issueKeys.list(collectionId, filters),
    ...(areaSelection &&
      keepRowsAcrossTreeChange<InfiniteData<IssuesPage>>(
        areaSelection,
        issueKeys.list(collectionId, { ...filters, areaIds: undefined })
      )),
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams();
      if (pageParam) params.set("offset", pageParam as string);
      // The narrowing through the one writer the run over the shown issues uses too (#2664).
      appendIssueListScopeParams(params, filters);
      if (filters.displayConditionId) params.set("displayConditionId", filters.displayConditionId);
      if (filters.displayFormatId) params.set("displayFormatId", filters.displayFormatId);
      if (filters.sortBy) params.set("sortBy", filters.sortBy);
      if (filters.sortDir) params.set("sortDir", filters.sortDir);
      const res = await fetch(
        `/api/collections/${collectionId}/issues?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch issues");
      return res.json();
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

/** What both halves of the rail's year column are counted under: every filter but the column's own. */
function issueRailParams(filters: IssueYearFacetFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.areaIds && filters.areaIds.length > 0)
    params.set("areaIds", filters.areaIds.join(","));
  if (filters.search) params.set("search", filters.search);
  if (filters.searchCatalogVendorId)
    params.set("searchCatalogVendorId", filters.searchCatalogVendorId);
  if (filters.searchCatalogNumber)
    params.set("searchCatalogNumber", filters.searchCatalogNumber);
  if (filters.searchFields) params.set(SEARCH_FIELDS_PARAM, filters.searchFields.join(","));
  if (filters.catalogVendorId) params.set("catalogVendorId", filters.catalogVendorId);
  if (filters.catalogNumber) params.set("catalogNumber", filters.catalogNumber);
  if (filters.catalogScope) params.set(CATALOG_SCOPE_PARAM, filters.catalogScope.join(","));
  appendTagFilterParams(params, filters);
  if (filters.goal) appendGoalFilterParams(params, filters.goal);
  appendIssueFormatParam(params, filters.issueFormatIds);
  return params;
}

export function useIssueYears(
  collectionId: string,
  filters: IssueYearFacetFilters,
  /** As on `useIssuesInfinite` (#977). */
  areaSelection?: AreaSelection,
  enabled = true
) {
  return useQuery<YearFacet[]>({
    enabled,
    queryKey: issueKeys.years(collectionId, filters),
    ...(areaSelection &&
      keepRowsAcrossTreeChange<YearFacet[]>(
        areaSelection,
        issueKeys.years(collectionId, { ...filters, areaIds: undefined })
      )),
    queryFn: async () => {
      const params = issueRailParams(filters);
      const res = await fetch(
        `/api/collections/${collectionId}/issues/years?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch issue years");
      const data = await res.json();
      return data.years;
    },
  });
}

/** The same column by catalogue number (#3822), asked only while the rail stands on numbers. */
export function useIssueNumbers(
  collectionId: string,
  filters: IssueYearFacetFilters,
  enabled: boolean,
  areaSelection?: AreaSelection
) {
  return useQuery<NumberFacets>({
    enabled,
    queryKey: issueKeys.numbers(collectionId, filters),
    ...(areaSelection &&
      keepRowsAcrossTreeChange<NumberFacets>(
        areaSelection,
        issueKeys.numbers(collectionId, { ...filters, areaIds: undefined })
      )),
    queryFn: async () => {
      const params = issueRailParams(filters);
      params.set("by", "number");
      const res = await fetch(`/api/collections/${collectionId}/issues/years?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to fetch issue numbers");
      return (await res.json()).numbers;
    },
  });
}

export function useIssueAreaFacets(
  collectionId: string,
  filters: IssueAreaFacetFilters
) {
  return useQuery<AreaFacet[]>({
    queryKey: issueKeys.areaFacets(collectionId, filters),
    queryFn: async () => {
      const params = new URLSearchParams();
      if (filters.search) params.set("search", filters.search);
      if (filters.searchCatalogVendorId)
        params.set("searchCatalogVendorId", filters.searchCatalogVendorId);
      if (filters.searchCatalogNumber)
        params.set("searchCatalogNumber", filters.searchCatalogNumber);
      if (filters.searchFields) params.set(SEARCH_FIELDS_PARAM, filters.searchFields.join(","));
      if (filters.catalogVendorId) params.set("catalogVendorId", filters.catalogVendorId);
      if (filters.catalogNumber) params.set("catalogNumber", filters.catalogNumber);
      if (filters.catalogScope) params.set(CATALOG_SCOPE_PARAM, filters.catalogScope.join(","));
      appendTagFilterParams(params, filters);
      if (filters.goal) appendGoalFilterParams(params, filters.goal);
      appendIssueFormatParam(params, filters.issueFormatIds);
      if (filters.year) params.set("year", filters.year);
      const res = await fetch(
        `/api/collections/${collectionId}/issues/areas?${params.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch issue area facets");
      const data = await res.json();
      return data.areas;
    },
  });
}

export function useIssueMembers(
  collectionId: string,
  issueId: string,
  enabled: boolean,
  displayConditionId?: string | null,
  displayFormatId?: string | null
) {
  return useQuery<StampNodeData[]>({
    queryKey: issueKeys.members(collectionId, issueId, displayConditionId, displayFormatId),
    queryFn: async () => {
      const params = new URLSearchParams();
      if (displayConditionId) params.set("displayConditionId", displayConditionId);
      if (displayFormatId) params.set("displayFormatId", displayFormatId);
      const qs = params.toString();
      const res = await fetch(
        `/api/collections/${collectionId}/issues/${issueId}/members${qs ? `?${qs}` : ""}`
      );
      if (!res.ok) throw new Error("Failed to fetch members");
      const data = await res.json();
      return data.members;
    },
    enabled,
  });
}

// The whole-issues-cache counterpart to this lives in `shared/use-invalidate-stamps-and-issues.ts`
// and invalidates the stamps cache with it (#918) — an issue's name, year and checklists are drawn
// on the stamp rows that belong to it, so the two never go stale singly. What is left here is the
// genuinely narrower act: one issue's expanded tree, after a reorder that moved nothing else.
export function useInvalidateIssues() {
  const queryClient = useQueryClient();
  return {
    invalidateMembers: (collectionId: string, issueId: string) =>
      // Prefix match so every display-condition / display-format variant of this issue's members
      // is invalidated (the full key carries both as trailing segments, #238/#343).
      queryClient.invalidateQueries({
        queryKey: ["issues", collectionId, "members", issueId],
      }),
  };
}
