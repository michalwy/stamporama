import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LINK_WALK_GAP_JITTER_MS,
  LINK_WALK_MIN_GAP_MS,
  linkWalkGapMs,
  linkWalkStamps,
  linkWalkSummary,
  linkWalkWaitMs,
  type LinkWalkItem,
} from "../../src/lib/link-all-walk";

function item(over: Partial<LinkWalkItem> & { stampId: string }): LinkWalkItem {
  return {
    label: `Stamp ${over.stampId}`,
    catalogNumbers: [],
    searchUrl: `https://colnect.example/search/${over.stampId}`,
    catalogItemVariant: null,
    matchStampId: over.stampId,
    ...over,
  };
}

const OFFER = { id: "o1", offerNo: 12 };

describe("linkWalkStamps (#2820)", () => {
  it("takes only the rows without an item-ID, in order", () => {
    const stamps = linkWalkStamps(
      OFFER,
      [item({ stampId: "a" }), item({ stampId: "b", searchUrl: null, matchStampId: null }), item({ stampId: "c" })],
      []
    );
    assert.deepEqual(
      stamps.map((s) => s.stampId),
      ["a", "c"]
    );
    assert.equal(stamps[0].offerId, "o1");
    assert.equal(stamps[0].offerNo, 12);
    assert.equal(stamps[0].url, "https://colnect.example/search/a");
  });

  it("hands over the variant a row stands under, named after it", () => {
    const [s] = linkWalkStamps(
      OFFER,
      [item({ stampId: "umbrella", matchStampId: "variant", catalogItemVariant: "Mi·PL 865a", catalogNumbers: ["Mi·PL 865"] })],
      []
    );
    assert.equal(s.stampId, "variant");
    assert.equal(s.label, "Mi·PL 865a");
  });

  it("names a row by its first catalogue number, then its label", () => {
    const stamps = linkWalkStamps(
      OFFER,
      [item({ stampId: "a", catalogNumbers: ["Fi 1", "Mi 2"] }), item({ stampId: "b", label: "Eagle" })],
      []
    );
    assert.deepEqual(
      stamps.map((s) => s.label),
      ["Fi 1", "Eagle"]
    );
  });

  it("skips a stamp the walk already holds, and a stamp twice in the same offer", () => {
    const stamps = linkWalkStamps(
      OFFER,
      [item({ stampId: "a" }), item({ stampId: "b" }), item({ stampId: "b" })],
      ["a"]
    );
    assert.deepEqual(
      stamps.map((s) => s.stampId),
      ["b"]
    );
  });
});

describe("linkWalkSummary", () => {
  it("leaves the zero parts out", () => {
    assert.equal(linkWalkSummary(3, 2, 1), "3 waiting · 2 linked · 1 skipped");
    assert.equal(linkWalkSummary(0, 4, 0), "4 linked");
    assert.equal(linkWalkSummary(0, 0, 0), "");
  });
});

describe("linkWalkWaitMs (#2842)", () => {
  it("counts the gap from one open to the next, the time on the page included", () => {
    assert.equal(linkWalkWaitMs(null, 1_000), 0, "the first search opens at once");
    assert.equal(linkWalkWaitMs(10_000, 13_000, 8_000), 5_000);
    assert.equal(linkWalkWaitMs(10_000, 18_000, 8_000), 0);
    assert.equal(linkWalkWaitMs(10_000, 30_000, 8_000), 0, "a page matched slowly holds nothing back");
  });
  it("draws each gap from the minimum up to the jitter on top", () => {
    assert.equal(linkWalkGapMs(() => 0), LINK_WALK_MIN_GAP_MS);
    assert.equal(linkWalkGapMs(() => 0.999999), LINK_WALK_MIN_GAP_MS + LINK_WALK_GAP_JITTER_MS);
    assert.equal(LINK_WALK_MIN_GAP_MS, 3_000);
    assert.equal(LINK_WALK_GAP_JITTER_MS, 2_000);
  });
  it("defaults to the walk's own gap", () => {
    assert.equal(linkWalkWaitMs(0, 0), LINK_WALK_MIN_GAP_MS);
  });
});
