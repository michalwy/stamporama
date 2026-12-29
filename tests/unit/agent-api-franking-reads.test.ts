import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  agentFranking,
  agentPostageStamp,
  agentSuggestion,
  parseStampsOnLetter,
  parseStampsToAdd,
} from "../../src/lib/agent-api/franking-reads";
import { ApiError } from "../../src/lib/agent-api/errors";

// Postage stamps for an agent (#3746): the grammar it writes them in, and what it is told.

const FIVE = { id: "p5", mark: null, value: "5.00", currency: "PLN" };
const OUTLOOK = { went: 7, lastsWeeks: 17.142857, runningLow: false, toBuy: 0 };
const LETTER = { id: "pA", mark: "A", value: "4.90", currency: "PLN" };
/** None on hand came from a purchase. */
const UNBOUGHT = { costOnHand: "49.00", withoutPurchase: 10, batches: [] };
/** As the stock of a stamp reads: 1 without a purchase, then 5 bought at 4.00 each. */
const ON_HAND = { loose: 1, batches: [{ purchase: {}, left: 5, unitCostBase: 4 }] };

function refuses(run: () => unknown, words: RegExp) {
  assert.throws(run, (e) => e instanceof ApiError && words.test(e.message));
}

describe("stamps as an agent writes them", () => {
  it("reads a number as a printed value and anything else as a mark", () => {
    assert.deepEqual(parseStampsToAdd(["5: 20", "2.7:3", "A: 30", "1st class: 2"]), [
      { kind: "printed", value: "5.00", count: 20 },
      { kind: "printed", value: "2.70", count: 3 },
      { kind: "mark", mark: "A", count: 30 },
      { kind: "mark", mark: "1st class", count: 2 },
    ]);
    refuses(() => parseStampsToAdd(["5.00"]), /stamp: quantity/);
    refuses(() => parseStampsToAdd(["5.00: 0"]), /at least 1/);
  });

  it("finds a stamp by its value, its mark or its id", () => {
    assert.deepEqual(parseStampsOnLetter(["5: 2", "a: 1", "5.00 PLN: 1", "pA: 1"], [FIVE, LETTER]), [
      { stampId: "p5", quantity: 2 },
      { stampId: "pA", quantity: 1 },
      { stampId: "p5", quantity: 1 },
      { stampId: "pA", quantity: 1 },
    ]);
    refuses(() => parseStampsOnLetter(["6.00: 1"], [FIVE, LETTER]), /not a postage stamp/);
    refuses(() => parseStampsOnLetter(["5: 1"], [FIVE, { ...FIVE, id: "e5", currency: "EUR" }]), /matches 2/);
  });
});

describe("what an agent is told", () => {
  it("names a stamp, what it pays and how many there are", () => {
    assert.deepEqual(agentPostageStamp({ ...LETTER, ...OUTLOOK, ...UNBOUGHT, abroad: false, onHand: 10, service: { label: "Post / Letter" } }, "PLN"), {
      stampId: "pA",
      stamp: "A",
      printedValue: false,
      value: "4.90",
      currency: "PLN",
      worthOfService: "Post / Letter",
      abroad: false,
      onHand: 10,
      worthOnHand: "49.00",
      costOnHand: "49.00",
      costCurrency: "PLN",
      withoutPurchase: 10,
      batches: [],
      usedIn12Weeks: 7,
      lastsWeeks: 17.1,
      runningLow: false,
      buyFor8Weeks: 0,
    });
    assert.equal(agentPostageStamp({ ...FIVE, ...OUTLOOK, ...UNBOUGHT, abroad: false, onHand: 1, service: null }, "PLN").abroad, null);
  });

  it("tells a suggestion, and what is missing when there is none", () => {
    const line = { stampId: "p5", quantity: 2 };
    const best = { lines: [line], stamps: 2, totalCents: 1000, overCents: 10 };
    assert.deepEqual(agentSuggestion({ kind: "found", best, fewer: null }, 990, [{ ...FIVE, ...ON_HAND }], "PLN"), {
      suggested: { stamps: [{ stampId: "p5", stamp: "5.00 PLN", value: "5.00", quantity: 2 }], count: 2, total: "10.00", over: "0.10", cost: "9.00", costCurrency: "PLN" },
      fewerStamps: null,
      short: null,
    });
    assert.deepEqual(agentSuggestion({ kind: "short", haveCents: 400 }, 990, [{ ...FIVE, ...ON_HAND }], "PLN").short, { have: "4.00", missing: "5.90" });
  });

  it("tells what is stuck on a letter", () => {
    assert.equal(agentFranking(null, "PLN"), null);
    const stuckOn = {
      kind: "stock",
      lines: [{ stampId: "p5", mark: null, value: "5.00", currency: "PLN", quantity: 2 }],
      stamps: 2,
      total: "10.00",
      currency: "PLN",
      due: "9.90",
      over: "0.10",
      cost: { base: "8.00", unratedStamps: 0 },
    };
    const answer = agentFranking(stuckOn, "PLN");
    assert.equal(answer?.recorded, "from stock");
    assert.equal(agentFranking({ ...stuckOn, kind: "past" }, "PLN")?.recorded, "filled in afterwards");
    // No stamps are known, which is not a letter of 0.00.
    const forgotten = agentFranking({ ...stuckOn, kind: "unknown", lines: [], stamps: 0, total: "0.00", over: "-9.90", cost: null }, "PLN");
    assert.deepEqual([forgotten?.recorded, forgotten?.total, forgotten?.over], ["not known", null, null]);
    assert.deepEqual(answer?.stamps, [{ stampId: "p5", stamp: "5.00 PLN", value: "5.00", quantity: 2 }]);
    assert.equal(answer?.over, "0.10");
    assert.deepEqual([answer?.cost, answer?.costCurrency, forgotten?.cost, forgotten?.costCurrency], ["8.00", "PLN", null, null]);
  });
});
