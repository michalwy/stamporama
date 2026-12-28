import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { randomUUID } from "node:crypto";
import type { DbTransaction } from "./db";
import { collectionDb, forEachNotClosed, instanceTaskDb } from "./db-handles";
import { classOf, PRIORITY_OF, priorityBelow, priorityWithin, type JobClass } from "./platform/job-classes";
import type { Asked, Narrowing } from "./platform/shared-queue";
import type { Waiting } from "./platform/turns";
import {
  extForMime,
  getActiveStorage,
  getStorage,
  permanentPrefix,
  variantKey,
  type PhotoVariant,
  type StorageAccess,
} from "./storage";
import { makeOfferLabeller, STAMP_LABEL_SELECT } from "./offer-labels";
import { CLOSED_OFFER_STATES, isOfferState, isTerminalState, offerFileSlug } from "./offer-rules";
import { closedOfferPhotoClockStart, closedOfferPhotoCutoff } from "./offer-photo-cleanup-rules";
import { resolveClosedOfferPhotoTtlMs } from "./offer-photo-retention";
import { zip, type ZipEntry } from "./zip";
import { facebookLotPhotoFileName, facebookPostPhotoArchiveName, isFacebookLotLeftOut } from "./facebook-post-rules";
import {
  COLLAGE_MIME,
  renderCollage,
  type CollageTileSource,
  type RenderedCollage,
} from "./photos/collage";
import type { TileLabelTexts } from "./collage-label";
import {
  collageColumnsFor,
  oneScaleFactors,
  shrinkScales,
  type CollagePlannedTileSize,
  type CollageTileTrueSize,
} from "./collage-layout";
import { storedPhotoDpi, uploadDpi } from "./photo-scale";
import { normalizeCollageGridMode, normalizeCollageGridShape } from "./collage-template-rules";
import { FULL_MAX_EDGE, thumbnailFor } from "./photos/process";
import { normalizePhotoSides, type OfferCollageValues, type PlatformPhotoLimits } from "./offer-photo-config";
import {
  planOfferPhotos,
  type PlanAttachment,
  type PlannedAttachment,
  type PlannedCollage,
  type PlannedImage,
  type PlanImageSide,
} from "./offer-photo-plan";
import { loadChecklistSlots } from "./offer-photo-checklists";
import { fingerprintOfferPhotoInputs } from "./offer-photo-fingerprint";
import { applyPhotoCovers } from "./photos/covers";
import { markPhotosNothingToCover } from "./photo-covers";
import { coverSymbolAreaIds } from "./area-inheritance";
import {
  coverAskedItemIds,
  coverFingerprintRows,
  coverWalkPhotos,
  normalizePhotoCoverStyle,
  normalizePlatformCoverColor,
  offerNeedsCovers,
  storedPhotoCover,
  type CoverWalkCandidate,
  type PhotoCover,
  type PhotoCoverStyle,
} from "./photo-cover-rules";
import { renderTitleTemplate } from "./offer-title-template";
import { makeTitleCopyMapper, TITLE_COPY_SELECT, type TitleCopyRow } from "./title-copy";
import type { PlanCopy, PlanSet } from "./offer-photo-plan";
import { logWarning } from "./platform/server-log";

/**
 * Persisted generated offer images (#311) — the server side that turns the pure plan (#309) and the
 * collage renderer (#310) into stored `Photo` rows.
 *
 * Why it is stored at all
 * -----------------------
 * The collector uploads these images to a marketplace, so what matters is a **file that can be
 * downloaded again unchanged**: the same bytes the buyer already sees in a live listing, and the same
 * labels a buyer may be quoting back (#312). Rendering on download would silently produce a different
 * file after any change. So generation is explicit, its output is persisted, and staleness is only ever
 * *reported* (`outOfDate`), never repaired behind the collector's back.
 *
 * Why it is a background job
 * --------------------------
 * A single collage decodes every scan in the group and then re-encodes the canvas repeatedly to hit the
 * platform's byte limit (#310). A 40-copy offer is therefore seconds of CPU, not milliseconds — far too
 * much for a request. Pressing Generate only writes `status = 'queued'`; the worker started from
 * `instrumentation.ts` `register()` drains the queue (see `offer-photo-worker.ts`).
 *
 * Replacement, not patching
 * -------------------------
 * A run renders the **whole** plan, then swaps: the new rows are inserted and the previous generated
 * photos (rows and bytes) are dropped in one transaction. Rendering first means a failed run leaves the
 * previously generated images intact — a half-replaced plan would be worse than a stale one. Every new
 * image is a new `Photo` id, so nothing is ever mutated in place and the immutable-bytes-per-key
 * assumption the serving route's cache headers rely on holds.
 *
 * Sold sets (#315)
 * ----------------
 * A set that has gone — sold through this offer's own sale line, sold from under it by another
 * offer, or held by an offer in active bidding (ADR-0013 §4) — is dropped from the plan's inputs
 * here, before the engine ever sees it. The unit is the **whole set**: an `OfferSet` sells together
 * and indivisibly, so a series missing one stamp is not sellable and its collage must not advertise
 * it. Because the composition is also what the fingerprint hashes, a sale marks the stored images
 * out of date by itself — no new flag, and still no implicit regeneration.
 *
 * A manual attachment (#313) is not derived from a rule, so nothing here rebuilds one — but one that
 * *names a copy from a set that has gone* goes with the set (#461). Showing it would defeat the
 * exclusion: the collage stops advertising the stamp and the attachment beside it carries on doing
 * exactly that. A hand-built collage (#331) loses only the tiles whose copies went, and drops
 * entirely when that leaves it empty. The rows are kept — only the plan drops them — so a set held
 * back by bidding brings its attachments back when it frees up.
 */

/**
 * Which manual mode an attachment is (#313, #331). `manual_collage` rather than `collage`, because
 * in the plan's vocabulary plain `collage` already means a group the rules derived from the offer's
 * composition — and the whole point of a hand-composed one is that it is not that.
 */
export type AttachmentSource = "copy_photo" | "upload" | "manual_collage";

/**
 * Lifecycle of one offer's generation. `none` is the synthetic state of an offer never generated;
 * `purged` is the one it reaches from `ready` without a run — the sweep (#512) deleted the images of
 * a listing that has been closed longer than the grace period. It is deliberately not `none`: the
 * collector generated these images and uploaded them somewhere, and a card that read "never
 * generated" would be telling them something untrue about their own listing.
 */
export type OfferPhotoGenerationStatus =
  | "none"
  | "queued"
  | "running"
  | "ready"
  | "failed"
  | "purged";

const ACTIVE_STATUSES = ["queued", "running"] as const;

/** Stands in for a set or copy the plan was rendered from that the offer no longer holds. The image
 * is a snapshot; the mismatch is what `outOfDate` reports, not something to hide. */
const REMOVED_LABEL = "removed";

/** `2663-wegry-01.jpg`, `2663-wegry-02.jpg`… — the offer's own stem (its number and title slug), then
 * the upload position, 1-based and zero-padded so a file manager sorts them right.
 *
 * The slug is there because these files leave the app (#326): downloaded one at a time or unpacked
 * from the ZIP, they land in a folder beside another offer's `01.jpg`, and a bare number says
 * nothing about which listing it belongs to. It is the same slug the archive itself is named with,
 * so a ZIP and its contents read as one set.
 *
 * `prefix` names the images that are *not* part of the upload run (#313), which get their own dense
 * sequence so no number of theirs can be mistaken for a slot in the listing. */
function planFileName(offerSlug: string, index: number, mime: string, prefix = ""): string {
  return `${offerSlug}-${prefix}${String(index + 1).padStart(2, "0")}.${extForMime(mime)}`;
}

/** Raised by {@link enqueueOfferPhotoGeneration} when there is nothing sensible to render. */
export class OfferPhotoGenerationError extends Error {}

/** One stored image of the plan, as the panel reads it. */
export interface OfferPhotoImage {
  photoId: string;
  sortOrder: number;
  /** The plan identity this image was rendered for (#313), or null on a row too old to match. It is
   * what the panel drags and marks — the stored list and the plan speak the same tokens. */
  token: string | null;
  /** `collage` for a group of set copies; `copy_photo` / `upload` / `manual_collage` for a manual
   * attachment (#313, #331). */
  source: string;
  /** `front` / `back`, or `paired` for the one image whose cells hold both (#694); null for an
   * attachment. */
  side: PlanImageSide | null;
  /** Links the front/back pair rendered from the same copies. */
  pairKey: string | null;
  setIds: string[];
  itemIds: string[];
  /** False when the collector marked this image do-not-publish (#313) — stored and downloadable,
   * but not part of the upload set. */
  publish: boolean;
  /** True when this image falls past the platform's photo limit in plan order (#313) — stored all
   * the same, so the collector can see what did not fit and reorder to change that. */
  overLimit: boolean;
  /**
   * The name this image takes when downloaded, on its own or inside the plan's ZIP (#314):
   * `<offer>-01.jpg`, `<offer>-02.jpg`… The offer's own slug (#326) so a file still says which
   * listing it belongs to once it is sitting in a folder next to another offer's, then the number
   * in **upload** order, because the whole point is a folder that sorts into upload order in any
   * file manager. Our numbering is not the platform's — position there is whatever was uploaded —
   * and that is fine: labels identify copies independently (#312).
   *
   * Images outside the upload set take a name that is deliberately not part of that run
   * (`<offer>-unpublished-01.jpg`, `<offer>-over-limit-01.jpg`), so a number never implies a slot
   * the image does not have and the ZIP's `01…n` stays dense.
   */
  fileName: string;
  /** The copies the image shows, in tile order. Ids no longer in the offer resolve to a placeholder
   * rather than vanishing: the image really does show something that has since been removed. */
  copyLabels: string[];
  setLabels: string[];
  mime: string;
  width: number;
  height: number;
  sizeBytes: number;
}

/** Why a set is no longer part of the plan (#315). `sold` covers both a sale through this offer's
 * own line and a copy sold from under it elsewhere; `bidding` is the same collision without a sale
 * line yet (#215). */
export type OfferPhotoExcludedReason = "sold" | "bidding";

/** A set the plan leaves out because it is no longer available (#315) — named so the collector can
 * see *why* the offer plans fewer images than it holds sets. */
export interface OfferPhotoExcludedSet {
  setId: string;
  label: string;
  reason: OfferPhotoExcludedReason;
}

/**
 * What the current plan could not draw, named so it can be fixed (#314). For `front` / `back` the
 * whole side was lost to the missing scans; for `paired` (#694) the named copies have no scan at all
 * and so appear in no cell, and the image itself is lost only when every copy is named.
 */
export interface OfferPhotoSkippedSide {
  side: PlanImageSide;
  setLabels: string[];
  /** How many copies are in the group. */
  copyCount: number;
  /** The copies with no scan for this side — what to go and scan. */
  missingCopyLabels: string[];
}

/**
 * One image the current plan would produce, in plan order — including the manual attachments (#313)
 * sitting between the generated groups. This is the sequence the card draws, and the only surface on
 * which an attachment's position can be seen and changed: the generated groups it sits between do
 * not exist as files until a run finishes, so a list of stored images could never show where an
 * attachment goes.
 */
export interface OfferPhotoPlannedImage {
  /** Stable within one plan — a React key, not a persistent id. */
  key: string;
  /** This image's **stable** identity for the manual plan order (#313): what the card sends back to
   * record a reorder. `c:<side>:<sortedItemIds>` for a collage side, `a:<attachmentId>` for an
   * attachment. */
  token: string;
  /** `collage` for a planned group; `copy_photo` / `upload` / `manual_collage` for a manual
   * attachment (#313, #331). */
  source: "collage" | AttachmentSource;
  side: PlanImageSide | null;
  /** Set for an attachment: what to drag, rename or remove. Null for a generated group. */
  attachmentId: string | null;
  /** The collector's caption for an attachment; null for a generated group. */
  title: string | null;
  /**
   * An image to preview the entry with. Once a run has produced this very image — matched by token —
   * it is that image: previewing a generated collage with its first stamp's scan was a small lie
   * about what the plan holds. Falls back to the attachment's own source photo, or to the collage's
   * first tile while nothing has been rendered for it yet.
   */
  previewPhotoId: string | null;
  /** The stored image rendered for this entry (#313), or null when there is none yet. Also what says
   * the entry is already generated, as opposed to merely planned. */
  generatedPhotoId: string | null;
  /** How many tiles the image is composited from. 1 for a single-photo attachment; the collector's
   * own count for a hand-built collage (#331), which is what identifies it in the plan. */
  tileCount: number;
  /** False when the collector marked this entry do-not-publish (#313): rendered, but not uploaded. */
  publish: boolean;
  /** True when this entry falls past the platform's photo limit in plan order (#313). */
  overLimit: boolean;
  setLabels: string[];
  copyLabels: string[];
}

/** What pressing Generate right now would produce — the plan, not the stored images. */
export interface OfferPhotoPlanPreview {
  /** False while the offer carries no collage numbers (#308): nothing can be laid out. */
  configured: boolean;
  imageCount: number;
  /** The planned sequence in upload order (#313), attachments included. */
  images: OfferPhotoPlannedImage[];
  /** How many planned images fall past the platform's photo limit (#313). They are still rendered
   * and stored — only kept out of the numbered upload run and the ZIP. */
  overLimitCount: number;
  /** How many images the plan holds that would actually be uploaded. */
  uploadCount: number;
  /** Sides no group can produce for want of a complete set of scans. A set of eight losing its back
   * collage over one missing reverse is easy to overlook, so the panel says so out loud (#314). */
  skipped: OfferPhotoSkippedSide[];
  /** Sets the plan leaves out because they have sold or are committed elsewhere (#315). */
  excludedSets: OfferPhotoExcludedSet[];
  /** Pictures composited with others that have no scale (#2061) — each keeps its image from being
   *  drawn at one scale, so the card names them and gives them one (#2067). */
  unscaledPhotoIds: string[];
}

export interface OfferPhotoPlanState {
  status: OfferPhotoGenerationStatus;
  /** The stored images were produced from inputs that have since changed. A signal only. */
  outOfDate: boolean;
  plannedCount: number;
  renderedCount: number;
  /** Why the last run failed, shown verbatim; null unless `status` is `failed`. */
  error: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  images: OfferPhotoImage[];
  plan: OfferPhotoPlanPreview;
  /** Covering symbols (#1665): whether this offer's images apply covers, and how many of the photos
   *  they are made from are still to be checked. */
  covers: OfferPhotoCoverState;
}

export interface OfferPhotoCoverState {
  needed: boolean;
  /** Copy photos the plan's images are made from whose copy is in an area that may carry forbidden
   *  symbols (#1891) — the photos asked about. */
  photoCount: number;
  /** Of those, the ones never checked — what keeps the offer from being marked Ready. */
  uncheckedCount: number;
  /** The plan's other copy photos, from areas that carry none (#1891): never asked about, but the
   *  walk can still show them, and a cover drawn on one is applied. */
  otherCount: number;
}

// ── Inputs ───────────────────────────────────────────────────────────────────

/** A source scan: the plan references it by id, the renderer needs its bytes. */
export interface SourcePhoto {
  id: string;
  storageBackend: string;
  storageKey: string;
  mime: string;
  /** The stored `full` derivative's size, and the size the upload was measured at before
   * `FULL_MAX_EDGE` clamped it. The renderer needs the pair to put scans back on a common scale;
   * `originalWidth`/`originalHeight` are null for photos uploaded before they were recorded. */
  width: number;
  height: number;
  originalWidth: number | null;
  originalHeight: number | null;
  /** When the photo was reduced, its copy having left (#2547) — which takes away the frame a photo
   *  with no recorded original otherwise has. See `photo-measure-frame.ts`. */
  reducedAt?: Date | null;
  /** The copy the photo belongs to; null for an image uploaded straight to the offer (#313). */
  itemId: string | null;
  /** `front` / `back`, or null for an extra (whose `title` names it). */
  role: string | null;
  title: string | null;
  /** Whether the collector has gone over it for symbols (#1665), and what they covered. */
  coversCheckedAt: Date | null;
  covers: { shape: string; style: string; color: string | null; strength: number | null; x: number; y: number; width: number; height: number }[];
  /** What it was scanned with (#2061): a profile, or a resolution typed for it, or neither. Neither
   *  and not `noScale` is a picture never given a scale, which {@link withDefaultScales} hands the
   *  collection's default profile before anything reads it (#2066). */
  scanDpi: number | null;
  scanningProfile: SourceScanningProfile | null;
  /** Marked *No scale* (#2066) — the one picture that keeps its image from one scale. */
  noScale: boolean;
}

/** A scanning profile as the scale of a source photo reads it. */
export interface SourceScanningProfile {
  nominalDpi: number;
  calibratedDpiX: { toNumber(): number } | null;
  calibratedDpiY: { toNumber(): number } | null;
}

/** What {@link SourceScanningProfile} is read with — the collection's default profile included. */
export const SOURCE_SCANNING_PROFILE_SELECT = {
  nominalDpi: true,
  calibratedDpiX: true,
  calibratedDpiY: true,
} as const;

/** Every read that feeds `sourceById` selects exactly this — the renderer needs the same columns
 * whether a tile arrives from a copy's scan, an attachment's photo or a manual collage's tile. */
export const SOURCE_PHOTO_SELECT = {
  id: true,
  storageBackend: true,
  storageKey: true,
  mime: true,
  width: true,
  height: true,
  originalWidth: true,
  originalHeight: true,
  reducedAt: true,
  itemId: true,
  role: true,
  title: true,
  coversCheckedAt: true,
  covers: {
    orderBy: { sortOrder: "asc" },
    select: { shape: true, style: true, color: true, strength: true, x: true, y: true, width: true, height: true },
  },
  scanDpi: true,
  scanningProfile: { select: SOURCE_SCANNING_PROFILE_SELECT },
  noScale: true,
} as const;

/**
 * Every source photo **never given a scale** takes the collection's default profile (#2066) — read
 * here, when the images are drawn, so changing the default changes the scale of every photo taking
 * it, and the fingerprint's `oneScale` rows put the images it moves out of date. A photo marked *No
 * scale* is left without one; so is every photo in a collection with no default. Done once on the
 * source map, so the plan preview, the fingerprint and the renderer cannot read a scale differently.
 */
export function withDefaultScales(
  sourceById: Map<string, SourcePhoto>,
  defaultProfile: SourceScanningProfile | null
): void {
  if (!defaultProfile) return;
  for (const [id, source] of sourceById) {
    if (source.scanningProfile || source.scanDpi != null || source.noScale) continue;
    sourceById.set(id, { ...source, scanningProfile: defaultProfile });
  }
}

/**
 * The stored picture's resolution (#2061) — what its pixels measure, in dots per inch — or null for a
 * picture with no scale (`photo-scale.ts`). A collage whose every scan has one is drawn at one scale.
 */
export function sourcePhotoDpi(source: SourcePhoto): number | null {
  const profile = source.scanningProfile;
  return storedPhotoDpi(
    source,
    uploadDpi({
      profile: profile
        ? {
            nominalDpi: profile.nominalDpi,
            calibration:
              profile.calibratedDpiX && profile.calibratedDpiY
                ? { x: profile.calibratedDpiX.toNumber(), y: profile.calibratedDpiY.toNumber() }
                : null,
          }
        : null,
      scanDpi: source.scanDpi,
    }),
    FULL_MAX_EDGE
  );
}

/** Every scan an image is drawn from, in drawing order — a paired cell's two (#694) side by side. */
function imageScanIds(image: PlannedImage): string[] {
  return image.kind === "collage"
    ? image.tiles.flatMap((tile) => (tile.pairedPhotoId ? [tile.photoId, tile.pairedPhotoId] : [tile.photoId]))
    : image.tiles.map((tile) => tile.photoId);
}

/** One scan as the true-size correction reads it — stored size, upload size and resolution. */
function trueSizeOf(source: SourcePhoto | undefined): CollageTileTrueSize {
  return {
    stored: { width: source?.width ?? 0, height: source?.height ?? 0 },
    original:
      source?.originalWidth != null && source.originalHeight != null
        ? { width: source.originalWidth, height: source.originalHeight }
        : null,
    dpi: source ? sourcePhotoDpi(source) : null,
  };
}

/**
 * The pictures the plan's images composite with others **without a scale** (#2061), each once and in
 * drawing order — the ones that keep their image from being drawn at one scale, which the offer's
 * Photos card lists to give them one (#2067). A picture alone on its image is not one: it has nothing
 * to be out of scale with. Since #2066 a picture never given a scale has the default's, so these are
 * the pictures marked *No scale* — and any whose size before storing was never recorded.
 */
export function unscaledPhotoIds(
  images: readonly PlannedImage[],
  sourceById: ReadonlyMap<string, SourcePhoto>
): string[] {
  const unscaled = new Set<string>();
  for (const image of images) {
    const ids = imageScanIds(image);
    if (ids.length < 2) continue;
    for (const id of ids) {
      const source = sourceById.get(id);
      if (source && sourcePhotoDpi(source) == null) unscaled.add(id);
    }
  }
  return [...unscaled];
}

/**
 * The images a scale changes (#2061), for the fingerprint: each one drawn at one scale whose factors
 * differ from the `FULL_MAX_EDGE` correction it was drawn with before — with those factors. An image
 * of pictures from one profile comes out exactly as it did, so the upgrade alone puts nothing out of
 * date; giving a picture another scale does.
 */
function oneScaleFingerprintRows(
  images: readonly PlannedImage[],
  sourceById: ReadonlyMap<string, SourcePhoto>
): (readonly [string, readonly number[]])[] {
  const rows: (readonly [string, readonly number[]])[] = [];
  for (const image of images) {
    const tiles = imageScanIds(image).map((id) => trueSizeOf(sourceById.get(id)));
    const factors = oneScaleFactors(tiles);
    if (!factors) continue;
    const before = shrinkScales(tiles);
    if (factors.every((f, i) => Math.abs(f - before[i]) < 1e-6)) continue;
    rows.push([image.token, factors.map((f) => Math.round(f * 1e4) / 1e4)]);
  }
  return rows;
}

/** A photo's stored covers as the renderer reads them; a row naming a shape or style this code does
 *  not know is skipped rather than guessed at (the table's CHECK makes that unreachable). */
function coversOf(source: SourcePhoto): PhotoCover[] {
  return source.covers.flatMap((c) => storedPhotoCover(c) ?? []);
}

/** Display labels for the ids a plan is written in terms of — the panel's only job for them. */
interface PlanLabels {
  copies: Map<string, string>;
  sets: Map<string, string>;
}

/**
 * The two annotations drawn on each tile's label strip (#312), keyed by copy id — the offer's own
 * left / right label templates resolved against that copy by the title-template engine, in the
 * platform's listing language. Empty when the offer carries neither template, and a side is left
 * empty for a copy whose tokens all came out empty: an unlabelled tile is the intended result, not
 * a special case.
 *
 * Resolved per copy rather than per group, because a token resolved across the copies of a collage
 * would render the same joined value under every stamp — the opposite of identifying one of them.
 */
export async function readTileLabels(
  ownerId: string,
  collectionId: string,
  itemIds: readonly string[],
  templates: { left: string | null; right: string | null },
  language: string | null
): Promise<Map<string, TileLabelTexts>> {
  return (await readTileLabelsMany(ownerId, collectionId, [{ itemIds, templates, language }]))[0];
}

/** {@link readTileLabels} for several offers of one collection at once (#2222), in the order asked:
 *  their copies read in one go, and the copy mapper made once per listing language. */
async function readTileLabelsMany(
  ownerId: string,
  collectionId: string,
  asks: readonly {
    itemIds: readonly string[];
    templates: { left: string | null; right: string | null };
    language: string | null;
  }[]
): Promise<Map<string, TileLabelTexts>[]> {
  const wanted = asks.map(({ itemIds, templates }) => {
    const left = templates.left?.trim() || null;
    const right = templates.right?.trim() || null;
    return (left || right) && itemIds.length > 0 ? { left, right } : null;
  });
  const itemIds = [...new Set(asks.flatMap((ask, i) => (wanted[i] ? ask.itemIds : [])))];
  if (itemIds.length === 0) return asks.map(() => new Map());

  const languages = [...new Set(asks.flatMap((ask, i) => (wanted[i] ? [ask.language] : [])))];
  const [rows, mappers] = await Promise.all([
    collectionDb(collectionId).item.findMany({
      where: { id: { in: itemIds }, collectionId },
      select: TITLE_COPY_SELECT,
    }),
    Promise.all(languages.map((language) => makeTitleCopyMapper(ownerId, collectionId, language))),
  ]);
  const rowById = new Map((rows as TitleCopyRow[]).map((row) => [row.id, row]));
  return asks.map((ask, i) => {
    const labels = new Map<string, TileLabelTexts>();
    const templates = wanted[i];
    if (!templates) return labels;
    const mapCopy = mappers[languages.indexOf(ask.language)];
    for (const itemId of ask.itemIds) {
      const row = rowById.get(itemId);
      if (!row) continue;
      const copy = [mapCopy(row)];
      const texts: TileLabelTexts = {
        left: templates.left ? renderTitleTemplate(templates.left, copy).trim() : "",
        right: templates.right ? renderTitleTemplate(templates.right, copy).trim() : "",
      };
      if (texts.left || texts.right) labels.set(row.id, texts);
    }
    return labels;
  });
}

/**
 * What rendering a planned image reads — an offer's run (#311) and a one-off collage of ticked copies
 * (#2052) alike, so the two cannot draw a tile differently. The offer's inputs are a superset.
 */
export interface CollageRenderContext {
  /** Names the run in a log line: `offer <id>`, or what the one-off collage was made of. */
  logLabel: string;
  sourceById: Map<string, SourcePhoto>;
  /** The rendered tile annotations per copy id (#312) — what is actually drawn, not the template. */
  tileLabels: Map<string, TileLabelTexts>;
  /** The annotation a tile with no copy is drawn with (#313 mode b); null for an unlabelled tile. */
  uploadTileLabel: TileLabelTexts | null;
  collage: OfferCollageValues | null;
  /** The collage a checklist group (#1673) is laid out with; null for the ordinary one. */
  groupCollage: OfferCollageValues | null;
  limits: PlatformPhotoLimits;
  /** Whether the covers drawn on the copies' photos are applied (#1665). */
  needsCovers: boolean;
}

/** Everything one run reads, gathered once so the plan and the fingerprint cannot disagree. */
interface GenerationInputs extends CollageRenderContext {
  offerId: string;
  offerName: string | null;
  /** The offer's short per-collection number (#416) — the head of every file name (#1754). */
  offerNo: number;
  collectionId: string;
  ownerId: string;
  /** The sets the plan is built from: the offer's sets **minus** the ones that have gone (#315). */
  sets: PlanSet[];
  /** The sets left out, in set order — the panel's only way to explain the missing collages. */
  excludedSets: OfferPhotoExcludedSet[];
  labels: PlanLabels;
  photoSides: ReturnType<typeof normalizePhotoSides>;
  /** #521: photograph single-copy sets on their own while the platform's limit has room. */
  preferSingles: boolean;
  photoLabelLeftTemplate: string | null;
  photoLabelRightTemplate: string | null;
  /** The rendered tile annotations per copy id (#312) — what is actually drawn, not the template. */
  tileLabels: Map<string, TileLabelTexts>;
  /** The annotation an attachment with no copy is drawn with (#313 mode b): the same templates
   * resolved against nothing, so inventory tokens come out empty — the engine tidies the separators
   * they leave behind — while literal text still renders. Null when neither template says anything
   * without a copy, which is the common case and yields an unlabelled tile. */
  uploadTileLabel: TileLabelTexts | null;
  collage: OfferCollageValues | null;
  /** #1673: whether a set's copies are grouped by checklist, and the collage the groups are laid out
   *  with — null for the ordinary one. The copies' slots ride on `sets`. */
  groupByChecklist: boolean;
  groupCollage: OfferCollageValues | null;
  limits: PlatformPhotoLimits;
  sourceById: Map<string, SourcePhoto>;
  /** The offer's manual plan order (#313): image tokens in the collector's chosen order. Empty means
   * the derived order. */
  photoPlanOrder: string[];
  /** Plan tokens marked do-not-publish (#313): rendered, but out of the upload set. */
  photoPlanUnpublished: string[];
  /** The offer's manual attachments (#313), already resolved to the photo each one shows. */
  attachments: PlanAttachment[];
  /** Each attachment's caption, by attachment id — for the panel only. */
  attachmentTitles: Map<string, string | null>;
  /** Which mode each attachment is, by attachment id (#313, #331). */
  attachmentSources: Map<string, AttachmentSource>;
  /** Whether this offer's images apply the covers on its copies' photos (#1665): the offer's own
   *  override, else its platform's flag, read live. */
  needsCovers: boolean;
  /** The style a newly drawn cover starts as — the platform's, for the walk only. */
  coverStyle: PhotoCoverStyle;
  /** The colour the first bar starts in (#1702) — the platform's, for the walk only. */
  coverColor: string;
  /** The copies whose photos are asked about (#1891): those with a stamp in an area that may carry
   *  forbidden symbols. Read whether or not the offer needs covers, since the walk can be opened on
   *  any offer's photos. */
  coverAskedItemIds: Set<string>;
}

const SIDE_ROLES = ["front", "back"];

/**
 * The sets each offer can no longer sell (#315), by offer and set id, in one batched lookup for all of
 * them (#2222) — the same derivation the offers list and the detail screen use for "needs action"
 * (ADR-0013 §4), applied to the photo plan:
 *
 * - the set sold through **this** offer (it has its own sale line) — a multi-set offer stays active
 *   while its remaining sets are still for sale, and the sold one must leave the collages;
 * - one of its copies sold through **another** offer's set;
 * - one of its copies is held by another active offer **in active bidding** (#215) — committed
 *   before a sale line exists, and treated the same way.
 *
 * A copy is enough to condemn the whole set: sets sell indivisibly, so a series short one stamp is
 * not sellable and photographing it would advertise something that cannot be bought.
 *
 * Empty for a terminal offer (sold / withdrawn): its images document a listing that is over, and
 * recomputing them against an empty composition would only declare them out of date forever.
 */
async function excludedSetsForMany(
  collectionId: string,
  offers: readonly {
    id: string;
    state: string;
    sets: readonly {
      id: string;
      saleLines: readonly unknown[];
      items: readonly { itemId: string }[];
    }[];
  }[]
): Promise<Map<string, Map<string, OfferPhotoExcludedReason>>> {
  const byOffer = new Map<string, Map<string, OfferPhotoExcludedReason>>();
  const open = offers.filter((offer) => !isTerminalState(isOfferState(offer.state) ? offer.state : "active"));
  for (const offer of offers) byOffer.set(offer.id, new Map());

  const itemIds = [...new Set(open.flatMap((o) => o.sets.flatMap((s) => s.items.map((li) => li.itemId))))];
  if (itemIds.length === 0) return byOffer;

  const [soldRows, biddingRows] = await Promise.all([
    collectionDb(collectionId).saleLineItem.findMany({
      where: { itemId: { in: itemIds } },
      select: { itemId: true, saleLine: { select: { offerSetId: true } } },
    }),
    // Held by an offer in active bidding — another one than the offer asking, sorted out below.
    collectionDb(collectionId).offerSetItem.findMany({
      where: {
        itemId: { in: itemIds },
        offerSet: { offer: { inActiveBidding: true, state: "active" } },
      },
      select: { itemId: true, offerSet: { select: { offerId: true } } },
    }),
  ]);
  const soldViaSet = new Map(soldRows.map((r) => [r.itemId, r.saleLine.offerSetId]));

  for (const offer of open) {
    const excluded = byOffer.get(offer.id)!;
    const biddingElsewhere = new Set(
      biddingRows.filter((r) => r.offerSet.offerId !== offer.id).map((r) => r.itemId)
    );
    for (const set of offer.sets) {
      if (set.saleLines.length > 0 || set.items.some((li) => soldViaSet.has(li.itemId))) {
        excluded.set(set.id, "sold");
        continue;
      }
      if (set.items.some((li) => biddingElsewhere.has(li.itemId))) {
        excluded.set(set.id, "bidding");
      }
    }
  }
  return byOffer;
}

async function readInputs(collectionId: string, offerId: string): Promise<GenerationInputs | null> {
  return (await readInputsMany(collectionId, [offerId])).get(offerId) ?? null;
}

/**
 * Several offers' inputs, by offer id — a Facebook post's lots (#2222) — with every lookup they can
 * share asked once for all of them: the offers themselves, each collection's label vocabulary, the
 * sets that have gone, the tile labels and the copies asked about for covers. Only the checklist
 * slots stay per offer, for the few that group by them. An offer that does not exist is absent.
 */
async function readInputsMany(
  collectionId: string,
  offerIds: readonly string[]
): Promise<Map<string, GenerationInputs>> {
  const found = new Map<string, GenerationInputs>();
  if (offerIds.length === 0) return found;
  const offers = await collectionDb(collectionId).offer.findMany({
    where: { id: { in: [...new Set(offerIds)] }, collectionId },
    select: {
      id: true,
      name: true,
      offerNo: true,
      collectionId: true,
      // A terminal offer's photos are history: nothing is regenerated against what is still
      // available, because nothing is being sold any more (#315).
      state: true,
      photoSides: true,
      photoPreferSingles: true,
      photoLabelLeftTemplate: true,
      photoLabelRightTemplate: true,
      collageGridMode: true,
      collageGridShape: true,
      collageRows: true,
      collageColumns: true,
      collageGapPercent: true,
      collageBackground: true,
      collageLabelPercent: true,
      photoGroupByChecklist: true,
      groupCollageGridMode: true,
      groupCollageGridShape: true,
      groupCollageRows: true,
      groupCollageColumns: true,
      groupCollageGapPercent: true,
      groupCollageBackground: true,
      groupCollageLabelPercent: true,
      photoPlanOrder: true,
      photoPlanUnpublished: true,
      coverSymbols: true,
      collection: {
        select: {
          ownerId: true,
          // What a photo never given a scale is taken at (#2066).
          defaultScanningProfile: { select: SOURCE_SCANNING_PROFILE_SELECT },
        },
      },
      // Limits are read **live** from the platform (#308): they say what it accepts today. The
      // listing language comes along so a tile label reads the way the listing does (#293).
      platform: {
        select: {
          maxPhotos: true,
          maxPhotoEdge: true,
          maxPhotoFileSizeMib: true,
          titleLanguage: true,
          coverSymbols: true,
          coverStyle: true,
          coverColor: true,
        },
      },
      sets: {
        select: {
          id: true,
          title: true,
          sortOrder: true,
          // Its own sale, if any: the set sold through this very offer (#315).
          saleLines: { select: { id: true }, take: 1 },
          items: {
            select: {
              itemId: true,
              sortOrder: true,
              item: {
                select: {
                  // What a copy's checklist slots are read from (#1673).
                  stampId: true,
                  stamp: {
                    // Labels are for the panel only; they never reach the plan or the fingerprint.
                    select: STAMP_LABEL_SELECT.stamp.select,
                  },
                  photos: {
                    where: { role: { in: SIDE_ROLES } },
                    select: { ...SOURCE_PHOTO_SELECT, role: true },
                  },
                },
              },
            },
          },
        },
      },
      // Manual attachments (#313), with the image each one shows. A `copy_photo` points at a copy's
      // own scan (which may or may not also be a tile of a collage) and an `upload` at an image
      // owned by the offer itself; either way the renderer needs its bytes.
      photoAttachments: {
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: {
          id: true,
          sortOrder: true,
          source: true,
          itemId: true,
          collageColumns: true,
          title: true,
          photo: {
            select: SOURCE_PHOTO_SELECT,
          },
          // A manual collage (#331) shows its tiles instead of a single photo, in their own order.
          tiles: {
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: {
              itemId: true,
              photo: { select: SOURCE_PHOTO_SELECT },
            },
          },
        },
      },
    },
  });
  if (offers.length === 0) return found;

  const collectionIds = [...new Set(offers.map((o) => o.collectionId))];
  const [labellers, excludedByOffer] = await Promise.all([
    Promise.all(collectionIds.map(async (id) => [id, await makeOfferLabeller(id)] as const)).then(
      (entries) => new Map(entries)
    ),
    excludedSetsForMany(collectionId, offers),
  ]);

  // Each offer's inputs but for its tile labels and the copies asked about, which are read below for
  // every offer of a collection at once.
  const drafts = await Promise.all(
    offers.map(async (offer) => {
      const sourceById = new Map<string, SourcePhoto>();
      // The offer's own label vocabulary (#379), so the photo card names a set exactly as the sets card
      // above it does. Labels are display-only here — no stored image goes out of date over one.
      const labeller = labellers.get(offer.collectionId)!;
      const labels: PlanLabels = { copies: new Map(), sets: new Map() };
      // The checklist slots (#1673) are read only for an offer that groups by them: they cost a chain
      // walk, and an offer that does not group must hash exactly as it did.
      const checklistSlots = offer.photoGroupByChecklist
        ? await loadChecklistSlots(
            offer.collectionId,
            offer.sets.flatMap((set) =>
              set.items.map((li) => ({ itemId: li.itemId, stampId: li.item.stampId }))
            )
          )
        : null;
      const allSets: PlanSet[] = offer.sets.map((set) => ({
        id: set.id,
        sortOrder: set.sortOrder,
        items: set.items.map((li): PlanCopy => {
          const bySide = new Map(li.item.photos.map((p) => [p.role, p]));
          labels.copies.set(li.itemId, labeller.copy(li.item.stamp));
          for (const photo of li.item.photos) {
            sourceById.set(photo.id, photo);
          }
          return {
            itemId: li.itemId,
            sortOrder: li.sortOrder,
            catalogSortKey: li.item.stamp.primaryCatalogSortKey,
            frontPhotoId: bySide.get("front")?.id ?? null,
            backPhotoId: bySide.get("back")?.id ?? null,
            ...(checklistSlots ? { checklists: checklistSlots.get(li.itemId) ?? [] } : {}),
          };
        }),
      }));

      // Labels cover **every** set, excluded ones included: a stored image rendered from a set that has
      // since sold still has to be able to name it (#315), exactly as it names a set since removed.
      for (const set of offer.sets) {
        labels.sets.set(set.id, labeller.set(set));
      }

      // Sets that have gone leave the plan's inputs here (#315) — the engine, the fingerprint and the
      // renderer all see the offer as what is still sellable, and nothing downstream needs to know.
      const excluded = excludedByOffer.get(offer.id)!;
      const sets = allSets.filter((set) => !excluded.has(set.id));
      const excludedSets: OfferPhotoExcludedSet[] = offer.sets
        .filter((set) => excluded.has(set.id))
        .map((set) => ({
          setId: set.id,
          label: labels.sets.get(set.id) ?? REMOVED_LABEL,
          reason: excluded.get(set.id)!,
        }));

      const hasCollage =
        offer.collageRows != null &&
        offer.collageColumns != null &&
        offer.collageGapPercent != null &&
        offer.collageBackground != null &&
        offer.collageLabelPercent != null;
      // The group template's numbers (#1673) are written as one group as well.
      const hasGroupCollage =
        offer.groupCollageRows != null &&
        offer.groupCollageColumns != null &&
        offer.groupCollageGapPercent != null &&
        offer.groupCollageBackground != null &&
        offer.groupCollageLabelPercent != null;

      // The copies the offer can still sell: the members of the sets that survived the exclusion above.
      // A manual attachment naming anything else is showing a stamp the buyer cannot get (#461).
      const sellableItemIds = new Set(sets.flatMap((set) => set.items.map((copy) => copy.itemId)));

      // Attachments (#313). Their photos join the source map so the renderer can read the bytes, and a
      // `copy_photo`'s copy joins the label subjects — a copy attached on its own need not be one the
      // collages already cover.
      const attachments: PlanAttachment[] = [];
      const attachmentTitles = new Map<string, string | null>();
      const attachmentSources = new Map<string, AttachmentSource>();
      for (const row of offer.photoAttachments) {
        // One shape for all three modes: a manual collage (#331) is its tiles at its own width, and the
        // single-image modes are one tile in one column — which is what the renderer has always made of
        // them (#310, #312).
        const source: AttachmentSource =
          row.source === "upload"
            ? "upload"
            : row.source === "manual_collage"
              ? "manual_collage"
              : "copy_photo";
        const photos = (
          source === "manual_collage"
            ? row.tiles.map((tile) => ({ photo: tile.photo, itemId: tile.itemId }))
            : row.photo
              ? [{ photo: row.photo, itemId: row.itemId }]
              : []
        ).filter((t) => t.itemId == null || sellableItemIds.has(t.itemId));
        // A collage whose every tile lost its source scan — or whose every tile named a copy that has
        // gone (#461) — plans nothing rather than an empty image.
        if (photos.length === 0) continue;
        attachments.push({
          id: row.id,
          position: row.sortOrder,
          tiles: photos.map((t) => ({ photoId: t.photo.id, itemId: t.itemId })),
          columns: source === "manual_collage" ? row.collageColumns ?? 1 : 1,
        });
        attachmentTitles.set(row.id, row.title);
        attachmentSources.set(row.id, source);
        for (const { photo } of photos) {
          sourceById.set(photo.id, photo);
        }
      }
      withDefaultScales(sourceById, offer.collection.defaultScanningProfile);

      const labelSubjects = [
        ...sets.flatMap((set) => set.items.map((copy) => copy.itemId)),
        ...attachments.flatMap((a) => a.tiles.flatMap((tile) => (tile.itemId ? [tile.itemId] : []))),
      ];
      // An attachment naming a copy the offer no longer sells leaves the plan with the copy (#461),
      // exactly as the set it came from does (#315) — attaching one is guarded
      // (`attachOfferCopyPhoto`), and a copy leaving the offer afterwards is now guarded here. Only the
      // *plan* drops it: the row survives, so a set held back by bidding elsewhere brings its
      // attachments back with it when it frees up.

      const inputs: GenerationInputs = {
        offerId: offer.id,
        logLabel: `offer ${offer.id}`,
        offerName: offer.name,
        offerNo: offer.offerNo,
        collectionId: offer.collectionId,
        ownerId: offer.collection.ownerId,
        sets,
        excludedSets,
        labels,
        photoSides: normalizePhotoSides(offer.photoSides),
        preferSingles: offer.photoPreferSingles,
        photoLabelLeftTemplate: offer.photoLabelLeftTemplate,
        photoLabelRightTemplate: offer.photoLabelRightTemplate,
        tileLabels: new Map(),
        uploadTileLabel: renderCopylessTileLabel({
          left: offer.photoLabelLeftTemplate,
          right: offer.photoLabelRightTemplate,
        }),
        collage: hasCollage
          ? {
              // Null is `fixed` (#413) — an offer prepared before the mode existed renders exactly as
              // it did, which is also why the mode is not one of the columns `hasCollage` tests.
              collageGridMode: normalizeCollageGridMode(offer.collageGridMode),
              // Null is `landscape` (#1699), on the same reasoning.
              collageGridShape: normalizeCollageGridShape(offer.collageGridShape),
              collageRows: offer.collageRows!,
              collageColumns: offer.collageColumns!,
              collageGapPercent: offer.collageGapPercent!,
              collageBackground: offer.collageBackground!,
              collageLabelPercent: offer.collageLabelPercent!,
            }
          : null,
        groupByChecklist: offer.photoGroupByChecklist,
        groupCollage: hasGroupCollage
          ? {
              collageGridMode: normalizeCollageGridMode(offer.groupCollageGridMode),
              collageGridShape: normalizeCollageGridShape(offer.groupCollageGridShape),
              collageRows: offer.groupCollageRows!,
              collageColumns: offer.groupCollageColumns!,
              collageGapPercent: offer.groupCollageGapPercent!,
              collageBackground: offer.groupCollageBackground!,
              collageLabelPercent: offer.groupCollageLabelPercent!,
            }
          : null,
        limits: {
          maxPhotos: offer.platform.maxPhotos,
          maxPhotoEdge: offer.platform.maxPhotoEdge,
          maxPhotoFileSizeMib: offer.platform.maxPhotoFileSizeMib,
        },
        sourceById,
        photoPlanOrder: offer.photoPlanOrder,
        photoPlanUnpublished: offer.photoPlanUnpublished,
        attachments,
        attachmentTitles,
        attachmentSources,
        needsCovers: offerNeedsCovers(offer.coverSymbols, offer.platform.coverSymbols),
        coverStyle: normalizePhotoCoverStyle(offer.platform.coverStyle),
        coverColor: normalizePlatformCoverColor(offer.platform.coverColor),
        coverAskedItemIds: new Set(),
      };
      return { offer, inputs, labelSubjects: [...new Set(labelSubjects)] };
    })
  );

  for (const collectionId of collectionIds) {
    const mine = drafts.filter((d) => d.offer.collectionId === collectionId);
    const [tileLabels, asked] = await Promise.all([
      readTileLabelsMany(
        mine[0].offer.collection.ownerId,
        collectionId,
        mine.map(({ offer, labelSubjects }) => ({
          itemIds: labelSubjects,
          templates: { left: offer.photoLabelLeftTemplate, right: offer.photoLabelRightTemplate },
          language: offer.platform.titleLanguage,
        }))
      ),
      readCoverAskedItemIds(collectionId, [...new Set(mine.flatMap((d) => d.labelSubjects))]),
    ]);
    mine.forEach(({ inputs, labelSubjects }, i) => {
      inputs.tileLabels = tileLabels[i];
      inputs.coverAskedItemIds = new Set(labelSubjects.filter((id) => asked.has(id)));
      found.set(inputs.offerId, inputs);
    });
  }
  return found;
}

/**
 * The copies among `itemIds` whose photos are asked about for covers (#1891): those with any stamp
 * (#744) filed under an area that may carry forbidden symbols, the flag resolved down the area tree.
 * Two reads — the collection's area tree, light, and the copies' stamps' area links.
 */
export async function readCoverAskedItemIds(
  collectionId: string,
  itemIds: readonly string[]
): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const [areas, items] = await Promise.all([
    collectionDb(collectionId).collectionArea.findMany({
      where: { collectionId },
      select: { id: true, parentId: true, coverSymbols: true },
    }),
    collectionDb(collectionId).item.findMany({
      where: { id: { in: [...itemIds] }, collectionId },
      select: {
        id: true,
        stamps: {
          select: { stamp: { select: { stampAreaLinks: { select: { collectionAreaId: true } } } } },
        },
      },
    }),
  ]);
  const flagged = coverSymbolAreaIds(areas);
  if (flagged.size === 0) return new Set();
  return coverAskedItemIds(
    items.map((item) => ({
      itemId: item.id,
      areaIds: item.stamps.flatMap((s) => s.stamp.stampAreaLinks.map((l) => l.collectionAreaId)),
    })),
    flagged
  );
}

/**
 * The copy photos this plan's images are rendered from, each once and in plan order, with whether it
 * has been checked for symbols (#1665). Empty when the offer needs no covers: then nothing is asked
 * and nothing is applied.
 */
function coverCandidatesFor(
  inputs: GenerationInputs,
  plan: ReturnType<typeof planFor>
): CoverWalkCandidate[] {
  if (!inputs.needsCovers) return [];
  const checked = new Set<string>();
  const copyPhotos = new Set<string>();
  for (const [id, source] of inputs.sourceById) {
    if (source.itemId) copyPhotos.add(id);
    if (source.coversCheckedAt) checked.add(id);
  }
  return coverWalkPhotos(plan.images, checked, copyPhotos, inputs.coverAskedItemIds);
}

/**
 * The tile annotation for an attachment with no copy (#313 mode b): the offer's label templates
 * resolved against **no copies at all**. Every inventory token comes out empty and the engine tidies
 * the separators they leave, so what survives is whatever literal text the template carries — a
 * "Detail" or a shop name renders, a `{ref}` does not. Null when that leaves both sides blank, which
 * is the ordinary result and means an unlabelled tile.
 */
function renderCopylessTileLabel(templates: {
  left: string | null;
  right: string | null;
}): TileLabelTexts | null {
  const left = templates.left?.trim() ? renderTitleTemplate(templates.left, []).trim() : "";
  const right = templates.right?.trim() ? renderTitleTemplate(templates.right, []).trim() : "";
  return left || right ? { left, right } : null;
}

/** The plan these inputs produce, manual attachments (#313) included — the engine places them at
 * their positions and protects them from truncation. */
function planFor(inputs: GenerationInputs) {
  return planOfferPhotos({
    sets: inputs.sets,
    photoSides: inputs.photoSides,
    collage: inputs.collage,
    maxPhotos: inputs.limits.maxPhotos,
    preferSingles: inputs.preferSingles,
    attachments: inputs.attachments,
    order: inputs.photoPlanOrder,
    unpublished: inputs.photoPlanUnpublished,
    checklistGroups:
      inputs.groupByChecklist && inputs.collage
        ? { collage: inputs.groupCollage ?? inputs.collage }
        : null,
  });
}

/** The collage an image is laid out with: the group template's for a checklist group (#1673), with
 *  the ordinary numbers standing in when the offer has none, and the ordinary ones otherwise. */
function collageFor(image: PlannedImage, inputs: CollageRenderContext): OfferCollageValues {
  return image.kind === "collage" && image.checklistId
    ? inputs.groupCollage ?? inputs.collage!
    : inputs.collage!;
}

function fingerprintFor(inputs: GenerationInputs, plan: ReturnType<typeof planFor>): string {
  return fingerprintOfferPhotoInputs({
    sets: inputs.sets,
    photoSides: inputs.photoSides,
    photoLabelLeftTemplate: inputs.photoLabelLeftTemplate,
    photoLabelRightTemplate: inputs.photoLabelRightTemplate,
    tileLabels: [...inputs.tileLabels].map(
      ([itemId, texts]) => [itemId, texts.left ?? "", texts.right ?? ""] as const
    ),
    collage: inputs.collage,
    preferSingles: inputs.preferSingles,
    limits: inputs.limits,
    // A single-image attachment hashes as its one photo, exactly as it always did; a hand-composed
    // collage (#331) hashes its tiles and its width instead, because those are what it draws.
    attachments: inputs.attachments.map((attachment) =>
      inputs.attachmentSources.get(attachment.id) === "manual_collage"
        ? {
            id: attachment.id,
            position: attachment.position,
            photoId: null,
            itemId: null,
            collage: {
              columns: attachment.columns,
              tiles: attachment.tiles.map((tile) => [tile.photoId, tile.itemId] as const),
            },
          }
        : {
            id: attachment.id,
            position: attachment.position,
            photoId: attachment.tiles[0].photoId,
            itemId: attachment.tiles[0].itemId,
          }
    ),
    uploadTileLabel: inputs.uploadTileLabel
      ? [inputs.uploadTileLabel.left ?? "", inputs.uploadTileLabel.right ?? ""]
      : undefined,
    // The set of images the plan renders, hashed only when a manual order or a do-not-publish mark
    // is in play — those are the only things that can change it without changing the composition or
    // the limits, which are hashed already. The *order* is deliberately absent: a reorder is applied
    // to the stored images themselves, so it can never leave them stale.
    renderedTokens:
      inputs.photoPlanOrder.length > 0 || inputs.photoPlanUnpublished.length > 0
        ? plan.images.map((image) => image.token)
        : undefined,
    checklistGroups: inputs.groupByChecklist
      ? {
          collage: inputs.groupCollage,
          slots: inputs.sets.flatMap((set) =>
            set.items.map(
              (copy) =>
                [
                  copy.itemId,
                  (copy.checklists ?? []).map((slot) => [slot.checklistId, slot.position] as const),
                ] as const
            )
          ),
        }
      : undefined,
    // The images a scale draws differently from before (#2061), with how.
    oneScale: oneScaleFingerprintRows(plan.images, inputs.sourceById),
    // The covers drawn on the photos the images are made from (#1665), when the offer applies them.
    covers: coverFingerprintRows(
      inputs.needsCovers,
      new Map(
        coverCandidatesFor(inputs, plan).map((c) => [c.photoId, coversOf(inputs.sourceById.get(c.photoId)!)])
      )
    ),
  });
}

// ── Read model ───────────────────────────────────────────────────────────────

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
    throw new OfferPhotoGenerationError("Offer not found or access denied.");
  }
}

/**
 * The offer's photo plan as the panel shows it: the job's state, the stored images in upload order,
 * whether they are out of date, and what a Generate right now would produce. Owner-checked.
 */
export async function getOfferPhotoPlanState(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferPhotoPlanState> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  const state = (await readOfferPhotoPlanStates(collectionId, [offerId])).get(offerId);
  if (!state) throw new OfferPhotoGenerationError("Offer not found.");
  return state;
}

/** Each offer's run and stored images, in upload order — what a plan state is read from besides the
 *  inputs. */
function readPlanRecords(collectionId: string, offerIds: readonly string[]) {
  return Promise.all([
    collectionDb(collectionId).offerPhotoGeneration.findMany({ where: { offerId: { in: [...offerIds] } } }),
    collectionDb(collectionId).offerPhotoEntry.findMany({
      where: { offerId: { in: [...offerIds] } },
      orderBy: { sortOrder: "asc" },
      select: {
        offerId: true,
        photoId: true,
        sortOrder: true,
        token: true,
        source: true,
        side: true,
        pairKey: true,
        setIds: true,
        itemIds: true,
        photo: { select: { mime: true, width: true, height: true, sizeBytes: true } },
      },
    }),
  ]);
}

type PlanRecords = Awaited<ReturnType<typeof readPlanRecords>>;

/**
 * {@link getOfferPhotoPlanState} for several offers at once, by offer id (#2222) — a Facebook post's
 * lots — in a few reads whatever their number. Not owner-checked: the callers have done that. An
 * offer that does not exist is absent.
 */
async function readOfferPhotoPlanStates(
  collectionId: string,
  offerIds: readonly string[]
): Promise<Map<string, OfferPhotoPlanState>> {
  const states = new Map<string, OfferPhotoPlanState>();
  if (offerIds.length === 0) return states;
  const [inputsById, [generations, entries]] = await Promise.all([
    readInputsMany(collectionId, offerIds),
    readPlanRecords(collectionId, offerIds),
  ]);
  const generationOf = new Map(generations.map((g) => [g.offerId, g]));
  const entriesOf = new Map<string, PlanRecords[1]>();
  for (const entry of entries) {
    const list = entriesOf.get(entry.offerId);
    if (list) list.push(entry);
    else entriesOf.set(entry.offerId, [entry]);
  }
  for (const [offerId, inputs] of inputsById) {
    states.set(offerId, planStateOf(inputs, generationOf.get(offerId) ?? null, entriesOf.get(offerId) ?? []));
  }
  return states;
}

/** The plan state these inputs, this run and these stored images make. */
function planStateOf(
  inputs: GenerationInputs,
  generation: PlanRecords[0][number] | null,
  entries: PlanRecords[1]
): OfferPhotoPlanState {
  const plan = planFor(inputs);
  const coverCandidates = coverCandidatesFor(inputs, plan);
  // The plan's marks, by token, so a stored image can say whether it is part of the upload set. A
  // stored image whose token the plan no longer holds (its set sold, its attachment removed) is
  // treated as published: it *was* uploaded, and the plan not planning it any more is what
  // `outOfDate` already reports.
  const planned = new Map(plan.images.map((image) => [image.token, image]));
  const marksFor = (token: string | null) => {
    const match = token ? planned.get(token) : undefined;
    return { publish: match?.publish ?? true, overLimit: match?.overLimit ?? false };
  };
  const counters = { upload: 0, unpublished: 0, overLimit: 0 };
  // Every image is named for the offer it belongs to (#326), so a file keeps saying which listing
  // it is for once it has left the app.
  const offerSlug = offerFileSlug(inputs.offerName, inputs.offerNo);
  const images: OfferPhotoImage[] = entries.map((e) => {
    const { publish, overLimit } = marksFor(e.token);
    // Numbered by position among the images that are actually uploaded, so the run is a dense 1..n
    // for a bulk upload. The other two get their own sequences under a name that cannot be mistaken
    // for an upload slot.
    const fileName = !publish
      ? planFileName(offerSlug, counters.unpublished++, e.photo.mime, "unpublished-")
      : overLimit
        ? planFileName(offerSlug, counters.overLimit++, e.photo.mime, "over-limit-")
        : planFileName(offerSlug, counters.upload++, e.photo.mime);
    return {
    photoId: e.photoId,
    sortOrder: e.sortOrder,
    token: e.token,
    source: e.source,
    side: e.side === "front" || e.side === "back" || e.side === "paired" ? e.side : null,
    pairKey: e.pairKey,
    setIds: e.setIds,
    itemIds: e.itemIds,
    publish,
    overLimit,
    fileName,
    copyLabels: e.itemIds.map((id) => inputs.labels.copies.get(id) ?? REMOVED_LABEL),
    setLabels: e.setIds.map((id) => inputs.labels.sets.get(id) ?? REMOVED_LABEL),
    mime: e.photo.mime,
    width: e.photo.width,
    height: e.photo.height,
    sizeBytes: e.photo.sizeBytes,
    };
  });
  // Which stored image was rendered for which plan entry, so the plan can preview a generated
  // collage with the image itself rather than with one of its stamps.
  const storedByToken = new Map(
    images.flatMap((image) => (image.token ? [[image.token, image.photoId] as const] : []))
  );

  return {
    status: (generation?.status as OfferPhotoGenerationStatus) ?? "none",
    // Only stored images can be stale, and only against a recorded fingerprint.
    outOfDate:
      images.length > 0 &&
      generation?.fingerprint != null &&
      generation.fingerprint !== fingerprintFor(inputs, plan),
    plannedCount: generation?.plannedCount ?? 0,
    renderedCount: generation?.renderedCount ?? 0,
    error: generation?.status === "failed" ? generation.error : null,
    startedAt: generation?.startedAt ?? null,
    finishedAt: generation?.finishedAt ?? null,
    images,
    covers: {
      needed: inputs.needsCovers,
      photoCount: coverCandidates.filter((c) => c.asked).length,
      uncheckedCount: coverCandidates.filter((c) => c.asked && !c.checked).length,
      otherCount: coverCandidates.filter((c) => !c.asked).length,
    },
    plan: {
      configured: plan.configured,
      imageCount: plan.images.length,
      images: plan.images.map((image, index): OfferPhotoPlannedImage => {
        const generatedPhotoId = storedByToken.get(image.token) ?? null;
        if (image.kind === "attachment") {
          return {
            key: image.attachmentId,
            token: image.token,
            source: inputs.attachmentSources.get(image.attachmentId) ?? "upload",
            side: null,
            attachmentId: image.attachmentId,
            title: inputs.attachmentTitles.get(image.attachmentId) ?? null,
            // The rendered image once there is one — an attachment is annotated too, so its source
            // photo is not what the listing shows either. Before that, its first tile stands in,
            // exactly as a derived collage's first stamp does.
            previewPhotoId: generatedPhotoId ?? image.tiles[0]?.photoId ?? null,
            generatedPhotoId,
            tileCount: image.tiles.length,
            publish: image.publish,
            overLimit: image.overLimit,
            setLabels: [],
            copyLabels: image.tiles.flatMap((tile) =>
              tile.itemId ? [inputs.labels.copies.get(tile.itemId) ?? REMOVED_LABEL] : []
            ),
          };
        }
        return {
          key: `${image.groupKey}-${image.side}-${index}`,
          token: image.token,
          source: "collage",
          side: image.side,
          attachmentId: null,
          title: null,
          // The generated collage itself when it exists; its first stamp only stands in while
          // nothing has been rendered for this entry yet.
          previewPhotoId: generatedPhotoId ?? image.tiles[0]?.photoId ?? null,
          generatedPhotoId,
          tileCount: image.tiles.length,
          publish: image.publish,
          overLimit: image.overLimit,
          setLabels: image.setIds.map((id) => inputs.labels.sets.get(id) ?? REMOVED_LABEL),
          copyLabels: image.tiles.map(
            (tile) => inputs.labels.copies.get(tile.itemId) ?? REMOVED_LABEL
          ),
        };
      }),
      overLimitCount: plan.overLimitCount,
      uploadCount: plan.uploaded.length,
      excludedSets: inputs.excludedSets,
      unscaledPhotoIds: unscaledPhotoIds(plan.images, inputs.sourceById),
      skipped: plan.skipped.map((s) => ({
        side: s.side,
        setLabels: s.setIds.map((id) => inputs.labels.sets.get(id) ?? REMOVED_LABEL),
        copyCount: s.itemIds.length,
        missingCopyLabels: s.missingItemIds.map(
          (id) => inputs.labels.copies.get(id) ?? REMOVED_LABEL
        ),
      })),
    },
  };
}

/**
 * Just enough of the plan state to judge whether this offer's photos let it be marked **Ready**
 * (#311 gate): the run's status, whether the stored images are stale, how many there are, and how
 * many one right now would produce. The rules over it are pure (`offer-photo-readiness.ts`).
 *
 * Not owner-checked, unlike {@link getOfferPhotoPlanState}: the one caller is the offers domain,
 * which has already established ownership of the offer it is about to move. Returns `null` for an
 * offer that does not exist.
 *
 * It re-derives the plan rather than reading a stored count because a *stale* plan is exactly what
 * it is looking for — the whole question is whether what would be rendered now still matches what
 * was rendered then. It stops short of the read model's image list and previews, which the gate has
 * no use for.
 */
export interface OfferPhotoReadiness {
  status: OfferPhotoGenerationStatus;
  outOfDate: boolean;
  storedCount: number;
  plannedCount: number;
  /** Photos the images are made from that still need checking for symbols (#1665); 0 when the offer
   *  needs no covers. */
  uncheckedCoverCount: number;
  /** The covers as the Photos card counts them — what a screen offering the walk asks (#2114). */
  covers: OfferPhotoCoverState;
}

export async function readOfferPhotoReadiness(
  collectionId: string,
  offerId: string
): Promise<OfferPhotoReadiness | null> {
  return (await readOfferPhotoReadinessMany(collectionId, [offerId])).get(offerId) ?? null;
}

/** {@link readOfferPhotoReadiness} for several offers at once, by offer id (#2222) — a page of Prepare
 *  rows, a Facebook post's lots — in a few reads whatever their number. An offer that does not exist
 *  is absent. */
export async function readOfferPhotoReadinessMany(
  collectionId: string,
  offerIds: readonly string[]
): Promise<Map<string, OfferPhotoReadiness>> {
  const readiness = new Map<string, OfferPhotoReadiness>();
  if (offerIds.length === 0) return readiness;
  const [inputsById, generations, stored] = await Promise.all([
    readInputsMany(collectionId, offerIds),
    collectionDb(collectionId).offerPhotoGeneration.findMany({
      where: { offerId: { in: [...offerIds] } },
      select: { offerId: true, status: true, fingerprint: true },
    }),
    collectionDb(collectionId).offerPhotoEntry.groupBy({
      by: ["offerId"],
      where: { offerId: { in: [...offerIds] } },
      _count: { _all: true },
    }),
  ]);
  const generationOf = new Map(generations.map((g) => [g.offerId, g]));
  const storedOf = new Map(stored.map((row) => [row.offerId, row._count._all]));
  for (const [offerId, inputs] of inputsById) {
    const generation = generationOf.get(offerId);
    const storedCount = storedOf.get(offerId) ?? 0;
    const plan = planFor(inputs);
    const coverCandidates = coverCandidatesFor(inputs, plan);
    const covers: OfferPhotoCoverState = {
      needed: inputs.needsCovers,
      photoCount: coverCandidates.filter((c) => c.asked).length,
      uncheckedCount: coverCandidates.filter((c) => c.asked && !c.checked).length,
      otherCount: coverCandidates.filter((c) => !c.asked).length,
    };
    readiness.set(offerId, {
      status: (generation?.status as OfferPhotoGenerationStatus) ?? "none",
      // Same rule as the panel's: only stored images can be stale, and only against a recorded
      // fingerprint.
      outOfDate:
        storedCount > 0 &&
        generation?.fingerprint != null &&
        generation.fingerprint !== fingerprintFor(inputs, plan),
      storedCount,
      plannedCount: plan.images.length,
      // Only the photos asked about (#1891): a copy from an area that carries no forbidden symbols
      // never holds the offer back.
      uncheckedCoverCount: covers.uncheckedCount,
      covers,
    });
  }
  return readiness;
}

// ── Covering symbols (#1665) ─────────────────────────────────────────────────

/** One photo the cover walk shows, with what is already drawn on it. */
export interface OfferCoverWalkPhoto {
  photoId: string;
  itemId: string;
  /** The copy, named as the photo plan names it. */
  copyLabel: string;
  /** `front` / `back`, or null for an extra attached on its own. */
  side: "front" | "back" | null;
  /** An extra's own caption. */
  title: string | null;
  width: number;
  height: number;
  checked: boolean;
  /** Whether the ready gate asks about it (#1891): its copy has a stamp in an area that may carry
   *  forbidden symbols. The walk shows the others only on demand. */
  asked: boolean;
  covers: PhotoCover[];
}

export interface OfferCoverWalk {
  /** Whether this offer applies covers at all — the walk is only offered when it does. */
  needed: boolean;
  /** What a newly drawn cover starts as: the platform's choice. */
  defaultStyle: PhotoCoverStyle;
  /** The colour the first bar starts in (#1702): the platform's. Later bars start in the last used. */
  defaultColor: string;
  /** Every copy photo the offer's images are made from, checked or not, asked about or not, in plan
   *  order. The walk itself shows the unchecked ones asked about; revisiting shows every one asked
   *  about; *Include photos from other areas* adds the rest (#1891). */
  photos: OfferCoverWalkPhoto[];
}

/**
 * The photos an offer's cover walk goes through (#1665): the copy photos its plan renders from,
 * once each and in plan order — so a side the offer does not photograph is never asked about, and an
 * extra attached on its own is. Owner-checked.
 */
export async function readOfferCoverWalk(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferCoverWalk> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  const inputs = await readInputs(collectionId, offerId);
  if (!inputs) throw new OfferPhotoGenerationError("Offer not found.");
  // The candidates are worked out as if covers applied, so an offer that does not need them can
  // still show what is drawn — the answer to "needed" is carried beside them.
  const candidates = coverCandidatesFor({ ...inputs, needsCovers: true }, planFor(inputs));
  return {
    needed: inputs.needsCovers,
    defaultStyle: inputs.coverStyle,
    defaultColor: inputs.coverColor,
    photos: candidates.map((candidate) => {
      const source = inputs.sourceById.get(candidate.photoId)!;
      return {
        photoId: candidate.photoId,
        itemId: candidate.itemId,
        copyLabel: inputs.labels.copies.get(candidate.itemId) ?? REMOVED_LABEL,
        side: source.role === "front" || source.role === "back" ? source.role : null,
        title: source.title,
        width: source.width,
        height: source.height,
        checked: candidate.checked,
        asked: candidate.asked,
        covers: coversOf(source),
      };
    }),
  };
}

/**
 * Mark an offer's unchecked photos *nothing to cover* in one action (#1701): every photo its walk
 * would still ask about, or — with `itemId` — only that copy's. Photos with covers, and photos
 * already checked, are left as they were. Without `itemId`, the photos of copies from areas that
 * carry no forbidden symbols are marked only with `includeOtherAreas` (#1891) — exactly the photos the
 * walk is showing. Owner-checked; returns the ids marked, which is what the walk needs to tick them
 * off.
 */
export async function markOfferPhotosNothingToCover(
  ownerId: string,
  collectionId: string,
  offerId: string,
  itemId: string | null = null,
  includeOtherAreas = false
): Promise<string[]> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  const inputs = await readInputs(collectionId, offerId);
  if (!inputs) throw new OfferPhotoGenerationError("Offer not found.");
  // The same candidates the walk lists, so the count the collector confirmed is the count marked.
  const unchecked = coverCandidatesFor({ ...inputs, needsCovers: true }, planFor(inputs)).filter(
    (c) =>
      !c.checked &&
      (itemId != null ? c.itemId === itemId : c.asked || includeOtherAreas)
  );
  return markPhotosNothingToCover(
    ownerId,
    inputs.collectionId,
    unchecked.map((c) => c.photoId)
  );
}

// ── Archive ──────────────────────────────────────────────────────────────────

/**
 * The offer's **upload set** as one ZIP, in plan order, named `<offer>-01.jpg`, `<offer>-02.jpg`…
 * — the file the collector drops into a marketplace's bulk upload (#314). Owner-checked.
 *
 * The names come straight from the read model, so a file unpacked here is called exactly what the
 * same file downloaded on its own is called, and both carry the offer's slug (#326): these files
 * end up in a folder with another listing's, where a bare `01.jpg` names nothing.
 *
 * Only the images that are actually going up are in it (#313): an image marked do-not-publish, or
 * one past the platform's photo limit, is stored and downloadable on its own but has no place in a
 * bulk upload. Their absence is what keeps the archive's `01…n` dense, which is the whole point of
 * the numbering.
 *
 * Buffered rather than streamed: the archive is bounded by the platform's own photo-count and
 * per-file limits (#308), which is a handful of megabytes, and a stream would have to hold the same
 * central directory anyway.
 *
 * @throws {OfferPhotoGenerationError} when the offer has no images to upload.
 */
export async function buildOfferPhotoArchive(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<{ fileName: string; bytes: Buffer }> {
  const one = await readOfferUploadSet(ownerId, collectionId, offerId);
  if ("reason" in one) throw new OfferPhotoGenerationError(one.reason);
  return { fileName: `${one.slug}-photos.zip`, bytes: zip(one.images.map(zipEntryOf)) };
}

/**
 * The upload sets of **several** offers as one ZIP, a folder per offer (#323) — what the bulk
 * listing workspace hands over for a whole posting session rather than one listing at a time.
 *
 * A folder rather than a filename prefix: the files are already named for their offer (#326), so a
 * prefix would only repeat the stem, while a folder is what a marketplace's per-listing upload
 * actually wants — open the offer's folder, select all, done. The stem leads with the offer's
 * number (#1754), so two offers sharing a title still get two folders; the id suffix below is the
 * guard should two stems ever coincide, because a collision would silently merge two listings'
 * uploads into one folder.
 *
 * Offers with nothing to upload are **skipped, not refused**: a batch is shown as a batch, and one
 * offer that was never generated should not deny the collector the other thirty. Which ones were
 * left out is returned so the caller can say so.
 *
 * @throws {OfferPhotoGenerationError} when no offer in the batch has anything to upload.
 */
export async function buildOffersPhotoArchive(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[]
): Promise<{
  fileName: string;
  bytes: Buffer;
  offerCount: number;
  imageCount: number;
  skipped: { offerId: string; reason: string }[];
}> {
  const sets = await Promise.all(offerIds.map((offerId) => readOfferUploadSet(ownerId, collectionId, offerId)));

  const skipped: { offerId: string; reason: string }[] = [];
  const entries: ZipEntry[] = [];
  const folders = new Map<string, number>();
  let offerCount = 0;

  sets.forEach((set, index) => {
    const offerId = offerIds[index];
    if ("reason" in set) {
      skipped.push({ offerId, reason: set.reason });
      return;
    }
    const taken = folders.get(set.slug);
    folders.set(set.slug, (taken ?? 0) + 1);
    // The first offer keeps the plain slug; a later namesake carries its id, so the folders stay
    // readable in the common case and unambiguous in the rare one.
    const folder = taken === undefined ? set.slug : `${set.slug}-${offerId.slice(-6)}`;
    offerCount += 1;
    for (const image of set.images) {
      const file = zipEntryOf(image);
      entries.push({ ...file, name: `${folder}/${file.name}` });
    }
  });

  if (entries.length === 0) {
    throw new OfferPhotoGenerationError(
      "None of these offers has images to upload — generate them first."
    );
  }

  return {
    fileName: `offers-photos-${offerCount}.zip`,
    bytes: zip(entries),
    offerCount,
    imageCount: entries.length,
    skipped,
  };
}

/**
 * A Facebook post's photos as one ZIP, **in lot order** (#1544; ADR-0061 §3): every lot's upload set,
 * each file prefixed with its lot (`lot-01-…`), flat — an album is uploaded as one selection, and the
 * prefix is what keeps the photos in the order the post numbers its lots. A lot with nothing to upload
 * is left out rather than refusing the post; the archive is refused only when no lot has anything.
 *
 * @throws {OfferPhotoGenerationError} when no lot of the post has images to upload.
 */
export async function buildFacebookPostPhotoArchive(
  ownerId: string,
  collectionId: string,
  postId: string
): Promise<{ fileName: string; bytes: Buffer }> {
  // The post is checked first, so somebody else's post reads as missing rather than failing on its
  // first lot's owner check.
  const post = await collectionDb(collectionId).facebookPost.findFirst({
    where: { id: postId, collectionId, collection: { ownerId } },
    select: { id: true, postNo: true, title: true },
  });
  if (!post) throw new OfferPhotoGenerationError("Post not found.");
  // A lot sold or withdrawn before the post went up (#2560) goes up with nothing, so it is not in the
  // archive; the others keep their numbers, gap and all.
  const lots = (
    await collectionDb(collectionId).offer.findMany({
      where: { facebookPostId: postId },
      orderBy: { facebookLotNo: "asc" },
      select: { id: true, facebookLotNo: true, state: true, facebookPostSnapshot: true },
    })
  ).filter((lot) => !isFacebookLotLeftOut(lot));
  const sets = await Promise.all(lots.map((lot) => readOfferUploadSet(ownerId, collectionId, lot.id)));
  const entries: ZipEntry[] = [];
  sets.forEach((set, index) => {
    if ("reason" in set) return;
    const lotNo = lots[index].facebookLotNo ?? index + 1;
    for (const image of set.images) {
      const file = zipEntryOf(image);
      entries.push({ ...file, name: facebookLotPhotoFileName(lotNo, file.name) });
    }
  });
  if (entries.length === 0) {
    throw new OfferPhotoGenerationError("None of this post's lots has images to upload — generate them first.");
  }
  return { fileName: facebookPostPhotoArchiveName(post.postNo, post.title), bytes: zip(entries) };
}

/** An upload-set image as the archive stores it. The name is the plan's own, so a file in a ZIP and
 *  a file sent to a marketplace are the same file under the same name. */
function zipEntryOf(image: OfferUploadImage): ZipEntry {
  return { name: image.fileName, contents: image.bytes };
}

/** One image of the upload run, with the bytes: what a ZIP entry is built from, and what an upload
 *  to a marketplace's image store sends (#487). */
export interface OfferUploadImage {
  photoId: string;
  /** The name it takes on upload — `<offer>-01.jpg`… in plan order (#314/#326). */
  fileName: string;
  mime: string;
  bytes: Buffer;
  /** What the image is of, read by a captioned Facebook post that joins an offer's images into one
   *  (#1841): `front` / `back` / `paired`, or null for an attachment, and the pair it belongs to. */
  side: PlanImageSide | null;
  pairKey: string | null;
  width: number;
  height: number;
}

/**
 * One offer's upload set as named files, or the reason it has none. Owner-checked (through the read
 * model), and the single source both archives are built from — so a file unpacked from the bulk ZIP
 * is byte-identical to, and named exactly as, the same file taken from the offer on its own.
 *
 * Since #487 it is what an **API upload** reads too, which is why the mime and the photo id travel
 * beside the bytes: an image a marketplace refuses has to be reported as the image it was, and a
 * ZIP entry's name alone cannot say which photo that is.
 *
 * Exported since #610, which needs the **slug** as well as the images: the Delcampe bundle is flat,
 * so two offers whose stems coincide have to be told apart, and the same rule that names a folder in
 * the bulk ZIP names them there.
 */
export async function readOfferUploadSet(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<{ slug: string; images: OfferUploadImage[] } | { reason: string }> {
  const plan = await readOfferUploadPlan(ownerId, collectionId, offerId);
  if ("reason" in plan) return plan;

  const photos = await collectionDb(collectionId).photo.findMany({
    where: { id: { in: plan.images.map((image) => image.photoId) } },
    select: { id: true, storageBackend: true, storageKey: true, mime: true },
  });
  const byId = new Map(photos.map((photo) => [photo.id, photo]));

  const images = await Promise.all(
    plan.images.map(async (image): Promise<OfferUploadImage> => ({
      ...image,
      // `delivery` (#591): this is the ZIP the collector downloads, not something the server is
      // about to work on.
      bytes: await readFullBytes(byId.get(image.photoId)!, "delivery"),
    }))
  );

  return { slug: plan.slug, images };
}

/** One image of the upload run without its bytes: what an image is, and where it sits. */
export type OfferUploadPlanImage = Omit<OfferUploadImage, "bytes">;

/**
 * The offer's upload set as {@link readOfferUploadSet} reads it, **without the bytes** — which images
 * go up, in plan order, under which names. Owner-checked. A captioned Facebook post's lot photo
 * (#1861) is fingerprinted from it, so whether the stored photo is still current is answered without
 * reading an image.
 */
export async function readOfferUploadPlan(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferUploadPlan> {
  const state = await getOfferPhotoPlanState(ownerId, collectionId, offerId);
  const offer = await collectionDb(collectionId).offer.findUniqueOrThrow({
    where: { id: offerId, collectionId },
    select: { name: true, offerNo: true },
  });
  return uploadPlanOf(state, offerFileSlug(offer.name, offer.offerNo));
}

/** What an offer puts up: its upload set, or why there is nothing to upload. */
export type OfferUploadPlan = { slug: string; images: OfferUploadPlanImage[] } | { reason: string };

/**
 * {@link readOfferUploadPlan} for several offers at once, by offer id (#2222) — a Facebook post's lots —
 * each with where its run stands, in a few reads whatever their number. Owner-checked: an offer of
 * somebody else's, like one that does not exist, is absent.
 */
export async function readOfferUploadPlans(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[]
): Promise<Map<string, { status: OfferPhotoGenerationStatus; plan: OfferUploadPlan }>> {
  const plans = new Map<string, { status: OfferPhotoGenerationStatus; plan: OfferUploadPlan }>();
  if (offerIds.length === 0) return plans;
  const [states, offers] = await Promise.all([
    readOfferPhotoPlanStates(collectionId, offerIds),
    collectionDb(collectionId).offer.findMany({
      where: { id: { in: [...offerIds] }, collectionId, collection: { ownerId } },
      select: { id: true, name: true, offerNo: true },
    }),
  ]);
  for (const offer of offers) {
    const state = states.get(offer.id);
    if (state) plans.set(offer.id, { status: state.status, plan: uploadPlanOf(state, offerFileSlug(offer.name, offer.offerNo)) });
  }
  return plans;
}

function uploadPlanOf(state: OfferPhotoPlanState, slug: string): OfferUploadPlan {
  // The read model already resolved every image's marks and its upload name against the current
  // plan, so the archive cannot disagree with the panel about what goes up or what it is called.
  const uploaded = state.images.filter((image) => image.publish && !image.overLimit);
  if (uploaded.length === 0) {
    return {
      reason:
        state.images.length === 0
          ? "This offer has no generated images yet."
          : "Every generated image of this offer is held back — nothing to upload.",
    };
  }

  return {
    slug,
    images: uploaded.map((image) => ({
      photoId: image.photoId,
      fileName: image.fileName,
      mime: image.mime,
      side: image.side,
      pairKey: image.pairKey,
      width: image.width,
      height: image.height,
    })),
  };
}

/**
 * The offer's upload set — the images that are actually going up, in plan order, with their bytes.
 * Owner-checked. This is the ZIP's own read (#314) exposed for a caller that uploads them through an
 * API instead of handing the collector a file (#487), so the two can never disagree about which
 * images a listing gets or what they are called.
 *
 * @throws {OfferPhotoGenerationError} when the offer has nothing to upload — the same sentence the
 * ZIP refuses with, because it is the same situation.
 */
export async function readOfferUploadImages(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferUploadImage[]> {
  const one = await readOfferUploadSet(ownerId, collectionId, offerId);
  if ("reason" in one) throw new OfferPhotoGenerationError(one.reason);
  return one.images;
}

// ── Enqueue ──────────────────────────────────────────────────────────────────

/**
 * Queue a generation run for an offer. Idempotent: a run already queued or in flight is left alone
 * rather than stacked, so pressing Generate twice renders once. `as` says who waits for it (#3623), and one
 * that is still queued for less is raised: two hundred were asked for at once, and now somebody presses
 * Generate on this one.
 *
 * @throws {OfferPhotoGenerationError} when the offer carries no collage numbers, or when its current
 * composition plans no images at all — queueing a job that can only produce nothing would report a
 * bogus "ready" state.
 */
export async function enqueueOfferPhotoGeneration(
  ownerId: string,
  collectionId: string,
  offerId: string,
  as: JobClass = "soon"
): Promise<void> {
  await assertOfferOwner(ownerId, collectionId, offerId);
  const inputs = await readInputs(collectionId, offerId);
  if (!inputs) throw new OfferPhotoGenerationError("Offer not found.");

  const plan = planFor(inputs);
  if (!plan.configured) {
    throw new OfferPhotoGenerationError(
      "This offer has no collage numbers yet. Pick a collage template in its photo settings first."
    );
  }
  if (plan.images.length === 0) {
    throw new OfferPhotoGenerationError(
      inputs.excludedSets.length > 0 && inputs.sets.length === 0
        ? "Nothing to generate: every set in this offer has sold or is committed elsewhere."
        : "Nothing to generate: this offer's copies have no scans for the chosen sides."
    );
  }

  const existing = await collectionDb(collectionId).offerPhotoGeneration.findUnique({
    where: { offerId },
    select: { status: true },
  });
  if (existing && (ACTIVE_STATUSES as readonly string[]).includes(existing.status)) {
    await raiseOfferPhotoRuns(collectionId, [offerId], as);
    return;
  }

  const queued = {
    status: "queued",
    priority: PRIORITY_OF[as],
    plannedCount: plan.images.length,
    renderedCount: 0,
    error: null,
    queuedAt: new Date(),
    startedAt: null,
    finishedAt: null,
  };
  await collectionDb(collectionId).offerPhotoGeneration.upsert({
    where: { offerId },
    create: { offerId, ...queued },
    update: queued,
  });
}

/** Raise the queued runs of these offers to a class that somebody now waits in (#3623). One that is under way
 * or of a higher class already stays as it is. */
export async function raiseOfferPhotoRuns(collectionId: string, offerIds: readonly string[], as: JobClass): Promise<void> {
  await collectionDb(collectionId).offerPhotoGeneration.updateMany({
    where: { offerId: { in: [...offerIds] }, status: "queued", priority: priorityBelow(as) },
    data: { priority: PRIORITY_OF[as] },
  });
}

/**
 * Make a cleaned-up offer's images again once it is back on sale (#2317) — a set taken out of a sale,
 * or a sale deleted. The sweep (#512) only ever purges a closed offer, and the plan it leaves behind is
 * everything Regenerate needs, so an offer that is open again has no reason to wait for the collector
 * to press it, offer by offer.
 *
 * Only an offer whose run reads `purged` and whose state is no longer closed is touched: one whose
 * images are still there is left alone, and attachments uploaded by hand were never deleted. The run
 * is queued exactly as Regenerate queues it, so the card shows it and every gate that waits for the
 * photos waits for it. A run that cannot be queued is recorded as `failed` in its own words, so the
 * card says why rather than still reading "Cleaned up" — what pressing Regenerate would have shown.
 *
 * Called after the reopening write has committed. Returns how many runs it queued, so the caller can
 * nudge the worker.
 */
export async function regenerateCleanedUpOfferPhotos(
  ownerId: string,
  collectionId: string,
  offerIds: readonly string[]
): Promise<number> {
  if (offerIds.length === 0) return 0;
  const offers = await collectionDb(collectionId).offer.findMany({
    where: {
      id: { in: [...offerIds] }, collectionId,
      state: { notIn: [...CLOSED_OFFER_STATES] },
      photoGeneration: { status: "purged" },
    },
    select: { id: true },
  });
  let queued = 0;
  for (const { id } of offers) {
    try {
      // What was asked for is the sale undone; the photos follow by themselves.
      await enqueueOfferPhotoGeneration(ownerId, collectionId, id, "soon");
      queued += 1;
    } catch (e) {
      if (!(e instanceof OfferPhotoGenerationError)) throw e;
      await collectionDb(collectionId).offerPhotoGeneration.update({
        where: { offerId: id },
        data: { status: "failed", error: e.message.slice(0, 500), finishedAt: new Date() },
      });
    }
  }
  return queued;
}

// ── Queue mechanics ──────────────────────────────────────────────────────────

/** A run of the queue: the offer it draws for, the collection to act for, and when it was taken, which
 * with *running* says whether the row is still at this run. A Facebook lot photo's is the same. */
export interface OfferPhotoRun {
  offerId: string;
  collectionId: string;
  startedAt: Date;
  /** Who waits for it, and so for what follows from it. */
  class: JobClass;
}

/** What a run says that stopped every process that took it (`platform/shared-queue.ts`). */
export const OFFER_PHOTOS_STOPPED_THE_APP_TEXT =
  "Making the photos stopped the app more than once, so it was given up. The scans may be too large for the memory the app has.";

/** The row of a run, for as long as the run is this one. */
export const rowOfRun = ({ offerId, startedAt }: Pick<OfferPhotoRun, "offerId" | "startedAt">) => ({ offerId, status: "running", startedAt });

/** The collections with runs that could start now, how many, and since when. `notNow` are offers for which
 * something else is being drawn. */
export async function collectionsWithOfferPhotosToMake(only: Narrowing, notNow: readonly string[] = []): Promise<Waiting[]> {
  const rows = await instanceTaskDb("background_work").offerPhotoGeneration.groupBy({
    by: ["collectionId", "priority"],
    where: { status: "queued", offerId: { notIn: [...notNow] }, ...only },
    _count: { _all: true },
    _min: { queuedAt: true },
  });
  return rows.map(({ collectionId, priority, _count, _min }) => ({
    collectionId,
    class: classOf(priority),
    jobs: _count._all,
    since: _min.queuedAt!,
  }));
}

/** The runs that wait, as jobs that stand in the queue (`platform/shared-queue.ts`). One is on hold while its
 * offer's lot photo is being drawn. */
export const standingOfferPhotoRuns = () => Prisma.sql`
  SELECT g."collectionId", g."offerId" AS "id", g."priority", 0 AS "behind", g."queuedAt" AS "turn", g."queuedAt",
         g."queuedAt" AS "since", NULL::int AS "attempts",
         EXISTS (SELECT 1 FROM "facebook_lot_photo" l WHERE l."offerId" = g."offerId" AND l."status" = 'running') AS "later",
         NULL::timestamp AS "until"
  FROM "offer_photo_generation" g WHERE g."status" = 'queued'`;

/**
 * Take the collection's run of a class that has waited longest and mark it running, or null when none can
 * start.
 * **What is drawn for one offer is drawn one after another** (ADR-0097 decision 3): its lot photo is made
 * of these images, so while that one is being drawn they wait.
 *
 * `offerId` takes that offer's and no other, for a test that draws one offer's photos itself.
 */
export async function takeNextOfferPhotoRun(
  tx: DbTransaction,
  collectionId: string,
  which: { class: JobClass } | { offerId: string }
): Promise<(OfferPhotoRun & Asked) | null> {
  const next = await tx.offerPhotoGeneration.findFirst({
    where: {
      status: "queued",
      ...("class" in which ? { priority: priorityWithin(which.class) } : which),
      offer: { collectionId, NOT: { facebookLotPhoto: { is: { status: "running" } } } },
    },
    orderBy: [{ queuedAt: "asc" }, { id: "asc" }],
    select: { id: true, offerId: true, priority: true, queuedAt: true },
  });
  if (!next) return null;
  const startedAt = new Date();
  const { count } = await tx.offerPhotoGeneration.updateMany({
    where: { id: next.id, status: "queued" },
    data: { status: "running", startedAt, renderedCount: 0, error: null },
  });
  const { offerId, queuedAt } = next;
  return count === 1 ? { offerId, collectionId, startedAt, queuedAt, class: classOf(next.priority) } : null;
}

/** Does the row still say that this run goes on? */
export async function isOfferPhotoRunGoingOn(run: OfferPhotoRun): Promise<boolean> {
  return (await collectionDb(run.collectionId).offerPhotoGeneration.count({ where: rowOfRun(run) })) > 0;
}

/** The offers whose photos say they are being made. */
export async function offerPhotosBeingMade(only: Narrowing): Promise<{ offerId: string; collectionId: string }[]> {
  return instanceTaskDb("background_work").offerPhotoGeneration.findMany({
    where: { status: "running", ...only },
    select: { offerId: true, collectionId: true },
  });
}

/** Put a run that nobody is at any more back in the queue, in its old place. A render is a full
 * replacement, so doing it again is always safe. */
export async function putOfferPhotoRunBack(tx: DbTransaction, offerId: string): Promise<boolean> {
  const { count } = await tx.offerPhotoGeneration.updateMany({
    where: { offerId, status: "running" },
    data: { status: "queued", startedAt: null, renderedCount: 0 },
  });
  return count > 0;
}

/** Fail a run that stopped every process that took it. The card offers to generate again. */
export async function giveUpOfferPhotoRun(tx: DbTransaction, offerId: string): Promise<boolean> {
  const { count } = await tx.offerPhotoGeneration.updateMany({
    where: { offerId, status: "running" },
    data: { status: "failed", error: OFFER_PHOTOS_STOPPED_THE_APP_TEXT, finishedAt: new Date() },
  });
  return count > 0;
}

/** How many runs wait, whether or not they could start now. */
export const countQueuedOfferPhotoRuns = (): Promise<number> =>
  instanceTaskDb("background_work").offerPhotoGeneration.count({ where: { status: "queued" } });

// ── Bytes ────────────────────────────────────────────────────────────────────

/** Read a stored photo's `full` bytes into memory — a collage tile has to be decoded as a whole, and
 * an archived image has to be handed over whole.
 *
 * `access` is the caller's to answer (#591) and this function is why the flag is an argument rather
 * than a property of the key: the *same photo* is read here to compose a collage, which is work the
 * server is about to repeat on the next regeneration, and to fill the ZIP a browser downloads,
 * which is delivery. One cached copy is worth having; the other would be a photo nobody will ask
 * the server about again taking a slot from the sources of the offer being tuned. */
export async function readFullBytes(
  photo: {
    storageBackend: string;
    storageKey: string;
    mime: string;
  },
  access: StorageAccess
): Promise<Buffer> {
  const object = await getStorage(photo.storageBackend).get(
    variantKey(photo.storageKey, "full", photo.mime),
    photo.mime,
    access
  );
  const chunks: Buffer[] = [];
  for await (const chunk of object.stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** Best-effort deletion of both variants under a prefix; byte cleanup never fails a caller. */
export async function deleteVariants(backend: string, storageKey: string, mime: string): Promise<void> {
  const storage = getStorage(backend);
  await Promise.all(
    (["full", "thumb"] as PhotoVariant[]).map((v) =>
      storage.delete(variantKey(storageKey, v, mime)).catch(() => {})
    )
  );
}

/**
 * Delete the stored bytes of every image the offer owns — the generated ones and the originals
 * uploaded straight to it for a manual attachment (#313). Prisma's cascade drops the rows with the
 * offer, but never the files — same contract as the copy/stamp paths in `photos.ts`. Call *before*
 * deleting the offer, while the rows can still be read.
 */
export async function deleteOfferPhotoBytes(collectionId: string, offerId: string): Promise<void> {
  const rows = await collectionDb(collectionId).photo.findMany({
    where: { offerId },
    select: { storageBackend: true, storageKey: true, mime: true },
  });
  await Promise.all(rows.map((r) => deleteVariants(r.storageBackend, r.storageKey, r.mime)));
}

/** What one pass of {@link purgeClosedOfferPhotos} freed. */
export interface ClosedOfferPhotoPurge {
  /** Offers whose generated images were deleted. */
  offers: number;
  /** Images deleted across them. */
  photos: number;
  /** `sizeBytes` those images were carrying — what the collection's storage total (#144) drops by. */
  bytes: number;
}

/**
 * Purge the generated images of offers that have been **closed** longer than the grace period
 * (#512) — for a sold offer, counted from its sale being **Delivered** rather than from the sale
 * itself (#2457, `closedOfferPhotoClockStart`): an unpaid order is cancelled and a cash-on-delivery
 * parcel can come back, and the offer would only have its images made again. An hourly sweep started from `instrumentation.ts` `register()`, alongside the staging-upload
 * orphan GC (#112) it is modelled on: idempotent, best-effort, and never anything but a delete.
 *
 * What goes is every `Photo` the offer owns with `kind: "generated"` — collage sides and rendered
 * manual attachments alike, since both are output the plan can produce again from the same inputs.
 * What stays is everything that is a **source**: the copies' scans, and the original uploaded
 * straight to the offer for an attachment (#313), which no rule could recreate. The plan itself also
 * stays — the offer's photo settings, its attachment rows and its manual plan order are untouched —
 * so the only thing lost is the bytes, and Regenerate makes them again.
 *
 * Three things it refuses to touch:
 *
 *  - an offer with a `queued` or `running` job, which is the worker's row to write and about to hold
 *    fresh images anyway;
 *  - an offer whose `closedAt` is null — a listing closed before the column existed is backfilled by
 *    the migration, so this only ever means "not closed";
 *  - anything at all in a collection whose TTL is switched off.
 *
 * Since #577 the period is resolved **per collection** rather than once for the instance, so two
 * collections on one instance are swept on their own terms: a collection with an archive to keep
 * says `off` and is passed over entirely while the one beside it is swept on the operator's
 * default. Hence a pass per collection rather than one query across all of them — the cutoff is
 * different for each, and a collection that keeps for ever has no cutoff at all.
 *
 * `only` narrows the sweep to one offer, for the same test-isolation reason as
 * {@link claimNextOfferPhotoGeneration}; the worker passes nothing.
 */
export async function purgeClosedOfferPhotos(
  now: Date = new Date(),
  only?: { offerId: string }
): Promise<ClosedOfferPhotoPurge> {
  const empty: ClosedOfferPhotoPurge = { offers: 0, photos: 0, bytes: 0 };

  const collections = await instanceTaskDb("background_work").collection.findMany({
    select: { id: true, closedOfferPhotoTtlDays: true },
  });

  const candidates: { id: string; collectionId: string; photoGeneration: { status: string } | null }[] = [];
  await forEachNotClosed(collections, async (collection) => {
    const cutoff = closedOfferPhotoCutoff(
      now,
      resolveClosedOfferPhotoTtlMs(collection.closedOfferPhotoTtlDays)
    );
    if (!cutoff) return;
    candidates.push(
      ...(await collectionDb(collection.id).offer.findMany({
        where: {
          ...(only ? { id: only.offerId } : {}),
          collectionId: collection.id,
          state: { in: [...CLOSED_OFFER_STATES] },
          closedAt: { lt: cutoff },
          photos: { some: { kind: "generated" } },
          // A sold offer with a sale not yet Delivered is not due, so it is not read (#2457);
          // `every` holds too for one with no sale behind it, which keeps #512's rule.
          OR: [{ state: { not: "sold" } }, { saleLines: { every: { sale: { status: "received" } } } }],
        },
        select: {
          id: true,
          collectionId: true,
          state: true,
          closedAt: true,
          photoGeneration: { select: { status: true } },
          // The sales a sold offer went into (#2457): its clock waits for every one to be
          // Delivered, and runs from the latest delivery. Only the latest `received` event of each
          // is wanted — one moved back and delivered again counts from the second time.
          saleLines: {
            select: {
              sale: {
                select: {
                  id: true,
                  status: true,
                  statusEvents: {
                    where: { status: "received" },
                    orderBy: { changedAt: "desc" },
                    take: 1,
                    select: { changedAt: true },
                  },
                },
              },
            },
          },
        },
      })).filter((offer) => {
        const sales = new Map(
          offer.saleLines.map(({ sale }) => [
            sale.id,
            { status: sale.status, deliveredAt: sale.statusEvents[0]?.changedAt ?? null },
          ])
        );
        const start = closedOfferPhotoClockStart({
          state: offer.state,
          closedAt: offer.closedAt,
          sales: [...sales.values()],
        });
        return start != null && start < cutoff;
      })
    );
  });
  if (candidates.length === 0) return empty;

  const result = { ...empty };
  await forEachNotClosed(candidates, async (offer) => {
    const { collectionId } = offer;
    const status = offer.photoGeneration?.status;
    if (status && (ACTIVE_STATUSES as readonly string[]).includes(status)) return;

    const photos = await collectionDb(collectionId).photo.findMany({
      where: { offerId: offer.id, kind: "generated" },
      select: { id: true, storageBackend: true, storageKey: true, mime: true, sizeBytes: true },
    });
    if (photos.length === 0) return;

    // Rows first, in one transaction — deleting a `Photo` cascades to its plan entry, exactly as a
    // regeneration's swap does. The generation row moves to `purged` rather than being deleted, so
    // the card can say what happened; `fingerprint` goes with the images it described.
    await collectionDb(collectionId).$transaction(async (tx) => {
      await tx.photo.deleteMany({ where: { id: { in: photos.map((p) => p.id) } } });
      const purged = {
        status: "purged",
        fingerprint: null,
        plannedCount: 0,
        renderedCount: 0,
        error: null,
        finishedAt: now,
      };
      await tx.offerPhotoGeneration.upsert({
        where: { offerId: offer.id },
        create: { offerId: offer.id, ...purged, queuedAt: now, startedAt: null },
        update: purged,
      });
    });

    // Post-commit: the files. Their rows are already gone, so a failure here leaves at worst an
    // unreferenced object the way any other byte deletion does.
    await Promise.all(photos.map((p) => deleteVariants(p.storageBackend, p.storageKey, p.mime)));

    result.offers += 1;
    result.photos += photos.length;
    result.bytes += photos.reduce((sum, p) => sum + p.sizeBytes, 0);
  });
  return result;
}

// ── The run ──────────────────────────────────────────────────────────────────

/** One rendered image, written to storage and waiting for its rows. */
interface RenderedImage {
  photoId: string;
  storageKey: string;
  storageBackend: string;
  mime: string;
  width: number;
  height: number;
  sizeBytes: number;
  sortOrder: number;
  /** The plan identity this image was rendered for (#313) — stored on its entry, so the panel can
   * match the file back to its planned place. */
  token: string;
  /** `collage` for a planned group; `copy_photo` / `upload` / `manual_collage` for a manual
   * attachment (#313, #331). */
  source: "collage" | AttachmentSource;
  side: PlanImageSide | null;
  pairKey: string | null;
  setIds: string[];
  itemIds: string[];
}

/** One tile's bytes plus the annotation drawn under it. Shared by the collage and the attachment
 * paths — an attachment is a one-tile collage, which is the whole reason nothing is ever passed
 * through unlabelled (#310, #312). */
async function tileSource(
  photoId: string,
  labels: TileLabelTexts | null,
  inputs: CollageRenderContext,
  /** The reverse sharing this cell in paired mode (#694); null for every other tile. */
  pairedPhotoId?: string | null
): Promise<CollageTileSource> {
  return {
    ...(await scanSource(photoId, inputs)),
    labels,
    pair: pairedPhotoId ? await scanSource(pairedPhotoId, inputs) : null,
  };
}

/** One scan's bytes and the size it was uploaded at — a tile's own, or its cell-mate's (#694). */
async function scanSource(
  photoId: string,
  inputs: CollageRenderContext
): Promise<{
  buffer: Buffer;
  originalSize: { width: number; height: number } | null;
  dpi: number | null;
}> {
  const source = inputs.sourceById.get(photoId);
  if (!source) {
    // The plan was built from the same read, so a missing source is a bug, not a race.
    throw new Error(`Planned tile references unknown photo ${photoId}.`);
  }
  const bytes = await readFullBytes(source, "work");
  return {
    // `work` (#591): a tile's bytes are decoded and composed here, and the same sources are read
    // again on every regeneration while the collector tunes the collage. Covers (#1665) are drawn
    // in here, on the way into the collage and nowhere else, so the copy's own photo never shows
    // them; an image uploaded to the offer carries none.
    buffer:
      inputs.needsCovers && source.itemId && source.covers.length > 0
        ? await applyPhotoCovers(bytes, coversOf(source))
        : bytes,
    // Null on anything uploaded before the originals were recorded; the renderer reads that as
    // "never downscaled", which is what it assumed of every scan until then.
    originalSize:
      source.originalWidth != null && source.originalHeight != null
        ? { width: source.originalWidth, height: source.originalHeight }
        : null,
    // What its pixels measure (#2061): with every scan's known, the image is drawn at one scale.
    dpi: sourcePhotoDpi(source),
  };
}

/**
 * Render one image from its tiles, in memory. `columns` is the collage's own width for a group and 1
 * for an attachment; everything else — gap, label strip, background, the platform's output limits —
 * is identical, so an attachment looks like the images around it rather than like a pass-through.
 * `collage` is the one the image is laid out with (`collageFor`): a checklist group's (#1673) may
 * differ from the rest. An offer's run stores the result; a one-off collage (#2052) hands it over.
 */
async function renderTileBytes(
  sources: CollageTileSource[],
  columns: number,
  index: number,
  inputs: CollageRenderContext,
  collage: OfferCollageValues
): Promise<RenderedCollage> {
  const rendered = await renderCollage(
    sources,
    {
      columns,
      gapPercent: collage.collageGapPercent,
      labelPercent: collage.collageLabelPercent,
      background: collage.collageBackground,
    },
    {
      maxEdge: inputs.limits.maxPhotoEdge,
      maxBytes:
        inputs.limits.maxPhotoFileSizeMib != null
          ? inputs.limits.maxPhotoFileSizeMib * 1024 * 1024
          : null,
    }
  );
  if (rendered.exceedsFileSizeLimit) {
    // The renderer returns its best attempt rather than throwing (#310). Worth a log line, not a
    // failed run: the collector can lower the collage size or accept a bigger file.
    logWarning(
      `[offer-photos] image ${index} of ${inputs.logLabel} is ${rendered.buffer.byteLength} B, over the platform's limit`
    );
  }
  return rendered;
}

/** Render one image from its tiles ({@link renderTileBytes}) and store it as an offer's image. */
async function renderTiles(
  sources: CollageTileSource[],
  columns: number,
  index: number,
  inputs: GenerationInputs,
  collage: OfferCollageValues
): Promise<Omit<RenderedImage, "token" | "source" | "side" | "pairKey" | "setIds" | "itemIds">> {
  const rendered = await renderTileBytes(sources, columns, index, inputs, collage);

  const thumb = await thumbnailFor(rendered.buffer, COLLAGE_MIME);
  const photoId = randomUUID();
  const prefix = permanentPrefix(inputs.collectionId, photoId);
  const storage = getActiveStorage();
  try {
    // `delivery` on both (#591): a rendered image is output, read only to be shown or uploaded to
    // a marketplace, and it is already in memory here if anything wanted it now.
    await storage.put(
      variantKey(prefix, "full", COLLAGE_MIME),
      rendered.buffer,
      COLLAGE_MIME,
      "delivery"
    );
    await storage.put(
      variantKey(prefix, "thumb", COLLAGE_MIME),
      thumb.buffer,
      COLLAGE_MIME,
      "delivery"
    );
  } catch (err) {
    await deleteVariants(storage.backend, prefix, COLLAGE_MIME);
    throw err;
  }

  return {
    photoId,
    storageKey: prefix,
    storageBackend: storage.backend,
    mime: COLLAGE_MIME,
    width: rendered.width,
    height: rendered.height,
    sizeBytes: rendered.buffer.byteLength,
    sortOrder: index,
  };
}

/**
 * The stored sizes of a planned group's tiles, in plan order — what `auto` mode measures its grid
 * against (#514). Read from the photo rows the plan was built from, so nothing has to be decoded to
 * decide the shape. A tile whose row is missing its dimensions comes back `0 × 0`, which the
 * resolver reads as "no usable sizes" and answers on the count alone, exactly as #413 did.
 */
function plannedTileSizes(
  image: PlannedCollage,
  inputs: CollageRenderContext
): CollagePlannedTileSize[] {
  const sizeOf = (photoId: string): CollageTileTrueSize => trueSizeOf(inputs.sourceById.get(photoId));
  return image.tiles.map((tile) => ({
    main: sizeOf(tile.photoId),
    // A paired cell (#694) is scored as the one wide tile it composites to, so `auto` fits three
    // pairs across a row where it would have fitted six single scans.
    pair: tile.pairedPhotoId ? sizeOf(tile.pairedPhotoId) : null,
  }));
}

/** A planned collage group's tiles, and the width it is laid out at. Every tile is a copy's scan —
 * or, in paired mode (#694), the copy's two scans joined into one cell — annotated from that copy's
 * own data. */
async function plannedCollageTiles(
  image: PlannedCollage,
  inputs: CollageRenderContext
): Promise<{ sources: CollageTileSource[]; columns: number; collage: OfferCollageValues }> {
  const sources: CollageTileSource[] = [];
  for (const tile of image.tiles) {
    sources.push(
      await tileSource(
        tile.photoId,
        inputs.tileLabels.get(tile.itemId) ?? null,
        inputs,
        tile.pairedPhotoId
      )
    );
  }
  const collage = collageFor(image, inputs);
  // The width is resolved per image (#413): in `fixed` mode it is the offer's `collageColumns`, in
  // `auto` it is solved from the tiles this group actually holds — from their sizes (#514), read off
  // the photo rows, so the grid is chosen before any scan is decoded.
  const columns = collageColumnsFor(plannedTileSizes(image, inputs), {
    gridMode: collage.collageGridMode,
    gridShape: collage.collageGridShape,
    rows: collage.collageRows,
    columns: collage.collageColumns,
  });
  return { sources, columns, collage };
}

/**
 * One planned collage rendered in memory and never stored — the one-off collage of ticked copies
 * (#2052) draws its images through exactly the path an offer's run does, and keeps none of them.
 */
export async function renderPlannedCollageBytes(
  image: PlannedCollage,
  index: number,
  inputs: CollageRenderContext
): Promise<RenderedCollage> {
  const { sources, columns, collage } = await plannedCollageTiles(image, inputs);
  return renderTileBytes(sources, columns, index, inputs, collage);
}

/** A planned collage group, rendered and stored as one of the offer's images. */
async function renderPlannedCollage(
  image: PlannedCollage,
  index: number,
  inputs: GenerationInputs
): Promise<RenderedImage> {
  const { sources, columns, collage } = await plannedCollageTiles(image, inputs);
  return {
    ...(await renderTiles(sources, columns, index, inputs, collage)),
    token: image.token,
    source: "collage",
    side: image.side,
    pairKey: image.groupKey,
    setIds: image.setIds,
    itemIds: image.tiles.map((t) => t.itemId),
  };
}

/**
 * A manual attachment (#313, #331): the tiles the collector chose, at the width they chose,
 * annotated like any other. A tile showing a copy's photo resolves its label from that copy, so a
 * detail shot carries the same `A234` as that copy's tile in a derived collage — which is the point
 * of attaching one. A tile with no copy gets the copyless label: literal text only, or nothing at
 * all. The single-image modes are this with one tile in one column.
 *
 * It carries no side and no pair: an attachment is one deliberate image, not half of a front/back.
 */
async function renderPlannedAttachment(
  image: PlannedAttachment,
  index: number,
  inputs: GenerationInputs
): Promise<RenderedImage> {
  const sources: CollageTileSource[] = [];
  for (const tile of image.tiles) {
    const labels = tile.itemId
      ? inputs.tileLabels.get(tile.itemId) ?? null
      : inputs.uploadTileLabel;
    sources.push(await tileSource(tile.photoId, labels, inputs));
  }
  return {
    ...(await renderTiles(sources, image.columns, index, inputs, collageFor(image, inputs))),
    token: image.token,
    source: inputs.attachmentSources.get(image.attachmentId) ?? "upload",
    side: null,
    pairKey: null,
    setIds: [],
    itemIds: image.tiles.flatMap((tile) => (tile.itemId ? [tile.itemId] : [])),
  };
}

/**
 * Render an offer's whole photo plan and replace whatever it had. Runs in the worker, so it takes no
 * `ownerId`: the caller is the queue, and the row it took is authorization enough.
 *
 * Everything is rendered before anything is replaced, so a failure leaves the previous images intact.
 * Progress is written per image (`renderedCount`) purely so the panel can show it.
 *
 * **Safe when two processes render one offer** (#3450): one that stalled long enough to lose its claim
 * may come back to a run another has since taken over. The run answers for the row as it was taken,
 * status and start; once the row says otherwise it stops at the next image, drops what it rendered and
 * records nothing, a failure included: `superseded`.
 *
 * @throws whatever the renderer or storage throws; the worker records it on the row.
 */
export async function runOfferPhotoGeneration(run: OfferPhotoRun): Promise<"done" | "superseded"> {
  const { offerId, collectionId } = run;
  const ours = rowOfRun(run);
  const inputs = await readInputs(collectionId, offerId);
  if (!inputs) throw new OfferPhotoGenerationError("Offer not found.");
  const rendered: RenderedImage[] = [];
  const dropRendered = () =>
    Promise.all(rendered.map((r) => deleteVariants(r.storageBackend, r.storageKey, r.mime)));

  const plan = planFor(inputs);
  const fingerprint = fingerprintFor(inputs, plan);
  await collectionDb(collectionId).offerPhotoGeneration.updateMany({
    where: ours,
    data: { plannedCount: plan.images.length },
  });

  try {
    for (const [index, image] of plan.images.entries()) {
      rendered.push(
        image.kind === "collage"
          ? await renderPlannedCollage(image, index, inputs)
          : await renderPlannedAttachment(image, index, inputs)
      );
      const { count } = await collectionDb(collectionId).offerPhotoGeneration.updateMany({
        where: ours,
        data: { renderedCount: rendered.length },
      });
      if (count === 0) {
        await dropRendered();
        return "superseded";
      }
    }
  } catch (err) {
    await dropRendered();
    if ((await collectionDb(collectionId).offerPhotoGeneration.count({ where: ours })) === 0) return "superseded";
    throw err;
  }

  // Swap: the previous generated photos go, the new ones arrive, in one transaction. Deleting a
  // `Photo` cascades to its plan entry, so the entries need no separate delete. Only `generated`
  // rows are swapped: an attachment's uploaded original (#313) is a source, not an output, and is
  // rendered from again on every run. Nor is the offer's captioned Facebook lot photo (#1861): it is
  // drawn from these images by a run of its own, which their new fingerprint queues, and a published
  // post keeps the one it went up with.
  const previous = await collectionDb(collectionId).$transaction(async (tx) => {
    // The row first: it is held until the images are in, so of two runs only one swaps them.
    const { count } = await tx.offerPhotoGeneration.updateMany({
      where: ours,
      data: {
        status: "ready",
        fingerprint,
        plannedCount: plan.images.length,
        renderedCount: rendered.length,
        error: null,
        finishedAt: new Date(),
      },
    });
    if (count === 0) return null;
    const previous = await tx.photo.findMany({
      where: { offerId, kind: "generated", facebookLotPhoto: { is: null } },
      select: { id: true, storageBackend: true, storageKey: true, mime: true },
    });
    if (previous.length > 0) {
      await tx.photo.deleteMany({ where: { id: { in: previous.map((p) => p.id) } } });
    }
    for (const image of rendered) {
      await tx.photo.create({
        data: {
          id: image.photoId,
          offerId,
          kind: "generated",
          // Plan images take their order from the entry, never from a role slot.
          role: null,
          storageBackend: image.storageBackend,
          storageKey: image.storageKey,
          mime: image.mime,
          width: image.width,
          height: image.height,
          sizeBytes: image.sizeBytes,
          sortOrder: image.sortOrder,
        },
      });
      await tx.offerPhotoEntry.create({
        data: {
          offerId,
          photoId: image.photoId,
          sortOrder: image.sortOrder,
          token: image.token,
          source: image.source,
          side: image.side,
          pairKey: image.pairKey,
          setIds: image.setIds,
          itemIds: image.itemIds,
        },
      });
    }
    return previous;
  });
  if (previous === null) {
    await dropRendered();
    return "superseded";
  }

  // Post-commit: the displaced files. Their rows are already gone.
  await Promise.all(
    previous.map((p) => deleteVariants(p.storageBackend, p.storageKey, p.mime))
  );
  return "done";
}

/** Record a failed run on its row, so the panel can show why. False when the row is at another run by
 * now, or gone: the failure is not that one's. */
export async function failOfferPhotoGeneration(run: OfferPhotoRun, err: unknown): Promise<boolean> {
  const message = err instanceof Error ? err.message : String(err);
  const { count } = await collectionDb(run.collectionId).offerPhotoGeneration.updateMany({
    where: rowOfRun(run),
    data: { status: "failed", error: message.slice(0, 500), finishedAt: new Date() },
  });
  return count > 0;
}
