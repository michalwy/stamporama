import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { composeNewsMail, dayOf, givenUp, newsOf, type ReportWithNews } from "../../src/lib/feedback-news-rules";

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
  it("says how many and of what kind, where to read them and how to end it", () => {
    const url = "https://stamps.example.com/c/main/feedback";
    const one = composeNewsMail({ answers: 1, done: 0, url });
    assert.equal(one.subject, "An answer to your Stamporama feedback");
    assert.match(one.text, /^There is an answer to feedback you sent\.\n\n/);
    assert.ok(one.text.includes(`\n${url}\n`));
    assert.match(one.text, /turn off “Email me about my feedback”/);
    assert.equal(composeNewsMail({ answers: 0, done: 2, url }).subject, "Your Stamporama feedback is done");
    const both = composeNewsMail({ answers: 3, done: 1, url });
    assert.equal(both.subject, "News about your Stamporama feedback");
    assert.match(both.text, /^There are answers to 3 reports you sent\.\nA report you sent is done\.\n/);
    assert.doesNotMatch(composeNewsMail({ answers: 1, done: 0, url: null }).text, /null|http/);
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
