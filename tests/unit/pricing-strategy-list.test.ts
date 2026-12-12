import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  blankPricingStrategy,
  evaluatePricingStrategy,
  starterPricingStrategy,
  type PricingFacts,
  type PricingStrategyDoc,
} from "../../src/lib/pricing-strategy";
import {
  pricingOutcomeLines,
  pricingRuleList,
  pricingRuleNumber,
  pricingStrategyOfRules,
} from "../../src/lib/pricing-strategy-list";

// The rule list is a view of the strategy's tree (#2950, #2951): the two must say the same thing of
// every strategy that can be shown as a list, and a strategy that cannot must say so.

function counter(): () => string {
  let n = 0;
  return () => `n${++n}`;
}

const starter = starterPricingStrategy(counter());

/** A strategy with a question on a *yes* branch: sets are priced one way, singles another. */
const branched: PricingStrategyDoc = {
  v: 2,
  final: [],
  root: {
    type: "if",
    id: "set",
    all: [{ kind: "offer", is: "set" }],
    yes: {
      type: "if",
      id: "cheap",
      all: [
        { kind: "known", figure: "cost", known: true },
        { kind: "compare", left: "cost", op: "below", right: { amount: "1" } },
      ],
      yes: { type: "price", id: "double", price: { base: "cost", change: { kind: "percent-of", value: "200" } } },
      no: { type: "keep", id: "hand" },
    },
    no: { type: "price", id: "single", price: { base: "estimated" } },
  },
};

describe("pricingRuleList", () => {
  it("reads a tree whose yes branches are all leaves as rules, top to bottom, and an otherwise", () => {
    const list = pricingRuleList(starter)!;
    assert.deepEqual(
      list.rules.map((rule) => [rule.id, rule.then.id]),
      [
        ["n1", "n2"],
        ["n3", "n4"],
        ["n5", "n6"],
      ]
    );
    assert.equal(list.otherwise.id, "n7");
  });

  it("reads a strategy of one block as no rules and an otherwise", () => {
    const blank = blankPricingStrategy(counter());
    assert.deepEqual(pricingRuleList(blank), { rules: [], otherwise: blank.root });
  });

  it("is nothing for a tree with a question on a yes branch", () => {
    assert.equal(pricingRuleList(branched), null);
  });
});

describe("pricingStrategyOfRules", () => {
  it("builds back the very tree the list was read from, block ids kept", () => {
    assert.deepEqual(pricingStrategyOfRules(pricingRuleList(starter)!, starter.final), starter);
    const blank = blankPricingStrategy(counter());
    assert.deepEqual(pricingStrategyOfRules(pricingRuleList(blank)!, blank.final), blank);
  });

  it("tries the rules in their order: moving one up changes which decides", () => {
    const list = pricingRuleList(starter)!;
    const facts: PricingFacts = {
      figures: {
        minimum: "0.10",
        catalogue: null,
        estimated: "2.00",
        market: null,
        colnectLowest: "3.00",
        colnectSecondLowest: null,
        colnectMedian: "3.50",
        cost: null,
        current: null,
      },
      colnect: "some-stamps",
      isSet: true,
    };
    const first = evaluatePricingStrategy(starter, facts);
    assert.equal(first.kind === "price" && first.leafId, "n4");
    const reordered = pricingStrategyOfRules({ rules: [list.rules[0], list.rules[2], list.rules[1]], otherwise: list.otherwise }, starter.final);
    const second = evaluatePricingStrategy(reordered, facts);
    assert.equal(second.kind === "price" && second.leafId, "n6");
  });
});

describe("pricingRuleNumber", () => {
  it("numbers a leaf by its rule, the otherwise last", () => {
    assert.deepEqual(
      ["n2", "n4", "n6", "n7"].map((leaf) => pricingRuleNumber(starter, leaf)),
      [1, 2, 3, 4]
    );
  });

  it("is nothing for a block that is no rule's leaf, or a strategy that is no list", () => {
    assert.equal(pricingRuleNumber(starter, "n1"), null);
    assert.equal(pricingRuleNumber(starter, "elsewhere"), null);
    assert.equal(pricingRuleNumber(branched, "single"), null);
  });
});

describe("pricingOutcomeLines", () => {
  it("gives one line per way through, each question as it was answered", () => {
    assert.deepEqual(
      pricingOutcomeLines(starter).map((line) => [line.leaf.id, line.conditions, line.result]),
      [
        ["n2", ["Colnect has no offers"], "Estimated"],
        ["n4", ["Colnect has offers", "Colnect lowest is above Estimated"], "Estimated"],
        [
          "n6",
          ["Colnect has offers", "Colnect lowest is at most Estimated", "Colnect has offers for some stamps only"],
          "Estimated",
        ],
        [
          "n7",
          [
            "Colnect has offers",
            "Colnect lowest is at most Estimated",
            "Colnect does not have offers for some stamps only",
          ],
          "Colnect lowest − 0.01",
        ],
      ]
    );
  });

  it("reads a branched tree yes first, and brackets a block of several questions that said no", () => {
    assert.deepEqual(
      pricingOutcomeLines(branched).map((line) => [line.leaf.id, line.conditions, line.result]),
      [
        ["double", ["The offer is a set", "Cost is known and Cost is below 1.00"], "Cost × 200%"],
        ["hand", ["The offer is a set", "not (Cost is known and Cost is below 1.00)"], "Leave the offer as it is"],
        ["single", ["The offer is a single stamp"], "Estimated"],
      ]
    );
  });

  it("gives a strategy of one block one line with no conditions", () => {
    assert.deepEqual(
      pricingOutcomeLines(blankPricingStrategy(counter())).map((line) => [line.conditions, line.result]),
      [[[], "Estimated"]]
    );
  });
});
