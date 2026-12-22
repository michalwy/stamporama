import "server-only";
import { collectionDb } from "../db-handles";
import { parseScanSheetTtlSetting } from "../scan-sheet-cleanup-rules";

// How long a collection keeps the card scans of a finished batch (#578). Moved out of
// `collections.ts` (#3300).

/**
 * Set how long this collection keeps the retained card scans of a batch it has finished with (#578),
 * or clear the setting so the collection defers to the instance again.
 *
 * The same shape as the closed-offer period above and the same grammar — `off` for keep for ever,
 * `0` to sweep at the next pass, otherwise days — but its own column, because a collector may keep
 * card scans for ever while purging offer images weekly.
 */
export async function setCollectionScanSheetTtl(
  ownerId: string,
  collectionId: string,
  raw: string | null
): Promise<void> {
  const value = parseScanSheetTtlSetting(raw);
  if (value === undefined) {
    throw new Error(
      'Retention must be a number of days (0 or more), or "off" to keep the scans for ever.'
    );
  }
  const col = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
  await collectionDb(collectionId).collection.update({
    where: { id: collectionId },
    data: { scanSheetTtlDays: value },
  });
}
