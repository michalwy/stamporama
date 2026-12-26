import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { feedbackNumber, parseFeedbackNumber } from "../../src/lib/feedback-number";

// The number people call a report by (#3687). These three are the rule: a number somebody was told must not change.

describe("the number of a report", () => {
  it("is worked out from its identifier, whatever kind that is", () => {
    assert.equal(feedbackNumber("00000000-0000-4000-8000-000000000001"), "WNHTW");
    assert.equal(feedbackNumber("3f2b8c1e-5d47-4a90-b6e3-9c1d7a0f4e52"), "4W8PM");
    assert.equal(feedbackNumber("cm5example0000abcdefgh12"), "DXN4N");
  });

  it("always has five characters that a search takes", () => {
    for (let i = 0; i < 2000; i += 1) {
      const number = feedbackNumber(`report-${i}`);
      assert.equal(parseFeedbackNumber(number), number);
    }
  });

  it("is read in lower case and with spaces around it, and nothing else is one", () => {
    assert.equal(parseFeedbackNumber(" 4w8pm "), "4W8PM");
    for (const typed of ["", "4W8P", "4W8PMM", "4W8-PM", "4W8P0", "4W8PO", "4W8PI"]) assert.equal(parseFeedbackNumber(typed), null, typed);
  });
});
