import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import { withoutHiddenData, type PictureMime } from "../../src/lib/photos/hidden-data";

// What a picture's file says beside the picture is taken out of the file, and the picture stays the
// same to the byte (#3800). Each case looks for the words in the bytes themselves, since a reader
// that does not know a block would not report it.

const SECRET = "HIDDEN";
const XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description>${SECRET}</rdf:Description></rdf:RDF></x:xmpmeta>`;

const FORMATS: { mime: PictureMime; format: "jpeg" | "png" | "webp"; options: object }[] = [
  { mime: "image/jpeg", format: "jpeg", options: {} },
  { mime: "image/jpeg", format: "jpeg", options: { progressive: true } },
  { mime: "image/jpeg", format: "jpeg", options: { mozjpeg: true, chromaSubsampling: "4:4:4" } },
  { mime: "image/png", format: "png", options: {} },
  { mime: "image/webp", format: "webp", options: {} },
  { mime: "image/webp", format: "webp", options: { lossless: true } },
];

/** A picture no two corners of which are alike, so a turn shows. */
function drawing() {
  const [width, height] = [96, 64];
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set([x * 2, y * 3, (x * y) % 251], (y * width + x) * 3);
  }
  return sharp(data, { raw: { width, height, channels: 3 } });
}

/** As a phone writes it: a place, a device, a date, an XMP block, a colour profile, a turn. */
function photo(format: "jpeg" | "png" | "webp", options: object, orientation: number): Promise<Buffer> {
  return drawing()
    .withIccProfile("p3")
    .withXmp(XMP)
    .withExif({
      IFD0: { Make: SECRET, Model: SECRET, Orientation: String(orientation) },
      IFD2: { DateTimeOriginal: "2027:01:02 10:00:00", UserComment: SECRET },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "52/1 13/1 47/1", GPSLongitudeRef: "E", GPSLongitude: "21/1 0/1 42/1" },
    })
    .withMetadata({ orientation })
    .toFormat(format, options)
    .toBuffer();
}

/** What is seen: the pixels the right way up, and the profile they are read with. */
async function look(bytes: Buffer) {
  const { data, info } = await sharp(bytes, { failOn: "warning" }).rotate().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, icc: (await sharp(bytes).metadata()).icc };
}

const strip = async (bytes: Buffer, mime: PictureMime) =>
  withoutHiddenData(bytes, mime, (await sharp(bytes).metadata()).orientation);

const says = (bytes: Buffer, text: string) => bytes.includes(Buffer.from(text, "latin1"));

const segment = (marker: number, data: Buffer) => {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, data]);
};

const pngChunk = (name: string, data: Buffer) => {
  const named = Buffer.concat([Buffer.from(name, "latin1"), data]);
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(named));
  return Buffer.concat([length, named, sum]);
};

describe("a picture's hidden data (#3800)", () => {
  for (const { mime, format, options } of FORMATS) {
    it(`goes from a ${format} ${JSON.stringify(options)}, and the picture looks the same`, async () => {
      for (const orientation of [1, 3, 6, 8]) {
        const source = await photo(format, options, orientation);
        const had = await sharp(source).metadata();
        assert.ok(had.exif && had.xmp && had.icc && says(source, SECRET), "the source has all of it");
        assert.equal(had.orientation, orientation);

        const stripped = await strip(source, mime);
        const has = await sharp(stripped).metadata();
        assert.equal(says(stripped, SECRET), false, "no device, no note");
        assert.equal(says(stripped, "2027:01:02"), false, "no date");
        assert.equal(has.xmp, undefined);
        assert.equal(has.orientation ?? 1, orientation);
        // The block that says which way up it is has room for nothing else.
        if (orientation === 1) assert.equal(has.exif, undefined);
        else assert.ok(has.exif!.length <= 32, String(has.exif!.length));
        assert.deepEqual(await look(stripped), await look(source));

        assert.equal(await strip(stripped, mime).then((again) => again.equals(stripped)), true, "a second time changes nothing");
      }
    });
  }

  it("goes from wherever else a JPEG keeps it, and what follows the picture goes too", async () => {
    const plain = await drawing().jpeg({ progressive: true }).toBuffer();
    const scan = plain.lastIndexOf(Buffer.from([0xff, 0xda]));
    const second = await photo("jpeg", {}, 6);
    const source = Buffer.concat([
      plain.subarray(0, 2),
      segment(0xe0, Buffer.concat([Buffer.from("JFXX\0\x10" + SECRET, "latin1")])),
      segment(0xe2, Buffer.from("MPF\0" + SECRET, "latin1")),
      segment(0xed, Buffer.from("Photoshop 3.0\0" + SECRET, "latin1")),
      segment(0xfe, Buffer.from(SECRET, "latin1")),
      plain.subarray(2, scan),
      segment(0xfe, Buffer.from(SECRET, "latin1")), // between two scans
      plain.subarray(scan),
      second, // as phones append a gain map or a film
    ]);
    const stripped = await strip(source, "image/jpeg");
    assert.ok(stripped.equals(plain), "the picture without any of it, to the byte");
  });

  it("goes from the thumbnail in a JPEG's JFIF header", async () => {
    const made = await drawing().jpeg().toBuffer();
    const rest = made.subarray(made.indexOf(Buffer.from([0xff, 0xdb]))); // from the first table on
    const jfif = (thumbnail: number[]) =>
      segment(0xe0, Buffer.from([...Buffer.from("JFIF\0"), 1, 1, 1, 1, 44, 1, 44, ...thumbnail])); // 300 dots an inch
    const plain = Buffer.concat([made.subarray(0, 2), jfif([0, 0]), rest]);
    const source = Buffer.concat([made.subarray(0, 2), jfif([2, 1, ...Buffer.from(SECRET)]), rest]); // two pixels
    const stripped = await strip(source, "image/jpeg");
    assert.ok(stripped.equals(plain), "the picture without it, to the byte");
    assert.equal((await sharp(stripped).metadata()).density, 300, "the density stays");
  });

  it("goes from a PNG's texts, its date and what follows its end", async () => {
    const plain = await drawing().ensureAlpha(0.5).png({ palette: true }).toBuffer();
    const end = plain.length - 12;
    const source = Buffer.concat([
      plain.subarray(0, end),
      pngChunk("tEXt", Buffer.from(`Author\0${SECRET}`, "latin1")),
      pngChunk("iTXt", Buffer.from(`Comment\0\0\0\0\0${SECRET}`, "latin1")),
      pngChunk("tIME", Buffer.from([7, 235, 1, 2, 10, 0, 0])),
      pngChunk("prVt", Buffer.from(SECRET)), // a kind nobody here has heard of
      plain.subarray(end),
      Buffer.from(SECRET),
    ]);
    assert.ok((await strip(source, "image/png")).equals(plain), "the picture without any of it, to the byte");
  });

  it("goes from an animated WebP, which still moves", async () => {
    const frames = await sharp(Buffer.alloc(40 * 80 * 3, 90), { raw: { width: 40, height: 80, channels: 3, pageHeight: 40 } })
      .composite([{ input: { create: { width: 40, height: 40, channels: 3, background: "red" } }, top: 40, left: 0 }])
      .withExif({ IFD0: { Make: SECRET } })
      .webp({ loop: 0, delay: [100, 100] })
      .toBuffer();
    const source = Buffer.concat([frames, Buffer.from(SECRET)]);
    assert.equal((await sharp(frames, { animated: true }).metadata()).pages, 2);
    const stripped = await strip(source, "image/webp");
    assert.equal(says(stripped, SECRET), false);
    assert.equal(stripped.readUInt32LE(4), stripped.length - 8, "the file says its own length");
    assert.equal((await sharp(stripped, { animated: true }).metadata()).pages, 2);
  });

  it("leaves a picture that has none as it is, without copying it", async () => {
    for (const [mime, bytes] of [
      ["image/jpeg", await drawing().jpeg().toBuffer()],
      ["image/png", await drawing().png().toBuffer()],
      ["image/webp", await drawing().webp().toBuffer()],
    ] as const) {
      assert.equal(await strip(bytes, mime), bytes, mime);
    }
  });

  it("ends on a file cut short or made of nonsense", () => {
    const nonsense = Buffer.alloc(64, 0xff);
    for (const mime of ["image/jpeg", "image/png", "image/webp"] as const) {
      for (let length = 12; length <= nonsense.length; length++) withoutHiddenData(nonsense.subarray(0, length), mime, 6);
      withoutHiddenData(Buffer.alloc(64), mime, 6);
    }
  });
});
