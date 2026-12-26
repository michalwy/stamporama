import "server-only";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";

/** Whether the use of features in this collection is counted, where the installation counts it (#3685;
 *  ADR-0103). Switched off, it holds from the next event on; what was counted before stays where it was sent. */
export async function setCollectionCountUse(ownerId: string, collectionId: string, countUse: boolean): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  // From the browser, so a value that is no yes is a no.
  await collectionDb(collectionId).collection.update({ where: { id: collectionId }, data: { countUse: countUse === true } });
}
