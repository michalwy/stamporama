import "server-only";
import { collectionDb } from "../db-handles";
import { besideTheWork, countUse, installationCountsUse } from "../platform/use-count";
import { marketplaceWord, used } from "../platform/use-events";

/** Counts an offer that went up for sale, with the marketplace it went up on (#3685). Like `countUse` it returns
 *  at once and never throws; the offer's platform is read only where the installation counts use. */
export function countPublishedUse(collectionId: string, offerId: string): void {
  if (installationCountsUse()) besideTheWork(countWithItsMarketplace(collectionId, offerId));
}

async function countWithItsMarketplace(collectionId: string, offerId: string): Promise<void> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: { platform: { select: { platformModule: true } } },
  });
  if (offer) countUse(collectionId, used("offers_published", { marketplace: marketplaceWord(offer.platform.platformModule) }));
}
