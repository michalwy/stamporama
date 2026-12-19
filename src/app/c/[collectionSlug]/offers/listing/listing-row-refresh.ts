import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type { PrepareOffer } from "@/lib/offers/prepare";
import {
  LISTING_ROWS_READ_LIMIT,
  listingRowsDoneWaiting,
  withListingRows,
  type ListingRowsPage,
  type ListingRowsTab,
} from "@/lib/listing-row-settle";

const listingKey = (collectionId: string) => ["offers", collectionId, "prepare"] as const;

/** Some of the Listing screen's rows by offer id, as they stand — those still preparing or ready. */
export async function fetchListingRows(collectionId: string, offerIds: readonly string[]): Promise<PrepareOffer[]> {
  const rows: PrepareOffer[] = [];
  for (let i = 0; i < offerIds.length; i += LISTING_ROWS_READ_LIMIT) {
    const ids = offerIds.slice(i, i + LISTING_ROWS_READ_LIMIT);
    const res = await fetch(`/api/collections/${collectionId}/offers/prepare/rows?ids=${ids.join(",")}`);
    if (!res.ok) throw new Error("Failed to fetch the Listing rows");
    rows.push(...((await res.json()) as { rows: PrepareOffer[] }).rows);
  }
  return rows;
}

export interface SettleListingRowsOptions {
  /** The offers are known to have left the list — a listing just activated: their rows are taken
   *  out with no request made. */
  gone?: boolean;
  /** A wait asked after rather than a change made — the photo poll: nothing else is touched until a
   *  row's wait is over, and a read that fails is simply asked again at the next tick. */
  quiet?: boolean;
  /** Read the rows even when the screen holds none of them: the caller wants the answer itself —
   *  how far the photos of a queued offer are, whose row is on a page not loaded. */
  always?: boolean;
  /** How the rows are read; the server by id unless a test says otherwise. */
  read?: (collectionId: string, offerIds: readonly string[]) => Promise<PrepareOffer[]>;
}

/** The Listing reads on screen, each with the tab its filters name. */
function listingReadsOnScreen(queryClient: QueryClient, collectionId: string) {
  return queryClient
    .getQueryCache()
    .findAll({ queryKey: listingKey(collectionId), type: "active" })
    .map((query) => ({
      key: query.queryKey,
      tab: ((query.queryKey[3] as { tab?: ListingRowsTab } | undefined)?.tab ?? "preparing") as ListingRowsTab,
      data: query.state.data as InfiniteData<ListingRowsPage> | undefined,
    }))
    // The Price review tab holds live offers, which the rows read does not answer: left as it is.
    .filter((read) => read.tab !== "review");
}

/**
 * What a step did to some Listing rows, settled without reading the list again (#3398).
 *
 * A step of a run — an offer marked ready, its photos made, its listing activated, a chunk of a bulk
 * pricing run — used to call `invalidateAll`, which re-reads every loaded page of the list and every
 * other offers read. During a listing queue those re-reads piled up faster than they finished, so
 * none completed: the rows never changed, and the server worked on answers nobody read. What the
 * cache does now, as a price typed on a row already does (#2857, `settleListingPrice`):
 *
 * - **The Listing read on screen** gets those rows read by id and written in place — replaced, or
 *   taken out where the offer left the tab (`withListingRows`: the counts and the paging cursor
 *   follow). No request at all when the screen holds none of them.
 * - **Every Listing read not on screen** is dropped: a row that changed state belongs to other tabs
 *   now, and a cached answer would show it where it was.
 * - **Every other offer read** is marked stale, as `invalidateAll` would.
 *
 * A read that fails falls back to the whole re-read. A read of the list already under way — whole,
 * or its next page — may have left before the step and would put the old rows back when it lands:
 * the rows are settled once more after it.
 *
 * Answers the rows as read, or null where none were (nothing held, known gone, the read failed).
 */
export async function settleListingRows(
  queryClient: QueryClient,
  collectionId: string,
  offerIds: readonly string[],
  options: SettleListingRowsOptions = {}
): Promise<PrepareOffer[] | null> {
  return settle(queryClient, collectionId, [...new Set(offerIds)], options, true);
}

async function settle(
  queryClient: QueryClient,
  collectionId: string,
  offerIds: readonly string[],
  options: SettleListingRowsOptions,
  again: boolean
): Promise<PrepareOffer[] | null> {
  if (offerIds.length === 0) return null;
  const asked = new Set(offerIds);
  const held = listingReadsOnScreen(queryClient, collectionId).some((read) =>
    read.data?.pages.some((page) => page.items.some((o) => asked.has(o.id)))
  );
  const reads = !options.gone && (held || !!options.always);
  let fresh: PrepareOffer[] = [];
  if (reads) {
    try {
      fresh = await (options.read ?? fetchListingRows)(collectionId, offerIds);
    } catch {
      if (!options.quiet) await queryClient.invalidateQueries({ queryKey: ["offers", collectionId] });
      return null;
    }
  }
  if (held) {
    for (const read of listingReadsOnScreen(queryClient, collectionId)) {
      queryClient.setQueryData<InfiniteData<ListingRowsPage>>(read.key, (data) => {
        if (!data) return data;
        const pages = withListingRows(data.pages, read.tab, offerIds, fresh);
        return pages === data.pages ? data : { ...data, pages: [...pages] };
      });
    }
    if (again && queryClient.isFetching({ queryKey: listingKey(collectionId) }) > 0) {
      afterListingReads(queryClient, collectionId, () => void settle(queryClient, collectionId, offerIds, options, false));
    }
  }
  // A wait still going on has changed nothing anybody else shows.
  if (options.quiet && (!reads || listingRowsDoneWaiting(offerIds, fresh).length === 0)) return reads ? fresh : null;
  queryClient.removeQueries({ queryKey: listingKey(collectionId), type: "inactive" });
  await queryClient.invalidateQueries({
    queryKey: ["offers", collectionId],
    predicate: (query) => query.queryKey[2] !== "prepare",
  });
  return reads ? fresh : null;
}

/** Run `then` once no Listing read of the collection is under way any more — after the cache has
 *  finished telling its listeners so, never from inside that. */
function afterListingReads(queryClient: QueryClient, collectionId: string, then: () => void) {
  const unsubscribe = queryClient.getQueryCache().subscribe(() => {
    if (queryClient.isFetching({ queryKey: listingKey(collectionId) }) > 0) return;
    unsubscribe();
    queueMicrotask(then);
  });
}
