import { crc32 } from "node:zlib";

// What a picture's file says beside the picture (#3800): where and when it was taken, with what
// device, who edited it, a smaller copy of it from before it was cropped. Taken out of the file
// **without decoding it**, so the picture itself is the same bytes as before and loses nothing.
// Pure: no I/O.
//
// **What stays is named, and everything else goes**, so a kind of data nobody thought of goes too:
// the picture, its colours (an ICC profile, a PNG's colour chunks, Adobe's colour marker), its
// density, and which way up it is. The last one lives in the EXIF block with all the rest, so a
// block is written that says only that.

/** The picture formats {@link withoutHiddenData} reads. */
export type PictureMime = "image/jpeg" | "image/png" | "image/webp";

/**
 * The same picture without its hidden data. `orientation` is the EXIF orientation its file has
 * (1 to 8), as `sharp` reads it. Answers `bytes` itself when there was nothing to take out.
 */
export function withoutHiddenData(bytes: Buffer, mime: PictureMime, orientation: number | undefined): Buffer {
  const exif = orientation && orientation > 1 && orientation <= 8 ? orientationOnly(orientation) : null;
  if (mime === "image/jpeg") return jpeg(bytes, exif);
  if (mime === "image/png") return png(bytes, exif);
  return webp(bytes, exif);
}

/** An EXIF block (a TIFF header and one directory) with the orientation in it and nothing else. */
function orientationOnly(orientation: number): Buffer {
  const block = Buffer.alloc(26);
  block.write("MM\0*", 0, "latin1");
  block.writeUInt32BE(8, 4); // where the directory starts
  block.writeUInt16BE(1, 8); // one entry: Orientation, a SHORT, one of them
  block.writeUInt16BE(0x0112, 10);
  block.writeUInt16BE(3, 12);
  block.writeUInt32BE(1, 14);
  block.writeUInt16BE(orientation, 18);
  return block;
}

/** The pieces a file is put together from again; neighbours of the source are kept as one. */
class Pieces {
  private readonly pieces: (Buffer | { start: number; end: number })[] = [];
  constructor(private readonly source: Buffer) {}

  keep(start: number, end: number): void {
    const last = this.pieces.at(-1);
    if (last && !Buffer.isBuffer(last) && last.end === start) last.end = end;
    else this.pieces.push({ start, end });
  }

  add(bytes: Buffer): void {
    this.pieces.push(bytes);
  }

  /** The source itself when all of it was kept: a large file is not copied for nothing. */
  join(): Buffer {
    const [only] = this.pieces;
    if (this.pieces.length === 1 && !Buffer.isBuffer(only) && only.start === 0 && only.end >= this.source.length) {
      return this.source;
    }
    return Buffer.concat(
      this.pieces.map((piece) => (Buffer.isBuffer(piece) ? piece : this.source.subarray(piece.start, piece.end)))
    );
  }
}

const startsWith = (bytes: Buffer, at: number, text: string) =>
  bytes.toString("latin1", at, at + text.length) === text;

// A JPEG is a run of segments (`FF`, a marker, a length) with the picture's own data after each
// `SOS`. The app segments and the comment are where everything but the picture is. **It ends at its
// end marker**: phones append more behind it — a second picture with an EXIF block of its own, a
// short film — and none of that is the picture.
function jpeg(bytes: Buffer, exif: Buffer | null): Buffer {
  const SOI = 2;
  const pieces = new Pieces(bytes);
  pieces.keep(0, SOI);
  let orientation = exif;
  const addOrientation = () => {
    if (!orientation) return;
    const head = Buffer.from("\xff\xe1\0\0Exif\0\0", "latin1");
    head.writeUInt16BE(head.length - 2 + orientation.length, 2);
    pieces.add(Buffer.concat([head, orientation]));
    orientation = null;
  };

  let at = SOI;
  while (at < bytes.length) {
    // To the next marker. What lies between two is picture data after an `SOS`, where `FF 00` is a
    // plain byte and `FF D0` to `FF D7` are part of it; a marker may have more `FF` in front of it.
    const from = at;
    at = bytes.indexOf(0xff, at);
    while (at !== -1 && at + 1 < bytes.length) {
      const next = bytes[at + 1];
      if (next === 0xff) at += 1;
      else if (next === 0 || (next >= 0xd0 && next <= 0xd7)) at = bytes.indexOf(0xff, at + 2);
      else break;
    }
    if (at === -1 || at + 1 >= bytes.length) {
      pieces.keep(from, bytes.length); // cut short: no end marker
      break;
    }
    if (at > from) pieces.keep(from, at);

    const marker = bytes[at + 1];
    if (marker === 0xd9) {
      addOrientation();
      pieces.keep(at, at + 2);
      break;
    }
    const end = at + 2 + (at + 3 < bytes.length ? bytes.readUInt16BE(at + 2) : 0);
    const data = at + 4;
    if (marker === 0xe0 && startsWith(bytes, data, "JFIF\0")) {
      // Density, and room for a thumbnail, which goes.
      if (end === data + 14) pieces.keep(at, end);
      else pieces.add(jfifWithoutThumbnail(bytes.subarray(data, data + 12)));
    } else {
      addOrientation();
      const application = marker >= 0xe0 && marker <= 0xef;
      const colour =
        (marker === 0xe2 && startsWith(bytes, data, "ICC_PROFILE\0")) ||
        (marker === 0xee && startsWith(bytes, data, "Adobe"));
      if (colour || (!application && marker !== 0xfe)) pieces.keep(at, end);
    }
    at = end;
  }
  return pieces.join();
}

function jfifWithoutThumbnail(upToDensity: Buffer): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xe0, 0, 16]), upToDensity, Buffer.from([0, 0])]);
}

/** The chunks of a PNG that say how it looks, beside those without which there is no picture. */
const PNG_LOOKS = new Set([
  ...["tRNS", "cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "cICP", "mDCV", "cLLI", "sPLT", "hIST"], // colour, transparency
  ...["pHYs", "bKGD"], // the density, and what it is shown on
  ...["acTL", "fcTL", "fdAT"], // an animation's frames
]);

// A PNG is a signature and a run of chunks (a length, a name, the data, a checksum), up to `IEND`.
// A name that starts with a capital is a part the picture cannot be read without.
function png(bytes: Buffer, exif: Buffer | null): Buffer {
  const pieces = new Pieces(bytes);
  let at = 8;
  pieces.keep(0, at);
  while (at + 8 <= bytes.length) {
    const end = at + 12 + bytes.readUInt32BE(at);
    const name = bytes.toString("latin1", at + 4, at + 8);
    if (/^[A-Z]/.test(name) || PNG_LOOKS.has(name)) pieces.keep(at, end);
    if (name === "IHDR" && exif) pieces.add(pngChunk("eXIf", exif));
    at = end;
    if (name === "IEND") break;
  }
  return pieces.join();
}

function pngChunk(name: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(name, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}

const WEBP_PICTURE = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);
/** What a WebP's `VP8X` chunk says the file holds. */
const WEBP_HAS_EXIF = 0x08;
const WEBP_HAS_XMP = 0x04;

// A WebP is `RIFF`, a length, `WEBP` and a run of chunks (a name, a length, the data, padded to an
// even length). `VP8X`, where there is one, lists what the others are.
function webp(bytes: Buffer, exif: Buffer | null): Buffer {
  const pieces = new Pieces(bytes);
  const fileEnd = Math.min(bytes.length, 8 + bytes.readUInt32LE(4));
  let length = 4; // `WEBP`
  let changed = fileEnd < bytes.length;
  const chunks: { start: number; end: number; name: string }[] = [];
  for (let at = 12; at + 8 <= fileEnd; ) {
    const size = bytes.readUInt32LE(at + 4);
    const end = Math.min(fileEnd, at + 8 + size + (size % 2));
    const name = bytes.toString("latin1", at, at + 4);
    if (WEBP_PICTURE.has(name)) {
      chunks.push({ start: at, end, name });
      length += end - at;
    } else changed = true;
    at = end;
  }
  if (!changed) return bytes;

  const orientation = exif && chunks.some(({ name }) => name === "VP8X") ? riffChunk("EXIF", exif) : null;
  const head = Buffer.from(bytes.subarray(0, 12));
  head.writeUInt32LE(length + (orientation?.length ?? 0), 4);
  pieces.add(head);
  for (const { start, end, name } of chunks) {
    if (name !== "VP8X") {
      pieces.keep(start, end);
      continue;
    }
    const says = Buffer.from(bytes.subarray(start, end));
    says[8] = (says[8] & ~(WEBP_HAS_EXIF | WEBP_HAS_XMP)) | (orientation ? WEBP_HAS_EXIF : 0);
    pieces.add(says);
  }
  if (orientation) pieces.add(orientation);
  return pieces.join();
}

function riffChunk(name: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(name, 0, "latin1");
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data]); // an even length: no padding
}
