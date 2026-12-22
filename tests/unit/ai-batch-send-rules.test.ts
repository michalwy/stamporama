import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LOOK_FOR_AFTER_MS,
  SEND_TIMEOUT_MS,
  SEND_WITHIN_MS,
  certainlyRefused,
  lookUp,
  requestTotal,
} from "@/lib/ai-suggestions/batch-send-rules";

// When a batch may be sent, and what is known of one whose sending was cut off (#3452; ADR-0094 §8).

describe("a batch whose sending was cut off (#3452)", () => {
  const sent = { requestIds: ["read-1", "read-2"], keyReplaced: false };
  const ended = (providerBatchId: string, firstRequestId: string) => ({ providerBatchId, firstRequestId });
  const reading = (providerBatchId: string) => ({ providerBatchId, firstRequestId: null });

  it("is looked for only once no request for it can still be on its way", () => {
    assert.ok(LOOK_FOR_AFTER_MS > SEND_WITHIN_MS + SEND_TIMEOUT_MS);
  });

  it("is recognised by a request in it, among others of the same size", () => {
    assert.deepEqual(lookUp([ended("a", "somebody-else"), reading("b"), ended("c", "read-2")], sent), {
      verdict: "found",
      providerBatchId: "c",
    });
  });

  it("waits while one that may be it is still being read", () => {
    assert.deepEqual(lookUp([ended("a", "somebody-else"), reading("b")], sent), { verdict: "wait" });
  });

  it("was never taken when the provider has none that is it", () => {
    assert.deepEqual(lookUp([], sent), { verdict: "never_taken" });
    assert.deepEqual(lookUp([ended("a", "somebody-else")], sent), { verdict: "never_taken" });
  });

  it("stays unknown when the key was replaced since: the account asked may not be the one it went to", () => {
    assert.deepEqual(lookUp([], { ...sent, keyReplaced: true }), { verdict: "unknown" });
    // Found all the same, it is known.
    assert.deepEqual(lookUp([ended("a", "read-1")], { ...sent, keyReplaced: true }), { verdict: "found", providerBatchId: "a" });
  });
});

describe("certainlyRefused", () => {
  it("is an answer that turns the request down, and nothing less", () => {
    for (const status of [400, 401, 402, 403, 413, 429]) assert.equal(certainlyRefused(status), true, String(status));
    // No answer at all, one that gave up waiting, or a server that failed after perhaps taking it.
    for (const status of [undefined, 408, 499, 500, 502, 504, 529]) {
      assert.equal(certainlyRefused(status), false, String(status));
    }
  });
});

describe("requestTotal", () => {
  it("counts a batch's requests whatever has become of them", () => {
    assert.equal(requestTotal({ processing: 1, succeeded: 2, errored: 3, canceled: 4, expired: 5 }), 15);
  });
});
