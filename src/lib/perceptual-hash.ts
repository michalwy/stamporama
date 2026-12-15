import { scanTileNumber } from "./scan-batch-label";

/**
 * Perceptual hashes for card scans (#3273) — the pure half: building a dHash from a 9×8 grey
 * picture, the distance between two hashes, and the two questions the app asks of them.
 *
 * **dHash** (difference hash): the picture is shrunk to 9×8 grey pixels, and each of the 64 bits says
 * whether a pixel is brighter than its right-hand neighbour. Shrinking throws away everything but
 * the broad shape, so the same picture saved again, scaled or lightly recompressed keeps its hash or
 * moves a few bits, while a different picture lands about half the bits away. The distance is the
 * number of bits that differ (Hamming distance).
 *
 * Grey only, by design: a definitive series printed in several colours from one design hashes
 * alike, which is why a close tile is only ever a *hint* ("looks like tile 3") and never an action.
 * Nothing here groups, identifies or blocks (the app's "suggest, never pick" rule).
 *
 * Stored in PostgreSQL's `bigint`, which is signed: {@link toStoredHash} and {@link fromStoredHash}
 * move between the unsigned 64-bit value computed here and the signed one the column holds.
 */

/** The shrunk picture a dHash is read from: one column more than bits in a row. */
export const DHASH_WIDTH = 9;
export const DHASH_HEIGHT = 8;

/**
 * How close two tiles of one card must be to be drawn with *looks like tile N* (#3273). Two crops of
 * the same stamp are cut by hand or by detection with slightly different margins of black card,
 * which moves some bits; two different stamps sit around 32 bits apart. Ten is the usual "similar"
 * cut-off for a 64-bit dHash.
 */
export const TILE_LOOKALIKE_MAX_DISTANCE = 10;

/**
 * How close a scan added must be to one already uploaded to be held as a possible duplicate
 * (#3273). Stricter than the tiles' — a re-uploaded file is the same picture, nearly bit for bit,
 * while two different stockbook cards are both mostly black with stamps in rows, and a warning that
 * fires on every card of a stockbook would be one the collector learns to click past.
 */
export const SHEET_DUPLICATE_MAX_DISTANCE = 4;

const MASK_64 = (BigInt(1) << BigInt(64)) - BigInt(1);

/**
 * The dHash of a 9×8 grey picture, row by row, given as `width × height` single-channel values.
 * Bit order: the first row's first comparison is the most significant bit. Returns the unsigned
 * 64-bit value.
 */
export function dHashFromGrey(
  pixels: ArrayLike<number>,
  width: number = DHASH_WIDTH,
  height: number = DHASH_HEIGHT
): bigint {
  if (width !== DHASH_WIDTH || height !== DHASH_HEIGHT || pixels.length < width * height) {
    throw new Error(`A dHash is read from ${DHASH_WIDTH}×${DHASH_HEIGHT} grey pixels.`);
  }
  let hash = BigInt(0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width - 1; x++) {
      const left = pixels[y * width + x];
      const right = pixels[y * width + x + 1];
      hash = (hash << BigInt(1)) | (left > right ? BigInt(1) : BigInt(0));
    }
  }
  return hash & MASK_64;
}

/** The number of bits two hashes differ in, 0 to 64. Signed and unsigned forms compare alike. */
export function hashDistance(a: bigint, b: bigint): number {
  let x = (a ^ b) & MASK_64;
  let count = 0;
  while (x !== BigInt(0)) {
    x &= x - BigInt(1);
    count++;
  }
  return count;
}

/** The unsigned hash as PostgreSQL's signed `bigint` holds it. */
export function toStoredHash(hash: bigint): bigint {
  return BigInt.asIntN(64, hash);
}

/** A stored (signed) hash back as the unsigned value. */
export function fromStoredHash(stored: bigint): bigint {
  return BigInt.asUintN(64, stored);
}

/**
 * The tiles of one card that look like each other (#3273): for each tile with a hash, the positions
 * of the **other** tiles within {@link TILE_LOOKALIKE_MAX_DISTANCE}, in position order. A tile with
 * no lookalike is absent from the map. Only the tiles handed in are compared — the caller decides
 * which ones may carry the hint (the ones still to be identified).
 */
export function lookalikeTiles(
  tiles: readonly { id: string; position: number; hash: bigint | null }[],
  maxDistance: number = TILE_LOOKALIKE_MAX_DISTANCE
): Map<string, number[]> {
  const hashed = tiles.filter((t): t is { id: string; position: number; hash: bigint } => t.hash != null);
  const out = new Map<string, number[]>();
  for (let i = 0; i < hashed.length; i++) {
    for (let j = i + 1; j < hashed.length; j++) {
      if (hashDistance(hashed[i].hash, hashed[j].hash) > maxDistance) continue;
      const a = out.get(hashed[i].id) ?? [];
      a.push(hashed[j].position);
      out.set(hashed[i].id, a);
      const b = out.get(hashed[j].id) ?? [];
      b.push(hashed[i].position);
      out.set(hashed[j].id, b);
    }
  }
  for (const positions of out.values()) positions.sort((x, y) => x - y);
  return out;
}

/**
 * The scan already uploaded that a new one most looks like (#3273), or null when none is within
 * {@link SHEET_DUPLICATE_MAX_DISTANCE}. The closest wins; on a tie, the first one given (the caller
 * orders them oldest first, so the warning names where the card first went).
 */
export function closestDuplicate<T extends { hash: bigint | null }>(
  hash: bigint,
  sheets: readonly T[],
  maxDistance: number = SHEET_DUPLICATE_MAX_DISTANCE
): T | null {
  let best: T | null = null;
  let bestDistance = maxDistance + 1;
  for (const sheet of sheets) {
    if (sheet.hash == null) continue;
    const d = hashDistance(hash, sheet.hash);
    if (d < bestDistance) {
      best = sheet;
      bestDistance = d;
    }
  }
  return best;
}

/** *Looks like tile 3*, *Looks like tiles 3 and 7*, *Looks like tiles 2, 5 and 9* — tile numbers
 * as the strip shows them ({@link scanTileNumber}). */
export function lookalikeText(positions: readonly number[]): string {
  const numbers = positions.map((p) => String(scanTileNumber(p)));
  if (numbers.length === 0) return "";
  if (numbers.length === 1) return `Looks like tile ${numbers[0]}`;
  return `Looks like tiles ${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;
}
