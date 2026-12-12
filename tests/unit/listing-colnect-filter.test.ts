import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LISTING_COLNECT_FILTERS,
  offersInColnectState,
  readListingColnectFilter,
} from "../../src/lib/listing-colnect-filter";
import type { ListingColnectFacts } from "../../src/lib/listing-colnect-filter";

// The Listing screen's Colnect price filter (#3041): its values are the states a pricing strategy
// reads, and an offer matches when its state is the one chosen.

describe("the Colnect price filter (#3041)", () => {
  it("offers every Colnect state but not-colnect, the reads' answers first", () => {
    assert.deepEqual(
      LISTING_COLNECT_FILTERS.map((f) => f.value),
      [
        "no-warnings",
        "any-warning",
        "not-read",
        "no-offers",
        "some-stamps",
        "every-stamp",
        "lowest-outlier",
        "lowest-set-like",
        "not-linked",
        "variant-unknown",
        "unclear",
      ]
    );
  });

  it("reads only its own values from the address", () => {
    assert.equal(readListingColnectFilter("no-offers"), "no-offers");
    assert.equal(readListingColnectFilter("lowest-outlier"), "lowest-outlier");
    assert.equal(readListingColnectFilter("not-colnect"), undefined);
    assert.equal(readListingColnectFilter("whatever"), undefined);
    assert.equal(readListingColnectFilter(null), undefined);
  });

  it("keeps the offers in the chosen state, in order", () => {
    const states = new Map<string, ListingColnectFacts>([
      ["a", { state: "not-read", outlier: false }],
      ["b", { state: "no-offers", outlier: false }],
      ["c", { state: "not-read", outlier: false }],
      ["d", { state: "some-stamps", outlier: true }],
      ["e", { state: "every-stamp", outlier: true }],
    ]);
    assert.deepEqual(offersInColnectState(states, "not-read"), ["a", "c"]);
    assert.deepEqual(offersInColnectState(states, "every-stamp"), ["e"]);
  });

  it("keeps the offers whose lowest is an outlier, whatever else their state says (#3039)", () => {
    const states = new Map<string, ListingColnectFacts>([
      ["a", { state: "every-stamp", outlier: false }],
      ["b", { state: "every-stamp", outlier: true }],
      ["c", { state: "some-stamps", outlier: true }],
    ]);
    assert.deepEqual(offersInColnectState(states, "lowest-outlier"), ["b", "c"]);
  });

  it("keeps the offers whose lowest may be a set (#3085)", () => {
    const states = new Map<string, ListingColnectFacts>([
      ["a", { state: "every-stamp", outlier: false, setLike: true }],
      ["b", { state: "every-stamp", outlier: true }],
    ]);
    assert.deepEqual(offersInColnectState(states, "lowest-set-like"), ["a"]);
    assert.equal(readListingColnectFilter("lowest-set-like"), "lowest-set-like");
  });

  it("splits the read offers into no warnings and any warning (#3086)", () => {
    const states = new Map<string, ListingColnectFacts>([
      ["clean", { state: "every-stamp", outlier: false, setLike: false }],
      ["none", { state: "no-offers", outlier: false }],
      ["part", { state: "some-stamps", outlier: false }],
      ["outlier", { state: "every-stamp", outlier: true }],
      ["set", { state: "some-stamps", outlier: false, setLike: true }],
      ["both", { state: "every-stamp", outlier: true, setLike: true }],
      ["unread", { state: "not-read", outlier: false }],
      ["unlinked", { state: "not-linked", outlier: false }],
      ["unclear", { state: "unclear", outlier: false }],
    ]);
    assert.deepEqual(offersInColnectState(states, "no-warnings"), ["clean", "none", "part"]);
    assert.deepEqual(offersInColnectState(states, "any-warning"), ["outlier", "set", "both"]);
    assert.equal(readListingColnectFilter("no-warnings"), "no-warnings");
    assert.equal(readListingColnectFilter("any-warning"), "any-warning");
  });
});
