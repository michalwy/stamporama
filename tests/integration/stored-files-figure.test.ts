import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "./owner-db";
import { uploadAlbumPicture } from "../../src/lib/album-pictures";
import { deleteItem } from "../../src/lib/holdings/copies";
import { applyPhotoChangeSet, getCollectionPhotoStorageBytes, stageUpload } from "../../src/lib/photos";
import { getStorage, variantKey } from "../../src/lib/storage";
import { dropFolder } from "../../src/lib/storage/drop";

const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-stored-files-figure-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

// What is said about stored files (#3799): the figure in Settings is the size of every file there is,
// and a file the storage does not give up is named in the log, while the delete goes through.

const PHOTOS = path.join(DATA_DIR, "photos");

/** Every file under a directory, added up. */
async function bytesUnder(dir: string): Promise<number> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const sizes = await Promise.all(
    entries.filter((e) => e.isFile()).map(async (e) => (await stat(path.join(e.parentPath, e.name))).size)
  );
  return sizes.reduce((sum, size) => sum + size, 0);
}

/** What was warned of while `run` ran. */
async function warningsOf(run: () => Promise<unknown>): Promise<string[]> {
  const lines: string[] = [];
  const original = console.warn;
  console.warn = (line: unknown) => void lines.push(String(line));
  try {
    await run();
  } finally {
    console.warn = original;
  }
  return lines;
}

describe("what is said about stored files (#3799)", () => {
  const ts = Date.now();
  const userId = `test-user-stored-files-${ts}`;
  let collectionId: string;
  let conditionId: string;
  let stampId: string;
  let nextNo = 1;

  async function copyWithPhoto() {
    const { id: itemId } = await prisma.item.create({
      data: { collectionId, itemNo: nextNo++, stampId, conditionId },
      select: { id: true },
    });
    const bytes = await sharp({ create: { width: 700, height: 500, channels: 3, background: { r: nextNo, g: 90, b: 60 } } })
      .jpeg()
      .toBuffer();
    const upload = await stageUpload(userId, collectionId, { bytes, mime: "image/jpeg" });
    await applyPhotoChangeSet(userId, collectionId, itemId, {
      add: [{ uploadId: upload.id, role: "front", title: null, sortOrder: 0 }],
      update: [],
      remove: [],
    });
    return { itemId, photo: await prisma.photo.findFirstOrThrow({ where: { itemId } }) };
  }

  before(async () => {
    await prisma.user.create({
      data: {
        id: userId,
        name: "Stored files",
        email: `${userId}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-stored-files-${ts}`, name: "Stored files", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    conditionId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;
    stampId = (await prisma.stamp.create({ data: { collectionId, name: "Test stamp" } })).id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
    await rm(DATA_DIR, { recursive: true, force: true });
  });

  it("counts a photo's thumbnail and both files of an album picture", async () => {
    assert.equal(await getCollectionPhotoStorageBytes(userId, collectionId), 0);

    const { photo } = await copyWithPhoto();
    const withPhoto = await getCollectionPhotoStorageBytes(userId, collectionId);
    const thumb = await getStorage(photo.storageBackend).stat(variantKey(photo.storageKey, "thumb", photo.mime));
    assert.ok(thumb!.sizeBytes > 0);
    // The copy's front became its stamp's main photo as well: the same two files again.
    assert.equal(withPhoto, 2 * (photo.sizeBytes + thumb!.sizeBytes));

    const gradient = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs><rect width="10" height="10" fill="url(#g)"/></svg>'
    );
    const picture = await uploadAlbumPicture(userId, collectionId, "gradient.svg", gradient);
    const row = await prisma.albumPicture.findUniqueOrThrow({ where: { id: picture.id } });
    const raster = await getStorage(row.storageBackend).stat(row.rasterKey!);
    const withPicture = await getCollectionPhotoStorageBytes(userId, collectionId);
    assert.equal(withPicture - withPhoto, row.sizeBytes + raster!.sizeBytes);
    assert.equal(withPicture, await bytesUnder(path.join(PHOTOS, collectionId)));
  });

  it("refuses the figure to anybody but the owner", async () => {
    await assert.rejects(() => getCollectionPhotoStorageBytes("somebody-else", collectionId), /access denied/i);
  });

  it("gives no figure when a storage cannot be read", async (t) => {
    t.mock.method(getStorage("filesystem"), "usage", async () => {
      throw new Error("The storage is not there.");
    });
    await assert.rejects(() => getCollectionPhotoStorageBytes(userId, collectionId), /not there/);
  });

  it("names a file the storage did not give up, and deletes the copy all the same", async () => {
    const { itemId, photo } = await copyWithPhoto();
    // A directory with something in it where the file should be: it cannot be removed as a file.
    const key = variantKey(photo.storageKey, "full", photo.mime);
    await rm(path.join(PHOTOS, key));
    await mkdir(path.join(PHOTOS, key, "in-the-way"), { recursive: true });

    const warned = await warningsOf(() => deleteItem(userId, collectionId, itemId));

    assert.equal(await prisma.item.count({ where: { id: itemId } }), 0);
    assert.equal(warned.length, 1, "one line for the one file, and none for the thumbnail that went");
    assert.ok(warned[0]!.startsWith(`[storage] could not delete ${key} from filesystem`), warned[0]);
  });

  it("says nothing of a file that was not there", async () => {
    const { itemId, photo } = await copyWithPhoto();
    await rm(path.join(PHOTOS, variantKey(photo.storageKey, "full", photo.mime)));
    assert.deepEqual(await warningsOf(() => deleteItem(userId, collectionId, itemId)), []);
  });

  it("names a folder that could not be deleted, a storage that is not configured included", async () => {
    const [line, ...more] = await warningsOf(() => dropFolder("no-such-storage", `${collectionId}/sheets/x`));
    assert.deepEqual(more, []);
    assert.ok(line!.startsWith(`[storage] could not delete ${collectionId}/sheets/x/ from no-such-storage`), line);
  });
});
