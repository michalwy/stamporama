import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { type OfferState, isOfferState, isLiveState, isPreparedState } from "../offer-rules";
import { makeOfferLabeller } from "../offer-labels";
import { offerDisplayLabel } from "../offer-set-rules";
import type { AllegroPaymentStatus } from "../allegro-sync-rules";
import { offersDueForPriceReview } from "../price-review-store";
import type { PriceReviewReason } from "../price-review";
import { lastPostedOn } from "../offer-refresh-rules";
import { COLNECT_PLATFORM_MODULE } from "../platform-modules";
import { type OfferListFilters, endedAuctionWhere, offerListWhere, resolveOfferOverlays } from "./list";
import {
  type NeedsActionRow,
  needsActionRows,
  LISTING_DRIFT_WHERE,
  LISTING_TO_CLOSE_WHERE,
  unrecordedPlatformSales,
} from "./needs-action";
import { OFFER_SETS_ORDER_BY, OFFER_SETS_SELECT } from "./set-rows";

// The flagged offers as the notification centre and the Dashboard list them (#367, #481, #490, #499,
// #542, #1811, #2343, #3046): each reason's offers, named and aged, over the derivation in
// `needs-action.ts` and the offers list's own `where`. Split out of `offers.ts` (#3302).

/** Which of the collisions flagged an offer (#367) — see {@link NeedsActionRow}. A copy sold elsewhere
 * is two reasons, told apart by the offer's state (#1876): a live listing selling it, and an offer
 * still being prepared that holds it. */
export type OfferActionReason =
  | "sold-elsewhere"
  | "prepared-sold-elsewhere"
  | "bidding-conflict"
  | "platform-sale-conflict";

/** One flagged offer as the notification centre lists it: what to call it, where it is listed, and
 * how many of its copies this reason accounts for. */
export interface OfferNeedingAction {
  offerId: string;
  /** The stored listing title (#209), or the derived label while it has none — `offerDisplayLabel`,
   * the same fallback every offer surface that prints **one** string for an offer makes.
   *
   * That sentence was false when it was first written here: four surfaces spelled this expression
   * out by hand and three more named an offer by its contents alone. #1024 made it true — the rule
   * is spelled once, in `offer-set-rules.ts`, and the surfaces that name an offer differently say
   * there why. A surface with room for two lines hands `name` and `label` over separately instead
   * and composes them itself (#1023); that is not this fallback being skipped. */
  label: string;
  platformName: string;
  /** Copies affected **by this reason**, not the row's whole dead count. */
  count: number;
}

/** The flagged offers per reason: the full count, and the worst few of them. */
export type OffersNeedingAction = Record<
  OfferActionReason,
  { total: number; offers: OfferNeedingAction[] }
>;

/**
 * The needs-action flag split into the two things it actually reports (#367), for the notification
 * centre.
 *
 * One pass over {@link needsActionRows} feeds both buckets, and the offers named by either are
 * fetched and labelled together: the derived label needs the collection's area tree (#379), and
 * reading it twice for what is one panel would be two reads for one screen.
 *
 * Ordered **worst first** — most affected copies, then offer id so a tie cannot reorder between two
 * refreshes — because the panel shows the head of the list and the head should be the one to deal
 * with first.
 */
export async function offersNeedingAction(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<OffersNeedingAction> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await needsActionRows(collectionId);

  function bucket(countOf: (row: NeedsActionRow) => number) {
    const flagged = rows
      .filter((r) => countOf(r) > 0)
      .sort((a, b) => countOf(b) - countOf(a) || a.offerId.localeCompare(b.offerId));
    return { total: flagged.length, head: flagged.slice(0, limit), countOf };
  }

  // Split by state (#1876): a live listing is selling the copy, a prepared offer is only about to.
  const sold = bucket((r) => (isLiveState(r.state) ? r.soldCount : 0));
  const preparedSold = bucket((r) => (isPreparedState(r.state) ? r.soldCount : 0));
  const bidding = bucket((r) => r.biddingCount);
  const platformSale = bucket((r) => r.platformSaleCount);

  const ids = [
    ...new Set(
      [...sold.head, ...preparedSold.head, ...bidding.head, ...platformSale.head].map(
        (r) => r.offerId
      )
    ),
  ];
  const offers = ids.length
    ? await collectionDb(collectionId).offer.findMany({
        where: { id: { in: ids }, collectionId },
        select: {
          id: true,
          name: true,
          platform: { select: { name: true } },
          sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
        },
      })
    : [];
  // Only where something is actually unnamed: since #365/#380 a listing is titled on its first
  // composition change, so the tree read is usually not needed at all.
  const labeller = offers.some((o) => !o.name) ? await makeOfferLabeller(collectionId) : null;
  const byId = new Map(
    offers.map((o) => [
      o.id,
      { label: offerDisplayLabel(o.name, o.sets, labeller), platformName: o.platform.name },
    ])
  );

  function resolve(b: ReturnType<typeof bucket>) {
    return {
      total: b.total,
      offers: b.head.flatMap((row) => {
        const offer = byId.get(row.offerId);
        return offer
          ? [{ offerId: row.offerId, ...offer, count: b.countOf(row) }]
          : [];
      }),
    };
  }

  return {
    "sold-elsewhere": resolve(sold),
    "prepared-sold-elsewhere": resolve(preparedSold),
    "bidding-conflict": resolve(bidding),
    "platform-sale-conflict": resolve(platformSale),
  };
}

/** One live listing that no longer matches its offer (#542), as the notification centre lists it. */
export interface ChangedListingOffer {
  offerId: string;
  label: string;
  platformName: string;
  /** When it started diverging — the first change since the listing was last in step. */
  changedAt: Date;
  /** `pending`, `active` or `paused`, so the row can say a paused or pending listing is not in front
   * of buyers right now. */
  state: OfferState;
}

/**
 * Live listings changed since they were posted (#542), oldest divergence first.
 *
 * Oldest first, unlike the notice groups beside it: this is not news, it is a backlog, and the one
 * that has been wrong longest is the one that has been costing the longest. It never expires of its
 * own accord either — nothing in the app can observe a marketplace being corrected — so it leaves
 * only when the update is pushed, the offer is republished, or the collector says it is in step.
 */
export async function offersWithChangedListing(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: ChangedListingOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);

  const where: Prisma.OfferWhereInput = { collectionId, ...LISTING_DRIFT_WHERE };
  const [total, rows] = await Promise.all([
    collectionDb(collectionId).offer.count({ where }),
    collectionDb(collectionId).offer.findMany({
      where,
      orderBy: [{ listingContentChangedAt: "asc" }, { offerNo: "desc" }],
      take: limit,
      select: {
        id: true,
        name: true,
        state: true,
        listingContentChangedAt: true,
        platform: { select: { name: true } },
        sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
      },
    }),
  ]);

  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;

  return {
    total,
    offers: rows.map((row) => ({
      offerId: row.id,
      label: offerDisplayLabel(row.name, row.sets, labeller),
      platformName: row.platform.name,
      // Non-null by the `where`.
      changedAt: row.listingContentChangedAt!,
      state: (isOfferState(row.state) ? row.state : "active") as OfferState,
    })),
  };
}

/** One sold offer whose listing is still up on its own platform (#2343), as the notification centre
 * lists it. */
export interface ListingToCloseOffer {
  offerId: string;
  label: string;
  platformName: string;
  /** When it sold through the sale on another platform. */
  soldAt: Date;
}

/**
 * Sold offers whose listing is still up on their own platform (#2343), oldest first — a backlog, as
 * the changed listings above are, which nothing in the app can see being put right: it leaves only
 * when the collector says the listing is closed.
 */
export async function offersWithListingToClose(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: ListingToCloseOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);

  const where: Prisma.OfferWhereInput = { collectionId, ...LISTING_TO_CLOSE_WHERE };
  const [total, rows] = await Promise.all([
    collectionDb(collectionId).offer.count({ where }),
    collectionDb(collectionId).offer.findMany({
      where,
      orderBy: [{ listingToCloseAt: "asc" }, { offerNo: "desc" }],
      take: limit,
      select: {
        id: true,
        name: true,
        listingToCloseAt: true,
        platform: { select: { name: true } },
        sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
      },
    }),
  ]);

  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;

  return {
    total,
    offers: rows.map((row) => ({
      offerId: row.id,
      label: offerDisplayLabel(row.name, row.sets, labeller),
      platformName: row.platform.name,
      // Non-null by the `where`.
      soldAt: row.listingToCloseAt!,
    })),
  };
}

/** One auction a connected platform reported on (#481), as the notification centre lists it. */
export interface OfferWithObservedBid {
  offerId: string;
  label: string;
  platformName: string;
  /** How many have bid, as the sync last read it. */
  bidderCount: number;
  /** The standing bid and its currency — the figure the sync wrote. */
  price: string;
  currency: string;
  /** When that figure was last confirmed against the platform. Null where the bid itself could not
   * be written (a listing quoted in another currency), the count having been the only observation. */
  checkedAt: Date | null;
}

/**
 * The two things the notification centre asks about an auction the app flagged itself (#481).
 *
 * - `notice` — **the app just did this**, and the collector has not seen it yet. An event, not a
 *   state: a hundred running auctions with bids on them are a hundred things already known, and a
 *   panel that listed them all until they closed would say nothing at all. The row leaves when the
 *   notice is acknowledged (opening the offer is that), or when the offer stops being live.
 * - `withdrawn` — the flag stands on an auction the platform now reports **no bidders** on, a bid
 *   having been cancelled. This one does not expire, because it is the one case where the flag is
 *   genuinely waiting on a decision: stock is being held out of every other listing for a bid that
 *   no longer exists, and only the collector can clear it (#215).
 *
 * The two never overlap: a fresh notice is raised with a bidder on the listing.
 *
 * Live offers only. A sold or withdrawn listing is not something to be told about again, and the
 * flag on it has already done its work.
 */
export type BiddingNoticeKind = "notice" | "withdrawn";

export async function offersWithObservedBidding(
  ownerId: string,
  collectionId: string,
  kind: BiddingNoticeKind,
  limit: number
): Promise<{ total: number; offers: OfferWithObservedBid[] }> {
  await assertCollectionOwner(ownerId, collectionId);

  const where = {
    collectionId,
    state: "active",
    inActiveBidding: true,
    ...(kind === "notice"
      ? { biddingNoticeAt: { not: null } }
      : // Only ever a *sync-observed* zero: `bidderCount` is null on everything no sync has read,
        // so an offer flagged by hand on a platform with no connection is never claimed to have
        // lost a bid it was never known to have.
        { bidderCount: 0 }),
  } as const;

  const [total, rows] = await Promise.all([
    collectionDb(collectionId).offer.count({ where }),
    collectionDb(collectionId).offer.findMany({
      where,
      // Newest first — the notice raised last, or the withdrawal seen last.
      orderBy: [
        kind === "notice" ? { biddingNoticeAt: "desc" } : { priceCheckedAt: "desc" },
        { offerNo: "desc" },
      ],
      take: limit,
      select: {
        id: true,
        name: true,
        price: true,
        currency: true,
        bidderCount: true,
        priceCheckedAt: true,
        biddingNoticeAt: true,
        platform: { select: { name: true } },
        sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
      },
    }),
  ]);

  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;

  return {
    total,
    offers: rows.map((row) => ({
      offerId: row.id,
      label: offerDisplayLabel(row.name, row.sets, labeller),
      platformName: row.platform.name,
      bidderCount: row.bidderCount ?? 0,
      price: row.price.toFixed(2),
      currency: row.currency,
      // The date the row is *about*: when the app raised the notice, or when it last confirmed the
      // bidding on an auction whose bid has gone.
      checkedAt: kind === "notice" ? (row.biddingNoticeAt ?? row.priceCheckedAt) : row.priceCheckedAt,
    })),
  };
}

/** One listing sold on a connected platform, as the notification centre lists it (#499). */
export interface PlatformSaleOffer {
  offerId: string;
  label: string;
  platformName: string;
  orderId: string;
  paymentStatus: Exclude<AllegroPaymentStatus, "cancelled">;
  boughtAt: Date;
}

/**
 * Listings sold on a connected platform with no sale recorded here (#499), for the bell.
 *
 * The same set the offer list's own chip shows — {@link unrecordedPlatformSales} — read
 * **longest-waiting first**: an order from last week with the copies still listed elsewhere is worse
 * than one from this morning, and nothing else will bring it up again on its own.
 */
export async function offersWithPlatformSale(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: PlatformSaleOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const sales = [...(await unrecordedPlatformSales(collectionId)).entries()].sort(
    ([, a], [, b]) => a.boughtAt.getTime() - b.boughtAt.getTime()
  );
  if (sales.length === 0) return { total: 0, offers: [] };

  const head = sales.slice(0, limit);
  const rows = await collectionDb(collectionId).offer.findMany({
    where: { id: { in: head.map(([offerId]) => offerId) }, collectionId },
    select: {
      id: true,
      name: true,
      platform: { select: { name: true } },
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;
  const byId = new Map(rows.map((row) => [row.id, row]));

  return {
    total: sales.length,
    offers: head.flatMap(([offerId, sale]) => {
      const row = byId.get(offerId);
      return row
        ? [
            {
              offerId,
              label: offerDisplayLabel(row.name, row.sets, labeller),
              platformName: row.platform.name,
              ...sale,
            },
          ]
        : [];
    }),
  };
}

/** One auction that ended with a bid on it and is still waiting to be resolved (#490). */
export interface EndedAuctionOffer {
  offerId: string;
  /** The offer's own number (#416) — the Dashboard prints it beside the title (#1811). */
  offerNo: number;
  label: string;
  platformName: string;
  /** The standing bid the listing closed at, and its currency. */
  price: string;
  currency: string;
  /** When it closed — what the row is *about*, and what the panel ages ("2 days ago"). */
  endsAt: Date;
}

/**
 * Auctions the notification centre reports as needing resolution (#490).
 *
 * The same set the offer list's own chip shows — {@link endedAuctionWhere}, so "see all" lands on
 * exactly the rows counted here — read **longest closed first**: an auction that ended a week ago
 * with a buyer waiting is worse than one that ended an hour ago, and nothing else on this screen
 * will bring it up again.
 */
export async function offersWithEndedAuction(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: EndedAuctionOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);

  const where: Prisma.OfferWhereInput = {
    collectionId,
    AND: endedAuctionWhere(new Date()),
  };

  const [total, rows] = await Promise.all([
    collectionDb(collectionId).offer.count({ where }),
    collectionDb(collectionId).offer.findMany({
      where,
      orderBy: [{ endsAt: "asc" }, { offerNo: "desc" }],
      take: limit,
      select: {
        id: true,
        offerNo: true,
        name: true,
        price: true,
        currency: true,
        endsAt: true,
        platform: { select: { name: true } },
        sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
      },
    }),
  ]);

  const labeller = rows.some((row) => !row.name) ? await makeOfferLabeller(collectionId) : null;

  return {
    total,
    offers: rows.map((row) => ({
      offerId: row.id,
      offerNo: row.offerNo,
      label: offerDisplayLabel(row.name, row.sets, labeller),
      platformName: row.platform.name,
      price: row.price.toFixed(2),
      currency: row.currency,
      // Non-null by the `where` — an auction with no closing time is never in this set.
      endsAt: row.endsAt!,
    })),
  };
}

/** One offer waiting on the collector, as the Dashboard's *Offers to handle* lists it (#1811). */
export interface WaitingOffer {
  offerId: string;
  offerNo: number;
  label: string;
  platformName: string;
  /** The instant the row is aged from — see {@link WaitingOfferAge} — or null where none is known. */
  since: Date | null;
}

/**
 * What a waiting offer is aged by, and read oldest first by (#1811):
 *
 * - `state` — when it entered the state it is in (`stateChangedAt`): a Ready offer waiting to be
 *   published, a Pending one waiting for its administrator;
 * - `posted` — when it was last put up ({@link lastPostedOn}): a quick buy due for a refresh, whose
 *   state has not changed since it first went live however often it was reposted.
 */
export type WaitingOfferAge = "state" | "posted";

/**
 * The offers a filter of the offers list selects, **oldest first** — the Dashboard's read (#1811).
 *
 * The set is the list's own: the same overlays resolved the same way and handed to the same
 * `offerListWhere` as {@link listOffersPaginated} and {@link countOffers}, so a group's count is the
 * number of rows its *see all* link opens. Only the order is the Dashboard's — work waiting is read
 * longest-waiting first, where the list is read newest first.
 *
 * The ordering instant is read for every match and sorted here rather than in the database: the
 * posting instant is the later of two columns, which `orderBy` cannot say, and these are groups of
 * work waiting rather than the collection. Only the head is labelled.
 */
export async function offersWaiting(
  ownerId: string,
  collectionId: string,
  filters: Pick<OfferListFilters, "states" | "needsRefresh">,
  age: WaitingOfferAge,
  limit: number
): Promise<{ total: number; offers: WaitingOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const overlays = await resolveOfferOverlays(collectionId, filters);
  if (overlays.ids?.length === 0) return { total: 0, offers: [] };

  const matches = await collectionDb(collectionId).offer.findMany({
    where: offerListWhere(
      collectionId,
      filters,
      overlays.ids,
      overlays.platformSoldIds,
      overlays.refreshWhere
    ),
    select: { id: true, offerNo: true, stateChangedAt: true, listingDate: true, lastPostedAt: true },
  });
  const sinceOf = (row: (typeof matches)[number]): Date | null =>
    age === "state" ? row.stateChangedAt : lastPostedOn(row.listingDate, row.lastPostedAt);
  const head = matches
    .map((row) => ({ id: row.id, offerNo: row.offerNo, since: sinceOf(row) }))
    // Oldest first; an unknown instant last, and the offer number between two of the same instant
    // so a tie cannot reorder between two refreshes.
    .sort(
      (a, b) =>
        (a.since?.getTime() ?? Infinity) - (b.since?.getTime() ?? Infinity) || a.offerNo - b.offerNo
    )
    .slice(0, limit);

  const labelled = await labelWaitingOffers(collectionId, head);
  return { total: matches.length, offers: labelled.map(({ offer }) => offer) };
}

/**
 * The Dashboard's *Colnect prices to review* (#3046): the live Colnect offers due for a price
 * review, read through {@link offersDueForPriceReview} — the Listing *Price review* tab's own
 * derivation, so the count is the tab's. Longest due first; each row says why it is due. `null`
 * when no Colnect platform states a review period: the review is off, and the group is not shown.
 */
export async function offersDueForPriceReviewForDashboard(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: (WaitingOffer & { reason: PriceReviewReason })[] } | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const enabled = await collectionDb(collectionId).platform.count({
    where: { collectionId, platformModule: COLNECT_PLATFORM_MODULE, priceReviewDays: { not: null } },
  });
  if (enabled === 0) return null;
  const due = await offersDueForPriceReview(collectionId);
  const head = [...due.entries()]
    .map(([id, d]) => ({ id, since: d.status.dueSince, reason: d.reason }))
    .sort((a, b) => (a.since?.getTime() ?? Infinity) - (b.since?.getTime() ?? Infinity) || a.id.localeCompare(b.id))
    .slice(0, limit);
  const labelled = await labelWaitingOffers(collectionId, head);
  return { total: due.size, offers: labelled.map(({ offer, row }) => ({ ...offer, reason: row.reason })) };
}

/** Names the head of a waiting group — number, title (or derived label) and platform — in the
 *  head's own order, each beside the row it was made from. */
async function labelWaitingOffers<T extends { id: string; since: Date | null }>(
  collectionId: string,
  head: readonly T[]
): Promise<{ offer: WaitingOffer; row: T }[]> {
  if (head.length === 0) return [];
  const offers = await collectionDb(collectionId).offer.findMany({
    where: { id: { in: head.map((row) => row.id) }, collectionId },
    select: {
      id: true,
      offerNo: true,
      name: true,
      platform: { select: { name: true } },
      sets: { select: OFFER_SETS_SELECT, orderBy: OFFER_SETS_ORDER_BY },
    },
  });
  const labeller = offers.some((o) => !o.name) ? await makeOfferLabeller(collectionId) : null;
  const byId = new Map(offers.map((o) => [o.id, o]));
  return head.flatMap((row) => {
    const offer = byId.get(row.id);
    return offer
      ? [
          {
            offer: {
              offerId: row.id,
              offerNo: offer.offerNo,
              label: offerDisplayLabel(offer.name, offer.sets, labeller),
              platformName: offer.platform.name,
              since: row.since,
            },
            row,
          },
        ]
      : [];
  });
}

/** Why an offer needs action (#1811): one of the bell's collisions (#367, #1876), its listing
 *  having changed since it went up (#542), or a sold offer's listing still up on its own platform
 *  (#2343). */
export type OfferNeedsActionReason = OfferActionReason | "listing-changed" | "listing-to-close";

/** One offer of the *Needs action* set, with the reason it is listed under. */
export interface NeedsActionOffer extends WaitingOffer {
  reason: OfferNeedsActionReason;
}

/**
 * The offers list's *Needs action* set as one group, for the Dashboard (#1811) — the bell's five
 * groups (`offer-sold-elsewhere`, `offer-prepared-sold-elsewhere`, `offer-bidding-conflict`,
 * `offer-platform-sale-conflict`, `offer-listing-changed`) read from the same two derivations and put back together.
 *
 * - **The set** is the union `resolveOfferOverlays` makes for `needsAction=1`: {@link needsActionRows}
 *   and the drift `where`, so the count is the rows the group's link opens and each row is one the
 *   bell reports.
 * - **One row per offer**, under its worst reason: a collision is a double sale waiting to happen
 *   and the bell's red, so **collisions come first**, worst first as the bell reads them (most
 *   affected copies); then the offers still being prepared with a copy sold elsewhere (#1876), the
 *   bell's amber; then the listings changed since they went up, longest wrong first — again the
 *   bell's order.
 * - **The instant** is when a changed listing started diverging. A collision carries none: nothing
 *   records when the copy went elsewhere, and the bell does not age it either.
 */
export async function offersNeedingActionForDashboard(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{ total: number; offers: NeedsActionOffer[] }> {
  await assertCollectionOwner(ownerId, collectionId);
  const [collisions, drifted, toClose] = await Promise.all([
    needsActionRows(collectionId),
    collectionDb(collectionId).offer.findMany({
      where: { collectionId, ...LISTING_DRIFT_WHERE },
      orderBy: [{ listingContentChangedAt: "asc" }, { offerNo: "desc" }],
      select: { id: true, listingContentChangedAt: true },
    }),
    collectionDb(collectionId).offer.findMany({
      where: { collectionId, ...LISTING_TO_CLOSE_WHERE },
      orderBy: [{ listingToCloseAt: "asc" }, { offerNo: "desc" }],
      select: { id: true, listingToCloseAt: true },
    }),
  ]);

  // The bell's own order of the three, which is also the order of what each one has lost.
  const reasonOf = (row: NeedsActionRow): OfferActionReason =>
    row.soldCount > 0
      ? "sold-elsewhere"
      : row.biddingCount > 0
        ? "bidding-conflict"
        : "platform-sale-conflict";
  const byWorst = (a: NeedsActionRow, b: NeedsActionRow) =>
    b.deadCount - a.deadCount || a.offerId.localeCompare(b.offerId);
  const counted = collisions.filter(
    (row) => row.soldCount + row.biddingCount + row.platformSaleCount > 0
  );
  const flagged = counted
    .filter((row) => isLiveState(row.state))
    .sort(byWorst)
    .map((row) => ({
      id: row.offerId,
      reason: reasonOf(row) as OfferNeedsActionReason,
      since: null as Date | null,
    }));
  // An offer still being prepared is the bell's amber (#1876), so it follows the red collisions and
  // leads the changed listings, as the bell's own groups read.
  const prepared = counted
    .filter((row) => isPreparedState(row.state))
    .sort(byWorst)
    .map((row) => ({
      id: row.offerId,
      reason: "prepared-sold-elsewhere" as OfferNeedsActionReason,
      since: null as Date | null,
    }));
  const collided = new Set([...flagged, ...prepared].map((row) => row.id));
  // A sold offer is never a collision (those read live offers only) nor a changed listing (listed
  // states only), so the listings to close (#2343) need no de-duplication. They follow the red
  // collisions — the bell grades them red too, a listing still offering what has gone — and lead the
  // amber.
  const closing = toClose.map((row) => ({
    id: row.id,
    reason: "listing-to-close" as OfferNeedsActionReason,
    since: row.listingToCloseAt,
  }));
  const ordered = [
    ...flagged,
    ...closing,
    ...prepared,
    ...drifted
      .filter((row) => !collided.has(row.id))
      .map((row) => ({
        id: row.id,
        reason: "listing-changed" as OfferNeedsActionReason,
        since: row.listingContentChangedAt,
      })),
  ];

  const labelled = await labelWaitingOffers(collectionId, ordered.slice(0, limit));
  return {
    total: ordered.length,
    offers: labelled.map(({ offer, row }) => ({ ...offer, reason: row.reason })),
  };
}
