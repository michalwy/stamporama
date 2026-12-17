// An offer's (`Offer`) writes on behalf of a marketplace module (#3310, ADR-0092): the offers
// module owns the offer table, so a marketplace (Colnect, Allegro, Delcampe) decides *what* its
// listing says about an offer — the category and profile it is listed with, the id it has there,
// the bidding seen on it, the market read beside it — and calls these to write it.
//
// The offer row carries a group of columns for each marketplace, named after it. Each marketplace
// gets one writer typed to **its own columns only**, so it can reach neither another marketplace's
// columns nor the offer's own (state, price, texts): those change through the offers module's
// lifecycle and update functions, and through `recordObservedBidding` below.
//
// Each takes the caller's client last: `prisma` when the write stands alone, which is every call
// today, or a transaction (`tx`) when it is one step of the caller's own. None of them checks
// ownership or the offer's platform; the caller has done that before it calls, exactly as it did
// when the writes were inline.

import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { prisma, type DbTransaction } from "../db";

/** Either the client or a transaction's — the writes below are the same either way. */
type OfferWriter = Pick<DbTransaction, "offer">;

// ---------------------------------------------------------------------------
// Each marketplace's own columns
// ---------------------------------------------------------------------------

/** The columns of an offer that are Colnect's: the last read of Colnect's market for it (#696). */
export type ColnectOfferColumns = Pick<
  Prisma.OfferUncheckedUpdateInput,
  "colnectMarketRead" | "colnectMarketReadAt"
>;

/** Write Colnect's columns of one offer — only the ones named. */
export async function writeColnectOfferColumns(
  offerId: string,
  columns: ColnectOfferColumns,
  client: OfferWriter = prisma
): Promise<void> {
  await client.offer.update({ where: { id: offerId }, data: columns });
}

/** The columns of an offer that are Allegro's: the listing profile it publishes with, its category
 *  with where that came from and the answers to its parameters (#494), and the listing's id and
 *  publication status on Allegro. */
export type AllegroOfferColumns = Pick<
  Prisma.OfferUncheckedUpdateInput,
  | "allegroListingProfileId"
  | "allegroCategoryId"
  | "allegroCategoryName"
  | "allegroCategoryPath"
  | "allegroCategorySource"
  | "allegroCategoryMatchedOn"
  | "allegroCategoryParameters"
  | "allegroOfferId"
  | "allegroPublishStatus"
>;

/** Write Allegro's columns of one offer — only the ones named. */
export async function writeAllegroOfferColumns(
  offerId: string,
  columns: AllegroOfferColumns,
  client: OfferWriter = prisma
): Promise<void> {
  await client.offer.update({ where: { id: offerId }, data: columns });
}

/** The columns of an offer that are Delcampe's: the listing profile it is exported with, its
 *  category with where that came from, and the listing's item id on Delcampe (#611). */
export type DelcampeOfferColumns = Pick<
  Prisma.OfferUncheckedUpdateInput,
  | "delcampeListingProfileId"
  | "delcampeCategoryId"
  | "delcampeCategoryName"
  | "delcampeCategoryPath"
  | "delcampeCategorySource"
  | "delcampeCategoryMatchedOn"
  | "delcampeItemId"
>;

/** Write Delcampe's columns of one offer — only the ones named. */
export async function writeDelcampeOfferColumns(
  offerId: string,
  columns: DelcampeOfferColumns,
  client: OfferWriter = prisma
): Promise<void> {
  await client.offer.update({ where: { id: offerId }, data: columns });
}

// ---------------------------------------------------------------------------
// Bidding a marketplace saw on an auction
// ---------------------------------------------------------------------------

/**
 * What a marketplace's sight of an auction changes on the offer behind it (#481) — only the fields
 * that should change. The marketplace's own pure rule decides them (`bidWriteFor` for Allegro,
 * `delcampeBidWriteFor` for Delcampe): the flag is only ever raised, the standing bid is only in the
 * offer's own currency, and a closed offer is never written to.
 */
export interface ObservedBiddingWrite {
  inActiveBidding?: true;
  /** The standing bid, in the offer's own currency. */
  price?: string;
  priceCheckedAt?: Date;
  bidderCount?: number;
  /** The listing's closing time as the marketplace states it (#490). */
  endsAt?: Date;
}

/**
 * Carry the bidding a marketplace saw onto one offer (#481).
 *
 * Flagging it *is* the news, so the notice (`biddingNoticeAt`) is raised in the same write that
 * raises the flag — never on a refresh of a bid already flagged, which would put an auction back on
 * the bell every time somebody outbid somebody else. It is cleared when the collector opens the
 * offer.
 */
export async function recordObservedBidding(
  offerId: string,
  write: ObservedBiddingWrite,
  now: Date,
  client: OfferWriter = prisma
): Promise<void> {
  await client.offer.update({
    where: { id: offerId },
    data: {
      ...write,
      ...(write.inActiveBidding ? { biddingNoticeAt: now } : {}),
    },
  });
}
