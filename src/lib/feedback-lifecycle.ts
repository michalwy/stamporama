// Where a feedback report stands, and what moves it (#3639): the statuses it goes through, what its
// sender is told, the conversation's effect on them, reopening, and the fix that has to reach this
// installation before the sender is told that it is done.
//
// Pure: no Prisma, no `server-only`. `pnpm test:unit` holds it, and a screen can read it.

import { CLOSED_FEEDBACK_STATUSES } from "./feedback-attachment-rules";
import { FEEDBACK_MESSAGE_MAX, isFeedbackStatus, type FeedbackStatus } from "./feedback-rules";

/** The columns of a report that say where it stands. */
export interface FeedbackStanding {
  readonly status: string;
  /** While `waiting`: the status the question interrupted. */
  readonly statusBeforeWaiting: string | null;
  readonly closedAt: Date | null;
  readonly fixCommitSha: string | null;
  readonly fixCommittedAt: Date | null;
  /** When a resolved report became done here. */
  readonly doneAt: Date | null;
}

export const isClosedStatus = (status: string): boolean => (CLOSED_FEEDBACK_STATUSES as readonly string[]).includes(status);

// ── What the sender is told ──

/** Where a report stands, in the words its sender is told (#3638, #3639). */
export const REPORTER_STATUSES = ["new", "accepted", "in_progress", "waiting", "fix_ready", "done", "closed"] as const;
export type ReporterStatus = (typeof REPORTER_STATUSES)[number];

const REPORTER_STATUS: Record<FeedbackStatus, ReporterStatus> = {
  new: "new",
  triaged: "accepted",
  in_progress: "in_progress",
  waiting: "waiting",
  resolved: "done",
  dismissed: "closed",
};

/**
 * A report's status as its sender is told it. A resolved one is `fix_ready` until its fix is in the build
 * this installation runs. The row alone says so (`doneAt`, which the pass at start sets), so that every
 * process answers the same.
 */
export function reporterStatus(report: Pick<FeedbackStanding, "status" | "fixCommittedAt" | "doneAt">): ReporterStatus {
  if (!isFeedbackStatus(report.status)) throw new Error(`"${report.status}" is not a status a report can have.`);
  if (report.status === "resolved" && report.fixCommittedAt && !report.doneAt) return "fix_ready";
  return REPORTER_STATUS[report.status];
}

/** How long after it was closed its sender may reopen a report. */
export const FEEDBACK_REOPEN_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface ReporterMoves {
  /** While the report is open, also when its fix waits for a release. */
  readonly canComment: boolean;
  readonly canReopen: boolean;
  /** Until when it can be reopened; null when it cannot. */
  readonly reopenUntil: Date | null;
}

/** What the sender may do with a report they sent signed in. The thirty days run from when it was closed, or
 *  became done here. One closed before that was written down cannot be reopened. */
export function reporterMoves(report: FeedbackStanding, now: Date): ReporterMoves {
  const told = reporterStatus(report);
  if (told !== "done" && told !== "closed") return { canComment: true, canReopen: false, reopenUntil: null };
  const since = told === "done" ? report.doneAt : report.closedAt;
  const until = since && new Date(since.getTime() + FEEDBACK_REOPEN_DAYS * DAY_MS);
  const canReopen = until !== null && now <= until;
  return { canComment: false, canReopen, reopenUntil: canReopen ? until : null };
}

// ── The fix ──

/** The commit on `main` that fixes a report, and its committer time. */
export interface FeedbackFix {
  readonly sha: string;
  readonly committedAt: Date;
}

/** A clock may be a little ahead of this one. */
const CLOCK_SLACK_MS = 5 * 60 * 1000;

/**
 * A fix as typed: both of its parts, or both empty, which clears it (null). `undefined` when neither was
 * given. The time is the committer's, as `git show -s --format=%cI <commit>` prints it.
 */
export function parseFeedbackFix(
  sha: string | undefined,
  committedAt: string | undefined,
  now: Date
): { ok: true; fix: FeedbackFix | null | undefined } | { ok: false; message: string } {
  if (sha === undefined && committedAt === undefined) return { ok: true, fix: undefined };
  const commit = (sha ?? "").trim().toLowerCase();
  const time = (committedAt ?? "").trim();
  if (commit === "" && time === "") return { ok: true, fix: null };
  if (commit === "" || time === "") {
    return { ok: false, message: "A fix is its commit and the commit's time: give both, or leave both empty to clear it." };
  }
  if (!/^[0-9a-f]{7,40}$/.test(commit)) return { ok: false, message: "The fix's commit must be its SHA, 7 to 40 hexadecimal digits." };
  const at = new Date(time);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/.test(time) || Number.isNaN(at.getTime())) {
    return { ok: false, message: "The fix's time must be the commit's committer time with its time zone, such as 2026-12-25T10:20:16+01:00." };
  }
  if (at.getTime() > now.getTime() + CLOCK_SLACK_MS) return { ok: false, message: "The fix's time is in the future." };
  return { ok: true, fix: { sha: commit, committedAt: at } };
}

/**
 * Whether the running build has a fix. `main` takes rebase merges only, so its commits' committer times
 * only grow: a commit is in every build made from a commit that is no older. A build that does not know its
 * own commit's time has every fix, as far as anybody can tell.
 */
export function buildHasFix(fixCommittedAt: Date, buildCommittedAt: Date | null): boolean {
  return buildCommittedAt === null || fixCommittedAt <= buildCommittedAt;
}

// ── What moves it ──

export interface FeedbackMove {
  readonly status?: FeedbackStatus;
  /** Null clears it. */
  readonly fix?: FeedbackFix | null;
}

/** Where a report stands after an administrator has changed its status, its fix or both. */
export function standingAfter(
  before: FeedbackStanding,
  move: FeedbackMove,
  { now, buildCommittedAt }: { now: Date; buildCommittedAt: Date | null }
): FeedbackStanding {
  const status = move.status ?? before.status;
  const moved = status !== before.status;
  let { fixCommitSha, fixCommittedAt } = before;
  const refixed =
    move.fix !== undefined &&
    (move.fix?.sha !== (fixCommitSha ?? undefined) || move.fix?.committedAt.getTime() !== fixCommittedAt?.getTime());
  if (refixed) {
    fixCommitSha = move.fix?.sha ?? null;
    fixCommittedAt = move.fix?.committedAt ?? null;
  } else if (moved && before.status === "resolved" && status !== "waiting") {
    // What was resolved is not after all, so what was named did not fix it. A question only interrupts.
    fixCommitSha = null;
    fixCommittedAt = null;
  }

  let doneAt = status === "resolved" ? before.doneAt : null;
  if (status === "resolved" && (moved || refixed)) {
    const here = fixCommittedAt === null || buildHasFix(fixCommittedAt, buildCommittedAt);
    doneAt = here ? ((moved ? null : before.doneAt) ?? now) : null;
  }
  return {
    status,
    statusBeforeWaiting: status === "waiting" ? (moved ? before.status : before.statusBeforeWaiting) : null,
    closedAt: isClosedStatus(status) ? (moved ? now : before.closedAt) : null,
    fixCommitSha,
    fixCommittedAt,
    doneAt,
  };
}

/** Where a report stands once its sender has written: an answer gives back the status the question
 *  interrupted, and any other comment changes nothing. */
export function standingAfterAnswer(
  before: FeedbackStanding,
  clock: { now: Date; buildCommittedAt: Date | null }
): FeedbackStanding {
  if (before.status !== "waiting") return standingAfter(before, {}, clock);
  const interrupted = before.statusBeforeWaiting;
  const status = isFeedbackStatus(interrupted) && interrupted !== "waiting" ? interrupted : "triaged";
  return standingAfter(before, { status }, clock);
}

/** A reopened report is new again, and nothing of how it was closed is left. */
export const REOPENED: FeedbackStanding = {
  status: "new",
  statusBeforeWaiting: null,
  closedAt: null,
  fixCommitSha: null,
  fixCommittedAt: null,
  doneAt: null,
};

// ── The conversation ──

/** Who wrote an entry: the report's sender, or an administrator. */
export const FEEDBACK_COMMENT_AUTHORS = ["reporter", "support"] as const;
export type FeedbackCommentAuthor = (typeof FEEDBACK_COMMENT_AUTHORS)[number];

export function isFeedbackCommentAuthor(value: string): value is FeedbackCommentAuthor {
  return (FEEDBACK_COMMENT_AUTHORS as readonly string[]).includes(value);
}

/** An entry's text, as it may be stored: as long as a report's own message. */
export function parseFeedbackComment(value: string): { ok: true; text: string } | { ok: false; message: string } {
  const text = value.trim();
  if (text.length === 0) return { ok: false, message: "Write the comment." };
  if (text.length > FEEDBACK_MESSAGE_MAX) {
    return { ok: false, message: `Keep the comment under ${FEEDBACK_MESSAGE_MAX} characters.` };
  }
  return { ok: true, text };
}
