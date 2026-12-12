import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LISTING_COLNECT_FILTERS,
  offersInColnectState,
  readListingColnectFilter,
} from "../../src/lib/listing-colnect-filter";
import type { ColnectPricingState } from "../../src/lib/pricing-strategy";

// The Listing screen's Colnect price filter (#3041): its values are the states a pricing strategy
// reads, and an offer matches when its state is the one chosen.

describe("the Colnect price filter (#3041)", () => {
  it("offers every Colnect state but not-colnect, the reads' answers first", () => {
    assert.deepEqual(
      LISTING_COLNECT_FILTERS.map((f) => f.value),
      ["not-read", "no-offers", "some-stamps", "every-stamp", "not-linked", "variant-unknown", "unclear"]
    );
  });

  it("reads only its own values from the address", () => {
    assert.equal(readListingColnectFilter("no-offers"), "no-offers");
    assert.equal(readListingColnectFilter("not-colnect"), undefined);
    assert.equal(readListingColnectFilter("whatever"), undefined);
    assert.equal(readListingColnectFilter(null), undefined);
  });

  it("keeps the offers in the chosen state, in order", () => {
    const states = new Map<string, ColnectPricingState>([
      ["a", "not-read"],
      ["b", "no-offers"],
      ["c", "not-read"],
      ["d", "some-stamps"],
    ]);
    assert.deepEqual(offersInColnectState(states, "not-read"), ["a", "c"]);
    assert.deepEqual(offersInColnectState(states, "every-stamp"), []);
  });
});
