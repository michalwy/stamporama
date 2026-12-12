import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  describePriceReviewVerdict,
  formatChangePct,
  isFirstOnColnect,
  priceChangePct,
  priceReviewDueWords,
  priceReviewReadIsFresh,
  priceReviewStatus,
  priceReviewVerdict,
  type PriceReviewInput,
} from "../../src/lib/price-review";

// Price review of live Colnect offers (#3046): when a price is due, which Colnect read may judge it,
// and whether a re-priced figure is worth an update (the owner's rules, 2026-12-12).

const day = (d: number) => new Date(Date.UTC(2026, 11, d, 12));

const input = (over: Partial<PriceReviewInput> = {}): PriceReviewInput => ({
  priceSetAt: day(1),
  priceReviewedAt: null,
  listingDate: null,
  createdAt: day(1),
  strategyChangedAt: null,
  periodDays: 10,
  ...over,
});

describe("priceReviewStatus", () => {
  it("is never due while the platform states no period", () => {
    const s = priceReviewStatus(input({ periodDays: null, strategyChangedAt: day(5) }), day(30));
    assert.equal(s.due, false);
    assert.equal(s.periodDueAt, null);
  });

  it("is due once the period has passed since the price was set", () => {
    assert.equal(priceReviewStatus(input(), day(10)).due, false);
    const s = priceReviewStatus(input(), day(11));
    assert.equal(s.due, true);
    assert.equal(s.reason, "period");
    assert.deepEqual(s.dueSince, day(11));
  });

  it("counts the period from the later of price set and reviewed", () => {
    const s = priceReviewStatus(input({ priceReviewedAt: day(8) }), day(15));
    assert.equal(s.due, false);
    assert.deepEqual(s.reference, day(8));
    assert.deepEqual(s.periodDueAt, day(18));
  });

  it("falls back to the listing date, then creation, for an undated price", () => {
    assert.deepEqual(priceReviewStatus(input({ priceSetAt: null, listingDate: day(3) }), day(4)).reference, day(3));
    assert.deepEqual(priceReviewStatus(input({ priceSetAt: null, createdAt: day(2) }), day(4)).reference, day(2));
  });

  it("is due at once when the strategy that set the price was edited after it", () => {
    const s = priceReviewStatus(input({ strategyChangedAt: day(4) }), day(5));
    assert.equal(s.due, true);
    assert.equal(s.reason, "strategy");
    assert.deepEqual(s.dueSince, day(4));
    // A strategy edited before the price was set changes nothing.
    assert.equal(priceReviewStatus(input({ priceSetAt: day(4), strategyChangedAt: day(3) }), day(5)).due, false);
  });

  it("names the period first when both hold", () => {
    assert.equal(priceReviewStatus(input({ strategyChangedAt: day(4) }), day(20)).reason, "period");
  });
});

describe("priceReviewReadIsFresh", () => {
  it("wants a read from on or after the period's end when the period passed", () => {
    const s = priceReviewStatus(input(), day(20));
    assert.equal(priceReviewReadIsFresh(s, day(10)), false);
    assert.equal(priceReviewReadIsFresh(s, day(11)), true);
    assert.equal(priceReviewReadIsFresh(s, null), false);
  });

  it("keeps a read taken since the price was set when only the strategy changed", () => {
    const s = priceReviewStatus(input({ strategyChangedAt: day(4) }), day(5));
    assert.equal(priceReviewReadIsFresh(s, day(2)), true);
    assert.equal(priceReviewReadIsFresh(s, new Date(Date.UTC(2026, 10, 30))), false);
  });
});

describe("isFirstOnColnect", () => {
  it("is first only strictly below every other seller", () => {
    assert.equal(isFirstOnColnect("0.53", "0.54", true), true);
    assert.equal(isFirstOnColnect("0.54", "0.54", true), false);
    assert.equal(isFirstOnColnect("0.60", "0.54", true), false);
  });

  it("is first with nobody else selling, and unknown without a price or a full market", () => {
    assert.equal(isFirstOnColnect("0.50", null, true), true);
    assert.equal(isFirstOnColnect(null, "0.54", true), null);
    assert.equal(isFirstOnColnect("0.00", "0.54", true), null);
    assert.equal(isFirstOnColnect("0.50", "0.54", false), null);
  });
});

describe("priceReviewVerdict", () => {
  const verdict = (current: string | null, proposed: string, thresholdPct: number | null, first: [boolean | null, boolean | null] = [null, null]) =>
    priceReviewVerdict({ current, proposed, thresholdPct, firstBefore: first[0], firstAfter: first[1] });

  it("keeps an unchanged price", () => {
    assert.deepEqual(verdict("1.00", "1.00", 10), { action: "keep", why: "no-change", changePct: 0 });
  });

  it("updates a move of at least the threshold, relative to the current price", () => {
    assert.equal(verdict("1.00", "1.10", 10).action, "update");
    assert.equal(verdict("1.00", "0.90", 10).action, "update");
    assert.equal(verdict("1.00", "1.09", 10).action, "keep");
    assert.equal(verdict("10.00", "10.99", 10).why, "within-threshold");
  });

  it("updates a change of first place on Colnect however small", () => {
    const v = verdict("1.00", "0.99", 10, [false, true]);
    assert.equal(v.action, "update");
    assert.equal(v.why, "first-place");
    assert.equal(verdict("0.99", "1.00", 10, [true, false]).why, "first-place");
    assert.equal(verdict("1.00", "0.99", 10, [true, true]).action, "keep");
    assert.equal(verdict("1.00", "0.99", 10, [null, true]).action, "keep");
  });

  it("counts every move without a threshold, and always prices an offer with none", () => {
    assert.equal(verdict("1.00", "1.01", null).action, "update");
    assert.equal(verdict(null, "1.00", 10).why, "no-price");
    assert.equal(verdict("0.00", "1.00", 10).why, "no-price");
  });

  it("says the verdict in words", () => {
    assert.equal(describePriceReviewVerdict(verdict("1.00", "1.05", 10), 10), "Keep — within 10%");
    assert.equal(describePriceReviewVerdict(verdict("1.00", "1.00", 10), 10), "Keep — no change");
    assert.equal(describePriceReviewVerdict(verdict("1.00", "0.99", 10, [false, true]), 10), "Update — first place changes");
    assert.equal(describePriceReviewVerdict(verdict("1.00", "1.50", 10), 10), "Update");
  });
});

describe("priceChangePct and due words", () => {
  it("states the change to one decimal", () => {
    assert.equal(priceChangePct("0.60", "0.53"), -11.7);
    assert.equal(priceChangePct(null, "0.53"), null);
  });

  it("says why and since when an offer is due", () => {
    assert.equal(priceReviewDueWords("period", day(1), day(19)), "Due 18 days ago");
    assert.equal(priceReviewDueWords("period", day(5), day(5)), "Due today");
    assert.equal(priceReviewDueWords("strategy", day(4), day(5)), "Strategy edited yesterday");
  });
});

describe("formatChangePct", () => {
  it("writes the Change column in whole, signed percents (#3097)", () => {
    assert.equal(formatChangePct(-41.666), "−42%");
    assert.equal(formatChangePct(7.69), "+8%");
    assert.equal(formatChangePct(5), "+5%");
    assert.equal(formatChangePct(-6.7), "−7%");
    assert.equal(formatChangePct(0), "0%");
  });

  it("keeps the direction of a change that rounds to nothing", () => {
    assert.equal(formatChangePct(0.3), "+<1%");
    assert.equal(formatChangePct(-0.4), "−<1%");
  });
});
