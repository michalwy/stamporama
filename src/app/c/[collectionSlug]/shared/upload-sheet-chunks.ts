import type { ScanUploadProgress } from "@/lib/scan-uploads";
import { FALLBACK_UPLOAD_CHUNK_BYTES } from "@/lib/upload-chunk-rules";
import { pictureTypeOf, SendFileError, sendFile } from "./send-file";
import { onConnection } from "./upload-limits";
import type { OnProgress } from "./upload-progress";
import { scansApiBase } from "./use-scans-query";

/**
 * Send card scans (#590): to storage by itself where that can take one ({@link sendSheet}, #3579), and
 * otherwise in parts through the app, which is what most of this file is about.
 *
 * A 1200 dpi stockbook card is 100–200 MB and never reached the app in one request: Cloudflare caps
 * a body at 100 MB and nginx defaults to 1 MB, so the upload failed with a 413 the app never saw.
 * Here the file is opened, sent in pieces the server names, and finalized — and the piece size comes
 * from the server rather than from a constant compiled in here, because it is the *operator's* dial
 * (`STAMPORAMA_UPLOAD_CHUNK_KB`) and a client that ignored it would make the dial pointless.
 *
 * **Progress is the count the server acknowledges**, not the bytes handed to a socket. It is a real
 * measure and it exists only because the upload is in parts, which is why it is emitted here rather
 * than threaded through later.
 *
 * **A failed chunk is retried, not the file.** At 200 MB over a home connection, losing everything
 * to one dropped request is the difference between a mechanism and a nuisance. Only the failures
 * worth retrying are retried — a network drop or a server error; a refusal (an unsupported format, a
 * batch that no longer exists) is an answer, and asking again three times only delays it.
 *
 * **A proxy that will not pass a part is met with smaller ones** (#3592). A part is 4 MB unless the
 * operator says otherwise, and nginx passes 1 MB unless it is told to. That shows on the first part:
 * it is refused as too large, or the connection is closed under it. Then the server is asked to take
 * this file in smaller parts, and every later file of this page as well.
 *
 * **It ends when the bytes are in** (#1567). Preparing the scan — joining the parts, a ~140 Mpx
 * decode and the `view` derivative — runs in the background on the server: finalizing only puts the
 * scan in a queue and answers at once, and the Card scans section shows the card being prepared from
 * the order's scans. It used to be done inside the finalize request, and a large card outlived the
 * proxy in front of the app (Cloudflare's 524 at about 100 s).
 */

/** How many times one chunk is re-sent before the upload gives up, and how long it waits between
 * attempts. Short and few: a connection that has dropped four times over ten seconds is not about to
 * carry another 200 MB, and the collector would rather be told than watched over. */
const CHUNK_ATTEMPTS = 4;
const RETRY_DELAY_MS = 400;

/** How often the first part is sent before a dropped connection is taken for a proxy that will not pass
 * its size. Once may be the connection. */
const FIRST_PART_ATTEMPTS = 2;

export class SheetUploadError extends Error {}

/** A part that may be too large for a proxy on the way: refused as such, or never answered. */
class PartTooLargeError extends SheetUploadError {
  constructor(
    message: string,
    readonly refused: boolean
  ) {
    super(message);
  }
}

/** Small parts got through where a large one did not, so nothing on this page is sent in large ones. */
let smallPartsOnly = false;

/** Where the parts, the finalize and the abort of an upload are addressed. They name the
 * **upload**, which knows its own owner, so the order is not in their path; only the open has to say
 * who the card is for. */
function uploadsBase(collectionId: string): string {
  return `/api/collections/${collectionId}/scan-sheets/uploads`;
}

/** An upload that goes through the app: how large a piece may be and how many there will be. */
export interface ChunkedSheetUpload {
  id: string;
  chunkBytes: number;
  chunks: number;
}

/** What the server answered an open with: that, or that the parts have addresses to ask for (#3579). */
export type OpenedSheetUpload = ChunkedSheetUpload | { id: string; direct: true };

/**
 * Open the upload of one scan, with the file's description alone.
 *
 * The size and the format are refused here if they are going to be refused at all — after 200 MB
 * have crossed the wire is the expensive place to learn a scan is too large. Several files chosen at
 * once (#1568) are each opened as they are chosen, so a file the app will not take is refused on its
 * own before anything is sent, and the server knows every file of the batch from the start — which is
 * what lets it say which ones a closed page never sent.
 */
export async function openSheetUpload(input: {
  collectionId: string;
  /** The document the card belongs to — the only thing it decides here is where the upload is
   * **opened**. */
  purchaseId: string;
  file: File;
  side: "front" | "back";
  batchNo?: number;
  label?: string | null;
  /** What the card was scanned with (#1443); null takes the collection's default. */
  scanningProfileId?: string | null;
  /** How a back's backs were made (#1555); null takes the collection's last. */
  turnover?: string | null;
  /** A back sent together with its front (#2163): the front's upload, in place of `batchNo`. */
  frontUploadId?: string | null;
}): Promise<OpenedSheetUpload> {
  // By its bytes, as the server reads it once the file is there, whatever its name says.
  const mime = await pictureTypeOf(input.file).catch((err: Error) => {
    throw new SheetUploadError(err.message);
  });
  if (!mime) throw new SheetUploadError("Unsupported image type. Use JPEG, PNG, or WebP.");
  const res = await fetch(`${scansApiBase(input.collectionId, input.purchaseId)}/uploads`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mime,
      direct: true,
      side: input.side,
      batchNo: input.batchNo,
      label: input.label ?? null,
      scanningProfileId: input.scanningProfileId ?? null,
      turnover: input.turnover ?? null,
      frontUploadId: input.frontUploadId ?? null,
      totalBytes: input.file.size,
    }),
  }).catch(() => null);
  if (!res) throw new SheetUploadError("The connection dropped while starting the upload.");
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new SheetUploadError(body.error ?? "Failed to upload the scan.");
  return body as OpenedSheetUpload;
}

/**
 * Send an opened upload: to storage by itself where that can take it (#3579, `send-file.ts`), and through
 * the app otherwise. Sending one again goes on from what is there, either way.
 */
export async function sendSheet(input: {
  collectionId: string;
  upload: OpenedSheetUpload;
  file: File;
  onProgress: OnProgress;
  onResized: (upload: OpenedSheetUpload) => void;
}): Promise<void> {
  let { upload } = input;
  if ("direct" in upload) {
    const { collectionId, file, onProgress } = input;
    const sent = await sendFile({
      collectionId,
      uploadId: upload.id,
      file,
      onProgress,
    }).catch((err: unknown) => {
      throw err instanceof SendFileError ? new SheetUploadError(err.message) : err;
    });
    if (sent.done) return;
    if (!sent.scan) throw new SheetUploadError("Failed to upload the scan.");
    upload = sent.scan;
    input.onResized(upload);
  }
  await sendSheetChunks({ ...input, upload });
}

/**
 * Send the parts of an upload that goes through the app, in order, **from wherever the server has got to**.
 *
 * Every acknowledgement says how many parts the server holds, and the next part sent is that one —
 * so sending an upload again after a failure (#1568's *Try again*) resumes rather than starting the
 * 200 MB over: the first part re-sent is answered with the count already held, and the rest follows
 * from there.
 *
 * `onResized` is told when the parts became smaller (#3592), since sending again must use that size.
 */
export async function sendSheetChunks(input: {
  collectionId: string;
  upload: ChunkedSheetUpload;
  file: File;
  onProgress: OnProgress;
  onResized: (upload: OpenedSheetUpload) => void;
}): Promise<void> {
  const { id } = input.upload;
  const base = uploadsBase(input.collectionId);
  let { chunkBytes, chunks } = input.upload;

  const inSmallerParts = async (): Promise<boolean> => {
    const now = await askForSmallerParts(`${base}/${id}/smaller-parts`);
    if (!now || now.chunkBytes >= chunkBytes) return false;
    ({ chunkBytes, chunks } = now);
    input.onResized(now);
    return true;
  };

  const partIsLarge = () => Math.min(chunkBytes, input.file.size) > FALLBACK_UPLOAD_CHUNK_BYTES;
  let mayShrink = true;
  let shrunk = false;
  if (smallPartsOnly && partIsLarge()) await inSmallerParts();

  let index = 0;
  while (index < chunks) {
    const start = index * chunkBytes;
    const slice = input.file.slice(start, Math.min(start + chunkBytes, input.file.size));
    let ack: { received: number; chunks: number };
    try {
      ack = await putChunk(`${base}/${id}?index=${index}`, slice, index === 0 && mayShrink && partIsLarge());
    } catch (err) {
      if (!(err instanceof PartTooLargeError)) throw err;
      mayShrink = false;
      shrunk = await inSmallerParts();
      if (!shrunk && err.refused) throw err;
      continue;
    }
    if (shrunk) smallPartsOnly = true;
    // A server that holds no more than before has refused the part without saying so; asking again
    // would ask for ever.
    if (ack.received <= index) throw new SheetUploadError("The server did not accept part of the scan.");
    const before = index;
    index = ack.received;
    // An upload taken up again is told with its first part how many the server had.
    input.onProgress(index / chunks, index > before + 1);
  }
}

/**
 * The bytes are in: put the scan in the queue to be prepared. It is safe from here — it is prepared
 * in the background, and nothing is discarded if this request's answer is lost, since finalizing
 * again is answered with where the scan already is.
 */
export async function finalizeSheetUpload(
  collectionId: string,
  uploadId: string
): Promise<ScanUploadProgress> {
  let res: Response | null = null;
  for (let attempt = 0; attempt < CHUNK_ATTEMPTS && res == null; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
    res = await fetch(`${uploadsBase(collectionId)}/${uploadId}/finalize`, { method: "POST" }).catch(
      () => null
    );
    if (res && res.status >= 500) res = null;
  }
  if (!res) throw new SheetUploadError("The connection dropped while finishing the upload.");
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new SheetUploadError(body.error ?? "Failed to upload the scan.");
  const progress = body as ScanUploadProgress;
  if (progress.status === "interrupted") {
    throw new SheetUploadError(
      "This upload was stopped because the page sending it seemed to have closed. Choose the file again."
    );
  }
  return progress;
}

/** The page sending a batch is closing (#1568): stop the files it had not finished, so the purchase
 * reports them the next time it is opened. A beacon, because nothing else is promised to leave a
 * closing tab. */
export function interruptSheetUploads(collectionId: string, uploadIds: string[]): void {
  if (uploadIds.length === 0) return;
  const body = new Blob([JSON.stringify({ ids: uploadIds })], { type: "application/json" });
  navigator.sendBeacon(`${uploadsBase(collectionId)}/interrupt`, body);
}

/** The page sending a batch is still open (#1568), for the files it holds and is not sending now. */
export async function keepSheetUploadsAlive(collectionId: string, uploadIds: string[]): Promise<void> {
  if (uploadIds.length === 0) return;
  await fetch(`${uploadsBase(collectionId)}/keepalive`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ids: uploadIds }),
  }).catch(() => {});
}

/** Ask for a failed preparation to be tried again (#1567), from the parts already on the server. */
export async function retrySheetPreparation(collectionId: string, uploadId: string): Promise<void> {
  const res = await fetch(`${uploadsBase(collectionId)}/${uploadId}/retry`, {
    method: "POST",
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new SheetUploadError(body.error ?? "Failed to try the scan again.");
  }
}

/** *Upload anyway* (#3273): prepare a scan held because it looks like one already uploaded. */
export async function uploadSheetAnyway(collectionId: string, uploadId: string): Promise<void> {
  const res = await fetch(`${uploadsBase(collectionId)}/${uploadId}/anyway`, {
    method: "POST",
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new SheetUploadError(body.error ?? "Failed to upload the scan anyway.");
  }
}

/** Throw away a scan that could not be prepared (#1567), one that could not be sent, or the report of
 * one a closed page never sent (#1568). */
export async function discardSheetUpload(collectionId: string, uploadId: string): Promise<void> {
  const res = await fetch(`${uploadsBase(collectionId)}/${uploadId}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new SheetUploadError(body.error ?? "Failed to discard the scan.");
  }
}

/** Ask for an upload to go on in smaller parts (#3592), and hear how it is to be sent. Null where there
 * was no answer, which leaves it as it was. */
async function askForSmallerParts(url: string): Promise<ChunkedSheetUpload | null> {
  const res = await fetch(url, { method: "POST" }).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as ChunkedSheetUpload | null) : null;
}

/** Send one part, retrying the part alone. A chunk the server already holds is acknowledged rather
 * than refused, so a retry of a request whose response was lost resumes instead of failing.
 *
 * `mayBeTooLarge` for a part whose size a proxy may refuse: that ends in a {@link PartTooLargeError},
 * and sooner. */
async function putChunk(
  url: string,
  body: Blob,
  mayBeTooLarge: boolean
): Promise<{ received: number; chunks: number }> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < CHUNK_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
    }
    let res: Response;
    try {
      res = await onConnection(() =>
        fetch(url, {
          method: "PUT",
          headers: { "content-type": "application/octet-stream" },
          body,
        })
      );
    } catch (err) {
      // The network dropped — the case retries exist for.
      lastError = err;
      if (mayBeTooLarge && attempt + 1 >= FIRST_PART_ATTEMPTS) {
        throw new PartTooLargeError("The connection dropped while sending the scan.", false);
      }
      continue;
    }
    if (res.ok) return await res.json();
    // A 4xx is an answer: the upload is gone, the format is wrong, the chunk is not the one
    // expected. Repeating the request cannot change it.
    if (res.status < 500) {
      const body = await res.json().catch(() => ({}));
      const message = body.error ?? "Failed to upload the scan.";
      throw mayBeTooLarge && res.status === 413
        ? new PartTooLargeError(message, true)
        : new SheetUploadError(message);
    }
    lastError = new SheetUploadError(`The server could not store part of the scan.`);
  }
  throw lastError instanceof SheetUploadError
    ? lastError
    : new SheetUploadError("The connection dropped while sending the scan.");
}
