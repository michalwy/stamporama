import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  colnectMarketView,
  type ColnectMarketGap,
  type MarketItemTarget,
  type OfferColnectMarket,
  type StoredColnectMarketRead,
  type StoredMarketOffer,
} from "../../src/lib/colnect-market-rules";
import {
  colnectPricingFacts,
  factsOfOffers,
  offerPricingFactsOf,
  pricingFactsOf,
  seededChunk,
  statedPrice,
  type PricingFactsSource,
} from "../../src/lib/pricing-facts";
import type { PrepareOffer } from "../../src/lib/offers/prepare";

// What a pricing strategy is evaluated on (#2951): the figures and the Colnect state a Listing row
// already shows. The Colnect half goes through the real card view, so the test holds the rule the
// row draws by — the collector's own listings are no part of *lowest*.

const USED = "4";
const MNH = "1";

function listing(amount: string, over: Partial<StoredMarketOffer> = {}): StoredMarketOffer {
  return { grade: USED, gradeLabel: "U - Used", amount, converted: false, original: null, note: null, own: false, ...over };
}

function target(colnectId: string, grades: string[] = [USED]): MarketItemTarget {
  return { colnectId, label: `Mi ${colnectId}`, grades };
}

/** An offer's Colnect market: `read` maps a Colnect item to its listings; an item left out of it was
 *  not in the last read, and `null` is no read at all. */
function market(
  targets: MarketItemTarget[],
  read: Record<string, StoredMarketOffer[]> | null,
  gap: ColnectMarketGap | null = null
): OfferColnectMarket {
  const stored: StoredColnectMarketRead | null =
    read === null
      ? null
      : {
          v: 1,
          currency: "EUR",
          items: Object.entries(read).map(([colnectId, offers]) => ({
            colnectId,
            offers,
            lots: offers.length,
            unreadable: 0,
            truncated: false,
          })),
        };
  return {
    targets,
    gap,
    view: colnectMarketView(stored, targets, new Map([[USED, ["Used"]]])),
    readAt: stored ? new Date("2026-12-10T08:00:00Z") : null,
    step: "0.01",
    currency: "EUR",
  };
}

describe("colnectPricingFacts", () => {
  it("is not-colnect for an offer on another platform", () => {
    assert.deepEqual(colnectPricingFacts(null, []), {
      state: "not-colnect",
      lowest: null,
      secondLowest: null,
      median: null,
      stamps: [],
      coverage: null,
    });
  });

  it("is not-linked while a stamp has no Colnect item, whatever was read for the others", () => {
    const none = colnectPricingFacts(market([], null, "not-linked"), [{ code: "missing-catalog-id" }]);
    assert.equal(none.state, "not-linked");
    const partly = colnectPricingFacts(market([target("1")], { "1": [listing("0.50")] }), [{ code: "missing-catalog-id" }]);
    assert.deepEqual([partly.state, partly.lowest], ["not-linked", null]);
  });

  it("is variant-unknown while the variant a stamp lists under is not known", () => {
    assert.equal(colnectPricingFacts(market([], null, "variant-unknown"), [{ code: "no-variant-price" }]).state, "variant-unknown");
    const partly = colnectPricingFacts(market([target("1")], { "1": [listing("0.50")] }), [{ code: "no-variant-price" }]);
    assert.equal(partly.state, "variant-unknown");
  });

  it("is not-read before the first read, and when the last read does not hold every stamp", () => {
    assert.equal(colnectPricingFacts(market([target("1")], null), []).state, "not-read");
    const stale = colnectPricingFacts(market([target("1"), target("2")], { "1": [listing("0.50")] }), []);
    assert.deepEqual([stale.state, stale.lowest, stale.coverage], ["not-read", null, null]);
  });

  it("is unclear when the offer's condition maps to no Colnect grade, or to several", () => {
    const read = { "1": [listing("0.50")] };
    assert.equal(colnectPricingFacts(market([target("1", [])], read), []).state, "unclear");
    assert.equal(colnectPricingFacts(market([target("1", [USED, MNH])], read), []).state, "unclear");
  });

  it("is no-offers when a read stamp has none in the offer's condition", () => {
    const empty = colnectPricingFacts(market([target("1")], { "1": [] }), []);
    assert.deepEqual(empty, {
      state: "no-offers",
      lowest: null,
      secondLowest: null,
      median: null,
      stamps: [],
      coverage: { priced: 0, of: 1 },
    });
    // Offers in another condition are not offers for this one.
    const other = colnectPricingFacts(market([target("1")], { "1": [listing("9.00", { grade: MNH })] }), []);
    assert.equal(other.state, "no-offers");
  });

  it("gives one stamp's lowest and median in the offer's condition", () => {
    const out = colnectPricingFacts(
      market([target("1")], { "1": [listing("0.80"), listing("0.54"), listing("1.10"), listing("9.00", { grade: MNH })] }),
      []
    );
    assert.deepEqual(out, {
      state: "every-stamp",
      lowest: "0.54",
      secondLowest: "0.80",
      median: "0.80",
      stamps: [{ lowest: "0.54", othersMedian: "0.95" }],
      coverage: { priced: 1, of: 1 },
    });
  });

  it("gives the owner's example of an outlying lowest its 2nd lowest and the others' median (#3039)", () => {
    const out = colnectPricingFacts(
      market([target("1")], { "1": [listing("0.50"), listing("0.06"), listing("0.30"), listing("0.25"), listing("0.01", { own: true })] }),
      []
    );
    assert.deepEqual([out.lowest, out.secondLowest, out.stamps], ["0.06", "0.25", [{ lowest: "0.06", othersMedian: "0.30" }]]);
    // One offer has no second; two have a second but no median of others to measure against.
    const one = colnectPricingFacts(market([target("1")], { "1": [listing("0.06")] }), []);
    assert.deepEqual([one.secondLowest, one.stamps], [null, [{ lowest: "0.06", othersMedian: null }]]);
    const two = colnectPricingFacts(market([target("1")], { "1": [listing("0.06"), listing("0.50")] }), []);
    assert.deepEqual([two.secondLowest, two.stamps], ["0.50", [{ lowest: "0.06", othersMedian: null }]]);
  });

  it("leaves the collector's own listings out of the lowest", () => {
    const out = colnectPricingFacts(market([target("1")], { "1": [listing("0.20", { own: true }), listing("0.54")] }), []);
    assert.deepEqual([out.state, out.lowest], ["every-stamp", "0.54"]);
    const onlyMine = colnectPricingFacts(market([target("1")], { "1": [listing("0.20", { own: true })] }), []);
    assert.equal(onlyMine.state, "no-offers");
  });

  it("adds a set's stamps up, the row's figure", () => {
    const out = colnectPricingFacts(
      market([target("1"), target("2")], { "1": [listing("0.54"), listing("0.60")], "2": [listing("1.20")] }),
      []
    );
    // Stamp 2 has a single offer, so the set has no 2nd lowest (#3039).
    assert.deepEqual(out, {
      state: "every-stamp",
      lowest: "1.74",
      secondLowest: null,
      median: "1.77",
      stamps: [
        { lowest: "0.54", othersMedian: null },
        { lowest: "1.20", othersMedian: null },
      ],
      coverage: { priced: 2, of: 2 },
    });
  });

  it("is some-stamps when only part of a set has offers, with the part's sum", () => {
    const out = colnectPricingFacts(
      market([target("1"), target("2"), target("3")], { "1": [listing("0.54")], "2": [], "3": [listing("0.06")] }),
      []
    );
    assert.deepEqual(out, {
      state: "some-stamps",
      lowest: "0.60",
      secondLowest: null,
      median: "0.60",
      stamps: [
        { lowest: "0.54", othersMedian: null },
        { lowest: "0.06", othersMedian: null },
      ],
      coverage: { priced: 2, of: 3 },
    });
  });

  it("is no-offers when no stamp of a set has any", () => {
    const out = colnectPricingFacts(market([target("1"), target("2")], { "1": [], "2": [] }), []);
    assert.deepEqual(out, {
      state: "no-offers",
      lowest: null,
      secondLowest: null,
      median: null,
      stamps: [],
      coverage: { priced: 0, of: 2 },
    });
  });
});

function row(over: Partial<PricingFactsSource> = {}): PricingFactsSource {
  return {
    listingType: "fixed",
    price: "0.00",
    startingPrice: null,
    platformMinimumPrice: "0.10",
    catalogPrice: null,
    suggestedPrice: null,
    marketPrice: null,
    costPrice: null,
    colnectMarket: null,
    readyBlockers: [],
    platformItemCount: 1,
    itemCount: 1,
    ...over,
  };
}

describe("statedPrice", () => {
  it("is a quick buy's asking price, nothing while it has none", () => {
    assert.equal(statedPrice({ listingType: "fixed", price: "1.5", startingPrice: null }), "1.50");
    assert.equal(statedPrice({ listingType: "fixed", price: "0.00", startingPrice: "3.00" }), null);
  });

  it("is an auction's starting price, whatever its current price says", () => {
    assert.equal(statedPrice({ listingType: "auction", price: "7.00", startingPrice: "2.00" }), "2.00");
    assert.equal(statedPrice({ listingType: "auction", price: "7.00", startingPrice: null }), null);
    assert.equal(statedPrice({ listingType: "auction", price: "7.00", startingPrice: "0.00" }), null);
  });
});

describe("pricingFactsOf", () => {
  it("reads every figure off the row, to two decimals", () => {
    const facts = pricingFactsOf(
      row({
        price: "1.2",
        platformMinimumPrice: "0.1",
        catalogPrice: "4.00",
        suggestedPrice: "0.8",
        marketPrice: { amount: "0.95" },
        costPrice: "0.00",
        colnectMarket: market([target("1")], { "1": [listing("0.54"), listing("0.70")] }),
      })
    );
    assert.deepEqual(facts, {
      figures: {
        minimum: "0.10",
        catalogue: "4.00",
        estimated: "0.80",
        market: "0.95",
        colnectLowest: "0.54",
        colnectSecondLowest: "0.70",
        colnectMedian: "0.62",
        cost: "0.00",
        current: "1.20",
      },
      colnect: "every-stamp",
      isSet: false,
      colnectStamps: [{ lowest: "0.54", othersMedian: null }],
      colnectCoverage: { priced: 1, of: 1 },
    });
  });

  it("carries a partial Estimated only while Estimated is missing (#3047)", () => {
    const partial = { amount: "0.07", estimatedCopies: 2, copies: 3 };
    assert.deepEqual(pricingFactsOf(row({ estimatePartial: partial })).estimatedPartial, { estimatedCopies: 2, copies: 3 });
    assert.equal("estimatedPartial" in pricingFactsOf(row({ suggestedPrice: "0.80", estimatePartial: partial })), false);
  });

  it("carries the copies with no catalogue price, and nothing while there are none (#3052)", () => {
    assert.equal(pricingFactsOf(row({ noCataloguePriceCount: 2 })).noCataloguePrice, 2);
    assert.equal("noCataloguePrice" in pricingFactsOf(row({ noCataloguePriceCount: 0 })), false);
    assert.equal("noCataloguePrice" in pricingFactsOf(row()), false);
  });

  it("flags an Estimated resting on the fallback percentage (#3049)", () => {
    const source = { level: "fallback" as const, bucketLabel: "No recorded results", bucketCount: 1, ratio: 1, n: 0 };
    assert.equal(pricingFactsOf(row({ suggestedPrice: "1.00", suggestedEstimate: { source } })).estimatedFallback, true);
    const learned = { ...source, level: "area" as const, n: 5 };
    assert.equal("estimatedFallback" in pricingFactsOf(row({ suggestedPrice: "1.00", suggestedEstimate: { source: learned } })), false);
  });

  it("holds nothing for a figure the row does not have", () => {
    const facts = pricingFactsOf(row({ platformMinimumPrice: null }));
    assert.deepEqual(facts.figures, {
      minimum: null,
      catalogue: null,
      estimated: null,
      market: null,
      colnectLowest: null,
      colnectSecondLowest: null,
      colnectMedian: null,
      cost: null,
      current: null,
    });
    assert.equal(facts.colnect, "not-colnect");
  });

  it("counts a set by the offer's item rows, or by its copies where the platform has none", () => {
    assert.equal(pricingFactsOf(row({ platformItemCount: 3, itemCount: 3 })).isSet, true);
    // Two copies of one stamp in one condition are one row: a single stamp, listed twice.
    assert.equal(pricingFactsOf(row({ platformItemCount: 1, itemCount: 2 })).isSet, false);
    assert.equal(pricingFactsOf(row({ platformItemCount: 0, itemCount: 4 })).isSet, true);
    assert.equal(pricingFactsOf(row({ platformItemCount: 0, itemCount: 1 })).isSet, false);
  });
});

describe("A pricing dialog opens on the rows it was given (#3093)", () => {
  // Only the fields the facts are read from, and the ones a dialog shows; the rest of a Listing row
  // plays no part.
  const offer = (id: string, over: Partial<PricingFactsSource> = {}) =>
    ({
      ...row(over),
      id,
      offerNo: Number(id.replace(/\D/g, "")) || 1,
      state: "preparing",
      name: null,
      label: `Offer ${id}`,
      currency: "EUR",
      pricing: { strategyId: null, strategyName: null, priceSetAt: "2026-12-12T00:00:00.000Z", priceReviewedAt: null, thresholdPct: null, listingOutOfDate: false, review: null },
    }) as unknown as PrepareOffer;

  it("reads each row as the server's own reading does", () => {
    const o = offer("o1", { listingType: "auction", startingPrice: "2.5", catalogPrice: "4" });
    const facts = offerPricingFactsOf(o);
    const { colnectCoverage, ...plain } = pricingFactsOf(o);
    assert.deepEqual(facts.facts, plain);
    assert.equal(facts.colnectCoverage, colnectCoverage);
    assert.equal(facts.offerId, "o1");
    assert.equal(facts.title, "Offer o1");
    assert.equal(facts.auction, true);
    assert.equal(facts.colnectReadAt, null);
    assert.equal(facts.pricing, o.pricing);
  });

  it("states a Colnect read's time as ISO, whether the row carries a date or its JSON string", () => {
    const at = "2026-12-12T10:00:00.000Z";
    const withRead = (readAt: unknown) =>
      ({ ...offer("o2"), colnectMarket: { ...market([target("100")], { "100": [listing("1.00")] }), readAt } }) as unknown as PrepareOffer;
    assert.equal(offerPricingFactsOf(withRead(new Date(at))).colnectReadAt, at);
    assert.equal(offerPricingFactsOf(withRead(at)).colnectReadAt, at);
  });

  it("gives a chunk its rows' figures in the chunk's order, and nothing when a row is missing", () => {
    const seeded = factsOfOffers([offer("a"), offer("b"), offer("c")]);
    assert.deepEqual(
      seededChunk(seeded, ["c", "a"])?.map((f) => f.offerId),
      ["c", "a"]
    );
    // An offer the dialog has no row for is read from the server, with the rest of its chunk.
    assert.equal(seededChunk(seeded, ["a", "zz"]), undefined);
  });
});
