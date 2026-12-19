import type { PrepareOffer, PrepareStateCounts } from "./offers/prepare";
import { isPhotoReadinessBlocker } from "./offer-photo-readiness";

// Listing rows settled in place (#3398), pure and Prisma-free.
//
// A step of a run on the Listing screen — an offer marked ready, its photos made, its listing
// activated, a chunk of a bulk pricing run — changes the rows it touched and no other. The screen
// used to answer each step by reading the whole list again, every loaded page of it, and during a
// listing queue those re-reads piled up faster than they finished: none completed, so the rows never
// changed, and the server worked on answers nobody read. Now the rows a step changed are read by id
// and written into the loaded pages here; the list is read whole once, when the run ends.

/** The Listing screen's tab a cached read holds: the `tab` of its filters, Preparing when absent. */
export type ListingRowsTab = "preparing" | "ready" | "both" | "listable" | "review";

/** A page of a cached Listing read, as far as a settle needs to know it. */
export interface ListingRowsPage {
  items: PrepareOffer[];
  nextCursor: string | null;
  counts?: PrepareStateCounts;
}

/** How many rows one settle asks after at most — the rows read is capped at the same number. */
export const LISTING_ROWS_READ_LIMIT = 100;

/** The offer ids a rows request names (`?ids=a,b`): trimmed, each once, in the order given, and no
 *  more than {@link LISTING_ROWS_READ_LIMIT}. */
export function readListingRowIds(value: string | null | undefined): string[] {
  if (!value) return [];
  const ids = value
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  return [...new Set(ids)].slice(0, LISTING_ROWS_READ_LIMIT);
}

/** Whether an offer in this state is a row of the tab. *Ready for listing* keeps a row it holds while
 *  the offer is preparing or ready: what took it there (priced, linked) is not what a step changes. */
function onTab(tab: ListingRowsTab, state: string): boolean {
  if (tab === "preparing") return state === "preparing";
  if (tab === "ready") return state === "ready";
  return state === "preparing" || state === "ready";
}

/**
 * The loaded pages with the rows asked after written in: each row the pages hold is replaced by its
 * fresh reading, or **taken out** when it has none (the offer is neither preparing nor ready any
 * more — listed, deleted) or its state is no longer the tab's. A row the pages do not hold is never
 * put in: where it would stand is the server's order to say, at the next whole read.
 *
 * What follows a row follows with it: the first page's tab counts move with the row's state, and the
 * last page's cursor steps back by the rows taken out — the list is paged by offset, so the next page
 * would otherwise skip as many offers as have just left the pages before it.
 *
 * The same `pages` back when they hold none of the rows asked after.
 */
export function withListingRows<P extends ListingRowsPage>(
  pages: readonly P[],
  tab: ListingRowsTab,
  asked: readonly string[],
  fresh: readonly PrepareOffer[]
): readonly P[] {
  const askedIds = new Set(asked);
  const freshById = new Map(fresh.map((row) => [row.id, row]));
  const moves: { from: string; to: string | null }[] = [];
  let takenOut = 0;
  const next = pages.map((page) => {
    if (!page.items.some((o) => askedIds.has(o.id))) return page;
    const items = page.items.flatMap((held) => {
      if (!askedIds.has(held.id)) return [held];
      const row = freshById.get(held.id);
      moves.push({ from: held.state, to: row?.state ?? null });
      if (row && onTab(tab, row.state)) return [row];
      takenOut++;
      return [];
    });
    return { ...page, items };
  });
  if (moves.length === 0) return pages;
  return next.map((page, i) => {
    const counts = i === 0 && page.counts ? movedCounts(page.counts, moves) : page.counts;
    const nextCursor = i === next.length - 1 ? steppedBack(page.nextCursor, takenOut) : page.nextCursor;
    return counts === page.counts && nextCursor === page.nextCursor ? page : { ...page, counts, nextCursor };
  });
}

/** The tab counts after these rows changed state: one fewer where a row was, one more where it is
 *  now; *Ready for listing* loses a row only when the offer left both states. Never below zero. */
function movedCounts(
  counts: PrepareStateCounts,
  moves: readonly { from: string; to: string | null }[]
): PrepareStateCounts {
  let { preparing, ready } = counts;
  let listable = counts.listable;
  for (const { from, to } of moves) {
    if (from === to) continue;
    if (from === "preparing") preparing--;
    if (from === "ready") ready--;
    if (to === "preparing") preparing++;
    if (to === "ready") ready++;
    if (to === null && listable !== undefined) listable--;
  }
  return {
    ...counts,
    preparing: Math.max(0, preparing),
    ready: Math.max(0, ready),
    ...(listable !== undefined ? { listable: Math.max(0, listable) } : {}),
  };
}

/** An offset cursor moved back by the rows taken out of the pages before it; any other cursor, or
 *  none, as it was. */
function steppedBack(cursor: string | null, takenOut: number): string | null {
  if (cursor === null || takenOut === 0 || !/^\d+$/.test(cursor)) return cursor;
  return String(Math.max(0, Number(cursor) - takenOut));
}

/** Whether a Listing row waits on its photos: to turn Ready once they are done (#1893), or while they
 *  are being made — ahead of its turn in the listing queue (#2832), or again. */
export function listingRowAwaitsPhotos(row: Pick<PrepareOffer, "readyAfterPhotos" | "photosRendering">): boolean {
  return row.readyAfterPhotos || row.photosRendering;
}

/** The loaded rows that wait on their photos — asked after by id while they do, and no others. */
export function listingRowsAwaitingPhotos(pages: readonly ListingRowsPage[] | undefined): string[] {
  return (pages ?? []).flatMap((page) => page.items.filter(listingRowAwaitsPhotos).map((row) => row.id));
}

/** Of the rows asked after, those whose wait is over in the fresh rows: no longer waiting, or with no
 *  row any more. What else shows the offer is then out of date, and is marked so. */
export function listingRowsDoneWaiting(asked: readonly string[], fresh: readonly PrepareOffer[]): string[] {
  const freshById = new Map(fresh.map((row) => [row.id, row]));
  return asked.filter((id) => {
    const row = freshById.get(id);
    return !row || !listingRowAwaitsPhotos(row);
  });
}

/** How far a queued offer's listing photos are (#3398): being made, or made — nothing of the ready
 *  gate's photo half stands on its row. Null where they are not started, or the row is not loaded. */
export type QueuedListingPhotos = "making" | "ready";

export function queuedListingPhotos(
  row: Pick<PrepareOffer, "photosRendering" | "readyBlockers"> | undefined
): QueuedListingPhotos | null {
  if (!row) return null;
  if (row.photosRendering) return "making";
  return row.readyBlockers.some(isPhotoReadinessBlocker) ? null : "ready";
}
