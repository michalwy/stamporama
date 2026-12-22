import { freemem } from "node:os";
import sharp, { type Metadata } from "sharp";

// Room for a large decode (#3573).
//
// How much memory a picture takes to decode follows from its pixels and from how its file is
// written, not from its size in megabytes. Most files are read in strips and need next to nothing.
// Three kinds have to be held whole: a **progressive JPEG** (every coefficient of every channel), an
// **interlaced PNG** and any **WebP**. A progressive JPEG of 140 megapixels takes 450 to 850 MB,
// and it may weigh 20 MB on disk. Two of those at once end the process, for everybody who uses it.
//
// So a picture that needs a lot waits for the one before it, and one that would not fit in the
// memory there is gets refused in words, instead of ending the process.

// libvips remembers its last operations, and what it remembers of a decode holds the whole picture:
// after a card was cut stamp by stamp, two and a half gigabytes were still taken (#3573). It counts
// pixels and not a decoder's own memory, so its own limit never sees this. Pictures here are read
// from buffers, which the cache does not find again, so it saved nothing.
sharp.cache(false);

/** A picture that does not fit in this server's memory. The message is for the person. */
export class PictureNeedsTooMuchMemoryError extends Error {}

/** What a file's header says about how it has to be read. */
type Header = Partial<
  Pick<Metadata, "format" | "width" | "height" | "channels" | "depth" | "isProgressive" | "chromaSubsampling">
>;

/** Below this a decode is not worth waiting for: several of them fit beside each other. */
const LARGE_DECODE_BYTES = 64 * 1024 * 1024;

/** Kept free beside the decode itself: the resized pixels, the encoder, and the rest of the app. */
const SPARE_BYTES = 96 * 1024 * 1024;

/**
 * About how much memory reading this picture takes, in bytes, beyond the strips every read needs. An
 * estimate from the header, checked against measured reads: it is there to tell 5 MB from 500.
 */
export function decodeBytes(meta: Header): number {
  const pixels = (meta.width ?? 0) * (meta.height ?? 0);
  const channels = meta.channels ?? 3;
  if (meta.format === "webp") return pixels * 4;
  if (!meta.isProgressive) return 0;
  if (meta.format === "png") return pixels * channels * (meta.depth === "ushort" ? 2 : 1) * 1.25;
  // Two bytes for each coefficient; the colour channels hold a quarter or a half as many when the
  // file stores them smaller.
  const colour = meta.chromaSubsampling?.startsWith("4:2:0")
    ? 0.25
    : meta.chromaSubsampling?.startsWith("4:2:2")
      ? 0.5
      : 1;
  const coefficients = channels >= 3 ? 1 + 2 * colour + (channels - 3) : channels;
  return pixels * coefficients * 2 * 1.1;
}

/** The memory this process can still take: what its container leaves it, or what the machine has. */
function freeBytes(): number {
  // `process.availableMemory()` counts files the system merely keeps at hand as taken, which in a
  // container that has read a lot of photos is nearly everything.
  const limit = process.constrainedMemory();
  const inContainer = limit > 0 ? limit - process.memoryUsage.rss() : Infinity;
  return Math.min(inContainer, freemem());
}

/** The end of the queue of large decodes in this process. */
let lastLarge: Promise<void> = Promise.resolve();

/**
 * Read a picture with room for it: `read` runs at once for one that needs little, and after every
 * other large one for one that needs a lot. Throws {@link PictureNeedsTooMuchMemoryError} when it
 * would not fit. `read` must not ask for room itself: it would wait for its own end.
 */
export async function withDecodeRoom<T>(
  meta: Header,
  read: () => Promise<T>,
  free: () => number = freeBytes
): Promise<T> {
  const needed = decodeBytes(meta);
  if (needed < LARGE_DECODE_BYTES) return read();

  const before = lastLarge;
  let done!: () => void;
  lastLarge = new Promise((resolve) => (done = resolve));
  await before;
  try {
    if (needed + SPARE_BYTES > free()) throw new PictureNeedsTooMuchMemoryError(tooMuch(meta));
    return await read();
  } finally {
    done();
  }
}

/** {@link withDecodeRoom} for a picture whose header has not been read yet. */
export async function withDecodeRoomFor<T>(bytes: Buffer, read: () => Promise<T>): Promise<T> {
  return withDecodeRoom(await sharp(bytes, { limitInputPixels: false }).metadata(), read);
}

function tooMuch(meta: Header): string {
  const megapixels = Math.round(((meta.width ?? 0) * (meta.height ?? 0)) / 1_000_000);
  const [kind, instead] =
    meta.format === "jpeg"
      ? ["a progressive JPEG", "a standard (baseline, not progressive) JPEG"]
      : meta.format === "png"
        ? ["an interlaced PNG", "a PNG without interlacing"]
        : ["a WebP", "a JPEG"];
  return (
    `This picture is ${kind} of ${megapixels} megapixels, and reading it takes more memory than the ` +
    `server has free. Save it as ${instead}, or make it smaller, and upload it again.`
  );
}
