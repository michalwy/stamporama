// The mail that tells somebody about the reports they sent (#3643; ADR-0060): what is news, when it is told,
// and in which words. Who gets it and what is written down is `feedback-news.ts`.
//
// Pure: no Prisma, no `server-only`, so `pnpm test:unit` holds it.

import { feedbackNumber } from "./feedback-number";
import { FEEDBACK_KIND_LABELS, isFeedbackKind } from "./feedback-rules";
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

/** A report as the mail tells of it (#3687). */
export interface ToldReport {
  readonly id: string;
  readonly kind: string;
  readonly createdAt: Date;
  /** Where its sender was, as their browser said it; null where nobody did. */
  readonly timeZone: string | null;
  readonly answer: boolean;
  readonly done: boolean;
}

/** How many reports one mail names; of the rest it says how many there are. */
export const NEWS_REPORTS_NAMED = 10;

/** When a report was sent, in this time zone, which it names: "24 December, 14:05 (Europe/Warsaw)", with the
 *  year when it is not this one. In UTC where there is no zone, or none that this server knows. */
function sentAt(createdAt: Date, timeZone: string | null, now: Date): string {
  const parts = (date: Date, zone: string) => {
    const format = new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: zone,
    });
    return Object.fromEntries(format.formatToParts(date).map(({ type, value }) => [type, value]));
  };
  const inZone = (zone: string) => {
    const { day, month, year, hour, minute } = parts(createdAt, zone);
    return `${day} ${month}${year === parts(now, zone).year ? "" : ` ${year}`}, ${hour}:${minute} (${zone})`;
  };
  try {
    return inZone(timeZone ?? "UTC");
  } catch (error) {
    if (error instanceof RangeError) return inZone("UTC");
    throw error;
  }
}

function lineOf({ id, kind, createdAt, timeZone, answer, done }: ToldReport, now: Date): string {
  const happened = [...(answer ? ["answered"] : []), ...(done ? ["done"] : [])].join(" and ");
  return `${feedbackNumber(id)} · ${isFeedbackKind(kind) ? FEEDBACK_KIND_LABELS[kind] : kind}, sent on ${sentAt(createdAt, timeZone, now)} · ${happened}`;
}

/**
 * The mail itself: which reports it is about, what happened to each, and a link to it (#3687). **It has no word of
 * a report or of an answer**: a mail is read by more people and programs than the screens it leads to, which ask
 * for signing in. The subject says nothing of a single report either.
 */
export function composeNewsMail({
  reports,
  now,
  listUrl,
  reportUrl,
}: {
  reports: readonly ToldReport[];
  now: Date;
  listUrl: string | null;
  reportUrl: (id: string) => string | null;
}): { subject: string; text: string } {
  const newest = [...reports].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const more = newest.length - NEWS_REPORTS_NAMED;
  const named = newest.slice(0, NEWS_REPORTS_NAMED).map((report) => {
    const url = reportUrl(report.id);
    return `${lineOf(report, now)}${url ? `\n${url}` : ""}`;
  });
  const answers = reports.some(({ answer }) => answer);
  const done = reports.some((report) => report.done);
  const where = listUrl ? `My feedback:\n${listUrl}` : "My feedback in Stamporama, the icon beside Send feedback.";
  return {
    subject: SUBJECTS[!answers ? "done" : !done ? "answer" : "both"],
    text:
      `There is news about ${reports.length === 1 ? "a report" : `${reports.length} reports`} you sent. You may have to sign in to read it.\n\n` +
      `${[...named, ...(more > 0 ? [`and ${more} more`] : [])].join("\n\n")}\n\n` +
      `All your reports are in ${where}\n\n` +
      "If you do not want these mails, turn off “Email me about my feedback” on that screen.\n",
  };
}
