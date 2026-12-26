import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isGone, LoadError, retryLoad } from "../../src/app/load-error";

const GONE = new LoadError("Failed to load", 404);
const FAULT = new LoadError("Failed to load", 500);
const NO_ANSWER = new TypeError("Failed to fetch");

describe("what a read failed with (#3691)", () => {
  it("is gone only for a 404", () => {
    assert.equal(isGone(GONE), true);
    for (const error of [FAULT, NO_ANSWER, new LoadError("Failed to load", 401), null, undefined]) assert.equal(isGone(error), false);
  });

  it("is asked again three times, except for a 404", () => {
    assert.deepEqual([0, 1, 2, 3].map((failures) => retryLoad(failures, FAULT)), [true, true, true, false]);
    assert.equal(retryLoad(0, NO_ANSWER), true);
    assert.equal(retryLoad(0, GONE), false);
  });
});
