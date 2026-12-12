import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  blankPricingStrategy,
  describeFinalResult,
  describeFinalStep,
  describePriceRecipe,
  describePriceSteps,
  describePricingQuestions,
  describePricingSkip,
  describePricingTest,
  evaluatePricingStrategy,
  isOutlyingLowest,
  LEGACY_FLOOR_STEP_ID,
  outlyingStamps,
  parsePricingStrategy,
  pricingNodes,
  PRICING_LIMITS,
  skipNeedsColnectRead,
  starterPricingStrategy,
  type ColnectPricingState,
  type PriceRecipe,
  type PricingFacts,
  type PricingFigure,
  type PricingNode,
  type PricingStrategyDoc,
  type PricingTest,
} from "../../src/lib/pricing-strategy";

// Pricing strategies (#2950, #2951): the decision tree a collector builds, and what it says of an
// offer. The owner's own flow of 2026-12-10 is the starter template, and the first block of tests
// walks it one offer at a time.

/** Ids `n1`, `n2`, … in the order a template asks for them. */
function counter(): () => string {
  let n = 0;
  return () => `n${++n}`;
}

function facts(
  colnect: ColnectPricingState,
  figures: Partial<Record<PricingFigure, string>> = {},
  isSet = false
): PricingFacts {
  return {
    figures: {
      minimum: "0.10",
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

/** The floor every strategy had before #3033 and every new one starts with. */
const FLOOR = { id: "floor", kind: "not-below", figure: "minimum" } as const;

/** A strategy of one price block. */
function priced(price: PriceRecipe): PricingStrategyDoc {
  return { v: 2, root: { type: "price", id: "p", price }, final: [FLOOR] };
}

/** A strategy of one question: *yes* → the Estimated value, *no* → leave the offer. */
function asking(...all: PricingTest[]): PricingStrategyDoc {
  return {
    v: 2,
    final: [FLOOR],
    root: {
      type: "if",
      id: "q",
      all,
      yes: { type: "price", id: "y", price: { base: "estimated" } },
      no: { type: "keep", id: "k" },
    },
  };
}

// The starter's blocks, by the counter: n1 *no offers?* → n2 Estimated; n3 *lowest above Estimated?*
// → n4 Estimated; n5 *offers for some stamps only?* → n6 Estimated; otherwise n7 lowest − 0.01.
const starter = starterPricingStrategy(counter());

describe("the starter strategy — the owner's flow (#2950)", () => {
  it("prices at the Estimated value when Colnect has no offers", () => {
    const out = evaluatePricingStrategy(starter, facts("no-offers", { estimated: "0.80" }));
    assert.equal(out.kind, "price");
    assert.deepEqual(
      out.kind === "price" && [out.price, out.computed, out.raised, out.leafId],
      ["0.80", "0.80", false, "n2"]
    );
  });

  it("prices at the Estimated value when the lowest Colnect offer is above it", () => {
    const out = evaluatePricingStrategy(
      starter,
      facts("every-stamp", { estimated: "0.80", colnectLowest: "1.20", colnectMedian: "1.50" })
    );
    assert.deepEqual(out.kind === "price" && [out.price, out.leafId], ["0.80", "n4"]);
  });

  it("prices at the Estimated value when Colnect has offers for only some of the offer's stamps", () => {
    const out = evaluatePricingStrategy(
      starter,
      facts("some-stamps", { estimated: "2.00", colnectLowest: "0.60", colnectMedian: "0.75" }, true)
    );
    assert.deepEqual(out.kind === "price" && [out.price, out.leafId], ["2.00", "n6"]);
  });

  it("undercuts the lowest Colnect offer by a cent when it is below the Estimated value", () => {
    const out = evaluatePricingStrategy(
      starter,
      facts("every-stamp", { estimated: "0.80", colnectLowest: "0.54", colnectMedian: "0.70" })
    );
    assert.deepEqual(out.kind === "price" && [out.price, out.leafId], ["0.53", "n7"]);
  });

  it("undercuts too when the lowest offer equals the Estimated value", () => {
    // *Above* is strict, so the tie falls through to the last rule (the owner, 2026-12-10).
    const out = evaluatePricingStrategy(
      starter,
      facts("every-stamp", { estimated: "0.80", colnectLowest: "0.80", colnectMedian: "0.90" })
    );
    assert.deepEqual(out.kind === "price" && [out.price, out.leafId], ["0.79", "n7"]);
  });

  it("never goes below the platform's minimum, and says the minimum decided", () => {
    const out = evaluatePricingStrategy(
      starter,
      facts("every-stamp", { minimum: "0.10", estimated: "0.80", colnectLowest: "0.05", colnectMedian: "0.06" })
    );
    assert.deepEqual(
      out.kind === "price" && [out.price, out.computed, out.raised, out.leafId],
      ["0.10", "0.04", true, "n7"]
    );
  });

  it("raises an Estimated value under the minimum as well", () => {
    const out = evaluatePricingStrategy(starter, facts("no-offers", { minimum: "0.10", estimated: "0.04" }));
    assert.deepEqual(out.kind === "price" && [out.price, out.raised], ["0.10", true]);
  });

  it("skips an offer whose Colnect market was not read — an unread market is not an empty one", () => {
    const out = evaluatePricingStrategy(starter, facts("not-read", { estimated: "0.80" }));
    assert.deepEqual(out.kind === "skip" && [out.nodeId, out.reason], ["n1", { code: "colnect", state: "not-read" }]);
    assert.equal(out.kind === "skip" && skipNeedsColnectRead(out.reason), true);
  });

  it("skips an offer with an unlinked stamp, and reading Colnect would not help it", () => {
    const out = evaluatePricingStrategy(starter, facts("not-linked", { estimated: "0.80" }));
    assert.deepEqual(out.kind === "skip" && out.reason, { code: "colnect", state: "not-linked" });
    assert.equal(out.kind === "skip" && skipNeedsColnectRead(out.reason), false);
  });

  it("skips an offer whose Estimated covers only some stamps, and says so (#3047)", () => {
    const out = evaluatePricingStrategy(starter, {
      ...facts("no-offers"),
      estimatedPartial: { estimatedCopies: 2, copies: 3 },
    });
    assert.deepEqual(
      out.kind === "skip" && out.reason,
      { code: "no-figure", figure: "estimated", colnect: "no-offers", partial: { estimatedCopies: 2, copies: 3 } }
    );
  });

  it("skips an offer with a stamp lacking a catalogue price before any rule, whatever it would price from (#3052)", () => {
    // Every figure the rules could reach is there: the owner's rule stops it regardless.
    const out = evaluatePricingStrategy(starter, {
      ...facts("every-stamp", { estimated: "0.80", colnectLowest: "0.54", colnectMedian: "0.70" }),
      noCataloguePrice: 1,
    });
    assert.deepEqual(out.kind === "skip" && [out.nodeId, out.reason, out.path], [
      "n1",
      { code: "no-catalogue-price", stamps: 1 },
      [],
    ]);
    assert.equal(out.kind === "skip" && describePricingSkip(out.reason), "A stamp has no catalogue price");
    assert.equal(
      describePricingSkip({ code: "no-catalogue-price", stamps: 3 }),
      "3 stamps have no catalogue price"
    );
    assert.equal(out.kind === "skip" && skipNeedsColnectRead(out.reason), false);
    // Even a strategy that only leaves offers as they are says why it did nothing.
    const keep: PricingStrategyDoc = { v: 2, root: { type: "keep", id: "k" }, final: [FLOOR] };
    assert.equal(evaluatePricingStrategy(keep, { ...facts("no-offers"), noCataloguePrice: 2 }).kind, "skip");
    assert.equal(evaluatePricingStrategy(keep, { ...facts("no-offers"), noCataloguePrice: 0 }).kind, "keep");
  });

  it("skips an offer with no Estimated value, at the block that needed it", () => {
    const none = evaluatePricingStrategy(starter, facts("no-offers"));
    assert.deepEqual(
      none.kind === "skip" && [none.nodeId, none.reason],
      ["n2", { code: "no-figure", figure: "estimated", colnect: "no-offers" }]
    );
    const compared = evaluatePricingStrategy(
      starter,
      facts("every-stamp", { colnectLowest: "0.54", colnectMedian: "0.70" })
    );
    assert.deepEqual(
      compared.kind === "skip" && [compared.nodeId, compared.reason],
      ["n3", { code: "no-figure", figure: "estimated", colnect: "every-stamp" }]
    );
  });

  it("returns the way it took: every question block, its answer and what it compared", () => {
    const out = evaluatePricingStrategy(
      starter,
      facts("every-stamp", { estimated: "0.80", colnectLowest: "0.54", colnectMedian: "0.70" })
    );
    assert.deepEqual(
      out.path.map((step) => [step.nodeId, step.answer, step.tests.map((t) => t.detail)]),
      [
        ["n1", "no", [null]],
        ["n3", "no", ["0.54 vs 0.80"]],
        ["n5", "no", [null]],
      ]
    );
    assert.deepEqual(out.kind === "price" && out.steps, [
      { kind: "base", figure: "colnectLowest", value: "0.54" },
      { kind: "change", change: { kind: "minus-amount", value: "0.01" }, value: "0.53" },
    ]);
  });

  it("stops the path at the block that could not tell", () => {
    const out = evaluatePricingStrategy(starter, facts("not-read", { estimated: "0.80" }));
    assert.deepEqual(
      out.path.map((step) => [step.nodeId, step.answer]),
      [["n1", "unknown"]]
    );
  });
});

describe("building a price", () => {
  const price = (recipe: PriceRecipe, figures: Partial<Record<PricingFigure, string>>) => {
    const out = evaluatePricingStrategy(priced(recipe), facts("every-stamp", { minimum: "0.01", ...figures }));
    return out.kind === "price" ? out.computed : out;
  };

  it("cuts by an amount", () => {
    assert.equal(price({ base: "colnectLowest", change: { kind: "minus-amount", value: "0.05" } }, { colnectLowest: "1.00" }), "0.95");
  });

  it("cuts by a percentage, rounded to the cent half up", () => {
    const cut = (value: string, from: string) =>
      price({ base: "colnectLowest", change: { kind: "minus-percent", value } }, { colnectLowest: from });
    assert.equal(cut("5", "12.30"), "11.68"); // 0.615 → 0.62
    assert.equal(cut("5", "0.50"), "0.47"); // 0.025 → 0.03
    assert.equal(cut("2.5", "10.00"), "9.75");
  });

  it("cuts by at least a cent, so a percentage of a cheap stamp still undercuts", () => {
    assert.equal(price({ base: "colnectLowest", change: { kind: "minus-percent", value: "1" } }, { colnectLowest: "0.20" }), "0.19");
  });

  it("adds an amount or a percentage, the percentage by at least a cent", () => {
    assert.equal(price({ base: "cost", change: { kind: "plus-amount", value: "0.50" } }, { cost: "1.25" }), "1.75");
    assert.equal(price({ base: "cost", change: { kind: "plus-percent", value: "20" } }, { cost: "1.25" }), "1.50");
    assert.equal(price({ base: "cost", change: { kind: "plus-percent", value: "1" } }, { cost: "0.10" }), "0.11");
  });

  it("takes a share of a figure", () => {
    assert.equal(price({ base: "catalogue", change: { kind: "percent-of", value: "30" } }, { catalogue: "4.50" }), "1.35");
  });

  it("never builds a price under a cent", () => {
    assert.equal(price({ base: "colnectLowest", change: { kind: "minus-amount", value: "0.10" } }, { colnectLowest: "0.05" }), "0.01");
    assert.equal(price({ base: "catalogue", change: { kind: "percent-of", value: "1" } }, { catalogue: "0.20" }), "0.01");
  });

  it("lowers the price to the lowest figure it may not be above", () => {
    const out = evaluatePricingStrategy(
      priced({ base: "colnectLowest", change: { kind: "minus-percent", value: "5" }, notAbove: ["estimated", "market"] }),
      facts("every-stamp", { colnectLowest: "1.20", estimated: "0.80", market: "0.95" })
    );
    assert.equal(out.kind === "price" && out.computed, "0.80");
    assert.deepEqual(out.kind === "price" && out.steps.map((s) => [s.kind, s.value]), [
      ["base", "1.20"],
      ["change", "1.14"],
      ["not-above", "0.80"],
    ]);
  });

  it("raises the price to the highest figure it may not be below, after lowering it", () => {
    const out = evaluatePricingStrategy(
      priced({ base: "colnectLowest", notAbove: ["estimated"], notBelow: ["cost"] }),
      facts("every-stamp", { colnectLowest: "1.20", estimated: "0.80", cost: "0.90" })
    );
    assert.equal(out.kind === "price" && out.computed, "0.90");
    assert.deepEqual(out.kind === "price" && out.steps.map((s) => s.kind), ["base", "not-above", "not-below"]);
  });

  it("leaves no step for a limit the price already keeps", () => {
    const out = evaluatePricingStrategy(
      priced({ base: "estimated", notAbove: ["catalogue"], notBelow: ["cost"] }),
      facts("no-offers", { estimated: "0.80", catalogue: "2.00", cost: "0.30" })
    );
    assert.deepEqual(out.kind === "price" && out.steps, [{ kind: "base", figure: "estimated", value: "0.80" }]);
  });

  it("does not price an offer that lacks a figure the price is kept within", () => {
    const out = evaluatePricingStrategy(
      priced({ base: "estimated", notBelow: ["cost"] }),
      facts("no-offers", { estimated: "0.80" })
    );
    assert.deepEqual(out.kind === "skip" && out.reason, { code: "no-figure", figure: "cost", colnect: "no-offers" });
  });

  it("does not price from a figure of zero", () => {
    const out = evaluatePricingStrategy(priced({ base: "cost" }), facts("no-offers", { cost: "0.00" }));
    assert.deepEqual(out.kind === "skip" && out.reason, { code: "zero", figure: "cost" });
  });

  it("gives the market's state as the reason a Colnect figure is missing", () => {
    const out = evaluatePricingStrategy(priced({ base: "colnectLowest" }), facts("not-read"));
    assert.deepEqual(out.kind === "skip" && out.reason, { code: "colnect", state: "not-read" });
    const empty = evaluatePricingStrategy(priced({ base: "colnectLowest" }), facts("no-offers"));
    assert.deepEqual(empty.kind === "skip" && empty.reason, {
      code: "no-figure",
      figure: "colnectLowest",
      colnect: "no-offers",
    });
  });

  it("applies the minimum after everything else, whatever the strategy says", () => {
    const out = evaluatePricingStrategy(
      priced({ base: "estimated", notAbove: ["cost"] }),
      facts("no-offers", { minimum: "0.25", estimated: "0.80", cost: "0.05" })
    );
    assert.deepEqual(out.kind === "price" && [out.computed, out.price, out.raised], ["0.05", "0.25", true]);
  });

  it("prices without a floor on a platform that sets no minimum", () => {
    const out = evaluatePricingStrategy(priced({ base: "estimated" }), {
      ...facts("no-offers", { estimated: "0.03" }),
      figures: { ...facts("no-offers", { estimated: "0.03" }).figures, minimum: null },
    });
    assert.deepEqual(out.kind === "price" && [out.price, out.raised], ["0.03", false]);
  });
});

describe("asking questions", () => {
  const answerOf = (doc: PricingStrategyDoc, f: PricingFacts) => evaluatePricingStrategy(doc, f).path[0].answer;

  it("answers a question about the Colnect offers only once the market is known", () => {
    const doc = asking({ kind: "colnect", is: "every-stamp" });
    assert.equal(answerOf(doc, facts("every-stamp")), "yes");
    assert.equal(answerOf(doc, facts("some-stamps")), "no");
    assert.equal(answerOf(doc, facts("no-offers")), "no");
    for (const gap of ["not-colnect", "not-linked", "variant-unknown", "not-read", "unclear"] as const) {
      const out = evaluatePricingStrategy(doc, facts(gap));
      assert.deepEqual(out.kind === "skip" && out.reason, { code: "colnect", state: gap });
    }
  });

  it("always answers a question about the gap itself", () => {
    const unread = asking({ kind: "colnect", is: "not-read" });
    assert.equal(answerOf(unread, facts("not-read")), "yes");
    assert.equal(answerOf(unread, facts("not-linked")), "no");
    assert.equal(answerOf(unread, facts("every-stamp")), "no");
    const unlinked = asking({ kind: "colnect", is: "not-linked" });
    assert.equal(answerOf(unlinked, facts("not-linked")), "yes");
    assert.equal(answerOf(unlinked, facts("not-colnect")), "no");
  });

  it("compares two figures, or a figure with a typed amount", () => {
    const f = facts("no-offers", { estimated: "0.80", catalogue: "0.80", cost: "0.30" });
    const compare = (left: PricingFigure, op: "above" | "below" | "at-least" | "at-most", right: PricingFigure) =>
      answerOf(asking({ kind: "compare", left, op, right: { figure: right } }), f);
    assert.equal(compare("estimated", "above", "cost"), "yes");
    assert.equal(compare("estimated", "above", "catalogue"), "no");
    assert.equal(compare("estimated", "at-least", "catalogue"), "yes");
    assert.equal(compare("estimated", "at-most", "catalogue"), "yes");
    assert.equal(compare("cost", "below", "estimated"), "yes");
    assert.equal(compare("estimated", "below", "catalogue"), "no");

    const typed = evaluatePricingStrategy(
      asking({ kind: "compare", left: "estimated", op: "below", right: { amount: "1" } }),
      f
    );
    assert.deepEqual(typed.path[0].tests[0], { answer: "yes", detail: "0.80 vs 1.00", reason: null });
  });

  it("cannot compare with a figure the offer lacks", () => {
    const out = evaluatePricingStrategy(
      asking({ kind: "compare", left: "market", op: "above", right: { figure: "estimated" } }),
      facts("no-offers", { estimated: "0.80" })
    );
    assert.deepEqual(out.kind === "skip" && out.reason, { code: "no-figure", figure: "market", colnect: "no-offers" });
  });

  it("can ask whether a figure is there, so a strategy can decide the case itself", () => {
    const doc = asking({ kind: "known", figure: "estimated", known: false });
    assert.equal(answerOf(doc, facts("no-offers")), "yes");
    assert.equal(answerOf(doc, facts("no-offers", { estimated: "0.80" })), "no");
    assert.equal(answerOf(asking({ kind: "known", figure: "cost", known: true }), facts("no-offers", { cost: "0.00" })), "yes");
  });

  it("asks about the offer itself", () => {
    const set = facts("no-offers", { current: "1.00" }, true);
    const single = facts("no-offers");
    assert.equal(answerOf(asking({ kind: "offer", is: "set" }), set), "yes");
    assert.equal(answerOf(asking({ kind: "offer", is: "set" }), single), "no");
    assert.equal(answerOf(asking({ kind: "offer", is: "single" }), single), "yes");
    assert.equal(answerOf(asking({ kind: "offer", is: "priced" }), set), "yes");
    assert.equal(answerOf(asking({ kind: "offer", is: "priced" }), single), "no");
    assert.equal(answerOf(asking({ kind: "offer", is: "unpriced" }), single), "yes");
  });

  it("joins questions by and: every one must say yes", () => {
    const doc = asking(
      { kind: "colnect", is: "every-stamp" },
      { kind: "compare", left: "colnectLowest", op: "below", right: { figure: "estimated" } }
    );
    const yes = facts("every-stamp", { colnectLowest: "0.50", colnectMedian: "0.60", estimated: "0.80" });
    assert.equal(evaluatePricingStrategy(doc, yes).kind, "price");
    const no = facts("every-stamp", { colnectLowest: "0.90", colnectMedian: "0.95", estimated: "0.80" });
    assert.equal(evaluatePricingStrategy(doc, no).kind, "keep");
  });

  it("lets one no settle a block whatever its other questions cannot tell", () => {
    const doc = asking(
      { kind: "offer", is: "set" },
      { kind: "compare", left: "colnectLowest", op: "below", right: { figure: "estimated" } }
    );
    const out = evaluatePricingStrategy(doc, facts("not-read", { estimated: "0.80" }));
    assert.equal(out.kind, "keep");
    assert.deepEqual(out.path[0].tests.map((t) => t.answer), ["no", "unknown"]);
  });

  it("cannot tell a block with no no and a question that cannot tell", () => {
    const doc = asking(
      { kind: "offer", is: "single" },
      { kind: "compare", left: "colnectLowest", op: "below", right: { figure: "estimated" } }
    );
    const out = evaluatePricingStrategy(doc, facts("not-read", { estimated: "0.80" }));
    assert.deepEqual(out.kind === "skip" && [out.nodeId, out.reason], ["q", { code: "colnect", state: "not-read" }]);
  });

  it("leaves the offer as it is on a branch that says so", () => {
    const out = evaluatePricingStrategy(asking({ kind: "offer", is: "set" }), facts("no-offers"));
    assert.deepEqual(out.kind === "keep" && out.leafId, "k");
  });
});

describe("parsePricingStrategy", () => {
  const refused = (raw: unknown) => {
    const out = parsePricingStrategy(raw);
    return out.ok ? null : out.error;
  };
  const withRoot = (root: unknown) => ({ v: 1, root });
  const leaf = { type: "price", id: "a", price: { base: "estimated" } };

  it("reads the two templates back as they are", () => {
    for (const doc of [starter, blankPricingStrategy(counter())]) {
      const out = parsePricingStrategy(JSON.parse(JSON.stringify(doc)));
      assert.deepEqual(out, { ok: true, doc });
    }
  });

  it("gives every block of a template its own id", () => {
    const ids = pricingNodes(starterPricingStrategy()).map((n) => n.id);
    assert.equal(new Set(ids).size, 7);
    assert.equal(parsePricingStrategy(starterPricingStrategy()).ok, true);
  });

  it("refuses what is not a strategy of this version", () => {
    assert.ok(refused(null));
    assert.ok(refused("strategy"));
    assert.ok(refused([]));
    assert.ok(refused({ v: 2, root: leaf }));
    assert.ok(refused({ root: leaf }));
    assert.ok(refused({ v: 1, root: leaf, extra: true }));
    assert.ok(refused({ v: 1 }));
  });

  it("refuses a block it does not know, or one carrying more than its shape names", () => {
    assert.ok(refused(withRoot({ type: "loop", id: "a" })));
    assert.ok(refused(withRoot({ ...leaf, note: "x" })));
    assert.ok(refused(withRoot({ type: "keep", id: "a", price: { base: "estimated" } })));
    assert.ok(refused(withRoot({ type: "price", id: "a" })));
    assert.ok(refused(withRoot({ type: "price", id: "a", price: { base: "estimated", round: 2 } })));
  });

  it("refuses an id that is missing, malformed or used twice", () => {
    assert.ok(refused(withRoot({ type: "keep" })));
    assert.ok(refused(withRoot({ type: "keep", id: "" })));
    assert.ok(refused(withRoot({ type: "keep", id: "has space" })));
    assert.ok(refused(withRoot({ type: "keep", id: "x".repeat(33) })));
    assert.equal(
      refused(
        withRoot({ type: "if", id: "a", all: [{ kind: "offer", is: "set" }], yes: { type: "keep", id: "b" }, no: { type: "keep", id: "b" } })
      ),
      "Two blocks share an id."
    );
  });

  it("refuses a question block with no question, too many, or a branch missing", () => {
    const block = (all: unknown, rest: object = { yes: { type: "keep", id: "y" }, no: { type: "keep", id: "n" } }) =>
      withRoot({ type: "if", id: "q", all, ...rest });
    assert.ok(refused(block([])));
    assert.ok(refused(block("set")));
    assert.ok(refused(block(Array.from({ length: PRICING_LIMITS.testsPerQuestion + 1 }, () => ({ kind: "offer", is: "set" })))));
    assert.ok(refused(block([{ kind: "offer", is: "set" }], { yes: { type: "keep", id: "y" } })));
    assert.equal(parsePricingStrategy(block([{ kind: "offer", is: "set" }])).ok, true);
  });

  it("refuses a question outside the vocabulary", () => {
    const block = (test: unknown) =>
      withRoot({ type: "if", id: "q", all: [test], yes: { type: "keep", id: "y" }, no: { type: "keep", id: "n" } });
    assert.ok(refused(block({ kind: "weather", is: "sunny" })));
    assert.ok(refused(block({ kind: "colnect", is: "unclear" })));
    assert.ok(refused(block({ kind: "offer", is: "sold" })));
    assert.ok(refused(block({ kind: "known", figure: "estimated", known: "yes" })));
    assert.ok(refused(block({ kind: "known", figure: "weight", known: true })));
    assert.ok(refused(block({ kind: "compare", left: "weight", op: "above", right: { figure: "estimated" } })));
    assert.ok(refused(block({ kind: "compare", left: "estimated", op: "equals", right: { figure: "cost" } })));
    assert.ok(refused(block({ kind: "compare", left: "estimated", op: "above", right: { figure: "weight" } })));
    assert.ok(refused(block({ kind: "compare", left: "estimated", op: "above", right: { amount: "0" } })));
    assert.ok(refused(block({ kind: "compare", left: "estimated", op: "above", right: { amount: "1.234" } })));
    assert.ok(refused(block({ kind: "compare", left: "estimated", op: "above", right: { amount: 1 } })));
    assert.ok(refused(block({ kind: "compare", left: "estimated", op: "above", right: { figure: "cost", amount: "1" } })));
    assert.ok(refused(block({ kind: "compare", left: "estimated", op: "above" })));
    assert.equal(parsePricingStrategy(block({ kind: "compare", left: "estimated", op: "above", right: { amount: "1.5" } })).ok, true);
  });

  it("refuses a price it cannot build", () => {
    const price = (recipe: unknown) => withRoot({ type: "price", id: "a", price: recipe });
    assert.ok(refused(price({ base: "weight" })));
    assert.ok(refused(price({ base: "estimated", change: { kind: "minus-amount", value: "0" } })));
    assert.ok(refused(price({ base: "estimated", change: { kind: "minus-amount", value: "-1" } })));
    assert.ok(refused(price({ base: "estimated", change: { kind: "minus-amount", value: "0.001" } })));
    assert.ok(refused(price({ base: "estimated", change: { kind: "halve", value: "1" } })));
    assert.ok(refused(price({ base: "estimated", change: { kind: "minus-amount", value: "1", unit: "EUR" } })));
    assert.equal(
      refused(price({ base: "estimated", change: { kind: "minus-percent", value: "100" } })),
      "A price cannot be cut by 100% or more."
    );
    assert.ok(refused(price({ base: "estimated", change: { kind: "plus-percent", value: "1000.01" } })));
    assert.ok(refused(price({ base: "estimated", notAbove: "cost" })));
    assert.ok(refused(price({ base: "estimated", notAbove: ["weight"] })));
    assert.ok(refused(price({ base: "estimated", notBelow: ["cost", "cost"] })));
    assert.ok(refused(price({ base: "estimated", notAbove: ["cost", "market", "catalogue", "current", "minimum"] })));
    assert.equal(parsePricingStrategy(price({ base: "estimated", change: { kind: "plus-amount", value: "5000" } })).ok, true);
  });

  it("drops an empty list of limits rather than keeping it", () => {
    const out = parsePricingStrategy(withRoot({ type: "price", id: "a", price: { base: "estimated", notAbove: [], notBelow: ["cost"] } }));
    assert.deepEqual(out.ok && out.doc.root, { type: "price", id: "a", price: { base: "estimated", notBelow: ["cost"] } });
  });

  it("refuses more questions than a strategy may hold — without walking a tree built to be deep", () => {
    let root: unknown = { type: "keep", id: "end" };
    for (let i = 0; i < 20_000; i++) {
      root = { type: "if", id: `q${i}`, all: [{ kind: "offer", is: "set" }], yes: { type: "keep", id: `k${i}` }, no: root };
    }
    assert.equal(refused(withRoot(root)), `A strategy holds at most ${PRICING_LIMITS.questions} questions.`);
  });

  it("reads a tree with questions on both branches", () => {
    const q = (id: string, yes: PricingNode, no: PricingNode): PricingNode => ({
      type: "if",
      id,
      all: [{ kind: "offer", is: "set" }],
      yes,
      no,
    });
    const doc: PricingStrategyDoc = {
      v: 2,
      final: [],
      root: q(
        "a",
        q("b", { type: "keep", id: "c" }, { type: "price", id: "d", price: { base: "cost" } }),
        q("e", { type: "keep", id: "f" }, { type: "keep", id: "g" })
      ),
    };
    assert.deepEqual(parsePricingStrategy(JSON.parse(JSON.stringify(doc))), { ok: true, doc });
    assert.deepEqual(pricingNodes(doc).map((n) => n.id), ["a", "b", "c", "d", "e", "f", "g"]);
  });
});

describe("final steps (#3033)", () => {
  const withFinal = (final: PricingStrategyDoc["final"], price: PriceRecipe = { base: "estimated" }): PricingStrategyDoc => ({
    v: 2,
    root: { type: "price", id: "p", price },
    final,
  });

  it("reads a strategy written before final steps with the Minimum floor as its one final step", () => {
    const out = parsePricingStrategy({ v: 1, root: { type: "price", id: "p", price: { base: "estimated" } } });
    assert.deepEqual(out.ok && out.doc, withFinal([{ id: LEGACY_FLOOR_STEP_ID, kind: "not-below", figure: "minimum" }]));
  });

  it("gives the read floor an id no block of the strategy holds", () => {
    const out = parsePricingStrategy({ v: 1, root: { type: "price", id: LEGACY_FLOOR_STEP_ID, price: { base: "estimated" } } });
    assert.deepEqual(out.ok && out.doc.final.map((step) => step.id), [`${LEGACY_FLOOR_STEP_ID}-2`]);
  });

  it("prices a strategy written before final steps exactly as it always did", () => {
    const legacy = parsePricingStrategy(JSON.parse(JSON.stringify({ v: 1, root: starter.root })));
    assert.ok(legacy.ok);
    const cases = [
      facts("every-stamp", { minimum: "0.10", estimated: "0.80", colnectLowest: "0.05", colnectMedian: "0.06" }),
      facts("no-offers", { minimum: "0.10", estimated: "0.04" }),
      { ...facts("no-offers", { estimated: "0.03" }), figures: { ...facts("no-offers", { estimated: "0.03" }).figures, minimum: null } },
      facts("every-stamp", { estimated: "0.80", colnectLowest: "0.54", colnectMedian: "0.70" }),
    ];
    for (const f of cases) {
      const before = evaluatePricingStrategy(starter, f);
      const after = evaluatePricingStrategy(legacy.ok ? legacy.doc : starter, f);
      assert.deepEqual(
        after.kind === "price" && [after.price, after.raised],
        before.kind === "price" && [before.price, before.raised]
      );
    }
  });

  it("starts every new strategy with the floor", () => {
    for (const doc of [starter, blankPricingStrategy(counter())]) {
      assert.deepEqual(doc.final.map((step) => [step.kind, step.figure]), [["not-below", "minimum"]]);
    }
  });

  it("lets a price end under the minimum once the floor is removed, and says so", () => {
    const out = evaluatePricingStrategy(withFinal([]), facts("no-offers", { minimum: "0.10", estimated: "0.04" }));
    assert.deepEqual(out.kind === "price" && [out.price, out.raised, out.belowMinimum], ["0.04", false, true]);
  });

  it("runs the steps in order: the later one has the last word", () => {
    const f = facts("no-offers", { minimum: "0.50", estimated: "0.80", catalogue: "0.30" });
    const floorLast = evaluatePricingStrategy(
      withFinal([
        { id: "a", kind: "not-above", figure: "catalogue" },
        { id: "b", kind: "not-below", figure: "minimum" },
      ]),
      f
    );
    assert.deepEqual(floorLast.kind === "price" && [floorLast.price, floorLast.raised, floorLast.belowMinimum], ["0.50", true, false]);
    assert.deepEqual(
      floorLast.kind === "price" && floorLast.finalSteps.map((s) => [s.stepId, s.value, s.changed]),
      [
        ["a", "0.30", true],
        ["b", "0.50", true],
      ]
    );
    const capLast = evaluatePricingStrategy(
      withFinal([
        { id: "b", kind: "not-below", figure: "minimum" },
        { id: "a", kind: "not-above", figure: "catalogue" },
      ]),
      f
    );
    assert.deepEqual(capLast.kind === "price" && [capLast.price, capLast.raised, capLast.belowMinimum], ["0.30", false, true]);
  });

  it("holds the floor where the platform sets no minimum, and skips at any other figure the offer lacks", () => {
    const none = evaluatePricingStrategy(withFinal([{ id: "a", kind: "not-below", figure: "minimum" }]), {
      ...facts("no-offers", { estimated: "0.03" }),
      figures: { ...facts("no-offers", { estimated: "0.03" }).figures, minimum: null },
    });
    assert.deepEqual(none.kind === "price" && [none.price, none.finalSteps[0].limit], ["0.03", null]);
    const cost = evaluatePricingStrategy(withFinal([{ id: "c", kind: "not-below", figure: "cost" }]), facts("no-offers", { estimated: "0.80" }));
    assert.deepEqual(cost.kind === "skip" && [cost.nodeId, cost.leafId, cost.reason], [
      "c",
      "p",
      { code: "no-figure", figure: "cost", colnect: "no-offers" },
    ]);
  });

  it("runs no final step on an offer left as it is", () => {
    const doc: PricingStrategyDoc = { v: 2, root: { type: "keep", id: "k" }, final: [{ id: "c", kind: "not-below", figure: "cost" }] };
    assert.equal(evaluatePricingStrategy(doc, facts("no-offers")).kind, "keep");
  });

  it("refuses a malformed final step, too many of them, or one sharing a block's id", () => {
    const root = { type: "price", id: "p", price: { base: "estimated" } };
    const refused = (final: unknown) => !parsePricingStrategy({ v: 2, root, final }).ok;
    assert.ok(refused(undefined));
    assert.ok(refused([{ id: "a", kind: "round", figure: "minimum" }]));
    assert.ok(refused([{ id: "a", kind: "not-below", figure: "guess" }]));
    assert.ok(refused([{ id: "a", kind: "not-below", figure: "minimum", extra: 1 }]));
    assert.ok(refused([{ id: "p", kind: "not-below", figure: "minimum" }]));
    assert.ok(refused(Array.from({ length: PRICING_LIMITS.finalSteps + 1 }, (_, i) => ({ id: `s${i}`, kind: "not-below", figure: "minimum" }))));
    assert.ok(!refused([]));
  });

  it("says a final step and what it did", () => {
    assert.equal(describeFinalStep({ kind: "not-above", figure: "estimated" }), "Never above Estimated");
    const lowered = { stepId: "a", kind: "not-above" as const, figure: "estimated" as const, limit: "0.60", value: "0.60", changed: true };
    assert.equal(describeFinalResult(lowered, "0.80"), "0.80 lowered to Estimated 0.60");
  });
});

describe("saying it", () => {
  it("words a question, and its opposite for the no branch", () => {
    const below: PricingTest = { kind: "compare", left: "colnectLowest", op: "below", right: { figure: "estimated" } };
    assert.equal(describePricingTest(below), "Colnect lowest is below Estimated");
    assert.equal(describePricingTest(below, true), "Colnect lowest is at least Estimated");
    assert.equal(
      describePricingTest({ kind: "compare", left: "estimated", op: "above", right: { amount: "5" } }),
      "Estimated is above 5.00"
    );
    assert.equal(describePricingTest({ kind: "colnect", is: "no-offers" }), "Colnect has no offers");
    assert.equal(describePricingTest({ kind: "colnect", is: "no-offers" }, true), "Colnect has offers");
    assert.equal(describePricingTest({ kind: "known", figure: "cost", known: false }), "Cost is missing");
    assert.equal(describePricingTest({ kind: "known", figure: "cost", known: false }, true), "Cost is known");
    assert.equal(describePricingTest({ kind: "offer", is: "set" }, true), "The offer is a single stamp");
  });

  it("joins a block's questions, and brackets them where the block said no", () => {
    const tests: PricingTest[] = [
      { kind: "offer", is: "set" },
      { kind: "colnect", is: "every-stamp" },
    ];
    assert.equal(describePricingQuestions(tests), "The offer is a set and Colnect has offers for every stamp");
    assert.equal(describePricingQuestions(tests, true), "not (The offer is a set and Colnect has offers for every stamp)");
    assert.equal(describePricingQuestions([tests[0]], true), "The offer is a single stamp");
  });

  it("words a price and the way to it", () => {
    assert.equal(
      describePriceRecipe({
        base: "colnectLowest",
        change: { kind: "minus-percent", value: "5.00" },
        notAbove: ["estimated"],
        notBelow: ["cost", "minimum"],
      }),
      "Colnect lowest − 5%, not above Estimated, not below Cost or Minimum"
    );
    assert.equal(describePriceRecipe({ base: "catalogue", change: { kind: "percent-of", value: "2.5" } }), "Catalogue × 2.5%");
    assert.equal(
      describePriceSteps([
        { kind: "base", figure: "colnectLowest", value: "0.45" },
        { kind: "change", change: { kind: "minus-percent", value: "5" }, value: "0.43" },
        { kind: "not-above", figure: "estimated", value: "0.40" },
      ]),
      "Colnect lowest 0.45 − 5% = 0.43, not above Estimated 0.40"
    );
  });

  it("words why an offer was skipped", () => {
    assert.equal(describePricingSkip({ code: "colnect", state: "not-read" }), "Colnect market not read yet");
    assert.equal(describePricingSkip({ code: "colnect", state: "not-linked" }), "A stamp is not linked to Colnect");
    assert.equal(
      describePricingSkip({ code: "no-figure", figure: "estimated", colnect: "no-offers" }),
      "No Estimated value"
    );
    assert.equal(
      describePricingSkip({ code: "no-figure", figure: "colnectLowest", colnect: "no-offers" }),
      "Colnect has no offers, so there is no Colnect lowest"
    );
    assert.equal(
      describePricingSkip({
        code: "no-figure",
        figure: "estimated",
        colnect: "no-offers",
        partial: { estimatedCopies: 2, copies: 3 },
      }),
      "No Estimated value — only 2 of 3 stamps have a catalogue value"
    );
    assert.equal(describePricingSkip({ code: "no-figure", figure: "market", colnect: "every-stamp" }), "No Market figure");
    assert.equal(describePricingSkip({ code: "zero", figure: "cost" }), "Cost is zero, which is no price");
  });
});

describe("an outlying Colnect lowest and the 2nd lowest (#3039)", () => {
  // The owner's example of 2026-12-12: offers at 0.06, 0.25, 0.30 and 0.50 EUR.
  const example = (): PricingFacts => ({
    ...facts("every-stamp", { colnectLowest: "0.06", colnectSecondLowest: "0.25", colnectMedian: "0.28", estimated: "0.40" }),
    colnectStamps: [{ lowest: "0.06", othersMedian: "0.30" }],
  });
  const outlier = (percent = "50"): PricingTest => ({ kind: "outlier", percent });

  /** If the lowest is an outlier → 2nd lowest − 0.01, otherwise lowest − 0.01: the rule the owner asked for. */
  const strategy = (percent = "50"): PricingStrategyDoc => ({
    v: 2,
    final: [],
    root: {
      type: "if",
      id: "q",
      all: [outlier(percent)],
      yes: { type: "price", id: "second", price: { base: "colnectSecondLowest", change: { kind: "minus-amount", value: "0.01" } } },
      no: { type: "price", id: "lowest", price: { base: "colnectLowest", change: { kind: "minus-amount", value: "0.01" } } },
    },
  });

  it("calls the owner's 0.06 an outlier at the default 50%, and prices from the 2nd lowest", () => {
    const out = evaluatePricingStrategy(strategy(), example());
    assert.equal(out.kind, "price");
    if (out.kind !== "price") return;
    assert.equal(out.price, "0.24");
    assert.equal(out.leafId, "second");
    assert.deepEqual(out.path[0].tests[0], { answer: "yes", detail: "0.06 vs 50% of 0.30 = 0.15", reason: null });
  });

  it("measures the lowest against the threshold the question sets, strictly below it", () => {
    // 0.06 is 20% of 0.30: an outlier below 25%, not below 20% or 15%.
    const at25 = evaluatePricingStrategy(strategy("25"), example());
    assert.ok(at25.kind === "price" && at25.leafId === "second");
    for (const percent of ["20", "15"]) {
      const out = evaluatePricingStrategy(strategy(percent), example());
      assert.ok(out.kind === "price" && out.leafId === "lowest", percent);
    }
  });

  it("is never an outlier with fewer than two other offers", () => {
    const few: PricingFacts = { ...example(), colnectStamps: [{ lowest: "0.01", othersMedian: null }] };
    const out = evaluatePricingStrategy(strategy(), few);
    assert.ok(out.kind === "price" && out.leafId === "lowest");
    assert.equal(isOutlyingLowest({ lowest: "0.01", othersMedian: null }), false);
  });

  it("says no when Colnect has no offers, and cannot tell while the market is not known", () => {
    const none: PricingFacts = { ...facts("no-offers"), colnectStamps: [] };
    const asked = evaluatePricingStrategy({ v: 2, final: [], root: { type: "if", id: "q", all: [outlier()], yes: { type: "keep", id: "y" }, no: { type: "keep", id: "n" } } }, none);
    assert.ok(asked.kind === "keep" && asked.leafId === "n");
    const unread = evaluatePricingStrategy(strategy(), facts("not-read"));
    assert.deepEqual(unread.kind === "skip" && unread.reason, { code: "colnect", state: "not-read" });
  });

  it("asks a set stamp by stamp, and says yes when any stamp's lowest is an outlier", () => {
    const set: PricingFacts = {
      ...facts("every-stamp", { colnectLowest: "1.06", colnectSecondLowest: "1.45", colnectMedian: "1.50" }, true),
      colnectStamps: [
        { lowest: "1.00", othersMedian: "1.20" },
        { lowest: "0.06", othersMedian: "0.30" },
      ],
    };
    assert.deepEqual(outlyingStamps(set), [{ lowest: "0.06", othersMedian: "0.30" }]);
    const out = evaluatePricingStrategy(strategy(), set);
    assert.ok(out.kind === "price");
    if (out.kind !== "price") return;
    assert.deepEqual([out.leafId, out.price, out.path[0].tests[0].detail], ["second", "1.44", "1 of 2 stamps"]);
  });

  it("skips an offer priced from a 2nd lowest it does not have, saying why", () => {
    const single: PricingFacts = { ...example(), figures: { ...example().figures, colnectSecondLowest: null } };
    const out = evaluatePricingStrategy(strategy("90"), single);
    assert.equal(out.kind, "skip");
    if (out.kind !== "skip") return;
    assert.equal(describePricingSkip(out.reason), "A stamp has only one Colnect offer, so there is no Colnect 2nd lowest");
    const unread = evaluatePricingStrategy(
      { v: 2, final: [], root: { type: "price", id: "p", price: { base: "colnectSecondLowest" } } },
      facts("not-read")
    );
    assert.deepEqual(unread.kind === "skip" && unread.reason, { code: "colnect", state: "not-read" });
    assert.equal(
      describePricingSkip({ code: "no-figure", figure: "colnectSecondLowest", colnect: "no-offers" }),
      "Colnect has no offers, so there is no Colnect 2nd lowest"
    );
  });

  it("reads and words the question, and refuses a threshold it cannot keep", () => {
    const doc = strategy("33.5");
    const parsed = parsePricingStrategy(JSON.parse(JSON.stringify(doc)));
    assert.deepEqual(parsed, { ok: true, doc });
    for (const percent of ["0", "100.01", "-5", "abc", 50]) {
      const bad = { ...doc, root: { ...doc.root, all: [{ kind: "outlier", percent }] } };
      assert.equal(parsePricingStrategy(bad).ok, false, String(percent));
    }
    assert.equal(parsePricingStrategy({ ...doc, root: { ...doc.root, all: [{ kind: "outlier", percent: "50", extra: 1 }] } }).ok, false);
    assert.equal(describePricingTest(outlier()), "Colnect lowest is an outlier (below 50% of the other offers' median)");
    assert.equal(describePricingTest(outlier("33.5"), true), "Colnect lowest is not an outlier (below 33.5% of the other offers' median)");
    assert.equal(describePriceRecipe({ base: "colnectSecondLowest" }), "Colnect 2nd lowest");
  });
});

describe("a Colnect lowest that may be a whole set (#3085)", () => {
  const setLike: PricingTest = { kind: "set-like" };
  const strategy: PricingStrategyDoc = {
    v: 2,
    final: [],
    root: {
      type: "if",
      id: "q",
      all: [setLike],
      yes: { type: "price", id: "second", price: { base: "colnectSecondLowest" } },
      no: { type: "price", id: "lowest", price: { base: "colnectLowest" } },
    },
  };
  const withStamps = (stamps: PricingFacts["colnectStamps"]): PricingFacts => ({
    ...facts("every-stamp", { colnectLowest: "1.10", colnectSecondLowest: "2.00", colnectMedian: "2.50" }),
    colnectStamps: stamps,
  });

  it("says yes when a stamp's lowest listing looks like a set, and prices from the 2nd lowest", () => {
    const out = evaluatePricingStrategy(strategy, withStamps([{ lowest: "1.10", othersMedian: "2.50", setLike: true }]));
    assert.ok(out.kind === "price" && out.leafId === "second" && out.price === "2.00");
  });

  it("says no once the collector kept it, or when nothing looks like a set", () => {
    for (const stamp of [{ lowest: "1.10", othersMedian: "2.50" }, { lowest: "1.10", othersMedian: "2.50", kept: true }]) {
      const out = evaluatePricingStrategy(strategy, withStamps([stamp]));
      assert.ok(out.kind === "price" && out.leafId === "lowest");
    }
  });

  it("asks a set stamp by stamp, and cannot tell while the market is not known", () => {
    const set = { ...withStamps([{ lowest: "1.00", othersMedian: null }, { lowest: "0.10", othersMedian: null, setLike: true }]), isSet: true };
    const out = evaluatePricingStrategy(strategy, set);
    assert.ok(out.kind === "price" && out.path[0].tests[0].detail === "1 of 2 stamps");
    const unread = evaluatePricingStrategy(strategy, facts("not-read"));
    assert.deepEqual(unread.kind === "skip" && unread.reason, { code: "colnect", state: "not-read" });
  });

  it("settles the outlier warning too when the collector kept the lowest", () => {
    assert.equal(isOutlyingLowest({ lowest: "0.06", othersMedian: "0.30" }), true);
    assert.equal(isOutlyingLowest({ lowest: "0.06", othersMedian: "0.30", kept: true }), false);
  });

  it("reads and words the question", () => {
    const parsed = parsePricingStrategy(JSON.parse(JSON.stringify(strategy)));
    assert.ok(parsed.ok);
    assert.equal(describePricingTest(setLike), "Colnect lowest may be a set");
    assert.equal(describePricingTest(setLike, true), "Colnect lowest does not look like a set");
    const extra = parsePricingStrategy({ ...strategy, root: { ...strategy.root, all: [{ kind: "set-like", x: 1 }] } });
    assert.equal(extra.ok, false);
  });
});
