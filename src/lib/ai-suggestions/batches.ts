import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { DbTransaction } from "../db";
import { CLOSED_TOO, collectionDb, instanceTaskDb } from "../db-handles";
import { noteAiFailure, noteAiKeyWorked, openAiAccess, tokenUsageOf } from "./access";
import {
  LOOKING_TEXT,
  LOOK_FOR_AFTER_MS,
  LOOK_FOR_FROM_MS,
  LOOK_FOR_UNTIL_MS,
  SEND_TIMEOUT_MS,
  SEND_WITHIN_MS,
  UNKNOWN_BATCH_TEXT,
  certainlyRefused,
  lookUp,
  requestTotal,
  type LookUp,
} from "./batch-send-rules";
import { batchCostMicroUsd } from "./catalogue-fill-rules";
import { addTokenUsage, NO_TOKENS, type AiTokenUsage } from "./models";
import type { AiFailure } from "./provider-errors";
import { logError, logInfo } from "../platform/server-log";

// Work sent through the provider's **Message Batches API** (#3265; ADR-0089 §12): requests nobody
// waits for, billed at half price and answered within a day — the catalogue fill now, the blind
// model comparison next (#3271). The layer knows nothing of what a request asks: a run submits its
// requests here, and when the provider says the batch has ended, each request's result is handed to
// the run's own handler by its `custom_id`.
//
// One `ai_batch` row per provider batch. The batch worker (`batch-worker.ts`) looks at the open ones
// every minute (`pollAiBatches`); a batch is collected **once**: its proposals, its ledger row and its
// `collected` status are written together, and only while it is still open, so a restart
// mid-collection collects it again from the start rather than twice, and of two processes one does.
//
// **A batch the provider accepted is never sent again** (#3452; ADR-0094 §8). The row is written
// before the request leaves (`sending`), in the transaction that takes what the batch carries out of
// its queue, and learns the provider's id after it. A row that never did is looked for among the
// provider's batches (`settleSending`): found, it goes on as if nothing had happened; certainly not
// there, what it carried waits again; and when nobody can tell, it says so and is not repeated.

/** The purposes a batch may carry — what the `ai_batch` check allows. */
export type AiBatchPurpose = "catalogue" | "compare" | "suggest_batch";

/** One request of a batch: an id of the caller's (`^[a-zA-Z0-9_-]{1,64}$`) and the request itself. */
export interface AiBatchRequest {
  customId: string;
  params: Anthropic.MessageCreateParamsNonStreaming;
}

/** One request's result as a handler is given it. */
export type AiBatchResult =
  | { ok: true; customId: string; message: Anthropic.Message; usage: AiTokenUsage; costMicroUsd: number }
  | { ok: false; customId: string; error: string };

/** A batch row, as a handler is given it. */
export interface AiBatchRow {
  id: string;
  collectionId: string;
  purpose: string;
  model: string;
  /** The ids of its requests, in the order they were sent. */
  requestIds: string[];
  /** The catalogue run it belongs to, for that purpose. */
  runId: string | null;
}

/**
 * What a purpose does with its results. `begin` is called once per collection of a batch, inside
 * the transaction that marks it collected, and answers the function each result goes to — so a
 * handler can load what it needs (the colour dictionary) once.
 */
export interface AiBatchHandler {
  /** The handler writes the ledger itself, from each result's own usage and cost — a tile read
   *  carried across rounds (#3271) writes one row per tile when it ends — so the batch writes none. */
  ownLedger?: boolean;
  begin(
    tx: DbTransaction,
    batch: AiBatchRow
  ): Promise<(result: AiBatchResult) => Promise<void>>;
  /** The provider never took the batch: what it carried goes back in its queue. Its row is deleted in
   *  the same transaction. */
  giveBack(tx: DbTransaction, batch: AiBatchRow): Promise<void>;
  /** Nobody can tell whether the provider took it: what it carried ends there, unanswered and saying
   *  why, and is not sent again. */
  lose(tx: DbTransaction, batch: AiBatchRow, why: string): Promise<void>;
}

export type AiBatchHandlers = Partial<Record<AiBatchPurpose, AiBatchHandler>>;

/** How often the worker looks at open batches. A batch takes minutes to hours; a minute is plenty. */
export const BATCH_POLL_INTERVAL_MS = 60_000;

const ROW = { id: true, collectionId: true, purpose: true, model: true, requestIds: true, runId: true } as const;

/** What came of sending a batch. */
export type AiBatchSent =
  | { outcome: "sent"; batch: AiBatchRow }
  /** What it was to carry is no longer there to send: another process took it, or it was stopped.
   *  Nothing left. */
  | { outcome: "taken" }
  /** The provider said no. Nothing is paid for, and what the batch carried is back in its queue. */
  | { outcome: "refused"; failure: AiFailure }
  /** The answer never came. The row stays `sending`, and `pollAiBatches` finds out. */
  | { outcome: "unclear" };

/** Rolls the record of a batch back when what it was to carry is gone. */
class NothingToSend extends Error {}

/**
 * Send one batch: recorded first, then sent, then given the provider's id. `take` runs in the
 * transaction that records it and takes what the batch carries out of its queue, answering false when
 * another did so before. The caller has opened access and checked the limit already.
 */
export async function submitAiBatch(
  client: Anthropic,
  handler: AiBatchHandler,
  input: {
    collectionId: string;
    purpose: AiBatchPurpose;
    model: string;
    requests: readonly AiBatchRequest[];
    runId?: string;
  },
  take: (tx: DbTransaction, batchId: string) => Promise<boolean>
): Promise<AiBatchSent> {
  const createdAt = new Date();
  let batch: AiBatchRow;
  try {
    batch = await collectionDb(input.collectionId).$transaction(
      async (tx) => {
        const row = await tx.aiBatch.create({
          data: {
            collectionId: input.collectionId,
            purpose: input.purpose,
            model: input.model,
            status: "sending",
            requestCount: input.requests.length,
            requestIds: input.requests.map((r) => r.customId),
            runId: input.runId,
            createdAt,
          },
          select: ROW,
        });
        if (!(await take(tx, row.id))) throw new NothingToSend();
        return row;
      },
      { timeout: 30_000 }
    );
  } catch (err) {
    if (err instanceof NothingToSend) return { outcome: "taken" };
    throw err;
  }

  let providerBatchId: string;
  try {
    providerBatchId = await sendRecorded(client, input.requests, createdAt);
  } catch (err) {
    const failure = await noteAiFailure(input.collectionId, err);
    logError(`[ai-batches] sending batch ${batch.id} failed`, err);
    if (!(err instanceof Anthropic.APIError) || !certainlyRefused(err.status)) return { outcome: "unclear" };
    await takeBack(handler, batch);
    return { outcome: "refused", failure };
  }
  // Failing here leaves the row `sending`, and the batch is found by looking for it.
  await collectionDb(input.collectionId).aiBatch.updateMany({ where: { id: batch.id, status: "sending" }, data: { status: "in_progress", providerBatchId } });
  return { outcome: "sent", batch };
}

const RATE_LIMITED_TRIES = 3;

/**
 * The request itself. **The SDK's own retries are off**: it repeats a request that timed out, and the
 * provider may have taken the first. Only a refusal for being too fast is asked again here, since that
 * one certainly did nothing.
 */
async function sendRecorded(client: Anthropic, requests: readonly AiBatchRequest[], recordedAt: Date): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    if (Date.now() - recordedAt.getTime() > SEND_WITHIN_MS) {
      throw new Error("The batch was recorded too long ago to be sent.");
    }
    try {
      const batch = await client.messages.batches.create(
        { requests: requests.map((r) => ({ custom_id: r.customId, params: r.params })) },
        { maxRetries: 0, timeout: SEND_TIMEOUT_MS }
      );
      return batch.id;
    } catch (err) {
      if (!(err instanceof Anthropic.RateLimitError) || attempt >= RATE_LIMITED_TRIES) throw err;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1_000));
    }
  }
}

/** Undo a batch the provider never took. */
async function takeBack(handler: AiBatchHandler, batch: AiBatchRow): Promise<void> {
  await collectionDb(batch.collectionId).$transaction(async (tx) => {
    const { count } = await tx.aiBatch.deleteMany({ where: { id: batch.id, status: "sending" } });
    if (count === 1) await handler.giveBack(tx, batch);
  });
}

/** Ask the provider to stop a batch. What it had already answered is still billed and collected. */
export async function cancelAiBatch(collectionId: string, batchId: string): Promise<void> {
  const row = await collectionDb(collectionId).aiBatch.findFirst({ where: { id: batchId, collectionId, status: "in_progress" } });
  if (!row?.providerBatchId) return;
  const access = await openAiAccess(collectionId, "check");
  if (!access.ok) throw new Error("The batch cannot be stopped without the API key.");
  await access.client.messages.batches.cancel(row.providerBatchId);
}

function errorText(result: Anthropic.Messages.MessageBatchResult): string {
  switch (result.type) {
    case "errored":
      return result.error?.error?.message ?? "The provider answered with an error.";
    case "canceled":
      return "Stopped before it was read.";
    case "expired":
      return "The provider did not get to it within a day.";
    default:
      return "No answer.";
  }
}

const WAITING_FOR_KEY_TEXT = "Waiting for a working API key to collect the answers.";

/** Where the batch is, as far as the provider can say. Asks nothing that costs. */
async function lookForBatch(client: Anthropic, row: AiBatchRow & { createdAt: Date; requestCount: number }, keyReplaced: boolean): Promise<LookUp> {
  const from = row.createdAt.getTime() - LOOK_FOR_FROM_MS;
  const sameSize: Anthropic.Messages.MessageBatch[] = [];
  // Newest first.
  for await (const batch of client.messages.batches.list({ limit: 100 })) {
    if (Date.parse(batch.created_at) < from) break;
    if (requestTotal(batch.request_counts) === row.requestCount) sameSize.push(batch);
  }
  // Of every collection, the closed ones too: one key may be given to more than one, and the provider lists
  // by the key.
  const known = new Set(
    (
      await instanceTaskDb("background_work", CLOSED_TOO).aiBatch.findMany({
        where: { providerBatchId: { in: sameSize.map((b) => b.id) } },
        select: { providerBatchId: true },
      })
    ).map((b) => b.providerBatchId)
  );
  const candidates = [];
  for (const batch of sameSize) {
    if (known.has(batch.id)) continue;
    let firstRequestId: string | null = null;
    if (batch.processing_status === "ended") {
      for await (const item of await client.messages.batches.results(batch.id)) {
        firstRequestId = item.custom_id;
        break;
      }
    }
    candidates.push({ providerBatchId: batch.id, firstRequestId });
  }
  return lookUp(candidates, { requestIds: row.requestIds, keyReplaced });
}

/** Find out what became of every batch whose sending was cut off, once no request for it can still be
 *  on its way. */
async function settleSending(handlers: AiBatchHandlers, collectionId: string | undefined, now: Date): Promise<void> {
  const rows = await instanceTaskDb("background_work").aiBatch.findMany({
    where: {
      status: "sending",
      createdAt: { lt: new Date(now.getTime() - LOOK_FOR_AFTER_MS) },
      ...(collectionId ? { collectionId } : {}),
    },
    orderBy: { createdAt: "asc" },
    select: {
      ...ROW,
      createdAt: true,
      requestCount: true,
    },
  });
  for (const row of rows) {
    const handler = handlers[row.purpose as AiBatchPurpose];
    if (!handler) continue;
    const db = collectionDb(row.collectionId);
    const stillSending = { id: row.id, status: "sending" };
    const note = (error: string) => db.aiBatch.updateMany({ where: stillSending, data: { error } });
    const lose = () =>
      db.$transaction(async (tx) => {
        const { count } = await tx.aiBatch.updateMany({
          where: stillSending,
          data: { status: "failed", error: UNKNOWN_BATCH_TEXT },
        });
        if (count === 1) await handler.lose(tx, row, UNKNOWN_BATCH_TEXT);
      });
    try {
      if (now.getTime() - row.createdAt.getTime() > LOOK_FOR_UNTIL_MS) {
        await lose();
        continue;
      }
      const access = await openAiAccess(row.collectionId, "check");
      if (!access.ok) {
        await note(WAITING_FOR_KEY_TEXT);
        continue;
      }
      const settings = await db.aiSuggestionSettings.findUnique({
        where: { collectionId: row.collectionId },
        select: { keyAddedAt: true },
      });
      const keyAddedAt = settings?.keyAddedAt;
      const found = await lookForBatch(access.client, row, Boolean(keyAddedAt && keyAddedAt > row.createdAt));
      logInfo(`[ai-batches] batch ${row.id}, whose sending was interrupted: ${found.verdict}`);
      if (found.verdict === "wait") await note(LOOKING_TEXT);
      else if (found.verdict === "unknown") await lose();
      else if (found.verdict === "never_taken") await takeBack(handler, row);
      else {
        await db.aiBatch.updateMany({
          where: stillSending,
          data: { status: "in_progress", providerBatchId: found.providerBatchId, error: null },
        });
      }
    } catch (err) {
      const failure = await noteAiFailure(row.collectionId, err, now);
      await note(failure.message);
    }
  }
}

/** Every result of an ended batch, with what they used and cost. */
async function readResults(client: Anthropic, row: { providerBatchId: string; model: string }) {
  const results: AiBatchResult[] = [];
  let usage: AiTokenUsage = NO_TOKENS;
  let costMicroUsd = 0;
  for await (const item of await client.messages.batches.results(row.providerBatchId)) {
    if (item.result.type === "succeeded") {
      const message = item.result.message;
      const used = tokenUsageOf(message.usage);
      usage = addTokenUsage(usage, used);
      const spent = batchCostMicroUsd(message.model ?? row.model, used);
      costMicroUsd += spent;
      results.push({ ok: true, customId: item.custom_id, message, usage: used, costMicroUsd: spent });
    } else {
      results.push({ ok: false, customId: item.custom_id, error: errorText(item.result) });
    }
  }
  return { results, usage, costMicroUsd, succeeded: results.filter((r) => r.ok).length };
}

/**
 * Look at every open batch (or one collection's): find out about those whose sending was cut off, and
 * collect those that have ended. Returns how many were collected. A batch whose key is gone or refused
 * stays open and says so; the provider keeps results for 29 days, so a key put back in time still
 * collects it.
 */
export async function pollAiBatches(handlers: AiBatchHandlers, collectionId?: string, now = new Date()): Promise<number> {
  await settleSending(handlers, collectionId, now);
  const open = await instanceTaskDb("background_work").aiBatch.findMany({
    where: { status: "in_progress", ...(collectionId ? { collectionId } : {}) },
    orderBy: { createdAt: "asc" },
    select: { ...ROW, providerBatchId: true },
  });
  let collected = 0;
  for (const { providerBatchId, ...row } of open) {
    const handler = handlers[row.purpose as AiBatchPurpose];
    if (!handler || !providerBatchId) continue;
    const db = collectionDb(row.collectionId);
    const stillOpen = { id: row.id, status: "in_progress" };
    const access = await openAiAccess(row.collectionId, "check");
    if (!access.ok) {
      await db.aiBatch.updateMany({ where: stillOpen, data: { error: WAITING_FOR_KEY_TEXT } });
      continue;
    }
    try {
      const batch = await access.client.messages.batches.retrieve(providerBatchId);
      if (batch.processing_status !== "ended") continue;
      const { results, usage, costMicroUsd, succeeded } = await readResults(access.client, { ...row, providerBatchId });
      const ours = await db.$transaction(
        async (tx) => {
          // First, and only from `in_progress`: of two processes collecting it, one writes.
          const { count } = await tx.aiBatch.updateMany({
            where: stillOpen,
            data: {
              status: batch.request_counts.succeeded === 0 && batch.request_counts.canceled > 0 ? "canceled" : "collected",
              succeeded,
              errored: results.length - succeeded,
              costMicroUsd,
              error: null,
              collectedAt: now,
            },
          });
          if (count === 0) return false;
          const take = await handler.begin(tx, row);
          for (const result of results) await take(result);
          if (succeeded > 0 && !handler.ownLedger) {
            await tx.aiUsage.create({
              data: {
                collectionId: row.collectionId,
                purpose: row.purpose,
                model: row.model,
                inputTokens: usage.inputTokens,
                outputTokens: usage.outputTokens,
                cacheReadTokens: usage.cacheReadTokens,
                cacheWriteTokens: usage.cacheWriteTokens,
                costMicroUsd,
                turns: succeeded,
              },
            });
          }
          return true;
        },
        { timeout: 120_000 }
      );
      await noteAiKeyWorked(row.collectionId, now);
      if (ours) collected += 1;
    } catch (err) {
      const failure = await noteAiFailure(row.collectionId, err, now);
      await db.aiBatch.updateMany({ where: stillOpen, data: { error: failure.message } });
    }
  }
  return collected;
}
