import "server-only";
import { collectionDb } from "./db-handles";
import {
  cleanPhotoCovers,
  PhotoCoverValidationError,
  storedPhotoCover,
  type PhotoCover,
} from "./photo-cover-rules";

// Covers on a copy's photo (#1665; ADR-0066) — the writes, and the read the copy's page shows them
// from. Which photos an *offer* needs checked is the photo plan's question and is answered in
// `offer-photo-generation.ts`, beside the plan it is derived from.
//
// A cover belongs to the copy's photo and nothing else: it is never applied to that photo, only to
// the offer images rendered from it, and saving one is what marks the photo checked — so a photo
// with nothing to hide is saved with an empty list and never asked about again.

export { PhotoCoverValidationError };

/** A copy photo's covers and whether it has been checked. */
export interface PhotoCoverState {
  photoId: string;
  checked: boolean;
  covers: PhotoCover[];
}

function storedCovers(rows: readonly Parameters<typeof storedPhotoCover>[0][]): PhotoCover[] {
  return rows.flatMap((row) => storedPhotoCover(row) ?? []);
}

const COVER_ROWS = {
  orderBy: { sortOrder: "asc" },
  select: { shape: true, style: true, color: true, strength: true, x: true, y: true, width: true, height: true },
} as const;

/**
 * Replace a copy photo's covers with `raw` and mark it checked (#1665). An empty list is *nothing to
 * cover* — a decision, recorded like any other. Owner-checked through the copy the photo belongs
 * to; a stamp's photo or an offer's image is refused, since neither is ever covered.
 *
 * @throws {PhotoCoverValidationError} when the photo is not the owner's copy photo or a cover is
 *   unusable.
 */
export async function savePhotoCovers(
  ownerId: string,
  collectionId: string,
  photoId: string,
  raw: unknown
): Promise<PhotoCoverState> {
  const covers = cleanPhotoCovers(raw);
  const photo = await collectionDb(collectionId).photo.findUnique({
    where: { id: photoId, item: { collectionId } },
    select: { item: { select: { collection: { select: { ownerId: true } } } } },
  });
  if (!photo?.item || photo.item.collection.ownerId !== ownerId) {
    throw new PhotoCoverValidationError("Photo not found, or not a copy's photo.");
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.photoCover.deleteMany({ where: { photoId } });
    await tx.photoCover.createMany({
      data: covers.map((cover, sortOrder) => ({
        photoId,
        sortOrder,
        shape: cover.shape,
        style: cover.style,
        color: cover.color ?? null,
        strength: cover.strength ?? null,
        x: cover.x,
        y: cover.y,
        width: cover.width,
        height: cover.height,
      })),
    });
    await tx.photo.update({ where: { id: photoId }, data: { coversCheckedAt: new Date() } });
  });
  return { photoId, checked: true, covers };
}

/** Every photo of one copy with its covers, for the copy's page — owner-checked, empty for a copy
 *  that is not the owner's. */
export async function listItemPhotoCovers(
  ownerId: string,
  collectionId: string,
  itemId: string
): Promise<PhotoCoverState[]> {
  const rows = await collectionDb(collectionId).photo.findMany({
    where: { itemId, item: { collectionId, collection: { ownerId } } },
    select: { id: true, coversCheckedAt: true, covers: COVER_ROWS },
  });
  return rows.map((row) => ({
    photoId: row.id,
    checked: row.coversCheckedAt != null,
    covers: storedCovers(row.covers),
  }));
}

/**
 * Mark copy photos *nothing to cover* in one write (#1701) — the same record saving each with an
 * empty list leaves, so a later offer reuses it and the photo can still be given covers afterwards.
 * Only photos still unchecked are touched: one with covers keeps them, one already checked stays as
 * it was. Photos that are not the owner's copy photos are passed over rather than refused, since the
 * caller hands in a list it worked out itself. Returns the ids actually marked.
 */
export async function markPhotosNothingToCover(
  ownerId: string,
  collectionId: string,
  photoIds: readonly string[]
): Promise<string[]> {
  if (photoIds.length === 0) return [];
  const where = {
    id: { in: [...photoIds] },
    coversCheckedAt: null,
    covers: { none: {} },
    item: { collectionId, collection: { ownerId } },
  };
  const rows = await collectionDb(collectionId).photo.findMany({ where, select: { id: true } });
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  await collectionDb(collectionId).photo.updateMany({
    where: { id: { in: ids }, coversCheckedAt: null },
    data: { coversCheckedAt: new Date() },
  });
  return ids;
}
