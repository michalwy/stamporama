import "server-only";
import { randomUUID } from "node:crypto";
import { collectionDb } from "./db-handles";
import { getOfferPhotoPlanState } from "./offer-photo-generation";
import { makeOfferLabeller, STAMP_LABEL_SELECT } from "./offer-labels";
import { MAX_COLLAGE_AXIS, MIN_COLLAGE_AXIS } from "./collage-template-rules";
import {
  getStorage,
  permanentPrefix,
  variantKey,
  type PhotoVariant,
} from "./storage";

/**
 * Manual photo attachments on an offer (#313) — the server side of the plan entries a collector adds
 * by hand, as opposed to the collages a rule produces (#309).
 *
 * Three modes, one row
 * --------------------
 * - `copy_photo` — a **specific** photo of a copy already in the offer: its front, its back, or one
 *   of its extras. The point is showing one detail on its own (a perforation, a flaw, a cancel), so
 *   the choice is per photo and not per copy. Its tile annotation resolves from that copy as usual.
 * - `upload` — an arbitrary image uploaded to the offer itself, promoted from the owner-agnostic
 *   `PhotoUpload` staging (#112) into an offer-owned `Photo` with `kind = original`. It has no copy,
 *   so inventory tokens resolve empty and only the literal text of the label template renders.
 * - `manual_collage` (#331) — several chosen photos, of either kind and mixed freely, composited into
 *   **one** image at a column count the collector picks. This is the grouping the automatic rules
 *   cannot produce: they group by set composition (#309), and sometimes what the listing wants to
 *   show is a selection that cuts across that. Its images are `OfferPhotoAttachmentTile` rows and
 *   its own `photoId` is null.
 *
 * None is passed through unlabelled: the generator renders all three through the same collage path,
 * with the same label strip as every other tile (#310, #312). The first two are simply that path
 * with one tile — which is why the third needed no new plan concept, only more tiles and a width.
 *
 * Positions
 * ---------
 * A new attachment lands at the **end** of the plan (`sortOrder` past the last planned image, which
 * the engine clamps); from there it is dragged. Reordering, though, is not per attachment: the
 * collector drags the *whole* plan — collages and attachments together — so the order is stored on
 * the offer as a token list (`setOfferPhotoPlanOrder`), and an attachment's `sortOrder` only decides
 * where it sits **before** any manual reorder names it.
 *
 * Ownership of bytes
 * ------------------
 * A `copy_photo` attachment only *points at* a copy's scan — the copy owns those bytes and nothing
 * here may delete them. An `upload` attachment's photo exists for the attachment alone, so removing
 * the attachment deletes the row and its bytes; Prisma's cascade drops rows, never files, exactly as
 * in `photos.ts`. A `manual_collage`'s tiles follow the same rule one by one, which is why each tile
 * records which kind it is.
 */

export class OfferPhotoAttachmentError extends Error {}

export type OfferPhotoAttachmentSource = "copy_photo" | "upload" | "manual_collage";

/** What the card shows for one attachment. */
export interface OfferPhotoAttachmentRow {
  id: string;
  sortOrder: number;
  source: OfferPhotoAttachmentSource;
  /** Null for a `manual_collage` (#331), whose images are its tiles. */
  photoId: string | null;
  itemId: string | null;
  /** A manual collage's width in tiles (#331); null for the single-image modes. */
  collageColumns: number | null;
  title: string | null;
}

// ── Authorization ────────────────────────────────────────────────────────────

async function assertOfferOwner(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<void> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: { collection: { select: { ownerId: true } } },
  });
  if (!offer || offer.collection.ownerId !== ownerId) {
    throw new OfferPhotoAttachmentError("Offer not found or access denied.");
  }
}

function toRow(row: {
  id: string;
  sortOrder: number;
  source: string;
  photoId: string | null;
  itemId: string | null;
  collageColumns: number | null;
  title: string | null;
}): OfferPhotoAttachmentRow {
  return {
    id: row.id,
    sortOrder: row.sortOrder,
    source:
      row.source === "upload"
        ? "upload"
        : row.source === "manual_collage"
          ? "manual_collage"
          : "copy_photo",
    photoId: row.photoId,
    itemId: row.itemId,
    collageColumns: row.collageColumns,
    title: row.title,
  };
}

const ATTACHMENT_SELECT = {
  id: true,
  sortOrder: true,
  source: true,
  photoId: true,
  itemId: true,
  collageColumns: true,
  title: true,
} as const;

// ── Read ─────────────────────────────────────────────────────────────────────

/** An offer's attachments in plan order. Owner-checked. */
export async function listOfferPhotoAttachments(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferPhotoAttachmentRow[]> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  const rows = await collectionDb(collectionId).offerPhotoAttachment.findMany({
    where: { offerId },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: ATTACHMENT_SELECT,
  });
  return rows.map(toRow);
}

/**
 * Where a new attachment lands: after everything the offer currently plans — the generated groups
 * included, which is why this asks the plan rather than counting attachments. Anything past the end
 * clamps there anyway, so being exact only matters for reading well; from there it is dragged.
 */
async function nextPosition(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<number> {
  const state = await getOfferPhotoPlanState(ownerId, collectionId, offerId);
  return state.plan.imageCount;
}

// ── Attach ───────────────────────────────────────────────────────────────────

/** One copy-photo attachment to add: a photo of a copy in the offer. */
export interface CopyPhotoAttachmentInput {
  itemId: string;
  photoId: string;
  title?: string | null;
}

/**
 * Every pick really is a photo of a copy this offer holds. Checked **before** anything is written,
 * so a bad pick fails the whole batch rather than half-attaching.
 *
 * @throws {OfferPhotoAttachmentError} when a copy is not in any of the offer's sets, or when a photo
 * is not that copy's — a photo of a copy the listing does not hold would show a stamp the buyer is
 * not being sold.
 */
async function assertCopyPhotos(
  collectionId: string,
  offerId: string,
  picks: readonly { itemId: string; photoId: string }[]
): Promise<void> {
  if (picks.length === 0) return;
  const [memberships, photos] = await collectionDb(collectionId).$transaction(async (tx) => [
    await tx.offerSetItem.findMany({
      where: { itemId: { in: picks.map((pick) => pick.itemId) }, offerSet: { offerId } },
      select: { itemId: true },
    }),
    await tx.photo.findMany({
      where: { id: { in: picks.map((pick) => pick.photoId) } },
      select: { id: true, itemId: true },
    }),
  ]);
  const offered = new Set(memberships.map((m) => m.itemId));
  const copyOf = new Map(photos.map((photo) => [photo.id, photo.itemId]));
  for (const pick of picks) {
    if (!offered.has(pick.itemId)) {
      throw new OfferPhotoAttachmentError("That copy is not in this offer.");
    }
    if (copyOf.get(pick.photoId) !== pick.itemId) {
      throw new OfferPhotoAttachmentError("That photo does not belong to the chosen copy.");
    }
  }
}

/**
 * Attach one or more specific photos of copies in this offer (#313 mode a). A batch, because the
 * dialog lets the collector pick several at once; they land in the order given, at the end of the
 * plan, and are dragged from there.
 *
 * Every item is validated **before** anything is written, so a bad pick fails the whole batch rather
 * than half-attaching.
 *
 * @throws {OfferPhotoAttachmentError} when the offer is not the caller's, when a copy is not in any
 * of the offer's sets, or when a photo is not that copy's — a photo of a copy the listing does not
 * hold would show a stamp the buyer is not being sold.
 */
export async function attachOfferCopyPhotos(
  ownerId: string,
  collectionId: string,
  offerId: string,
  inputs: readonly CopyPhotoAttachmentInput[]
): Promise<OfferPhotoAttachmentRow[]> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  if (inputs.length === 0) return [];

  await assertCopyPhotos(collectionId, offerId, inputs);

  const base = await nextPosition(ownerId, collectionId, offerId);
  const created = await collectionDb(collectionId).offerPhotoAttachment.createManyAndReturn({
    data: inputs.map((input, index) => ({
      offerId,
      sortOrder: base + index,
      source: "copy_photo",
      photoId: input.photoId,
      itemId: input.itemId,
      title: input.title?.trim() || null,
    })),
    select: ATTACHMENT_SELECT,
  });
  return created.sort((a, b) => a.sortOrder - b.sortOrder).map(toRow);
}

/** What one click of "one photo per copy" (#434) did, so the panel can say it rather than leaving
 * the collector to count rows. */
export interface BulkCopyPhotoAttachResult {
  /** Copies whose front scan is now an attachment of its own. */
  attached: number;
  /** Copies passed over because their front scan is already attached on its own. */
  alreadyAttached: number;
  /** Copies with no front scan, named — an omission the plan would otherwise hide (#314). */
  skipped: string[];
}

/**
 * Attach **every** copy's front scan as an image of its own (#434) — the bulk form of #313 mode a,
 * for the listing that wants one photo per stamp beside the collages rather than only the collage.
 *
 * The rule is deliberately narrow: the **front** scan, or nothing. A back is the other side of a
 * stamp already shown and an extra is a detail shot (a perforation, a flaw, a cancel) — neither
 * reads as *the* photo of the copy, and a plan silently made of them would be worse than one copy
 * short. A copy without a front scan is therefore skipped and **named** in the result.
 *
 * Sets the plan leaves out (sold, in active bidding elsewhere — #315) are left out here too: a photo
 * of a copy that cannot be bought is exactly what the exclusion exists to prevent.
 *
 * Running it twice is not running it twice: a copy whose front scan is already a `copy_photo`
 * attachment is passed over, so the button is a top-up after copies are added, not a way to double
 * the plan. A front scan that is only a *tile* of a hand-built collage (#331) is not that — the
 * collage shows it beside others, which is the grouping this action exists to break out of.
 *
 * The attachments land at the end of the plan in set order, then copy order — the order the collages
 * themselves follow — and are dragged from there like any other.
 *
 * @throws {OfferPhotoAttachmentError} when the offer is not the caller's.
 */
export async function attachOfferItemFrontPhotos(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<BulkCopyPhotoAttachResult> {
  await assertOfferOwner(ownerId, collectionId, offerId);

  // The plan answers both questions no query here should re-derive: which sets it leaves out, and
  // where its last image sits.
  const state = await getOfferPhotoPlanState(ownerId, collectionId, offerId);
  const excluded = new Set(state.plan.excludedSets.map((set) => set.setId));
  const base = state.plan.imageCount;

  const [sets, existing, labeller] = await Promise.all([
    collectionDb(collectionId).offerSet.findMany({
      where: { offerId },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      select: {
        id: true,
        items: {
          orderBy: [{ sortOrder: "asc" }, { itemId: "asc" }],
          select: {
            itemId: true,
            item: {
              select: {
                photos: { where: { role: "front" }, select: { id: true }, take: 1 },
                stamp: { select: STAMP_LABEL_SELECT.stamp.select },
              },
            },
          },
        },
      },
    }),
    collectionDb(collectionId).offerPhotoAttachment.findMany({
      where: { offerId, source: "copy_photo" },
      select: { photoId: true },
    }),
    makeOfferLabeller(collectionId),
  ]);

  const attachedPhotoIds = new Set(existing.flatMap((row) => (row.photoId ? [row.photoId] : [])));
  const picks: CopyPhotoAttachmentInput[] = [];
  const skipped: string[] = [];
  let alreadyAttached = 0;

  for (const set of sets) {
    if (excluded.has(set.id)) continue;
    for (const line of set.items) {
      const photoId = line.item.photos[0]?.id;
      if (!photoId) {
        skipped.push(labeller.copy(line.item.stamp));
        continue;
      }
      if (attachedPhotoIds.has(photoId)) {
        alreadyAttached += 1;
        continue;
      }
      // Guards against a copy that somehow sits in two of the offer's sets as well as against a
      // second pass of this very loop.
      attachedPhotoIds.add(photoId);
      picks.push({ itemId: line.itemId, photoId });
    }
  }

  if (picks.length > 0) {
    await collectionDb(collectionId).offerPhotoAttachment.createMany({
      data: picks.map((pick, index) => ({
        offerId,
        sortOrder: base + index,
        source: "copy_photo",
        photoId: pick.photoId,
        itemId: pick.itemId,
        title: null,
      })),
    });
  }

  return { attached: picks.length, alreadyAttached, skipped };
}

/** {@link attachOfferCopyPhotos} for a single photo. */
export async function attachOfferCopyPhoto(
  ownerId: string,
  collectionId: string,
  offerId: string,
  input: CopyPhotoAttachmentInput
): Promise<OfferPhotoAttachmentRow> {
  const [row] = await attachOfferCopyPhotos(ownerId, collectionId, offerId, [input]);
  return row;
}

/** One uploaded image to attach: a staged upload id (#112) and an optional caption. */
export interface UploadAttachmentInput {
  uploadId: string;
  title?: string | null;
}

/**
 * Attach one or more images uploaded straight to the offer (#313 mode b): promote each staged upload
 * (#112) into an offer-owned `Photo` with `kind = original`, then point an attachment at it. A batch,
 * because the dialog lets the collector drop several files at once; they land in the order given, at
 * the end of the plan.
 *
 * Every upload's bytes are moved to their permanent key **before** the rows are written, as
 * everywhere else, so a committed row always references existing bytes; the staging rows are consumed
 * in the same transaction. A failure anywhere best-effort deletes every moved file so nothing
 * dangles, and the whole batch rolls back rather than half-attaching.
 *
 * @throws {OfferPhotoAttachmentError} when an upload is unknown, expired, or belongs to another
 * collection.
 */
export async function attachOfferUploads(
  ownerId: string,
  collectionId: string,
  offerId: string,
  inputs: readonly UploadAttachmentInput[]
): Promise<OfferPhotoAttachmentRow[]> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  if (inputs.length === 0) return [];

  const prepared = await stageUploads(collectionId, inputs.map((i) => i.uploadId));
  try {
    const base = await nextPosition(ownerId, collectionId, offerId);
    return await collectionDb(collectionId).$transaction(async (tx) => {
      const rows: OfferPhotoAttachmentRow[] = [];
      for (const [index, p] of prepared.entries()) {
        const title = inputs[index].title?.trim() || null;
        await tx.photo.create({ data: photoDataFor(p, offerId, title) });
        const created = await tx.offerPhotoAttachment.create({
          data: {
            offerId,
            sortOrder: base + index,
            source: "upload",
            photoId: p.photoId,
            itemId: null,
            title,
          },
          select: ATTACHMENT_SELECT,
        });
        rows.push(toRow(created));
      }
      await tx.photoUpload.deleteMany({ where: { id: { in: prepared.map((p) => p.uploadId) } } });
      return rows;
    });
  } catch (err) {
    await discardStagedUploads(prepared);
    throw err;
  }
}

/** A staged upload whose bytes already sit at their permanent key, waiting for its `Photo` row. */
interface StagedUpload {
  uploadId: string;
  photoId: string;
  storageBackend: string;
  storageKey: string;
  mime: string;
  width: number;
  height: number;
  sizeBytes: number;
}

/**
 * Validate a batch of staged uploads (#112) and move their bytes to fresh permanent keys, so a row
 * written afterwards always references bytes that exist. A failure part-way cleans up whatever it
 * already moved, because those files are then nobody's.
 *
 * The caller writes the rows and, if that fails, calls {@link discardStagedUploads}.
 *
 * @throws {OfferPhotoAttachmentError} when an upload is unknown, expired, or belongs to another
 * collection.
 */
async function stageUploads(
  collectionId: string,
  uploadIds: readonly string[]
): Promise<StagedUpload[]> {
  const uploads = await collectionDb(collectionId).photoUpload.findMany({
    where: { id: { in: [...uploadIds] }, collectionId },
  });
  const uploadById = new Map(uploads.map((u) => [u.id, u]));
  for (const uploadId of uploadIds) {
    if (!uploadById.has(uploadId)) {
      throw new OfferPhotoAttachmentError("Staged upload not found or expired.");
    }
  }

  const staged: StagedUpload[] = [];
  try {
    for (const uploadId of uploadIds) {
      const upload = uploadById.get(uploadId)!;
      const photoId = randomUUID();
      const toPrefix = permanentPrefix(collectionId, photoId);
      const storage = getStorage(upload.storageBackend);
      for (const variant of ["full", "thumb"] as PhotoVariant[]) {
        await storage.move(
          variantKey(upload.storageKey, variant, upload.mime),
          variantKey(toPrefix, variant, upload.mime)
        );
      }
      staged.push({
        uploadId,
        photoId,
        storageBackend: upload.storageBackend,
        storageKey: toPrefix,
        mime: upload.mime,
        width: upload.width,
        height: upload.height,
        sizeBytes: upload.sizeBytes,
      });
    }
  } catch (err) {
    await discardStagedUploads(staged);
    throw err;
  }
  return staged;
}

/** The rows never landed, so every moved file is nobody's. Best-effort, same as every other cleanup
 * path: an orphan file is the failure we tolerate least, so we try. */
async function discardStagedUploads(staged: readonly StagedUpload[]): Promise<void> {
  await Promise.all(staged.map((s) => deleteVariants(s.storageBackend, s.storageKey, s.mime)));
}

/** The offer-owned `Photo` row a staged upload becomes: an `original`, because it is a real image of
 * something, not one of ours. */
function photoDataFor(staged: StagedUpload, offerId: string, title: string | null) {
  return {
    id: staged.photoId,
    offerId,
    kind: "original",
    // Offer-owned images take their order from the plan, never from a role slot.
    role: null,
    title,
    storageBackend: staged.storageBackend,
    storageKey: staged.storageKey,
    mime: staged.mime,
    width: staged.width,
    height: staged.height,
    sizeBytes: staged.sizeBytes,
    sortOrder: 0,
  };
}

// ── Manual collage (#331) ────────────────────────────────────────────────────

/** One tile of a manual collage: a photo of a copy in the offer, or an image being uploaded with it.
 * The two are mixed freely — the point of composing by hand is that the selection need not follow
 * anything the automatic grouping knows about. */
export type CollageTileInput =
  | { kind: "copy_photo"; itemId: string; photoId: string }
  | { kind: "upload"; uploadId: string };

export interface CollageAttachmentInput {
  /** The tiles in the order they are laid out — left to right, row by row. */
  tiles: readonly CollageTileInput[];
  /** How many tiles per row. Rows follow from this and the tile count. */
  columns: number;
  title?: string | null;
}

/**
 * Attach one collage the collector composed by hand (#331): the photos they picked, in the order
 * they picked them, at the width they chose. It lands at the end of the plan like any other
 * attachment and is dragged from there.
 *
 * It is one attachment, not many — that is the whole request. The offer's own collage numbers (#308)
 * still supply everything else the renderer needs (gap, background, label strip), so a hand-composed
 * collage sits among the derived ones instead of looking like a foreign object; only *which* stamps
 * share the image, and how wide it is, are taken out of the rules' hands.
 *
 * Copy picks are validated and uploads are moved into place **before** any row is written, so a bad
 * pick or a failed move leaves nothing behind.
 *
 * @throws {OfferPhotoAttachmentError} when the offer is not the caller's, when there are no tiles,
 * when a pick is not a photo of a copy in this offer, or when a staged upload is unknown or expired.
 */
export async function attachOfferPhotoCollage(
  ownerId: string,
  collectionId: string,
  offerId: string,
  input: CollageAttachmentInput
): Promise<OfferPhotoAttachmentRow> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  if (input.tiles.length === 0) {
    throw new OfferPhotoAttachmentError("A collage needs at least one photo.");
  }
  const columns = Math.max(
    MIN_COLLAGE_AXIS,
    Math.min(MAX_COLLAGE_AXIS, Math.trunc(input.columns) || MIN_COLLAGE_AXIS)
  );

  await assertCopyPhotos(
    collectionId,
    offerId,
    input.tiles.flatMap((tile) => (tile.kind === "copy_photo" ? [tile] : []))
  );

  const uploadIds = input.tiles.flatMap((tile) => (tile.kind === "upload" ? [tile.uploadId] : []));
  const staged = await stageUploads(collectionId, uploadIds);
  const stagedByUploadId = new Map(staged.map((s) => [s.uploadId, s]));

  try {
    const position = await nextPosition(ownerId, collectionId, offerId);
    const title = input.title?.trim() || null;
    return await collectionDb(collectionId).$transaction(async (tx) => {
      for (const s of staged) {
        // The collage's uploaded tiles are offer-owned originals, exactly as a single uploaded
        // attachment's image is — they belong to this attachment and go when it does.
        await tx.photo.create({ data: photoDataFor(s, offerId, title) });
      }
      const created = await tx.offerPhotoAttachment.create({
        data: {
          offerId,
          sortOrder: position,
          source: "manual_collage",
          photoId: null,
          itemId: null,
          collageColumns: columns,
          title,
          tiles: {
            create: input.tiles.map((tile, index) =>
              tile.kind === "copy_photo"
                ? {
                    sortOrder: index,
                    source: "copy_photo",
                    photoId: tile.photoId,
                    itemId: tile.itemId,
                  }
                : {
                    sortOrder: index,
                    source: "upload",
                    photoId: stagedByUploadId.get(tile.uploadId)!.photoId,
                    itemId: null,
                  }
            ),
          },
        },
        select: ATTACHMENT_SELECT,
      });
      if (uploadIds.length > 0) {
        await tx.photoUpload.deleteMany({ where: { id: { in: uploadIds } } });
      }
      return toRow(created);
    });
  } catch (err) {
    await discardStagedUploads(staged);
    throw err;
  }
}

/** {@link attachOfferUploads} for a single image. */
export async function attachOfferUpload(
  ownerId: string,
  collectionId: string,
  offerId: string,
  uploadId: string,
  title?: string | null
): Promise<OfferPhotoAttachmentRow> {
  const [row] = await attachOfferUploads(ownerId, collectionId, offerId, [{ uploadId, title }]);
  return row;
}

// ── Mutate ───────────────────────────────────────────────────────────────────

/** Rename an attachment. The title is the collector's caption in the plan; it is never drawn on the
 * image, whose annotation comes from the offer's label templates (#312). */
export async function renameOfferPhotoAttachment(
  ownerId: string,
  collectionId: string,
  attachmentId: string,
  title: string | null
): Promise<void> {
  const attachment = await readOwnedAttachment(ownerId, collectionId, attachmentId);
  await collectionDb(collectionId).offerPhotoAttachment.update({
    where: { id: attachment.id },
    data: { title: title?.trim() || null },
  });
}

/**
 * Remove an attachment. An `upload`'s photo exists only for it, so the row and its bytes go too; a
 * `copy_photo` only ever pointed at the copy's own scan and leaves it alone. A `manual_collage` (#331) is
 * the same rule read tile by tile: its uploaded tiles go with it, its copy-photo tiles do not.
 *
 * Images already generated from the attachment are untouched — they are separate `Photo` rows the
 * collector may have uploaded to a platform already. The plan simply stops planning it, which the
 * fingerprint reports as out of date.
 */
export async function removeOfferPhotoAttachment(
  ownerId: string,
  collectionId: string,
  attachmentId: string
): Promise<void> {
  const attachment = await readOwnedAttachment(ownerId, collectionId, attachmentId);

  // Which photo ids this attachment owns outright: its own, when it is an upload, plus every
  // uploaded tile of a collage. Scoped to the offer as well, so nothing outside it can be caught.
  const ownedIds = [
    ...(attachment.source === "upload" && attachment.photoId ? [attachment.photoId] : []),
    ...attachment.tiles.flatMap((tile) => (tile.source === "upload" ? [tile.photoId] : [])),
  ];
  const ownPhotos =
    ownedIds.length > 0
      ? await collectionDb(collectionId).photo.findMany({
          where: { id: { in: ownedIds }, offerId: attachment.offerId },
          select: { id: true, storageBackend: true, storageKey: true, mime: true },
        })
      : [];

  await collectionDb(collectionId).$transaction(async (tx) => {
    // Its tiles cascade with it; the row is deleted first all the same, so nothing depends on the
    // order the cascades happen to run in.
    await tx.offerPhotoAttachment.delete({ where: { id: attachment.id } });
    // Deleting the photo would cascade the attachment away anyway; both are written explicitly so
    // the order of operations does not depend on the cascade.
    if (ownPhotos.length > 0) {
      await tx.photo.deleteMany({ where: { id: { in: ownPhotos.map((p) => p.id) } } });
    }
  });

  await Promise.all(
    ownPhotos.map((photo) => deleteVariants(photo.storageBackend, photo.storageKey, photo.mime))
  );
}

/**
 * Record the collector's manual **plan order** (#313): the image tokens — collage sides and
 * attachments alike — in the sequence the card shows. It is an override of the derived order,
 * reconciled at read time: an image not named keeps its natural position, and a token stored here
 * outlives the composition it was dragged in. A token that names none of this offer's images
 * ({@link offerImageTokens}) is left out rather than stored.
 *
 * The order is then **applied to the images already stored**: their entries are renumbered into it,
 * so the stored list, the upload numbering and the ZIP all follow one sequence. Only `sortOrder`
 * moves — no bytes, no ids — which is why a reorder is not a reason to regenerate, and why the same
 * drag works from either list.
 *
 * Passing an empty list clears the override, returning the plan to its derived order; the stored
 * entries are renumbered into that too.
 */
export async function setOfferPhotoPlanOrder(
  ownerId: string,
  collectionId: string,
  offerId: string,
  tokens: readonly string[]
): Promise<void> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  // De-duplicated defensively, keeping first occurrence: a token appearing twice would give one image
  // two ranks. The card never sends duplicates, but the store should not depend on that.
  const known = await offerImageTokens(ownerId, collectionId, offerId);
  const order = [...new Set(tokens)].filter((token) => known.has(token));
  await collectionDb(collectionId).offer.update({ where: { id: offerId, collectionId }, data: { photoPlanOrder: order } });
  await renumberStoredEntries(ownerId, collectionId, offerId);
}

/**
 * Mark one plan image **do not publish**, or publish it again (#313). Keyed by token like the order,
 * because a generated collage has no row of its own — and unlike a manual attachment it cannot
 * simply be removed, which is exactly why it needs this.
 *
 * Nothing is deleted and nothing needs re-rendering: the image is still generated and still
 * downloadable on its own. It only leaves the upload set, which frees its slot under the platform's
 * photo limit — so hiding one can bring another image back under it. That shuffle is why the stored
 * entries are renumbered afterwards.
 *
 * @throws {OfferPhotoAttachmentError} when the token to hide names none of this offer's images.
 */
export async function setOfferPhotoPublish(
  ownerId: string,
  collectionId: string,
  offerId: string,
  token: string,
  publish: boolean
): Promise<void> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: { photoPlanUnpublished: true },
  });
  if (!offer) throw new OfferPhotoAttachmentError("Offer not found.");

  const current = new Set(offer.photoPlanUnpublished);
  if (publish) current.delete(token);
  else {
    if (!(await offerImageTokens(ownerId, collectionId, offerId)).has(token)) {
      throw new OfferPhotoAttachmentError("That image is no longer in this offer's plan. Reload the offer.");
    }
    current.add(token);
  }

  await collectionDb(collectionId).offer.update({
    where: { id: offerId, collectionId },
    data: { photoPlanUnpublished: [...current] },
  });
  await renumberStoredEntries(ownerId, collectionId, offerId);
}

/** The tokens that name an image of this offer: the ones its plan holds, its stored images', and the
 * ones already kept in its order or its do-not-publish marks, which outlive a change of composition. */
async function offerImageTokens(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<Set<string>> {
  const [state, offer] = await Promise.all([
    getOfferPhotoPlanState(ownerId, collectionId, offerId),
    collectionDb(collectionId).offer.findUniqueOrThrow({
      where: { id: offerId, collectionId },
      select: { photoPlanOrder: true, photoPlanUnpublished: true },
    }),
  ]);
  return new Set([
    ...state.plan.images.map((image) => image.token),
    ...state.images.flatMap((image) => (image.token ? [image.token] : [])),
    ...offer.photoPlanOrder,
    ...offer.photoPlanUnpublished,
  ]);
}

/**
 * Renumber the offer's stored entries into the plan's current order. The plan is the authority on
 * sequence; the entries only record where each stored file sits in it, so this is a pure
 * `sortOrder` rewrite.
 *
 * A stored image the plan no longer holds — its set sold, its attachment removed — keeps its
 * relative place at the end rather than being deleted or renumbered to the front: it is still a file
 * the collector may have uploaded, and the staleness signal is what speaks about it.
 */
async function renumberStoredEntries(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<void> {
  const state = await getOfferPhotoPlanState(ownerId, collectionId, offerId);
  if (state.images.length === 0) return;

  const rank = new Map(state.plan.images.map((image, index) => [image.token, index] as const));
  const positioned = state.images.map((image, index) => ({
    photoId: image.photoId,
    // Unplanned images sort after every planned one, keeping the order they already had.
    rank: image.token != null && rank.has(image.token) ? rank.get(image.token)! : Infinity,
    index,
  }));
  positioned.sort((a, b) => a.rank - b.rank || a.index - b.index);

  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [sortOrder, entry] of positioned.entries()) {
      await tx.offerPhotoEntry.update({ where: { photoId: entry.photoId }, data: { sortOrder } });
    }
  });
}

// ── Helpers ──────────────────────────────────────────────────────────────────

async function readOwnedAttachment(ownerId: string, collectionId: string, attachmentId: string) {
  const attachment = await collectionDb(collectionId).offerPhotoAttachment.findUnique({
    where: { id: attachmentId, offer: { collectionId } },
    select: {
      id: true,
      offerId: true,
      source: true,
      photoId: true,
      tiles: { select: { source: true, photoId: true } },
      offer: { select: { collection: { select: { ownerId: true } } } },
    },
  });
  if (!attachment || attachment.offer.collection.ownerId !== ownerId) {
    throw new OfferPhotoAttachmentError("Attachment not found or access denied.");
  }
  return attachment;
}

/** Delete both stored variants under a photo prefix, best-effort — byte cleanup never fails a
 * caller (same contract as `photos.ts`). */
async function deleteVariants(backend: string, storageKey: string, mime: string): Promise<void> {
  const storage = getStorage(backend);
  await Promise.all(
    (["full", "thumb"] as PhotoVariant[]).map((v) =>
      storage.delete(variantKey(storageKey, v, mime)).catch(() => {})
    )
  );
}
