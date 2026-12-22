import "server-only";
import { instanceTaskDb } from "../db-handles";
import { queueWorker } from "../platform/jobs";
import type { MailProvider } from "./provider";
import {
  activeMailProvider,
  attemptMail,
  claimNextDueMail,
  enqueueMail,
  requeueStalledMail,
  type QueuedMail,
} from "./messages";

/**
 * In-process worker sending queued mail (#1372; ADR-0018, ADR-0060).
 *
 * The same shape as the offer photo worker: the queue is a table, the worker a queue worker of
 * the job registry (`platform/jobs.ts`) listed in `instrumentation-node.ts`, one message at a
 * time. What it adds is **time**: a failed attempt goes back into the queue with a later
 * `nextAttemptAt`, so the poll is also what brings a retry round when it falls due. On an instance
 * with no provider the pass does nothing and queued rows wait — `enqueueMail` writes none there in the first place.
 */

export const mailWorker = queueWorker<{ mail: QueuedMail; provider: MailProvider }>({
  id: "mail-worker",
  tag: "mail",
  pollEveryMs: 15_000,
  async requeueStalled() {
    const requeued = await requeueStalledMail();
    if (requeued > 0) console.log(`[mail] requeued ${requeued} message(s) left mid-send by a restart`);
  },
  giveBack: async ({ mail }) => void (await requeueStalledMail({ id: mail.id })),
  // Nothing is claimed on an instance with no provider: queued rows wait.
  async claim() {
    const provider = activeMailProvider();
    if (!provider) return null;
    const mail = await claimNextDueMail();
    return mail ? { mail, provider } : null;
  },
  // An attempt that did not send counts as a failed run in the job's timing (#3315).
  async run({ mail, provider }) {
    const outcome = await attemptMail(mail, provider);
    if (outcome === "failed") {
      console.error(`[mail] message ${mail.id} could not be delivered; giving up`);
      return { failed: "Not delivered; the retries ran out." };
    }
    if (outcome === "retry") return { failed: "Not delivered; will try again." };
  },
  queueDepth: () => instanceTaskDb("background_work").mailMessage.count({ where: { status: "queued" } }),
});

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
  message: { subject: string; text: string }
): Promise<string | null> {
  const id = await enqueueMail(collectionId, message);
  if (id) kickMailWorker();
  return id;
}
