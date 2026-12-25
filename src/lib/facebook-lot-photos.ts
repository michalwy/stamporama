import "server-only";
import { createHash, randomUUID } from "node:crypto";
import sharp, { type OverlayOptions } from "sharp";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { collectionDb, instanceTaskDb } from "./db-handles";
import { getActiveStorage, permanentPrefix, variantKey } from "./storage";
import { zip, type ZipEntry } from "./zip";
import { COLLAGE_MIME, COLLAGE_QUALITY_MAX, COLLAGE_QUALITY_MIN } from "./photos/collage";
import { isAcceptedMime, thumbnailFor } from "./photos/process";
import { normalizeCollageGridMode, normalizeCollageGridShape } from "./collage-template-rules";
import { offerFileSlug } from "./offer-rules";
import {
  buildFacebookPostPhotoArchive,
  deleteVariants,
  OFFER_PHOTOS_STOPPED_THE_APP_TEXT,
  OfferPhotoGenerationError,
  raiseOfferPhotoRuns,
  readFullBytes,
  readOfferUploadPlans,
  rowOfRun,
  type OfferPhotoGenerationStatus,
  type OfferPhotoRun,
  type OfferUploadPlanImage,
} from "./offer-photo-generation";
import { classOf, PRIORITY_OF, priorityBelow, priorityWithin, type JobClass } from "./platform/job-classes";
import type { Asked, JobsOf } from "./platform/shared-queue";
import { together } from "./platform/turns";
import { facebookPostLayout, readFacebookGroupSettings } from "./facebook-auctions";
import {
  arrangeFacebookLotPhoto,
  decideLotPhoto,
  lotPhotoFingerprintPayload,
  lotPhotosNotReady,
  lotPhotoSeparatorColor,
  type FacebookLotPhotoState,
  type LotPhotoCollage,
} from "./facebook-lot-photo-rules";
import {
  facebookLotPhotoFileName,
  facebookPostPhotoArchiveName,
  isFacebookLotLeftOut,
  readFacebookFrozenLot,
} from "./facebook-post-rules";
import { logError } from "./platform/server-log";

// The photos of a captioned Facebook post (#1841; ADR-0061 §2 as amended): **one photo per lot**,
// its caption the lot's text. A lot whose upload set is one image contributes it as it is; a lot of
// several contributes them joined into one — fronts and backs as two halves of one grid with a
// separator, side by side or stacked toward the offer's collage shape. The arrangement is
// `facebook-lot-photo-rules.ts`'s; this module reads the images and draws it.
//
// **Drawn once, in the background, and stored** (#1861) — no longer on every view and every
// download, which made a post of twenty lots slow every time it was opened. `FacebookLotPhoto` is the
// queue row and the record of the stored image, as `OfferPhotoGeneration` is for the offer's own; the
// offer photo worker drains both, the offer's images first, since a lot's photo is made of them. The
// stored image is a generated `Photo` of the offer, so it counts in the collection's storage and goes
// with the closed-offer sweep (#512).
//
// Whether a stored photo is still the lot's is its fingerprint against the one of now — the images
// it is drawn from and the offer's collage shape — asked on every read, so a stale one is never
// served: it is shown as being generated and queued again. A published lot keeps the photo it went up
// with (#1800's rule for its text). Nothing is drawn while a request waits.

const DEFAULT_BACKGROUND = "#000000";
const ACTIVE_STATUSES = ["queued", "running"];

/** Raised when a captioned post's photos are downloaded before every lot's is ready (#1861): the
 *  archive is refused until it is whole, so an incomplete set is never what gets posted. */
export class FacebookLotPhotosNotReadyError extends Error {}

/** One lot's photo as the post's screen shows it (#1861). */
export interface FacebookPostLotPhoto {
  offerId: string;
  lotNo: number;
  state: FacebookLotPhotoState;
  /** What one click downloads it as — the name the post's ZIP gives it. */
  fileName: string;
}

/** The offer's collage settings and its platform's output limits, as the joined image is drawn with. */
interface LotPhotoStyle {
  collage: LotPhotoCollage;
  background: string;
  maxEdge: number | null;
  maxBytes: number | null;
}

/** Each offer's {@link LotPhotoStyle}, by offer id, in one read. */
async function readLotPhotoStyles(
  collectionId: string,
  offerIds: readonly string[]
): Promise<Map<string, LotPhotoStyle>> {
  const offers = await collectionDb(collectionId).offer.findMany({
    where: { id: { in: [...offerIds] }, collectionId },
    select: {
      id: true,
      collageGridMode: true,
      collageGridShape: true,
      collageColumns: true,
      collageGapPercent: true,
      collageBackground: true,
      platform: { select: { maxPhotoEdge: true, maxPhotoFileSizeMib: true } },
    },
  });
  return new Map(
    offers.map((offer) => [
      offer.id,
      {
        collage: {
          gridMode: normalizeCollageGridMode(offer.collageGridMode),
          gridShape: normalizeCollageGridShape(offer.collageGridShape),
          columns: offer.collageColumns ?? 1,
          gapPercent: offer.collageGapPercent ?? 0,
        },
        background: offer.collageBackground ?? DEFAULT_BACKGROUND,
        maxEdge: offer.platform?.maxPhotoEdge ?? null,
        maxBytes: offer.platform?.maxPhotoFileSizeMib != null ? offer.platform.maxPhotoFileSizeMib * 1024 * 1024 : null,
      },
    ])
  );
}

type LotPhotoSource =
  | { reason: string }
  | { slug: string; images: OfferUploadPlanImage[]; style: LotPhotoStyle; fingerprint: string };

/** What a lot's photo would be drawn from now, fingerprinted — or why there is nothing to draw. */
async function readLotPhotoSource(ownerId: string, collectionId: string, offerId: string): Promise<LotPhotoSource> {
  const source = (await readLotPhotoSources(ownerId, collectionId, [offerId])).get(offerId);
  if (!source) throw new OfferPhotoGenerationError("Offer not found or access denied.");
  return source;
}

/** {@link readLotPhotoSource} for several lots at once, by offer id (#2222): their upload plans and
 *  styles each read once for all of them. An offer that is not the owner's is absent. */
async function readLotPhotoSources(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[]
): Promise<Map<string, LotPhotoSource>> {
  const sources = new Map<string, LotPhotoSource>();
  if (offerIds.length === 0) return sources;
  const [plans, styles] = await Promise.all([readOfferUploadPlans(ownerId, collectionId, offerIds), readLotPhotoStyles(collectionId, offerIds)]);
  for (const [offerId, { plan }] of plans) {
    const style = styles.get(offerId);
    if ("reason" in plan || !style) {
      sources.set(offerId, "reason" in plan ? plan : { reason: "Offer not found." });
      continue;
    }
    const fingerprint = createHash("sha256")
      .update(lotPhotoFingerprintPayload({ images: plan.images, ...style }))
      .digest("hex");
    sources.set(offerId, { ...plan, style, fingerprint });
  }
  return sources;
}

/** The bytes a lot's photo is: its only image as it is, or its images joined. */
async function drawLotPhoto(
  images: readonly (OfferUploadPlanImage & { bytes: Buffer })[],
  style: LotPhotoStyle
): Promise<{ mime: string; bytes: Buffer }> {
  const arrangement = arrangeFacebookLotPhoto(images, style.collage)!;
  if (arrangement.kind === "asIs") {
    const image = images[arrangement.image];
    return { mime: image.mime, bytes: image.bytes };
  }

  const layers: OverlayOptions[] = [];
  for (const placement of arrangement.placements) {
    const image = images[placement.image];
    // Decoded at the size the read model states, so a stored image of another size still sits in its
    // cell rather than spilling over the next.
    const input = await sharp(image.bytes, { failOn: "error" })
      .rotate()
      .resize(image.width, image.height, { fit: "inside" })
      .toBuffer();
    layers.push({ input, left: placement.x, top: placement.y });
  }
  if (arrangement.separator) {
    const { x, y, width, height } = arrangement.separator;
    layers.push({
      input: {
        create: { width, height, channels: 3, background: lotPhotoSeparatorColor(style.background) },
      },
      left: x,
      top: y,
    });
  }
  const canvas = await sharp({
    create: { width: arrangement.width, height: arrangement.height, channels: 3, background: style.background },
  })
    .composite(layers)
    .raw()
    .toBuffer({ resolveWithObject: true });

  // The platform's limits, as every offer image keeps them (#308): the longest edge, then the file
  // size by stepping the quality down — the joined image is made of images already within them, so
  // a handful of steps is all it can need.
  const edge = Math.min(Math.max(canvas.info.width, canvas.info.height), style.maxEdge ?? Infinity);
  let bytes = Buffer.alloc(0);
  for (let quality = COLLAGE_QUALITY_MAX; quality >= COLLAGE_QUALITY_MIN; quality -= 10) {
    bytes = await sharp(canvas.data, {
      raw: { width: canvas.info.width, height: canvas.info.height, channels: canvas.info.channels },
    })
      .resize(edge, edge, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality })
      .toBuffer();
    if (style.maxBytes == null || bytes.byteLength <= style.maxBytes) break;
  }
  return { mime: COLLAGE_MIME, bytes };
}

// ── Which lots want a photo, and whether theirs is current ──────────────────────────────────────

const POST_SELECT = {
  id: true,
  postNo: true,
  title: true,
  layout: true,
  groupId: true,
  collectionId: true,
  collection: { select: { ownerId: true } },
  lots: {
    orderBy: { facebookLotNo: "asc" },
    select: {
      id: true,
      name: true,
      offerNo: true,
      facebookLotNo: true,
      state: true,
      facebookPostSnapshot: true,
      facebookLotPhoto: { select: { status: true, fingerprint: true, photoId: true, error: true } },
    },
  },
} as const;

type PostRow = NonNullable<Awaited<ReturnType<typeof readPostRow>>>;

function readPostRow(collectionId: string, postId: string) {
  return collectionDb(collectionId).facebookPost.findUnique({ where: { id: postId, collectionId }, select: POST_SELECT });
}

/** How a post is laid out as its photos are drawn: as it was published, read off its last frozen
 *  lot's text (#1800) — a lot sold before the post went up has none (#2560) — else as it is set now,
 *  the card's own rule. */
async function postPhotoLayout(post: Pick<PostRow, "collectionId" | "layout" | "groupId" | "lots">) {
  const frozen =
    [...post.lots].reverse().map((lot) => readFacebookFrozenLot(lot.facebookPostSnapshot)).find((f) => f !== null) ?? null;
  if (frozen) return frozen.layout;
  return facebookPostLayout(
    { layout: post.layout, lotCount: post.lots.length },
    await readFacebookGroupSettings(post.collectionId, post.groupId)
  );
}

/** Queue a lot's photo to be drawn. */
async function enqueueLotPhoto(collectionId: string, offerId: string, as: JobClass): Promise<void> {
  const queued = { status: "queued", priority: PRIORITY_OF[as], error: null, queuedAt: new Date(), startedAt: null, finishedAt: null };
  await collectionDb(collectionId).facebookLotPhoto.upsert({
    where: { offerId },
    create: { offerId, ...queued },
    update: queued,
  });
}

/** Somebody at the screen waits for these lot photos now, which are still queued (#3623): each goes ahead, and
 * so do its offer's own images, which it is drawn from. */
async function raiseLotPhotos(collectionId: string, offerIds: readonly string[]): Promise<void> {
  if (offerIds.length === 0) return;
  await collectionDb(collectionId).facebookLotPhoto.updateMany({
    where: { offerId: { in: [...offerIds] }, status: "queued", priority: priorityBelow("interactive") },
    data: { priority: PRIORITY_OF.interactive },
  });
  await raiseOfferPhotoRuns(collectionId, offerIds, "interactive");
}

/** Delete these offers' lot photos — the rows, the photo rows and then the bytes. */
async function dropLotPhotos(collectionId: string, offerIds: readonly string[]): Promise<number> {
  if (offerIds.length === 0) return 0;
  const rows = await collectionDb(collectionId).facebookLotPhoto.findMany({
    where: { offerId: { in: [...offerIds] } },
    select: { id: true, photo: { select: { id: true, storageBackend: true, storageKey: true, mime: true } } },
  });
  if (rows.length === 0) return 0;
  const photos = rows.flatMap((r) => (r.photo ? [r.photo] : []));
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.facebookLotPhoto.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    await tx.photo.deleteMany({ where: { id: { in: photos.map((p) => p.id) } } });
  });
  // Post-commit: the files. Their rows are already gone.
  await Promise.all(photos.map((p) => deleteVariants(p.storageBackend, p.storageKey, p.mime)));
  return rows.length;
}

/**
 * Bring a post's lot photos in line with the post as it is now (#1861), and say where each stands: a
 * lot of a captioned post whose stored photo is missing or stale is queued, one in no captioned
 * post loses it, and the rest is left as it is. Every read of the photos goes through here, which is
 * what keeps a stale photo from ever being served; the writes that change what a photo is made of
 * call it too, so the photo is on its way before anyone looks. Not owner-checked: the callers have
 * done that, or are the worker. Null for a post that is gone.
 *
 * `only` brings just those lots in line and answers for them alone (#2221) — what the screen asks
 * while some lots' photos are being drawn, and after one lot's row changed — since asking what each
 * lot would be drawn from is a read of its upload plan.
 *
 * `as` says who waits for a lot's photo (#3623): whoever has the post open is at the screen, and after a
 * change nobody may be. One queued for less is raised.
 */
export async function syncFacebookPostLotPhotos(
  collectionId: string,
  postId: string,
  only?: readonly string[],
  as: (offerId: string) => JobClass = () => "soon"
): Promise<FacebookPostLotPhoto[] | null> {
  const post = await readPostRow(collectionId, postId);
  if (!post) return null;
  const wanted = (await postPhotoLayout(post)) === "captions";
  const result: FacebookPostLotPhoto[] = [];
  const enqueue: string[] = [];
  const drop: string[] = [];
  const lots = [...post.lots.entries()]
    .filter(([, lot]) => !only || only.includes(lot.id))
    .map(([index, lot]) => {
      const stored = lot.facebookLotPhoto;
      const posted = readFacebookFrozenLot(lot.facebookPostSnapshot) !== null;
      // What it would be drawn from now only matters where it can change the answer — not for a lot
      // that wants no photo, one being drawn, or a published one keeping the photo it went up with.
      const settled =
        !wanted ||
        (stored !== null && ACTIVE_STATUSES.includes(stored.status)) ||
        (posted && stored?.status === "ready" && stored.photoId !== null);
      return { index, lot, stored, posted, settled };
    });
  // Every lot's source in one go (#2222), rather than a read of its upload plan each.
  const sources = await readLotPhotoSources(
    post.collection.ownerId,
    post.collectionId,
    lots.filter((l) => !l.settled).map((l) => l.lot.id)
  );
  for (const { index, lot, stored, posted, settled } of lots) {
    const current = settled ? { reason: "" } : (sources.get(lot.id) ?? { reason: "Offer not found." });
    const decision = decideLotPhoto({
      wanted,
      posted,
      stored,
      current: "fingerprint" in current ? { fingerprint: current.fingerprint } : { reason: current.reason },
    });
    if (decision.action === "enqueue") enqueue.push(lot.id);
    if (decision.action === "drop") drop.push(lot.id);
    const lotNo = lot.facebookLotNo ?? index + 1;
    result.push({
      offerId: lot.id,
      lotNo,
      state: decision.state,
      fileName: facebookLotPhotoFileName(lotNo, `${offerFileSlug(lot.name, lot.offerNo)}.jpg`),
    });
  }
  for (const offerId of enqueue) await enqueueLotPhoto(collectionId, offerId, as(offerId));
  const watched = lots.filter(({ lot, stored }) => stored?.status === "queued" && as(lot.id) === "interactive");
  if (wanted) await raiseLotPhotos(collectionId, watched.map(({ lot }) => lot.id));
  await dropLotPhotos(collectionId, drop);
  return result;
}

/**
 * Drop the lot photos of a collection's offers that are no longer a lot of any post (#1861) — taken
 * out, or left alone when their post was dissolved. A post's own lots are `syncFacebookPostLotPhotos`'
 * to keep in line; this is for the offers that have none to be synced through. Returns how many went.
 */
export async function pruneFacebookLotPhotos(collectionId: string): Promise<number> {
  const orphans = await collectionDb(collectionId).facebookLotPhoto.findMany({
    where: { offer: { collectionId, facebookPostId: null } },
    select: { offerId: true },
  });
  return dropLotPhotos(collectionId, orphans.map((o) => o.offerId));
}

/**
 * Every post of a collection brought in line (#1861), and the photos of offers in no post dropped —
 * after a change to the group settings a post may follow live, which can turn its layout to
 * captions or away from them.
 */
export async function refreshFacebookLotPhotos(collectionId: string): Promise<void> {
  await pruneFacebookLotPhotos(collectionId);
  const posts = await collectionDb(collectionId).facebookPost.findMany({ where: { collectionId }, select: { id: true } });
  for (const post of posts) await syncFacebookPostLotPhotos(collectionId, post.id);
}

/** A group's posts brought in line (#1861) — after its settings changed, which a post following them
 *  reads live. */
export async function refreshFacebookGroupLotPhotos(
  collectionId: string,
  groupId: string
): Promise<void> {
  const posts = await collectionDb(collectionId).facebookPost.findMany({
    where: { groupId, collectionId },
    select: { id: true },
  });
  for (const post of posts) await syncFacebookPostLotPhotos(collectionId, post.id);
}

/** An offer's own images changed (#1861): the post it is a lot of is brought in line, or its lot
 *  photo dropped when it is a lot of none. Its lot photo is waited for as those images were (`as`). */
export async function refreshFacebookLotPhotosForOffer(
  collectionId: string,
  offerId: string,
  as: JobClass = "soon"
): Promise<void> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: { facebookPostId: true },
  });
  if (!offer) return;
  if (offer.facebookPostId) {
    await syncFacebookPostLotPhotos(collectionId, offer.facebookPostId, undefined, (lot) => (lot === offerId ? as : "soon"));
  }
  else await dropLotPhotos(collectionId, [offerId]);
}

/** The post a lot belongs to, owner-checked. */
async function readOwnedPost(
  ownerId: string,
  collectionId: string,
  postId: string
): Promise<PostRow> {
  const post = await readPostRow(collectionId, postId);
  if (!post || post.collection.ownerId !== ownerId) throw new OfferPhotoGenerationError("Post not found.");
  return post;
}

/** Whoever reads a post's photos looks at them, or waits for the file they are in. */
const atTheScreen = (): JobClass => "interactive";

/** A captioned post's lot photos as its screen shows them (#1861), owner-checked — brought in line
 *  first, so what is shown is never stale. Empty for a post laid out in its text. `only` answers for
 *  those lots alone (#2221). */
export async function readFacebookPostLotPhotos(
  ownerId: string,
  collectionId: string,
  postId: string,
  only?: readonly string[]
): Promise<FacebookPostLotPhoto[]> {
  const post = await readOwnedPost(ownerId, collectionId, postId);
  const lots = (await syncFacebookPostLotPhotos(collectionId, postId, only, atTheScreen)) ?? [];
  return (await postPhotoLayout(post)) === "captions" ? lots : [];
}

/** One lot's photos in a post laid out as text (#1848): its upload set, the very files the post's ZIP
 *  carries — empty while it has none — and where its own photo run stands. */
export interface FacebookTextLotPhotos {
  offerId: string;
  status: OfferPhotoGenerationStatus;
  images: { photoId: string; fileName: string }[];
}

/** What a post's screen shows of its lots' photos (#2222), in lot order, read with the post: a
 *  captioned post's one photo per lot (#1861), or each lot's upload set in a post laid out as text. */
export type FacebookPostPhotos =
  | { layout: "captions"; lots: FacebookPostLotPhoto[] }
  | { layout: "text"; lots: FacebookTextLotPhotos[] };

/**
 * Every lot's photos as the post's screen shows them (#2222), owner-checked, in a few reads whatever
 * the number of lots — the captioned photos brought in line first, as
 * {@link readFacebookPostLotPhotos} does. `only` answers for those lots alone: what the screen asks
 * after while their photos are being drawn.
 */
export async function readFacebookPostPhotos(
  ownerId: string,
  collectionId: string,
  postId: string,
  only?: readonly string[]
): Promise<FacebookPostPhotos> {
  const post = await readOwnedPost(ownerId, collectionId, postId);
  const captioned = (await syncFacebookPostLotPhotos(collectionId, postId, only, atTheScreen)) ?? [];
  if ((await postPhotoLayout(post)) === "captions") return { layout: "captions", lots: captioned };
  const offerIds = post.lots.map((lot) => lot.id).filter((id) => !only || only.includes(id));
  const plans = await readOfferUploadPlans(ownerId, post.collectionId, offerIds);
  return {
    layout: "text",
    lots: offerIds.flatMap((offerId) => {
      const read = plans.get(offerId);
      if (!read) return [];
      const images = "reason" in read.plan ? [] : read.plan.images;
      return [
        {
          offerId,
          status: read.status,
          images: images.map((image) => ({ photoId: image.photoId, fileName: image.fileName })),
        },
      ];
    }),
  };
}

/**
 * A post's photos as one ZIP, in lot order (#1544, #1841). A captioned post gives **one photo per
 * lot**, its stored photo (#1861), named `lot-01-<offer>.jpg`…; a post laid out in its text gives
 * every lot's upload set as before (`buildFacebookPostPhotoArchive`). A lot with nothing to upload is
 * left out; the archive is refused when no lot has anything, and while any lot's photo is still being
 * generated or failed, so an incomplete set is never what gets posted.
 */
export async function buildFacebookPostPhotos(
  ownerId: string,
  collectionId: string,
  postId: string
): Promise<{ fileName: string; bytes: Buffer }> {
  const post = await readOwnedPost(ownerId, collectionId, postId);
  if ((await postPhotoLayout(post)) !== "captions") return buildFacebookPostPhotoArchive(ownerId, post.collectionId, postId);
  // A lot sold or withdrawn before the post went up (#2560) goes up with nothing — its photo included.
  const leftOut = new Set(post.lots.filter(isFacebookLotLeftOut).map((lot) => lot.id));
  const lots = ((await syncFacebookPostLotPhotos(collectionId, postId, undefined, atTheScreen)) ?? []).filter((lot) => !leftOut.has(lot.offerId));
  const notReady = lotPhotosNotReady(lots);
  if (notReady) throw new FacebookLotPhotosNotReadyError(notReady);

  const ready = lots.flatMap((lot) => (lot.state.status === "ready" ? [{ ...lot, photoId: lot.state.photoId }] : []));
  const photos = await collectionDb(collectionId).photo.findMany({
    where: { id: { in: ready.map((lot) => lot.photoId) } },
    select: { id: true, storageBackend: true, storageKey: true, mime: true },
  });
  const byId = new Map(photos.map((p) => [p.id, p]));
  const entries: ZipEntry[] = [];
  for (const lot of ready) {
    const photo = byId.get(lot.photoId);
    if (!photo) continue;
    // `delivery` (#591): the collector's download, not work the server is about to repeat.
    entries.push({ name: lot.fileName, contents: await readFullBytes(photo, "delivery") });
  }
  if (entries.length === 0) {
    throw new OfferPhotoGenerationError("None of this post's lots has images to upload — generate them first.");
  }
  return { fileName: facebookPostPhotoArchiveName(post.postNo, post.title), bytes: zip(entries) };
}

// ── The queue ───────────────────────────────────────────────────────────────────────────────────

/** The lot photos that can be drawn: they are made of their offers' images, so not while those are on
 * their way. */
const readyToDraw = {
  status: "queued",
  offer: { NOT: { photoGeneration: { is: { status: { in: ACTIVE_STATUSES } } } } },
} satisfies Prisma.FacebookLotPhotoWhereInput;

/** Take the lot photo of a class that has waited longest in the collection and mark it running, or null when
 * none can be drawn. `offerId` takes that offer's and no other, for a test that draws it itself. */
export async function takeNextFacebookLotPhoto(
  tx: DbTransaction,
  collectionId: string,
  which: { class: JobClass } | { offerId: string }
): Promise<(OfferPhotoRun & Asked) | null> {
  const next = await tx.facebookLotPhoto.findFirst({
    where: {
      ...readyToDraw,
      ...("class" in which ? { priority: priorityWithin(which.class) } : which),
      offer: { ...readyToDraw.offer, collectionId },
    },
    orderBy: [{ queuedAt: "asc" }, { id: "asc" }],
    select: { id: true, offerId: true, priority: true, queuedAt: true },
  });
  if (!next) return null;
  const startedAt = new Date();
  const { count } = await tx.facebookLotPhoto.updateMany({
    where: { id: next.id, status: "queued" },
    data: { status: "running", startedAt, error: null },
  });
  const { offerId, queuedAt } = next;
  return count === 1 ? { offerId, collectionId, startedAt, queuedAt, class: classOf(next.priority) } : null;
}

/** The lot photos as jobs of the offer photo worker, which takes them behind the offers' own images. */
export const facebookLotPhotoJobs: JobsOf<OfferPhotoRun> = {
  /** Read across every collection, where a lot photo and its offer's own images are two rows that each say
   * their collection, and the offer between them is nobody's: so the two are held against each other here. */
  async waiting({ collectionId }) {
    const everywhere = instanceTaskDb("background_work");
    const rows = await everywhere.facebookLotPhoto.findMany({
      where: { status: "queued", collectionId },
      select: { offerId: true, queuedAt: true, collectionId: true, priority: true },
    });
    if (rows.length === 0) return [];
    const onTheirWay = new Set(
      (
        await everywhere.offerPhotoGeneration.findMany({
          where: { status: { in: ACTIVE_STATUSES }, collectionId },
          select: { offerId: true },
        })
      ).map((run) => run.offerId)
    );
    return together(
      rows
        .filter((row) => !onTheirWay.has(row.offerId))
        .map((row) => ({ collectionId: row.collectionId, class: classOf(row.priority), jobs: 1, since: row.queuedAt }))
    );
  },
  /** Behind the offers' own images; on hold while those of its offer are on their way. */
  standing: () => Prisma.sql`
    SELECT l."collectionId", l."offerId" AS "id", l."priority", 1 AS "behind", l."queuedAt" AS "turn", l."queuedAt",
           l."queuedAt" AS "since", NULL::int AS "attempts",
           EXISTS (
             SELECT 1 FROM "offer_photo_generation" g
             WHERE g."offerId" = l."offerId" AND g."status" IN (${Prisma.join(ACTIVE_STATUSES)})
           ) AS "later",
           NULL::timestamp AS "until"
    FROM "facebook_lot_photo" l WHERE l."status" = 'queued'`,
  take: takeNextFacebookLotPhoto,
  idOf: ({ offerId }) => offerId,
  goesOn: async (run) => (await collectionDb(run.collectionId).facebookLotPhoto.count({ where: rowOfRun(run) })) > 0,
  async running({ collectionId }) {
    const rows = await instanceTaskDb("background_work").facebookLotPhoto.findMany({
      where: { status: "running", collectionId },
      select: { offerId: true, collectionId: true },
    });
    return rows.map((row) => ({ job: row.offerId, collectionId: row.collectionId }));
  },
  /** In its old place. Drawing one replaces it whole, so doing it again is always safe. */
  async putBack(tx, offerId) {
    const { count } = await tx.facebookLotPhoto.updateMany({
      where: { offerId, status: "running" },
      data: { status: "queued", startedAt: null },
    });
    return count > 0;
  },
  async giveUp(tx, offerId) {
    const { count } = await tx.facebookLotPhoto.updateMany({
      where: { offerId, status: "running" },
      data: { status: "failed", error: OFFER_PHOTOS_STOPPED_THE_APP_TEXT, finishedAt: new Date() },
    });
    return count > 0;
  },
  /** Never throws: a failure is recorded on the row, and said to the job's timing (#3315). */
  async run(run) {
    try {
      await runFacebookLotPhoto(run);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Nothing when the row is at another drawing by now, or gone.
      const { count } = await collectionDb(run.collectionId).facebookLotPhoto.updateMany({
        where: rowOfRun(run),
        data: { status: "failed", error: message.slice(0, 500), finishedAt: new Date() },
      });
      if (count === 0) return;
      logError(`[offer-photos] the Facebook lot photo of offer ${run.offerId} failed`, err);
      return { failed: `Facebook lot photo: ${message}` };
    }
  },
  queueDepth: () => instanceTaskDb("background_work").facebookLotPhoto.count({ where: { status: "queued" } }),
};

/**
 * Draw a lot's photo and store it in place of the one it had (#1861). Runs in the worker, so it takes
 * no `ownerId`: the row it took is authorization enough. The new image is written before the old
 * one goes, so a failure leaves the previous photo where it was; a failure is thrown, and recorded by
 * {@link facebookLotPhotoJobs}.
 *
 * As an offer's own run (#3450), it answers for the row as it was taken: once another process has taken
 * the drawing over, or the lot has left its post, what was drawn is dropped and nothing is recorded.
 */
async function runFacebookLotPhoto(run: OfferPhotoRun): Promise<void> {
  const { offerId, collectionId } = run;
  const ours = rowOfRun(run);
  const { ownerId } = await collectionDb(collectionId).collection.findUniqueOrThrow({ where: { id: collectionId }, select: { ownerId: true } });
  const source = await readLotPhotoSource(ownerId, collectionId, offerId);
  if ("reason" in source) throw new OfferPhotoGenerationError(source.reason);
  // What is tried is written down before it is: a photo that fails, or stops the app every time, is not
  // queued again until something it is drawn from changes.
  const { count } = await collectionDb(collectionId).facebookLotPhoto.updateMany({ where: ours, data: { fingerprint: source.fingerprint } });
  if (count === 0) return;

  const photoId = randomUUID();
  const prefix = permanentPrefix(collectionId, photoId);
  const storage = getActiveStorage();
  let writtenMime: string | null = null;
  try {
    const rows = await collectionDb(collectionId).photo.findMany({
      where: { id: { in: source.images.map((image) => image.photoId) } },
      select: { id: true, storageBackend: true, storageKey: true, mime: true },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const images = await Promise.all(
      source.images.map(async (image) => {
        const row = byId.get(image.photoId);
        if (!row) throw new OfferPhotoGenerationError("The offer's images changed while its lot photo was drawn.");
        // `work` (#591): read to be composed, as the offer's own run reads its sources.
        return { ...image, bytes: await readFullBytes(row, "work") };
      })
    );
    const drawn = await drawLotPhoto(images, source.style);
    const meta = await sharp(drawn.bytes).metadata();
    const thumbMime = isAcceptedMime(drawn.mime) ? drawn.mime : COLLAGE_MIME;
    const thumb = await thumbnailFor(drawn.bytes, thumbMime);
    writtenMime = drawn.mime;
    // `delivery` on both (#591): output, read only to be shown or posted.
    await storage.put(variantKey(prefix, "full", drawn.mime), drawn.bytes, drawn.mime, "delivery");
    await storage.put(variantKey(prefix, "thumb", drawn.mime), thumb.buffer, drawn.mime, "delivery");

    const replaced = await collectionDb(collectionId).$transaction(async (tx) => {
      // The row first: it is held until the photo is in, so of two runs only one stores its own.
      const { count } = await tx.facebookLotPhoto.updateMany({
        where: ours,
        data: { status: "ready", error: null, finishedAt: new Date() },
      });
      if (count === 0) return null;
      const previous = await tx.facebookLotPhoto.findUniqueOrThrow({
        where: { offerId },
        select: { photo: { select: { id: true, storageBackend: true, storageKey: true, mime: true } } },
      });
      await tx.photo.create({
        data: {
          id: photoId,
          offerId,
          kind: "generated",
          role: null,
          storageBackend: storage.backend,
          storageKey: prefix,
          mime: drawn.mime,
          width: meta.width ?? 0,
          height: meta.height ?? 0,
          sizeBytes: drawn.bytes.byteLength,
        },
      });
      await tx.facebookLotPhoto.update({ where: { offerId }, data: { photoId } });
      if (previous.photo) await tx.photo.delete({ where: { id: previous.photo.id } });
      return previous;
    });
    if (replaced === null) {
      await deleteVariants(storage.backend, prefix, writtenMime);
      return;
    }
    if (replaced.photo) {
      const old = replaced.photo;
      await deleteVariants(old.storageBackend, old.storageKey, old.mime);
    }
  } catch (err) {
    if (writtenMime) await deleteVariants(storage.backend, prefix, writtenMime);
    throw err;
  }
}
