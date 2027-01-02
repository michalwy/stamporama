import "server-only";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { SECRET_KEY_ENV, SecretKeyMissingError, sealSecret, secretKeyConfigured } from "../secret-box";
import {
  AI_KEY_PROBLEMS,
  type AiKeyProblem,
  type AiRunWhen,
  DEFAULT_AI_MODEL,
  DEFAULT_LOT_PHOTO_MODEL,
  currentAiModelId,
  currentLotPhotoModelId,
  isAiRunWhen,
  monthKeyUtc,
  monthStartUtc,
} from "./models";
import { noteAiFailure, noteAiKeyWorked, openAiAccess, recordAiUsage, tokenUsageOf } from "./access";
import { requeuePausedConditionReads, requeuePausedSuggestions } from "./queue";
import { medianMs } from "./status-text";

// Settings → AI suggestions (#3180; ADR-0089): what the page shows and what it may change.
//
// The key is **write-only**, the Allegro client secret's rule (ADR-0023): it crosses from the browser
// to the server once, is sealed before it is stored, and nothing here ever returns it — not masked,
// not its last four characters. The status says only *that* a key is saved and how it last fared.

/** One month of the ledger. */
export interface AiUsageMonth {
  /** `2026-12`. */
  month: string;
  /** Tile reads that month (checks are not tiles). */
  tiles: number;
  spentMicroUsd: number;
  /** Of those reads, the tiles the collector has identified since, and how the AI fared on them
   *  (#3182): its first row was the stamp, or the stamp was somewhere on its list. */
  identified: number;
  firstRight: number;
  onList: number;
  /** How long a tile read typically took that month, in milliseconds — the median (#3191); null
   *  before any read with its time kept. */
  typicalReadMs: number | null;
  /** Second reads by Sonnet when the first read was unsure (#3272), and what they cost — inside
   *  `spentMicroUsd`, never on top of it. */
  escalations: number;
  escalationMicroUsd: number;
  /** The hit rate split by the model whose rows the collector saw (#3272), most identified first. */
  byModel: AiModelHits[];
  /** The condition mark check that month (#3427): tiles read, and every condition call's cost
   *  (inside `spentMicroUsd`) — Fill from names included. */
  conditionTiles: number;
  conditionMicroUsd: number;
  /** Red frames answered (#3426): the mark changed, or *Mark is right*. */
  conditionChanged: number;
  conditionKept: number;
}

/** One model's share of a month's identified tiles. */
export interface AiModelHits {
  model: string;
  identified: number;
  firstRight: number;
  onList: number;
}

/** Everything the page shows. Carries **no secret**: this crosses to the browser. */
export interface AiSuggestionStatus {
  enabled: boolean;
  hasKey: boolean;
  keyAddedAt: string | null;
  keyWorkedAt: string | null;
  keyProblem: AiKeyProblem | null;
  keyProblemAt: string | null;
  model: string;
  /** Who reads the photos of a lot (#3815), which is a choice of its own. */
  lotPhotoModel: string;
  runWhen: AiRunWhen;
  monthlyLimitCents: number;
  /** Read an unsure tile once more with Sonnet (#3272). */
  escalateWhenUnsure: boolean;
  /** The condition mark check (#3425): on, Sonnet before a red frame, the weaker (amber) cases,
   *  the tile's back sent when it is scanned. */
  checkConditionMarks: boolean;
  conditionAskSonnet: boolean;
  conditionShowWeaker: boolean;
  conditionSendBack: boolean;
  /** Whether the instance can seal a key at all (`STAMPORAMA_SECRET_KEY`). */
  secretKeyConfigured: boolean;
  thisMonth: AiUsageMonth;
  /** Earlier months with any usage, newest first, at most twelve. */
  earlierMonths: AiUsageMonth[];
}

const DEFAULTS = {
  enabled: false,
  model: DEFAULT_AI_MODEL,
  lotPhotoModel: DEFAULT_LOT_PHOTO_MODEL,
  runWhen: "after_cut" as AiRunWhen,
  monthlyLimitCents: 500,
  escalateWhenUnsure: true,
  checkConditionMarks: true,
  conditionAskSonnet: true,
  conditionShowWeaker: false,
  conditionSendBack: true,
};

function emptyMonth(month: string): AiUsageMonth {
  return {
    month,
    tiles: 0,
    spentMicroUsd: 0,
    identified: 0,
    firstRight: 0,
    onList: 0,
    typicalReadMs: null,
    escalations: 0,
    escalationMicroUsd: 0,
    byModel: [],
    conditionTiles: 0,
    conditionMicroUsd: 0,
    conditionChanged: 0,
    conditionKept: 0,
  };
}

async function usageByMonth(collectionId: string, now: Date): Promise<AiUsageMonth[]> {
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12, 1));
  const rows = await collectionDb(collectionId).aiUsage.findMany({
    where: { collectionId, createdAt: { gte: since } },
    select: { createdAt: true, costMicroUsd: true, purpose: true, model: true, outcome: true, durationMs: true, tileId: true },
  });
  const months = new Map<string, AiUsageMonth>();
  /** The tiles the condition check read, per month — a tile read on both sides, or again by Sonnet,
   *  is one tile. */
  const conditionTiles = new Map<string, Set<string>>();
  const durations = new Map<string, number[]>();
  for (const r of rows) {
    const key = monthKeyUtc(r.createdAt);
    const m = months.get(key) ?? emptyMonth(key);
    m.spentMicroUsd += r.costMicroUsd;
    // A no-hurry read (#3271) is a tile read like any; a comparison's re-read is not counted here.
    if (r.purpose === "suggest" || r.purpose === "suggest_batch") m.tiles += 1;
    if (r.purpose === "condition") {
      m.conditionMicroUsd += r.costMicroUsd;
      if (r.tileId) {
        const set = conditionTiles.get(key) ?? new Set<string>();
        set.add(r.tileId);
        conditionTiles.set(key, set);
      }
      if (r.outcome === "changed") m.conditionChanged += 1;
      if (r.outcome === "kept") m.conditionKept += 1;
    }
    if (r.purpose === "escalate") {
      m.escalations += 1;
      m.escalationMicroUsd += r.costMicroUsd;
    }
    if (r.purpose === "suggest" && r.durationMs !== null) {
      const list = durations.get(key);
      if (list) list.push(r.durationMs);
      else durations.set(key, [r.durationMs]);
    }
    // Counted in the month of the read, so a month's tiles and its hit rate are the same reads.
    if (r.outcome === "first" || r.outcome === "listed" || r.outcome === "missed") {
      m.identified += 1;
      if (r.outcome === "first") m.firstRight += 1;
      if (r.outcome === "first" || r.outcome === "listed") m.onList += 1;
      let hits = m.byModel.find((h) => h.model === r.model);
      if (!hits) {
        hits = { model: r.model, identified: 0, firstRight: 0, onList: 0 };
        m.byModel.push(hits);
      }
      hits.identified += 1;
      if (r.outcome === "first") hits.firstRight += 1;
      if (r.outcome === "first" || r.outcome === "listed") hits.onList += 1;
    }
    months.set(key, m);
  }
  for (const m of months.values()) m.byModel.sort((a, b) => b.identified - a.identified || a.model.localeCompare(b.model));
  for (const [key, set] of conditionTiles) {
    const m = months.get(key);
    if (m) m.conditionTiles = set.size;
  }
  for (const [key, list] of durations) {
    const m = months.get(key);
    if (m) m.typicalReadMs = medianMs(list);
  }
  return [...months.values()].sort((a, b) => b.month.localeCompare(a.month));
}

export async function getAiSuggestionStatus(
  ownerId: string,
  collectionId: string,
  now = new Date()
): Promise<AiSuggestionStatus> {
  await assertCollectionOwner(ownerId, collectionId);
  const [row, months] = await Promise.all([
    collectionDb(collectionId).aiSuggestionSettings.findUnique({ where: { collectionId } }),
    usageByMonth(collectionId, now),
  ]);
  const thisKey = monthKeyUtc(monthStartUtc(now));
  const thisMonth = months.find((m) => m.month === thisKey) ?? emptyMonth(thisKey);
  const problem =
    row?.keyProblem && (AI_KEY_PROBLEMS as readonly string[]).includes(row.keyProblem)
      ? (row.keyProblem as AiKeyProblem)
      : null;
  return {
    enabled: row?.enabled ?? DEFAULTS.enabled,
    hasKey: Boolean(row?.apiKeySealed),
    keyAddedAt: row?.keyAddedAt?.toISOString() ?? null,
    keyWorkedAt: row?.keyWorkedAt?.toISOString() ?? null,
    keyProblem: problem,
    keyProblemAt: row?.keyProblemAt?.toISOString() ?? null,
    model: (row && currentAiModelId(row.model)) ?? DEFAULTS.model,
    lotPhotoModel: (row && currentLotPhotoModelId(row.lotPhotoModel)) ?? DEFAULTS.lotPhotoModel,
    runWhen: row && isAiRunWhen(row.runWhen) ? row.runWhen : DEFAULTS.runWhen,
    monthlyLimitCents: row?.monthlyLimitCents ?? DEFAULTS.monthlyLimitCents,
    escalateWhenUnsure: row?.escalateWhenUnsure ?? DEFAULTS.escalateWhenUnsure,
    checkConditionMarks: row?.checkConditionMarks ?? DEFAULTS.checkConditionMarks,
    conditionAskSonnet: row?.conditionAskSonnet ?? DEFAULTS.conditionAskSonnet,
    conditionShowWeaker: row?.conditionShowWeaker ?? DEFAULTS.conditionShowWeaker,
    conditionSendBack: row?.conditionSendBack ?? DEFAULTS.conditionSendBack,
    secretKeyConfigured: secretKeyConfigured(),
    thisMonth,
    earlierMonths: months.filter((m) => m.month !== thisKey).slice(0, 12),
  };
}

/** Reject what is plainly not an API key before it is sealed: blank, or text with spaces in it. The
 *  provider's own answer to the check is what says whether it is a working one. */
function cleanApiKey(raw: string): string {
  const key = raw.trim();
  if (!key) throw new Error("Paste the API key.");
  if (/\s/.test(key) || key.length < 20 || key.length > 400) {
    throw new Error("That does not look like an API key. Copy it again from the Anthropic Console.");
  }
  return key;
}

/**
 * Save (or replace) the API key, sealed. A first key also switches suggestions **on** — adding a
 * key is the collector saying they want them — while replacing one leaves the switch as it was. A
 * new key clears what was known about the old one: when it worked, and why it was refused.
 */
export async function saveAiApiKey(
  ownerId: string,
  collectionId: string,
  rawKey: string,
  now = new Date()
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const key = cleanApiKey(rawKey);
  if (!secretKeyConfigured()) {
    throw new SecretKeyMissingError(
      `${SECRET_KEY_ENV} is not set. It is required to store an API key; generate one with \`openssl rand -base64 32\` and restart.`
    );
  }
  const sealed = sealSecret(key);
  const existing = await collectionDb(collectionId).aiSuggestionSettings.findUnique({
    where: { collectionId },
    select: { apiKeySealed: true },
  });
  const fresh = { apiKeySealed: sealed, keyAddedAt: now, keyWorkedAt: null, keyProblem: null, keyProblemAt: null };
  await collectionDb(collectionId).aiSuggestionSettings.upsert({
    where: { collectionId },
    create: { collectionId, ...fresh, enabled: true },
    update: existing?.apiKeySealed ? fresh : { ...fresh, enabled: true },
  });
  // Tiles paused on the old key (or on having none) are worth trying again with this one.
  await requeuePausedSuggestions(collectionId);
  await requeuePausedConditionReads(collectionId);
}

/** Forget the key and switch suggestions off. The ledger stays: money spent stays spent. */
export async function removeAiApiKey(ownerId: string, collectionId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await collectionDb(collectionId).aiSuggestionSettings.updateMany({
    where: { collectionId },
    data: {
      apiKeySealed: null,
      enabled: false,
      keyAddedAt: null,
      keyWorkedAt: null,
      keyProblem: null,
      keyProblemAt: null,
    },
  });
}

export interface AiSuggestionSettingsInput {
  enabled?: boolean;
  model?: string;
  lotPhotoModel?: string;
  runWhen?: string;
  monthlyLimitCents?: number;
  escalateWhenUnsure?: boolean;
  checkConditionMarks?: boolean;
  conditionAskSonnet?: boolean;
  conditionShowWeaker?: boolean;
  conditionSendBack?: boolean;
}

/** The condition check's switches (#3425), each a plain on or off. */
const CONDITION_SWITCHES = ["checkConditionMarks", "conditionAskSonnet", "conditionShowWeaker", "conditionSendBack"] as const;

/** Change the switch, the model, when tiles are read, the monthly limit, or the second read (#3272). */
export async function updateAiSuggestionSettings(
  ownerId: string,
  collectionId: string,
  input: AiSuggestionSettingsInput
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const data: {
    enabled?: boolean;
    model?: string;
    lotPhotoModel?: string;
    runWhen?: string;
    monthlyLimitCents?: number;
    escalateWhenUnsure?: boolean;
    checkConditionMarks?: boolean;
    conditionAskSonnet?: boolean;
    conditionShowWeaker?: boolean;
    conditionSendBack?: boolean;
  } = {};
  if (input.escalateWhenUnsure !== undefined) data.escalateWhenUnsure = input.escalateWhenUnsure === true;
  for (const key of CONDITION_SWITCHES) {
    if (input[key] !== undefined) data[key] = input[key] === true;
  }
  if (input.model !== undefined) {
    // A page opened before a model was replaced still posts the old one: its successor is saved.
    const model = currentAiModelId(input.model);
    if (!model) throw new Error("Choose one of the offered models.");
    data.model = model;
  }
  if (input.lotPhotoModel !== undefined) {
    const model = currentLotPhotoModelId(input.lotPhotoModel);
    if (!model) throw new Error("Choose one of the offered models.");
    data.lotPhotoModel = model;
  }
  if (input.runWhen !== undefined) {
    if (!isAiRunWhen(input.runWhen)) throw new Error("Choose when tiles are read.");
    data.runWhen = input.runWhen;
  }
  if (input.monthlyLimitCents !== undefined) {
    const cents = input.monthlyLimitCents;
    if (!Number.isInteger(cents) || cents < 0 || cents > 100_000_000) {
      throw new Error("The monthly limit must be an amount of 0 or more.");
    }
    data.monthlyLimitCents = cents;
  }
  if (input.enabled !== undefined) data.enabled = input.enabled;
  if (data.enabled) {
    const row = await collectionDb(collectionId).aiSuggestionSettings.findUnique({
      where: { collectionId },
      select: { apiKeySealed: true },
    });
    if (!row?.apiKeySealed) throw new Error("Add an API key first.");
  }
  await collectionDb(collectionId).aiSuggestionSettings.upsert({
    where: { collectionId },
    create: { collectionId, ...data },
    update: data,
  });
  // Switched on, or a higher limit: what was paused may go now.
  await requeuePausedSuggestions(collectionId);
  await requeuePausedConditionReads(collectionId);
}

export type AiKeyCheckResult = { ok: true } | { ok: false; kind: string; message: string };

/**
 * Check the saved key with the smallest real request there is: a few tokens to the chosen model.
 * Unlike listing models, a message is refused for an empty balance too, which is the other way a
 * key stops working. Its cost goes to the ledger like any other call.
 */
export async function checkAiApiKey(
  ownerId: string,
  collectionId: string,
  now = new Date()
): Promise<AiKeyCheckResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const access = await openAiAccess(collectionId, "check", now);
  if (!access.ok) {
    return access.reason === "secret_key_missing"
      ? { ok: false, kind: "failed", message: `${SECRET_KEY_ENV} is not set on this instance.` }
      : { ok: false, kind: "failed", message: "Add an API key first." };
  }
  try {
    const response = await access.client.messages.create({
      model: access.model,
      // Room for the model's short thought before the word: thinking is on by default on the
      // current models, and counts against this.
      max_tokens: 256,
      messages: [{ role: "user", content: "Reply with the word ok." }],
    });
    await recordAiUsage(collectionId, {
      purpose: "check",
      model: access.model,
      usage: tokenUsageOf(response.usage),
    });
    await noteAiKeyWorked(collectionId, now);
    await requeuePausedSuggestions(collectionId);
    await requeuePausedConditionReads(collectionId);
    return { ok: true };
  } catch (err) {
    const failure = await noteAiFailure(collectionId, err, now);
    return { ok: false, kind: failure.kind, message: failure.message };
  }
}
