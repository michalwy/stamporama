import { SALE_STATUS_ORDER, type SaleStatus } from "./sale-status";
import { saleShareLabels } from "./sale-share-labels";
import { formatItemNo } from "./item-number";

// **What the buyer's link is allowed to do** (#699; ADR-0013 §7) — the pure half, with no database
// and no `server-only`, so the rules can be reasoned about and tested on their own.
//
// `trade-share-rules.ts`'s job, one table over: whether a string is even one of our tokens, whether
// a resolved one may still be served, and — the question a trade does not have — whether the buyer
// may still answer.

/** Every raw token starts with this. `stmpa_` is the Assistant's and `stmpx_` a trade's share link;
 *  three credentials authorising three different things are told apart before anything is hashed. */
export const SALE_SHARE_TOKEN_PREFIX = "stmps_";

/** Cheap shape check, run before any lookup: anything not carrying our prefix is not ours, and
 *  hashing it to find that out would be a database round trip per stray request. */
export function isSaleShareTokenShape(raw: string): boolean {
  return raw.startsWith(SALE_SHARE_TOKEN_PREFIX) && raw.length > SALE_SHARE_TOKEN_PREFIX.length;
}

/**
 * Why a link is not being served at all.
 *
 * Told apart because they are different news for a reader with no account, no history and nobody to
 * ask: *expired* says the seller once meant to ask this and the address has run out, *unknown* says
 * it is simply wrong. A parcel already packed is **not** in here — that link still opens and still
 * shows what was chosen; it just no longer takes an answer (see {@link canChooseSaleSet}). Nor is a
 * choice the seller has locked (#2802): the same page, read-only ({@link isSaleChoiceOpen}).
 */
export type SaleShareRefusal = "unknown" | "expired";

export const SALE_SHARE_REFUSAL_MESSAGE: Record<SaleShareRefusal, string> = {
  unknown: saleShareLabels("en").refusalUnknown,
  expired: saleShareLabels("en").refusalExpired,
};

/** The refusal in a language (#2759). A refused link has no stored language, so the page passes the
 *  one the buyer's address asks for, or English. */
export function saleShareRefusalMessage(reason: SaleShareRefusal, language?: string | null): string {
  const labels = saleShareLabels(language);
  return reason === "expired" ? labels.refusalExpired : labels.refusalUnknown;
}

/**
 * Whether a verified token may still be served, given the sale it names.
 *
 * Only the expiry refuses. Every fulfillment status serves, `received` included: a buyer who opens
 * the link after the parcel arrived is entitled to see which copy went, and a page that had gone
 * blank would read as the seller having withdrawn it.
 */
export function resolveSaleShareAccess(
  token: { expiresAt: Date | null },
  now: Date
): { ok: true } | { ok: false; reason: SaleShareRefusal } {
  if (token.expiresAt && token.expiresAt.getTime() <= now.getTime()) {
    return { ok: false, reason: "expired" };
  }
  return { ok: true };
}

/** The first status at which the copies are in the envelope. */
const PACKED_INDEX = SALE_STATUS_ORDER.indexOf("packed");

/**
 * **Whether the buyer may still choose** — `ordered` and `paid`, and nothing after.
 *
 * The question is *which of these identical copies do you want*, and it is answered at the packing
 * table. From `packed` on it has been answered in the physical world: the copies are in the
 * envelope, and a pick landing afterwards would rewrite the record to say a different one left while
 * also dropping the packing marks the seller made (`swapSaleLineSet`'s rule — a different copy has
 * not been packed).
 *
 * The seller keeps their own override in every status, as they always did: correcting the record of
 * what actually went is a different act from being asked which one should go.
 */
export function canChooseSaleSet(status: SaleStatus): boolean {
  const index = SALE_STATUS_ORDER.indexOf(status);
  return index >= 0 && index < PACKED_INDEX;
}

/**
 * **Whether the buyer may still choose on this link** — the sale's status ({@link canChooseSaleSet})
 * and the seller's own lock (#2802), both of which must leave it open.
 *
 * The lock is the seller saying *I have started packing* before the status says so: the link keeps
 * working and keeps showing what was picked, it just takes no new pick. The status still closes the
 * question on its own once the parcel is packed, lock or no lock.
 */
export function isSaleChoiceOpen(status: SaleStatus, choiceLocked: boolean): boolean {
  return !choiceLocked && canChooseSaleSet(status);
}

/** Said in place of the picker once the window has closed, so a buyer is told why rather than left
 *  looking for a control that is not there. Names the step that closed it, since *packed* and *sent*
 *  are different news about the same parcel. A status that has closed the question is the more
 *  telling news, so it wins over the seller's lock (#2802), which is said only while the status alone
 *  would still have taken a pick. */
export function describeSaleChoiceClosed(
  status: SaleStatus,
  language?: string | null,
  choiceLocked = false
): string {
  const labels = saleShareLabels(language);
  if (status === "packed") return labels.closedPacked;
  if (status === "sent" || status === "received") return labels.closedSent;
  if (choiceLocked && canChooseSaleSet(status)) return labels.closedLocked;
  // Not reachable while `canChooseSaleSet` and this function agree on the lifecycle, and stated
  // rather than left to a cast: a status added later should read as closed until somebody decides
  // otherwise.
  return labels.closedSettled;
}

/** The closed banner's title (#2828): *Choice locked* only where the seller's lock is what closed the
 *  question, the same case `describeSaleChoiceClosed` names the lock in; *Choice closed* otherwise. */
export function describeSaleChoiceClosedTitle(
  status: SaleStatus,
  language?: string | null,
  choiceLocked = false
): string {
  const labels = saleShareLabels(language);
  return choiceLocked && canChooseSaleSet(status) ? labels.closedTitleLocked : labels.closedTitle;
}

/**
 * What one option is called on the buyer's page: its copies' own numbers, `#1234`, as the seller
 * sees them in the app (#2772), so a buyer can name the copy they mean in a question. A set of
 * several copies lists each, in the set's order.
 *
 * The number is the one fact about a copy the page adds (the owner, 2026-12-04): the seller's set
 * titles, offer numbers, shelf positions and costs stay out of the payload, as they always did.
 */
export function saleChoiceOptionLabel(itemNos: readonly number[]): string {
  return itemNos.map(formatItemNo).join(" · ");
}

/** What a line says above its copies: only a line with one copy left says anything, since that is
 *  a confirmation rather than a choice. A line with several copies says nothing of its own; the page
 *  asks once, at the top (#2770). */
export function saleChoicePrompt(count: number, language?: string | null): string | null {
  return count === 1 ? saleShareLabels(language).promptOne : null;
}

/** Said once at the top of the page: a pick is not final until the parcel is packed, which is the one thing a
 *  buyer cannot tell from the page. */
export const SALE_CHOICE_HINT = saleShareLabels("en").hint;

/** What a line the buyer has already answered says. The picture is still the statement; this is the
 *  word beside it. */
export const SALE_CHOICE_PICKED_LABEL = saleShareLabels("en").picked;
