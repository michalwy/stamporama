import "server-only";
import { readYearSelection } from "../list-area-year-filter";
import { numberFacetsOf, numberKeyWhere, placeOfKey, type NumberFacets } from "../catalog-number-ranges";
import { listingYearFacets, type ListingYearFacet } from "../listing-year-facets";
import type { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { getHoldingsValuationByGroup } from "../holdings/value-summaries";
import { copiesWithoutCataloguePrice, estimateCopiesByGroup } from "../copy-estimates";
import { marketTrendCopiesByGroup } from "../copy-market-trends";
import { offerPriceFigures, type OfferPriceFigureSummary } from "../offer-price-table";
import { offerConditionCounts, type OfferConditionCount } from "../offer-condition-counts";
import { lotCostInputs, lotIsOpeningBalance, resolveCostBasis } from "../cost-basis";
import { loadCostEstimates } from "../cost-estimates";
import { isHeld } from "../disposal";
import { normalizeRole, sortPhotos } from "../photos";
import { costGapsOf, holdingsCostParts, notHeldCounts, offerSetCost, sumCostGaps, type CostGaps } from "../offer-cost";
import { getOrFetchRate } from "../exchange-rates";
import {
  type OfferState,
  OPEN_OFFER_STATES,
  type OfferListingType,
  normalizeListingType,
  pricingReadyFor,
} from "../offer-rules";
import { makeOfferLabeller, STAMP_LABEL_SELECT } from "../offer-labels";
import { evaluateSoldElsewhereReadiness, isSetSoldElsewhere } from "../offer-needs-action-remedy";
import { isListedState } from "../offer-listing-drift";
import { offersDueForPriceReview } from "../price-review-store";
import {
  PRICE_REVIEW_STATES,
  priceReviewReadIsFresh,
  priceReviewStatus,
  type PriceReviewReason,
} from "../price-review";
import type { ResolvedCatalogItemId } from "../listing-catalog-ids";
import type { ColnectEntryPeer } from "../colnect-offer-collisions";
import {
  COLNECT_PLATFORM_MODULE,
  hasListingModule,
  usesPlatformCatalogue,
  usesPlatformConditions,
} from "../platform-modules";
import { isPhotoReadinessBlocker, type ReadyBlocker } from "../offer-photo-readiness";
import type { TitleFallback } from "../offer-title-template";
import { evaluateListingTextLimits } from "../listing-text-limits";
import { readOfferPhotoReadinessMany, type OfferPhotoCoverState } from "../offer-photo-generation";
import type { OfferColnectMarket } from "../colnect-market-rules";
import { colnectPricingFacts } from "../pricing-facts";
import { outlyingStamps, setLikeStamps } from "../pricing-strategy";
import { offersInColnectState, type ListingColnectFacts, type ListingColnectFilter } from "../listing-colnect-filter";
import { catalogueMarket } from "../platform-module-registry";
import { platformItemsFor } from "./detail";
import { transitionVerb } from "./errors";
import { OFFER_LIST_ORDER_BY } from "./list";
import { offersPrintedTextGaps } from "./listing-texts";
import {
  LISTING_SETS_SELECT,
  resolveSetCatalogItemIds,
  listingBlockersFor,
  loadColnectEntryPeersForSets,
  colnectSharedBlockers,
  NO_COVERS,
  photoGateOf,
} from "./ready-blockers";
import { OFFER_SETS_ORDER_BY, orderedItems } from "./set-rows";

// The Prepare (Listing) screen's reads (#1894, #2811): its rows a page at a time, with the price
// table's figures, the ready gate and the Colnect state of each, and the tabs' counts. Reads only;
// the screen's price and publish actions are in `listing-actions.ts`. Split out of `offers.ts` (#3301).

/** One picture on a Prepare row (#1894): a generated listing image once the offer has any, and until
 *  then each copy's own first photo — the stamps the price is being set for. */
export interface PreparePicture {
  photoId: string;
  label: string;
}

/**
 * One `preparing` offer as the Prepare screen lists it (#1894): what it holds, the price table's
 * figures (#1829/#1839/#1843) read by the same computation the offer's own screen reads, its stated
 * price, and what still stands between it and Ready.
 */
/** What a Prepare row's price table says of its sets' cost beside the figure (#1736, #2333): whether it
 *  leans on an estimate or includes opening values, and the copies it is still missing, by why. */
export interface PrepareSetsTotals {
  setCount: number;
  /** The copies on the offer's sets, held or not — a cost with none says *no copies* (#2436). */
  copyCount: number;
  costEstimated: boolean;
  costOpening: boolean;
  costGaps: CostGaps;
}

export interface PrepareOffer {
  id: string;
  offerNo: number;
  /** `preparing`, or `ready` on the Listing screen's Ready tab (#2811) and a post's Ready lots. */
  state: OfferState;
  /** The listing URL already recorded, which *Publish…* starts from (#399). */
  url: string | null;
  /** The listing photos are being rendered right now (#311) — the row is asked again until done. */
  photosRendering: boolean;
  /** The stored listing title, or null — the row composes `name ?? label` (#1024). */
  name: string | null;
  label: string;
  platformId: string;
  platformName: string;
  facebookGroupId: string | null;
  facebookGroupName: string | null;
  listingType: OfferListingType;
  /** The asking price of a quick buy; `0.00` while it has none. */
  price: string;
  /** What an auction opens at — the figure the seller states on one (#449); null when unset. */
  startingPrice: string | null;
  currency: string;
  baseCurrency: string;
  setCount: number;
  itemCount: number;
  platformMinimumPrice: string | null;
  suggestedPrice: string | null;
  suggestedEstimate: OfferPriceFigureSummary["suggestedEstimate"];
  /** No Estimated, but some set is partial (#3047): what its stamps with an estimate come to. */
  estimatePartial: OfferPriceFigureSummary["estimatePartial"];
  /** Copies with no catalogue price (#3052) — while any, no pricing strategy prices the offer. */
  noCataloguePriceCount: number;
  catalogNames: string[];
  catalogPrice: string | null;
  catalogUnpricedSets: number;
  catalogFaultReducedCount: number;
  /** Copies behind the catalogue figure read from an older catalogue edition (#3070), of how many. */
  catalogOlderEditionCount: number;
  catalogPricedCopies: number;
  catalogFullPrice: string | null;
  marketPrice: { amount: string; valuedSets: number; copies: number; noEvidenceCopies: number } | null;
  marketUnconvertible: boolean;
  /** Market brought to today by the price trend (#2461); null when no trend applies. */
  marketTrendPrice: OfferPriceFigureSummary["marketTrendPrice"];
  costPrice: string | null;
  costUnconvertible: boolean;
  setsTotals: PrepareSetsTotals;
  pictures: PreparePicture[];
  /** {@link pictures} are the offer's generated listing images rather than the copies' photos. */
  picturesGenerated: boolean;
  /** The ready gate's reasons (#418), the same evaluation the offer's own screen disables **Mark
   *  ready** on — the photo half included, which *Mark ready* fixes by generating (#1893). The
   *  missing price is the screen's own to say, from the price it shows. */
  readyBlockers: ReadyBlocker[];
  readyAfterPhotos: boolean;
  readyAfterPhotosRefusal: string | null;
  /** The covers as the offer's Photos card counts them (#1665) — whether a Ready lot of a post offers
   *  its walk (#2114). */
  covers: OfferPhotoCoverState;
  /** Every copy the offer holds, set by set in the offer's own order — the order the row's expanded
   *  copies are drawn in (#1941). */
  itemIds: string[];
  /** The conditions those copies are in, each with its count, in dictionary order (#1941). */
  conditions: OfferConditionCount[];
  /** The entity translations missing behind the title, in the platform's listing language — only
   *  while the title follows its template ({@link offersPrintedTextGaps}); a hand-written title
   *  holds none of the template's names (#1941). */
  titleTranslations: { language: string | null; gaps: TitleFallback[] };
  /** The Colnect market card's content (#2454), on an offer on Colnect only — what the row's market
   *  line is drawn from (#2808). Nothing is read for it: a read is the collector's to ask for. */
  colnectMarket: OfferColnectMarket | null;
  /** Colnect's market page for the offer's first stamp linked to Colnect, in the offer's condition
   *  (#2848) — a row's quick way there, opened by the collector's click only. */
  colnectMarketUrl: string | null;
  /** How many rows the offer's Items card has (`stamp × condition`, #423) — 0 where the platform
   *  lists by category or the offer holds nothing, and the row then offers no Items window (#2810). */
  platformItemCount: number;
  /** The ancestors whose Colnect item some of the offer's stamps are listed under **as their parent
   *  item** (#3053), named once each — the row's chip *Colnect: parent item*. Empty on most offers. */
  colnectParentItems: string[];
  /** The price review (#3046): which strategy set the current price (null: typed, or set before
   *  strategies were remembered), the two dates, and — on a live Colnect offer whose platform has a
   *  period — whether it is due and whether its Colnect read is fresh enough to review on. */
  pricing: PrepareOfferPricingRecord;
}

/** What a Listing row knows of how its price was set and reviewed (#3046). */
export interface PrepareOfferPricingRecord {
  strategyId: string | null;
  strategyName: string | null;
  /** ISO; when the stated price last changed, else the listing date, else creation. */
  priceSetAt: string;
  priceReviewedAt: string | null;
  /** The platform's significance threshold in %; null counts every move. */
  thresholdPct: number | null;
  /** The live listing no longer matches the offer (#542) — an update is already waiting. */
  listingOutOfDate: boolean;
  /** Null unless the offer is live on Colnect and its platform has a review period. */
  review: {
    due: boolean;
    reason: PriceReviewReason | null;
    /** ISO; since when it is due. */
    dueSince: string | null;
    /** ISO; when the period runs out. */
    periodDueAt: string | null;
    /** The stored Colnect read is late enough to review on. */
    readFresh: boolean;
  } | null;
}

export interface PrepareOfferFilters {
  platformId?: string;
  facebookGroupId?: string;
  /** The area selection, already expanded to its subtree on the client (`resolveAreaFilterIds`). An
   *  offer matches when **every** copy's stamp is filed in it — the bulk listing workspace's rule
   *  (#322), so a narrowed sitting never holds a listing that is half from somewhere else. */
  areaIds?: string[];
  /** Only offers whose stated price is not set yet. */
  noPrice?: boolean;
  /** Only offers every stamp of which has its catalogue item-ID (`linked`), or those with a stamp
   *  still without one (`missing`) — the ready gate's `missing-catalog-id`, the row's *N unlinked*
   *  chip (#2810). */
  links?: "linked" | "missing";
  /** Only offers on Colnect whose Colnect price is in this state (#3041) — the state a pricing
   *  strategy reads (`colnectPricingFacts`), asked of every offer the other filters hold. */
  colnect?: ListingColnectFilter;
  /** Which states the page holds (#2811): the Listing screen's Preparing / Ready / Both tabs.
   *  `preparing` alone when not given — the Prepare screen's own question. */
  states?: readonly OfferState[];
  /** The *Price review* tab (#3046): the live Colnect offers due for a price review — the states
   *  are then the live ones. `reason` narrows to why they are due, `read` to whether their Colnect
   *  read is fresh enough to review on. Overrides `states` and `listable`. */
  review?: { reason?: PriceReviewReason; read?: "fresh" | "stale" };
  /** The *Ready for listing* tab (#2822): the Ready offers and the Preparing ones that could be
   *  listed now ({@link offersListableNow}). Overrides `states`. */
  listable?: boolean;
  /** The rail's year value (`list-area-year-filter.ts`: one year, `none`, or a span). An offer matches
   *  when **every** copy's stamp is of it — the bulk listing workspace's rule (#322), like the area. */
  year?: string;
  offset?: number;
  pageSize?: number;
}

/** The states the Listing screen shows (#2811): what is still being prepared and what is ready to post. */
export type PrepareListState = "preparing" | "ready";
export const PREPARE_LIST_STATES: readonly PrepareListState[] = ["preparing", "ready"];

/** How many offers a Prepare page holds — what one screen shows. */
const PREPARE_PAGE_SIZE = 25;

const PREPARE_SETS_SELECT = {
  ...LISTING_SETS_SELECT,
  items: {
    select: {
      ...LISTING_SETS_SELECT.items.select,
      item: {
        select: {
          ...LISTING_SETS_SELECT.items.select.item.select,
          // The COST (#1736): whether the copy's cost is still pending on an open lot.
          costBasis: true,
          lotId: true,
          lot: { select: { status: true, price: true, purchase: { select: { kind: true } } } },
          disposedAt: true,
          deliveryState: true,
          // The row's pictures until the offer has generated images of its own.
          photos: { select: { id: true, role: true, sortOrder: true } },
          // The row's condition chips (#1941), in the dictionary's order.
          condition: { select: { name: true, abbreviation: true, sortOrder: true } },
          // A copy that is one of several candidates (#1651) is labelled by them.
          candidates: { select: { stampId: true, stamp: STAMP_LABEL_SELECT.stamp } },
        },
      },
    },
  },
} as const;

const PREPARE_OFFER_SELECT = {
  id: true,
  offerNo: true,
  name: true,
  // The two long texts, for the platform's caps (#636) — part of the ready gate.
  description: true,
  privateNote: true,
  platformId: true,
  facebookGroupId: true,
  facebookGroup: { select: { name: true } },
  listingType: true,
  price: true,
  startingPrice: true,
  currency: true,
  readyAfterPhotosAt: true,
  readyAfterPhotosRefusal: true,
  state: true,
  url: true,
  photoGeneration: { select: { status: true } },
  // The last Colnect market read (#2454), drawn on the row (#2808).
  colnectMarketRead: true,
  colnectMarketReadAt: true,
  // The price review (#3046).
  priceSetAt: true,
  priceReviewedAt: true,
  listingDate: true,
  createdAt: true,
  listingContentChangedAt: true,
  pricingStrategy: { select: { id: true, name: true, definitionChangedAt: true } },
  platform: {
    select: {
      name: true,
      platformModule: true,
      minimumPrice: true,
      marketPriceStep: true,
      priceReviewDays: true,
      priceReviewThresholdPct: true,
      maxTitleLength: true,
      maxDescriptionLength: true,
      maxPrivateNoteLength: true,
    },
  },
  photoEntries: { select: { photoId: true, side: true }, orderBy: { sortOrder: "asc" } },
  sets: { select: PREPARE_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
} satisfies Prisma.OfferSelect;

type PrepareOfferRow = Prisma.OfferGetPayload<{ select: typeof PREPARE_OFFER_SELECT }>;

/** The Prepare screen's `where`: the collection's offers in the asked states (`preparing` unless the
 *  Listing screen asks for Ready too, #2811), narrowed by its filters. */
function prepareOfferWhere(collectionId: string, filters: PrepareOfferFilters): Prisma.OfferWhereInput {
  const and: Prisma.OfferWhereInput[] = [];
  if (filters.areaIds?.length) {
    const inArea = { stampAreaLinks: { some: { collectionAreaId: { in: filters.areaIds } } } };
    // Every copy inside the selection, and at least one copy — an empty offer is in no area.
    and.push(
      { sets: { some: { items: { some: {} } } } },
      { sets: { every: { items: { every: { item: { stamp: inArea } } } } } }
    );
  }
  if (filters.noPrice) {
    // The figure the seller states (#449): a quick buy's asking price, an auction's starting price.
    and.push({
      OR: [
        { listingType: { not: "auction" }, price: { lte: 0 } },
        { listingType: "auction", OR: [{ startingPrice: null }, { startingPrice: { lte: 0 } }] },
      ],
    });
  }
  const year = readYearSelection(filters.year);
  if (year.kind === "numbers") {
    // Every copy in those numbers (#3822), with `not: null` for the reason the years below give.
    const key = numberKeyWhere(year.numbers);
    const stamp: Prisma.StampWhereInput = { primaryCatalogSortKey: key ? { not: null, ...key } : null };
    and.push(
      { sets: { some: { items: { some: {} } } } },
      { sets: { every: { items: { every: { item: { stamp } } } } } }
    );
  } else if (year.kind !== "all") {
    const issuedYear: Prisma.IntNullableFilter =
      year.kind === "none"
        ? { equals: null }
        : year.kind === "year"
          ? // `not: null` too: under `every`, a copy with no year must count as outside it, and a
            // bare comparison with NULL is neither true nor false.
            { equals: year.year, not: null }
          : {
              not: null,
              ...(year.from !== null ? { gte: year.from } : {}),
              ...(year.to !== null ? { lte: year.to } : {}),
            };
    // Every copy of that year, and at least one copy — an empty offer has no year.
    and.push(
      { sets: { some: { items: { some: {} } } } },
      { sets: { every: { items: { every: { item: { stamp: { issuedYear } } } } } } }
    );
  }
  const states = filters.states?.length ? filters.states : (["preparing"] as const);
  return {
    collectionId,
    state: { in: [...states] },
    ...(filters.platformId ? { platformId: filters.platformId } : {}),
    ...(filters.facebookGroupId ? { facebookGroupId: filters.facebookGroupId } : {}),
    ...(and.length > 0 ? { AND: and } : {}),
  };
}

/**
 * The collection's `preparing` offers for the Prepare screen (#1894), a page at a time, in the
 * Offers list's own order.
 *
 * Paginated rather than read whole like the bulk listing workspace's `ready` batch (#322): a bulk
 * generation (#1287) leaves hundreds of offers in Preparing, and every row here costs a valuation and
 * a photo-plan read.
 */
export async function listPreparingOffers(
  ownerId: string,
  collectionId: string,
  filters: PrepareOfferFilters = {}
): Promise<{
  items: PrepareOffer[];
  nextCursor: string | null;
  counts?: PrepareStateCounts;
  yearFacets?: ListingYearFacet[];
  numberFacets?: NumberFacets;
}> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? PREPARE_PAGE_SIZE;
  const offset = filters.offset ?? 0;
  // Every filter but the state, so the first page can count each tab (#2811); and every filter but
  // the year, so it can count the year rail's facets (#2814) — each facet drops its own dimension.
  // The Price review tab (#3046) holds live offers, every other tab offers being prepared.
  const review = filters.review;
  const allStates: readonly OfferState[] = review ? PRICE_REVIEW_STATES : PREPARE_LIST_STATES;
  const noYear = prepareOfferWhere(collectionId, { ...filters, year: undefined, states: allStates });
  let links: Prisma.OfferWhereInput = {};
  if (filters.links) {
    const missing = await offersMissingCatalogIds(collectionId, noYear);
    links = { id: filters.links === "missing" ? { in: [...missing] } : { notIn: [...missing] } };
  }
  // The Colnect price state (#3041), like the links: not a column, so asked of every offer the other
  // filters hold, and narrowed to by id.
  if (filters.colnect) {
    const states = await offersColnectStates(collectionId, { AND: [noYear, links] });
    links = { AND: [links, { id: { in: offersInColnectState(states, filters.colnect) } }] };
  }
  const anyState: Prisma.OfferWhereInput = {
    AND: [prepareOfferWhere(collectionId, { ...filters, states: allStates }), links],
  };
  const states = filters.states?.length ? filters.states : (["preparing"] as const);
  // The offers due for a price review under the filters (#3046): its tab's rows, and its count.
  const due = review ? await offersDueForPriceReview(collectionId, { AND: [noYear, links] }) : null;
  // Ready for listing (#2822): Ready, or Preparing with nothing but the photos in the way. Asked
  // without the year so the rail's facets can count over the same set.
  // A Ready offer one of whose stamps has lost its catalogue price since is not listable either (#3052).
  const readyWithoutPrice =
    !due && filters.listable
      ? await offersMissingCataloguePrice(collectionId, { AND: [noYear, links, { state: "ready" }] })
      : new Set<string>();
  const inTab: Prisma.OfferWhereInput = due
    ? {
        id: {
          in: [...due]
            .filter(
              ([, d]) =>
                (!review?.reason || d.reason === review.reason) &&
                (!review?.read || d.readFresh === (review.read === "fresh"))
            )
            .map(([id]) => id),
        },
      }
    : filters.listable
    ? {
        OR: [
          { state: "ready", id: { notIn: [...readyWithoutPrice] } },
          {
            id: {
              in: [...(await offersListableNow(collectionId, { AND: [noYear, links, { state: "preparing" }] }))],
            },
          },
        ],
      }
    : { state: { in: [...states] } };
  const where: Prisma.OfferWhereInput = { AND: [anyState, inTab] };
  // On the Price review tab the other tabs are counted under the filters that are columns — the
  // links and Colnect-price narrowings were worked out over the live offers — and off it, the
  // review is counted the same way (#3046).
  const listingAny: Prisma.OfferWhereInput = review
    ? prepareOfferWhere(collectionId, { ...filters, states: PREPARE_LIST_STATES })
    : anyState;
  const db = collectionDb(collectionId);
  // Side by side: none of the three needs another's answer.
  const [facets, counts, rows] = await Promise.all([
    offset === 0
      ? db.offer
          .findMany({
            where: { AND: [noYear, links, inTab] },
            select: { sets: { select: { items: { select: { item: { select: { stamp: { select: { issuedYear: true, primaryCatalogSortKey: true } } } } } } } } },
          })
          .then((offers) => {
            const stamps = offers.map((o) => o.sets.flatMap((set) => set.items.map((li) => li.item.stamp)));
            return {
              yearFacets: listingYearFacets(stamps.map((of) => of.map((s) => s.issuedYear))),
              numberFacets: numberFacetsOf(
                stamps.map((of) => ({ places: of.map((s) => placeOfKey(s.primaryCatalogSortKey)) })),
                { whole: true }
              ),
            };
          })
      : undefined,
    offset === 0
      ? Promise.all([
          db.offer.groupBy({ by: ["state"], where: listingAny, _count: { _all: true } }),
          filters.listable ? db.offer.count({ where }) : undefined,
          due ??
            offersDueForPriceReview(
              collectionId,
              prepareOfferWhere(collectionId, { ...filters, states: PRICE_REVIEW_STATES })
            ),
        ]).then(([groups, listable, reviewed]) => {
          const of = (state: PrepareListState) => groups.find((g) => g.state === state)?._count._all ?? 0;
          return {
            preparing: of("preparing"),
            ready: of("ready"),
            ...(listable === undefined ? {} : { listable }),
            review: reviewed.size,
          };
        })
      : undefined,
    db.offer.findMany({
      where,
      orderBy: OFFER_LIST_ORDER_BY,
      take: pageSize + 1,
      skip: offset,
      select: PREPARE_OFFER_SELECT,
    }),
  ]);
  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;
  return {
    items: await buildPrepareOffers(ownerId, collectionId, baseCurrency, page),
    nextCursor: hasMore ? String(offset + pageSize) : null,
    ...(counts ? { counts } : {}),
    ...facets,
  };
}

/** How many offers each Listing tab holds under the other filters (#2811), on the first page only. */
export interface PrepareStateCounts {
  preparing: number;
  ready: number;
  /** The *Ready for listing* tab's count (#2822) — only while that tab is open, since it reads every
   *  Preparing offer's gate. */
  listable?: number;
  /** The *Price review* tab's count (#3046): live Colnect offers due for a price review. */
  review: number;
}

/**
 * Which of these offers have a stamp without its catalogue item-ID (#2810) — the ready gate's
 * `missing-catalog-id`, asked of every offer the filter holds rather than of a page, because whether
 * an offer is linked is not a column: it is the #616 derivation (an umbrella listed under its
 * cheapest variant) over its copies. Only the sets are read, never a valuation, so this stays cheap
 * across the few hundred offers a Preparing list holds.
 */
async function offersMissingCatalogIds(collectionId: string, where: Prisma.OfferWhereInput): Promise<Set<string>> {
  const offers = await collectionDb(collectionId).offer.findMany({
    where,
    select: {
      id: true,
      platform: { select: { platformModule: true } },
      sets: { select: LISTING_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const listed = offers.filter((o) => usesPlatformCatalogue(o.platform.platformModule));
  if (listed.length === 0) return new Set();
  const catalogue = await catalogueMarket();
  const [labeller, conditionMap] = await Promise.all([
    makeOfferLabeller(collectionId),
    catalogue.loadConditionMap(collectionId),
  ]);
  const missing = new Set<string>();
  const byModule = new Map<string | null, typeof listed>();
  for (const offer of listed) {
    const key = offer.platform.platformModule;
    byModule.set(key, [...(byModule.get(key) ?? []), offer]);
  }
  for (const [platformModule, moduleOffers] of byModule) {
    const catalogIds = await resolveSetCatalogItemIds(
      collectionId,
      moduleOffers.flatMap((o) => o.sets),
      platformModule,
      labeller
    );
    for (const offer of moduleOffers) {
      const blockers = listingBlockersFor(offer.sets, platformModule, labeller, conditionMap, catalogIds, "ready");
      if (blockers.some((b) => b.code === "missing-catalog-id")) missing.add(offer.id);
    }
  }
  return missing;
}

/**
 * The Colnect state of each of these offers that is on Colnect (#3041), keyed by id — what its
 * Listing row's Colnect column says and what a pricing strategy reads (`colnectPricingFacts`), from
 * the same parts the row is built from: the items each stamp is listed under, the ready gate's two
 * link reasons and the stored read. Only the sets and the read are loaded, never a valuation, as
 * {@link offersMissingCatalogIds} does.
 */
async function offersColnectStates(
  collectionId: string,
  where: Prisma.OfferWhereInput
): Promise<Map<string, ListingColnectFacts>> {
  const offers = await collectionDb(collectionId).offer.findMany({
    where: { AND: [where, { platform: { platformModule: COLNECT_PLATFORM_MODULE } }] },
    select: {
      id: true,
      currency: true,
      colnectMarketRead: true,
      colnectMarketReadAt: true,
      platform: { select: { marketPriceStep: true } },
      sets: { select: LISTING_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const states = new Map<string, ListingColnectFacts>();
  if (offers.length === 0) return states;
  const catalogue = await catalogueMarket();
  const [labeller, conditionMap] = await Promise.all([
    makeOfferLabeller(collectionId),
    catalogue.loadConditionMap(collectionId),
  ]);
  const catalogIds = await resolveSetCatalogItemIds(
    collectionId,
    offers.flatMap((o) => o.sets),
    COLNECT_PLATFORM_MODULE,
    labeller
  );
  const inputs = offers.map((offer) => ({
    offer,
    input: {
      platformItems: platformItemsFor(offer.sets, labeller, conditionMap, catalogIds, catalogue),
      read: offer.colnectMarketRead,
      readAt: offer.colnectMarketReadAt,
      step: offer.platform.marketPriceStep?.toFixed(2) ?? null,
      currency: offer.currency,
    },
  }));
  const names = inputs.some(({ input }) => catalogue.needsConditionNames(input))
    ? await catalogue.loadConditionNamesByGrade(collectionId)
    : new Map<string, string[]>();
  for (const { offer, input } of inputs) {
    const blockers = listingBlockersFor(offer.sets, COLNECT_PLATFORM_MODULE, labeller, conditionMap, catalogIds, "ready");
    const facts = colnectPricingFacts(catalogue.buildOfferMarket(input, names), blockers);
    // The row's *lowest is an outlier* chip (#3039), at its default threshold, and its *may be a set*
    // chip (#3085) — each only while the collector has not settled it.
    states.set(offer.id, {
      state: facts.state,
      outlier: outlyingStamps({ colnectStamps: facts.stamps }).length > 0,
      setLike: setLikeStamps({ colnectStamps: facts.stamps }).length > 0,
    });
  }
  return states;
}

/** A Prepare row's ready gate (#311/#636/#1665/#1805), from its parts — one assembly for the row
 *  ({@link buildPrepareOffers}) and for the *Ready for listing* tab ({@link offersListableNow}), so
 *  the tab never holds a row whose own chips say something is missing. */
function prepareReadyBlockers(parts: {
  listing: ReadyBlocker[];
  text: ReadyBlocker[];
  photos: ReadyBlocker[];
  soldElsewhereSets: number;
}): ReadyBlocker[] {
  return [
    ...parts.listing,
    ...parts.text,
    ...parts.photos,
    ...evaluateSoldElsewhereReadiness(parts.soldElsewhereSets, transitionVerb("ready")),
  ];
}

/** Which of these offers hold a stamp with no catalogue price (#3052) — kept off *Ready for listing*
 *  even when already Ready. Asked, as the ready gate asks it, only on a platform with a listing
 *  module. Reads the copies' ids and their valuation, nothing else. */
async function offersMissingCataloguePrice(collectionId: string, where: Prisma.OfferWhereInput): Promise<Set<string>> {
  const offers = (
    await collectionDb(collectionId).offer.findMany({
      where,
      select: {
        id: true,
        platform: { select: { platformModule: true } },
        sets: { select: { items: { select: { itemId: true } } } },
      },
    })
  ).filter((o) => hasListingModule(o.platform.platformModule));
  const itemsOf = (o: (typeof offers)[number]) => o.sets.flatMap((s) => s.items.map((li) => li.itemId));
  const unpriced = await copiesWithoutCataloguePrice(collectionId, offers.flatMap(itemsOf));
  return new Set(offers.filter((o) => itemsOf(o).some((id) => unpriced.has(id))).map((o) => o.id));
}

/** What {@link offersListableNow} reads of an offer: the gate's inputs and nothing a valuation needs. */
const LISTABLE_OFFER_SELECT = {
  id: true,
  name: true,
  description: true,
  privateNote: true,
  listingType: true,
  price: true,
  startingPrice: true,
  platform: {
    select: { platformModule: true, maxTitleLength: true, maxDescriptionLength: true, maxPrivateNoteLength: true },
  },
  sets: { select: LISTING_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
} satisfies Prisma.OfferSelect;

/**
 * Which of these `preparing` offers could be listed now (#2822): priced, and nothing in their ready
 * gate but the photos — what makes a Listing row's own *List on …* go ahead, since a listing started
 * from Preparing makes the photos and marks the offer ready itself (#554/#727). The *Ready for
 * listing* tab is these and the Ready offers (the owner, 2026-12-06).
 *
 * Asked of every offer the filter holds, as {@link offersMissingCatalogIds} is, so it reads the gate's
 * inputs only: the sets, the texts, the photo plans in one batch (#2222) and the copies' sales.
 */
async function offersListableNow(collectionId: string, where: Prisma.OfferWhereInput): Promise<Set<string>> {
  const all = await collectionDb(collectionId).offer.findMany({ where, select: LISTABLE_OFFER_SELECT });
  // The price first: it costs nothing to ask, and an unpriced offer needs no other read.
  const offers = all.filter((o) =>
    pricingReadyFor(o.listingType as OfferListingType, "ready", o.price.toFixed(2), o.startingPrice?.toFixed(2) ?? null)
  );
  if (offers.length === 0) return new Set();
  const itemIds = offers.flatMap((o) => o.sets.flatMap((s) => s.items.map((li) => li.itemId)));
  const graded = offers.some((o) => usesPlatformConditions(o.platform.platformModule)) ? await catalogueMarket() : null;
  const [labeller, conditionMap, readiness, soldRows] = await Promise.all([
    makeOfferLabeller(collectionId),
    graded ? graded.loadConditionMap(collectionId) : Promise.resolve(new Map<string, string>()),
    readOfferPhotoReadinessMany(collectionId, offers.map((o) => o.id)),
    itemIds.length > 0
      ? collectionDb(collectionId).saleLineItem.findMany({
          where: { itemId: { in: itemIds } },
          select: { itemId: true, saleLine: { select: { offerSetId: true } } },
        })
      : Promise.resolve([]),
  ]);
  const soldVia = new Map(soldRows.map((r) => [r.itemId, r.saleLine.offerSetId]));
  const catalogIds = new Map<string, ResolvedCatalogItemId>();
  const byModule = new Map<string | null, typeof offers>();
  for (const offer of offers) {
    const key = offer.platform.platformModule;
    byModule.set(key, [...(byModule.get(key) ?? []), offer]);
  }
  for (const [platformModule, moduleOffers] of byModule) {
    if (!hasListingModule(platformModule)) continue;
    const resolved = await resolveSetCatalogItemIds(
      collectionId,
      moduleOffers.flatMap((o) => o.sets),
      platformModule,
      labeller
    );
    for (const [itemId, value] of resolved) catalogIds.set(itemId, value);
  }
  // A taken Colnect entry (#3055) keeps an offer out of the tab, as it keeps it from being listed.
  const colnectOffers = offers.filter((o) => o.platform.platformModule === COLNECT_PLATFORM_MODULE);
  const entryPeers =
    colnectOffers.length > 0
      ? await loadColnectEntryPeersForSets(collectionId, colnectOffers.flatMap((o) => o.sets))
      : new Map<string, ColnectEntryPeer[]>();
  const listable = new Set<string>();
  for (const offer of offers) {
    const blockers = prepareReadyBlockers({
      listing: [
        ...listingBlockersFor(offer.sets, offer.platform.platformModule, labeller, conditionMap, catalogIds, "ready"),
        ...colnectSharedBlockers(entryPeers, offer.id, offer.platform.platformModule),
      ],
      text: evaluateListingTextLimits(offer, {
        maxTitleLength: offer.platform.maxTitleLength,
        maxDescriptionLength: offer.platform.maxDescriptionLength,
        maxPrivateNoteLength: offer.platform.maxPrivateNoteLength,
      }),
      photos: photoGateOf(readiness.get(offer.id)).blockers,
      soldElsewhereSets: offer.sets.filter((s) =>
        isSetSoldElsewhere(
          { id: s.id, sold: s.saleLines.length > 0, itemIds: s.items.map((li) => li.itemId) },
          soldVia
        )
      ).length,
    });
    if (blockers.every(isPhotoReadinessBlocker)) listable.add(offer.id);
  }
  return listable;
}

/** The given offers as Prepare rows, in the order asked — only those still in `states` (`preparing`
 *  unless asked otherwise) in the collection. What the bulk *Use estimated price* re-reads, so it
 *  writes the figure the server computes now rather than one a screen was holding; and what a
 *  Facebook post's screen reads its lots through while the post is not up (#2031), Ready lots
 *  included, since a Ready lot is still repriced there. */
export async function readPrepareOffers(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[],
  states: readonly OfferState[] = ["preparing"]
): Promise<PrepareOffer[]> {
  if (offerIds.length === 0) return [];
  const { baseCurrency } = await collectionDb(collectionId).collection.findUniqueOrThrow({
    where: { id: collectionId },
    select: { baseCurrency: true },
  });
  const rows = await collectionDb(collectionId).offer.findMany({
    where: { id: { in: [...offerIds] }, collectionId, state: { in: [...states] } },
    select: PREPARE_OFFER_SELECT,
  });
  const order = new Map(offerIds.map((id, i) => [id, i]));
  rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return buildPrepareOffers(ownerId, collectionId, baseCurrency, rows);
}

/**
 * The given offers as the Listing screen's rows, as they stand now (#3398) — those still preparing or
 * ready; an offer that has left both (listed, deleted) is simply absent, which is how the screen
 * learns that its row is gone. What a step of a run on the screen reads back instead of the whole
 * list: a row costs its own valuation and gate, never the list's narrowings or counts. Owner-checked
 * here, since {@link readPrepareOffers} leaves that to its callers; the route caps how many are asked.
 */
export async function readListingRows(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[]
): Promise<PrepareOffer[]> {
  await assertCollectionOwner(ownerId, collectionId);
  return readPrepareOffers(ownerId, collectionId, offerIds, PREPARE_LIST_STATES);
}

/**
 * A Listing row's Colnect market as it stands, read after a kept read (#3088) — in **any open state**,
 * since the Listing screen reads Colnect for Ready rows and for the Price review tab's live ones, not
 * only Preparing ones. Null only for an offer that is not open or not on Colnect.
 */
export async function readListingRowColnectMarket(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferColnectMarket | null> {
  const [row] = await readPrepareOffers(ownerId, collectionId, [offerId], OPEN_OFFER_STATES);
  return row?.colnectMarket ?? null;
}

/**
 * Prepare rows over a page of offers, every lookup asked **once for the page** — the holdings,
 * estimates and COST estimates keyed by set across every offer, the item-ID derivation per platform
 * module, the condition map, the rates per currency, and the photo plans (#2222).
 *
 * The price table's figures come from {@link offerPriceFigures}, the function the offer's own screen
 * reads, and the ready gate is assembled from the same parts {@link getOfferDetail} assembles it from,
 * so a row cannot say something the offer's screen would not.
 */
async function buildPrepareOffers(
  ownerId: string,
  collectionId: string,
  baseCurrency: string,
  rows: PrepareOfferRow[]
): Promise<PrepareOffer[]> {
  if (rows.length === 0) return [];
  const now = new Date();
  const allSets = rows.flatMap((row) => row.sets);
  const allIds = allSets.flatMap((s) => s.items.map((li) => li.itemId));

  // Copies whose cost is still pending (#1736), exactly as the offer's own screen picks them — an
  // opening balance that is still open included (#2437).
  const pendingCopies = allSets.flatMap((s) =>
    s.items
      .filter((li) => isHeld(li.item))
      .map((li) => ({
        id: li.itemId,
        openingBalance: lotIsOpeningBalance(li.item.lot),
        costBasis: li.item.costBasis == null ? null : li.item.costBasis.toString(),
        lotId: li.item.lotId,
        ...lotCostInputs(li.item.lot),
      }))
      .filter((c) => resolveCostBasis(c).state === "pending")
  );
  const setGroups = allSets.map((s) => ({ key: s.id, itemIds: s.items.map((li) => li.itemId) }));
  const anyConditions = rows.some((row) => usesPlatformConditions(row.platform.platformModule));
  const colnectRows = rows.filter((row) => row.platform.platformModule === COLNECT_PLATFORM_MODULE);
  const catalogue = await catalogueMarket();
  const [
    labeller,
    holdingsBySet,
    costEstimates,
    estimatesBySet,
    trendsBySet,
    conditionMap,
    soldRows,
    titleGaps,
    readiness,
    entryPeers,
  ] = await Promise.all([
    makeOfferLabeller(collectionId),
    getHoldingsValuationByGroup(collectionId, setGroups),
    loadCostEstimates(collectionId, pendingCopies),
    estimateCopiesByGroup(collectionId, setGroups),
    // Market trend (#2461): the copies' results brought to today by their stamps' price trend.
    marketTrendCopiesByGroup(collectionId, setGroups),
    anyConditions ? catalogue.loadConditionMap(collectionId) : Promise.resolve(new Map<string, string>()),
    // Which copies sold, and through which set (#1876).
    allIds.length > 0
      ? collectionDb(collectionId).saleLineItem.findMany({
          where: { itemId: { in: allIds } },
          select: { itemId: true, saleLine: { select: { offerSetId: true } } },
        })
      : Promise.resolve([]),
    // The translations the title is missing (#1941), the question a Facebook post asks of its lots
    // (#1889) — once for the page, one copy read per listing language.
    offersPrintedTextGaps(ownerId, collectionId, new Map(rows.map((row) => [row.id, ["name"] as const]))),
    // The photo half of the ready gate (#311) and the covers (#1665), every row's in one read (#2222).
    readOfferPhotoReadinessMany(collectionId, rows.map((row) => row.id)),
    // Colnect ID taken by #N (#3055): one read for the page, over the Colnect offers that could share
    // an entry with its rows — never every Colnect offer of the collection (#3397).
    colnectRows.length > 0
      ? loadColnectEntryPeersForSets(collectionId, colnectRows.flatMap((row) => row.sets))
      : Promise.resolve(new Map<string, ColnectEntryPeer[]>()),
  ]);
  const photoGates = new Map(rows.map((row) => [row.id, photoGateOf(readiness.get(row.id))]));
  const pendingOpening = new Map(pendingCopies.map((c) => [c.id, c.openingBalance]));
  const soldVia = new Map(soldRows.map((r) => [r.itemId, r.saleLine.offerSetId]));

  // What each copy is listed under (#616), derived once per platform module across the page — the
  // module decides whether a catalogue is listed against at all (#493).
  const catalogIds = new Map<string, ResolvedCatalogItemId>();
  const byModule = new Map<string | null, PrepareOfferRow[]>();
  for (const row of rows) {
    const key = row.platform.platformModule;
    byModule.set(key, [...(byModule.get(key) ?? []), row]);
  }
  for (const [platformModule, moduleRows] of byModule) {
    if (!hasListingModule(platformModule)) continue;
    const resolved = await resolveSetCatalogItemIds(
      collectionId,
      moduleRows.flatMap((row) => row.sets),
      platformModule,
      labeller
    );
    for (const [itemId, value] of resolved) catalogIds.set(itemId, value);
  }
  // Copies with no catalogue price (#3052): no strategy prices an offer holding one, on any platform.
  // The ids above already carry it; the rest — offers on a platform with no listing module — are read.
  const noCataloguePrice = new Set(
    [...catalogIds].filter(([, value]) => value.noCataloguePrice).map(([itemId]) => itemId)
  );
  for (const itemId of await copiesWithoutCataloguePrice(
    collectionId,
    rows.flatMap((row) => row.sets.flatMap((s) => s.items.map((li) => li.itemId))).filter((id) => !catalogIds.has(id))
  )) {
    noCataloguePrice.add(itemId);
  }

  // base → offer currency, once per currency; null where no rate is known.
  const toOfferRates = new Map<string, number | null>();
  for (const currency of new Set(rows.map((row) => row.currency))) {
    if (currency === baseCurrency) {
      toOfferRates.set(currency, 1);
      continue;
    }
    try {
      toOfferRates.set(currency, (await getOrFetchRate(collectionId, baseCurrency, currency)).rate);
    } catch {
      toOfferRates.set(currency, null);
    }
  }

  // The Colnect market reads (#2808): each Colnect row's items and its last read, the condition names
  // loaded once for the page and only when a row has a read to draw.
  // The Items card's rows (#2810), on a platform that lists against a catalogue: the row counts them
  // and the Colnect market reads them.
  const platformItemsByRow = new Map(
    rows
      .filter((row) => hasListingModule(row.platform.platformModule))
      .map((row) => [row.id, platformItemsFor(row.sets, labeller, conditionMap, catalogIds, catalogue)])
  );
  const marketInputs = new Map(
    rows
      .filter((row) => row.platform.platformModule === COLNECT_PLATFORM_MODULE)
      .map((row) => [
        row.id,
        {
          platformItems: platformItemsByRow.get(row.id) ?? [],
          read: row.colnectMarketRead,
          readAt: row.colnectMarketReadAt,
          step: row.platform.marketPriceStep?.toFixed(2) ?? null,
          currency: row.currency,
        },
      ])
  );
  const marketNames = [...marketInputs.values()].some((input) => catalogue.needsConditionNames(input))
    ? await catalogue.loadConditionNamesByGrade(collectionId)
    : new Map<string, string[]>();

  return rows.map((row) => {
    const platformModule = row.platform.platformModule;
    const sets = row.sets.map((s) => {
      const items = orderedItems(s.items);
      const holdings = holdingsBySet.get(s.id)!;
      const parts = holdingsCostParts(holdings);
      const cost = offerSetCost(
        parts.known,
        items
          .filter((li) => pendingOpening.has(li.itemId))
          .map((li) => ({
            label: labeller.copyOf(li.item),
            estimate: costEstimates.get(li.itemId)?.amount ?? null,
            openingBalance: pendingOpening.get(li.itemId),
          })),
        parts.opening,
        notHeldCounts(items.map((li) => li.item))
      );
      const sold = s.saleLines.length > 0;
      const soldElsewhere = isSetSoldElsewhere({ id: s.id, sold, itemIds: items.map((li) => li.itemId) }, soldVia);
      return { id: s.id, items, holdings, cost, soldElsewhere };
    });
    const figures = offerPriceFigures(
      sets.map((s) => ({
        holdings: s.holdings,
        cost: s.cost,
        estimates: estimatesBySet.get(s.id)?.copies ?? [],
        unestimated: estimatesBySet.get(s.id)?.unestimated ?? 0,
        marketTrends: trendsBySet.get(s.id) ?? [],
      })),
      toOfferRates.get(row.currency) ?? null
    );
    const textBlockers = evaluateListingTextLimits(row, {
      maxTitleLength: row.platform.maxTitleLength,
      maxDescriptionLength: row.platform.maxDescriptionLength,
      maxPrivateNoteLength: row.platform.maxPrivateNoteLength,
    });

    // The generated images once there are any; until then each copy's first photo, front first.
    const generated = row.photoEntries.map((entry, i) => ({
      photoId: entry.photoId,
      label: `Image ${i + 1}${entry.side ? ` · ${entry.side}` : ""}`,
    }));
    const copyPictures = sets.flatMap((s) =>
      s.items.flatMap((li) => {
        const photo = li.item.photos.map((p) => ({ ...p, role: normalizeRole(p.role) })).sort(sortPhotos)[0];
        return photo ? [{ photoId: photo.id, label: labeller.copyOf(li.item) }] : [];
      })
    );

    return {
      id: row.id,
      offerNo: row.offerNo,
      name: row.name,
      label: labeller.offer(row.sets),
      state: row.state as OfferState,
      url: row.url,
      photosRendering: row.photoGeneration?.status === "queued" || row.photoGeneration?.status === "running",
      platformId: row.platformId,
      platformName: row.platform.name,
      facebookGroupId: row.facebookGroupId,
      facebookGroupName: row.facebookGroup?.name ?? null,
      listingType: normalizeListingType(row.listingType),
      price: row.price.toFixed(2),
      startingPrice: row.startingPrice?.toFixed(2) ?? null,
      currency: row.currency,
      baseCurrency,
      setCount: row.sets.length,
      itemCount: row.sets.reduce((n, s) => n + s.items.length, 0),
      platformMinimumPrice: row.platform.minimumPrice?.toFixed(2) ?? null,
      suggestedPrice: figures.suggestedPrice,
      suggestedEstimate: figures.suggestedEstimate,
      estimatePartial: figures.estimatePartial,
      catalogNames: figures.catalogNames,
      catalogPrice: figures.catalogPrice,
      catalogUnpricedSets: figures.catalogUnpricedSets,
      catalogFaultReducedCount: figures.catalogFaultReducedCount,
      catalogOlderEditionCount: figures.catalogOlderEditionCount,
      catalogPricedCopies: figures.catalogPricedCopies,
      catalogFullPrice: figures.catalogFullPrice,
      marketPrice: figures.marketPrice,
      marketUnconvertible: figures.marketUnconvertible,
      marketTrendPrice: figures.marketTrendPrice,
      costPrice: figures.costPrice,
      costUnconvertible: figures.costUnconvertible,
      setsTotals: {
        setCount: sets.length,
        copyCount: sets.reduce((n, s) => n + s.items.length, 0),
        costEstimated: sets.some((s) => s.cost.estimated),
        costOpening: sets.some((s) => s.cost.opening),
        costGaps: sumCostGaps(sets.map((s) => costGapsOf(s.cost))),
      },
      pictures: generated.length > 0 ? generated : copyPictures,
      picturesGenerated: generated.length > 0,
      noCataloguePriceCount: row.sets.reduce(
        (n, s) => n + s.items.filter((li) => noCataloguePrice.has(li.itemId)).length,
        0
      ),
      readyBlockers: prepareReadyBlockers({
        listing: [
          ...listingBlockersFor(row.sets, platformModule, labeller, conditionMap, catalogIds, "ready"),
          ...colnectSharedBlockers(entryPeers, row.id, platformModule),
        ],
        text: textBlockers,
        photos: photoGates.get(row.id)?.blockers ?? [],
        soldElsewhereSets: sets.filter((s) => s.soldElsewhere).length,
      }),
      readyAfterPhotos: row.readyAfterPhotosAt !== null,
      readyAfterPhotosRefusal: row.readyAfterPhotosRefusal,
      covers: photoGates.get(row.id)?.covers ?? NO_COVERS,
      itemIds: sets.flatMap((s) => s.items.map((li) => li.itemId)),
      conditions: offerConditionCounts(sets.flatMap((s) => s.items.map((li) => li.item))),
      titleTranslations: titleGaps.get(row.id) ?? { language: null, gaps: [] },
      colnectMarket: marketInputs.has(row.id) ? catalogue.buildOfferMarket(marketInputs.get(row.id)!, marketNames) : null,
      colnectMarketUrl:
        row.platform.platformModule === COLNECT_PLATFORM_MODULE
          ? (platformItemsByRow.get(row.id)?.find((i) => i.marketUrl)?.marketUrl ?? null)
          : null,
      platformItemCount: platformItemsByRow.get(row.id)?.length ?? 0,
      colnectParentItems: [
        ...new Set(
          (platformItemsByRow.get(row.id) ?? []).flatMap((i) => (i.colnectParentItem ? [i.colnectParentItem] : []))
        ),
      ],
      pricing: prepareOfferPricingRecord(row, now),
    };
  });
}

/** A Listing row's price record (#3046), off its own read — no query of its own. */
function prepareOfferPricingRecord(row: PrepareOfferRow, now: Date): PrepareOfferPricingRecord {
  const reviewable =
    row.platform.platformModule === COLNECT_PLATFORM_MODULE &&
    row.platform.priceReviewDays !== null &&
    (PRICE_REVIEW_STATES as readonly string[]).includes(row.state);
  const status = priceReviewStatus(
    {
      priceSetAt: row.priceSetAt,
      priceReviewedAt: row.priceReviewedAt,
      listingDate: row.listingDate,
      createdAt: row.createdAt,
      strategyChangedAt: row.pricingStrategy?.definitionChangedAt ?? null,
      periodDays: row.platform.priceReviewDays,
    },
    now
  );
  return {
    strategyId: row.pricingStrategy?.id ?? null,
    strategyName: row.pricingStrategy?.name ?? null,
    priceSetAt: (row.priceSetAt ?? row.listingDate ?? row.createdAt).toISOString(),
    priceReviewedAt: row.priceReviewedAt?.toISOString() ?? null,
    thresholdPct: row.platform.priceReviewThresholdPct !== null ? Number(row.platform.priceReviewThresholdPct) : null,
    listingOutOfDate: row.listingContentChangedAt !== null && isListedState(row.state as OfferState),
    review: reviewable
      ? {
          due: status.due,
          reason: status.reason,
          dueSince: status.dueSince?.toISOString() ?? null,
          periodDueAt: status.periodDueAt?.toISOString() ?? null,
          readFresh: priceReviewReadIsFresh(status, row.colnectMarketReadAt),
        }
      : null,
  };
}
