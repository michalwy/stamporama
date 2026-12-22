import "server-only";
import { searchTextFilter } from "../search-fields";
import { catalogVendorWhere } from "../catalog-search-scope";
import type { Prisma } from "@/generated/prisma/client";
import type { Decimal } from "@prisma/client/runtime/client";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { getOrFetchRates } from "../exchange-rates";
import type { BaseCurrency } from "../currencies";
import {
  type OfferState,
  isOfferState,
  auctionNeedsResolution,
  CLOSED_OFFER_STATES,
  flagsSoldElsewhere,
  type OfferListingType,
  normalizeListingType,
} from "../offer-rules";
import { makeOfferLabeller, type OfferLabeller } from "../offer-labels";
import { isSetSoldElsewhere, soldElsewhereRemoval } from "../offer-needs-action-remedy";
import { isListedState } from "../offer-listing-drift";
import { parseOfferAddressSearch, parseOfferNoOnlySearch } from "../offer-search";
import type { OfferSearchField } from "../offer-search-fields";
import { parseEntityNoSearch } from "../quick-jump";
import { offersDueForPriceReview } from "../price-review-store";
import { quickBuyRefreshDue } from "../offer-refresh-rules";
import {
  needsRefreshWhere,
  readRefreshThresholds,
  refreshThresholdFor,
  type RefreshThresholds,
} from "../offer-refresh";
import { assistantActsOn, offerAssistantFacts, type OfferAssistantFacts } from "../offer-assistant-runs";
import type { OfferSoldElsewhereFacts } from "../offer-fix-everything";
import {
  needsActionRows,
  needsActionCounts,
  LISTING_DRIFT_WHERE,
  listingDriftRows,
  type UnrecordedPlatformSale,
  unrecordedPlatformSales,
} from "./needs-action";
import { OFFER_SETS_ORDER_BY, OFFER_SETS_SELECT, type OfferSetRow } from "./set-rows";

// The offers list's read model (ADR-0013): one row per offer with its derived overlays, the list's
// `where` and order shared by every read that must agree with it, the paginated list, its counts,
// neighbours, platforms and filter counts, and the offers of one copy or stamp. Split out of
// `offers.ts` (#3301).

export interface OfferListItem {
  id: string;
  /** The offer's short per-collection number (#416/#432) — what the row prints and the quick-jump
   * box (#431) takes as `o 12`. */
  offerNo: number;
  /** The stored listing title (#209), or null when never generated. */
  name: string | null;
  /** Label derived from the offer's sets — the display fallback when `name` is null. */
  label: string;
  platformId: string;
  platformName: string;
  url: string | null;
  /** How this listing is sold (#449) — a quick buy at a stated price, or an auction. The row shows
   * it as a chip, because what its price *means* depends on it. */
  listingType: OfferListingType;
  /** The listing's current figure: the asking price of a quick buy, the standing bid of an auction
   * (#449). One field for both — it is the live number every list, conversion and comparison wants.
   * An auction nobody has bid on carries none: the row reads "no bids yet" rather than inventing one. */
  price: string;
  /** What an auction opened at (#449), null otherwise. The row does not print it — a list is scanned
   * for what things cost *now* — but the header form is opened from here, and a field the form
   * cannot see is a field it would silently blank on save. */
  startingPrice: string | null;
  currency: string;
  /** The collection base currency, so the row can label `priceBase` (#208). */
  baseCurrency: string;
  /** Asking price converted to the base currency at the current rate (#208), or null when the offer
   * is already in the base currency, has no price yet, or no rate is known. */
  priceBase: string | null;
  state: OfferState;
  /** How many sellable sets the offer holds (its "quantity"). */
  setCount: number;
  /** Total physical copies across all sets. */
  itemCount: number;
  /** Derived (ADR-0013 §4): an active offer holding ≥1 set whose copy sold elsewhere. */
  needsAction: boolean;
  /** How many of its copies have sold elsewhere (drives the badge tooltip). */
  soldCopyCount: number;
  /** "In active bidding" (#215): an auction bid has been placed, committing the collector before
   * the sale is recorded. Independent of `state`/`sold`; freely revertible. */
  inActiveBidding: boolean;
  /** When an auction closes (#490); null on a quick buy and where no closing time is known. */
  endsAt: Date | null;
  /** When an auction's standing bid was last recorded or observed (#449/#351) — the row shows the
   * bid with its age (#1545), so a figure typed days ago looks as stale as it is. */
  priceCheckedAt: Date | null;
  /** The order this listing sold on, where a connected platform has reported one and no sale has
   * been recorded for it yet (#499). Null on everything else — including a listing whose sale *is*
   * recorded, which is what clears it. */
  platformSale: UnrecordedPlatformSale | null;
  /** Derived (#490): this auction has ended with a bid on it and nothing has resolved it — the row
   * carries a flag, because only the collector can say whether it sold or has to be relisted. */
  needsResolution: boolean;
  /** The date the listing went live (#257), or null when not recorded. */
  listingDate: Date | null;
  /** Derived (#542): the offer is **up on the platform** and something about what it lists — its
   * composition, its stated price, one of its texts — has changed since it went up, with nothing
   * pushed back to the marketplace. The instant is when it started diverging, so the row can say how
   * long the live listing has been wrong; null is a listing this record believes is in step. */
  listingOutOfDate: Date | null;
  /** Derived (#2343): the offer is **sold** here through a sale on another platform, and its listing
   * on its own platform is still up for the collector to close there. The instant it sold that way;
   * null on every other offer. */
  listingToClose: Date | null;
  /** How many days this **active quick buy** has been up since it was last posted, where that is
   * past its platform's (on Facebook, its group's) refresh threshold (#1718); null where nothing is
   * due. The row shows *Up N days · refresh*. */
  refreshDueDays: number | null;
  /** A Facebook auction's group, increment and post (#1544), all null off Facebook. On the row for
   * the header form opened from it — the `startingPrice` reason above — and for *Post together*,
   * which asks which ticked offers are auctions in one group. */
  facebookGroupId: string | null;
  bidIncrement: string | null;
  facebookPostId: string | null;
  /** The post this offer is a lot of, by the post's number and the lot's (#1842) and the post's title
   *  (#1862) — the row's *Post #N · lot M* chip, the title on its hover. `lotNo` is null in a post of
   *  one lot (#1989), whose chip is *Post #N*. Null for an offer in no post and off Facebook. */
  facebookPost: { postNo: number; title: string | null; lotNo: number | null } | null;
  /** The proposal this offer is a lot of (#2287) — the row's *Proposal #N* chip, the contact on its
   *  hover. Null for an offer in none. */
  proposal: OfferProposalRef | null;
  /** Whether the offer carries its own Facebook post template (#1780) — the header form warns that
   *  changing the listing type drops it. */
  facebookOwnTemplate: boolean;
  /** *Mark ready* is waiting for this offer's photos to be generated, and it turns Ready once they
   *  are done (#1893). */
  readyAfterPhotos: boolean;
  /** Why the last such wait did not end in Ready (#1893), null otherwise. */
  readyAfterPhotosRefusal: string | null;
  /** What the Assistant can do to this **Active** listing from the list (#1969) — update it, close it,
   *  and which of the two its *Needs action* calls for (#1804). Null for any other offer, and on a
   *  platform whose listings the Assistant can neither update nor close. */
  assistant: OfferAssistantFacts | null;
  /** The sets sold elsewhere (#1805) of an offer that flags them (`flagsSoldElsewhere`, #1876), and
   *  how many sets are left to sell without them — what the selection bar's *Remove sets sold
   *  elsewhere* and *Fix everything* read (#2581). Null where no set has sold elsewhere. */
  soldElsewhere: OfferSoldElsewhereFacts | null;
  createdAt: Date;
}

const OFFER_SELECT = {
  id: true,
  offerNo: true,
  name: true,
  platformId: true,
  url: true,
  listingType: true,
  price: true,
  startingPrice: true,
  currency: true,
  state: true,
  inActiveBidding: true,
  bidderCount: true,
  endsAt: true,
  priceCheckedAt: true,
  listingDate: true,
  lastPostedAt: true,
  listingContentChangedAt: true,
  listingToCloseAt: true,
  facebookGroupId: true,
  bidIncrement: true,
  facebookPostId: true,
  facebookLotNo: true,
  facebookPost: { select: { postNo: true, title: true, _count: { select: { lots: true } } } },
  proposal: { select: { proposalNo: true, contact: { select: { name: true } } } },
  facebookPostTemplate: true,
  readyAfterPhotosAt: true,
  readyAfterPhotosRefusal: true,
  colnectSaleId: true,
  createdAt: true,
  platform: { select: { name: true, platformModule: true } },
  sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
} as const;

type OfferRow = {
  id: string;
  offerNo: number;
  name: string | null;
  platformId: string;
  url: string | null;
  listingType: string;
  price: Decimal;
  startingPrice: Decimal | null;
  currency: string;
  state: string;
  inActiveBidding: boolean;
  bidderCount: number | null;
  endsAt: Date | null;
  priceCheckedAt: Date | null;
  listingDate: Date | null;
  lastPostedAt: Date | null;
  listingContentChangedAt: Date | null;
  listingToCloseAt: Date | null;
  facebookGroupId: string | null;
  bidIncrement: Decimal | null;
  facebookPostId: string | null;
  facebookLotNo: number | null;
  facebookPost: { postNo: number; title: string | null; _count: { lots: number } } | null;
  proposal: { proposalNo: number; contact: { name: string } } | null;
  facebookPostTemplate: string | null;
  readyAfterPhotosAt: Date | null;
  readyAfterPhotosRefusal: string | null;
  colnectSaleId: string | null;
  createdAt: Date;
  platform: { name: string; platformModule: string | null };
  sets: OfferSetRow[];
};

/**
 * Whether "in active bidding" (#215) is still true of an offer that has **sold** (#469).
 *
 * It is not: the flag says a bid has been placed and the collector is committed *before the sale is
 * recorded*, so the sale is exactly what resolves it — a sold listing showing "In bidding" reads as
 * an auction still running. `addSaleLines` clears the stored flag on the same transition, and
 * this is what an offer sold before that did says; the two agree, and no surface has to remember the
 * rule. Only `sold`: a paused or withdrawn auction may genuinely still be taking bids.
 */
export function biddingLive(inActiveBidding: boolean, state: OfferState): boolean {
  return inActiveBidding && state !== "sold";
}

function toListItem(
  row: OfferRow,
  baseCurrency: string,
  labeller: OfferLabeller,
  soldCopyCount = 0,
  platformSale: UnrecordedPlatformSale | null = null,
  /** The refresh threshold this offer is held to (#1718), or null for none. */
  refreshThresholdDays: number | null = null
): OfferListItem {
  const state = (isOfferState(row.state) ? row.state : "active") as OfferState;
  const listingType = normalizeListingType(row.listingType);
  return {
    id: row.id,
    offerNo: row.offerNo,
    // Both names, deliberately, and **not** `offerDisplayLabel` (#1024): an `OfferListItem` row has
    // two lines to give them, so the title leads and the derived label sits beneath it, and the
    // composition is `offer-row.tsx`'s. Flattening here would drop the one the reader did not get.
    name: row.name,
    label: labeller.offer(row.sets),
    platformId: row.platformId,
    platformName: row.platform.name,
    url: row.url,
    listingType,
    price: row.price.toFixed(2),
    startingPrice: row.startingPrice?.toFixed(2) ?? null,
    currency: row.currency,
    baseCurrency,
    priceBase: null, // filled by attachBasePrices (needs the current rate)
    state,
    setCount: row.sets.length,
    itemCount: row.sets.reduce((n, s) => n + s.items.length, 0),
    needsAction: soldCopyCount > 0,
    soldCopyCount,
    inActiveBidding: biddingLive(row.inActiveBidding, state),
    endsAt: row.endsAt,
    priceCheckedAt: row.priceCheckedAt,
    // Read against this row's own instant rather than a clock passed down the page: the rule is a
    // comparison against "now" whichever way it is reached, and the facet count below asks the
    // database the same question with `new Date()` at the same point in the request.
    needsResolution: auctionNeedsResolution(
      {
        listingType,
        state,
        endsAt: row.endsAt,
        price: row.price.toFixed(2),
        inActiveBidding: row.inActiveBidding,
        bidderCount: row.bidderCount,
        facebook: row.facebookGroupId !== null,
      },
      new Date()
    ),
    platformSale,
    listingDate: row.listingDate,
    // The stored instant, but only where the offer is still up (#542). Reading the state here rather
    // than clearing the column on the way out means a listing that sold or was withdrawn while
    // flagged simply stops reporting it — what a closed listing said is history, and it is one rule
    // in one place instead of a clean-up on every terminal transition.
    listingOutOfDate: isListedState(state) ? row.listingContentChangedAt : null,
    // Read with the state, as above (#2343): an offer taken back out of `sold` has nothing to close.
    listingToClose: state === "sold" ? row.listingToCloseAt : null,
    refreshDueDays: quickBuyRefreshDue(
      { state, listingType, listingDate: row.listingDate, lastPostedAt: row.lastPostedAt },
      refreshThresholdDays,
      new Date()
    ),
    facebookGroupId: row.facebookGroupId,
    bidIncrement: row.bidIncrement?.toFixed(2) ?? null,
    facebookPostId: row.facebookPostId,
    facebookPost:
      row.facebookPost && row.facebookLotNo !== null
        ? {
            postNo: row.facebookPost.postNo,
            title: row.facebookPost.title,
            lotNo: row.facebookPost._count.lots > 1 ? row.facebookLotNo : null,
          }
        : null,
    proposal: row.proposal ? { proposalNo: row.proposal.proposalNo, contactName: row.proposal.contact.name } : null,
    facebookOwnTemplate: row.facebookPostTemplate !== null,
    readyAfterPhotos: row.readyAfterPhotosAt !== null,
    readyAfterPhotosRefusal: row.readyAfterPhotosRefusal,
    assistant: null, // filled by attachAssistantFacts (needs the page's sales and bids)
    soldElsewhere: null, // likewise
    createdAt: row.createdAt,
  };
}

/**
 * Fill each **Active** row's `assistant` (#1969): what the Assistant can do to the listing from the
 * list, and which of Close or Update its *Needs action* calls for (#1804).
 *
 * The per-set facts are the offer screen's own — a set is sold when it has a sale line, sold
 * elsewhere when a copy left through another set's (`isSetSoldElsewhere`), and needs action when it
 * is that or holds a copy another active offer is in bidding on — asked of this page's rows in two
 * queries, so the button a row offers is the one the offer's screen highlights.
 *
 * The same per-set answers fill `soldElsewhere` (#2581) on every row whose state flags a set sold
 * elsewhere, live or still being prepared — what the selection bar's removal and *Fix everything* read.
 */
async function attachAssistantFacts(
  collectionId: string,
  rows: OfferRow[],
  items: OfferListItem[]
): Promise<void> {
  // Only a row the Assistant can act on, or one whose sets can have sold elsewhere (#2581), is worth
  // the two reads below.
  const stateOf = (r: OfferRow) => (isOfferState(r.state) ? r.state : "active") as OfferState;
  const actsOn = (r: OfferRow) =>
    assistantActsOn({
      state: stateOf(r),
      platformModule: r.platform.platformModule,
      url: r.url,
      colnectSaleId: r.colnectSaleId,
    });
  const asked = rows.filter((r) => actsOn(r) || flagsSoldElsewhere(stateOf(r)));
  if (asked.length === 0) return;

  const itemIds = asked.flatMap((r) => r.sets.flatMap((s) => s.items.map((li) => li.itemId)));
  const [soldRows, biddingRows] =
    itemIds.length > 0
      ? await Promise.all([
          collectionDb(collectionId).saleLineItem.findMany({
            where: { itemId: { in: itemIds } },
            select: { itemId: true, saleLine: { select: { offerSetId: true } } },
          }),
          collectionDb(collectionId).offerSetItem.findMany({
            where: {
              itemId: { in: itemIds },
              offerSet: { offer: { inActiveBidding: true, state: "active" } },
            },
            select: { itemId: true, offerSet: { select: { offerId: true } } },
          }),
        ])
      : [[], []];
  const soldVia = new Map(soldRows.map((r) => [r.itemId, r.saleLine.offerSetId]));
  // Which offers bid on each copy — a copy is in bidding *elsewhere* for every offer but those.
  const biddingOn = new Map<string, Set<string>>();
  for (const r of biddingRows) {
    const on = biddingOn.get(r.itemId) ?? new Set<string>();
    on.add(r.offerSet.offerId);
    biddingOn.set(r.itemId, on);
  }
  const byId = new Map(items.map((it) => [it.id, it]));
  for (const row of asked) {
    const item = byId.get(row.id);
    if (!item) continue;
    const sets = row.sets.map((s) => {
      const ids = s.items.map((li) => li.itemId);
      const sold = s.saleLines.length > 0;
      const soldElsewhere = isSetSoldElsewhere({ id: s.id, sold, itemIds: ids }, soldVia);
      const bidElsewhere = ids.some((id) =>
        [...(biddingOn.get(id) ?? [])].some((offerId) => offerId !== row.id)
      );
      return { id: s.id, sold, soldElsewhere, needsAction: soldElsewhere || (!sold && bidElsewhere) };
    });
    if (actsOn(row)) {
      item.assistant = offerAssistantFacts({
        state: item.state,
        platformModule: row.platform.platformModule,
        url: row.url,
        colnectSaleId: row.colnectSaleId,
        listingOutOfDate: item.listingOutOfDate !== null,
        sets,
      });
    }
    // The removal's own question (`soldElsewhereRemoval`), asked only where the offer's state flags
    // a set sold elsewhere at all — `readSoldElsewhereSets`'s rule.
    if (flagsSoldElsewhere(item.state)) {
      const { remove, leftToSell } = soldElsewhereRemoval(sets);
      item.soldElsewhere = remove.length > 0 ? { setIds: remove.map((s) => s.id), leftToSell } : null;
    }
  }
}

/** Fill each item's `priceBase` with its asking price converted to the base currency at the current
 * rate (#208). Distinct currencies are fetched in one batch. Best-effort: a rate lookup failure (no
 * cache, offline) leaves `priceBase` null rather than breaking the list. */
export async function attachBasePrices(
  collectionId: string,
  baseCurrency: string,
  // Structural, not `OfferListItem`: the bulk listing workspace's leaner row (#322) carries the same
  // three fields and wants the same conversion.
  items: { price: string; currency: string; priceBase: string | null }[]
): Promise<void> {
  const currencies = [...new Set(items.map((i) => i.currency).filter((c) => c !== baseCurrency))];
  if (currencies.length === 0) return;
  let rates: Map<string, { rate: number }>;
  try {
    rates = await getOrFetchRates(collectionId, baseCurrency as BaseCurrency, currencies);
  } catch {
    return;
  }
  for (const it of items) {
    if (it.currency === baseCurrency) continue;
    const r = rates.get(it.currency);
    const p = Number(it.price);
    if (!r || !(p > 0)) continue;
    it.priceBase = (p * r.rate).toFixed(2);
  }
}

/** Enrich a fetched page of offer rows with their derived "needs action" counts in one query
 * (scoped to this page's offers, but compared against the whole collection), then their
 * base-currency prices (#208). */
async function withNeedsAction(
  rows: OfferRow[],
  collectionId: string,
  baseCurrency: string,
  /** Already-resolved overlays, where the caller had to resolve them to filter by one — asking for
   * the same comparison twice in one request is the whole reason this argument exists. */
  resolved: {
    counts?: Map<string, number>;
    platformSales?: Map<string, UnrecordedPlatformSale>;
    refreshThresholds?: RefreshThresholds;
  } = {}
): Promise<OfferListItem[]> {
  // Whole-collection, like the needs-action comparison below: what an order says about a listing
  // does not depend on which page that listing is on. Bounded by the live offers (#499). Resolved
  // first because the needs-action pass reads it too — the sibling cascade is computed off exactly
  // this set — and one request must not ask for the same comparison twice.
  const platformSales = resolved.platformSales ?? (await unrecordedPlatformSales(collectionId));
  const platformSoldIds = [...platformSales.keys()];

  const [counts, labeller, thresholds] = await Promise.all([
    resolved.counts ??
      needsActionCounts(
        collectionId,
        rows.filter((r) => isOfferState(r.state) && flagsSoldElsewhere(r.state)).map((r) => r.id),
        platformSoldIds
      ),
    makeOfferLabeller(collectionId),
    resolved.refreshThresholds ?? readRefreshThresholds(collectionId),
  ]);
  const items = rows.map((r) =>
    toListItem(
      r,
      baseCurrency,
      labeller,
      counts.get(r.id) ?? 0,
      platformSales.get(r.id) ?? null,
      refreshThresholdFor(thresholds, r)
    )
  );
  await Promise.all([
    attachBasePrices(collectionId, baseCurrency, items),
    attachAssistantFacts(collectionId, rows, items),
  ]);
  return items;
}

export interface OfferListFilters {
  platformId?: string;
  /** The states the list is narrowed to, OR-matched — empty or absent means every state. A
   * multi-select since #475: an offer is in exactly one state, but the question asked of the list
   * is routinely a group of them ("what is prepared but not yet live"). */
  states?: OfferState[];
  /** The derived "needs action" overlay (ADR-0013 §4): active offers holding a set whose copy sold
   * elsewhere. Takes precedence over `states`. */
  needsAction?: boolean;
  /** Only offers **in active bidding** (#215). A plain column rather than a derivation, and it
   * composes with everything else — it is what the notification centre's "bidding started" group
   * (#481) links to, so that "see all" lands on exactly the rows it was counting. */
  bidding?: boolean;
  /** Only auctions that have **ended with a bid on them** and are waiting to be resolved (#490).
   * The stored side of {@link auctionNeedsResolution} — every part of that rule is a column, so it
   * narrows, counts and paginates like any other filter rather than being resolved to ids. */
  endedAuction?: boolean;
  /** Only offers whose listing has **sold on a connected platform** with no sale recorded here yet
   * (#499). Derived like `needsAction` — what counts as recorded is a comparison between an order
   * and a sale — so it is resolved to ids rather than expressed as a `where`. */
  platformSale?: boolean;
  /** Only offers that are **up on the platform and no longer match this record** (#542): the flag
   * is set and the offer is `pending`, `active` or `paused`. Two columns and no comparison, so it narrows,
   * counts and paginates like any other column-backed filter rather than resolving to ids — which
   * is exactly why the signal is a stored instant and not a recomputed diff. */
  listingOutOfDate?: boolean;
  /** Only **active quick buys past their platform's refresh threshold** (#1718) — on Facebook, their
   * group's. Each platform and group counts against its own, so the thresholds are read first and
   * handed in as a `where` (see {@link resolveOfferOverlays}); the dates are columns. */
  needsRefresh?: boolean;
  /** Only live Colnect offers due for a price review (#3046) — the Listing *Price review* tab's set.
   *  Not a chip on the Offers list; the agent API's `price_review_due` reads it. */
  priceReviewDue?: boolean;
  /** Include closed (sold / withdrawn) offers. Off by default: the list hides dead listings unless
   * the user opts in (#245). Ignored when an explicit `states` filter is set. */
  includeClosed?: boolean;
  /** Free text the list is narrowed to (#465): the listing title, the derived label's inputs, the
   * offer's own number, its listing URL, or the catalog number / filing ref of a copy it holds.
   * Composes with every other filter rather than replacing them. */
  search?: string;
  /** The fields {@link search} matches, when the collector has narrowed it beside the box (#2242);
   * absent is every field. Only the Offers list's box sends it. A `#12` search is the offer number
   * whatever is here. */
  searchFields?: OfferSearchField[];
  /** {@link search} was typed in double quotes (#2545): a field must **equal** it rather than contain
   * it, letter case aside. Only the list's own routes set it. */
  searchExact?: boolean;
  /** The catalogues a catalogue number is searched in (#2529) — the collector's one shared choice.
   *  Absent is every one. */
  catalogScope?: string[];
  /** Only the lots of one multi-lot Facebook post, by its short number (#1842) — what the *Post #N ·
   *  lot M* chip on a lot's row narrows the list to. A plain column narrowing like `bidding`, composing
   *  with every other filter. */
  facebookPostNo?: number;
  offset?: number;
  pageSize?: number;
}

export interface PaginatedOffersResult {
  items: OfferListItem[];
  nextCursor: string | null;
}

/**
 * The `where` fragment for the offers-list search box (#465). Case-insensitive substring, over the
 * things a collector knows an offer by:
 *
 * - the **stored listing title**, and — only where there is none — the inputs the shown label is
 *   derived from (#209/#379): the set titles and the stamp names behind them. An offer that *has* a
 *   title is matched on the title, because that is what the list is showing and what the collector
 *   deliberately wrote;
 * - the **offer's own number** (#416), a bare integer following `parseEntityNoSearch` (#431) —
 *   matched *in addition to* the text, never instead of it, since `200` is also a perfectly good
 *   catalog number; written `#12` it is that offer alone, whatever is ticked (#2242);
 * - the **catalog numbers** of the copies in its sets, exactly as the sales list searches them;
 * - the **filing ref** of those copies (`A234`), for the same reason the inventory list searches it
 *   (#303): where a piece sits in the album is one of the few things a collector reliably knows
 *   about it, and an offer is findable by what is in it;
 * - the **listing URL**, at the address's own boundaries rather than as a bare substring — see
 *   `offer-search.ts` for why either half of that is never a plain `contains`.
 *
 * `fields` narrows it to the ones the collector ticked beside the Offers list's box (#2242) —
 * `title`, `offerNumber`, `catalogNumber`, `locationRef`, `listingUrl`; absent is every one.
 */
function offerSearchWhere(
  search: string,
  fields?: readonly OfferSearchField[],
  catalogScope?: readonly string[],
  exact?: boolean
): Prisma.OfferWhereInput {
  const s = search.trim();
  // `#12` is the offer's own number and nothing else, whatever is ticked (#2242; #2136's rule).
  const onlyOfferNo = parseOfferNoOnlySearch(s);
  if (onlyOfferNo !== null) return { offerNo: onlyOfferNo };

  const ticked = fields ? new Set(fields) : null;
  const on = (field: OfferSearchField) => !ticked || ticked.has(field);
  // Contained in a field, or — typed in double quotes (#2545) — equal to it.
  const text = searchTextFilter(s, exact);
  /** One of the offer's copies matching, whatever is asked of the copy. */
  const heldCopy = (item: Prisma.ItemWhereInput): Prisma.OfferWhereInput => ({
    sets: { some: { items: { some: { item } } } },
  });

  const or: Prisma.OfferWhereInput[] = [];
  if (on("title")) {
    or.push(
      { name: text },
      { name: null, sets: { some: { title: text } } },
      { name: null, ...heldCopy({ stamp: { name: text } }) }
    );
  }
  if (on("catalogNumber")) {
    // In the ticked catalogues only (#2529).
    const scoped = catalogVendorWhere(null, catalogScope);
    or.push(heldCopy({ stamp: { catalogNumbers: { some: { number: text, ...scoped } } } }));
  }
  if (on("locationRef")) or.push(heldCopy({ locationRef: text }));

  if (on("offerNumber")) {
    const offerNo = parseEntityNoSearch(s);
    if (offerNo !== null) or.push({ offerNo });
  }

  if (on("listingUrl")) {
    // A pasted link is compared as an address: the stored URL has to *end* at the same place, or
    // carry it followed by a query, a fragment or a further segment — so `…/sale/12` never matches
    // `…/sale/1234`.
    const { address, listingId } = parseOfferAddressSearch(s);
    if (address) {
      or.push(
        { url: { endsWith: address, mode: "insensitive" } },
        { url: { contains: `${address}/`, mode: "insensitive" } },
        { url: { contains: `${address}?`, mode: "insensitive" } },
        { url: { contains: `${address}#`, mode: "insensitive" } }
      );
    }
    // …and a listing number is found inside an address that shares nothing else with it, at the
    // boundaries `findCapturedLot` uses for the same job on an auction lot.
    if (listingId) {
      or.push(
        { url: { endsWith: `/${listingId}` } },
        { url: { endsWith: `-${listingId}` } },
        { url: { contains: `/${listingId}?` } },
        { url: { contains: `-${listingId}?` } },
        { url: { contains: `offerId=${listingId}` } }
      );
    }
  }

  // Only fields ticked that this text cannot be (a number, a link): nothing can match, said outright
  // rather than left to how an empty `OR` happens to read.
  return or.length > 0 ? { OR: or } : { id: { in: [] } };
}

/**
 * {@link auctionNeedsResolution} restated as a `where` (#490) — an auction that has ended with a bid
 * on it and has not been resolved.
 *
 * Two statements of one rule, accepted for the reason the auction lot list accepts the same thing
 * for its outcomes: every part sits on the row, so this is a handful of indexed predicates, and the
 * alternative — resolving it to ids like the needs-action overlay — would load every auction in the
 * collection to answer a question about a column. `tests/unit/offer-rules.test.ts` pins the pure
 * rule and the integration tests pin this against it.
 *
 * Returned as an `AND` list rather than one object: the bid signals are an `OR`, and the list's
 * search is already an `OR` on the same object.
 */
export function endedAuctionWhere(now: Date): Prisma.OfferWhereInput[] {
  return [
    { listingType: "auction" },
    { state: { notIn: [...CLOSED_OFFER_STATES] } },
    { endsAt: { not: null, lt: now } },
    {
      OR: [
        // An auction's price is an observation, so anything above zero is a bid actually seen.
        { price: { gt: 0 } },
        { inActiveBidding: true },
        { bidderCount: { gt: 0 } },
        // A Facebook auction asks for its result whatever was typed (#1545): its bids are read by
        // nobody, so a zero is no evidence that nobody bid.
        { facebookGroupId: { not: null } },
      ],
    },
  ];
}

/**
 * The offer list's `where`, shared by the paginated list and the summary bar (#317) so both read
 * exactly the same offer set. Pass `needsActionIds` for the derived overlay (ADR-0013 §4): it is
 * resolved to ids first and, as in the list, takes precedence over the state / show-closed choice.
 *
 * `platformSoldIds` is the reclassification in #501: for the **state chips only**, a listing the
 * marketplace has already sold counts as `sold` rather than as whatever its stored state still says.
 * So "Sold" gathers it and "Active" does not, and the chip's badge describes the rows clicking it
 * produces. The default view — no state chosen — is deliberately left alone: these are the offers
 * most in need of attention, and hiding them behind a chip is the opposite of what #499 flagged them
 * for.
 */
export function offerListWhere(
  collectionId: string,
  filters: Pick<
    OfferListFilters,
    | "platformId"
    | "states"
    | "includeClosed"
    | "search"
    | "searchFields"
    | "searchExact"
    | "catalogScope"
    | "bidding"
    | "endedAuction"
    | "listingOutOfDate"
    | "facebookPostNo"
  >,
  needsActionIds?: string[],
  platformSoldIds?: string[],
  /** The *Needs refresh* narrowing (#1718), built from the thresholds by the overlay pass. */
  refreshWhere?: Prisma.OfferWhereInput
): Prisma.OfferWhereInput {
  // Every narrowing goes into one `AND` list rather than onto the object as sibling keys: the
  // search is an `OR`, the ended-auction rule is an `AND`, and since #501 the state selection can be
  // either — as sibling keys the later one would silently replace the earlier instead of narrowing
  // alongside it (the `lotListWhere` rule).
  const and: Prisma.OfferWhereInput[] = [];
  if (filters.endedAuction) and.push(...endedAuctionWhere(new Date()));
  // Both halves of the flag (#542): the stamp is set *and* the offer is still up. The state half is
  // what the list item's own derivation reads, and asking it here is what stops a listing that sold
  // while flagged from being counted as work waiting to be done.
  if (filters.listingOutOfDate) and.push(LISTING_DRIFT_WHERE);
  if (refreshWhere) and.push(refreshWhere);
  if (filters.search?.trim())
    and.push(offerSearchWhere(filters.search, filters.searchFields, filters.catalogScope, filters.searchExact));
  if (needsActionIds) and.push({ id: { in: needsActionIds } });
  // An explicit state filter wins; otherwise hide closed (sold / withdrawn) offers unless the user
  // opted in (#245).
  else if (filters.states?.length) and.push(stateSelectionWhere(filters.states, platformSoldIds));
  else if (!filters.includeClosed) and.push({ state: { notIn: [...CLOSED_OFFER_STATES] } });

  return {
    collectionId,
    ...(filters.platformId ? { platformId: filters.platformId } : {}),
    ...(filters.bidding ? { inActiveBidding: true } : {}),
    ...(filters.facebookPostNo ? { facebookPost: { postNo: filters.facebookPostNo } } : {}),
    ...(and.length > 0 ? { AND: and } : {}),
  };
}

/**
 * The state chips' `where`, with a platform-sold listing read as `sold` (#501).
 *
 * Three shapes, because the reclassification cuts both ways: picking `sold` **adds** the flagged
 * offers to whatever the states select, picking anything else **removes** them from it, and with no
 * flagged offers at all — the ordinary case — it stays the plain `state: { in: … }` it always was.
 */
function stateSelectionWhere(
  states: readonly OfferState[],
  platformSoldIds?: string[]
): Prisma.OfferWhereInput {
  const inStates: Prisma.OfferWhereInput = { state: { in: [...states] } };
  if (!platformSoldIds?.length) return inStates;
  return states.includes("sold")
    ? { OR: [inStates, { id: { in: platformSoldIds } }] }
    : { AND: [inStates, { id: { notIn: platformSoldIds } }] };
}

/** The order the offer list is read in, shared by the paginated list and the detail screen's
 * next/previous navigation (#429) so the two can never disagree about what "the next offer" is.
 * The id is a tiebreak, not a second sort key: offers created in the same transaction share a
 * timestamp, and an unstable order would both repeat a row across pages and skip its neighbour. */
export const OFFER_LIST_ORDER_BY: Prisma.OfferOrderByWithRelationInput[] = [
  { createdAt: "desc" },
  { id: "desc" },
];

/** Paginated offers list for the Offers screen (ADR-0013). Filters by platform + state, or by the
 * derived "needs action" overlay — resolved to its flagged offer ids first, then paginated as a
 * normal `where`, so a page never costs more than the offers it shows. */
export async function listOffersPaginated(
  ownerId: string,
  collectionId: string,
  filters: OfferListFilters = {}
): Promise<PaginatedOffersResult> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;

  // Both overlays are comparisons across tables that no `where` can express — the needs-action flag
  // (ADR-0013 §4) and the unrecorded platform sale (#499) — so each is resolved to ids first and
  // then paginated as an ordinary `where`, which is what keeps a page costing only the offers it
  // shows. Selecting both means *both*, so the two id lists are intersected rather than being two
  // `id: { in: … }` keys that would overwrite each other.
  const overlays = await resolveOfferOverlays(collectionId, filters);
  if (overlays.ids?.length === 0) return { items: [], nextCursor: null };

  const rows = await collectionDb(collectionId).offer.findMany({
    where: offerListWhere(
      collectionId,
      filters,
      overlays.ids,
      overlays.platformSoldIds,
      overlays.refreshWhere
    ),
    orderBy: OFFER_LIST_ORDER_BY,
    take: pageSize + 1,
    skip: offset,
    select: OFFER_SELECT,
  });

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;
  return {
    items: await withNeedsAction(page, collectionId, baseCurrency, overlays.resolved),
    nextCursor: hasMore ? String(offset + pageSize) : null,
  };
}

/**
 * How many offers a filter selection matches, whatever page anybody is holding (#711).
 *
 * **Beside {@link listOffersPaginated} and over the same `where`**, which is the point of it rather
 * than an implementation note: it resolves the overlays the same way, hands `offerListWhere` the
 * same arguments, and therefore cannot come to count a different set from the rows under it —
 * `countItems`' own rule in `items.ts`, *a count that disagrees with the rows under it is worse
 * than no count*, on the offers side.
 *
 * It exists because the agent API states a full `total` on every list (#706): an agent handed
 * twenty-five rows and no total cannot tell a page from the whole collection, so it answers
 * confidently about a slice. The screens do not need it — the offers list is an endless scroll and
 * says how many it has loaded — which is why nothing had asked for it before.
 */
export async function countOffers(
  ownerId: string,
  collectionId: string,
  filters: OfferListFilters = {}
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  const overlays = await resolveOfferOverlays(collectionId, filters);
  if (overlays.ids?.length === 0) return 0;
  return collectionDb(collectionId).offer.count({
    where: offerListWhere(
      collectionId,
      filters,
      overlays.ids,
      overlays.platformSoldIds,
      overlays.refreshWhere
    ),
  });
}

/**
 * The derived overlays a filter selection asks for, resolved once (#499).
 *
 * `ids` is what the page is narrowed to — undefined when neither overlay is selected, an **empty
 * array** when one is selected and matches nothing, which is a real answer and not the same as "not
 * asked". `resolved` hands the maps on so the rows can be labelled and flagged without asking for
 * the same comparison a second time.
 *
 * The platform-sale set is resolved for a **state selection** too (#501), where it is not an overlay
 * at all but the reclassification the state chips are read through — see {@link stateSelectionWhere}.
 * That is why it is returned separately from `ids`: being flagged decides which chip an offer
 * answers to, and only selecting the overlay narrows the list to the flagged ones.
 */
export async function resolveOfferOverlays(
  collectionId: string,
  filters: Pick<OfferListFilters, "needsAction" | "platformSale" | "states" | "needsRefresh" | "priceReviewDue">
): Promise<{
  ids?: string[];
  /** The flagged offers, whenever anything downstream needs to tell them apart. */
  platformSoldIds?: string[];
  /** The *Needs refresh* narrowing (#1718), where it is selected. */
  refreshWhere?: Prisma.OfferWhereInput;
  resolved: {
    counts?: Map<string, number>;
    platformSales?: Map<string, UnrecordedPlatformSale>;
    refreshThresholds?: RefreshThresholds;
  };
}> {
  // The platform-sale set first, because the needs-action pass reads it as well (the sibling
  // cascade), and handing it on is what keeps one request to one comparison.
  const platformSales =
    filters.platformSale || filters.states?.length
      ? await unrecordedPlatformSales(collectionId)
      : null;
  const platformSoldIds = platformSales ? [...platformSales.keys()] : undefined;
  const counts = filters.needsAction
    ? await needsActionCounts(collectionId, undefined, platformSoldIds)
    : null;
  // **Needs action selects both problems** (#542): a live listing holding a set that sold elsewhere,
  // and a live listing whose contents no longer match the record. They are one category — a listing
  // on a marketplace that is wrong and only the collector can put right — and a second chip beside
  // the first would have split one question across two controls.
  //
  // Unioned as *ids* rather than ORed into the `where`, so everything downstream is untouched: the
  // selection still intersects with a platform-sale selection the way it always did, and an empty
  // result is still an empty result. It stays out of `needsActionCounts`, which is the *dead-copy*
  // count the rows read — drift is not a dead copy, and the row says which problem it has by which
  // badge it carries.
  const driftIds = filters.needsAction ? await listingDriftRows(collectionId) : null;
  const needsActionIds = counts
    ? [...new Set([...counts.keys(), ...(driftIds ?? []).map((r) => r.offerId)])]
    : null;
  // Only a *selected* overlay narrows the page. A state selection reads the same set, but as a
  // reclassification rather than a filter, so it must not turn into an `id: { in: … }` here.
  // *Due for a price review* (#3046): the Listing tab's own set, computed from dates, never stored.
  const reviewIds = filters.priceReviewDue ? [...(await offersDueForPriceReview(collectionId)).keys()] : null;
  const lists = [
    needsActionIds,
    filters.platformSale && platformSales ? [...platformSales.keys()] : null,
    reviewIds,
  ].filter((l): l is string[] => l !== null);
  const ids =
    lists.length === 0
      ? undefined
      : lists.reduce((a, b) => {
          const keep = new Set(b);
          return a.filter((id) => keep.has(id));
        });
  // *Needs refresh* (#1718): each platform and group holds its own threshold, so they are read and
  // turned into a `where` of dated clauses — columns all the way down, so it narrows, counts and
  // paginates like any other filter. Handed on so the rows do not read the thresholds twice.
  const refreshThresholds = filters.needsRefresh ? await readRefreshThresholds(collectionId) : null;
  return {
    ids,
    platformSoldIds,
    refreshWhere: refreshThresholds ? needsRefreshWhere(refreshThresholds, new Date()) : undefined,
    resolved: {
      counts: counts ?? undefined,
      platformSales: platformSales ?? undefined,
      refreshThresholds: refreshThresholds ?? undefined,
    },
  };
}

/** Where one offer sits in the filtered list it was opened from (#429). */
export interface OfferListNeighbours {
  previousId: string | null;
  nextId: string | null;
  /** 1-based position in the filtered list, or null when the offer is not in it at all. */
  position: number | null;
  total: number;
}

/**
 * The offer before and after this one in the list's own order (#429), under the filters the
 * collector had active — so preparing a batch is a walk through the filtered list rather than a
 * return trip to it after every offer.
 *
 * Ids only, unpaginated: it is one column over the same `where` and `orderBy` the list reads, and
 * the whole point is knowing what comes after the last row loaded so far. Reading the position out
 * of it is what makes the "3 of 12" indicator free.
 *
 * An offer that is **not** in the filtered set answers `position: null` with no neighbours — a link
 * carrying someone else's filters, or an offer that has since left them. The screen asks once and
 * keeps the answer, so advancing an offer out of its own filter does not strand the walk.
 */
export async function offerListNeighbours(
  ownerId: string,
  collectionId: string,
  offerId: string,
  filters: Pick<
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
  > = {}
): Promise<OfferListNeighbours> {
  await assertCollectionOwner(ownerId, collectionId);

  // The derived overlays are not columns (ADR-0013 §4, #499), so they resolve to ids first —
  // exactly as the list page and the summary bar do.
  const { ids, platformSoldIds, refreshWhere } = await resolveOfferOverlays(collectionId, filters);
  if (ids?.length === 0) {
    return { previousId: null, nextId: null, position: null, total: 0 };
  }

  const rows = await collectionDb(collectionId).offer.findMany({
    where: offerListWhere(collectionId, filters, ids, platformSoldIds, refreshWhere),
    orderBy: OFFER_LIST_ORDER_BY,
    select: { id: true },
  });

  const index = rows.findIndex((r) => r.id === offerId);
  if (index === -1) {
    return { previousId: null, nextId: null, position: null, total: rows.length };
  }
  return {
    previousId: index > 0 ? rows[index - 1].id : null,
    nextId: index < rows.length - 1 ? rows[index + 1].id : null,
    position: index + 1,
    total: rows.length,
  };
}

/** Lifecycle order the copy's offers are listed in (#276): live listings first, terminal ones last,
 * so "where is this copy on sale right now?" is answered by the top of the popup. */
const ITEM_OFFER_RANK: Record<OfferState, number> = {
  active: 0,
  pending: 1,
  paused: 2,
  ready: 3,
  preparing: 4,
  sold: 5,
  withdrawn: 6,
};

/** What the "View offers" popup is scoped to (#276, #349): one copy, every copy of a stamp, or
 * every copy of any stamp in an issue — mirroring the read-only copies popup's targeting (#110). */
export type OfferLookupTarget =
  | { kind: "item"; itemId: string }
  | { kind: "stamp"; stampId: string }
  | { kind: "issue"; issueId: string }
  /** The copies of a checklist's stamps (#1520) — its branch on the Issues list. Exact, as an
   *  issue's are: a checklist lists the stamps it counts. */
  | { kind: "checklist"; checklistId: string };

/** The copies a target covers, as the `OfferSetItem` filter reaching them. A stamp matches
 * **exactly**, never rolled up from its variant children — the same rule the copies popup and the
 * copies-held badge follow (#348): the tree shows a child's own entry one line down, so a rollup
 * would report one listing twice. */
function offerTargetItemWhere(target: OfferLookupTarget): Prisma.OfferSetItemWhereInput {
  switch (target.kind) {
    case "item":
      return { itemId: target.itemId };
    case "stamp":
      return { item: { stampId: target.stampId } };
    case "issue":
      return {
        item: { stamp: { issueMemberships: { some: { issueId: target.issueId } } } },
      };
    case "checklist":
      return {
        item: { stamp: { checklistEntries: { some: { checklistId: target.checklistId } } } },
      };
  }
}

/** Every offer referencing a copy of the target, across all platforms and **all** states — the
 * "View offers" popup on the Copies list (#276) and on the Stamps / Issues lists (#349).
 * Unpaginated: what one stamp or issue has been listed in is a handful of offers, and the popup
 * answers a whole question rather than a page of one. Terminal offers are included (unlike the
 * offers list, which hides them by default, #245) — a sold or withdrawn listing is exactly what one
 * asks a piece's history for. */
export async function listOffersForTarget(
  ownerId: string,
  collectionId: string,
  target: OfferLookupTarget
): Promise<OfferListItem[]> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).offer.findMany({
    where: { collectionId, sets: { some: { items: { some: offerTargetItemWhere(target) } } } },
    orderBy: { createdAt: "desc" },
    select: OFFER_SELECT,
  });
  const items = await withNeedsAction(rows, collectionId, baseCurrency);
  return items.sort((a, b) => ITEM_OFFER_RANK[a.state] - ITEM_OFFER_RANK[b.state]);
}

/** Distinct platforms that currently have at least one offer, for the list-screen filter and the
 * new-offer dialog's derived-currency lock (#196) and price fallback (#362), so it carries each
 * platform's fixed currency and default asking price. */
export async function listOfferPlatforms(
  ownerId: string,
  collectionId: string
): Promise<
  {
    id: string;
    name: string;
    platformCurrency: string | null;
    /** The platform's fallback starting price for a new auction (#362/#449), or null — what the
     *  dialog pre-fills the opening figure with. */
    defaultStartingPrice: string | null;
    /** How a new offer here is sold by default (#449), or null for "no preference" — what the new-
     *  offer dialog pre-selects, for the same reason it carries the default price. */
    defaultListingType: string | null;
    /** The Assistant module that knows this platform's sale form (#406), or null where it is listed
     *  by hand. It rides with the platform because the listing workspace asks it of the platform it
     *  is posting to — whether to offer **List via Assistant** at all (#407). */
    platformModule: string | null;
  }[]
> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).offer.findMany({
    where: { collectionId },
    select: {
      platform: {
        select: {
          id: true,
          name: true,
          platformCurrency: true,
          defaultStartingPrice: true,
          defaultListingType: true,
          platformModule: true,
        },
      },
    },
    distinct: ["platformId"],
    orderBy: { platform: { name: "asc" } },
  });
  return rows.map((r) => ({
    ...r.platform,
    defaultStartingPrice: r.platform.defaultStartingPrice?.toFixed(2) ?? null,
  }));
}

export interface OfferFilterCounts {
  /** Offers per state, within the selected platform. States with no offers are absent. */
  states: Partial<Record<OfferState, number>>;
  /** Flagged offers within the selected platform — **both** problems the chip selects (#542): a set
   * that sold elsewhere (ADR-0013 §4) and a live listing changed since it was posted. */
  needsAction: number;
  /** Ended auctions with a bid on them, waiting to be resolved (#490), within the selected
   * platform. Like `needsAction` it is an overlay rather than a state, so it ignores the state
   * chips' selection and its own. */
  endedAuction: number;
  /** Listings sold on a connected platform with no sale recorded here (#499), within the selected
   * platform. An overlay too, so counted on the same terms. */
  platformSale: number;
  /** Active quick buys past their platform's refresh threshold (#1718), within the selected
   * platform — an overlay across the state chips, counted on the same terms. */
  needsRefresh: number;
  /** Offers per platform, under the selected state / needs-action / show-closed choice. */
  platforms: Record<string, number>;
  /** Total across platforms — the "All platforms" option. */
  total: number;
}

/**
 * Counts for the offer list's filter controls (#332), computed **faceted**: every control's count
 * ignores its own dimension and respects the others. So the state chips (and "Needs action") are
 * counted within the selected platform, and each platform option is counted under the selected
 * state — each count is what you would get by clicking that control, not what the list shows now.
 *
 * The needs-action facet can't be a DB `where` (ADR-0013 §4), so it is derived in memory from the
 * collection's `active` offers, exactly as the needs-action list page does.
 *
 * The search box (#465) is not a facet of its own — it has no control to count — so it narrows
 * *every* count, which is what makes the badges describe the searched set rather than the whole
 * collection.
 */
export async function offerFilterCounts(
  ownerId: string,
  collectionId: string,
  filters: Pick<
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
  > = {}
): Promise<OfferFilterCounts> {
  await assertCollectionOwner(ownerId, collectionId);

  const searchWhere = filters.search?.trim()
    ? offerSearchWhere(filters.search, filters.searchFields, filters.catalogScope, filters.searchExact)
    : null;
  // A search is the one narrowing the derived facet cannot express, `needsActionRows` reading its
  // own SQL rather than a `where` (ADR-0013 §4). So it is resolved to ids first and handed in as
  // the scope that read already takes — no search matches means an empty scope, not an open one.
  const searchIds = searchWhere
    ? (
        await collectionDb(collectionId).offer.findMany({
          where: { collectionId, ...searchWhere },
          select: { id: true },
        })
      ).map((r) => r.id)
    : undefined;

  // The needs-action facet comes back already grouped by platform, so both the chip's own count
  // (within the selected platform) and the platform facet under a needs-action selection are read
  // off the same few flagged rows — no id list travels back into a `where`.
  const [flagged, drifted, byState, byPlatform, endedAuction, platformSales, needsRefresh] = await Promise.all([
    needsActionRows(collectionId, searchIds),
    // The other half of what *Needs action* selects (#542). Read as its own small set rather than
    // folded into the SQL above: that query is about dead copies, and drift is not one.
    listingDriftRows(collectionId, searchIds),
    collectionDb(collectionId).offer.groupBy({
      by: ["state"],
      where: {
        collectionId,
        ...(filters.platformId ? { platformId: filters.platformId } : {}),
        ...(searchWhere ?? {}),
      },
      _count: { _all: true },
    }),
    // The platform facet respects the state choice the same way the list does: an explicit state
    // wins, otherwise closed offers are counted only when the user opted in (#245). A needs-action
    // selection is not a state, so it is served from `flagged` instead of this query.
    filters.needsAction
      ? Promise.resolve(null)
      : collectionDb(collectionId).offer.groupBy({
          by: ["platformId"],
          where: {
            collectionId,
            ...(searchWhere ?? {}),
            ...(filters.states?.length
              ? { state: { in: filters.states } }
              : filters.includeClosed
                ? {}
                : { state: { notIn: [...CLOSED_OFFER_STATES] } }),
          },
          _count: { _all: true },
        }),
    // The ended-auction chip's own count (#490): its own selection ignored like every facet's, and
    // the state chips' too — it is an overlay across states, exactly as "Needs action" is.
    collectionDb(collectionId).offer.count({
      where: {
        collectionId,
        ...(filters.platformId ? { platformId: filters.platformId } : {}),
        ...(searchWhere ?? {}),
        AND: endedAuctionWhere(new Date()),
      },
    }),
    // …and the sold-on-platform chip's (#499), which is a resolved id set rather than a `where`, so
    // it is narrowed here by the platform and the search the same way every other facet is.
    unrecordedPlatformSales(collectionId),
    // …and *Needs refresh* (#1718), over the `where` the filter itself reads.
    readRefreshThresholds(collectionId).then((thresholds) =>
      collectionDb(collectionId).offer.count({
        where: {
          collectionId,
          ...(filters.platformId ? { platformId: filters.platformId } : {}),
          ...(searchWhere ?? {}),
          AND: [needsRefreshWhere(thresholds, new Date())],
        },
      })
    ),
  ]);

  const platformSaleIds = [...platformSales.keys()];
  // Grouped rather than counted (#501): the chip's own badge is the total, and the per-state split is
  // what moves each flagged offer out of the state it is still stored in and into `sold`.
  const platformSoldByState =
    platformSaleIds.length === 0
      ? []
      : await collectionDb(collectionId).offer.groupBy({
          by: ["state"],
          where: {
            collectionId,
            id: { in: platformSaleIds },
            ...(filters.platformId ? { platformId: filters.platformId } : {}),
            ...(searchWhere ?? {}),
          },
          _count: { _all: true },
        });
  const platformSale = platformSoldByState.reduce((n, row) => n + row._count._all, 0);

  const states: Partial<Record<OfferState, number>> = {};
  for (const row of byState) {
    if (isOfferState(row.state)) states[row.state] = row._count._all;
  }
  // A listing the marketplace has already sold is counted as **sold** (#501), whatever its stored
  // state still says — recording the sale is what moves the state, and until that happens the chips
  // would otherwise go on calling it active. `unrecordedPlatformSales` is scoped to open offers, so
  // no row is ever moved out of `sold` into itself.
  for (const row of platformSoldByState) {
    if (!isOfferState(row.state) || row.state === "sold") continue;
    states[row.state] = (states[row.state] ?? 0) - row._count._all;
    if (states[row.state] === 0) delete states[row.state];
    states.sold = (states.sold ?? 0) + row._count._all;
  }

  // What the *Needs action* chip selects, as one set (#542): a listing holding a set that sold
  // elsewhere, or a listing changed since it was posted. Deduplicated by offer, because an offer can
  // easily be both — removing the set that sold elsewhere is itself a change to a live listing — and
  // counting it twice would make the badge disagree with the list it opens.
  const needingAction = new Map<string, string>();
  for (const row of [...flagged, ...drifted]) needingAction.set(row.offerId, row.platformId);

  const platforms: Record<string, number> = {};
  let total = 0;
  if (byPlatform) {
    for (const row of byPlatform) {
      platforms[row.platformId] = row._count._all;
      total += row._count._all;
    }
  } else {
    for (const platformId of needingAction.values()) {
      platforms[platformId] = (platforms[platformId] ?? 0) + 1;
      total += 1;
    }
  }

  return {
    states,
    needsAction: filters.platformId
      ? [...needingAction.values()].filter((p) => p === filters.platformId).length
      : needingAction.size,
    endedAuction,
    platformSale,
    needsRefresh,
    platforms,
    total,
  };
}

/** The proposal an offer is a lot of (#2287), as its row and its own screen name it. */
export interface OfferProposalRef {
  proposalNo: number;
  contactName: string;
}
