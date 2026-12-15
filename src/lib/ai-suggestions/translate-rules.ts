/**
 * The rules of suggesting translations of the collection's own texts (#3268; ADR-0089 §9): what the
 * model is told, the schema its answer must match, and how the answer is checked. Pure, so the unit
 * suite holds them. The call itself is `translate-texts.ts`.
 *
 * What is sent: each text, the kind of text it is, and the language wanted — never anything about
 * buyers, prices, sales or copies.
 */

import { languageLabel } from "../languages";

/** At most this many texts in one request — a long list of gaps is a few requests. */
export const MAX_TRANSLATE_ITEMS = 40;
/** A text longer than this is not a name, and is not sent. */
export const MAX_TRANSLATE_TEXT_CHARS = 300;

/**
 * What a text is, told to the model so a colour is translated as a colour and a stamp's name as a
 * title. Keyed like the gap editor's labels: `entityType:entityField`.
 */
export const TRANSLATE_KIND_TEXT: Readonly<Record<string, string>> = {
  "stamp:name": "the name of a postage stamp (its subject or design)",
  "issue:name": "the name of a stamp issue (a set of stamps)",
  "checklist:name": "the name of a collector's checklist of stamps",
  "condition:name": "a stamp condition grade (as used by philatelists, e.g. mint never hinged, used)",
  "condition:abbreviation": "the abbreviation of a stamp condition grade (keep it short; philatelic convention)",
  "certificateStatus:name": "the certificate status of a stamp (an expertising certificate)",
  "certificateStatus:abbreviation": "the abbreviation of a stamp's certificate status (keep it short)",
  "area:titleName": "a country or area name as printed in a stamp listing title",
  "subtype:name": "a kind of stamp (postage, airmail, postage due, official…)",
  "format:name": "a physical format of stamps (single, pair, block of four, sheetlet…)",
  "format:abbreviation": "the abbreviation of a physical format of stamps (keep it short)",
  "color:name": "a stamp's colour, as philatelic catalogues name colours",
  "watermark:name": "a stamp paper's watermark",
  "paper:name": "a kind of stamp paper",
  "printing:name": "a stamp printing method",
  "issueFormat:name": "a stamp issue's format (souvenir sheet, booklet, coil…)",
  "issueFormat:abbreviation": "the abbreviation of a stamp issue's format (keep it short)",
  "fault:name": "a fault of a stamp copy (thin, crease, short perforation…)",
};

export function translateKindText(kind: string): string {
  return TRANSLATE_KIND_TEXT[kind] ?? "a text from a stamp collector's catalogue";
}

/** One text to translate, and the languages wanted for it. `id` is the caller's own key. */
export interface TranslateItem {
  id: string;
  kind: string;
  text: string;
  languages: string[];
}

/** One suggested translation. */
export interface SuggestedTranslation {
  id: string;
  language: string;
  text: string;
}

export const TRANSLATE_SYSTEM_PROMPT = `You translate short texts from a stamp collector's catalogue into other languages, for listing titles and album pages.

Rules:
- Translate each text into each language asked for it. Use the established philatelic terms of that language: the words a stamp dealer or catalogue in that language would print.
- Keep it as short as the original. A name stays a name: no explanations, no quotation marks, no full stops added.
- Keep proper names, catalogue numbers, years, face values and abbreviations that have no translation as they are.
- An abbreviation is translated by the abbreviation collectors in that language use; if there is none, keep the original.
- If a text needs no translation in a language (it is the same word there), give it unchanged.
- Answer every item and language asked, with the item's id and the language's code exactly as given.`;

/** The user message: one line per text. */
export function translateRequestText(items: readonly TranslateItem[], sourceLanguage: string): string {
  const lines = items.map(
    (item) =>
      `- id ${item.id} · ${translateKindText(item.kind)} · into ${item.languages.map((l) => languageLabel(l)).join(", ")}: ${JSON.stringify(item.text)}`
  );
  return `The texts are written in ${languageLabel(sourceLanguage)}.\n\n${lines.join("\n")}`;
}

export const TRANSLATE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    translations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          language: { type: "string" },
          text: { type: "string" },
        },
        required: ["id", "language", "text"],
        additionalProperties: false,
      },
    },
  },
  required: ["translations"],
  additionalProperties: false,
};

/**
 * Keep only what was asked: an id and language that were in the request, once each, with a
 * non-empty text on one line, clipped to the longest a text may be.
 */
export function checkTranslations(answer: unknown, items: readonly TranslateItem[]): SuggestedTranslation[] {
  const asked = new Map(items.map((item) => [item.id, new Set(item.languages)]));
  const list = (answer && typeof answer === "object" ? (answer as { translations?: unknown }).translations : null) ?? [];
  const out: SuggestedTranslation[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(list)) return out;
  for (const entry of list) {
    const e = (entry && typeof entry === "object" ? entry : {}) as { id?: unknown; language?: unknown; text?: unknown };
    if (typeof e.id !== "string" || typeof e.language !== "string" || typeof e.text !== "string") continue;
    const language = e.language.trim().toLowerCase();
    if (!asked.get(e.id)?.has(language)) continue;
    const text = e.text.replace(/\s+/g, " ").trim().slice(0, MAX_TRANSLATE_TEXT_CHARS);
    const key = `${e.id}\u0000${language}`;
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push({ id: e.id, language, text });
  }
  return out;
}

/**
 * The items worth sending: a text with words, not too long, and at least one language other than the
 * one it is written in; at most {@link MAX_TRANSLATE_ITEMS}. Languages are normalised and kept only
 * when they are among `allowed` (the collection's languages).
 */
export function cleanTranslateItems(
  items: readonly TranslateItem[],
  allowed: readonly string[],
  sourceLanguage: string
): TranslateItem[] {
  const ok = new Set(allowed);
  const out: TranslateItem[] = [];
  for (const item of items) {
    const text = item.text.replace(/\s+/g, " ").trim();
    if (!text || text.length > MAX_TRANSLATE_TEXT_CHARS) continue;
    const languages = [...new Set(item.languages.map((l) => l.trim().toLowerCase()))].filter(
      (l) => ok.has(l) && l !== sourceLanguage
    );
    if (languages.length === 0) continue;
    out.push({ id: String(item.id), kind: String(item.kind), text, languages });
    if (out.length >= MAX_TRANSLATE_ITEMS) break;
  }
  return out;
}
