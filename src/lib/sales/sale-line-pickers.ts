// What a sale can take (#3306, split out of `sales.ts`): the offers and copies offered when lines,
// copy sets or free extras are added, and the other sets a sold line could be. Reads only; the
// writes that take what is picked are in `sale-core.ts`.

import "server-only";
import { numberFacetsOfKeys, type NumberFacets } from "../catalog-number-ranges";
import { COPY_PICKER_BOUND, type CopyPickerServerSearch } from "../copy-picker-search";
import { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { getOrFetchRate } from "../exchange-rates";
import { type OfferState, isOfferState } from "../offer-rules";
import {
  fromCents,
  orderValueCents,
  rankFreeExtraCandidates,
  rankFreeExtraSeries,
  splitFreeExtraPool,
  toCents,
  type FreeExtraCandidate,
  type FreeExtraSeriesCandidate,
} from "../free-extra-rules";
import {
  freeExtraFiltersNarrow,
  freeExtraRailSelects,
  freeExtraYearFacets,
  NO_FREE_EXTRA_FILTERS,
  type FreeExtraFilters,
  type FreeExtraYearFacet,
} from "../free-extra-filters";
import { issueLineTitle } from "../offer-generator-rules";
import { makeOfferLabeller, STAMP_LABEL_SELECT } from "../offer-labels";
import { offerDisplayLabel } from "../offer-set-rules";
import { SELLABLE_OFFER_STATES, SELLABLE_PREPARED_POST_LOT_STATES } from "../sale-rules";
import { sortSetItems } from "../offer-set-order";
import { buildItemFilterWhere, listItemsPaginated, type ItemListItem } from "../holdings/copy-list";
import { valuateItemsByIds } from "../item-valuation";
import { IN_HAND_DELIVERY_STATES } from "../delivery-state";
import {
  FREE_EXTRA_CANDIDATE_WHERE,
  OFFER_SETS_ORDER_BY,
  SaleActionBlockedError,
  loadFreeExtraPool,
  soldItemIds,
} from "./sale-core";
import { NotFoundError } from "../platform/not-found";

// ── Labels ────────────────────────────────────────────────────────────────

/** An offer set's copies in effective order (#306): hand-corrected positions first, then catalog
 * order. Shared by the sellable-offer expansion and the sale detail's set labels, so a set reads
 * the same here as it does on the offer screen. */
function orderedSetItems<
  T extends { itemId: string; sortOrder: number | null; item: { stamp: { primaryCatalogSortKey: string | null } } },
>(items: readonly T[]): T[] {
  const byId = new Map(items.map((li) => [li.itemId, li]));
  return sortSetItems(
    items.map((li) => ({
      itemId: li.itemId,
      sortOrder: li.sortOrder,
      catalogSortKey: li.item.stamp.primaryCatalogSortKey,
    }))
  ).map((r) => byId.get(r.itemId)!);
}

// ── Sellable-offer picker ───────────────────────────────────────────────────

/** One whole sellable set inside an offer — it sells atomically (all its copies leave together, a
 * series never breaks apart). */
export interface SaleSetOption {
  /** The offer set id; becomes `SaleLine.offerSetId`. */
  offerSetId: string;
  label: string;
  /** Every physical copy that leaves when this set sells (whole-set integrity). */
  itemIds: string[];
  itemLabels: string[];
}

export interface SellableOffer {
  offerId: string;
  platformId: string;
  platformName: string;
  /** The stored listing title (#209), or null while the offer has none. The row's **primary**
   * label in the sale-line dialog, spelled `offerName ?? offerLabel` exactly as `offer-row.tsx` and
   * every other offer surface spells that fallback (#1026). Spelled `offerName` rather than a bare
   * `name` only because the sibling it pairs with is `offerLabel` and `platformName` already sits
   * beside both; the shape is `ComposeTargetOffer`'s (#1023) and nothing about it is new. */
  offerName: string | null;
  /** The label derived from the offer's sets. The primary label while `offerName` is null, and the
   * **secondary** line beneath it once there is one — a collector who recognises a listing by what
   * is in it still can. Kept as its own field rather than flattened to `offerDisplayLabel`: #1024
   * swept every naming site and left this one alone on purpose, because flattening would have been
   * half of #1026 and the wrong half — the dialog would have gained the title and **lost** the
   * ability to find a titled listing by its contents, since its search runs on this field. Two
   * fields answer both: the title leads the row, this sits under it, and the box matches each. */
  offerLabel: string;
  /** Asking price + currency, used to pre-fill line prices when the sale is in that currency. */
  price: string;
  currency: string;
  state: OfferState;
  /** The sets still available to sell (fully-sold sets are dropped). Always ≥ 1. */
  sets: SaleSetOption[];
}

const SELLABLE_OFFER_SELECT = {
  id: true,
  // The stored listing title (#1026). One scalar on a row this read already loads: no join, no
  // enrichment pass, and nothing else here widens.
  name: true,
  platformId: true,
  price: true,
  currency: true,
  state: true,
  createdAt: true,
  platform: { select: { name: true } },
  sets: {
    orderBy: OFFER_SETS_ORDER_BY,
    select: {
      id: true,
      title: true,
      items: { select: { itemId: true, sortOrder: true, item: { select: STAMP_LABEL_SELECT } } },
    },
  },
} as const;

/** The offers a sale may take (`offerSaleRefusal`'s rule as a query): a listing that is up, and a lot
 *  of a Facebook post not yet up (#2560), which a buyer may pick from the post's preview. */
const SELLABLE_OFFER_WHERE = {
  OR: [
    { state: { in: [...SELLABLE_OFFER_STATES] } },
    { state: { in: [...SELLABLE_PREPARED_POST_LOT_STATES] }, facebookPostId: { not: null } },
  ],
} satisfies Prisma.OfferWhereInput;

/**
 * Offers that can be recorded as sold (ADR-0013): `active` or `paused` offers in the collection,
 * optionally on one `platformId` — or just the one `offerId`, the phone's *Sell* (#2009) — each
 * expanded into its still-available sets. A set whose copies have already left on an earlier sale is
 * dropped, and an offer with no available set is omitted entirely. Newest offer first.
 *
 * `salePlatformId` asks what a sale on that platform can take (#2343): offers on **every** platform,
 * those on any other but the sale's left out while in active bidding there — the guard
 * `checkSaleLineDrafts` holds them to.
 */
export async function listSellableOffers(
  ownerId: string,
  collectionId: string,
  opts: { platformId?: string; offerId?: string; salePlatformId?: string } = {}
): Promise<SellableOffer[]> {
  await assertCollectionOwner(ownerId, collectionId);

  const rows = await collectionDb(collectionId).offer.findMany({
    where: {
      collectionId,
      ...SELLABLE_OFFER_WHERE,
      ...(opts.platformId ? { platformId: opts.platformId } : {}),
      ...(opts.offerId ? { id: opts.offerId } : {}),
      ...(opts.salePlatformId
        ? { AND: [{ OR: [{ platformId: opts.salePlatformId }, { inActiveBidding: false }] }] }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    select: SELLABLE_OFFER_SELECT,
  });

  // Batch the sold-copy lookup across every candidate copy in one query.
  const allItemIds = rows.flatMap((r) => r.sets.flatMap((s) => s.items.map((li) => li.itemId)));
  const sold = await soldItemIds(collectionId, [...new Set(allItemIds)]);

  const labeller = await makeOfferLabeller(collectionId);
  const offers: SellableOffer[] = [];
  for (const r of rows) {
    const sets: SaleSetOption[] = [];
    for (const s of r.sets) {
      // A set is available only when it holds ≥1 copy and none has already sold — a set is
      // atomic, so a single already-sold copy retires the whole set.
      if (s.items.length === 0 || s.items.some((li) => sold.has(li.itemId))) continue;
      const items = orderedSetItems(s.items);
      const itemLabels = items.map((li) => labeller.copy(li.item.stamp));
      sets.push({
        offerSetId: s.id,
        label: labeller.set(s),
        itemIds: items.map((li) => li.itemId),
        itemLabels,
      });
    }
    if (sets.length === 0) continue;

    offers.push({
      offerId: r.id,
      platformId: r.platformId,
      platformName: r.platform.name,
      offerName: r.name,
      offerLabel: labeller.offer(r.sets),
      price: Number(r.price).toFixed(2),
      currency: r.currency,
      state: (isOfferState(r.state) ? r.state : "active") as OfferState,
      sets,
    });
  }
  return offers;
}

/** Every enriched copy across the platform's sellable offers, for the picker's expandable set
 * details (so the collector sees exactly what each set contains). Bounded by what's listed on the
 * platform; loaded in one query and grouped by set client-side. */
export async function listSellableCopies(
  ownerId: string,
  collectionId: string,
  opts: { platformId?: string } = {}
): Promise<ItemListItem[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const offers = await collectionDb(collectionId).offer.findMany({
    where: {
      collectionId,
      ...SELLABLE_OFFER_WHERE,
      ...(opts.platformId ? { platformId: opts.platformId } : {}),
    },
    select: { sets: { select: { items: { select: { itemId: true } } } } },
  });
  const ids = [...new Set(offers.flatMap((o) => o.sets.flatMap((s) => s.items.map((i) => i.itemId))))];
  if (ids.length === 0) return [];
  const { items } = await listItemsPaginated(ownerId, collectionId, { ids, pageSize: ids.length });
  return items;
}

/** How many copies the *Add copies* picker reads at most (#2960) — every server-searched picker's bound. */
export const STOCK_COPIES_FOR_SALE_BOUND = COPY_PICKER_BOUND;

/** The picker's search (#2960), read by the route as the Copies list's route reads its own
 *  (`readCopyPickerSearchParams`). */
export type StockCopySearch = CopyPickerServerSearch;

/**
 * The copies a set on no offer can be picked from (#2021): every copy in stock, optionally under some
 * areas, enriched as the Copies list draws them, up to {@link STOCK_COPIES_FOR_SALE_BOUND}.
 *
 * **The search is asked here, not in the browser** (#2960). The dialog used to read the whole stock
 * and filter it on the client, and a collection with more stock than the bound only ever searched its
 * oldest copies — `1244` found the Fi 1244 entered early and missed the tête-bêche entered later,
 * which the Copies list found. Narrowing through `buildItemWhere`'s own search makes the dialog find
 * what the Copies list finds, and the bound then cuts the matches rather than the stock. `truncated`
 * says when it still cut something, so the dialog can say so instead of looking complete.
 */
export async function listStockCopiesForSale(
  ownerId: string,
  collectionId: string,
  /** `notOnOpenOffer`: only the copies on no open offer, on any platform (#2338). `issueFormatIds`:
   *  the stamps' issue formats (#2440), narrowed here like the area; empty is every one. */
  filters: {
    areaIds?: string[] | null;
    notOnOpenOffer?: boolean;
    issueFormatIds?: string[];
  } & StockCopySearch = {}
): Promise<{ items: ItemListItem[]; truncated: boolean }> {
  await assertCollectionOwner(ownerId, collectionId);
  const { items, nextCursor } = await listItemsPaginated(ownerId, collectionId, {
    areaIds: filters.areaIds ?? undefined,
    issueFormatIds: filters.issueFormatIds,
    notOnOpenOffer: filters.notOnOpenOffer || undefined,
    search: filters.search,
    searchExact: filters.searchExact,
    catalogVendorId: filters.catalogVendorId,
    catalogNumber: filters.catalogNumber,
    catalogScope: filters.catalogScope,
    deliveryStates: [...IN_HAND_DELIVERY_STATES],
    excludeGone: true,
    sortDir: "asc",
    pageSize: STOCK_COPIES_FOR_SALE_BOUND,
  });
  return { items, truncated: nextCursor !== null };
}

// ── Free extras (#2408) ─────────────────────────────────────────────────────
//
// Copies put into the parcel for nothing, on top of what the buyer bought. The sale proposes them —
// the cheapest first, an unlisted copy before a listed one of the same value, within a count and a
// budget (`free-extra-rules.ts`) — and the collector confirms the ticked ones. They all go onto **one
// line** of the sale (#2420), on no offer at price 0, marked `freeExtra` and named *Free extras*
// (`sale-line-name.ts`); later additions join it. Each copy leaves the holdings as on any line and its
// cost basis counts against the sale's profit. A listed copy given away leaves its offers as any
// copy sold on no offer does (ADR-0013 §8): the derivation flags them.

/** Free-extras terms as stored — a platform's (#2409) or a contact's (#2416). */
interface FreeExtraTermsRow {
  freeExtrasMinimumOrder: Prisma.Decimal | null;
  freeExtrasBudgetPercent: Prisma.Decimal | null;
  freeExtrasMaximumBudget: Prisma.Decimal | null;
}

/**
 * Free-extras terms in the sale's currency, from the currency `from` they are stated in. They are a
 * standing rule, not a figure of this sale's, so they are converted at today's rate, not the sale's
 * frozen one. Null where none is stated. Where no rate is known the amounts cannot be read in this
 * sale's currency, and the terms are left out whole: half a rule — a percentage with its cap or its
 * minimum missing — would propose more than the terms allow.
 */
async function freeExtraTermsInSale(
  collectionId: string,
  saleCurrency: string,
  from: string,
  row: FreeExtraTermsRow
): Promise<FreeExtraTermsData | null> {
  const { freeExtrasMinimumOrder: min, freeExtrasBudgetPercent: pct, freeExtrasMaximumBudget: max } = row;
  if (min == null && pct == null && max == null) return null;
  const converts = (min != null || max != null) && from !== saleCurrency;
  let rate = 1;
  if (converts) {
    let known: number;
    try {
      known = (await getOrFetchRate(collectionId, from, saleCurrency)).rate;
    } catch {
      return null;
    }
    if (!(known > 0)) return null;
    rate = known;
  }
  const inSale = (d: Prisma.Decimal | null) => (d == null ? null : fromCents(toCents(Number(d) * rate)));
  return {
    minimumOrder: inSale(min),
    budgetPercent: pct == null ? null : String(Number(pct)),
    maximumBudget: inSale(max),
    convertedFrom: converts ? from : null,
  };
}

/** The platform's free-extras settings (#2409) in the sale's currency — stated in the platform's own
 *  currency, or the collection's base where the platform has none. */
async function freeExtraPlatformDefaults(
  collectionId: string,
  saleCurrency: string,
  baseCurrency: string,
  platform: FreeExtraTermsRow & { name: string; platformCurrency: string | null }
): Promise<FreeExtraPlatformDefaultsData | null> {
  const terms = await freeExtraTermsInSale(
    collectionId,
    saleCurrency,
    platform.platformCurrency ?? baseCurrency,
    platform
  );
  return terms && { platformName: platform.name, ...terms };
}

/** The buyer's own free-extras terms (#2416) in the sale's currency — stated in the collection's
 *  base currency. Null for a sale with no buyer, or a buyer who states none. */
async function freeExtraContactTerms(
  collectionId: string,
  saleCurrency: string,
  baseCurrency: string,
  buyer: (FreeExtraTermsRow & { name: string }) | null
): Promise<FreeExtraContactTermsData | null> {
  if (!buyer) return null;
  const terms = await freeExtraTermsInSale(collectionId, saleCurrency, baseCurrency, buyer);
  return terms && { contactName: buyer.name, ...terms };
}

/** How many candidates the dialog is sent, cheapest first — far more than a parcel takes. */
export const FREE_EXTRA_CANDIDATE_LIMIT = 500;

/** One copy the dialog offers as a free extra, in the proposal's order. */
export interface FreeExtraCandidateRow {
  item: ItemListItem;
  /** Its catalogue value in the sale's currency, 2 dp. */
  value: string;
  /** The value was converted into the sale's currency from the collection's base (#2388). */
  converted: boolean;
  /** On an open offer somewhere — ranked after an unlisted copy of the same value. */
  listed: boolean;
}

/** A complete set of a series the dialog offers as one free extra (#2422): ticked, all its copies go. */
export interface FreeExtraSeriesRow {
  /** Stable within one read — the row's key and the proposal's tie-break. */
  key: string;
  checklistId: string;
  /** `Issue · Checklist`, as a generated set offer is named (#2104). */
  title: string;
  /** Its copies' values summed, in the sale's currency, 2 dp. */
  value: string;
  /** Its copies, in the checklist's order. */
  copies: FreeExtraCandidateRow[];
}

export interface FreeExtraCandidates {
  currency: string;
  /** The order's value: the sale's paid lines, without shipping and free extras, 2 dp. */
  orderValue: string;
  /** Complete sets that may go whole (#2422), ranked — proposed before any loose copy. At most
   *  {@link FREE_EXTRA_CANDIDATE_LIMIT}. */
  series: FreeExtraSeriesRow[];
  /** Loose copies — only those above the complete sets (#2422) — ranked, at most
   *  {@link FREE_EXTRA_CANDIDATE_LIMIT}. */
  candidates: FreeExtraCandidateRow[];
  /** Copies that could be given away but have no value, so are never proposed — nor is a series
   *  holding one. */
  unvaluedCount: number;
  /** More candidates exist than were sent. */
  truncated: boolean;
  /** The rail's year facets (#2423): the candidates — loose copies and the copies of whole sets — that
   *  every filter but the year leaves, counted by year of issue. */
  yearFacets: FreeExtraYearFacet[];
  numberFacets: NumberFacets;
  /** The sale's platform's free-extras settings (#2409), in the sale's currency — null where the
   *  platform states none. */
  platformDefaults: FreeExtraPlatformDefaultsData | null;
  /** The buyer's own free-extras terms (#2416), in the sale's currency — null for a sale with no
   *  buyer, or a buyer who states none. The dialog combines them with the platform's
   *  (`combineFreeExtraTerms`), each field the better for the buyer. */
  contactTerms: FreeExtraContactTermsData | null;
}

/** Free-extras terms as the dialog reads them: the two amounts in the sale's currency, 2 dp, the
 *  percentage as stored. */
export interface FreeExtraTermsData {
  minimumOrder: string | null;
  budgetPercent: string | null;
  maximumBudget: string | null;
  /** The two amounts were converted into the sale's currency from this one; null where they are
   *  already in it. */
  convertedFrom: string | null;
}

/** A platform's free-extras settings (#2409), as the dialog reads them. */
export interface FreeExtraPlatformDefaultsData extends FreeExtraTermsData {
  platformName: string;
}

/** The buyer's own free-extras terms (#2416), as the dialog reads them. */
export interface FreeExtraContactTermsData extends FreeExtraTermsData {
  contactName: string;
}

/**
 * The copies a sale may propose as free extras (#2408), ranked — the lowest value first, an unlisted
 * copy before a listed one of the same value. Values are the copies' catalogue valuations, converted
 * from the base currency into the sale's at the sale's frozen rate (or today's, where none was
 * frozen); a copy with no value cannot be ranked or counted against a budget and is left out.
 *
 * **No complete set is broken** (#2422): the complete sets come as series, each whole, and only the
 * copies above them as loose candidates. A set holding an unvalued copy is not offered, and its copies
 * stay in it. `includeSpecialised` is the screens' switch (#1617) over which checklists count.
 *
 * **`filters` narrow what is offered** (#2423) — area, year, condition, certificate and format, read
 * as the Copies list reads them — and are applied before the list is cut to its cheapest, so a buyer's
 * area is offered in full. Which copies form complete sets is still counted over the whole pool, so a
 * filter never makes a set look broken or whole; a set is offered when every copy of it is in the
 * filters.
 */
export async function listFreeExtraCandidates(
  ownerId: string,
  collectionId: string,
  saleId: string,
  includeSpecialised = false,
  filters: FreeExtraFilters = NO_FREE_EXTRA_FILTERS
): Promise<FreeExtraCandidates> {
  const sale = await collectionDb(collectionId).sale.findUnique({
    where: { id: saleId, collectionId },
    select: {
      currency: true,
      fxRateToBase: true,
      collection: { select: { ownerId: true, baseCurrency: true } },
      lines: { select: { price: true, freeExtra: true } },
      platform: {
        select: {
          name: true,
          platformCurrency: true,
          freeExtrasMinimumOrder: true,
          freeExtrasBudgetPercent: true,
          freeExtrasMaximumBudget: true,
        },
      },
      buyer: {
        select: {
          name: true,
          freeExtrasMinimumOrder: true,
          freeExtrasBudgetPercent: true,
          freeExtrasMaximumBudget: true,
        },
      },
    },
  });
  if (!sale || sale.collection.ownerId !== ownerId) {
    throw new NotFoundError("Sale not found or access denied.");
  }
  const { currency } = sale;
  const platformDefaults = await freeExtraPlatformDefaults(
    collectionId,
    currency,
    sale.collection.baseCurrency,
    sale.platform
  );
  const contactTerms = await freeExtraContactTerms(
    collectionId,
    currency,
    sale.collection.baseCurrency,
    sale.buyer
  );
  const baseCurrency = sale.collection.baseCurrency;
  let rate = 1;
  if (currency !== baseCurrency) {
    const known =
      sale.fxRateToBase != null
        ? Number(sale.fxRateToBase)
        : (await getOrFetchRate(collectionId, currency, baseCurrency)).rate;
    if (known == null || !(known > 0)) {
      throw new SaleActionBlockedError(
        "no-rate",
        `No exchange rate from ${currency} to ${baseCurrency} is known, so copy values cannot be compared in this sale's currency.`
      );
    }
    rate = known;
  }

  const { rows, pool, checklists } = await loadFreeExtraPool(collectionId, includeSpecialised);
  // The filters (#2423): every axis but the year is the Copies list's own `where`, run over the pool;
  // the year is the rail's reading of the stamp's year or number, held apart so the rail's facets can be
  // counted over every other filter.
  const railOf = new Map(rows.map((r) => [r.id, { year: r.issuedYear, key: r.catalogSortKey }]));
  const matchingOtherAxes = freeExtraFiltersNarrow({ ...filters, year: null })
    ? new Set(
        (
          await collectionDb(collectionId).item.findMany({
            where: {
              AND: [
                { collectionId, ...FREE_EXTRA_CANDIDATE_WHERE },
                await buildItemFilterWhere(collectionId, {
                  areaIds: filters.areaIds ?? undefined,
                  conditionIds: filters.conditionIds,
                  certificateStatusIds: filters.certificateStatusIds,
                  formatIds: filters.formatIds,
                  issueFormatIds: filters.issueFormatIds,
                }),
              ],
            },
            select: { id: true },
          })
        ).map((r) => r.id)
      )
    : null;
  const inOtherAxes = (id: string) => matchingOtherAxes === null || matchingOtherAxes.has(id);
  const inFilters = (id: string) => inOtherAxes(id) && freeExtraRailSelects(filters, railOf.get(id) ?? { year: null, key: null });

  // Only the copies within every filter but the year are valued (#2579): a loose copy outside them is
  // never shown nor counted, and a set is shown — and counted in the year facets — only when all its
  // copies are within them, so one with a copy outside them is dropped either way.
  const valuations = await valuateItemsByIds(
    collectionId,
    rows.flatMap((r) => (inOtherAxes(r.id) ? [r.id] : []))
  );
  const candidateOf = new Map<string, FreeExtraCandidate>();
  let unvaluedCount = 0;
  for (const r of rows) {
    const base = valuations.get(r.id)?.baseAmount ?? null;
    if (base == null) {
      if (inFilters(r.id)) unvaluedCount += 1;
      continue;
    }
    candidateOf.set(r.id, {
      itemId: r.id,
      itemNo: r.itemNo,
      valueCents: toCents(base / rate),
      listed: r.listed,
    });
  }
  const split = splitFreeExtraPool(pool, checklists);
  const valuedLoose = split.looseItemIds.flatMap((id) => candidateOf.get(id) ?? []);
  const valuedSeries: (FreeExtraSeriesCandidate & { checklistId: string })[] = split.sets.flatMap((set) => {
    const copies = set.itemIds.map((id) => candidateOf.get(id));
    if (copies.some((c) => c === undefined)) return [];
    const valued = copies as FreeExtraCandidate[];
    return [
      {
        key: `${set.checklistId}:${Math.min(...valued.map((c) => c.itemNo))}`,
        checklistId: set.checklistId,
        copies: valued,
      },
    ];
  });
  // A set goes whole, so it is offered when every copy of it is in the filters.
  const seriesIn = (s: FreeExtraSeriesCandidate, test: (id: string) => boolean) =>
    s.copies.every((c) => test(c.itemId));
  const counted = [
    ...valuedLoose.filter((c) => inOtherAxes(c.itemId)),
    ...valuedSeries.filter((s) => seriesIn(s, inOtherAxes)).flatMap((s) => s.copies),
  ].map((c) => railOf.get(c.itemId) ?? { year: null, key: null });
  const yearFacets = freeExtraYearFacets(counted.map((c) => c.year));
  const numberFacets = numberFacetsOfKeys(counted);
  const filteredLoose = valuedLoose.filter((c) => inFilters(c.itemId));
  const filteredSeries = valuedSeries.filter((s) => seriesIn(s, inFilters));
  const ranked = rankFreeExtraCandidates(filteredLoose).slice(0, FREE_EXTRA_CANDIDATE_LIMIT);
  const rankedSeries = rankFreeExtraSeries(filteredSeries).slice(0, FREE_EXTRA_CANDIDATE_LIMIT);
  const ids = [...ranked.map((c) => c.itemId), ...rankedSeries.flatMap((s) => s.copies.map((c) => c.itemId))];
  const [{ items }, checklistRows] = await Promise.all([
    ids.length > 0
      ? listItemsPaginated(ownerId, collectionId, { ids, pageSize: ids.length })
      : Promise.resolve({ items: [] as ItemListItem[] }),
    rankedSeries.length > 0
      ? collectionDb(collectionId).checklist.findMany({
          where: { id: { in: [...new Set(rankedSeries.map((s) => s.checklistId))] }, collectionId },
          select: { id: true, name: true, issue: { select: { name: true } } },
        })
      : Promise.resolve([]),
  ]);
  const itemById = new Map(items.map((i) => [i.id, i]));
  const checklistById = new Map(checklistRows.map((c) => [c.id, c]));
  const converted = currency !== baseCurrency;
  const rowOf = (c: FreeExtraCandidate): FreeExtraCandidateRow[] => {
    const item = itemById.get(c.itemId);
    return item ? [{ item, value: fromCents(c.valueCents), converted, listed: c.listed }] : [];
  };
  return {
    currency,
    orderValue: fromCents(orderValueCents(sale.lines.map((l) => ({ price: String(l.price), freeExtra: l.freeExtra })))),
    series: rankedSeries.flatMap((s) => {
      const copies = s.copies.flatMap(rowOf);
      if (copies.length !== s.copies.length) return [];
      const checklist = checklistById.get(s.checklistId);
      return [
        {
          key: s.key,
          checklistId: s.checklistId,
          title: issueLineTitle(checklist?.issue?.name, checklist?.name),
          value: fromCents(s.copies.reduce((sum, c) => sum + c.valueCents, 0)),
          copies,
        },
      ];
    }),
    candidates: ranked.flatMap(rowOf),
    unvaluedCount,
    truncated: filteredLoose.length > ranked.length || filteredSeries.length > rankedSeries.length,
    yearFacets,
    numberFacets,
    platformDefaults,
    contactTerms,
  };
}

// ── Which set left (#697) ───────────────────────────────────────────────────
//
// **Which set went is not a fact about the order.** An offer listed at quantity 3 has three sets,
// and a buyer who takes one has said *one of these*, not *this one*: the sets of one offer are the
// same thing at the same price, which is why they are one listing. So the copy that leaves is the
// seller's own fulfilment choice, made at the packing table — and it can change after the fact, when
// a copy turns out to have a thin.
//
// Before this, `removeSaleLine` + `addSaleLines` was the only way to change it, and that path throws
// away the line's price and its per-copy `packed` marks on the way. Both survive here: the price is
// what the buyer paid, and swapping which copy goes does not change it.

/** One of a line's swap candidates, and which of them the line names now. */
export interface SaleLineSetChoice {
  lineId: string;
  /** The offer the line sold through — the whole choice is inside it. */
  offerId: string;
  /** What to call that offer: the stored listing title, else the label derived from its sets
   * (`offerDisplayLabel`, #1024). One string, because the picker names the offer in a sentence
   * above the sets rather than in a row of its own. It read the derived label alone until #1024, so
   * a collector who had titled the listing was asked to pick a set inside an offer named by its
   * contents — a name that appears nowhere else he had seen it. */
  offerLabel: string;
  /** The set the line names today, always present among `sets` so confirming it is one click. */
  currentSetId: string;
  /** True while nobody has chosen (#697) — what the picker's own wording turns on. */
  setChoicePending: boolean;
  /** The offer's sets that are still free to take, this line's own included, in the offer's explicit
   *  order (#306). Never empty: the current set is always among them. */
  sets: SaleSetOption[];
  /** Every copy across those sets, enriched as the Copies list draws them — **with their scans**.
   *  Choosing between interchangeable sets is choosing between physical pieces, and the difference
   *  between two copies of one stamp is a thin, a corner, a cancel: things one can only see. A list
   *  of catalogue labels would name three identical-looking rows and leave the actual comparison to
   *  a second screen. Loaded here rather than through a second endpoint because the picker's whole
   *  subject is one offer, which is a handful of copies. */
  copies: ItemListItem[];
}

/**
 * The sets this line could have gone out as (#697) — every set of its **own offer** whose copies are
 * still free, plus the one it already names.
 *
 * Deliberately `SaleSetOption`'s shape, the one {@link listSellableOffers} serves the sale-creation
 * flow: the collector is choosing from the same list in the same words, and a second vocabulary for
 * one question is how two screens come to disagree about what a set is called.
 *
 * The offer's own **state** is not asked about, unlike the sellable picker's: an offer every set of
 * which has sold is `sold` (ADR-0013 §4) and is exactly the offer a quantity sale is being
 * re-allocated inside. What decides a set here is whether its copies have left, not whether the
 * listing is still up.
 *
 * Null when the line does not exist or is not the caller's; the caller's 404.
 */
export async function listSaleLineSetOptions(
  ownerId: string,
  collectionId: string,
  lineId: string,
  // The copy rows are the collector's own — copy numbers, shelves, cost basis — and the buyer's page
  // (#699) offers the same sets without them, so it says so here rather than fetching them to throw
  // away. The default is the collector's picker, which is what this read exists for.
  options: { withCopies?: boolean } = {}
): Promise<SaleLineSetChoice | null> {
  const line = await collectionDb(collectionId).saleLine.findUnique({
    where: { id: lineId, sale: { collectionId } },
    select: {
      offerId: true,
      offerSetId: true,
      setChoicePending: true,
      sale: { select: { collection: { select: { ownerId: true } } } },
      offer: {
        select: {
          id: true,
          // The stored listing title (#1024) — one scalar on a row this read already loads.
          name: true,
          sets: {
            orderBy: OFFER_SETS_ORDER_BY,
            select: {
              id: true,
              title: true,
              items: {
                select: { itemId: true, sortOrder: true, item: { select: STAMP_LABEL_SELECT } },
              },
            },
          },
        },
      },
    },
  });
  if (!line || line.sale.collection.ownerId !== ownerId) return null;
  // A line whose offer was deleted has no choice to offer: the sets it could swap among went with
  // it, and the copies it holds are all the record still knows about. Nor has a set of copies on no
  // offer (#2021): it is the copies the collector picked, and there is nothing beside it.
  if (!line.offerId || !line.offer || !line.offerSetId) return null;
  const currentSetId = line.offerSetId;

  const allItemIds = line.offer.sets.flatMap((s) => s.items.map((li) => li.itemId));
  // Every copy of this offer that has already left, and on which line — so this line's own copies
  // are not read as an obstacle to itself.
  const taken = await collectionDb(collectionId).saleLineItem.findMany({
    where: { itemId: { in: [...new Set(allItemIds)] } },
    select: { itemId: true, saleLineId: true },
  });
  const takenElsewhere = new Set(
    taken.filter((r) => r.saleLineId !== lineId).map((r) => r.itemId)
  );

  const labeller = await makeOfferLabeller(collectionId);
  const sets: SaleSetOption[] = [];
  for (const set of line.offer.sets) {
    // A set is atomic, so one copy gone elsewhere retires the whole set — the sellable picker's rule.
    if (set.items.length === 0) continue;
    if (set.id !== currentSetId && set.items.some((li) => takenElsewhere.has(li.itemId))) continue;
    const items = orderedSetItems(set.items);
    sets.push({
      offerSetId: set.id,
      label: labeller.set(set),
      itemIds: items.map((li) => li.itemId),
      itemLabels: items.map((li) => labeller.copy(li.item.stamp)),
    });
  }

  const copyIds = [...new Set(sets.flatMap((s) => s.itemIds))];
  const copies =
    options.withCopies !== false && copyIds.length
      ? (await listItemsPaginated(ownerId, collectionId, {
          ids: copyIds,
          pageSize: copyIds.length,
        })).items
      : [];

  return {
    lineId,
    offerId: line.offerId,
    offerLabel: offerDisplayLabel(line.offer.name, line.offer.sets, labeller),
    currentSetId,
    setChoicePending: line.setChoicePending,
    sets,
    copies,
  };
}
