import { createReadStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import sharp, { type Sharp } from "sharp";
import { SHEET_PIECE_EDGE, SHEET_PIECE_MIME } from "../storage/keys";
import type { StorageInput } from "../storage/types";
import {
  encodeVariants,
  isAcceptedMime,
  orientedSize,
  pixelsOf,
  readInRoom,
  shrinkToFull,
  UnsupportedImageError,
  type AcceptedMime,
  type Pixels,
  type ProcessedImage,
  type ProcessedVariant,
} from "./process";
import type { Box } from "../scan-boxes";
import { isSideways, turnedSize, type QuarterTurn } from "../tile-turn";

/**
 * Scan sheet handling (#566, ADR-0033) — the one place in the image pipeline where the **order** is
 * the point.
 *
 * `processImage` downscales every upload to `FULL_MAX_EDGE` (2500 px) and keeps no original. Run a
 * whole stockbook card through that and a card of forty yields ~600 px tiles: the sheet has spent
 * its resolution on being a sheet. So the cut happens **first, on the original**, and each crop then
 * goes through the same `encodeVariants` as every upload — giving every tile its own `full` and
 * `thumb` exactly like a photograph taken of that stamp alone. A card scanned at 600 dpi yields ~800 px tiles, well
 * inside the cap, with no downscale at all.
 *
 * That ordering is easy to get backwards and impossible to notice afterwards: the tiles come out
 * looking fine, merely soft, and by then the stockbook has been broken up. Hence this module, the
 * ADR, and the fact that nothing here calls `processImage` on a sheet.
 *
 * ## Orientation
 *
 * The retained original is the **uploaded bytes, untouched** — re-encoding a scan to normalise it
 * would throw away the quality the whole arrangement exists to keep. EXIF orientation is therefore
 * still in the file, and every read of a sheet applies it: the `view` derivative through `.rotate()`,
 * a crop by finding its box in the stored frame and turning what was taken (`readBox`). The dimensions recorded on the sheet are likewise the *oriented* ones, so a box drawn
 * on screen and a box handed to `extract` mean the same thing.
 */

/**
 * Where a sheet's bytes are, on the way in.
 *
 * A `Buffer` is the ordinary case. A **path** is the chunked upload (#590): its parts are assembled
 * into one local file, and handing that file's path to `sharp` — which takes one — is what keeps a
 * 200 MB card from ever being resident whole. Nothing else about a sheet differs between the two;
 * this is only how the bytes are reached.
 */
export type SheetSource = Buffer | { path: string };

/** A sheet upload, ready to be stored: the bytes to retain and the derivative to display. */
export interface PreparedSheet {
  /** Open the upload's own bytes for storing under `original.<ext>`, never resampled. A function
   * rather than a value because for a file-backed source it is a read stream, and one created for a
   * `put` that then never happens is a descriptor left open — so it is opened at the moment it is
   * consumed. */
  openOriginal: () => StorageInput;
  mime: AcceptedMime;
  /** Oriented dimensions of the original — the coordinate space every box lives in. */
  width: number;
  height: number;
  sizeBytes: number;
  /** `FULL_MAX_EDGE`-capped derivative, stored under `view.<ext>`. What the review editor shows:
   * a browser cannot be handed a 30 Mpx image, and the original must never be the thing on screen
   * because a canvas that has to decode it is a canvas that drops the drag. */
  view: ProcessedVariant;
}

/** Validate and measure a sheet upload, and derive its display copy. The original is returned
 * unchanged — this function deliberately produces no `full` and no `thumb`, because a sheet is not
 * a photo of anything. */
export async function prepareSheet(
  input: SheetSource,
  declaredMime: string
): Promise<PreparedSheet> {
  if (!isAcceptedMime(declaredMime)) {
    throw new UnsupportedImageError(`Unsupported image type: ${declaredMime}`);
  }

  // `sharp` reads a path as readily as a buffer, and for a 1200 dpi card that is the difference
  // between decoding a file and holding it in memory *while* decoding it (#590).
  const base = sharp(Buffer.isBuffer(input) ? input : input.path, { failOn: "error" }).rotate();
  const meta = await base.metadata();
  const actualMime = mimeOf(meta.format);
  if (!actualMime) {
    throw new UnsupportedImageError(
      `Unsupported or corrupt image (format: ${meta.format ?? "unknown"})`
    );
  }

  const view = await readInRoom(meta, () =>
    shrinkToFull(base.clone()).toFormat(formatFor(actualMime)).toBuffer({ resolveWithObject: true })
  );

  // Normalised by hand from the metadata rather than measured off a decoded buffer: the answer is
  // the same and this does not re-encode a 30 Mpx scan to learn two numbers. A sheet whose recorded
  // size disagreed with the image on screen would put every box on the card wrong, which is why it
  // shares `process.ts`'s rule instead of restating it.
  const oriented = orientedSize(meta, { width: view.info.width, height: view.info.height });

  return {
    openOriginal: () => (Buffer.isBuffer(input) ? input : createReadStream(input.path)),
    mime: actualMime,
    width: oriented.width,
    height: oriented.height,
    sizeBytes: Buffer.isBuffer(input) ? input.byteLength : (await stat(input.path)).size,
    view: {
      buffer: view.data,
      width: view.info.width,
      height: view.info.height,
      mime: actualMime,
    },
  };
}

/** A sheet in pieces, as files that last as long as the call that made them. */
export interface SheetPieceFiles {
  /** One path for each piece, in the order `sheetPieceKey` counts them. */
  paths: string[];
  sizeBytes: number;
  /** How the frame they were cut in stands to the upright sheet: the scan's EXIF orientation. */
  orientation: number;
}

/**
 * Save a sheet once more in squares of {@link SHEET_PIECE_EDGE} (#3578), at its full size, so that
 * looking at a corner of it reads a corner. They are written to `dir`, a directory of their own that is
 * gone once `store` is done with them.
 *
 * **They are for looking, never for cutting**: they are compressed a second time, and a tile comes
 * from the original.
 *
 * Cut in the frame the file stores, since turning the sheet first would hold it whole (#3573). A sheet
 * with parts one can see through has no pieces, JPEG having no such thing, and answers null.
 */
export async function withSheetPieces<T>(
  input: SheetSource,
  dir: string,
  store: (pieces: SheetPieceFiles) => Promise<T>
): Promise<T | null> {
  const open = () => sharp(Buffer.isBuffer(input) ? input : input.path, { failOn: "error" });
  const meta = await open().metadata();
  if (meta.hasAlpha && !(await readInRoom(meta, () => open().stats())).isOpaque) return null;

  try {
    await mkdir(dir, { recursive: true });
    await readInRoom(meta, () =>
      open()
        .removeAlpha()
        .jpeg({ quality: 90, chromaSubsampling: "4:4:4" })
        .tile({ size: SHEET_PIECE_EDGE, overlap: 0, depth: "one", layout: "dz" })
        .toFile(path.join(dir, "sheet.dz"))
    );
    const columns = Math.ceil(meta.width / SHEET_PIECE_EDGE);
    const rows = Math.ceil(meta.height / SHEET_PIECE_EDGE);
    const paths = Array.from({ length: rows * columns }, (_, i) =>
      path.join(dir, "sheet_files", "0", `${i % columns}_${Math.floor(i / columns)}.jpeg`)
    );
    let sizeBytes = 0;
    for (const file of paths) sizeBytes += (await stat(file)).size;
    return await store({ paths, sizeBytes, orientation: meta.orientation ?? 1 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Cut a sheet into crops and give each one its `full` and `thumb`.
 *
 * Crops are taken from the **full-resolution original** — nothing is resized before the cut, because
 * a resample there is resolution spent twice. Only a crop larger than `FULL_MAX_EDGE` is brought down
 * to it, as any upload is.
 *
 * **The sheet is decoded once for each strip of neighbouring boxes, not once for each box** (#3573).
 * A pipeline gives one picture, so forty clones of one are forty decodes, and a sheet that has to be
 * held whole to be read (`decode-room.ts`) takes seconds for each. The strip is what is kept in
 * memory, and {@link STRIP_MAX_PIXELS} is how much of it.
 *
 * Boxes are in the sheet's oriented pixels and are assumed already clamped to it (`normalizeBox`);
 * a box outside the image is a programming error and `extract` will say so rather than silently
 * cropping something else.
 *
 * Returns one `ProcessedImage` per box, in the order given — the caller has already put them in
 * reading order and pairs its own bookkeeping to that order.
 *
 * `turn` stands every crop the right way up (#1006) — the tile's stored quarter-turn, applied **as it
 * is cut**. The box stays in the sheet's own frame: it is the crop that turns, never the coordinates.
 */
export async function cutSheet(
  original: Buffer,
  boxes: readonly Box[],
  turn: QuarterTurn = 0
): Promise<ProcessedImage[]> {
  if (boxes.length === 0) return [];

  const sheet = await openOriginal(original);

  const crops = new Array<ProcessedImage>(boxes.length);
  for (const { area, members } of stripsOf(boxes)) {
    // A box alone is shrunk as it is read, so one that covers the whole sheet is never held at the
    // sheet's own size.
    const strip = await readBox(sheet, area, members.length === 1 ? shrinkToFull : undefined);
    for (const i of members) {
      const b = boxes[i];
      const crop =
        members.length === 1
          ? strip
          : await pixelsOf(
              shrinkToFull(
                sharp(strip.data, { raw: strip.raw }).extract({
                  left: b.x - area.x,
                  top: b.y - area.y,
                  width: b.w,
                  height: b.h,
                })
              )
            );
      crops[i] = {
        ...(await encodeVariants(await turned(crop, turn), sheet.mime)),
        original: turnedSize({ width: b.w, height: b.h }, turn),
      };
    }
  }
  return crops;
}

/** The most pixels of a sheet kept in memory to cut several boxes from: 60 MB at three channels. */
const STRIP_MAX_PIXELS = 20_000_000;

/** Neighbouring boxes put together, from the top of the sheet down, as long as the area that holds
 * them all stays within {@link STRIP_MAX_PIXELS}. A box larger than that is alone. */
export function stripsOf(boxes: readonly Box[]): { area: Box; members: number[] }[] {
  const strips: { area: Box; members: number[] }[] = [];
  for (const i of boxes.map((_, i) => i).sort((a, b) => boxes[a].y - boxes[b].y)) {
    const last = strips.at(-1);
    const area = last && around(last.area, boxes[i]);
    if (last && area && area.w * area.h <= STRIP_MAX_PIXELS) {
      last.area = area;
      last.members.push(i);
    } else {
      strips.push({ area: boxes[i], members: [i] });
    }
  }
  return strips;
}

function around(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** A sheet that boxes can be read from: its original, or its pieces. */
interface OpenSheet {
  mime: AcceptedMime;
  /** The upright size. */
  width: number;
  height: number;
  /** The EXIF orientation of the frame it is stored in. */
  orientation: number;
  /** Read one box of the stored frame, `shape` being what is done to it on the way. */
  take(stored: Box, shape: (pipeline: Sharp) => Sharp): Promise<Pixels>;
}

async function openOriginal(original: Buffer): Promise<OpenSheet> {
  const meta = await sharp(original, { failOn: "error" }).metadata();
  const mime = mimeOf(meta.format);
  if (!mime) {
    throw new UnsupportedImageError(
      `Unsupported or corrupt image (format: ${meta.format ?? "unknown"})`
    );
  }
  return {
    mime,
    ...orientedSize(meta, meta),
    orientation: meta.orientation ?? 1,
    take: (stored, shape) =>
      readInRoom(meta, () => pixelsOf(shape(sharp(original, { failOn: "error" }).extract(rectOf(stored))))),
  };
}

/** A sheet's stored pieces ({@link withSheetPieces}), and how to read one. */
export interface SheetPieces {
  /** The upright size of the sheet. */
  width: number;
  height: number;
  orientation: number;
  read(index: number): Promise<Buffer>;
}

function openPieces(pieces: SheetPieces): OpenSheet {
  const { width, height, orientation, read } = pieces;
  const edge = SHEET_PIECE_EDGE;
  const columns = Math.ceil((orientation >= 5 ? height : width) / edge);
  return {
    mime: SHEET_PIECE_MIME,
    width,
    height,
    orientation,
    async take(stored, shape) {
      const left = Math.floor(stored.x / edge);
      const top = Math.floor(stored.y / edge);
      const across = Math.floor((stored.x + stored.w - 1) / edge) - left + 1;
      const down = Math.floor((stored.y + stored.h - 1) / edge) - top + 1;
      const needed = await Promise.all(
        Array.from({ length: across * down }, (_, i) =>
          read((top + Math.floor(i / across)) * columns + left + (i % across))
        )
      );
      // Put side by side as they are read, so what is held is a strip and never the whole region.
      const joined =
        needed.length === 1
          ? sharp(needed[0], { failOn: "error" })
          : sharp(needed, { failOn: "error", join: { across } });
      return pixelsOf(
        shape(joined.extract(rectOf({ ...stored, x: stored.x - left * edge, y: stored.y - top * edge })))
      );
    },
  };
}

function rectOf(box: Box) {
  return { left: box.x, top: box.y, width: box.w, height: box.h };
}

/**
 * One box of a sheet as upright pixels, `shrink` having brought it down on the way where given.
 *
 * The box is taken **before** the EXIF orientation is applied, in the frame the file stores: turning
 * first makes `sharp` hold the whole decoded sheet to turn it (#3573).
 */
async function readBox(
  sheet: OpenSheet,
  box: Box,
  shrink: (pipeline: Sharp, sideways: boolean) => Sharp = (pipeline) => pipeline
): Promise<Pixels> {
  const { orientation } = sheet;
  const taken = await sheet.take(storedBox(box, sheet, orientation), (pipeline) =>
    shrink(pipeline, orientation >= 5)
  );
  if (orientation < 2 || orientation > 8) return taken;
  // A mirror comes before the turn in `sharp`, which is also how the two are put together here.
  const [mirrored, angle] = ORIENTATIONS[orientation];
  const upright = mirrored
    ? await pixelsOf(sharp(taken.data, { raw: taken.raw }).flop())
    : taken;
  return turned(upright, angle);
}

/** What stands each EXIF orientation upright: mirrored left to right first, then turned clockwise. */
const ORIENTATIONS: Record<number, [mirrored: boolean, angle: QuarterTurn]> = {
  2: [true, 0],
  3: [false, 180],
  4: [true, 180],
  5: [true, 270],
  6: [false, 90],
  7: [true, 90],
  8: [false, 270],
};

/** A box of the upright sheet in the frame its file stores. `sheet` is the upright size. */
function storedBox(b: Box, sheet: { width: number; height: number }, orientation: number): Box {
  const right = sheet.width - b.x - b.w;
  const below = sheet.height - b.y - b.h;
  switch (orientation) {
    case 2:
      return { x: right, y: b.y, w: b.w, h: b.h };
    case 3:
      return { x: right, y: below, w: b.w, h: b.h };
    case 4:
      return { x: b.x, y: below, w: b.w, h: b.h };
    case 5:
      return { x: b.y, y: b.x, w: b.h, h: b.w };
    case 6:
      return { x: b.y, y: right, w: b.h, h: b.w };
    case 7:
      return { x: below, y: right, w: b.h, h: b.w };
    case 8:
      return { x: below, y: b.x, w: b.h, h: b.w };
    default:
      return b;
  }
}

async function turned(pixels: Pixels, turn: QuarterTurn): Promise<Pixels> {
  return turn === 0 ? pixels : pixelsOf(sharp(pixels.data, { raw: pixels.raw }).rotate(turn));
}

/**
 * One region of a sheet, at the size it will be displayed — what the editor asks for once it is
 * zoomed past the `view` derivative's own scale (#579).
 *
 * `view` is capped at `FULL_MAX_EDGE` (2500 px) while a 600 dpi card is around 7000, so zooming the
 * view alone magnifies a threefold downscale: a larger blur rather than more stamp. And the review
 * exists to catch the quietest error there is — a box clipping a stamp's perforation by a few
 * pixels — which at fit-to-window on a whole card is invisible. So past that point the visible
 * region comes from the scan at its full size: from its pieces (#3578), and from the retained original
 * where it has none.
 *
 * This is the same `readBox` the cut itself uses, so a region and a crop of the same box show the same
 * place. The one difference is that this one **is** resized — to the pixels the screen has and no more,
 * since the point is what the collector can see, not what the file holds.
 *
 * `turn` is the tile's quarter-turn (#1006): the box is still the sheet's, and the region is turned
 * after it is taken so it lands in the frame the viewer draws the tile in. `renderWidth` is the width
 * of the **turned** region, which is the width the screen has room for.
 */
export async function extractSheetRegion(
  from: Buffer | SheetPieces,
  box: Box,
  renderWidth: number,
  turn: QuarterTurn = 0
): Promise<{ buffer: Buffer; mime: AcceptedMime; width: number; height: number }> {
  const sheet = Buffer.isBuffer(from) ? await openOriginal(from) : openPieces(from);

  const turnedWidth = isSideways(turn) ? box.h : box.w;
  const width = Math.min(renderWidth, turnedWidth);
  // Shrunk as it is read, so the region is never held at the sheet's own size; along the side that
  // becomes the width once the orientation and the turn are applied.
  const region = await readBox(sheet, box, (pipeline, storedSideways) =>
    storedSideways !== isSideways(turn)
      ? pipeline.resize(null, width, { withoutEnlargement: true })
      : pipeline.resize(width, null, { withoutEnlargement: true })
  );
  const upright = await turned(region, turn);
  const out = await sharp(upright.data, { raw: upright.raw })
    .toFormat(formatFor(sheet.mime))
    .toBuffer({ resolveWithObject: true });

  return { buffer: out.data, mime: sheet.mime, width: out.info.width, height: out.info.height };
}

function mimeOf(format: string | undefined): AcceptedMime | null {
  switch (format) {
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    default:
      return null;
  }
}

function formatFor(mime: AcceptedMime): "jpeg" | "png" | "webp" {
  return mime === "image/jpeg" ? "jpeg" : mime === "image/png" ? "png" : "webp";
}
