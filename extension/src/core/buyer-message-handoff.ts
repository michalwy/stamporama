// The **buyer-message handoff** (#2919): how "write to this buyer on the marketplace" crosses from
// *Ask the buyer* in Stamporama into the extension, and how the outcome crosses back.
//
// The rating handoff's contract again (#2792), on its own node: the page writes a task into a hidden
// element as JSON, the extension answers with `data-*` attributes on that same element.
//
// **Filled, never sent** (the owner, 2026-12-09, #2919). The worker opens the marketplace's own
// private-message form to the buyer beside the sale — straight from the address the instance built,
// or through the transaction page's own "send message" link — and has the content script there write
// the message into it (`PlatformOrders.message.fill`). The collector reads it and presses the
// marketplace's own *Submit*. `filled` is the furthest this handoff ever gets.
//
// Mirrored by hand in `src/app/c/[collectionSlug]/sales/[saleId]/write-buyer-via-assistant.tsx` —
// separate builds, no import path between them.

/** Element id the task lives in, and the node whose attributes carry the outcome back. */
export const BUYER_MESSAGE_ELEMENT_ID = "stamporama-assistant-buyer-message";

/** What the page writes into the element when the collector presses **Write on Colnect**. */
export interface BuyerMessageTask {
  saleId: string;
  collectionId: string;
  /** The sale's transaction link — the order's own page, which carries the marketplace's link. */
  orderUrl: string;
  /** The marketplace's compose page for this buyer and order, or null to follow the order page's own
   *  link. Which marketplace it is, is the worker's question. */
  composeUrl: string | null;
  /** The message, plain text. */
  body: string;
  /** What the buyer is called, for the sentences the run reports. */
  label: string;
}

export interface BuyerMessageHandoff {
  v: 1;
  requestId: string;
  task: BuyerMessageTask;
}

/**
 * - `running` — the message form is being opened and filled.
 * - `filled` — the form holds the message; the collector sends it there.
 * - `error` — nothing was filled that this build knows of.
 */
export type BuyerMessageHandoffState = "running" | "filled" | "error";

export const BUYER_MESSAGE_STATE_ATTRIBUTE = "data-message-state";
export const BUYER_MESSAGE_REQUEST_ATTRIBUTE = "data-message-request";
export const BUYER_MESSAGE_MESSAGE_ATTRIBUTE = "data-message-message";

/** A sane ceiling for a private message; the invitation is a few lines. */
const BODY_MAX = 10_000;

/**
 * Validate whatever the page wrote into the element, or `null`.
 *
 * Every field is checked: this one opens tabs on the addresses it carries and writes into somebody
 * else's form. Both addresses must be https; which marketplace they belong to is the worker's check.
 */
export function parseBuyerMessageHandoff(raw: string | null | undefined): BuyerMessageHandoff | null {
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
  const composeUrl = text(t.composeUrl);
  const body = typeof t.body === "string" ? t.body : "";
  if (!saleId || !collectionId || !orderUrl) return null;
  if (!isHttpsUrl(orderUrl)) return null;
  if (composeUrl && !isHttpsUrl(composeUrl)) return null;
  if (!body.trim() || body.length > BODY_MAX) return null;

  return {
    v: 1,
    requestId,
    task: {
      saleId,
      collectionId,
      orderUrl,
      composeUrl: composeUrl || null,
      body,
      label: text(t.label) || "the buyer",
    },
  };
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/** The sentence for a filled form. English and complete: the page renders it as it stands. */
export function describeBuyerMessageFilled(task: BuyerMessageTask, moduleName: string): string {
  return `The message to ${task.label} is written in ${moduleName}'s message form, in the tab beside this one. Read it there and send it with ${moduleName}'s own Submit.`;
}

/** What the collector can do after a handoff that filled nothing: the same whatever broke. */
export const BUYER_MESSAGE_NEXT_STEP =
  "Nothing was sent. Try again, or copy the link and write to the buyer by hand.";

export function describeBuyerMessageFailure(what: string): string {
  const sentence = what.trim().replace(/[\s.]+$/, "");
  return sentence
    ? `${sentence}. ${BUYER_MESSAGE_NEXT_STEP}`
    : `The message was not written. ${BUYER_MESSAGE_NEXT_STEP}`;
}
