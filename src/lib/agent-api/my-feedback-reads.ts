// The pure half of a collector's own feedback reports through MCP (#3638): the pictures a call carries,
// and what a report reads back as. No Prisma, so `pnpm test:unit` holds it.
//
// **A refused picture refuses the whole report**, as in the dialog: a report about a screenshot that is
// not there is not the report the collector meant.

import {
  FEEDBACK_FILES_MESSAGES,
  MAX_FEEDBACK_ATTACHMENTS,
  MAX_MCP_FEEDBACK_BYTES,
  checkFeedbackFiles,
  sniffFeedbackAttachment,
} from "../feedback-attachment-rules";
import {
  isFeedbackCommentAuthor,
  reporterMoves,
  reporterStatus,
  type FeedbackCommentAuthor,
  type FeedbackStanding,
  type ReporterStatus,
} from "../feedback-lifecycle";
import { feedbackNumber } from "../feedback-number";
import { feedbackExcerpt } from "../feedback-rules";
import { parseAttachmentFileSpec } from "./conversation-log-reads";
import { invalidRequest, type ApiError } from "./errors";

/** A report the caller has to change something about. Nothing of it is stored. */
export function reportRefused(reason: string): ApiError {
  return invalidRequest(`${reason} The report was not sent: correct it and send it again.`);
}

/** The pictures of one call, decoded and checked before anything is counted or stored. */
export function readFeedbackPictures(attachments: readonly string[]): { name: string; bytes: Buffer }[] {
  if (attachments.length > MAX_FEEDBACK_ATTACHMENTS) throw reportRefused(FEEDBACK_FILES_MESSAGES.too_many);
  const files = attachments.map((attachment, index) => {
    const parsed = parseAttachmentFileSpec(attachment, { withEntry: false });
    if (!parsed.ok) throw reportRefused(`Attachment ${index + 1}: ${parsed.reason}`);
    return { name: parsed.spec.name, bytes: parsed.spec.bytes };
  });
  if (files.reduce((sum, { bytes }) => sum + bytes.length, 0) > MAX_MCP_FEEDBACK_BYTES) {
    throw reportRefused(
      `The pictures of one report may be at most ${MAX_MCP_FEEDBACK_BYTES.toLocaleString("en-US")} bytes together, before base64. Larger ones can be sent from the app, with “Send feedback”.`
    );
  }
  const checked = checkFeedbackFiles(files.map(({ bytes }) => ({ size: bytes.length })));
  if (!checked.ok) throw reportRefused(`Attachment ${checked.index + 1}: ${FEEDBACK_FILES_MESSAGES[checked.problem]}`);
  for (const [index, { bytes }] of files.entries()) {
    if (!sniffFeedbackAttachment(bytes)) throw reportRefused(`Attachment ${index + 1}: ${FEEDBACK_FILES_MESSAGES.type}`);
  }
  return files;
}

/** The fields of a report the projection reads — structurally typed, so it unit-tests without Prisma. */
export interface OwnReportLike extends FeedbackStanding {
  readonly id: string;
  readonly kind: string;
  readonly message: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

interface AgentOwnReport {
  readonly id: string;
  /** What people call it (#3687). Two can share one, so nothing goes by it. */
  readonly number: string;
  readonly kind: string;
  readonly status: ReporterStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Who wrote last in the conversation; null while nobody has. */
  readonly lastCommentBy: CommentBy | null;
}

/** Who wrote, as the sender is told it: never which administrator. */
type CommentBy = "you" | "support";
const COMMENT_BY: Record<FeedbackCommentAuthor, CommentBy> = { reporter: "you", support: "support" };

function commentBy(author: string): CommentBy {
  if (!isFeedbackCommentAuthor(author)) throw new Error(`"${author}" does not write in a report's conversation.`);
  return COMMENT_BY[author];
}

function agentOwnReport(report: OwnReportLike, lastCommentBy: string | null): AgentOwnReport {
  return {
    id: report.id,
    number: feedbackNumber(report.id),
    kind: report.kind,
    status: reporterStatus(report),
    createdAt: report.createdAt.toISOString(),
    updatedAt: report.updatedAt.toISOString(),
    lastCommentBy: lastCommentBy === null ? null : commentBy(lastCommentBy),
  };
}

/** A report as a list gives it: the start of its message, as the administrator's list does. */
export function agentOwnReportRow(
  report: OwnReportLike & { readonly lastCommentBy: string | null }
): AgentOwnReport & { readonly excerpt: string } {
  return { ...agentOwnReport(report, report.lastCommentBy), excerpt: feedbackExcerpt(report.message, 200) };
}

/** One report whole, with its pictures, its conversation (#3639) and what its sender may do now. */
export function agentOwnReportDetail(
  report: OwnReportLike & {
    readonly attachments: readonly { readonly fileName: string; readonly contentType: string; readonly sizeBytes: number }[];
    readonly comments: readonly { readonly author: string; readonly createdAt: Date; readonly message: string; readonly reopened: boolean }[];
  },
  now: Date
) {
  const { canComment, canReopen, reopenUntil } = reporterMoves(report, now);
  return {
    ...agentOwnReport(report, report.comments.at(-1)?.author ?? null),
    message: report.message,
    attachments: report.attachments.map(({ fileName, contentType, sizeBytes }) => ({
      name: fileName,
      type: contentType,
      bytes: sizeBytes,
    })),
    comments: report.comments.map(({ author, createdAt, message, reopened }) => ({
      by: commentBy(author),
      createdAt: createdAt.toISOString(),
      message,
      ...(reopened ? { reopened } : {}),
    })),
    canComment,
    canReopen,
    reopenUntil: reopenUntil?.toISOString() ?? null,
  };
}
