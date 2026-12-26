import "server-only";
import type { DbTransaction } from "../db";
import { NotFoundError } from "./not-found";

// The short per-entity numbers (#432) — an issue's, a purchase's, a sale's, an auction lot's, a
// trade's, a Facebook post's, a proposal's — handed out from counters on the collection row. Moved
// out of the copies module (#3308): every module that creates a numbered row needs it, the catalogue
// among them, so it sits on the lowest layer. A copy's own number and an offer's stay with their
// modules (`holdings/copies.ts`).

/** The collection counters that hand out a short per-entity number (#432), keyed by the entity they
 * count. Adding one is a column here and a `<entity>No` on the row — nothing else in this file. */
const ENTITY_NUMBER_COUNTERS = {
  issue: "nextIssueNo",
  purchase: "nextPurchaseNo",
  sale: "nextSaleNo",
  auctionLot: "nextAuctionLotNo",
  trade: "nextTradeNo",
  facebookPost: "nextFacebookPostNo",
  proposal: "nextProposalNo",
} as const;

export type NumberedEntity = keyof typeof ENTITY_NUMBER_COUNTERS;

/** Hand out the next short number for one of the remaining major entities (#432) — an issue, a
 * purchase, a sale or an auction lot.
 *
 * The same statement as `allocateItemNumbers` (holdings/copies.ts) against a different column, and the same
 * reasoning: never `max + 1`, so a deleted row retires its number instead of passing it on. A
 * number a collector has quoted — typed into the quick-jump box (#431), written on a parcel — must
 * not later mean something else.
 *
 * Must be called with the transaction that creates the row, so a rolled-back creation also rolls
 * back the number it reserved. */
export async function allocateEntityNumber(
  client: DbTransaction,
  collectionId: string,
  entity: NumberedEntity
): Promise<number> {
  // The column name is chosen here from a closed set, never taken from a caller's string, so the
  // interpolation below cannot carry anything but one of the four identifiers above.
  const column = ENTITY_NUMBER_COUNTERS[entity];
  const rows = await client.$queryRawUnsafe<{ next: number }[]>(
    `UPDATE "collection" SET "${column}" = "${column}" + 1 WHERE "id" = $1 RETURNING "${column}" AS next`,
    collectionId
  );
  if (rows.length === 0) throw new NotFoundError("Collection not found.");
  // The statement returns the value *after* the bump, so the reserved number is the one below it.
  return rows[0].next - 1;
}
