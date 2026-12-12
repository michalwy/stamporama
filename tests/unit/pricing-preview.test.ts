import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { starterPricingStrategy, type PricingFacts, type PricingStrategyDoc } from "../../src/lib/pricing-strategy";
import {
  colnectOutlierNote,
  estimateFallbackNote,
  filterPricingPreview,
  filterPricingPreviewByRule,
  pricingRuleCounts,
  pricingRuleTone,
  pricingPreviewCounts,
  pricingPreviewGroup,
  pricingPreviewNeedingColnect,
  pricingPreviewRequests,
  pricingPreviewRows,
  type PreviewFacts,
  type PreviewOffer,
} from "../../src/lib/pricing-preview";

// The *Apply pricing* preview (#2953): what a strategy would do to each ticked offer.

let n = 0;
const ids = () => `n${++n}`;
const starter = (): PricingStrategyDoc => {
  n = 0;
  return starterPricingStrategy(ids);
};

const figures = (over: Partial<PricingFacts["figures"]> = {}): PricingFacts["figures"] => ({
  minimum: "0.05",
  catalogue: "1.30",
  estimated: "0.80",
  market: null,
  colnectLowest: "0.54",
  colnectSecondLowest: null,
  colnectMedian: "0.59",
  cost: "0.10",
  current: null,
  ...over,
});

const read = (over: Partial<PricingFacts["figures"]> = {}, more: Partial<PreviewFacts> & { colnect?: PricingFacts["colnect"] } = {}): PreviewFacts => {
  const { colnect, ...rest } = more;
  return {
    currency: "EUR",
    auction: false,
    facts: { figures: figures(over), colnect: colnect ?? "every-stamp", isSet: false },
    colnectCoverage: { priced: 1, of: 1 },
    ...rest,
  };
};

const offer = (no: number): PreviewOffer => ({ offerId: `o${no}`, offerNo: no, title: `Offer ${no}` });

/** One offer of every kind the preview tells apart, in the order asked. */
function sample() {
  const offers = [1, 2, 3, 4, 5, 6, 7, 8].map(offer);
  const facts = new Map<string, PreviewFacts>([
    // No price yet: lowest − 0.01.
    ["o1", read()],
    // Has another price: it changes, downwards.
    ["o2", read({ current: "0.60" })],
    // Already what the strategy gives.
    ["o3", read({ current: "0.53" })],
    // The lowest is above the estimate: the estimate, upwards from what it has.
    ["o4", read({ colnectLowest: "0.90", colnectMedian: "1.00", current: "0.70" })],
    // The market was never read.
    ["o5", read({ colnectLowest: null, colnectMedian: null }, { colnect: "not-read", colnectCoverage: null })],
    // Offers for some of a set's stamps: the estimate, with a note.
    ["o6", read({}, { colnect: "some-stamps", colnectCoverage: { priced: 2, of: 3 } })],
    // A figure under the minimum is raised to it.
    ["o7", read({ colnectLowest: "0.04", colnectMedian: "0.04" })],
    // o8 is not being prepared any more: nothing was read for it.
  ]);
  return { offers, facts };
}

describe("pricingPreviewRows", () => {
  it("says for each offer, in the order asked, what the strategy does with it", () => {
    const { offers, facts } = sample();
    const rows = pricingPreviewRows(starter(), offers, facts, { onlyUnpriced: false });
    assert.deepEqual(
      rows.map((r) => [r.offerNo, r.status, r.current, r.price, r.diff]),
      [
        [1, "new", null, "0.53", null],
        [2, "change", "0.60", "0.53", "−0.07"],
        [3, "same", "0.53", "0.53", null],
        [4, "change", "0.70", "0.80", "+0.10"],
        [5, "skip", null, null, null],
        [6, "new", null, "0.80", null],
        [7, "new", null, "0.05", null],
        [8, "skip", null, null, null],
      ]
    );
  });

  it("names the rule that decided, by its number in the list", () => {
    const { offers, facts } = sample();
    const rows = pricingPreviewRows(starter(), offers, facts, { onlyUnpriced: false });
    assert.deepEqual(rows[0].decision, { number: 4, text: "Otherwise → Colnect lowest − 0.01" });
    assert.deepEqual(rows[3].decision, { number: 2, text: "Colnect lowest is above Estimated → Estimated" });
    assert.deepEqual(rows[5].decision, { number: 3, text: "Colnect has offers for some stamps only → Estimated" });
    assert.equal(rows[4].decision, null);
  });

  it("notes a figure raised to the minimum and a Colnect figure for part of a set", () => {
    const { offers, facts } = sample();
    const rows = pricingPreviewRows(starter(), offers, facts, { onlyUnpriced: false });
    assert.deepEqual(rows[6].notes, [{ kind: "raised", text: "0.03 raised to Minimum" }]);
    assert.deepEqual(rows[5].notes, [{ kind: "part", text: "Colnect: 2 of 3 stamps" }]);
    assert.deepEqual(rows[0].notes, []);
  });

  it("says why an offer is skipped, and whether reading Colnect could lift it", () => {
    const { offers, facts } = sample();
    const rows = pricingPreviewRows(starter(), offers, facts, { onlyUnpriced: false });
    assert.deepEqual([rows[4].reason, rows[4].needsColnectRead], ["Colnect market not read yet", true]);
    assert.deepEqual([rows[7].reason, rows[7].needsColnectRead], ["Not being prepared any more", false]);
    // An offer that could not be read has no currency to show its figures in.
    assert.deepEqual([rows[7].currency, rows[0].currency], [null, "EUR"]);
    assert.deepEqual(pricingPreviewNeedingColnect(rows), ["o5"]);
  });

  it("leaves the offers that have a price alone when only those without one are asked for", () => {
    const { offers, facts } = sample();
    facts.set("o9", read({ current: "2.00" }, { auction: true }));
    const rows = pricingPreviewRows(starter(), [...offers, offer(9)], facts, { onlyUnpriced: true });
    assert.deepEqual(
      rows.map((r) => r.status),
      ["new", "priced", "priced", "priced", "skip", "new", "new", "skip", "priced"]
    );
    assert.deepEqual([rows[1].reason, rows[1].price, rows[1].decision], ["Already has a price", null, null]);
    assert.equal(rows[8].reason, "Already has a starting price");
  });

  it("says so when a rule leaves the offer as it is", () => {
    const doc: PricingStrategyDoc = {
      v: 2,
      final: [],
      root: {
        type: "if",
        id: "a",
        all: [{ kind: "offer", is: "priced" }],
        yes: { type: "keep", id: "b" },
        no: { type: "price", id: "c", price: { base: "estimated" } },
      },
    };
    const facts = new Map([
      ["o1", read({ current: "3.00" })],
      ["o2", read()],
    ]);
    const rows = pricingPreviewRows(doc, [offer(1), offer(2)], facts, { onlyUnpriced: false });
    assert.deepEqual(
      rows.map((r) => [r.status, r.price, r.reason]),
      [
        ["kept", null, "Left as it is"],
        ["new", "0.80", null],
      ]
    );
    assert.deepEqual(rows[0].decision, { number: 1, text: "The offer already has a price → Leave the offer as it is" });
  });
});

describe("the preview's groups", () => {
  it("counts what changes, what stays and what was skipped", () => {
    const { offers, facts } = sample();
    const rows = pricingPreviewRows(starter(), offers, facts, { onlyUnpriced: false });
    assert.deepEqual(pricingPreviewCounts(rows), { all: 8, change: 5, same: 1, skip: 2 });
    assert.deepEqual(
      filterPricingPreview(rows, "change").map((r) => r.offerNo),
      [1, 2, 4, 6, 7]
    );
    assert.deepEqual(
      filterPricingPreview(rows, "skip").map((r) => r.offerNo),
      [5, 8]
    );
    assert.equal(filterPricingPreview(rows, "all").length, 8);
  });

  it("files an offer left alone, by a rule or by the switch, under no change", () => {
    const { offers, facts } = sample();
    const rows = pricingPreviewRows(starter(), offers, facts, { onlyUnpriced: true });
    assert.deepEqual(pricingPreviewCounts(rows), { all: 8, change: 3, same: 3, skip: 2 });
    assert.equal(pricingPreviewGroup(rows[1]), "same");
  });
});

describe("pricingPreviewRequests", () => {
  it("asks for the prices that change, each as it was shown", () => {
    const { offers, facts } = sample();
    const rows = pricingPreviewRows(starter(), offers, facts, { onlyUnpriced: false });
    assert.deepEqual(pricingPreviewRequests(rows, new Set()), [
      { offerId: "o1", expected: "0.53" },
      { offerId: "o2", expected: "0.53" },
      { offerId: "o4", expected: "0.80" },
      { offerId: "o6", expected: "0.80" },
      { offerId: "o7", expected: "0.05" },
    ]);
  });

  it("leaves out a row that was unticked, and never asks for one that does not change", () => {
    const { offers, facts } = sample();
    const rows = pricingPreviewRows(starter(), offers, facts, { onlyUnpriced: false });
    // o3 does not change and o5 is skipped: unticking them, or not, asks for neither.
    assert.deepEqual(
      pricingPreviewRequests(rows, new Set(["o2", "o6", "o3"])).map((r) => r.offerId),
      ["o1", "o4", "o7"]
    );
  });
});

describe("a price under the platform's minimum (#3033)", () => {
  it("says so on a row whose strategy has no floor, and says when the floor raised one", () => {
    const floorless: PricingStrategyDoc = { ...starter(), final: [] };
    const facts = new Map<string, PreviewFacts>([["o1", read({ minimum: "0.60" })]]);
    const [below] = pricingPreviewRows(floorless, [offer(1)], facts, { onlyUnpriced: false });
    assert.deepEqual([below.price, below.notes], ["0.53", [{ kind: "below", text: "Below Minimum 0.60" }]]);
    const [raised] = pricingPreviewRows(starter(), [offer(1)], facts, { onlyUnpriced: false });
    assert.deepEqual([raised.price, raised.notes], ["0.60", [{ kind: "raised", text: "0.53 raised to Minimum" }]]);
  });
});

describe("the deciding rule at a glance (#3038)", () => {
  it("gives each rule number its own colour, the same on every row, and a way without a number grey", () => {
    assert.deepEqual([1, 2, 3, 4].map(pricingRuleTone), ["blue", "violet", "teal", "pink"]);
    assert.equal(pricingRuleTone(9), pricingRuleTone(1));
    assert.equal(pricingRuleTone(null), "slate");
  });

  it("counts the rows each rule decides, every rule listed in order, and filters by one", () => {
    const doc = starter();
    const facts = new Map<string, PreviewFacts>([
      ["o1", read()],
      ["o2", read({ colnectLowest: "0.90", colnectMedian: "1.00" })],
      ["o3", read({ current: "0.53" })],
      ["o4", read({}, { colnect: "not-read" })],
    ]);
    const rows = pricingPreviewRows(doc, [1, 2, 3, 4].map(offer), facts, { onlyUnpriced: false });
    assert.deepEqual(
      pricingRuleCounts(doc, rows)?.map((rule) => [rule.number, rule.text, rule.count]),
      [
        [1, "Colnect has no offers → Estimated", 0],
        [2, "Colnect lowest is above Estimated → Estimated", 1],
        [3, "Colnect has offers for some stamps only → Estimated", 0],
        [4, "Otherwise → Colnect lowest − 0.01", 2],
      ]
    );
    assert.deepEqual(filterPricingPreviewByRule(rows, 4).map((row) => row.offerId), ["o1", "o3"]);
    assert.equal(filterPricingPreviewByRule(rows, null).length, 4);
  });

  it("has no rule line for a branched strategy", () => {
    const doc: PricingStrategyDoc = {
      v: 2,
      final: [],
      root: {
        type: "if",
        id: "a",
        all: [{ kind: "offer", is: "set" }],
        yes: { type: "if", id: "b", all: [{ kind: "offer", is: "priced" }], yes: { type: "keep", id: "c" }, no: { type: "keep", id: "d" } },
        no: { type: "price", id: "e", price: { base: "estimated" } },
      },
    };
    assert.equal(pricingRuleCounts(doc, []), null);
  });
});

describe("the outlying-lowest chip (#3039)", () => {
  const withStamps = (stamps: { lowest: string; othersMedian: string | null }[], colnect: PricingFacts["colnect"] = "every-stamp"): PreviewFacts => {
    const base = read({}, { colnect });
    return { ...base, facts: { ...base.facts, colnectStamps: stamps } };
  };

  it("marks a row whose Colnect lowest is below half of the others' median, whatever the strategy did", () => {
    const facts = new Map<string, PreviewFacts>([
      ["o1", withStamps([{ lowest: "0.06", othersMedian: "0.30" }])],
      ["o2", withStamps([{ lowest: "0.20", othersMedian: "0.30" }])],
      ["o3", withStamps([{ lowest: "0.06", othersMedian: null }])],
    ]);
    const rows = pricingPreviewRows(starter(), [offer(1), offer(2), offer(3)], facts, { onlyUnpriced: false });
    assert.deepEqual(rows[0].notes, [
      {
        kind: "outlier",
        text: "lowest is an outlier",
        hint: "Colnect's lowest offer, 0.06, is below 50% of the median of the other offers, 0.30.",
      },
    ]);
    assert.deepEqual([rows[1].notes, rows[2].notes], [[], []]);
    // A row the strategy leaves alone or skips still says it.
    const outlying = withStamps([{ lowest: "0.06", othersMedian: "0.30" }]);
    const hasPrice = { ...outlying, facts: { ...outlying.facts, figures: figures({ current: "1.00" }) } };
    const priced = pricingPreviewRows(starter(), [offer(1)], new Map([["o1", hasPrice]]), { onlyUnpriced: true });
    assert.deepEqual([priced[0].status, priced[0].notes.map((n) => n.kind)], ["priced", ["outlier"]]);
  });

  it("counts a set's stamps in the hint", () => {
    const note = colnectOutlierNote({
      ...withStamps([
        { lowest: "0.06", othersMedian: "0.30" },
        { lowest: "0.50", othersMedian: "0.60" },
      ]).facts,
    });
    assert.equal(note?.hint, "On 1 of 2 stamps, Colnect's lowest offer is below 50% of the median of that stamp's other offers.");
  });
});

describe("an Estimated resting on the fallback percentage (#3049)", () => {
  it("is marked on the row whatever the strategy did", () => {
    const fallback = read({}, {});
    fallback.facts.estimatedFallback = true;
    const rows = pricingPreviewRows(starter(), [offer(1), offer(2)], new Map([["o1", fallback], ["o2", read()]]), {
      onlyUnpriced: false,
    });
    assert.deepEqual(
      rows.map((row) => row.notes.map((note) => note.kind)),
      [["fallback"], []]
    );
    assert.equal(rows[0].notes[0].text, "Estimated is a fallback");
  });

  it("says nothing where the offer has no Estimated", () => {
    const facts = read({ estimated: null }).facts;
    assert.equal(estimateFallbackNote({ ...facts, estimatedFallback: true }), null);
  });
});
