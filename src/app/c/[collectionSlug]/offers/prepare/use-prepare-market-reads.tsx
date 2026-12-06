"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PrepareOffer } from "@/lib/offers";
import {
  cancelMarketReads,
  EMPTY_MARKET_READ_QUEUE,
  enqueueMarketReads,
  finishMarketRead,
  MARKET_READ_PAUSE_MS,
  marketReadStatus,
  takeNextMarketRead,
  type MarketReadQueue,
  type MarketReadStatus,
} from "@/lib/colnect-market-queue";
import { MARKET_ELEMENT_ID, useAssistantMarket } from "../assistant-market-handoff";

// The Prepare screen's Colnect market reads (#2808): the offer screen's **Check Colnect market**
// (#2454) asked of a row, or of the ticked rows one after another. The page holds **one** handoff node
// — the Assistant finds it by id, so two rows each drawing their own would answer neither — and the
// queue (`colnect-market-queue.ts`) decides which offer it carries. Nothing is read unless asked for.

export interface PrepareMarketReads {
  status: (offerId: string) => MarketReadStatus;
  /** Queue these offers' reads; answers how many did not fit in the run. */
  read: (offers: readonly PrepareOffer[]) => number;
  /** Stop the offers still waiting. */
  cancel: () => void;
  /** Offers waiting or being read. */
  pending: number;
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
  const onRecordedRef = useRef(onRecorded);
  useEffect(() => {
    rowsRef.current = rows;
    onRecordedRef.current = onRecorded;
  }, [rows, onRecorded]);

  /** Hand the next waiting offer to the Assistant, unless a read is running or the run is pausing. */
  const pausing = useRef(false);
  const startNext = useCallback(() => {
    let q = queueRef.current;
    while (q.current === null && q.waiting.length > 0 && !pausing.current) {
      q = takeNextMarketRead(q);
      const offer = rowsRef.current.find((r) => r.id === q.current);
      const targets = offer?.colnectMarket?.targets ?? [];
      if (!offer || targets.length === 0) {
        // Left the screen (marked ready, filtered away) or unlinked since it was queued: skipped.
        q = { ...q, current: null };
        continue;
      }
      start({
        offerId: offer.id,
        collectionId,
        items: targets.map((t) => ({ colnectId: t.colnectId, label: t.label })),
      });
    }
    setQueue(q);
  }, [start, collectionId, setQueue]);

  const finish = useCallback(
    (outcome: { ok: true } | { ok: false; message: string }) => {
      dismiss();
      setQueue(finishMarketRead(queueRef.current, outcome));
      if (!outcome.ok) return;
      // A pause before the next offer, so a run is not one burst of requests on Colnect.
      pausing.current = true;
      setTimeout(() => {
        pausing.current = false;
        startNext();
      }, MARKET_READ_PAUSE_MS);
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
      const ids = offers.filter((o) => (o.colnectMarket?.targets.length ?? 0) > 0).map((o) => o.id);
      const result = enqueueMarketReads(queueRef.current, ids);
      setQueue(result.queue);
      startNext();
      return result.dropped;
    },
    [setQueue, startNext]
  );

  const cancel = useCallback(() => setQueue(cancelMarketReads(queueRef.current)), [setQueue]);
  const status = useCallback((offerId: string) => marketReadStatus(queue, offerId), [queue]);

  const node = handoff ? (
    <div ref={nodeRef} id={MARKET_ELEMENT_ID} hidden>
      {handoff.payload}
    </div>
  ) : null;

  return { status, read, cancel, pending: queue.waiting.length + (queue.current ? 1 : 0), node };
}
