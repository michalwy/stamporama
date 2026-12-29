"use client";

import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ScansData, TileAiReadsRow } from "@/lib/scan-sheets";
import { FOLLOW_AI_READS_MS, patchTileAiReads } from "@/lib/ai-suggestions/follow-reads";
import { isScanUploadPending } from "@/lib/scan-upload-status-rules";
import { invalidateWithoutActionItems } from "@/app/c/[collectionSlug]/action-items-refresh";
import { purchaseKeys } from "@/app/c/[collectionSlug]/purchases/use-purchases-query";

/** How often the section asks again while a scan of the order is waiting or being prepared (#1567).
 * Each ask answers at once; the scan's preparation itself never sits inside a request. */
const PREPARING_POLL_MS = 2_000;
/** How often while the AI is reading a card's tiles (#3181): a read takes some seconds, and each
 *  answer that lands should show up on the tile it belongs to without a reload. */
const AI_READING_POLL_MS = 4_000;

// Scan batches (#566, re-parented to the purchase by #586). Loaded only while the Card scans section
// is open: a carton is fifty cards and a card of forty tiles is forty thumbnails.

/** The API prefix an order's scan reads and its upload open hang off. */
export function scansApiBase(collectionId: string, purchaseId: string): string {
  return `/api/collections/${collectionId}/purchases/${purchaseId}/scan-sheets`;
}

export const scansKeys = {
  all: (collectionId: string) => ["purchase-scans", collectionId] as const,
  purchase: (collectionId: string, purchaseId: string) =>
    ["purchase-scans", collectionId, purchaseId] as const,
};

/** Whether any tile of the order is waiting for, or in, an AI read. */
export function scansAwaitingAi(data: ScansData): boolean {
  return data.batches.some((b) =>
    b.tiles.some((t) => t.aiSuggestion?.status === "queued" || t.aiSuggestion?.status === "running")
  );
}

export function useScans(collectionId: string, purchaseId: string, enabled = true) {
  return useQuery<ScansData>({
    queryKey: scansKeys.purchase(collectionId, purchaseId),
    queryFn: async () => {
      const res = await fetch(scansApiBase(collectionId, purchaseId));
      if (!res.ok) throw new Error("Failed to fetch the card scans");
      return res.json();
    },
    enabled,
    // Asked again only while something is on its way to being a card, so a page left open over a
    // finished order costs nothing.
    refetchInterval: (query) => {
      const data = query.state.data;
      if (data?.uploads?.some((u) => isScanUploadPending(u.status))) return PREPARING_POLL_MS;
      if (data && scansAwaitingAi(data)) return AI_READING_POLL_MS;
      return false;
    },
  });
}

/**
 * Follow the AI reads of the tiles the dialog is open on (#3191): every second, while any of them
 * waits for or is in a read, ask for **those tiles alone** and put the answer into the order's
 * cached read. The order's own poll (every four seconds, the whole order) stays as it is for the
 * strip; this is what makes a press of *Suggest* answer within a second of the read ending, and
 * what carries the line saying what the read is doing. Pass no ids to stop.
 */
export function useFollowAiReads(collectionId: string, purchaseId: string, tileIds: readonly string[]) {
  const queryClient = useQueryClient();
  const ids = tileIds.join(",");
  useEffect(() => {
    if (ids === "") return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      try {
        const res = await fetch(`${scansApiBase(collectionId, purchaseId)}/ai-reads?tiles=${encodeURIComponent(ids)}`);
        if (res.ok && !stopped) {
          const body = (await res.json()) as { tiles: TileAiReadsRow[] };
          queryClient.setQueryData<ScansData>(scansKeys.purchase(collectionId, purchaseId), (old) =>
            old ? patchTileAiReads(old, body.tiles) : old
          );
        }
      } catch {
        // A missed second is caught up by the next one, or by the order's own poll.
      }
      if (!stopped) timer = setTimeout(() => void ask(), FOLLOW_AI_READS_MS);
    };
    void ask();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [collectionId, purchaseId, ids, queryClient]);
}

/** Invalidate a collection's scan reads after an upload, a cut, a pairing, a re-cut or a rename.
 * Deliberately the whole namespace and not one order's: a stale strip is exactly the failure this
 * exists to prevent, and a namespace nobody is watching is only marked stale.
 *
 * **The Intake documents list goes with it** (#2582): its rows say how many tiles wait and how many
 * scans are uncut, and its *To identify* filter lists by them, so identifying a document's last
 * tile must take the document off that list when the collector goes back to it — not up to the
 * cache's thirty seconds later. Only marked stale while the list is not on screen. */
export function useInvalidateScans() {
  const queryClient = useQueryClient();
  return {
    invalidateScans: (collectionId: string) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: scansKeys.all(collectionId) }),
        queryClient.invalidateQueries({ queryKey: purchaseKeys.lists(collectionId) }),
      ]),
    /** The same, without the notification centre reading itself again now — for a tile's outcome, whose
     *  screen has it read again once the collector stops (#3758). */
    invalidateScansQuietly: (collectionId: string) =>
      Promise.all([
        invalidateWithoutActionItems(queryClient, { queryKey: scansKeys.all(collectionId) }),
        invalidateWithoutActionItems(queryClient, { queryKey: purchaseKeys.lists(collectionId) }),
      ]),
  };
}
