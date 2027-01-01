"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { runProgressTitle } from "@/lib/background-run";
import {
  askLinkWalk,
  EMPTY_LINK_WALK,
  linkWalkBusy,
  linkWalkChecked,
  linkWalkGapMs,
  linkWalkIgnoresPress,
  linkWalkMoveOn,
  linkWalkOffersOf,
  linkWalkPress,
  linkWalkProgress,
  linkWalkRead,
  linkWalkStamps,
  linkWalkUnread,
  linkWalkWaitMs,
  type LinkWalk,
  type LinkWalkOutcome,
  type LinkWalkPress,
  type LinkWalkSearch,
  type LinkWalkStamp,
} from "@/lib/link-all-walk";
import { useAssistantMatch, useAssistantMatchSignal, type MatchHandoff } from "../assistant-match-handoff";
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

//
// An offer is in the walk from the press on (#3780), before its stamps are read: its row says what it
// waits on, and the walk is not finished while an offer is still to be read. What a row and the strip
// say is worked out in `link-all-walk.ts`.

interface WalkState extends LinkWalk {
  /** When `current`'s search opens, while it is held back for the gap between opens (#2842). */
  heldUntil: number | null;
}

const IDLE: WalkState = { ...EMPTY_LINK_WALK, heldUntil: null };

/** Where the open search stands, from the hold and the Assistant's word on it. */
function searchState(heldUntil: number | null, handoff: MatchHandoff | null): LinkWalkSearch["state"] {
  if (heldUntil !== null) return "held";
  if (handoff?.state === "error") return "failed";
  return handoff?.state === "opened" ? "opened" : "opening";
}

export function useLinkAllWalk(collectionId: string) {
  const queryClient = useQueryClient();
  const { invalidateAll, settleListingRows } = useInvalidateOffers();
  const { handoff, nodeRef, start, dismiss } = useAssistantMatch();
  const [walk, setWalkState] = useState<WalkState>(IDLE);
  // Read by the doorbell and by an `enqueue` that resolves after a fetch: both may run on a render
  // that has not seen the last change, so the walk's truth is this ref and the state is its mirror.
  const ref = useRef<WalkState>(IDLE);
  const setWalk = useCallback((next: WalkState) => {
    ref.current = next;
    setWalkState(next);
  }, []);
  const handoffRef = useRef<MatchHandoff | null>(null);
  useEffect(() => {
    handoffRef.current = handoff;
  }, [handoff]);
  // Which walk a read of an offer's stamps belongs to: *Stop* ends it, and what is read after that is
  // not linked.
  const walkNo = useRef(0);

  // The pace (#2842): a search opens no sooner than the gap after the last one opened — the time
  // spent matching counts — and is held back, with a countdown on the strip, for what is left of it.
  const lastOpenedAt = useRef<number | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHold = useCallback(() => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  }, []);
  useEffect(() => clearHold, [clearHold]);

  const open = useCallback(
    (stamp: LinkWalkStamp) => {
      lastOpenedAt.current = Date.now();
      start(stamp.url, stamp.label, stamp.stampId);
    },
    [start]
  );

  /** Open the next stamp (or none, where none waits), the stamp just left written down as `outcome`. */
  const moveOn = useCallback(
    (from: LinkWalk, outcome: LinkWalkOutcome | null) => {
      clearHold();
      const moved = linkWalkMoveOn(from, outcome);
      const next = moved.current;
      if (!next) {
        setWalk({ ...moved, heldUntil: null });
        dismiss();
        return;
      }
      const now = Date.now();
      const wait = linkWalkWaitMs(lastOpenedAt.current, now, linkWalkGapMs());
      if (wait === 0) {
        setWalk({ ...moved, heldUntil: null });
        open(next);
        return;
      }
      // The previous search's handoff is over; the strip counts down instead.
      dismiss();
      setWalk({ ...moved, heldUntil: now + wait });
      holdTimer.current = setTimeout(() => {
        holdTimer.current = null;
        if (ref.current.current !== next) return;
        setWalk({ ...ref.current, heldUntil: null });
        open(next);
      }, wait);
    },
    [clearHold, dismiss, open, setWalk]
  );

  /** What leaving the open stamp without a match makes of it. */
  const leftUnmatched = useCallback((): LinkWalkOutcome => {
    const failed = ref.current.heldUntil === null && handoffRef.current?.state === "error";
    return failed
      ? { kind: "failed", message: handoffRef.current?.message ?? "the search could not be opened." }
      : { kind: "skipped" };
  }, []);

  // A match landed — this walk's, or one the collector made from the toolbar icon. The walk moves on
  // only while it has a stamp open, as the Items card's walk does, and then the rows that show the
  // stamp are read again by themselves (#3398): the whole list, read after every match, kept a linked
  // row at *1 unlinked* for as long as that took. It is read once, when the walk ends.
  const onMatched = useCallback(() => {
    const { current, heldUntil } = ref.current;
    // Not while a search is held back (#2842): nothing of its is open yet to have been matched.
    if (!current || heldUntil !== null) {
      void invalidateAll(collectionId);
      return;
    }
    const offerIds = linkWalkOffersOf(ref.current, current.stampId);
    moveOn(ref.current, { kind: "matched", checked: false });
    void settleListingRows(collectionId, offerIds).finally(() =>
      setWalk({ ...ref.current, ...linkWalkChecked(ref.current, current.stampId) })
    );
  }, [collectionId, invalidateAll, moveOn, setWalk, settleListingRows]);
  useAssistantMatchSignal(onMatched);

  const busy = linkWalkBusy(walk);
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) void invalidateAll(collectionId);
    wasBusy.current = busy;
  }, [busy, collectionId, invalidateAll]);

  /** Read an asked offer's stamps and add them to the walk, starting it when nothing is open. `press`
   *  is where a row's own ⚡ puts them; they are added once `after`, the press before it, has been. */
  const readOffer = useCallback(
    async (offer: { id: string; offerNo: number }, press: LinkWalkPress | null = null, after?: Promise<void>) => {
      const no = walkNo.current;
      const read = queryClient
        .fetchQuery({
          queryKey: offerKeys.detail(collectionId, offer.id),
          queryFn: () => fetchOfferDetail(collectionId, offer.id),
        })
        .then(
          (detail) => linkWalkStamps(offer, detail.platformItems, []),
          () => null
        );
      await after;
      const stamps = await read;
      if (no !== walkNo.current) return;
      if (!stamps) {
        setWalk({ ...ref.current, ...linkWalkUnread(ref.current, offer.id) });
        return;
      }
      const { walk: next, leaves } = linkWalkRead(ref.current, offer.id, stamps, press);
      if (leaves) moveOn(next, leftUnmatched());
      else if (!next.current && next.waiting.length > 0) moveOn(next, null);
      else setWalk({ ...ref.current, ...next });
    },
    [collectionId, leftUnmatched, moveOn, queryClient, setWalk]
  );

  // The last row pressed, until its stamps are in the walk: rows pressed one after another are linked in
  // that order, whichever's stamps the server answers first (#3784).
  const lastPress = useRef<Promise<void>>(Promise.resolve());

  /** A row's own ⚡ Link all: ignored while the same press is still being answered (#3780). */
  const enqueueNow = useCallback(
    (offer: { id: string; offerNo: number }) => {
      const now = ref.current;
      const search = { state: searchState(now.heldUntil, handoffRef.current), message: null };
      if (linkWalkIgnoresPress(now, offer.id, search)) return;
      const press = linkWalkPress(now, offer.id, search);
      setWalk({ ...now, ...askLinkWalk(now, [offer], true).walk });
      lastPress.current = readOffer(offer, press, lastPress.current);
    },
    [readOffer, setWalk]
  );

  /** The ticked rows' *Link all* (#2838): each offer's unlinked stamps added in the list's order, the
   *  walk starting with the first offer's while the rest are read. */
  const enqueueMany = useCallback(
    async (offers: readonly { id: string; offerNo: number }[]) => {
      const no = walkNo.current;
      const { walk: next, asked } = askLinkWalk(ref.current, offers);
      setWalk({ ...ref.current, ...next });
      for (const offer of asked) {
        if (no !== walkNo.current) return;
        await readOffer(offer);
      }
    },
    [readOffer, setWalk]
  );

  /** Leave the open search and hand over the next one. The Colnect tab stays open; a match made in it
   *  later is still written. */
  const skip = useCallback(() => {
    if (ref.current.current) moveOn(ref.current, leftUnmatched());
  }, [leftUnmatched, moveOn]);

  /** Drop the open search and everything waiting, the offers not read yet included. */
  const stop = useCallback(() => {
    walkNo.current++;
    lastPress.current = Promise.resolve();
    clearHold();
    setWalk(IDLE);
    dismiss();
  }, [clearHold, dismiss, setWalk]);

  // A second's tick while a search is held back, so the countdown moves.
  const [now, setNow] = useState(() => Date.now());
  const held = walk.heldUntil !== null;
  useEffect(() => {
    if (!held) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [held]);

  // The progress in the tab's title while the walk runs, as the listing queue's (#3245): the collector
  // is on the Colnect tab the Assistant opened.
  const progress = useMemo(() => linkWalkProgress(walk), [walk]);
  useEffect(() => {
    if (!busy) return;
    const title = document.title;
    const shown = runProgressTitle(title, "Linking", progress.done, progress.total);
    document.title = shown;
    return () => {
      if (document.title === shown) document.title = title;
    };
  }, [busy, progress.done, progress.total]);

  /** The open search: the Assistant's word on it — "Opening the search…", or what failed — or, while
   *  it is held back (#2842), how long until it opens. */
  const search: LinkWalkSearch = {
    state: searchState(walk.heldUntil, handoff),
    message:
      walk.heldUntil !== null
        ? `next search in ${Math.max(1, Math.ceil((walk.heldUntil - now) / 1000))} s (Colnect pace)…`
        : (handoff?.message ?? null),
  };

  return {
    walk: walk as LinkWalk,
    current: walk.current,
    busy,
    progress,
    search,
    /** Something to show: a walk running, or a finished one's results not yet dismissed. */
    shown: walk.offers.length > 0,
    nodeRef,
    payload: handoff?.payload ?? "",
    enqueueNow,
    enqueueMany,
    skip,
    stop,
  };
}
