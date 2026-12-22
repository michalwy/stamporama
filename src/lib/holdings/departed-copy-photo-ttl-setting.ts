import "server-only";
import { collectionDb } from "../db-handles";
import { parseDepartedCopyPhotoTtlSetting } from "../departed-copy-photo-rules";

// How long a collection's departed copies keep their full-resolution photos (#2547). Moved out of
// `collections.ts` (#3300).

/**
 * Set how long this collection's copies that have left keep their full-resolution photos (#2547), or
 * clear the setting so the collection defers to the instance again. The same grammar as the two
 * retentions above, its own column.
 */
export async function setCollectionDepartedCopyPhotoTtl(
  ownerId: string,
  collectionId: string,
  raw: string | null
): Promise<void> {
  const value = parseDepartedCopyPhotoTtlSetting(raw);
  if (value === undefined) {
    throw new Error(
      'Retention must be a number of days (0 or more), or "off" to keep the photos for ever.'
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
    data: { departedCopyPhotoTtlDays: value },
  });
}
