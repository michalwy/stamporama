// Attachments on conversation log entries (#2150, ADR-0073 §7) — what a file may be, read the same
// way by the card's upload route and the agent API. Pure: no Prisma, no I/O.
//
// **What a file is comes from its bytes, never from its name or a declared type.** A payment
// confirmation saved as `potwierdzenie` with no extension is still a PDF, and a file called `.pdf`
// that is not one is refused rather than stored and found wanting when it is opened.

import { pictureMimeOf } from "./photos/picture-mime";

/** The kinds of file an entry keeps: a picture, or a PDF document. */
export type ConversationAttachmentKind = "image" | "pdf";

export const CONVERSATION_ATTACHMENT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export type ConversationAttachmentType = (typeof CONVERSATION_ATTACHMENT_TYPES)[number];

/** The file picker's `accept`; the server reads the bytes again. */
export const CONVERSATION_ATTACHMENT_ACCEPT = CONVERSATION_ATTACHMENT_TYPES.join(",");

/** How many files one entry keeps. An entry is one moment of a conversation, and a handful of
 *  screenshots and scans is what one carries; the bound keeps a mistaken loop from filling a card. */
export const MAX_ATTACHMENTS_PER_ENTRY = 20;

/** The longest file name kept; a longer one is shortened, keeping its extension. */
export const MAX_ATTACHMENT_NAME_LENGTH = 200;

const EXTENSION: Record<ConversationAttachmentType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

export function attachmentExtension(type: ConversationAttachmentType): string {
  return EXTENSION[type];
}

export function attachmentKind(type: string): ConversationAttachmentKind {
  return type === "application/pdf" ? "pdf" : "image";
}

/** What a file is, read from its first bytes, or null for anything an entry does not keep. */
export function sniffAttachment(bytes: Uint8Array): ConversationAttachmentType | null {
  const isPdf = [0x25, 0x50, 0x44, 0x46, 0x2d].every((byte, i) => bytes[i] === byte); // %PDF-
  return isPdf ? "application/pdf" : pictureMimeOf(bytes);
}

/** The sentence refusing a file that is none of the kinds kept. */
export const UNSUPPORTED_ATTACHMENT_MESSAGE =
  "An attachment must be a picture (JPEG, PNG or WebP) or a PDF; this file is neither.";

/**
 * A file name fit to keep and to hand back in a download: the last path segment, no control
 * characters, no quotes, bounded — and an extension matching what the bytes are when the name has
 * none of its own. An empty name becomes `attachment.<ext>`.
 */
export function cleanAttachmentName(name: string, type: ConversationAttachmentType): string {
  const extension = EXTENSION[type];
  const segment = name.split(/[\\/]/).pop() ?? "";
  let cleaned = segment.replace(/[\u0000-\u001f\u007f"]/g, "").replace(/\s+/g, " ").trim();
  if (cleaned.replace(/[. ]/g, "") === "") cleaned = "attachment";
  if (!/\.[A-Za-z0-9]{1,5}$/.test(cleaned)) cleaned = `${cleaned}.${extension}`;
  if (cleaned.length > MAX_ATTACHMENT_NAME_LENGTH) {
    const dot = cleaned.lastIndexOf(".");
    const tail = cleaned.slice(dot);
    cleaned = `${cleaned.slice(0, MAX_ATTACHMENT_NAME_LENGTH - tail.length)}${tail}`;
  }
  return cleaned;
}

/**
 * When a file sent with others was chosen, as its page says (#3725): several go up at once and are listed by
 * when they were added, so each one's time is its place. Null for no time, one still to come or one more than
 * a day old, which leaves the moment it arrived.
 */
export function attachmentChosenAt(said: unknown, now: number): Date | null {
  const at = typeof said === "string" && /^\d{1,15}$/.test(said) ? Number(said) : NaN;
  return at <= now && at > now - 24 * 60 * 60 * 1000 ? new Date(at) : null;
}

/** A size as the card and a refusal say it. */
export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The sentence refusing a file past the upload limit. */
export function attachmentTooLargeMessage(name: string, bytes: number, limit: number): string {
  return `"${name}" is ${formatAttachmentSize(bytes)}; an attachment is at most ${formatAttachmentSize(limit)}.`;
}

/** The sentence refusing files past what one entry keeps. */
export function tooManyAttachmentsMessage(held: number, adding: number): string {
  return `The entry holds ${held} ${held === 1 ? "file" : "files"} and ${adding} more would pass the ${MAX_ATTACHMENTS_PER_ENTRY} an entry keeps. Remove some first, or attach them to another entry.`;
}
