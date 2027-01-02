import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { collectionDb, forEachNotClosed, instanceTaskDb } from "./db-handles";
import { getStorage, variantKey } from "./storage";
import { OPEN_TILE_STATES } from "./scan-sheets";
import { readPicturePerforation } from "./scan-perforation-read";
import { scaleForTurn } from "./scanning-profile";
import { sheetScales } from "./scanning-profiles";
import { parseStoredPerforation, readingStands } from "./tile-perforation";
import { asQuarterTurn, turnedSize } from "./tile-turn";

/**
 * The perforation of the tiles that have no reading which still stands (#3805): those cut before the
 * app read it, and those of a scan whose stated resolution was corrected since, where every distance
 * was measured with the wrong ruler.
 *
 * Only tiles still to be identified, which is where the value is shown. One picture at a time, in
 * pages, so a card of a few hundred costs a little while in the background. A picture that cannot be
 * opened keeps no reading, and the next start tries it again; one that was read and says nothing
 * usable is done. Idempotent: with nothing to do it is one query for each page of tiles.
 */

const PAGE = 100;

interface FilledPerforations {
  read: number;
  unreadable: number;
}

/** Every collection's open tiles, once at boot. */
export async function backfillTilePerforations(): Promise<FilledPerforations> {
  const filled: FilledPerforations = { read: 0, unreadable: 0 };
  const collections = await instanceTaskDb("background_work").collection.findMany({ select: { id: true } });
  await forEachNotClosed(collections, async ({ id }) => {
    const { read, unreadable } = await fillTilePerforations(id);
    filled.read += read;
    filled.unreadable += unreadable;
  });
  return filled;
}

/** One collection's open tiles: at boot, and after the resolution of one of its scans was corrected. */
export async function fillTilePerforations(collectionId: string): Promise<FilledPerforations> {
  let read = 0;
  let unreadable = 0;
  let cursor: string | undefined;
  for (;;) {
    const page = await collectionDb(collectionId).scanTile.findMany({
      where: {
        collectionId,
        state: { in: [...OPEN_TILE_STATES] },
        frontSheetId: { not: null },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: "asc" },
      take: PAGE,
      select: {
        id: true,
        frontSheetId: true,
        frontW: true,
        frontH: true,
        frontTurn: true,
        frontPerforation: true,
        photos: {
          where: { role: "front" },
          select: { id: true, storageBackend: true, storageKey: true, mime: true },
        },
      },
    });
    if (page.length === 0) return { read, unreadable };
    const scales = await sheetScales(collectionId, page.flatMap((tile) => tile.frontSheetId ?? []));
    for (const tile of page) {
      const photo = tile.photos[0];
      const stated = tile.frontSheetId ? scales.get(tile.frontSheetId) : null;
      if (!photo || !stated || !tile.frontW || !tile.frontH) continue;
      const turn = asQuarterTurn(tile.frontTurn);
      const scale = scaleForTurn(stated, turn);
      const stored = parseStoredPerforation(tile.frontPerforation);
      if (stored && readingStands(stored, scale)) continue;
      try {
        const reading = await readPicturePerforation(
          await readBytes(photo),
          turnedSize({ width: tile.frontW, height: tile.frontH }, turn),
          scale
        );
        // Turned or cut again meanwhile, the tile has another picture, read when it was made.
        await collectionDb(collectionId).scanTile.updateMany({
          where: { id: tile.id, photos: { some: { id: photo.id } } },
          data: { frontPerforation: reading as unknown as Prisma.InputJsonValue },
        });
        read++;
      } catch {
        unreadable++;
      }
    }
    cursor = page[page.length - 1].id;
  }
}

async function readBytes(photo: { storageBackend: string; storageKey: string; mime: string }): Promise<Buffer> {
  const object = await getStorage(photo.storageBackend).get(
    variantKey(photo.storageKey, "full", photo.mime),
    photo.mime,
    "delivery"
  );
  const chunks: Buffer[] = [];
  for await (const chunk of object.stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}
