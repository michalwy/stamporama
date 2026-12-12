import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { starterPricingStrategy, type PricingFacts, type PricingStrategyDoc } from "../../src/lib/pricing-strategy";
import type { PreviewFacts } from "../../src/lib/pricing-preview";
import {
  STALE_READ_REASON,
  filterReviewPreview,
  narrowReviewPreview,
  reviewPreviewCounts,
  reviewResultCounts,
  reviewPreviewRequests,
  reviewPreviewRows,
  reviewStrategyFor,
  type ReviewPreviewOffer,
} from "../../src/lib/price-review-preview";
import { listingBulkTargets } from "../../src/lib/listing-bulk-scope";

// *Review prices* on the Listing Price review tab (#3046): the Apply pricing preview, read as
// update / keep / skip by the owner's significance rule (2026-12-12).

let n = 0;
const starter = (): PricingStrategyDoc => {
  n = 0;
  return starterPricingStrategy(() => `n${++n}`);
};

const read = (
  over: Partial<PricingFacts["figures"]> = {},
  colnect: PricingFacts["colnect"] = "every-stamp"
): PreviewFacts => ({
  currency: "EUR",
  auction: false,
  facts: {
    figures: {
      minimum: "0.05",
      catalogue: "1.30",
      estimated: "0.80",
      market: null,
      colnectLowest: "0.54",
      colnectSecondLowest: null,
      colnectMedian: "0.59",
      cost: "0.10",
      current: "0.60",
      ...over,
    },
    colnect,
    isSet: false,
  },
  colnectCoverage: { priced: 1, of: 1 },
});

const offer = (no: number, over: Partial<ReviewPreviewOffer> = {}): ReviewPreviewOffer => ({
  offerId: `o${no}`,
  offerNo: no,
  title: `Offer ${no}`,
  strategyId: "s1",
  readFresh: true,
  thresholdPct: 10,
  ...over,
});

describe("reviewPreviewRows", () => {
  const strategies = new Map([["s1", starter()]]);

  it("updates a significant move, keeps a small one, and skips what cannot be judged", () => {
    const facts = new Map<string, PreviewFacts>([
      // 0.60 → 0.53 (lowest − 0.01): −11.7 %, and into first place.
      ["o1", read()],
      // 0.56 → 0.53: −5.4 % but into first place — always an update.
      ["o2", read({ current: "0.56" })],
      // Already first at 0.50 → 0.53: +6 %, still first: kept, reviewed.
      ["o3", read({ current: "0.50" })],
      // Already what the strategy gives.
      ["o4", read({ current: "0.53" })],
      // Read before it became due.
      ["o5", read()],
      // o6 is not live any more: nothing was read for it.
      ["o7", read()],
    ]);
    const rows = reviewPreviewRows(
      strategies,
      [offer(1), offer(2), offer(3), offer(4), offer(5, { readFresh: false }), offer(6), offer(7, { strategyId: null })],
      facts
    );
    assert.deepEqual(
      rows.map((r) => [r.offerNo, r.action, r.price]),
      [
        [1, "update", "0.53"],
        [2, "update", "0.53"],
        [3, "keep", "0.53"],
        [4, "keep", "0.53"],
        [5, "skip", null],
        [6, "skip", null],
        [7, "skip", null],
      ]
    );
    assert.equal(rows[1].verdict?.why, "first-place");
    assert.deepEqual([rows[1].firstBefore, rows[1].firstAfter], [false, true]);
    assert.equal(rows[2].result, "Keep — within 10%");
    assert.equal(rows[3].result, "Keep — no change");
    assert.equal(rows[4].reason, STALE_READ_REASON);
    assert.equal(rows[4].needsColnectRead, true);
    assert.equal(rows[5].reason, "Not live any more");
    assert.equal(rows[6].reason, "No pricing strategy to review by");
  });

  it("cannot tell first place on a partial market, so only the threshold decides", () => {
    const facts = new Map([["o1", read({ current: "0.56" }, "some-stamps")]]);
    const [row] = reviewPreviewRows(strategies, [offer(1)], facts);
    assert.equal(row.firstBefore, null);
  });

  it("counts, filters and writes only the ticked update and keep rows", () => {
    const facts = new Map<string, PreviewFacts>([
      ["o1", read()],
      ["o3", read({ current: "0.50" })],
    ]);
    const rows = reviewPreviewRows(strategies, [offer(1), offer(3), offer(5, { readFresh: false })], facts);
    assert.deepEqual(reviewPreviewCounts(rows), { all: 3, update: 1, keep: 1, skip: 1 });
    assert.deepEqual(filterReviewPreview(rows, "keep").map((r) => r.offerNo), [3]);
    assert.deepEqual(reviewPreviewRequests(rows, new Set()), [
      { offerId: "o1", strategyId: "s1", expected: { action: "update", price: "0.53" } },
      { offerId: "o3", strategyId: "s1", expected: { action: "keep" } },
    ]);
    assert.deepEqual(reviewPreviewRequests(rows, new Set(["o1"])).map((r) => r.offerId), ["o3"]);
  });
});

describe("reviewStrategyFor", () => {
  it("takes the picked strategy, else the offer's own while it exists, else the default", () => {
    const available = new Set(["a", "b"]);
    assert.equal(reviewStrategyFor("b", "a", available, "d"), "b");
    assert.equal(reviewStrategyFor(null, "a", available, "d"), "a");
    assert.equal(reviewStrategyFor(null, "gone", available, "d"), "d");
    assert.equal(reviewStrategyFor(null, null, available, null), null);
  });
});

describe("listingBulkTargets on the Price review tab", () => {
  type Offer = Parameters<typeof listingBulkTargets>[1][number];
  const bulk = (id: string, review: { due: boolean; readFresh: boolean } | null, linked = true): Offer =>
    ({
      id,
      offerNo: 1,
      state: "active",
      listingType: "fixed",
      price: "1.00",
      startingPrice: null,
      suggestedPrice: null,
      costPrice: null,
      readyBlockers: [],
      colnectMarket: linked ? { targets: [{}], readAt: null } : null,
      pricing: { review },
    }) as Offer;

  it("reads only due offers whose read is stale, and marks only due ones reviewed", () => {
    const offers = [
      bulk("stale", { due: true, readFresh: false }),
      bulk("fresh", { due: true, readFresh: true }),
      bulk("notDue", { due: false, readFresh: false }),
      bulk("unlinked", { due: true, readFresh: false }, false),
      bulk("off", null),
    ];
    assert.deepEqual(listingBulkTargets("review-market", offers).map((o) => o.id), ["stale"]);
    assert.deepEqual(listingBulkTargets("reviewed", offers).map((o) => o.id), ["stale", "fresh", "unlinked"]);
  });
});

describe("Review prices filters (#3095)", () => {
  const strategies = new Map([["s1", starter()]]);
  const facts = new Map<string, PreviewFacts>([
    ["o1", read()], // 0.60 → 0.53: update, down
    ["o2", read({ current: "0.40" })], // 0.40 → 0.53: update, up
    ["o3", read({ current: "0.50" })], // +6 %, still first: keep
    ["o4", read()], // stale read: skipped
    ["o5", read()], // stale read: skipped
  ]);
  const rows = reviewPreviewRows(
    strategies,
    [offer(1), offer(2), offer(3), offer(4, { readFresh: false }), offer(5, { readFresh: false })],
    facts
  );
  const ids = (list: { offerId: string }[]) => list.map((r) => r.offerId);
  const all = { filter: "all", rule: null, result: null, change: "any" } as const;

  it("counts each Result line, in the order the rows show them", () => {
    const counts = reviewResultCounts(rows);
    assert.equal(counts.reduce((sum, c) => sum + c.count, 0), rows.length);
    assert.deepEqual(counts.at(-1), { result: `Skipped — ${STALE_READ_REASON}`, count: 2 });
    assert.equal(counts[0].result, rows[0].result);
  });

  it("keeps the rows of one Result line", () => {
    assert.deepEqual(ids(narrowReviewPreview(rows, { ...all, result: `Skipped — ${STALE_READ_REASON}` })), ["o4", "o5"]);
  });

  it("keeps the prices that go down or up, never a row without a new price", () => {
    assert.deepEqual(ids(narrowReviewPreview(rows, { ...all, change: "down" })), ["o1"]);
    assert.deepEqual(ids(narrowReviewPreview(rows, { ...all, change: "up" })), ["o2", "o3"]);
  });

  it("combines with the segment and the rule", () => {
    assert.deepEqual(ids(narrowReviewPreview(rows, { ...all, filter: "update", change: "up" })), ["o2"]);
    assert.deepEqual(ids(narrowReviewPreview(rows, { ...all, rule: 999 })), []);
    assert.deepEqual(ids(narrowReviewPreview(rows, all)), ids(rows));
  });
});
