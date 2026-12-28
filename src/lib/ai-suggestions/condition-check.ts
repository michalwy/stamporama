import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import type { DbTransaction } from "../db";
import { collectionDb, instanceTaskDb } from "../db-handles";
import { Prisma } from "../../generated/prisma/client";
import { getScanTileImageOperation } from "../agent-api/operations/scan-tiles";
import { ImageAnswer } from "../agent-api/types";
import {
  conditionFlags,
  conditionWorkNeeded,
  expectationsFromColumns,
  storedConditionReads,
  tilePictures,
  type ConditionSideRead,
  type TileSideName,
} from "../condition-traits";
import { classOf, priorityWithin } from "../platform/job-classes";
import { sharedQueue, type Asked, type SharedQueueSpec, type Taking } from "../platform/shared-queue";
import { together } from "../platform/turns";
import { openAiAccess } from "./access";
import {
  CONDITION_READ_EDGE,
  CONDITION_READ_SCHEMA,
  CONDITION_SYSTEM_PROMPT,
  conditionRequestText,
  sideReadsOf,
  type RawConditionAnswer,
} from "./condition-read-rules";
import { DEFAULT_AI_MODEL, ESCALATION_MODEL } from "./models";
import { AI_CONDITION_WORKER, CONDITION_TILE_SELECT, conditionCheckSettings, standingTiles } from "./queue";
import { MAX_ATTEMPTS, RETRY_AFTER_MS, STOPPED_THE_APP_TEXT, type AiBlockedReason } from "./shortlist-rules";
import { callStructured, type FailedCall } from "./structured-call";
import { logError, logWarning } from "../platform/server-log";

/**
 * The condition mark check's worker (#3425; ADR-0089 §17): reads what is seen on a tile and keeps it.
 *
 * One schema-forced request per tile with every side that needs reading — the front, and the back
 * when it is scanned and the collection sends it — read by **Haiku** whatever model the tile reads
 * use: this is a small look, not an identification. When that read contradicts the tile's mark
 * outright, **Sonnet** reads the same side once (when the collection asks it to), and only a
 * contradiction both see is drawn red. A mark changed later is compared again in code, at no cost;
 * Sonnet is asked then only if the new mark contradicts a side it has not read.
 *
 * Same switch, key and monthly limit as every AI use (`openAiAccess`); every call is on the ledger
 * under `condition`, with its tile.
 *
 * A process that stalled and comes back to a read another has taken over (#3450) sends no further
 * request and writes nothing: the row's `startedAt` says whose read it is.
 */

const POLL_INTERVAL_MS = 5_000;
const RESUME_INTERVAL_MS = 30_000;
/** Two at a time in a process: a read is a single short request, and the tile reads keep their own slots. */
const CONCURRENCY = 2;

/** The read's model, and the second opinion's. */
export const CONDITION_READ_MODEL = DEFAULT_AI_MODEL;
export const CONDITION_SECOND_MODEL = ESCALATION_MODEL;

interface ClaimedConditionRow {
  tileId: string;
  collectionId: string;
  attempts: number;
  /** When this read was claimed: while the row says the same, the read is still this one's. */
  startedAt: Date;
}

const globalForConditionWorker = globalThis as unknown as { aiConditionLastResumeAt?: number };

/** The tiles that could be read now. */
const due = (now: Date) => ({
  status: "queued",
  OR: [{ notBefore: null }, { notBefore: { lte: now } }],
});

/** Take the collection's next tile of a class, the longest waiting first. */
async function takeNext(tx: DbTransaction, collectionId: string, taking: Taking): Promise<(ClaimedConditionRow & Asked) | null> {
  const { now } = taking;
  for (;;) {
    const next = await tx.scanTileConditionRead.findFirst({
      where: { ...due(now), collectionId, priority: priorityWithin(taking.class) },
      orderBy: { queuedAt: "asc" },
      select: { tileId: true, collectionId: true, attempts: true, queuedAt: true },
    });
    if (!next) return null;
    const won = await tx.scanTileConditionRead.updateMany({
      where: { tileId: next.tileId, status: "queued" },
      data: { status: "running", startedAt: now, attempts: { increment: 1 } },
    });
    if (won.count === 1) return { ...next, attempts: next.attempts + 1, startedAt: now };
  }
}

/** The claimed row while the read is still this one's. */
const stillOurs = ({ tileId, startedAt }: ClaimedConditionRow) => ({ tileId, status: "running", startedAt });

/** Whether the read is another's by now: this process stalled and its claim ended, or the tile was queued
 *  again. What a read writes is conditional anyway; this is asked before what costs money. */
async function takenOver(row: ClaimedConditionRow, held: () => boolean): Promise<boolean> {
  const ours = held() ? await collectionDb(row.collectionId).scanTileConditionRead.count({ where: stillOurs(row) }).catch(() => 1) : 0;
  if (ours === 0) logWarning(`[ai-condition] the read of tile ${row.tileId} was taken over; this one stops`);
  return ours === 0;
}

/** The key is asked more than its account allows: this read and those that wait go on from `at`, and this try is
 *  not counted, as with the tile reads (`worker.ts`, #3724). */
async function putOffUntil(row: ClaimedConditionRow, at: Date): Promise<void> {
  await collectionDb(row.collectionId).scanTileConditionRead.updateMany({
    where: { collectionId: row.collectionId, status: "queued", OR: [{ notBefore: null }, { notBefore: { lt: at } }] },
    data: { notBefore: at },
  });
  await finish(row, { status: "queued", notBefore: at, uncounted: true });
  logWarning(`[ai-condition] the provider's limit is reached; the collection's tiles wait until ${at.toISOString()}`);
}

async function finish(
  row: ClaimedConditionRow,
  data: {
    status: "done" | "failed" | "paused" | "skipped" | "queued";
    blockedReason?: AiBlockedReason;
    error?: string;
    notBefore?: Date;
    /** This try is not one of the few there are. */
    uncounted?: boolean;
  }
): Promise<void> {
  await collectionDb(row.collectionId).scanTileConditionRead.updateMany({
    where: stillOurs(row),
    data: {
      status: data.status,
      blockedReason: data.blockedReason ?? null,
      error: data.error ?? null,
      notBefore: data.notBefore ?? null,
      ...(data.uncounted && { attempts: { decrement: 1 } }),
      finishedAt: data.status === "queued" ? null : new Date(),
    },
  });
}

/** One side's picture, as the read sends it. */
async function sidePicture(
  context: { ownerId: string; collectionId: string },
  tileId: string,
  side: TileSideName
): Promise<{ mimeType: string; data: string }> {
  const answer = await getScanTileImageOperation.handler(context, { tile_id: tileId, side, max_edge: CONDITION_READ_EDGE });
  if (!(answer instanceof ImageAnswer) || answer.pictures.length === 0) throw new Error(`The tile has no ${side} picture.`);
  return answer.pictures[0];
}

type SideReadResult =
  | { ok: true; reads: Partial<Record<TileSideName, ConditionSideRead>>; costMicroUsd: number }
  | FailedCall;

/** One request reading the given sides with the given model. */
async function readSides(input: {
  context: { ownerId: string; collectionId: string };
  tileId: string;
  sides: readonly { side: TileSideName; picture: string }[];
  model: string;
}): Promise<SideReadResult> {
  const content: Anthropic.ContentBlockParam[] = [];
  for (const { side } of input.sides) {
    const picture = await sidePicture(input.context, input.tileId, side);
    content.push({
      type: "image",
      source: { type: "base64", media_type: picture.mimeType as Anthropic.Base64ImageSource["media_type"], data: picture.data },
    });
  }
  content.push({ type: "text", text: conditionRequestText(input.sides.map((s) => s.side)) });
  const answer = await callStructured<RawConditionAnswer>({
    collectionId: input.context.collectionId,
    purpose: "condition",
    tileId: input.tileId,
    system: CONDITION_SYSTEM_PROMPT,
    content,
    schema: CONDITION_READ_SCHEMA as unknown as Record<string, unknown>,
    model: input.model,
    effort: input.model === CONDITION_SECOND_MODEL ? "medium" : "low",
    maxTokens: 3_000,
  });
  if (!answer.ok) return answer;
  const sent = Object.fromEntries(input.sides.map((s) => [s.side, s.picture])) as Partial<Record<TileSideName, string>>;
  return {
    ok: true,
    reads: sideReadsOf(answer.value, sent, { model: input.model, at: new Date().toISOString() }),
    costMicroUsd: answer.costMicroUsd,
  };
}

/** Read one claimed tile and keep what was seen. Never throws for the tile's own trouble. */
export async function runConditionRead(row: ClaimedConditionRow, held: () => boolean): Promise<void> {
  const access = await openAiAccess(row.collectionId, "suggest");
  if (!access.ok) {
    await finish(row, { status: "paused", blockedReason: access.reason });
    return;
  }
  const settings = await conditionCheckSettings(row.collectionId);
  if (!settings) {
    await finish(row, { status: "skipped" });
    return;
  }
  const tile = await collectionDb(row.collectionId).scanTile.findUnique({
    where: { id: row.tileId },
    select: { ...CONDITION_TILE_SELECT, collection: { select: { ownerId: true } } },
  });
  if (!tile || (tile.state !== "unidentified" && tile.state !== "parked") || !tile.frontSheetId) {
    await finish(row, { status: "skipped" });
    return;
  }
  const context = { ownerId: tile.collection.ownerId, collectionId: row.collectionId };
  const pictures = tilePictures(tile);
  const reads = storedConditionReads(tile.conditionRead);
  const dismissed = tile.conditionRead?.dismissed ?? [];
  const expectations = tile.markCondition ? expectationsFromColumns(tile.markCondition) : null;
  const flagsNow = () =>
    expectations ? conditionFlags({ expectations, reads, pictures, dismissed, askSecond: settings.askSecond }) : [];

  let spent = 0;
  const update: Prisma.ScanTileConditionReadUpdateManyMutationInput = {};

  const firstSides = conditionWorkNeeded({ reads, pictures, sendBack: settings.sendBack, flags: [] }).first;
  if (firstSides.length > 0) {
    if (await takenOver(row, held)) return;
    const result = await readSides({
      context,
      tileId: row.tileId,
      sides: firstSides.map((side) => ({ side, picture: pictures[side]! })),
      model: CONDITION_READ_MODEL,
    });
    if (!result.ok) return failed(row, result);
    spent += result.costMicroUsd;
    for (const side of firstSides) {
      const read = result.reads[side] ?? null;
      reads[side] = read;
      // A side read anew has no second opinion yet: an older one was of another picture.
      reads[side === "front" ? "frontSecond" : "backSecond"] = null;
      update[side] = read ? (read as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
      update[side === "front" ? "frontSecond" : "backSecond"] = Prisma.DbNull;
    }
  }

  const secondSides = conditionWorkNeeded({ reads, pictures, sendBack: settings.sendBack, flags: flagsNow() }).second;
  if (secondSides.length > 0) {
    if (await takenOver(row, held)) return;
    const access2 = await openAiAccess(row.collectionId, "suggest");
    if (access2.ok) {
      const result = await readSides({
        context,
        tileId: row.tileId,
        sides: secondSides.map((side) => ({ side, picture: pictures[side]! })),
        model: CONDITION_SECOND_MODEL,
      });
      if (result.ok) {
        spent += result.costMicroUsd;
        for (const side of secondSides) {
          const key = side === "front" ? "frontSecond" : "backSecond";
          const read = result.reads[side];
          update[key] = read ? (read as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
        }
      } else if (result.retryAt || (result.failure === "unavailable" && row.attempts < MAX_ATTEMPTS)) {
        // The first read is kept; the second opinion is asked again a little later. The other model has limits
        // of its own, so nothing else is put off for them.
        await save(row, update, spent);
        const { retryAt } = result;
        await finish(row, {
          status: "queued",
          notBefore: retryAt ?? new Date(Date.now() + RETRY_AFTER_MS * row.attempts),
          uncounted: retryAt !== undefined,
        });
        return;
      } else {
        // One of our own sentences, not the provider's.
        const { message } = result;
        logError(`[ai-condition] tile ${row.tileId}: the second read failed: ${message}`);
      }
    }
  }

  await save(row, update, spent);
  await finish(row, { status: "done" });
}

async function save(row: ClaimedConditionRow, update: Prisma.ScanTileConditionReadUpdateManyMutationInput, spent: number): Promise<void> {
  if (Object.keys(update).length === 0 && spent === 0) return;
  await collectionDb(row.collectionId).scanTileConditionRead.updateMany({
    where: stillOurs(row),
    data: { ...update, costMicroUsd: { increment: spent } },
  });
}

async function failed(row: ClaimedConditionRow, result: FailedCall): Promise<void> {
  if (result.reason !== "failed") {
    await finish(row, { status: "paused", blockedReason: result.reason });
    return;
  }
  if (result.failure === "refused" || result.failure === "billing") {
    await finish(row, { status: "paused", blockedReason: result.failure });
    return;
  }
  if (result.retryAt) return putOffUntil(row, result.retryAt);
  if (result.failure === "unavailable" && row.attempts < MAX_ATTEMPTS) {
    await finish(row, { status: "queued", notBefore: new Date(Date.now() + RETRY_AFTER_MS * row.attempts) });
    return;
  }
  // One of our own sentences, not the provider's.
  const { message } = result;
  logError(`[ai-condition] tile ${row.tileId}: ${message}`);
  await finish(row, { status: "failed", error: message });
}

/** Queue again what waits on something that has since changed: the switch, a key, a new month. */
export async function resumePausedConditionReads(): Promise<number> {
  const paused = await instanceTaskDb("background_work").scanTileConditionRead.groupBy({ by: ["collectionId"], where: { status: "paused" } });
  let resumed = 0;
  for (const { collectionId } of paused) {
    const access = await openAiAccess(collectionId, "suggest");
    if (!access.ok) continue;
    const r = await collectionDb(collectionId).scanTileConditionRead.updateMany({
      where: { collectionId, status: "paused" },
      data: { status: "queued", blockedReason: null, notBefore: null, attempts: 0 },
    });
    resumed += r.count;
  }
  return resumed;
}

/** The worker's queue. */
export const conditionQueue: SharedQueueSpec<ClaimedConditionRow> = {
  id: AI_CONDITION_WORKER,
  tag: "ai-condition",
  pollEveryMs: POLL_INTERVAL_MS,
  classes: ["soon", "background"],
  slots: { any: CONCURRENCY },
  async waiting(only) {
    const rows = await instanceTaskDb("background_work").scanTileConditionRead.groupBy({
      by: ["collectionId", "priority", "notBefore"],
      where: { ...due(new Date()), ...only },
      _count: { _all: true },
      _min: { queuedAt: true },
    });
    return together(
      rows.map(({ collectionId, priority, notBefore, _count, _min }) => ({
        collectionId,
        class: classOf(priority),
        jobs: _count._all,
        since: notBefore ?? _min.queuedAt!,
      }))
    );
  },
  standing: (now) => standingTiles("scan_tile_condition_read", now),
  take: takeNext,
  idOf: ({ tileId }) => tileId,
  goesOn: async (row) => (await collectionDb(row.collectionId).scanTileConditionRead.count({ where: stillOurs(row) })) > 0,
  async running(only) {
    const rows = await instanceTaskDb("background_work").scanTileConditionRead.findMany({
      where: { status: "running", ...only },
      select: { tileId: true, collectionId: true },
    });
    return rows.map(({ tileId, collectionId }) => ({ job: tileId, collectionId }));
  },
  async putBack(tx, tileId) {
    const { count } = await tx.scanTileConditionRead.updateMany({
      where: { tileId, status: "running" },
      data: { status: "queued" },
    });
    return count > 0;
  },
  async giveUp(tx, tileId) {
    const { count } = await tx.scanTileConditionRead.updateMany({
      where: { tileId, status: "running" },
      data: { status: "failed", error: STOPPED_THE_APP_TEXT, finishedAt: new Date() },
    });
    return count > 0;
  },
  async run(claimed, held) {
    try {
      await runConditionRead(claimed, held);
    } catch (err) {
      logError(`[ai-condition] tile ${claimed.tileId} failed`, err);
      await finish(claimed, { status: "failed", error: "The AI read failed." }).catch(() => {});
      return { failedBy: err };
    }
  },
  queueDepth: () => instanceTaskDb("background_work").scanTileConditionRead.count({ where: { status: "queued" } }),
  async onPoll() {
    const last = globalForConditionWorker.aiConditionLastResumeAt ?? 0;
    if (Date.now() - last < RESUME_INTERVAL_MS) return;
    globalForConditionWorker.aiConditionLastResumeAt = Date.now();
    try {
      await resumePausedConditionReads();
    } catch (err) {
      logError("[ai-condition] resuming paused tiles failed", err);
    }
  },
};

export const aiConditionWorker = sharedQueue(conditionQueue);
