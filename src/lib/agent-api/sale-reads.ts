// What the sale operations answer with, and the projections that build it (#1949).
//
// **Pure, and structurally typed on purpose**, the shape every `*-reads.ts` beside it has and for
// their reason (`agent-api.md`, *The module layout is the Prisma-free split*). No Prisma, no
// `server-only`, so `pnpm test:unit` holds every decision below.
//
// Three of them are worth a test:
//
//  - **A buyer is two fields and a link, never more.** The contact behind a buyer also carries an
//    email, a phone and notes — a private person's details, out of these projections' reach as a
//    seller's are (#1390); `get_contact` is the one read that carries them (#2610). The Facebook
//    profile link is the one exception, because it is how a buyer there is recognised (#1777) and
//    the agent read it off Facebook in the first place. The projections name their fields; **do not
//    replace a mapper here with a spread**.
//  - **Money is the sale screen's.** `gross` is the lines in the sale's own currency and `net` what
//    the sale brought in, in the collection's base currency, exactly as the list and the screen state
//    them; nothing here recomputes either.
//  - **The *to review* marker travels with the sale** (#1948), on the list and on the record, so an
//    agent reading back what it recorded sees that it is still waiting for the collector.

import { parseItemNoSearch } from "../item-number";
import { SALE_RECORD_STATUSES, isSaleStatus } from "../sale-status";
import { canChooseSaleSet, isSaleChoiceOpen, isSaleShareExpired, SALE_SHARE_UNREADABLE_MESSAGE } from "../sale-share-rules";
import type { ShareAddress } from "../share-address";
import { invalidRequest } from "./errors";
import { agentFranking, type AgentFranking } from "./franking-reads";

/** The fulfilment statuses, in lifecycle order, then `cancelled` (#2500) — `list_sales`'s closed
 *  vocabulary. */
export const AGENT_SALE_STATUSES: readonly string[] = SALE_RECORD_STATUSES;

/** What a cancelled sale had sold (#2500), one set as the sale's screen named it when it was cancelled. */
export interface AgentCancelledLine {
  readonly offerId: string | null;
  readonly offerNo: number | null;
  readonly set: string;
  readonly numbers: string | null;
  readonly price: string;
  /** What the cancel did to the offer: `active`, `withdrawn`, or null where it did nothing to one. */
  readonly offer: string | null;
}

/** How a sale was cancelled (#2500): when, why, and what it had sold. */
export interface AgentSaleCancellation {
  readonly at: string;
  readonly reason: string | null;
  readonly lines: readonly AgentCancelledLine[];
}

/** The *to review* marker as the agent reads it, or null when nothing waits. */
export interface AgentSaleReview {
  readonly at: string;
  /** The API recorded the sale itself, rather than only adding to one. */
  readonly created: boolean;
  readonly actions: readonly string[];
}

/** One sale as `list_sales` states it. */
export interface AgentSaleRow {
  readonly id: string;
  readonly saleNo: number;
  readonly platform: string;
  readonly buyer: string | null;
  readonly status: string;
  readonly soldAt: string;
  readonly currency: string;
  readonly sets: number;
  readonly copies: number;
  readonly gross: string;
  readonly net: string;
  readonly baseCurrency: string;
  readonly externalRef: string | null;
  readonly transactionUrl: string | null;
  /** The collector's own note (#2379), or null. */
  readonly note: string | null;
  readonly toReview: AgentSaleReview | null;
  readonly path: string;
}

/** One sold set on a sale. */
export interface AgentSaleLine {
  readonly id: string;
  readonly offerId: string | null;
  readonly offerNo: number | null;
  /** The marketplace the offer is listed on, where it is not the sale's own (#2343) — a set from
   *  another platform's listing — else null. */
  readonly fromPlatform: string | null;
  /** The offer set that sold — null on a set of copies on no offer (#2021). */
  readonly setId: string | null;
  readonly set: string;
  readonly price: string;
  readonly copies: readonly string[];
  /** The line names one of the offer's interchangeable sets, but nobody has chosen which (#697). */
  readonly setChoicePending: boolean;
  /** The sale's free extras (#2408, #2532): copies given away at price 0, all on this one line. */
  readonly freeExtra: boolean;
  /** When the **buyer** chose this set through the copy-choice link (#699), or null — a line the
   *  seller settled, or one still pending (#2982). */
  readonly chosenByBuyerAt: string | null;
}

/** One sale as `get_sale` states it. */
export interface AgentSale {
  readonly id: string;
  readonly saleNo: number;
  readonly platform: string;
  readonly buyer: { readonly id: string; readonly name: string } | null;
  readonly status: string;
  readonly soldAt: string;
  readonly currency: string;
  readonly baseCurrency: string;
  readonly externalRef: string | null;
  readonly transactionUrl: string | null;
  /** The collector's own note (#2379), or null — private, written by `set_sale_note`. */
  readonly note: string | null;
  readonly lines: readonly AgentSaleLine[];
  readonly gross: string;
  readonly buyerHandling: string | null;
  readonly buyerPaidTotal: string | null;
  /** The currency `buyerPaidTotal` was paid in (#2888) — the sale's own unless the buyer paid in
   *  another; null when no total is recorded. */
  readonly buyerPaidCurrency: string | null;
  readonly commission: string | null;
  readonly shippingCost: string | null;
  readonly shippingCurrency: string | null;
  /** The postage stamps stuck on its letter (#3746), or null where none are recorded. */
  readonly stampsStuckOn: AgentFranking | null;
  readonly net: string;
  /** How the sale was cancelled (#2500), or null on a sale that is not. A cancelled sale has no
   *  `lines` — they were released — and its `net` is zero: it counts nowhere. */
  readonly cancelled: AgentSaleCancellation | null;
  readonly toReview: AgentSaleReview | null;
  readonly path: string;
  /** What the sale is waiting on (#2982): the buyer's copy-choice link, packing, shipping, rating.
   *  Read only — nothing on this surface changes any of it. */
  readonly followUp?: AgentSaleFollowUp;
}

/**
 * The buyer's copy-choice link as the agent reads it (#2982) — **its state, never its address**. The
 * address is the buyer's credential and handing it to an agent would be handing it the means to reach
 * the buyer, which this surface never does (#1949, #2303). The one place that gives it is
 * {@link buyerChoiceLink}, asked for by itself (#3678).
 */
export interface AgentSaleBuyerLink {
  /** `open` — the buyer can still choose; `locked` — the seller locked the choice (#2802);
   *  `confirmed` — the buyer marked it final (#2910), which also locks it; `expired` — its time ran
   *  out (#2886), which locks it too. */
  readonly state: "open" | "locked" | "confirmed" | "expired";
  /** Whether the buyer can still pick on it — the state, and the sale not yet packed or sent: the
   *  buyer page's own rule (`isSaleChoiceOpen`). */
  readonly choiceOpen: boolean;
  readonly createdAt: string;
  readonly expiresAt: string | null;
  /** When the buyer last opened it — the only sign the question reached them — or null. */
  readonly lastOpenedAt: string | null;
  readonly language: string | null;
  readonly lockedAt: string | null;
  readonly confirmedByBuyerAt: string | null;
}

export interface AgentSaleFollowUp {
  /** Null when the sale has no copy-choice link. */
  readonly buyerLink: AgentSaleBuyerLink | null;
  /** Lines naming one of an offer's interchangeable sets nobody has chosen yet (#697). */
  readonly setChoicesPending: number;
  /** `allCopiesPacked` is true when the sale has copies and every one is ticked packed (#192); the
   *  status moving to `packed` is the collector's, and this never moves it. */
  readonly packing: { readonly allCopiesPacked: boolean; readonly unpackedCopies: number };
  readonly shipping: {
    /** The shipping option the buyer chose, as it was called at sale time. */
    readonly option: string | null;
    /** The carrier service the parcel goes by — the sale's own, else the option's (#1923). */
    readonly service: string | null;
    readonly carrier: string | null;
    readonly trackingCode: string | null;
    readonly trackingUrl: string | null;
  };
  /** The rating the collector gave the buyer on the marketplace (#2788), or null. */
  readonly buyerRating: { readonly rating: string; readonly at: string | null } | null;
  /** Whether the buyer is still to be rated on the marketplace (#3240): the sale screen's own
   *  *Rate the buyer* — a Colnect sale with its transaction page, paid, and not rated yet. */
  readonly ratingDue: boolean;
}

/** What {@link saleFollowUp} reads off the sale's detail. The link's address is deliberately not in
 *  this shape, so it cannot be projected by mistake. */
export interface SaleFollowUpInput {
  /** A sale status, or `cancelled` — which closes the choice like any status past it. */
  status: string;
  share: {
    createdAt: string;
    expiresAt: string | null;
    lastUsedAt: string | null;
    language: string | null;
    choiceLockedAt: string | null;
    choiceConfirmedAt: string | null;
  } | null;
  lines: readonly { setChoicePending: boolean }[];
  allItemsPacked: boolean;
  unpackedItemCount: number;
  shippingOptionName: string | null;
  sentAs: { serviceName: string; carrierName: string } | null;
  carrierName: string | null;
  trackingCode: string | null;
  trackingUrl: string | null;
  buyerRating: string | null;
  buyerRatedAt: Date | null;
  /** The rating the sale screen proposes (`saleBuyerRatingDraft`), or null when none is due. Only
   *  whether there is one is read. */
  buyerRatingDraft?: object | null;
}

/** The link's state. Confirmed outranks locked (confirming locks), and either outranks expired. */
export function buyerLinkState(
  share: NonNullable<SaleFollowUpInput["share"]>,
  now: Date
): AgentSaleBuyerLink["state"] {
  if (share.choiceConfirmedAt) return "confirmed";
  if (share.choiceLockedAt) return "locked";
  if (isSaleShareExpired(share.expiresAt ? new Date(share.expiresAt) : null, now)) return "expired";
  return "open";
}

/** The buyer's copy-choice link as `get_buyer_choice_link` gives it (#3678): the address itself. */
export interface AgentBuyerChoiceLink {
  readonly saleId: string;
  readonly saleNo: number;
  readonly url: string;
  /** When it stops taking a choice, or null for no expiry. */
  readonly expiresAt: string | null;
  /** The language the page opens in, or null, which opens in English. */
  readonly language: string | null;
}

/** Why a sale's status alone takes no more choices, and what the collector can do in the app. */
function saleClosedToChoice(status: string): string {
  if (status === "packed") {
    return "The sale is already packed, so the buyer can no longer choose copies. If they still should, the collector sets the sale back to *Paid* in Stamporama first.";
  }
  if (isSaleStatus(status)) {
    return "The sale has already been sent, so the buyer can no longer choose copies, and there is nothing left to ask them.";
  }
  return "The sale is cancelled, so there are no copies left to choose.";
}

/** Why a link takes no more choices, and what the collector can do in the app. */
const CLOSED_LINK: Record<Exclude<AgentSaleBuyerLink["state"], "open">, string> = {
  confirmed:
    "The buyer has confirmed their choice, so the link takes no more picks. To let them choose again, the collector presses *Open* in the sale's *Ask the buyer* dialog in Stamporama.",
  locked:
    "The collector has locked the choice, so the link takes no more picks. To let the buyer choose again, the collector presses *Open* in the sale's *Ask the buyer* dialog in Stamporama.",
  expired:
    "The link has expired, so it takes no more picks. To let the buyer choose, the collector sets a later expiry in the sale's *Ask the buyer* dialog in Stamporama; the address stays the same.",
};

/**
 * The address of a sale's copy-choice link, for the collector who asked for it (#3678; the owner,
 * 2026-12-26) — **only while the buyer can still choose on it**: the state is `open` and the sale's
 * status leaves the question open (`isSaleChoiceOpen`). Everything else is refused with its own reason
 * and the step the collector takes in the app, and no refusal carries the address.
 *
 * `origin` is what a link to a client starts with; without one the answer is the bare path, as every
 * link of an installation that does not know its own address is.
 */
export function buyerChoiceLink(
  sale: { id: string; saleNo: number; status: string },
  share: (NonNullable<SaleFollowUpInput["share"]> & { address: ShareAddress }) | null,
  origin: string | null,
  now: Date
): AgentBuyerChoiceLink {
  const refuse = (reason: string) => invalidRequest(`${reason} No address was given.`);
  if (!isSaleStatus(sale.status) || !canChooseSaleSet(sale.status)) throw refuse(saleClosedToChoice(sale.status));
  if (!share) {
    throw refuse(
      "This sale has no copy-choice link. The collector makes one in the sale's *Ask the buyer* dialog in Stamporama."
    );
  }
  const state = buyerLinkState(share, now);
  if (state !== "open") throw refuse(CLOSED_LINK[state]);
  if (!share.address.readable) throw refuse(SALE_SHARE_UNREADABLE_MESSAGE[share.address.reason]);
  return {
    saleId: sale.id,
    saleNo: sale.saleNo,
    url: `${origin ?? ""}/s/${share.address.token}`,
    expiresAt: share.expiresAt,
    language: share.language,
  };
}

/** A sale's follow-up state (#2982). Fields named, so nothing else on the detail rides along. */
export function saleFollowUp(detail: SaleFollowUpInput, now: Date): AgentSaleFollowUp {
  const share = detail.share;
  const state = share ? buyerLinkState(share, now) : null;
  return {
    buyerLink:
      share && state
        ? {
            state,
            choiceOpen:
              isSaleStatus(detail.status) &&
              isSaleChoiceOpen(detail.status, state === "locked" || state === "confirmed", state === "expired"),
            createdAt: share.createdAt,
            expiresAt: share.expiresAt,
            lastOpenedAt: share.lastUsedAt,
            language: share.language,
            lockedAt: share.choiceLockedAt,
            confirmedByBuyerAt: share.choiceConfirmedAt,
          }
        : null,
    setChoicesPending: detail.lines.filter((line) => line.setChoicePending).length,
    packing: { allCopiesPacked: detail.allItemsPacked, unpackedCopies: detail.unpackedItemCount },
    shipping: {
      option: detail.shippingOptionName,
      service: detail.sentAs?.serviceName ?? null,
      carrier: detail.carrierName,
      trackingCode: detail.trackingCode,
      trackingUrl: detail.trackingUrl,
    },
    buyerRating: detail.buyerRating
      ? { rating: detail.buyerRating, at: detail.buyerRatedAt ? detail.buyerRatedAt.toISOString() : null }
      : null,
    ratingDue: detail.buyerRatingDraft != null,
  };
}

/** A buyer as `find_or_create_buyer` answers. */
export interface AgentBuyer {
  readonly id: string;
  readonly name: string;
  /** The profile the buyer was asked for by, when it is theirs; else their first; null with none. */
  readonly facebookProfile: string | null;
  /** Every Facebook profile the contact has (#2042) — a buyer may bid from more than one account. */
  readonly facebookProfiles: readonly string[];
  /** How the buyer was settled on: found by their profile link, found by name, or created. */
  readonly found: "profile" | "name" | "created";
}

/** An ISO day, as every date on this surface is written. */
export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function review(
  mark: { at: string; created: boolean; actions: readonly string[] } | null
): AgentSaleReview | null {
  return mark ? { at: mark.at, created: mark.created, actions: [...mark.actions] } : null;
}

/** The list row. Fields named, so a column added to the screen's row cannot ride along. */
export function saleRow(
  row: {
    id: string;
    saleNo: number;
    platformName: string;
    buyerName: string | null;
    status: string;
    soldAt: Date;
    currency: string;
    lineCount: number;
    itemCount: number;
    grossProceeds: string;
    netProceeds: string;
    baseCurrency: string;
    externalRef: string | null;
    transactionUrl: string | null;
    note: string | null;
    apiReview: { at: string; created: boolean; actions: readonly string[] } | null;
  },
  path: string
): AgentSaleRow {
  return {
    id: row.id,
    saleNo: row.saleNo,
    platform: row.platformName,
    buyer: row.buyerName,
    status: row.status,
    soldAt: isoDay(row.soldAt),
    currency: row.currency,
    sets: row.lineCount,
    copies: row.itemCount,
    gross: row.grossProceeds,
    net: row.netProceeds,
    baseCurrency: row.baseCurrency,
    externalRef: row.externalRef,
    transactionUrl: row.transactionUrl,
    note: row.note,
    toReview: review(row.apiReview),
    path,
  };
}

/** The record. `offerNos` maps a line's offer to the number the collector calls it by. */
export function saleRecord(
  detail: {
    id: string;
    saleNo: number;
    platformName: string;
    buyerId: string | null;
    buyerName: string | null;
    status: string;
    soldAt: Date;
    currency: string;
    baseCurrency: string;
    externalRef: string | null;
    transactionUrl: string | null;
    note: string | null;
    lines: readonly {
      id: string;
      offerId: string | null;
      offerSetId: string | null;
      fromPlatformName: string | null;
      setLabel: string;
      price: string;
      itemLabels: readonly string[];
      setChoicePending: boolean;
      freeExtra: boolean;
      setChosenByBuyerAt?: string | null;
    }[];
    grossProceeds: string;
    buyerHandling: string | null;
    buyerPaidTotal: string | null;
    buyerPaidCurrency?: string | null;
    commission: string | null;
    shippingCost: string | null;
    shippingCurrency: string | null;
    franking?: Parameters<typeof agentFranking>[0];
    netProceeds: string;
    cancelReason: string | null;
    cancelledAt: Date | null;
    cancelledLines: readonly {
      offerId: string | null;
      offerNo: number | null;
      title: string;
      numbers: string | null;
      price: string;
      offerOutcome: string | null;
    }[];
    apiReview: { at: string; created: boolean; actions: readonly string[] } | null;
  },
  offerNos: ReadonlyMap<string, number>,
  path: string
): AgentSale {
  return {
    id: detail.id,
    saleNo: detail.saleNo,
    platform: detail.platformName,
    buyer:
      detail.buyerId !== null && detail.buyerName !== null
        ? { id: detail.buyerId, name: detail.buyerName }
        : null,
    status: detail.status,
    soldAt: isoDay(detail.soldAt),
    currency: detail.currency,
    baseCurrency: detail.baseCurrency,
    externalRef: detail.externalRef,
    transactionUrl: detail.transactionUrl,
    note: detail.note,
    lines: detail.lines.map((line) => ({
      id: line.id,
      offerId: line.offerId,
      offerNo: line.offerId !== null ? (offerNos.get(line.offerId) ?? null) : null,
      fromPlatform: line.fromPlatformName,
      setId: line.offerSetId,
      set: line.setLabel,
      price: line.price,
      copies: [...line.itemLabels],
      setChoicePending: line.setChoicePending,
      freeExtra: line.freeExtra,
      chosenByBuyerAt: line.setChosenByBuyerAt ?? null,
    })),
    gross: detail.grossProceeds,
    buyerHandling: detail.buyerHandling,
    buyerPaidTotal: detail.buyerPaidTotal,
    buyerPaidCurrency: detail.buyerPaidTotal == null ? null : (detail.buyerPaidCurrency ?? detail.currency),
    commission: detail.commission,
    shippingCost: detail.shippingCost,
    shippingCurrency: detail.shippingCurrency,
    stampsStuckOn: agentFranking(detail.franking ?? null, detail.baseCurrency),
    net: detail.netProceeds,
    cancelled: detail.cancelledAt
      ? {
          at: detail.cancelledAt.toISOString(),
          reason: detail.cancelReason,
          lines: detail.cancelledLines.map((line) => ({
            offerId: line.offerId,
            offerNo: line.offerNo,
            set: line.title,
            numbers: line.numbers,
            price: line.price,
            offer: line.offerOutcome,
          })),
        }
      : null,
    toReview: review(detail.apiReview),
    path,
  };
}

/** The buyer. Who they are, their profiles and how they were found — nothing personal. `asked` is
 *  the profile link the request named, normalised: it is the one `facebookProfile` shows when the
 *  contact has it, since several are possible since #2042 and that one is what the agent knows. */
export function buyer(
  contact: { id: string; name: string; facebookProfileUrls: readonly string[] },
  found: AgentBuyer["found"],
  asked: string | null = null
): AgentBuyer {
  const profiles = contact.facebookProfileUrls;
  return {
    id: contact.id,
    name: contact.name,
    facebookProfile: asked && profiles.includes(asked) ? asked : (profiles[0] ?? null),
    facebookProfiles: [...profiles],
    found,
  };
}

/**
 * A price for one sold set: digits, at most two decimals, never negative — the sale screen's own
 * precision, so a third decimal is refused rather than rounded behind the agent's back.
 */
export function parseSalePrice(value: string, parameter: string): string {
  const text = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    throw invalidRequest(
      `"${text}" is not a price for "${parameter}". Send what one set sold for, with at most two decimal places and a period as the separator — "15.00" — in the offer's own currency.`
    );
  }
  return Number(text).toFixed(2);
}

/** Copies as `sell_copies` names them (#2531): by id, or by copy number — `#123`, or the bare `123`. */
export interface AgentCopyRefs {
  readonly ids: readonly string[];
  readonly numbers: readonly number[];
}

/**
 * Split the copies a call names into ids and copy numbers, each once. A copy number is all digits,
 * with or without the `#` the app writes it with (`parseItemNoSearch`); an id never is, so the two
 * cannot be mistaken for each other. A blank entry is refused rather than skipped, so a list built
 * wrongly is not half-sold.
 */
export function parseCopyRefs(values: readonly string[], parameter: string): AgentCopyRefs {
  const ids = new Set<string>();
  const numbers = new Set<number>();
  for (const raw of values) {
    const value = raw.trim();
    if (value === "") {
      throw invalidRequest(`"${parameter}" holds an empty entry. Name each copy by its id or its copy number, such as #123.`);
    }
    const no = parseItemNoSearch(value);
    if (no !== null) numbers.add(no);
    else if (value.startsWith("#")) {
      throw invalidRequest(`"${value}" in "${parameter}" is not a copy number. A copy number is written #123.`);
    } else ids.add(value);
  }
  return { ids: [...ids], numbers: [...numbers] };
}
