import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  composeNewsMail,
  dayOf,
  givenUp,
  NEWS_REPORTS_NAMED,
  newsOf,
  type ReportWithNews,
  type ToldReport,
} from "../../src/lib/feedback-news-rules";

// What is news about a report, and what the mail says (#3643). Who gets it is `tests/integration/feedback-news.test.ts`.

const at = (minute: number) => new Date(Date.UTC(2031, 0, 1, 12, minute));
const entry = (id: string, author: string, minute: number, rest: object = {}) => ({
  id,
  author,
  createdAt: at(minute),
  toldAt: null,
  reopened: false,
  ...rest,
});
const report = (rest: Partial<ReportWithNews> = {}): ReportWithNews => ({
  status: "triaged",
  doneAt: null,
  doneToldAt: null,
  comments: [],
  ...rest,
});
const NOTHING = { entries: [], answer: false, done: false, since: null, answered: false };

describe("the news of a report", () => {
  it("is an entry by support, since the first one the sender has not answered", () => {
    const comments = [entry("a", "support", 1), entry("b", "reporter", 2), entry("c", "support", 3), entry("d", "support", 4)];
    assert.deepEqual(newsOf(report({ comments }), at(9)), { entries: ["a", "c", "d"], answer: true, done: false, since: at(3), answered: false });
  });

  it("is nothing that the sender wrote, that was told, or that is dated later", () => {
    const comments = [entry("a", "support", 1, { toldAt: at(2) }), entry("b", "reporter", 3), entry("c", "support", 20)];
    assert.deepEqual(newsOf(report({ comments }), at(9)), NOTHING);
  });

  it("is answered once the sender has written after it", () => {
    const comments = [entry("a", "support", 1), entry("b", "reporter", 2)];
    assert.deepEqual(newsOf(report({ comments }), at(9)), { ...NOTHING, entries: ["a"], answered: true });
  });

  it("is that it is done, and not that a fix is ready", () => {
    assert.deepEqual(newsOf(report({ status: "resolved" }), at(9)), NOTHING);
    assert.deepEqual(newsOf(report({ status: "resolved", doneAt: at(5) }), at(9)), { ...NOTHING, done: true, since: at(5) });
    assert.deepEqual(newsOf(report({ status: "resolved", doneAt: at(5), doneToldAt: at(6) }), at(9)), NOTHING);
    assert.equal(newsOf(report({ status: "resolved", doneAt: at(7), doneToldAt: at(6) }), at(9)).done, true, "done again");
  });

  it("is, for a mail in the queue, what that mail tells and nothing else", () => {
    const comments = [entry("a", "support", 1, { toldAt: at(3) }), entry("b", "support", 5), entry("c", "support", 2, { toldAt: at(2) })];
    const done = { status: "resolved", doneAt: at(1), doneToldAt: at(3) };
    assert.deepEqual(newsOf(report({ comments, ...done }), at(9), at(3)), { entries: ["a"], answer: true, done: true, since: at(1), answered: false });
    assert.equal(newsOf(report({ ...done, status: "in_progress", doneAt: null }), at(9), at(3)).since, null);
  });
});

describe("the mail about it", () => {
  const LIST = "https://stamps.example.com/c/main/feedback";
  const told = (rest: Partial<ToldReport> = {}): ToldReport => ({
    id: "3f2b8c1e-5d47-4a90-b6e3-9c1d7a0f4e52",
    kind: "problem",
    createdAt: new Date("2030-12-24T13:05:00Z"),
    timeZone: "Europe/Warsaw",
    answer: true,
    done: false,
    ...rest,
  });
  const mail = (reports: ToldReport[], { now = new Date("2030-12-26T12:00:00Z"), linked = true } = {}) =>
    composeNewsMail({ reports, now, listUrl: linked ? LIST : null, reportUrl: (id) => (linked ? `${LIST}/${id}` : null) });

  it("says which report by its number, kind and date, what happened, and links to it", () => {
    const { subject, text } = mail([told()]);
    assert.equal(subject, "An answer to your Stamporama feedback");
    assert.equal(
      text,
      "There is news about a report you sent. You may have to sign in to read it.\n\n" +
        "4W8PM · Problem, sent on 24 December, 14:05 (Europe/Warsaw) · answered\n" +
        `${LIST}/3f2b8c1e-5d47-4a90-b6e3-9c1d7a0f4e52\n\n` +
        `All your reports are in My feedback:\n${LIST}\n\n` +
        "If you do not want these mails, turn off “Email me about my feedback” on that screen.\n"
    );
  });

  it("names every report, the newest first, and has a subject for all of them", () => {
    const { subject, text } = mail([
      told({ id: "00000000-0000-4000-8000-000000000001", kind: "idea", createdAt: new Date("2030-12-20T08:00:00Z"), answer: false, done: true }),
      told({ done: true }),
    ]);
    assert.equal(subject, "News about your Stamporama feedback");
    assert.match(text, /^There is news about 2 reports you sent\./);
    assert.match(text, /\n4W8PM · Problem, [^\n]* · answered and done\n[^]*\nWNHTW · Idea, sent on 20 December, 09:00 \(Europe\/Warsaw\) · done\n/);
    assert.equal(mail([told({ answer: false, done: true })]).subject, "Your Stamporama feedback is done");
  });

  it("gives the time in UTC, and says so, where the sender's zone is missing or unknown", () => {
    for (const timeZone of [null, "", "Mars/Olympus"]) {
      assert.match(mail([told({ timeZone })]).text, /sent on 24 December, 13:05 \(UTC\)/);
    }
  });

  it("adds the year when it is not this one where the sender is", () => {
    const now = new Date("2030-12-31T23:30:00Z");
    assert.match(mail([told()], { now }).text, /24 December 2030, 14:05/);
    assert.match(mail([told({ timeZone: null })], { now }).text, /24 December, 13:05/);
    assert.match(mail([told({ createdAt: new Date("2030-12-31T23:10:00Z") })], { now }).text, /1 January, 00:10/);
  });

  it("names the newest ten and counts the rest", () => {
    const many = Array.from({ length: NEWS_REPORTS_NAMED + 2 }, (_, i) => told({ id: `r${i}`, createdAt: new Date(Date.UTC(2030, 10, i + 1)) }));
    const { text } = mail(many);
    assert.equal(text.match(/ · answered\n/g)?.length, NEWS_REPORTS_NAMED);
    assert.match(text, /\n\nand 2 more\n\n/);
    assert.ok(text.includes(`${LIST}/r11\n`) && !text.includes(`${LIST}/r1\n`));
  });

  it("has no link where the installation does not know its address", () => {
    const { text } = mail([told()], { linked: false });
    assert.doesNotMatch(text, /null|http/);
    assert.match(text, /All your reports are in My feedback in Stamporama/);
  });

  it("is not known to have gone when nobody answered, and otherwise was not sent, with the provider's reason", () => {
    assert.deepEqual(givenUp("no-answer"), { state: "unknown" });
    assert.deepEqual(givenUp(null), { state: "unknown" });
    assert.deepEqual(givenUp("refused"), { state: "not_sent", reason: "refused" });
  });

  it("is counted by the day in UTC", () => {
    assert.deepEqual(dayOf(at(5)), { from: new Date("2031-01-01T00:00:00Z"), until: new Date("2031-01-02T00:00:00Z") });
  });
});
