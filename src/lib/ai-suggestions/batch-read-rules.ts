import type Anthropic from "@anthropic-ai/sdk";
import { aiModel } from "./models";
import type { AiOutcome } from "./shortlist-rules";

// Tile reads through the Batch API (#3271; ADR-0089 §15): a blind comparison of a model on the
// collector's identified tiles, and a card's waiting tiles suggested "no hurry". Each batch round is
// one turn of the tile read's tool loop, so the conversation is kept between rounds — with every
// picture replaced by a reference to where it came from, read again when the next round is sent.
// Pure: the references, the estimate and the comparison's figures.

/** The tiles a comparison re-reads by default, and the most it may take. */
export const DEFAULT_COMPARE_TILES = 100;
export const MAX_COMPARE_TILES = 500;
/** The most tiles of one card sent "no hurry" at once — a card holds far fewer. */
export const MAX_NO_HURRY_TILES = 200;

/** Where a picture came from, as a read's conversation keeps it. */
export type PictureSource = { tile: string } | { stamp: string };

/** The marker a kept picture's `data` starts with; what follows is its source as JSON. */
export const PICTURE_REF_PREFIX = "stamporama-picture:";

type Block = Record<string, unknown>;

function isImageBlock(block: unknown): block is { type: "image"; source: { type: string; data?: string } } {
  return (
    typeof block === "object" &&
    block !== null &&
    (block as Block).type === "image" &&
    typeof (block as Block).source === "object" &&
    (block as { source: Block }).source !== null
  );
}

/** Every block of a message's content, tool results' own content included, with its replacement. */
function mapBlocks(messages: readonly Anthropic.MessageParam[], map: (block: Block) => Block): Anthropic.MessageParam[] {
  const walk = (content: unknown): unknown => {
    if (!Array.isArray(content)) return content;
    return content.map((block) => {
      if (typeof block !== "object" || block === null) return block;
      const b = block as Block;
      if (b.type === "tool_result" && Array.isArray(b.content)) return { ...b, content: walk(b.content) };
      return map(b);
    });
  };
  return messages.map((m) => ({ ...m, content: walk(m.content) }) as Anthropic.MessageParam);
}

/**
 * The conversation with each picture whose source is known replaced by a reference — what is kept
 * between rounds. A picture of unknown source stays as it is (it never happens in a tile read: the
 * tile's front and the stamps' catalogue photos are its only pictures).
 */
export function keepPicturesByReference(
  messages: readonly Anthropic.MessageParam[],
  sourceOf: (data: string) => PictureSource | undefined
): Anthropic.MessageParam[] {
  return mapBlocks(messages, (block) => {
    if (!isImageBlock(block) || block.source.type !== "base64" || typeof block.source.data !== "string") return block;
    const source = sourceOf(block.source.data);
    if (!source) return block;
    return { ...block, source: { ...block.source, data: `${PICTURE_REF_PREFIX}${JSON.stringify(source)}` } };
  });
}

function readRef(data: unknown): PictureSource | null {
  if (typeof data !== "string" || !data.startsWith(PICTURE_REF_PREFIX)) return null;
  try {
    const value = JSON.parse(data.slice(PICTURE_REF_PREFIX.length)) as Record<string, unknown>;
    if (typeof value.tile === "string") return { tile: value.tile };
    if (typeof value.stamp === "string") return { stamp: value.stamp };
  } catch {
    // Not one of ours.
  }
  return null;
}

/** The references a kept conversation holds, each once. */
export function pictureReferences(messages: readonly Anthropic.MessageParam[]): PictureSource[] {
  const seen = new Map<string, PictureSource>();
  mapBlocks(messages, (block) => {
    if (isImageBlock(block)) {
      const ref = readRef(block.source.data);
      if (ref) seen.set(pictureKey(ref), ref);
    }
    return block;
  });
  return [...seen.values()];
}

/** One string per source, to key a map of pictures read. */
export function pictureKey(source: PictureSource): string {
  return "tile" in source ? `tile:${source.tile}` : `stamp:${source.stamp}`;
}

/**
 * A kept conversation with its pictures put back. A reference whose picture can no longer be read
 * (a photo deleted since) becomes a line saying so, which the model reads as an empty look.
 */
export function restorePictures(
  messages: readonly Anthropic.MessageParam[],
  pictureOf: (source: PictureSource) => { mimeType: string; data: string } | null
): Anthropic.MessageParam[] {
  return mapBlocks(messages, (block) => {
    if (!isImageBlock(block)) return block;
    const ref = readRef(block.source.data);
    if (!ref) return block;
    const picture = pictureOf(ref);
    if (!picture) return { type: "text", text: "(This picture is no longer available.)" };
    return { ...block, source: { type: "base64", media_type: picture.mimeType, data: picture.data } };
  });
}

/** What a live tile read typically costs when the collection has no reads of that model yet. */
const TYPICAL_LIVE_READ_MICRO_USD: Record<string, number> = {
  "claude-haiku-5-5": 1_300,
  "claude-sonnet-5-5": 25_000,
};

/**
 * The most a comparison of `tiles` may cost, checked against what is left of the month's limit before
 * anything is sent: each tile at the dearer of the collection's own typical live read of that model
 * and the list figure, at the batch's half price, with a quarter on top for a long read.
 */
export function compareEstimateMicroUsd(modelId: string, tiles: number, typicalLiveMicroUsd: number | null): number {
  const id = aiModel(modelId).id;
  const perTile = Math.max(typicalLiveMicroUsd ?? 0, TYPICAL_LIVE_READ_MICRO_USD[id] ?? 25_000);
  return Math.ceil((perTile / 2) * 1.25 * tiles);
}

/** One finished read of a comparison, as its figures are summed from. */
export interface CompareReadRow {
  status: string;
  outcome: AiOutcome | null;
  costMicroUsd: number;
}

export interface CompareFigures {
  tiles: number;
  /** Reads finished, answered or not. */
  finished: number;
  /** Reads that came to a shortlist (an empty one included) and were scored. */
  scored: number;
  first: number;
  listed: number;
  missed: number;
  /** Reads that ended with no answer or failed. */
  unanswered: number;
  costMicroUsd: number;
  /** What a thousand tiles would cost at this run's price, or null before any read finished. */
  costPer1000MicroUsd: number | null;
}

const FINISHED = new Set(["done", "no_answer", "failed", "canceled"]);

/** A comparison's figures from its reads. A tile with no answer counts as missed for nothing: it is
 *  shown on its own, since a read that never answered says something different from a wrong one. */
export function compareFigures(rows: readonly CompareReadRow[]): CompareFigures {
  const out: CompareFigures = {
    tiles: rows.length,
    finished: 0,
    scored: 0,
    first: 0,
    listed: 0,
    missed: 0,
    unanswered: 0,
    costMicroUsd: 0,
    costPer1000MicroUsd: null,
  };
  for (const row of rows) {
    out.costMicroUsd += row.costMicroUsd;
    if (!FINISHED.has(row.status)) continue;
    out.finished += 1;
    if (row.outcome) {
      out.scored += 1;
      out[row.outcome] += 1;
    } else if (row.status !== "canceled") {
      out.unanswered += 1;
    }
  }
  const costed = rows.filter((r) => FINISHED.has(r.status) && r.status !== "canceled").length;
  if (costed > 0) out.costPer1000MicroUsd = Math.round((out.costMicroUsd / costed) * 1000);
  return out;
}

/** A share as a whole percentage, or null of nothing. */
export function percentOf(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

/** How long a run took, said briefly: *12 min*, *3 h 5 min*. */
export function durationText(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
