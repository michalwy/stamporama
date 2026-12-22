import { describe, it } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { decodeBytes, PictureNeedsTooMuchMemoryError, withDecodeRoom } from "../../src/lib/photos/decode-room";

const MB = 1024 * 1024;
const large = { format: "jpeg", width: 10_000, height: 14_000, channels: 3, isProgressive: true, chromaSubsampling: "4:2:0" } as const;
const plenty = () => 100_000 * MB;

async function header(options: { progressive: boolean; format: "jpeg" | "png" | "webp" }) {
  const image = sharp({ create: { width: 200, height: 100, channels: 3, background: "#445566" } });
  const file =
    options.format === "webp" ? image.webp() : image.toFormat(options.format, { progressive: options.progressive });
  return sharp(await file.toBuffer()).metadata();
}

describe("decodeBytes", () => {
  it("counts only files that have to be held whole", async () => {
    assert.equal(decodeBytes(await header({ format: "jpeg", progressive: false })), 0);
    assert.equal(decodeBytes(await header({ format: "png", progressive: false })), 0);
    assert.ok(decodeBytes(await header({ format: "jpeg", progressive: true })) > 200 * 100 * 2);
    assert.ok(decodeBytes(await header({ format: "png", progressive: true })) > 200 * 100 * 3);
    assert.equal(decodeBytes(await header({ format: "webp", progressive: false })), 200 * 100 * 4);
  });

  it("is near what a progressive JPEG of 140 megapixels was measured to take", () => {
    const halfColour = decodeBytes(large) / MB;
    const fullColour = decodeBytes({ ...large, chromaSubsampling: "4:4:4" }) / MB;
    assert.ok(halfColour > 400 && halfColour < 550, String(halfColour));
    assert.ok(fullColour > 800 && fullColour < 1000, String(fullColour));
  });
});

describe("withDecodeRoom", () => {
  it("runs large decodes one at a time and lets small ones pass", async () => {
    const order: string[] = [];
    let finish!: () => void;
    const first = withDecodeRoom(large, () => new Promise<void>((resolve) => (finish = resolve)), plenty);
    const second = withDecodeRoom(large, async () => void order.push("large"), plenty);
    await withDecodeRoom({ ...large, isProgressive: false }, async () => void order.push("small"), plenty);
    assert.deepEqual(order, ["small"]);
    finish();
    await Promise.all([first, second]);
    assert.deepEqual(order, ["small", "large"]);
  });

  it("refuses in words what would not fit, and goes on with the next one", async () => {
    await assert.rejects(
      withDecodeRoom(large, async () => assert.fail("must not be read"), () => 500 * MB),
      (err: Error) => err instanceof PictureNeedsTooMuchMemoryError && /progressive JPEG of 140 megapixels/.test(err.message)
    );
    await assert.rejects(withDecodeRoom(large, async () => Promise.reject(new Error("broken file")), plenty), /broken file/);
    assert.equal(await withDecodeRoom(large, async () => "read", plenty), "read");
  });
});
