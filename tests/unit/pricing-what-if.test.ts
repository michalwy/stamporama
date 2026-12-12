import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PricingFacts } from "../../src/lib/pricing-strategy";
import {
  applyPricingWhatIf,
  canTypeColnectFigures,
  COLNECT_STATES,
  hasWhatIf,
  MADE_UP_OFFER_FACTS,
  NO_WHAT_IF,
  typedFigure,
} from "../../src/lib/pricing-what-if";

// *What if* on the live test (#2952): the tested offer's figures with some typed over.

const offer: PricingFacts = {
  figures: {
    minimum: "0.05",
    catalogue: "1.30",
    estimated: "0.80",
    market: null,
    colnectLowest: "0.54",
    colnectSecondLowest: null,
    colnectMedian: "0.59",
    cost: "0.10",
    current: null,
  },
  colnect: "some-stamps",
  isSet: true,
};

describe("applyPricingWhatIf", () => {
  it("is the offer itself while nothing was typed", () => {
    assert.deepEqual(applyPricingWhatIf(offer, NO_WHAT_IF), offer);
    assert.equal(hasWhatIf(NO_WHAT_IF), false);
  });

  it("puts a typed figure over the offer's, and a cleared one as missing", () => {
    const whatIf = { figures: { estimated: "0.40", cost: null, market: "0.90" } };
    const facts = applyPricingWhatIf(offer, whatIf);
    assert.deepEqual(
      [facts.figures.estimated, facts.figures.cost, facts.figures.market, facts.figures.catalogue],
      ["0.40", null, "0.90", "1.30"]
    );
    assert.equal(hasWhatIf(whatIf), true);
    // The offer's own facts are not touched.
    assert.equal(offer.figures.estimated, "0.80");
  });

  it("takes a chosen Colnect state and whether the offer is a set", () => {
    const facts = applyPricingWhatIf(offer, { figures: {}, colnect: "every-stamp", isSet: false });
    assert.deepEqual([facts.colnect, facts.isSet, facts.figures.colnectLowest], ["every-stamp", false, "0.54"]);
    assert.equal(hasWhatIf({ figures: {}, isSet: false }), true);
  });

  it("holds no Colnect figures in a state with no offers to speak of, whatever was typed", () => {
    for (const colnect of ["no-offers", "not-read", "not-linked", "variant-unknown", "unclear", "not-colnect"] as const) {
      const facts = applyPricingWhatIf(offer, { figures: { colnectLowest: "0.30" }, colnect });
      assert.deepEqual([facts.colnect, facts.figures.colnectLowest, facts.figures.colnectMedian], [colnect, null, null]);
    }
  });

  it("reads a Colnect figure typed over an unknown market as offers for every stamp", () => {
    const unread: PricingFacts = { ...MADE_UP_OFFER_FACTS };
    const facts = applyPricingWhatIf(unread, { figures: { colnectLowest: "0.30" } });
    assert.deepEqual([facts.colnect, facts.figures.colnectLowest], ["every-stamp", "0.30"]);
    // A known market keeps its state: the figure is only another figure.
    assert.equal(applyPricingWhatIf(offer, { figures: { colnectLowest: "0.30" } }).colnect, "some-stamps");
    // A cleared figure is not a typed one.
    assert.equal(applyPricingWhatIf(unread, { figures: { colnectLowest: null } }).colnect, "not-read");
  });
});

describe("what if, for the outlying-lowest question (#3039)", () => {
  const single: PricingFacts = {
    ...offer,
    colnect: "every-stamp",
    isSet: false,
    colnectStamps: [{ lowest: "0.54", othersMedian: "0.70" }],
  };

  it("measures a lowest typed over one stamp's against that stamp's other offers", () => {
    const facts = applyPricingWhatIf(single, { figures: { colnectLowest: "0.06" } });
    assert.deepEqual(facts.colnectStamps, [{ lowest: "0.06", othersMedian: "0.70" }]);
    assert.deepEqual(single.colnectStamps, [{ lowest: "0.54", othersMedian: "0.70" }]);
  });

  it("drops the stamps and the 2nd lowest in a state with no offers to speak of", () => {
    const facts = applyPricingWhatIf({ ...single, figures: { ...single.figures, colnectSecondLowest: "0.60" } }, { figures: {}, colnect: "not-read" });
    assert.deepEqual([facts.colnectStamps, facts.figures.colnectSecondLowest], [[], null]);
  });

  it("reads a typed 2nd lowest as a Colnect figure", () => {
    const facts = applyPricingWhatIf({ ...MADE_UP_OFFER_FACTS }, { figures: { colnectSecondLowest: "0.30" } });
    assert.deepEqual([facts.colnect, facts.figures.colnectSecondLowest], ["every-stamp", "0.30"]);
  });
});

describe("canTypeColnectFigures", () => {
  it("is so until a state with no offers to speak of is chosen", () => {
    assert.equal(canTypeColnectFigures(NO_WHAT_IF), true);
    assert.equal(canTypeColnectFigures({ figures: {}, colnect: "some-stamps" }), true);
    assert.equal(canTypeColnectFigures({ figures: {}, colnect: "every-stamp" }), true);
    assert.equal(canTypeColnectFigures({ figures: {}, colnect: "no-offers" }), false);
    assert.equal(canTypeColnectFigures({ figures: {}, colnect: "not-read" }), false);
  });
});

describe("typedFigure", () => {
  it("reads an amount to two decimals, an empty field as missing, and anything else as nothing", () => {
    assert.equal(typedFigure("0,5"), "0.50");
    assert.equal(typedFigure(" 12 "), "12.00");
    assert.equal(typedFigure("0"), "0.00");
    assert.equal(typedFigure("  "), null);
    assert.equal(typedFigure("1."), undefined);
    assert.equal(typedFigure("abc"), undefined);
    assert.equal(typedFigure("1.234"), undefined);
  });
});

describe("the made-up offer", () => {
  it("knows nothing, so every figure is the collector's to type", () => {
    assert.equal(Object.values(MADE_UP_OFFER_FACTS.figures).every((v) => v === null), true);
    assert.equal(COLNECT_STATES.includes(MADE_UP_OFFER_FACTS.colnect), true);
    assert.equal(COLNECT_STATES.length, 8);
  });
});
