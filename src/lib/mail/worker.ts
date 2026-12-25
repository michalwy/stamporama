import "server-only";
import { instanceTaskDb } from "../db-handles";
import { sharedQueue, type SharedQueueSpec } from "../platform/shared-queue";
import {
  activeMailProvider,
  attemptMail,
  collectionsWithDueMail,
  enqueueMail,
  giveUpMail,
  isBeingSent,
  MAIL_CLASSES,
  mailBeingSent,
  putMailBack,
  standingMail,
  takeNextMail,
  type MailToQueue,
  type QueuedMail,
} from "./messages";
import { LoggableError } from "../platform/error-text";
import { logError } from "../platform/server-log";

/**
 * Sending queued mail (#1372; ADR-0018, ADR-0060): the queue is `mail_message`, and every process that
 * does background work takes messages from it (#3538, `platform/shared-queue.ts`).
 *
 * **One message at a time in the whole installation** (ADR-0097 decision 3): all of it goes through one
 * account at the provider, whoever it is for. For the same reason mail about feedback is taken last (#3643).
 *
 * What this queue adds is **time**: a failed attempt goes back into the queue with a later
 * `nextAttemptAt`, so the poll is also what brings a retry round when it falls due. In a process with no
 * provider nothing is taken and queued rows wait — `enqueueMail` writes none there in the first place.
 */

export const mailQueue: SharedQueueSpec<QueuedMail> = {
  id: "mail-worker",
  tag: "mail",
  pollEveryMs: 15_000,
  classes: MAIL_CLASSES,
  slots: { any: 1 },
  lane: { any: 1, of: "installation" },
  waiting: async (only) => (activeMailProvider() ? collectionsWithDueMail(only) : []),
  standing: standingMail,
  take: takeNextMail,
  idOf: ({ id }) => id,
  goesOn: isBeingSent,
  running: async (only) => (await mailBeingSent(only)).map(({ id, collectionId }) => ({ job: id, collectionId })),
  putBack: putMailBack,
  giveUp: giveUpMail,
  // An attempt that did not send counts as a failed run in the job's timing (#3315).
  async run(mail, held) {
    const provider = activeMailProvider();
    // Its claim has ended, or ends now: the message goes back in the queue by that.
    if (!provider || !held()) return;
    const outcome = await attemptMail(mail, provider);
    if (outcome === "failed") {
      logError(`[mail] message ${mail.id} could not be delivered; giving up`);
      return { failedBy: new LoggableError("Not delivered; the retries ran out.") };
    }
    if (outcome === "retry") return { failedBy: new LoggableError("Not delivered; will try again.") };
  },
  queueDepth: () => instanceTaskDb("background_work").mailMessage.count({ where: { status: "queued" } }),
};

export const mailWorker = sharedQueue(mailQueue);

/** Nudge the worker after queuing, so a message goes now rather than on the next poll. */
export function kickMailWorker(): void {
  mailWorker.kick();
}

/**
 * Queue a message to the collection owner and nudge the worker. Returns null — and queues nothing —
 * when the instance has no mail provider.
 */
export async function queueMail(
  collectionId: string,
  message: MailToQueue
): Promise<string | null> {
  const id = await enqueueMail(collectionId, message);
  if (id) kickMailWorker();
  return id;
}
