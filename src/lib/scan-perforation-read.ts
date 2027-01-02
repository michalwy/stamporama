import "server-only";
import sharp from "sharp";
import { readPerforation } from "./scan-perforation";
import { MM_PER_INCH, type ScanScale } from "./scan-measure";
import { picturePixelsPerMm, storedPerforation, type StoredPerforation } from "./tile-perforation";

/**
 * A tile picture's perforation (#3805), read with `sharp`: the server half of `scan-perforation.ts`.
 *
 * The stored crop is what it reads, as the perceptual hash does. That picture may be smaller than the
 * part of the scan it shows (an oversized piece is capped), so its pixels per millimetre come from the
 * **stated** resolution of the scan and the size of the crop in the scan's pixels, never from the
 * picture itself.
 */

/** What the picture is reduced to before it is read. Every figure is the same at 200 and at 600 dpi;
 * this keeps the work to a few milliseconds a tile. */
const READ_DPI = 400;

/** Below this a hole is a handful of pixels, and a picture that coarse is not read. */
const MIN_READ_DPI = 180;

/**
 * Read one front picture. `scan` is the size of what it shows **in the scan's pixels** and `dpi` the
 * scan's stated scale, both in the picture's own frame (`turnedSize`, `scaleForTurn`).
 */
export async function readPicturePerforation(
  picture: Buffer,
  scan: { readonly width: number; readonly height: number },
  dpi: ScanScale
): Promise<StoredPerforation> {
  const image = sharp(picture, { failOn: "error" });
  const { width, height } = await image.metadata();
  const own = {
    x: picturePixelsPerMm(dpi.x, width, scan.width) * MM_PER_INCH,
    y: picturePixelsPerMm(dpi.y, height, scan.height) * MM_PER_INCH,
  };
  if (Math.min(own.x, own.y) < MIN_READ_DPI) return storedPerforation(dpi, null);

  const { data, info } = await image
    .removeAlpha()
    .toColourspace("srgb")
    .resize(
      Math.round(width * Math.min(1, READ_DPI / own.x)),
      Math.round(height * Math.min(1, READ_DPI / own.y)),
      { fit: "fill" }
    )
    .raw()
    .toBuffer({ resolveWithObject: true });
  const sides = readPerforation(
    { data, width: info.width, height: info.height, channels: info.channels },
    {
      x: picturePixelsPerMm(dpi.x, info.width, scan.width),
      y: picturePixelsPerMm(dpi.y, info.height, scan.height),
    }
  );
  return storedPerforation(dpi, sides);
}
