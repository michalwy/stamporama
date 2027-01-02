/**
 * The facts about AI suggestions that need no database (#3180; ADR-0089): which models are offered,
 * what they cost, what a call cost, and where a month starts. Pure, so the unit suite can hold every
 * figure the limit is checked with.
 */

/** A model the collector may choose, with Anthropic's list prices in US dollars per million tokens. */
export interface AiModel {
  id: string;
  label: string;
  input: number;
  output: number;
  cacheRead: number;
  /** Five-minute cache writes, the only kind this feature makes. */
  cacheWrite: number;
  /**
   * A prompt longer than this many tokens is billed at `longInput` / `longOutput` instead. Only the
   * models that have such a tier carry it; a tile read is a few thousand tokens, so this is the
   * honest price of a case that should not arise rather than one that does.
   */
  longPromptAbove?: number;
  longInput?: number;
  longOutput?: number;
  /** About what reading 1000 tiles costs, for the page's radio — the pilot's figure, rounded. */
  per1000TilesUsd: number;
  /** One line beside the radio. */
  note: string;
}

/**
 * Anthropic's list prices, December 2026 (claude.com/pricing). Haiku first: the owner's choice to
 * start with (2026-12-13), and the default. Sonnet is the fallback if Haiku's hit rate is not good
 * enough — about twenty times the price.
 */
export const AI_MODELS: readonly AiModel[] = [
  {
    id: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    longPromptAbove: 100_000,
    longInput: 0.5,
    longOutput: 2.5,
    per1000TilesUsd: 1.3,
    note: "recommended",
  },
  {
    id: "claude-sonnet-5-6",
    label: "Claude Sonnet 5.6",
    input: 2,
    output: 10,
    cacheRead: 0.1,
    cacheWrite: 2.5,
    per1000TilesUsd: 25,
    note: "if Haiku is not good enough",
  },
];

/**
 * Models offered once and since replaced (#3439). Still known, because the ledger, a tile's rows and
 * a batch out at the time name them: each keeps its own label and prices. A collection that chose one
 * reads with its successor (`currentAiModelId`).
 */
export const REPLACED_AI_MODELS: readonly (AiModel & { replacedBy: string })[] = [
  {
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    input: 2,
    output: 10,
    cacheRead: 0.1,
    cacheWrite: 2.5,
    per1000TilesUsd: 25,
    note: "replaced by Sonnet 5.6",
    replacedBy: "claude-sonnet-5-6",
  },
];

export const DEFAULT_AI_MODEL = AI_MODELS[0].id;

/** What a model that reads the photos of a lot (#3815) costs there, beside the facts every model has. */
export interface LotPhotoModel extends AiModel {
  /** One line beside the radio: how a page of twenty stamps fared in the trial, and about what it costs. */
  lotNote: string;
}

/**
 * The models offered for the photos of a lot (#3815; ADR-0089 §18), which is not the tiles' choice: twenty
 * small stamps on one phone photo ask more of a model than one clean scan. Opus first, the owner's choice
 * (2027-01-02) after a trial in which it read 57 of 59 stamps right, Sonnet 53 and Haiku about 35.
 */
export const LOT_PHOTO_MODELS: readonly LotPhotoModel[] = [
  {
    id: "claude-opus-5-6",
    label: "Claude Opus 5.6",
    input: 4,
    output: 20,
    cacheRead: 0.2,
    cacheWrite: 5,
    per1000TilesUsd: 50,
    note: "the photos of a lot only",
    lotNote: "about 0.10 to 0.20 USD a page of 20 stamps, half a minute (recommended)",
  },
  { ...AI_MODELS[1], lotNote: "about 0.05 to 0.10 USD a page, one stamp in ten misread" },
  { ...AI_MODELS[0], lotNote: "under 0.01 USD a page, misses more than it reads right from afar" },
];

export const DEFAULT_LOT_PHOTO_MODEL = LOT_PHOTO_MODELS[0].id;

/** The offered model a stored or posted choice for a lot's photos stands for, or null. */
export function currentLotPhotoModelId(id: string): string | null {
  if (LOT_PHOTO_MODELS.some((m) => m.id === id)) return id;
  return REPLACED_AI_MODELS.find((m) => m.id === id)?.replacedBy ?? null;
}

/**
 * The model a second read goes to when the first one was unsure (#3272): Sonnet, about twenty times
 * Haiku's price, paid only on the tiles Haiku itself could not settle.
 */
export const ESCALATION_MODEL = "claude-sonnet-5-6";

/** A model's facts, offered now or replaced since; the default's for an id never offered. */
export function aiModel(id: string): AiModel {
  return knownAiModel(id) ?? AI_MODELS[0];
}

function knownAiModel(id: string): AiModel | undefined {
  return [AI_MODELS, LOT_PHOTO_MODELS, REPLACED_AI_MODELS].flat().find((m) => m.id === id);
}

/** A model's name for the page, or the id itself for one this app never offered. */
export function aiModelLabel(id: string): string {
  return knownAiModel(id)?.label ?? id;
}

/**
 * The offered model a chosen id stands for: itself, the successor of one that was replaced (#3439),
 * or null for an id never offered. Every stored or posted choice goes through here, so a collection
 * saved with a replaced model reads with its successor and no row has to be rewritten.
 */
export function currentAiModelId(id: string): string | null {
  if (AI_MODELS.some((m) => m.id === id)) return id;
  return REPLACED_AI_MODELS.find((m) => m.id === id)?.replacedBy ?? null;
}

/** When tiles are read: as soon as a card is cut, or only when the collector presses Suggest. */
export const AI_RUN_WHEN = ["after_cut", "on_demand"] as const;
export type AiRunWhen = (typeof AI_RUN_WHEN)[number];

export function isAiRunWhen(value: string): value is AiRunWhen {
  return (AI_RUN_WHEN as readonly string[]).includes(value);
}

/**
 * Why the provider stopped accepting the key, latched on the settings row: `refused` (revoked,
 * mistyped, no permission) or `billing` (the account has no credit). Both need the collector; a
 * provider that is merely down or busy is not latched.
 */
export const AI_KEY_PROBLEMS = ["refused", "billing"] as const;
export type AiKeyProblem = (typeof AI_KEY_PROBLEMS)[number];

export const AI_KEY_PROBLEM_TEXT: Record<AiKeyProblem, string> = {
  refused: "the provider refused the API key",
  billing: "the provider account has no credit left",
};

/** What a call reported, in the provider's own token counts. */
export interface AiTokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export function addTokenUsage(a: AiTokenUsage, b: AiTokenUsage): AiTokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}

export const NO_TOKENS: AiTokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/**
 * What one request cost, in millionths of a US dollar, rounded **up**: the ledger is what the limit
 * is checked against, so where it is wrong it should be wrong on the side of stopping early.
 */
export function requestCostMicroUsd(modelId: string, usage: AiTokenUsage): number {
  const m = aiModel(modelId);
  const prompt = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  const long = m.longPromptAbove !== undefined && prompt > m.longPromptAbove;
  const input = long ? (m.longInput ?? m.input) : m.input;
  const output = long ? (m.longOutput ?? m.output) : m.output;
  const scale = long ? input / m.input : 1;
  // Dollars per million tokens is exactly micro-dollars per token.
  const micro =
    usage.inputTokens * input +
    usage.outputTokens * output +
    usage.cacheReadTokens * m.cacheRead * scale +
    usage.cacheWriteTokens * m.cacheWrite * scale;
  // The small allowance keeps floating-point dust (100000.00000000001) from costing a micro-dollar.
  return micro <= 0 ? 0 : Math.ceil(micro - 1e-6);
}

/** The first instant of the calendar month (UTC) `at` falls in. Months are UTC, as the provider's
 *  own billing periods are. */
export function monthStartUtc(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
}

/** The first instant of the month after the one `at` falls in. */
export function nextMonthStartUtc(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));
}

/** `2026-12`, the key a month's figures are grouped under. */
export function monthKeyUtc(at: Date): string {
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Whether this month's spend leaves room for another call. At the limit is over it: a limit of
 *  5.00 USD spends up to 5.00, not one tile past it. A limit of 0 allows nothing. */
export function withinMonthlyLimit(spentMicroUsd: number, limitCents: number): boolean {
  return spentMicroUsd < limitCents * 10_000;
}

/** `0.84`, a spend in micro-dollars as dollars with two places, rounded up so a started cent shows. */
export function formatUsd(microUsd: number): string {
  return (Math.ceil(microUsd / 10_000) / 100).toFixed(2);
}

/** A cost too small for cents, as the dialog's meta line says it: `0.1 ¢`, `2 ¢`. */
export function formatCents(microUsd: number): string {
  const cents = microUsd / 10_000;
  if (cents < 0.1) return "< 0.1 ¢";
  if (cents < 10) return `${(Math.round(cents * 10) / 10).toString()} ¢`;
  return `${Math.round(cents)} ¢`;
}

/** Parse what the collector typed as a limit in dollars — `5`, `5.00`, `12,50` — into cents, or
 *  null when it is not a non-negative amount. */
export function parseLimitUsd(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!/^\d{1,6}(\.\d{0,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}
