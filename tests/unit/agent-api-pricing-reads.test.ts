import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  agentColnectMarket,
  agentPricingPreviewRow,
  agentPricingStrategy,
  parsePricingOfferEntries,
  parseStrategyDefinition,
  pickStrategy,
  type OfferPricingFactsRow,
} from "../../src/lib/agent-api/pricing-reads";
import { evaluatePricingStrategy, starterPricingStrategy, type PricingFacts } from "../../src/lib/pricing-strategy";
import type { PricingPreviewRow } from "../../src/lib/pricing-preview";

// The pure half of the pricing operations (#2984): how a strategy is read off the wire, what an
// offer's Colnect market is said as, and what a preview row tells an agent.

const FIGURES = {
  minimum: "0.50",
  catalogue: "30.00",
  estimated: "4.00",
  market: null,
  colnectLowest: "1.20",
  colnectSecondLowest: null,
  colnectMedian: "1.50",
  cost: null,
  current: null,
};

const facts = (over: Partial<PricingFacts> = {}): PricingFacts => ({
  figures: { ...FIGURES },
  colnect: "every-stamp",
  isSet: false,
  ...over,
});

describe("parseStrategyDefinition (#2984)", () => {
  it("builds the tree a rule list stands for, block ids filled in", () => {
    const doc = parseStrategyDefinition(
      JSON.stringify({
        rules: [{ when: [{ kind: "colnect", is: "no-offers" }], then: { price: { base: "estimated" } } }],
        otherwise: { price: { base: "colnectLowest", change: { kind: "minus-amount", value: "0.01" } } },
      })
    );
    assert.equal(doc.root.type, "if");
    const outcome = evaluatePricingStrategy(doc, facts());
    assert.equal(outcome.kind, "price");
    assert.equal(outcome.kind === "price" ? outcome.price : null, "1.19");
    const none = evaluatePricingStrategy(doc, facts({ colnect: "no-offers", figures: { ...FIGURES, colnectLowest: null, colnectMedian: null } }));
    assert.equal(none.kind === "price" ? none.price : null, "4.00");
  });

  it("takes a leaf that keeps the offer, both ways of writing it", () => {
    const list = parseStrategyDefinition(JSON.stringify({ rules: [], otherwise: { keep: true } }));
    assert.equal(list.root.type, "keep");
    const tree = parseStrategyDefinition(JSON.stringify({ v: 1, root: { type: "keep" } }));
    assert.equal(tree.root.type, "keep");
  });

  it("takes back the definition it gave out, ids and all", () => {
    const starter = starterPricingStrategy();
    const again = parseStrategyDefinition(JSON.stringify(starter));
    assert.deepEqual(again, starter);
  });

  it("keeps the ids an agent gave and gives new ones that clash with none", () => {
    const doc = parseStrategyDefinition(
      JSON.stringify({
        v: 1,
        root: { type: "if", id: "b1", all: [{ kind: "offer", is: "set" }], yes: { type: "keep" }, no: { type: "price", price: { base: "estimated" } } },
      })
    );
    assert.equal(doc.root.id, "b1");
    assert.ok(doc.root.type === "if" && doc.root.yes.id !== "b1" && doc.root.no.id !== doc.root.yes.id);
  });

  it("gives a strategy sent without final steps the Minimum floor, and one sent with none none (#3033)", () => {
    const floor = parseStrategyDefinition(JSON.stringify({ rules: [], otherwise: { price: { base: "estimated" } } }));
    assert.deepEqual(floor.final, [{ id: "f1", kind: "not-below", figure: "minimum" }]);
    const legacy = parseStrategyDefinition(JSON.stringify({ v: 1, root: { type: "keep" } }));
    assert.deepEqual(legacy.final.map((step) => [step.kind, step.figure]), [["not-below", "minimum"]]);
    const bare = parseStrategyDefinition(JSON.stringify({ rules: [], otherwise: { price: { base: "estimated" } }, final: [] }));
    assert.deepEqual(bare.final, []);
    const under = evaluatePricingStrategy(bare, facts({ figures: { ...FIGURES, minimum: "9.00" } }));
    assert.deepEqual(under.kind === "price" && [under.price, under.belowMinimum], ["4.00", true]);
    const two = parseStrategyDefinition(
      JSON.stringify({
        v: 2,
        root: { type: "price", id: "f1", price: { base: "estimated" } },
        final: [{ kind: "not-above", figure: "catalogue" }, { id: "x", kind: "not-below", figure: "cost" }],
      })
    );
    assert.deepEqual(two.final.map((step) => step.id), ["f2", "x"]);
    assert.throws(
      () => parseStrategyDefinition(JSON.stringify({ v: 1, root: { type: "keep" }, final: [] })),
      /neither a rule list/
    );
    assert.throws(
      () => parseStrategyDefinition(JSON.stringify({ rules: [], otherwise: { keep: true }, final: [{ kind: "round" }] })),
      /cannot be saved: A final step/
    );
  });

  it("refuses what is not JSON, not a strategy, or a strategy the parser refuses — in its words", () => {
    assert.throws(() => parseStrategyDefinition("{rules"), /not JSON/);
    assert.throws(() => parseStrategyDefinition("[]"), /JSON object/);
    assert.throws(() => parseStrategyDefinition(JSON.stringify({ rules: [] })), /"otherwise"/);
    assert.throws(() => parseStrategyDefinition(JSON.stringify({ root: { type: "keep" } })), /neither a rule list/);
    assert.throws(
      () => parseStrategyDefinition(JSON.stringify({ rules: [], otherwise: { price: { base: "guess" } } })),
      /cannot be saved: A price starts from an unknown figure/
    );
    assert.throws(
      () => parseStrategyDefinition(JSON.stringify({ rules: ["cheap"], otherwise: { keep: true } })),
      /Rule 1 is not/
    );
  });
});

describe("agentColnectMarket (#2984)", () => {
  const row = (over: Partial<OfferPricingFactsRow> = {}): OfferPricingFactsRow => ({
    offerId: "o1",
    offerNo: 7,
    state: "active",
    title: "Stamp",
    currency: "EUR",
    auction: false,
    facts: facts({ colnect: "some-stamps", isSet: true }),
    colnectCoverage: { priced: 2, of: 3 },
    colnectReadAt: "2026-12-10T10:00:00.000Z",
    ...over,
  });

  it("states the strategy's state, the two figures and their coverage", () => {
    assert.deepEqual(agentColnectMarket(row()), {
      state: "some-stamps",
      lowest: "1.20",
      median: "1.50",
      pricedStamps: 2,
      stamps: 3,
      readAt: "2026-12-10T10:00:00.000Z",
    });
  });

  it("states the 2nd lowest and an outlying lowest (#3039)", () => {
    const one = row({
      facts: {
        ...facts({ colnect: "every-stamp", figures: { ...FIGURES, colnectLowest: "0.06", colnectSecondLowest: "0.25" } }),
        colnectStamps: [{ lowest: "0.06", othersMedian: "0.30" }],
      },
      colnectCoverage: { priced: 1, of: 1 },
    });
    const market = agentColnectMarket(one);
    assert.deepEqual([market.lowest, market.secondLowest, market.lowestIsOutlier], ["0.06", "0.25", true]);
    assert.equal(agentColnectMarket(row()).lowestIsOutlier, undefined);
  });

  it("says no figure it does not have, and the per-item read only when asked", () => {
    const unread = row({
      facts: facts({ colnect: "not-read", figures: { ...FIGURES, colnectLowest: null, colnectMedian: null } }),
      colnectCoverage: null,
      colnectReadAt: null,
    });
    assert.deepEqual(agentColnectMarket(unread, [{ colnectId: "101", label: "Mi 1", unread: true, rows: [] }]), {
      state: "not-read",
      items: [{ colnectId: "101", label: "Mi 1", unread: true }],
    });
    const items = agentColnectMarket(row(), [
      {
        colnectId: "101",
        label: "Mi 1",
        unread: false,
        rows: [{ name: "Used", colnectGrade: null, lowest: null, median: null, secondLowest: null, count: 0, ownCount: 0 }],
      },
    ]).items;
    assert.deepEqual(items, [{ colnectId: "101", label: "Mi 1", conditions: [{ condition: "Used", offers: 0 }] }]);
  });
});

describe("agentPricingStrategy and pickStrategy (#2984)", () => {
  const starter = starterPricingStrategy();
  const rows = [
    { id: "s1", name: "Undercut", isDefault: true, doc: starter, updatedAt: "2026-12-10T00:00:00.000Z" },
    { id: "s2", name: "Future", isDefault: false, doc: null, updatedAt: "2026-12-10T00:00:00.000Z" },
  ];

  it("says a strategy as a numbered rule list, with its definition", () => {
    const answer = agentPricingStrategy(rows[0]);
    assert.equal(answer.isDefault, true);
    assert.equal(answer.rules?.length, 5);
    assert.match(answer.rules![0], /^1\. If /);
    assert.match(answer.rules![3], /^4\. Otherwise → /);
    assert.equal(answer.rules![4], "Finally: Never below Minimum");
    assert.deepEqual(JSON.parse(answer.definition!), starter);
    assert.deepEqual(agentPricingStrategy(rows[1]), {
      strategyId: "s2",
      name: "Future",
      updatedAt: "2026-12-10T00:00:00.000Z",
      unreadable: true,
    });
  });

  it("picks by id, by name in any case, or the default; refuses an unknown one with the names", () => {
    assert.equal(pickStrategy(rows, "s2").id, "s2");
    assert.equal(pickStrategy(rows, "undercut").id, "s1");
    assert.equal(pickStrategy(rows, null).id, "s1");
    assert.throws(() => pickStrategy(rows, "Cheap"), /No pricing strategy is called "Cheap"/);
    assert.throws(() => pickStrategy([], null), /no pricing strategy yet/);
  });
});

describe("agentPricingPreviewRow (#2984)", () => {
  const base: PricingPreviewRow = {
    offerId: "o1",
    offerNo: 7,
    title: "Stamp",
    status: "change",
    currency: "EUR",
    auction: false,
    current: "2.00",
    price: "1.19",
    diff: "−0.81",
    decision: { number: 4, text: "Otherwise → Colnect lowest − 0.01" },
    notes: [],
    reason: null,
    needsColnectRead: false,
  };

  it("flags a price change on a live listing, and only there", () => {
    const live = agentPricingPreviewRow(base, "active");
    assert.equal(live.liveListing, true);
    assert.equal(live.diff, "-0.81");
    assert.equal(live.rule, "4. Otherwise → Colnect lowest − 0.01");
    assert.equal(agentPricingPreviewRow(base, "ready").liveListing, undefined);
    assert.equal(agentPricingPreviewRow({ ...base, status: "same", diff: null }, "active").liveListing, undefined);
  });

  it("says why an offer was skipped and whether a market read would help", () => {
    const skipped = agentPricingPreviewRow(
      { ...base, status: "skip", price: null, diff: null, decision: null, reason: "Colnect market not read yet", needsColnectRead: true },
      "preparing"
    );
    assert.deepEqual(
      [skipped.status, skipped.reason, skipped.needsColnectRead, skipped.price],
      ["skip", "Colnect market not read yet", true, undefined]
    );
  });
});

describe("parsePricingOfferEntries (#2984)", () => {
  it("reads an id alone or an id with the preview's price", () => {
    assert.deepEqual(parsePricingOfferEntries(["o1", "o2=1.19", " o3 = 12 "]), [
      { offerId: "o1" },
      { offerId: "o2", expected: "1.19" },
      { offerId: "o3", expected: "12" },
    ]);
  });

  it("refuses an entry with no price after '=', none at all, or an offer named twice", () => {
    assert.throws(() => parsePricingOfferEntries(["o1=cheap"]), /holds no price/);
    assert.throws(() => parsePricingOfferEntries(["=1.00"]), /names no offer/);
    assert.throws(() => parsePricingOfferEntries(["o1", "o1=1.00"]), /named twice/);
  });
});
