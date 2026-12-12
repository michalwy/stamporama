import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lotCandidates, lotCouldBeOffer, MARKET_MAX_ITEMS, parseMarketHandoff } from "./colnect-market-handoff";
import type { ColnectMarketLotRead } from "../platform/colnect/market";

// The Colnect market handoff (#2454): what the page writes, as the extension accepts it.

const task = (items: unknown) =>
  JSON.stringify({ v: 1, requestId: "r1", task: { offerId: "o1", collectionId: "c1", items } });

describe("parseMarketHandoff (#2454)", () => {
  it("reads the items, deduplicated", () => {
    const h = parseMarketHandoff(
      task([
        { colnectId: "60512", label: "Mi·PT 789" },
        { colnectId: "60512", label: "Mi·PT 789" },
        { colnectId: "1133075", label: "" },
      ])
    );
    assert.deepEqual(h?.task.items, [
      { colnectId: "60512", label: "Mi·PT 789" },
      { colnectId: "1133075", label: "1133075" },
    ]);
  });

  it("refuses an item id that is not a plain Colnect id — it goes into a path on Colnect", () => {
    assert.equal(parseMarketHandoff(task([{ colnectId: "60512/../sell", label: "x" }])), null);
  });

  it("refuses a task with nothing to read, or more than a read is for", () => {
    assert.equal(parseMarketHandoff(task([])), null);
    const many = Array.from({ length: MARKET_MAX_ITEMS + 1 }, (_, i) => ({ colnectId: String(i + 1) }));
    assert.equal(parseMarketHandoff(task(many)), null);
  });

  it("refuses what is not a handoff", () => {
    assert.equal(parseMarketHandoff(""), null);
    assert.equal(parseMarketHandoff("{"), null);
    assert.equal(parseMarketHandoff(JSON.stringify({ v: 2, requestId: "r", task: {} })), null);
  });
});

describe("lots that could be the offer (#3087)", () => {
  const lot = (over: Partial<ColnectMarketLotRead>): ColnectMarketLotRead => ({
    saleCode: "L1",
    amount: "2.97",
    currency: "EUR",
    originalPrice: null,
    seller: "numfilex2016",
    note: null,
    grades: ["1", "1", "1"],
    count: 3,
    ...over,
  });
  const whole = { grades: ["1", "1", "1"] };

  it("takes a lot with as many items as the offer has stamps, all in the offer's conditions", () => {
    assert.equal(lotCouldBeOffer(lot({}), whole), true);
    assert.equal(lotCouldBeOffer(lot({ count: null }), whole), true);
    assert.equal(lotCouldBeOffer(lot({ grades: ["2", "1", "1"] }), { grades: ["1", "2", "1"] }), true);
  });

  it("leaves a lot of another size, another condition, or a title count that disagrees", () => {
    assert.equal(lotCouldBeOffer(lot({ grades: ["1", "1"] , count: 2 }), whole), false);
    assert.equal(lotCouldBeOffer(lot({ grades: ["1", "1", "4"] }), whole), false);
    assert.equal(lotCouldBeOffer(lot({ grades: ["1", "1", null] }), whole), false);
    assert.equal(lotCouldBeOffer(lot({ count: 8 }), whole), false);
    assert.equal(lotCouldBeOffer(lot({ grades: ["1"], count: 1 }), { grades: ["1"] }), false);
  });

  it("reads each lot once though it is on every stamp's list, cheapest first", () => {
    const item = (lots: ColnectMarketLotRead[]) => ({ colnectId: "1", offers: [], lots: lots.length, lotListings: lots, unreadable: 0, pages: 1, truncated: false });
    const got = lotCandidates(
      [item([lot({ saleCode: "B", amount: "5.00" }), lot({ saleCode: "A" })]), item([lot({ saleCode: "A" }), lot({ saleCode: "C", count: 9 })])],
      whole
    );
    assert.deepEqual(got.map((l) => l.saleCode), ["A", "B"]);
  });

  it("carries the offer's grades in the task, and refuses grades that are not Colnect's", () => {
    const raw = (wholeOffer: unknown) =>
      JSON.stringify({ v: 1, requestId: "r1", task: { offerId: "o1", collectionId: "c1", items: [{ colnectId: "1" }], wholeOffer } });
    assert.deepEqual(parseMarketHandoff(raw({ grades: ["1", "1"] }))?.task.wholeOffer, { grades: ["1", "1"] });
    assert.equal(parseMarketHandoff(raw({ grades: ["1"] }))?.task.wholeOffer, undefined);
    assert.equal(parseMarketHandoff(raw({ grades: ["x"] })), null);
  });
});
