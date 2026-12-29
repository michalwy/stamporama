import "server-only";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { getHoldingsValuationByGroup } from "../holdings/value-summaries";
import type { HoldingsSummary } from "../valuation";
import {
  aggregateOfferAsking,
  type OfferPlatformTotal,
  type OfferSummaryRow,
  type OffersAskingSummary,
} from "../offer-summary";
import { getOrFetchRates } from "../exchange-rates";
import type { BaseCurrency } from "../currencies";
import { type OfferListFilters, offerListWhere, resolveOfferOverlays } from "./list";
import { unrecordedPlatformSales } from "./needs-action";

// The offer list's summary bar (#317): asking value, catalog value and cost over exactly the offers
// the list is showing. Split out of `offers.ts` (#3301).

/** What the offer list's summary bar shows over the currently filtered offers (#317): the asking
 * value it leads with, and — behind the expander — the catalog value and purchase cost of the
 * copies those offers hold, so "what am I asking" can be read against "what is it worth" and "what
 * did it cost me". */
export interface OffersSummary extends Omit<OffersAskingSummary, "platforms"> {
  /** Catalog value + cost basis over the copies under these offers, **deduplicated**: a copy listed
   * on two platforms is one piece of stock and is valued once, unlike `itemCount`. */
  holdings: HoldingsSummary;
  /** The same three figures per platform, largest asking value first. The catalog/cost columns are
   * deduplicated within each platform, so a copy listed on two of them contributes to both — the
   * platform rows answer "what is on this marketplace", and they do not sum to the total. */
  platforms: OffersSummaryPlatform[];
}

/** The offer list's filters a summary is taken under. */
type OffersSummaryFilters = Pick<
  OfferListFilters,
  | "platformId"
  | "states"
  | "needsAction"
  | "includeClosed"
  | "search"
  | "searchFields"
  | "searchExact"
  | "catalogScope"
  | "bidding"
  | "endedAuction"
  | "platformSale"
  | "listingOutOfDate"
  | "needsRefresh"
  | "facebookPostNo"
>;

export interface OffersSummaryPlatform extends Omit<OfferPlatformTotal, "itemIds"> {
  holdings: HoldingsSummary;
}

/**
 * Aggregate figures for the offer list's summary bar (#317), over exactly the offers the list is
 * showing — same platform / state / needs-action / show-closed filters, resolved through the same
 * `where`. It deliberately re-reads the whole filtered set rather than summing the loaded pages:
 * a total that grows as you scroll is worse than no total.
 *
 * Rates are fetched once per distinct currency and handed to the pure aggregator; a lookup failure
 * (offline, no cache) leaves those offers counted as unconvertible rather than failing the bar,
 * matching how the list's own per-row conversion degrades (#208).
 */
export async function offersSummary(
  ownerId: string,
  collectionId: string,
  filters: OffersSummaryFilters = {}
): Promise<OffersSummary> {
  const { rows, asking } = await readOffersAsking(ownerId, collectionId, filters);
  const { platforms, ...total } = asking;

  // One valuation pass covers the total and every platform slice: the groups overlap (a copy listed
  // on two marketplaces belongs to both), and valuing each slice on its own would price it twice.
  const TOTAL = "";
  const holdingsByGroup = await getHoldingsValuationByGroup(collectionId, [
    // Over the same offers the asking value is read from, so the three figures on the bar describe
    // one set: an offer already sold on its platform is out of all of them (#501).
    {
      key: TOTAL,
      itemIds: [...new Set(rows.filter((r) => !r.platformSold).flatMap((r) => r.itemIds))],
    },
    ...platforms.map((p) => ({ key: p.platformId, itemIds: p.itemIds })),
  ]);

  return {
    ...total,
    holdings: holdingsByGroup.get(TOTAL)!,
    // `itemIds` is the aggregator's handoff to the valuation above, not something the bar renders,
    // so it is dropped rather than shipped to the client.
    platforms: platforms.map((p) => {
      const { itemIds, ...rest } = p;
      void itemIds;
      return { ...rest, holdings: holdingsByGroup.get(p.platformId)! };
    }),
  };
}

/** The asking half of {@link offersSummary} — what is asked, over how many offers — for a reader that
 * states no worth beside it: valuing every copy on offer is most of what the whole summary costs
 * (#3760). */
export async function offersAskingSummary(
  ownerId: string,
  collectionId: string,
  filters: OffersSummaryFilters = {}
): Promise<OffersAskingSummary> {
  return (await readOffersAsking(ownerId, collectionId, filters)).asking;
}

/** The offers matching `filters` and their asking figures. */
async function readOffersAsking(
  ownerId: string,
  collectionId: string,
  filters: OffersSummaryFilters
): Promise<{ rows: OfferSummaryRow[]; asking: OffersAskingSummary }> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);

  // The derived overlays are not columns (ADR-0013 §4, #499), so they resolve to ids first — exactly
  // as the list page does. Nothing matching means an empty slice, not an unfiltered one.
  const { ids, resolved, refreshWhere } = await resolveOfferOverlays(collectionId, filters);
  if (ids?.length === 0) return { rows: [], asking: aggregateOfferAsking([], baseCurrency, new Map()) };

  // What has already sold on its platform (#501), so the bar can hold it out of the asking value
  // and state it on a line of its own. Reused from the overlay pass when the collector is filtering
  // by it, rather than asking for the same comparison twice.
  const platformSales = resolved.platformSales ?? (await unrecordedPlatformSales(collectionId));

  const offers = await collectionDb(collectionId).offer.findMany({
    where: offerListWhere(collectionId, filters, ids, [...platformSales.keys()], refreshWhere),
    select: {
      id: true,
      platformId: true,
      price: true,
      currency: true,
      platform: { select: { name: true } },
      sets: { select: { items: { select: { itemId: true } } } },
    },
  });

  const rows: OfferSummaryRow[] = offers.map((o) => ({
    platformId: o.platformId,
    platformName: o.platform.name,
    price: o.price.toFixed(2),
    currency: o.currency,
    setCount: o.sets.length,
    itemIds: o.sets.flatMap((s) => s.items.map((i) => i.itemId)),
    platformSold: platformSales.has(o.id),
  }));

  const currencies = [...new Set(rows.map((r) => r.currency).filter((c) => c !== baseCurrency))];
  const rates = new Map<string, number>();
  if (currencies.length > 0) {
    try {
      for (const [currency, { rate }] of await getOrFetchRates(
        collectionId,
        baseCurrency as BaseCurrency,
        currencies
      )) {
        rates.set(currency, rate);
      }
    } catch {
      // Leave `rates` empty: those offers land in `unconvertibleCount`, which is the honest answer.
    }
  }

  return { rows, asking: aggregateOfferAsking(rows, baseCurrency, rates) };
}
