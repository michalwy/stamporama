"use client";

import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { linkWalkStamps, type LinkWalkStamp } from "@/lib/link-all-walk";
import { useAssistantMatch, useAssistantMatchSignal } from "../assistant-match-handoff";
import { fetchOfferDetail, offerKeys, useInvalidateOffers } from "../use-offers-query";

// The Listing screen's **Link all** without the Items window (#2820). The owner waited on that window
// to close after every walk, when the rows below were what he wanted to work on next (2026-12-06).
//
// The walk is the Items card's own (#2810): one Colnect search at a time, the next handed over when
// the Assistant reports a match written. What changes is where it lives — one walk for the whole
// screen, which a second row's ⚡ adds to rather than opening a second window.
//
// The Assistant writes each match to the instance itself; the page only hands over the next search.
// So the walk lasts as long as this screen is open — in a background tab is fine — and leaving it
// stops the stamps still waiting, never the ones already linked.

interface WalkState {
  current: LinkWalkStamp | null;
  waiting: LinkWalkStamp[];
  linked: number;
  skipped: number;
  /** Why the last ⚡ added nothing, or failed to read its offer. */
  notice: string | null;
}

const IDLE: WalkState = { current: null, waiting: [], linked: 0, skipped: 0, notice: null };

export function useLinkAllWalk(collectionId: string) {
  const queryClient = useQueryClient();
  const { invalidateAll } = useInvalidateOffers();
  const { handoff, nodeRef, start, dismiss } = useAssistantMatch();
  const [walk, setWalkState] = useState<WalkState>(IDLE);
  // Read by the doorbell and by an `enqueue` that resolves after a fetch: both may run on a render
  // that has not seen the last change, so the walk's truth is this ref and the state is its mirror.
  const ref = useRef<WalkState>(IDLE);
  const setWalk = useCallback((next: WalkState) => {
    ref.current = next;
    setWalkState(next);
  }, []);

  /** Open `next` (or end the walk), counting the stamp just left as linked or skipped. */
  const moveOn = useCallback(
    (from: WalkState, outcome: "linked" | "skipped" | null) => {
      const [next, ...rest] = from.waiting;
      const counted = {
        linked: from.linked + (outcome === "linked" ? 1 : 0),
        skipped: from.skipped + (outcome === "skipped" ? 1 : 0),
      };
      if (next) {
        setWalk({ ...from, ...counted, current: next, waiting: rest });
        start(next.url, next.label, next.stampId);
      } else {
        setWalk({ ...from, ...counted, current: null, waiting: [] });
        dismiss();
      }
    },
    [dismiss, setWalk, start]
  );

  // A match landed — this walk's, or one the collector made from the toolbar icon. The rows re-read
  // either way; the walk moves on only while it has a stamp open, as the Items card's walk does.
  const onMatched = useCallback(() => {
    void invalidateAll(collectionId);
    if (ref.current.current) moveOn(ref.current, "linked");
  }, [collectionId, invalidateAll, moveOn]);
  useAssistantMatchSignal(onMatched);

  /** Add an offer's unlinked stamps to the walk, starting it when nothing is open. */
  const enqueue = useCallback(
    async (offer: { id: string; offerNo: number }, quiet = false) => {
      let items;
      try {
        const detail = await queryClient.fetchQuery({
          queryKey: offerKeys.detail(collectionId, offer.id),
          queryFn: () => fetchOfferDetail(collectionId, offer.id),
        });
        items = detail.platformItems;
      } catch {
        setWalk({ ...ref.current, notice: "Could not read the offer's stamps — try again." });
        return;
      }
      const now = ref.current;
      const held = [...(now.current ? [now.current] : []), ...now.waiting].map((s) => s.stampId);
      const added = linkWalkStamps(offer, items, held);
      if (added.length === 0) {
        if (!quiet) setWalk({ ...now, notice: "Nothing new to link on that offer." });
        return;
      }
      const fresh = now.current || now.waiting.length > 0 ? now : { ...IDLE };
      const grown = { ...fresh, notice: null, waiting: [...fresh.waiting, ...added] };
      if (grown.current) setWalk(grown);
      else moveOn(grown, null);
    },
    [collectionId, moveOn, queryClient, setWalk]
  );

  /** The ticked rows' *Link all* (#2838): each offer's unlinked stamps added in the list's order, the
   *  walk starting with the first offer's while the rest are read. */
  const enqueueMany = useCallback(
    async (offers: readonly { id: string; offerNo: number }[]) => {
      for (const offer of offers) await enqueue(offer, true);
      if (!ref.current.current && ref.current.waiting.length === 0) {
        setWalk({ ...ref.current, notice: "Nothing new to link on the ticked offers." });
      }
    },
    [enqueue, setWalk]
  );

  /** Leave the open search and hand over the next one. The Colnect tab stays open; a match made in it
   *  later is still written. */
  const skip = useCallback(() => {
    if (ref.current.current) moveOn(ref.current, "skipped");
  }, [moveOn]);

  /** Drop the open search and everything waiting. */
  const stop = useCallback(() => {
    setWalk(IDLE);
    dismiss();
  }, [dismiss, setWalk]);

  return {
    current: walk.current,
    waiting: walk.waiting,
    linked: walk.linked,
    skipped: walk.skipped,
    notice: walk.notice,
    /** The Assistant's word on the open search: "Opening the search…", or what failed. */
    message: handoff?.message ?? null,
    failed: handoff?.state === "error",
    /** Something to show: a walk running, or a finished one's counts not yet dismissed. */
    shown: walk.current !== null || walk.linked + walk.skipped > 0 || walk.notice !== null,
    nodeRef,
    payload: handoff?.payload ?? "",
    enqueue,
    enqueueMany,
    skip,
    stop,
  };
}
