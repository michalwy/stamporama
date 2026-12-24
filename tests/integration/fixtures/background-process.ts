import { prisma } from "../owner-db";
import { attemptMail, collectionsWithDueMail } from "../../../src/lib/mail/messages";
import { MailSendError } from "../../../src/lib/mail/provider";
import { mailQueue } from "../../../src/lib/mail/worker";
import { bootJob, periodicJob, startBackgroundJobs, stopBackgroundJobs } from "../../../src/lib/platform/jobs";
import type { LeaseTimes } from "../../../src/lib/platform/lease-keeper";
import { setClaimTimes, sharedQueue } from "../../../src/lib/platform/shared-queue";
import { databaseWakeups } from "../../../src/lib/platform/wakeups";
import { ownLeases } from "./own-leases";

// One process that does background work (#3450), as `background-workers.ts` starts it: the app's own
// registry, leases, claims and mail queue, with a lease of the test's own, the queue narrowed to its
// collection, and a provider that takes its time and tells the test what it was handed. Told to `queue`, it
// queues a message as a request it serves would (#3454).

export interface BackgroundProcessOptions {
  lease: string;
  times: LeaseTimes;
  collectionId: string;
  /** How long the provider takes over a message. */
  sendMs: number;
  pollEveryMs?: number;
  /** A scheduled pass beside the mail, and how long it takes. */
  pass?: { everyMs: number; takesMs: number };
  /** The channel its wakes go over; without one it sends none and hears none. `url` is another way to
   * the database for listening alone. */
  wakeups?: { channel: string; url?: string };
}

export type BackgroundProcessEvent =
  /** It began to work: said by a one-time pass, so once each time the lease is gained. */
  | { event: "works"; at: number }
  | { event: "worked"; at: number }
  | { event: "sending"; id: string; key: string; at: number }
  | { event: "attempted"; id: string; outcome: string; at: number }
  | { event: "pass"; at: number }
  | { event: "passed"; at: number }
  | { event: "queued"; id: string }
  | { event: "stopped" };

const options = JSON.parse(process.argv[2]) as BackgroundProcessOptions;
const say = (event: BackgroundProcessEvent): void => void process.send?.(event);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

setClaimTimes(options.times);

const begins = bootJob({
  id: "begins",
  tag: "test",
  class: "background",
  failure: "failed",
  wait: true,
  async run() {
    say({ event: "works", at: Date.now() });
    await wait(50);
    say({ event: "worked", at: Date.now() });
  },
});

const pass = (options.pass ? [options.pass] : []).map(({ everyMs, takesMs }) =>
  periodicJob({
    id: "pass",
    tag: "test",
    class: "background",
    firstRunAfterMs: 100,
    everyMs,
    failure: "failed",
    async run() {
      say({ event: "pass", at: Date.now() });
      await wait(takesMs);
      say({ event: "passed", at: Date.now() });
    },
  })
);

const mail = sharedQueue(
  {
    ...mailQueue,
    // Other files send mail in the same database at the same time.
    lane: { any: 1 },
    pollEveryMs: options.pollEveryMs ?? 50,
    waiting: collectionsWithDueMail,
    async run(message) {
      const { id } = message;
      const outcome = await attemptMail(message, {
        label: "Fake",
        from: "stamps@example.com",
        async send(outgoing) {
          say({ event: "sending", id, key: outgoing.idempotencyKey ?? "", at: Date.now() });
          await wait(options.sendMs);
          if (outgoing.subject === "refused") throw new MailSendError("Refused.", 403);
          return { id: "provider-1" };
        },
      });
      say({ event: "attempted", id, outcome, at: Date.now() });
    },
  },
  { collectionId: { in: [options.collectionId] } }
);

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

void startBackgroundJobs([begins, ...pass, mail], {
  ...ownLeases(options.lease, options.times),
  wakeups: options.wakeups && databaseWakeups(options.wakeups),
});
