import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { NO_ADDRESS_MESSAGE, isPlaceholderAddress } from "../auth-placeholder-address";
import { assertCollectionOwner } from "../collection-owner";
import { prisma, type DbTransaction } from "../db";
import { CLOSED_TOO, collectionDb, instanceTaskDb } from "../db-handles";
import { PRIORITY_OF, type JobClass } from "../platform/job-classes";
import type { Asked, Narrowing, Taking } from "../platform/shared-queue";
import { together, type Waiting } from "../platform/turns";
import { readMailConfig, summarizeMailConfig, type MailConfigSummary } from "./config";
import { LAST_IN_LINE, TYPE_OF_A_MESSAGE_WITHOUT_ONE, type MailType } from "./attempt-rules";
import { recordMailAttempt } from "./attempts";
import { keeperOf } from "./keepers";
import { NoAddressError, failureOf, mailErrorMessage, type AcceptedMail, type MailProvider, type OutgoingMail } from "./provider";
import { nextMailAttemptAt } from "./retry-rules";
import { mailProviderFor } from "./select";

/**
 * Mail to the collector: the queue the worker drains, the test message, and what Settings → Email
 * and the notification centre read (#1372; ADR-0060).
 *
 * The recipient is never an argument. Mail only goes to the collection owner's own account address,
 * read at the moment of sending — there is no second address to keep in step, and changing where
 * mail arrives is changing the account's address.
 *
 * Which message comes next is asked across collections, as background work; everything done with it is
 * done acting for its collection (#3462). So a message is passed about with its collection.
 *
 * An account can be without one while its people come from an external provider (#3479). Mail for it
 * fails with the reason, like mail a provider refused, and is tried again on the same schedule: the
 * address is back once its person signs in.
 */
async function sendToOwner(provider: MailProvider, mail: OutgoingMail): Promise<AcceptedMail> {
  if (isPlaceholderAddress(mail.to)) throw new NoAddressError(NO_ADDRESS_MESSAGE);
  return provider.send(mail);
}

/** A message, and the collection to act for when anything is done with it. */
export interface QueuedMail {
  id: string;
  collectionId: string;
}

/** What a feature hands over to be sent. */
export interface MailToQueue {
  type: MailType;
  subject: string;
  text: string;
}

/** The provider this instance was deployed with, or null when it sends no mail. */
export function activeMailProvider(): MailProvider | null {
  return mailProviderFor(readMailConfig());
}

/** Whether this instance can send mail at all — what a feature that sends mail asks before it can
 * be switched on. */
export function isMailConfigured(): boolean {
  return readMailConfig().state === "ready";
}

/**
 * Put a message in the queue, or return null without writing anything when the instance has no
 * mail provider — nothing tries to send on an instance that cannot. Callers kick the worker
 * (`kickMailWorker`) or use `queueMail`, which does both.
 *
 * `db` lets a feature queue inside its own transaction, so the message and whatever records that it
 * was sent are written together or not at all (#1373's once-a-day claim).
 */
export async function enqueueMail(
  collectionId: string,
  message: MailToQueue,
  db: DbTransaction = collectionDb(collectionId)
): Promise<string | null> {
  if (!isMailConfigured()) return null;
  const row = await db.mailMessage.create({
    data: { collectionId, type: message.type, subject: message.subject, text: message.text },
    select: { id: true },
  });
  return row.id;
}

/**
 * What class the messages of a type have. All of them go through one account, whose allowance for a day can run
 * out, so mail about feedback is taken after whatever else is due (#3643). A class that is held back for half a
 * day is raised, as in every queue; nothing else is.
 */
const classOfType = (type: string | null): JobClass => (type === LAST_IN_LINE ? "housekeeping" : "soon");
export const MAIL_CLASSES: readonly JobClass[] = ["soon", "housekeeping"];

/** The messages of a class. One without a type is a reminder. */
const ofClass = (jobClass: JobClass): Prisma.MailMessageWhereInput =>
  jobClass === classOfType(LAST_IN_LINE) ? { type: LAST_IN_LINE } : { OR: [{ type: null }, { type: { not: LAST_IN_LINE } }] };

/** The collections with messages due, how many of which class, and since when. */
export async function collectionsWithDueMail(only: Narrowing): Promise<Waiting[]> {
  const rows = await instanceTaskDb("background_work").mailMessage.groupBy({
    by: ["collectionId", "type"],
    where: { status: "queued", nextAttemptAt: { lte: new Date() }, ...only },
    _count: { _all: true },
    _min: { nextAttemptAt: true },
  });
  return together(
    rows.map(({ collectionId, type, _count, _min }) => ({
      collectionId,
      class: classOfType(type),
      jobs: _count._all,
      since: _min.nextAttemptAt!,
    }))
  );
}

/** The messages that wait, as jobs that stand in the queue (`platform/shared-queue.ts`). One that was tried is
 * put off until its next attempt; without a provider all of them are on hold. One queued for a time that has
 * not come is not there yet. */
export const standingMail = (now: Date) => Prisma.sql`
  SELECT "collectionId", "id",
         CASE WHEN "type" = ${LAST_IN_LINE} THEN ${PRIORITY_OF[classOfType(LAST_IN_LINE)]}::int
              ELSE ${PRIORITY_OF.soon}::int END AS "priority",
         0 AS "behind", "nextAttemptAt" AS "turn",
         "createdAt" AS "queuedAt", "nextAttemptAt" AS "since", "attempts",
         ${activeMailProvider() === null} OR "nextAttemptAt" > ${now} AS "later",
         CASE WHEN "nextAttemptAt" > ${now} THEN "nextAttemptAt" END AS "until"
  FROM "mail_message"
  WHERE "status" = 'queued' AND ("nextAttemptAt" <= ${now} OR "attempts" > 0)`;

/** Take the collection's message of a class that has been due longest for one attempt, or null when none is due. */
export async function takeNextMail(
  tx: DbTransaction,
  collectionId: string,
  { class: jobClass, now }: Taking
): Promise<(QueuedMail & Asked) | null> {
  if (!MAIL_CLASSES.includes(jobClass)) return null;
  const next = await tx.mailMessage.findFirst({
    where: { collectionId, status: "queued", nextAttemptAt: { lte: now }, ...ofClass(jobClass) },
    orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
    select: { id: true, collectionId: true, createdAt: true, attempts: true },
  });
  if (!next) return null;
  const { count } = await tx.mailMessage.updateMany({
    where: { id: next.id, status: "queued" },
    data: { status: "sending", attempts: { increment: 1 } },
  });
  const { createdAt: queuedAt, attempts, ...mail } = next;
  return count === 1 ? { ...mail, queuedAt, attempts: attempts + 1 } : null;
}

/** The messages that say they are being sent. */
export function mailBeingSent(only: Narrowing): Promise<QueuedMail[]> {
  return instanceTaskDb("background_work").mailMessage.findMany({
    where: { status: "sending", ...only },
    select: { id: true, collectionId: true },
  });
}

/** Does the message say that it is being sent? */
export async function isBeingSent({ id, collectionId }: QueuedMail): Promise<boolean> {
  return (await collectionDb(collectionId).mailMessage.count({ where: { id, status: "sending" } })) > 0;
}

/** Put a message nobody sends any more back in the queue, giving the attempt back so that it is repeated
 * under the same idempotency key. */
export async function putMailBack(db: Pick<DbTransaction, "mailMessage">, id: string): Promise<boolean> {
  const { count } = await db.mailMessage.updateMany({
    where: { id, status: "sending" },
    data: { status: "queued", attempts: { decrement: 1 } },
  });
  return count === 1;
}

export const MAIL_STOPPED_THE_APP_TEXT =
  "Sending this message stopped the app more than once, so it is not tried again.";

/** End a message that stopped every process that sent it, which the notification centre reports. It may have gone
 * out all the same, as when the provider does not answer. */
export async function giveUpMail(tx: DbTransaction, id: string): Promise<boolean> {
  const { count } = await tx.mailMessage.updateMany({
    where: { id, status: "sending" },
    data: { status: "failed", failedAt: new Date(), lastError: MAIL_STOPPED_THE_APP_TEXT, lastFailure: "no-answer" },
  });
  return count === 1;
}

/**
 * One attempt at a message that was taken for it. A failure puts it back in the queue for later, or —
 * once the schedule has run out — marks it `failed`, which is what the notification centre reports. Never
 * throws for a refused or unreachable provider; that is an ordinary outcome recorded on the row.
 *
 * **Safe when two processes attempt one message** (#3450): one that stalled long enough to lose it may
 * come back in the middle of an attempt another process has since taken over. A message no longer
 * `sending` is not sent (`superseded`); both attempts carry one idempotency key; that it was sent is
 * always recorded, and a late failure is recorded only while the message is still being sent, so it
 * never puts a message that went out back in the queue.
 *
 * Nothing is sent for a closed collection (#3485). What became of a message that was on its way when the
 * collection was closed is recorded all the same, or it would go out again after a restore.
 *
 * Each attempt the provider was asked about leaves a line (#3628), **after** the outcome is stored and apart
 * from it: a failure to store the outcome puts the message back, and one to write the line must not.
 *
 * A type that has a keeper (`keepers.ts`) asks it before the provider is, and tells it once the message has
 * ended. What the keeper took back is `withdrawn`: it has gone from the queue, and nobody was asked.
 */
export async function attemptMail(
  { id, collectionId }: QueuedMail,
  provider: MailProvider,
  now: () => Date = () => new Date()
): Promise<"sent" | "retry" | "failed" | "superseded" | "withdrawn"> {
  const db = collectionDb(collectionId);
  const row = await db.mailMessage.findUniqueOrThrow({
    where: { id },
    select: {
      status: true,
      type: true,
      subject: true,
      text: true,
      attempts: true,
      collection: { select: { owner: { select: { email: true } } } },
    },
  });
  if (row.status !== "sending") return "superseded";
  const keeper = keeperOf(row.type);
  if (keeper && !(await keeper.mayGo({ id, collectionId }, now()))) return "withdrawn";
  const to = row.collection.owner.email;

  const record = collectionDb(collectionId, CLOSED_TOO);
  const line = { collectionId, type: row.type ?? TYPE_OF_A_MESSAGE_WITHOUT_ONE };
  let accepted: AcceptedMail;
  try {
    accepted = await sendToOwner(provider, {
      to,
      subject: row.subject,
      text: row.text,
      // Per attempt, not per message: a provider may remember a refused request under its key, and
      // a retry after the operator fixed the sender must be a new request. An attempt that
      // was cut off hands its number back (`putMailBack`), so it is repeated under the same name.
      idempotencyKey: `mail-${id}-${row.attempts}`,
    });
  } catch (err) {
    const lastError = mailErrorMessage(err);
    const at = now();
    const next = nextMailAttemptAt(row.attempts, at);
    const failure = failureOf(err);
    const why = { lastError, lastFailure: failure?.reason ?? null };
    const { count } = await record.mailMessage.updateMany({
      where: { id, status: "sending" },
      data: next ? { status: "queued", nextAttemptAt: next, ...why } : { status: "failed", failedAt: at, ...why },
    });
    if (failure) {
      const { reason, usedToday } = failure;
      // Another process has the message: its attempt is the one that follows, or has followed.
      const anotherAttempt = count === 0 || next !== null;
      await recordMailAttempt({ ...line, at, failure: { reason, anotherAttempt }, usedToday });
    }
    if (count === 0) return "superseded";
    if (next) return "retry";
    await keeper?.ended({ id, collectionId }, at);
    return "failed";
  }

  // It went out, whatever another process has made of the row meanwhile.
  const sentAt = now();
  try {
    await record.mailMessage.update({
      where: { id },
      data: { status: "sent", sentAt, sentTo: to, providerMessageId: accepted.id, failedAt: null },
    });
  } catch (err) {
    // Not a failed attempt: repeated under the same key, which the provider answers without a
    // second message. While the database cannot be reached the row waits as it is, for its claim to end.
    await putMailBack(record, id);
    throw err;
  }
  await recordMailAttempt({ ...line, at: sentAt, failure: null, usedToday: accepted.usedToday ?? null });
  await keeper?.ended({ id, collectionId }, sentAt);
  return "sent";
}

/**
 * Send the test message now, not through the queue, so its result — delivered, or the provider's
 * own error — is the answer to the button that asked for it. It is never repeated, and leaves a line like
 * every attempt (#3628).
 */
export async function sendTestMail(
  ownerId: string,
  collectionId: string
): Promise<{ status: "sent"; to: string } | { status: "error"; message: string }> {
  await assertCollectionOwner(ownerId, collectionId);
  const provider = activeMailProvider();
  if (!provider) return { status: "error", message: "Mail is not set up on this instance." };

  const owner = await prisma.user.findUniqueOrThrow({ where: { id: ownerId }, select: { email: true } });
  const line = { collectionId, type: "test-message" satisfies MailType };
  let accepted: AcceptedMail;
  try {
    accepted = await sendToOwner(provider, {
      to: owner.email,
      subject: "Stamporama test message",
      text:
        "This is a test message from your Stamporama instance.\n\n" +
        `It was sent through ${provider.label} from ${provider.from}. If it reached you, mail from ` +
        "this instance arrives here.\n",
    });
  } catch (err) {
    const failure = failureOf(err);
    if (failure) {
      const { reason, usedToday } = failure;
      await recordMailAttempt({ ...line, at: new Date(), failure: { reason, anotherAttempt: false }, usedToday });
    }
    return { status: "error", message: mailErrorMessage(err) };
  }
  await recordMailAttempt({ ...line, at: new Date(), failure: null, usedToday: accepted.usedToday ?? null });
  return { status: "sent", to: owner.email };
}

/** A message on Settings → Email that has not arrived: still being retried, or given up on. */
export interface UndeliveredMail {
  id: string;
  subject: string;
  status: "queued" | "sending" | "failed";
  attempts: number;
  lastError: string | null;
  createdAt: string;
  failedAt: string | null;
  nextAttemptAt: string | null;
}

export interface MailSettings {
  config: MailConfigSummary;
  /** Where mail goes: the owner's account address. `null` while the account has none (#3479). */
  recipient: string | null;
  /** Most recent first. Retrying ones, and failed ones from the last {@link UNDELIVERED_DAYS} days. */
  undelivered: UndeliveredMail[];
  /** Failed messages the notification centre is still reporting; opening the page clears them. */
  unseenFailures: number;
}

/** How far back Settings → Email lists messages that were given up on. */
export const UNDELIVERED_DAYS = 30;

export async function getMailSettings(
  ownerId: string,
  collectionId: string,
  now: Date = new Date()
): Promise<MailSettings> {
  await assertCollectionOwner(ownerId, collectionId);
  const since = new Date(now.getTime() - UNDELIVERED_DAYS * 86_400_000);
  const { owner, rows, unseenFailures } = await collectionDb(collectionId).$transaction(async (tx) => ({
    owner: await tx.user.findUniqueOrThrow({ where: { id: ownerId }, select: { email: true } }),
    rows: await tx.mailMessage.findMany({
      where: {
        collectionId,
        OR: [
          // Queued for its first attempt is not undelivered yet — only one that has already failed.
          { status: { in: ["queued", "sending"] }, attempts: { gt: 0 }, lastError: { not: null } },
          { status: "failed", failedAt: { gte: since } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    unseenFailures: await tx.mailMessage.count({ where: { collectionId, status: "failed", seenAt: null } }),
  }));

  return {
    config: summarizeMailConfig(readMailConfig()),
    recipient: isPlaceholderAddress(owner.email) ? null : owner.email,
    undelivered: rows.map((row) => ({
      id: row.id,
      subject: row.subject,
      status: row.status as UndeliveredMail["status"],
      attempts: row.attempts,
      lastError: row.lastError,
      createdAt: row.createdAt.toISOString(),
      failedAt: row.failedAt?.toISOString() ?? null,
      nextAttemptAt: row.status === "failed" ? null : row.nextAttemptAt.toISOString(),
    })),
    unseenFailures,
  };
}

/** Opening Settings → Email is reading the notification: every failed message of this collection
 * leaves the notification centre. The rows stay on the page. A no-op when there is nothing unseen. */
export async function markFailedMailSeen(ownerId: string, collectionId: string): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  const result = await collectionDb(collectionId).mailMessage.updateMany({
    where: { collectionId, status: "failed", seenAt: null },
    data: { seenAt: new Date() },
  });
  return result.count;
}

/** Failed messages the collector has not seen yet, for the notification centre. */
export async function unseenFailedMail(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<{
  total: number;
  messages: { id: string; subject: string; lastError: string | null; failedAt: Date | null }[];
}> {
  await assertCollectionOwner(ownerId, collectionId);
  const where = { collectionId, status: "failed", seenAt: null };
  return collectionDb(collectionId).$transaction(async (tx) => ({
    total: await tx.mailMessage.count({ where }),
    messages: await tx.mailMessage.findMany({
      where,
      orderBy: { failedAt: "desc" },
      take: limit,
      select: { id: true, subject: true, lastError: true, failedAt: true },
    }),
  }));
}
