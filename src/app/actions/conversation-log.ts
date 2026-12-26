"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  ConversationEntryError,
  createConversationEntries,
  deleteConversationEntry,
  updateConversationEntry,
  type ConversationEntryInput,
} from "@/lib/conversation-log";
import { isConversationChannel, isConversationDirection } from "@/lib/conversation-log-rules";
import { draftBuyerReply, translateBuyerMessage, type BuyerMessageResult } from "@/lib/ai-suggestions/buyer-message";
import type { DraftReply, MessageTranslation } from "@/lib/ai-suggestions/buyer-message-rules";
import { ConversationAttachmentError, removeConversationAttachment } from "@/lib/conversation-attachments";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

// Server actions for the *Conversation* card (#2149): the collector adds, corrects and deletes
// entries by hand, and removes a file attached to one (#2150 — attaching is the upload route's).
// Thin wrappers over `conversation-log.ts` and `conversation-attachments.ts`, which hold every rule.

export type ConversationActionState = { status: "success" } | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

function str(formData: FormData, key: string): string {
  return ((formData.get(key) as string | null) ?? "").trim();
}

/** The dialog's fields as an entry, or the sentence saying what is wrong. `occurredAt` arrives as an
 *  ISO instant: the dialog turns the clock time typed into one in the browser's own zone. */
function parseEntry(formData: FormData): ConversationEntryInput | string {
  const occurredAt = new Date(str(formData, "occurredAt"));
  if (Number.isNaN(occurredAt.getTime())) return "Enter when it was said.";
  const channel = str(formData, "channel");
  if (!isConversationChannel(channel)) return "Choose the channel it came through.";
  const direction = str(formData, "direction");
  if (!isConversationDirection(direction)) return "Choose who said it.";
  return {
    occurredAt,
    channel,
    direction,
    summary: str(formData, "summary"),
    quote: str(formData, "quote") || null,
    url: str(formData, "url") || null,
    saleId: str(formData, "saleId") || null,
  };
}

function failure(e: unknown, fallback: string): ConversationActionState {
  const known = e instanceof ConversationEntryError || e instanceof ConversationAttachmentError;
  return { status: "error", message: known ? e.message : fallback };
}

export async function createConversationEntryAction(
  collectionId: string,
  contactId: string,
  formData: FormData
): Promise<ConversationActionState> {
  const session = await getSession();
  const input = parseEntry(formData);
  if (typeof input === "string") return { status: "error", message: input };
  try {
    await createConversationEntries(session.user.id, collectionId, contactId, [input], "collector");
    countUse(collectionId, used("conversation_recorded", { how_many: 1 }));
    return { status: "success" };
  } catch (e) {
    return failure(e, "Failed to add the entry. Please try again.");
  }
}

export async function updateConversationEntryAction(
  collectionId: string,
  entryId: string,
  formData: FormData
): Promise<ConversationActionState> {
  const session = await getSession();
  const input = parseEntry(formData);
  if (typeof input === "string") return { status: "error", message: input };
  try {
    await updateConversationEntry(session.user.id, collectionId, entryId, input);
    return { status: "success" };
  } catch (e) {
    return failure(e, "Failed to save the entry. Please try again.");
  }
}

export async function deleteConversationEntryAction(
  collectionId: string,
  entryId: string
): Promise<ConversationActionState> {
  const session = await getSession();
  try {
    await deleteConversationEntry(session.user.id, collectionId, entryId);
    return { status: "success" };
  } catch (e) {
    return failure(e, "Failed to delete the entry. Please try again.");
  }
}

export async function removeConversationAttachmentAction(
  collectionId: string,
  attachmentId: string
): Promise<ConversationActionState> {
  const session = await getSession();
  try {
    await removeConversationAttachment(session.user.id, collectionId, attachmentId);
    return { status: "success" };
  } catch (e) {
    return failure(e, "Failed to remove the file. Please try again.");
  }
}

/** Translate a buyer's message into the collector's language (#3269). Nothing is stored. */
export async function translateBuyerMessageAction(
  collectionId: string,
  entryId: string
): Promise<BuyerMessageResult<MessageTranslation>> {
  const session = await getSession();
  try {
    const result = await translateBuyerMessage(session.user.id, collectionId, entryId);
    if (result.ok) countUse(collectionId, used("ai_help_used", { kind: "message_translated" }));
    return result;
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Failed to translate the message." };
  }
}

/** Draft a reply in the buyer's language for the collector to copy (#3269). Nothing is stored or sent. */
export async function draftBuyerReplyAction(
  collectionId: string,
  entryId: string,
  instruction: string
): Promise<BuyerMessageResult<DraftReply>> {
  const session = await getSession();
  try {
    const result = await draftBuyerReply(session.user.id, collectionId, entryId, instruction);
    if (result.ok) countUse(collectionId, used("ai_help_used", { kind: "reply_drafted" }));
    return result;
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Failed to draft a reply." };
  }
}
