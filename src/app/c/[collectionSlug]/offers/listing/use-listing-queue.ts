"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PrepareOffer } from "@/lib/offers/prepare";
import {
  cancelQueuedListings,
  enqueueListingRuns,
  listingQueueBusy,
  listingQueueProgress,
  listingRunsToPrefetch,
  liveListingRun,
  nextListingRun,
  patchListingRun,
  skipRunningListing,
  type ListingHandoffView,
  type ListingRun,
} from "@/lib/listing-runs";
import { runProgressTitle } from "@/lib/background-run";
import type { AssistantHandoff } from "../assistant-handoff";

// The Listing screen's queue (#2816): the ticked rows listed one after another through the page's one
// listing handoff, the way the Offers list's update queue drives its own (#1969). A run is started
// with the row's own `start` (marking a Preparing offer ready after its photos, #554/#727) and is
// read off the handoff node (`liveListingRun`), so it ends when the collector's Save has made the
// offer Active — the next form never opens before that, and nothing is submitted for him.

export function useListingQueue({
  handoff,
  start,
  dismiss,
  prefetch,
}: {
  handoff: AssistantHandoff | null;
  /** Hand one offer to the Assistant, exactly as its row's button does. */
  start: (offer: PrepareOffer) => void;
  dismiss: () => void;
  /** Start a waiting offer's listing photos while the open form waits for Save (#2832). */
  prefetch?: (offerId: string) => void;
}) {
  const [stored, setRuns] = useState<ListingRun[]>([]);
  // The rows as they were queued: a listed offer leaves the list, a queued one may scroll out of it.
  const offers = useRef(new Map<string, PrepareOffer>());
  const startRef = useRef(start);
  useEffect(() => {
    startRef.current = start;
  }, [start]);

  const view: ListingHandoffView | null = useMemo(
    () => (handoff ? { offerId: handoff.offerId, state: handoff.state, message: handoff.message } : null),
    [handoff]
  );
  const live = useCallback((runs: readonly ListingRun[]) => runs.map((r) => liveListingRun(r, view)), [view]);
  const runs = useMemo(() => live(stored), [live, stored]);
  const running = runs.find((r) => r.status === "running") ?? null;

  // The run last started, so an effect run twice over the same queue hands nothing over twice.
  const started = useRef<ListingRun | null>(null);
  const next = nextListingRun(runs);
  useEffect(() => {
    if (!next || started.current === next) return;
    started.current = next;
    const run = next;
    void (async () => {
      // A microtask first, so the queue is written from a callback rather than the effect's body;
      // the run that just ended is written down as its node left it.
      await Promise.resolve();
      setRuns((prev) => patchListingRun(live(prev), run.offerId, { status: "running", message: null }));
      const offer = offers.current.get(run.offerId);
      if (!offer) {
        setRuns((prev) => patchListingRun(prev, run.offerId, { status: "failed", message: "the offer is no longer on the screen." }));
        return;
      }
      startRef.current(offer);
    })();
  }, [next, live]);

  // The photos of the next offers, made while the collector fills and saves this one (#2832): the
  // owner was saving a form, then waiting on the next offer's photo run before its form opened.
  // Asked once per offer per queue; a skipped or cancelled offer simply keeps photos made early.
  const prefetchRef = useRef(prefetch);
  useEffect(() => {
    prefetchRef.current = prefetch;
  }, [prefetch]);
  const asked = useRef(new Set<string>());
  const ahead = listingRunsToPrefetch(runs, new Set()).join(",");
  useEffect(() => {
    if (!ahead) return;
    for (const offerId of ahead.split(",")) {
      if (asked.current.has(offerId)) continue;
      asked.current.add(offerId);
      prefetchRef.current?.(offerId);
    }
  }, [ahead]);
  const busy = listingQueueBusy(runs);
  useEffect(() => {
    if (!busy) asked.current.clear();
  }, [busy]);

  // The queue's progress in the tab's title while it runs (#3245, as #3101's market run does): the
  // collector is on the platform's tab, and a title that changes in the background also keeps Memory
  // Saver from discarding this one — and the queue with it. The handoff itself holds the Web Lock.
  const progress = listingQueueProgress(runs);
  useEffect(() => {
    if (!busy) return;
    const title = document.title;
    const shown = runProgressTitle(title, "Listing", progress.done, progress.total);
    document.title = shown;
    return () => {
      if (document.title === shown) document.title = title;
    };
  }, [busy, progress.done, progress.total]);

  const enqueue = useCallback(
    (batch: readonly PrepareOffer[]) => {
      for (const offer of batch) offers.current.set(offer.id, offer);
      setRuns((prev) => enqueueListingRuns(live(prev), batch.map((o) => ({ offerId: o.id, offerNo: o.offerNo }))));
    },
    [live]
  );
  /** Move on without the form waiting for Save — it stays open on the platform. */
  const skip = useCallback(() => {
    setRuns((prev) => skipRunningListing(live(prev)));
    dismiss();
  }, [live, dismiss]);
  const cancel = useCallback(() => setRuns((prev) => cancelQueuedListings(live(prev))), [live]);
  const clearFinished = useCallback(
    () => setRuns((prev) => live(prev).filter((r) => r.status === "queued" || r.status === "running")),
    [live]
  );

  return {
    runs,
    running,
    busy,
    /** The running offer's form is filled and waits for the collector's Save. */
    awaitingSave: !!running && handoff?.offerId === running.offerId && handoff.state === "filled",
    enqueue,
    skip,
    cancel,
    clearFinished,
  };
}
