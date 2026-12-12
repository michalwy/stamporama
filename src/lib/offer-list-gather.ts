import { SEARCH_FIELDS_PARAM } from "@/lib/search-fields";
import { CATALOG_SCOPE_PARAM } from "@/lib/catalog-search-scope";

/**
 * The Offers list's request, and the whole filtered list gathered page by page (#3028).
 *
 * *Fix everything* with nothing ticked runs on **every** offer the filters match, not only the
 * pages loaded so far (the owner, 2026-12-12). It asks the list endpoint the screen itself asks —
 * the same parameters, built here once — and follows its cursor to the end, so what it plans over
 * is exactly what scrolling to the bottom would have shown.
 */

/** The filters the list endpoint reads — `OfferFilters`' shape, kept here so the pure part can be
 *  tested without the client hook. */
export interface OfferListParamsInput {
  platformId?: string;
  states?: readonly string[];
  needsAction?: boolean;
  bidding?: boolean;
  endedAuction?: boolean;
  platformSale?: boolean;
  listingOutOfDate?: boolean;
  needsRefresh?: boolean;
  includeClosed?: boolean;
  search?: string;
  searchFields?: readonly string[];
  catalogScope?: readonly string[];
  post?: number;
}

/** The list endpoint's query string for `filters`, from `offset` when one is given. */
export function offerListSearchParams(filters: OfferListParamsInput, offset?: string): URLSearchParams {
  const params = new URLSearchParams();
  if (offset) params.set("offset", offset);
  if (filters.platformId) params.set("platformId", filters.platformId);
  if (filters.bidding) params.set("bidding", "1");
  if (filters.endedAuction) params.set("endedAuction", "1");
  if (filters.listingOutOfDate) params.set("listingOutOfDate", "1");
  if (filters.needsRefresh) params.set("needsRefresh", "1");
  if (filters.platformSale) params.set("platformSale", "1");
  if (filters.needsAction) params.set("needsAction", "1");
  else if (filters.states?.length) params.set("state", filters.states.join(","));
  else if (filters.includeClosed) params.set("includeClosed", "1");
  if (filters.search) params.set("search", filters.search);
  if (filters.searchFields) params.set(SEARCH_FIELDS_PARAM, filters.searchFields.join(","));
  if (filters.catalogScope) params.set(CATALOG_SCOPE_PARAM, filters.catalogScope.join(","));
  if (filters.post) params.set("post", String(filters.post));
  return params;
}

export interface ListPage<T> {
  items: T[];
  nextCursor: string | null;
}

/** Far beyond any collection's offers at the list's 50 a page; only a cursor that never ends
 *  reaches it, and then the gather stops rather than spinning. */
export const GATHER_MAX_PAGES = 1000;

/**
 * Every row of a cursor-paginated list, in order: pages are asked one after another until the
 * cursor runs out. A row met twice (the list moved under the walk) is kept once, and a cursor that
 * repeats ends the walk.
 */
export async function gatherAllPages<T extends { id: string }>(
  fetchPage: (cursor: string | undefined) => Promise<ListPage<T>>
): Promise<T[]> {
  const rows = new Map<string, T>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < GATHER_MAX_PAGES; page++) {
    const { items, nextCursor } = await fetchPage(cursor);
    for (const item of items) if (!rows.has(item.id)) rows.set(item.id, item);
    if (!nextCursor || seenCursors.has(nextCursor)) break;
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
  return [...rows.values()];
}
