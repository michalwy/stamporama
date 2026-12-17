import "server-only";
import { claimedSaleLines } from "../sale-cancel-rules";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "../db";
import { type OfferState, OPEN_OFFER_STATES } from "../offer-rules";
import { LISTED_OFFER_STATES } from "../offer-listing-drift";
import { claimCovers, type AllegroPaymentStatus } from "../allegro-sync-rules";

// The derived **"needs action"** overlay (ADR-0013 §4): which offers hold a copy that has sold
// elsewhere or is under the hammer, which live listings no longer match their record, and which
// have sold on a connected platform with no sale recorded here. The derivation only — the offers
// list reads it for its rows and filters; the lists of the bell and the Dashboard, which read it
// too, are still in `offers.ts`. Split out of `offers.ts` (#3301).

/** One flagged offer: how many of its copies are dead, and the platform it is listed on (so the
 *  filter facets can group without a second pass).
 *
 *  `deadCount` is the figure the list's badge has always shown — copies, counted once each,
 *  whatever killed them. The two beside it count the *reasons* (#367): a copy that is both sold
 *  elsewhere and held by a live auction is one dead copy and two problems, so they may sum to more
 *  than `deadCount` and deliberately are not derived from it. The notification centre needs them
 *  apart because the two ask for different things — a sold copy has to come out of the listing,
 *  a copy under the hammer has to wait for the auction to end (ADR-0013 §4, #167/#215). */
export interface NeedsActionRow {
  offerId: string;
  platformId: string;
  /** Live (`active`, `pending`) or still being prepared (`preparing`, `ready`, #1876) — the bell grades
   * the two apart, a prepared offer having nothing on a platform to sell twice. */
  state: OfferState;
  deadCount: number;
  /** Copies already sold through another set (#167). */
  soldCount: number;
  /** Copies another active offer currently has in active bidding (#215). */
  biddingCount: number;
  /** Copies another active offer has already **sold on a connected platform** (#499), the sale not
   * being recorded here yet — so `sale_line_item` says nothing about them and the two sources above
   * cannot see it. */
  platformSaleCount: number;
}

/**
 * Per active offer, the number of copies held in a set that has already sold elsewhere — a set
 * whose copy is on a `sale_line_item` but **not** through that set's own sale line — or that is
 * held by *another* active offer currently in active bidding (#215). Such an offer is stale on its
 * platform: the collector removes the dead set (decrement) or withdraws. A set that sold through
 * its own line is not counted (it is the sale, not a collision), and fully-sold offers are already
 * `sold` (#166), so only live offers are considered — `active`, and `pending` beside it (#1778), whose
 * post the administrator may approve with the dead copy still in it.
 *
 * An offer still being **prepared** (`preparing`, `ready`) is asked the sale half alone (#1876): it is
 * about to be posted with a copy that has gone, which is worth flagging, but nothing of it is up yet
 * — so a bid or an unrecorded platform sale elsewhere is not a collision with it, exactly as the trade
 * reservation does not reach it (#639).
 *
 * **One SQL query, evaluated in the database** — the previous in-memory derivation had to load
 * every active offer with its sets and copy ids on each call, which is tens of thousands of rows
 * at the collection sizes this is built for. Only flagged offers come back, so the result is small
 * whatever the collection's size. `offerIds` narrows the *reported* offers (a list page asking for
 * its own rows) without narrowing what they are compared against: the collision sources are always
 * the whole collection, or a bid on page 3 would not flag the twin on page 1.
 *
 * Every collision source is reached through a plain join, deliberately: sales **accumulate without
 * bound** (in time there are more sold copies than live ones), so `sale_line_item` must stay a
 * table the planner can either scan or probe by its UNIQUE `itemId` index, whichever its statistics
 * favour — pinning it into a materialized CTE would force a full scan that grows forever. Only the
 * bidding source is materialized: it is bounded by the handful of live auctions, and pre-grouping
 * it per copy turns what was a per-row correlated subplan (~180 ms at 15k offers) into one hash
 * join. `sale_line_item.itemId` is UNIQUE (ADR-0012), so the sale join cannot multiply a copy's row
 * and `COUNT(*)` counts each dead copy exactly once even when it is both sold and bid on.
 *
 * `offerCount > 1` is the mutual case: two live auctions on the same copy flag **both** offers, not
 * an arbitrary one of them.
 */
export async function needsActionRows(
  collectionId: string,
  offerIds?: string[],
  /** The offers with an unrecorded platform sale (#499), where the caller has already resolved them
   * — one request must not ask that comparison for twice. */
  platformSoldIds?: string[]
): Promise<NeedsActionRow[]> {
  if (offerIds && offerIds.length === 0) return [];
  const scope = offerIds
    ? Prisma.sql`AND o."id" IN (${Prisma.join(offerIds)})`
    : Prisma.empty;

  // Which offers have sold on a platform without the sale being recorded (#499) is decided in one
  // place — `unrecordedPlatformSales`, which compares an order against the sale claiming it — and
  // handed to the query as ids. Restating that comparison in SQL would be a second definition of
  // "recorded", which is the one thing this and the Allegro worklist must never have.
  const platformSold =
    platformSoldIds ?? [...(await unrecordedPlatformSales(collectionId)).keys()];
  const platformSoldItems = platformSold.length
    ? Prisma.sql`
      SELECT li4."itemId",
             MIN(o4."id") AS "offerId",
             COUNT(DISTINCT o4."id") AS "offerCount"
      FROM "offer" o4
      JOIN "offer_set" s4 ON s4."offerId" = o4."id"
      JOIN "offer_set_item" li4 ON li4."offerSetId" = s4."id"
      WHERE o4."id" IN (${Prisma.join(platformSold)})
        AND o4."state" = 'active'
      GROUP BY li4."itemId"`
    : // No outstanding sale anywhere: an empty relation of the right shape, so the query below needs
      // no second spelling.
      Prisma.sql`SELECT NULL::text AS "itemId", NULL::text AS "offerId", 0::bigint AS "offerCount" WHERE FALSE`;

  return prisma.$queryRaw<NeedsActionRow[]>`
    WITH platform_sold_items AS MATERIALIZED (${platformSoldItems}),
    bidding_items AS MATERIALIZED (
      SELECT li2."itemId",
             MIN(o2."id") AS "offerId",
             COUNT(DISTINCT o2."id") AS "offerCount"
      FROM "offer" o2
      JOIN "offer_set" s2 ON s2."offerId" = o2."id"
      JOIN "offer_set_item" li2 ON li2."offerSetId" = s2."id"
      WHERE o2."collectionId" = ${collectionId}
        AND o2."state" = 'active'
        AND o2."inActiveBidding" = TRUE
      GROUP BY li2."itemId"
    )
    SELECT o."id" AS "offerId", o."platformId" AS "platformId", o."state" AS "state",
           COUNT(*)::int AS "deadCount",
           COUNT(*) FILTER (
             WHERE sl."id" IS NOT NULL AND sl."offerSetId" IS DISTINCT FROM s."id"
           )::int AS "soldCount",
           COUNT(*) FILTER (
             WHERE o."state" IN ('active', 'pending')
               AND b."itemId" IS NOT NULL AND (b."offerCount" > 1 OR b."offerId" <> o."id")
           )::int AS "biddingCount",
           COUNT(*) FILTER (
             WHERE o."state" IN ('active', 'pending')
               AND p."itemId" IS NOT NULL AND (p."offerCount" > 1 OR p."offerId" <> o."id")
           )::int AS "platformSaleCount"
    FROM "offer" o
    JOIN "offer_set" s ON s."offerId" = o."id"
    JOIN "offer_set_item" li ON li."offerSetId" = s."id"
    LEFT JOIN "sale_line_item" sli ON sli."itemId" = li."itemId"
    LEFT JOIN "sale_line" sl ON sl."id" = sli."saleLineId"
    LEFT JOIN bidding_items b ON b."itemId" = li."itemId"
    LEFT JOIN platform_sold_items p ON p."itemId" = li."itemId"
    WHERE o."collectionId" = ${collectionId}
      AND o."state" IN ('active', 'pending', 'preparing', 'ready')
      ${scope}
      AND (
        (sl."id" IS NOT NULL AND sl."offerSetId" IS DISTINCT FROM s."id")
        OR (
          o."state" IN ('active', 'pending')
          AND (
            (b."itemId" IS NOT NULL AND (b."offerCount" > 1 OR b."offerId" <> o."id"))
            OR (p."itemId" IS NOT NULL AND (p."offerCount" > 1 OR p."offerId" <> o."id"))
          )
        )
      )
    GROUP BY o."id", o."platformId", o."state"
  `;
}

/** The flagged offers as the list rows want them: offer id → dead-copy count. */
export async function needsActionCounts(
  collectionId: string,
  offerIds?: string[],
  platformSoldIds?: string[]
): Promise<Map<string, number>> {
  const rows = await needsActionRows(collectionId, offerIds, platformSoldIds);
  return new Map(rows.map((r) => [r.offerId, r.deadCount]));
}

/**
 * The `where` for an offer whose live listing no longer matches this record (#542).
 *
 * **Both** halves, always: the flag is set *and* the offer is still up. Written once and read by the
 * filter, the id resolution and the notification centre, so no surface can decide for itself whether
 * a withdrawn listing still counts (it does not — what a closed listing said is history).
 */
export const LISTING_DRIFT_WHERE: Prisma.OfferWhereInput = {
  listingContentChangedAt: { not: null },
  state: { in: [...LISTED_OFFER_STATES] },
};

/**
 * The `where` for an offer **sold here whose listing is still up on its own platform** (#2343): its
 * last set went into a sale on another platform. Both halves, as above — the stamp and `sold` — so an
 * offer taken back out of `sold` stops counting without anything clearing it.
 */
export const LISTING_TO_CLOSE_WHERE: Prisma.OfferWhereInput = {
  listingToCloseAt: { not: null },
  state: "sold",
};

/** The flagged offers as the overlays want them: one row per offer, with the platform the facet
 * counts group by. Deliberately the same shape `needsActionRows` hands back for its own flagged set,
 * since #542 folded the two into one selection. A sold offer whose listing is still up on its own
 * platform (#2343) is the same kind of work — a listing on a marketplace that only the collector can
 * put right — so *Needs action* selects it here too. */
export async function listingDriftRows(
  collectionId: string,
  /** The search's own resolved ids, where one is active (#465) — narrowing the *reported* offers,
   * exactly as `needsActionRows` takes it. An empty list is an empty answer, not an open one. */
  offerIds?: string[]
): Promise<{ offerId: string; platformId: string }[]> {
  if (offerIds && offerIds.length === 0) return [];
  const rows = await prisma.offer.findMany({
    where: {
      collectionId,
      OR: [LISTING_DRIFT_WHERE, LISTING_TO_CLOSE_WHERE],
      ...(offerIds ? { id: { in: offerIds } } : {}),
    },
    select: { id: true, platformId: true },
  });
  return rows.map((r) => ({ offerId: r.id, platformId: r.platformId }));
}

/** A listing that has **sold on a connected platform** with no sale recorded here yet (#499). */
export interface UnrecordedPlatformSale {
  /** The marketplace's own order number — what the worklist is keyed on, and what a sale recorded
   * from it carries as its `externalRef`. */
  orderId: string;
  /** What the platform says about the money: `paid`, or `unpaid` while the buyer has not settled.
   * Never `cancelled` — a withdrawn order is not a sale waiting to be recorded. */
  paymentStatus: Exclude<AllegroPaymentStatus, "cancelled">;
  boughtAt: Date;
}

/**
 * Which offers have sold on Allegro without the sale having been recorded here (#499).
 *
 * The observation is the sync's (#467) and the definition of *recorded* is the worklist's — shared
 * through `claimCovers`, so this flag and that screen can never disagree about what is outstanding.
 * What is added here is only where it is **shown**: the offer list is the screen the collector works
 * from, and until now a listing that had sold went on reading *Active* there with its copies still
 * in every other listing they are in.
 *
 * Deliberately scoped to **live** offers. Orders accumulate without bound — in time there are more
 * of them than there are listings — while what can still be flagged is bounded by what is up for
 * sale, so the read is bounded by the smaller of the two. A `sold` offer is the sale recorded, which
 * is the thing this is waiting for; a withdrawn one is a decision already taken.
 *
 * Where an offer has more than one outstanding order against it — a quantity listing bought by two
 * people — the **earliest** is reported: it is the one that has been waiting longest, and the row
 * has space for one.
 *
 * `offerIds` narrows the read to a known set — what an offer's **own screen** asks for (#505),
 * where the answer is about one listing and the collection-wide scan is the whole cost of it.
 */
export async function unrecordedPlatformSales(
  collectionId: string,
  offerIds?: string[]
): Promise<Map<string, UnrecordedPlatformSale>> {
  if (offerIds?.length === 0) return new Map();
  const lines = await prisma.allegroOrderLine.findMany({
    where: {
      collectionId,
      offerId: offerIds ? { in: offerIds } : { not: null },
      offer: { state: { in: [...OPEN_OFFER_STATES] } },
      allegroOrder: {
        // A cancelled order is not a sale (`lineAwaitsSale`), and one a merged order has taken over
        // (#495) is asked for on the order that absorbed it, never twice.
        paymentStatus: { not: "cancelled" },
        supersededByOrderId: null,
      },
    },
    orderBy: { boughtAt: "asc" },
    select: {
      offerId: true,
      allegroOrder: { select: { orderId: true, paymentStatus: true, boughtAt: true } },
    },
  });
  if (lines.length === 0) return new Map();

  const claims = await prisma.sale.findMany({
    where: { collectionId, externalRef: { in: [...new Set(lines.map((l) => l.allegroOrder.orderId))] } },
    select: {
      externalRef: true,
      status: true,
      lines: { select: { offerId: true } },
      cancelledLines: { select: { offerId: true } },
    },
  });
  // A cancelled sale (#2500) accounts for what it had sold: its order is no unrecorded sale.
  const claimByOrder = new Map(
    claims.flatMap((sale) =>
      sale.externalRef ? [[sale.externalRef, claimedSaleLines(sale).map((line) => line.offerId)] as const] : []
    )
  );

  const out = new Map<string, UnrecordedPlatformSale>();
  for (const line of lines) {
    const { orderId, paymentStatus, boughtAt } = line.allegroOrder;
    if (claimCovers(claimByOrder.get(orderId) ?? null, line.offerId)) continue;
    // Earliest first from the query, so the first one seen for an offer is the one to report.
    if (!line.offerId || out.has(line.offerId)) continue;
    out.set(line.offerId, {
      orderId,
      paymentStatus: paymentStatus === "paid" ? "paid" : "unpaid",
      boughtAt,
    });
  }
  return out;
}
