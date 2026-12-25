import "server-only";
import { personDb } from "./db-handles";
import {
  STANDING_SELECT,
  asRead,
  countSignedInFeedback,
  getOwnFeedbackReport,
  untilWritten,
  type OwnFeedbackReportDetail,
} from "./feedback";
import {
  REOPENED,
  parseFeedbackComment,
  reporterMoves,
  standingAfterAnswer,
  type FeedbackCommentAuthor,
  type FeedbackStanding,
  type ReporterMoves,
} from "./feedback-lifecycle";
import { fireFeedbackNotification } from "./feedback-notify";
import { getAppCommitDate } from "./version";

// What a person writes about a report they sent signed in (#3639): a comment while it is open, or their
// reason for reopening it once it is closed. For any surface: it checks whose the report is, what may be
// done with it and how often, and it tells whoever triages, as a new report does.

export type OwnReportWrite =
  | { readonly outcome: "written"; readonly report: OwnFeedbackReportDetail }
  /** The text is empty or too long; the message says which. */
  | { readonly outcome: "refused"; readonly message: string }
  /** Not theirs, or not there: nobody is told which. */
  | { readonly outcome: "not_found" }
  /** Closed, so it takes no comment; it can be reopened until then, or not any more. */
  | { readonly outcome: "closed"; readonly reopenUntil: Date | null }
  /** Open, so there is nothing to reopen. */
  | { readonly outcome: "open" }
  /** Closed too long ago to be reopened. */
  | { readonly outcome: "too_late" }
  | { readonly outcome: "rate_limited"; readonly retryAfter: number };

type Refusal = Exclude<OwnReportWrite, { outcome: "written" }>;

/** Write about one's own report while it is open. An answer to a question gives it back the status it had. */
export function commentOnOwnReport(userId: string, id: string, message: string): Promise<OwnReportWrite> {
  return write(userId, id, message, {
    refusal: ({ canComment, reopenUntil }) => (canComment ? null : { outcome: "closed", reopenUntil }),
    after: (report, now) => standingAfterAnswer(report, { now, buildCommittedAt: getAppCommitDate() }),
    reopened: false,
  });
}

/** Reopen one's own closed report, with a reason: it is new again. */
export function reopenOwnReport(userId: string, id: string, reason: string): Promise<OwnReportWrite> {
  return write(userId, id, reason, {
    refusal: ({ canComment, canReopen }) => (canReopen ? null : { outcome: canComment ? "open" : "too_late" }),
    after: () => REOPENED,
    reopened: true,
  });
}

interface Writing {
  /** Why it may not be written now, or null when it may. */
  refusal(moves: ReporterMoves): Refusal | null;
  after(report: FeedbackStanding, now: Date): FeedbackStanding;
  readonly reopened: boolean;
}

async function write(userId: string, id: string, message: string, writing: Writing): Promise<OwnReportWrite> {
  const parsed = parseFeedbackComment(message);
  if (!parsed.ok) return { outcome: "refused", message: parsed.message };
  const person = personDb(userId);

  // Asked before it is counted: what is refused costs the sender nothing.
  const seen = await person.feedbackReport.findFirst({ where: { id, userId }, select: STANDING_SELECT });
  if (!seen) return { outcome: "not_found" };
  const refused = writing.refusal(reporterMoves(seen, new Date()));
  if (refused) return refused;
  const counted = await countSignedInFeedback(userId);
  if (!counted.ok) return { outcome: "rate_limited", retryAfter: counted.retryAfter };

  const outcome = await untilWritten<Refusal | { outcome: "written" }>(() =>
    person.$transaction(async (tx) => {
      const report = await tx.feedbackReport.findFirst({
        where: { id, userId },
        select: { ...STANDING_SELECT, id: true, updatedAt: true },
      });
      if (!report) return { outcome: "not_found" };
      const now = new Date();
      const refusal = writing.refusal(reporterMoves(report, now));
      if (refusal) return refusal;
      // Also when nothing about it changes: a comment is what happened to it last.
      const { count } = await tx.feedbackReport.updateMany({
        where: { ...asRead(report), userId },
        data: { ...writing.after(report, now), updatedAt: now },
      });
      if (count === 0) return null;
      const author: FeedbackCommentAuthor = "reporter";
      await tx.feedbackComment.createMany({
        data: { feedbackReportId: id, author, message: parsed.text, reopened: writing.reopened },
      });
      return { outcome: "written" };
    })
  );
  if (outcome.outcome !== "written") return outcome;
  fireFeedbackNotification();
  const report = await getOwnFeedbackReport(userId, id);
  return report ? { outcome: "written", report } : { outcome: "not_found" };
}
