import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { collectionDb } from "../db-handles";
import { PRIORITY_OF, priorityBelow, type JobClass } from "../platform/job-classes";
import { kickQueue } from "../platform/jobs";
import {
  conditionFlags,
  conditionWorkNeeded,
  expectationsFromColumns,
  storedConditionReads,
  tilePictures,
} from "../condition-traits";
import { logError } from "../platform/server-log";

// The front of the AI suggestion queue (#3181; ADR-0089, ADR-0018): what puts a tile in line. The
// queue is the `scan_tile_suggestion` table, one row per tile; `worker.ts` works it.
//
// This module imports nothing of the scan modules, because `scan-sheets.ts` imports it — a cut is
// what queues a card's tiles — and the worker, which does need them, must not be pulled into that
// module's graph.

/** The worker's id in the job registry; the worker itself is out of this module's reach. */
export const AI_SUGGESTION_WORKER = "ai-suggestion-worker";
/** The workers of what a press starts and does not wait for (#3452): the batches sent through the
 *  Batch API and their rounds, a catalogue fill being prepared, a photo taken on the phone. */
export const AI_BATCH_WORKER = "ai-batch-worker";
export const AI_CATALOGUE_FILL_WORKER = "ai-catalogue-fill-worker";
export const AI_PHOTO_WORKER = "ai-photo-worker";
/** Reads the photos of a lot somebody offers (#3815). */
export const AI_LOT_PHOTO_WORKER = "ai-lot-photo-worker";

/** A tile the collector asked about goes ahead of the card's queue — and the worker keeps a slot for
 *  it, so it never waits behind a card being read (#3191). */
export const ASKED_PRIORITY = PRIORITY_OF.interactive;
/** A card the collector asked for goes ahead of the cards read after their cut, behind a tile. */
export const CARD_PRIORITY = PRIORITY_OF.soon;

/** The tiles that wait in one of the two queues of reads, as jobs that stand in it
 * (`platform/shared-queue.ts`): put off after an attempt, or on hold while the collection's settings, key or
 * limit do not let them be read. */
export const standingTiles = (table: "scan_tile_suggestion" | "scan_tile_condition_read", now: Date) => Prisma.sql`
  SELECT "collectionId", "tileId" AS "id", "priority", 0 AS "behind", "queuedAt" AS "turn", "queuedAt",
         COALESCE("notBefore", "queuedAt") AS "since", "attempts",
         "status" = 'paused' OR COALESCE("notBefore" > ${now}, false) AS "later",
         CASE WHEN "status" = 'queued' AND "notBefore" > ${now} THEN "notBefore" END AS "until"
  FROM ${Prisma.raw(`"${table}"`)} WHERE "status" IN ('queued', 'paused')`;

/** Let the worker know there is work, so a tile starts now rather than on the next poll. */
export function kickAiSuggestions(): void {
  kickQueue(AI_SUGGESTION_WORKER);
}

/**
 * Queue the tiles a front cut just made, when the collection reads tiles after the cut. Tiles still
 * to be identified, with a front picture, and not already in line. Returns how many were queued.
 * Never refuses the cut: a collection with suggestions off, or no key, queues nothing.
 */
export async function enqueueAfterCut(collectionId: string, sheetId: string): Promise<number> {
  const settings = await collectionDb(collectionId).aiSuggestionSettings.findUnique({
    where: { collectionId },
    select: { enabled: true, runWhen: true, apiKeySealed: true },
  });
  if (!settings?.enabled || settings.runWhen !== "after_cut" || !settings.apiKeySealed) return 0;
  const tiles = await collectionDb(collectionId).scanTile.findMany({
    where: { collectionId, frontSheetId: sheetId, state: "unidentified", aiSuggestion: { is: null } },
    select: { id: true },
    orderBy: { position: "asc" },
  });
  if (tiles.length === 0) return 0;
  // A millisecond apart, in reading order, so the card is read the way the strip shows it.
  const base = Date.now();
  const queued = await collectionDb(collectionId).scanTileSuggestion.createMany({
    data: tiles.map((t, i) => ({ tileId: t.id, collectionId, trigger: "cut", priority: PRIORITY_OF.background, queuedAt: new Date(base + i) })),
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
  const r = await collectionDb(collectionId).scanTileSuggestion.updateMany({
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

export const AI_CONDITION_WORKER = "ai-condition-worker";

export function kickAiConditionReads(): void {
  kickQueue(AI_CONDITION_WORKER);
}

/** The tile states a mark is still being checked in: waiting, or set aside to come back to. */
const CHECKED_TILE_STATES = ["unidentified", "parked"];

/** The collection's condition check settings, or null when nothing is to be queued. */
export async function conditionCheckSettings(
  collectionId: string
): Promise<{ sendBack: boolean; askSecond: boolean; showWeaker: boolean } | null> {
  const s = await collectionDb(collectionId).aiSuggestionSettings.findUnique({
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

/**
 * Put in line the tiles of `where` that need a condition read now (a waiting or parked tile with a
 * front). Returns how many were queued. The scan code calls it best-effort, after its own write. `as` says
 * who waits: one asked about while it is in line for less is raised (#3623).
 */
export async function enqueueConditionReads(
  collectionId: string,
  where: { tileIds?: readonly string[]; frontSheetId?: string; backSheetId?: string; purchaseId?: string; batchNo?: number },
  as: JobClass = "soon"
): Promise<number> {
  const settings = await conditionCheckSettings(collectionId);
  if (!settings) return 0;
  const tiles = await collectionDb(collectionId).scanTile.findMany({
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
  const inLine = tiles.filter((tile) => tile.conditionRead?.status === "queued").map((tile) => tile.id);
  if (inLine.length > 0) {
    await collectionDb(collectionId).scanTileConditionRead.updateMany({
      where: { tileId: { in: inLine }, status: "queued", priority: priorityBelow(as) },
      data: { priority: PRIORITY_OF[as] },
    });
  }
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
    const queued = {
      status: "queued",
      priority: PRIORITY_OF[as],
      blockedReason: null,
      error: null,
      notBefore: null,
      attempts: 0,
      queuedAt: new Date(base + i),
    };
    await collectionDb(collectionId).scanTileConditionRead.upsert({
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
  const r = await collectionDb(collectionId).scanTileConditionRead.updateMany({
    where: { collectionId, status: "paused" },
    data: { status: "queued", blockedReason: null, notBefore: null, attempts: 0 },
  });
  if (r.count > 0) kickAiConditionReads();
  return r.count;
}

/**
 * Note how the collector answered a red frame (#3426) on the tile's latest condition read in the
 * ledger: `changed` (the mark was changed to a condition that fits) or `kept` (*Mark is right*).
 * Only the first answer counts, so the flag precision in Settings (#3427) counts frames, not
 * clicks. Bookkeeping, never a reason for the answer to fail: an error is logged and swallowed.
 */
export async function noteConditionOutcome(
  collectionId: string,
  tileId: string,
  outcome: "changed" | "kept"
): Promise<void> {
  try {
    const ledger = await collectionDb(collectionId).aiUsage.findFirst({
      where: { tileId, purpose: "condition" },
      orderBy: { createdAt: "desc" },
      select: { id: true, outcome: true },
    });
    if (!ledger || ledger.outcome) return;
    await collectionDb(collectionId).aiUsage.update({ where: { id: ledger.id }, data: { outcome } });
  } catch (err) {
    logError(`[ai-suggestions] noting the condition outcome of tile ${tileId} failed`, err);
  }
}
