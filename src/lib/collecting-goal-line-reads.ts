import "server-only";
import { collectionDb } from "./db-handles";
import { getIntakeGoalHints, type IntakeGoalHints } from "./collecting-goal-reads";

// What the collecting goals say about the lines of an auction sale and of the receive side of a
// trade (#3130), and about the copies of a purchase (#3391) — the reads. **One batched read per page, keyed by stamp**, as the lines' wants
// are: the page's distinct stamps go through `getIntakeGoalHints` (#3126) once, and each row works
// its own answer out of that with the pure `goalLineReadings` (`collecting-goal-line-rules.ts`).
//
// Kept apart from the lines' own reads on purpose: a sale or a trade read in a collection without
// goals costs what it did, and the screens ask for this only when an active goal exists.
//
// Scoped to the owner's collection: a sale or a trade of another collection, or one that is not the
// caller's, gives the empty answer — never another collection's goals or copies.

const EMPTY: IntakeGoalHints = { baseCurrency: "", goals: [], formatNames: {}, stamps: {} };

/** The goals' say for every stamp on the lines of the sale's lots. */
export async function getAuctionSaleLineGoals(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<IntakeGoalHints> {
  const rows = await collectionDb(collectionId).auctionLotLine.findMany({
    where: { auctionLot: { auctionSale: { id: saleId, collectionId, collection: { ownerId } } } },
    select: { stampId: true },
    distinct: ["stampId"],
  });
  if (rows.length === 0) return EMPTY;
  return getIntakeGoalHints(
    ownerId,
    collectionId,
    rows.map((row) => row.stampId)
  );
}

/** The goals' say for every stamp on the trade's receive lines. Give lines are copies already in
 *  the inventory: their rows carry the stamp's goal mark (#3128) and need nothing from here. */
export async function getTradeReceiveLineGoals(
  ownerId: string,
  collectionId: string,
  tradeId: string
): Promise<IntakeGoalHints> {
  const rows = await collectionDb(collectionId).tradeLine.findMany({
    where: {
      side: "receive",
      stampId: { not: null },
      trade: { id: tradeId, collectionId, collection: { ownerId } },
    },
    select: { stampId: true },
    distinct: ["stampId"],
  });
  const stampIds = rows.flatMap((row) => (row.stampId ? [row.stampId] : []));
  if (stampIds.length === 0) return EMPTY;
  return getIntakeGoalHints(ownerId, collectionId, stampIds);
}

/** The goals' say for every stamp of the purchase's copies (#3391): the copy rows of the purchase
 *  screen work out what each copy would change (`collecting-goal-change-rules.ts`) from this. */
export async function getPurchaseCopyGoals(
  ownerId: string,
  collectionId: string,
  purchaseId: string
): Promise<IntakeGoalHints> {
  const rows = await collectionDb(collectionId).item.findMany({
    where: { collectionId, lot: { purchase: { id: purchaseId, collectionId, collection: { ownerId } } } },
    select: { stampId: true },
    distinct: ["stampId"],
  });
  if (rows.length === 0) return EMPTY;
  return getIntakeGoalHints(
    ownerId,
    collectionId,
    rows.map((row) => row.stampId)
  );
}
