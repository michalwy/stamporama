import { describe, it, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import nextHeaders from "next/headers";
import { prisma } from "./owner-db";
import { setFeedbackMailAction } from "../../src/app/actions/my-feedback";
import { deleteAccountAsAdmin } from "../../src/lib/admin";
import { auth } from "../../src/lib/auth";
import { placeholderAddress } from "../../src/lib/auth-placeholder-address";
import { reopenOwnReport, commentOnOwnReport } from "../../src/lib/feedback-conversation";
import { deleteReportRows } from "../../src/lib/feedback-deletion";
import { feedbackNumber } from "../../src/lib/feedback-number";
import { feedbackNewsKeeper, getFeedbackMailSetting, setFeedbackMail, tellFeedbackNews } from "../../src/lib/feedback-news";
import { NEWS_MAILS_A_DAY } from "../../src/lib/feedback-news-rules";
import { setMailKeeper } from "../../src/lib/mail/keepers";
import { attemptMail, collectionsWithDueMail, enqueueMail } from "../../src/lib/mail/messages";
import { MailSendError, type MailProvider, type OutgoingMail } from "../../src/lib/mail/provider";
import { MAIL_MAX_ATTEMPTS } from "../../src/lib/mail/retry-rules";
import { mailQueue } from "../../src/lib/mail/worker";
import { inTurn, NOTHING_RAISED } from "../../src/lib/platform/turns";
import { takeJob } from "./fixtures/queue-by-hand";

// The mail about an answer to a report, or one that is done (#3643): what makes one, what does not, and what is
// written on the report. The rules themselves are the unit suite's. The provider is a stand-in.
//
// The day's count is the installation's, and this database is shared, so every test has a day of its own, years
// from now, on which nobody else sends anything.

const RUN = `feedback-news-${Date.now()}`;
const ENV = {
  STAMPORAMA_FEEDBACK: "on",
  STAMPORAMA_MAIL_PROVIDER: "resend",
  STAMPORAMA_RESEND_API_KEY: "re_test",
  STAMPORAMA_RESEND_FROM: "stamps@example.com",
  BETTER_AUTH_URL: "https://stamps.example.com",
  ADMIN_EMAILS: `${RUN}-admin@example.com`,
};
const saved = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
let noon = new Date("2041-01-01T12:00:00Z");
const at = (minutes: number) => new Date(noon.getTime() + minutes * MINUTE);
const midnight = () => new Date(noon.getTime() + DAY / 2);

function providerThat(...answers: ("ok" | Error)[]): MailProvider & { sent: OutgoingMail[] } {
  const sent: OutgoingMail[] = [];
  return {
    label: "Fake",
    from: "stamps@example.com",
    sent,
    async send(mail) {
      sent.push(mail);
      const answer = answers[Math.min(sent.length, answers.length) - 1]!;
      if (answer !== "ok") throw answer;
      return { id: `provider-${sent.length}` };
    },
  };
}
const REFUSED = new MailSendError("Refused: the domain is not verified.", 403);
const NO_ANSWER = new MailSendError("Could not be reached.", null);
const LIMIT = new MailSendError("Refused: quota.", 429, { reason: "limit-day" });

describe("mail about the reports somebody sent (#3643)", () => {
  const userId = `${RUN}-sender`;
  const email = `${userId}@example.com`;
  let first: string;
  let second: string;

  const createUser = (id: string) =>
    prisma.user.create({
      data: { id, name: id, email: `${id}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
  const createCollection = async (name: string, ownerId = userId, createdAt = new Date()) =>
    (await prisma.collection.create({ data: { slug: `${RUN}-${name}`, name, baseCurrency: "EUR", ownerId, createdAt } })).id;

  before(async () => {
    Object.assign(process.env, ENV);
    setMailKeeper("feedback-news", feedbackNewsKeeper);
    await createUser(userId);
    await createUser(`${RUN}-admin`);
    first = await createCollection("first", userId, new Date("2026-01-01T00:00:00Z"));
    second = await createCollection("second", userId, new Date("2026-01-02T00:00:00Z"));
  });

  beforeEach(async () => {
    Object.assign(process.env, ENV);
    noon = new Date(noon.getTime() + 7 * DAY);
    await prisma.mailMessage.deleteMany({ where: { collection: { ownerId: userId } } });
    await prisma.mailAttempt.deleteMany({ where: { collection: { ownerId: userId } } });
    await prisma.feedbackReport.deleteMany({ where: { userId } });
    await prisma.user.update({ where: { id: userId }, data: { feedbackMail: true, email } });
  });

  after(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await prisma.feedbackReport.deleteMany({ where: { message: { startsWith: RUN } } });
    await prisma.collection.deleteMany({ where: { ownerId: { startsWith: RUN } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: RUN } } });
  });

  const LONG_AGO = new Date("2030-01-01T00:00:00Z");
  /** A report, as the rows have it. Its own `updatedAt`, to see that nothing here moves it. */
  const report = async (data: object = {}, sender: string | null = userId) =>
    (
      await prisma.feedbackReport.create({
        data: { source: "app", kind: "problem", message: `${RUN} secretword`, route: "/c/x", appVersion: "1", userId: sender, collectionId: second, updatedAt: LONG_AGO, ...data },
      })
    ).id;
  const support = (feedbackReportId: string, minute: number) =>
    prisma.feedbackComment.create({ data: { feedbackReportId, author: "support", message: "otherword", createdAt: at(minute) } });
  const reporter = (feedbackReportId: string, minute: number) =>
    prisma.feedbackComment.create({ data: { feedbackReportId, author: "reporter", message: "mine", createdAt: at(minute) } });
  const done = (minute: number) => ({ status: "resolved", closedAt: at(minute), doneAt: at(minute) });

  const pass = async (minute: number) => {
    const { queued, failed } = await tellFeedbackNews(at(minute), [userId]);
    assert.equal(failed, 0);
    // The queue's own clock is the real one, years before the days of this file.
    await prisma.mailMessage.updateMany({ where: { collection: { ownerId: userId }, status: "queued", attempts: 0 }, data: { nextAttemptAt: at(minute) } });
    return queued;
  };
  /** Take what is due and attempt it, as the worker does. */
  async function send(provider: MailProvider, minute: number) {
    const outcomes: string[] = [];
    for (const collectionId of [first, second]) {
      const mail = await takeJob(mailQueue, collectionId, { now: at(minute) });
      if (mail) outcomes.push(await attemptMail(mail, provider, () => at(minute)));
    }
    return outcomes;
  }
  const queue = () => prisma.mailMessage.findMany({ where: { collection: { ownerId: userId } }, orderBy: { createdAt: "asc" } });
  /** What became of the newest news, and that nothing moved `updatedAt`. */
  async function became(id: string) {
    const row = await prisma.feedbackReport.findUniqueOrThrow({ where: { id } });
    assert.deepEqual(row.updatedAt, LONG_AGO, "it leaves updatedAt alone");
    return [row.newsMail, row.newsMailAt, row.newsMailReason];
  }

  it("tells two answers and a done report within the wait in one mail, and nothing a second time", async () => {
    const asked = await report({ timeZone: "Europe/Warsaw", createdAt: new Date("2030-07-01T12:05:00Z") });
    const finished = await report({ ...done(8), kind: "idea", collectionId: first, createdAt: new Date("2030-07-02T12:05:00Z") });
    await support(asked, 0);
    await support(asked, 5);
    assert.equal(await pass(10), 0);
    for (const id of [asked, finished]) assert.deepEqual(await became(id), ["due", at(15), null]);
    assert.deepEqual(await queue(), []);

    assert.equal(await pass(15), 1);
    const [mail, ...more] = await queue();
    assert.deepEqual(more, []);
    assert.equal(mail!.collectionId, second, "the collection of the report that waited longest");
    assert.equal(mail!.type, "feedback-news");
    const screen = `https://stamps.example.com/c/${RUN}-second/feedback`;
    assert.ok(
      mail!.text.includes(
        `\n${feedbackNumber(finished)} · Idea, sent on 2 July 2030, 12:05 (UTC) · done\n${screen}/${finished}\n\n` +
          `${feedbackNumber(asked)} · Problem, sent on 1 July 2030, 14:05 (Europe/Warsaw) · answered\n${screen}/${asked}\n`
      ),
      mail!.text
    );
    assert.ok(mail!.text.includes(`\n${screen}\n`));
    assert.doesNotMatch(`${mail!.subject} ${mail!.text}`, /secretword|otherword/);

    const provider = providerThat("ok");
    assert.deepEqual(await send(provider, 16), ["sent"]);
    assert.equal(provider.sent[0]!.to, email);
    for (const id of [asked, finished]) assert.deepEqual(await became(id), ["sent", at(16), null]);
    const [line] = await prisma.mailAttempt.findMany({ where: { collectionId: second } });
    assert.equal(line!.type, "feedback-news");

    assert.equal(await pass(60), 0);
    assert.equal((await queue()).length, 1);
    await support(asked, 70);
    assert.equal(await pass(90), 1, "and what is new is told");
  });

  it("never tells anything twice when two passes run at once", async () => {
    await support(await report(), 0);
    // Held until all three have found the news and wait for the account, so that they do meet.
    const queued = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "user" WHERE "id" = ${userId} FOR UPDATE`;
        const passes = [pass(20), pass(20), pass(20)];
        // Outside this transaction, which would go on seeing its first answer.
        const waiting = () =>
          prisma.$queryRaw<unknown[]>`
            SELECT 1 FROM pg_stat_activity
            WHERE "datname" = current_database() AND "wait_event_type" = 'Lock' AND "query" LIKE '%"feedbackMail" FROM "user"%'`;
        const deadline = Date.now() + 10_000;
        while ((await waiting()).length < 3) {
          assert.ok(Date.now() < deadline, "the passes do not wait for the account's row");
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return passes;
      },
      { timeout: 15_000 }
    );
    assert.deepEqual((await Promise.all(queued)).sort(), [0, 0, 1]);
    assert.equal((await queue()).length, 1);
  });

  it("tells of a fix when it is here, and not while it is ready", async () => {
    const id = await report({ status: "resolved", closedAt: at(0), fixCommitSha: "abcdef0", fixCommittedAt: at(0) });
    assert.equal(await pass(30), 0);
    assert.deepEqual(await became(id), [null, null, null]);
    await prisma.feedbackReport.update({ where: { id }, data: { doneAt: at(40), updatedAt: LONG_AGO } });
    assert.equal(await pass(60), 1);
  });

  it("tells nothing for another change of status, or for what the sender wrote", async () => {
    for (const status of ["triaged", "in_progress", "dismissed"]) await report({ status });
    await reporter(await report(), 0);
    assert.equal(await pass(60), 0);
    assert.deepEqual(await queue(), []);
  });

  it("does not send what the sender has answered, before it is queued or while it waits in the queue", async () => {
    const before = await report();
    await support(before, 0);
    await pass(5);
    await reporter(before, 6);
    assert.equal(await pass(20), 0);
    assert.deepEqual(await became(before), ["not_sent", at(20), "answered"]);

    const inQueue = await report();
    await support(inQueue, 30);
    const alsoDone = await report(done(31));
    assert.equal(await pass(50), 1);
    await reporter(inQueue, 51);
    const provider = providerThat("ok");
    assert.deepEqual(await send(provider, 52), ["sent"], "there is another report to tell of");
    assert.deepEqual(await became(inQueue), ["not_sent", at(52), "answered"]);
    assert.deepEqual(await became(alsoDone), ["sent", at(52), null]);

    const alone = await report();
    await support(alone, 60);
    assert.equal(await pass(80), 1);
    await reporter(alone, 81);
    assert.deepEqual(await send(provider, 82), ["withdrawn"]);
    assert.equal(provider.sent.length, 1);
    assert.deepEqual(await became(alone), ["not_sent", at(82), "answered"]);
    assert.equal((await queue()).filter(({ status }) => status !== "sent").length, 0);
  });

  it("takes the app's own answer and reopening as such", async () => {
    // Written now, by the app's clock, so this one test is about today.
    const now = Date.now();
    const ago = (minutes: number) => new Date(now - minutes * MINUTE);
    const asked = await report({ status: "waiting", statusBeforeWaiting: "triaged" });
    await prisma.feedbackComment.create({ data: { feedbackReportId: asked, author: "support", message: "?", createdAt: ago(5) } });
    const finished = await report({ status: "resolved", closedAt: ago(5), doneAt: ago(5) });
    await tellFeedbackNews(new Date(), [userId]);
    assert.equal((await commentOnOwnReport(userId, asked, "yes")).outcome, "written");
    assert.equal((await reopenOwnReport(userId, finished, "not quite")).outcome, "written");
    const { queued } = await tellFeedbackNews(new Date(Date.now() + 30 * MINUTE), [userId]);
    assert.equal(queued, 0);
    for (const id of [asked, finished]) {
      const { newsMail, newsMailReason } = await prisma.feedbackReport.findUniqueOrThrow({ where: { id } });
      assert.deepEqual([newsMail, newsMailReason], ["not_sent", "answered"]);
    }
  });

  it("has one word for whoever gets no mails, whatever the cause, and does not send later what it settled", async () => {
    const causes: [() => Promise<unknown>, () => Promise<unknown>][] = [
      [() => setFeedbackMail(userId, false), () => setFeedbackMail(userId, true)],
      [
        () => prisma.user.update({ where: { id: userId }, data: { email: placeholderAddress(userId) } }),
        () => prisma.user.update({ where: { id: userId }, data: { email } }),
      ],
    ];
    for (const [i, [begin, end]] of causes.entries()) {
      const minute = i * 100;
      const id = await report();
      await support(id, minute);
      await begin();
      assert.equal(await pass(minute + 20), 0);
      assert.deepEqual(await became(id), ["not_sent", at(minute + 20), "no-mails"]);
      await end();
      assert.equal(await pass(minute + 30), 0);

      await support(id, minute + 40);
      assert.equal(await pass(minute + 60), 1);
      await begin();
      assert.deepEqual(await send(providerThat("ok"), minute + 61), ["withdrawn"], "asked again before it goes");
      assert.deepEqual(await became(id), ["not_sent", at(minute + 61), "no-mails"]);
      await end();
    }

    const nobody = `${RUN}-no-collection`;
    await createUser(nobody);
    const id = await report({ collectionId: null }, nobody);
    await support(id, 300);
    assert.deepEqual(await tellFeedbackNews(at(320), [nobody]), { queued: 0, failed: 0 });
    assert.deepEqual(await became(id), ["not_sent", at(320), "no-mails"]);
  });

  it("sends nothing about an anonymous report, without a provider, or where feedback is off", async () => {
    const anonymous = await report({ ...done(0), contact: "visitor@example.com" }, null);
    await support(anonymous, 0);
    const id = await report();
    await support(id, 0);
    delete process.env.STAMPORAMA_MAIL_PROVIDER;
    assert.equal(await pass(20), 0);
    assert.equal(await getFeedbackMailSetting(userId), null);
    Object.assign(process.env, ENV);
    delete process.env.STAMPORAMA_FEEDBACK;
    assert.equal(await pass(20), 0);
    assert.equal(await getFeedbackMailSetting(userId), null);
    Object.assign(process.env, ENV);
    assert.deepEqual(await became(id), [null, null, null]);
    assert.equal(await pass(20), 1, "the account's report alone");
    assert.deepEqual(await became(anonymous), [null, null, null]);

    delete process.env.STAMPORAMA_FEEDBACK;
    assert.deepEqual(await send(providerThat("ok"), 21), ["withdrawn"], "turned off while it waited");
    Object.assign(process.env, ENV);
    assert.equal(await pass(30), 1, "and nothing is lost");
  });

  it("goes after every other mail that is due", async () => {
    await support(await report({ collectionId: first }), 0);
    assert.equal(await pass(20), 1);
    const past = new Date(Date.now() - 2 * MINUTE);
    await prisma.mailMessage.updateMany({ where: { collectionId: first }, data: { nextAttemptAt: past } });
    // Queued later, and in another collection.
    const reminder = await enqueueMail(second, { type: "auction-reminder", subject: "Closing today", text: "…" });
    const waiting = await collectionsWithDueMail({ collectionId: { in: [first, second] } });
    const hands = [first, second].map((collectionId) => ({ collectionId, person: userId, inHand: 0 }));
    assert.deepEqual(
      inTurn(waiting, hands, new Map(), NOTHING_RAISED, new Date()).map(({ collectionId }) => collectionId),
      [second, first]
    );
    // And within one collection.
    await prisma.mailMessage.update({ where: { id: reminder! }, data: { collectionId: first } });
    assert.equal((await takeJob(mailQueue, first))!.id, reminder);
    assert.notEqual(await takeJob(mailQueue, first), null);
  });

  it("sends no more than the day's number, and the rest the next day in one mail", async () => {
    await prisma.mailMessage.createMany({
      data: Array.from({ length: NEWS_MAILS_A_DAY }, () => ({
        collectionId: first,
        type: "feedback-news",
        subject: "s",
        text: "t",
        status: "sent",
        sentAt: at(-60),
      })),
    });
    const id = await report();
    await support(id, 0);
    assert.equal(await pass(20), 0);
    assert.deepEqual(await became(id), ["due", midnight(), null]);
    const other = await report(done(100));
    assert.equal(await pass(130), 0);
    assert.equal(await pass(12 * 60 + 1), 1);
    assert.deepEqual(await send(providerThat("ok"), 12 * 60 + 2), ["sent"]);
    for (const one of [id, other]) assert.equal((await became(one))[0], "sent");
  });

  it("holds everything until the next day once the provider has refused with the day's limit, and loses nothing", async () => {
    const id = await report(done(0));
    await support(id, 0);
    assert.equal(await pass(20), 1);
    const provider = providerThat(LIMIT, "ok");
    assert.deepEqual(await send(provider, 21), ["retry"]);
    assert.deepEqual(await send(provider, 23), ["withdrawn"], "the provider is not asked again today");
    assert.equal(provider.sent.length, 1);
    assert.deepEqual(await became(id), ["due", midnight(), null]);
    assert.deepEqual(await queue(), []);
    const later = await report();
    await support(later, 30);
    assert.equal(await pass(60), 0);

    assert.equal(await pass(12 * 60 + 1), 1);
    const [mail] = await queue();
    assert.match(mail!.text, /^There is news about 2 reports you sent\./);
    for (const [one, happened] of [[id, "answered and done"], [later, "answered"]]) {
      assert.match(mail!.text, new RegExp(`\n${feedbackNumber(one)} · Problem, .* · ${happened}\n`));
    }
    assert.deepEqual(await send(provider, 12 * 60 + 2), ["sent"]);
    for (const one of [id, later]) assert.equal((await became(one))[0], "sent");
  });

  it("holds too when the limit is what ends the last attempt, or refused another kind of mail", async () => {
    const id = await report();
    await support(id, 0);
    await prisma.mailAttempt.create({
      data: { at: at(-30), type: "auction-reminder", collectionId: first, outcome: "failed", reason: "limit-day", anotherAttempt: false },
    });
    assert.equal(await pass(20), 0);
    assert.deepEqual(await became(id), ["due", midnight(), null]);
    await prisma.mailAttempt.deleteMany({ where: { collectionId: first } });

    assert.equal(await pass(21), 1);
    await prisma.mailMessage.updateMany({ where: { collectionId: second }, data: { attempts: MAIL_MAX_ATTEMPTS - 1 } });
    assert.deepEqual(await send(providerThat(LIMIT), 22), ["failed"]);
    assert.deepEqual(await became(id), ["due", midnight(), null]);
    assert.deepEqual(await queue(), [], "nothing to report as undelivered");
  });

  it("keeps the provider's reason once it is given up on, and that it is not known when nobody answered", async () => {
    for (const [i, [error, state]] of ([[REFUSED, ["not_sent", "refused"]], [NO_ANSWER, ["unknown", null]]] as const).entries()) {
      const minute = i * 200;
      const id = await report();
      await support(id, minute);
      assert.equal(await pass(minute + 20), 1);
      let now = minute + 21;
      for (let attempt = 1; attempt < MAIL_MAX_ATTEMPTS; attempt += 1) {
        assert.deepEqual(await send(providerThat(error), now), ["retry"]);
        assert.equal((await became(id))[0], "due");
        now += 31;
      }
      assert.deepEqual(await send(providerThat(error), now), ["failed"]);
      assert.deepEqual(await became(id), [state[0], at(now), state[1]]);
      await prisma.mailMessage.deleteMany({ where: { collectionId: second } });
      assert.equal(await pass(now + 10), 0);
    }
  });

  it("writes down in the next pass what the sending could not", async () => {
    const id = await report();
    await support(id, 0);
    await pass(20);
    // The process stopped right after the message was given up on.
    await prisma.mailMessage.updateMany({ where: { collectionId: second }, data: { status: "failed", failedAt: at(22), lastFailure: "no-answer" } });
    assert.equal(await pass(25), 0);
    assert.deepEqual(await became(id), ["unknown", at(22), null]);
  });

  it("finds another collection when the one it waits in is closed or gone, and none for a closed account", async () => {
    const id = await report();
    await support(id, 0);
    assert.equal(await pass(20), 1);
    const doomed = await createCollection("doomed");
    await prisma.mailMessage.updateMany({ where: { collectionId: second }, data: { collectionId: doomed } });
    await prisma.collection.update({ where: { id: doomed }, data: { archivedAt: new Date() } });
    assert.equal(await pass(25), 1);
    assert.equal((await queue()).length, 1);
    await prisma.mailMessage.updateMany({ where: { collection: { ownerId: userId } }, data: { collectionId: doomed } });
    await prisma.collection.delete({ where: { id: doomed } });
    assert.equal(await pass(30), 1);
    assert.deepEqual((await queue()).map(({ collectionId }) => collectionId), [second]);

    await prisma.mailMessage.deleteMany({ where: { collectionId: second } });
    await prisma.user.update({ where: { id: userId }, data: { deletedAt: new Date() } });
    try {
      assert.equal(await pass(35), 0);
    } finally {
      await prisma.user.update({ where: { id: userId }, data: { deletedAt: null } });
    }
    assert.equal(await pass(40), 1, "restored, it is still told");
  });

  it("does not go out once its report is deleted, by itself or with the account", async () => {
    const id = await report();
    await support(id, 0);
    assert.equal(await pass(20), 1);
    await prisma.$transaction((tx) => deleteReportRows(tx, { id }));
    const provider = providerThat("ok");
    assert.deepEqual(await send(provider, 21), ["withdrawn"]);

    const leaving = `${RUN}-leaving`;
    await createUser(leaving);
    const theirs = await createCollection("leaving", leaving);
    await support(await report({ collectionId: theirs }, leaving), 30);
    assert.deepEqual(await tellFeedbackNews(at(50), [leaving]), { queued: 1, failed: 0 });
    await deleteAccountAsAdmin(`${RUN}-admin`, leaving);
    assert.equal(await prisma.mailMessage.count({ where: { collectionId: theirs } }), 0);
    assert.equal(provider.sent.length, 0);
  });

  it("is turned off and on by the person, and is on at the start", async () => {
    const realHeaders = nextHeaders.headers;
    Object.assign(nextHeaders, { headers: async () => new Headers() });
    const session = mock.method(auth.api, "getSession", async () => ({ user: { id: userId } }) as never);
    try {
      assert.equal(await getFeedbackMailSetting(userId), true);
      assert.deepEqual(await setFeedbackMailAction(false), { status: "success" });
      assert.equal(await getFeedbackMailSetting(userId), false);
      assert.deepEqual(await setFeedbackMailAction(true), { status: "success" });
      assert.equal(await getFeedbackMailSetting(userId), true);
      delete process.env.STAMPORAMA_FEEDBACK;
      assert.equal((await setFeedbackMailAction(false)).status, "error");
    } finally {
      session.mock.restore();
      Object.assign(nextHeaders, { headers: realHeaders });
    }
  });
});
