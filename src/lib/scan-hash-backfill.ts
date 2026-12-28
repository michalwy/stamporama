import "server-only";
import { collectionDb, forEachNotClosed, instanceTaskDb } from "./db-handles";
import { getStorage, sheetVariantKey, variantKey } from "./storage";
import { computeDHash } from "./photos/dhash";
import { toStoredHash } from "./perceptual-hash";

/**
 * Perceptual hashes for the scans and tiles that were there before #3273 — once, at boot.
 *
 * A hash is computed from a picture, which a SQL migration cannot read, so the migration only adds
 * the columns and this fills them: every sheet whose bytes are still there (from its `view`, as a
 * new upload is hashed) and every tile that still holds its own front picture (from its stored
 * crop, as the cut hashes it). A tile that became a copy is skipped — its picture went with the copy,
 * and only tiles still to be identified carry the *looks like* hint.
 *
 * One picture at a time, in pages, so a Pi with a few thousand tiles spends a little while on it in
 * the background and never holds them all. A picture that cannot be read keeps a null hash, which
 * only means it is never named as a lookalike; the next boot tries it again. Idempotent: once every
 * readable row has its hash, a boot costs two queries a collection — found as background work, each
 * is then filled acting for it alone.
 */

const PAGE = 100;

async function readBytes(backend: string, key: string, mime: string): Promise<Buffer> {
  const object = await getStorage(backend).get(key, mime, "delivery");
  const chunks: Buffer[] = [];
  for await (const chunk of object.stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

interface BackfilledHashes {
  sheets: number;
  tiles: number;
  unreadable: number;
}

export async function backfillScanHashes(): Promise<BackfilledHashes> {
  const filled: BackfilledHashes = { sheets: 0, tiles: 0, unreadable: 0 };
  const collections = await instanceTaskDb("background_work").collection.findMany({
    select: { id: true },
  });
  await forEachNotClosed(collections, async ({ id }) => {
    const { sheets, tiles, unreadable } = await backfillCollection(id);
    filled.sheets += sheets;
    filled.tiles += tiles;
    filled.unreadable += unreadable;
  });
  return filled;
}

async function backfillCollection(collectionId: string): Promise<BackfilledHashes> {
  let sheets = 0;
  let tiles = 0;
  let unreadable = 0;

  let sheetCursor: string | undefined;
  for (;;) {
    const page = await collectionDb(collectionId).scanSheet.findMany({
      where: {
        collectionId,
        dhash: null,
        purgedAt: null,
        ...(sheetCursor ? { id: { gt: sheetCursor } } : {}),
      },
      orderBy: { id: "asc" },
      take: PAGE,
      select: { id: true, storageBackend: true, storageKey: true, mime: true },
    });
    if (page.length === 0) break;
    for (const sheet of page) {
      try {
        const bytes = await readBytes(
          sheet.storageBackend,
          sheetVariantKey(sheet.storageKey, "view", sheet.mime),
          sheet.mime
        );
        const dhash = toStoredHash(await computeDHash(bytes));
        await collectionDb(collectionId).scanSheet.updateMany({
          where: { id: sheet.id, dhash: null },
          data: { dhash },
        });
        sheets++;
      } catch {
        unreadable++;
      }
    }
    sheetCursor = page[page.length - 1].id;
  }

  let tileCursor: string | undefined;
  for (;;) {
    const page = await collectionDb(collectionId).scanTile.findMany({
      where: {
        collectionId,
        frontDhash: null,
        frontSheetId: { not: null },
        state: { not: "consumed" },
        ...(tileCursor ? { id: { gt: tileCursor } } : {}),
      },
      orderBy: { id: "asc" },
      take: PAGE,
      select: {
        id: true,
        photos: {
          where: { role: "front" },
          select: { storageBackend: true, storageKey: true, mime: true },
        },
      },
    });
    if (page.length === 0) break;
    for (const tile of page) {
      const photo = tile.photos[0];
      if (!photo) {
        unreadable++;
        continue;
      }
      try {
        const bytes = await readBytes(
          photo.storageBackend,
          variantKey(photo.storageKey, "full", photo.mime),
          photo.mime
        );
        const frontDhash = toStoredHash(await computeDHash(bytes));
        await collectionDb(collectionId).scanTile.updateMany({
          where: { id: tile.id, frontDhash: null },
          data: { frontDhash },
        });
        tiles++;
      } catch {
        unreadable++;
      }
    }
    tileCursor = page[page.length - 1].id;
  }

  return { sheets, tiles, unreadable };
}
