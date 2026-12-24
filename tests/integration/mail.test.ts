import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import { getActionItems } from "../../src/lib/action-items";
import {
  attemptMail,
  enqueueMail,
  getMailSettings,
  markFailedMailSeen,
  sendTestMail,
} from "../../src/lib/mail/messages";
import { mailQueue } from "../../src/lib/mail/worker";
import { MailSendError, type MailProvider, type OutgoingMail } from "../../src/lib/mail/provider";
import { MAIL_MAX_ATTEMPTS } from "../../src/lib/mail/retry-rules";
import { NO_ADDRESS_MESSAGE, placeholderAddress } from "../../src/lib/auth-placeholder-address";
import { jobAlone, putJobsBack, takeJob } from "./fixtures/queue-by-hand";

// Mail to the collector (#1372): the queue, its retries and the notification the last failure
// raises. The provider is a stand-in that records what it was handed — the Resend transport has its
// own unit tests, and nothing here should reach the network.

const ENV = {
  STAMPORAMA_MAIL_PROVIDER: "resend",
  STAMPORAMA_RESEND_API_KEY: "re_test",
  STAMPORAMA_RESEND_FROM: "stamps@example.com",
};

function fakeProvider(outcomes: ("ok" | "fail")[]): MailProvider & { sent: OutgoingMail[] } {
  const sent: OutgoingMail[] = [];
  let i = 0;
  return {
    label: "Fake",
    from: "stamps@example.com",
    sent,
    async send(mail) {
      sent.push(mail);
      const outcome = outcomes[Math.min(i++, outcomes.length - 1)];
      if (outcome === "fail") throw new MailSendError("Resend refused the message: The domain is not verified.", 403);
      return { id: `provider-${sent.length}` };
    },
  };
}

describe("mail to the collector (#1372)", () => {
  let userId: string;
  let email: string;
  let collectionId: string;
  let otherUserId: string;
  const saved: Record<string, string | undefined> = {};

  before(async () => {
    const ts = Date.now();
    userId = `test-user-mail-${ts}`;
    email = `test-mail-${ts}@example.com`;
    otherUserId = `test-user-mail-other-${ts}`;
    for (const [id, address] of [
      [userId, email],
      [otherUserId, `test-mail-other-${ts}@example.com`],
    ]) {
      await prisma.user.create({
        data: { id, name: id, email: address, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
      });
    }
    const col = await prisma.collection.create({
      data: { slug: `col-mail-${ts}`, name: `Collection mail-${ts}`, baseCurrency: "EUR", ownerId: userId },
    });
    collectionId = col.id;
    for (const key of Object.keys(ENV)) saved[key] = process.env[key];
  });

  beforeEach(async () => {
    Object.assign(process.env, ENV);
    await prisma.mailMessage.deleteMany({ where: { collectionId } });
  });

  after(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  /** Take the message that is due first, as the worker does. */
  const take = (now = new Date()) => takeJob(mailQueue, collectionId, { now });
  /** Put what is being sent back in the queue, as when the process that sent it is gone. */
  const putBack = (job?: string) => putJobsBack(mailQueue, { collectionId, job });

  /** Take and attempt everything due at `now` for this collection. */
  async function pass(provider: MailProvider, now: Date) {
    const outcomes: string[] = [];
    for (;;) {
      const mail = await take(now);
      if (!mail) return outcomes;
      outcomes.push(await attemptMail(mail, provider, () => now));
    }
  }

  async function undeliveredGroup() {
    const items = await getActionItems(userId, collectionId);
    return items.groups.find((g) => g.id === "mail-undelivered");
  }

  it("queues nothing on an instance without a provider", async () => {
    delete process.env.STAMPORAMA_MAIL_PROVIDER;
    const id = await enqueueMail(collectionId, { type: "auction-reminder", subject: "Closing today", text: "…" });
    assert.equal(id, null);
    assert.equal(await prisma.mailMessage.count({ where: { collectionId } }), 0);
    const settings = await getMailSettings(userId, collectionId);
    assert.deepEqual(settings.config, { state: "off" });
  });

  it("sends to the owner's own address and raises nothing", async () => {
    const id = await enqueueMail(collectionId, { type: "auction-reminder", subject: "Closing today", text: "Three lots." });
    assert.ok(id);
    const provider = fakeProvider(["ok"]);
    assert.deepEqual(await pass(provider, new Date()), ["sent"]);
    assert.equal(provider.sent[0].to, email);
    const row = await prisma.mailMessage.findUniqueOrThrow({ where: { id } });
    assert.equal(row.status, "sent");
    assert.equal(row.sentTo, email);
    assert.equal(row.providerMessageId, "provider-1");
    assert.equal(await undeliveredGroup(), undefined);
  });

  it("sends nothing to an account whose address has passed to somebody else, and says why (#3479)", async () => {
    await prisma.user.update({ where: { id: userId }, data: { email: placeholderAddress(userId) } });
    try {
      const id = await enqueueMail(collectionId, { type: "auction-reminder", subject: "Closing today", text: "Three lots." });
      const provider = fakeProvider(["ok"]);
      const t0 = new Date();
      assert.deepEqual(await pass(provider, t0), ["retry"]);
      assert.equal(provider.sent.length, 0);
      const waiting = await prisma.mailMessage.findUniqueOrThrow({ where: { id: id! } });
      assert.equal(waiting.lastError, NO_ADDRESS_MESSAGE);
      assert.equal((await getMailSettings(userId, collectionId)).recipient, null);
      const test = await sendTestMail(userId, collectionId);
      assert.deepEqual(test, { status: "error", message: NO_ADDRESS_MESSAGE });

      // The person signs in with the address they have now, and what waited goes there.
      await prisma.user.update({ where: { id: userId }, data: { email } });
      assert.deepEqual(await pass(provider, new Date(t0.getTime() + 61_000)), ["sent"]);
      assert.equal(provider.sent[0].to, email);
    } finally {
      await prisma.user.update({ where: { id: userId }, data: { email } });
    }
  });

  it("retries a failure later, and a success on a retry raises no notification", async () => {
    const id = await enqueueMail(collectionId, { type: "auction-reminder", subject: "Closing today", text: "…" });
    const provider = fakeProvider(["fail", "ok"]);
    const t0 = new Date();
    assert.deepEqual(await pass(provider, t0), ["retry"]);

    const waiting = await prisma.mailMessage.findUniqueOrThrow({ where: { id: id! } });
    assert.equal(waiting.status, "queued");
    assert.equal(waiting.attempts, 1);
    assert.equal(waiting.nextAttemptAt.getTime(), t0.getTime() + 60_000);
    assert.match(waiting.lastError ?? "", /not verified/);

    // Not due yet: a pass a moment later leaves it alone.
    assert.deepEqual(await pass(provider, new Date(t0.getTime() + 30_000)), []);
    // Listed on the tab as still being tried, but not in the notification centre.
    const settings = await getMailSettings(userId, collectionId);
    assert.equal(settings.undelivered.length, 1);
    assert.equal(settings.undelivered[0].status, "queued");
    assert.equal(await undeliveredGroup(), undefined);

    assert.deepEqual(await pass(provider, new Date(t0.getTime() + 61_000)), ["sent"]);
    assert.equal((await prisma.mailMessage.findUniqueOrThrow({ where: { id: id! } })).status, "sent");
    // Each attempt is named separately to the provider.
    assert.deepEqual(
      provider.sent.map((m) => m.idempotencyKey),
      [`mail-${id}-1`, `mail-${id}-2`]
    );
    assert.equal(await undeliveredGroup(), undefined);
    assert.equal((await getMailSettings(userId, collectionId)).undelivered.length, 0);
  });

  it("gives up after the last attempt and reports it until Settings → Email is opened", async () => {
    const id = await enqueueMail(collectionId, { type: "auction-reminder", subject: "Closing today", text: "…" });
    const provider = fakeProvider(["fail"]);
    let now = new Date();
    const outcomes: string[] = [];
    for (let i = 0; i < MAIL_MAX_ATTEMPTS; i++) {
      outcomes.push(...(await pass(provider, now)));
      const row = await prisma.mailMessage.findUniqueOrThrow({ where: { id: id! } });
      now = new Date(row.nextAttemptAt.getTime() + 1);
    }
    assert.deepEqual(outcomes, [...Array(MAIL_MAX_ATTEMPTS - 1).fill("retry"), "failed"]);
    const row = await prisma.mailMessage.findUniqueOrThrow({ where: { id: id! } });
    assert.equal(row.status, "failed");
    assert.equal(row.attempts, MAIL_MAX_ATTEMPTS);
    assert.ok(row.failedAt);

    const group = await undeliveredGroup();
    assert.ok(group, "the final failure is in the notification centre");
    assert.equal(group.severity, "warning");
    assert.equal(group.count, 1);
    assert.equal(group.href, "settings?tab=email");
    assert.equal(group.items[0].label, "Closing today");
    assert.match(group.items[0].detail ?? "", /not verified/);

    const settings = await getMailSettings(userId, collectionId);
    assert.equal(settings.unseenFailures, 1);
    assert.equal(settings.undelivered[0].status, "failed");

    assert.equal(await markFailedMailSeen(userId, collectionId), 1);
    assert.equal(await undeliveredGroup(), undefined, "opening the tab reads it");
    const after = await getMailSettings(userId, collectionId);
    assert.equal(after.unseenFailures, 0);
    assert.equal(after.undelivered.length, 1, "the tab still lists it");
    assert.equal(await markFailedMailSeen(userId, collectionId), 0);
  });

  it("puts back the message a stopping process had in hand, and leaves one already sent (#3447)", async () => {
    const id = (await enqueueMail(collectionId, { type: "auction-reminder", subject: "s", text: "t" }))!;
    assert.deepEqual(jobAlone(await take()), { id, collectionId });
    assert.equal(await mailQueue.goesOn({ id, collectionId }), true);
    assert.equal(await putBack(id), 1);
    const row = await prisma.mailMessage.findUniqueOrThrow({ where: { id } });
    assert.equal(row.status, "queued");
    assert.equal(row.attempts, 0, "so it is repeated under the same idempotency key");
    await pass(fakeProvider(["ok"]), new Date());
    assert.equal(await mailQueue.goesOn({ id, collectionId }), false);
    assert.equal(await prisma.$transaction((tx) => mailQueue.putBack(tx, id)), false);
    assert.equal((await prisma.mailMessage.findUniqueOrThrow({ where: { id } })).status, "sent");
  });

  it("gives up a message that stopped every process that sent it, and says so (#3538)", async () => {
    const id = (await enqueueMail(collectionId, { type: "auction-reminder", subject: "Closing today", text: "t" }))!;
    assert.equal(await prisma.$transaction((tx) => mailQueue.giveUp(tx, id)), false, "not one that waits");
    await take();
    assert.equal(await prisma.$transaction((tx) => mailQueue.giveUp(tx, id)), true);
    assert.equal(await take(new Date(Date.now() + 3_600_000)), null);
    assert.match((await undeliveredGroup())?.items[0].detail ?? "", /stopped the app more than once/);
  });

  it("takes nothing in a process with no provider, and the message waits (#3538)", async () => {
    await enqueueMail(collectionId, { type: "auction-reminder", subject: "s", text: "t" });
    const only = { collectionId: { in: [collectionId] } };
    assert.equal((await mailQueue.waiting(only)).length, 1);
    delete process.env.STAMPORAMA_MAIL_PROVIDER;
    assert.deepEqual(await mailQueue.waiting(only), []);
  });

  it("repeats an attempt a restart interrupted under the same name", async () => {
    const id = await enqueueMail(collectionId, { type: "auction-reminder", subject: "s", text: "t" });
    assert.deepEqual(jobAlone(await take()), { id, collectionId });
    assert.equal(await putBack(), 1);
    const row = await prisma.mailMessage.findUniqueOrThrow({ where: { id: id! } });
    assert.equal(row.status, "queued");
    assert.equal(row.attempts, 0);
    const provider = fakeProvider(["ok"]);
    await pass(provider, new Date());
    assert.equal(provider.sent[0].idempotencyKey, `mail-${id}-1`);
  });

  describe("a process that stalled and comes back to a message another has taken over (#3450)", () => {
    /** The second process: it finds the message left mid-send, and attempts it. */
    async function takeOver(id: string, provider: MailProvider, now = new Date()) {
      assert.equal(await putBack(id), 1);
      assert.deepEqual(jobAlone(await take(now)), { id, collectionId });
      return attemptMail({ id, collectionId }, provider, () => now);
    }
    /** A provider that answers `outcome` once `meanwhile` is over. */
    function slowProvider(outcome: "ok" | "fail", meanwhile: () => Promise<unknown>) {
      const inner = fakeProvider([outcome]);
      return { ...inner, send: async (mail: OutgoingMail) => (await meanwhile(), inner.send(mail)) };
    }
    const read = (id: string) => prisma.mailMessage.findUniqueOrThrow({ where: { id } });

    it("does not send it again", async () => {
      const id = (await enqueueMail(collectionId, { type: "auction-reminder", subject: "s", text: "t" }))!;
      assert.deepEqual(jobAlone(await take()), { id, collectionId });
      const second = fakeProvider(["ok"]);
      assert.equal(await takeOver(id, second), "sent");
      const stalled = fakeProvider(["ok"]);
      assert.equal(await attemptMail({ id, collectionId }, stalled), "superseded");
      assert.equal(stalled.sent.length, 0);
    });

    it("leaves a message that went out as sent when its own attempt fails late", async () => {
      const id = (await enqueueMail(collectionId, { type: "auction-reminder", subject: "s", text: "t" }))!;
      assert.deepEqual(jobAlone(await take()), { id, collectionId });
      const second = fakeProvider(["ok"]);
      const stalled = slowProvider("fail", () => takeOver(id, second));
      assert.equal(await attemptMail({ id, collectionId }, stalled), "superseded");
      assert.equal((await read(id)).status, "sent");
      assert.equal(await take(new Date(Date.now() + 3_600_000)), null, "nothing is sent again");
      assert.equal(stalled.sent[0].idempotencyKey, second.sent[0].idempotencyKey, "one message to the provider");
    });

    it("records that its own attempt went out, though the other process gave up on the message", async () => {
      const id = (await enqueueMail(collectionId, { type: "auction-reminder", subject: "s", text: "t" }))!;
      assert.deepEqual(jobAlone(await take()), { id, collectionId });
      const stalled = slowProvider("ok", () => takeOver(id, fakeProvider(["fail"])));
      assert.equal(await attemptMail({ id, collectionId }, stalled), "sent");
      assert.equal((await read(id)).status, "sent");
      assert.equal(await take(new Date(Date.now() + 3_600_000)), null, "nothing is sent again");
    });
  });

  it("follows a changed account address", async () => {
    const id = await enqueueMail(collectionId, { type: "auction-reminder", subject: "s", text: "t" });
    const changed = `changed-${email}`;
    await prisma.user.update({ where: { id: userId }, data: { email: changed } });
    try {
      const provider = fakeProvider(["ok"]);
      await pass(provider, new Date());
      assert.equal(provider.sent[0].to, changed);
      assert.equal((await prisma.mailMessage.findUniqueOrThrow({ where: { id: id! } })).sentTo, changed);
    } finally {
      await prisma.user.update({ where: { id: userId }, data: { email } });
    }
  });

  it("says the test cannot be sent without a provider, and refuses another owner", async () => {
    delete process.env.STAMPORAMA_MAIL_PROVIDER;
    assert.deepEqual(await sendTestMail(userId, collectionId), {
      status: "error",
      message: "Mail is not set up on this instance.",
    });
    await assert.rejects(sendTestMail(otherUserId, collectionId), /Collection not found/);
    await assert.rejects(getMailSettings(otherUserId, collectionId), /Collection not found/);
    await assert.rejects(markFailedMailSeen(otherUserId, collectionId), /Collection not found/);
  });

  it("never shows the key", async () => {
    const settings = await getMailSettings(userId, collectionId);
    assert.deepEqual(settings.config, { state: "ready", providerLabel: "Resend", from: "stamps@example.com" });
    assert.ok(!JSON.stringify(settings).includes("re_test"));
    assert.equal(settings.recipient, email);
  });
});
