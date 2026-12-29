"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  createSale,
  updateSaleHeader,
  updateSaleAmount,
  updateSaleBuyerPaidTotal,
  updateSaleTransactionUrl,
  updateSaleNote,
  updateSaleShipment,
  updateSaleShipping,
  addSaleLines,
  readSaleHeadline,
  addSaleCopySet,
  addSaleFreeExtras,
  updateSaleLinePrice,
  removeSaleLine,
  removeSaleLineCopy,
  removeSaleLines,
  SaleLinesGoneError,
  swapSaleLineSet,
  resetSaleLineSetChoices,
  deleteSale,
  cancelSale,
  setSaleStatus,
  setSaleLineItemPacked,
  setSaleLineItemMissing,
  setSaleLineItemDamaged,
  markSaleCopiesPacked,
  confirmSaleReview,
  listSaleMergeCandidates,
  listSaleMergeCandidateLines,
  mergeSales,
  listSaleMoveTargets,
  moveSaleLines,
  SaleActionBlockedError,
  type SaleAmountField,
  type SaleMergeCandidate,
  type SaleMergeCandidateLine,
  type SaleMoveCandidate,
} from "@/lib/sales/sale-core";
import { countBuyerCancelledSales } from "@/lib/sales/sale-list";
import {
  packOntoCard,
  removePackingCard,
  setPackingWalk,
  startPackingCard,
  updatePackingCard,
} from "@/lib/sales/packing-cards";
import { formatPackingWalk, parsePackingWalk, type PackingWalk } from "@/lib/packing-mode";
import { isSaleStatus, type SaleStatus } from "@/lib/sale-status";
import { isSaleMergePick, type SaleMergeChoices } from "@/lib/sale-merge-rules";
import { isCancelOfferOutcome, type CancelOfferOutcome } from "@/lib/sale-cancel-rules";
import {
  createSaleShareToken,
  revokeSaleShareToken,
  setSaleShareOptions,
  setSaleShareChoiceLocked,
} from "@/lib/sale-share";
import { parseAmount, parsePrice } from "@/lib/sale-rules";
import { parseSaleShareExpiry } from "@/lib/sale-share-rules";
import { facebookOfferSaleCurrency } from "@/lib/facebook-sales";
import { sellPhoneOffer, type PhoneOfferSaleInput } from "@/lib/phone-offers";
import { sellPhonePostLots, type PhonePostSaleInput, type PhonePostSaleResult } from "@/lib/phone-post-close";
import { removeSaleAttachment } from "@/lib/sale-attachments";
import { readIncludeSpecialised } from "@/lib/specialised-checklists-preference";
import { kickOfferPhotoWorker } from "@/lib/offer-photo-worker";
// The sale's transaction link (#292) follows the offer link's rule exactly — trim, blank clears —
// so it reuses that normaliser rather than restating it.
import { normalizeUrl } from "@/lib/offer-rules";
import { normalizeTrackingCode } from "@/lib/tracking-rules";
import { setOrderSummaryLanguage } from "@/lib/order-summary-language";
// The form → domain parsing lives beside the domain (`sale-header-input.ts`) rather than here,
// because the Allegro order flow (#463) writes the same header through its own action and a
// `"use server"` module cannot export a shared parser.
import {
  resolveSaleHeader,
  resolveSaleShipping,
  type SaleHeaderRaw,
  type SaleShippingRaw,
} from "@/lib/sale-header-input";
import { assertCollectionOwner } from "@/lib/collection-owner";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

export type { SaleHeaderRaw, SaleShippingRaw };

// Server actions for the sale transaction flow (ADR-0012, #166). Thin wrappers over the `sales`
// domain module. The flow mirrors purchases (#120/#121): a small header (platform + date +
// currency) is created first, then sold units and shared amounts are managed on the detail
// screen. Each returns a discriminated `{ status }` union the client renders.

export type SaleActionState =
  | { status: "success" }
  | { status: "error"; message: string };

export type CreateSaleActionState =
  | { status: "success"; id: string }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

function fail(e: unknown, fallback: string): { status: "error"; message: string } {
  if (e instanceof SaleActionBlockedError) return { status: "error", message: e.message };
  return { status: "error", message: e instanceof Error ? e.message : fallback };
}

/** Start a sale. `forOfferId` is the offer *Sell* is selling (#225): a Facebook offer's sale is in
 *  the offer's own currency (#1777, `facebookOfferSaleCurrency`). */
export async function createSaleAction(
  collectionId: string,
  raw: SaleHeaderRaw,
  opts: { forOfferId?: string } = {}
): Promise<CreateSaleActionState> {
  const session = await getSession();
  // A buyer named by their Facebook profile (#1777) may be written before the sale is: the collection
  // is checked first, since `createSale` would only check it after.
  let offerCurrency: string | null = null;
  try {
    if (raw.buyerFacebookProfileUrl !== undefined) await assertCollectionOwner(session.user.id, collectionId);
    if (opts.forOfferId) {
      offerCurrency = await facebookOfferSaleCurrency(session.user.id, collectionId, opts.forOfferId);
    }
  } catch (e) {
    return fail(e, "Collection not found");
  }
  const header = await resolveSaleHeader(collectionId, raw);
  if (!header.ok) return { status: "error", message: header.message };
  try {
    const id = await createSale(session.user.id, collectionId, {
      platformId: header.platformId,
      buyerId: header.buyerId,
      externalRef: header.externalRef,
      transactionUrl: header.transactionUrl,
      soldAt: header.soldAt,
      currency: header.currency,
      buyerHandling: header.buyerHandling,
      buyerPaidTotal: header.buyerPaidTotal,
      buyerPaidCurrency: header.buyerPaidCurrency,
      commission: header.commission,
      shipping: header.shipping,
    }, offerCurrency ? { offerCurrency } : {});
    countUse(collectionId, used("sale_created"));
    return { status: "success", id };
  } catch (e) {
    return fail(e, "Failed to start this sale. Please try again.");
  }
}

/** Sell one set of an offer from the phone (#2009): a new sale to the buyer at the price, dated
 *  today — the desk's *Sell* in one act, by the desk's rules (`sellPhoneOffer`). */
export async function sellOfferFromPhoneAction(
  collectionId: string,
  offerId: string,
  input: PhoneOfferSaleInput
): Promise<CreateSaleActionState> {
  const session = await getSession();
  try {
    const today = new Date().toISOString().slice(0, 10);
    const result = await sellPhoneOffer(session.user.id, collectionId, offerId, input, today);
    if (result.ok) countUse(collectionId, used("sale_created"));
    return result.ok ? { status: "success", id: result.saleId } : { status: "error", message: result.message };
  } catch (e) {
    return fail(e, "Failed to record this sale. Please try again.");
  }
}

/** Sell the ticked lots of a Facebook post to one winner from the phone (#2631): into a new sale dated
 *  today or one of the buyer's open sales, each lot at its own price (`sellPhonePostLots`). */
export async function sellPhonePostLotsAction(
  collectionId: string,
  postId: string,
  offerIds: string[],
  input: PhonePostSaleInput
): Promise<Extract<PhonePostSaleResult, { ok: true }> | { ok: false; message: string }> {
  const session = await getSession();
  try {
    const today = new Date().toISOString().slice(0, 10);
    const result = await sellPhonePostLots(session.user.id, collectionId, postId, offerIds, input, today);
    if (result.ok && result.created) countUse(collectionId, used("sale_created"));
    return result;
  } catch (e) {
    return { ok: false, message: fail(e, "Failed to record this sale. Please try again.").message };
  }
}

export async function updateSaleHeaderAction(
  collectionId: string,
  saleId: string,
  raw: SaleHeaderRaw
): Promise<SaleActionState> {
  const session = await getSession();
  const header = await resolveSaleHeader(collectionId, raw);
  if (!header.ok) return { status: "error", message: header.message };
  try {
    await updateSaleHeader(session.user.id, collectionId, saleId, {
      platformId: header.platformId,
      buyerId: header.buyerId,
      externalRef: header.externalRef,
      transactionUrl: header.transactionUrl,
      soldAt: header.soldAt,
      currency: header.currency,
      buyerHandling: header.buyerHandling,
      buyerPaidTotal: header.buyerPaidTotal,
      buyerPaidCurrency: header.buyerPaidCurrency,
      commission: header.commission,
      shipping: header.shipping,
    });
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to update the sale.");
  }
}

/** Set (or clear) the sale's link to the transaction on the marketplace (#292), in place from the
 * detail screen. Blank clears it. Allowed in any fulfillment status, like the offer link (#213). */
export async function updateSaleTransactionUrlAction(
  collectionId: string,
  saleId: string,
  raw: string
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await updateSaleTransactionUrl(session.user.id, collectionId, saleId, normalizeUrl(raw));
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to save the transaction link.");
  }
}

/** Set (or clear) the sale's note (#2379), in place from the detail screen. Blank clears it. Allowed
 * in any fulfillment status. */
export async function updateSaleNoteAction(
  collectionId: string,
  saleId: string,
  raw: string
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await updateSaleNote(session.user.id, collectionId, saleId, raw);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to save the note.");
  }
}

/** Put the sale's order summary in another language (#2604) — saved on the sale's buyer, so their next
 *  material opens in it too. */
export async function setOrderSummaryLanguageAction(
  collectionId: string,
  saleId: string,
  language: string
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await setOrderSummaryLanguage(session.user.id, collectionId, saleId, language);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to change the language. Please try again.");
  }
}

/** Record who carried the parcel and its tracking number (#491), from the prompt shown while a sale
 * is marked Sent or the same dialog reopened from the detail header. A blank carrier means "no
 * answer of my own" and falls back to the shipping option's default on read; a blank number clears
 * it. Nothing else is done to the text — every carrier numbers its consignments its own way. */
export async function updateSaleShipmentAction(
  collectionId: string,
  saleId: string,
  carrierId: string,
  rawTrackingCode: string
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await updateSaleShipment(session.user.id, collectionId, saleId, {
      carrierId: carrierId.trim() || null,
      trackingCode: normalizeTrackingCode(rawTrackingCode),
    });
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to save the shipment details.");
  }
}

const AMOUNT_LABEL: Record<SaleAmountField, string> = {
  buyerHandling: "Buyer handling",
  buyerPaidTotal: "Total paid by buyer",
  commission: "Commission",
};

/** Set one single-currency shared amount (buyer handling / total / commission) in place from the
 * detail screen. Blank normalises to null (not recorded). */
export async function updateSaleAmountAction(
  collectionId: string,
  saleId: string,
  field: SaleAmountField,
  raw: string
): Promise<SaleActionState> {
  const session = await getSession();
  const parsed = parseAmount(raw, AMOUNT_LABEL[field] ?? "Amount");
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    await updateSaleAmount(session.user.id, collectionId, saleId, field, parsed.value);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to save the amount.");
  }
}

/** Set (or clear) the total the buyer paid and the currency it was paid in (#205, #2888), in place
 * from the detail screen or the *Mark as paid* prompt. A currency other than the sale's has its rate
 * to base frozen server-side; blank clears the total. */
export async function updateSaleBuyerPaidTotalAction(
  collectionId: string,
  saleId: string,
  raw: string,
  currency: string
): Promise<SaleActionState> {
  const session = await getSession();
  const parsed = parseAmount(raw, AMOUNT_LABEL.buyerPaidTotal);
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    await updateSaleBuyerPaidTotal(session.user.id, collectionId, saleId, parsed.value, currency.trim() || null);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to save the total paid.");
  }
}

/** Set (or clear) how the sale was shipped and what it cost me (#206/#468), in place from the
 * detail screen. The rate to base is frozen server-side; a blank amount clears the cost and leaves
 * the method standing. */
export async function updateSaleShippingAction(
  collectionId: string,
  saleId: string,
  raw: SaleShippingRaw
): Promise<SaleActionState> {
  const session = await getSession();
  const shipping = resolveSaleShipping(raw);
  if (!shipping.ok) return { status: "error", message: shipping.message };
  try {
    await updateSaleShipping(session.user.id, collectionId, saleId, shipping.value!);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to save the shipping cost.");
  }
}

/** A sold set added on the detail screen: an offer, its set, price, and copies. */
export interface SaleLineRaw {
  offerId: string;
  offerSetId: string;
  price: string;
  itemIds: string[];
}

/** Sold sets added, and the sale they went into named — *Sell* says so in a toast rather than opening
 *  the sale (#2049). */
export type AddSaleLinesActionState =
  | { status: "success"; saleNo: number; buyerName: string | null; platformName: string }
  | { status: "error"; message: string };

export async function addSaleLinesAction(
  collectionId: string,
  saleId: string,
  raw: SaleLineRaw[],
  opts: { toSentSale?: boolean } = {}
): Promise<AddSaleLinesActionState> {
  const session = await getSession();
  if (raw.length === 0) {
    return { status: "error", message: "Choose at least one set to add." };
  }
  const lines: { offerId: string; offerSetId: string; price: string; itemIds: string[] }[] = [];
  for (const line of raw) {
    const priced = parsePrice(line.price);
    if (!priced.ok) return { status: "error", message: priced.message };
    if (!line.offerId || !line.offerSetId || line.itemIds.length === 0) {
      return { status: "error", message: "Each sold set needs an offer and its copies." };
    }
    lines.push({
      offerId: line.offerId,
      offerSetId: line.offerSetId,
      price: priced.value,
      itemIds: line.itemIds,
    });
  }
  try {
    await addSaleLines(session.user.id, collectionId, saleId, lines, { toSentSale: opts.toSentSale === true });
    return { status: "success", ...(await readSaleHeadline(session.user.id, collectionId, saleId)) };
  } catch (e) {
    return fail(e, "Failed to add the sold sets.");
  }
}

/** Copies on no offer sold as **one set** with one typed price (#2021) — from the sale's own screen,
 * or ticked on Copies and sold into an open sale or a new one. No offer is made for them. The sale is
 * named back, since Copies stays on its list and says where the copies went in a toast (#2345). */
export async function addSaleCopySetAction(
  collectionId: string,
  saleId: string,
  raw: { itemIds: string[]; price: string },
  opts: { toSentSale?: boolean } = {}
): Promise<AddSaleLinesActionState> {
  const session = await getSession();
  if (raw.itemIds.length === 0) {
    return { status: "error", message: "Choose at least one copy to sell." };
  }
  const priced = parsePrice(raw.price);
  if (!priced.ok) return { status: "error", message: priced.message };
  try {
    await addSaleCopySet(
      session.user.id,
      collectionId,
      saleId,
      { itemIds: raw.itemIds, price: priced.value },
      { toSentSale: opts.toSentSale === true }
    );
    return { status: "success", ...(await readSaleHeadline(session.user.id, collectionId, saleId)) };
  } catch (e) {
    return fail(e, "Failed to add the copies to the sale.");
  }
}

/** Add the ticked copies to a sale as free extras (#2408): onto its one *Free extras* line (#2420),
 *  on no offer, at price 0. */
export async function addSaleFreeExtrasAction(
  collectionId: string,
  saleId: string,
  itemIds: string[],
  opts: { toSentSale?: boolean } = {}
): Promise<AddSaleLinesActionState> {
  const session = await getSession();
  if (itemIds.length === 0) {
    return { status: "error", message: "Tick at least one copy to give away." };
  }
  try {
    await addSaleFreeExtras(session.user.id, collectionId, saleId, itemIds, {
      toSentSale: opts.toSentSale === true,
      // The series the write keeps whole are the ones the dialog was shown (#2422): the same switch.
      includeSpecialised: await readIncludeSpecialised(collectionId),
    });
    return { status: "success", ...(await readSaleHeadline(session.user.id, collectionId, saleId)) };
  } catch (e) {
    return fail(e, "Failed to add the free extras to the sale.");
  }
}

/** Override a sold unit's line sale price in place (#258). Independent of the offer's asking price —
 * only this sale record changes. Blank / invalid is rejected (a sold set always has a price). */
export async function updateSaleLinePriceAction(
  collectionId: string,
  lineId: string,
  rawPrice: string
): Promise<SaleActionState> {
  const session = await getSession();
  const priced = parsePrice(rawPrice);
  if (!priced.ok) return { status: "error", message: priced.message };
  try {
    await updateSaleLinePrice(session.user.id, collectionId, lineId, priced.value);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to update the sale price.");
  }
}

/** Say which of the offer's interchangeable sets actually left on this line (#697) — and, where the
 * chosen set is the one the line already names, confirm it. The price and the line itself stand;
 * only the copies (and their `packed` marks) move. */
export async function swapSaleLineSetAction(
  collectionId: string,
  lineId: string,
  offerSetId: string
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await swapSaleLineSet(session.user.id, collectionId, lineId, offerSetId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to change which set left on this line.");
  }
}

/** Put these lines back to **Set not chosen** (#2776) — the undo of a choice made by mistake, the
 * buyer's or the seller's. Nothing moves; the next choice does. */
export async function resetSaleLineSetChoicesAction(
  collectionId: string,
  lineIds: string[]
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await resetSaleLineSetChoices(session.user.id, collectionId, lineIds);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to reset the set choice.");
  }
}

export async function removeSaleLineAction(
  collectionId: string,
  lineId: string
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    // An offer back on sale may have had its cleaned-up images queued again (#2317).
    if ((await removeSaleLine(session.user.id, collectionId, lineId)) > 0) kickOfferPhotoWorker();
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to remove the sold unit.");
  }
}

/** Take one copy off its sale line (#2420) — a line on no offer only; the last copy takes the line. */
export async function removeSaleLineCopyAction(
  collectionId: string,
  itemId: string
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await removeSaleLineCopy(session.user.id, collectionId, itemId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to take the copy off the sale.");
  }
}

/** Remove the ticked sold sets from a sale in one action (#2315). A refusal because some are no
 *  longer on the sale carries their ids, so the dialog can name them. */
export async function removeSaleLinesAction(
  collectionId: string,
  saleId: string,
  lineIds: string[]
): Promise<
  | { status: "success"; removed: number }
  | { status: "error"; message: string; goneLineIds?: string[] }
> {
  const session = await getSession();
  try {
    const { removed, photoRuns } = await removeSaleLines(session.user.id, collectionId, saleId, lineIds);
    // An offer back on sale may have had its cleaned-up images queued again (#2317), as for one set.
    if (photoRuns > 0) kickOfferPhotoWorker();
    return { status: "success", removed };
  } catch (e) {
    if (e instanceof SaleLinesGoneError) {
      return { status: "error", message: e.message, goneLineIds: [...e.lineIds] };
    }
    return fail(e, "Failed to remove the sold units.");
  }
}

/** Set a sale's fulfillment status inline from the detail view (#191). Appends a timestamped
 * transition event server-side. No side effects on copies or offers. */
export async function setSaleStatusAction(
  collectionId: string,
  saleId: string,
  status: string
): Promise<SaleActionState> {
  const session = await getSession();
  if (!isSaleStatus(status)) {
    return { status: "error", message: "Unknown sale status." };
  }
  try {
    await setSaleStatus(session.user.id, collectionId, saleId, status as SaleStatus);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to update the sale status.");
  }
}

/**
 * *Confirm* the *to review* marker on a sale (#1948): the collector has looked at what the agent API
 * recorded. The collector's act alone — no agent API operation reaches this, and editing the sale
 * does not do it on the way. `confirmed` is false when there was no marker left to clear.
 */
export async function confirmSaleReviewAction(
  collectionId: string,
  saleId: string
): Promise<{ status: "success"; confirmed: boolean } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    const confirmed = await confirmSaleReview(session.user.id, collectionId, saleId);
    return { status: "success", confirmed };
  } catch (e) {
    return fail(e, "Failed to confirm the review.");
  }
}

/** Mark a single sold copy packed/unpacked (#192), independent of the sale's overall status. */
export async function setSaleLineItemPackedAction(
  collectionId: string,
  itemId: string,
  packed: boolean
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await setSaleLineItemPacked(session.user.id, collectionId, itemId, packed);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to update the packed status.");
  }
}

/** Mark a single sold copy missing, or found again (#3162): a reversible mark that changes nothing
 * else on the sale. */
export async function setSaleLineItemMissingAction(
  collectionId: string,
  itemId: string,
  missing: boolean
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await setSaleLineItemMissing(session.user.id, collectionId, itemId, missing);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to update the missing mark.");
  }
}

/** Mark one sold copy damaged, or fit to go after all (#3718): not in the parcel, and nothing else. */
export async function setSaleLineItemDamagedAction(
  collectionId: string,
  itemId: string,
  damaged: boolean
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await setSaleLineItemDamaged(session.user.id, collectionId, itemId, damaged);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to update the damaged mark.");
  }
}

// ── Packing mode (#3718) ──────────────────────────────────────────────────────────────────────

/** A walk as the browser sent it, or null for anything that is none. */
function walkOf(walk: PackingWalk | null | undefined): PackingWalk | null {
  return walk ? parsePackingWalk(formatPackingWalk(walk)) : null;
}

/** Start the next card of a sale: a packing supply, or — null — none of them. */
export async function startPackingCardAction(
  collectionId: string,
  saleId: string,
  input: { supplyId: string | null; name: string; walk?: PackingWalk }
): Promise<CreateSaleActionState> {
  const session = await getSession();
  try {
    const id = await startPackingCard(session.user.id, collectionId, saleId, {
      supplyId: input.supplyId || null,
      name: input.name,
      walk: walkOf(input.walk),
    });
    return { status: "success", id };
  } catch (e) {
    return fail(e, "Failed to start the card.");
  }
}

/** Rename a card, or change what it is. */
export async function updatePackingCardAction(
  collectionId: string,
  cardId: string,
  input: { name?: string; supplyId?: string | null }
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await updatePackingCard(session.user.id, collectionId, cardId, input);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to change the card.");
  }
}

/** Remove a card with nothing on it. */
export async function removePackingCardAction(collectionId: string, cardId: string): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await removePackingCard(session.user.id, collectionId, cardId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to remove the card.");
  }
}

/** Put a sold copy on a card: packed, there. */
export async function packOntoCardAction(
  collectionId: string,
  cardId: string,
  itemId: string
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await packOntoCard(session.user.id, collectionId, cardId, itemId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to pack the copy.");
  }
}

/** Keep the order a sale is packed in. */
export async function setPackingWalkAction(
  collectionId: string,
  saleId: string,
  walk: PackingWalk
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await setPackingWalk(session.user.id, collectionId, saleId, walk);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to keep the order.");
  }
}

/** Mark every copy on a sale as packed (#973) — the answer given when a sale is moved to `packed`
 * or past it with copies still unmarked. One write for the whole parcel, and it changes copy flags
 * only: the caller moves the status itself, in a separate call it can abandon. */
export async function markSaleCopiesPackedAction(
  collectionId: string,
  saleId: string
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await markSaleCopiesPacked(session.user.id, collectionId, saleId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to mark the copies as packed.");
  }
}

/** What becomes of the postage stamps on the letter (#3746) when its sale goes: back in stock, or used.
 *  A page of a version before does not send it, and then they go back. */
interface ReturnStampsOption {
  returnStamps?: boolean;
}

export async function deleteSaleAction(
  collectionId: string,
  saleId: string,
  options?: ReturnStampsOption
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    // An offer back on sale may have had its cleaned-up images queued again (#2317).
    const returnStamps = options?.returnStamps ?? true;
    if ((await deleteSale(session.user.id, collectionId, saleId, { returnStamps })) > 0) kickOfferPhotoWorker();
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to delete the sale.");
  }
}

/**
 * Cancel a sale the buyer never paid for (#2500): kept as *Cancelled* with the reason, its copies and
 * packing supplies released, and each offer it closed back to active or withdrawn as `offerOutcomes`
 * says. An outcome that is neither is dropped, and its offer goes back to active.
 */
export async function cancelSaleAction(
  collectionId: string,
  saleId: string,
  reason: string,
  offerOutcomes: Record<string, string>,
  options?: ReturnStampsOption
): Promise<SaleActionState> {
  const session = await getSession();
  const outcomes: Record<string, CancelOfferOutcome> = {};
  for (const [offerId, outcome] of Object.entries(offerOutcomes)) {
    if (isCancelOfferOutcome(outcome)) outcomes[offerId] = outcome;
  }
  try {
    const result = await cancelSale(session.user.id, collectionId, saleId, {
      reason,
      offerOutcomes: outcomes,
      returnStamps: options?.returnStamps ?? true,
    });
    // An offer back on sale may have had its cleaned-up images queued again (#2317).
    if (result.photoRuns > 0) kickOfferPhotoWorker();
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to cancel the sale.");
  }
}

/** How many of a buyer's sales were cancelled (#2500) — the warning a new sale to them shows. Zero
 *  when the buyer cannot be read, so a failed lookup never stops a sale being recorded. */
export async function countBuyerCancelledSalesAction(
  collectionId: string,
  buyerId: string
): Promise<number> {
  const session = await getSession();
  try {
    return await countBuyerCancelledSales(session.user.id, collectionId, buyerId);
  } catch {
    return 0;
  }
}

/** Remove one of a sale's own files and delete it (#2198). Adding them is the upload route's. */
export async function removeSaleAttachmentAction(
  collectionId: string,
  attachmentId: string
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await removeSaleAttachment(session.user.id, collectionId, attachmentId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to remove the file.");
  }
}

// ── Merge (#2041) ────────────────────────────────────────────────────────────────────────────────

/** This sale and the ones it can be merged with, for the merge dialog. */
export async function getSaleMergeCandidatesAction(
  collectionId: string,
  saleId: string
): Promise<
  | { status: "success"; sale: SaleMergeCandidate; candidates: SaleMergeCandidate[] }
  | { status: "error"; message: string }
> {
  const session = await getSession();
  try {
    const { sale, candidates } = await listSaleMergeCandidates(session.user.id, collectionId, saleId);
    return { status: "success", sale, candidates };
  } catch (e) {
    return fail(e, "Failed to load the sales to merge with.");
  }
}

/** The sold sets of one sale the merge dialog offers, for its expanded row (#2565). */
export async function getSaleMergeCandidateLinesAction(
  collectionId: string,
  saleId: string
): Promise<{ status: "success"; lines: SaleMergeCandidateLine[] } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    return { status: "success", lines: await listSaleMergeCandidateLines(session.user.id, collectionId, saleId) };
  } catch (e) {
    return fail(e, "Failed to load the sale's sold sets.");
  }
}

/** Merge `otherSaleId` into `remainingSaleId`; the remaining sale's id comes back, to go to. */
export async function mergeSalesAction(
  collectionId: string,
  remainingSaleId: string,
  otherSaleId: string,
  choices: SaleMergeChoices
): Promise<CreateSaleActionState> {
  const session = await getSession();
  if (![choices.buyer, choices.commission, choices.postage].every(isSaleMergePick)) {
    return { status: "error", message: "Choose which amount the merged sale takes." };
  }
  try {
    const id = await mergeSales(session.user.id, collectionId, { remainingSaleId, otherSaleId, choices });
    return { status: "success", id };
  } catch (e) {
    return fail(e, "Failed to merge the sales.");
  }
}

// ── Moving sold sets to another sale (#2204) ─────────────────────────────────────────────────────

/** The buyer's other open sales this sale's sets can move to, for the dialog. */
export async function getSaleMoveTargetsAction(
  collectionId: string,
  saleId: string
): Promise<{ status: "success"; candidates: SaleMoveCandidate[] } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    return { status: "success", candidates: await listSaleMoveTargets(session.user.id, collectionId, saleId) };
  } catch (e) {
    return fail(e, "Failed to load the sales to move to.");
  }
}

/** Move the ticked sets of `saleId` to `targetSaleId`, or to a new sale when it is null. The sale
 *  they went to comes back, for the toast's link. */
export async function moveSaleLinesAction(
  collectionId: string,
  saleId: string,
  lineIds: string[],
  targetSaleId: string | null
): Promise<
  | { status: "success"; targetSaleId: string; targetSaleNo: number; created: boolean; moved: number }
  | { status: "error"; message: string }
> {
  const session = await getSession();
  try {
    const result = await moveSaleLines(session.user.id, collectionId, {
      sourceSaleId: saleId,
      lineIds,
      target: targetSaleId ? { saleId: targetSaleId } : { newSale: true },
    });
    return {
      status: "success",
      targetSaleId: result.targetSaleId,
      targetSaleNo: result.targetSaleNo,
      created: result.created,
      moved: result.offerNos.length,
    };
  } catch (e) {
    return fail(e, "Failed to move the sets.");
  }
}

// ── The buyer's link (#699) ──────────────────────────────────────────────────────────────────────
//
// Which of an offer's interchangeable sets left is the seller's own fulfilment choice (#697) — but
// on a listing of three identical copies the seller is not the best person to make it. The buyer
// bought a stamp from a picture, and the three are the same thing only as far as the listing was
// concerned. Asking them costs a link.

export type SaleShareLinkActionState =
  | { status: "success"; token: string }
  | { status: "error"; message: string };

/** Generate the sale's buyer link, replacing any it had. Regeneration is the same act, because a
 *  sale has one link and asking for a new one is asking for the old one to stop working. */
export async function createSaleShareLinkAction(
  collectionId: string,
  saleId: string,
  rawExpiresAt: string,
  language: string | null
): Promise<SaleShareLinkActionState> {
  const session = await getSession();
  // The instant the seller picked, in their own zone, or a bare day read as its end (#2893).
  const expiry = parseSaleShareExpiry(rawExpiresAt);
  if (!expiry.ok) return { status: "error", message: expiry.message };
  try {
    const { token } = await createSaleShareToken(session.user.id, collectionId, saleId, {
      expiresAt: expiry.value,
      language,
    });
    countUse(collectionId, used("link_created", { kind: "sale" }));
    return { status: "success", token };
  } catch (e) {
    return fail(e, "Failed to create the link. Please try again.");
  }
}

/** Change when the link runs out without changing the address — extending a link the buyer is
 *  halfway through answering must not break it. */
export async function setSaleShareOptionsAction(
  collectionId: string,
  saleId: string,
  rawExpiresAt: string,
  language: string | null
): Promise<SaleActionState> {
  const session = await getSession();
  const expiry = parseSaleShareExpiry(rawExpiresAt);
  if (!expiry.ok) return { status: "error", message: expiry.message };
  try {
    await setSaleShareOptions(session.user.id, collectionId, saleId, {
      expiresAt: expiry.value,
      language,
    });
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to update the link. Please try again.");
  }
}

/** Lock or unlock the buyer's choice (#2802). The link keeps working either way: locked, the buyer
 *  still sees what they picked and cannot change it. */
export async function setSaleShareChoiceLockedAction(
  collectionId: string,
  saleId: string,
  locked: boolean
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await setSaleShareChoiceLocked(session.user.id, collectionId, saleId, locked);
    return { status: "success" };
  } catch (e) {
    return fail(e, locked ? "Failed to lock the choice. Please try again." : "Failed to unlock the choice. Please try again.");
  }
}

export async function revokeSaleShareLinkAction(
  collectionId: string,
  saleId: string
): Promise<SaleActionState> {
  const session = await getSession();
  try {
    await revokeSaleShareToken(session.user.id, collectionId, saleId);
    return { status: "success" };
  } catch (e) {
    return fail(e, "Failed to withdraw the link. Please try again.");
  }
}
