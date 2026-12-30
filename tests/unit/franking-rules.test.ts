import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  comparePostageStamps,
  faceValueOf,
  fillFranking,
  frankingTotalCents,
  mayFrank,
  postageStampLabel,
  suggestFranking,
  toCents,
  type FrankingStamp,
} from "../../src/lib/franking-rules";

// Which stamps to stick on a letter (#3746): never less than due, the smallest overpayment, the fewest
// stamps, then the stamps there are most of.

function stamp(id: string, value: string, onHand: number, more: Partial<FrankingStamp> = {}): FrankingStamp {
  return { id, mark: null, value, currency: "PLN", abroad: false, onHand, ...more };
}

const STOCK = [
  stamp("5", "5.00", 20),
  stamp("2.7", "2.70", 14),
  stamp("1.6", "1.60", 3),
  stamp("1", "1.00", 40),
  stamp("0.1", "0.10", 60),
];

function found(due: string, stamps: readonly FrankingStamp[]) {
  const answer = suggestFranking(toCents(due), stamps);
  assert.equal(answer.kind, "found");
  if (answer.kind !== "found") throw new Error("unreachable");
  return answer;
}

const counts = (lines: readonly { stampId: string; quantity: number }[]) =>
  Object.fromEntries(lines.map((l) => [l.stampId, l.quantity]));

describe("suggestFranking", () => {
  it("pays exactly where it can, with the fewest stamps", () => {
    const { best, fewer } = found("15.00", STOCK);
    assert.deepEqual(counts(best.lines), { "5": 3 });
    assert.equal(best.overCents, 0);
    assert.equal(fewer, null);
    assert.deepEqual(counts(found("13.50", STOCK).best.lines), { "2.7": 5 });
  });

  it("overpays by as little as it can, and says what fewer stamps would cost", () => {
    const { best, fewer } = found("13.50", [stamp("5", "5.00", 20), stamp("2", "2.00", 14), stamp("1", "1.00", 9), stamp("0.6", "0.60", 3)]);
    assert.equal(best.totalCents, 1360);
    assert.equal(best.overCents, 10);
    assert.equal(best.stamps, 5);
    assert.equal(fewer?.totalCents, 1400);
    assert.equal(fewer?.stamps, 4);
  });

  it("offers no fewer stamps at more than a tenth above", () => {
    assert.equal(found("4.00", [stamp("5", "5.00", 5), stamp("1", "1.00", 5)]).fewer, null);
  });

  it("takes no more of a stamp than there are", () => {
    const { best } = found("15.00", [stamp("5", "5.00", 2), stamp("1", "1.00", 40)]);
    assert.deepEqual(counts(best.lines), { "5": 2, "1": 5 });
  });

  it("spares the stamp that runs out, where the choice is otherwise the same", () => {
    // 3.00 is 2 + 1 or 1.50 twice, two stamps either way.
    const { best } = found("3.00", [stamp("2", "2.00", 2), stamp("1", "1.00", 2), stamp("1.5", "1.50", 50)]);
    assert.deepEqual(counts(best.lines), { "1.5": 2 });
  });

  it("says how much there is when it is not enough", () => {
    assert.deepEqual(suggestFranking(1000, [stamp("1", "1.00", 3)]), { kind: "short", haveCents: 300 });
    assert.deepEqual(suggestFranking(1000, []), { kind: "short", haveCents: 0 });
  });

  it("stays quick and right with many odd values", () => {
    const many = Array.from({ length: 40 }, (_, i) => stamp(`s${i}`, ((i * 7 + 3) / 100).toFixed(2), 100));
    const started = performance.now();
    const { best } = found("99.99", many);
    assert.equal(frankingTotalCents(best.lines, many), best.totalCents);
    assert.ok(best.totalCents >= 9999);
    assert.ok(performance.now() - started < 3000);
  });
});

describe("mayFrank", () => {
  const letterStamp = stamp("A", "4.90", 5, { mark: "A" });
  it("keeps a stamp without a printed value to letters within the country, unless its switch is on", () => {
    assert.equal(mayFrank(letterStamp, { currency: "PLN", to: "domestic" }), true);
    assert.equal(mayFrank(letterStamp, { currency: "PLN", to: "abroad" }), false);
    assert.equal(mayFrank(letterStamp, { currency: "PLN", to: null }), false);
    assert.equal(mayFrank({ ...letterStamp, abroad: true }, { currency: "PLN", to: "abroad" }), true);
  });
  it("takes a printed value anywhere, in its own currency", () => {
    assert.equal(mayFrank(STOCK[0], { currency: "PLN", to: "abroad" }), true);
    assert.equal(mayFrank(STOCK[0], { currency: "EUR", to: "abroad" }), false);
  });
});

describe("fillFranking", () => {
  it("keeps what was chosen and adds what is missing", () => {
    const filled = fillFranking(1500, [{ stampId: "2.7", quantity: 1 }], STOCK);
    assert.ok(filled);
    assert.ok(counts(filled)["2.7"] >= 1);
    assert.ok(frankingTotalCents(filled, STOCK) >= 1500);
  });
  it("answers null when the rest cannot be reached", () => {
    assert.equal(fillFranking(1500, [], [stamp("1", "1.00", 3)]), null);
  });
  it("counts what was chosen against what there is", () => {
    const filled = fillFranking(1000, [{ stampId: "5", quantity: 1 }], [stamp("5", "5.00", 1), stamp("1", "1.00", 9)]);
    assert.deepEqual(filled && counts(filled), { "5": 1, "1": 5 });
  });
});

describe("naming and order", () => {
  it("calls a stamp by its mark, else by its value", () => {
    assert.equal(postageStampLabel(stamp("x", "5.00", 1)), "5.00 PLN");
    assert.equal(postageStampLabel(stamp("x", "4.90", 1, { mark: "1st" })), "1st");
  });
  it("lists the highest value first", () => {
    assert.deepEqual([...STOCK].reverse().sort(comparePostageStamps).map((s) => s.id), ["5", "2.7", "1.6", "1", "0.1"]);
  });
});

// The price of a purchase line until one is given (#3764).
describe("faceValueOf", () => {
  const one = { value: "5.80", currency: "PLN" };

  it("is how many times what one pays, to the cent", () => {
    assert.equal(faceValueOf(one, 3, "PLN"), "17.40");
    assert.equal(faceValueOf({ value: "0.10", currency: "PLN" }, 3, "PLN"), "0.30");
  });

  it("says nothing in another currency, and without a value or a count", () => {
    assert.equal(faceValueOf(one, 3, "EUR"), null);
    assert.equal(faceValueOf(one, 0, "PLN"), null);
    assert.equal(faceValueOf({ value: "", currency: "PLN" }, 3, "PLN"), null);
    assert.equal(faceValueOf({ value: "abc", currency: "PLN" }, 3, "PLN"), null);
  });
});
