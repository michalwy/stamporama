/**
 * The rules of translating a buyer's message and drafting a reply (#3269; ADR-0089 §10): what the
 * model is told, the schemas its answers must match, and **exactly what of an entry is sent** — the
 * words of the messages and nothing else. Pure, so the unit suite holds the promise: no contact,
 * sale or buyer field ever reaches a request built here.
 */

import { languageLabel, normalizeLanguage } from "../languages";

/** At most this many earlier messages go with a draft, the latest ones. */
export const MAX_DRAFT_HISTORY = 10;
/** A message longer than this is clipped before it is sent; an instruction too. */
export const MAX_MESSAGE_CHARS = 4_000;
export const MAX_INSTRUCTION_CHARS = 500;

/** The words of one log entry, as the requests see them. Only these two of an entry's fields. */
export interface MessageWords {
  direction: string;
  summary: string;
  quote: string | null;
}

/** What an entry says: the buyer's own words when they were kept, else the entry's summary. */
export function messageText(entry: MessageWords): string {
  const words = (entry.quote ?? "").trim() || entry.summary.trim();
  return words.length <= MAX_MESSAGE_CHARS ? words : `${words.slice(0, MAX_MESSAGE_CHARS - 1)}…`;
}

export const TRANSLATE_MESSAGE_SYSTEM = `You translate a message a stamp buyer wrote to a stamp seller, so the seller understands it.

- Translate faithfully and completely; keep the tone. Keep amounts, dates, catalogue numbers and stamp names as written.
- Name the language the message is written in by its ISO 639-1 code.
- If it is already in the seller's language, give it unchanged.`;

export const DRAFT_REPLY_SYSTEM = `You draft a reply from a stamp seller to a stamp buyer, for the seller to copy and send himself.

- Write in the language asked for; if none is given, in the language the buyer wrote in.
- Short, polite and plain, as one collector writes to another. No subject line, no placeholders such as [name], no signature beyond a simple greeting and closing.
- Follow the seller's instruction when he gives one; it may be in another language. Promise nothing he did not say: no prices, dates, discounts or shipping terms of your own.
- Also give the reply translated into the seller's language, so he knows what it says.`;

/** The translation request's text. */
export function translateMessageText(message: string, collectorLanguage: string): string {
  return `The seller reads ${languageLabel(collectorLanguage)}. The buyer's message:\n\n«${message}»`;
}

/** The draft request's text: the conversation's earlier messages, the one answered, the instruction. */
export function draftReplyText(input: {
  history: readonly MessageWords[];
  message: string;
  instruction: string;
  replyLanguage: string | null;
  collectorLanguage: string;
}): string {
  const lines: string[] = [];
  const history = input.history.filter((m) => m.direction === "from_buyer" || m.direction === "to_buyer");
  if (history.length > 0) {
    lines.push("Earlier in this conversation:");
    for (const m of history.slice(-MAX_DRAFT_HISTORY)) {
      lines.push(`${m.direction === "from_buyer" ? "Buyer" : "Seller"}: «${messageText(m)}»`);
    }
    lines.push("");
  }
  lines.push(`The buyer's message to answer:\n«${input.message}»`, "");
  lines.push(
    input.replyLanguage
      ? `Write the reply in ${languageLabel(input.replyLanguage)}.`
      : "Write the reply in the language the buyer wrote in."
  );
  lines.push(`The seller reads ${languageLabel(input.collectorLanguage)}.`);
  const instruction = cleanInstruction(input.instruction);
  lines.push(instruction ? `The seller's instruction: «${instruction}»` : "The seller gave no instruction: answer the message helpfully.");
  return lines.join("\n");
}

/** The collector's instruction on one line, clipped, its quotation marks taken out so it cannot close
 *  the quotation it is put in. */
export function cleanInstruction(text: string | null | undefined): string {
  return (text ?? "").replace(/[«»]/g, "").replace(/\s+/g, " ").trim().slice(0, MAX_INSTRUCTION_CHARS);
}

export const TRANSLATE_MESSAGE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    language: { type: "string", description: "ISO 639-1 code of the message's language" },
    translation: { type: "string" },
  },
  required: ["language", "translation"],
  additionalProperties: false,
};

export const DRAFT_REPLY_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    language: { type: "string", description: "ISO 639-1 code of the reply's language" },
    reply: { type: "string" },
    meaning: { type: "string", description: "The reply translated into the seller's language" },
  },
  required: ["language", "reply", "meaning"],
  additionalProperties: false,
};

export interface MessageTranslation {
  language: string | null;
  translation: string;
}

export interface DraftReply {
  language: string | null;
  reply: string;
  meaning: string;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function code(value: unknown): string | null {
  const c = normalizeLanguage(str(value));
  return c && /^[a-z]{2,3}$/.test(c) ? c : null;
}

export function readTranslation(answer: unknown): MessageTranslation | null {
  const a = (answer && typeof answer === "object" ? answer : {}) as Record<string, unknown>;
  const translation = str(a.translation);
  return translation ? { language: code(a.language), translation } : null;
}

export function readDraft(answer: unknown): DraftReply | null {
  const a = (answer && typeof answer === "object" ? answer : {}) as Record<string, unknown>;
  const reply = str(a.reply);
  return reply ? { language: code(a.language), reply, meaning: str(a.meaning) } : null;
}
