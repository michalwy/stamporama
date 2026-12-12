import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  evaluatePricingStrategy,
  starterPricingStrategy,
  type ColnectPricingState,
  type PricingFacts,
  type PricingFigure,
  type PricingStrategyDoc,
} from "../../src/lib/pricing-strategy";
import { pricingDecision, pricingTrace } from "../../src/lib/pricing-strategy-trace";

// The live test's and the preview's wording (#2952, #2953): how a strategy priced one offer, said
// step by step.

function counter(): () => string {
  let n = 0;
  return () => `n${++n}`;
}

function facts(
  colnect: ColnectPricingState,
  figures: Partial<Record<PricingFigure, string | null>> = {},
  isSet = false
): PricingFacts {
  return {
    figures: {
      minimum: "0.05",
      catalogue: null,
      estimated: null,
      market: null,
      colnectLowest: null,
      colnectSecondLowest: null,
      colnectMedian: null,
      cost: null,
      current: null,
      ...figures,
    },
    colnect,
    isSet,
  };
}

// n1 *no offers?* → n2; n3 *lowest above Estimated?* → n4; n5 *some stamps only?* → n6; otherwise n7.
const starter = starterPricingStrategy(counter());

const branched: PricingStrategyDoc = {
  v: 2,
  final: [],
  root: {
    type: "if",
    id: "all",
    all: [{ kind: "colnect", is: "every-stamp" }],
    yes: {
      type: "if",
      id: "cheap",
      all: [{ kind: "compare", left: "colnectLowest", op: "below", right: { figure: "cost" } }],
      yes: { type: "price", id: "cost", price: { base: "cost" } },
      no: {
        type: "price",
        id: "cut",
        price: { base: "colnectLowest", change: { kind: "minus-percent", value: "5" }, notAbove: ["estimated"] },
      },
    },
    no: { type: "keep", id: "hand" },
  },
};

describe("pricingTrace", () => {
  it("says each rule's answer, how the price was built and what the minimum did", () => {
    const trace = pricingTrace(
      starter,
      facts("some-stamps", { estimated: "0.80", colnectLowest: "0.54", colnectMedian: "0.59" }, true)
    );
    assert.deepEqual(
      trace.questions.map((q) => [q.number, q.text, q.answer]),
      [
        [1, "Colnect has no offers: no", "no"],
        [2, "Colnect lowest is above Estimated: no (0.54 vs 0.80)", "no"],
        [3, "Colnect has offers for some stamps only: yes", "yes"],
      ]
    );
    assert.equal(trace.built, "Estimated 0.80");
    assert.deepEqual(trace.finals, ["Never below Minimum 0.05: fine"]);
    assert.deepEqual(trace.result, { kind: "price", price: "0.80" });
    assert.equal(trace.decidedBy, "n6");
  });

  it("says when the minimum replaced the figure", () => {
    const trace = pricingTrace(
      starter,
      facts("every-stamp", { estimated: "0.80", colnectLowest: "0.05", colnectMedian: "0.06" })
    );
    assert.equal(trace.built, "Colnect lowest 0.05 − 0.01 = 0.04");
    assert.deepEqual(trace.finals, ["0.04 raised to Minimum 0.05"]);
    assert.deepEqual(trace.result, { kind: "price", price: "0.05" });
    assert.equal(trace.decidedBy, "n7");
  });

  it("says so where the platform has no minimum", () => {
    const trace = pricingTrace(starter, facts("no-offers", { minimum: null, estimated: "0.80" }));
    assert.deepEqual(trace.finals, ["No Minimum price on this platform"]);
    assert.deepEqual(trace.result, { kind: "price", price: "0.80" });
  });

  it("stops at the block that could not tell, with the reason and whether a read would help", () => {
    const unread = pricingTrace(starter, facts("not-read", { estimated: "0.80" }));
    assert.deepEqual(
      unread.questions.map((q) => [q.number, q.text]),
      [[1, "Colnect has no offers: cannot tell"]]
    );
    assert.deepEqual(unread.result, { kind: "skip", reason: "Colnect market not read yet", needsColnectRead: true });
    assert.deepEqual([unread.built, unread.finals, unread.decidedBy], [null, [], "n1"]);

    const noEstimate = pricingTrace(starter, facts("no-offers"));
    assert.deepEqual(noEstimate.result, { kind: "skip", reason: "No Estimated value", needsColnectRead: false });
    // The price block that needed the figure, not a question.
    assert.equal(noEstimate.decidedBy, "n2");
  });

  it("numbers nothing in a strategy that is not a list, and says an offer was left alone", () => {
    const kept = pricingTrace(branched, facts("no-offers", { estimated: "1.00" }));
    assert.deepEqual(
      kept.questions.map((q) => [q.number, q.text]),
      [[null, "Colnect has offers for every stamp: no"]]
    );
    assert.deepEqual(kept.result, { kind: "keep" });
    assert.equal(kept.decidedBy, "hand");

    const cut = pricingTrace(
      branched,
      facts("every-stamp", { estimated: "0.40", colnectLowest: "0.45", colnectMedian: "0.50", cost: "0.10" })
    );
    assert.equal(cut.built, "Colnect lowest 0.45 − 5% = 0.43, not above Estimated 0.40");
    assert.deepEqual(cut.result, { kind: "price", price: "0.40" });
  });

  it("lists what each question of an and-joined block compared", () => {
    const doc: PricingStrategyDoc = {
      v: 2,
      final: [],
      root: {
        type: "if",
        id: "q",
        all: [
          { kind: "compare", left: "colnectLowest", op: "below", right: { figure: "estimated" } },
          { kind: "compare", left: "colnectLowest", op: "above", right: { amount: "0.2" } },
        ],
        yes: { type: "price", id: "y", price: { base: "colnectLowest" } },
        no: { type: "keep", id: "k" },
      },
    };
    const trace = pricingTrace(doc, facts("every-stamp", { estimated: "0.80", colnectLowest: "0.54", colnectMedian: "0.6" }));
    assert.equal(
      trace.questions[0].text,
      "Colnect lowest is below Estimated and Colnect lowest is above 0.20: yes (0.54 vs 0.80; 0.54 vs 0.20)"
    );
  });
});

describe("pricingDecision", () => {
  const decide = (doc: PricingStrategyDoc, f: PricingFacts) => pricingDecision(doc, evaluatePricingStrategy(doc, f));

  it("names the rule of a list that decided, the otherwise rule last", () => {
    assert.deepEqual(decide(starter, facts("no-offers", { estimated: "0.80" })), {
      number: 1,
      text: "Colnect has no offers → Estimated",
    });
    assert.deepEqual(
      decide(starter, facts("every-stamp", { estimated: "0.80", colnectLowest: "1.20", colnectMedian: "1.30" })),
      { number: 2, text: "Colnect lowest is above Estimated → Estimated" }
    );
    assert.deepEqual(
      decide(starter, facts("every-stamp", { estimated: "0.80", colnectLowest: "0.54", colnectMedian: "0.60" })),
      { number: 4, text: "Otherwise → Colnect lowest − 0.01" }
    );
  });

  it("says a strategy of one block as that block", () => {
    const doc: PricingStrategyDoc = { v: 2, final: [], root: { type: "price", id: "p", price: { base: "estimated" } } };
    assert.deepEqual(decide(doc, facts("no-offers", { estimated: "0.80" })), { number: 1, text: "Estimated" });
  });

  it("gives the way through a branched strategy, every question as it was answered", () => {
    assert.deepEqual(
      decide(branched, facts("every-stamp", { estimated: "0.40", colnectLowest: "0.45", colnectMedian: "0.5", cost: "0.10" })),
      {
        number: null,
        text: "Colnect has offers for every stamp, Colnect lowest is at least Cost → Colnect lowest − 5%, not above Estimated",
      }
    );
    assert.deepEqual(decide(branched, facts("some-stamps", { colnectLowest: "0.45", colnectMedian: "0.5" })), {
      number: null,
      text: "Colnect does not have offers for every stamp → Leave the offer as it is",
    });
  });

  it("is nothing for an offer no rule decided", () => {
    assert.equal(decide(starter, facts("not-read", { estimated: "0.80" })), null);
  });
});
