import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { REPORTER_STATUS_LABELS, followUpMessage, reporterStatusSentence } from "../../src/lib/feedback-reporter-words";
import { FEEDBACK_MESSAGE_MAX, feedbackExcerpt } from "../../src/lib/feedback-rules";

// What *My feedback* tells the sender (#3640). The words are the owner's, 2026-12-25.

describe("the status of one's own report", () => {
  it("is said in the owner's words", () => {
    const said = Object.keys(REPORTER_STATUS_LABELS).map((status) => {
      const key = status as keyof typeof REPORTER_STATUS_LABELS;
      return [REPORTER_STATUS_LABELS[key], reporterStatusSentence(key, true)];
    });
    assert.deepEqual(said, [
      ["New", "Nobody has looked at it yet."],
      ["Accepted", "It was read and is on our list."],
      ["In progress", "Somebody is working on it."],
      ["Waiting on you", "There is a question for you below."],
      ["Fix ready, awaiting release", "It reaches you with the next update."],
      ["Done", "It is settled. If something was changed, it is in the version you use."],
      ["Closed without change", "The conversation says why."],
    ]);
  });

  it("promises a reason only where somebody wrote one", () => {
    assert.equal(reporterStatusSentence("closed", false), null);
    assert.equal(reporterStatusSentence("done", false), reporterStatusSentence("done", true));
  });
});

it("a report about an earlier one names it, and leaves room to write", () => {
  const text = followUpMessage({ id: "cm123", excerpt: feedbackExcerpt("Long ".repeat(700)), sentOn: "1 Nov 2026" });
  assert.match(text, /^About my report of 1 Nov 2026 \(cm123\): “Long .*”\n\n$/);
  assert.ok(text.length < FEEDBACK_MESSAGE_MAX / 4);
});
