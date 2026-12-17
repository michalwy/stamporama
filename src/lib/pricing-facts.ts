// What a pricing strategy is evaluated on (#2951): an offer's figures and its Colnect market state,
// read off **what a Listing row already holds** — the price strip's figures, the stored Colnect read,
// the ready gate's reasons. Nothing is read for it and Colnect is asked nothing: a strategy prices
// from what the collector can see on the row, which is also what makes its answer checkable against
// the row. Pure, so `test:unit` holds it and the editor's live test runs it in the browser.

import {
  colnectMarketHeadline,
  lowestKept,
  lowestMayBeSet,
  colnectMarketHeadlineTotal,
  isNoOffersHeadline,
  isPartialHeadlineTotal,
  type MarketHeadlineItem,
  type OfferColnectMarket,
} from "./colnect-market-rules";
import { restsOnFallback, type EstimateSource } from "./offer-price-table";
import { hasPrice, isAuctionListing, type OfferListingType, type OfferState } from "./offer-rules";
import type { PrepareOffer } from "./offers/prepare";
import type { ColnectPricingState, ColnectStampSpread, PricingFacts } from "./pricing-strategy";

/** The part of a Listing row (`PrepareOffer`) the facts are read from. */
export interface PricingFactsSource {
  listingType: OfferListingType;
  price: string;
  startingPrice: string | null;
  platformMinimumPrice: string | null;
  catalogPrice: string | null;
  suggestedPrice: string | null;
  /** No Estimated because only some stamps have one (#3047). Absent reads as none. */
  estimatePartial?: { estimatedCopies: number; copies: number } | null;
  /** Copies with no catalogue price (#3052); while any, no strategy prices the offer. Absent reads as none. */
  noCataloguePriceCount?: number;
  /** What Estimated rests on (#1829); only its source is read, for a fallback (#3049). */
  suggestedEstimate?: { source: EstimateSource } | null;
  marketPrice: { amount: string } | null;
  costPrice: string | null;
  /** Null on an offer that is not on Colnect. */
  colnectMarket: OfferColnectMarket | null;
  /** The ready gate's reasons, of which two say a stamp has no Colnect item to read. */
  readyBlockers: readonly { code: string }[];
  /** The offer's `stamp × condition` rows (#423); 0 where the platform lists by category. */
  platformItemCount: number;
  /** The copies the offer holds. */
  itemCount: number;
}

/** The Colnect half of the facts: the state, the figures where it has them, and how many of the
 *  offer's stamps the figures stand for. */
export interface ColnectPricingFacts {
  state: ColnectPricingState;
  lowest: string | null;
  /** The stamps' second-lowest offers (#3039) — null where one of them has a single offer. */
  secondLowest: string | null;
  median: string | null;
  /** Each stamp with offers, what an outlying lowest is told from (#3039); empty without figures. */
  stamps: readonly ColnectStampSpread[];
  /** `priced` of `of` stamps have a Colnect price in the offer's condition; null before a clear read. */
  coverage: { priced: number; of: number } | null;
}

/** The stamps of a read that have Colnect offers in the offer's one condition — the ones a set's sums
 *  hold — each with what an outlying lowest is told from (#3039). */
export function colnectStampSpreads(items: readonly MarketHeadlineItem[]): ColnectStampSpread[] {
  return items.flatMap((item) => {
    const row = !item.unread && item.rows.length === 1 ? item.rows[0] : null;
    if (!row || row.count === 0 || row.lowest === null) return [];
    // The collector's verdict on the lowest listing (#3085) is said only where there is one, so a
    // stamp nobody looked at reads as it did before.
    return [
      {
        lowest: row.lowest,
        othersMedian: row.othersMedian,
        ...(lowestMayBeSet(row) ? { setLike: true } : {}),
        ...(lowestKept(row) ? { kept: true } : {}),
      },
    ];
  });
}

const NOTHING = { lowest: null, secondLowest: null, median: null, stamps: [], coverage: null } as const;

/**
 * What the offer's Colnect column says, as a state a strategy can ask about.
 *
 * The figures are the row's own (#2848): one stamp's lowest, second lowest (#3039) and median in the
 * offer's condition, or
 * a set's stamps added up — the collector's own Colnect offers already left out of both
 * (`StoredMarketOffer.own`). They are given only once the market is *known* for every stamp: a stamp
 * with no link, an unpriced-variant umbrella, a stamp the last read does not hold or a condition
 * that maps to no single grade each leave the whole offer unanswerable, never *no offers* — the
 * owner's rule of 2026-12-10 that an unread market is not an empty one.
 */
export function colnectPricingFacts(
  market: OfferColnectMarket | null,
  readyBlockers: readonly { code: string }[]
): ColnectPricingFacts {
  if (market === null) return { state: "not-colnect", ...NOTHING };
  // A stamp without a Colnect item is checked first: whatever was read for the others, the offer's
  // stamps are not all on the market's books.
  if (readyBlockers.some((b) => b.code === "missing-catalog-id") || (market.targets.length === 0 && market.gap !== "variant-unknown")) {
    return { state: "not-linked", ...NOTHING };
  }
  if (readyBlockers.some((b) => b.code === "no-variant-price") || market.targets.length === 0) {
    return { state: "variant-unknown", ...NOTHING };
  }
  if (market.readAt === null) return { state: "not-read", ...NOTHING };
  const items = colnectMarketHeadline(market.view);
  if (items.some((item) => item.unread)) return { state: "not-read", ...NOTHING };
  if (items.some((item) => item.rows.length !== 1)) return { state: "unclear", ...NOTHING };

  if (items.length === 1) {
    const row = items[0].rows[0];
    if (row.count === 0 || row.lowest === null || row.median === null) {
      return { ...NOTHING, state: "no-offers", coverage: { priced: 0, of: 1 } };
    }
    return {
      state: "every-stamp",
      lowest: row.lowest,
      secondLowest: row.secondLowest,
      median: row.median,
      stamps: colnectStampSpreads(items),
      coverage: { priced: 1, of: 1 },
    };
  }
  // A lot that is the whole offer, or a listing the collector named the whole set (#3087), is one more
  // listing of the offer: in its lowest, 2nd lowest and median.
  const wholeOffer = market.view.wholeOffer ?? [];
  const total = colnectMarketHeadlineTotal(items, wholeOffer);
  if (isNoOffersHeadline(items, wholeOffer) || total === null) {
    return { ...NOTHING, state: "no-offers", coverage: { priced: 0, of: items.length } };
  }
  return {
    state: isPartialHeadlineTotal(total) ? "some-stamps" : "every-stamp",
    lowest: total.lowest,
    secondLowest: total.secondLowest,
    median: total.median,
    // The stamps the sums hold, each measured on its own.
    stamps: colnectStampSpreads(items),
    coverage: { priced: total.priced, of: total.of },
  };
}

/** The figure the seller states (#449): the asking price of a quick buy, the starting price of an
 *  auction — null while the offer has none. */
export function statedPrice(offer: Pick<PricingFactsSource, "listingType" | "price" | "startingPrice">): string | null {
  if (isAuctionListing(offer.listingType)) {
    return offer.startingPrice !== null && hasPrice(offer.startingPrice) ? Number(offer.startingPrice).toFixed(2) : null;
  }
  return hasPrice(offer.price) ? Number(offer.price).toFixed(2) : null;
}

function figure(amount: string | null | undefined): string | null {
  if (amount === null || amount === undefined) return null;
  const n = Number(amount);
  return Number.isFinite(n) ? n.toFixed(2) : null;
}

/** An offer's pricing facts, and the Colnect coverage behind its two Colnect figures. */
export function pricingFactsOf(offer: PricingFactsSource): PricingFacts & { colnectCoverage: ColnectPricingFacts["coverage"] } {
  const colnect = colnectPricingFacts(offer.colnectMarket, offer.readyBlockers);
  const stamps = offer.platformItemCount > 0 ? offer.platformItemCount : offer.itemCount;
  return {
    figures: {
      minimum: figure(offer.platformMinimumPrice),
      catalogue: figure(offer.catalogPrice),
      estimated: figure(offer.suggestedPrice),
      market: figure(offer.marketPrice?.amount),
      colnectLowest: colnect.lowest,
      colnectSecondLowest: colnect.secondLowest,
      colnectMedian: colnect.median,
      cost: figure(offer.costPrice),
      current: statedPrice(offer),
    },
    colnect: colnect.state,
    isSet: stamps > 1,
    colnectStamps: colnect.stamps,
    colnectCoverage: colnect.coverage,
    // Only where Estimated is missing because some stamps have none (#3047) — the skip then says so.
    ...(offer.suggestedPrice === null && offer.estimatePartial
      ? { estimatedPartial: { estimatedCopies: offer.estimatePartial.estimatedCopies, copies: offer.estimatePartial.copies } }
      : {}),
    // Only where a stamp has no catalogue price (#3052) — the strategy then prices nothing.
    ...(offer.noCataloguePriceCount ? { noCataloguePrice: offer.noCataloguePriceCount } : {}),
    // Only where Estimated rests on the fallback percentage (#3049) — the preview warns of it.
    ...(offer.suggestedPrice !== null && offer.suggestedEstimate && restsOnFallback(offer.suggestedEstimate.source)
      ? { estimatedFallback: true }
      : {}),
  };
}

/** One offer as a strategy sees it — what the pricing previews and the editor's live test are drawn
 *  from. */
export interface OfferPricingFacts {
  offerId: string;
  offerNo: number;
  /** `preparing` or `ready` on the Listing screen; any open state for the agent API (#2984). */
  state: OfferState;
  /** The listing title, or the label derived from the offer's stamps. */
  title: string;
  currency: string;
  auction: boolean;
  facts: PricingFacts;
  /** How many of the offer's stamps its Colnect figures stand for; null before a clear read. */
  colnectCoverage: ColnectPricingFacts["coverage"];
  /** When the Colnect market was last read, null before the first read or off Colnect. */
  colnectReadAt: string | null;
  /** How the price was set and whether it is due for review (#3046) — the Listing row's own record. */
  pricing: PrepareOffer["pricing"];
}

/**
 * A Listing row as a strategy sees it. Pure, so the server reads it off the rows it builds and the
 * Listing screen's pricing dialogs read it off the rows they were opened with (#3093), rather than
 * asking the server to build those rows a second time.
 */
export function offerPricingFactsOf(offer: PrepareOffer): OfferPricingFacts {
  const { colnectCoverage, ...facts } = pricingFactsOf(offer);
  return {
    offerId: offer.id,
    offerNo: offer.offerNo,
    state: offer.state,
    title: offer.name ?? offer.label,
    currency: offer.currency,
    auction: isAuctionListing(offer.listingType),
    facts,
    colnectCoverage,
    colnectReadAt: offer.colnectMarket?.readAt ? new Date(offer.colnectMarket.readAt).toISOString() : null,
    pricing: offer.pricing,
  };
}

/**
 * The figures of the offers a pricing dialog was opened with, by id — read off the Listing rows the
 * screen holds or has just gathered, by the pure reading the server itself uses (#3093). Opening on
 * them rather than on a read of the same offers from the server is what keeps the dialog from
 * building every row a second time; the write still judges each offer again on the server, and
 * refuses one whose price would no longer be the one shown.
 */
export function factsOfOffers(offers: readonly PrepareOffer[]): ReadonlyMap<string, OfferPricingFacts> {
  return new Map(offers.map((o) => [o.id, offerPricingFactsOf(o)]));
}

/** A chunk's figures off the rows given, or undefined when a row is missing — that chunk is read. */
export function seededChunk(
  seeded: ReadonlyMap<string, OfferPricingFacts>,
  chunk: readonly string[]
): OfferPricingFacts[] | undefined {
  const facts = chunk.map((id) => seeded.get(id));
  return facts.every((f) => f !== undefined) ? (facts as OfferPricingFacts[]) : undefined;
}
