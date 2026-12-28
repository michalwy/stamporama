import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { CLOSED_TOO, collectionDb, forEachNotClosed, instanceTaskDb } from "./db-handles";
import { PRIORITY_OF } from "./platform/job-classes";
import type { Asked, Narrowing } from "./platform/shared-queue";
import type { Waiting } from "./platform/turns";
import { assertCollectionProfile, ScanningProfileError } from "./catalog/stamp-size-profile";
import { isAcceptedMime, MAX_UPLOAD_BYTES } from "./photos/process";
import { uploadTtlMs } from "./photos";
import {
  allocateBatchNo,
  assertScanOwner,
  DuplicateScanError,
  ScanAuthError,
  ScanValidationError,
  commitDetectedCut,
  uploadSheet,
  type ScanOwner,
  type SheetSide,
  type UploadedSheet,
} from "./scan-sheets";
import {
  dropJoined,
  joinParts,
  newPartsBackend,
  PartsNotHereError,
  removeLeftoverDirectories,
  PARTS_PLACE,
  removeParts,
  storePart,
  tryRemoveParts,
  type PartsPlace,
} from "./scan-upload-parts";
import { beginFile, completeFile, dropFile, FileUploadError, uploadedFileKey, type ArrivingFile } from "./file-uploads";
import { chunkCount, chunkRange, fallbackUploadChunkBytes, resolveUploadChunkBytes } from "./upload-chunk-rules";
import { isBackTurnover } from "./back-turnover";
import { closestDuplicate, fromStoredHash, toStoredHash } from "./perceptual-hash";
import {
  asScanUploadStatus,
  canDiscardScanUpload,
  canRetryScanUpload,
  canUploadDuplicateAnyway,
  isScanUploadOnItsWay,
  SCAN_UPLOAD_ON_ITS_WAY,
  SCAN_UPLOAD_STALL_MS,
  SWEEPABLE_SCAN_UPLOAD_STATUSES,
  type ScanUploadStatus,
} from "./scan-upload-status-rules";
import { logError } from "./platform/server-log";

/**
 * A card scan uploaded in **parts** (#590).
 *
 * A 1200 dpi stockbook card is 100–200 MB and never reached the app: Cloudflare caps a request body
 * at 100 MB and nginx defaults `client_max_body_size` to 1 MB, so `MAX_UPLOAD_BYTES` — the app's own
 * judgement that a card may weigh 200 MB — was a promise no ordinary deployment could keep. It
 * stays exactly where it is; what changes is that the bytes now arrive in pieces small enough that
 * the proxy in front of the app has no opinion about them.
 *
 * Four decisions this module is arranged around.
 *
 * **The parts stay on local disk while one machine receives and prepares the scan.** They are written
 * under `STAMPORAMA_DATA_DIR` directly, whatever `STAMPORAMA_STORAGE_BACKEND` says. A chunk is written
 * once, read once and deleted, and its whole lifecycle is explicit — finalize, abort, or the sweep.
 * Sending it to a bucket would mean a 200 MB card going up as parts and coming straight back down
 * seconds later: 400 MB of transfer and a few hundred operations for bytes that never needed to leave
 * the machine. Where another process prepares the scan they do have to, and wait in storage (#3455);
 * `scan-upload-parts.ts` is the one place that knows where they are, and the upload's row says it.
 *
 * **All of this is the way through the app, and the page tries another one first** (#3579, ADR-0011 §14):
 * the browser sends the file to storage by itself, where storage has a way in, and only the row is here
 * then (`uploadRef`). What is below is what a storage without one gets, a browser that cannot reach it,
 * and a page from before it.
 *
 * **A retry re-sends the chunk, not the file.** At 200 MB over a home connection, losing everything
 * to one dropped request is the difference between a mechanism and a nuisance — so a chunk already
 * stored is acknowledged rather than refused, and the client's retry of a request whose response it
 * never saw is a no-op instead of a double-count.
 *
 * **Nothing holds the card whole.** The parts are concatenated by a stream copy into one file and
 * `prepareSheet` is handed that file's *path* — `sharp` takes one — so the peak is the decode it
 * always was and never the decode plus a 200 MB buffer. Reading the parts into an array and
 * `Buffer.concat`ing them would have made chunking a memory regression rather than a fix.
 *
 * Only the **sheet** route uploads this way. A photo that goes through the app is a single request
 * (`photos/uploads`).
 *
 * Nothing downstream knows any of this happened. The preparation hands {@link uploadSheet} the same
 * scan the single-request route used to hand it, and `prepareSheet`, the retained original, the
 * `view` derivative, the cut and the tiles are untouched.
 *
 * **Preparing runs in the background** (#1567). Finalizing only puts the scan in a queue and answers
 * at once; the workers prepare as many scans at once as there are of them, and the row's `status` is what the
 * Card scans section reads. Preparing a large card inside the finalize request outlived the proxy's
 * timeout (Cloudflare's 524), however long it happened to take on a given day.
 */

/** What the client needs to send the file through the app: how large a piece may be, and how many there
 * will be. */
export interface OpenedScanUpload {
  id: string;
  chunkBytes: number;
  chunks: number;
}

/** An upload whose parts the page asks the addresses of (`browser-uploads.ts`, #3579). */
export interface OpenedDirectUpload {
  id: string;
  direct: true;
}

/** What a stored chunk is acknowledged with. `received` is the real measure of progress that exists
 * only because the upload is in parts — the client draws its bar from it rather than from bytes it
 * has handed to the socket, so the figure on screen is what the server actually holds. */
export interface ScanChunkAck {
  received: number;
  chunks: number;
}

/** The chunk size this instance opens uploads at. `STAMPORAMA_UPLOAD_CHUNK_KB` is the operator's
 * dial; where it is not set, an upload whose first piece a proxy refuses goes on in smaller ones
 * ({@link sendInSmallerParts}). Read per upload, so a change takes effect on the next scan and
 * never under one already in flight. */
export function uploadChunkBytes(): number {
  return resolveUploadChunkBytes(process.env.STAMPORAMA_UPLOAD_CHUNK_KB);
}

// ── Opening ───────────────────────────────────────────────────────────────────────────────────

/** What a scan is opened with. */
export interface NewScanUpload {
  mime: string;
  side: SheetSide;
  batchNo?: number;
  label?: string | null;
  /** The profile chosen beside the file (#1443), carried to the sheet at finalize. */
  scanningProfileId?: string | null;
  /** How a back's backs were made (#1555), carried to the sheet at finalize. */
  turnover?: string | null;
  /** A back sent together with its front (#2163): the front's upload, in place of a batch number
   * the front does not have yet. */
  frontUploadId?: string | null;
  totalBytes: number;
}

/**
 * Open an upload: everything the finalize step will need is captured here, so a chunk request can
 * be bytes and an index and nothing else.
 *
 * The size cap is checked **before a byte is sent**. That is most of the point of declaring it: a
 * scan the app would refuse is refused at the open rather than after 200 MB have crossed the wire,
 * which is the failure this whole change exists to stop being expensive.
 */
export async function openScanUpload(ownerId: string, owner: ScanOwner, input: NewScanUpload): Promise<OpenedScanUpload>;
export async function openScanUpload(
  ownerId: string,
  owner: ScanOwner,
  input: NewScanUpload,
  /** The page can send the scan to storage by itself (#3579). One that was open when the server was
   * updated does not say so, and sends it through the app. */
  ways: { direct: boolean }
): Promise<OpenedScanUpload | OpenedDirectUpload>;
export async function openScanUpload(
  ownerId: string,
  owner: ScanOwner,
  input: NewScanUpload,
  { direct } = { direct: false }
): Promise<OpenedScanUpload | OpenedDirectUpload> {
  // The same check the finished sheet will pass, taken once at the open: an upload is
  // staging for a `uploadSheet` call, so the two must not be able to disagree about who may write
  // where. The owner is written onto the row and handed straight back at finalize.
  await assertScanOwner(ownerId, owner);

  if (!Number.isInteger(input.totalBytes) || input.totalBytes <= 0) {
    throw new ScanValidationError("No file provided.");
  }
  if (input.totalBytes > MAX_UPLOAD_BYTES) {
    throw new ScanValidationError("Scan is too large (max 200 MB).");
  }
  // The declared type is checked here and the *actual* one again in `prepareSheet`, which reads the
  // bytes rather than believing the client. This is the cheap half, and it is worth doing early for
  // the same reason the size is: refusing a 200 MB PDF after it has been sent helps nobody.
  if (!isAcceptedMime(input.mime)) {
    throw new ScanValidationError(`Unsupported image type: ${input.mime}`);
  }

  const frontUploadId = await chosenFrontUpload(owner, input);

  // *Commit detected cuts* (#2164), as the switch stands now — the moment the scan is added. Read
  // here rather than sent: it is the collection's setting, and the scan keeps the answer it was
  // added with however the switch moves before it is ready.
  const { commitDetectedCuts } = await collectionDb(owner.collectionId).collection.findUniqueOrThrow({
    where: { id: owner.collectionId },
    select: { commitDetectedCuts: true },
  });
  const scanningProfileId = await chosenProfile(owner.collectionId, input.scanningProfileId);
  const turnover = chosenTurnover(input.side, input.turnover);
  const file = direct ? await beginFile({ mime: input.mime, totalBytes: input.totalBytes }) : null;
  const chunkBytes = file?.partBytes ?? uploadChunkBytes();
  const creating = collectionDb(owner.collectionId).scanUpload.create({
    data: {
      ...(file && { id: file.id, uploadRef: file.uploadRef }),
      collectionId: owner.collectionId,
      purchaseId: owner.purchaseId,
      side: input.side,
      batchNo: input.batchNo ?? null,
      label: input.label ?? null,
      scanningProfileId,
      turnover,
      frontUploadId,
      commitDetectedCut: commitDetectedCuts,
      mime: input.mime,
      totalBytes: input.totalBytes,
      chunkBytes,
      storageBackend: file?.storageBackend ?? newPartsBackend(),
    },
    select: { id: true },
  });
  const upload = await creating.catch(async (err) => {
    if (file) await dropFile(file).catch(() => {});
    throw err;
  });

  if (file) return { id: upload.id, direct: true };
  return {
    id: upload.id,
    chunkBytes,
    chunks: chunkCount(input.totalBytes, chunkBytes),
  };
}

/** The profile an upload is opened with: one of this collection's, or null for the default. Checked
 * at the open, where refusing costs nothing, rather than after 200 MB have arrived. */
async function chosenProfile(
  collectionId: string,
  chosen: string | null | undefined
): Promise<string | null> {
  if (!chosen) return null;
  try {
    await assertCollectionProfile(collectionDb(collectionId), collectionId, chosen);
  } catch (err) {
    if (err instanceof ScanningProfileError) throw new ScanValidationError(err.message);
    throw err;
  }
  return chosen;
}

/** The way a back was made, checked at the open for the reason the profile is: refusing an unknown
 * one costs nothing here and 200 MB at finalize. Dropped on a front, which has no backs. */
function chosenTurnover(side: SheetSide, chosen: string | null | undefined): string | null {
  if (side !== "back" || !chosen) return null;
  if (!isBackTurnover(chosen)) throw new ScanValidationError("Unknown way the backs were made.");
  return chosen;
}

/**
 * The front a back is sent together with (#2163), checked at the open. Only a back names one, and
 * never beside a batch number — it names the front *because* the front has no batch yet. The front
 * must be one of the same order's, still on its way to being a card: a back opened against a front
 * that already failed or was closed would only wait for a card that is not coming.
 */
async function chosenFrontUpload(
  owner: ScanOwner,
  input: { side: SheetSide; batchNo?: number; frontUploadId?: string | null }
): Promise<string | null> {
  if (!input.frontUploadId) return null;
  if (input.side !== "back" || input.batchNo != null) {
    throw new ScanValidationError("Only a back sent with its front names the front's upload.");
  }
  const front = await collectionDb(owner.collectionId).scanUpload.findUnique({
    where: { id: input.frontUploadId, ...owner },
    select: { side: true, status: true },
  });
  if (!front || front.side !== "front") {
    throw new ScanValidationError("The front this back belongs to was not found.");
  }
  if (!isScanUploadOnItsWay(asScanUploadStatus(front.status))) {
    throw new ScanValidationError("The front this back belongs to is no longer being added.");
  }
  return input.frontUploadId;
}

// ── Receiving a chunk ─────────────────────────────────────────────────────────────────────────

/** An upload's parts, and the collection to act for when its row is looked at again. */
type UploadParts = PartsPlace & { collectionId: string };

interface UploadRow extends UploadParts {
  purchaseId: string;
  side: string;
  batchNo: number | null;
  label: string | null;
  scanningProfileId: string | null;
  turnover: string | null;
  frontUploadId: string | null;
  commitDetectedCut: boolean;
  allowDuplicate: boolean;
  mime: string;
  totalBytes: number;
  chunkBytes: number;
  receivedChunks: number;
  receivedBytes: number;
  status: string;
  error: string | null;
  sheetId: string | null;
}

const UPLOAD_SELECT = {
  id: true,
  collectionId: true,
  purchaseId: true,
  side: true,
  batchNo: true,
  label: true,
  scanningProfileId: true,
  turnover: true,
  frontUploadId: true,
  commitDetectedCut: true,
  allowDuplicate: true,
  mime: true,
  totalBytes: true,
  chunkBytes: true,
  storageBackend: true,
  uploadRef: true,
  receivedChunks: true,
  receivedBytes: true,
  status: true,
  error: true,
  sheetId: true,
} as const;

async function loadUpload(
  ownerId: string,
  collectionId: string,
  uploadId: string
): Promise<UploadRow> {
  const upload = await collectionDb(collectionId).scanUpload.findUnique({
    where: { id: uploadId, collectionId },
    select: { ...UPLOAD_SELECT, collection: { select: { ownerId: true } } },
  });
  if (!upload || upload.collection.ownerId !== ownerId) {
    throw new ScanAuthError("Upload not found or access denied.");
  }
  return upload;
}

/**
 * Go on in smaller parts (#3592): the first one did not get through, and a proxy that refuses its size
 * is the likely reason. The upload stays the same one, so a back sent with its front (#2163) still
 * names it.
 *
 * Only while nothing of it is held, since every part but the last is one size. Answers how the upload
 * is to be sent from here, which is as before where a part did arrive or the operator set the size.
 */
export async function sendInSmallerParts(
  ownerId: string,
  collectionId: string,
  uploadId: string
): Promise<OpenedScanUpload> {
  await loadUpload(ownerId, collectionId, uploadId);
  const chunkBytes = fallbackUploadChunkBytes(process.env.STAMPORAMA_UPLOAD_CHUNK_KB);
  if (chunkBytes != null) {
    await collectionDb(collectionId).scanUpload.updateMany({
      where: { id: uploadId, status: "uploading", uploadRef: null, receivedChunks: 0, chunkBytes: { gt: chunkBytes } },
      data: { chunkBytes },
    });
  }
  const now = await loadUpload(ownerId, collectionId, uploadId);
  return { id: now.id, chunkBytes: now.chunkBytes, chunks: chunkCount(now.totalBytes, now.chunkBytes) };
}

/**
 * Have a scan that the browser cannot send to storage come through the app after all (#3579), as the same
 * upload, so that its back still names it.
 */
export async function scanGoesThroughApp(collectionId: string, file: ArrivingFile): Promise<OpenedScanUpload> {
  const chunkBytes = uploadChunkBytes();
  await dropFile(file);
  await collectionDb(collectionId).scanUpload.updateMany({
    where: { id: file.id, uploadRef: file.uploadRef, status: "uploading" },
    data: { uploadRef: null, storageBackend: newPartsBackend(), chunkBytes },
  });
  return { id: file.id, chunkBytes, chunks: chunkCount(file.totalBytes, chunkBytes) };
}

/**
 * Store one part.
 *
 * Chunks arrive **in order**, so `receivedChunks` is both the count of what is held and the index of
 * what is expected next — one number the client can retry against, rather than a set the server
 * would have to keep and reconcile. Three cases:
 *
 * - `index === receivedChunks` — the part is stored and the count advances.
 * - `index < receivedChunks` — already held. Acknowledged, not refused: this is a retry of a request
 *   whose response the client never saw, and answering it with an error would fail an upload that
 *   is in fact intact.
 * - `index > receivedChunks` — a gap, which nothing downstream could assemble. Refused, and the
 *   acknowledgement says how far the server got so the client can resume from there.
 *
 * The length is checked exactly rather than loosely, because that is what makes the assembled file
 * verifiable: every part but the last is a full chunk, and the total then cannot silently differ
 * from what was declared.
 */
export async function receiveScanChunk(
  ownerId: string,
  collectionId: string,
  uploadId: string,
  index: number,
  bytes: Buffer
): Promise<ScanChunkAck> {
  const upload = await loadUpload(ownerId, collectionId, uploadId);
  const chunks = chunkCount(upload.totalBytes, upload.chunkBytes);

  if (upload.uploadRef) throw new ScanValidationError("This scan is sent to storage, not through the app.");
  // Stopped because the page sending it was taken for closed (#1568): its parts are gone, so there
  // is nothing to add this one to, and acknowledging it would have the client send the same piece
  // for ever.
  if (upload.status === "interrupted") {
    throw new ScanValidationError(
      "This upload was stopped because the page sending it seemed to have closed. Choose the file again."
    );
  }
  // A part arriving after the scan was finalized is a retry of one already held (the count is
  // complete) — acknowledged like any other, and never written over files the worker may be reading.
  if (upload.status !== "uploading") {
    return { received: upload.receivedChunks, chunks };
  }
  if (!Number.isInteger(index) || index < 0 || index >= chunks) {
    throw new ScanValidationError("Chunk index is outside this upload.");
  }
  if (index < upload.receivedChunks) {
    return { received: upload.receivedChunks, chunks };
  }
  if (index > upload.receivedChunks) {
    throw new ScanValidationError(
      `Chunk ${index} arrived before chunk ${upload.receivedChunks}.`
    );
  }

  const { start, end } = chunkRange(index, upload.totalBytes, upload.chunkBytes);
  if (bytes.byteLength !== end - start) {
    throw new ScanValidationError("Chunk is not the size this upload expects.");
  }

  await storePart(upload, index, bytes);

  // Guarded on the count it was read at, so two deliveries of the same chunk racing each other
  // write the same file twice (harmless — one path, one part) but advance the count once. And on the
  // size, which may have become a smaller one meanwhile (#3592).
  const { count } = await collectionDb(collectionId).scanUpload.updateMany({
    where: { id: upload.id, receivedChunks: index, chunkBytes: upload.chunkBytes, status: "uploading" },
    data: {
      receivedChunks: index + 1,
      receivedBytes: upload.receivedBytes + bytes.byteLength,
    },
  });
  if (count === 0) {
    await dropLatePart(upload);
    const current = await loadUpload(ownerId, collectionId, uploadId);
    if (current.chunkBytes < upload.chunkBytes && current.status === "uploading") {
      // The first part in its earlier size, written late and perhaps over the smaller one (#3592). Both
      // start the file, so the smaller one is the beginning of this.
      await storePart(upload, index, bytes.subarray(0, current.chunkBytes));
    }
    return { received: current.receivedChunks, chunks: chunkCount(current.totalBytes, current.chunkBytes) };
  }
  return { received: index + 1, chunks };
}

/** A part written while its upload was being stopped, thrown away or finished by a second delivery of the
 * same part: the parts have been deleted by then, and nothing would come back for this one. */
async function dropLatePart(upload: UploadParts): Promise<void> {
  const now = await collectionDb(upload.collectionId).scanUpload.findUnique({
    where: { id: upload.id },
    select: { status: true },
  });
  if (!now || now.status === "interrupted" || now.status === "done") await tryRemoveParts(upload);
}

// ── Finalizing: into the queue ───────────────────────────────────────────────────────────────

/** What finalize, a retry and the section's reads say about an upload. */
export interface ScanUploadProgress {
  id: string;
  status: ScanUploadStatus;
  error: string | null;
  sheetId: string | null;
}

/**
 * The last chunk is in: put the scan in the queue and answer at once (#1567).
 *
 * Preparing the scan — joining the parts, the ~140 Mpx decode, the `view` — used to happen right
 * here, inside the request the browser was waiting on. A large card outlived the proxy in front of
 * the app (Cloudflare gives up after about 100 s with a 524), and the collector was left with a scan
 * whose bytes had all arrived and no card to cut. However long it takes on a given day, the work
 * cannot be promised to fit a request's time limit, so it is not done in one: the row is marked
 * `queued` and the in-process worker (`scan-upload-worker.ts`) prepares it in turn.
 *
 * **From here the scan is safe.** The parts stay where they are until the preparation succeeds, the sweep
 * never takes a queued or preparing row, and a restart puts one left mid-preparation back in the
 * queue. Finalizing twice — a retry of a request whose answer was lost — is answered with where the
 * scan already is rather than refused.
 */
export async function finalizeScanUpload(
  ownerId: string,
  collectionId: string,
  uploadId: string
): Promise<ScanUploadProgress> {
  const upload = await loadUpload(ownerId, collectionId, uploadId);
  const status = asScanUploadStatus(upload.status);
  if (status !== "uploading") return progressOf(upload);

  const chunks = chunkCount(upload.totalBytes, upload.chunkBytes);
  const { uploadRef, storageBackend } = upload;
  if (uploadRef && storageBackend) {
    try {
      await completeFile({ ...upload, uploadRef, storageBackend, partBytes: upload.chunkBytes });
    } catch (err) {
      throw err instanceof FileUploadError ? new ScanValidationError(err.message) : err;
    }
  } else if (upload.receivedChunks !== chunks || upload.receivedBytes !== upload.totalBytes) {
    throw new ScanValidationError(
      `The scan is incomplete (${upload.receivedChunks} of ${chunks} parts received).`
    );
  }

  await collectionDb(collectionId).scanUpload.updateMany({
    where: { id: upload.id, status: "uploading" },
    data: {
      status: "queued",
      queuedAt: new Date(),
      error: null,
      receivedChunks: chunks,
      receivedBytes: upload.totalBytes,
    },
  });
  return progressOf(await loadUpload(ownerId, collectionId, uploadId));
}

/**
 * Put a failed preparation back in the queue (#1567) — without the scan being sent again, which is
 * what keeping the parts after a failure is for. It takes a new place at the back: the queue is in
 * the order scans became ready to prepare, and a retry is that moment again.
 */
export async function retryScanUpload(
  ownerId: string,
  collectionId: string,
  uploadId: string
): Promise<ScanUploadProgress> {
  const upload = await loadUpload(ownerId, collectionId, uploadId);
  if (!canRetryScanUpload(asScanUploadStatus(upload.status))) {
    throw new ScanValidationError("Only a scan that could not be prepared can be tried again.");
  }
  await collectionDb(collectionId).scanUpload.updateMany({
    where: { id: upload.id, status: "failed" },
    data: { status: "queued", queuedAt: new Date(), error: null },
  });
  return progressOf(await loadUpload(ownerId, collectionId, uploadId));
}

/**
 * *Upload anyway* (#3273): a scan held because it looks like one already uploaded goes back in the
 * queue, from the parts already on the server, and is not compared again. It takes a new place at
 * the back, as a retry does.
 */
export async function uploadDuplicateAnyway(
  ownerId: string,
  collectionId: string,
  uploadId: string
): Promise<ScanUploadProgress> {
  const upload = await loadUpload(ownerId, collectionId, uploadId);
  if (!canUploadDuplicateAnyway(asScanUploadStatus(upload.status))) {
    throw new ScanValidationError("Only a scan held as a possible duplicate can be uploaded anyway.");
  }
  await collectionDb(collectionId).scanUpload.updateMany({
    where: { id: upload.id, status: "duplicate" },
    data: {
      status: "queued",
      queuedAt: new Date(),
      allowDuplicate: true,
      duplicateOfSheetId: null,
      error: null,
    },
  });
  return progressOf(await loadUpload(ownerId, collectionId, uploadId));
}

function progressOf(upload: Pick<UploadRow, "id" | "status" | "error" | "sheetId">): ScanUploadProgress {
  return {
    id: upload.id,
    status: asScanUploadStatus(upload.status),
    error: upload.error,
    sheetId: upload.sheetId,
  };
}

// ── The worker's half ─────────────────────────────────────────────────────────────────────────

/** A scan taken from the queue, with the collection its preparation acts for. */
export interface QueuedScan {
  id: string;
  collectionId: string;
}

/**
 * The scans that wait, as jobs that stand in the queue (`platform/shared-queue.ts`). Those on hold (`later`)
 * would not come right beside what is on its way:
 *
 * - **a back sent with its front** (#2163): its batch number is written when the front becomes a card, so
 *   while the front is still arriving or in the queue — sent again after a failed send, say, and now behind
 *   its own back — the back is passed over. Once the front is a card, failed or gone, the back takes its
 *   turn, and its preparation says so if there is no card to join;
 * - **another scan of a card that has one being prepared, or one that waits from before it** (#3724): a back is
 *   paired with the front as it is then, and of two scans of one side the later one stays.
 *
 * All else goes side by side, in as many processes as there are.
 */
export const standingScanUploads = () => Prisma.sql`
  SELECT s."collectionId", s."id", ${PRIORITY_OF.interactive}::int AS "priority", 0 AS "behind", s."queuedAt" AS "turn",
         s."queuedAt", s."queuedAt" AS "since", NULL::int AS "attempts",
         EXISTS (
           SELECT 1 FROM "scan_upload" f
           WHERE f."id" = s."frontUploadId" AND f."status" IN (${Prisma.join([...SCAN_UPLOAD_ON_ITS_WAY])})
         ) OR EXISTS (
           SELECT 1 FROM "scan_upload" o
           WHERE o."purchaseId" = s."purchaseId" AND o."batchNo" = s."batchNo" AND o."id" <> s."id"
             AND (o."status" = 'preparing' OR (o."status" = 'queued' AND (o."queuedAt", o."id") < (s."queuedAt", s."id")))
         ) AS "later",
         NULL::timestamp AS "until"
  FROM "scan_upload" s
  WHERE s."status" = 'queued'`;

/** The collections with scans to prepare, how many, and since when. */
export async function collectionsWithScansToPrepare(only: Narrowing): Promise<Waiting[]> {
  // By hand, so the closed collections are left out here.
  const rows = await instanceTaskDb("background_work", CLOSED_TOO).$queryRaw<Omit<Waiting, "class">[]>`
    SELECT "collectionId", count(*)::int AS "jobs", min("since") AS "since"
    FROM (${standingScanUploads()}) AS "standing"
    WHERE NOT "later" AND "collectionId" NOT IN (SELECT "id" FROM "closed_collection")
      ${only.collectionId ? Prisma.sql`AND "collectionId" = ANY(${only.collectionId.in})` : Prisma.empty}
    GROUP BY "collectionId"`;
  return rows.map((row) => ({ ...row, class: "interactive" }));
}

/**
 * Take the collection's scan that has waited longest and mark it being prepared, or null when none is
 * waiting. **A new front is given its card's number here** (#3724, {@link numberFront}), before any other of the
 * collection's is taken, whichever is ready first. It keeps the number when it is prepared again, and one that
 * never becomes a card leaves it unused.
 */
export async function takeNextScanUpload(
  tx: DbTransaction,
  collectionId: string
): Promise<(QueuedScan & Asked) | null> {
  const [next] = await tx.$queryRaw<NextScan[]>`
    SELECT s."id", s."queuedAt", s."createdAt", s."side", s."purchaseId", s."batchNo"
    FROM (${standingScanUploads()}) AS "standing" JOIN "scan_upload" s ON s."id" = "standing"."id"
    WHERE NOT "standing"."later" AND "standing"."collectionId" = ${collectionId}
    ORDER BY "standing"."turn", "standing"."id" LIMIT 1`;
  if (!next) return null;
  const { id, queuedAt } = next;
  const batchNo = next.side === "front" ? (next.batchNo ?? (await numberFront(tx, next))) : next.batchNo;
  // Written once: a second write to the row in one transaction would wait for whoever changes the collection.
  const { count } = await tx.scanUpload.updateMany({
    where: { id, status: "queued" },
    data: { status: "preparing", batchNo, dhash: null },
  });
  return count === 1 ? { id, collectionId, queuedAt } : null;
}

interface NextScan {
  id: string;
  queuedAt: Date;
  createdAt: Date;
  side: string;
  purchaseId: string;
  batchNo: number | null;
}

/**
 * The number of a new front's card. **Cards are numbered in the order their uploads were opened**, which is the
 * order the files were chosen in: a small file can arrive before a large one that was chosen first. So the
 * order's fronts opened before this one that have yet to arrive or to be taken are given theirs with it.
 */
async function numberFront(tx: DbTransaction, { id, createdAt, purchaseId }: NextScan): Promise<number> {
  const before = await tx.scanUpload.findMany({
    where: {
      purchaseId,
      side: "front",
      batchNo: null,
      status: { in: ["uploading", "queued"] },
      OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  const last = await allocateBatchNo(tx, purchaseId, before.length + 1);
  if (before.length > 0) {
    // By hand, so that `updatedAt` stays: it says when a piece last arrived.
    await tx.$executeRaw`
      UPDATE "scan_upload" s SET "batchNo" = ${last - before.length - 1}::int + b."place"::int
      FROM unnest(${before.map((scan) => scan.id)}::text[]) WITH ORDINALITY AS b("id", "place")
      WHERE s."id" = b."id" AND s."batchNo" IS NULL`;
  }
  return last;
}

/** The scans that say they are being prepared. */
export function scansBeingPrepared(only: Narrowing): Promise<QueuedScan[]> {
  return instanceTaskDb("background_work").scanUpload.findMany({
    where: { status: "preparing", ...only },
    select: { id: true, collectionId: true },
  });
}

/** Does the scan say that it is being prepared? */
export async function isInPreparation({ id, collectionId }: QueuedScan): Promise<boolean> {
  return (await collectionDb(collectionId).scanUpload.count({ where: { id, status: "preparing" } })) > 0;
}

/** Put a scan that nobody prepares any more back in the queue — in its place, since `queuedAt` is
 * unchanged. Safe because a preparation is all-or-nothing: the sheet and the row's `done` are one
 * transaction, so a scan interrupted before it was never half made. One given back by a stopping process
 * (#3447) may carry on for a moment, and makes no card, since its transaction asks for `preparing`.
 *
 * **Except a scan that is already a card** (#2164): with *Commit detected cuts* on the row stays
 * `preparing` past the sheet, while the cut is made, and names the sheet. Preparing it again would
 * make a second batch, so it is done — its cut, if the stop came first, waits for the collector. */
export async function putScanUploadBack(tx: DbTransaction, id: string): Promise<boolean> {
  await finishIfCard(tx, id);
  const { count } = await tx.scanUpload.updateMany({
    where: { id, status: "preparing" },
    data: { status: "queued" },
  });
  return count > 0;
}

/** Fail a scan whose preparation stopped every process that took it. The card offers *Try again*. */
export async function giveUpScanUpload(tx: DbTransaction, id: string): Promise<boolean> {
  await finishIfCard(tx, id);
  const { count } = await tx.scanUpload.updateMany({
    where: { id, status: "preparing" },
    data: { status: "failed", error: SCAN_STOPPED_THE_APP_TEXT },
  });
  return count > 0;
}

const finishIfCard = (tx: DbTransaction, id: string) =>
  tx.scanUpload.updateMany({
    where: { id, status: "preparing", sheetId: { not: null } },
    data: { status: "done" },
  });

/** What a scan says whose preparation stopped every process that took it (`platform/shared-queue.ts`). */
export const SCAN_STOPPED_THE_APP_TEXT =
  "Preparing the scan stopped the app more than once, so it was given up. The scan may be too large for the memory the app has.";

/** A preparation that is no longer this process's: another took the scan over, it was discarded, or it
 * is already a card. */
export class ScanTakenOverError extends Error {
  constructor() {
    super("The scan is no longer this preparation's.");
    this.name = "ScanTakenOverError";
  }
}

/**
 * Prepare one claimed scan: join its parts and run the ordinary sheet upload over the result.
 *
 * Below this line nothing knows the bytes arrived in pieces, or late: {@link uploadSheet} is handed
 * the same scan the request used to hand it — as a **path** rather than a buffer, which is what
 * keeps a 200 MB card from ever being resident whole. The parts are copied through streams into one
 * file for the same reason: concatenating them in memory would double the peak.
 *
 * The row is marked `done` **inside the transaction that creates the sheet**, so a restart can never
 * prepare one scan into two batches. On success the parts go and the row stays, small, until the
 * sweep — it is how the page still open finds the card to cut. On failure the parts are **kept**:
 * a retry prepares them again without the scan being sent again. The failure itself is recorded by
 * {@link failScanUpload}, which the worker calls with whatever this throws.
 *
 * **With *Commit detected cuts* on** (#2164) the scan is cut from its detected boxes before the row
 * is done, so the panel says *Preparing* until the card is cut and no page opens an editor on it in
 * between. The row names its sheet inside the transaction all the same, which is what keeps a
 * restart from preparing it twice. A cut that fails is logged and never fails the scan: the card
 * is there, and waits for its cut as one detection found nothing on does.
 *
 * **A front that looks like a scan already uploaded is held** (#3273): its perceptual hash is
 * compared with the collection's front scans, and with those being prepared beside it
 * ({@link screenFront}), before anything is stored, and a close one leaves the
 * row `duplicate`, naming that scan, with the parts kept — *Upload anyway* queues it again and it is
 * not compared a second time; *Discard* throws it away. Nothing is refused: the collector decides.
 * The hold is reported by throwing {@link DuplicateScanError}, which the worker does not count as a
 * failure. Backs are not compared — a back joins a card and never makes tiles of its own.
 *
 * **Safe when two processes prepare one scan** (#3450): one that stalled long enough to lose the
 * background work may come back to a scan another has since taken over. The preparation answers for the
 * row as it found it, still without a sheet and untouched since; once the row says otherwise it makes
 * no card and records nothing, and says so by throwing {@link ScanTakenOverError}.
 */
export async function prepareScanUpload({
  id: uploadId,
  collectionId,
}: QueuedScan): Promise<UploadedSheet> {
  const upload = await collectionDb(collectionId).scanUpload.findUniqueOrThrow({
    where: { id: uploadId, collectionId },
    select: { ...UPLOAD_SELECT, updatedAt: true, collection: { select: { ownerId: true } } },
  });
  const ours = { id: upload.id, status: "preparing", sheetId: null, updatedAt: upload.updatedAt };
  // A back sent with its front (#2163) is given the front's batch when the front becomes a card. Still
  // without one, there is no card for it: said in words, and the parts kept, so once the front is
  // tried again and made a card this back is too.
  if (upload.side === "back" && upload.batchNo == null) {
    throw new ScanValidationError(
      upload.frontUploadId
        ? "Its front did not become a card. Try the front again, then this back."
        : "Its front was discarded, so this back has no card to join."
    );
  }

  let sheet: UploadedSheet;
  let scan: string | null = null;
  try {
    scan = await joinParts(upload);
    sheet = await uploadSheet(
      upload.collection.ownerId,
      { collectionId, purchaseId: upload.purchaseId },
      {
        source: { path: scan },
        stored: upload.uploadRef ? { backend: upload.storageBackend!, key: uploadedFileKey(upload) } : undefined,
        mime: upload.mime,
        side: upload.side as SheetSide,
        batchNo: upload.batchNo ?? undefined,
        label: upload.label,
        scanningProfileId: upload.scanningProfileId,
        turnover: upload.turnover,
        screen: upload.side === "front" ? (dhash) => screenFront(upload, dhash) : undefined,
      },
      async (tx, sheetId) => {
        // `update`, not `updateMany`: a scan discarded while it was being prepared has no row, one
        // another process prepares is no longer ours, and this throwing is what rolls the sheet
        // back rather than leaving a card nobody asked for.
        await tx.scanUpload.update({
          where: { id: upload.id, AND: ours },
          data: { status: upload.commitDetectedCut ? "preparing" : "done", sheetId, error: null },
        });
        // The backs sent with this front (#2163) join the card it has just become.
        if (upload.side === "front") {
          const { batchNo } = await tx.scanSheet.findUniqueOrThrow({
            where: { id: sheetId },
            select: { batchNo: true },
          });
          await tx.scanUpload.updateMany({
            where: { frontUploadId: upload.id, batchNo: null },
            data: { batchNo },
          });
        }
      }
    );
  } catch (err) {
    // The joined copy goes; the parts are enough to join again.
    if (scan) await dropJoined(upload, scan);
    if (err instanceof DuplicateScanError) {
      // Held, parts kept for *Upload anyway*.
      await collectionDb(collectionId).scanUpload.updateMany({
        where: ours,
        data: { status: "duplicate", duplicateOfSheetId: err.sheetId, error: null },
      });
    } else if ((await collectionDb(collectionId).scanUpload.count({ where: ours })) === 0) {
      throw new ScanTakenOverError();
    }
    throw err;
  }

  // The card is there whatever comes of this; parts that would not go are the sweep's, with the row.
  await tryRemoveParts(upload);

  if (upload.commitDetectedCut) {
    try {
      await commitDetectedCut(upload.collection.ownerId, collectionId, sheet.id);
    } catch (err) {
      logError(`[scan-uploads] cutting scan ${upload.id} from its detected boxes failed`, err);
    }
    await collectionDb(collectionId).scanUpload.updateMany({
      where: { id: upload.id, status: "preparing" },
      data: { status: "done" },
    });
  }
  return sheet;
}

/** How long a front waits before it looks again whether the one it looks like has become a card. */
const LOOK_AGAIN_MS = 500;

/**
 * Compare a front with the collection's scans (#3273), and with those being prepared beside it (#3724). It
 * throws {@link DuplicateScanError} if it looks like one that is a card.
 *
 * One that looks like a scan still being prepared waits for it to become a card, to be held with a card to
 * name, or to turn out not to become one. Which of two alike goes first is settled one after another, under a
 * lock of the collection's: a front that nothing stands in the way of writes its hash down there, for the
 * next to find. A front that waits has written none, so no two wait for each other.
 */
async function screenFront(
  upload: Pick<UploadRow, "id" | "collectionId" | "purchaseId" | "batchNo" | "allowDuplicate"> & { updatedAt: Date },
  dhash: bigint
): Promise<void> {
  const { id, collectionId, purchaseId, batchNo, allowDuplicate, updatedAt } = upload;
  const hashed = <T extends { dhash: bigint | null }>(rows: T[]) =>
    rows.map((row) => ({ ...row, hash: row.dhash == null ? null : fromStoredHash(row.dhash) }));
  for (;;) {
    const beside = await collectionDb(collectionId).$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`scan-hashes/${collectionId}`}, 0))`;
      if (!allowDuplicate) {
        // Before the cards: one that becomes a card in between is then found as that.
        const preparing = await tx.scanUpload.findMany({
          where: { collectionId, side: "front", status: "preparing", sheetId: null, id: { not: id }, dhash: { not: null } },
          orderBy: [{ queuedAt: "asc" }, { id: "asc" }],
          select: { id: true, dhash: true },
        });
        const cards = await tx.scanSheet.findMany({
          where: {
            collectionId,
            side: "front",
            dhash: { not: null },
            // A front sent to replace a batch's uncut scan is not a copy of the scan it replaces.
            ...(batchNo != null ? { NOT: { purchaseId, batchNo } } : {}),
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: { id: true, dhash: true },
        });
        const card = closestDuplicate(dhash, hashed(cards));
        if (card) throw new DuplicateScanError(card.id);
        const other = closestDuplicate(dhash, hashed(preparing));
        if (other) return other.id;
      }
      // `updatedAt` stays what it is, by which the preparation knows the row for its own.
      const { count } = await tx.scanUpload.updateMany({
        where: { id, status: "preparing", updatedAt },
        data: { dhash: toStoredHash(dhash), updatedAt },
      });
      if (count === 0) throw new ScanTakenOverError();
      return null;
    });
    if (beside === null) return;
    const ours = { id, status: "preparing", updatedAt };
    if ((await collectionDb(collectionId).scanUpload.count({ where: ours })) === 0) throw new ScanTakenOverError();
    await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
  }
}

/**
 * Record why a preparation failed, in words the card can show. A refusal the app made on purpose (a
 * file that is not an image, a batch deleted while its back waited, parts that are not here) is already a
 * sentence; anything else is said as what went wrong, since the collector of a self-hosted app is
 * usually also the person who can do something about a full disk.
 */
export async function failScanUpload(
  { id: uploadId, collectionId }: QueuedScan,
  err: unknown
): Promise<void> {
  const reason =
    err instanceof ScanValidationError || err instanceof PartsNotHereError
      ? err.message
      : `Something went wrong while preparing the scan${
          err instanceof Error && err.message ? `: ${err.message}` : "."
        }`;
  // Never a scan that is a card already, whose cut is still being made.
  await collectionDb(collectionId).scanUpload.updateMany({
    where: { id: uploadId, status: "preparing", sheetId: null },
    data: { status: "failed", error: reason.slice(0, 500) },
  });
}

// ── Giving up ─────────────────────────────────────────────────────────────────────────────────

/** Give up on an upload the collector abandoned — a cancelled dialog, a closed tab that got the
 * chance to say so, or a scan that could not be prepared and is not worth trying again. The sweep
 * would take it anyway; this is what stops 200 MB of parts sitting on the volume for hours after the
 * collector already knows they are not wanted. Refused while the scan is being prepared, when the
 * worker holds its files, and once it is a card, which is deleted as a batch. */
export async function abortScanUpload(
  ownerId: string,
  collectionId: string,
  uploadId: string
): Promise<void> {
  const upload = await loadUpload(ownerId, collectionId, uploadId);
  if (!canDiscardScanUpload(asScanUploadStatus(upload.status))) {
    throw new ScanValidationError(
      upload.status === "preparing"
        ? "This scan is being prepared and cannot be discarded until it is done."
        : "This scan is already a card — delete the batch instead."
    );
  }
  await discardUpload(upload);
}

/** Delete an upload's parts and then its row, so that a deletion cut short leaves the row for the
 * sweep. A part counted in between is deleted too: the row goes only while it says what it said before
 * the parts went. One counted later still finds no row, and deletes itself ({@link dropLatePart}). */
async function discardUpload(upload: UploadParts & { receivedChunks: number }): Promise<void> {
  const db = collectionDb(upload.collectionId);
  let seen: (PartsPlace & { receivedChunks: number }) | null = upload;
  while (seen) {
    await removeParts(seen);
    const { count } = await db.scanUpload.deleteMany({
      where: { id: seen.id, receivedChunks: seen.receivedChunks },
    });
    if (count > 0) return;
    seen = await db.scanUpload.findUnique({
      where: { id: seen.id },
      select: { ...PARTS_PLACE, receivedChunks: true },
    });
  }
}

// ── A page closed mid-batch (#1568) ───────────────────────────────────────────────────────────

/**
 * Stop the uploads a page was still sending when it closed (#1568) — the files waiting their turn and
 * the one half-sent.
 *
 * Several scans are chosen at once and sent one after another by the page, so a closed tab leaves
 * files the server has only been told about. **Nothing half-sent is kept**: a part-sent scan cannot
 * be finished without the file, which only the collector's disk still has, so its parts go now rather
 * than at the sweep. **The row stays, as `interrupted`**, because it is the report — the next time the
 * purchase is opened it says which files were never sent, until the collector dismisses it.
 *
 * The page says so itself as it closes; {@link interruptStalledScanUploads} is for a page that could
 * not. Only uploads still `uploading` are touched — a file whose last piece made it is in the queue
 * and safe — and only the owner's.
 */
export async function interruptScanUploads(
  ownerId: string,
  collectionId: string,
  uploadIds: readonly string[]
): Promise<number> {
  if (uploadIds.length === 0) return 0;
  const rows = await collectionDb(collectionId).scanUpload.findMany({
    where: { id: { in: [...uploadIds] }, collectionId, status: "uploading", collection: { ownerId } },
    select: PARTS_PLACE,
  });
  return interrupt(collectionId, rows);
}

/**
 * An order's uploads that have shown no sign of life for {@link SCAN_UPLOAD_STALL_MS} — the page
 * sending them closed without being able to say so (#1568). Run as the order's scans are read, so
 * the report is there when the purchase is next opened rather than whenever the hourly sweep comes
 * round. A page still sending keeps its waiting files alive ({@link keepScanUploadsAlive}) and bumps
 * the one being sent with every piece, so nothing it holds is mistaken for abandoned.
 */
export async function interruptStalledScanUploads(
  ownerId: string,
  collectionId: string,
  purchaseId: string,
  now: number = Date.now()
): Promise<number> {
  const rows = await collectionDb(collectionId).scanUpload.findMany({
    where: {
      collectionId,
      purchaseId,
      status: "uploading",
      updatedAt: { lt: new Date(now - SCAN_UPLOAD_STALL_MS) },
      collection: { ownerId },
    },
    select: PARTS_PLACE,
  });
  return interrupt(collectionId, rows);
}

/**
 * Say that the page sending these uploads is still open (#1568). A file waiting behind a 200 MB card
 * sends nothing for a long time, and without this it would look exactly like one whose page closed.
 */
export async function keepScanUploadsAlive(
  ownerId: string,
  collectionId: string,
  uploadIds: readonly string[]
): Promise<void> {
  if (uploadIds.length === 0) return;
  await collectionDb(collectionId).scanUpload.updateMany({
    where: { id: { in: [...uploadIds] }, collectionId, status: "uploading", collection: { ownerId } },
    data: { updatedAt: new Date() },
  });
}

/** Mark the rows first, so a piece arriving now is refused rather than written, then remove what
 * they had received. Parts that storage would not delete stay named by the row, for the sweep. */
async function interrupt(collectionId: string, uploads: PartsPlace[]): Promise<number> {
  if (uploads.length === 0) return 0;
  const { count } = await collectionDb(collectionId).scanUpload.updateMany({
    where: { id: { in: uploads.map((u) => u.id) }, status: "uploading" },
    data: { status: "interrupted", error: null, receivedChunks: 0, receivedBytes: 0 },
  });
  for (const upload of uploads) {
    await dropInterruptedParts(collectionId, upload);
  }
  return count;
}

/** An interrupted upload holds no parts, so once they are gone its row names no place in storage. */
async function dropInterruptedParts(collectionId: string, upload: PartsPlace): Promise<void> {
  const { id, storageBackend } = upload;
  const row = await collectionDb(collectionId).scanUpload.findUnique({
    where: { id },
    select: { status: true },
  });
  // Its last piece made it after all: it is in the queue, and safe.
  if (row && row.status !== "interrupted") return;
  if ((await tryRemoveParts(upload)) && storageBackend) {
    await collectionDb(collectionId).scanUpload.updateMany({
      where: { id, status: "interrupted" },
      data: { storageBackend: null, uploadRef: null },
    });
  }
}

// ── The sweep ─────────────────────────────────────────────────────────────────────────────────

/**
 * Abandoned chunk uploads (#590), swept on the **same TTL and in the same pass** as the abandoned
 * photo staging uploads they sit beside (#112). A part-sent scan is staging in exactly the sense a
 * dropped-but-unsaved photo is — the collector's data only once they commit to it — so its lifetime
 * is the operator's business and `STAMPORAMA_PHOTO_UPLOAD_TTL_HOURS` is the answer already given to
 * that question (#577's rule). A second variable saying the same thing about the same class of
 * bytes would be one more number to keep in agreement with this one.
 *
 * Age is measured from `updatedAt` — the **last accepted chunk** — because a 200 MB card over a home
 * connection can legitimately be in flight longer than the TTL, and sweeping an upload still making
 * progress would break exactly the case this feature exists for.
 *
 * It is driven by the **rows** and not by walking the directory, for the reason the row exists at
 * all: a directory on disk says what is there but not whose it is or when it was last written to as
 * a whole, and a sweep that trusted a listing would be one `mkdir` race away from deleting an upload
 * mid-flight. Only what no row has at all is looked for on this machine's disk, afterwards
 * ({@link removeLeftoverDirectories}).
 *
 * **It reaches both places the parts can be in** (#3455), and one upload whose parts storage will not
 * delete stops none of the others: it keeps its row and is tried again on the next pass. So is an
 * interrupted one whose parts were left behind then; its row stays, being the report.
 *
 * **Never a scan in the queue or being prepared** (#1567): once its last piece has arrived the scan
 * is safe, however long a queue or a server's downtime keeps it waiting. A failed preparation nobody
 * retried goes the way an unfinished upload does, its age measured from the failure; a done row has
 * no bytes left and is only the note that let an open page find its card.
 *
 * What is stale is found across the instance as background work, and each upload is then swept acting
 * for its own collection.
 *
 * Idempotent, like the sweep it runs with. Returns what it freed. `only` narrows the rows to one
 * collection's, for test isolation; the timer passes nothing.
 */
export async function gcStaleScanUploads(
  now: number = Date.now(),
  only?: { collectionId: string }
): Promise<{ uploads: number; bytes: number }> {
  const cutoff = new Date(now - uploadTtlMs());
  const queue = instanceTaskDb("background_work").scanUpload;
  const stale = await queue.findMany({
    where: {
      ...only,
      updatedAt: { lt: cutoff },
      status: { in: [...SWEEPABLE_SCAN_UPLOAD_STATUSES] },
    },
    select: {
      ...PARTS_PLACE,
      collectionId: true,
      receivedChunks: true,
      receivedBytes: true,
      status: true,
    },
  });
  const swept: typeof stale = [];
  for (const upload of stale) {
    try {
      await discardUpload(upload);
      swept.push(upload);
    } catch (err) {
      logError(`[scan-uploads] could not sweep scan ${upload.id}; the next pass tries again`, err);
    }
  }

  const interrupted = await queue.findMany({
    where: { ...only, updatedAt: { lt: cutoff }, status: "interrupted", storageBackend: { not: null } },
    select: { ...PARTS_PLACE, collectionId: true },
  });
  await forEachNotClosed(interrupted, (upload) => dropInterruptedParts(upload.collectionId, upload));
  await removeLeftoverDirectories(cutoff);

  // A done row's parts went when its sheet was made, so it frees a row and no bytes.
  const holding = swept.filter((u) => u.status !== "done");
  return {
    uploads: holding.length,
    bytes: holding.reduce((sum, u) => sum + u.receivedBytes, 0),
  };
}
