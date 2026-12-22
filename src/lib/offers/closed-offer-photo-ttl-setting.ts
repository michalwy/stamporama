import "server-only";
import { collectionDb } from "../db-handles";
import { parseClosedOfferPhotoTtlSetting } from "../offer-photo-cleanup-rules";

// How long a collection's closed offers keep their listing images (#577). Moved out of
// `collections.ts` (#3300).

/**
 * Set how long this collection's closed offers keep their generated listing images (#577), or clear
 * the setting so the collection defers to the instance again.
 *
 * The stored value is the environment variable's own vocabulary — `off` for keep for ever, `0` to
 * purge at the next sweep, otherwise days — canonicalized here so nothing but a value the parser
 * understands ever reaches the column. `null` is not an absence of an answer to be defaulted away:
 * it *is* the answer "use the instance's", which is what the column exists to be able to say.
 */
export async function setCollectionClosedOfferPhotoTtl(
  ownerId: string,
  collectionId: string,
  raw: string | null
): Promise<void> {
  const value = parseClosedOfferPhotoTtlSetting(raw);
  if (value === undefined) {
    throw new Error(
      'Retention must be a number of days (0 or more), or "off" to keep the images for ever.'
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
    data: { closedOfferPhotoTtlDays: value },
  });
}
