import "server-only";
import type { DbTransaction } from "../db";
import { collectionDb, instanceTaskDb } from "../db-handles";
import { noteAiFailure, noteAiKeyWorked, openAiAccess, recordAiUsage } from "./access";
import { setReadProgress } from "./progress";
import { AI_SUGGESTION_WORKER, standingTiles } from "./queue";
import { readTile, type TileRead } from "./read-tile";
import { applySuggestion } from "./apply-suggestion";
import { ESCALATION_MODEL } from "./models";
import { classOf, priorityWithin } from "../platform/job-classes";
import { sharedQueue, type Asked, type SharedQueueSpec, type Taking } from "../platform/shared-queue";
import { together } from "../platform/turns";

export { applySuggestion };
import {
  ESCALATION_PROGRESS_TEXT,
  MAX_ATTEMPTS,
  RETRY_AFTER_MS,
  STOPPED_THE_APP_TEXT,
  shouldEscalate,
  type AiBlockedReason,
} from "./shortlist-rules";
import { logError, logInfo, logWarning } from "../platform/server-log";

/**
 * In-process worker reading queued tiles with the collection's AI model (#3181; ADR-0089, ADR-0018).
 *
 * A table-queue (`scan_tile_suggestion`) that every process that works takes tiles from
 * (`platform/shared-queue.ts`, #3536), listed in `instrumentation-node.ts`, and a `kick` so a card's tiles
 * start the moment they are queued. **Four tiles at once in a process**: a read is mostly waiting on the
 * provider, not work here. **And one more, kept for a tile the collector asked about** (#3191): a
 * press of *Suggest* never waits behind a card being read.
 *
 * **There is no such number for a collection** (#3724): with more processes its tiles are read more at once,
 * and people take turns. What bounds that is the provider's own answer: a key asked more than its account
 * allows is told when to come back, and until then none of the collection's tiles is read
 * ({@link putOffUntil}).
 *
 * Crash safety comes from the queue: a read left `running` by a process that went away is queued
 * again when its claim ends, and applying a read replaces the tile's AI
 * rows, so reading a tile twice never lists it twice. A process that stalled and comes back to a read
 * another has taken over sends no further request and writes nothing: the row's `startedAt` says
 * whose read it is.
 */

const POLL_INTERVAL_MS = 3_000;
/** Paused tiles are looked at this often: what unpauses them is a setting changed or a new month. */
const RESUME_INTERVAL_MS = 30_000;
const CONCURRENCY = 4;
/** Slots beyond those, taken only by a tile the collector asked about (#3191). */
const ASKED_SLOTS = 1;

interface PollState {
  lastResumeAt: number;
}

const globalForWorker = globalThis as unknown as { aiSuggestionPoll?: PollState };

function pollState(): PollState {
  if (!globalForWorker.aiSuggestionPoll) globalForWorker.aiSuggestionPoll = { lastResumeAt: 0 };
  return globalForWorker.aiSuggestionPoll;
}

interface ClaimedRow {
  tileId: string;
  collectionId: string;
  trigger: string;
  attempts: number;
  /** When this read was claimed: while the row says the same, the read is still this one's. */
  startedAt: Date;
  /** The collector's hint for this read (#3206), or null. */
  hint: string | null;
  /** The model of the tile's previous read, null when it was never read — how a press of *Suggest
   *  again* is told from a first read (#3272). */
  model: string | null;
}

/** The tiles that could be read now. */
const due = (now: Date) => ({
  status: "queued",
  OR: [{ notBefore: null }, { notBefore: { lte: now } }],
});

/** Take the collection's next tile of a class, the longest waiting first. */
async function takeNext(tx: DbTransaction, collectionId: string, taking: Taking): Promise<(ClaimedRow & Asked) | null> {
  const { now } = taking;
  for (;;) {
    const next = await tx.scanTileSuggestion.findFirst({
      where: { ...due(now), collectionId, priority: priorityWithin(taking.class) },
      orderBy: { queuedAt: "asc" },
      select: { tileId: true, collectionId: true, trigger: true, attempts: true, hint: true, model: true, queuedAt: true },
    });
    if (!next) return null;
    // Conditional: the tile may have been identified, or asked for anew, since it was read here.
    const won = await tx.scanTileSuggestion.updateMany({
      where: { tileId: next.tileId, status: "queued" },
      data: { status: "running", startedAt: now, attempts: { increment: 1 }, progress: null },
    });
    if (won.count === 1) return { ...next, attempts: next.attempts + 1, startedAt: now };
  }
}

/** The claimed row while the read is still this one's. */
const stillOurs = ({ tileId, startedAt }: ClaimedRow) => ({ tileId, status: "running", startedAt });

/** Whether the read is another's by now: this process stalled and its claim ended, or the tile was queued
 *  again. What a read writes is conditional anyway; this is asked before what costs money. */
async function takenOver(row: ClaimedRow, held: () => boolean): Promise<boolean> {
  const ours = held() ? await collectionDb(row.collectionId).scanTileSuggestion.count({ where: stillOurs(row) }).catch(() => 1) : 0;
  if (ours === 0) logWarning(`[ai-suggestions] the read of tile ${row.tileId} was taken over; this one stops`);
  return ours === 0;
}

/**
 * The key is asked more than its account allows, and may be asked again from `at` (#3724). The tile waits until
 * then, and so does what waits beside it, since it would only be told the same. This try is not counted: how
 * many reads there are beside a tile is not the tile's fault.
 */
async function putOffUntil(row: ClaimedRow, at: Date, spent: { model: string; costMicroUsd: number }): Promise<void> {
  await collectionDb(row.collectionId).scanTileSuggestion.updateMany({
    where: { collectionId: row.collectionId, status: "queued", OR: [{ notBefore: null }, { notBefore: { lt: at } }] },
    data: { notBefore: at },
  });
  await finish(row, { status: "queued", notBefore: at, uncounted: true }, spent);
  logWarning(`[ai-suggestions] the provider's limit is reached; the collection's tiles wait until ${at.toISOString()}`);
}

async function finish(
  row: ClaimedRow,
  data: {
    status: "failed" | "paused" | "skipped" | "queued";
    blockedReason?: AiBlockedReason;
    error?: string;
    notBefore?: Date;
    /** This try is not one of the few there are. */
    uncounted?: boolean;
  },
  read?: { model: string; costMicroUsd: number }
) {
  await collectionDb(row.collectionId).scanTileSuggestion.updateMany({
    where: stillOurs(row),
    data: {
      status: data.status,
      blockedReason: data.blockedReason ?? null,
      error: data.error ?? null,
      notBefore: data.notBefore ?? null,
      ...(data.uncounted && { attempts: { decrement: 1 } }),
      finishedAt: data.status === "queued" ? null : new Date(),
      progress: null,
      ...(read ? { model: read.model, costMicroUsd: read.costMicroUsd } : {}),
    },
  });
}

/** Put the answer on the tile, while the read is still this one's. */
const apply = (row: ClaimedRow, answer: Parameters<typeof applySuggestion>[2]) =>
  applySuggestion(row.collectionId, row.tileId, answer, new Date(), stillOurs(row));

const NO_ANSWER_TEXT: Record<"turns" | "cost" | "refusal" | "cut_short", string> = {
  turns: "The model did not settle on an answer.",
  cost: "The read was stopped: it was costing more than a tile should.",
  refusal: "The model declined to read this tile.",
  cut_short: "The model's answer was cut short.",
};

/**
 * One read of the tile, written to the ledger and the log. Null when the tile's own picture could
 * not be read (nothing was sent), `taken_over` when the read stopped being this process's on the way;
 * a provider failure comes back inside the read.
 */
async function readAndLog(
  row: ClaimedRow,
  input: {
    client: Parameters<typeof readTile>[0]["client"];
    model: string;
    context: { ownerId: string; collectionId: string };
    ruledOut: ReadonlySet<string>;
    purpose: "suggest" | "escalate";
    held: () => boolean;
  }
): Promise<{ read: TileRead } | "taken_over" | null> {
  let read: TileRead;
  let stopped = false;
  const started = Date.now();
  try {
    read = await readTile({
      client: input.client,
      model: input.model,
      context: input.context,
      tileId: row.tileId,
      ruledOut: input.ruledOut,
      hint: row.hint,
      onProgress: (text) => setReadProgress(row, text),
      goOn: async () => !(stopped = await takenOver(row, input.held)),
    });
  } catch (err) {
    logError(`[ai-suggestions] reading tile ${row.tileId} failed`, err);
    return null;
  }
  // How long the read took, from its first request to its answer, and in how many requests (#3191):
  // on the ledger, so Settings can say what a read typically takes, and in the log.
  const durationMs = Date.now() - started;
  logInfo(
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
  return stopped ? "taken_over" : { read };
}

/**
 * The second read by Sonnet (#3272), or null when it was not made: the switch, the key or the
 * month's limit no longer allow a call. A failed second read latches a refused key like any call,
 * and is otherwise left at that — the first read's answer is already in hand.
 */
async function escalateRead(
  row: ClaimedRow,
  context: { ownerId: string; collectionId: string },
  ruledOut: ReadonlySet<string>,
  held: () => boolean
): Promise<TileRead | "taken_over" | null> {
  const access = await openAiAccess(row.collectionId, "suggest");
  if (!access.ok || !access.settings.escalateWhenUnsure) return null;
  await setReadProgress(row, ESCALATION_PROGRESS_TEXT);
  const second = await readAndLog(row, { client: access.client, model: ESCALATION_MODEL, context, ruledOut, purpose: "escalate", held });
  if (second === null || second === "taken_over") return second;
  if (second.read.result.kind === "error") await noteAiFailure(row.collectionId, second.read.result.error);
  return second.read;
}

/** Read one claimed tile and record what came of it. Never throws for a tile's own trouble. */
export async function runSuggestion(row: ClaimedRow, held: () => boolean): Promise<void> {
  const access = await openAiAccess(row.collectionId, "suggest");
  if (!access.ok) {
    await finish(row, { status: "paused", blockedReason: access.reason });
    return;
  }
  const tile = await collectionDb(row.collectionId).scanTile.findUnique({
    where: { id: row.tileId },
    select: { state: true, frontSheetId: true, collection: { select: { ownerId: true } } },
  });
  // Only a tile still waiting is sent (#3181): one identified, discarded, set aside or re-cut since
  // it was queued is gone past.
  if (!tile || tile.state !== "unidentified" || !tile.frontSheetId) {
    await finish(row, { status: "skipped" });
    return;
  }
  const ruledOut = new Set(
    (await collectionDb(row.collectionId).scanTileRuledOut.findMany({ where: { tileId: row.tileId }, select: { stampId: true } })).map((r) => r.stampId)
  );

  const context = { ownerId: tile.collection.ownerId, collectionId: row.collectionId };
  const first = await readAndLog(row, { client: access.client, model: access.model, context, ruledOut, purpose: "suggest", held });
  if (!first) {
    await finish(row, { status: "failed", error: "The tile's picture could not be read." });
    return;
  }
  if (first === "taken_over") return;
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
      const second = await escalateRead(row, context, ruledOut, held);
      if (second === "taken_over") return;
      if (second) {
        const costMicroUsd = spent.costMicroUsd + second.costMicroUsd;
        if (second.result.kind === "answer") {
          const { rows, readout } = second.result;
          await apply(row, { model: ESCALATION_MODEL, costMicroUsd, rows, readout });
          return;
        }
        spent = { ...spent, costMicroUsd };
      }
    }
    await apply(row, { ...spent, rows: result.rows, readout: result.readout });
    return;
  }
  if (result.kind === "no_answer") {
    await noteAiKeyWorked(row.collectionId);
    await finish(row, { status: "failed", error: NO_ANSWER_TEXT[result.why] }, spent);
    return;
  }
  const failure = await noteAiFailure(row.collectionId, result.error);
  if (failure.kind === "refused" || failure.kind === "billing") {
    await finish(row, { status: "paused", blockedReason: failure.kind }, spent);
  } else if (failure.retryAt) {
    await putOffUntil(row, failure.retryAt, spent);
  } else if (failure.kind === "unavailable" && row.attempts < MAX_ATTEMPTS) {
    await finish(row, { status: "queued", notBefore: new Date(Date.now() + RETRY_AFTER_MS * row.attempts) }, spent);
  } else {
    logError(`[ai-suggestions] the read of tile ${row.tileId} failed`, result.error);
    await finish(row, { status: "failed", error: failure.message }, spent);
  }
}

/**
 * Queue again what waits on something that has since changed: suggestions switched back on, a key
 * that works again, a new month or a higher limit. One check per collection with paused tiles.
 */
export async function resumePausedSuggestions(): Promise<number> {
  const paused = await instanceTaskDb("background_work").scanTileSuggestion.groupBy({ by: ["collectionId"], where: { status: "paused" } });
  let resumed = 0;
  for (const { collectionId } of paused) {
    const access = await openAiAccess(collectionId, "suggest");
    if (!access.ok) continue;
    const r = await collectionDb(collectionId).scanTileSuggestion.updateMany({
      where: { collectionId, status: "paused" },
      data: { status: "queued", blockedReason: null, notBefore: null, attempts: 0 },
    });
    resumed += r.count;
  }
  return resumed;
}

/**
 * The worker's queue. Each slot takes the next tile when its own is read. A tile the collector
 * asked about goes first, then a card they asked for, then what is read by itself after a cut. The slot past
 * the ordinary ones is kept for the first of these (#3191), so a card of forty being read never keeps a press of
 * *Suggest* waiting for a slot.
 */
export const suggestionQueue: SharedQueueSpec<ClaimedRow> = {
  id: AI_SUGGESTION_WORKER,
  tag: "ai-suggestions",
  pollEveryMs: POLL_INTERVAL_MS,
  classes: ["interactive", "soon", "background"],
  slots: { any: CONCURRENCY, interactive: ASKED_SLOTS },
  async waiting(only) {
    const rows = await instanceTaskDb("background_work").scanTileSuggestion.groupBy({
      by: ["collectionId", "priority", "notBefore"],
      where: { ...due(new Date()), ...only },
      _count: { _all: true },
      _min: { queuedAt: true },
    });
    return together(
      rows.map(({ collectionId, priority, notBefore, _count, _min }) => ({
        collectionId,
        jobs: _count._all,
        class: classOf(priority),
        since: notBefore ?? _min.queuedAt!,
      }))
    );
  },
  standing: (now) => standingTiles("scan_tile_suggestion", now),
  take: takeNext,
  idOf: ({ tileId }) => tileId,
  goesOn: async (row) => (await collectionDb(row.collectionId).scanTileSuggestion.count({ where: stillOurs(row) })) > 0,
  async running(only) {
    const rows = await instanceTaskDb("background_work").scanTileSuggestion.findMany({
      where: { status: "running", ...only },
      select: { tileId: true, collectionId: true },
    });
    return rows.map(({ tileId, collectionId }) => ({ job: tileId, collectionId }));
  },
  async putBack(tx, tileId) {
    const { count } = await tx.scanTileSuggestion.updateMany({
      where: { tileId, status: "running" },
      data: { status: "queued", progress: null },
    });
    return count > 0;
  },
  async giveUp(tx, tileId) {
    const { count } = await tx.scanTileSuggestion.updateMany({
      where: { tileId, status: "running" },
      data: { status: "failed", error: STOPPED_THE_APP_TEXT, finishedAt: new Date(), progress: null },
    });
    return count > 0;
  },
  async run(claimed, held) {
    try {
      await runSuggestion(claimed, held);
    } catch (err) {
      logError(`[ai-suggestions] tile ${claimed.tileId} failed`, err);
      await finish(claimed, { status: "failed", error: "The AI read failed." }).catch(() => {});
      return { failedBy: err };
    }
  },
  queueDepth: () => instanceTaskDb("background_work").scanTileSuggestion.count({ where: { status: "queued" } }),
  onPoll: poll,
};

export const aiSuggestionWorker = sharedQueue(suggestionQueue);

/** What the poll does besides draining: looks at paused tiles again. */
async function poll(): Promise<void> {
  const s = pollState();
  if (Date.now() - s.lastResumeAt >= RESUME_INTERVAL_MS) {
    s.lastResumeAt = Date.now();
    try {
      await resumePausedSuggestions();
    } catch (err) {
      logError("[ai-suggestions] resuming paused tiles failed", err);
    }
  }
}
