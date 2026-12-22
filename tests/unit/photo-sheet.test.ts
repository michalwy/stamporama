import { describe, it } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { cutSheet, extractSheetRegion, stripsOf } from "../../src/lib/photos/sheet";

/** A card with one distinctly coloured patch on it, so a crop can be checked by its colour rather
 * than by trusting the numbers that produced it. */
async function cardWithPatch(): Promise<Buffer> {
  const patch = await sharp({
    create: { width: 80, height: 60, channels: 3, background: { r: 220, g: 30, b: 30 } },
  })
    .png()
    .toBuffer();
  return sharp({
    create: { width: 400, height: 200, channels: 3, background: { r: 20, g: 20, b: 20 } },
  })
    .composite([{ input: patch, left: 100, top: 50 }])
    .png()
    .toBuffer();
}

const PATCH = { x: 100, y: 50, w: 80, h: 60 };

describe("extractSheetRegion", () => {
  it("returns the region asked for, at the width asked for", async () => {
    const region = await extractSheetRegion(await cardWithPatch(), PATCH, 40);
    assert.equal(region.width, 40);
    assert.equal(region.height, 30);
    // The patch's colour and nothing of the near-black card around it. `dominant` is binned, so it
    // is compared loosely — the point is *which* part of the card came back, not its exact value.
    const { dominant } = await sharp(region.buffer).stats();
    assert.ok(dominant.r > 200 && dominant.g < 60 && dominant.b < 60, JSON.stringify(dominant));
  });

  it("does not enlarge — a request for more pixels than the original holds is capped by it", async () => {
    const region = await extractSheetRegion(await cardWithPatch(), PATCH, 4000);
    assert.equal(region.width, PATCH.w);
    assert.equal(region.height, PATCH.h);
  });

  it("is the same pixels the cut itself would take", async () => {
    // The point of serving detail from the original: what the collector zooms into has to be what
    // `extract` will hand `processImage` when the cut is committed, not a near neighbour of it.
    const card = await cardWithPatch();
    const [region, crops] = await Promise.all([
      extractSheetRegion(card, PATCH, PATCH.w),
      cutSheet(card, [PATCH]),
    ]);
    assert.deepEqual(crops[0].original, { width: PATCH.w, height: PATCH.h });
    const [a, b] = await Promise.all([
      sharp(region.buffer).raw().toBuffer(),
      // The crop's `full` derivative: PNG and well under the pipeline's cap, so it is these very
      // pixels re-encoded losslessly rather than a resample of them.
      sharp(crops[0].full.buffer).raw().toBuffer(),
    ]);
    assert.deepEqual(a, b);
  });
});

/** A sheet of noise in smooth blobs, so every place on it looks different, stored under `orientation`. */
async function orientedCard(orientation: number, format: "png" | "jpeg" = "png"): Promise<Buffer> {
  const grain = await sharp({
    create: { width: 40, height: 28, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 60 } },
  })
    .png()
    .toBuffer();
  return sharp(await sharp(grain).resize(400, 280).png().toBuffer())
    .withMetadata({ orientation })
    .toFormat(format)
    .toBuffer();
}

describe("cutting a sheet with an EXIF orientation (#3573)", () => {
  for (let orientation = 1; orientation <= 8; orientation++) {
    it(`takes the box from the upright sheet at orientation ${orientation}`, async () => {
      const card = await orientedCard(orientation);
      // Upright first, by sharp itself, then the box: what the cut must be the same as.
      const upright = sharp(await sharp(card).rotate().png().toBuffer());
      const boxes = [
        { x: 30, y: 20, w: 90, h: 50 },
        { x: 150, y: 35, w: 70, h: 60 },
        { x: 10, y: 180, w: 60, h: 45 },
      ];
      for (const turn of [0, 90] as const) {
        const crops = await cutSheet(card, boxes, turn);
        for (const [i, b] of boxes.entries()) {
          const box = await upright.clone().extract({ left: b.x, top: b.y, width: b.w, height: b.h }).png().toBuffer();
          const expected = await sharp(box).rotate(turn).raw().toBuffer();
          assert.deepEqual(await sharp(crops[i].full.buffer).raw().toBuffer(), expected, `box ${i}, turn ${turn}`);
          assert.deepEqual(crops[i].original, turn === 0 ? { width: b.w, height: b.h } : { width: b.h, height: b.w });
          const region = await extractSheetRegion(card, b, 10_000, turn);
          assert.deepEqual(await sharp(region.buffer).raw().toBuffer(), expected, `region ${i}, turn ${turn}`);
        }
      }
    });
  }

  it("gives a region the width asked for after it is turned", async () => {
    for (const orientation of [1, 6]) {
      const region = await extractSheetRegion(await orientedCard(orientation), { x: 20, y: 20, w: 100, h: 60 }, 30, 90);
      assert.deepEqual([region.width, region.height], [30, 50], `orientation ${orientation}`);
    }
  });
});

describe("stripsOf", () => {
  it("reads neighbours together and keeps every box's place in the order given", () => {
    const boxes = [
      { x: 0, y: 5000, w: 1000, h: 1000 },
      { x: 0, y: 0, w: 1000, h: 1000 },
      { x: 5000, y: 10, w: 1000, h: 1000 },
    ];
    assert.deepEqual(stripsOf(boxes), [
      { area: { x: 0, y: 0, w: 6000, h: 1010 }, members: [1, 2] },
      { area: { x: 0, y: 5000, w: 1000, h: 1000 }, members: [0] },
    ]);
  });
});
