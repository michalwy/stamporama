// An offer's (`Offer`) writes on behalf of a marketplace module (#3310, #3311, ADR-0092): the
// offers module owns the offer table, so a marketplace (Colnect, Allegro, Delcampe, Facebook)
// decides *what* its listing says about an offer — the category and profile it is listed with, the
// id it has there, the bidding seen on it, the market read beside it, the post it is a lot of — and
// calls these to write it.
//
// The offer row carries a group of columns for each marketplace, named after it. Colnect, Allegro
// and Delcampe each get one writer typed to **its own columns only**, so it can reach neither
// another marketplace's columns nor the offer's own (state, price, texts): those change through the
// offers module's lifecycle and update functions, and through `recordObservedBidding` below.
// Facebook's writes are a post's — which lot an offer is, the text frozen when it went up, the
// closing time and the link its lots share — and each is a function of its own, further down.
//
// Each takes the caller's client: the collection's handle when the write stands alone, or a transaction (`tx`) when
// it is one step of the caller's own — optional and last where both happen, required and first
// (`…Tx`) where the write only ever is a step of a transaction. None of them checks ownership or
// the offer's platform; the caller has done that before it calls, exactly as it did when the writes
// were inline.

import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "../db";
import { collectionDb } from "../db-handles";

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
  collectionId: string,
  offerId: string,
  columns: ColnectOfferColumns,
  client: OfferWriter = collectionDb(collectionId)
): Promise<void> {
  await client.offer.update({ where: { id: offerId, collectionId }, data: columns });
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
  collectionId: string,
  offerId: string,
  columns: AllegroOfferColumns,
  client: OfferWriter = collectionDb(collectionId)
): Promise<void> {
  await client.offer.update({ where: { id: offerId, collectionId }, data: columns });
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
  collectionId: string,
  offerId: string,
  columns: DelcampeOfferColumns,
  client: OfferWriter = collectionDb(collectionId)
): Promise<void> {
  await client.offer.update({ where: { id: offerId, collectionId }, data: columns });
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
  collectionId: string,
  offerId: string,
  write: ObservedBiddingWrite,
  now: Date,
  client: OfferWriter = collectionDb(collectionId)
): Promise<void> {
  await client.offer.update({
    where: { id: offerId, collectionId },
    data: {
      ...write,
      ...(write.inActiveBidding ? { biddingNoticeAt: now } : {}),
    },
  });
}

// ---------------------------------------------------------------------------
// Facebook: an offer as a lot of a post
// ---------------------------------------------------------------------------

/**
 * Make an offer a lot of a Facebook post, under `lotNo` (#1862). `endsAt`, where it is given, is the
 * closing time the post's auctions share, written in the same statement; left out, the offer's own
 * closing time stays.
 */
export async function placeOfferInFacebookPostTx(
  tx: DbTransaction,
  offerId: string,
  lot: { postId: string; lotNo: number; endsAt?: Date | null }
): Promise<void> {
  await tx.offer.update({
    where: { id: offerId },
    data: {
      facebookPostId: lot.postId,
      facebookLotNo: lot.lotNo,
      ...(lot.endsAt !== undefined ? { endsAt: lot.endsAt } : {}),
    },
  });
}

/** Take an offer out of its Facebook post: it names no post and has no lot number. What becomes of
 *  the post and of the lots after it is the caller's. */
export async function takeOfferOutOfFacebookPostTx(tx: DbTransaction, offerId: string): Promise<void> {
  await tx.offer.update({
    where: { id: offerId },
    data: { facebookPostId: null, facebookLotNo: null },
  });
}

/** Give a post's lot another number. The unique (post, lot) index is checked row by row, so a
 *  renumbering goes through negatives first — the caller's loop. */
export async function setFacebookLotNoTx(tx: DbTransaction, offerId: string, lotNo: number): Promise<void> {
  await tx.offer.update({ where: { id: offerId }, data: { facebookLotNo: lotNo } });
}

/** Delete the offers that go with a deleted post (#2060). Every image an offer owns goes with its
 *  row by cascade, never its file: the caller reads those first and deletes them once its
 *  transaction is in. */
export async function deleteFacebookPostLotsTx(tx: DbTransaction, offerIds: readonly string[]): Promise<void> {
  await tx.offer.deleteMany({ where: { id: { in: [...offerIds] } } });
}

/** Keep the text an offer's post went up with (#1800): the snapshot Facebook's own rules built. */
export async function setFacebookPostSnapshot(
  collectionId: string,
  offerId: string,
  snapshot: Prisma.InputJsonObject,
  client: OfferWriter = collectionDb(collectionId)
): Promise<void> {
  await client.offer.update({ where: { id: offerId, collectionId }, data: { facebookPostSnapshot: snapshot } });
}

/** Let these offers' post text follow the template again (#1800): the snapshot goes, where there
 *  is one. */
export async function clearFacebookPostSnapshots(
  collectionId: string,
  offerIds: readonly string[],
  client: OfferWriter = collectionDb(collectionId)
): Promise<void> {
  await client.offer.updateMany({
    where: { id: { in: [...offerIds] }, collectionId, facebookPostSnapshot: { not: Prisma.DbNull } },
    data: { facebookPostSnapshot: Prisma.DbNull },
  });
}

/** Give these offers one closing time — the auctions of a post close together (#1862), and an
 *  approval may state when (#1779). */
export async function setOffersClosingTime(
  collectionId: string,
  offerIds: readonly string[],
  endsAt: Date | null,
  client: OfferWriter = collectionDb(collectionId)
): Promise<void> {
  await client.offer.updateMany({ where: { id: { in: [...offerIds] }, collectionId }, data: { endsAt } });
}

/**
 * Give the lots of a post the post's link, where a lot has none — and, on an approval, where it
 * still carries the pending post's (`replacing`, #1778). A lot left out never went up, so it has no
 * address in the group (#2560).
 */
export async function linkFacebookPostLots(
  collectionId: string,
  postId: string,
  link: string,
  options: { leftOut: readonly string[]; replacing: string | null },
  client: OfferWriter = collectionDb(collectionId)
): Promise<void> {
  await client.offer.updateMany({
    where: {
      facebookPostId: postId,
      id: { notIn: [...options.leftOut] },
      OR: [{ url: null }, { url: "" }, ...(options.replacing ? [{ url: options.replacing }] : [])],
    },
    data: { url: link },
  });
}
