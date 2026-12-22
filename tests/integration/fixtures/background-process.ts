import { prisma } from "../../../src/lib/db";
import { attemptMail, claimNextDueMail, requeueStalledMail, type QueuedMail } from "../../../src/lib/mail/messages";
import { MailSendError } from "../../../src/lib/mail/provider";
import { queueWorker, startBackgroundJobs, stopBackgroundJobs } from "../../../src/lib/platform/jobs";
import type { LeaseTimes } from "../../../src/lib/platform/lease-keeper";
import { backgroundWorkLeases } from "../../../src/lib/platform/leases";
import { databaseWakeups } from "../../../src/lib/platform/wakeups";

// One process that does background work (#3450), as `background-workers.ts` starts it: the app's own
// registry, lease and mail queue, with a lease of the test's own, the queue narrowed to its collection,
// and a provider that takes its time and tells the test what it was handed. Told to `queue`, it queues
// a message as a request it serves would (#3454).

export interface BackgroundProcessOptions {
  lease: string;
  times: LeaseTimes;
  collectionId: string;
  /** How long the provider takes over a message. */
  sendMs: number;
  pollEveryMs?: number;
  /** The channel its wakes go over; without one it sends none and hears none. `url` is another way to
   * the database for listening alone. */
  wakeups?: { channel: string; url?: string };
}

export type BackgroundProcessEvent =
  /** The lease was gained: the worker put back what it found `sending`. */
  | { event: "gained"; requeued: number }
  | { event: "sending"; id: string; key: string }
  | { event: "attempted"; id: string; outcome: string }
  | { event: "queued"; id: string }
  | { event: "stopped" };

const options = JSON.parse(process.argv[2]) as BackgroundProcessOptions;
const only = { collectionId: options.collectionId };
const say = (event: BackgroundProcessEvent): void => void process.send?.(event);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const mail = queueWorker<QueuedMail>({
  id: "mail-worker",
  tag: "mail",
  pollEveryMs: options.pollEveryMs ?? 50,
  requeueStalled: async () => say({ event: "gained", requeued: await requeueStalledMail(only) }),
  giveBack: async ({ id }) => void (await requeueStalledMail({ id })),
  claim: () => claimNextDueMail(new Date(), only),
  async run(message) {
    const { id } = message;
    const outcome = await attemptMail(message, {
      label: "Fake",
      from: "stamps@example.com",
      async send(outgoing) {
        say({ event: "sending", id, key: outgoing.idempotencyKey ?? "" });
        await wait(options.sendMs);
        if (outgoing.subject === "refused") throw new MailSendError("Refused.", 403);
        return { id: "provider-1" };
      },
    });
    say({ event: "attempted", id, outcome });
  },
});

process.on("message", async () => {
  const data = { collectionId: options.collectionId, subject: "queued", text: "t" };
  const { id } = await prisma.mailMessage.create({ data });
  mail.kick();
  say({ event: "queued", id });
});

process.once("SIGTERM", () => {
  void stopBackgroundJobs(300).then(() => {
    say({ event: "stopped" });
    process.disconnect?.();
    process.exit(0);
  });
});
// The test is gone, and nobody would stop this process any more.
process.once("disconnect", () => process.exit(0));

void startBackgroundJobs([mail], {
  ...backgroundWorkLeases(options.lease, { lastsMs: options.times.lastsMs }),
  times: options.times,
  wakeups: options.wakeups && databaseWakeups(options.wakeups),
});
