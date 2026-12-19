"use client";

import { useCallback, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  LISTING_ROWS_READ_LIMIT,
  listingRowsAwaitingPhotos,
  queuedListingPhotos,
  type ListingRowsPage,
  type QueuedListingPhotos,
} from "@/lib/listing-row-settle";
import { prefetchListingPhotos } from "../assistant-handoff";
import { READY_WAIT_POLL_MS, useLotPoll } from "../use-lot-poll";
import { settleListingRows } from "./listing-row-refresh";

/**
 * The Listing screen's photo waits (#3398): the rows that wait on their photos — to turn Ready
 * (#1893), or made ahead of their turn in the listing queue (#2832) — asked after **by id**, every
 * {@link READY_WAIT_POLL_MS} while any waits, each answer written into its row in place. The list
 * used to be read again whole for it, every loaded page of it every three seconds for as long as the
 * queue ran.
 *
 * It also keeps what the queue knows of the photos it asked for ahead, so that a waiting offer's row
 * and the queue strip can say how far ahead of the open form the photos are — for an offer whose row
 * is on a page not loaded as well, which is most of a *List all* queue.
 *
 * `pages` is undefined on the Price review tab, whose rows the rows read does not answer.
 */
export function useListingPhotosAhead(collectionId: string, pages: readonly ListingRowsPage[] | undefined) {
  const queryClient = useQueryClient();
  // What starting an offer's photos ahead answered, and what asking after it has answered since.
  const [asked, setAsked] = useState<ReadonlyMap<string, QueuedListingPhotos>>(() => new Map());
  // Counts the answers: each is what the next ask is scheduled from.
  const [answers, setAnswers] = useState(0);

  const rowById = useMemo(
    () => new Map((pages ?? []).flatMap((page) => page.items.map((row) => [row.id, row] as const))),
    [pages]
  );
  /** How far a queued offer's photos are: its row's word where the screen holds it and it says,
   *  what the queue last heard otherwise. */
  const photosOf = useCallback(
    (offerId: string) => queuedListingPhotos(rowById.get(offerId)) ?? asked.get(offerId) ?? null,
    [rowById, asked]
  );

  // An offer the queue heard is having its photos made is asked after until an answer says otherwise:
  // made, not made after all, or no row any more — whatever became of its place in the queue.
  const making = [...asked].filter(([, photos]) => photos === "making").map(([offerId]) => offerId);
  const waiting = [...new Set([...listingRowsAwaitingPhotos(pages), ...making])].slice(0, LISTING_ROWS_READ_LIMIT);
  useLotPoll(waiting, answers, READY_WAIT_POLL_MS, async (offerIds) => {
    const fresh = await settleListingRows(queryClient, collectionId, offerIds, { quiet: true, always: true });
    if (fresh) {
      const freshById = new Map(fresh.map((row) => [row.id, row]));
      setAsked((prev) => {
        const next = new Map(prev);
        for (const offerId of offerIds) {
          if (!next.has(offerId)) continue;
          const photos = queuedListingPhotos(freshById.get(offerId));
          if (photos) next.set(offerId, photos);
          else next.delete(offerId);
        }
        return next;
      });
    }
    setAnswers((n) => n + 1);
  });

  /** Start a waiting offer's listing photos ahead of its turn (#2832), and keep what that answered. */
  const prefetch = useCallback(
    (offerId: string) => {
      void (async () => {
        const photos = await prefetchListingPhotos(collectionId, offerId);
        if (photos) setAsked((prev) => new Map(prev).set(offerId, photos));
      })();
    },
    [collectionId]
  );

  return { prefetch, photosOf };
}
