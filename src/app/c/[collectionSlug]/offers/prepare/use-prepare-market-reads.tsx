"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PrepareOffer } from "@/lib/offers/prepare";
import { colnectMarketTaskItems } from "@/lib/colnect-market-rules";
import { backgroundRunLockName, holdWebLock, runProgressTitle } from "@/lib/background-run";
import {
  cancelMarketReads,
  dismissStoppedMarketRun,
  EMPTY_MARKET_READ_QUEUE,
  enqueueMarketReads,
  finishMarketRead,
  marketReadGapMs,
  marketReadProgress,
  marketReadStatus,
  marketReadWaitMs,
  resumeMarketReads,
  skipMarketRead,
  takeNextMarketRead,
  type MarketReadQueue,
  type MarketReadStatus,
} from "@/lib/colnect-market-queue";
import { MARKET_ELEMENT_ID, useAssistantMarket } from "../assistant-market-handoff";

// The Prepare screen's Colnect market reads (#2808): the offer screen's **Check Colnect market**
// (#2454) asked of a row, or of the ticked rows one after another. The page holds **one** handoff node
// — the Assistant finds it by id, so two rows each drawing their own would answer neither — and the
// queue (`colnect-market-queue.ts`) decides which offer it carries. Nothing is read unless asked for.
// A run reads every offer asked for (#2867), each handed over no sooner than a gap of 2 s plus a random
// 0–2 s after the Assistant answered the one before — a run of reads, or a row's own button pressed
// right after one, is never a burst on Colnect.
//
// A run goes on with the tab in the background (#3101): while it runs the page holds a Web Lock and
// shows its progress in the tab's title, which keep Chrome from freezing or discarding the tab under it
// (`background-run.ts`). A failed read still stops it, but what it did not read is kept — the screen
// says where and why it stopped, and *Resume* reads the rest at the same pace.

export interface PrepareMarketReads {
  status: (offerId: string) => MarketReadStatus;
  /** Queue these offers' reads — all of them (#2867). */
  read: (offers: readonly PrepareOffer[]) => void;
  /** Stop the offers still waiting. */
  cancel: () => void;
  /** Offers waiting or being read. */
  pending: number;
  /** The run's progress: offers finished with, of the run's size so far. */
  progress: { done: number; total: number };
  /** A run a failed read stopped with offers still to read (#3101): which offer, why, how many are left. */
  stopped: { offerNo: number | null; message: string; unread: number } | null;
  /** Read the stopped run's offers, the failed one first, at the usual pace. */
  resume: () => void;
  /** Forget the stopped run. */
  dismissStopped: () => void;
  /** The handoff node, rendered once by the screen. */
  node: React.ReactNode;
}

export function usePrepareMarketReads(
  collectionId: string,
  rows: readonly PrepareOffer[],
  onRecorded: (offerId: string, colnectMarket: PrepareOffer["colnectMarket"]) => void
): PrepareMarketReads {
  const [queue, setQueueState] = useState<MarketReadQueue>(EMPTY_MARKET_READ_QUEUE);
  // The queue as last written, for the callbacks that move it on — they run outside a render.
  const queueRef = useRef<MarketReadQueue>(EMPTY_MARKET_READ_QUEUE);
  const setQueue = useCallback((next: MarketReadQueue) => {
    queueRef.current = next;
    setQueueState(next);
  }, []);
  const { handoff, nodeRef, start, dismiss } = useAssistantMarket();

  const rowsRef = useRef(rows);
  // The offers as they were handed to `read` — a run over the whole filtered list (#3029) carries
  // offers on pages the screen never loaded, so their Colnect items come from here.
  const handedRef = useRef(new Map<string, PrepareOffer>());
  const onRecordedRef = useRef(onRecorded);
  useEffect(() => {
    rowsRef.current = rows;
    onRecordedRef.current = onRecorded;
  }, [rows, onRecorded]);

  // When the Assistant last answered a read, and the gap drawn for the read after it (#2867).
  const lastAnswer = useRef<{ at: number; gap: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The timer calls the latest `startNext` through this, since it fires after renders have moved on.
  const startNextRef = useRef<() => void>(() => {});
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    []
  );

  /** Hand the next waiting offer to the Assistant, unless a read is running or the gap since the last
   *  one has not passed — then a timer tries again when it has. */
  const startNext = useCallback(() => {
    let q = queueRef.current;
    if (q.current !== null || q.waiting.length === 0 || timer.current !== null) return;
    const wait = marketReadWaitMs(lastAnswer.current?.at ?? null, Date.now(), lastAnswer.current?.gap ?? 0);
    if (wait > 0) {
      timer.current = setTimeout(() => {
        timer.current = null;
        startNextRef.current();
      }, wait);
      return;
    }
    while (q.current === null && q.waiting.length > 0) {
      q = takeNextMarketRead(q);
      // The row as it now reads where it is loaded; else the offer as it was handed over (#3029).
      const offer = rowsRef.current.find((r) => r.id === q.current) ?? handedRef.current.get(q.current ?? "");
      const targets = offer?.colnectMarket?.targets ?? [];
      if (!offer || targets.length === 0) {
        // Unlinked since it was queued: skipped.
        q = skipMarketRead(q);
        continue;
      }
      start({
        offerId: offer.id,
        collectionId,
        ...colnectMarketTaskItems(targets),
      });
    }
    setQueue(q);
  }, [start, collectionId, setQueue]);
  useEffect(() => {
    startNextRef.current = startNext;
  }, [startNext]);

  // The offer the last failed read was on, by its number — what a stopped run is named by (#3101).
  const [failedOffer, setFailedOffer] = useState<{ id: string; offerNo: number } | null>(null);
  const finish = useCallback(
    (outcome: { ok: true } | { ok: false; message: string }) => {
      const offerId = queueRef.current.current;
      dismiss();
      setQueue(finishMarketRead(queueRef.current, outcome));
      if (outcome.ok) startNext();
      else if (offerId) {
        const offer = rowsRef.current.find((r) => r.id === offerId) ?? handedRef.current.get(offerId);
        setFailedOffer(offer ? { id: offer.id, offerNo: offer.offerNo } : null);
      }
    },
    [dismiss, setQueue, startNext]
  );

  // The Assistant's answer. A finished read is recorded by the screen — the extension reads, the
  // instance keeps (#407) — and only then does the run move on.
  const answered = useRef<string | null>(null);
  useEffect(() => {
    const offerId = queueRef.current.current;
    if (!handoff || !offerId || handoff.state === "running" || answered.current === handoff.requestId) return;
    answered.current = handoff.requestId;
    // The read's last Colnect page is behind it: the gap to the next read counts from here, so keeping
    // the read counts towards it.
    lastAnswer.current = { at: Date.now(), gap: marketReadGapMs() };
    if (handoff.state === "error") {
      const message = handoff.message ?? "The Assistant could not read Colnect's market.";
      void Promise.resolve().then(() => finish({ ok: false, message }));
      return;
    }
    void import("@/app/actions/offers")
      .then(({ recordPrepareColnectMarketReadAction }) =>
        recordPrepareColnectMarketReadAction(collectionId, offerId, handoff.result)
      )
      .then(
        (result) => {
          if (result.status === "success") {
            onRecordedRef.current(offerId, result.colnectMarket);
            finish({ ok: true });
          } else finish({ ok: false, message: result.message });
        },
        () => finish({ ok: false, message: "The read could not be saved. Try again." })
      );
  }, [handoff, collectionId, finish]);

  const read = useCallback(
    (offers: readonly PrepareOffer[]) => {
      const readable = offers.filter((o) => (o.colnectMarket?.targets.length ?? 0) > 0);
      for (const o of readable) handedRef.current.set(o.id, o);
      const ids = readable.map((o) => o.id);
      setQueue(enqueueMarketReads(queueRef.current, ids));
      startNext();
    },
    [setQueue, startNext]
  );

  const cancel = useCallback(() => setQueue(cancelMarketReads(queueRef.current)), [setQueue]);
  const resume = useCallback(() => {
    setQueue(resumeMarketReads(queueRef.current));
    startNext();
  }, [setQueue, startNext]);
  const dismissStopped = useCallback(() => setQueue(dismissStoppedMarketRun(queueRef.current)), [setQueue]);
  const status = useCallback((offerId: string) => marketReadStatus(queue, offerId), [queue]);

  const pending = queue.waiting.length + (queue.current ? 1 : 0);
  const progress = marketReadProgress(queue);
  const running = pending > 0;

  // Kept going in the background (#3101): a Web Lock while the run lasts…
  useEffect(() => {
    if (!running) return;
    return holdWebLock(navigator.locks, backgroundRunLockName("colnect-market"));
  }, [running]);
  // …and its progress in the tab's title, put back as it was when the run ends — unless the title has
  // since become another screen's.
  useEffect(() => {
    if (!running) return;
    const title = document.title;
    const shown = runProgressTitle(title, "Reading Colnect market", progress.done, progress.total);
    document.title = shown;
    return () => {
      if (document.title === shown) document.title = title;
    };
  }, [running, progress.done, progress.total]);

  const stopped = queue.stopped;
  const stoppedOfferNo = stopped && failedOffer?.id === stopped.offerId ? failedOffer.offerNo : null;

  const node = handoff ? (
    <div ref={nodeRef} id={MARKET_ELEMENT_ID} hidden>
      {handoff.payload}
    </div>
  ) : null;

  return {
    status,
    read,
    cancel,
    pending,
    progress,
    stopped: stopped ? { offerNo: stoppedOfferNo, message: stopped.message, unread: stopped.unread.length } : null,
    resume,
    dismissStopped,
    node,
  };
}
