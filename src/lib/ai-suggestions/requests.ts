import "server-only";
import { collectionDb } from "../db-handles";
import { ScanAuthError, ScanValidationError, assertScanCollectionOwner } from "../scan-sheets";
import { ASKED_PRIORITY, CARD_PRIORITY, conditionCheckSettings, enqueueConditionReads, kickAiSuggestions } from "./queue";
import { asAiSuggestionStatus, normalizeAiHint, waitsForAi } from "./tile-ai";

// What the collector asks for from the tile dialog (#3181): read this tile now — the first time on a
// collection that reads on demand, or again — and, when a tile still waiting in the card's queue is
// opened, read it next. And from the card's menu (#3182): read every tile of the card still waiting.

/** A row put in line. `hint` is the collector's words for this read (#3206): a read asked without
 *  one — the card's, or a plain *Suggest again* — clears the last one, so a hint never outlives the
 *  read it was given for. */
function queuedRow(trigger: "asked" | "card", now: Date, hint: string | null = null) {
  return {
    status: "queued",
    trigger,
    priority: trigger === "asked" ? ASKED_PRIORITY : CARD_PRIORITY,
    queuedAt: now,
    notBefore: null,
    startedAt: null,
    finishedAt: null,
    attempts: 0,
    error: null,
    blockedReason: null,
    hint,
  };
}

async function assertAiReady(collectionId: string): Promise<void> {
  const settings = await collectionDb(collectionId).aiSuggestionSettings.findUnique({
    where: { collectionId },
    select: { enabled: true, apiKeySealed: true },
  });
  if (!settings?.apiKeySealed) throw new ScanValidationError("Add an API key in Settings → AI suggestions first.");
  if (!settings.enabled) throw new ScanValidationError("Switch AI suggestions on in Settings → AI suggestions first.");
}

/**
 * Put tiles in line to be read, ahead of the card's queue. A tile being read right now is left to
 * finish; one already read is read again, and its AI rows replaced when the new answer comes. With
 * a hint (#3206), each tile's read is asked with it.
 */
export async function requestTileSuggestions(
  ownerId: string,
  collectionId: string,
  tileIds: string[],
  now = new Date(),
  hint?: string | null
): Promise<void> {
  const ids = [...new Set(tileIds)];
  if (ids.length === 0) throw new ScanValidationError("Pick at least one tile.");
  const tiles = await collectionDb(collectionId).scanTile.findMany({
    where: { id: { in: ids }, collectionId },
    select: { id: true, state: true, frontSheetId: true, aiSuggestion: { select: { status: true } } },
  });
  if (tiles.length !== ids.length) throw new ScanAuthError("Tile not found or access denied.");
  await assertScanCollectionOwner(ownerId, collectionId);
  for (const tile of tiles) {
    // Only a tile still waiting is sent (#3181): a settled one has its answer, and a set-aside one
    // waits on something at the desk, not on a reading of its picture.
    if (tile.state === "parked") throw new ScanValidationError("A set-aside tile is not sent to the AI. Put it back first.");
    if (tile.state !== "unidentified") throw new ScanValidationError("That tile has already been settled.");
    if (!tile.frontSheetId) throw new ScanValidationError("This tile has no front picture to read.");
  }
  await assertAiReady(collectionId);

  for (const tile of tiles) {
    if (tile.aiSuggestion?.status === "running") continue;
    const queued = queuedRow("asked", now, normalizeAiHint(hint));
    await collectionDb(collectionId).scanTileSuggestion.upsert({
      where: { tileId: tile.id },
      create: { tileId: tile.id, collectionId, ...queued },
      update: queued,
    });
  }
  kickAiSuggestions();
}

/** The collector opened a tile still waiting in the card's queue: read it next. */
export async function bumpTileSuggestion(
  ownerId: string,
  collectionId: string,
  tileId: string
): Promise<void> {
  const tile = await collectionDb(collectionId).scanTile.findUnique({ where: { id: tileId, collectionId }, select: { id: true } });
  if (!tile) throw new ScanAuthError("Tile not found or access denied.");
  await assertScanCollectionOwner(ownerId, collectionId);
  const bumped = await collectionDb(collectionId).scanTileSuggestion.updateMany({
    where: { tileId, status: "queued", priority: { lt: ASKED_PRIORITY } },
    data: { priority: ASKED_PRIORITY },
  });
  if (bumped.count > 0) kickAiSuggestions();
}

/**
 * *Suggest for waiting tiles* on a card (#3182): put in line every tile of `tileIds` that is still
 * waiting for a shortlist — never read, failed, paused or skipped. The rest are passed over rather
 * than refused: the card's list was drawn a moment ago, and a tile identified or read since is the
 * collector's work going on, not a mistake. Tiles the collector ruled stamps out on keep them out,
 * because a read never suggests a ruled-out stamp. Returns how many were put in line.
 */
export async function requestWaitingSuggestions(
  ownerId: string,
  collectionId: string,
  tileIds: string[],
  now = new Date()
): Promise<number> {
  const ids = [...new Set(tileIds)];
  if (ids.length === 0) return 0;
  const tiles = await collectionDb(collectionId).scanTile.findMany({
    where: { id: { in: ids }, collectionId },
    select: { id: true, state: true, frontSheetId: true, aiSuggestion: { select: { status: true } } },
  });
  if (tiles.length !== ids.length) throw new ScanAuthError("Tile not found or access denied.");
  await assertScanCollectionOwner(ownerId, collectionId);
  await assertAiReady(collectionId);

  const waiting = tiles.filter((t) =>
    waitsForAi({
      state: t.state,
      hasFront: t.frontSheetId != null,
      aiStatus: t.aiSuggestion ? asAiSuggestionStatus(t.aiSuggestion.status) : null,
      aiRows: 0,
    })
  );
  for (const [i, tile] of waiting.entries()) {
    // A millisecond apart, so the card is read in the order its tiles were given — the strip's.
    const queued = queuedRow("card", new Date(now.getTime() + i));
    await collectionDb(collectionId).scanTileSuggestion.upsert({
      where: { tileId: tile.id },
      create: { tileId: tile.id, collectionId, ...queued },
      update: queued,
    });
  }
  if (waiting.length > 0) kickAiSuggestions();
  return waiting.length;
}

/**
 * *✦ Check marks* on a card (#3427): put in line the condition read of every tile of `tileIds` that
 * still needs one — a card cut before the check existed, or while it was off. Under the same switch
 * and key as the check after a cut (and the same monthly limit, which the worker checks): with the
 * check off it is refused, so the press is never a silent nothing. Only tiles whose front was never
 * read are taken; waiting and parked ones with a front, as after a cut. Returns how many were put in line.
 */
export async function requestConditionChecks(
  ownerId: string,
  collectionId: string,
  tileIds: string[]
): Promise<number> {
  const ids = [...new Set(tileIds)];
  if (ids.length === 0) return 0;
  const tiles = await collectionDb(collectionId).scanTile.findMany({
    where: { id: { in: ids }, collectionId },
    select: { id: true, conditionRead: { select: { front: true } } },
  });
  if (tiles.length !== ids.length) throw new ScanAuthError("Tile not found or access denied.");
  await assertScanCollectionOwner(ownerId, collectionId);
  if (!(await conditionCheckSettings(collectionId))) {
    throw new ScanValidationError("Checking condition marks is switched off in Settings → AI suggestions.");
  }
  // Only tiles whose front was never read: a tile already checked is not the press's business (its
  // back, or a second read, is queued by the scan code when it is due).
  const unread = tiles.filter((t) => t.conditionRead?.front == null).map((t) => t.id);
  if (unread.length === 0) return 0;
  return enqueueConditionReads(collectionId, { tileIds: unread });
}
