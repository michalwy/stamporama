import "server-only";
import { prisma } from "../db";
import {
  conditionFlags,
  conditionWorkNeeded,
  expectationsFromColumns,
  parseSideRead,
  pictureKey,
  type TileConditionReads,
} from "../condition-traits";

// The front of the AI suggestion queue (#3181; ADR-0089, ADR-0018): what puts a tile in line. The
// queue is the `scan_tile_suggestion` table, one row per tile; `worker.ts` works it.
//
// This module imports nothing of the scan modules, because `scan-sheets.ts` imports it — a cut is
// what queues a card's tiles — and the worker, which does need them, must not be pulled into that
// module's graph.

const globalForQueue = globalThis as unknown as { aiSuggestionKick?: () => void };

/** A tile the collector asked about goes ahead of the card's queue — and the worker keeps a slot for
 *  it, so it never waits behind a card being read (#3191). */
export const ASKED_PRIORITY = 10;
/** A card the collector asked for goes ahead of the cards read after their cut, behind a tile. */
export const CARD_PRIORITY = 5;

/** Let the worker know there is work, so a tile starts now rather than on the next poll. Set by
 *  the worker when it starts; before that, and in tests, it does nothing. */
export function setAiSuggestionKick(kick: (() => void) | undefined): void {
  globalForQueue.aiSuggestionKick = kick;
}

export function kickAiSuggestions(): void {
  globalForQueue.aiSuggestionKick?.();
}

/**
 * Queue the tiles a front cut just made, when the collection reads tiles after the cut. Tiles still
 * to be identified, with a front picture, and not already in line. Returns how many were queued.
 * Never refuses the cut: a collection with suggestions off, or no key, queues nothing.
 */
export async function enqueueAfterCut(collectionId: string, sheetId: string): Promise<number> {
  const settings = await prisma.aiSuggestionSettings.findUnique({
    where: { collectionId },
    select: { enabled: true, runWhen: true, apiKeySealed: true },
  });
  if (!settings?.enabled || settings.runWhen !== "after_cut" || !settings.apiKeySealed) return 0;
  const tiles = await prisma.scanTile.findMany({
    where: { collectionId, frontSheetId: sheetId, state: "unidentified", aiSuggestion: { is: null } },
    select: { id: true },
    orderBy: { position: "asc" },
  });
  if (tiles.length === 0) return 0;
  // A millisecond apart, in reading order, so the card is read the way the strip shows it.
  const base = Date.now();
  const queued = await prisma.scanTileSuggestion.createMany({
    data: tiles.map((t, i) => ({ tileId: t.id, collectionId, trigger: "cut", queuedAt: new Date(base + i) })),
    skipDuplicates: true,
  });
  kickAiSuggestions();
  return queued.count;
}

/**
 * Put a collection's paused tiles back in line after a setting changed — switched on, a new key, a
 * higher limit. If what paused them still holds, the worker pauses them again, at the cost of one
 * settings read per tile and nothing sent.
 */
export async function requeuePausedSuggestions(collectionId: string): Promise<number> {
  const r = await prisma.scanTileSuggestion.updateMany({
    where: { collectionId, status: "paused" },
    data: { status: "queued", blockedReason: null, notBefore: null, attempts: 0 },
  });
  if (r.count > 0) kickAiSuggestions();
  return r.count;
}

// ── The condition mark check (#3425; ADR-0089 §17) ───────────────────────────────────────────────
//
// Its own queue, `scan_tile_condition_read`, worked by `condition-check.ts`. A tile is put in line
// whenever something about it may need a read: its front cut, a back cut or paired onto it, a side
// turned, its mark changed. Whether it really needs one is decided here, from what is stored, so a
// mark change on a tile whose sides are read costs nothing and queues nothing — unless the new mark
// contradicts a side outright and Sonnet has not looked at that side yet.

const globalForConditionQueue = globalThis as unknown as { aiConditionKick?: () => void };

export function setAiConditionKick(kick: (() => void) | undefined): void {
  globalForConditionQueue.aiConditionKick = kick;
}

export function kickAiConditionReads(): void {
  globalForConditionQueue.aiConditionKick?.();
}

/** The tile states a mark is still being checked in: waiting, or set aside to come back to. */
const CHECKED_TILE_STATES = ["unidentified", "parked"];

/** The collection's condition check settings, or null when nothing is to be queued. */
export async function conditionCheckSettings(
  collectionId: string
): Promise<{ sendBack: boolean; askSecond: boolean; showWeaker: boolean } | null> {
  const s = await prisma.aiSuggestionSettings.findUnique({
    where: { collectionId },
    select: {
      enabled: true,
      apiKeySealed: true,
      checkConditionMarks: true,
      conditionSendBack: true,
      conditionAskSonnet: true,
      conditionShowWeaker: true,
    },
  });
  if (!s?.enabled || !s.apiKeySealed || !s.checkConditionMarks) return null;
  return { sendBack: s.conditionSendBack, askSecond: s.conditionAskSonnet, showWeaker: s.conditionShowWeaker };
}

export const CONDITION_TILE_SELECT = {
  id: true,
  collectionId: true,
  state: true,
  frontSheetId: true,
  frontX: true,
  frontY: true,
  frontW: true,
  frontH: true,
  frontTurn: true,
  backSheetId: true,
  backX: true,
  backY: true,
  backW: true,
  backH: true,
  backTurn: true,
  markCondition: {
    select: {
      abbreviation: true,
      expectPostmark: true,
      expectOnPiece: true,
      expectPerfin: true,
      expectGum: true,
      expectHinge: true,
    },
  },
  conditionRead: {
    select: { status: true, front: true, frontSecond: true, back: true, backSecond: true, dismissed: true },
  },
} as const;

/** The pictures a tile's sides are now, as `pictureKey` names them. */
export function tilePictures(tile: {
  frontSheetId: string | null;
  frontX: number | null;
  frontY: number | null;
  frontW: number | null;
  frontH: number | null;
  frontTurn: number;
  backSheetId: string | null;
  backX: number | null;
  backY: number | null;
  backW: number | null;
  backH: number | null;
  backTurn: number;
}): { front: string | null; back: string | null } {
  return {
    front: pictureKey({ sheetId: tile.frontSheetId, x: tile.frontX, y: tile.frontY, w: tile.frontW, h: tile.frontH, turn: tile.frontTurn }),
    back: pictureKey({ sheetId: tile.backSheetId, x: tile.backX, y: tile.backY, w: tile.backW, h: tile.backH, turn: tile.backTurn }),
  };
}

/** What is stored for a tile, read back into the rules' shape. */
export function storedConditionReads(row: {
  front: unknown;
  frontSecond: unknown;
  back: unknown;
  backSecond: unknown;
} | null): TileConditionReads {
  return {
    front: parseSideRead(row?.front),
    frontSecond: parseSideRead(row?.frontSecond),
    back: parseSideRead(row?.back),
    backSecond: parseSideRead(row?.backSecond),
  };
}

/**
 * Put in line the tiles of `where` that need a condition read now (a waiting or parked tile with a
 * front). Returns how many were queued. The scan code calls it best-effort, after its own write.
 */
export async function enqueueConditionReads(
  collectionId: string,
  where: { tileIds?: readonly string[]; frontSheetId?: string; backSheetId?: string; purchaseId?: string; batchNo?: number }
): Promise<number> {
  const settings = await conditionCheckSettings(collectionId);
  if (!settings) return 0;
  const tiles = await prisma.scanTile.findMany({
    where: {
      collectionId,
      state: { in: CHECKED_TILE_STATES },
      frontSheetId: where.frontSheetId ?? { not: null },
      ...(where.tileIds ? { id: { in: [...where.tileIds] } } : {}),
      ...(where.backSheetId ? { backSheetId: where.backSheetId } : {}),
      ...(where.purchaseId ? { purchaseId: where.purchaseId } : {}),
      ...(where.batchNo !== undefined ? { batchNo: where.batchNo } : {}),
    },
    select: CONDITION_TILE_SELECT,
    orderBy: [{ batchNo: "asc" }, { position: "asc" }],
  });
  const due = tiles.filter((tile) => {
    const status = tile.conditionRead?.status;
    if (status === "queued" || status === "running") return false;
    const reads = storedConditionReads(tile.conditionRead);
    const pictures = tilePictures(tile);
    const flags = tile.markCondition
      ? conditionFlags({
          expectations: expectationsFromColumns(tile.markCondition),
          reads,
          pictures,
          dismissed: tile.conditionRead?.dismissed ?? [],
          askSecond: settings.askSecond,
        })
      : [];
    const work = conditionWorkNeeded({ reads, pictures, sendBack: settings.sendBack, flags });
    return work.first.length > 0 || work.second.length > 0;
  });
  if (due.length === 0) return 0;
  const base = Date.now();
  for (const [i, tile] of due.entries()) {
    const queued = { status: "queued", blockedReason: null, error: null, notBefore: null, attempts: 0, queuedAt: new Date(base + i) };
    await prisma.scanTileConditionRead.upsert({
      where: { tileId: tile.id },
      create: { tileId: tile.id, collectionId, ...queued },
      update: queued,
    });
  }
  kickAiConditionReads();
  return due.length;
}

/** Put a collection's paused condition reads back in line after a setting changed. */
export async function requeuePausedConditionReads(collectionId: string): Promise<number> {
  const r = await prisma.scanTileConditionRead.updateMany({
    where: { collectionId, status: "paused" },
    data: { status: "queued", blockedReason: null, notBefore: null, attempts: 0 },
  });
  if (r.count > 0) kickAiConditionReads();
  return r.count;
}
