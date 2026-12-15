import { describe, it } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  closestDuplicate,
  dHashFromGrey,
  fromStoredHash,
  hashDistance,
  lookalikeText,
  lookalikeTiles,
  SHEET_DUPLICATE_MAX_DISTANCE,
  TILE_LOOKALIKE_MAX_DISTANCE,
  toStoredHash,
} from "../../src/lib/perceptual-hash";
import { computeDHash } from "../../src/lib/photos/dhash";

/**
 * Perceptual hashes for card scans (#3273): the dHash itself, the distance, and the two questions
 * asked of them — which tiles of a card look alike, and which earlier scan a new one copies.
 */

/** A deterministic picture: a stamp-like shape on a dark card, drawn from a seed. */
async function picture(seed: number, width = 300, height = 360): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  let s = seed;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      // Large blocks of light and dark, so the shape survives the shrink to 9×8.
      const block = ((Math.floor(x / 40) * 7 + Math.floor(y / 45) * 13 + seed) % 5) * 50;
      const v = Math.min(255, block + ((s >> 16) & 0x0f));
      const i = (y * width + x) * 3;
      raw[i] = v;
      raw[i + 1] = v;
      raw[i + 2] = v;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

describe("dHash (#3273)", () => {
  it("reads a bit per neighbour pair, brighter-left being 1", () => {
    // Every row falls left to right: all 64 bits set.
    const falling = Array.from({ length: 72 }, (_, i) => 255 - (i % 9) * 10);
    assert.equal(dHashFromGrey(falling), (BigInt(1) << BigInt(64)) - BigInt(1));
    // Every row rises: no bit set.
    const rising = Array.from({ length: 72 }, (_, i) => (i % 9) * 10);
    assert.equal(dHashFromGrey(rising), BigInt(0));
    // Equal neighbours are not brighter.
    assert.equal(dHashFromGrey(new Array(72).fill(100)), BigInt(0));
  });

  it("refuses anything but 9×8 pixels", () => {
    assert.throws(() => dHashFromGrey(new Array(64).fill(0), 8, 8));
    assert.throws(() => dHashFromGrey(new Array(10).fill(0)));
  });

  it("counts the bits two hashes differ in, signed or unsigned", () => {
    assert.equal(hashDistance(BigInt(0), BigInt(0)), 0);
    assert.equal(hashDistance(BigInt(0b1011), BigInt(0b0001)), 2);
    const all = (BigInt(1) << BigInt(64)) - BigInt(1);
    assert.equal(hashDistance(BigInt(0), all), 64);
    assert.equal(hashDistance(toStoredHash(all), BigInt(0)), 64);
  });

  it("stores the unsigned hash in a signed bigint and reads it back", () => {
    const high = (BigInt(1) << BigInt(63)) | BigInt(5);
    const stored = toStoredHash(high);
    assert.ok(stored < BigInt(0), "a hash with its top bit set is negative in the column");
    assert.ok(stored >= -(BigInt(1) << BigInt(63)));
    assert.equal(fromStoredHash(stored), high);
    assert.equal(toStoredHash(BigInt(42)), BigInt(42));
  });

  it("gives an identical picture the same hash, and a re-saved, rescaled one a close hash", async () => {
    const a = await picture(1);
    const same = await computeDHash(a);
    assert.equal(await computeDHash(Buffer.from(a)), same, "the same bytes, the same hash");
    // Rotated by 0 — the same orientation — and saved as JPEG at another size.
    const resaved = await sharp(a).rotate(0).resize(220).jpeg({ quality: 70 }).toBuffer();
    assert.ok(
      hashDistance(await computeDHash(resaved), same) <= SHEET_DUPLICATE_MAX_DISTANCE,
      "a re-saved, smaller copy is within the duplicate distance"
    );
  });

  it("puts different pictures far apart", async () => {
    const a = await computeDHash(await picture(1));
    const b = await computeDHash(await picture(4));
    assert.ok(hashDistance(a, b) > TILE_LOOKALIKE_MAX_DISTANCE, `distance ${hashDistance(a, b)}`);
  });

  it("follows the EXIF orientation, as every read of a scan does", async () => {
    const a = await picture(2);
    const upright = await computeDHash(a);
    // Stored turned with an orientation tag that stands it back up.
    const tagged = await sharp(a).rotate(90).withMetadata({ orientation: 8 }).jpeg({ quality: 95 }).toBuffer();
    assert.ok(hashDistance(await computeDHash(tagged), upright) <= SHEET_DUPLICATE_MAX_DISTANCE);
  });
});

describe("lookalike tiles (#3273)", () => {
  const near = BigInt(0b1111_0000);
  const nearToo = BigInt(0b1111_0001);
  const far = (BigInt(1) << BigInt(64)) - BigInt(1);

  it("names each tile's close neighbours by position, both ways", () => {
    const map = lookalikeTiles([
      { id: "a", position: 4, hash: near },
      { id: "b", position: 1, hash: far },
      { id: "c", position: 2, hash: nearToo },
      { id: "d", position: 0, hash: null },
    ]);
    assert.deepEqual(map.get("a"), [2]);
    assert.deepEqual(map.get("c"), [4]);
    assert.equal(map.has("b"), false);
    assert.equal(map.has("d"), false, "a tile with no hash is never named");
  });

  it("lists several in position order", () => {
    const map = lookalikeTiles([
      { id: "a", position: 7, hash: near },
      { id: "b", position: 3, hash: near },
      { id: "c", position: 5, hash: nearToo },
    ]);
    assert.deepEqual(map.get("a"), [3, 5]);
    assert.deepEqual(map.get("b"), [5, 7]);
  });

  it("says it in words, with the strip's tile numbers", () => {
    assert.equal(lookalikeText([2]), "Looks like tile 3");
    assert.equal(lookalikeText([2, 6]), "Looks like tiles 3 and 7");
    assert.equal(lookalikeText([1, 4, 8]), "Looks like tiles 2, 5 and 9");
    assert.equal(lookalikeText([]), "");
  });
});

describe("duplicate scans (#3273)", () => {
  it("finds the closest earlier scan within the distance, the first on a tie", () => {
    const hash = BigInt(0b1010);
    const sheets = [
      { id: "far", hash: (BigInt(1) << BigInt(64)) - BigInt(1) },
      { id: "first", hash: BigInt(0b1011) },
      { id: "second", hash: BigInt(0b1000) },
      { id: "none", hash: null },
    ];
    assert.equal(closestDuplicate(hash, sheets)?.id, "first");
    assert.equal(closestDuplicate(hash, [...sheets, { id: "exact", hash }])?.id, "exact");
    assert.equal(closestDuplicate(hash, [sheets[0], sheets[3]]), null);
  });
});
