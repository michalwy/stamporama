import "server-only";
import { assertCollectionOwner } from "./collection-owner";
import { collectionDb } from "./db-handles";
import { heldCopiesWhere } from "./copy-counts";
import { formatItemNo } from "./item-number";
import { normalizeRole, sortPhotos } from "./photo-order";
import {
  measureFrameOf,
  PHOTO_FRAME_SELECT,
  type PhotoSummary,
} from "./photos";

// The photos of a stamp's copies (#1290), in the holdings module because *which* copies are the
// held ones is a holdings rule (#3423): the photos module below it cannot read that rule up.

/** How many of a stamp's copies' photos its own screen shows at most (#1290). A stamp held many times
 * over would otherwise draw hundreds of thumbnails into one strip; the card says how many there are. */
export const STAMP_COPY_PHOTO_LIMIT = 60;

/**
 * The photos of a stamp's copies, for the stamp's own screen (#1290) — the pictures of *the* pieces
 * held, beside the stamp's catalogue pictures of *a* specimen, so a copy's photo can be measured
 * where the stamp's size is written.
 *
 * Only the copies held now, exactly the ones the stamp's *you hold N* counts (`heldCopiesWhere`): none
 * sold, traded away, disposed of, lost or arrived damaged, nor a piece (a cover carrying it among
 * others is a picture of the cover) or a copy still undecided between variant trees (#3423). In
 * copy-number order, front before back. Each is titled with the copy
 * it belongs to and carried as an extra, so the strip names the piece rather than badging a dozen
 * *Front*s it cannot tell apart.
 */
export async function listStampCopyPhotos(
  ownerId: string,
  collectionId: string,
  stampId: string
): Promise<{ photos: PhotoSummary[]; total: number }> {
  await assertCollectionOwner(ownerId, collectionId);
  const where = { item: heldCopiesWhere(collectionId, [stampId]) };
  const [total, rows] = await Promise.all([
    collectionDb(collectionId).photo.count({ where }),
    collectionDb(collectionId).photo.findMany({
      where,
      select: {
        id: true,
        role: true,
        title: true,
        sortOrder: true,
        ...PHOTO_FRAME_SELECT,
        item: { select: { itemNo: true } },
      },
      orderBy: [{ item: { itemNo: "asc" } }, { sortOrder: "asc" }],
    }),
  ]);
  const photos = rows
    .sort(
      (a, b) =>
        (a.item?.itemNo ?? 0) - (b.item?.itemNo ?? 0) ||
        sortPhotos(
          { role: normalizeRole(a.role), sortOrder: a.sortOrder },
          { role: normalizeRole(b.role), sortOrder: b.sortOrder }
        )
    )
    .slice(0, STAMP_COPY_PHOTO_LIMIT)
    .map((p) => {
      const role = normalizeRole(p.role);
      const what = role === "front" ? "Front" : role === "back" ? "Back" : (p.title ?? "Photo");
      return {
        id: p.id,
        role: null,
        title: `Copy ${formatItemNo(p.item?.itemNo ?? 0)} · ${what}`,
        sortOrder: p.sortOrder,
        measureFrame: measureFrameOf(p),
      } satisfies PhotoSummary;
    });
  return { photos, total };
}
