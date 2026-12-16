/**
 * What the tile dialog and the card strip say about a tile's AI read (#3181, #3182; ADR-0089): the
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

/** A read's state, as the queue row stores it. `batched`: sent "no hurry" through the Batch API
 *  (#3271), its answer due within a day. */
export const AI_SUGGESTION_STATUSES = ["queued", "running", "done", "nothing", "failed", "paused", "skipped", "batched"] as const;

/** What the tile dialog says of a read waiting in a no-hurry batch (#3271). */
export const AI_BATCHED_TEXT = "waiting in a no-hurry batch, due within a day…";
export type AiSuggestionStatus = (typeof AI_SUGGESTION_STATUSES)[number];

export function asAiSuggestionStatus(value: string): AiSuggestionStatus {
  return (AI_SUGGESTION_STATUSES as readonly string[]).includes(value) ? (value as AiSuggestionStatus) : "failed";
}

/** What asked for a read. */
export type AiSuggestionTrigger = "cut" | "asked" | "card";

export function asAiSuggestionTrigger(value: string): AiSuggestionTrigger {
  return value === "asked" || value === "card" ? value : "cut";
}

/** The longest hint the collector may send with a read (#3206). */
export const MAX_AI_HINT_CHARS = 200;

/**
 * A hint as it is kept and sent (#3206): one line, spaces collapsed, the quotation marks the prompt
 * wraps it in taken out, at most {@link MAX_AI_HINT_CHARS} characters. Null when nothing is left.
 */
export function normalizeAiHint(hint: string | null | undefined): string | null {
  if (typeof hint !== "string") return null;
  const chars = [...hint].map((c) => {
    const code = c.charCodeAt(0);
    return code < 32 || code === 127 ? " " : c;
  });
  const words = chars.join("").replace(/[«»]/g, "").replace(/\s+/g, " ").trim();
  if (words === "") return null;
  return [...words].slice(0, MAX_AI_HINT_CHARS).join("").trim();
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
  /** The model a read is made with — what the card menu's cost estimate is priced at (#3182). */
  model: string;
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
  /** The collector's hint this read was asked with (#3206), or null/absent for none. */
  hint?: string | null;
  /** While it is being read (#3191), what the read is doing right now — *searching “uhlan” in
   *  Poland, 1919–1921…* — from the worker's own process; absent otherwise. */
  progress?: string | null;
}

/** What the tile dialog's shortlist says about the AI (#3181), beside the rows themselves. */
export type AiShortlistState =
  /** No AI here: no key, switched off, a tile set aside or with no front picture. The dialog as it was. */
  | { kind: "none" }
  /** Never read: *✦ Suggest what it could be*. */
  | { kind: "offer" }
  /** Waiting or being read, with what the read is doing when the worker has said (#3191), and the
   *  collector's hint it was asked with (#3206). */
  | { kind: "reading"; progress?: string; hint?: string }
  /** Read: the quiet line under the AI rows, and *Suggest again* — with the hint the rows came from
   *  (#3206), which is also what *with a hint…* offers again. */
  | { kind: "done"; meta: string; hint?: string }
  | { kind: "nothing"; readout: string | null; meta: string; hint?: string }
  | { kind: "blocked"; text: string; fix: "change" | "check" }
  | { kind: "failed"; text: string; hint?: string };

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
  const reading = (t: { aiSuggestion: TileAiRead | null }) => isReading(t.aiSuggestion?.status ?? null);
  if (tiles.length > 1) return tiles.some(reading) ? { kind: "reading" } : { kind: "offer" };
  const read = tiles[0].aiSuggestion;
  if (!read || read.status === "skipped") return { kind: "offer" };
  // The hint goes on the state only when there is one, so a read without one is drawn as before.
  const hint = read.hint ? { hint: read.hint } : {};
  if (read.status === "batched") return { kind: "reading", progress: AI_BATCHED_TEXT };
  if (reading(tiles[0])) return read.progress ? { kind: "reading", progress: read.progress, ...hint } : { kind: "reading", ...hint };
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
      return { kind: "done", meta: meta(), ...hint };
    case "nothing":
      return { kind: "nothing", readout: read.readout, meta: meta(), ...hint };
    case "paused": {
      const text = aiBlockedText(read.blockedReason, settings.monthlyLimitCents);
      if (!text || read.blockedReason === "off") return { kind: "offer" };
      return { kind: "blocked", text, fix: read.blockedReason === "limit" ? "change" : "check" };
    }
    default:
      return { kind: "failed", text: `The AI could not suggest anything. ${read.error ?? ""}`.trim(), ...hint };
  }
}

// ── The card strip (#3182) ───────────────────────────────────────────────────────────────────────

/** One tile as the card strip counts it. */
export interface StripTileAi {
  state: string;
  /** Whether the tile has a front picture to read. */
  hasFront: boolean;
  /** Its read's state, or null when it was never read. */
  aiStatus: AiSuggestionStatus | null;
  /** How many AI rows its shortlist holds now — fewer than the read gave once some are ruled out. */
  aiRows: number;
}

function isReading(status: AiSuggestionStatus | null): boolean {
  return status === "queued" || status === "running" || status === "batched";
}

function isRead(status: AiSuggestionStatus | null): boolean {
  return status === "done" || status === "nothing";
}

/**
 * Whether *Suggest for waiting tiles* sends this tile: one still waiting, with a front, that has no
 * shortlist from the AI and is not in line for one — never read, read too late to count (skipped),
 * failed, or paused. A tile the collector identified, discarded or set aside is never sent (#3181).
 */
export function waitsForAi(tile: StripTileAi): boolean {
  return tile.state === "unidentified" && tile.hasFront && !isRead(tile.aiStatus) && !isReading(tile.aiStatus);
}

/** What a card says about its tiles' reads, in the batch header. */
export interface BatchAiSummary {
  /** The tiles the chip counts: every one read, and every one still waiting that could be. */
  total: number;
  /** Read: a shortlist, or *none fits*. A tile identified since still counts — it was suggested. */
  suggested: number;
  /** In line or being read now — no-hurry ones included. */
  reading: number;
  /** Of those, the ones in a no-hurry batch (#3271), due within a day. */
  batched: number;
  /** Waiting on the collector: the limit, the key, or the switch. */
  paused: number;
  /** What *Suggest for waiting tiles* would send. */
  waiting: number;
  /** Whether any tile on the card has been sent at all — the chip stays away until one has. */
  started: boolean;
}

export function batchAiSummary(tiles: readonly StripTileAi[]): BatchAiSummary {
  const sum: BatchAiSummary = { total: 0, suggested: 0, reading: 0, batched: 0, paused: 0, waiting: 0, started: false };
  for (const t of tiles) {
    if (t.aiStatus !== null && t.aiStatus !== "skipped") sum.started = true;
    if (isRead(t.aiStatus)) {
      sum.total += 1;
      sum.suggested += 1;
      continue;
    }
    // A settled tile that was never read to the end is not one the AI owes anything.
    if (t.state !== "unidentified" || !t.hasFront) continue;
    sum.total += 1;
    if (isReading(t.aiStatus)) {
      sum.reading += 1;
      if (t.aiStatus === "batched") sum.batched += 1;
    } else {
      sum.waiting += 1;
      if (t.aiStatus === "paused") sum.paused += 1;
    }
  }
  return sum;
}

/** The batch header's chip (after ✦), or null when the card has nothing to say about the AI. */
export function batchAiChipText(sum: BatchAiSummary): string | null {
  if (!sum.started || sum.total === 0) return null;
  if (sum.reading > sum.batched) return `reading ${sum.suggested} of ${sum.total}…`;
  const text =
    sum.batched > 0
      ? `${sum.suggested} of ${sum.total} suggested · ${sum.batched} due within a day`
      : `${sum.suggested} of ${sum.total} suggested`;
  return sum.paused > 0 ? `${text} · paused` : text;
}

/** What a waiting tile's label row says about its read (after ✦): the number of stamps on its AI
 *  shortlist, *none fits*, or `…` while it is read. Null on a settled or set-aside tile — those say
 *  what became of them instead — and on one with nothing to show. */
export function tileAiBadgeText(tile: StripTileAi): string | null {
  if (tile.state !== "unidentified") return null;
  if (isReading(tile.aiStatus)) return "…";
  if (tile.aiStatus === "nothing") return "none fits";
  if (tile.aiStatus === "done" && tile.aiRows > 0) return String(tile.aiRows);
  return null;
}

/**
 * The card menu's estimate for reading `tiles` tiles, from the pilot's per-1000 figure: *About 0.04
 * USD with Haiku 5.5*. Rounded to the cent, and never below one — an estimate of nothing would read
 * as free.
 */
export function suggestCostText(tiles: number, modelId: string): string {
  const model = aiModel(modelId);
  const usd = Math.max(0.01, Math.round((tiles * model.per1000TilesUsd) / 10) / 100);
  return `About ${usd.toFixed(2)} USD with ${model.label.replace(/^Claude /, "")}`;
}

/**
 * The no-hurry entry's estimate (#3271): half the live figure, as the batch is billed, and when the
 * answers come — *About 0.02 USD, back within a day*.
 */
export function noHurryCostText(tiles: number, modelId: string): string {
  const model = aiModel(modelId);
  const usd = Math.max(0.01, Math.round((tiles * model.per1000TilesUsd) / 20) / 100);
  return `About ${usd.toFixed(2)} USD at half price, back within a day`;
}
