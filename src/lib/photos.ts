import "server-only";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { ownedCollection } from "./collection-owner";
import type { DbTransaction } from "./db";
import { collectionDb, forEachNotClosed, instanceTaskDb } from "./db-handles";
import type { Prisma } from "@/generated/prisma/client";
import {
  getActiveStorage,
  getStorage,
  permanentPrefix,
  stagingPrefix,
  variantKey,
  type PhotoVariant,
} from "./storage";
import {
  FULL_MAX_EDGE,
  MAX_UPLOAD_BYTES,
  isAcceptedMime,
  processImage,
  turnImage,
  UnsupportedImageError,
} from "./photos/process";
import { dropFile } from "./file-uploads";
import { PICTURE_HEAD_BYTES, pictureMimeOf } from "./photos/picture-mime";
import { photoMeasureFrame, type MeasureFrame, type PhotoPixels } from "./photo-measure-frame";
import { normalizeRole, sortPhotos, type PhotoRole } from "./photo-order";
// Moved to a pure module so the unit suite can hold the order (#2075); kept importable from here.
export { normalizeRole, sortPhotos, type PhotoRole };
import { asQuarterTurn, isSideways } from "./tile-turn";
import { pieceIsItsStamp } from "./tile-stamp-photo";
import {
  PHOTO_SOURCE_MAX_LENGTH,
  normalizePhotoSource,
  photoSourceTooLong,
} from "./photo-source";
import { VARIANT_FLAG_SELECT, childIsVariant } from "./variant-classification";
import { parsePhotoScaleInput, photoScaleColumns, type PhotoScaleColumns } from "./photo-scale";
import { logError } from "./platform/server-log";
import { NotFoundError } from "./platform/not-found";

// Server-side photo domain for inventory copies (#112) and catalog stamps (#137, ADR-0011).
// Collection-scoped throughout; owner checks live here, never in UI. Bytes are handled via the
// storage interface — this module is the only place that reconciles `Photo`/`PhotoUpload` rows
// with stored bytes so there are never orphaned files.
//
// A `Photo` is **polymorphic**: it hangs off exactly one owner — an `Item`, a `Stamp`, an `Offer`, a
// scan tile or a `Purchase`.
// The change-set apply / list / byte-cleanup logic is written once over a `PhotoOwner` and exposed
// through thin per-owner wrappers so callers stay explicit about what they own.
//
// Offer-owned images (#311) deliberately do **not** go through `PhotoOwner`: they are not uploaded
// and edited through a dialog change-set but *generated* from a plan, so their whole lifecycle
// (render, replace, staleness, byte cleanup) lives in `offer-photo-generation.ts`. Scan-tile images
// (#566) sit outside `PhotoOwner` for the same reason: they are *cut* from a retained card scan, so
// their lifecycle lives in `scan-sheets.ts` — and its other end in `scan-tiles.ts` (#567), where a
// crop stops being a tile's and becomes a copy's by reassigning `tileId` to `itemId`. What is shared is everything below that owner seam —
// serving (`getPhotoForServing`) and the collection's storage total both handle all five owners,
// and **a new owner has to be added to both** or its images 404 while its rows look perfectly fine.
//
// A purchase (#2011) is the fifth owner and goes through `PhotoOwner`: its pictures are uploaded like
// a copy's, only added and removed one act at a time rather than through a dialog's change-set, and
// they carry no role.

/** The single owner a photo belongs to. Exactly one field is set (DB CHECK enforces XOR). */
export type PhotoOwner = { itemId: string } | { stampId: string } | { purchaseId: string };

function isItemOwner(o: PhotoOwner): o is { itemId: string } {
  return "itemId" in o;
}

/** Display-facing photo metadata (no bytes). The serving route addresses variants by id. */
export interface PhotoData {
  id: string;
  itemId: string | null;
  stampId: string | null;
  role: PhotoRole;
  title: string | null;
  /** Where the picture came from (#1001) — free text, see `photo-source.ts`. */
  sourceUrl: string | null;
  mime: string;
  width: number;
  height: number;
  sizeBytes: number;
  sortOrder: number;
  createdAt: Date;
}

/** Lightweight photo shape carried on list/popup rows for thumbnail display (#110). */
export interface PhotoSummary {
  id: string;
  role: PhotoRole;
  title: string | null;
  sortOrder: number;
  /** The frame the photo is measured in (#1290) — its upload's own pixels — or null when that cannot
   * be known, which leaves the measuring tools absent. Filled where a photo is handed to the measuring
   * viewer — by the lightbox, which asks for it when *Measure* is pressed (#1592), and by the page
   * editor's size sources (#1309); absent on the lists. See `photo-measure-frame.ts`. */
  measureFrame?: MeasureFrame | null;
}

/** The columns {@link measureFrameOf} reads, for a select that already picks a summary's four. */
export const PHOTO_FRAME_SELECT = {
  width: true,
  height: true,
  originalWidth: true,
  originalHeight: true,
  reducedAt: true,
} as const;

/** A summary's measuring frame from its row, at this pipeline's cap. */
export function measureFrameOf(row: PhotoPixels): MeasureFrame | null {
  return photoMeasureFrame(row, FULL_MAX_EDGE);
}

/** A photo as the stamp edit dialog seeds its editor (#1001): the summary plus where the picture
 * came from. Kept off `PhotoSummary`, which a dozen list rows build and none of them shows. */
export interface EditablePhotoSummary extends PhotoSummary {
  sourceUrl: string | null;
}

/** What `stageUpload` returns to the dialog: enough to preview + reference the staged bytes
 * in the pending change-set. */
export interface StagedUpload {
  id: string;
  mime: string;
  width: number;
  height: number;
  sizeBytes: number;
}

/** The dialog's pending change-set, applied atomically on Save. Staged uploads to add (with
 * intended role/title/order), plus role/title/order changes and removals of already-committed
 * photos. Nothing touches `Photo` until Save. */
export interface PhotoChangeSet {
  add: {
    uploadId: string;
    role: PhotoRole;
    title: string | null;
    sortOrder: number;
    /** A quarter-turn clockwise to stand the picture the right way up as it is saved (#1006) —
     * 0/90/180/270, absent meaning 0. Applied to the **bytes**: an uploaded photo addresses nothing
     * outside itself, so no reader has to learn a transform (a scan tile is the other case, and is
     * turned where it is cut). */
    turn?: number;
    /** Where the picture came from (#1001). Absent and blank both mean none. */
    sourceUrl?: string | null;
    /** What it was scanned with (#2061) — a profile, a typed resolution, or none. Only the copy's
     * editor sends it; absent is none. See `photo-scale.ts`. */
    scale?: unknown;
  }[];
  update: {
    photoId: string;
    role?: PhotoRole;
    title?: string | null;
    /** Absent leaves the stored source alone; blank or null clears it (#1001). Only the stamp
     * editor sends it, so a copy's save can never touch a source it does not show. */
    sourceUrl?: string | null;
    sortOrder?: number;
  }[];
  remove: string[];
}

export class PhotoAuthError extends NotFoundError {}
export class PhotoValidationError extends Error {}

/** Parse the photo dialog's pending change-set from a form's `photoChangeSet` JSON blob
 * (#112/#137). Absent/blank/malformed input degrades to `null` (no photo edits) rather than
 * failing the whole save; the domain re-validates every referenced id on apply. Shared by the
 * copy and stamp save actions. */
export function parsePhotoChangeSet(formData: FormData): PhotoChangeSet | null {
  const raw = ((formData.get("photoChangeSet") as string | null) ?? "").trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PhotoChangeSet>;
    const cs: PhotoChangeSet = {
      add: Array.isArray(parsed.add) ? parsed.add : [],
      update: Array.isArray(parsed.update) ? parsed.update : [],
      remove: Array.isArray(parsed.remove) ? parsed.remove : [],
    };
    return cs.add.length || cs.update.length || cs.remove.length ? cs : null;
  } catch {
    return null;
  }
}

/** A promotion the copy dialog held back for its Save (#1878): one copy photo, and where it lands
 * on the stamp. */
export interface PhotoPromotion {
  photoId: string;
  role: PhotoRole;
  title: string | null;
}

/** Parse the copy dialog's held-back promotions from a form's `photoPromotions` JSON blob (#1878).
 * Absent, blank or malformed degrades to none, as {@link parsePhotoChangeSet} does; an entry with
 * no photo id is dropped. */
export function parsePhotoPromotions(formData: FormData): PhotoPromotion[] {
  const raw = ((formData.get("photoPromotions") as string | null) ?? "").trim();
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((p: Partial<PhotoPromotion> | null) =>
      p && typeof p.photoId === "string" && p.photoId
        ? [
            {
              photoId: p.photoId,
              role: normalizeRole(p.role),
              title: typeof p.title === "string" && p.title.trim() ? p.title.trim() : null,
            },
          ]
        : []
    );
  } catch {
    return [];
  }
}

/** Carry out the promotions a copy's edit held back for its Save (#1878), **after** the copy was
 * re-pointed: each goes to the stamp the copy is on *now*, which is the stamp chosen in the dialog,
 * never the one it had when the dialog opened. Only this copy's own photos are promoted. */
export async function applyPhotoPromotions(
  ownerId: string,
  collectionId: string,
  itemId: string,
  promotions: readonly PhotoPromotion[]
): Promise<void> {
  if (promotions.length === 0) return;
  const own = new Set(
    (
      await collectionDb(collectionId).photo.findMany({
        where: { itemId, id: { in: promotions.map((p) => p.photoId) } },
        select: { id: true },
      })
    ).map((p) => p.id)
  );
  for (const p of promotions) {
    if (!own.has(p.photoId)) throw new PhotoValidationError("Photo is not this copy's photo.");
    await promoteCopyPhotoToStamp(ownerId, collectionId, p.photoId, { role: p.role, title: p.title });
  }
}

export async function assertCollectionOwner(
  ownerId: string,
  collectionId: string
): Promise<void> {
  if (!(await ownedCollection(ownerId, collectionId))) {
    throw new PhotoAuthError("Collection not found or access denied.");
  }
}

/** Every profile named must be one of this collection's scanning profiles (#2061). */
export async function assertCollectionProfiles(
  collectionId: string,
  profileIds: readonly string[]
): Promise<void> {
  const ids = [...new Set(profileIds)];
  if (ids.length === 0) return;
  const found = await collectionDb(collectionId).scanningProfile.count({
    where: { id: { in: ids }, collectionId },
  });
  if (found !== ids.length) {
    throw new PhotoValidationError("That scanning profile is not one of this collection's.");
  }
}

/** What the photos hang off — an item, a stamp or a purchase — is one of this collection's. */
async function assertPhotoOwnerInCollection(collectionId: string, owner: PhotoOwner): Promise<void> {
  const db = collectionDb(collectionId);
  if (isItemOwner(owner)) {
    if (!(await db.item.count({ where: { id: owner.itemId, collectionId } }))) {
      throw new PhotoAuthError("Item not found.");
    }
  } else if ("stampId" in owner) {
    if (!(await db.stamp.count({ where: { id: owner.stampId, collectionId } }))) {
      throw new PhotoAuthError("Stamp not found.");
    }
  } else if (!(await db.purchase.count({ where: { id: owner.purchaseId, collectionId } }))) {
    throw new PhotoAuthError("Purchase not found.");
  }
}

/** Delete both stored variants under a photo/upload prefix, best-effort. Never throws — byte
 * cleanup must not block a delete/GC path (orphan bytes are the failure we tolerate least, so
 * we try, but a missing file is fine). */
/** Delete both stored variants under a photo prefix, best-effort. Exported for scan tiles (#566),
 * whose front/back crops are ordinary `Photo` rows under a fourth owner and so are cleaned up by
 * exactly this. */
export async function deletePhotoVariants(
  backend: string,
  storageKey: string,
  mime: string
): Promise<void> {
  return deleteVariants(backend, storageKey, mime);
}

async function deleteVariants(
  backend: string,
  storageKey: string,
  mime: string
): Promise<void> {
  const storage = getStorage(backend);
  const variants: PhotoVariant[] = ["full", "thumb"];
  await Promise.all(
    variants.map((v) =>
      storage.delete(variantKey(storageKey, v, mime)).catch(() => {})
    )
  );
}

/** Stage an eager, pre-Save upload (#112). Validates format + size, processes with `sharp`,
 * writes `full` + `thumb` to the active backend under a staging key, then records the
 * `PhotoUpload` row. Bytes are written before the row is finalized; a failed write best-effort
 * deletes any bytes so nothing dangles. */
export async function stageUpload(
  ownerId: string,
  collectionId: string,
  file: { bytes: Buffer; mime: string },
  /** Run in the transaction that records the upload: the job that made it ends there (#3577). */
  within?: (tx: DbTransaction, staged: StagedUpload) => Promise<void>
): Promise<StagedUpload> {
  await assertCollectionOwner(ownerId, collectionId);

  if (!isAcceptedMime(file.mime)) {
    throw new PhotoValidationError(
      "Unsupported image type. Use JPEG, PNG, or WebP."
    );
  }
  if (file.bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new PhotoValidationError("Image is too large (max 200 MB).");
  }

  let processed;
  try {
    processed = await processImage(file.bytes, file.mime);
  } catch (err) {
    if (err instanceof UnsupportedImageError) {
      throw new PhotoValidationError(err.message);
    }
    throw err;
  }

  const id = randomUUID();
  const prefix = stagingPrefix(id);
  const mime = processed.full.mime;
  const storage = getActiveStorage();

  try {
    // `delivery` on both (#591): a copy photo is written and thereafter only ever shown. Nothing
    // server-side reads one back, so a cached copy would sit in the cap's way without ever being
    // hit.
    await storage.put(
      variantKey(prefix, "full", mime),
      processed.full.buffer,
      mime,
      "delivery"
    );
    await storage.put(
      variantKey(prefix, "thumb", mime),
      processed.thumb.buffer,
      mime,
      "delivery"
    );
  } catch (err) {
    await deleteVariants(storage.backend, prefix, mime);
    throw err;
  }

  const staged: StagedUpload = {
    id,
    mime,
    width: processed.full.width,
    height: processed.full.height,
    sizeBytes: processed.full.buffer.byteLength,
  };
  try {
    await collectionDb(collectionId).$transaction(async (tx) => {
      await tx.photoUpload.create({
        data: {
          ...staged,
          collectionId,
          storageBackend: storage.backend,
          storageKey: prefix,
          originalWidth: processed.original.width,
          originalHeight: processed.original.height,
        },
      });
      if (within) await within(tx, staged);
    });
  } catch (err) {
    await deleteVariants(storage.backend, prefix, mime);
    throw err;
  }
  return staged;
}

/** Apply the dialog's pending change-set to an inventory copy in one logical Save (#112). */
export async function applyPhotoChangeSet(
  ownerId: string,
  collectionId: string,
  itemId: string,
  changeSet: PhotoChangeSet
): Promise<void> {
  return applyPhotoChangeSetForOwner(ownerId, collectionId, { itemId }, changeSet);
}

/** Apply the dialog's pending change-set to a catalog stamp in one logical Save (#137). */
export async function applyStampPhotoChangeSet(
  ownerId: string,
  collectionId: string,
  stampId: string,
  changeSet: PhotoChangeSet
): Promise<void> {
  return applyPhotoChangeSetForOwner(ownerId, collectionId, { stampId }, changeSet);
}

/** Add staged uploads to a purchase as its photos (#2011), after the ones it has, in the order
 * given. A purchase's photos are of what was bought as a whole and carry no role. */
export async function addPurchasePhotos(
  ownerId: string,
  collectionId: string,
  purchaseId: string,
  uploadIds: readonly string[]
): Promise<void> {
  if (uploadIds.length === 0) return;
  const last = await collectionDb(collectionId).photo.aggregate({
    where: { purchaseId },
    _max: { sortOrder: true },
  });
  const next = (last._max.sortOrder ?? -1) + 1;
  await applyPhotoChangeSetForOwner(
    ownerId,
    collectionId,
    { purchaseId },
    {
      add: uploadIds.map((uploadId, i) => ({
        uploadId,
        role: null,
        title: null,
        sortOrder: next + i,
      })),
      update: [],
      remove: [],
    }
  );
}

/** Remove one of a purchase's photos (#2011), its bytes with it. */
export async function removePurchasePhoto(
  ownerId: string,
  collectionId: string,
  purchaseId: string,
  photoId: string
): Promise<void> {
  await applyPhotoChangeSetForOwner(
    ownerId,
    collectionId,
    { purchaseId },
    { add: [], update: [], remove: [photoId] }
  );
}

/** Apply a pending change-set to one photo owner (item, stamp or purchase) in one logical Save. Removals
 * and updates are validated against the owner's own photos; adds consume staged uploads from
 * the same collection. Front/back stay singletons: an add into an occupied slot replaces the
 * incumbent. Staged bytes are moved to the permanent `<collectionId>/<photoId>` prefix before
 * the DB writes commit, so committed rows always reference existing bytes. */
async function applyPhotoChangeSetForOwner(
  ownerId: string,
  collectionId: string,
  owner: PhotoOwner,
  changeSet: PhotoChangeSet
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertPhotoOwnerInCollection(collectionId, owner);

  const existing = await collectionDb(collectionId).photo.findMany({
    where: owner,
    select: {
      id: true,
      role: true,
      storageBackend: true,
      storageKey: true,
      mime: true,
    },
  });
  const existingById = new Map(existing.map((p) => [p.id, p]));

  // --- Validate references up front (fail before touching bytes) ---
  for (const photoId of changeSet.remove) {
    if (!existingById.has(photoId)) {
      throw new PhotoValidationError("Photo not found on this owner.");
    }
  }
  for (const u of changeSet.update) {
    if (!existingById.has(u.photoId)) {
      throw new PhotoValidationError("Photo not found on this owner.");
    }
  }
  const uploads =
    changeSet.add.length > 0
      ? await collectionDb(collectionId).photoUpload.findMany({
          where: {
            id: { in: changeSet.add.map((a) => a.uploadId) },
            collectionId,
          },
        })
      : [];
  const uploadById = new Map(uploads.map((u) => [u.id, u]));
  for (const a of changeSet.add) {
    if (!uploadById.has(a.uploadId)) {
      throw new PhotoValidationError("Staged upload not found or expired.");
    }
  }
  // The source's one rule (#1001), checked with the rest so an over-long one moves no bytes.
  for (const entry of [...changeSet.add, ...changeSet.update]) {
    if (photoSourceTooLong(normalizePhotoSource(entry.sourceUrl))) {
      throw new PhotoValidationError(
        `A photo's source can be at most ${PHOTO_SOURCE_MAX_LENGTH} characters.`
      );
    }
  }

  // The scale each add is written with (#2061), checked with the rest: a profile must be this
  // collection's, or the write would record another collection's scanner.
  const scaleByUpload = new Map<string, PhotoScaleColumns>();
  for (const a of changeSet.add) {
    if (a.scale === undefined || a.scale === null) continue;
    const scale = parsePhotoScaleInput(a.scale);
    if (!scale) throw new PhotoValidationError("That is not a scale a photo can be given.");
    scaleByUpload.set(a.uploadId, photoScaleColumns(scale));
  }
  await assertCollectionProfiles(
    collectionId,
    [...scaleByUpload.values()].flatMap((c) => (c.scanningProfileId ? [c.scanningProfileId] : []))
  );

  // Removals: explicit list plus any front/back incumbent displaced by an add into its slot
  // (replace semantics) that the client did not already remove.
  const removeIds = new Set(changeSet.remove);
  const reassignedRoles = new Map(
    changeSet.update
      .filter((u) => u.role !== undefined)
      .map((u) => [u.photoId, normalizeRole(u.role)])
  );
  const roleAfterUpdate = (p: { id: string; role: string | null }): PhotoRole =>
    reassignedRoles.has(p.id)
      ? (reassignedRoles.get(p.id) as PhotoRole)
      : normalizeRole(p.role);

  for (const a of changeSet.add) {
    const role = normalizeRole(a.role);
    if (role === null) continue;
    for (const p of existing) {
      if (removeIds.has(p.id)) continue;
      if (roleAfterUpdate(p) === role) removeIds.add(p.id);
    }
  }

  // Pre-move staged bytes to permanent keys (fs side effects live outside the txn, which
  // cannot roll them back). Each add gets a pre-generated photo id so its permanent prefix is
  // known before the move.
  const prepared = changeSet.add.map((a) => {
    const upload = uploadById.get(a.uploadId)!;
    const photoId = randomUUID();
    const turn = asQuarterTurn(a.turn);
    const sideways = isSideways(turn);
    return {
      add: a,
      upload,
      photoId,
      role: normalizeRole(a.role),
      toPrefix: permanentPrefix(collectionId, photoId),
      turn,
      // What the row records. The staged figures, swapped for a picture laid on its side — and
      // measured off the turned bytes once they exist, which is what the loop below writes back.
      width: sideways ? upload.height : upload.width,
      height: sideways ? upload.width : upload.height,
      originalWidth: sideways ? upload.originalHeight : upload.originalWidth,
      originalHeight: sideways ? upload.originalWidth : upload.originalHeight,
      sizeBytes: upload.sizeBytes,
    };
  });

  for (const p of prepared) {
    const storage = getStorage(p.upload.storageBackend);
    if (p.turn === 0) {
      for (const v of ["full", "thumb"] as PhotoVariant[]) {
        await storage.move(
          variantKey(p.upload.storageKey, v, p.upload.mime),
          variantKey(p.toPrefix, v, p.upload.mime)
        );
      }
      continue;
    }
    // A sideways photo put right as it is saved (#1006): both derivatives turned and written under
    // the permanent prefix, the staged ones then dropped. Turned **here** rather than when staged,
    // because the editor lets the collector turn it back and forth before Save, and a turn per
    // press would re-encode the picture once per press. The new row's id is new, so no browser holds
    // a sideways copy of it under that URL.
    if (!isAcceptedMime(p.upload.mime)) {
      throw new PhotoValidationError("This photo is not in a format that can be turned.");
    }
    for (const v of ["full", "thumb"] as PhotoVariant[]) {
      const object = await storage.get(
        variantKey(p.upload.storageKey, v, p.upload.mime),
        p.upload.mime,
        "work"
      );
      const chunks: Buffer[] = [];
      for await (const chunk of object.stream) chunks.push(Buffer.from(chunk));
      const turned = await turnImage(Buffer.concat(chunks), p.upload.mime, p.turn);
      await storage.put(variantKey(p.toPrefix, v, turned.mime), turned.buffer, turned.mime, "delivery");
      if (v === "full") {
        p.width = turned.width;
        p.height = turned.height;
        p.sizeBytes = turned.buffer.byteLength;
      }
    }
    await deleteVariants(storage.backend, p.upload.storageKey, p.upload.mime);
  }

  // Bytes of removed photos, deleted after a successful commit.
  const bytesToDelete = [...removeIds]
    .map((id) => existingById.get(id))
    .filter((p): p is NonNullable<typeof p> => !!p)
    .map((p) => ({
      backend: p.storageBackend,
      storageKey: p.storageKey,
      mime: p.mime,
    }));

  await collectionDb(collectionId).$transaction(async (tx) => {
    if (removeIds.size > 0) {
      await tx.photo.deleteMany({ where: { id: { in: [...removeIds] } } });
    }
    // Front/back are singleton roles (the `(itemId, role)` unique index). When photos swap
    // roles, applying updates one by one could transiently give two rows the same role and
    // trip the constraint. Clear every role-changing photo's role first, then set finals.
    for (const u of changeSet.update) {
      if (removeIds.has(u.photoId)) continue;
      if (u.role !== undefined) {
        await tx.photo.update({ where: { id: u.photoId }, data: { role: null } });
      }
    }
    for (const u of changeSet.update) {
      if (removeIds.has(u.photoId)) continue; // displaced/removed — skip stale update
      await tx.photo.update({
        where: { id: u.photoId },
        data: {
          ...(u.role !== undefined ? { role: normalizeRole(u.role) } : {}),
          ...(u.title !== undefined ? { title: u.title } : {}),
          ...(u.sourceUrl !== undefined ? { sourceUrl: normalizePhotoSource(u.sourceUrl) } : {}),
          ...(u.sortOrder !== undefined ? { sortOrder: u.sortOrder } : {}),
        },
      });
    }
    for (const p of prepared) {
      await tx.photo.create({
        data: {
          id: p.photoId,
          ...owner,
          role: p.role,
          title: p.role === null ? p.add.title : null,
          sourceUrl: normalizePhotoSource(p.add.sourceUrl),
          storageBackend: p.upload.storageBackend,
          storageKey: p.toPrefix,
          mime: p.upload.mime,
          width: p.width,
          height: p.height,
          originalWidth: p.originalWidth,
          originalHeight: p.originalHeight,
          sizeBytes: p.sizeBytes,
          sortOrder: p.add.sortOrder,
          ...(scaleByUpload.get(p.upload.id) ?? {}),
        },
      });
    }
    if (prepared.length > 0) {
      await tx.photoUpload.deleteMany({
        where: { id: { in: prepared.map((p) => p.upload.id) } },
      });
    }
  });

  // Post-commit best-effort byte cleanup for removed photos.
  await Promise.all(
    bytesToDelete.map((b) => deleteVariants(b.backend, b.storageKey, b.mime))
  );

  // Auto-seed the stamp's representative image (#149): when a copy gets a **newly uploaded**
  // front photo and its stamp has no photo yet, promote that front to the stamp as its `main`
  // image — so the first copy photographed also identifies the catalog stamp without a manual
  // promote. Best-effort and only for the first one (a second copy sees a non-empty stamp and
  // skips); a failure here must not fail the copy's own photo save, which already committed.
  if (isItemOwner(owner)) {
    const newFront = prepared.find((p) => p.role === "front");
    if (newFront) {
      await autoSeedStampMainFromFront(ownerId, collectionId, owner.itemId, newFront.photoId).catch(
        (err) => {
          logError("Auto-promote copy front → stamp main failed", err);
        }
      );
    }
  }
}

/** Seed a stamp's `main` image from a copy's front photo when the stamp has none yet (#149).
 * A no-op when the copy isn't identified to a stamp, carries a non-default physical format
 * (#346) or several stamps (#2370), or the stamp already has any photo. Reuses `promoteCopyPhotoToStamp`, so the stamp
 * photo is an independent duplicate with its own bytes.
 *
 * Exported for scan-tile identification (#567), which gives a copy its front photo by reassigning
 * a tile's `Photo` row rather than by going through a change-set — the same event, arriving by a
 * different road, and a stamp that stayed imageless only because the picture came off a card scan
 * would be a difference nobody could explain. */
export async function autoSeedStampMainFromFront(
  ownerId: string,
  collectionId: string,
  itemId: string,
  frontPhotoId: string
): Promise<void> {
  const item = await collectionDb(collectionId).item.findUnique({
    where: { id: itemId, collectionId },
    select: { stampId: true, formatId: true, stampCount: true },
  });
  if (!item?.stampId) return;
  if (!pieceIsItsStamp(item)) return;
  const stampPhotoCount = await collectionDb(collectionId).photo.count({
    where: { stampId: item.stampId },
  });
  if (stampPhotoCount > 0) return;
  await promoteCopyPhotoToStamp(ownerId, collectionId, frontPhotoId, { role: "main", title: null });
}

/** Promote a copy photo to its stamp (#137). The source photo is a copy photo whose copy is
 * identified to a `Stamp`; a **new, independent** `Photo` is created on that stamp with its own
 * duplicated bytes (own `storageKey`) and lifecycle — deleting either never affects the other.
 * The caller chooses the target role: front/back replace any incumbent in that slot on the
 * stamp; an extra is appended after the stamp's existing extras and may carry a title.
 *
 * Deliberately **not** gated on the copy's physical format: promoting by hand is a decision the
 * collector has already made, and a block's photo can be exactly the reference image they want.
 * Only the *automatic* seeding is restricted to singles (#346).
 *
 * The promotion **propagates up the variant tree** (#347): a photo good enough for `3a` is a
 * reasonable picture of `3` as long as `3` has none of its own, so each ancestor without any
 * photo gets its own independent duplicate in the **same** role. The walk stops at the first
 * ancestor that already has a photo — that collector's choice, or an earlier propagation, is
 * never overwritten, and neither is anything above it — and at the first node that does not
 * **act as a variant** of its parent (#368). */
export async function promoteCopyPhotoToStamp(
  ownerId: string,
  collectionId: string,
  photoId: string,
  target: { role: PhotoRole; title: string | null }
): Promise<void> {
  const source = await loadPromotableCopyPhoto(ownerId, collectionId, photoId);
  const ancestors = await ancestorsToFill(collectionId, source.stampId, null);
  await duplicateUpTheTree(source, ancestors, normalizeRole(target.role), target.title);
}

/**
 * Make a copy photo **the stamp's main picture, replacing the one it has** (#1340) — the choice the
 * tile identification dialog offers when the piece in hand is a better picture of the stamp than the
 * one the catalogue entry took from an earlier, poorer copy.
 *
 * The incumbent main is simply replaced, as a hand promotion into the Main slot always replaced it:
 * a stamp photo is an independent duplicate (#137), and the collector settled on 2026-09-18 that
 * nothing more is kept of it.
 *
 * **Ancestors follow the picture, not the slot.** #347's walk fills an ancestor only while it has no
 * photo at all, and on its own that would leave the umbrella `3` wearing the poor picture its variant
 * `3a` has just been given a better one for — because the poor one is exactly what #347 propagated up
 * from `3a` in the first place. So an ancestor whose main is **the same picture** as the main being
 * replaced here is replaced with it; one with no photo is filled as before; and one with any other
 * picture — chosen by hand, or propagated from a sibling variant — ends the walk untouched. *The same
 * picture* is decided by the bytes ({@link samePicture}), since a propagated duplicate is a verbatim
 * copy with its own key and nothing on the row says where it came from.
 *
 * The walk is read **before** anything is written: the incumbent's bytes are what the ancestors are
 * compared against, and replacing it deletes them.
 *
 * With no main on the stamp this is exactly {@link promoteCopyPhotoToStamp} into Main.
 */
export async function makeCopyPhotoStampMain(
  ownerId: string,
  collectionId: string,
  photoId: string
): Promise<void> {
  const source = await loadPromotableCopyPhoto(ownerId, collectionId, photoId);
  const incumbent = await collectionDb(collectionId).photo.findFirst({
    where: { stampId: source.stampId, role: "main" },
    select: PICTURE_SELECT,
  });
  const ancestors = await ancestorsToFill(collectionId, source.stampId, incumbent);
  await duplicateUpTheTree(source, ancestors, "main", null);
}

/** What a copy photo carries into a promotion: the row's own facts, and where it sits. */
interface PromotableCopyPhoto {
  collectionId: string;
  stampId: string;
  storageBackend: string;
  storageKey: string;
  mime: string;
  width: number;
  height: number;
  originalWidth: number | null;
  originalHeight: number | null;
  sizeBytes: number;
}

/** A copy photo that can be promoted: on a copy identified to a stamp, in the owner's collection. */
async function loadPromotableCopyPhoto(
  ownerId: string,
  collectionId: string,
  photoId: string
): Promise<PromotableCopyPhoto> {
  const source = await collectionDb(collectionId).photo.findUnique({
    where: { id: photoId, item: { collectionId } },
    select: {
      storageBackend: true,
      storageKey: true,
      mime: true,
      width: true,
      height: true,
      originalWidth: true,
      originalHeight: true,
      sizeBytes: true,
      item: { select: { stampId: true } },
    },
  });
  if (!source || !source.item) {
    throw new PhotoValidationError("Photo is not a copy photo.");
  }
  const { item, ...photo } = source;
  const { stampId } = item;
  if (!stampId) {
    throw new PhotoValidationError(
      "This copy isn't identified to a stamp, so its photo can't be promoted."
    );
  }
  await assertCollectionOwner(ownerId, collectionId);
  return { ...photo, collectionId, stampId };
}

/** Duplicate the photo onto its stamp and then onto each of `ancestors`, in the same role. */
async function duplicateUpTheTree(
  source: PromotableCopyPhoto,
  ancestors: string[],
  role: PhotoRole,
  title: string | null
): Promise<void> {
  // The copy photo's own bytes seed the first duplicate; **every later one is copied from that
  // first duplicate**, never from the source again (#1134). On one backend it makes no difference
  // — each target is a server-side copy either way — but where the source sits on a backend that is
  // not the active one, the cross-backend stream is paid once for the whole promotion instead of
  // once per ancestor. The first duplicate is a byte-for-byte copy of the source and is on the
  // active backend, so it is the better source for the rest by both measures.
  const seed = await duplicatePhotoOntoStamp(
    source.collectionId,
    source.stampId,
    source,
    { backend: source.storageBackend, key: source.storageKey },
    role,
    title
  );

  for (const ancestorId of ancestors) {
    await duplicatePhotoOntoStamp(source.collectionId, ancestorId, source, seed, role, title);
  }
}

const PICTURE_SELECT = {
  id: true,
  storageBackend: true,
  storageKey: true,
  mime: true,
  width: true,
  height: true,
  originalWidth: true,
  originalHeight: true,
  sizeBytes: true,
} as const;

/** A stamp photo as {@link samePicture} compares it. */
interface Picture {
  id: string;
  storageBackend: string;
  storageKey: string;
  mime: string;
  width: number;
  height: number;
  originalWidth: number | null;
  originalHeight: number | null;
  sizeBytes: number;
}

/**
 * The stamp's ancestors, nearest first, that a promotion reaches (#347). A step up is only taken
 * when the node below **acts as a variant** of its parent (#368, ADR-0010 §3 — the per-stamp
 * override, else the subtype's flag): a colour or perforation variant is the same stamp pictured,
 * but an error, plate flaw or overprint is a picture of the flaw, not of the parent. A non-variant
 * node ends the walk rather than being skipped over — its own ancestors are reached through it, so
 * nothing above it is representative either.
 *
 * An ancestor is reached when it has **no photo**, or — with `replacing` given (#1340) — when its
 * main is the same picture as the one being replaced on the stamp. Any other photo ends the walk:
 * that collector's choice, or an earlier propagation from somewhere else, is never overwritten, and
 * neither is anything above it.
 *
 * `seen` bounds the walk: the tree is acyclic by intent, but a cycle here would otherwise loop
 * forever writing photo rows.
 */
async function ancestorsToFill(
  collectionId: string,
  stampId: string,
  replacing: Picture | null
): Promise<string[]> {
  const out: string[] = [];
  const seen = new Set<string>([stampId]);
  let currentId: string | null = stampId;
  while (currentId) {
    const current: {
      parentId: string | null;
      actsAsVariantOverride: boolean | null;
      subtype: { actsAsVariant: boolean } | null;
    } | null = await collectionDb(collectionId).stamp.findFirst({
      where: { id: currentId, collectionId },
      select: { parentId: true, ...VARIANT_FLAG_SELECT },
    });
    if (!current) break;
    const parentId: string | null = current.parentId;
    if (!parentId || seen.has(parentId)) break;
    if (!childIsVariant(current)) break;
    seen.add(parentId);
    const photos = await collectionDb(collectionId).photo.findMany({
      where: { stampId: parentId },
      select: { role: true, ...PICTURE_SELECT },
    });
    if (photos.length > 0) {
      const main = photos.find((p) => p.role === "main");
      if (!replacing || !main || !(await samePicture(main, replacing))) break;
    }
    out.push(parentId);
    currentId = parentId;
  }
  return out;
}

/**
 * Whether two stamp photos are **the same picture** (#1340) — a propagated duplicate and the photo
 * it was duplicated from, each under its own key (#137, #347).
 *
 * The row's facts are compared first, and they settle every difference in practice: a duplicate is
 * written with its source's mime, dimensions and byte count. Equal facts are then confirmed on the
 * **thumbnails' bytes**, which a verbatim copy shares exactly, so two different photographs of the
 * same size are never mistaken for one — reading the small variant keeps that confirmation cheap.
 */
async function samePicture(a: Picture, b: Picture): Promise<boolean> {
  if (a.id === b.id) return true;
  if (
    a.mime !== b.mime ||
    a.width !== b.width ||
    a.height !== b.height ||
    a.sizeBytes !== b.sizeBytes ||
    a.originalWidth !== b.originalWidth ||
    a.originalHeight !== b.originalHeight
  ) {
    return false;
  }
  const [bytesA, bytesB] = await Promise.all([thumbBytes(a), thumbBytes(b)]);
  return bytesA.equals(bytesB);
}

async function thumbBytes(photo: Picture): Promise<Buffer> {
  // `delivery` (#591): a comparison of bytes, not an operation over the image.
  const obj = await getStorage(photo.storageBackend).get(
    variantKey(photo.storageKey, "thumb", photo.mime),
    photo.mime,
    "delivery"
  );
  const chunks: Buffer[] = [];
  for await (const chunk of obj.stream) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

/** Byte-for-byte duplicate of a photo onto one stamp: a fresh permanent key on the active
 * backend plus an independent `Photo` row. Singleton front/back displaces an incumbent in that
 * slot; an extra is appended after the stamp's current extras and may carry a title.
 *
 * `source` is what the new row *says* — the dimensions and mime of the photo being promoted, which
 * are the same whichever duplicate the bytes are taken from. `bytesFrom` is where the bytes are
 * actually read, which is not the same question once a promotion propagates (#1134).
 *
 * Returns the new photo's byte location, so the next target can copy from it. */
async function duplicatePhotoOntoStamp(
  collectionId: string,
  stampId: string,
  source: {
    mime: string;
    width: number;
    height: number;
    originalWidth: number | null;
    originalHeight: number | null;
    sizeBytes: number;
  },
  bytesFrom: { backend: string; key: string },
  role: PhotoRole,
  title: string | null
): Promise<{ backend: string; key: string }> {
  // Duplicate the bytes to a fresh permanent key on the active backend (write-one/read-many).
  const newPhotoId = randomUUID();
  const toPrefix = permanentPrefix(collectionId, newPhotoId);
  const srcStorage = getStorage(bytesFrom.backend);
  const dstStorage = getActiveStorage();
  const sameBackend = srcStorage.backend === dstStorage.backend;
  for (const v of ["full", "thumb"] as PhotoVariant[]) {
    const fromKey = variantKey(bytesFrom.key, v, source.mime);
    const toKey = variantKey(toPrefix, v, source.mime);
    if (sameBackend) {
      // The backend duplicates the object inside itself and **no byte crosses this process**
      // (#1134). It is the same server-side operation `move` has always relied on, which is what
      // made the streaming version below indefensible rather than merely inelegant.
      await dstStorage.copy(fromKey, toKey);
      continue;
    }
    // **The cross-backend fallback, and the only remaining case that streams.** `copy` is defined
    // within one backend, and there is no server-side path between two of them, so the bytes come
    // down and go back up. It is reached whenever the photo's recorded `storageBackend` is not the
    // active write backend — which write-one/read-many makes ordinary rather than exotic, since
    // flipping `STAMPORAMA_STORAGE_BACKEND` migrates nothing (ADR-0011 §2). **This is not dead
    // code; do not delete it because the branch above covers the deployments you have seen.**
    //
    // `delivery` (#591): this is a byte copy between keys, not an operation over the image —
    // nothing here decodes it — so it must not populate the cache.
    const obj = await srcStorage.get(fromKey, source.mime, "delivery");
    await dstStorage.put(toKey, obj.stream, source.mime, "delivery");
  }

  const stampPhotos = await collectionDb(collectionId).photo.findMany({
    where: { stampId },
    select: { id: true, role: true, sortOrder: true, storageBackend: true, storageKey: true, mime: true },
  });
  const displaced =
    role !== null ? stampPhotos.find((p) => normalizeRole(p.role) === role) : undefined;
  const sortOrder =
    role === null
      ? stampPhotos.reduce((max, p) => Math.max(max, p.sortOrder), -1) + 1
      : 0;

  await collectionDb(collectionId).$transaction(async (tx) => {
    if (displaced) {
      await tx.photo.delete({ where: { id: displaced.id } });
    }
    await tx.photo.create({
      data: {
        id: newPhotoId,
        stampId,
        role,
        title: role === null ? title : null,
        storageBackend: dstStorage.backend,
        storageKey: toPrefix,
        mime: source.mime,
        width: source.width,
        height: source.height,
        // The bytes are copied verbatim, so the duplicate was downscaled exactly as much as its
        // source was — carry the original dimensions rather than letting the copy read as native.
        originalWidth: source.originalWidth,
        originalHeight: source.originalHeight,
        sizeBytes: source.sizeBytes,
        sortOrder,
      },
    });
  });

  // Post-commit: clean up the displaced incumbent's bytes (its row is already gone).
  if (displaced) {
    await deleteVariants(displaced.storageBackend, displaced.storageKey, displaced.mime);
  }

  return { backend: dstStorage.backend, key: toPrefix };
}

/** All photos on a copy, ordered front, back, then extras by `sortOrder` (#112 display). */
export async function listItemPhotos(
  ownerId: string,
  collectionId: string,
  itemId: string
): Promise<PhotoData[]> {
  return listOwnerPhotos(ownerId, collectionId, { itemId });
}

/** All photos on a catalog stamp, ordered front, back, then extras by `sortOrder` (#137). */
export async function listStampPhotos(
  ownerId: string,
  collectionId: string,
  stampId: string
): Promise<PhotoData[]> {
  return listOwnerPhotos(ownerId, collectionId, { stampId });
}

/** A purchase's photos (#2011), in the order they were added. */
export async function listPurchasePhotos(
  ownerId: string,
  collectionId: string,
  purchaseId: string
): Promise<PhotoData[]> {
  return listOwnerPhotos(ownerId, collectionId, { purchaseId });
}

async function listOwnerPhotos(
  ownerId: string,
  collectionId: string,
  owner: PhotoOwner
): Promise<PhotoData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertPhotoOwnerInCollection(collectionId, owner);
  const rows = await collectionDb(collectionId).photo.findMany({ where: owner });
  return rows
    .map((r) => ({
      id: r.id,
      itemId: r.itemId,
      stampId: r.stampId,
      role: normalizeRole(r.role),
      title: r.title,
      sourceUrl: r.sourceUrl,
      mime: r.mime,
      width: r.width,
      height: r.height,
      sizeBytes: r.sizeBytes,
      sortOrder: r.sortOrder,
      createdAt: r.createdAt,
    }))
    .sort(sortPhotos);
}

/** Resolve a committed photo for the serving route: its owning collection + owner (for the
 * auth check) plus the bytes address. Returns null when the photo does not exist. */
export async function getPhotoForServing(
  collectionId: string,
  photoId: string
): Promise<{
  collectionId: string;
  ownerId: string;
  storageBackend: string;
  storageKey: string;
  mime: string;
} | null> {
  const photo = await collectionDb(collectionId).photo.findUnique({
    where: { id: photoId },
    select: {
      storageBackend: true,
      storageKey: true,
      mime: true,
      // Polymorphic owner (#137, #311, #566, #2011): exactly one of item/stamp/offer/tile/purchase is set —
      // resolve the owning collection + owner from whichever it is. Generated offer images (#311)
      // and scan tiles (#566) are served through this same route, unchanged.
      item: { select: { collectionId: true, collection: { select: { ownerId: true } } } },
      stamp: { select: { collectionId: true, collection: { select: { ownerId: true } } } },
      offer: { select: { collectionId: true, collection: { select: { ownerId: true } } } },
      // A tile carries its own `collectionId` since #725, so it answers the same two questions
      // directly. It used to reach them **through its purchase** (#586) — which returned null the
      // moment a card was scanned outside an order, so every tile on the collection's own Card
      // scans screen served a 404 and the strip drew broken images.
      tile: { select: { collectionId: true, collection: { select: { ownerId: true } } } },
      purchase: { select: { collectionId: true, collection: { select: { ownerId: true } } } },
    },
  });
  if (!photo) return null;
  const owner = photo.item ?? photo.stamp ?? photo.offer ?? photo.tile ?? photo.purchase;
  if (!owner || owner.collectionId !== collectionId) return null;
  return {
    collectionId,
    ownerId: owner.collection.ownerId,
    storageBackend: photo.storageBackend,
    storageKey: photo.storageKey,
    mime: photo.mime,
  };
}

/** Delete all stored bytes for an item's photos. Called before deleting the `Item` — Prisma
 * cascade drops the `Photo` rows, but not the files (#112 byte cleanup on delete). */
export async function deletePhotoBytesForItem(collectionId: string, itemId: string): Promise<void> {
  await deletePhotoBytesForOwner(collectionId, { itemId });
}

/** Where a purchase's photos' bytes are (#2011), read **before** the purchase is deleted — the
 * cascade drops the rows, never the files — and deleted with {@link deletePhotoStorageRefs} only
 * **after** the delete went through, since it can be refused (a lot still holding copies). */
export async function purchasePhotoStorageRefs(
  collectionId: string,
  purchaseId: string
): Promise<PhotoStorageRef[]> {
  return collectionDb(collectionId).photo.findMany({
    where: { purchaseId },
    select: { storageBackend: true, storageKey: true, mime: true },
  });
}

export interface PhotoStorageRef {
  storageBackend: string;
  storageKey: string;
  mime: string;
}

/** Where the photos of the copies matching `copies` are (#3337), read **before** those copies are
 * deleted — the cascade drops the rows, never the files — so the caller deletes them with
 * {@link deletePhotoStorageRefs} only once the delete has committed (it can be refused: a copy on a
 * sale or a trade line). Only the copies' own photos: a card scan or a tile crop still on its tile
 * is not owned by a copy and is never among them. */
export async function copyPhotoStorageRefs(
  db: DbTransaction,
  copies: Prisma.ItemWhereInput
): Promise<PhotoStorageRef[]> {
  return db.photo.findMany({
    where: { item: { is: copies } },
    select: { storageBackend: true, storageKey: true, mime: true },
  });
}

/** Where the photos of the stamps `stampIds` **and of the copies of them** are (#3347, #137), read
 * inside the delete's transaction **before** the stamps go — the cascade drops the stamps' and the
 * copies' `Photo` rows, never the files, and a read after it finds nothing — so the caller deletes
 * them with {@link deletePhotoStorageRefs} once the delete has committed. A copy *of* a stamp is one
 * whose `stampId` it is: the copies the delete removes with it. */
export async function stampPhotoStorageRefs(
  db: DbTransaction,
  stampIds: readonly string[]
): Promise<PhotoStorageRef[]> {
  if (stampIds.length === 0) return [];
  const ids = [...stampIds];
  return db.photo.findMany({
    where: { OR: [{ stampId: { in: ids } }, { item: { is: { stampId: { in: ids } } } }] },
    select: { storageBackend: true, storageKey: true, mime: true },
  });
}

/** Delete the bytes {@link purchasePhotoStorageRefs}, {@link copyPhotoStorageRefs} or
 * {@link stampPhotoStorageRefs} read,
 * best-effort. */
export async function deletePhotoStorageRefs(refs: readonly PhotoStorageRef[]): Promise<void> {
  await Promise.all(refs.map((r) => deleteVariants(r.storageBackend, r.storageKey, r.mime)));
}

async function deletePhotoBytesForOwner(collectionId: string, owner: PhotoOwner): Promise<void> {
  const rows = await collectionDb(collectionId).photo.findMany({
    where: owner,
    select: { storageBackend: true, storageKey: true, mime: true },
  });
  await Promise.all(
    rows.map((r) => deleteVariants(r.storageBackend, r.storageKey, r.mime))
  );
}

/** Total bytes of all committed photos in a collection (#144). Photos are polymorphic — each hangs
 * off an `Item`, a `Stamp`, an `Offer` (#311), a scan tile (#566) or a `Purchase` (#2011), all
 * collection-scoped — so we sum `sizeBytes` across the five owners. Generated offer images count: they occupy the volume like
 * any other file, even though they could be recreated. Staged `PhotoUpload` rows are transient
 * (orphan-GC sweeps them) and excluded. Only the `full` variant size is tracked on the row;
 * thumbnails are not counted. Owner-checked.
 *
 * **Retained scan sheets are counted too** (#566), and they are not photos: a card scan is kept at
 * full resolution so a bad cut can be redone, which makes it far the largest object the app stores.
 * A storage figure that left the biggest files out would be the one number an operator sizing a
 * volume must not be given. The aggregate is written here rather than imported from
 * `scan-sheets.ts`, which already imports this module. The files attached to conversation log
 * entries (#2150) and a sale's own files (#2198) are counted for the same reason. */
export async function getCollectionPhotoStorageBytes(
  ownerId: string,
  collectionId: string
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  const [copyPhotos, stampPhotos, offerPhotos, tilePhotos, purchasePhotos, scanSheets, attachments, saleFiles] = await Promise.all([
    collectionDb(collectionId).photo.aggregate({
      where: { item: { collectionId } },
      _sum: { sizeBytes: true },
    }),
    collectionDb(collectionId).photo.aggregate({
      where: { stamp: { collectionId } },
      _sum: { sizeBytes: true },
    }),
    collectionDb(collectionId).photo.aggregate({
      where: { offer: { collectionId } },
      _sum: { sizeBytes: true },
    }),
    // Straight through `collectionId` since #725: a tile and a sheet carry it themselves, and a
    // card scanned outside any order has no purchase to be reached through.
    collectionDb(collectionId).photo.aggregate({
      where: { tile: { collectionId } },
      _sum: { sizeBytes: true },
    }),
    collectionDb(collectionId).photo.aggregate({
      where: { purchase: { collectionId } },
      _sum: { sizeBytes: true },
    }),
    collectionDb(collectionId).scanSheet.aggregate({
      where: { collectionId },
      _sum: { sizeBytes: true, piecesBytes: true },
    }),
    // The files kept with conversation log entries (#2150): the collector's data, on the same volume.
    collectionDb(collectionId).conversationAttachment.aggregate({
      where: { collectionId },
      _sum: { sizeBytes: true },
    }),
    // A sale's own files (#2198), for the same reason.
    collectionDb(collectionId).saleAttachment.aggregate({
      where: { collectionId },
      _sum: { sizeBytes: true },
    }),
  ]);
  return (
    (copyPhotos._sum.sizeBytes ?? 0) +
    (stampPhotos._sum.sizeBytes ?? 0) +
    (offerPhotos._sum.sizeBytes ?? 0) +
    (tilePhotos._sum.sizeBytes ?? 0) +
    (purchasePhotos._sum.sizeBytes ?? 0) +
    (scanSheets._sum.sizeBytes ?? 0) +
    (scanSheets._sum.piecesBytes ?? 0) +
    (attachments._sum.sizeBytes ?? 0) +
    (saleFiles._sum.sizeBytes ?? 0)
  );
}

/**
 * Stage a picture that work in the background needs and nothing keeps (#3452; ADR-0094 §8): the bytes
 * as they are, one variant, in the row an unsaved upload has. So the picture is there for whichever
 * process does the work, and what the work leaves behind goes with the same sweep. The work deletes it
 * itself when it is done (`discardStagedUploads`).
 */
export async function stageWorkPicture(
  collectionId: string,
  picture: { bytes: Buffer; mime: string; width: number; height: number }
): Promise<string> {
  const id = randomUUID();
  const storageKey = stagingPrefix(id);
  const storage = getActiveStorage();
  try {
    await storage.put(variantKey(storageKey, "full", picture.mime), picture.bytes, picture.mime, "work");
    await collectionDb(collectionId).photoUpload.create({
      data: {
        id,
        collectionId,
        storageBackend: storage.backend,
        storageKey,
        mime: picture.mime,
        width: picture.width,
        height: picture.height,
        sizeBytes: picture.bytes.byteLength,
      },
    });
  } catch (err) {
    await deleteVariants(storage.backend, storageKey, picture.mime);
    throw err;
  }
  return id;
}

/**
 * Put an uploaded picture away as it came, for the work that makes a photo of it (#3577): `body` goes
 * straight on to storage, so that however large it is, no more than a piece of it is in memory here. What
 * it is, is read from its first bytes, as everywhere. Its size in pixels is not known yet and says 0.
 */
export async function stageRawPicture(collectionId: string, body: AsyncIterable<Uint8Array>): Promise<string> {
  const pieces = body[Symbol.asyncIterator]();
  const first: Uint8Array[] = [];
  for (let have = 0; have < PICTURE_HEAD_BYTES; ) {
    const { value, done } = await pieces.next();
    if (done) break;
    first.push(value);
    have += value.byteLength;
  }
  const mime = pictureMimeOf(Buffer.concat(first));
  if (!mime) {
    await pieces.return?.();
    throw new PhotoValidationError("Unsupported image type. Use JPEG, PNG, or WebP.");
  }

  let sizeBytes = 0;
  async function* counted() {
    const count = (piece: Uint8Array) => {
      sizeBytes += piece.byteLength;
      if (sizeBytes > MAX_UPLOAD_BYTES) throw new PhotoValidationError("Image is too large (max 200 MB).");
      return piece;
    };
    for (const piece of first) yield count(piece);
    for await (const piece of { [Symbol.asyncIterator]: () => pieces }) yield count(piece);
  }

  const id = randomUUID();
  const storageKey = stagingPrefix(id);
  const storage = getActiveStorage();
  try {
    await storage.put(variantKey(storageKey, "full", mime), Readable.from(counted()), mime, "delivery");
    await collectionDb(collectionId).photoUpload.create({
      data: { id, collectionId, storageBackend: storage.backend, storageKey, mime, width: 0, height: 0, sizeBytes },
    });
  } catch (err) {
    await deleteVariants(storage.backend, storageKey, mime);
    throw err;
  }
  return id;
}

/** The bytes `stageWorkPicture` or `stageRawPicture` stored. Throws when they are gone. */
export async function readWorkPicture(
  collectionId: string,
  uploadId: string
): Promise<{ bytes: Buffer; mime: string }> {
  const upload = await collectionDb(collectionId).photoUpload.findUniqueOrThrow({
    where: { id: uploadId, collectionId },
  });
  const { storageBackend, storageKey, mime } = upload;
  const object = await getStorage(storageBackend).get(variantKey(storageKey, "full", mime), mime, "work");
  return { bytes: await buffer(object.stream), mime };
}

/** Delete staged uploads, bytes first, so that a deletion cut short leaves the row for the sweep. */
export async function discardStagedUploads(
  collectionId: string,
  ids: readonly string[]
): Promise<number> {
  if (ids.length === 0) return 0;
  const where = { id: { in: [...ids] }, collectionId };
  const rows = await collectionDb(collectionId).photoUpload.findMany({
    where,
    select: { id: true, storageBackend: true, storageKey: true, mime: true, uploadRef: true },
  });
  await Promise.all(
    rows.map(({ uploadRef, ...u }) =>
      // One the browser had not finished sending (#3579) is given up at the storage as well.
      uploadRef ? dropFile({ ...u, uploadRef }) : deleteVariants(u.storageBackend, u.storageKey, u.mime)
    )
  );
  return (await collectionDb(collectionId).photoUpload.deleteMany({ where })).count;
}

/** Default orphan-GC TTL: staged uploads not attached within this window are swept. A few
 * hours by default, overridable via `STAMPORAMA_PHOTO_UPLOAD_TTL_HOURS`. */
export function uploadTtlMs(): number {
  const raw = process.env.STAMPORAMA_PHOTO_UPLOAD_TTL_HOURS?.trim();
  const hours = raw ? Number(raw) : NaN;
  return (Number.isFinite(hours) && hours > 0 ? hours : 3) * 60 * 60 * 1000;
}

/** Orphan-GC sweep (#112): delete `PhotoUpload` rows older than the TTL and their bytes. The
 * only cleanup path for abandoned drops. The collections are found as background work, and each is
 * swept acting for it alone; what a deleted one leaves goes with its files (`admin-deleted-files.ts`).
 * Idempotent — safe to run concurrently. Returns how many rows were swept. `now` is injectable for
 * tests, and `only` narrows the sweep to one collection for their isolation, as it does in
 * `purgeClosedOfferPhotos`; the timer passes neither. */
export async function gcStaleUploads(now: number = Date.now(), only?: { collectionId: string }): Promise<number> {
  const cutoff = new Date(now - uploadTtlMs());
  const collections = await instanceTaskDb("background_work").collection.findMany({
    where: only ? { id: only.collectionId } : {},
    select: { id: true },
  });
  let swept = 0;
  await forEachNotClosed(collections, async ({ id: collectionId }) => {
    const stale = await collectionDb(collectionId).photoUpload.findMany({
      where: { collectionId, createdAt: { lt: cutoff } },
      select: { id: true },
    });
    swept += await discardStagedUploads(
      collectionId,
      stale.map((u) => u.id)
    );
  });
  return swept;
}
