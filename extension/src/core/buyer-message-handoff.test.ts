import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BUYER_MESSAGE_NEXT_STEP,
  describeBuyerMessageFailure,
  describeBuyerMessageFilled,
  parseBuyerMessageHandoff,
} from "./buyer-message-handoff";

// The message handoff opens tabs on the addresses it carries and fills somebody else's form (#2919),
// so a task missing what it fills, or carrying an address that is not an https page, is no task.

const task = {
  saleId: "s1",
  collectionId: "c1",
  orderUrl: "https://colnect.com/en/transaction/show/id/hOSzs",
  composeUrl: "https://colnect.com/en/forums/ucp.php?i=pm&mode=compose&ask=abc",
  body: "Hello,\n\nhttps://example.test/s/x",
  label: "the buyer anna",
};

const raw = (t: Record<string, unknown>) => JSON.stringify({ v: 1, requestId: " r1 ", task: t });

describe("parseBuyerMessageHandoff (#2919)", () => {
  it("reads a complete task, with or without a compose address", () => {
    assert.deepEqual(parseBuyerMessageHandoff(raw(task)), { v: 1, requestId: "r1", task });
    assert.equal(parseBuyerMessageHandoff(raw({ ...task, composeUrl: null }))?.task.composeUrl, null);
  });

  it("refuses a task without a body, with a non-https address, or a foreign node", () => {
    assert.equal(parseBuyerMessageHandoff(raw({ ...task, body: "  " })), null);
    assert.equal(parseBuyerMessageHandoff(raw({ ...task, orderUrl: "javascript:alert(1)" })), null);
    assert.equal(parseBuyerMessageHandoff(raw({ ...task, orderUrl: "http://colnect.com/x" })), null);
    assert.equal(parseBuyerMessageHandoff(raw({ ...task, composeUrl: "ftp://colnect.com/x" })), null);
    assert.equal(parseBuyerMessageHandoff(raw({ ...task, body: "x".repeat(10_001) })), null);
    assert.equal(parseBuyerMessageHandoff("{"), null);
    assert.equal(parseBuyerMessageHandoff(JSON.stringify({ v: 2, requestId: "r", task })), null);
  });

  it("says where the message is, and that nothing was sent when it failed", () => {
    assert.match(describeBuyerMessageFilled(task, "Colnect"), /the buyer anna.*Colnect's own Submit/);
    assert.equal(describeBuyerMessageFailure("Boom."), `Boom. ${BUYER_MESSAGE_NEXT_STEP}`);
  });
});
