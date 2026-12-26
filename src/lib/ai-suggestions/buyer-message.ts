import "server-only";
import { collectionDb } from "../db-handles";
import { normalizeLanguage } from "../languages";
import { callStructured } from "./structured-call";
import {
  DRAFT_REPLY_SCHEMA,
  DRAFT_REPLY_SYSTEM,
  MAX_DRAFT_HISTORY,
  TRANSLATE_MESSAGE_SCHEMA,
  TRANSLATE_MESSAGE_SYSTEM,
  draftReplyText,
  messageText,
  readDraft,
  readTranslation,
  translateMessageText,
  type DraftReply,
  type MessageTranslation,
} from "./buyer-message-rules";
import { NotFoundError } from "../platform/not-found";

// Translating a buyer's message and drafting a reply (#3269; ADR-0089 §10; the owner, 2026-12-15:
// buyer message text may go to Anthropic, without names or addresses). Only the words of the log's
// messages are sent — `messageText` of each entry — and, for a draft, the collector's instruction and
// the language the buyer reads. **Nothing is stored and nothing is sent to the buyer**: the answer
// comes back to the panel, and the collector copies a draft and sends it himself (#712).

export type BuyerMessageResult<T> = { ok: true; value: T } | { ok: false; message: string };

const ENTRY_WORDS = { id: true, collectionId: true, contactId: true, saleId: true, occurredAt: true, direction: true, summary: true, quote: true } as const;

async function buyerEntry(ownerId: string, collectionId: string, entryId: string) {
  const entry = await collectionDb(collectionId).conversationEntry.findFirst({
    where: { id: entryId, collectionId, collection: { ownerId } },
    select: { ...ENTRY_WORDS, collection: { select: { defaultLanguage: true } } },
  });
  if (!entry) throw new NotFoundError("Entry not found or access denied.");
  if (entry.direction !== "from_buyer") throw new Error("Only a message from the buyer can be translated or answered.");
  return entry;
}

export async function translateBuyerMessage(
  ownerId: string,
  collectionId: string,
  entryId: string
): Promise<BuyerMessageResult<MessageTranslation>> {
  const entry = await buyerEntry(ownerId, collectionId, entryId);
  const collectorLanguage = normalizeLanguage(entry.collection.defaultLanguage) ?? "en";
  const result = await callStructured<unknown>({
    collectionId: entry.collectionId,
    purpose: "message",
    system: TRANSLATE_MESSAGE_SYSTEM,
    content: [{ type: "text", text: translateMessageText(messageText(entry), collectorLanguage) }],
    schema: TRANSLATE_MESSAGE_SCHEMA,
  });
  if (!result.ok) return result;
  const value = readTranslation(result.value);
  return value ? { ok: true, value } : { ok: false, message: "No translation came back." };
}

export async function draftBuyerReply(
  ownerId: string,
  collectionId: string,
  entryId: string,
  instruction: string
): Promise<BuyerMessageResult<DraftReply>> {
  const entry = await buyerEntry(ownerId, collectionId, entryId);
  const [contact, earlier] = await Promise.all([
    // The language the buyer reads (#2603) — a code, nothing else of the contact.
    collectionDb(collectionId).contact.findUnique({ where: { id: entry.contactId, collectionId }, select: { language: true } }),
    // The conversation's earlier messages with this buyer (the entry's sale's, when it has one).
    collectionDb(collectionId).conversationEntry.findMany({
      where: {
        contactId: entry.contactId,
        id: { not: entry.id },
        occurredAt: { lte: entry.occurredAt },
        direction: { in: ["from_buyer", "to_buyer"] },
        ...(entry.saleId ? { saleId: entry.saleId } : {}),
      },
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      take: MAX_DRAFT_HISTORY,
      select: { direction: true, summary: true, quote: true },
    }),
  ]);
  const collectorLanguage = normalizeLanguage(entry.collection.defaultLanguage) ?? "en";
  const result = await callStructured<unknown>({
    collectionId: entry.collectionId,
    purpose: "message",
    system: DRAFT_REPLY_SYSTEM,
    content: [
      {
        type: "text",
        text: draftReplyText({
          history: earlier.reverse(),
          message: messageText(entry),
          instruction,
          replyLanguage: normalizeLanguage(contact?.language),
          collectorLanguage,
        }),
      },
    ],
    schema: DRAFT_REPLY_SCHEMA,
    effort: "medium",
  });
  if (!result.ok) return result;
  const value = readDraft(result.value);
  return value ? { ok: true, value } : { ok: false, message: "No draft came back." };
}
