"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// The page half of the **buyer-message handoff** (#2919): how "write to this buyer on Colnect" crosses
// from *Ask the buyer* into the Assistant, and how the outcome comes back.
//
// The rating handoff's contract again (#2792) — the page writes the task into a hidden node as JSON,
// the extension answers with `data-*` attributes on that same node — on a node of its own.
//
// **The Assistant fills and stops** (the owner, 2026-12-09, #2919). It opens Colnect's own
// private-message form to the buyer, about this transaction, beside this tab — straight from the
// address Stamporama built when the buyer's Colnect id is known (#2918), else through the
// transaction page's own "send message" link — and writes the message into it. The collector reads
// it there and presses Colnect's own *Submit*. Nothing here, and nothing in the extension, sends it.
//
// Mirrored by hand in `extension/src/core/buyer-message-handoff.ts` — separate builds, no import
// path between them.

/** The element the extension looks for. Part of the contract. */
export const BUYER_MESSAGE_ELEMENT_ID = "stamporama-assistant-buyer-message";

const STATE_ATTRIBUTE = "data-message-state";
const REQUEST_ATTRIBUTE = "data-message-request";
const MESSAGE_ATTRIBUTE = "data-message-message";

/** Longer than the worker's own waits (two page loads and Colnect's anti-bot reload), so its own
 *  error normally arrives first. */
const MESSAGE_TIMEOUT_MS = 180_000;

/** `filled`: Colnect's form holds the message and waits for the collector; `error`: nothing filled. */
export type BuyerMessageHandoffState = "running" | "filled" | "error";

export interface BuyerMessageTask {
  saleId: string;
  collectionId: string;
  /** The sale's transaction page on Colnect. */
  orderUrl: string;
  /** Colnect's compose page for this buyer and transaction, or null to follow the transaction page's
   *  own link. */
  composeUrl: string | null;
  /** The message, plain text. */
  body: string;
  /** What the buyer is called, for the sentences the run reports. */
  label: string;
}

interface BuyerMessageHandoff {
  requestId: string;
  payload: string;
  state: BuyerMessageHandoffState;
  message: string | null;
}

function isState(state: string | null): state is BuyerMessageHandoffState {
  return state === "running" || state === "filled" || state === "error";
}

/** Drive one handoff at a time; `nodeRef` belongs on the element the caller renders. */
export function useAssistantBuyerMessage() {
  const [handoff, setHandoff] = useState<BuyerMessageHandoff | null>(null);
  const nodeRef = useRef<HTMLDivElement | null>(null);
  const requestId = handoff?.requestId ?? null;

  useEffect(() => {
    const el = nodeRef.current;
    if (!el || !requestId) return;
    const read = () => {
      if (el.getAttribute(REQUEST_ATTRIBUTE) !== requestId) return;
      const state = el.getAttribute(STATE_ATTRIBUTE);
      if (!isState(state)) return;
      const message = el.getAttribute(MESSAGE_ATTRIBUTE);
      setHandoff((current) =>
        current?.requestId === requestId ? { ...current, state, message } : current
      );
    };
    const observer = new MutationObserver(read);
    observer.observe(el, {
      attributes: true,
      attributeFilter: [STATE_ATTRIBUTE, REQUEST_ATTRIBUTE, MESSAGE_ATTRIBUTE],
    });
    read();
    return () => observer.disconnect();
  }, [requestId]);

  // An Assistant older than #2919 does not know this node; a spinner that never ends says nothing.
  const running = handoff?.state === "running";
  useEffect(() => {
    if (!requestId || !running) return;
    const timer = setTimeout(() => {
      setHandoff((current) =>
        current?.requestId === requestId && current.state === "running"
          ? {
              ...current,
              state: "error",
              message:
                "The Assistant did not answer. Check that it is up to date, or copy the link and write to the buyer on Colnect by hand.",
            }
          : current
      );
    }, MESSAGE_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [requestId, running]);

  const start = useCallback((task: BuyerMessageTask) => {
    const requestId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `message-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    setHandoff({
      requestId,
      payload: JSON.stringify({ v: 1, requestId, task }),
      state: "running",
      message: null,
    });
  }, []);

  return { handoff, nodeRef, start };
}

export type AssistantBuyerMessage = ReturnType<typeof useAssistantBuyerMessage>;

/** The hidden node the extension reads the task from and answers on. Render it while a handoff is
 *  in flight or has answered. */
export function BuyerMessageHandoffNode({ message }: { message: AssistantBuyerMessage }) {
  const { handoff, nodeRef } = message;
  if (!handoff) return null;
  return (
    <div ref={nodeRef} id={BUYER_MESSAGE_ELEMENT_ID} hidden>
      {handoff.payload}
    </div>
  );
}
