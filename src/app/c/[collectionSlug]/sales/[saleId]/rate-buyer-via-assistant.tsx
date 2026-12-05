"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { Icon } from "@/app/icons";
import type { BuyerRatingDraft } from "@/lib/buyer-rating-rules";
import { useAssistantPresence } from "../../offers/assistant-handoff";
import { assistantHint } from "../../offers/assistant-listing";

// The page half of the **buyer-rating handoff** (#2792): how "rate this buyer on Colnect" crosses from
// a sale's own screen into the Assistant, and how the outcome comes back.
//
// The close handoff's contract again (#729) — the page writes the task into a hidden node as JSON,
// the extension answers with `data-*` attributes on that same node — on a node of its own.
//
// **The Assistant fills and stops** (the owner, 2026-12-04, #2788; 2026-12-05, #2792). It opens the
// sale's Colnect transaction page beside this one and fills Colnect's own rating form with the
// proposal; the collector reads it there, edits it if they want, and presses Colnect's own button.
// Nothing here — and nothing in the extension — submits the rating. Once Colnect shows it as given,
// the Assistant reads it off that page and the instance records it on the sale (#2788).
//
// Mirrored by hand in `extension/src/core/rating-handoff.ts` — separate builds, no import path
// between them.

/** The element the extension looks for. Part of the contract. */
export const RATING_ELEMENT_ID = "stamporama-assistant-buyer-rating";

const STATE_ATTRIBUTE = "data-rating-state";
const REQUEST_ATTRIBUTE = "data-rating-request";
const MESSAGE_ATTRIBUTE = "data-rating-message";

/** How long a handoff may go unanswered before the page stops waiting: longer than the worker's own
 *  waits for the page to load and for Colnect's anti-bot page to reload into it, so the worker's own
 *  error normally arrives first. */
const RATING_TIMEOUT_MS = 180_000;

/** `filled`: Colnect's form is filled and waiting for the collector; `error`: nothing was filled. */
export type RatingHandoffState = "running" | "filled" | "error";

export interface RatingTask {
  saleId: string;
  collectionId: string;
  /** The sale's transaction link (#292) — the Colnect page the form is on. */
  orderUrl: string;
  rating: BuyerRatingDraft["rating"];
  comment: string;
  /** What the sale is called, for the sentences the run reports. */
  label: string;
}

interface RatingHandoff {
  requestId: string;
  payload: string;
  state: RatingHandoffState;
  message: string | null;
}

function isRatingState(state: string | null): state is RatingHandoffState {
  return state === "running" || state === "filled" || state === "error";
}

/** Drive one handoff at a time; `nodeRef` belongs on the element the caller renders. */
export function useAssistantRating() {
  const [handoff, setHandoff] = useState<RatingHandoff | null>(null);
  const nodeRef = useRef<HTMLDivElement | null>(null);
  const requestId = handoff?.requestId ?? null;

  useEffect(() => {
    const el = nodeRef.current;
    if (!el || !requestId) return;
    const read = () => {
      if (el.getAttribute(REQUEST_ATTRIBUTE) !== requestId) return;
      const state = el.getAttribute(STATE_ATTRIBUTE);
      if (!isRatingState(state)) return;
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

  // An Assistant older than #2792 does not know this node; a spinner that never ends says nothing.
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
                "The Assistant did not answer. Check that it is up to date, or open the transaction and rate the buyer on Colnect by hand.",
            }
          : current
      );
    }, RATING_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [requestId, running]);

  const start = useCallback((task: RatingTask) => {
    const requestId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `rating-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    setHandoff({
      requestId,
      payload: JSON.stringify({ v: 1, requestId, task }),
      state: "running",
      message: null,
    });
  }, []);

  /** Put the outcome away (#2800): the notice's ✕. A run still going is not dismissed. */
  const dismiss = useCallback(() => {
    setHandoff((current) => (current?.state === "running" ? current : null));
  }, []);

  return { handoff, nodeRef, start, dismiss };
}

export type AssistantRating = ReturnType<typeof useAssistantRating>;

/**
 * **Rate buyer on Colnect** (#2792) — offered on a Colnect sale with a transaction link for which the
 * instance proposes a rating (`SaleDetail.buyerRatingDraft`: paid, not cancelled, not yet rated).
 * A missing Assistant disables it with the reason, as every other Assistant button does.
 *
 * The handoff is owned by the caller (`useAssistantRating`), because the outcome is not drawn beside
 * the button: the sale header shows it as a notice bar of its own under the row (#2800), through
 * `RatingOutcomeNotice`.
 */
export function RateBuyerViaAssistant({
  sale,
  style,
  rating,
}: {
  sale: {
    id: string;
    saleNo: number;
    collectionId: string;
    transactionUrl: string | null;
    buyerName: string | null;
    buyerRatingDraft: BuyerRatingDraft | null;
  };
  style: React.CSSProperties;
  rating: AssistantRating;
}) {
  const present = useAssistantPresence();
  const { handoff, nodeRef, start } = rating;
  const draft = sale.buyerRatingDraft;
  const orderUrl = sale.transactionUrl?.trim();
  if (!draft || !orderUrl) return null;

  const running = handoff?.state === "running";
  const hint = assistantHint({ blockerCount: 0, present, busy: false, act: "rate the buyer" });
  const inert = hint !== null || running;

  return (
    <>
      <Tooltip
        content={
          hint ??
          "Open this sale's transaction on Colnect and fill in the buyer rating with what Stamporama proposes. Nothing is sent: you review it there and submit it with Colnect's own button."
        }
      >
        <button
          type="button"
          onClick={() =>
            start({
              saleId: sale.id,
              collectionId: sale.collectionId,
              orderUrl,
              rating: draft.rating,
              comment: draft.comment,
              label: sale.buyerName ? `the buyer ${sale.buyerName}` : "the buyer",
            })
          }
          disabled={inert}
          style={{ ...style, opacity: inert ? 0.55 : 1, cursor: inert ? "default" : "pointer" }}
        >
          <Icon name="assistant" size="sm" />
          {running ? "Opening Colnect…" : "Rate buyer on Colnect"}
        </button>
      </Tooltip>
      {handoff && (
        <div ref={nodeRef} id={RATING_ELEMENT_ID} hidden>
          {handoff.payload}
        </div>
      )}
    </>
  );
}

/**
 * What the last rating handoff came to (#2800) — a bar of its own across the header, under the row
 * the button is in, rather than a sentence squeezed between the chips. Dismissed with ✕; nothing is
 * drawn while the run is still going or when it said nothing.
 */
export function RatingOutcomeNotice({ rating }: { rating: AssistantRating }) {
  const { handoff, dismiss } = rating;
  if (!handoff || handoff.state === "running" || !handoff.message) return null;
  const failed = handoff.state === "error";
  return (
    <div
      role="status"
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: "0.5rem",
        marginTop: "0.75rem",
        padding: "0.5rem 0.75rem",
        borderRadius: "0.5rem",
        fontSize: "0.8125rem",
        border: `1px solid ${failed ? "var(--color-error-border)" : "var(--color-border)"}`,
        background: failed ? "var(--color-error-soft)" : "var(--color-bg-page)",
        color: failed ? "var(--color-error)" : "var(--color-text-secondary)",
      }}
    >
      <Icon name={failed ? "warning" : "info"} size="sm" />
      <span style={{ flex: 1 }}>
        {failed && <strong>Rating the buyer failed: </strong>}
        {handoff.message}
      </span>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={dismiss}
        style={{
          border: "none",
          background: "none",
          padding: 0,
          cursor: "pointer",
          color: "var(--color-text-muted)",
          lineHeight: 1,
        }}
      >
        <Icon name="close" size="sm" />
      </button>
    </div>
  );
}
