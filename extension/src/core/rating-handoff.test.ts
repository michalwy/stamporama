import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  RATING_NEXT_STEP,
  describeRatingFailure,
  describeRatingFilled,
  parseRatingHandoff,
} from "./rating-handoff";

// The rating handoff opens a tab on the address it carries and fills somebody else's form (#2792), so
// a task missing what it fills, or carrying an address that is not a web page, is no task at all.

const task = {
  saleId: "s1",
  collectionId: "c1",
  orderUrl: "https://colnect.com/en/transaction/show/id/hflVE",
  rating: "positive",
  comment: "Smooth transaction and prompt payment. Thank you!",
  label: "the buyer anna",
};

const raw = (t: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ v: 1, requestId: " r1 ", task: t, ...extra });

describe("parseRatingHandoff (#2792)", () => {
  it("reads a complete task", () => {
    assert.deepEqual(parseRatingHandoff(raw(task)), { v: 1, requestId: "r1", task });
  });

  it("reads a half-rendered or foreign node as no handoff", () => {
    assert.equal(parseRatingHandoff(""), null);
    assert.equal(parseRatingHandoff("{"), null);
    assert.equal(parseRatingHandoff(JSON.stringify({ v: 2, requestId: "r1", task })), null);
    assert.equal(parseRatingHandoff(JSON.stringify({ v: 1, requestId: " ", task })), null);
  });

  it("refuses a task without its sale, collection or address", () => {
    for (const key of ["saleId", "collectionId", "orderUrl"]) {
      assert.equal(parseRatingHandoff(raw({ ...task, [key]: "" })), null, key);
    }
  });

  it("refuses an address that is not http(s)", () => {
    assert.equal(parseRatingHandoff(raw({ ...task, orderUrl: "javascript:alert(1)" })), null);
    assert.equal(parseRatingHandoff(raw({ ...task, orderUrl: "not a url" })), null);
  });

  it("refuses a rating it does not know, and an empty or over-long comment", () => {
    assert.equal(parseRatingHandoff(raw({ ...task, rating: "excellent" })), null);
    assert.equal(parseRatingHandoff(raw({ ...task, comment: "  " })), null);
    assert.equal(parseRatingHandoff(raw({ ...task, comment: "x".repeat(4001) })), null);
  });

  it("keeps the comment exactly as written and names a nameless buyer", () => {
    const parsed = parseRatingHandoff(raw({ ...task, comment: "Thanks!\n", label: "" }));
    assert.equal(parsed?.task.comment, "Thanks!\n");
    assert.equal(parsed?.task.label, "the buyer");
  });
});

describe("the sentences (#2792)", () => {
  it("says the form is filled and is to be submitted on the marketplace", () => {
    const parsed = parseRatingHandoff(raw(task))!;
    const sentence = describeRatingFilled(parsed.task, "Colnect");
    assert.match(sentence, /filled in on Colnect/);
    assert.match(sentence, /submit it with Colnect's own button/);
  });

  it("ends every failure with the way on", () => {
    assert.equal(describeRatingFailure("The tab was closed."), `The tab was closed. ${RATING_NEXT_STEP}`);
    assert.match(describeRatingFailure(""), /was not filled in/);
  });
});
