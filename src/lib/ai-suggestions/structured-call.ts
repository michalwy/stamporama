import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { collectionDb } from "../db-handles";
import { secretKeyConfigured } from "../secret-box";
import { noteAiFailure, noteAiKeyWorked, openAiAccess, recordAiUsage, tokenUsageOf } from "./access";
import { DEFAULT_AI_MODEL } from "./models";
import type { AiBlockedReason } from "./shortlist-rules";
import type { AiFailureKind } from "./provider-errors";

// One request, one answer forced into a schema (structured outputs, `output_config.format`) — the
// shape of every AI use beside the tile read that the collector starts with a press and waits for
// (#3268 translations, #3269 a buyer's message, #3270 a certificate; ADR-0089). Access is opened
// first, so the switch, the key and the monthly limit hold exactly as for a tile; the call is
// written to the ledger under its own purpose whatever came of it; a refused key is latched.

/** The ledger purposes a structured call may write (the check constraint lists them all). */
export type AiCallPurpose = "translate" | "message" | "lot" | "certificate" | "condition" | "lot_photo";

export type AiCallResult<T> =
  | { ok: true; value: T; costMicroUsd: number }
  | FailedCall;

export interface FailedCall {
  ok: false;
  reason: AiBlockedReason | "failed";
  message: string;
  /** How the provider failed, when it did — busy (`unavailable`), the key refused, … */
  failure?: AiFailureKind;
  /** When the provider said to come back, of a request too many. */
  retryAt?: Date;
  /** It answered more than the request has room for. */
  cutShort?: boolean;
  /** What an answer that is of no use cost all the same. */
  costMicroUsd?: number;
}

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
  /** The scan tile the call was about, for its ledger row (#3425). */
  tileId?: string;
  /** For an answer that takes longer than the client's minute (#3815). It is then asked for again once, not
   *  twice: each attempt may be paid for. */
  timeoutMs?: number;
}

/** One answered request, its stop reason checked and its cost on the ledger. */
type SentCall =
  | { ok: true; response: Anthropic.Message; costMicroUsd: number }
  | FailedCall;

/** Open access, send, write the ledger row and latch a refused key — what every call shares. */
async function send(
  input: Omit<StructuredCallInput, "schema">,
  outputConfig: Anthropic.OutputConfig
): Promise<SentCall> {
  const access = await openAiAccess(input.collectionId, "suggest");
  if (!access.ok) return { ok: false, reason: access.reason, message: AI_BLOCKED_TEXT[access.reason] };
  const model = input.model ?? DEFAULT_AI_MODEL;
  let response: Anthropic.Message;
  try {
    response = await access.client.messages.create(
      {
        model,
        max_tokens: input.maxTokens ?? 4_000,
        system: [{ type: "text", text: input.system }],
        messages: [{ role: "user", content: input.content }],
        output_config: outputConfig,
      },
      input.timeoutMs === undefined ? undefined : { timeout: input.timeoutMs, maxRetries: 1 }
    );
  } catch (err) {
    const failure = await noteAiFailure(input.collectionId, err);
    return { ok: false, reason: "failed", message: failure.message, failure: failure.kind, retryAt: failure.retryAt };
  }
  const costMicroUsd = await recordAiUsage(input.collectionId, {
    purpose: input.purpose,
    model,
    usage: tokenUsageOf(response.usage),
    tileId: input.tileId ?? null,
  });
  await noteAiKeyWorked(input.collectionId);
  if (response.stop_reason === "refusal") {
    return { ok: false, reason: "failed", message: "The model declined to answer.", costMicroUsd };
  }
  if (response.stop_reason === "max_tokens") {
    return { ok: false, reason: "failed", message: "The model's answer was cut short.", cutShort: true, costMicroUsd };
  }
  // Any other early stop, above all `schema_enforcement_failed` (Sonnet 5.6, #3439): an answer that
  // never matched its schema comes back missing or unfinished, and is not one to parse.
  if (response.stop_reason !== "end_turn") {
    return { ok: false, reason: "failed", message: "The model's answer could not be read.", costMicroUsd };
  }
  return { ok: true, response, costMicroUsd };
}

/** The JSON of a schema-forced answer: the **last** text block, since an earlier one may hold JSON
 *  the model did not finish (#3439). */
export function structuredAnswerText(message: Anthropic.Message): string {
  return message.content.filter((b): b is Anthropic.TextBlock => b.type === "text").at(-1)?.text ?? "";
}

/**
 * Make the call and parse its answer. Never throws for the provider: a failure comes back as
 * `{ ok: false }` with one sentence for the collector, and a parse failure as `failed`.
 */
export async function callStructured<T>(input: StructuredCallInput): Promise<AiCallResult<T>> {
  const sent = await send(input, {
    effort: input.effort ?? "low",
    format: { type: "json_schema", schema: input.schema },
  });
  if (!sent.ok) return sent;
  try {
    return { ok: true, value: JSON.parse(structuredAnswerText(sent.response)) as T, costMicroUsd: sent.costMicroUsd };
  } catch {
    return { ok: false, reason: "failed", message: "The model's answer could not be read.", costMicroUsd: sent.costMicroUsd };
  }
}

/** One text block of a cited answer, with the places in the document it was read from. */
export interface CitedTextBlock {
  text: string;
  citations: { citedText: string; startPage: number | null }[];
}

/**
 * A call whose answer is plain text with **citations** (#3270): every document block in `content`
 * must carry `citations: { enabled: true }`. Citations cannot be combined with a schema-forced
 * answer (`output_config.format` is refused beside them), so the caller asks for a fixed line format
 * and reads the lines itself; each text block comes back with the pages and text it cites.
 */
export async function callCited(
  input: Omit<StructuredCallInput, "schema">
): Promise<AiCallResult<CitedTextBlock[]>> {
  const sent = await send(input, { effort: input.effort ?? "low" });
  if (!sent.ok) return sent;
  const blocks = sent.response.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => ({
      text: b.text,
      citations: (b.citations ?? []).map((c) => ({
        citedText: c.cited_text,
        startPage: c.type === "page_location" ? c.start_page_number : null,
      })),
    }));
  return { ok: true, value: blocks, costMicroUsd: sent.costMicroUsd };
}

/** Whether the collection may use AI now — a key saved and the switch on — for a page deciding
 *  whether to offer an AI action at all. The month's limit does not hide the action: pressing it
 *  says the limit is reached, which is more useful than a button gone missing. The key is not
 *  opened for this. */
export async function aiActionsAvailable(collectionId: string): Promise<boolean> {
  if (!secretKeyConfigured()) return false;
  const row = await collectionDb(collectionId).aiSuggestionSettings.findUnique({
    where: { collectionId },
    select: { enabled: true, apiKeySealed: true },
  });
  return Boolean(row?.enabled && row.apiKeySealed);
}
