import "server-only";
import { randomUUID } from "node:crypto";
import { CLOSED_TOO, collectionDb, instanceTaskDb } from "../db-handles";
import { MAIL_ATTEMPT_RETENTION_MS, toTheMinute, type MailFailure } from "./attempt-rules";
import { logError } from "../platform/server-log";

/**
 * One line for each attempt to hand a mail to the provider (#3628; ADR-0060): how many mails of which type a
 * collection sent, and how many were refused, for whoever runs the installation to count. What a line may
 * say, and what never, is in `attempt-rules.ts`.
 */
export interface MailAttemptLine {
  collectionId: string;
  /** One of `MAIL_TYPES`; a string because it is read back from the message, which a later release may have queued. */
  type: string;
  at: Date;
  /** Null when the provider accepted the mail. */
  failure: { reason: MailFailure; anotherAttempt: boolean } | null;
  /** How much of the day's allowance the provider says is used, where its answer says it. */
  usedToday: number | null;
}

/** A line is not worth waiting for: the next mail, or the person at the test button, would wait too. */
const LIMITS = { maxWait: 5_000, timeout: 5_000 } as const;

/**
 * Write the line down. **Never throws**: the mail has gone out or not by now and its outcome is stored, so a
 * line that cannot be written is an error in the log and nothing else. Also for a collection that was closed
 * while the mail was on its way.
 */
export async function recordMailAttempt({ collectionId, type, at, failure, usedToday }: MailAttemptLine): Promise<void> {
  try {
    await collectionDb(collectionId, CLOSED_TOO).$transaction(
      (tx) =>
        tx.mailAttempt.create({
          data: {
            // Random, unlike a cuid, which holds the moment it was made.
            id: randomUUID(),
            at: toTheMinute(at),
            type,
            collectionId,
            outcome: failure ? "failed" : "sent",
            reason: failure?.reason ?? null,
            anotherAttempt: failure?.anotherAttempt ?? null,
            usedToday,
          },
        }),
      LIMITS
    );
  } catch (err) {
    logError("[mail] an attempt could not be written down; the mail itself is not affected", err);
  }
}

/** Delete the lines older than the retention period, those of closed collections too. Answers how many. */
export async function pruneMailAttempts(now: Date = new Date()): Promise<number> {
  const old = { at: { lt: new Date(now.getTime() - MAIL_ATTEMPT_RETENTION_MS) } };
  const collections = await instanceTaskDb("background_work", CLOSED_TOO).mailAttempt.groupBy({
    by: ["collectionId"],
    where: old,
  });
  let deleted = 0;
  for (const { collectionId } of collections) {
    const { count } = await collectionDb(collectionId, CLOSED_TOO).mailAttempt.deleteMany({
      where: { collectionId, ...old },
    });
    deleted += count;
  }
  return deleted;
}
