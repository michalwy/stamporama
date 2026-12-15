import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { prisma } from "../db";
import { secretKeyConfigured } from "../secret-box";
import { noteAiFailure, noteAiKeyWorked, openAiAccess, recordAiUsage, tokenUsageOf } from "./access";
import { DEFAULT_AI_MODEL } from "./models";
import type { AiBlockedReason } from "./shortlist-rules";

// One request, one answer forced into a schema (structured outputs, `output_config.format`) — the
// shape of every AI use beside the tile read that the collector starts with a press and waits for
// (#3268 translations, #3269 a buyer's message, #3270 a certificate; ADR-0089). Access is opened
// first, so the switch, the key and the monthly limit hold exactly as for a tile; the call is
// written to the ledger under its own purpose whatever came of it; a refused key is latched.

/** The ledger purposes a structured call may write (the check constraint lists them all). */
export type AiCallPurpose = "translate" | "message" | "lot" | "certificate";

export type AiCallResult<T> =
  | { ok: true; value: T; costMicroUsd: number }
  | { ok: false; reason: AiBlockedReason | "failed"; message: string };

/** What the collector is told when the call never left. */
export const AI_BLOCKED_TEXT: Record<AiBlockedReason, string> = {
  off: "AI suggestions are switched off in Settings → AI suggestions.",
  no_key: "Add an API key in Settings → AI suggestions first.",
  secret_key_missing: "STAMPORAMA_SECRET_KEY is not set on this instance.",
  refused: "The provider refused the API key.",
  billing: "The provider account has no credit left.",
  limit: "This month's AI limit is reached.",
};

export interface StructuredCallInput {
  collectionId: string;
  purpose: AiCallPurpose;
  /** Fixed instructions, first in the request. */
  system: string;
  content: Anthropic.ContentBlockParam[];
  /** The JSON schema the answer must match. */
  schema: Record<string, unknown>;
  /** Defaults to Haiku 5.5, the cheap model these small uses are written for. */
  model?: string;
  maxTokens?: number;
  /** Ask for citations-friendly or longer answers with a higher effort; defaults to `low`. */
  effort?: "low" | "medium" | "high";
}

/**
 * Make the call and parse its answer. Never throws for the provider: a failure comes back as
 * `{ ok: false }` with one sentence for the collector, and a parse failure as `failed`.
 */
export async function callStructured<T>(input: StructuredCallInput): Promise<AiCallResult<T>> {
  const access = await openAiAccess(input.collectionId, "suggest");
  if (!access.ok) return { ok: false, reason: access.reason, message: AI_BLOCKED_TEXT[access.reason] };
  const model = input.model ?? DEFAULT_AI_MODEL;
  let response: Anthropic.Message;
  try {
    response = await access.client.messages.create({
      model,
      max_tokens: input.maxTokens ?? 4_000,
      system: [{ type: "text", text: input.system }],
      messages: [{ role: "user", content: input.content }],
      output_config: {
        effort: input.effort ?? "low",
        format: { type: "json_schema", schema: input.schema },
      },
    });
  } catch (err) {
    const failure = await noteAiFailure(input.collectionId, err);
    return { ok: false, reason: "failed", message: failure.message };
  }
  const costMicroUsd = await recordAiUsage(input.collectionId, {
    purpose: input.purpose,
    model,
    usage: tokenUsageOf(response.usage),
  });
  await noteAiKeyWorked(input.collectionId);
  if (response.stop_reason === "refusal") {
    return { ok: false, reason: "failed", message: "The model declined to answer." };
  }
  if (response.stop_reason === "max_tokens") {
    return { ok: false, reason: "failed", message: "The model's answer was cut short." };
  }
  const text = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  try {
    return { ok: true, value: JSON.parse(text) as T, costMicroUsd };
  } catch {
    return { ok: false, reason: "failed", message: "The model's answer could not be read." };
  }
}

/** Whether the collection may use AI now — a key saved and the switch on — for a page deciding
 *  whether to offer an AI action at all. The month's limit does not hide the action: pressing it
 *  says the limit is reached, which is more useful than a button gone missing. The key is not
 *  opened for this. */
export async function aiActionsAvailable(collectionId: string): Promise<boolean> {
  if (!secretKeyConfigured()) return false;
  const row = await prisma.aiSuggestionSettings.findUnique({
    where: { collectionId },
    select: { enabled: true, apiKeySealed: true },
  });
  return Boolean(row?.enabled && row.apiKeySealed);
}
