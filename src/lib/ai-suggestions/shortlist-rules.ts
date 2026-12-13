/**
 * The rules of an AI tile read that need no database (#3181; ADR-0089): the instructions and tools
 * the model is given, and how its answer is checked. Pure, so the unit suite holds every one of
 * them. What the screen says about a read is in `tile-ai.ts`, re-exported here.
 */

import { aiModel } from "./models";
import { AI_LIKELIHOODS, isAiLikelihood, type AiLikelihood } from "./tile-ai";

export * from "./tile-ai";

/** At most this many stamps on an AI shortlist — the pilot's five. */
export const MAX_AI_CANDIDATES = 5;
/** At most this many rounds of the model asking for something before it must answer. */
export const MAX_AI_TURNS = 6;
/** Rows a catalogue search answers the model with. */
export const AI_SEARCH_ROWS = 20;
/** Catalogue pictures one look shows the model, and one read in all — the settings page promises
 *  the photos of at most ten stamps leave for one tile. */
export const AI_VIEW_STAMPS = 6;
export const AI_VIEW_STAMPS_PER_TILE = 10;
/** The longest edge of the tile's picture, and of a catalogue picture, sent to the model. */
export const AI_TILE_EDGE = 800;
export const AI_STAMP_EDGE = 300;
/** The longest a reason may be on the screen. */
export const MAX_REASON_CHARS = 160;
export const MAX_READOUT_CHARS = 300;

/** What one tile read may cost before it is stopped, in micro-dollars: about fifteen times the
 *  average on the cheap model, so a read that wanders costs cents, never dollars. */
export function maxTileCostMicroUsd(modelId: string): number {
  return aiModel(modelId).id === "claude-haiku-5-5" ? 20_000 : 300_000;
}

/** A busy provider is asked again after this long, at most this many times. */
export const RETRY_AFTER_MS = 60_000;
export const MAX_ATTEMPTS = 3;

/**
 * The instructions. Fixed text, first in every request, so the provider's cache serves it after the
 * first tile. The lessons of the pilot (#3158) are in it: the main stamp first where the picture
 * cannot settle a variant, the lowest value first on a cover.
 */
export const AI_SYSTEM_PROMPT = `You help a stamp collector identify pieces cut from scans of stockbook cards. You are shown one piece (a stamp, or a cover or piece with stamps) and you find which stamps of the collector's own catalogue it could be.

How to work:
1. Read the picture: country, kind (postage, official, postage due, airmail, charity…), face value and currency, inscriptions, design, main colour, any overprint. A measured size, when given, is the cut around the piece, so a little larger than the stamp.
2. Search the collector's catalogue with search_catalogue: by an inscription or design word, a face value, a catalogue number, an area and a span of years. Search a few ways if the first finds nothing. Only stamps the search returns exist; never invent a catalogue number.
3. Look at the catalogue pictures of the likely ones with view_stamps and compare them with the piece.
4. Call submit_shortlist once, with at most five stamps, best first.

Rules for the shortlist:
- Only stamps you were shown by search_catalogue, named by their ref.
- When the picture cannot settle which variant it is (perforation, watermark, paper, shade, plate), put the main stamp — the one the variants hang under — first, then the variants.
- A cover or piece with several stamps: list the stamp of the lowest face value first.
- Leave perforation, watermark and shade to the collector's own tools; say in the reason what would decide it.
- Each reason is one short line in English on what you saw that fits.
- If nothing in the catalogue fits, submit an empty list and say in "reads" what the piece is, so the collector knows what to add.`;

export interface AiToolDefinition {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  strict?: boolean;
}

export const SEARCH_TOOL: AiToolDefinition = {
  name: "search_catalogue",
  description:
    "Search the collector's catalogue. Every argument narrows; give at least one. Answers up to 20 stamps, each with its ref (st 123), catalogue numbers, name, year, area and issue, and which stamp it is a variant of.",
  input_schema: {
    type: "object",
    properties: {
      text: {
        type: "string",
        description:
          "A word of the stamp's or its issue's name, a face value, or a catalogue number with its catalogue (Mi 200).",
      },
      area: { type: "string", description: "An area (country) name from the list you were given." },
      year_from: { type: "integer", description: "Earliest year of issue." },
      year_to: { type: "integer", description: "Latest year of issue." },
    },
    additionalProperties: false,
  },
};

export const VIEW_TOOL: AiToolDefinition = {
  name: "view_stamps",
  description: `Look at the catalogue pictures of up to ${AI_VIEW_STAMPS} stamps by ref, to compare them with the piece — ${AI_VIEW_STAMPS_PER_TILE} different stamps per piece in all, so look at the likely ones.`,
  input_schema: {
    type: "object",
    properties: {
      refs: { type: "array", items: { type: "string" }, description: "Refs from search_catalogue, such as st 123." },
    },
    required: ["refs"],
    additionalProperties: false,
  },
};

export const SUBMIT_TOOL: AiToolDefinition = {
  name: "submit_shortlist",
  description:
    "Give the answer: what the piece reads as, and at most five stamps it could be, best first. An empty list means nothing in the catalogue fits.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      reads: {
        type: "string",
        description:
          "One line: what the picture shows — country, kind, value, colour, inscription, overprint, cover or single stamp.",
      },
      candidates: {
        type: "array",
        items: {
          type: "object",
          properties: {
            ref: { type: "string", description: "The stamp's ref from search_catalogue." },
            likelihood: { type: "string", enum: [...AI_LIKELIHOODS] },
            reason: { type: "string", description: "One short line on what fits." },
          },
          required: ["ref", "likelihood", "reason"],
          additionalProperties: false,
        },
      },
    },
    required: ["reads", "candidates"],
    additionalProperties: false,
  },
};

export const AI_TOOLS: readonly AiToolDefinition[] = [SEARCH_TOOL, VIEW_TOOL, SUBMIT_TOOL];

/** One row the read puts on the tile's shortlist. */
export interface AiShortlistRow {
  stampId: string;
  rank: number;
  likelihood: AiLikelihood;
  reason: string;
}

export interface CheckedShortlist {
  rows: AiShortlistRow[];
  readout: string;
  /** Refs the model named that it was never shown, or that were ruled out — dropped, and counted
   *  so a model that keeps inventing numbers shows up in the logs. */
  dropped: number;
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

/** Normalise a ref the way the catalogue prints it: `ST123`, `st  123` and `st 123` are one stamp. */
export function normalizeRef(ref: string): string {
  return ref.trim().toLowerCase().replace(/\s+/g, " ").replace(/^st\s*(\d+)$/, "st $1");
}

/**
 * Check the model's answer against what it was shown. A ref it was never shown is dropped — the
 * model cannot add a stamp to the shortlist by naming one from memory — and so is a stamp the
 * collector ruled out for this tile, and a repeat. At most five rows, ranked in the order given.
 */
export function checkShortlist(
  input: unknown,
  seen: ReadonlyMap<string, string>,
  ruledOut: ReadonlySet<string>
): CheckedShortlist {
  const raw = (input && typeof input === "object" ? input : {}) as { reads?: unknown; candidates?: unknown };
  const readout = typeof raw.reads === "string" ? clip(raw.reads, MAX_READOUT_CHARS) : "";
  const list = Array.isArray(raw.candidates) ? raw.candidates : [];
  const rows: AiShortlistRow[] = [];
  let dropped = 0;
  for (const item of list) {
    const c = (item && typeof item === "object" ? item : {}) as { ref?: unknown; likelihood?: unknown; reason?: unknown };
    const stampId = typeof c.ref === "string" ? seen.get(normalizeRef(c.ref)) : undefined;
    if (!stampId || ruledOut.has(stampId) || rows.some((r) => r.stampId === stampId)) {
      dropped += 1;
      continue;
    }
    if (rows.length >= MAX_AI_CANDIDATES) {
      dropped += 1;
      continue;
    }
    rows.push({
      stampId,
      rank: rows.length + 1,
      likelihood: isAiLikelihood(c.likelihood) ? c.likelihood : "possible",
      reason: typeof c.reason === "string" ? clip(c.reason, MAX_REASON_CHARS) : "",
    });
  }
  return { rows, readout, dropped };
}

/** The first message: the piece, and what the app knows about it. */
export function tileIntroText(input: {
  boxMm: { width: number; height: number } | null;
  areas: readonly string[];
}): string {
  const lines = [
    "Here is the piece.",
    input.boxMm
      ? `Measured cut: about ${input.boxMm.width.toFixed(0)} × ${input.boxMm.height.toFixed(0)} mm (a little larger than the stamp).`
      : "No measured size.",
    input.areas.length > 0
      ? `The catalogue's areas: ${input.areas.join("; ")}.`
      : "The catalogue has no areas.",
    "Find which stamps of the catalogue it could be, then call submit_shortlist.",
  ];
  return lines.join("\n");
}

export const LAST_TURN_TEXT =
  "That was your last look. Call submit_shortlist now with what you have — an empty list if nothing fits.";

// ── The hit rate (#3182) ─────────────────────────────────────────────────────────────────────────

/** How the collector's identification of a tile compared with the AI's read of it: the first row
 *  was right, a later row was, or the right stamp was not on the list (or nothing fitted). */
export const AI_OUTCOMES = ["first", "listed", "missed"] as const;
export type AiOutcome = (typeof AI_OUTCOMES)[number];

/**
 * The outcome of one read, against the stamps the piece was identified as. A suggestion is right
 * when it is one of those stamps, or the umbrella one of them is a variant of: the model is told to
 * name the main stamp when the picture cannot settle a variant, so naming it is not a miss. A
 * suggested variant is right only as itself — the collector picking its umbrella or a sibling says
 * that variant was not it. A piece of several stamps is matched by any of them.
 */
export function readOutcome(
  suggested: readonly string[],
  picked: readonly { stampId: string; parentId: string | null }[]
): AiOutcome {
  const right = new Set<string>();
  for (const p of picked) {
    right.add(p.stampId);
    if (p.parentId) right.add(p.parentId);
  }
  if (suggested.length > 0 && right.has(suggested[0])) return "first";
  return suggested.some((id) => right.has(id)) ? "listed" : "missed";
}
