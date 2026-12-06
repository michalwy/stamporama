"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PrepareOffer } from "@/lib/offers";
import {
  cancelQueuedListings,
  enqueueListingRuns,
  listingQueueBusy,
  liveListingRun,
  nextListingRun,
  patchListingRun,
  skipRunningListing,
  type ListingHandoffView,
  type ListingRun,
} from "@/lib/listing-runs";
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
}: {
  handoff: AssistantHandoff | null;
  /** Hand one offer to the Assistant, exactly as its row's button does. */
  start: (offer: PrepareOffer) => void;
  dismiss: () => void;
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
    busy: listingQueueBusy(runs),
    /** The running offer's form is filled and waits for the collector's Save. */
    awaitingSave: !!running && handoff?.offerId === running.offerId && handoff.state === "filled",
    enqueue,
    skip,
    cancel,
    clearFinished,
  };
}
