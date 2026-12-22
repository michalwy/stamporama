import "server-only";
import { collectionDb, personDb } from "../db-handles";
import { normalizeLanguage } from "../languages";

// The collection's default language (#293): the language its own entity text is written in, which
// decides what needs a translation. Moved out of `collections.ts` (#3300).

/**
 * Set the language the collection's own entity text is written in (#293). Platforms listing in
 * this language need no translations — it is excluded from the per-language inputs and resolves
 * straight to each entity's default column. Changing it does not move any text: existing
 * translation rows stay as they are, so the new default language's rows (if any) simply become
 * redundant rather than being merged in.
 */
export async function setCollectionDefaultLanguage(
  ownerId: string,
  collectionId: string,
  language: string
): Promise<void> {
  const code = normalizeLanguage(language);
  if (!code) throw new Error("A default language is required.");
  const col = await personDb(ownerId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
  await collectionDb(collectionId).collection.update({
    where: { id: collectionId },
    data: { defaultLanguage: code },
  });
}
