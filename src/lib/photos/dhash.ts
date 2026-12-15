import sharp from "sharp";
import { DHASH_HEIGHT, DHASH_WIDTH, dHashFromGrey } from "../perceptual-hash";

/**
 * The dHash of a picture (#3273), read with `sharp` — the server half of `perceptual-hash.ts`.
 *
 * EXIF orientation is applied first (`.rotate()`), as every read of a sheet or a crop does, so a
 * picture and the same picture saved upright hash alike. Transparency is dropped and the rest is
 * shrunk to 9×8 grey pixels, ignoring the aspect ratio: the hash compares shapes, not sizes.
 *
 * Handed a `view` derivative or a tile's stored crop, never a 200 MB original: the answer is the
 * same after a downscale, and the decode is the expensive part.
 */
export async function computeDHash(input: Buffer | string): Promise<bigint> {
  const { data, info } = await sharp(input, { failOn: "error" })
    .rotate()
    .removeAlpha()
    .greyscale()
    .resize(DHASH_WIDTH, DHASH_HEIGHT, { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const channels = info.channels;
  const grey =
    channels === 1
      ? data
      : Uint8Array.from({ length: DHASH_WIDTH * DHASH_HEIGHT }, (_, i) => data[i * channels]);
  return dHashFromGrey(grey);
}
