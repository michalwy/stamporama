import "server-only";
import { prisma } from "../db";
import { noteAiFailure, noteAiKeyWorked, openAiAccess, recordAiUsage } from "./access";
import { BATCH_POLL_INTERVAL_MS, pollAiBatches } from "./batches";
import { CATALOGUE_BATCH_HANDLER } from "./catalogue-fill";
import { clearReadProgress, setReadProgress } from "./progress";
import { ASKED_PRIORITY, setAiSuggestionKick } from "./queue";
import { readTile, type TileRead } from "./read-tile";
import {
  ESCALATION_MODEL,
  ESCALATION_PROGRESS_TEXT,
  MAX_ATTEMPTS,
  RETRY_AFTER_MS,
  shouldEscalate,
  type AiBlockedReason,
  type AiShortlistRow,
} from "./shortlist-rules";

/**
 * In-process worker reading queued tiles with the collection's AI model (#3181; ADR-0089, ADR-0018).
 *
 * The scan upload worker's shape: a table-queue (`scan_tile_suggestion`), a timer in the app
 * process started from `instrumentation-node.ts`, and a `kick` so a card's tiles start the moment
 * they are queued. **Four tiles at once**: a read is mostly waiting on the provider, not work here,
 * and four keeps a card of forty to a minute or two without asking the provider for more than an
 * ordinary account allows. **And one more, kept for a tile the collector asked about** (#3191): a
 * press of *Suggest* never waits behind a card being read.
 *
 * Crash safety comes from the queue: a read left `running` by a restart is queued again at boot,
 * and applying a read replaces the tile's AI rows, so reading a tile twice never lists it twice.
 */

const POLL_INTERVAL_MS = 3_000;
/** Paused tiles are looked at this often: what unpauses them is a setting changed or a new month. */
const RESUME_INTERVAL_MS = 30_000;
const CONCURRENCY = 4;
/** Slots beyond those, taken only by a tile the collector asked about (#3191). */
const ASKED_SLOTS = 1;

interface WorkerState {
  running: number;
  lastResumeAt: number;
  /** When open batches (#3265) were last looked at, and whether a look is still going. */
  lastBatchPollAt?: number;
  pollingBatches?: boolean;
  timer?: ReturnType<typeof setInterval>;
}

const globalForWorker = globalThis as unknown as { aiSuggestionWorker?: WorkerState };

function state(): WorkerState {
  if (!globalForWorker.aiSuggestionWorker) globalForWorker.aiSuggestionWorker = { running: 0, lastResumeAt: 0 };
  return globalForWorker.aiSuggestionWorker;
}

interface ClaimedRow {
  tileId: string;
  collectionId: string;
  trigger: string;
  attempts: number;
  /** The collector's hint for this read (#3206), or null. */
  hint: string | null;
  /** The model of the tile's previous read, null when it was never read — how a press of *Suggest
   *  again* is told from a first read (#3272). */
  model: string | null;
}

/** Take the next tile in line: the highest priority, then the longest waiting. */
export async function claimNextSuggestion(
  now = new Date(),
  /** One collection's queue only — the integration suites', which share one database and run side
   *  by side. The worker takes the next tile of every collection. */
  collectionId?: string,
  /** Only a tile of at least this priority — what the slot kept for asked tiles takes (#3191). */
  minPriority?: number
): Promise<ClaimedRow | null> {
  for (;;) {
    const next = await prisma.scanTileSuggestion.findFirst({
      where: {
        status: "queued",
        OR: [{ notBefore: null }, { notBefore: { lte: now } }],
        ...(collectionId ? { collectionId } : {}),
        ...(minPriority !== undefined ? { priority: { gte: minPriority } } : {}),
      },
      orderBy: [{ priority: "desc" }, { queuedAt: "asc" }],
      select: { tileId: true, collectionId: true, trigger: true, attempts: true, hint: true, model: true },
    });
    if (!next) return null;
    // Conditional, so two passes racing for one row give it to exactly one of them.
    const won = await prisma.scanTileSuggestion.updateMany({
      where: { tileId: next.tileId, status: "queued" },
      data: { status: "running", startedAt: now, attempts: { increment: 1 } },
    });
    if (won.count === 1) return { ...next, attempts: next.attempts + 1 };
  }
}

/** Put the read's answer on the tile: its AI rows replaced, the collector's own rows and the stamps
 *  they ruled out left alone. One transaction, re-checking the tile is still open. */
export async function applySuggestion(
  tileId: string,
  input: { model: string; costMicroUsd: number; rows: AiShortlistRow[]; readout: string },
  now = new Date()
): Promise<"done" | "nothing" | "skipped"> {
  return prisma.$transaction(async (tx) => {
    const tile = await tx.scanTile.findUnique({ where: { id: tileId }, select: { state: true } });
    if (!tile || tile.state !== "unidentified") {
      await tx.scanTileSuggestion.updateMany({
        where: { tileId },
        data: { status: "skipped", finishedAt: now, model: input.model, costMicroUsd: input.costMicroUsd },
      });
      return "skipped";
    }
    const [ruledOut, manual] = await Promise.all([
      tx.scanTileRuledOut.findMany({ where: { tileId }, select: { stampId: true } }),
      tx.scanTileCandidate.findMany({ where: { tileId, source: "manual" }, select: { stampId: true } }),
    ]);
    const skip = new Set([...ruledOut, ...manual].map((r) => r.stampId));
    await tx.scanTileCandidate.deleteMany({ where: { tileId, source: "ai" } });
    const rows = input.rows.filter((r) => !skip.has(r.stampId));
    if (rows.length > 0) {
      await tx.scanTileCandidate.createMany({
        data: rows.map((r) => ({
          tileId,
          stampId: r.stampId,
          source: "ai",
          rank: r.rank,
          likelihood: r.likelihood,
          reason: r.reason || null,
        })),
        skipDuplicates: true,
      });
    }
    const status = input.rows.length > 0 ? "done" : "nothing";
    await tx.scanTileSuggestion.update({
      where: { tileId },
      data: {
        status,
        blockedReason: null,
        error: null,
        notBefore: null,
        finishedAt: now,
        model: input.model,
        costMicroUsd: input.costMicroUsd,
        readout: input.readout || null,
        suggestedStampIds: input.rows.map((r) => r.stampId),
      },
    });
    return status;
  });
}

async function finish(
  tileId: string,
  data: { status: "failed" | "paused" | "skipped" | "queued"; blockedReason?: AiBlockedReason; error?: string; notBefore?: Date },
  read?: { model: string; costMicroUsd: number }
) {
  await prisma.scanTileSuggestion.updateMany({
    where: { tileId },
    data: {
      status: data.status,
      blockedReason: data.blockedReason ?? null,
      error: data.error ?? null,
      notBefore: data.notBefore ?? null,
      finishedAt: data.status === "queued" ? null : new Date(),
      ...(read ? { model: read.model, costMicroUsd: read.costMicroUsd } : {}),
    },
  });
}

const NO_ANSWER_TEXT: Record<"turns" | "cost" | "refusal" | "cut_short", string> = {
  turns: "The model did not settle on an answer.",
  cost: "The read was stopped: it was costing more than a tile should.",
  refusal: "The model declined to read this tile.",
  cut_short: "The model's answer was cut short.",
};

/** Read one claimed tile and record what came of it. Never throws for a tile's own trouble. */
export async function runSuggestion(row: ClaimedRow): Promise<void> {
  try {
    await readAndRecord(row);
  } finally {
    clearReadProgress(row.tileId);
  }
}

/**
 * One read of the tile, written to the ledger and the log. Null when the tile's own picture could
 * not be read (nothing was sent); a provider failure comes back inside the read.
 */
async function readAndLog(
  row: ClaimedRow,
  input: {
    client: Parameters<typeof readTile>[0]["client"];
    model: string;
    context: { ownerId: string; collectionId: string };
    ruledOut: ReadonlySet<string>;
    purpose: "suggest" | "escalate";
  }
): Promise<{ read: TileRead } | null> {
  let read: TileRead;
  const started = Date.now();
  try {
    read = await readTile({
      client: input.client,
      model: input.model,
      context: input.context,
      tileId: row.tileId,
      ruledOut: input.ruledOut,
      hint: row.hint,
      onProgress: (text) => setReadProgress(row.tileId, text),
    });
  } catch (err) {
    console.error(`[ai-suggestions] reading tile ${row.tileId} failed`, err);
    return null;
  }
  // How long the read took, from its first request to its answer, and in how many requests (#3191):
  // on the ledger, so Settings can say what a read typically takes, and in the log.
  const durationMs = Date.now() - started;
  console.log(
    `[ai-suggestions] tile ${row.tileId}${input.purpose === "escalate" ? " (second read)" : ""}: ${read.result.kind}, ${read.turns} ${read.turns === 1 ? "turn" : "turns"}, ${(durationMs / 1000).toFixed(1)} s`
  );
  if (read.turns > 0) {
    await recordAiUsage(row.collectionId, {
      purpose: input.purpose,
      model: input.model,
      usage: read.usage,
      tileId: row.tileId,
      costMicroUsd: read.costMicroUsd,
      turns: read.turns,
      durationMs,
    });
  }
  return { read };
}

/**
 * The second read by Sonnet (#3272), or null when it was not made: the switch, the key or the
 * month's limit no longer allow a call. A failed second read latches a refused key like any call,
 * and is otherwise left at that — the first read's answer is already in hand.
 */
async function escalateRead(
  row: ClaimedRow,
  context: { ownerId: string; collectionId: string },
  ruledOut: ReadonlySet<string>
): Promise<TileRead | null> {
  const access = await openAiAccess(row.collectionId, "suggest");
  if (!access.ok || !access.settings.escalateWhenUnsure) return null;
  setReadProgress(row.tileId, ESCALATION_PROGRESS_TEXT);
  const second = await readAndLog(row, { client: access.client, model: ESCALATION_MODEL, context, ruledOut, purpose: "escalate" });
  if (!second) return null;
  if (second.read.result.kind === "error") await noteAiFailure(row.collectionId, second.read.result.error);
  return second.read;
}

async function readAndRecord(row: ClaimedRow): Promise<void> {
  const access = await openAiAccess(row.collectionId, "suggest");
  if (!access.ok) {
    await finish(row.tileId, { status: "paused", blockedReason: access.reason });
    return;
  }
  const tile = await prisma.scanTile.findUnique({
    where: { id: row.tileId },
    select: { state: true, frontSheetId: true, collection: { select: { ownerId: true } } },
  });
  // Only a tile still waiting is sent (#3181): one identified, discarded, set aside or re-cut since
  // it was queued is gone past.
  if (!tile || tile.state !== "unidentified" || !tile.frontSheetId) {
    await finish(row.tileId, { status: "skipped" });
    return;
  }
  const ruledOut = new Set(
    (await prisma.scanTileRuledOut.findMany({ where: { tileId: row.tileId }, select: { stampId: true } })).map((r) => r.stampId)
  );

  const context = { ownerId: tile.collection.ownerId, collectionId: row.collectionId };
  const first = await readAndLog(row, { client: access.client, model: access.model, context, ruledOut, purpose: "suggest" });
  if (!first) {
    await finish(row.tileId, { status: "failed", error: "The tile's picture could not be read." });
    return;
  }
  const read = first.read;
  let spent = { model: access.model, costMicroUsd: read.costMicroUsd };
  const result = read.result;
  if (result.kind === "answer") {
    await noteAiKeyWorked(row.collectionId);
    // A second read by Sonnet when the first was unsure (#3272): its rows replace the first read's
    // when it answers; when it cannot — the limit reached since, the provider failing, no answer —
    // the first read's answer stands. Access is opened again, so the month's limit is checked
    // before the second read exactly as before any call.
    const escalate = shouldEscalate({
      switchOn: access.settings.escalateWhenUnsure,
      model: access.model,
      rows: result.rows,
      suggestAgain: row.trigger === "asked" && row.model !== null,
    });
    if (escalate) {
      const second = await escalateRead(row, context, ruledOut);
      if (second) {
        const costMicroUsd = spent.costMicroUsd + second.costMicroUsd;
        if (second.result.kind === "answer") {
          await applySuggestion(row.tileId, {
            model: ESCALATION_MODEL,
            costMicroUsd,
            rows: second.result.rows,
            readout: second.result.readout,
          });
          return;
        }
        spent = { ...spent, costMicroUsd };
      }
    }
    await applySuggestion(row.tileId, { ...spent, rows: result.rows, readout: result.readout });
    return;
  }
  if (result.kind === "no_answer") {
    await noteAiKeyWorked(row.collectionId);
    await finish(row.tileId, { status: "failed", error: NO_ANSWER_TEXT[result.why] }, spent);
    return;
  }
  const failure = await noteAiFailure(row.collectionId, result.error);
  if (failure.kind === "refused" || failure.kind === "billing") {
    await finish(row.tileId, { status: "paused", blockedReason: failure.kind }, spent);
  } else if (failure.kind === "unavailable" && row.attempts < MAX_ATTEMPTS) {
    await finish(row.tileId, { status: "queued", notBefore: new Date(Date.now() + RETRY_AFTER_MS * row.attempts) }, spent);
  } else {
    console.error(`[ai-suggestions] tile ${row.tileId}: ${failure.message}`);
    await finish(row.tileId, { status: "failed", error: failure.message }, spent);
  }
}

/**
 * Queue again what waits on something that has since changed: suggestions switched back on, a key
 * that works again, a new month or a higher limit. One check per collection with paused tiles.
 */
export async function resumePausedSuggestions(): Promise<number> {
  const paused = await prisma.scanTileSuggestion.groupBy({ by: ["collectionId"], where: { status: "paused" } });
  let resumed = 0;
  for (const { collectionId } of paused) {
    const access = await openAiAccess(collectionId, "suggest");
    if (!access.ok) continue;
    const r = await prisma.scanTileSuggestion.updateMany({
      where: { collectionId, status: "paused" },
      data: { status: "queued", blockedReason: null, notBefore: null, attempts: 0 },
    });
    resumed += r.count;
  }
  return resumed;
}

/** Queue again what a previous process left mid-read. */
export async function requeueStalledSuggestions(): Promise<number> {
  const r = await prisma.scanTileSuggestion.updateMany({ where: { status: "running" }, data: { status: "queued" } });
  return r.count;
}

/**
 * Fill the free slots with claimed tiles; each slot takes the next tile when its own is read. The
 * ordinary slots take any tile, the highest priority first; the one past them takes only a tile the
 * collector asked about (#3191), so a card of forty being read never keeps a press of *Suggest*
 * waiting for a slot.
 */
async function drain(): Promise<void> {
  const s = state();
  while (s.running < CONCURRENCY + ASKED_SLOTS) {
    const askedOnly = s.running >= CONCURRENCY;
    let row: ClaimedRow | null;
    s.running += 1;
    try {
      row = await claimNextSuggestion(new Date(), undefined, askedOnly ? ASKED_PRIORITY : undefined);
    } catch (err) {
      s.running -= 1;
      console.error("[ai-suggestions] claiming the next tile failed", err);
      return;
    }
    if (!row) {
      s.running -= 1;
      return;
    }
    const claimed = row;
    void runSuggestion(claimed)
      .catch(async (err) => {
        console.error(`[ai-suggestions] tile ${claimed.tileId} failed`, err);
        await finish(claimed.tileId, { status: "failed", error: "The AI read failed." }).catch(() => {});
      })
      .finally(() => {
        s.running -= 1;
        void drain();
      });
  }
}

async function poll(): Promise<void> {
  const s = state();
  if (Date.now() - s.lastResumeAt >= RESUME_INTERVAL_MS) {
    s.lastResumeAt = Date.now();
    try {
      await resumePausedSuggestions();
    } catch (err) {
      console.error("[ai-suggestions] resuming paused tiles failed", err);
    }
  }
  // Batches nobody waits for (#3265): looked at once a minute, never two looks at once — a batch's
  // results can take longer than a tick to collect.
  if (!s.pollingBatches && Date.now() - (s.lastBatchPollAt ?? 0) >= BATCH_POLL_INTERVAL_MS) {
    s.lastBatchPollAt = Date.now();
    s.pollingBatches = true;
    void pollAiBatches({ catalogue: CATALOGUE_BATCH_HANDLER })
      .catch((err) => console.error("[ai-suggestions] collecting batches failed", err))
      .finally(() => {
        s.pollingBatches = false;
      });
  }
  await drain();
}

/** Start the worker: requeue what a restart left mid-read, then poll. Idempotent. */
export async function startAiSuggestionWorker(): Promise<void> {
  const s = state();
  if (s.timer) return;
  try {
    const requeued = await requeueStalledSuggestions();
    if (requeued > 0) console.log(`[ai-suggestions] requeued ${requeued} tile(s) left mid-read by a restart`);
  } catch (err) {
    console.error("[ai-suggestions] requeue of stalled reads failed", err);
  }
  setAiSuggestionKick(() => void drain());
  s.timer = setInterval(() => void poll(), POLL_INTERVAL_MS);
  s.timer.unref?.();
  void poll();
}
