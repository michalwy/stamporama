import "server-only";
import type { Readable } from "node:stream";
import { collectionDb } from "./db-handles";
import {
  NoSuchFileUploadError,
  NotAPictureError,
  assertFileWanted,
  beginFile,
  completeFile,
  dropFile,
  missingParts,
  otherWayFor,
  receivePart,
  type ArrivingFile,
  type FilePlan,
} from "./file-uploads";
import { assertCollectionOwner, discardStagedUploads, type StagedUpload } from "./photos";
import { pictureJobAnswer, PHOTO_JOB, PICTURE_JOB_WORKER, type PictureJobAnswer } from "./picture-jobs";
import { kickQueue } from "./platform/jobs";
import { scanGoesThroughApp, type OpenedScanUpload } from "./scan-uploads";
import { stagingPrefix } from "./storage";

// What a page asks while it sends a photo or a card scan to storage by itself (#3579): where the missing
// parts go, another way where none gets through, and for a photo, to begin and to finish. A card scan is
// begun and finished in `scan-uploads.ts`, with everything else that is said of one.

type Upload = ArrivingFile & { of: "photo" | "scan" };

/** An upload still on its way in, and whether it is a photo's or a card scan's. */
async function arriving(ownerId: string, collectionId: string, uploadId: string): Promise<Upload> {
  await assertCollectionOwner(ownerId, collectionId);
  const db = collectionDb(collectionId);
  const where = { id: uploadId, collectionId, uploadRef: { not: null } };
  const photo = await db.photoUpload.findFirst({ where });
  if (photo) {
    const { id, storageBackend, mime, sizeBytes: totalBytes } = photo;
    return { of: "photo", id, storageBackend, mime, totalBytes, uploadRef: photo.uploadRef!, partBytes: photo.partBytes! };
  }
  const scan = await db.scanUpload.findFirst({ where: { ...where, status: "uploading" } });
  if (!scan) throw new NoSuchFileUploadError();
  const { id, mime, totalBytes, chunkBytes: partBytes } = scan;
  return { of: "scan", id, mime, totalBytes, partBytes, storageBackend: scan.storageBackend!, uploadRef: scan.uploadRef! };
}

/** The parts still to be sent, with their addresses. Asked at the start, after a part failed, and to go on. */
export async function planUpload(ownerId: string, collectionId: string, uploadId: string): Promise<FilePlan> {
  return missingParts(collectionId, await arriving(ownerId, collectionId, uploadId));
}

/** Take a part whose address is the app's own. */
export async function receiveUploadPart(
  ownerId: string,
  collectionId: string,
  uploadId: string,
  part: number,
  body: Readable
): Promise<void> {
  await receivePart(await arriving(ownerId, collectionId, uploadId), part, body);
}

/** How an upload goes on: in parts still, or through the app, a card scan then as the same upload. */
export type OtherWay = { plan: FilePlan } | { through: "app"; scan: OpenedScanUpload | null };

/**
 * Nothing of this file gets through: say how to send it instead. As before where some of it has arrived
 * after all, or there is no other way.
 */
export async function sendAnotherWay(ownerId: string, collectionId: string, uploadId: string): Promise<OtherWay> {
  const file = await arriving(ownerId, collectionId, uploadId);
  const other = await otherWayFor(file);
  if (other === "app") {
    if (file.of === "scan") return { through: "app", scan: await scanGoesThroughApp(collectionId, file) };
    await discardStagedUploads(collectionId, [file.id]);
    return { through: "app", scan: null };
  }
  if (other !== null) {
    const db = collectionDb(collectionId);
    const where = { id: file.id, uploadRef: file.uploadRef };
    if (file.of === "photo") await db.photoUpload.updateMany({ where, data: { partBytes: other } });
    else await db.scanUpload.updateMany({ where: { ...where, status: "uploading" }, data: { chunkBytes: other } });
  }
  return { plan: await planUpload(ownerId, collectionId, uploadId) };
}

/** Begin a photo's upload. Null where storage takes no file from a browser, and the app is sent it. */
export async function openPhotoUpload(
  ownerId: string,
  collectionId: string,
  input: { mime: string; totalBytes: number }
): Promise<{ id: string } | null> {
  await assertCollectionOwner(ownerId, collectionId);
  assertFileWanted(input);
  const file = await beginFile(input);
  if (!file) return null;
  const { id, storageBackend, uploadRef, partBytes, mime, totalBytes } = file;
  try {
    await collectionDb(collectionId).photoUpload.create({
      data: {
        id,
        collectionId,
        storageBackend,
        storageKey: stagingPrefix(id),
        mime,
        width: 0,
        height: 0,
        sizeBytes: totalBytes,
        uploadRef,
        partBytes,
      },
    });
  } catch (err) {
    await dropFile(file).catch(() => {});
    throw err;
  }
  return { id };
}

/**
 * All of a photo is there: put it together and have the photo made of it (#3577). The job has the upload's
 * id, so asking again after a lost answer finds it, and nothing is made twice.
 */
export async function completePhotoUpload(
  ownerId: string,
  collectionId: string,
  uploadId: string
): Promise<PictureJobAnswer<StagedUpload>> {
  const file = await arriving(ownerId, collectionId, uploadId).catch((err) => {
    if (err instanceof NoSuchFileUploadError) return null;
    throw err;
  });
  if (file && file.of !== "photo") throw new NoSuchFileUploadError();
  if (file) {
    try {
      await completeFile(file);
    } catch (err) {
      if (err instanceof NotAPictureError) await discardStagedUploads(collectionId, [uploadId]);
      throw err;
    }
    await collectionDb(collectionId).$transaction(async (tx) => {
      const { count } = await tx.photoUpload.updateMany({
        where: { id: uploadId, collectionId, uploadRef: file.uploadRef },
        data: { uploadRef: null, partBytes: null },
      });
      if (count > 0) await tx.pictureJob.create({ data: { id: uploadId, collectionId, kind: PHOTO_JOB, input: {}, uploadId } });
    });
    kickQueue(PICTURE_JOB_WORKER);
  }
  const answer = await pictureJobAnswer<StagedUpload>(collectionId, uploadId);
  if (!answer) throw new NoSuchFileUploadError();
  return answer;
}
