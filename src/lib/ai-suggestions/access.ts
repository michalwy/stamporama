import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { collectionDb } from "../db-handles";
import { SecretDecryptError, openSecret, secretKeyConfigured } from "../secret-box";
import {
  type AiKeyProblem,
  type AiTokenUsage,
  DEFAULT_AI_MODEL,
  currentAiModelId,
  monthStartUtc,
  requestCostMicroUsd,
  withinMonthlyLimit,
} from "./models";
import { classifyAiError, type AiFailure } from "./provider-errors";
import type { AiBlockedReason } from "./shortlist-rules";

// The one place the collector's API key is opened (#3180; ADR-0089). Everything that calls the
// provider asks here first, and is told either "here is a client, this is the model" or why not —
// off, no key, the key latched as refused, the month's limit spent — **before** anything is sent.

/** Where the provider's API is. */
const ANTHROPIC_API_URL = "https://api.anthropic.com";

export type { AiBlockedReason };

/** What a ledger row was for — every value the `ai_usage` purpose check allows (#3272). */
export type AiUsagePurpose =
  | "check"
  | "suggest"
  | "escalate"
  | "translate"
  | "message"
  | "lot"
  | "catalogue"
  | "phone"
  | "certificate"
  | "compare"
  /** A card's waiting tile read "no hurry", through the Batch API (#3271). */
  | "suggest_batch"
  /** What is seen on a tile, to check its condition mark, and *Fill from names* (#3425). */
  | "condition"
  /** The photos of a lot somebody offers (#3815): both requests about one. */
  | "lot_photo";

export type AiAccess =
  | {
      ok: true;
      client: Anthropic;
      model: string;
      settings: { monthlyLimitCents: number; escalateWhenUnsure: boolean };
    }
  | { ok: false; reason: AiBlockedReason };

/**
 * A client for this collection's key. Two retries with the SDK's own backoff for the transient
 * failures (429, 5xx, connection), and a minute's timeout: a tile read is a few small requests, and
 * one that takes longer is one to give up on and try again later, not to wait for.
 */
function clientFor(apiKey: string): Anthropic {
  // The address is pinned: the SDK would otherwise take `ANTHROPIC_BASE_URL` from the environment,
  // and the collector's key goes to Anthropic and nowhere else, whatever the host happens to set.
  return new Anthropic({ apiKey, baseURL: ANTHROPIC_API_URL, maxRetries: 2, timeout: 60_000 });
}

/** This calendar month's (UTC) spend, in micro-dollars. */
export async function monthSpendMicroUsd(collectionId: string, now = new Date()): Promise<number> {
  const sum = await collectionDb(collectionId).aiUsage.aggregate({
    where: { collectionId, createdAt: { gte: monthStartUtc(now) } },
    _sum: { costMicroUsd: true },
  });
  return sum._sum.costMicroUsd ?? 0;
}

/**
 * Open the collection's access to the provider.
 *
 * `purpose: "check"` is the Settings page's Check: it works while suggestions are switched off and
 * whatever the month's spend (a check costs a fraction of a cent, and is how the collector finds out
 * a key works before turning anything on), and it ignores a latched problem — finding out whether it
 * is still a problem is the point. `purpose: "suggest"` honours all of them.
 */
export async function openAiAccess(
  collectionId: string,
  purpose: "check" | "suggest",
  now = new Date()
): Promise<AiAccess> {
  const row = await collectionDb(collectionId).aiSuggestionSettings.findUnique({ where: { collectionId } });
  if (!row?.apiKeySealed) return { ok: false, reason: "no_key" };
  if (purpose === "suggest" && !row.enabled) return { ok: false, reason: "off" };
  if (!secretKeyConfigured()) return { ok: false, reason: "secret_key_missing" };
  if (purpose === "suggest" && row.keyProblem) return { ok: false, reason: row.keyProblem as AiKeyProblem };
  if (purpose === "suggest") {
    const spent = await monthSpendMicroUsd(collectionId, now);
    if (!withinMonthlyLimit(spent, row.monthlyLimitCents)) return { ok: false, reason: "limit" };
  }
  let apiKey: string;
  try {
    apiKey = openSecret(row.apiKeySealed);
  } catch (err) {
    // Sealed under a different instance key: as unusable as no key, and only a new key fixes it.
    if (err instanceof SecretDecryptError) return { ok: false, reason: "no_key" };
    throw err;
  }
  return {
    ok: true,
    client: clientFor(apiKey),
    model: currentAiModelId(row.model) ?? DEFAULT_AI_MODEL,
    settings: { monthlyLimitCents: row.monthlyLimitCents, escalateWhenUnsure: row.escalateWhenUnsure },
  };
}

/** The provider's usage block, as this app counts it. */
export function tokenUsageOf(usage: Anthropic.Usage): AiTokenUsage {
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
  };
}

/** Write a billed call to the ledger. Returns its cost in micro-dollars. */
export async function recordAiUsage(
  collectionId: string,
  input: {
    /** `escalate` is a tile's second read by Sonnet when the first was unsure (#3272). */
    purpose: AiUsagePurpose;
    model: string;
    usage: AiTokenUsage;
    tileId?: string | null;
    /** The cost when the caller summed it request by request — a tile read is several requests, and
     *  each one is priced on its own prompt's size, so the sum of the tokens would misprice it. */
    costMicroUsd?: number;
    /** A tile read's requests, and how long it took from the first to the answer (#3191). */
    turns?: number;
    durationMs?: number;
  }
): Promise<number> {
  const costMicroUsd = input.costMicroUsd ?? requestCostMicroUsd(input.model, input.usage);
  await collectionDb(collectionId).aiUsage.create({
    data: {
      collectionId,
      purpose: input.purpose,
      model: input.model,
      inputTokens: input.usage.inputTokens,
      outputTokens: input.usage.outputTokens,
      cacheReadTokens: input.usage.cacheReadTokens,
      cacheWriteTokens: input.usage.cacheWriteTokens,
      costMicroUsd,
      tileId: input.tileId ?? null,
      turns: input.turns ?? null,
      durationMs: input.durationMs ?? null,
    },
  });
  return costMicroUsd;
}

/** The provider accepted the key: clear a latched problem and say when it last worked. */
export async function noteAiKeyWorked(collectionId: string, now = new Date()): Promise<void> {
  await collectionDb(collectionId).aiSuggestionSettings.updateMany({
    where: { collectionId },
    data: { keyWorkedAt: now, keyProblem: null, keyProblemAt: null },
  });
}

/**
 * A failed call: latch the key's problem when it is one (refused, no credit), so the queue stops
 * asking. A busy or unreachable provider latches nothing. Returns the classification.
 */
export async function noteAiFailure(collectionId: string, err: unknown, now = new Date()): Promise<AiFailure> {
  const failure = classifyAiError(err, now.getTime());
  if (failure.kind === "refused" || failure.kind === "billing") {
    await collectionDb(collectionId).aiSuggestionSettings.updateMany({
      where: { collectionId },
      data: { keyProblem: failure.kind, keyProblemAt: now },
    });
  }
  return failure;
}
