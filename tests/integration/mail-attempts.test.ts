import { describe, it, before, after, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import { attemptMail, enqueueMail, sendTestMail } from "../../src/lib/mail/messages";
import { pruneMailAttempts } from "../../src/lib/mail/attempts";
import { mailQueue } from "../../src/lib/mail/worker";
import { MailSendError, type MailProvider, type OutgoingMail } from "../../src/lib/mail/provider";
import { MAIL_MAX_ATTEMPTS } from "../../src/lib/mail/retry-rules";
import { placeholderAddress } from "../../src/lib/auth-placeholder-address";
import { putJobsBack, takeJob } from "./fixtures/queue-by-hand";

// One line for each attempt to hand a mail to the provider (#3628; ADR-0060 §7). The provider is a stand-in,
// but for the test message, which goes through Resend's with a stubbed `fetch`.

const ENV = {
  STAMPORAMA_MAIL_PROVIDER: "resend",
  STAMPORAMA_RESEND_API_KEY: "re_test",
  STAMPORAMA_RESEND_FROM: "stamps@example.com",
};
const MESSAGE = { type: "auction-reminder", subject: "Closing today", text: "Three lots." } as const;
const DAY_MS = 86_400_000;

type Answer = { id: string; usedToday?: number } | Error;

function providerThat(...answers: Answer[]): MailProvider & { sent: OutgoingMail[] } {
  const sent: OutgoingMail[] = [];
  return {
    label: "Fake",
    from: "stamps@example.com",
    sent,
    async send(mail) {
      sent.push(mail);
      const answer = answers[Math.min(sent.length, answers.length) - 1]!;
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}
const REFUSED = new MailSendError("Resend refused the message: The domain is not verified.", 403);
const LIMIT = new MailSendError("Resend refused the message: Quota.", 429, { reason: "limit-day", usedToday: 100 });
const NO_ANSWER = new MailSendError("Resend could not be reached: timeout.", null);

describe("a line for each attempt to send a mail (#3628)", () => {
  const ts = Date.now();
  const userId = `test-user-mail-attempts-${ts}`;
  const email = `test-mail-attempts-${ts}@example.com`;
  let collectionId: string;
  const saved: Record<string, string | undefined> = {};
  const realFetch = globalThis.fetch;

  before(async () => {
    await prisma.user.create({
      data: { id: userId, name: userId, email, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    const collection = await prisma.collection.create({
      data: { slug: `col-mail-attempts-${ts}`, name: `Mail attempts ${ts}`, baseCurrency: "EUR", ownerId: userId },
    });
    collectionId = collection.id;
    for (const key of Object.keys(ENV)) saved[key] = process.env[key];
  });

  beforeEach(async () => {
    Object.assign(process.env, ENV);
    await prisma.mailMessage.deleteMany({ where: { collectionId } });
    await prisma.mailAttempt.deleteMany({ where: { collectionId } });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  after(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  const queue = async () => (await enqueueMail(collectionId, MESSAGE))!;
  const message = (id: string) => prisma.mailMessage.findUniqueOrThrow({ where: { id } });
  /** Take the message that is due and attempt it, as the worker does. */
  async function attempt(provider: MailProvider, now = new Date()) {
    const mail = await takeJob(mailQueue, collectionId, { now });
    assert.ok(mail, "a message is due");
    return attemptMail(mail, provider, () => now);
  }
  /** The lines without their identifiers, oldest first. */
  async function lines() {
    const rows = await prisma.mailAttempt.findMany({ where: { collectionId }, orderBy: { at: "asc" } });
    return rows.map(({ id, ...line }) => {
      assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, "a random identifier");
      return line;
    });
  }
  const line = (at: Date, rest: object) => ({
    at: new Date(Math.floor(at.getTime() / 60_000) * 60_000),
    type: "auction-reminder",
    collectionId,
    outcome: "sent",
    reason: null,
    anotherAttempt: null,
    usedToday: null,
    ...rest,
  });

  it("says that a mail was sent, and how much of the allowance is used", async () => {
    const id = await queue();
    assert.equal((await message(id)).type, "auction-reminder");
    const now = new Date();
    assert.equal(await attempt(providerThat({ id: "provider-1", usedToday: 62 }), now), "sent");
    assert.deepEqual(await lines(), [line(now, { usedToday: 62 })]);
  });

  it("has one for a refusal that is tried again, and one for the attempt that follows", async () => {
    await queue();
    const first = new Date();
    const second = new Date(first.getTime() + 61_000);
    const provider = providerThat(LIMIT, { id: "provider-2" });
    assert.equal(await attempt(provider, first), "retry");
    assert.equal(await attempt(provider, second), "sent");
    assert.deepEqual(await lines(), [
      line(first, { outcome: "failed", reason: "limit-day", anotherAttempt: true, usedToday: 100 }),
      line(second, {}),
    ]);
  });

  it("says of the last attempt that none follows", async () => {
    const id = await queue();
    const provider = providerThat(REFUSED, NO_ANSWER);
    let now = new Date();
    for (let i = 0; i < MAIL_MAX_ATTEMPTS; i++) {
      await attempt(provider, now);
      now = new Date((await message(id)).nextAttemptAt.getTime() + 1);
    }
    assert.equal((await message(id)).status, "failed");
    const all = await lines();
    assert.deepEqual(
      all.map(({ outcome, reason, anotherAttempt }) => [outcome, reason, anotherAttempt]),
      [["failed", "refused", true], ...Array(MAIL_MAX_ATTEMPTS - 2).fill(["failed", "no-answer", true]), ["failed", "no-answer", false]]
    );
  });

  it("has one for the test message, sent or refused, which is never repeated", async () => {
    const answers = [
      new Response(JSON.stringify({ id: "m" }), { status: 200, headers: { "x-resend-daily-quota": "7" } }),
      new Response(JSON.stringify({ name: "monthly_quota_exceeded", message: "Quota." }), { status: 429 }),
    ];
    globalThis.fetch = (async () => answers.shift()!) as typeof fetch;
    assert.deepEqual(await sendTestMail(userId, collectionId), { status: "sent", to: email });
    const [sent] = await lines();
    assert.deepEqual(sent, line(sent!.at, { type: "test-message", usedToday: 7 }));
    assert.equal(sent!.at.getTime() % 60_000, 0);

    await prisma.mailAttempt.deleteMany({ where: { collectionId } });
    assert.equal((await sendTestMail(userId, collectionId)).status, "error");
    const [refused] = await lines();
    assert.deepEqual(
      refused,
      line(refused!.at, { type: "test-message", outcome: "failed", reason: "limit-month", anotherAttempt: false })
    );
    assert.equal(await prisma.mailMessage.count({ where: { collectionId } }), 0);
  });

  it("has none when the provider was never asked: no address, or no provider", async () => {
    await prisma.user.update({ where: { id: userId }, data: { email: placeholderAddress(userId) } });
    try {
      await queue();
      const provider = providerThat({ id: "never" });
      assert.equal(await attempt(provider), "retry");
      assert.equal((await sendTestMail(userId, collectionId)).status, "error");
      assert.equal(provider.sent.length, 0);
    } finally {
      await prisma.user.update({ where: { id: userId }, data: { email } });
    }
    delete process.env.STAMPORAMA_MAIL_PROVIDER;
    assert.equal(await enqueueMail(collectionId, MESSAGE), null);
    assert.equal((await sendTestMail(userId, collectionId)).status, "error");
    assert.deepEqual(await lines(), []);
  });

  it("takes a message queued without a type for the reminder it is", async () => {
    const id = await queue();
    await prisma.mailMessage.update({ where: { id }, data: { type: null } });
    const now = new Date();
    assert.equal(await attempt(providerThat({ id: "provider-1" }), now), "sent");
    assert.deepEqual(await lines(), [line(now, {})]);
  });

  it("sends a mail once and keeps it as sent when its line cannot be written", async () => {
    const error = mock.method(console, "error", () => {});
    try {
      for (const [answer, outcome, status] of [
        [{ id: "provider-1" }, "sent", "sent"],
        [REFUSED, "retry", "queued"],
      ] as const) {
        await prisma.mailMessage.deleteMany({ where: { collectionId } });
        const id = await queue();
        // The table refuses a type that is not a plain word.
        await prisma.mailMessage.update({ where: { id }, data: { type: "Not a type" } });
        const provider = providerThat(answer);
        error.mock.resetCalls();
        assert.equal(await attempt(provider), outcome);
        assert.equal(error.mock.callCount(), 1, "it is in the log");
        assert.equal((await message(id)).status, status);
        assert.equal((await message(id)).attempts, 1);
        assert.equal(await takeJob(mailQueue, collectionId), null, "nothing is due again");
        assert.equal(provider.sent.length, 1);
      }
    } finally {
      error.mock.restore();
    }
    assert.deepEqual(await lines(), []);
  });

  it("writes a late failure as one that another attempt follows, when another process has the message", async () => {
    const id = await queue();
    const now = new Date();
    const stalled: MailProvider = {
      ...providerThat(REFUSED),
      async send() {
        assert.equal(await putJobsBack(mailQueue, { collectionId, job: id }), 1);
        assert.equal(await attempt(providerThat({ id: "provider-1" }), now), "sent");
        throw REFUSED;
      },
    };
    assert.equal(await attempt(stalled, now), "superseded");
    assert.equal((await message(id)).status, "sent");
    const outcomes = (await lines()).map(({ outcome, anotherAttempt }) => [outcome, anotherAttempt]);
    assert.deepEqual(outcomes.sort(), [["failed", true], ["sent", null]]);
  });

  it("writes the line of a mail that was on its way when its collection was closed", async () => {
    await queue();
    const now = new Date();
    const closing: MailProvider = {
      ...providerThat({ id: "never" }),
      async send() {
        await prisma.collection.update({ where: { id: collectionId }, data: { archivedAt: new Date() } });
        return { id: "provider-1" };
      },
    };
    try {
      assert.equal(await attempt(closing, now), "sent");
      assert.deepEqual(await lines(), [line(now, {})]);
    } finally {
      await prisma.collection.update({ where: { id: collectionId }, data: { archivedAt: null } });
    }
  });

  it("deletes lines older than 30 days, those of a closed collection too, and no message", async () => {
    const id = await queue();
    const now = new Date(Math.floor(Date.now() / 60_000) * 60_000);
    const at = (ms: number) => new Date(now.getTime() - ms);
    const row = { collectionId, type: "auction-reminder", outcome: "sent" };
    const kept = [at(30 * DAY_MS), at(0)];
    await prisma.mailMessage.update({ where: { id }, data: { createdAt: at(90 * DAY_MS) } });
    for (const closed of [false, true]) {
      await prisma.mailAttempt.deleteMany({ where: { collectionId } });
      await prisma.mailAttempt.createMany({ data: [at(90 * DAY_MS), at(30 * DAY_MS + 60_000), ...kept].map((at) => ({ ...row, at })) });
      if (closed) await prisma.collection.update({ where: { id: collectionId }, data: { archivedAt: new Date() } });
      try {
        assert.ok((await pruneMailAttempts(now)) >= 2);
        assert.deepEqual((await lines()).map((line) => line.at), kept);
      } finally {
        await prisma.collection.update({ where: { id: collectionId }, data: { archivedAt: null } });
      }
    }
    assert.equal(await prisma.mailMessage.count({ where: { id } }), 1);
  });

  it("has these columns and no other: none may name the recipient", async () => {
    const columns = await prisma.$queryRaw<{ name: string; type: string }[]>`
      SELECT column_name AS "name", data_type AS "type" FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'mail_attempt' ORDER BY ordinal_position`;
    assert.deepEqual(
      columns.map(({ name, type }) => [name, type]),
      [
        ["id", "text"],
        ["at", "timestamp without time zone"],
        ["type", "text"],
        ["collectionId", "text"],
        ["outcome", "text"],
        ["reason", "text"],
        ["anotherAttempt", "boolean"],
        ["usedToday", "integer"],
      ]
    );
  });
});
