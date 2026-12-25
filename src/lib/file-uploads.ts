import "server-only";
import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import { PICTURE_HEAD_BYTES, pictureMimeOf } from "./photos/picture-mime";
import { isAcceptedMime, MAX_UPLOAD_BYTES } from "./photos/process";
import {
  getActiveStorage,
  getStorage,
  stagingPrefix,
  variantKey,
  type HeldPart,
  type PartUploads,
} from "./storage";
import { chunkCount, chunkRange } from "./upload-chunk-rules";
import { logWarning } from "./platform/server-log";

/**
 * A file the browser sends to storage by itself (#3579; ADR-0099 decision 6, ADR-0011 §14).
 *
 * The app decides who may send what and where it goes, and never has the bytes in hand where the storage has
 * addresses of its own to give. The browser asks which parts are missing ({@link missingParts}), sends those,
 * asks again about any that failed, and says when it is done; then the storage is asked what it holds, and
 * only a file that is there whole is put together ({@link completeFile}).
 *
 * **What is there is asked of the storage and written down nowhere.** So several parts may arrive at once and
 * in any order, one whose answer was lost is not sent twice, and an upload is taken up again by asking.
 *
 * A photo and a card scan are each a row of their own (`photo_upload`, `scan_upload`), which says what
 * becomes of the file; the file is at the same place for both, under the prefix of unsaved uploads. This
 * module is what they have in common. `browser-uploads.ts` is what the browser asks, and `scan-uploads.ts`
 * the card scan's side of it.
 */

/** What a row says of a file on its way in. */
export interface ArrivingFile {
  id: string;
  storageBackend: string;
  uploadRef: string;
  mime: string;
  totalBytes: number;
  partBytes: number;
}

/** A refusal in words for the person who sends the file. */
export class FileUploadError extends Error {}

/** All of it arrived, and it is no picture, or not the one that was announced. */
export class NotAPictureError extends FileUploadError {
  constructor() {
    super("Unsupported image type. Use JPEG, PNG, or WebP.");
  }
}

/** The upload is not there: finished, given up, or somebody else's. */
export class NoSuchFileUploadError extends Error {
  constructor() {
    super("This upload is no longer there. Choose the file again.");
  }
}

/** A part and where to send it. Counted from 1. */
export interface PartToSend {
  part: number;
  url: string;
}

/** How a file is sent from here: the size of its parts, and the ones that are not there yet. */
export interface FilePlan {
  partBytes: number;
  missing: PartToSend[];
}

/** Where the file of an upload is, once it is there. */
export function uploadedFileKey({ id, mime }: { id: string; mime: string }): string {
  return variantKey(stagingPrefix(id), "full", mime);
}

/** The address of a part that comes to the app. */
export function ownPartAddress(collectionId: string, uploadId: string, part: number): string {
  return `/api/collections/${collectionId}/uploads/${uploadId}/parts/${part}`;
}

function waysIn({ storageBackend }: Pick<ArrivingFile, "storageBackend">): PartUploads {
  const { uploads } = getStorage(storageBackend);
  if (!uploads) throw new Error(`The ${storageBackend} storage takes no file from a browser.`);
  return uploads;
}

const objectOf = (file: ArrivingFile) => ({ key: uploadedFileKey(file), ref: file.uploadRef });
const sizeOf = ({ totalBytes, partBytes }: ArrivingFile, part: number) => {
  const { start, end } = chunkRange(part - 1, totalBytes, partBytes);
  return { start, sizeBytes: end - start };
};

/** Refuse what the app would not take, before a byte of it is sent. */
export function assertFileWanted({ mime, totalBytes }: { mime: string; totalBytes: number }): void {
  if (!Number.isInteger(totalBytes) || totalBytes <= 0) throw new FileUploadError("No file provided.");
  if (totalBytes > MAX_UPLOAD_BYTES) throw new FileUploadError("Image is too large (max 200 MB).");
  if (!isAcceptedMime(mime)) throw new NotAPictureError();
}

/**
 * Begin a file at the storage that new files go to, or answer null where that takes none from a browser.
 * The caller writes the row, and gives the file up with {@link dropFile} if that fails.
 */
export async function beginFile(input: { mime: string; totalBytes: number }): Promise<ArrivingFile | null> {
  const storage = getActiveStorage();
  if (!storage.uploads) return null;
  const file = { ...input, id: randomUUID(), storageBackend: storage.backend, partBytes: storage.uploads.partBytes() };
  return { ...file, uploadRef: await storage.uploads.begin(uploadedFileKey(file), input.mime) };
}

/** The parts of the file that are there in full, by number. */
async function partsThere(file: ArrivingFile): Promise<Map<number, HeldPart> | null> {
  const held = await waysIn(file).held(objectOf(file));
  return held && new Map(held.filter(({ part, sizeBytes }) => sizeOf(file, part).sizeBytes === sizeBytes).map((one) => [one.part, one]));
}

/** What is still to be sent, each part with an address that works from now on. */
export async function missingParts(collectionId: string, file: ArrivingFile): Promise<FilePlan> {
  const there = await partsThere(file);
  // Put together before, and only the answer was lost: completing it says the rest.
  if (!there) return { partBytes: file.partBytes, missing: [] };
  const missing: PartToSend[] = [];
  for (let part = 1; part <= chunkCount(file.totalBytes, file.partBytes); part++) {
    if (there.has(part)) continue;
    const url = await waysIn(file).address(objectOf(file), part, sizeOf(file, part).sizeBytes);
    missing.push({ part, url: url ?? ownPartAddress(collectionId, file.id, part) });
  }
  return { partBytes: file.partBytes, missing };
}

/** A part that came to the app, passed on as it comes in. */
export async function receivePart(file: ArrivingFile, part: number, body: Readable): Promise<void> {
  const uploads = waysIn(file);
  if (!uploads.receive || !Number.isInteger(part) || part < 1 || part > chunkCount(file.totalBytes, file.partBytes)) {
    throw new FileUploadError("This upload has no such part.");
  }
  await uploads.receive(objectOf(file), { part, ...sizeOf(file, part) }, body);
}

/**
 * What to do about a file of which nothing gets through (#3592, #3579): the size its parts may have
 * instead, or `"app"` when it has to go through the app. Null when nothing is to change, which is so once
 * any of it is there.
 */
export async function otherWayFor(file: ArrivingFile): Promise<number | "app" | null> {
  const held = await waysIn(file).held(objectOf(file));
  if (!held || held.length > 0) return null;
  const other = waysIn(file).otherwise(file.partBytes);
  if (other === "app") {
    logWarning(
      `[uploads] a browser could not send a file to the ${file.storageBackend} storage, so it goes through the app. ` +
        "The bucket has to allow PUT requests with a content-type header from the app's address (CORS)."
    );
  }
  return other === file.partBytes ? null : other;
}

/**
 * Have the storage put the file together, and look at what it is. Refused while a part is missing. Safe to
 * ask again: a file put together before is only looked at.
 */
export async function completeFile(file: ArrivingFile): Promise<void> {
  const storage = getStorage(file.storageBackend);
  const key = uploadedFileKey(file);
  const there = await partsThere(file);
  if (there) {
    const count = chunkCount(file.totalBytes, file.partBytes);
    const parts = Array.from({ length: count }, (_, i) => there.get(i + 1)).filter((part) => part !== undefined);
    if (parts.length < count) {
      throw new FileUploadError(`The file is incomplete (${parts.length} of ${count} parts received).`);
    }
    await waysIn(file).complete(objectOf(file), parts);
  } else if ((await storage.stat(key).catch(() => null))?.sizeBytes !== file.totalBytes) {
    throw new NoSuchFileUploadError();
  }

  const { stream } = await storage.get(key, file.mime, "delivery");
  const head: Buffer[] = [];
  let have = 0;
  for await (const piece of stream) {
    head.push(piece);
    have += piece.length;
    if (have >= PICTURE_HEAD_BYTES) break;
  }
  if (pictureMimeOf(Buffer.concat(head)) !== file.mime) throw new NotAPictureError();
}

/** Give a file up, whether it was still arriving or there already. */
export async function dropFile(file: Pick<ArrivingFile, "id" | "storageBackend" | "uploadRef" | "mime">): Promise<void> {
  const key = uploadedFileKey(file);
  await waysIn(file).abort({ key, ref: file.uploadRef });
  await getStorage(file.storageBackend).delete(key);
}
