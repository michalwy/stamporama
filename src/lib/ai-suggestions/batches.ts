import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { prisma, type DbTransaction } from "../db";
import { noteAiFailure, noteAiKeyWorked, openAiAccess, tokenUsageOf } from "./access";
import { batchCostMicroUsd } from "./catalogue-fill-rules";
import { addTokenUsage, NO_TOKENS, type AiTokenUsage } from "./models";

// Work sent through the provider's **Message Batches API** (#3265; ADR-0089 §12): requests nobody
// waits for, billed at half price and answered within a day — the catalogue fill now, the blind
// model comparison next (#3271). The layer knows nothing of what a request asks: a run submits its
// requests here, and when the provider says the batch has ended, each request's result is handed to
// the run's own handler by its `custom_id`.
//
// One `ai_batch` row per provider batch. The in-process AI worker looks at the open ones every
// minute (`pollAiBatches`); a batch is collected **once**: its proposals, its ledger row and its
// `collected` status are written together, so a restart mid-collection collects it again from the
// start rather than twice.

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
}

/** How often the worker looks at open batches. A batch takes minutes to hours; a minute is plenty. */
export const BATCH_POLL_INTERVAL_MS = 60_000;

/**
 * Send one batch and record it. Throws what the provider threw (the caller has opened access and
 * checked the limit already, and says what failed); writes nothing when the provider refused.
 */
export async function submitAiBatch(
  client: Anthropic,
  input: { collectionId: string; purpose: AiBatchPurpose; model: string; requests: readonly AiBatchRequest[] }
): Promise<AiBatchRow & { providerBatchId: string; requestCount: number }> {
  const batch = await client.messages.batches.create({
    requests: input.requests.map((r) => ({ custom_id: r.customId, params: r.params })),
  });
  return prisma.aiBatch.create({
    data: {
      collectionId: input.collectionId,
      purpose: input.purpose,
      providerBatchId: batch.id,
      model: input.model,
      requestCount: input.requests.length,
    },
    select: { id: true, collectionId: true, purpose: true, model: true, providerBatchId: true, requestCount: true },
  });
}

/** Ask the provider to stop a batch. What it had already answered is still billed and collected. */
export async function cancelAiBatch(collectionId: string, batchId: string): Promise<void> {
  const row = await prisma.aiBatch.findFirst({ where: { id: batchId, collectionId, status: "in_progress" } });
  if (!row) return;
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

/**
 * Look at every open batch (or one collection's) and collect those that have ended. Returns how many
 * were collected. A batch whose key is gone or refused stays open and says so; the provider keeps
 * results for 29 days, so a key put back in time still collects it.
 */
export async function pollAiBatches(
  handlers: Partial<Record<AiBatchPurpose, AiBatchHandler>>,
  collectionId?: string,
  now = new Date()
): Promise<number> {
  const open = await prisma.aiBatch.findMany({
    where: { status: "in_progress", ...(collectionId ? { collectionId } : {}) },
    orderBy: { createdAt: "asc" },
  });
  let collected = 0;
  for (const row of open) {
    const handler = handlers[row.purpose as AiBatchPurpose];
    if (!handler) continue;
    const access = await openAiAccess(row.collectionId, "check");
    if (!access.ok) {
      await prisma.aiBatch.update({
        where: { id: row.id },
        data: { error: "Waiting for a working API key to collect the answers." },
      });
      continue;
    }
    try {
      const batch = await access.client.messages.batches.retrieve(row.providerBatchId);
      if (batch.processing_status !== "ended") continue;
      const results: AiBatchResult[] = [];
      let usage: AiTokenUsage = NO_TOKENS;
      let cost = 0;
      for await (const item of await access.client.messages.batches.results(row.providerBatchId)) {
        if (item.result.type === "succeeded") {
          const message = item.result.message;
          const used = tokenUsageOf(message.usage);
          usage = addTokenUsage(usage, used);
          const spent = batchCostMicroUsd(message.model ?? row.model, used);
          cost += spent;
          results.push({ ok: true, customId: item.custom_id, message, usage: used, costMicroUsd: spent });
        } else {
          results.push({ ok: false, customId: item.custom_id, error: errorText(item.result) });
        }
      }
      const succeeded = results.filter((r) => r.ok).length;
      await prisma.$transaction(
        async (tx) => {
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
                costMicroUsd: cost,
                turns: succeeded,
              },
            });
          }
          await tx.aiBatch.update({
            where: { id: row.id },
            data: {
              status: batch.request_counts.succeeded === 0 && batch.request_counts.canceled > 0 ? "canceled" : "collected",
              succeeded,
              errored: results.length - succeeded,
              costMicroUsd: cost,
              error: null,
              collectedAt: now,
            },
          });
        },
        { timeout: 120_000 }
      );
      await noteAiKeyWorked(row.collectionId, now);
      collected += 1;
    } catch (err) {
      const failure = await noteAiFailure(row.collectionId, err, now);
      await prisma.aiBatch.update({ where: { id: row.id }, data: { error: failure.message } });
    }
  }
  return collected;
}
