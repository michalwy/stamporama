// Filling a catalogue's empty fields from each stamp's own catalogue photo (#3265; ADR-0089 §12) — the
// pure half: which fields, what one request says, the answer's schema, and what of the answer is kept.
//
// The owner's rules (2026-12-15, recorded in #3265): the AI proposes **denomination, colour, design and
// inscriptions**; only a field that is **empty** is ever proposed or filled; nothing is written until
// the collector accepts; an accepted value is marked as the AI's; the colour is unticked by default.
// *Design* is the stamp's `name`; the colour is a row of the collection's colour dictionary, never
// free text.

import { aiModel, type AiTokenUsage, requestCostMicroUsd } from "./models";

/** The fields a proposal may carry, as the stamp's own names for them. */
export const CATALOGUE_FILL_FIELDS = ["denomination", "color", "name", "inscriptions"] as const;
export type CatalogueFillField = (typeof CATALOGUE_FILL_FIELDS)[number];

/** How the review screen labels each. */
export const CATALOGUE_FILL_LABELS: Record<CatalogueFillField, string> = {
  denomination: "Denomination",
  color: "Colour",
  name: "Design (name)",
  inscriptions: "Inscriptions",
};

/** Ticked by default on the review screen — every field but the colour (the owner, 2026-12-15). */
export const CATALOGUE_FILL_DEFAULT_TICKED: readonly CatalogueFillField[] = ["denomination", "name", "inscriptions"];

/** The most stamps one run sends — a batch the collector can review in an evening. */
export const MAX_CATALOGUE_FILL_STAMPS = 1_000;
/** The photo's longest edge as it is sent: a catalogue picture, read for its printed words. */
export const CATALOGUE_FILL_PHOTO_EDGE = 600;
const MAX_TEXT_CHARS = { denomination: 40, name: 120, inscriptions: 300 } as const;
const MAX_READOUT_CHARS = 200;

/** A stamp's current values for the four fields. */
export interface CatalogueFillCurrent {
  denomination: string | null;
  colorId: string | null;
  name: string | null;
  inscriptions: string | null;
}

/** The fields of a stamp that are empty — the only ones a run may propose. */
export function emptyCatalogueFields(stamp: CatalogueFillCurrent): CatalogueFillField[] {
  const out: CatalogueFillField[] = [];
  if (!stamp.denomination?.trim()) out.push("denomination");
  if (!stamp.colorId) out.push("color");
  if (!stamp.name?.trim()) out.push("name");
  if (!stamp.inscriptions?.trim()) out.push("inscriptions");
  return out;
}

export const CATALOGUE_FILL_SYSTEM_PROMPT = `You read one postage stamp's catalogue picture for a stamp collector and propose the catalogue fields the collector has left empty. You are told the stamp's catalogue numbers, issue, area and year, which fields to propose, and the collector's colour names.

Rules:
- Propose only the fields you are asked for, and only from what the picture shows. Leave a field null when the picture does not show it clearly — never a guess.
- denomination: the face value as printed, with its currency as the catalogue writes it ("10 gr", "1 zł", "50 h", "2 Mk"). Null for a stamp with no printed value.
- color: the stamp's main colour, as exactly one of the collector's colour names; null when none fits or the picture is not in colour.
- design: a short English name for what the stamp shows ("Uhlan on horseback", "Copernicus", "Coat of arms"), a few words, no catalogue number, no year.
- inscriptions: the words printed on the stamp, as printed, separated by " / " ("POCZTA POLSKA / 10 GR"), without the denomination's figure alone.
- readout: one short line in English on what the picture shows.`;

/** The text of one request, after the picture. */
export function catalogueFillText(input: {
  catalogNumbers: readonly string[];
  issue: string | null;
  area: string | null;
  year: number | null;
  fields: readonly CatalogueFillField[];
  colors: readonly string[];
}): string {
  const lines: string[] = [];
  lines.push(`Catalogue numbers: ${input.catalogNumbers.length > 0 ? input.catalogNumbers.join(", ") : "none"}`);
  if (input.issue) lines.push(`Issue: ${input.issue}`);
  if (input.area) lines.push(`Area: ${input.area}`);
  if (input.year) lines.push(`Year: ${input.year}`);
  const asked = input.fields.map((f) => (f === "name" ? "design" : f));
  lines.push(`Propose: ${asked.join(", ")}. Give null for every other field.`);
  if (input.fields.includes("color")) {
    lines.push(input.colors.length > 0 ? `The collector's colour names: ${input.colors.join(", ")}.` : "The collector has no colour names; give null for color.");
  }
  return lines.join("\n");
}

const nullableString = { type: ["string", "null"] } as const;

/** The answer's schema (structured outputs). */
export const CATALOGUE_FILL_SCHEMA = {
  type: "object",
  properties: {
    denomination: nullableString,
    color: nullableString,
    design: nullableString,
    inscriptions: nullableString,
    readout: { type: "string" },
  },
  required: ["denomination", "color", "design", "inscriptions", "readout"],
  additionalProperties: false,
} as const;

/** What a proposal holds — only for fields that were empty and that the answer filled. */
export interface CatalogueProposalValues {
  denomination: string | null;
  colorId: string | null;
  name: string | null;
  inscriptions: string | null;
  readout: string | null;
}

function clip(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const t = value.replace(/\s+/g, " ").trim();
  if (!t) return null;
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Read one answer into a proposal. A field not asked for (because it was not empty) is dropped
 * whatever the answer says; a colour that is not exactly one of the collection's names (case aside)
 * is dropped; texts are cut to their field's length. Null when nothing is left to propose.
 */
export function readCatalogueAnswer(
  answer: unknown,
  asked: readonly CatalogueFillField[],
  colors: readonly { id: string; name: string }[]
): CatalogueProposalValues | null {
  const body = (answer && typeof answer === "object" ? answer : {}) as Record<string, unknown>;
  const wants = new Set(asked);
  const color = wants.has("color") && typeof body.color === "string"
    ? colors.find((c) => c.name.trim().toLowerCase() === (body.color as string).trim().toLowerCase())?.id ?? null
    : null;
  const values: CatalogueProposalValues = {
    denomination: wants.has("denomination") ? clip(body.denomination, MAX_TEXT_CHARS.denomination) : null,
    colorId: color,
    name: wants.has("name") ? clip(body.design, MAX_TEXT_CHARS.name) : null,
    inscriptions: wants.has("inscriptions") ? clip(body.inscriptions, MAX_TEXT_CHARS.inscriptions) : null,
    readout: clip(body.readout, MAX_READOUT_CHARS),
  };
  return values.denomination || values.colorId || values.name || values.inscriptions ? values : null;
}

/** The fields a proposal carries, in the screen's order. */
export function proposedFields(values: CatalogueProposalValues): CatalogueFillField[] {
  const out: CatalogueFillField[] = [];
  if (values.denomination) out.push("denomination");
  if (values.colorId) out.push("color");
  if (values.name) out.push("name");
  if (values.inscriptions) out.push("inscriptions");
  return out;
}

/**
 * Which of the accepted fields may be written now: those the collector ticked, the proposal carries,
 * and the stamp still has empty — a field filled by hand since the run is never overwritten.
 */
export function writableFields(
  ticked: readonly CatalogueFillField[],
  values: CatalogueProposalValues,
  now: CatalogueFillCurrent
): CatalogueFillField[] {
  const empty = new Set(emptyCatalogueFields(now));
  const carried = new Set(proposedFields(values));
  return CATALOGUE_FILL_FIELDS.filter((f) => ticked.includes(f) && carried.has(f) && empty.has(f));
}

/** Batch requests are billed at half the list price. */
export function batchCostMicroUsd(modelId: string, usage: AiTokenUsage): number {
  return Math.ceil(requestCostMicroUsd(modelId, usage) / 2);
}

/**
 * What a run of `stamps` requests may cost at most, in micro-dollars — checked against what is left
 * of the month's limit **before** anything is sent. Generous on purpose (a 600 px picture is about
 * 500 tokens; the instructions and the stamp's lines a few hundred more; the answer under 150), so a
 * run the limit lets through cannot cross it.
 */
export function catalogueRunEstimateMicroUsd(modelId: string, stamps: number): number {
  const perRequest = batchCostMicroUsd(aiModel(modelId).id, {
    inputTokens: 1_500,
    outputTokens: 250,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
  return perRequest * stamps;
}
