"use client";

import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import type {
  CopyDispositionFilter,
  LotCopySort,
  LotCopyFilter,
  LotIntakeSummary,
  LotStateFilter,
  PurchaseIntakeSummary,
} from "@/lib/intake/intake-copies";
import type { ItemListItem } from "@/lib/holdings/copy-list";
import type { SetCompletenessByIssue } from "@/lib/lot-set-completeness";
import type { PurchaseReturn } from "@/lib/purchase-return";
import type { CopyContainer } from "@/lib/lot-selection";
import type { LocationRefInUse } from "@/lib/location-ref";
import { formatTilePhotoRoles, type TilePhotoRole } from "@/lib/tile-photo-roles";
import {
  formatIntakeGroupAxes,
  type IntakeGroupAxis,
  type IntakeGroupNode,
} from "@/lib/intake-groups";
import type { LotCopyRowFields } from "@/lib/lots";
import {
  keepVanishedGroups,
  lotCopiesKeys,
  patchCopyInPages,
  staleAfterCopyEdit,
  staleAfterWrite,
} from "./lot-copies-keys";

interface LotCopiesPage {
  items: ItemListItem[];
  nextCursor: string | null;
}

/** The two filter axes the sort screen can narrow its copies by (#622) — the header chip and what
 * the copies are kept for. Travel together everywhere: the paged reads, the summaries whose issue
 * groups must not outlive them (#623), and the containers a selection records. */
export interface IntakeFilterParams {
  filter?: LotCopyFilter;
  disposition?: CopyDispositionFilter;
}

/** What the order-level reads narrow by: the two axes, and the lot state (#1394). */
export type OrderFilterParams = Pick<LotCopiesParams, "filter" | "disposition" | "lotState">;

export interface LotCopiesParams extends IntakeFilterParams {
  /** Open or closed lots only (#1394). Beside the two axes rather than one of them: it is read by
   * the order-level list and summary alone, and a container a tick records never carries it — see
   * `LotStateFilter`. Part of the key, as every filter is. */
  lotState?: LotStateFilter;
  sort?: LotCopySort;
  sortDir?: "asc" | "desc";
  /** Photo slots that must be free, for a scan tile's assign list (#567). Part of the params, so it
   * is part of the query key: two tiles needing different slots are two different lists, and one
   * needing the same slots is served from cache. */
  freePhotoSlots?: readonly TilePhotoRole[];
  /** Restrict to a single issue group (issue id or `"__none__"`) for the grouped view. */
  issueKey?: string;
  /** Restrict to one area heading (area id or `"__none__"`) (#1189). */
  areaKey?: string;
  /** Restrict to one year-of-issue heading (the year as digits, or `"__none__"`) (#1189). */
  yearKey?: string;
}

export { lotCopiesKeys };

/** A server-resolved bulk scope (#172/#571): the lot or purchase the screen is about, plus the
 * selection's own dimensions. Mirrors the server `LotBulkScope` minus the collection id. */
export interface BulkScopeClient {
  lotId?: string;
  purchaseId?: string;
  onlyOpenLots?: boolean;
  /** The ticked containers — a lot, an issue group, or everything — unioned. */
  selectors?: CopyContainer[];
  /** Copies ticked one by one, taken in addition to the containers. */
  itemIds?: string[];
  excludeSelectors?: CopyContainer[];
  excludeItemIds?: string[];
}

/** The scope as name/value pairs — the one encoding both the count read and the write use, so
 * what the bar says it is about and what the write touches cannot drift apart (#571). The
 * containers go as JSON: they are records of optional fields, and flattening them into parallel
 * lists is exactly how a lot and an issue key end up paired with the wrong partner. */
export function bulkScopeFields(scope: BulkScopeClient): [string, string][] {
  const out: [string, string][] = [];
  const put = (name: string, value: string | undefined) => {
    if (value) out.push([name, value]);
  };
  put("lotId", scope.lotId);
  put("purchaseId", scope.purchaseId);
  put("selectors", scope.selectors?.length ? JSON.stringify(scope.selectors) : undefined);
  put(
    "excludeSelectors",
    scope.excludeSelectors?.length ? JSON.stringify(scope.excludeSelectors) : undefined
  );
  put("itemIds", scope.itemIds?.join(","));
  put("excludeItemIds", scope.excludeItemIds?.join(","));
  if (scope.onlyOpenLots) out.push(["onlyOpenLots", "true"]);
  return out;
}

/** How many copies the current selection holds (#571). Read from the server because the bar
 * cannot count itself: a ticked issue group under a filter chip has no client-side figure, and
 * `unpriced` is a valuation rather than a column. `placeholderData` keeps the last number on
 * screen while a tick is being counted, so the bar never blinks to nothing mid-selection. */
export function useLotSelectionCount(collectionId: string, scope: BulkScopeClient | null) {
  const fields = scope ? bulkScopeFields(scope) : [];
  return useQuery<{ count: number }>({
    queryKey: ["lot-copies", collectionId, "selection-count", fields] as const,
    queryFn: async () => {
      const res = await fetch(
        `/api/collections/${collectionId}/purchases/selection-count?${new URLSearchParams(
          fields
        ).toString()}`
      );
      if (!res.ok) throw new Error("Failed to count the selection");
      return res.json();
    },
    placeholderData: (prev) => prev,
    enabled: !!scope,
  });
}

/** Which copies of a selection already sit in `locationId`, tallied by ref (#1535) — what the Store
 * dialog's figure strip subtracts from *Adding*. Under the `lot-copies` key, so the refresh after
 * any intake write reads it again. Disabled until a location is chosen: a ref names nothing
 * without one. */
export function useLotSelectionRefs(
  collectionId: string,
  scope: BulkScopeClient,
  locationId: string
) {
  const fields = bulkScopeFields(scope);
  return useQuery<LocationRefInUse[]>({
    queryKey: ["lot-copies", collectionId, "selection-refs", locationId, fields] as const,
    queryFn: async () => {
      const res = await fetch(
        `/api/collections/${collectionId}/purchases/selection-refs?${new URLSearchParams([
          ["locationId", locationId],
          ...fields,
        ]).toString()}`
      );
      if (!res.ok) throw new Error("Failed to read the selection's refs");
      return res.json();
    },
    enabled: !!locationId,
  });
}

function buildCopyParams(params: LotCopiesParams, offset?: string): URLSearchParams {
  const sp = new URLSearchParams();
  if (offset) sp.set("offset", offset);
  if (params.sort) sp.set("sort", params.sort);
  if (params.sortDir) sp.set("sortDir", params.sortDir);
  if (params.filter) sp.set("filter", params.filter);
  if (params.disposition) sp.set("disposition", params.disposition);
  if (params.lotState) sp.set("lotState", params.lotState);
  if (params.issueKey) sp.set("issueKey", params.issueKey);
  if (params.areaKey) sp.set("areaKey", params.areaKey);
  if (params.yearKey) sp.set("yearKey", params.yearKey);
  if (params.freePhotoSlots?.length) {
    sp.set("freePhotoSlots", formatTilePhotoRoles(params.freePhotoSlots));
  }
  return sp;
}

/** Infinite (cursor) list of a lot's copies for the paginated intake view (#172). Ordering,
 * filtering, and the issue-group scope are resolved server-side so scrolling never drops a
 * copy — replacing the old whole-lot load capped at 1000. */
export function useLotCopiesInfinite(
  collectionId: string,
  lotId: string,
  params: LotCopiesParams,
  enabled = true,
  /**
   * How long a fetched page stays fresh. Default 0, as everywhere else on this screen.
   *
   * The scan-tile assign list (#567) sets one, because it *waits* for a non-stale answer before
   * choosing which outcome to open on: at the default every reopen refetches, so a card of forty
   * tiles would pause forty times. Invalidation is unaffected — `isInvalidated` short-circuits
   * ahead of `staleTime` in `isStaleByTime` — so every write on this screen still forces the next
   * open to re-ask, which is what the caller's window is sized against.
   */
  staleTime = 0
) {
  return useInfiniteQuery<LotCopiesPage>({
    queryKey: lotCopiesKeys.list(collectionId, lotId, params),
    staleTime,
    queryFn: async ({ pageParam }) => {
      const sp = buildCopyParams(params, pageParam as string | undefined);
      const res = await fetch(
        `/api/collections/${collectionId}/purchases/lots/${lotId}/copies?${sp.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch lot copies");
      return res.json();
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled,
  });
}

/** Infinite (cursor) list of a whole purchase's copies (across all lots), for the order-level
 * intake view with "By lot" grouping off — one globally-ordered flat/by-issue stream (#172) — and,
 * since #586, for a scan tile's assign list, whose candidates are the order's copies rather than
 * one lot's. `staleTime` carries the same reasoning it does on the per-lot read above. */
export function usePurchaseCopiesInfinite(
  collectionId: string,
  purchaseId: string,
  params: LotCopiesParams,
  enabled = true,
  staleTime = 0
) {
  return useInfiniteQuery<LotCopiesPage>({
    queryKey: lotCopiesKeys.purchaseList(collectionId, purchaseId, params),
    staleTime,
    queryFn: async ({ pageParam }) => {
      const sp = buildCopyParams(params, pageParam as string | undefined);
      const res = await fetch(
        `/api/collections/${collectionId}/purchases/${purchaseId}/copies?${sp.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch purchase copies");
      return res.json();
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled,
  });
}

/** Whole-lot aggregates (header counts, cost-estimate denominator, derived label, issue
 * groups) the paginated views can no longer compute client-side (#172).
 *
 * Takes the list's filters, and keys on them: the issue groups it reports are the groups the filters
 * leave with copies in them (#623), so a summary shared across chips would keep drawing the ones the
 * chip just emptied. The chip counts inside it stay whole-lot whatever is passed. */
export function useLotSummary(
  collectionId: string,
  lotId: string,
  filters: IntakeFilterParams = {},
  /** How the view is piled up (#1189). Part of the key: the headings the summary reports are the
   * headings of *these* axes, so two groupings are two caches rather than one that flickers. */
  groupBy: readonly IntakeGroupAxis[] = [],
  enabled = true
) {
  return useQuery<LotIntakeSummary>({
    queryKey: lotCopiesKeys.summary(collectionId, lotId, filters, groupBy),
    queryFn: async () => {
      const sp = buildCopyParams(filters);
      if (groupBy.length) sp.set("groupBy", formatIntakeGroupAxes(groupBy));
      const res = await fetch(
        `/api/collections/${collectionId}/purchases/lots/${lotId}/copies/summary?${sp.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch lot summary");
      return res.json();
    },
    enabled,
  });
}

/** Whole-purchase aggregates for the order-level view (#172): the per-lot estimate denominator
 * (each copy's estimate uses its own lot's pool + weight base) and issue groups merged across
 * all the purchase's lots. */
export function usePurchaseSummary(
  collectionId: string,
  purchaseId: string,
  filters: OrderFilterParams = {},
  /** How the view is piled up (#1189) — see {@link useLotSummary}. */
  groupBy: readonly IntakeGroupAxis[] = [],
  enabled = true
) {
  return useQuery<PurchaseIntakeSummary>({
    queryKey: lotCopiesKeys.purchaseSummary(collectionId, purchaseId, filters, groupBy),
    queryFn: async () => {
      const sp = buildCopyParams(filters);
      if (groupBy.length) sp.set("groupBy", formatIntakeGroupAxes(groupBy));
      const res = await fetch(
        `/api/collections/${collectionId}/purchases/${purchaseId}/copies/summary?${sp.toString()}`
      );
      if (!res.ok) throw new Error("Failed to fetch purchase summary");
      return res.json();
    },
    enabled,
  });
}

/** What the order cost against what selling its copies has brought back (#559). Keyed under the
 * purchase's copies, since attaching, removing or closing copies moves the figure exactly as a sale
 * does — one invalidation covers both. */
export function usePurchaseReturn(collectionId: string, purchaseId: string, enabled = true) {
  return useQuery<PurchaseReturn>({
    queryKey: lotCopiesKeys.purchaseReturn(collectionId, purchaseId),
    queryFn: async () => {
      const res = await fetch(`/api/collections/${collectionId}/purchases/${purchaseId}/return`);
      if (!res.ok) throw new Error("Failed to fetch purchase return");
      return res.json();
    },
    enabled,
  });
}

/** The same figure for one lot (#559). Loaded beside the lot's own summary, and only while the lot
 * card is expanded — a collapsed lot draws no bar to put it in. */
export function useLotReturn(collectionId: string, lotId: string, enabled = true) {
  return useQuery<PurchaseReturn>({
    queryKey: lotCopiesKeys.lotReturn(collectionId, lotId),
    queryFn: async () => {
      const res = await fetch(
        `/api/collections/${collectionId}/purchases/lots/${lotId}/return`
      );
      if (!res.ok) throw new Error("Failed to fetch lot return");
      return res.json();
    },
    enabled,
  });
}

/**
 * Per-checklist for-sale completeness for a lot's issue groups (#563), keyed by issue id.
 *
 * One read for **every** group on screen rather than one per header: the copies are cursor-paged but
 * the groups are not, so this costs the same whether the collector scrolls to the end of the lot or
 * not. Loaded only while the card is open *and* grouped by issue — there is nowhere else to draw it,
 * and the collection-wide half is the expensive one.
 *
 * Keyed under the lot's copies, so filing, sorting or re-identifying a copy refetches it along with
 * everything else: moving a copy to *For sale*, or out of `ordered`, is exactly what moves this
 * figure.
 */
export function useLotSetCompleteness(collectionId: string, lotId: string, enabled = true) {
  return useQuery<SetCompletenessByIssue>({
    queryKey: lotCopiesKeys.completeness(collectionId, lotId),
    queryFn: async () => {
      const res = await fetch(
        `/api/collections/${collectionId}/purchases/lots/${lotId}/copies/completeness`
      );
      if (!res.ok) throw new Error("Failed to fetch lot completeness");
      return res.json();
    },
    enabled,
  });
}

/** The same for the order-level *by issue* view, whose groups span every lot of the purchase — so
 * *from here* reads as "arrived in this parcel". */
export function usePurchaseSetCompleteness(
  collectionId: string,
  purchaseId: string,
  enabled = true
) {
  return useQuery<SetCompletenessByIssue>({
    queryKey: lotCopiesKeys.purchaseCompleteness(collectionId, purchaseId),
    queryFn: async () => {
      const res = await fetch(
        `/api/collections/${collectionId}/purchases/${purchaseId}/copies/completeness`
      );
      if (!res.ok) throw new Error("Failed to fetch purchase completeness");
      return res.json();
    },
    enabled,
  });
}

/** Invalidate every lot-copies list and summary for a collection after a copy/lot mutation,
 * so paginated pages and their aggregates refetch together — or, given the lots a write touched,
 * only what that write can have moved (#1409; `staleAfterWrite`). */
export function useInvalidateLotCopies() {
  const queryClient = useQueryClient();
  return {
    invalidateLotCopies: (collectionId: string) =>
      queryClient.invalidateQueries({ queryKey: lotCopiesKeys.all(collectionId) }),
    invalidateLotCopiesAfter: (collectionId: string, touchedLotIds: ReadonlySet<string> | null) =>
      queryClient.invalidateQueries({
        predicate: (query) => staleAfterWrite(query.queryKey, collectionId, touchedLotIds),
      }),
    /** Set one copy's row fields in every list of copies that holds it (#2262) — the lot's lists and
     *  the order's alike, whatever their filters, since the same copy can be on screen in either. */
    patchCopyRow: (collectionId: string, itemId: string, patch: Partial<LotCopyRowFields>) => {
      for (const query of queryClient.getQueryCache().findAll({
        queryKey: lotCopiesKeys.all(collectionId),
        predicate: (q) => q.queryKey[3] === "list" || q.queryKey[4] === "list",
      })) {
        queryClient.setQueryData<InfiniteData<LotCopiesPage>>(query.queryKey, (data) =>
          patchCopyInPages(data, itemId, patch)
        );
      }
    },
    /** Re-read what a copy's own row edit can have moved, its row having been set in place (#2262;
     *  `staleAfterCopyEdit`). A summary on screen is re-read and then given back any heading the
     *  read dropped, so the row under it stays in view. */
    refreshAfterCopyEdit: async (collectionId: string, lotIds: ReadonlySet<string>) => {
      const summaries = queryClient
        .getQueryCache()
        .findAll({
          queryKey: lotCopiesKeys.all(collectionId),
          predicate: (q) => staleAfterCopyEdit(q.queryKey, collectionId, lotIds) === "summary",
        });
      await Promise.all([
        queryClient.invalidateQueries({
          predicate: (q) => staleAfterCopyEdit(q.queryKey, collectionId, lotIds) === "stale",
        }),
        ...summaries.map(async (query) => {
          const before = query.state.data as { groupTree: IntakeGroupNode[] } | undefined;
          await queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true });
          const after = queryClient.getQueryData<{ groupTree: IntakeGroupNode[] }>(query.queryKey);
          // Only a read that came back: an inactive summary is left invalidated, and setting its
          // data would mark it fresh again.
          if (!before || !after || after === before) return;
          const groupTree = keepVanishedGroups(before.groupTree, after.groupTree);
          if (groupTree !== after.groupTree) {
            queryClient.setQueryData(query.queryKey, { ...after, groupTree });
          }
        }),
      ]);
    },
  };
}
