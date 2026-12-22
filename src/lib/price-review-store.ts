import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { collectionDb } from "./db-handles";
import { COLNECT_PLATFORM_MODULE } from "./platform-modules";
import {
  PRICE_REVIEW_STATES,
  priceReviewReadIsFresh,
  priceReviewStatus,
  type PriceReviewReason,
  type PriceReviewStatus,
} from "./price-review";

// Price review of live listings (#3046) — the database half. Which offers are due is not a column:
// it is the period (per platform), two dates per offer and the date its strategy's rules last
// changed, so it is computed when asked, over a minimal read of the live Colnect offers. Nothing is
// written by asking, and nothing runs in the background (the owner, 2026-12-12).

/** The `where` for an offer the price review can ever look at: live on Colnect, with a period set
 *  on its platform. */
export const PRICE_REVIEW_CANDIDATE_WHERE: Prisma.OfferWhereInput = {
  state: { in: [...PRICE_REVIEW_STATES] },
  platform: { platformModule: COLNECT_PLATFORM_MODULE, priceReviewDays: { not: null } },
};

const STATUS_SELECT = {
  id: true,
  priceSetAt: true,
  priceReviewedAt: true,
  listingDate: true,
  createdAt: true,
  colnectMarketReadAt: true,
  platform: { select: { priceReviewDays: true } },
  pricingStrategy: { select: { definitionChangedAt: true } },
} satisfies Prisma.OfferSelect;

type StatusRow = Prisma.OfferGetPayload<{ select: typeof STATUS_SELECT }>;

/** One due offer's review state, as the Listing tab and its filters read it. */
export interface DuePriceReview {
  status: PriceReviewStatus;
  reason: PriceReviewReason;
  /** The stored Colnect read was taken late enough to review on. */
  readFresh: boolean;
}

function statusOf(row: StatusRow, now: Date): PriceReviewStatus {
  return priceReviewStatus(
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
}

/** The offers due for a price review among those `where` holds, keyed by id. */
export async function offersDueForPriceReview(
  collectionId: string,
  where: Prisma.OfferWhereInput = {},
  now: Date = new Date()
): Promise<Map<string, DuePriceReview>> {
  const rows = await collectionDb(collectionId).offer.findMany({
    where: { AND: [{ collectionId }, PRICE_REVIEW_CANDIDATE_WHERE, where] },
    select: STATUS_SELECT,
  });
  const due = new Map<string, DuePriceReview>();
  for (const row of rows) {
    const status = statusOf(row, now);
    if (!status.due || !status.reason) continue;
    due.set(row.id, { status, reason: status.reason, readFresh: priceReviewReadIsFresh(status, row.colnectMarketReadAt) });
  }
  return due;
}

/** How many offers of the collection are due — the Dashboard's line and the Listing tab's count. */
export async function countOffersDueForPriceReview(collectionId: string, now: Date = new Date()): Promise<number> {
  return (await offersDueForPriceReview(collectionId, {}, now)).size;
}

/** The review state of the given offers, whether due or not — what a Listing row and the review run
 *  read. Offers that are not live on a platform with a period are absent. */
export async function readPriceReviewStatuses(
  collectionId: string,
  offerIds: readonly string[],
  now: Date = new Date()
): Promise<Map<string, { status: PriceReviewStatus; readAt: Date | null }>> {
  if (offerIds.length === 0) return new Map();
  const rows = await collectionDb(collectionId).offer.findMany({
    where: { AND: [{ collectionId, id: { in: [...offerIds] } }, PRICE_REVIEW_CANDIDATE_WHERE] },
    select: STATUS_SELECT,
  });
  return new Map(rows.map((row) => [row.id, { status: statusOf(row, now), readAt: row.colnectMarketReadAt }]));
}

/**
 * Records that the collector looked at these live offers' prices and kept them (#3046): *Mark
 * reviewed, price kept* on the Price review tab. Only live offers are stamped; the rest are named.
 */
export async function markOffersPriceReviewed(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[],
  now: Date = new Date()
): Promise<{ reviewed: string[]; skipped: { offerId: string; message: string }[] }> {
  const col = await collectionDb(collectionId).collection.findUnique({ where: { id: collectionId }, select: { ownerId: true } });
  if (!col || col.ownerId !== ownerId) throw new Error("Collection not found or access denied.");
  const live = await collectionDb(collectionId).offer.findMany({
    where: { collectionId, id: { in: [...offerIds] }, state: { in: [...PRICE_REVIEW_STATES] } },
    select: { id: true },
  });
  const ids = live.map((o) => o.id);
  if (ids.length > 0) {
    await collectionDb(collectionId).offer.updateMany({ where: { id: { in: ids }, collectionId }, data: { priceReviewedAt: now } });
  }
  const liveSet = new Set(ids);
  return {
    reviewed: ids,
    skipped: offerIds
      .filter((id) => !liveSet.has(id))
      .map((offerId) => ({ offerId, message: "Not live any more — only an active or paused listing is reviewed." })),
  };
}
