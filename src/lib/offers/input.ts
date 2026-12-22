import "server-only";
import { collectionDb } from "../db-handles";
import {
  type OfferState,
  hasPrice,
  type OfferListingType,
  isAuctionListing,
  normalizeListingType,
  pricingReadyFor,
} from "../offer-rules";
import type { FacebookOfferResolution } from "../facebook-auctions";
import { catalogueMarket } from "../platform-module-registry";
import { OfferActionBlockedError } from "./errors";

// An offer's header as it is typed: the input every create and edit takes, and the rules that settle
// it — which prices a listing type keeps and when an auction is dated (#449), which price a move to
// Ready or Active still lacks (#336), how a Facebook offer is priced by its group (#1544), and the
// Colnect sale id behind a pasted link (#696). Split out of `offers.ts` (#3303).

/**
 * The Colnect sale code a listing URL states (#696), checked against the collection before it is
 * stored.
 *
 * Derived rather than kept by hand, and derived **wherever the URL is written**, so the two can
 * never come to disagree: the URL is the address a person clicks and the code is the id the app
 * joins on, and a code left behind by a corrected URL would send #462's update to somebody else's
 * listing — the one step in the app that writes to a live marketplace. A URL naming no sale code
 * therefore clears the column rather than leaving the old one standing.
 *
 * A code another offer in this collection already holds is **refused by name**. The unique index is
 * the real guard, but a raw constraint violation says nothing a collector can act on, and the thing
 * that has actually happened — two offers claiming one live listing — is worth naming: one of them
 * has the wrong address recorded on it.
 */
export async function resolveColnectSaleId(
  collectionId: string,
  /** The offer the code is about to be written to, excluded from the collision check — null while
   *  it is still being created, which excludes nothing. */
  offerId: string | null,
  url: string | null
): Promise<string | null> {
  const code = (await catalogueMarket()).saleCode(url);
  if (!code) return null;
  const claimed = await collectionDb(collectionId).offer.findFirst({
    where: {
      collectionId,
      colnectSaleId: code,
      ...(offerId ? { id: { not: offerId } } : {}),
    },
    select: { offerNo: true },
  });
  if (claimed) {
    throw new OfferActionBlockedError(
      "duplicate-listing",
      `Offer #${claimed.offerNo} is already recorded as this Colnect listing — one live listing belongs to one offer.`
    );
  }
  return code;
}

export interface OfferInput {
  platformId: string;
  url: string | null;
  /** How the listing is sold (#449). A property of this listing, not of the platform — a marketplace
   * running both formats carries offers of either kind. Optional, defaulting to `fixed`: a caller
   * that says nothing is describing a quick buy, which is the only thing an offer could be before. */
  listingType?: OfferListingType;
  /** The listing's current figure — the asking price of a quick buy, the standing bid of an auction
   * (#449). Same column, same meaning to everything downstream: the live number. */
  price: string;
  /** First-offer fallback currency (#196): used only to set the platform's currency when it has
   * none yet. Ignored once the platform has a currency — the offer is locked to the platform's. */
  currency: string;
  /** What an auction opened at (#449), or null/absent — on a quick buy, and on an auction whose
   * opening figure was not noted. Storing it on a `fixed` listing would be a figure describing a
   * format this listing is not in, so the domain drops it there rather than keeping a contradiction. */
  startingPrice?: string | null;
  /** When an auction closes (#490), or null. Dropped on a quick buy for the same reason
   * `startingPrice` is: a fixed-price listing does not end of its own accord, and a date saying it
   * does would describe a format this listing is not in. On a connected platform the sync (#481)
   * keeps this current on its own — including through a marketplace's automatic relist. */
  endsAt?: Date | null;
  /** The date the listing went live (#257), or null when not recorded. Edited on the header form
   *  only: a new offer is not up, so it has none until **Publish** stamps it (#2322) —
   *  {@link NewOfferInput} states none. */
  listingDate: Date | null;
  /** The Facebook group the auction is in (#1544; ADR-0061) — required on the Facebook platform and
   * ignored on every other. */
  facebookGroupId?: string | null;
  /** A Facebook auction's bid increment (#1544), or null/absent for the group's default on create. */
  bidIncrement?: string | null;
  /** The title the collector gave the offer on the *New offer* form (#1794), create only. Absent is
   *  *not stated*: the platform's template titles it and keeps following the composition. Stated, it
   *  is the offer's title exactly as one written on the offer's own screen (#380): wording is
   *  `nameEdited`, and blank is no title, back on the template — saved empty, never filled in by the
   *  creation itself. Ignored by {@link updateOffer}, whose form has no title. */
  name?: string | null;
}

/**
 * What a new offer is made from (#2322): an {@link OfferInput} with no listing date — `null` is the
 * only one it may state — and, like the offer input itself, no status. Every offer the app makes starts `preparing` and goes through its
 * ordinary life from there: **Mark ready**, where its photos are made and its checks are asked, then
 * **Publish** / **Activate**, which stamps the listing date. A listing already up elsewhere is recorded
 * the same way. Settled with the collector on 2026-11-01, after a remembered *Active* had made every
 * later offer skip **Mark ready** unnoticed.
 */
export type NewOfferInput = Omit<OfferInput, "listingDate"> & { listingDate?: null };

/**
 * Everything a header form says about how an offer is priced (#449), resolved in one place so the
 * create, duplicate and edit paths cannot disagree about any of it.
 *
 * Three decisions live here:
 *
 * - **The format.** Taken from the form, falling back to the platform's own default (#449, the
 *   `defaultStartingPrice` rule of #362: read at creation and then owned by the offer) and then to
 *   `fixed`. An edit passes no platform defaults — switching platforms must not re-describe a
 *   listing that already exists.
 * - **The opening figure**, on an auction: the form's, else the platform's default starting price.
 *   That default exists only on an auction platform, which is why there is no fallback of any kind
 *   for a quick buy — its price follows from the goods, and the two suggestions that describe the
 *   goods already answer it.
 * - **No live price is invented.** An auction's `price` is an *observation* of the bidding, so a
 *   listing nobody has bid on carries none — the opening figure is never copied into it. That is
 *   what {@link pricingReadyFor} exists for: going live asks an auction for its *starting* price,
 *   not for a bid nobody has placed.
 * - **The auction-only pair.** A `fixed` listing clears both — the opening figure describes a format
 *   this listing is not in, and a quick buy's price is the seller's own, so nothing moves it behind
 *   their back and there is nothing to have last checked. An auction dates its price, the figure on
 *   the form having just been read off the listing; an undated bid is what the auction lot's
 *   `checkedAt` (#351) exists to prevent.
 */
export function resolveOfferPricing(
  input: Pick<OfferInput, "listingType" | "startingPrice">,
  price: string,
  platformDefaults?: { defaultListingType: string | null; defaultStartingPrice: string | null }
): {
  listingType: OfferListingType;
  price: string;
  startingPrice: string | null;
  priceCheckedAt: Date | null;
} {
  const listingType = normalizeListingType(
    input.listingType ?? platformDefaults?.defaultListingType
  );
  if (!isAuctionListing(listingType)) {
    return { listingType, price, startingPrice: null, priceCheckedAt: null };
  }
  const submitted = input.startingPrice ?? null;
  const startingPrice =
    submitted && hasPrice(submitted) ? submitted : (platformDefaults?.defaultStartingPrice ?? submitted);
  return {
    listingType,
    price,
    startingPrice,
    priceCheckedAt: hasPrice(price) ? new Date() : null,
  };
}

/** The figure a live-bound offer is missing (#336, #449), or null when its pricing is complete: the
 * asking price on a quick buy, the **starting** price on an auction — whose current price is an
 * observation of the bidding and so is never required. Returned rather than thrown, because each
 * call site says it in its own words and the collector must be sent to the field that fixes it. */
export function missingPriceField(
  listingType: OfferListingType,
  to: OfferState,
  price: string,
  startingPrice: string | null
): "asking price" | "starting price" | null {
  if (pricingReadyFor(listingType, to, price, startingPrice)) return null;
  return isAuctionListing(listingType) ? "starting price" : "asking price";
}

/** The Facebook half of an offer (#1544), or the refusal it resolved to. */
export function facebookOrRefuse(
  resolution: FacebookOfferResolution
): Extract<FacebookOfferResolution, { ok: true }> {
  if (!resolution.ok) throw new OfferActionBlockedError("facebook-group", resolution.message);
  return resolution;
}

/** How a Facebook offer is priced (#1544; ADR-0061 §6): sold as its group says where the form says
 *  nothing — an auction or, since #1671, a quick buy — and an auction opening at the group's amount
 *  where the form states none: the platform's own `defaultListingType` and `defaultStartingPrice`
 *  rule (#362, #449), with the group's settings in their place. Anything else is the platform's
 *  ordinary resolution. */
export function facebookPricingDefaults(
  platform: { defaultListingType: string | null; defaultStartingPrice: string | null },
  facebook: Extract<FacebookOfferResolution, { ok: true }>
): { defaultListingType: string | null; defaultStartingPrice: string | null } {
  if (!facebook.facebookGroupId) return platform;
  return { defaultListingType: facebook.listingType, defaultStartingPrice: facebook.defaultStartingPrice };
}

/** A Facebook offer's bid increment as it is stored: an auction's, and none on a quick buy (#1671),
 *  which has no bidding for it to step. */
export function facebookIncrementFor(
  listingType: OfferListingType,
  facebook: Extract<FacebookOfferResolution, { ok: true }>
): string | null {
  return isAuctionListing(listingType) ? facebook.bidIncrement : null;
}
