import "server-only";
import { collectionDb } from "../db-handles";
import { stampThumbIds } from "./stamp-pictures";

// The thumbnails of stamp rows (#2075; moved out of the phone's files in #3318): the phone's browsed
// issue and search hits, and the *What stamp is this?* shortlist. One read for the page; the choice
// is `stampThumbIds`, the phone stamp screen's own picture rule, so a row and the screen it opens
// show the same photo.

/**
 * Each of `stampIds`' thumbnail photo id — its own lead photo, else the lead photo of its copies
 * still on record (not disposed of), as the stamp screen reads them. A stamp with neither is absent.
 * The callers have already read the stamps as this collection's; the copies are held to it too.
 */
export async function loadStampThumbs(
  collectionId: string,
  stampIds: readonly string[]
): Promise<Map<string, string>> {
  if (stampIds.length === 0) return new Map();
  const ids = [...stampIds];
  const photos = await collectionDb(collectionId).photo.findMany({
    where: {
      OR: [
        { stampId: { in: ids } },
        { item: { stampId: { in: ids }, collectionId, disposedAt: null } },
      ],
    },
    select: {
      id: true,
      role: true,
      sortOrder: true,
      stampId: true,
      item: { select: { stampId: true, itemNo: true } },
    },
  });
  return stampThumbIds(
    photos.map((p) => ({
      id: p.id,
      role: p.role,
      sortOrder: p.sortOrder,
      stampId: p.stampId,
      copy: p.item ? { stampId: p.item.stampId, itemNo: p.item.itemNo } : null,
    }))
  );
}
