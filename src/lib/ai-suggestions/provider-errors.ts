import Anthropic from "@anthropic-ai/sdk";
import type { AiKeyProblem } from "./models";

/**
 * What a failed provider call means for the collector (#3180; ADR-0089), classified by the SDK's
 * typed errors — never by the wording of a message, which the provider may change.
 *
 * - `refused` / `billing`: the key itself is the problem. Latched on the settings row, so every
 *   later tile stops at once instead of asking again to be told the same.
 * - `unavailable`: the provider is busy, down or unreachable, or rate-limited us. Nothing is
 *   latched; the tile is tried again later. When it said when to come back, `retryAt` is that time.
 * - `failed`: anything else — a request this app got wrong. Not latched, not retried in a loop.
 */
export type AiFailureKind = AiKeyProblem | "unavailable" | "failed";

export interface AiFailure {
  kind: AiFailureKind;
  /** One sentence for the collector. Never the key, never the raw response. */
  message: string;
  /** The key is asked more than its account allows, and is answered again from this time (#3724). */
  retryAt?: Date;
}

/** However long the provider asks us to stay away, it is asked again within this. */
const COME_BACK_WITHIN_MS = 60 * 60_000;

/** When a rate-limited request may be repeated, by its `retry-after`: seconds, or a date. Undefined where the
 *  provider did not say: a limit on what the account may spend is refused with the same status. */
function retryAtOf(err: unknown, now: number): Date | undefined {
  const said = err instanceof Anthropic.RateLimitError ? err.headers?.get("retry-after")?.trim() : null;
  if (!said) return undefined;
  const at = /^\d+(\.\d+)?$/.test(said) ? now + Number(said) * 1_000 : Date.parse(said);
  if (Number.isNaN(at)) return undefined;
  return new Date(Math.min(Math.max(at, now + 1_000), now + COME_BACK_WITHIN_MS));
}

export function classifyAiError(err: unknown, now = Date.now()): AiFailure {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return { kind: "refused", message: "The provider refused the API key." };
  }
  if (err instanceof Anthropic.PaymentRequiredError) {
    return { kind: "billing", message: "The provider account has no credit left." };
  }
  if (
    err instanceof Anthropic.RateLimitError ||
    err instanceof Anthropic.InternalServerError ||
    err instanceof Anthropic.APIConnectionError
  ) {
    return {
      kind: "unavailable",
      message: "The provider could not be reached or is busy. It will be tried again later.",
      retryAt: retryAtOf(err, now),
    };
  }
  if (err instanceof Anthropic.APIError) {
    return { kind: "failed", message: `The provider answered with an error (${err.status ?? "no status"}).` };
  }
  return { kind: "failed", message: "The AI request failed." };
}
