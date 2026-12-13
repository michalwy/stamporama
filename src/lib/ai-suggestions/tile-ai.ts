/**
 * What the tile dialog and the card strip say about a tile's AI read (#3181; ADR-0089): the
 * likelihood words, the read's states, and the sentences for them. Pure and small, because the
 * client draws them — the instructions and tools the model is given live in `shortlist-rules.ts`.
 */

import { aiModel, formatCents } from "./models";

/** How sure the model is about one stamp, in the words the dialog prints. */
export const AI_LIKELIHOODS = ["most_likely", "possible", "less_likely"] as const;
export type AiLikelihood = (typeof AI_LIKELIHOODS)[number];

export const AI_LIKELIHOOD_TEXT: Record<AiLikelihood, string> = {
  most_likely: "most likely",
  possible: "possible",
  less_likely: "less likely",
};

export function isAiLikelihood(value: unknown): value is AiLikelihood {
  return typeof value === "string" && (AI_LIKELIHOODS as readonly string[]).includes(value);
}

/** A read's state, as the queue row stores it. */
export const AI_SUGGESTION_STATUSES = ["queued", "running", "done", "nothing", "failed", "paused", "skipped"] as const;
export type AiSuggestionStatus = (typeof AI_SUGGESTION_STATUSES)[number];

export function asAiSuggestionStatus(value: string): AiSuggestionStatus {
  return (AI_SUGGESTION_STATUSES as readonly string[]).includes(value) ? (value as AiSuggestionStatus) : "failed";
}

/** What asked for a read. */
export type AiSuggestionTrigger = "cut" | "asked" | "card";

export function asAiSuggestionTrigger(value: string): AiSuggestionTrigger {
  return value === "asked" || value === "card" ? value : "cut";
}

/** Why a paused read waits. */
export const AI_BLOCKED_REASONS = ["off", "no_key", "secret_key_missing", "refused", "billing", "limit"] as const;
export type AiBlockedReason = (typeof AI_BLOCKED_REASONS)[number];

/** The one quiet line under the AI rows: who, when, what it cost. */
export function aiSuggestedByLine(input: {
  model: string | null;
  trigger: AiSuggestionTrigger;
  queuedAt: string;
  finishedAt: string | null;
  costMicroUsd: number;
}): string {
  const parts = [`Suggested by ${aiModel(input.model ?? "").label}`];
  if (input.finishedAt && input.trigger === "cut") {
    const seconds = Math.max(1, Math.round((Date.parse(input.finishedAt) - Date.parse(input.queuedAt)) / 1000));
    parts.push(seconds < 120 ? `${seconds} s after the cut` : `${Math.round(seconds / 60)} min after the cut`);
  }
  parts.push(formatCents(input.costMicroUsd));
  return parts.join(" · ");
}

/** What a paused or failed read says on the tile, or null when it says nothing. */
export function aiBlockedText(reason: string | null, limitCents: number): string | null {
  switch (reason) {
    case "limit":
      return `AI suggestions are paused: this month's limit of ${(limitCents / 100).toFixed(2)} USD is reached.`;
    case "refused":
      return "AI suggestions are not working: the provider refused the API key.";
    case "billing":
      return "AI suggestions are not working: the provider account has no credit left.";
    case "secret_key_missing":
      return "AI suggestions are not working: the instance cannot open the stored API key.";
    case "no_key":
      return "AI suggestions are paused: no API key is saved.";
    case "off":
      return "AI suggestions are switched off.";
    default:
      return null;
  }
}

/** The collection's AI settings as the card screen reads them. */
export interface TileAiSettings {
  enabled: boolean;
  hasKey: boolean;
  runWhen: string;
  monthlyLimitCents: number;
}

/** A tile's AI read as the card screen reads it. */
export interface TileAiRead {
  status: AiSuggestionStatus;
  blockedReason: string | null;
  trigger: AiSuggestionTrigger;
  model: string | null;
  costMicroUsd: number;
  readout: string | null;
  error: string | null;
  queuedAt: string;
  finishedAt: string | null;
}

/** What the tile dialog's shortlist says about the AI (#3181), beside the rows themselves. */
export type AiShortlistState =
  /** No AI here: no key, switched off, a tile set aside or with no front picture. The dialog as it was. */
  | { kind: "none" }
  /** Never read: *✦ Suggest what it could be*. */
  | { kind: "offer" }
  | { kind: "reading" }
  /** Read: the quiet line under the AI rows, and *Suggest again*. */
  | { kind: "done"; meta: string }
  | { kind: "nothing"; readout: string | null; meta: string }
  | { kind: "blocked"; text: string; fix: "change" | "check" }
  | { kind: "failed"; text: string };

/**
 * Which of those a dialog shows, for one tile or a ticked run. A run says *reading* while any of
 * its tiles is being read and otherwise offers to read them all; what a read said is a sentence
 * about one piece, so it is drawn on a single tile only.
 */
export function aiShortlistState(input: {
  settings: TileAiSettings | null;
  tiles: readonly { state: string; aiSuggestion: TileAiRead | null; frontPhotoId: string | null }[];
}): AiShortlistState {
  const { settings, tiles } = input;
  if (!settings?.hasKey || !settings.enabled || tiles.length === 0) return { kind: "none" };
  // Only a tile still waiting is sent: a set-aside one keeps the rows it has, and says nothing more.
  if (tiles.some((t) => !t.frontPhotoId || t.state !== "unidentified")) return { kind: "none" };
  const reading = (t: { aiSuggestion: TileAiRead | null }) =>
    t.aiSuggestion?.status === "queued" || t.aiSuggestion?.status === "running";
  if (tiles.length > 1) return tiles.some(reading) ? { kind: "reading" } : { kind: "offer" };
  const read = tiles[0].aiSuggestion;
  if (!read || read.status === "skipped") return { kind: "offer" };
  if (reading(tiles[0])) return { kind: "reading" };
  const meta = () =>
    aiSuggestedByLine({
      model: read.model,
      trigger: read.trigger,
      queuedAt: read.queuedAt,
      finishedAt: read.finishedAt,
      costMicroUsd: read.costMicroUsd,
    });
  switch (read.status) {
    case "done":
      return { kind: "done", meta: meta() };
    case "nothing":
      return { kind: "nothing", readout: read.readout, meta: meta() };
    case "paused": {
      const text = aiBlockedText(read.blockedReason, settings.monthlyLimitCents);
      if (!text || read.blockedReason === "off") return { kind: "offer" };
      return { kind: "blocked", text, fix: read.blockedReason === "limit" ? "change" : "check" };
    }
    default:
      return { kind: "failed", text: `The AI could not suggest anything. ${read.error ?? ""}`.trim() };
  }
}
