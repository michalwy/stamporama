// Pictures sent with a feedback report (#2727) — what may be attached, read the same way by the
// dialog (before it sends) and by `POST /api/feedback` (which decides). Pure: no Prisma, no I/O, so
// `pnpm test:unit` holds it and the dialog imports it.
//
// **The owner's limits (2026-11-28, 2026-12-25): images only — PNG, JPEG, WebP — at most five per report,
// each at most 10 MB and 20 MB together**, for a signed-in collector and for an anonymous visitor of a shared page alike. What a
// file is comes from its bytes (`sniffAttachment`, the conversation log's reader), never from its
// name or declared type; a PDF, which that reader also knows, is refused here.

import { sniffAttachment } from "./conversation-attachment-rules";
import type { FeedbackStatus } from "./feedback-rules";

export const FEEDBACK_ATTACHMENT_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type FeedbackAttachmentType = (typeof FEEDBACK_ATTACHMENT_TYPES)[number];

/** The file picker's `accept`; the server reads the bytes again. */
export const FEEDBACK_ATTACHMENT_ACCEPT = FEEDBACK_ATTACHMENT_TYPES.join(",");

/** How many pictures one report carries. */
export const MAX_FEEDBACK_ATTACHMENTS = 5;

/** How large one picture may be: 10 MB. */
export const MAX_FEEDBACK_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** How large the pictures of one report may be together: 20 MB (#3642). */
export const MAX_FEEDBACK_TOGETHER_BYTES = 20 * 1024 * 1024;

/**
 * The most a whole request may carry: the pictures at their limit together plus room for the report's
 * own fields and the multipart framing. A body declared larger is refused before it is read.
 */
export const MAX_FEEDBACK_REQUEST_BYTES = MAX_FEEDBACK_TOGETHER_BYTES + 1024 * 1024;

/**
 * The most a report sent through MCP may carry in pictures, together (#3638): 6,000,000 bytes, counted
 * before base64, which makes 8,000,000 of them and so still fits into a call of 8 MiB. One picture alone
 * may be as large as that. The dialog sends the bytes as they are, up to {@link MAX_FEEDBACK_TOGETHER_BYTES}.
 */
export const MAX_MCP_FEEDBACK_BYTES = 6_000_000;

/**
 * How long a closed report keeps its pictures (#3365; the owner, 2026-12-17): **90 days after it was
 * closed**. A picture is often a screenshot of somebody's collection or of a page shared with a
 * buyer; once the report is resolved or dismissed it has done its job. The report itself stays. A
 * constant, not a setting: the owner fixed the number and asked for no control.
 */
export const CLOSED_FEEDBACK_PICTURE_DAYS = 90;

/** The statuses that close a report, and so start its pictures' clock. */
export const CLOSED_FEEDBACK_STATUSES = ["resolved", "dismissed"] as const satisfies readonly FeedbackStatus[];

/**
 * The moment before which a closed report loses its pictures. There is no closing date of its own, so
 * the clock reads the report's `updatedAt`: closing is the last change a report normally gets, and any
 * later change (a note, a link) only restarts the clock, which errs on keeping.
 */
export function closedFeedbackPictureCutoff(now: Date): Date {
  return new Date(now.getTime() - CLOSED_FEEDBACK_PICTURE_DAYS * 24 * 60 * 60 * 1000);
}

export function isFeedbackAttachmentType(value: string): value is FeedbackAttachmentType {
  return (FEEDBACK_ATTACHMENT_TYPES as readonly string[]).includes(value);
}

/** What a picture is, from its first bytes, or null for anything a report does not keep. */
export function sniffFeedbackAttachment(bytes: Uint8Array): FeedbackAttachmentType | null {
  const type = sniffAttachment(bytes);
  return type && isFeedbackAttachmentType(type) ? type : null;
}

/** Why a set of files cannot go with a report, before any byte is read. */
export type FeedbackFilesProblem = "too_many" | "too_large" | "together_too_large" | "empty";

/** Why pictures were refused, with the half that only the bytes tell. The route's answer names it. */
export type FeedbackPictureProblem = FeedbackFilesProblem | "type";

/**
 * Check what the browser chose by count and size — the cheap half, which the dialog runs as files
 * are added and the route runs again. What the bytes are is the server's half.
 */
export function checkFeedbackFiles(
  files: readonly { readonly size: number }[]
): { ok: true } | { ok: false; problem: FeedbackFilesProblem; index: number } {
  if (files.length > MAX_FEEDBACK_ATTACHMENTS) return { ok: false, problem: "too_many", index: MAX_FEEDBACK_ATTACHMENTS };
  for (const [index, file] of files.entries()) {
    if (file.size === 0) return { ok: false, problem: "empty", index };
    if (file.size > MAX_FEEDBACK_ATTACHMENT_BYTES) return { ok: false, problem: "too_large", index };
  }
  let together = 0;
  for (const [index, file] of files.entries()) {
    together += file.size;
    if (together > MAX_FEEDBACK_TOGETHER_BYTES) return { ok: false, problem: "together_too_large", index };
  }
  return { ok: true };
}

/**
 * Whether the dialog lets a file through by its declared type — a hint only; the bytes decide on the
 * server. A file with no declared type (a name without an extension) is let through for them to.
 */
export function looksLikeFeedbackPicture(type: string): boolean {
  return type === "" || isFeedbackAttachmentType(type.toLowerCase());
}

/** The sentences the route refuses with, in English like every other refusal it gives. */
export const FEEDBACK_FILES_MESSAGES: Record<FeedbackPictureProblem, string> = {
  too_many: `Attach at most ${MAX_FEEDBACK_ATTACHMENTS} pictures to one report.`,
  too_large: "A picture may be at most 10 MB.",
  together_too_large: "The pictures of one report may be at most 20 MB together.",
  empty: "One of the files is empty.",
  type: "Only pictures can be attached: PNG, JPEG or WebP.",
};
