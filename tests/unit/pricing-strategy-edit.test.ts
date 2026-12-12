import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  blankPricingStrategy,
  parsePricingStrategy,
  PRICING_LIMITS,
  starterPricingStrategy,
  type PriceRecipe,
  type PricingStrategyDoc,
  type PricingTest,
} from "../../src/lib/pricing-strategy";
import { pricingRuleList } from "../../src/lib/pricing-strategy-list";
import {
  addPriceLimit,
  addPricingFinalStep,
  canAddPricingFinalStep,
  movePricingFinalStep,
  removePricingFinalStep,
  setPricingFinalStep,
  addPricingQuestion,
  addPricingRule,
  canAddPricingQuestionBlock,
  changeOfParts,
  changeParts,
  compareRightFigures,
  figureQuestion,
  findPricingNode,
  insertPricingQuestion,
  movePricingRule,
  priceChangeProblem,
  priceLimitChoices,
  pricingBranchSize,
  QUESTION_BLOCKS,
  questionSubject,
  removePriceLimit,
  removePricingBlock,
  removePricingQuestion,
  removePricingRule,
  replacePricingNode,
  samePricingStrategy,
  setPricingLeafType,
  setPricingPrice,
  setPricingQuestion,
  swapPricingBranches,
  typedDecimal,
  uniqueStrategyName,
  withChangeParts,
  withFigureQuestion,
  withPriceBase,
  withPriceChange,
  withQuestionSubject,
  COLNECT_ASKED,
  colnectAsked,
  typedOutlierPercent,
  withColnectAsked,
} from "../../src/lib/pricing-strategy-edit";

// The editor's changes (#2952): each one a pure change of the strategy's document. Every result must
// still be a strategy the parser reads — the editor saves what these return.

function counter(prefix = "n"): () => string {
  let n = 0;
  return () => `${prefix}${++n}`;
}

// n1 *no offers?* → n2; n3 *lowest above Estimated?* → n4; n5 *some stamps only?* → n6; otherwise n7.
const starter = starterPricingStrategy(counter());
const frozen = JSON.stringify(starter);

const ruleIds = (doc: PricingStrategyDoc) => pricingRuleList(doc)!.rules.map((rule) => rule.id);
const reads = (doc: PricingStrategyDoc) => parsePricingStrategy(JSON.parse(JSON.stringify(doc))).ok;

/** Sets on a *yes* branch: not a list. */
const branched: PricingStrategyDoc = {
  v: 2,
  final: [],
  root: {
    type: "if",
    id: "a",
    all: [{ kind: "offer", is: "set" }],
    yes: {
      type: "if",
      id: "b",
      all: [{ kind: "known", figure: "cost", known: true }],
      yes: { type: "price", id: "c", price: { base: "cost" } },
      no: { type: "keep", id: "d" },
    },
    no: { type: "price", id: "e", price: { base: "estimated" } },
  },
};

describe("blocks", () => {
  it("finds a block by its id, wherever it hangs", () => {
    assert.equal(findPricingNode(starter, "n7")?.type, "price");
    assert.equal(findPricingNode(branched, "d")?.type, "keep");
    assert.equal(findPricingNode(starter, "nowhere"), null);
  });

  it("replaces one block and copies the way down to it, leaving the document given untouched", () => {
    const next = replacePricingNode(branched, "d", () => ({ type: "price", id: "d", price: { base: "catalogue" } }));
    assert.deepEqual(findPricingNode(next, "d"), { type: "price", id: "d", price: { base: "catalogue" } });
    assert.equal(findPricingNode(branched, "d")?.type, "keep");
    // The branch that was not on the way is the very same object.
    assert.equal(next.root.type === "if" && next.root.no, branched.root.type === "if" && branched.root.no);
    assert.equal(reads(next), true);
  });

  it("gives back the document itself when nothing was replaced", () => {
    assert.equal(replacePricingNode(starter, "nowhere", (node) => node), starter);
    assert.equal(replacePricingNode(starter, "n2", (node) => node), starter);
  });
});

describe("the rule list", () => {
  it("adds a rule at the end, just above otherwise", () => {
    const next = addPricingRule(starter, counter("x"));
    assert.deepEqual(ruleIds(next), ["n1", "n3", "n5", "x1"]);
    const list = pricingRuleList(next)!;
    assert.deepEqual(list.rules[3], {
      id: "x1",
      all: [{ kind: "colnect", is: "no-offers" }],
      then: { type: "price", id: "x2", price: { base: "estimated" } },
    });
    assert.equal(list.otherwise.id, "n7");
    assert.equal(reads(next), true);
    assert.equal(JSON.stringify(starter), frozen);
  });

  it("builds the owner's flow from a blank strategy", () => {
    let doc = blankPricingStrategy(counter("b"));
    const newId = counter("r");
    for (let i = 0; i < 3; i++) doc = addPricingRule(doc, newId);
    const [first, second, third] = pricingRuleList(doc)!.rules;
    doc = setPricingQuestion(doc, second.id, 0, withQuestionSubject(second.all[0], "colnectLowest"));
    doc = setPricingQuestion(doc, third.id, 0, { kind: "colnect", is: "some-stamps" });
    const otherwise = pricingRuleList(doc)!.otherwise;
    doc = setPricingPrice(doc, otherwise.id, (price) =>
      withPriceChange(withPriceBase(price, "colnectLowest"), { kind: "minus-amount", value: "0.01" })
    );
    // The same four rules as the template, whatever the ids.
    const shape = (d: PricingStrategyDoc) => {
      const list = pricingRuleList(d)!;
      return [...list.rules.map((r) => [r.all, r.then.type === "price" && r.then.price]), list.otherwise.type === "price" && list.otherwise.price];
    };
    assert.deepEqual(shape(doc), shape(starter));
    assert.equal(first.all.length, 1);
    assert.equal(reads(doc), true);
  });

  it("removes a rule: what it decided falls to the rules below", () => {
    const next = removePricingRule(starter, "n3");
    assert.deepEqual(ruleIds(next), ["n1", "n5"]);
    assert.equal(findPricingNode(next, "n4"), null);
    assert.equal(pricingRuleList(next)!.otherwise.id, "n7");
    assert.equal(reads(next), true);
    // The last rule gone leaves the otherwise alone.
    let doc = next;
    for (const id of ["n1", "n5"]) doc = removePricingRule(doc, id);
    assert.deepEqual(doc.root, findPricingNode(starter, "n7"));
  });

  it("moves a rule to another place in the order", () => {
    assert.deepEqual(ruleIds(movePricingRule(starter, 0, 2)), ["n3", "n5", "n1"]);
    assert.deepEqual(ruleIds(movePricingRule(starter, 2, 0)), ["n5", "n1", "n3"]);
    assert.deepEqual(ruleIds(movePricingRule(starter, 1, 2)), ["n1", "n5", "n3"]);
    assert.equal(pricingRuleList(movePricingRule(starter, 0, 2))!.otherwise.id, "n7");
    assert.equal(reads(movePricingRule(starter, 0, 2)), true);
  });

  it("changes nothing on a move that is none, or out of the list", () => {
    assert.equal(movePricingRule(starter, 1, 1), starter);
    assert.equal(movePricingRule(starter, 0, 3), starter);
    assert.equal(movePricingRule(starter, -1, 0), starter);
  });

  it("changes nothing on a strategy that is not a list, or for a rule it does not hold", () => {
    assert.equal(addPricingRule(branched), branched);
    assert.equal(removePricingRule(branched, "b"), branched);
    assert.equal(movePricingRule(branched, 0, 1), branched);
    assert.equal(removePricingRule(starter, "n2"), starter);
    assert.equal(removePricingRule(starter, "nowhere"), starter);
  });

  it("stops adding rules at the limit a strategy may hold", () => {
    let doc = blankPricingStrategy(counter("b"));
    const newId = counter("r");
    for (let i = 0; i < PRICING_LIMITS.questions + 5; i++) doc = addPricingRule(doc, newId);
    assert.equal(pricingRuleList(doc)!.rules.length, PRICING_LIMITS.questions);
    assert.equal(canAddPricingQuestionBlock(doc), false);
    assert.equal(reads(doc), true);
  });
});

describe("a block's questions", () => {
  it("adds a question, joined by and, up to the limit", () => {
    let doc = addPricingQuestion(starter, "n1");
    assert.deepEqual(pricingRuleList(doc)!.rules[0].all, [
      { kind: "colnect", is: "no-offers" },
      { kind: "colnect", is: "no-offers" },
    ]);
    for (let i = 0; i < 10; i++) doc = addPricingQuestion(doc, "n1");
    assert.equal(pricingRuleList(doc)!.rules[0].all.length, PRICING_LIMITS.testsPerQuestion);
    assert.equal(reads(doc), true);
  });

  it("changes one question and leaves the others", () => {
    const two = addPricingQuestion(starter, "n3");
    const next = setPricingQuestion(two, "n3", 1, { kind: "offer", is: "single" });
    assert.deepEqual(pricingRuleList(next)!.rules[1].all, [
      { kind: "compare", left: "colnectLowest", op: "above", right: { figure: "estimated" } },
      { kind: "offer", is: "single" },
    ]);
    assert.equal(setPricingQuestion(two, "n3", 5, { kind: "offer", is: "single" }), two);
  });

  it("removes a question, but never a block's last one", () => {
    const two = setPricingQuestion(addPricingQuestion(starter, "n1"), "n1", 1, { kind: "offer", is: "set" });
    const next = removePricingQuestion(two, "n1", 0);
    assert.deepEqual(pricingRuleList(next)!.rules[0].all, [{ kind: "offer", is: "set" }]);
    assert.equal(removePricingQuestion(next, "n1", 0), next);
    assert.equal(removePricingQuestion(two, "n1", 7), two);
  });

  it("asks nothing of a leaf", () => {
    assert.equal(addPricingQuestion(starter, "n2"), starter);
    assert.equal(setPricingQuestion(starter, "n2", 0, { kind: "offer", is: "set" }), starter);
  });
});

describe("what a question is about", () => {
  const above: PricingTest = { kind: "compare", left: "colnectLowest", op: "above", right: { figure: "estimated" } };

  it("names a question's subject and, for a figure, what is asked of it", () => {
    assert.equal(questionSubject({ kind: "colnect", is: "not-read" }), "colnect");
    assert.equal(questionSubject({ kind: "offer", is: "set" }), "offer");
    assert.equal(questionSubject(above), "colnectLowest");
    assert.equal(questionSubject({ kind: "known", figure: "cost", known: true }), "cost");
    assert.equal(figureQuestion(above), "above");
    assert.equal(figureQuestion({ kind: "known", figure: "cost", known: false }), "missing");
    assert.equal(figureQuestion({ kind: "offer", is: "set" }), null);
  });

  it("starts a new subject at its first question", () => {
    assert.deepEqual(withQuestionSubject(above, "colnect"), { kind: "colnect", is: "no-offers" });
    assert.deepEqual(withQuestionSubject(above, "offer"), { kind: "offer", is: "set" });
    assert.deepEqual(withQuestionSubject({ kind: "offer", is: "priced" }, "cost"), {
      kind: "compare",
      left: "cost",
      op: "above",
      right: { figure: "estimated" },
    });
    // The estimate is compared with Colnect's lowest, not with itself.
    assert.deepEqual(withQuestionSubject({ kind: "colnect", is: "no-offers" }, "estimated"), {
      kind: "compare",
      left: "estimated",
      op: "above",
      right: { figure: "colnectLowest" },
    });
  });

  it("carries a figure's question over to another figure", () => {
    assert.deepEqual(withQuestionSubject(above, "market"), { ...above, left: "market" });
    assert.deepEqual(withQuestionSubject({ kind: "known", figure: "cost", known: false }, "market"), {
      kind: "known",
      figure: "market",
      known: false,
    });
    const typed: PricingTest = { kind: "compare", left: "cost", op: "below", right: { amount: "1.00" } };
    assert.deepEqual(withQuestionSubject(typed, "estimated"), { ...typed, left: "estimated" });
    // The right side moves off a figure that became the left.
    assert.deepEqual(withQuestionSubject(above, "estimated"), {
      kind: "compare",
      left: "estimated",
      op: "above",
      right: { figure: "colnectLowest" },
    });
    assert.equal(withQuestionSubject(above, "colnectLowest"), above);
  });

  it("switches between comparing a figure and asking whether it is there", () => {
    assert.deepEqual(withFigureQuestion(above, "at-most"), { ...above, op: "at-most" });
    assert.deepEqual(withFigureQuestion(above, "missing"), { kind: "known", figure: "colnectLowest", known: false });
    assert.deepEqual(withFigureQuestion({ kind: "known", figure: "cost", known: true }, "below"), {
      kind: "compare",
      left: "cost",
      op: "below",
      right: { figure: "estimated" },
    });
    assert.deepEqual(withFigureQuestion({ kind: "known", figure: "cost", known: true }, "missing"), {
      kind: "known",
      figure: "cost",
      known: false,
    });
    const offer: PricingTest = { kind: "offer", is: "set" };
    assert.equal(withFigureQuestion(offer, "above"), offer);
  });

  it("offers every figure but the left one on a comparison's right side", () => {
    const figures = compareRightFigures("estimated");
    assert.equal(figures.includes("estimated"), false);
    assert.equal(figures.length, 8);
  });

  it("asks the Colnect market whether its lowest is an outlier, at 50% until told otherwise (#3039)", () => {
    const outlier = withColnectAsked({ kind: "colnect", is: "no-offers" }, "outlier");
    assert.deepEqual(outlier, { kind: "outlier", percent: "50" });
    assert.equal(questionSubject(outlier), "colnect");
    assert.equal(colnectAsked(outlier), "outlier");
    assert.equal(COLNECT_ASKED.includes("outlier"), true);
    // Its threshold is kept while it stays an outlier question, and dropped when it turns into another.
    const at40: PricingTest = { kind: "outlier", percent: "40" };
    assert.equal(withColnectAsked(at40, "outlier"), at40);
    assert.deepEqual(withColnectAsked(at40, "not-read"), { kind: "colnect", is: "not-read" });
    assert.equal(withQuestionSubject(at40, "colnect"), at40);
    assert.equal(withQuestionSubject(at40, "estimated").kind, "compare");
    assert.equal(colnectAsked({ kind: "offer", is: "set" }), null);
    assert.deepEqual(
      ["50", "12,5", "100", "100.5", "0", "abc"].map(typedOutlierPercent),
      ["50", "12.5", "100", null, null, null]
    );
    assert.ok(reads(setPricingQuestion(starter, starter.root.id, 0, outlier)));
  });
});

describe("what a leaf does", () => {
  it("turns a price block into leave-the-offer and back, its id kept", () => {
    const kept = setPricingLeafType(starter, "n7", "keep");
    assert.deepEqual(findPricingNode(kept, "n7"), { type: "keep", id: "n7" });
    assert.equal(reads(kept), true);
    const priced = setPricingLeafType(kept, "n7", "price");
    assert.deepEqual(findPricingNode(priced, "n7"), { type: "price", id: "n7", price: { base: "estimated" } });
    assert.equal(setPricingLeafType(starter, "n7", "price"), starter);
    assert.equal(setPricingLeafType(starter, "n1", "keep"), starter);
  });

  it("changes a price block's price, and nothing of another kind of block", () => {
    const next = setPricingPrice(starter, "n2", (price) => withPriceBase(price, "cost"));
    assert.deepEqual(findPricingNode(next, "n2"), { type: "price", id: "n2", price: { base: "cost" } });
    assert.equal(setPricingPrice(starter, "n1", (price) => withPriceBase(price, "cost")), starter);
  });

  const price: PriceRecipe = {
    base: "colnectLowest",
    change: { kind: "minus-percent", value: "5" },
    notAbove: ["estimated", "market"],
    notBelow: ["cost"],
  };

  it("starts a price from another figure, dropping a limit that named it", () => {
    assert.deepEqual(withPriceBase(price, "market"), { ...price, base: "market", notAbove: ["estimated"] });
    assert.deepEqual(withPriceBase(price, "cost"), {
      base: "cost",
      change: price.change,
      notAbove: ["estimated", "market"],
    });
  });

  it("sets a price's change and takes it off", () => {
    assert.deepEqual(withPriceChange({ base: "estimated" }, { kind: "plus-amount", value: "0.10" }), {
      base: "estimated",
      change: { kind: "plus-amount", value: "0.10" },
    });
    assert.deepEqual(withPriceChange(price, null), { base: "colnectLowest", notAbove: price.notAbove, notBelow: price.notBelow });
  });

  it("adds and removes a limit, never the price's own figure, never one twice", () => {
    assert.deepEqual(addPriceLimit({ base: "estimated" }, "notBelow", "cost"), { base: "estimated", notBelow: ["cost"] });
    assert.deepEqual(addPriceLimit(price, "notBelow", "minimum").notBelow, ["cost", "minimum"]);
    assert.equal(addPriceLimit(price, "notBelow", "cost"), price);
    assert.equal(addPriceLimit(price, "notAbove", "colnectLowest"), price);
    assert.deepEqual(removePriceLimit(price, "notAbove", "market").notAbove, ["estimated"]);
    assert.equal("notBelow" in removePriceLimit(price, "notBelow", "cost"), false);
  });

  it("offers for a limit the figures it may still name, and none once the side is full", () => {
    assert.deepEqual(priceLimitChoices(price, "notAbove"), ["minimum", "catalogue", "colnectSecondLowest", "colnectMedian", "cost", "current"]);
    let full: PriceRecipe = { base: "estimated" };
    for (const figure of ["cost", "market", "catalogue", "current", "minimum"] as const) {
      full = addPriceLimit(full, "notAbove", figure);
    }
    assert.equal(full.notAbove?.length, PRICING_LIMITS.limitsPerPrice);
    assert.deepEqual(priceLimitChoices(full, "notAbove"), []);
    assert.equal(reads({ v: 2, final: [], root: { type: "price", id: "p", price: full } }), true);
  });
});

describe("a price's change, as three controls", () => {
  it("reads a change as a direction and a unit, and builds it back", () => {
    for (const kind of ["minus-amount", "plus-amount", "minus-percent", "plus-percent", "percent-of"] as const) {
      const parts = changeParts({ kind, value: "5" });
      assert.deepEqual(changeOfParts(parts.direction, parts.unit, "5"), { kind, value: "5" });
    }
    assert.deepEqual(changeParts({ kind: "percent-of", value: "30" }), { direction: "times", unit: "percent" });
    // A share is always a percentage, whatever the unit switch says.
    assert.deepEqual(changeOfParts("times", "amount", "30"), { kind: "percent-of", value: "30" });
  });

  it("keeps the value across a switch where the new kind allows it, and resets it where not", () => {
    assert.deepEqual(withChangeParts({ kind: "minus-amount", value: "0.50" }, "plus", "amount"), {
      kind: "plus-amount",
      value: "0.50",
    });
    assert.deepEqual(withChangeParts({ kind: "minus-amount", value: "0.50" }, "minus", "percent"), {
      kind: "minus-percent",
      value: "0.50",
    });
    // A cut of 150 is an amount, never a percentage.
    assert.deepEqual(withChangeParts({ kind: "minus-amount", value: "150" }, "minus", "percent"), {
      kind: "minus-percent",
      value: "5",
    });
    assert.deepEqual(withChangeParts({ kind: "plus-amount", value: "5000" }, "times", "amount"), {
      kind: "percent-of",
      value: "5",
    });
  });

  it("says why a change cannot be kept, as the parser would", () => {
    assert.equal(priceChangeProblem({ kind: "minus-amount", value: "0.01" }), null);
    assert.equal(priceChangeProblem({ kind: "minus-percent", value: "100" }), "A price cannot be cut by 100% or more.");
    assert.ok(priceChangeProblem({ kind: "minus-amount", value: "0" }));
    assert.ok(priceChangeProblem({ kind: "plus-percent", value: "1001" }));
  });

  it("reads what was typed into an amount field, a comma as a point", () => {
    assert.equal(typedDecimal("0,05"), "0.05");
    assert.equal(typedDecimal(" 12 "), "12");
    assert.equal(typedDecimal("2.5"), "2.5");
    for (const text of ["", "0", "0.00", "1.", "1.234", "-1", "abc", "1 000"]) assert.equal(typedDecimal(text), null, text);
  });
});

describe("the tree's own changes (#2954)", () => {
  const isSet: PricingTest = { kind: "offer", is: "set" };

  it("puts a question before the first block: a new first rule", () => {
    const next = insertPricingQuestion(starter, "n1", isSet, counter("x"));
    assert.deepEqual(ruleIds(next), ["x1", "n1", "n3", "n5"]);
    const first = pricingRuleList(next)!.rules[0];
    assert.deepEqual(first.all, [isSet]);
    assert.deepEqual(first.then, { type: "price", id: "x2", price: { base: "estimated" } });
    assert.ok(reads(next));
    assert.equal(JSON.stringify(starter), frozen);
  });

  it("puts a question on a no arrow: a rule between two others", () => {
    const next = insertPricingQuestion(starter, "n5", isSet, counter("x"));
    assert.deepEqual(ruleIds(next), ["n1", "n3", "x1", "n5"]);
  });

  it("puts a question on the arrow to the otherwise block: a last rule", () => {
    const next = insertPricingQuestion(starter, "n7", isSet, counter("x"));
    assert.deepEqual(ruleIds(next), ["n1", "n3", "n5", "x1"]);
    assert.equal(pricingRuleList(next)!.otherwise.id, "n7");
  });

  it("puts a question on a yes arrow: a question inside a question, which is no list any more", () => {
    const next = insertPricingQuestion(starter, "n2", isSet, counter("x"));
    assert.equal(pricingRuleList(next), null);
    const first = findPricingNode(next, "n1");
    assert.ok(first?.type === "if" && first.yes.type === "if");
    // The offers it says yes to get a new price block; the rest go on to what the arrow led to.
    assert.deepEqual(first.yes, {
      type: "if",
      id: "x1",
      all: [isSet],
      yes: { type: "price", id: "x2", price: { base: "estimated" } },
      no: findPricingNode(starter, "n2"),
    });
    assert.equal(first.no, findPricingNode(starter, "n3"));
    assert.ok(reads(next));
  });

  it("offers the kinds of question as blocks, each one a question the parser reads", () => {
    assert.deepEqual(
      QUESTION_BLOCKS.map((block) => block.test.kind),
      ["colnect", "outlier", "set-like", "compare", "known", "offer"]
    );
    for (const block of QUESTION_BLOCKS) assert.ok(reads(insertPricingQuestion(starter, "n2", block.test)), block.label);
  });

  it("puts no question on an arrow the strategy does not have, nor into a full strategy", () => {
    assert.equal(insertPricingQuestion(starter, "nowhere", isSet), starter);
    let full = blankPricingStrategy(counter("f"));
    const newId = counter("q");
    while (canAddPricingQuestionBlock(full)) full = insertPricingQuestion(full, full.root.id, isSet, newId);
    assert.equal(insertPricingQuestion(full, full.root.id, isSet), full);
    assert.ok(reads(full));
  });

  it("takes a question out, keeping what hung from one exit", () => {
    // Keeping its no: the rule is gone, as in the list.
    assert.deepEqual(removePricingBlock(starter, "n3", "no"), removePricingRule(starter, "n3"));
    // Keeping its yes: its price stands where the question stood, and everything under its no goes.
    const kept = removePricingBlock(starter, "n3", "yes");
    assert.deepEqual(ruleIds(kept), ["n1"]);
    assert.equal(pricingRuleList(kept)!.otherwise.id, "n4");
    // The first block taken out leaves the strategy starting at the branch kept.
    assert.equal(removePricingBlock(branched, "a", "yes").root, findPricingNode(branched, "b"));
    assert.equal(removePricingBlock(branched, "a", "no").root, findPricingNode(branched, "e"));
    assert.ok(reads(kept));
    assert.equal(JSON.stringify(starter), frozen);
  });

  it("makes a branched strategy a list again once the inner question is taken out", () => {
    assert.equal(pricingRuleList(branched), null);
    const flat = removePricingBlock(branched, "b", "yes");
    assert.deepEqual(ruleIds(flat), ["a"]);
    assert.equal(pricingRuleList(flat)!.rules[0].then.id, "c");
  });

  it("takes no leaf out", () => {
    assert.equal(removePricingBlock(starter, "n7", "yes"), starter);
    assert.equal(removePricingBlock(starter, "nowhere", "no"), starter);
  });

  it("swaps a question's exits, leaving the question as it is", () => {
    const swapped = swapPricingBranches(branched, "b");
    const b = findPricingNode(swapped, "b");
    assert.ok(b?.type === "if");
    assert.deepEqual([b.yes.id, b.no.id], ["d", "c"]);
    assert.deepEqual(b.all, [{ kind: "known", figure: "cost", known: true }]);
    assert.deepEqual(swapPricingBranches(swapped, "b"), branched);
    assert.equal(swapPricingBranches(branched, "e"), branched);
  });

  it("counts the blocks an exit holds", () => {
    assert.equal(pricingBranchSize(findPricingNode(branched, "e")!), 1);
    assert.equal(pricingBranchSize(findPricingNode(branched, "b")!), 3);
    assert.equal(pricingBranchSize(starter.root), 7);
  });
});

describe("names", () => {
  it("finds a name no strategy has yet", () => {
    assert.equal(uniqueStrategyName("New strategy", []), "New strategy");
    assert.equal(uniqueStrategyName("New strategy", ["new strategy "]), "New strategy 2");
    assert.equal(uniqueStrategyName("New strategy", ["New strategy", "New strategy 2", "Other"]), "New strategy 3");
  });

  it("compares two strategies block for block", () => {
    assert.equal(samePricingStrategy(starter, JSON.parse(frozen)), true);
    assert.equal(samePricingStrategy(starter, removePricingRule(starter, "n1")), false);
    assert.equal(samePricingStrategy(null, null), true);
    assert.equal(samePricingStrategy(starter, null), false);
  });
});

describe("the final steps (#3033)", () => {
  it("removes, changes, adds and reorders steps, leaving the rules and the given strategy alone", () => {
    const floorId = starter.final[0].id;
    const none = removePricingFinalStep(starter, floorId);
    assert.deepEqual(none.final, []);
    assert.equal(none.root, starter.root);
    assert.equal(JSON.stringify(starter), frozen);

    // The floor put back is the first thing *+ final step* adds; with it there, a step at Cost.
    const back = addPricingFinalStep(none, counter("f"));
    assert.deepEqual(back.final, [{ id: "f1", kind: "not-below", figure: "minimum" }]);
    const two = addPricingFinalStep(back, counter("g"));
    assert.deepEqual(two.final[1], { id: "g1", kind: "not-below", figure: "cost" });

    const capped = setPricingFinalStep(two, "g1", { kind: "not-above", figure: "estimated" });
    assert.deepEqual(capped.final[1], { id: "g1", kind: "not-above", figure: "estimated" });
    const moved = movePricingFinalStep(capped, 1, 0);
    assert.deepEqual(moved.final.map((step) => step.id), ["g1", "f1"]);
    assert.equal(reads(moved), true);
  });

  it("changes nothing for a step it does not hold, a move out of range, or one step too many", () => {
    assert.equal(removePricingFinalStep(starter, "nope"), starter);
    assert.equal(setPricingFinalStep(starter, "nope", { figure: "cost" }), starter);
    assert.equal(movePricingFinalStep(starter, 0, 1), starter);
    let full = starter;
    for (let i = 0; i < PRICING_LIMITS.finalSteps; i++) full = addPricingFinalStep(full, counter(`x${i}`));
    assert.equal(full.final.length, PRICING_LIMITS.finalSteps);
    assert.equal(canAddPricingFinalStep(full), false);
    assert.equal(addPricingFinalStep(full), full);
  });

  it("keeps the final steps through a rule list edit", () => {
    const added = addPricingRule(starter, counter("r"));
    assert.deepEqual(added.final, starter.final);
    assert.deepEqual(movePricingRule(starter, 0, 1).final, starter.final);
    assert.deepEqual(removePricingRule(starter, "n1").final, starter.final);
  });
});
