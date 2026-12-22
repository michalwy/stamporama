import "server-only";
import { collectionDb } from "../db-handles";
import { normalizeMarketCode } from "../market-anchoring";
import { forgetRealizationRatios } from "../realization-ratio-cache";

// The collection's home market (#1634, ADR-0064), which market value anchors on. Moved out of
// `collections.ts` (#3300).

/**
 * Set the collection's home market (#1634; ADR-0064): what every area naming no anchoring markets
 * anchors on, and what a result whose contacts name no market counts as. Re-values nothing stored —
 * market value is computed on demand, so the next read answers under the new market.
 */
export async function setCollectionHomeMarket(
  ownerId: string,
  collectionId: string,
  market: string
): Promise<void> {
  const code = normalizeMarketCode(market);
  if (!code) throw new Error("The home market is a two-letter country code, such as PL.");
  const col = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
  await collectionDb(collectionId).collection.update({
    where: { id: collectionId },
    data: { homeMarket: code },
  });
  forgetRealizationRatios();
}
