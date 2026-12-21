import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ESCALATION_MODEL } from "../../src/lib/ai-suggestions/models";
import { isUnsureShortlist, shouldEscalate } from "../../src/lib/ai-suggestions/shortlist-rules";
import { aiEscalationText } from "../../src/lib/ai-suggestions/status-text";

// A second read by Sonnet when Haiku is unsure of a tile (#3272; ADR-0089 §1). "Unsure" is the
// model's own word: no row it called most likely, or nothing that fits.

const row = (likelihood: string) => ({ likelihood });

describe("isUnsureShortlist (#3272)", () => {
  it("is unsure with no most-likely row, or an empty list", () => {
    assert.equal(isUnsureShortlist([]), true);
    assert.equal(isUnsureShortlist([row("possible"), row("less_likely")]), true);
  });

  it("is sure when any row is most likely", () => {
    assert.equal(isUnsureShortlist([row("possible"), row("most_likely")]), false);
    assert.equal(isUnsureShortlist([row("most_likely")]), false);
  });
});

describe("shouldEscalate (#3272)", () => {
  const unsure = { switchOn: true, model: "claude-haiku-5-5", rows: [row("possible")], suggestAgain: false };

  it("escalates an unsure Haiku read with the switch on", () => {
    assert.equal(shouldEscalate(unsure), true);
    assert.equal(shouldEscalate({ ...unsure, rows: [] }), true);
  });

  it("does not escalate a confident read", () => {
    assert.equal(shouldEscalate({ ...unsure, rows: [row("most_likely"), row("possible")] }), false);
  });

  it("does not escalate with the switch off", () => {
    assert.equal(shouldEscalate({ ...unsure, switchOn: false }), false);
  });

  it("does not escalate a read that was Sonnet's already — one second read, never a third", () => {
    assert.equal(shouldEscalate({ ...unsure, model: ESCALATION_MODEL }), false);
    assert.equal(shouldEscalate({ ...unsure, model: "claude-sonnet-5-5" }), false, "nor one by the Sonnet it replaced (#3439)");
  });

  it("does not escalate Suggest again on a tile already read", () => {
    assert.equal(shouldEscalate({ ...unsure, suggestAgain: true }), false);
  });
});

describe("aiEscalationText (#3272)", () => {
  it("says nothing without second reads", () => {
    assert.equal(aiEscalationText({ escalations: 0, escalationMicroUsd: 0 }), null);
  });

  it("counts them and their cost, rounded up to a cent", () => {
    assert.equal(aiEscalationText({ escalations: 1, escalationMicroUsd: 25_000 }), "1 second read by Sonnet (0.03 USD)");
    assert.equal(aiEscalationText({ escalations: 3, escalationMicroUsd: 75_001 }), "3 second reads by Sonnet (0.08 USD)");
  });
});
