import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  colnectMarketUnread,
  listingBulkConfirm,
  listingBulkNothing,
  listingBulkTargets,
} from "../../src/lib/listing-bulk-scope";
import type { PrepareOffer } from "../../src/lib/offers/prepare";

// The Listing bar's buttons with nothing ticked (#3029): which offers of the whole filtered list each
// one reaches, and what the confirmation says before it runs.

type Offer = Parameters<typeof listingBulkTargets>[1][number];

function offer(id: string, over: Partial<Offer> = {}): Offer {
  return {
    id,
    offerNo: Number(id.replace(/\D/g, "")) || 1,
    state: "preparing",
    listingType: "fixed",
    price: "0.00",
    startingPrice: null,
    suggestedPrice: null,
    costPrice: null,
    readyBlockers: [],
    colnectMarket: null,
    ...over,
  } as Offer;
}

const target = { colnectId: "1", label: "Fi 1" };
const coverBlocker = {
  code: "photo-covers-unchecked",
  title: "",
  message: "",
  subjects: [],
  stampIds: [],
  count: 3,
} as unknown as PrepareOffer["readyBlockers"][number];
const unlinkedBlocker = { code: "missing-catalog-id" } as unknown as PrepareOffer["readyBlockers"][number];

describe("Check Colnect market over the filtered list (#3029)", () => {
  it("reaches the offers linked to Colnect whose market was never read", () => {
    const offers = [
      offer("o1", { colnectMarket: { targets: [target], readAt: null } }),
      offer("o2", { colnectMarket: { targets: [target], readAt: new Date("2026-12-11") } }),
      offer("o3", { colnectMarket: { targets: [], readAt: null } }),
      offer("o4", { colnectMarket: null }),
      // As the list's JSON delivers it: a string, still a read.
      offer("o5", { colnectMarket: { targets: [target], readAt: "2026-12-11T10:00:00.000Z" } }),
    ];
    assert.deepEqual(
      listingBulkTargets("market", offers).map((o) => o.id),
      ["o1"]
    );
    assert.equal(colnectMarketUnread(offers[0]), true);
    assert.equal(colnectMarketUnread(offers[3]), false);
  });
});

describe("the other actions over the filtered list (#3029)", () => {
  const offers = [
    offer("o1", { suggestedPrice: "1.00", costPrice: "0.50" }),
    offer("o2", { price: "2.00", suggestedPrice: "1.00", costPrice: "0.50", state: "ready" }),
    offer("o3", { costPrice: "0.20", readyBlockers: [coverBlocker] }),
    offer("o4", { readyBlockers: [unlinkedBlocker] }),
  ];

  it("takes an offer with only a partial Estimated into Use estimated price, to name why it is not priced (#3047)", () => {
    const partial = { amount: "0.07", estimatedCopies: 2, copies: 3 };
    assert.deepEqual(
      listingBulkTargets("estimated", [
        offer("o1", { estimatePartial: partial }),
        offer("o2", { price: "2.00", estimatePartial: partial }),
        offer("o3"),
      ]).map((o) => o.id),
      ["o1"]
    );
  });

  it("prices only offers without a price that have the figure", () => {
    assert.deepEqual(
      listingBulkTargets("estimated", offers).map((o) => o.id),
      ["o1"]
    );
    assert.deepEqual(
      listingBulkTargets("cost", offers).map((o) => o.id),
      ["o1", "o3"]
    );
  });

  it("walks covers and links only where there is something to do", () => {
    assert.deepEqual(
      listingBulkTargets("covers", offers).map((o) => o.id),
      ["o3"]
    );
    assert.deepEqual(
      listingBulkTargets("link", offers).map((o) => o.id),
      ["o4"]
    );
  });

  it("marks ready only offers still being prepared, and regenerates every one", () => {
    assert.deepEqual(
      listingBulkTargets("ready", offers).map((o) => o.id),
      ["o1", "o3", "o4"]
    );
    assert.equal(listingBulkTargets("regenerate", offers).length, 4);
  });
});

describe("what the collector is asked (#3029)", () => {
  it("names how many of the matched offers the action reaches", () => {
    const c = listingBulkConfirm("market", 37, 120);
    assert.equal(c.title, "Check Colnect market for 37 offers?");
    assert.equal(c.actionLabel, "Check Colnect market (37)");
    assert.match(c.message, /37 of the 120 offers the filters match/);
    assert.match(c.message, /no Colnect price read yet/);
    assert.match(c.message, /Nothing is sent to Colnect/);
  });

  it("says all when every matched offer is reached, and reads well for one", () => {
    assert.match(listingBulkConfirm("ready", 5, 5).message, /All 5 offers the filters match/);
    assert.equal(listingBulkConfirm("cost", 1, 1).title, "Use cost as price for 1 offer?");
    assert.match(listingBulkConfirm("cost", 1, 1).message, /The one offer the filters match/);
    assert.match(listingBulkConfirm("regenerate", 9, 9).message, /All 9 offers the filters match/);
  });

  it("explains why nothing ran", () => {
    assert.equal(listingBulkNothing("market", 0), "No offer matches these filters.");
    assert.equal(
      listingBulkNothing("market", 12),
      "None of the 12 offers the filters match are linked to Colnect and have no Colnect price read yet."
    );
  });
});

describe("Clear prices (#3041)", () => {
  it("reaches only offers being prepared that have a price", () => {
    const offers = [
      offer("o1", { price: "2.00" }),
      offer("o2", { price: "2.00", state: "ready" }),
      offer("o3"),
      offer("o4", { listingType: "auction", startingPrice: "1.00" } as Partial<Offer>),
    ];
    assert.deepEqual(
      listingBulkTargets("clear", offers).map((o) => o.id),
      ["o1", "o4"]
    );
  });

  it("asks first over ticked rows too, saying how many of them it reaches", () => {
    const c = listingBulkConfirm("clear", 3, 5, "ticked");
    assert.equal(c.title, "Clear prices for 3 offers?");
    assert.match(c.message, /^3 of the 5 offers ticked are being prepared and have a price\./);
    assert.match(c.message, /nothing is sent to Colnect/);
    assert.doesNotMatch(c.message, /Nothing is ticked/);
  });
});
