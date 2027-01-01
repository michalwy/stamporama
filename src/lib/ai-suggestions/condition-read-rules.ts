/**
 * The words of the condition check's two AI calls (#3425; ADR-0089 §17), and how their answers are
 * read. Pure, so the unit suite holds the schema and the parsing.
 *
 * 1. **What is seen** on a tile: one schema-forced request with the tile's front and, when it is
 *    scanned and sent, its back. The model describes traits, never a condition.
 * 2. **Fill from names**: the collector's condition names, abbreviations and symbols, and what each
 *    of them says about the traits — a proposal the collector saves or not.
 */
import {
  CONDITION_TRAITS,
  PIECE_EXPECTATIONS,
  PRESENCE_EXPECTATIONS,
  cleanExpectations,
  traitsOfSide,
  type ConditionExpectations,
  type ConditionSideRead,
  type ConditionTrait,
  type SeenTrait,
  type SeenValue,
  type TileSideName,
} from "../condition-traits";

/** A tile side is sent at this size, the tile read's (ADR-0089 §3). */
export const CONDITION_READ_EDGE = 800;

export const CONDITION_SYSTEM_PROMPT = `You look at scans of postage stamps from a stamp collector's stockbook cards and say what is physically visible on them. You never grade a stamp and never name a condition: only describe what the picture shows.

On the FRONT, answer:
- postmark: is there a postal cancellation on the stamp — a round or oval date stamp, a wavy or bar machine cancel, killer bars, a pen or manuscript cancel? "present", "none" or "unsure". Do NOT count as a postmark: an overprint or surcharge that is part of the stamp (printed or handstamped new values, words such as "Groszy", obliterating bars of an official overprint, "Specimen"), a perfin, an expert's signature or guarantee mark, or the stamp's own design. Stamps that carry a handstamped overprint are common — tell it apart from a cancel by what it says and how it sits on the stamp. A pen cancel is "present" but never clear.
- onPiece: is the stamp on a piece of envelope or card (paper reaching beyond the perforations), or on a whole cover or card? "none", "piece", "cover" or "unsure".
- perfin: are there small punched holes forming letters or a pattern inside the stamp (not the perforation teeth around it)? "present", "none" or "unsure".
- overprint: something added to a finished stamp in a later printing or by handstamp — a surcharge with a new value, a new country or office name, a commemorative text, "Specimen", bars over the old value. Describe it in a few words, or null when there is none. The stamp's own face value is NOT an overprint, nor is any other lettering or number that belongs to its original design, whatever its ink and wherever it stands: stamps that reproduce a painting often print the value in gold, white or a pale tint straight over the picture ("4 K", "20 k", "к10"). A single value that fits the design is the face value; a surcharge usually stands beside or across an older value. When you cannot tell, answer null.

On the BACK, when it is sent, answer:
- gum: is there original gum (an even, smooth, often slightly shiny layer) or bare paper (matte, fibres visible, gum washed off or never there)? "present", "none" or "unsure". A scanner flattens the shine of gum, so say "unsure" unless it is plain. On a piece or cover the gum cannot be seen: "unsure".
- hinge: is there a hinge, a hinge remnant, or a clear trace where one was? "present", "none" or "unsure".

For each answer also say:
- clear: true only when there is no reasonable doubt on this picture. A faint or partial mark, a mark only at the very edge, or a mark that could be part of the design is not clear.
- where: a few words on where and what it looks like ("round black, right half"; "violet handstamp across the middle"), or "" when there is nothing to point at.

When a side is not sent, its answer is null.`;

/** The request's text after the pictures. */
export function conditionRequestText(sides: readonly TileSideName[]): string {
  const sent = sides.map((s) => (s === "front" ? "the FRONT" : "the BACK")).join(" and ");
  const missing = (["front", "back"] as const).filter((s) => !sides.includes(s));
  return [
    `The pictures are ${sent} of one stamp, in that order.`,
    ...missing.map((s) => `The ${s} is not sent: answer null for it.`),
    "Answer what is visible.",
  ].join(" ");
}

function seenSchema(values: readonly string[]) {
  return {
    type: "object",
    additionalProperties: false,
    required: ["seen", "clear", "where"],
    properties: {
      seen: { type: "string", enum: [...values] },
      clear: { type: "boolean" },
      where: { type: "string" },
    },
  };
}

const PRESENCE_SEEN = ["present", "none", "unsure"] as const;
const PIECE_SEEN = ["none", "piece", "cover", "unsure"] as const;

export const CONDITION_READ_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["front", "back"],
  properties: {
    front: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          additionalProperties: false,
          required: ["postmark", "onPiece", "perfin", "overprint"],
          properties: {
            postmark: seenSchema(PRESENCE_SEEN),
            onPiece: seenSchema(PIECE_SEEN),
            perfin: seenSchema(PRESENCE_SEEN),
            overprint: { anyOf: [{ type: "string" }, { type: "null" }] },
          },
        },
      ],
    },
    back: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          additionalProperties: false,
          required: ["gum", "hinge"],
          properties: {
            gum: seenSchema(PRESENCE_SEEN),
            hinge: seenSchema(PRESENCE_SEEN),
          },
        },
      ],
    },
  },
} as const;

export interface RawConditionAnswer {
  front?: Record<string, unknown> | null;
  back?: Record<string, unknown> | null;
}

function seenOf(trait: ConditionTrait, raw: unknown): SeenTrait | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const allowed: readonly string[] = trait === "onPiece" ? PIECE_SEEN : PRESENCE_SEEN;
  if (typeof r.seen !== "string" || !allowed.includes(r.seen)) return undefined;
  const where = typeof r.where === "string" ? r.where.trim().slice(0, 160) : "";
  // A pen cancel is never clear, and an unsure answer cannot be clear either.
  return { seen: r.seen as SeenValue, clear: r.clear === true && r.seen !== "unsure", where };
}

/**
 * The answer, as a side read for each side that was sent. A side the model answered null for, or
 * answered in a shape the schema does not allow, reads as all traits unsure — so it is not read
 * again and again, and contradicts nothing.
 */
export function sideReadsOf(
  answer: RawConditionAnswer,
  sent: Partial<Record<TileSideName, string>>,
  meta: { model: string; at: string }
): Partial<Record<TileSideName, ConditionSideRead>> {
  const out: Partial<Record<TileSideName, ConditionSideRead>> = {};
  for (const side of ["front", "back"] as const) {
    const picture = sent[side];
    if (!picture) continue;
    const raw = answer[side];
    const traits: Partial<Record<ConditionTrait, SeenTrait>> = {};
    for (const trait of traitsOfSide(side)) {
      traits[trait] = seenOf(trait, raw?.[trait]) ?? { seen: "unsure", clear: false, where: "" };
    }
    const overprint =
      side === "front" && typeof raw?.overprint === "string" && raw.overprint.trim() ? raw.overprint.trim().slice(0, 160) : null;
    out[side] = { model: meta.model, at: meta.at, picture, traits, overprint };
  }
  return out;
}

// ── Fill from names ──────────────────────────────────────────────────────────────────────────────

export const FILL_FROM_NAMES_SYSTEM_PROMPT = `A stamp collector keeps their own list of conditions (grades) for stamps, named in their own words and languages. For each condition, say what it states about five physical traits of a piece, so that a scan contradicting it can be noticed:
- postmark: "present" (the condition means the stamp is cancelled: used, cancelled to order, on a first day cover…), "none" (it means unused: mint, never hinged, hinged, no gum…), or "any" (it says nothing about it).
- onPiece: "no" (a loose stamp), "piece" (on a piece of envelope), "cover" (on a whole cover or card, such as a first day cover), or "any".
- perfin: "present" (the condition is about perfins), "none" (only if the condition rules perfins out), or "any". Almost always "any".
- gum: "present" (original gum: mint never hinged, mint hinged), "none" (no gum: mint no gum, "(*)"), or "any" (used stamps say nothing about gum).
- hinge: "present" (hinged or a hinge trace: mint hinged, "*"), "none" (never hinged, "**"), or "any".
Use "any" whenever the condition does not clearly say something; a wrong "present" or "none" raises false alarms. Catalogue symbols: ** never hinged, * hinged, (*) no gum, ⊙ or o used.`;

export interface FillCondition {
  index: number;
  name: string;
  abbreviation: string;
  symbol: string | null;
  /** The condition's names in other languages, which may say more than an abbreviation. */
  otherNames: string[];
}

export function fillRequestText(conditions: readonly FillCondition[]): string {
  const lines = conditions.map((c) => {
    const parts = [`${c.index}. ${c.name} (${c.abbreviation})`];
    if (c.symbol) parts.push(`symbol ${c.symbol}`);
    if (c.otherNames.length > 0) parts.push(`also called ${c.otherNames.join(", ")}`);
    return parts.join(", ");
  });
  return `The collector's conditions, by number:\n${lines.join("\n")}\n\nAnswer one entry for every number.`;
}

export const FILL_FROM_NAMES_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["conditions"],
  properties: {
    conditions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["index", ...CONDITION_TRAITS],
        properties: {
          index: { type: "integer" },
          postmark: { type: "string", enum: [...PRESENCE_EXPECTATIONS] },
          onPiece: { type: "string", enum: [...PIECE_EXPECTATIONS] },
          perfin: { type: "string", enum: [...PRESENCE_EXPECTATIONS] },
          gum: { type: "string", enum: [...PRESENCE_EXPECTATIONS] },
          hinge: { type: "string", enum: [...PRESENCE_EXPECTATIONS] },
        },
      },
    },
  },
} as const;

/**
 * The answer, by condition index: each entry cleaned trait by trait (an unknown value is `any`), an
 * index nobody asked about dropped, the first answer for an index kept.
 */
export function fillAnswerOf(raw: unknown, count: number): Map<number, ConditionExpectations> {
  const out = new Map<number, ConditionExpectations>();
  const list = raw && typeof raw === "object" ? (raw as { conditions?: unknown }).conditions : null;
  if (!Array.isArray(list)) return out;
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const index = e.index;
    if (typeof index !== "number" || !Number.isInteger(index) || index < 1 || index > count || out.has(index)) continue;
    out.set(index, cleanExpectations(e));
  }
  return out;
}
