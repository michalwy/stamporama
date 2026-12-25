// The mail that tells somebody about the reports they sent (#3643; ADR-0060): what is news, when it is told,
// and in which words. Who gets it and what is written down is `feedback-news.ts`.
//
// Pure: no Prisma, no `server-only`, so `pnpm test:unit` holds it.

import { MAIL_FAILURES, type MailFailure } from "./mail/attempt-rules";

/** Several in a short time make one mail: it goes this long after the oldest of them. */
export const NEWS_WAITS_MS = 15 * 60 * 1000;

/** How many of these mails go out in a day, UTC, for the whole installation. */
export const NEWS_MAILS_A_DAY = 20;

/** What became of the newest news about a report: `due` at a time, `sent` (the provider accepted the mail),
 *  `not_sent` for a reason, or `unknown`, since a mail that got no answer may have gone out. */
export const NEWS_MAIL_STATES = ["due", "sent", "not_sent", "unknown"] as const;
export type NewsMailState = (typeof NEWS_MAIL_STATES)[number];

/** Why it was not sent. `no-mails` is one word on purpose: that somebody turned the mails off, has no address or
 *  has no collection is theirs. `answered`: they wrote before it went. The rest is why it was given up on. */
export const NEWS_NOT_SENT = ["no-mails", "answered", "limit-day", "limit-month", "refused"] as const;
export type NewsNotSent = (typeof NEWS_NOT_SENT)[number];

/** What a mail that was given up on comes to. */
export function givenUp(lastFailure: string | null): { state: "unknown" } | { state: "not_sent"; reason: NewsNotSent } {
  const failure = (MAIL_FAILURES as readonly string[]).includes(lastFailure ?? "") ? (lastFailure as MailFailure) : null;
  // No word: a release from before there was one gave it up, and did not say why.
  return failure === null || failure === "no-answer" ? { state: "unknown" } : { state: "not_sent", reason: failure };
}

/** What of a report is read to know its news. */
export interface ReportWithNews {
  readonly status: string;
  readonly doneAt: Date | null;
  readonly doneToldAt: Date | null;
  /** Oldest first. */
  readonly comments: readonly {
    readonly id: string;
    readonly author: string;
    readonly createdAt: Date;
    readonly toldAt: Date | null;
    readonly reopened: boolean;
  }[];
}

export interface ReportNews {
  /** The entries by support that are looked at, the answered ones too: they are settled together. */
  readonly entries: readonly string[];
  /** There is an entry the sender has not answered. */
  readonly answer: boolean;
  /** It is done. */
  readonly done: boolean;
  /** Since when there is something to tell; null when there is nothing. */
  readonly since: Date | null;
  /** Nothing is left to tell, because its sender wrote after it. */
  readonly answered: boolean;
}

/**
 * The news of a report: what nobody has told its sender yet, or what the mail tells that was queued at
 * `toldAt`. It follows from the rows alone, whoever wrote them. What the sender wrote after an entry answers it,
 * and a report they reopened is not done any more. Something dated later than `now` is not news yet.
 */
export function newsOf(report: ReportWithNews, now: Date, toldAt: Date | null = null): ReportNews {
  const { doneAt, doneToldAt, comments } = report;
  const theirLast = comments.filter(({ author }) => author === "reporter").at(-1);
  const entries = comments.filter(
    (entry) => entry.author === "support" && entry.createdAt <= now && entry.toldAt?.getTime() === toldAt?.getTime()
  );
  const open = entries.filter((entry) => !theirLast || entry.createdAt > theirLast.createdAt);
  const done =
    report.status === "resolved" &&
    doneAt !== null &&
    doneAt <= now &&
    (toldAt ? doneToldAt?.getTime() === toldAt.getTime() : doneToldAt === null || doneToldAt < doneAt);
  const times = [...open.map(({ createdAt }) => createdAt.getTime()), ...(done ? [doneAt.getTime()] : [])];
  return {
    entries: entries.map(({ id }) => id),
    answer: open.length > 0,
    done,
    since: times.length > 0 ? new Date(Math.min(...times)) : null,
    answered: times.length === 0 && (entries.length > 0 || (theirLast?.reopened ?? false)),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The day that `now` is in, by which mails are counted: UTC, as the provider counts its allowance. */
export function dayOf(now: Date): { from: Date; until: Date } {
  const from = new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS);
  return { from, until: new Date(from.getTime() + DAY_MS) };
}

const SUBJECTS = {
  answer: "An answer to your Stamporama feedback",
  done: "Your Stamporama feedback is done",
  both: "News about your Stamporama feedback",
} as const;

/**
 * The mail itself. **It has no word of a report or of an answer**, in the subject neither: a mail is read by
 * more people and programs than the screen it leads to, which asks for signing in.
 */
export function composeNewsMail({ answers, done, url }: { answers: number; done: number; url: string | null }): {
  subject: string;
  text: string;
} {
  const lines = [
    ...(answers > 0 ? [answers === 1 ? "There is an answer to feedback you sent." : `There are answers to ${answers} reports you sent.`] : []),
    ...(done > 0 ? [done === 1 ? "A report you sent is done." : `${done} reports you sent are done.`] : []),
  ];
  const where = url ? `My feedback, where you may have to sign in:\n${url}` : "My feedback in Stamporama, the icon beside Send feedback.";
  return {
    subject: SUBJECTS[answers === 0 ? "done" : done === 0 ? "answer" : "both"],
    text:
      `${lines.join("\n")}\n\nSee ${where}\n\n` +
      "If you do not want these mails, turn off “Email me about my feedback” on that screen.\n",
  };
}
