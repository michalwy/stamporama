import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "../collection-owner";
import type { DbTransaction } from "../db";
import { collectionDb, instanceTaskDb } from "../db-handles";
import { kickQueue } from "../platform/jobs";
import { PRIORITY_OF } from "../platform/job-classes";
import type { Narrowing } from "../platform/shared-queue";
import { together, type Waiting } from "../platform/turns";
import type { OperationContext } from "../agent-api/types";
import { monthSpendMicroUsd, openAiAccess, recordAiUsage } from "./access";
import { cancelAiBatch, submitAiBatch, type AiBatchHandler, type AiBatchPurpose } from "./batches";
import { LOOKING_TEXT } from "./batch-send-rules";
import {
  DEFAULT_COMPARE_TILES,
  MAX_COMPARE_TILES,
  MAX_NO_HURRY_TILES,
  compareEstimateMicroUsd,
  compareFigures,
  keepPicturesByReference,
  pictureKey,
  pictureReferences,
  restorePictures,
  type CompareFigures,
  type PictureSource,
} from "./batch-read-rules";
import { AI_MODELS, DEFAULT_AI_MODEL, currentAiModelId, type AiTokenUsage } from "./models";
import { AI_BATCH_WORKER } from "./queue";
import {
  areaPaths,
  openTileRead,
  stampPicture,
  takeTileTurn,
  tilePicture,
  tileReadFrame,
  tileReadParams,
  type ReadState,
  type TileReadResult,
  type TileReadSetup,
} from "./read-tile";
import { readOutcome, type AiOutcome } from "./shortlist-rules";
import { AI_BLOCKED_TEXT } from "./structured-call";
import { applySuggestion } from "./apply-suggestion";
import { logError } from "../platform/server-log";

// Tile reads through the Batch API (#3271; ADR-0089 §15), at half price, for work nobody waits on:
//
// - **Compare on my tiles**: a model re-reads already-identified tiles **blind** — the read is the
//   tile read itself, told nothing of the answer — and each read is scored against the
//   identification as the hit rate is (#3182). Nothing is written to the tiles.
// - **Suggest for waiting tiles (no hurry)**: a card's waiting tiles read the same way, the answer put
//   on each tile exactly as the live queue puts it.
//
// The tile read is a tool loop and a batch answers one request, so **each batch round is one turn**:
// the round's answers are collected (`TILE_BATCH_HANDLER`, inside the batch's collection), then
// `advanceBatchReads` takes each read a turn further — its tools answered in-process — and sends the
// next round. Between rounds a read's conversation is kept with its pictures by reference.
//
// **The rounds are the batch worker's alone** (`batch-worker.ts`, #3452; ADR-0094 §8): a press writes
// the reads and wakes it. The reads are its queue, a collection's round at a time (#3537). A round is
// sent once with two processes at it all the same, since the batch and the reads it carries are written
// together before it leaves, and only while every one of them still waits at the turn it was prepared
// for.

/** At most this many requests in one batch: a round with pictures stays well inside the API's size cap. */
const REQUESTS_PER_BATCH = 100;
/** How long a collection's reads are left alone after a round could not go out. */
const TRY_AGAIN_AFTER_MS = 60_000;

/** What a read keeps between rounds. */
interface KeptConversation {
  messages: Anthropic.MessageParam[];
  seen: [string, string][];
  viewed: string[];
  ruledOut: string[];
}

type BatchReadKind = "compare" | "suggest_batch";

/** What a live tile read of `model` has typically cost this collection, from its last reads. */
async function typicalLiveReadMicroUsd(collectionId: string, model: string): Promise<number | null> {
  const rows = await collectionDb(collectionId).aiUsage.findMany({
    where: { collectionId, purpose: "suggest", model },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { costMicroUsd: true },
  });
  if (rows.length === 0) return null;
  return Math.round(rows.reduce((sum, r) => sum + r.costMicroUsd, 0) / rows.length);
}

/** Whether `estimate` still fits in what is left of the month's limit — the sentence when it does not. */
async function limitRefusal(collectionId: string, limitCents: number, estimate: number): Promise<string | null> {
  const spent = await monthSpendMicroUsd(collectionId);
  const limit = limitCents * 10_000;
  if (spent + estimate <= limit) return null;
  const left = Math.max(0, limit - spent);
  return `This may cost up to ${(estimate / 1_000_000).toFixed(2)} USD and ${(left / 1_000_000).toFixed(2)} USD of this month's limit is left. Raise the limit or wait for the 1st.`;
}

/** The identified tiles a comparison may re-read: newest first, with a front picture and a copy. */
function identifiedTilesWhere(collectionId: string): Prisma.ScanTileWhereInput {
  return { collectionId, state: "consumed", itemId: { not: null }, frontSheetId: { not: null } };
}

// ── Compare on my tiles ──────────────────────────────────────────────────────────────────────────

export interface CompareEstimate {
  model: string;
  tiles: number;
  available: number;
  estimateMicroUsd: number;
}

/** What a comparison of `tiles` with `model` would re-read and may cost — shown before it starts. */
export async function estimateCompareRun(
  ownerId: string,
  collectionId: string,
  input: { model?: string; tiles?: number }
): Promise<CompareEstimate> {
  await assertCollectionOwner(ownerId, collectionId);
  const model = currentAiModelId(input.model ?? "") ?? DEFAULT_AI_MODEL;
  const available = await collectionDb(collectionId).scanTile.count({ where: identifiedTilesWhere(collectionId) });
  const wanted = Math.min(MAX_COMPARE_TILES, Math.max(1, Math.floor(input.tiles ?? DEFAULT_COMPARE_TILES)));
  const tiles = Math.min(wanted, available);
  const typical = await typicalLiveReadMicroUsd(collectionId, model);
  return { model, tiles, available, estimateMicroUsd: compareEstimateMicroUsd(model, tiles, typical) };
}

export type StartBatchReadResult = { ok: true; tiles: number } | { ok: false; message: string };

/** Start a comparison: its reads written, for the batch worker to send. Writes no tile. */
export async function startCompareRun(
  ownerId: string,
  collectionId: string,
  input: { model?: string; tiles?: number }
): Promise<StartBatchReadResult> {
  const estimate = await estimateCompareRun(ownerId, collectionId, input);
  if (estimate.tiles === 0) return { ok: false, message: "No identified tile with a picture to compare on yet." };
  const running = await collectionDb(collectionId).aiCompareRun.count({ where: { collectionId, status: "running" } });
  if (running > 0) return { ok: false, message: "A comparison is running already. Start the next one when it is back." };
  const access = await openAiAccess(collectionId, "suggest");
  if (!access.ok) return { ok: false, message: AI_BLOCKED_TEXT[access.reason] };
  const refusal = await limitRefusal(collectionId, access.settings.monthlyLimitCents, estimate.estimateMicroUsd);
  if (refusal) return { ok: false, message: refusal };

  const tiles = await collectionDb(collectionId).scanTile.findMany({
    where: identifiedTilesWhere(collectionId),
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: estimate.tiles,
    select: { id: true },
  });
  await collectionDb(collectionId).aiCompareRun.create({
    data: {
      collectionId,
      model: estimate.model,
      tileCount: tiles.length,
      estimateMicroUsd: estimate.estimateMicroUsd,
      reads: {
        create: tiles.map((t) => ({ collectionId, kind: "compare", tileId: t.id, model: estimate.model })),
      },
    },
  });
  kickQueue(AI_BATCH_WORKER);
  return { ok: true, tiles: tiles.length };
}

/** Stop a running comparison: what is out is cancelled at the provider, what is back stays scored. */
export async function cancelCompareRun(ownerId: string, collectionId: string, runId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const run = await collectionDb(collectionId).aiCompareRun.findFirst({ where: { id: runId, collectionId, status: "running" } });
  if (!run) return;
  const sent = await collectionDb(collectionId).aiBatchRead.findMany({
    where: { runId, status: "sent", batchId: { not: null } },
    select: { batchId: true },
    distinct: ["batchId"],
  });
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.aiBatchRead.updateMany({
      where: { runId, status: { in: ["waiting", "sent", "answered"] } },
      data: { status: "canceled", finishedAt: new Date(), response: Prisma.DbNull },
    });
    await tx.aiCompareRun.update({ where: { id: runId }, data: { status: "canceled", finishedAt: new Date() } });
  });
  for (const { batchId } of sent) {
    await cancelAiBatch(collectionId, batchId!).catch((err) =>
      logError(`[ai-batch-reads] stopping batch ${batchId} failed`, err)
    );
  }
  // A read cancelled with turns already paid for still goes on the ledger.
  const paid = await collectionDb(collectionId).aiBatchRead.findMany({ where: { runId, status: "canceled", turn: { gt: 0 } } });
  for (const read of paid) await ledgerRow(read);
}

export interface CompareRunView {
  id: string;
  model: string;
  status: string;
  createdAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  estimateMicroUsd: number;
  /** The round being read: the furthest turn any of its reads has reached. */
  round: number;
  figures: CompareFigures;
}

/** The live hit rate of one model over the last 90 days, from the ledger (#3182). */
export interface LiveHitRate {
  model: string;
  identified: number;
  first: number;
  listed: number;
}

/** A model a comparison can use, with what a live read of it has typically cost here — the page
 *  works the estimate out from it as the tile count is typed. */
export interface CompareModel {
  model: string;
  label: string;
  typicalLiveMicroUsd: number | null;
}

export interface CompareStatus {
  runs: CompareRunView[];
  live: LiveHitRate[];
  available: number;
  models: CompareModel[];
}

/** The comparisons so far (the latest ten) and the live hit rate they are read beside. */
export async function getCompareStatus(ownerId: string, collectionId: string, now = new Date()): Promise<CompareStatus> {
  await assertCollectionOwner(ownerId, collectionId);
  const [runs, liveRows, available, models] = await Promise.all([
    collectionDb(collectionId).aiCompareRun.findMany({
      where: { collectionId },
      orderBy: { createdAt: "desc" },
      take: 10,
      include: { reads: { select: { status: true, outcome: true, costMicroUsd: true, turn: true } } },
    }),
    collectionDb(collectionId).aiUsage.groupBy({
      by: ["model", "outcome"],
      where: {
        collectionId,
        purpose: { in: ["suggest", "escalate", "suggest_batch"] },
        outcome: { not: null },
        createdAt: { gte: new Date(now.getTime() - 90 * 24 * 3600 * 1000) },
      },
      _count: { _all: true },
    }),
    collectionDb(collectionId).scanTile.count({ where: identifiedTilesWhere(collectionId) }),
    Promise.all(
      AI_MODELS.map(async (m) => ({ model: m.id, label: m.label, typicalLiveMicroUsd: await typicalLiveReadMicroUsd(collectionId, m.id) }))
    ),
  ]);
  const live = new Map<string, LiveHitRate>();
  for (const row of liveRows) {
    const hit = live.get(row.model) ?? { model: row.model, identified: 0, first: 0, listed: 0 };
    hit.identified += row._count._all;
    if (row.outcome === "first") hit.first += row._count._all;
    if (row.outcome === "listed") hit.listed += row._count._all;
    live.set(row.model, hit);
  }
  return {
    available,
    models,
    live: [...live.values()].sort((a, b) => b.identified - a.identified),
    runs: runs.map((run) => ({
      id: run.id,
      model: run.model,
      status: run.status,
      createdAt: run.createdAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      durationMs: run.finishedAt ? run.finishedAt.getTime() - run.createdAt.getTime() : null,
      estimateMicroUsd: run.estimateMicroUsd,
      round: run.reads.reduce((max, r) => Math.max(max, r.turn), 0),
      figures: compareFigures(
        run.reads.map((r) => ({ status: r.status, outcome: (r.outcome as AiOutcome | null) ?? null, costMicroUsd: r.costMicroUsd }))
      ),
    })),
  };
}

// ── Suggest for waiting tiles (no hurry) ─────────────────────────────────────────────────────────

/**
 * Send a card's waiting tiles through the batch instead of the live queue. Each tile's read says
 * `batched` until its answer arrives; a tile identified, or asked about again, meanwhile is left as
 * the collector left it when the answer comes.
 */
export async function startNoHurrySuggestions(
  ownerId: string,
  collectionId: string,
  tileIds: readonly string[]
): Promise<StartBatchReadResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const access = await openAiAccess(collectionId, "suggest");
  if (!access.ok) return { ok: false, message: AI_BLOCKED_TEXT[access.reason] };
  const tiles = await collectionDb(collectionId).scanTile.findMany({
    where: {
      id: { in: [...new Set(tileIds)].slice(0, MAX_NO_HURRY_TILES) },
      collectionId,
      state: "unidentified",
      frontSheetId: { not: null },
      OR: [{ aiSuggestion: null }, { aiSuggestion: { status: { notIn: ["queued", "running", "batched"] } } }],
    },
    select: { id: true },
  });
  if (tiles.length === 0) return { ok: false, message: "No tile on this card is waiting for a suggestion." };
  const typical = await typicalLiveReadMicroUsd(collectionId, access.model);
  const refusal = await limitRefusal(
    collectionId,
    access.settings.monthlyLimitCents,
    compareEstimateMicroUsd(access.model, tiles.length, typical)
  );
  if (refusal) return { ok: false, message: refusal };
  const now = new Date();
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const tile of tiles) {
      const reset = {
        status: "batched",
        trigger: "card",
        blockedReason: null,
        error: null,
        notBefore: null,
        queuedAt: now,
        startedAt: null,
        finishedAt: null,
        attempts: 0,
        model: access.model,
        costMicroUsd: 0,
        hint: null,
      };
      await tx.scanTileSuggestion.upsert({
        where: { tileId: tile.id },
        create: { tileId: tile.id, collectionId, ...reset },
        update: reset,
      });
    }
    await tx.aiBatchRead.createMany({
      data: tiles.map((t) => ({ collectionId, kind: "suggest_batch", tileId: t.id, model: access.model })),
    });
  });
  kickQueue(AI_BATCH_WORKER);
  return { ok: true, tiles: tiles.length };
}

// ── Rounds ───────────────────────────────────────────────────────────────────────────────────────

/** Collects one round: each answer kept on its read for `advanceBatchReads`, its cost added. A read
 *  no longer out (a comparison stopped) has its answer dropped, but what it cost goes on the ledger. */
export const TILE_BATCH_HANDLER: AiBatchHandler = {
  ownLedger: true,
  async begin(tx, batch) {
    return async (result) => {
      const read = await tx.aiBatchRead.findFirst({ where: { id: result.customId, batchId: batch.id } });
      if (!read) return;
      if (!result.ok) {
        if (read.status === "sent") {
          await tx.aiBatchRead.update({ where: { id: read.id }, data: { status: "answered", response: Prisma.DbNull, error: result.error } });
        }
        return;
      }
      const tokens = {
        inputTokens: { increment: result.usage.inputTokens },
        outputTokens: { increment: result.usage.outputTokens },
        cacheReadTokens: { increment: result.usage.cacheReadTokens },
        cacheWriteTokens: { increment: result.usage.cacheWriteTokens },
        costMicroUsd: { increment: result.costMicroUsd },
      };
      if (read.status !== "sent") {
        await tx.aiBatchRead.update({ where: { id: read.id }, data: tokens });
        await tx.aiUsage.create({
          data: {
            collectionId: read.collectionId,
            purpose: read.kind,
            model: read.model,
            tileId: read.tileId,
            inputTokens: result.usage.inputTokens,
            outputTokens: result.usage.outputTokens,
            cacheReadTokens: result.usage.cacheReadTokens,
            cacheWriteTokens: result.usage.cacheWriteTokens,
            costMicroUsd: result.costMicroUsd,
            turns: 1,
          },
        });
        return;
      }
      await tx.aiBatchRead.update({
        where: { id: read.id },
        data: {
          ...tokens,
          status: "answered",
          turn: { increment: 1 },
          response: result.message as unknown as Prisma.InputJsonValue,
          error: null,
        },
      });
    };
  },
  async giveBack(tx, batch) {
    await tx.aiBatchRead.updateMany({
      where: { batchId: batch.id, status: "sent" },
      data: { status: "waiting", batchId: null, notBefore: null, error: null },
    });
  },
  // As a round that came back with an error for each: the next pass ends the reads with it.
  async lose(tx, batch, why) {
    await tx.aiBatchRead.updateMany({
      where: { batchId: batch.id, status: "sent" },
      data: { status: "answered", response: Prisma.DbNull, notBefore: null, error: why },
    });
  },
};

type ReadRow = Prisma.AiBatchReadGetPayload<object>;

/** The read's one ledger row, for every turn it was paid for — written when it ends. */
async function ledgerRow(read: ReadRow): Promise<void> {
  if (read.turn === 0 && read.costMicroUsd === 0) return;
  const usage: AiTokenUsage = {
    inputTokens: read.inputTokens,
    outputTokens: read.outputTokens,
    cacheReadTokens: read.cacheReadTokens,
    cacheWriteTokens: read.cacheWriteTokens,
  };
  await recordAiUsage(read.collectionId, {
    purpose: read.kind as BatchReadKind,
    model: read.model,
    usage,
    tileId: read.tileId,
    costMicroUsd: read.costMicroUsd,
    turns: read.turn,
  });
}

/** A comparison's score for one read: its shortlist against the stamps the tile was identified as. */
async function scoreAgainstIdentification(
  collectionId: string,
  tileId: string,
  suggested: readonly string[]
): Promise<AiOutcome | null> {
  const tile = await collectionDb(collectionId).scanTile.findUnique({
    where: { id: tileId },
    select: {
      item: {
        select: {
          stamp: { select: { id: true, parentId: true } },
          stamps: { select: { stamp: { select: { id: true, parentId: true } } } },
        },
      },
    },
  });
  if (!tile?.item) return null;
  const pieces = tile.item.stamps.length > 0 ? tile.item.stamps.map((s) => s.stamp) : [tile.item.stamp];
  return readOutcome(suggested, pieces.map((s) => ({ stampId: s.id, parentId: s.parentId })));
}

const NO_ANSWER_TEXT: Record<"turns" | "cost" | "refusal" | "cut_short", string> = {
  turns: "The model did not settle on an answer.",
  cost: "The read was stopped: it was costing more than a tile should.",
  refusal: "The model declined to read this tile.",
  cut_short: "The model's answer was cut short.",
};

/** End a read: scored (a comparison) or put on its tile (no hurry), and written to the ledger once. */
async function closeRead(read: ReadRow, result: TileReadResult | { kind: "failed"; error: string }): Promise<void> {
  const now = new Date();
  const db = collectionDb(read.collectionId);
  const answer = result.kind === "answer" ? result : null;
  const error =
    result.kind === "no_answer" ? NO_ANSWER_TEXT[result.why] : result.kind === "failed" ? result.error : result.kind === "error" ? "The AI read failed." : null;
  const status = answer ? "done" : result.kind === "no_answer" ? "no_answer" : "failed";
  const suggested = answer ? answer.rows.map((r) => r.stampId) : [];
  const outcome = read.kind === "compare" && answer ? await scoreAgainstIdentification(read.collectionId, read.tileId, suggested) : null;
  const closed = await db.aiBatchRead.updateMany({
    // At the turn it was read at: a process that stood still ends no read another took further.
    where: { id: read.id, status: { in: ["answered", "waiting"] }, turn: read.turn },
    data: {
      status,
      response: Prisma.DbNull,
      suggestedStampIds: suggested,
      readout: answer?.readout || null,
      outcome,
      error,
      finishedAt: now,
    },
  });
  if (closed.count === 0) return;
  await ledgerRow(read);
  if (read.kind !== "suggest_batch") return;

  // No hurry: on the tile exactly as a live read — only while the tile's read is still this one.
  const current = await db.scanTileSuggestion.findUnique({ where: { tileId: read.tileId }, select: { status: true } });
  if (current?.status !== "batched") return;
  if (answer) {
    const { rows, readout } = answer;
    await applySuggestion(read.collectionId, read.tileId, { model: read.model, costMicroUsd: read.costMicroUsd, rows, readout }, now);
  } else {
    await db.scanTileSuggestion.updateMany({
      where: { tileId: read.tileId, status: "batched" },
      data: { status: "failed", error, finishedAt: now, model: read.model, costMicroUsd: read.costMicroUsd },
    });
  }
}

/** The pictures a round needs, read once each however many reads share them. */
async function readPictures(
  context: OperationContext,
  sources: readonly PictureSource[],
  cache: Map<string, { mimeType: string; data: string } | null>
): Promise<void> {
  for (const source of sources) {
    const key = pictureKey(source);
    if (cache.has(key)) continue;
    if ("tile" in source) {
      cache.set(key, await tilePicture(context, source.tile).then((t) => t.picture).catch(() => null));
    } else {
      cache.set(key, await stampPicture(context, source.stamp));
    }
  }
}

/** A kept read set up again: its state, and its conversation with the pictures put back. */
async function reopen(
  context: OperationContext,
  kept: KeptConversation,
  cache: Map<string, { mimeType: string; data: string } | null>
): Promise<TileReadSetup> {
  await readPictures(context, pictureReferences(kept.messages), cache);
  const pictureSources = new Map<string, PictureSource>();
  const messages = restorePictures(kept.messages, (source) => {
    const picture = cache.get(pictureKey(source)) ?? null;
    if (picture) pictureSources.set(picture.data, source);
    return picture;
  });
  const state: ReadState = {
    context,
    areas: await areaPaths(context.collectionId),
    seen: new Map(kept.seen),
    viewed: new Set(kept.viewed),
    ruledOut: new Set(kept.ruledOut),
    pictureSources,
  };
  return { state, ...tileReadFrame(), messages };
}

/** What is kept of a read between rounds. */
function keep(setup: TileReadSetup): KeptConversation {
  const sources = setup.state.pictureSources ?? new Map<string, PictureSource>();
  return {
    messages: keepPicturesByReference(setup.messages, (data) => sources.get(data)),
    seen: [...setup.state.seen],
    viewed: [...setup.state.viewed],
    ruledOut: [...setup.state.ruledOut],
  };
}

async function contextOf(collectionId: string): Promise<OperationContext | null> {
  const collection = await collectionDb(collectionId).collection.findUnique({ where: { id: collectionId }, select: { ownerId: true } });
  return collection ? { ownerId: collection.ownerId, collectionId } : null;
}

/** Reads that need something done now: a turn taken, or the next round sent. */
const due = (now: Date): Prisma.AiBatchReadWhereInput => ({
  status: { in: ["answered", "waiting"] },
  OR: [{ notBefore: null }, { notBefore: { lte: now } }],
});

/** The collections with reads that need something done, and since when: they were asked for then, held back
 * until then, or their answers were collected then. What is done is one round for all of them. */
export async function dueCollections(only: Narrowing = {}, now = new Date()): Promise<Waiting[]> {
  const rows = await instanceTaskDb("background_work").aiBatchRead.groupBy({
    by: ["collectionId", "batchId", "notBefore"],
    where: { ...due(now), ...only },
    _min: { createdAt: true },
  });
  const ids = rows.flatMap(({ batchId }) => batchId ?? []);
  const batches = ids.length
    ? await instanceTaskDb("background_work").aiBatch.findMany({ where: { id: { in: ids } }, select: { id: true, collectedAt: true } })
    : [];
  const collectedAt = new Map(batches.map((batch) => [batch.id, batch.collectedAt]));
  const reads = rows.map(({ collectionId, batchId, notBefore, _min }): Waiting => ({
    collectionId,
    class: "soon",
    jobs: 1,
    since: notBefore ?? (batchId ? collectedAt.get(batchId) : null) ?? _min.createdAt!,
  }));
  return together(reads).map((row) => ({ ...row, jobs: 1 }));
}

/** The rounds that wait, one of a collection, as jobs that stand in the queue (`platform/shared-queue.ts`):
 * for all of its reads that need something done, or, when none can go on yet, put off until the first can. One
 * that is being done is left out, because its reads say nothing of it. */
export const standingRounds = (now: Date) => Prisma.sql`
  SELECT "collectionId", "collectionId" AS "id", ${PRIORITY_OF.soon}::int AS "priority", 0 AS "behind",
         min("since") AS "turn", min("createdAt") AS "queuedAt", min("since") AS "since", NULL::int AS "attempts",
         "later", CASE WHEN "later" THEN min("notBefore") END AS "until"
  FROM (
    SELECT r."collectionId", r."createdAt", r."notBefore", COALESCE(r."notBefore" > ${now}, false) AS "later",
           bool_and(COALESCE(r."notBefore" > ${now}, false)) OVER (PARTITION BY r."collectionId") AS "allLater",
           COALESCE(r."notBefore", b."collectedAt", r."createdAt") AS "since"
    FROM "ai_batch_read" r LEFT JOIN "ai_batch" b ON b."id" = r."batchId"
    WHERE r."status" IN ('answered', 'waiting') AND NOT EXISTS (
      SELECT 1 FROM "lease" l
      WHERE l."name" = 'job/' || ${AI_BATCH_WORKER} || '/' || r."collectionId" || '/' || r."collectionId" AND l."endsAt" > now()
    )
  ) AS "read"
  WHERE "later" = "allLater" GROUP BY "collectionId", "later"`;

/** Since when the collection's round has been asked for, or null when there is none to do. */
export async function roundAskedAt(db: DbTransaction, collectionId: string, now: Date): Promise<Date | null> {
  const { _min } = await db.aiBatchRead.aggregate({ where: { ...due(now), collectionId }, _min: { createdAt: true } });
  return _min.createdAt;
}

/** Is there a round to do in this collection? */
export async function roundIsDue(db: DbTransaction, collectionId: string, now = new Date()): Promise<boolean> {
  return (await db.aiBatchRead.count({ where: { ...due(now), collectionId } })) > 0;
}

/**
 * End what a collection's round would work on, saying why, because it stopped every process that did it.
 * As when a batch is lost: the reads are answered with an error, and the next round only writes that
 * down.
 */
export async function giveUpRound(tx: DbTransaction, collectionId: string, why: string): Promise<boolean> {
  const { count } = await tx.aiBatchRead.updateMany({
    where: { ...due(new Date()), collectionId },
    data: { status: "answered", response: Prisma.DbNull, notBefore: null, error: why },
  });
  return count > 0;
}

/** How many reads wait for the batch worker. */
export function countDueReads(now = new Date()): Promise<number> {
  return instanceTaskDb("background_work").aiBatchRead.count({ where: due(now) });
}

/** Leave a collection's reads alone for a while: their round could not go out, for the reason given. */
export async function holdReads(where: { collectionId: string; ids?: string[] }, error?: string): Promise<void> {
  await collectionDb(where.collectionId).aiBatchRead.updateMany({
    where: {
      collectionId: where.collectionId,
      status: { in: ["answered", "waiting"] },
      ...(where.ids ? { id: { in: where.ids } } : {}),
    },
    data: { notBefore: new Date(Date.now() + TRY_AGAIN_AFTER_MS), ...(error ? { error } : {}) },
  });
}

/** Take every answered read a turn further: its answer checked, or its tools answered for the next round. */
async function takeAnsweredReads(collectionId: string): Promise<void> {
  const answered = await collectionDb(collectionId).aiBatchRead.findMany({
    where: { status: "answered", collectionId },
    orderBy: { createdAt: "asc" },
  });
  if (answered.length === 0) return;
  const context = await contextOf(collectionId);
  if (!context) return;
  const cache = new Map<string, { mimeType: string; data: string } | null>();
  for (const read of answered) {
    try {
      if (!read.response || !read.conversation) {
        await closeRead(read, { kind: "failed", error: read.error ?? "The provider answered with an error." });
        continue;
      }
      const setup = await reopen(context, read.conversation as unknown as KeptConversation, cache);
      const response = read.response as unknown as Anthropic.Message;
      const next = await takeTileTurn(setup, response, read.turn, read.model, read.costMicroUsd);
      if (next.kind === "final") {
        await closeRead(read, next.result);
        continue;
      }
      await collectionDb(collectionId).aiBatchRead.updateMany({
        where: { id: read.id, status: "answered", turn: read.turn },
        data: {
          status: "waiting",
          notBefore: null,
          response: Prisma.DbNull,
          conversation: keep(setup) as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (err) {
      logError(`[ai-batch-reads] read ${read.id} failed`, err);
      await closeRead(read, { kind: "failed", error: "The AI read failed." });
    }
  }
}

type PreparedRead = { read: ReadRow; params: Anthropic.MessageCreateParamsNonStreaming; kept: KeptConversation };

/** Take the reads of a round out of the queue, into the batch that carries them: all of them, or none. */
async function takeRound(tx: DbTransaction, batchId: string, prepared: readonly PreparedRead[]): Promise<boolean> {
  for (const { read, kept } of prepared) {
    const { count } = await tx.aiBatchRead.updateMany({
      where: { id: read.id, status: "waiting", turn: read.turn },
      data: {
        status: "sent",
        batchId,
        error: null,
        notBefore: null,
        conversation: kept as unknown as Prisma.InputJsonValue,
      },
    });
    if (count === 0) return false;
  }
  return true;
}

/** Send every waiting read's next request, a batch per purpose and model. */
async function sendWaitingReads(collectionId: string, now: Date, held: () => boolean): Promise<void> {
  const waiting = await collectionDb(collectionId).aiBatchRead.findMany({
    where: { ...due(now), status: "waiting", collectionId },
    orderBy: { createdAt: "asc" },
  });
  if (waiting.length === 0) return;
  const context = await contextOf(collectionId);
  if (!context) return;
  const groups = new Map<string, ReadRow[]>();
  for (const read of waiting) {
    const key = `${read.kind}|${read.model}`;
    groups.set(key, [...(groups.get(key) ?? []), read]);
  }
  for (const reads of groups.values()) {
    const { kind, model } = reads[0];
    const cache = new Map<string, { mimeType: string; data: string } | null>();
    for (let i = 0; i < reads.length; i += REQUESTS_PER_BATCH) {
      // Another process has the round now, and goes on from what is written down.
      if (!held()) return;
      const chunk = reads.slice(i, i + REQUESTS_PER_BATCH);
      // Asked before every batch: the switch, the key and the month's limit as they are now.
      const access = await openAiAccess(collectionId, "suggest");
      if (!access.ok) {
        // Switched off, no key, the month's limit reached: the reads wait, and say why.
        await holdReads({ collectionId, ids: reads.slice(i).map((r) => r.id) }, AI_BLOCKED_TEXT[access.reason]);
        break;
      }
      const prepared: PreparedRead[] = [];
      for (const read of chunk) {
        try {
          let setup: TileReadSetup;
          if (read.conversation) {
            setup = await reopen(context, read.conversation as unknown as KeptConversation, cache);
          } else {
            // A first round. A comparison is blind: no stamp the collector ruled out is held back,
            // since what they ruled out speaks of the answer. A no-hurry read keeps their ✕ as live.
            const ruledOut =
              kind === "compare"
                ? new Set<string>()
                : new Set(
                    (await collectionDb(collectionId).scanTileRuledOut.findMany({ where: { tileId: read.tileId }, select: { stampId: true } })).map(
                      (r) => r.stampId
                    )
                  );
            setup = await openTileRead({ context, tileId: read.tileId, ruledOut });
          }
          prepared.push({ read, params: tileReadParams(model, setup), kept: keep(setup) });
        } catch (err) {
          logError(`[ai-batch-reads] preparing read ${read.id} failed`, err);
          await closeRead(read, { kind: "failed", error: "The tile's picture could not be read." });
        }
      }
      if (prepared.length === 0) continue;
      const sent = await submitAiBatch(
        access.client,
        TILE_BATCH_HANDLER,
        {
          collectionId,
          purpose: kind as AiBatchPurpose,
          model,
          requests: prepared.map((p) => ({ customId: p.read.id, params: p.params })),
        },
        (tx, batchId) => takeRound(tx, batchId, prepared)
      );
      if (sent.outcome === "sent") continue;
      // Whatever still waits is tried again later; a round nobody saw arrive is looked for first.
      const why = sent.outcome === "refused" ? sent.failure.message : sent.outcome === "unclear" ? LOOKING_TEXT : undefined;
      await holdReads({ collectionId, ids: reads.slice(i).map((r) => r.id) }, why);
      break;
    }
  }
}

/** Mark a comparison done once every one of its reads has ended. */
export async function finishRuns(collectionId?: string): Promise<void> {
  const running = await instanceTaskDb("background_work").aiCompareRun.findMany({
    where: { status: "running", ...(collectionId ? { collectionId } : {}) },
    select: { id: true, collectionId: true, reads: { where: { status: { in: ["waiting", "sent", "answered"] } }, select: { id: true }, take: 1 } },
  });
  for (const run of running) {
    if (run.reads.length > 0) continue;
    const db = collectionDb(run.collectionId);
    const last = await db.aiBatchRead.findFirst({ where: { runId: run.id }, orderBy: { finishedAt: "desc" }, select: { finishedAt: true } });
    await db.aiCompareRun.updateMany({
      where: { id: run.id, status: "running" },
      data: { status: "done", finishedAt: last?.finishedAt ?? new Date() },
    });
  }
}

/**
 * Take a collection's batched reads as far as they can go now: answered turns taken, the next round
 * sent, finished comparisons closed.
 */
export async function advanceBatchReads(collectionId: string, now = new Date(), held = () => true): Promise<void> {
  await takeAnsweredReads(collectionId);
  await sendWaitingReads(collectionId, now, held);
  await finishRuns(collectionId);
}
