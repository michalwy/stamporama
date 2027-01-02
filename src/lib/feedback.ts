import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { withDecodeRoomFor } from "./photos/decode-room";
import { instanceTaskDb, personDb } from "./db-handles";
import { AdminError, assertAdmin } from "./admin-access";
import { fireFeedbackNotification } from "./feedback-notify";
import type { RateLimitResult } from "./rate-limit";
import { rateLimit } from "./rate-limit-store";
import { getActiveStorage, getStorage } from "./storage";
import { dropFiles } from "./storage/drop";
import { attachmentExtension } from "./conversation-attachment-rules";
import {
  ConversationAttachmentError,
  ATTACHMENT_MAX_INPUT_PIXELS,
  prepareConversationAttachment,
  type ConversationAttachmentInput,
} from "./conversation-attachments";
import {
  CLOSED_FEEDBACK_STATUSES,
  FEEDBACK_FILES_MESSAGES,
  checkFeedbackFiles,
  closedFeedbackPictureCutoff,
  sniffFeedbackAttachment,
} from "./feedback-attachment-rules";
import {
  FEEDBACK_NOTE_MAX,
  FEEDBACK_WINDOW_MS,
  SIGNED_IN_LIMIT,
  isFeedbackStatus,
  parseIssueUrl,
  type FeedbackSource,
  type FeedbackStatus,
  type FeedbackSubmission,
} from "./feedback-rules";
import { feedbackNumber } from "./feedback-number";
import {
  parseFeedbackComment,
  parseFeedbackFix,
  standingAfter,
  type FeedbackCommentAuthor,
  type FeedbackMove,
  type FeedbackStanding,
} from "./feedback-lifecycle";
import type { AccountMarks } from "./shell/closing-rules";
import { getAppCommitDate, getAppVersion } from "./version";
import { logError } from "./platform/server-log";

// In-app feedback, stored and read (#2720). Sending is open to a signed-in collector and to an
// anonymous visitor of a shared page; **reading and updating are an administrator's**, checked here
// whichever surface asks — the admin panel's actions or the admin MCP tools. A collector reads the
// reports they sent themselves, and only those (#3638); what they write about one is
// `feedback-conversation.ts` (#3639).

/** What reads the reports and keeps what became of them. */
const administration = instanceTaskDb("administration");

export interface FeedbackSender {
  /** The signed-in account, or null for an anonymous visitor. */
  userId: string | null;
  /** Set by the MCP tool alone: the report is marked as sent through it (#3638). */
  through?: "mcp";
}

/** Count one report, or one comment on one, against a signed-in sender's hour, whichever way it is sent. */
export function countSignedInFeedback(userId: string): Promise<RateLimitResult> {
  return rateLimit(`feedback:user:${userId}`, SIGNED_IN_LIMIT, FEEDBACK_WINDOW_MS);
}

/**
 * Send a report: store it, and tell the coordinator there is something to triage (#2721). What the
 * dialog's route and `send_feedback` both do. The notification is not awaited and unable to throw: the
 * report is stored, and that is what the caller answers for.
 */
export async function sendFeedbackReport(
  sender: FeedbackSender,
  submission: FeedbackSubmission,
  files: readonly ConversationAttachmentInput[] = []
): Promise<{ id: string }> {
  const report = await createFeedbackReport(sender, submission, files);
  fireFeedbackNotification();
  return report;
}

/**
 * Store one report. The collection is resolved from the slug **for the sender's own account** — a
 * slug is unique per owner, and a report must not be attachable to somebody else's collection by
 * typing its name. What the browser said about the page is kept as it arrived, already trimmed and
 * redacted by `parseFeedbackSubmission`; the app's version is the server's own.
 */
export async function createFeedbackReport(
  sender: FeedbackSender,
  submission: FeedbackSubmission,
  files: readonly ConversationAttachmentInput[] = []
): Promise<{ id: string }> {
  const prepared = await prepareFeedbackFiles(files);
  const collection =
    sender.userId && submission.collectionSlug
      ? await personDb(sender.userId).collection.findUnique({
          where: { ownerId_slug: { ownerId: sender.userId, slug: submission.collectionSlug } },
          select: { id: true },
        })
      : null;
  const source: FeedbackSource = sender.through ?? (submission.sharedPage ? "shared" : "app");

  // Written before the rows, as a sale's files are, so a row never names a file that is not there;
  // a failure removes what was written.
  const storage = getActiveStorage();
  const written: string[] = [];
  const attachments: {
    fileName: string;
    contentType: string;
    sizeBytes: number;
    storageBackend: string;
    storageKey: string;
    thumbKey: string | null;
    widthPx: number | null;
    heightPx: number | null;
  }[] = [];
  try {
    for (const file of prepared) {
      const prefix = `feedback/${randomUUID()}`;
      const storageKey = `${prefix}/original.${attachmentExtension(file.contentType)}`;
      await storage.put(storageKey, file.bytes, file.contentType, "delivery");
      written.push(storageKey);
      let thumbKey: string | null = null;
      if (file.thumb) {
        thumbKey = `${prefix}/thumb.webp`;
        await storage.put(thumbKey, file.thumb, "image/webp", "delivery");
        written.push(thumbKey);
      }
      attachments.push({
        fileName: file.fileName,
        contentType: file.contentType,
        sizeBytes: file.bytes.length,
        storageBackend: storage.backend,
        storageKey,
        thumbKey,
        widthPx: file.widthPx,
        heightPx: file.heightPx,
      });
    }
    return await storeReport(sender, submission, source, collection?.id ?? null, attachments);
  } catch (err) {
    await dropFiles(storage.backend, written);
    throw err;
  }
}

/** Thrown for a picture the sender has to change something about; the message says what. */
export class FeedbackAttachmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeedbackAttachmentError";
  }
}

/**
 * Check every picture before anything is written: the count and sizes (the owner's limits), what
 * the bytes are — a picture, never a PDF — and that each can be read, making its thumbnail.
 */
async function prepareFeedbackFiles(files: readonly ConversationAttachmentInput[]) {
  const counted = checkFeedbackFiles(files.map((file) => ({ size: file.bytes.length })));
  if (!counted.ok) throw new FeedbackAttachmentError(FEEDBACK_FILES_MESSAGES[counted.problem]);
  const prepared = [];
  for (const file of files) {
    if (!sniffFeedbackAttachment(file.bytes)) throw new FeedbackAttachmentError(FEEDBACK_FILES_MESSAGES.type);
    try {
      prepared.push(await prepareConversationAttachment(file));
    } catch (err) {
      if (err instanceof ConversationAttachmentError) throw new FeedbackAttachmentError(err.message);
      throw err;
    }
  }
  return prepared;
}

async function storeReport(
  sender: FeedbackSender,
  submission: FeedbackSubmission,
  source: FeedbackSource,
  collectionId: string | null,
  attachments: Omit<Prisma.FeedbackAttachmentCreateManyInput, "feedbackReportId">[]
): Promise<{ id: string }> {
  // The id is made here because nothing is read back: who sends a report may not read one.
  const id = randomUUID();
  await instanceTaskDb("feedback").$transaction(async (tx) => {
    await tx.feedbackReport.createMany({
      data: {
        id,
        source,
        kind: submission.kind,
        message: submission.message,
        // A signed-in collector is reachable through their account; the field is the visitor's.
        contact: sender.userId ? null : submission.contact,
        userId: sender.userId,
        collectionId,
        route: submission.route,
        sharedPage: submission.sharedPage,
        appVersion: getAppVersion(),
        userAgent: submission.userAgent,
        viewport: submission.viewport,
        language: submission.language,
        timeZone: submission.timeZone,
        theme: submission.theme,
        recentErrors: submission.recentErrors,
      },
    });
    if (attachments.length > 0) {
      await tx.feedbackAttachment.createMany({ data: attachments.map((file) => ({ ...file, feedbackReportId: id })) });
    }
  });
  return { id };
}

/** A report's pictures in the order they were sent. */
const ATTACHMENT_ORDER: Prisma.FeedbackAttachmentOrderByWithRelationInput[] = [{ createdAt: "asc" }, { id: "asc" }];

/** The columns that say where a report stands (`feedback-lifecycle.ts`). */
export const STANDING_SELECT = {
  status: true,
  statusBeforeWaiting: true,
  closedAt: true,
  fixCommitSha: true,
  fixCommittedAt: true,
  doneAt: true,
} as const satisfies Prisma.FeedbackReportSelect;

/** A report's conversation, in the order it was written. */
const COMMENTS = {
  select: { author: true, createdAt: true, message: true, reopened: true },
  orderBy: [{ createdAt: "asc" }, { id: "asc" }] as Prisma.FeedbackCommentOrderByWithRelationInput[],
};

const REPORT_SELECT = {
  ...STANDING_SELECT,
  id: true,
  createdAt: true,
  updatedAt: true,
  source: true,
  kind: true,
  message: true,
  issueUrl: true,
  adminNote: true,
  contact: true,
  userId: true,
  collectionId: true,
  route: true,
  sharedPage: true,
  appVersion: true,
  userAgent: true,
  viewport: true,
  language: true,
  timeZone: true,
  theme: true,
  recentErrors: true,
  user: { select: { name: true, email: true, deletedAt: true, deletionStartedAt: true } },
  collection: { select: { name: true, slug: true } },
  attachments: {
    select: { id: true, fileName: true, contentType: true, sizeBytes: true, widthPx: true, heightPx: true },
    orderBy: ATTACHMENT_ORDER,
  },
  comments: COMMENTS,
} as const;

/** One entry of a report's conversation (#3639). `author` is one of `FEEDBACK_COMMENT_AUTHORS`. */
export interface FeedbackCommentView {
  author: string;
  createdAt: Date;
  message: string;
  /** It is the sender's reason for reopening the report. */
  reopened: boolean;
}

export interface FeedbackReportView extends FeedbackStanding {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  source: string;
  kind: string;
  message: string;
  issueUrl: string | null;
  adminNote: string | null;
  contact: string | null;
  userId: string | null;
  collectionId: string | null;
  route: string;
  sharedPage: string | null;
  appVersion: string;
  userAgent: string | null;
  viewport: string | null;
  language: string | null;
  timeZone: string | null;
  theme: string | null;
  recentErrors: string | null;
  /** With what `accountClosing` reads: a report goes with its account (#3652). */
  user: ({ name: string; email: string } & AccountMarks) | null;
  collection: { name: string; slug: string } | null;
  attachments: FeedbackAttachmentView[];
  /** Oldest first. One sent without signing in, or whose account is gone, can get none. */
  comments: FeedbackCommentView[];
}

/** A picture sent with a report, as the panel and the admin tools list it — never its bytes. */
export interface FeedbackAttachmentView {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  widthPx: number | null;
  heightPx: number | null;
}

export interface FeedbackListOptions {
  status?: FeedbackStatus;
  /** Only those with this number (#3687), as `parseFeedbackNumber` reads it. */
  number?: string;
  limit: number;
  offset: number;
}

/** Reports newest first, with the count of everything that matches. Administrators only. */
export async function listFeedbackReports(
  adminId: string,
  options: FeedbackListOptions
): Promise<{ reports: FeedbackReportView[]; total: number }> {
  await assertAdmin(adminId);
  const where: Prisma.FeedbackReportWhereInput = options.status ? { status: options.status } : {};
  if (options.number !== undefined) {
    // It is not stored, so it is worked out for every report there is.
    const ids = await administration.feedbackReport.findMany({ where, select: { id: true } });
    where.id = { in: ids.map(({ id }) => id).filter((id) => feedbackNumber(id) === options.number) };
  }
  const [reports, total] = await Promise.all([
    administration.feedbackReport.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: options.offset,
      take: options.limit,
      select: REPORT_SELECT,
    }),
    administration.feedbackReport.count({ where }),
  ]);
  return { reports, total };
}

/** How many reports nobody has read yet. Administrators only. */
export async function countNewFeedbackReports(adminId: string): Promise<number> {
  await assertAdmin(adminId);
  return administration.feedbackReport.count({ where: { status: "new" } });
}

/** One report with everything sent with it. Administrators only. */
export async function getFeedbackReport(adminId: string, id: string): Promise<FeedbackReportView> {
  await assertAdmin(adminId);
  const report = await administration.feedbackReport.findUnique({ where: { id }, select: REPORT_SELECT });
  if (!report) throw new AdminError("not_found", "That report no longer exists.");
  return report;
}

// ── A collector's own reports (#3638) ─────────────────────────────────────────

const OWN_REPORT_SELECT = {
  ...STANDING_SELECT,
  id: true,
  createdAt: true,
  updatedAt: true,
  source: true,
  kind: true,
  message: true,
} as const;

/** A report as its own sender may see it: never the issue, the administrator's note or the collection. Where
 *  it stands is told in the sender's words, by `reporterStatus` and `reporterMoves`. */
interface OwnFeedbackReportBase extends FeedbackStanding {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  /** One of `FEEDBACK_SOURCES`: whether it was sent from the app or through an assistant. */
  source: string;
  kind: string;
  message: string;
}

export interface OwnFeedbackReport extends OwnFeedbackReportBase {
  /** Who wrote last in its conversation (#3639), one of `FEEDBACK_COMMENT_AUTHORS`; null while nobody has. */
  lastCommentBy: string | null;
}

export interface OwnFeedbackReportDetail extends OwnFeedbackReportBase {
  attachments: { fileName: string; contentType: string; sizeBytes: number }[];
  comments: FeedbackCommentView[];
}

/** The reports a person sent signed in, the one that changed last first, with the count of them all; or
 *  only those that stand at `status`. */
export async function listOwnFeedbackReports(
  userId: string,
  options: { limit: number; offset: number; status?: FeedbackStatus }
): Promise<{ reports: OwnFeedbackReport[]; total: number }> {
  const where = { userId, ...(options.status ? { status: options.status } : {}) };
  const { rows, total } = await personDb(userId).$transaction(async (tx) => ({
    rows: await tx.feedbackReport.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      skip: options.offset,
      take: options.limit,
      select: {
        ...OWN_REPORT_SELECT,
        comments: { select: { author: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
      },
    }),
    total: await tx.feedbackReport.count({ where }),
  }));
  return { reports: rows.map(({ comments, ...report }) => ({ ...report, lastCommentBy: comments[0]?.author ?? null })), total };
}

/** One of the reports a person sent signed in, or null: another's is not told from one that is not there. */
export async function getOwnFeedbackReport(userId: string, id: string): Promise<OwnFeedbackReportDetail | null> {
  return personDb(userId).feedbackReport.findFirst({
    where: { id, userId },
    select: {
      ...OWN_REPORT_SELECT,
      attachments: { select: { fileName: true, contentType: true, sizeBytes: true }, orderBy: ATTACHMENT_ORDER },
      comments: COMMENTS,
    },
  });
}

export interface FeedbackUpdate {
  status?: string;
  /** An empty string clears it. */
  issueUrl?: string;
  /** An empty string clears it. */
  adminNote?: string;
  /** The commit on `main` that fixes it, and its committer time (#3639): both, or both empty to clear it. */
  fixCommitSha?: string;
  fixCommittedAt?: string;
  /** A comment for the sender (#3639). Without a `status` beside it the report then waits on them. */
  comment?: string;
}

const NO_CONVERSATION =
  "This report has no conversation: it was sent without signing in, or its account is gone, so nobody can be asked.";

/** How often a write is tried when the report changes under it. */
const WRITE_ATTEMPTS = 3;

/**
 * Do `work` until it says that it wrote: it answers null when the report was changed between its reading and
 * its writing, and then reads it again.
 */
export async function untilWritten<T>(work: () => Promise<T | null>): Promise<T> {
  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
    const done = await work();
    if (done !== null) return done;
  }
  throw new Error("The report kept changing while it was written.");
}

/** The row as it was read: what it says is written only onto that. */
export const asRead = (report: { id: string; status: string; updatedAt: Date }) => ({
  id: report.id,
  status: report.status,
  updatedAt: report.updatedAt,
});

/**
 * Change a report's status, the issue it became, its fix and the administrator's note, and write to its
 * sender. A field left out keeps its value; an empty string clears the URL, the fix or the note. What the
 * status and the fix do to one another is `standingAfter`. Administrators only.
 */
export async function updateFeedbackReport(
  adminId: string,
  id: string,
  update: FeedbackUpdate
): Promise<FeedbackReportView> {
  await assertAdmin(adminId);
  const data: { issueUrl?: string | null; adminNote?: string | null } = {};
  let status: FeedbackStatus | undefined;
  if (update.status !== undefined) {
    if (!isFeedbackStatus(update.status)) throw new AdminError("refused", "That is not a status a report can have.");
    status = update.status;
  }
  if (update.issueUrl !== undefined) {
    const parsed = parseIssueUrl(update.issueUrl);
    if (!parsed.ok) {
      throw new AdminError("refused", "The issue URL must look like https://github.com/<owner>/<repo>/issues/<number>.");
    }
    data.issueUrl = parsed.url;
  }
  if (update.adminNote !== undefined) {
    const note = update.adminNote.trim();
    if (note.length > FEEDBACK_NOTE_MAX) {
      throw new AdminError("refused", `Keep the note under ${FEEDBACK_NOTE_MAX} characters.`);
    }
    data.adminNote = note.length > 0 ? note : null;
  }
  const fix = parseFeedbackFix(update.fixCommitSha, update.fixCommittedAt, new Date());
  if (!fix.ok) throw new AdminError("refused", fix.message);
  let comment: string | undefined;
  if (update.comment !== undefined) {
    const parsed = parseFeedbackComment(update.comment);
    if (!parsed.ok) throw new AdminError("refused", parsed.message);
    comment = parsed.text;
    status ??= "waiting";
  }
  const move: FeedbackMove = { status, fix: fix.fix };

  return untilWritten(() =>
    administration.$transaction(async (tx) => {
      const before = await tx.feedbackReport.findUnique({
        where: { id },
        select: { ...STANDING_SELECT, id: true, updatedAt: true, userId: true },
      });
      if (!before) throw new AdminError("not_found", "That report no longer exists.");
      const asks = comment !== undefined || (status === "waiting" && before.status !== "waiting");
      if (asks && !before.userId) throw new AdminError("refused", NO_CONVERSATION);
      const standing = standingAfter(before, move, { now: new Date(), buildCommittedAt: getAppCommitDate() });
      const { count } = await tx.feedbackReport.updateMany({ where: asRead(before), data: { ...data, ...standing } });
      if (count === 0) return null;
      if (comment !== undefined) {
        const author: FeedbackCommentAuthor = "support";
        await tx.feedbackComment.createMany({ data: { feedbackReportId: id, author, message: comment } });
      }
      return tx.feedbackReport.findUniqueOrThrow({ where: { id }, select: REPORT_SELECT });
    })
  );
}

/**
 * Mark the resolved reports whose fix the running build has as done, and answer how many (#3639). Run once
 * when a process begins to work, which is when a new build does, and regularly after that.
 */
export async function markDeliveredFixes(now: Date = new Date()): Promise<number> {
  const build = getAppCommitDate();
  const { count } = await administration.feedbackReport.updateMany({
    where: { status: "resolved", doneAt: null, fixCommittedAt: build ? { lte: build } : { not: null } },
    data: { doneAt: now },
  });
  return count;
}

/** Where a report's picture is, for the panel's serving route. Administrators only. */
export async function getFeedbackAttachmentForServing(
  adminId: string,
  attachmentId: string
): Promise<{ fileName: string; contentType: string; storageBackend: string; storageKey: string; thumbKey: string | null } | null> {
  await assertAdmin(adminId);
  return administration.feedbackAttachment.findUnique({
    where: { id: attachmentId },
    select: { fileName: true, contentType: true, storageBackend: true, storageKey: true, thumbKey: true },
  });
}

/**
 * The longest edge, in pixels, of the rendition an agent is handed, and the most bytes it is handed
 * as they came. A model reads a picture at about this size anyway, and a 10 MB screenshot as base64
 * is past what an MCP client takes in one answer.
 */
export const AGENT_IMAGE_MAX_EDGE = 1568;
export const AGENT_IMAGE_MAX_BYTES = 3_500_000;

/**
 * One of a report's pictures for the admin MCP tools: the file as it came when it is small enough,
 * otherwise a WebP rendition fitted inside {@link AGENT_IMAGE_MAX_EDGE}. Administrators only.
 */
export async function readFeedbackAttachmentForAgent(
  adminId: string,
  attachmentId: string
): Promise<{ attachment: FeedbackAttachmentView & { feedbackReportId: string }; mimeType: string; bytes: Buffer; reduced: boolean }> {
  await assertAdmin(adminId);
  const row = await administration.feedbackAttachment.findUnique({
    where: { id: attachmentId },
    select: {
      id: true,
      feedbackReportId: true,
      fileName: true,
      contentType: true,
      sizeBytes: true,
      widthPx: true,
      heightPx: true,
      storageBackend: true,
      storageKey: true,
    },
  });
  if (!row) throw new AdminError("not_found", "That picture no longer exists.");
  const object = await getStorage(row.storageBackend).get(row.storageKey, row.contentType, "delivery");
  const chunks: Buffer[] = [];
  for await (const chunk of object.stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  const original = Buffer.concat(chunks);
  const attachment = {
    id: row.id,
    feedbackReportId: row.feedbackReportId,
    fileName: row.fileName,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    widthPx: row.widthPx,
    heightPx: row.heightPx,
  };
  const longest = Math.max(row.widthPx ?? 0, row.heightPx ?? 0);
  if (original.length <= AGENT_IMAGE_MAX_BYTES && longest > 0 && longest <= AGENT_IMAGE_MAX_EDGE) {
    return { attachment, mimeType: row.contentType, bytes: original, reduced: false };
  }
  const bytes = await withDecodeRoomFor(original, () =>
    sharp(original, { limitInputPixels: ATTACHMENT_MAX_INPUT_PIXELS })
      .rotate()
      .resize(AGENT_IMAGE_MAX_EDGE, AGENT_IMAGE_MAX_EDGE, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 90 })
      .toBuffer()
  );
  return { attachment, mimeType: "image/webp", bytes, reduced: true };
}

/** How many pictures one pass of the sweep below takes; the next hourly pass takes the rest. */
const CLOSED_PICTURE_PURGE_BATCH = 500;

/**
 * Delete the pictures of reports closed longer ago than the period (#3365; the owner, 2026-12-17:
 * 90 days), counted from the closing, whatever was changed since (#3703). Run hourly from `instrumentation-node.ts`. **Bytes first, then the row**: a picture whose
 * bytes could not be deleted keeps its row and is tried again on the next pass, so a row never
 * outlives its bytes by more than a failure. The report itself is not touched — its message, status,
 * issue link and note stay, and it simply shows no pictures.
 */
export async function purgeClosedFeedbackPictures(
  now: Date = new Date()
): Promise<{ reports: number; pictures: number; bytes: number }> {
  const cutoff = closedFeedbackPictureCutoff(now);
  const rows = await administration.feedbackAttachment.findMany({
    where: {
      report: {
        status: { in: [...CLOSED_FEEDBACK_STATUSES] },
        OR: [{ closedAt: { lt: cutoff } }, { closedAt: null, updatedAt: { lt: cutoff } }],
      },
    },
    select: { id: true, feedbackReportId: true, storageBackend: true, storageKey: true, thumbKey: true, sizeBytes: true },
    orderBy: { createdAt: "asc" },
    take: CLOSED_PICTURE_PURGE_BATCH,
  });
  const gone: string[] = [];
  const reports = new Set<string>();
  let bytes = 0;
  for (const row of rows) {
    try {
      const storage = getStorage(row.storageBackend);
      await storage.delete(row.storageKey);
      if (row.thumbKey) await storage.delete(row.thumbKey);
    } catch (error) {
      logError(`[feedback] could not delete the bytes of picture ${row.id}; kept for the next pass`, error);
      continue;
    }
    gone.push(row.id);
    reports.add(row.feedbackReportId);
    bytes += row.sizeBytes;
  }
  if (gone.length > 0) await administration.feedbackAttachment.deleteMany({ where: { id: { in: gone } } });
  return { reports: reports.size, pictures: gone.length, bytes };
}
