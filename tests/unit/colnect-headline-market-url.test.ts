import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { colnectHeadlineMarketUrl, type MarketHeadlineItem } from "../../src/lib/colnect-market-rules";

// Each stamp of the Colnect market popup links to its own market search (#3253).

const BASE = "https://colnect.com/en/market/list/category/stamps/condition/";
const TAIL = "/sort_order/ascending/sort/by_price";

function item(id: string, keys: string[], unread = false): MarketHeadlineItem {
  return {
    colnectId: id,
    label: `Mi ${id}`,
    unread,
    rows: keys.map((key) => ({
      key,
      name: key,
      colnectGrade: null,
      lowest: "1.00",
      median: "1.00",
      secondLowest: null,
      othersMedian: null,
      count: 1,
      ownCount: 0,
      lowestListing: null,
      leftOut: [],
    })),
  };
}

describe("colnectHeadlineMarketUrl", () => {
  it("links a stamp to its market in the row's condition", () => {
    const a = item("101", ["4"]);
    assert.equal(colnectHeadlineMarketUrl([a], a, "4"), `${BASE}used/item/101${TAIL}`);
  });

  it("uses the row's own condition when a stamp has several", () => {
    const a = item("101", ["1", "2"]);
    assert.equal(colnectHeadlineMarketUrl([a], a, "2"), `${BASE}mint_hinged/item/101${TAIL}`);
  });

  it("borrows the offer's condition for an unread stamp", () => {
    const a = item("101", ["1"]);
    const b = item("202", [], true);
    assert.equal(colnectHeadlineMarketUrl([a, b], b), `${BASE}mint_never_hinged/item/202${TAIL}`);
  });

  it("gives no link when no condition is known", () => {
    const a = item("101", ["other"]);
    assert.equal(colnectHeadlineMarketUrl([a], a, "other"), null);
  });
});
