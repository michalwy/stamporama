import { attemptMail, claimNextDueMail, requeueStalledMail } from "../../../src/lib/mail/messages";
import { MailSendError } from "../../../src/lib/mail/provider";
import { queueWorker, startBackgroundJobs, stopBackgroundJobs } from "../../../src/lib/platform/jobs";
import type { LeaseTimes } from "../../../src/lib/platform/lease-keeper";
import { leaseStore } from "../../../src/lib/platform/leases";

// One process that does background work (#3450), as `background-lease.test.ts` starts it: the app's
// own registry, lease and mail queue, with a lease of the test's own, the queue narrowed to its
// collection, and a provider that takes its time and tells the test what it was handed.

export interface BackgroundProcessOptions {
  lease: string;
  times: LeaseTimes;
  collectionId: string;
  /** How long the provider takes over a message. */
  sendMs: number;
}

export type BackgroundProcessEvent =
  /** The lease was gained: the worker put back what it found `sending`. */
  | { event: "gained"; requeued: number }
  | { event: "sending"; id: string; key: string }
  | { event: "attempted"; id: string; outcome: string }
  | { event: "stopped" };

const options = JSON.parse(process.argv[2]) as BackgroundProcessOptions;
const only = { collectionId: options.collectionId };
const say = (event: BackgroundProcessEvent): void => void process.send?.(event);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const mail = queueWorker<string>({
  id: "mail-worker",
  tag: "mail",
  pollEveryMs: 50,
  requeueStalled: async () => say({ event: "gained", requeued: await requeueStalledMail(only) }),
  giveBack: async (id) => void (await requeueStalledMail({ id })),
  claim: () => claimNextDueMail(new Date(), only),
  async run(id) {
    const outcome = await attemptMail(id, {
      label: "Fake",
      from: "stamps@example.com",
      async send(message) {
        say({ event: "sending", id, key: message.idempotencyKey ?? "" });
        await wait(options.sendMs);
        if (message.subject === "refused") throw new MailSendError("Refused.", 403);
        return { id: "provider-1" };
      },
    });
    say({ event: "attempted", id, outcome });
  },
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
  store: leaseStore(options.lease, { lastsMs: options.times.lastsMs }),
  times: options.times,
});
