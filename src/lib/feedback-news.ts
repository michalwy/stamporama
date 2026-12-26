import "server-only";
import { myFeedbackReportUrl, myFeedbackUrl } from "./app-url";
import { isPlaceholderAddress } from "./auth-placeholder-address";
import type { DbTransaction } from "./db";
import { CLOSED_TOO, inTurnFor, instanceTaskDb, personDb, unlessClosed } from "./db-handles";
import {
  NEWS_MAILS_A_DAY,
  NEWS_WAITS_MS,
  composeNewsMail,
  dayOf,
  givenUp,
  newsOf,
  type NewsMailState,
  type NewsNotSent,
  type ReportNews,
} from "./feedback-news-rules";
import { feedbackEnabled } from "./feedback-setting";
import type { MailType } from "./mail/attempt-rules";
import type { MailKeeper } from "./mail/keepers";
import { enqueueMail, isMailConfigured, type QueuedMail } from "./mail/messages";
import { logError } from "./platform/server-log";

// Mail about the reports somebody sent (#3643; ADR-0060): when they are written to, and when a report is done.
//
// **It is derived from the rows.** A pass looks for people with news that nobody told them, waits until the
// oldest is 15 minutes old and queues one mail for all of it; so it does not matter who wrote an entry or a
// status, or where. What was told is marked in the transaction that queues the mail. The mail then has the
// report's collection, whose queue it is in, and the reports have its id (`newsMailId`) until it has ended.
//
// **Between queuing and sending it is asked once more** (`feedbackNewsKeeper`): the sender may have answered, or
// turned the mails off, or the report is gone. And if the day has no room left, the mail is taken back: what it
// told is news again, and goes with the next one.
//
// Everything here about one person holds the lock on their account's row, as deleting the account does.

const TYPE: MailType = "feedback-news";

const administration = instanceTaskDb("administration");
/** Closed collections too: their mails are counted, and one that waits in a closed one is taken back. */
const everyQueue = instanceTaskDb("background_work", CLOSED_TOO);

const REPORT = {
  id: true,
  collectionId: true,
  kind: true,
  createdAt: true,
  timeZone: true,
  status: true,
  doneAt: true,
  doneToldAt: true,
  newsMail: true,
  newsMailAt: true,
  newsMailId: true,
  comments: {
    select: { id: true, author: true, createdAt: true, toldAt: true, reopened: true },
    orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
  },
};

const readReports = (tx: Pick<DbTransaction, "feedbackReport">, userId: string) =>
  tx.feedbackReport.findMany({ where: { userId }, select: REPORT, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
type Report = Awaited<ReturnType<typeof readReports>>[number];

// ── What is written on the reports ──

type Became =
  | { state: Exclude<NewsMailState, "not_sent">; at: Date; reason?: undefined; mailId?: string }
  | { state: "not_sent"; at: Date; reason: NewsNotSent; mailId?: undefined };

/** By hand, because `updatedAt` must stay as it is: it orders the sender's list, and dates a closed report's
 *  pictures. Null: there is nothing to tell after all. */
async function write(tx: DbTransaction, reports: readonly { id: string }[], became: Became | null): Promise<void> {
  const ids = reports.map(({ id }) => id);
  await tx.$executeRaw`
    UPDATE "feedback_report"
    SET "newsMail" = ${became?.state ?? null}, "newsMailAt" = ${became?.at ?? null},
        "newsMailReason" = ${became?.reason ?? null}, "newsMailId" = ${became?.mailId ?? null}
    WHERE "id" = ANY(${ids})`;
}

/** Mark all of this as told, or as settled without a mail, at `at`. */
async function markTold(tx: DbTransaction, told: readonly { report: Report; news: ReportNews }[], at: Date): Promise<void> {
  await tx.feedbackComment.updateMany({
    where: { id: { in: told.flatMap(({ news }) => news.entries) }, toldAt: null },
    data: { toldAt: at },
  });
  const done = told.filter(({ news }) => news.done).map(({ report }) => report.id);
  await tx.$executeRaw`UPDATE "feedback_report" SET "doneToldAt" = ${at} WHERE "id" = ANY(${done})`;
}

/** What this mail told is news again, due at `at`. While a mail is queued `newsMailAt` is the moment that is
 *  written on all it tells. */
async function untell(tx: DbTransaction, mailId: string, at: Date): Promise<void> {
  await tx.$executeRaw`
    UPDATE "feedback_comment" c SET "toldAt" = NULL
    FROM "feedback_report" r
    WHERE r."id" = c."feedbackReportId" AND r."newsMailId" = ${mailId} AND c."toldAt" = r."newsMailAt"`;
  await tx.$executeRaw`
    UPDATE "feedback_report"
    SET "doneToldAt" = CASE WHEN "doneToldAt" = "newsMailAt" THEN NULL ELSE "doneToldAt" END,
        "newsMail" = 'due', "newsMailAt" = ${at}, "newsMailId" = NULL
    WHERE "newsMailId" = ${mailId}`;
}

/** Nothing is left to tell of these: their sender wrote in the meantime, or an administrator changed the report. */
async function settleWithoutNews(tx: DbTransaction, told: readonly { report: Report; news: ReportNews }[], now: Date) {
  const answered = told.filter(({ news }) => news.answered).map(({ report }) => report);
  const gone = told.filter(({ news }) => !news.answered).map(({ report }) => report);
  await write(tx, answered, { state: "not_sent", at: now, reason: "answered" });
  await write(tx, gone, null);
}

/** A mail as its queue has it. */
interface MailRow {
  id: string;
  collectionId: string;
  status: string;
  sentAt: Date | null;
  failedAt: Date | null;
  lastFailure: string | null;
}

const MAIL = { id: true, collectionId: true, status: true, sentAt: true, failedAt: true, lastFailure: true } as const;

/** Write what became of a mail that has ended on the reports it told. One that the day's limit ended is not
 *  lost: what it told waits for the next day. */
async function settleEnded(tx: DbTransaction, mail: MailRow, actFor: (id: string) => Promise<void>, now: Date): Promise<void> {
  if (mail.status === "failed" && mail.lastFailure === "limit-day") {
    await untell(tx, mail.id, dayOf(now).until);
    await actFor(mail.collectionId);
    await tx.mailMessage.deleteMany({ where: { id: mail.id, collectionId: mail.collectionId } });
    return;
  }
  const told = await tx.feedbackReport.findMany({ where: { newsMailId: mail.id }, select: { id: true } });
  await write(tx, told, mail.status === "sent" ? { state: "sent", at: mail.sentAt ?? now } : { ...givenUp(mail.lastFailure), at: mail.failedAt ?? now });
}

// ── Whom it is about ──

interface Person {
  email: string;
  feedbackMail: boolean;
}

/** The person, whose row is then locked until the transaction ends. Null when the account is gone. */
async function lockPerson(tx: DbTransaction, userId: string): Promise<Person | null> {
  const [person] = await tx.$queryRaw<Person[]>`
    SELECT "email", "feedbackMail" FROM "user" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
  return person ?? null;
}

const getsMail = (person: Person) => person.feedbackMail && !isPlaceholderAddress(person.email);

/** How many more mails about feedback may go out today, those in the queue not counted: none once the provider
 *  has said to any mail that the day's allowance is used up. */
async function roomToday(now: Date): Promise<number> {
  const { from, until } = dayOf(now);
  return everyQueue.$transaction(async (tx) => {
    const refused = await tx.mailAttempt.count({ where: { reason: "limit-day", at: { gte: from, lt: until } } });
    if (refused > 0) return 0;
    const sent = await tx.mailMessage.count({ where: { type: TYPE, status: "sent", sentAt: { gte: from, lt: until } } });
    return Math.max(0, NEWS_MAILS_A_DAY - sent);
  });
}

// ── The pass ──

/**
 * Tell everybody who has news that is old enough, and write down what is due and what became of the rest.
 * Answers how many mails it queued. `people` is for a test, which shares its database with others.
 */
export async function tellFeedbackNews(now: Date = new Date(), people?: readonly string[]): Promise<{ queued: number; failed: number }> {
  const result = { queued: 0, failed: 0 };
  if (!feedbackEnabled() || !isMailConfigured()) return result;
  const { doneAt } = administration.feedbackReport.fields;
  const rows = await administration.feedbackReport.findMany({
    where: {
      userId: people ? { in: [...people] } : { not: null },
      OR: [
        { newsMail: "due" },
        { comments: { some: { author: "support", toldAt: null } } },
        { doneAt: { not: null }, OR: [{ doneToldAt: null }, { doneToldAt: { lt: doneAt } }] },
      ],
    },
    select: { userId: true, newsMailId: true },
    orderBy: { updatedAt: "asc" },
  });
  // Read after the reports that name them, so one that is not there is gone, not still to come.
  const named = [...new Set(rows.flatMap(({ newsMailId }) => newsMailId ?? []))];
  const found = await everyQueue.mailMessage.findMany({ where: { id: { in: named } }, select: MAIL });
  const mails = new Map(named.map((id) => [id, found.find((mail) => mail.id === id) ?? null]));

  const waiting = found.filter(({ status }) => status === "queued" || status === "sending").length;
  let room = (await roomToday(now)) - waiting;
  for (const userId of new Set(rows.flatMap((row) => row.userId ?? []))) {
    try {
      if (!(await tellPerson(userId, { now, mails, room: room > 0 }))) continue;
      result.queued += 1;
      room -= 1;
    } catch (err) {
      // By the account's identifier, as every pass names what it failed at.
      result.failed += 1;
      logError(`[feedback] telling account ${userId} about their reports failed`, err);
    }
  }
  return result;
}

interface Pass {
  now: Date;
  /** The mails that reports name, null for one that is gone. */
  mails: ReadonlyMap<string, MailRow | null>;
  room: boolean;
}

/** Whether a mail was queued for this person. */
async function tellPerson(userId: string, { now, mails, room }: Pass): Promise<boolean> {
  const collections = await unlessClosed(() =>
    personDb(userId).collection.findMany({
      where: { ownerId: userId },
      select: { id: true, slug: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    })
  );
  // A closed account is told nothing. It may be restored, and then its news is still there.
  if (!collections) return false;

  return inTurnFor(async (tx, actFor, administer) => {
    const person = await lockPerson(tx, userId);
    if (!person) return false;
    await administer();

    let onItsWay = false;
    for (const id of new Set((await readReports(tx, userId)).flatMap((report) => report.newsMailId ?? []))) {
      const mail = mails.get(id);
      if (mail === null) {
        // It went with its collection.
        await untell(tx, id, now);
      } else if (mail && (mail.status === "sent" || mail.status === "failed")) {
        await settleEnded(tx, mail, actFor, now);
      } else if (mail && !collections.some((collection) => collection.id === mail.collectionId)) {
        // It waits in a collection that was closed since, or is not theirs any more, where nobody takes it.
        await actFor(mail.collectionId);
        const { count } = await tx.mailMessage.deleteMany({ where: { id, collectionId: mail.collectionId, status: "queued" } });
        if (count > 0) await untell(tx, id, now);
        else onItsWay = true;
      } else {
        onItsWay = true;
      }
    }

    const looked = (await readReports(tx, userId))
      .filter((report) => report.newsMailId === null)
      .map((report) => ({ report, news: newsOf(report, now) }));
    const without = looked.filter(({ report, news }) => !news.since && (news.entries.length > 0 || report.newsMail === "due"));
    await markTold(tx, without, now);
    await settleWithoutNews(tx, without, now);

    const told = looked.filter(({ news }) => news.since);
    if (told.length === 0) return false;
    const reports = told.map(({ report }) => report);
    const oldest = told.reduce((first, one) => (one.news.since! < first.news.since! ? one : first));
    const dueAt = new Date(oldest.news.since!.getTime() + NEWS_WAITS_MS);
    // One mail of theirs at a time: what comes meanwhile waits for the next.
    if (onItsWay || dueAt > now) {
      await write(tx, reports, { state: "due", at: dueAt });
      return false;
    }
    if (!getsMail(person) || collections.length === 0) {
      await markTold(tx, told, now);
      await write(tx, reports, { state: "not_sent", at: now, reason: "no-mails" });
      return false;
    }
    if (!room) {
      await write(tx, reports, { state: "due", at: dayOf(now).until });
      return false;
    }

    const collection = collections.find(({ id }) => id === oldest.report.collectionId) ?? collections[0];
    const message = composeNewsMail({
      reports: told.map(({ report: { id, kind, createdAt, timeZone }, news: { answer, done } }) => ({
        id,
        kind,
        createdAt,
        timeZone,
        answer,
        done,
      })),
      now,
      listUrl: myFeedbackUrl(collection.slug),
      reportUrl: (id) => myFeedbackReportUrl(collection.slug, id),
    });
    await actFor(collection.id);
    const mailId = await enqueueMail(collection.id, { type: TYPE, ...message }, tx);
    if (!mailId) throw new Error("Mail stopped being configured while the news was queued.");
    await markTold(tx, told, now);
    await write(tx, reports, { state: "due", at: now, mailId });
    return true;
  });
}

// ── Between queuing and sending ──

async function personOf(mailId: string): Promise<string | null> {
  const report = await administration.feedbackReport.findFirst({ where: { newsMailId: mailId }, select: { userId: true } });
  return report?.userId ?? null;
}

async function mayGo({ id, collectionId }: QueuedMail, now: Date): Promise<boolean> {
  const userId = await personOf(id);
  const room = await roomToday(now);
  return inTurnFor(async (tx, actFor, administer) => {
    // Before the account's row, which is the order in which an account is deleted and the pass goes.
    const person = userId && (await lockPerson(tx, userId));
    await administer();
    await actFor(collectionId);
    const goes = person ? await stillGoes(tx, { id, userId, person, collectionId, room: room > 0, now }) : false;
    if (!goes) await tx.mailMessage.deleteMany({ where: { id, collectionId } });
    return goes;
  });
}

/** Whether the mail still has something to tell somebody who wants to hear it. If not, that is written down. */
async function stillGoes(
  tx: DbTransaction,
  { id, userId, person, collectionId, room, now }: { id: string; userId: string; person: Person; collectionId: string; room: boolean; now: Date }
): Promise<boolean> {
  const looked = (await readReports(tx, userId))
    .filter((report) => report.newsMailId === id)
    .map((report) => ({ report, news: newsOf(report, now, report.newsMailAt) }));
  await settleWithoutNews(tx, looked.filter(({ news }) => !news.since), now);
  const left = looked.filter(({ news }) => news.since).map(({ report }) => report);
  if (left.length === 0) return false;
  if (!getsMail(person)) {
    await write(tx, left, { state: "not_sent", at: now, reason: "no-mails" });
    return false;
  }
  const theirs = await tx.collection.count({ where: { id: collectionId, ownerId: userId } });
  if (theirs === 0 || !feedbackEnabled()) {
    await untell(tx, id, now);
    return false;
  }
  if (!room) {
    await untell(tx, id, dayOf(now).until);
    return false;
  }
  return true;
}

/** What the mail queue asks and tells about a mail of this type. */
export const feedbackNewsKeeper: MailKeeper = {
  mayGo,
  async ended({ id, collectionId }, now) {
    try {
      const userId = await personOf(id);
      if (!userId) return;
      await inTurnFor(async (tx, actFor, administer) => {
        await lockPerson(tx, userId);
        await administer();
        await actFor(collectionId);
        const mail = await tx.mailMessage.findUnique({ where: { id }, select: MAIL });
        if (mail) await settleEnded(tx, mail, actFor, now);
      });
    } catch (err) {
      logError("[feedback] what became of a mail could not be written down; the next pass does it", err);
    }
  },
};

// ── The switch ──

/** Whether the person wants mail about their reports, or null where there is no such mail to want. */
export async function getFeedbackMailSetting(userId: string): Promise<boolean | null> {
  if (!feedbackEnabled() || !isMailConfigured()) return null;
  const { feedbackMail } = await personDb(userId).user.findUniqueOrThrow({ where: { id: userId }, select: { feedbackMail: true } });
  return feedbackMail;
}

export async function setFeedbackMail(userId: string, on: boolean): Promise<void> {
  await personDb(userId).user.updateMany({ where: { id: userId }, data: { feedbackMail: on } });
}
