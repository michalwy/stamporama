import "server-only";
import { collectionDb } from "./db-handles";
import type { DbTransaction } from "./db";
import { LoggableError } from "./platform/error-text";

// A checked lot that was bought (#3816; ADR-0089 §18): its check is told which purchase it became, and its
// photos become that purchase's.

const GONE = "This lot is a purchase already, or its check was deleted. Nothing was saved.";

/** Refuse a lot that was bought before or is no longer there, before anything of the purchase is written. */
export async function assertLotCheckOpen(collectionId: string, checkId: string): Promise<void> {
  const open = await collectionDb(collectionId).lotCheck.count({ where: { id: checkId, collectionId, purchaseId: null } });
  if (open === 0) throw new LoggableError(GONE);
}

/**
 * Give a check's photos to the purchase it became, in the purchase's own transaction. They move, they are not
 * copied: the check goes on showing them, and a check deleted later leaves them where they are.
 */
export async function giveLotCheckToPurchase(
  tx: DbTransaction,
  collectionId: string,
  checkId: string,
  purchaseId: string
): Promise<void> {
  const { count } = await tx.lotCheck.updateMany({ where: { id: checkId, collectionId, purchaseId: null }, data: { purchaseId } });
  if (count === 0) throw new LoggableError(GONE);
  await tx.photo.updateMany({ where: { lotCheckId: checkId }, data: { lotCheckId: null, purchaseId } });
}
