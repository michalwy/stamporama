import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  colnectMarketHeadlineTotal,
  isNoOffersHeadline,
  isPartialHeadlineTotal,
  type MarketHeadlineItem,
} from "../../src/lib/colnect-market-rules";

// A set offer's Colnect figure (#2848): its stamps' figures added up.

function item(id: string, lowest: string | null, median: string | null, count = 3): MarketHeadlineItem {
  return {
    colnectId: id,
    label: `Mi ${id}`,
    unread: false,
    rows: [{ key: "u", name: "Used", colnectGrade: "U", lowest, median, secondLowest: null, othersMedian: null, count, ownCount: 0, lowestListing: null, leftOut: [] }],
  };
}

describe("colnectMarketHeadlineTotal (#2848)", () => {
  it("adds up each stamp's lowest and median, to the cent", () => {
    const total = colnectMarketHeadlineTotal([
      item("1", "0.01", "0.04"),
      item("2", "0.01", "0.03"),
      item("3", "0.10", "0.20"),
    ]);
    // A stamp's 2nd lowest is not known here, so the sum of them is not either (#3039).
    assert.deepEqual(total, { lowest: "0.12", median: "0.27", secondLowest: null, priced: 3, of: 3, wholeOffer: 0 });
  });

  it("leaves out a stamp with no offers, unread or in several conditions, and says how many count", () => {
    const several: MarketHeadlineItem = {
      ...item("4", "1.00", "1.00"),
      rows: [...item("4", "1.00", "1.00").rows, { ...item("4", "2.00", "2.00").rows[0], key: "m" }],
    };
    const total = colnectMarketHeadlineTotal([
      item("1", "0.25", "0.30"),
      item("2", null, null, 0),
      { ...item("3", "5.00", "5.00"), unread: true },
      several,
    ]);
    assert.deepEqual(total, { lowest: "0.25", median: "0.30", secondLowest: null, priced: 1, of: 4, wholeOffer: 0 });
  });

  it("adds up the stamps' 2nd lowest, and has none when a stamp the sum holds has a single offer (#3039)", () => {
    const withSecond = (id: string, lowest: string, second: string | null): MarketHeadlineItem => {
      const base = item(id, lowest, lowest);
      return { ...base, rows: [{ ...base.rows[0], secondLowest: second }] };
    };
    assert.equal(colnectMarketHeadlineTotal([withSecond("1", "0.06", "0.25"), withSecond("2", "0.10", "0.15")])?.secondLowest, "0.40");
    assert.equal(colnectMarketHeadlineTotal([withSecond("1", "0.06", "0.25"), withSecond("2", "0.10", null)])?.secondLowest, null);
    // A stamp with no offers is no part of the sums, so it does not take the 2nd lowest away.
    assert.equal(colnectMarketHeadlineTotal([withSecond("1", "0.06", "0.25"), item("2", null, null, 0)])?.secondLowest, "0.25");
  });

  it("is nothing for one stamp, or when no stamp has a figure", () => {
    assert.equal(colnectMarketHeadlineTotal([item("1", "0.25", "0.30")]), null);
    assert.equal(colnectMarketHeadlineTotal([item("1", null, null, 0), item("2", null, null, 0)]), null);
  });
});

describe("isPartialHeadlineTotal (#2885)", () => {
  it("is true only when the sum covers fewer stamps than the offer has", () => {
    assert.equal(isPartialHeadlineTotal({ lowest: "0.60", median: "0.60", secondLowest: null, priced: 1, of: 4, wholeOffer: 0 }), true);
    assert.equal(isPartialHeadlineTotal({ lowest: "0.30", median: "0.30", secondLowest: null, priced: 2, of: 2, wholeOffer: 0 }), false);
    assert.equal(isPartialHeadlineTotal(null), false);
  });
});

describe("isNoOffersHeadline (#2903)", () => {
  it("is true when every stamp of a set was read and has no offers", () => {
    assert.equal(isNoOffersHeadline([item("1", null, null, 0), item("2", null, null, 0)]), true);
  });

  it("is false for one stamp, a partly or fully priced set, or a stamp unread or without one condition", () => {
    assert.equal(isNoOffersHeadline([item("1", null, null, 0)]), false);
    assert.equal(isNoOffersHeadline([item("1", "0.10", "0.10"), item("2", null, null, 0)]), false);
    assert.equal(isNoOffersHeadline([item("1", "0.10", "0.10"), item("2", "0.20", "0.20")]), false);
    assert.equal(isNoOffersHeadline([item("1", null, null, 0), { ...item("2", null, null, 0), unread: true }]), false);
    assert.equal(isNoOffersHeadline([item("1", null, null, 0), { ...item("2", null, null, 0), rows: [] }]), false);
  });
});
