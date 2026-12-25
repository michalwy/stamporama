import "server-only";
import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rm, rmdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { DbTransaction } from "./db";
import { CLOSED_TOO, collectionDb, instanceTaskDb } from "./db-handles";
import { dropFile, uploadedFileKey } from "./file-uploads";
import { backgroundJobsSetting } from "./platform/jobs";
import { dataDir, getActiveStorage, getStorage, scanPartKey, stagingPrefix } from "./storage";
import { chunkCount, chunkRange } from "./upload-chunk-rules";
import { logError } from "./platform/server-log";

/**
 * Where the parts of a card scan wait until the scan is prepared (#590, #3455; ADR-0094 §10).
 *
 * **On local disk, as a rule**, under `STAMPORAMA_DATA_DIR/scan-uploads/<id>/`, whatever the storage
 * backend is: a part is written once, read once and deleted, and where one machine receives and
 * prepares the scan its bytes never need to leave it.
 *
 * **In storage, when the process that receives them leaves the background work to another and the
 * backend is a remote one.** Then the process that prepares the scan may be on another machine, and so
 * may the one that receives the next part. They are ordinary objects under the prefix of unsaved
 * uploads.
 *
 * **In storage, whole, when the browser sent it there by itself** (#3579), which is how a page does it now
 * wherever the backend can take it. The two above are for what comes through the app.
 *
 * The upload's row says which (`storageBackend`, empty for local disk, and `uploadRef`), decided once when the upload is
 * opened: one begun under one arrangement is finished under it, whichever process has it in hand.
 *
 * Either way the scan is joined into **one local file, through streams**, so nothing holds it whole. It
 * is not the local cache of remote objects (#591) and does not go through it: a part is read once.
 */

/** What says where an upload's parts are. */
export interface PartsPlace {
  id: string;
  /** The storage backend that holds them, or null for local disk. */
  storageBackend: string | null;
  /** Set for a scan the browser sends to storage by itself (#3579): then it is one object there, of this
   * type, and no parts of ours. */
  uploadRef: string | null;
  mime: string;
}

/** What {@link PartsPlace} is read from. */
export const PARTS_PLACE = { id: true, storageBackend: true, uploadRef: true, mime: true } as const;

/** Where an upload opened now will have its parts. */
export function newPartsBackend(): string | null {
  const { backend } = getActiveStorage();
  return backend !== "filesystem" && !backgroundJobsSetting().enabled ? backend : null;
}

const PART_MIME = "application/octet-stream";

// Its own top-level segment rather than under `photos/`, because that tree is the filesystem
// backend's and nothing here is a storage object: an operator listing the volume should be able to see
// at a glance which files something might come looking for and which are scaffolding for an upload in
// flight.
function uploadsRoot(): string {
  return path.join(dataDir(), "scan-uploads");
}

/** Everything one in-flight upload owns on this machine: its parts, if they are kept here, and the
 * file they are joined into. */
export function uploadDir(uploadId: string): string {
  return path.join(uploadsRoot(), uploadId);
}

/** One part. Zero-padded so the parts sort the way they are numbered when a human looks at the
 * volume; the app addresses them by index and never by listing. */
function partPath(uploadId: string, index: number): string {
  return path.join(uploadDir(uploadId), `part-${String(index).padStart(6, "0")}`);
}

/** Store one part. Again under the same name when it is sent twice. */
export async function storePart(place: PartsPlace, index: number, bytes: Buffer): Promise<void> {
  if (place.storageBackend) {
    // `delivery` keeps it out of the local cache, which is for what is read again.
    await getStorage(place.storageBackend).put(scanPartKey(place.id, index), bytes, PART_MIME, "delivery");
    return;
  }
  await mkdir(uploadDir(place.id), { recursive: true });
  await writeFile(partPath(place.id, index), bytes);
}

/** Delete an upload's parts, and whatever of it is on this machine. Nothing there is not an error; a
 * remote backend that cannot be reached is. */
export async function removeParts(place: PartsPlace): Promise<void> {
  await rm(uploadDir(place.id), { recursive: true, force: true });
  const { storageBackend, uploadRef } = place;
  if (!storageBackend) return;
  if (uploadRef) await dropFile({ ...place, storageBackend, uploadRef });
  else await getStorage(storageBackend).deletePrefix(stagingPrefix(place.id));
}

/** The same, where the work must go on without it. Answers whether they are gone; what is left is
 * said in the log. */
export async function tryRemoveParts(place: PartsPlace): Promise<boolean> {
  try {
    await removeParts(place);
    return true;
  } catch (err) {
    logError(`[scan-uploads] could not delete the parts of scan ${place.id}`, err);
    return false;
  }
}

// ── Joining ───────────────────────────────────────────────────────────────────────────────────

const JOINED = "scan";

/** The parts are on another machine's disk, or gone. Any process that works may prepare a scan, so all
 * of them must reach its parts; the scan says so, and what to set. */
export class PartsNotHereError extends Error {
  constructor() {
    super(
      "The pieces of this scan are not in the data directory of the process that prepares it. " +
        "All processes need the same STAMPORAMA_DATA_DIR, or photos in cloud storage and " +
        "STAMPORAMA_BACKGROUND_JOBS=off for those that serve pages. Set that and try again."
    );
    this.name = "PartsNotHereError";
  }
}

/** How many parts are read from storage at once. A 200 MB card is 400 of them, each a round trip. */
const PARTS_READ_AT_ONCE = 8;

/**
 * Join the parts into one file on this machine and answer its path. Written afresh every time, under a
 * new name (#3450): a preparation that stalled and the one that took over never write into the same
 * file, and none trusts a file another left half-written. Those are removed first, since a killed
 * preparation never deletes its own and a card weighs up to 200 MB.
 */
export async function joinParts(
  upload: PartsPlace & { totalBytes: number; chunkBytes: number }
): Promise<string> {
  const dir = uploadDir(upload.id);
  await mkdir(dir, { recursive: true });
  const earlier = (await readdir(dir)).filter((name) => name.startsWith(JOINED));
  await Promise.all(earlier.map((name) => rm(path.join(dir, name), { force: true })));

  const joined = path.join(dir, `${JOINED}-${randomUUID()}`);
  try {
    if (upload.uploadRef) await fetchWhole(upload, joined);
    else if (upload.storageBackend) await joinFromStorage(upload, upload.storageBackend, joined);
    else await joinFromDisk(upload, joined);
  } catch (err) {
    await dropJoined(upload, joined);
    throw err;
  }
  return joined;
}

/** Delete a joined file and keep the parts. Where they are in storage this leaves nothing here. */
export async function dropJoined(place: PartsPlace, joined: string): Promise<void> {
  await rm(joined, { force: true });
  // Refused while the parts, or the file of another preparation, are in it.
  await rmdir(uploadDir(place.id)).catch(() => {});
}

/** A scan that is one object already. */
async function fetchWhole(upload: PartsPlace, joined: string): Promise<void> {
  try {
    const { stream } = await getStorage(upload.storageBackend!).get(uploadedFileKey(upload), upload.mime, "delivery");
    await pipeline(stream, createWriteStream(joined));
  } catch (err) {
    // On the disk of a process that keeps its files elsewhere, as below.
    throw (err as NodeJS.ErrnoException).code === "ENOENT" ? new PartsNotHereError() : err;
  }
}

async function joinFromDisk(
  { id, totalBytes, chunkBytes }: { id: string; totalBytes: number; chunkBytes: number },
  joined: string
): Promise<void> {
  const chunks = chunkCount(totalBytes, chunkBytes);
  // **One** pipeline over a generator that reads the parts in turn, rather than one pipeline per
  // part into a shared destination kept open with `end: false`. That shape worked and leaked
  // listeners: every `pipeline` call attaches `error`/`close`/`finish`/`end` handlers to the
  // destination and only detaches them when the destination itself finishes — which, being held
  // open on purpose, it does not until the last part. A card of 228 chunks was 228 sets of them,
  // and node started warning about the emitter at ten. This way the destination is handed to one
  // pipeline, which also puts the whole copy under a single error path and a single cleanup.
  await pipeline(async function* () {
    for (let i = 0; i < chunks; i++) {
      yield* createReadStream(partPath(id, i));
    }
  }, createWriteStream(joined)).catch((err: NodeJS.ErrnoException) => {
    // Received by a process that keeps its files elsewhere (#3535).
    throw err.code === "ENOENT" ? new PartsNotHereError() : err;
  });
}

/** Each part goes straight to its own place in the file, a few at a time, so the wait for storage is
 * not added up part by part. A part that is not as long as it should be would leave a hole, so its
 * length is checked first. */
async function joinFromStorage(
  { id, totalBytes, chunkBytes }: { id: string; totalBytes: number; chunkBytes: number },
  backend: string,
  joined: string
): Promise<void> {
  const storage = getStorage(backend);
  const chunks = chunkCount(totalBytes, chunkBytes);
  await writeFile(joined, "");
  let next = 0;
  const lane = async () => {
    while (next < chunks) {
      const index = next++;
      try {
        const { start, end } = chunkRange(index, totalBytes, chunkBytes);
        const part = await storage.get(scanPartKey(id, index), PART_MIME, "delivery");
        if (part.sizeBytes !== end - start) {
          part.stream.destroy();
          throw new Error(`Part ${index} of the scan is ${part.sizeBytes} bytes long instead of ${end - start}.`);
        }
        await pipeline(part.stream, createWriteStream(joined, { flags: "r+", start }));
      } catch (err) {
        // The others finish the part they have and take no more.
        next = chunks;
        throw err;
      }
    }
  };
  const lanes = await Promise.allSettled(Array.from({ length: PARTS_READ_AT_ONCE }, lane));
  const failed = lanes.find((one) => one.status === "rejected");
  if (failed) throw failed.reason;
}

// ── Uploads that go with what they belong to ──────────────────────────────────────────────────

/** The uploads that go with a collection, or with one order of it. Read before it is deleted, since
 * the cascade takes the rows and leaves the parts; {@link removeParts} is for after. `db` is for whoever
 * deletes a closed collection. */
export async function scanUploadsOf(
  owner: { collectionId: string; purchaseId?: string },
  db: Pick<DbTransaction, "scanUpload"> = collectionDb(owner.collectionId)
): Promise<PartsPlace[]> {
  return db.scanUpload.findMany({
    where: owner,
    select: PARTS_PLACE,
  });
}

/**
 * Delete the directories on this machine that no upload has any more (#3455): a preparation killed here
 * leaves its joined copy behind, and when another machine finishes the scan and the row is swept there,
 * nothing else would find it.
 *
 * A row is written before its directory and deleted after it, so a directory with no row belongs to
 * nothing. Only those untouched since `cutoff` go all the same. The rows of closed collections are asked
 * for too (#3485): their parts wait with them.
 */
export async function removeLeftoverDirectories(cutoff: Date): Promise<number> {
  const names = await readdir(uploadsRoot()).catch(() => []);
  if (names.length === 0) return 0;
  const known = await instanceTaskDb("background_work", CLOSED_TOO).scanUpload.findMany({
    where: { id: { in: names } },
    select: { id: true },
  });
  const held = new Set(known.map((u) => u.id));
  let removed = 0;
  for (const name of names) {
    if (held.has(name)) continue;
    const dir = path.join(uploadsRoot(), name);
    const info = await stat(dir).catch(() => null);
    if (!info?.isDirectory() || info.mtime >= cutoff) continue;
    await rm(dir, { recursive: true, force: true });
    removed += 1;
  }
  return removed;
}
