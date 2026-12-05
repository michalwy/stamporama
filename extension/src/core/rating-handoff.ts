// The **buyer-rating handoff** (#2792): how "rate this buyer on the marketplace" crosses from a sale's
// own screen in Stamporama into the extension, and how the outcome crosses back.
//
// The close handoff's contract again (#729), on its own node: the page writes a task into a hidden
// element as JSON, the extension answers with `data-*` attributes on that same element, and the page
// keeps owning it.
//
// **Filled, never submitted** (the owner, 2026-12-04, #2788; 2026-12-05, #2792). The worker opens the
// transaction's own page beside the sale and has the content script there fill the marketplace's own
// rating form (`PlatformOrders.rating.fill`); the collector reviews it and presses the marketplace's
// button. `filled` is the furthest this handoff ever gets — nothing in it reports a rating as given,
// which is read off the page afterwards (`order-rating`, #2788).
//
// Mirrored by hand in `src/app/c/[collectionSlug]/sales/[saleId]/rate-buyer-via-assistant.tsx` —
// separate builds, no import path between them.

import type { BuyerRatingValue } from "../platform/orders";

/** Element id the task lives in, and the node whose attributes carry the outcome back. */
export const RATING_ELEMENT_ID = "stamporama-assistant-buyer-rating";

/** What the page writes into the element when the collector presses **Rate buyer on Colnect**. */
export interface RatingTask {
  saleId: string;
  collectionId: string;
  /** The sale's transaction link — the order's own page, where the rating form is. */
  orderUrl: string;
  rating: BuyerRatingValue;
  comment: string;
  /** What the buyer is called, for the sentences the run reports. */
  label: string;
}

export interface RatingHandoff {
  v: 1;
  /** Identifies this handoff, so an answer states which one it answers. Any non-empty string. */
  requestId: string;
  task: RatingTask;
}

/**
 * How far a handoff has got.
 *
 * - `running` — the transaction page is being opened and filled.
 * - `filled` — the form on that page holds the proposal; the collector submits it there.
 * - `error` — nothing was filled that this build knows of.
 */
export type RatingHandoffState = "running" | "filled" | "error";

export const RATING_STATE_ATTRIBUTE = "data-rating-state";
export const RATING_REQUEST_ATTRIBUTE = "data-rating-request";
export const RATING_MESSAGE_ATTRIBUTE = "data-rating-message";

const RATING_VALUES: readonly string[] = ["positive", "neutral", "negative"];

/** The comment field's own limit on Colnect, and a sane ceiling for any other. */
const COMMENT_MAX = 4000;

/**
 * Validate whatever the page wrote into the element, or `null`.
 *
 * Every field is checked rather than only the spine, as the close's are: this one opens a tab on the
 * address it carries and writes into somebody else's form. The address must be http(s) — it goes
 * straight to `chrome.tabs.create` — and which marketplace it is, is the worker's question.
 */
export function parseRatingHandoff(raw: string | null | undefined): RatingHandoff | null {
  if (!raw || !raw.trim()) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const h = data as Record<string, unknown>;
  if (h.v !== 1) return null;

  const requestId = typeof h.requestId === "string" ? h.requestId.trim() : "";
  if (!requestId) return null;

  const task = h.task;
  if (typeof task !== "object" || task === null) return null;
  const t = task as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const saleId = text(t.saleId);
  const collectionId = text(t.collectionId);
  const orderUrl = text(t.orderUrl);
  const rating = text(t.rating);
  const comment = typeof t.comment === "string" ? t.comment : "";
  if (!saleId || !collectionId || !orderUrl) return null;
  if (!RATING_VALUES.includes(rating)) return null;
  if (!comment.trim() || comment.length > COMMENT_MAX) return null;
  if (!isHttpUrl(orderUrl)) return null;

  return {
    v: 1,
    requestId,
    task: {
      saleId,
      collectionId,
      orderUrl,
      rating: rating as BuyerRatingValue,
      comment,
      label: text(t.label) || "the buyer",
    },
  };
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** The sentence for a filled form. English and complete: the page renders it as it stands. */
export function describeRatingFilled(task: RatingTask, moduleName: string): string {
  return `The rating for ${task.label} is filled in on ${moduleName}, in the tab beside this one. Review it there and submit it with ${moduleName}'s own button; this sale records it once ${moduleName} shows it.`;
}

/** What the collector can do after a handoff that filled nothing: the same whatever broke. */
export const RATING_NEXT_STEP = "Nothing was sent. Try again, or open the transaction and rate the buyer by hand.";

export function describeRatingFailure(what: string): string {
  const sentence = what.trim().replace(/[\s.]+$/, "");
  return sentence ? `${sentence}. ${RATING_NEXT_STEP}` : `The rating was not filled in. ${RATING_NEXT_STEP}`;
}
