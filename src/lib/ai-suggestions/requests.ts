import "server-only";
import { prisma } from "../db";
import { ScanAuthError, ScanValidationError, assertScanCollectionOwner } from "../scan-sheets";
import { kickAiSuggestions } from "./queue";

// What the collector asks for from the tile dialog (#3181): read this tile now — the first time on a
// collection that reads on demand, or again — and, when a tile still waiting in the card's queue is
// opened, read it next.

/** A tile the collector asked about goes ahead of the card's queue. */
const ASKED_PRIORITY = 10;

/**
 * Put tiles in line to be read, ahead of the card's queue. A tile being read right now is left to
 * finish; one already read is read again, and its AI rows replaced when the new answer comes.
 */
export async function requestTileSuggestions(
  ownerId: string,
  tileIds: string[],
  now = new Date()
): Promise<void> {
  const ids = [...new Set(tileIds)];
  if (ids.length === 0) throw new ScanValidationError("Pick at least one tile.");
  const tiles = await prisma.scanTile.findMany({
    where: { id: { in: ids } },
    select: { id: true, collectionId: true, state: true, frontSheetId: true, aiSuggestion: { select: { status: true } } },
  });
  if (tiles.length !== ids.length) throw new ScanAuthError("Tile not found or access denied.");
  const collectionIds = [...new Set(tiles.map((t) => t.collectionId))];
  for (const collectionId of collectionIds) await assertScanCollectionOwner(ownerId, collectionId);
  for (const tile of tiles) {
    // Only a tile still waiting is sent (#3181): a settled one has its answer, and a set-aside one
    // waits on something at the desk, not on a reading of its picture.
    if (tile.state === "parked") throw new ScanValidationError("A set-aside tile is not sent to the AI. Put it back first.");
    if (tile.state !== "unidentified") throw new ScanValidationError("That tile has already been settled.");
    if (!tile.frontSheetId) throw new ScanValidationError("This tile has no front picture to read.");
  }
  const settings = await prisma.aiSuggestionSettings.findUnique({
    where: { collectionId: collectionIds[0] },
    select: { enabled: true, apiKeySealed: true },
  });
  if (!settings?.apiKeySealed) throw new ScanValidationError("Add an API key in Settings → AI suggestions first.");
  if (!settings.enabled) throw new ScanValidationError("Switch AI suggestions on in Settings → AI suggestions first.");

  for (const tile of tiles) {
    if (tile.aiSuggestion?.status === "running") continue;
    const queued = {
      status: "queued",
      trigger: "asked",
      priority: ASKED_PRIORITY,
      queuedAt: now,
      notBefore: null,
      startedAt: null,
      finishedAt: null,
      attempts: 0,
      error: null,
      blockedReason: null,
    };
    await prisma.scanTileSuggestion.upsert({
      where: { tileId: tile.id },
      create: { tileId: tile.id, collectionId: tile.collectionId, ...queued },
      update: queued,
    });
  }
  kickAiSuggestions();
}

/** The collector opened a tile still waiting in the card's queue: read it next. */
export async function bumpTileSuggestion(ownerId: string, tileId: string): Promise<void> {
  const tile = await prisma.scanTile.findUnique({ where: { id: tileId }, select: { collectionId: true } });
  if (!tile) throw new ScanAuthError("Tile not found or access denied.");
  await assertScanCollectionOwner(ownerId, tile.collectionId);
  const bumped = await prisma.scanTileSuggestion.updateMany({
    where: { tileId, status: "queued", priority: { lt: ASKED_PRIORITY } },
    data: { priority: ASKED_PRIORITY },
  });
  if (bumped.count > 0) kickAiSuggestions();
}
