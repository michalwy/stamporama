import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  describeCatalogueSource,
  describeEstimateNote,
  describeEstimateSource,
  explainEstimate,
  FALLBACK_ESTIMATE_HINT,
  type EstimateSource,
  describeMarketTrendNote,
  describePartialEstimate,
  estimatePartialSets,
  estimateSets,
  formatPriceMargin,
  marginSign,
  marketTrendSets,
  offerPriceFigures,
  offerPriceRows,
  priceMargin,
  priceScale,
  priceVsOwn,
  priceZones,
  restsOnFallback,
  type CopyEstimateInput,
  type CopyMarketTrendInput,
  type PriceFigureSet,
} from "../../src/lib/offer-price-table";
import type { TrendStatementInput } from "../../src/lib/price-trend";

// The offer's price table (#1829, made to read without its tooltips in #1839, its notes shrunk in
// #1843): Estimated value per set, the source of its ratio, the notes, the margins, and which rows
// exist at all.

const copy = (over: Partial<CopyEstimateInput> = {}): CopyEstimateInput => ({
  catalogueBase: 100,
  ratio: 0.3,
  level: "area",
  bucketLabel: "Polska Ludowa",
  n: 7,
  catalogueName: "Michel / Online",
  ...over,
});

describe("Estimated value per set", () => {
  it("multiplies each copy's catalogue value by its ratio and averages over the estimated sets", () => {
    const estimate = estimateSets([[copy(), copy({ catalogueBase: 50 })], [copy({ catalogueBase: 20 })]]);
    assert.ok(estimate);
    // (30 + 15) and 6, over two sets.
    assert.equal(estimate.averageBase.toFixed(2), "25.50");
    assert.equal(estimate.valuedSets, 2);
    assert.equal(estimate.copies, 3);
  });

  it("divides by the sets that have an estimate, never by every set", () => {
    // An unpriced set is a gap in the data (#378), not a set worth nothing.
    const estimate = estimateSets([[copy()], []]);
    assert.equal(estimate?.averageBase, 30);
    assert.equal(estimate?.valuedSets, 1);
  });

  it("is null when no copy can be estimated", () => {
    assert.equal(estimateSets([[], []]), null);
    assert.equal(estimateSets([]), null);
  });

  it("names the bucket only when every copy resolved the same one", () => {
    const one = estimateSets([[copy(), copy({ catalogueBase: 10 })]]);
    assert.deepEqual(one?.source, {
      level: "area",
      bucketLabel: "Polska Ludowa",
      bucketCount: 1,
      ratio: 0.3,
      n: 7,
      fallbackCopies: 0,
    });
    const two = estimateSets([[copy(), copy({ level: "collection", bucketLabel: "All recorded results", ratio: 0.5 })]]);
    assert.deepEqual(two?.source, { level: null, bucketLabel: null, bucketCount: 2, ratio: null, n: 0, fallbackCopies: 0 });
  });

  it("counts the copies resting on the fallback percentage, even among several buckets (#3049)", () => {
    const fallback = copy({ level: "fallback", bucketLabel: "No recorded results", ratio: 1, n: 0 });
    const mixed = estimateSets([[copy(), fallback]]);
    assert.equal(mixed?.source.fallbackCopies, 1);
    assert.equal(restsOnFallback(mixed!.source), true);
    assert.equal(restsOnFallback(estimateSets([[copy()]])!.source), false);
    // A source built before the count existed reads by its level alone.
    assert.equal(restsOnFallback({ level: "fallback", bucketLabel: "x", bucketCount: 1, ratio: 1, n: 0 }), true);
  });
});

describe("a set only some of whose stamps can be estimated (#3047)", () => {
  it("leaves such a set out of Estimated, as it leaves out an unpriced one", () => {
    // Three stamps, one without a catalogue value: summing the other two priced the set as two.
    const estimate = estimateSets([[copy(), copy({ catalogueBase: 50 })], [copy()]], [1, 0]);
    assert.ok(estimate);
    assert.equal(estimate.averageBase, 30);
    assert.equal(estimate.valuedSets, 1);
    assert.equal(estimate.partialSets, 1);
    assert.equal(estimate.copies, 1);
  });

  it("has no Estimated when every set is partial", () => {
    assert.equal(estimateSets([[copy(), copy()]], [1]), null);
  });

  it("says what the partial sets come to, and how many of their stamps that is", () => {
    const partial = estimatePartialSets([[copy(), copy({ catalogueBase: 50 })]], [1]);
    assert.deepEqual(partial, { averageBase: 45, sets: 1, estimatedCopies: 2, copies: 3 });
    assert.equal(describePartialEstimate(partial!), "2 of 3 stamps");
    assert.equal(describePartialEstimate({ estimatedCopies: 0, copies: 1 }), "0 of 1 stamp");
  });

  it("has no partial figure when every set is complete or nothing was estimated", () => {
    assert.equal(estimatePartialSets([[copy()]], [0]), null);
    assert.equal(estimatePartialSets([[copy()]]), null);
    // A set where nothing at all was estimated is unpriced, not partial.
    assert.equal(estimatePartialSets([[]], [3]), null);
  });

  it("reads a missing count as none, so a caller that never says one prices as before", () => {
    assert.equal(estimateSets([[copy()]])?.averageBase, 30);
    assert.equal(estimateSets([[copy()]])?.partialSets, 0);
  });
});

describe("the estimate's share of the catalogue and its books (#1839)", () => {
  it("is the one ratio when every copy resolved the same bucket", () => {
    assert.equal(estimateSets([[copy(), copy({ catalogueBase: 10 })]])?.ratio, 0.3);
  });

  it("is weighted by catalogue value across several buckets", () => {
    // 100 × 0.3 + 100 × 0.5 over 200 of catalogue.
    const estimate = estimateSets([[copy(), copy({ level: "collection", bucketLabel: "All recorded results", ratio: 0.5 })]]);
    assert.equal(estimate?.ratio, 0.4);
  });

  it("names each book once, sorted, and skips a copy with none", () => {
    const estimate = estimateSets([
      [copy({ catalogueName: "Michel / Online" }), copy({ catalogueName: "Fischer / 2024" })],
      [copy({ catalogueName: "Michel / Online" }), copy({ catalogueName: null })],
    ]);
    assert.deepEqual(estimate?.catalogues, ["Fischer / 2024", "Michel / Online"]);
  });
});

describe("the bracketed notes (#1839)", () => {
  it("leave the catalogue's book to the tooltip, which names it or counts and lists several (#1843)", () => {
    assert.equal(describeCatalogueSource(["Michel / Online"]), "Read in Michel / Online");
    assert.equal(
      describeCatalogueSource(["Fischer / 2024", "Michel / Online"]),
      "Read in 2 catalogues: Fischer / 2024, Michel / Online"
    );
    assert.equal(describeCatalogueSource([]), null);
  });

  it("give the estimate's ratio only", () => {
    assert.equal(describeEstimateNote(0.58, "area"), "58% of catalogue");
    assert.equal(describeEstimateNote(1 / 15, "catalogue-factor"), "6.67% of catalogue");
  });
});

describe("the hover on Estimated (#3773)", () => {
  const estimate = (source: EstimateSource, more: { valuedSets?: number; partialSets?: number; ratio?: number } = {}) => ({
    valuedSets: 1,
    copies: 1,
    ratio: source.ratio ?? 0.5,
    source,
    ...more,
  });
  const one = (level: EstimateSource["level"], bucketLabel: string, ratio: number, n: number): EstimateSource => ({
    level,
    bucketLabel,
    bucketCount: 1,
    ratio,
    n,
  });
  const facts = (e: ReturnType<typeof explainEstimate>) => e.facts.map((f) => `${f.label}: ${f.value}`);

  it("names the group of results a learned share comes from, a line each", () => {
    const said = explainEstimate({
      estimate: estimate(one("area", "Second Republic", 0.58, 26)),
      setCount: 1,
      currency: "EUR",
    });
    assert.deepEqual(facts(said), ["Share of catalogue: 58%", "Learned from: Second Republic", "Results: 26"]);
    assert.deepEqual(said.notes, []);
  });

  it("says a manual percentage is the collector's own, as typed, in the warning tone", () => {
    const said = explainEstimate({
      estimate: estimate(one("catalogue-factor", "Michel / Deutschland — your percentage from Michel", 1 / 15, 0)),
      setCount: 1,
      currency: "EUR",
    });
    assert.deepEqual(facts(said), [
      "Share of catalogue: 6.67%",
      "Comes from: Michel / Deutschland — your percentage from Michel",
    ]);
    assert.deepEqual(said.notes, [{ text: "This is your own estimate, not learned from results.", warn: true }]);
  });

  it("says what to do about a fallback, also when only some copies rest on it", () => {
    const fallback = explainEstimate({
      estimate: estimate({ ...one("fallback", "No recorded results", 1, 0), fallbackCopies: 1 }),
      setCount: 1,
      currency: "EUR",
    });
    assert.deepEqual(facts(fallback), ["Share of catalogue: 100%", "Comes from: The collection's fallback percentage"]);
    assert.deepEqual(fallback.notes, [{ text: FALLBACK_ESTIMATE_HINT, warn: true }]);

    const mixed = explainEstimate({
      estimate: estimate(
        { level: null, bucketLabel: null, bucketCount: 2, ratio: null, n: 0, fallbackCopies: 1 },
        { ratio: 0.34 }
      ),
      setCount: 1,
      currency: "EUR",
    });
    assert.deepEqual(facts(mixed), [
      "Share of catalogue: 34% on average",
      "Comes from: 2 groups of stamps, each with its own share",
    ]);
    assert.deepEqual(mixed.notes, [{ text: FALLBACK_ESTIMATE_HINT, warn: true }]);
  });

  it("says which sets are counted and why others are not, and the copies lowered for faults", () => {
    const said = explainEstimate({
      estimate: estimate(one("area", "Second Republic", 0.58, 26), { valuedSets: 2, partialSets: 1 }),
      setCount: 3,
      currency: "EUR",
      faultReducedCount: 2,
    });
    assert.ok(facts(said).includes("Sets counted: 2 of 3"));
    assert.deepEqual(
      said.notes.map((n) => n.text),
      ["1 set is left out: some stamps have no catalogue value.", "2 copies are valued lower for faults."]
    );
  });

  it("says why there is no estimate where only some stamps have a value, and never calls it a price", () => {
    const said = explainEstimate({
      estimate: null,
      partial: { amount: "0.07", estimatedCopies: 2, copies: 3 },
      setCount: 1,
      currency: "EUR",
    });
    assert.match(said.lead, /^No suggested price yet/);
    assert.deepEqual(facts(said), ["Stamps with a value: 2 of 3 stamps", "Estimate for those: 0.07 EUR per set"]);
  });

  it("is only what Estimated is, where nothing is known", () => {
    const said = explainEstimate({ estimate: null, setCount: 1, currency: "EUR" });
    assert.deepEqual([said.facts, said.notes], [[], []]);
  });
});

describe("the ratio's source", () => {
  it("states a learned bucket with its ratio and n", () => {
    assert.equal(
      describeEstimateSource({ level: "area", bucketLabel: "Polska Ludowa", bucketCount: 1, ratio: 0.34, n: 6 }),
      "Polska Ludowa · 34% · n = 6"
    );
  });

  it("says a manual percentage and the fallback are not evidence", () => {
    assert.equal(
      describeEstimateSource({
        level: "catalogue-factor",
        bucketLabel: "Michel / Online — your percentage",
        bucketCount: 1,
        ratio: 0.1,
        n: 0,
      }),
      "Michel / Online — your percentage · 10% · your estimate, not evidence"
    );
    assert.equal(
      describeEstimateSource({ level: "fallback", bucketLabel: "No recorded results", bucketCount: 1, ratio: 0.4, n: 0 }),
      "No recorded results · 40% · policy, not evidence"
    );
  });

  it("counts the buckets when the copies resolved several", () => {
    assert.equal(
      describeEstimateSource({ level: null, bucketLabel: null, bucketCount: 3, ratio: null, n: 0 }),
      "3 ratio buckets"
    );
  });
});

describe("a margin over the cost", () => {
  it("is the difference and that difference as a share of the cost", () => {
    assert.deepEqual(priceMargin(14, 10), { amount: "4.00", percent: 40 });
    assert.deepEqual(priceMargin(9, 10), { amount: "-1.00", percent: -10 });
  });

  it("has no share where the cost is zero", () => {
    assert.deepEqual(priceMargin(5, 0), { amount: "5.00", percent: null });
  });

  it("prints as one figure with its percentage, signed either way (#1839)", () => {
    assert.equal(formatPriceMargin({ amount: "4.00", percent: 40 }), "+4.00 (+40%)");
    assert.equal(formatPriceMargin({ amount: "-0.02", percent: -29 }), "−0.02 (−29%)");
    assert.equal(formatPriceMargin({ amount: "5.00", percent: null }), "+5.00");
  });

  it("says which way it goes, for its colour", () => {
    assert.equal(marginSign({ amount: "-0.02", percent: -29 }), -1);
    assert.equal(marginSign({ amount: "0.00", percent: 0 }), 0);
    assert.equal(marginSign({ amount: "4.00", percent: 40 }), 1);
  });
});

describe("the table's rows", () => {
  it("are in the collector's order, the offer's own price last, each price with its margin", () => {
    const rows = offerPriceRows({
      minimum: "2.00",
      catalogue: "40.00",
      estimated: "12.00",
      market: "10.00",
      cost: "8.00",
      own: "11.00",
    });
    assert.deepEqual(
      rows.map((r) => [r.key, r.amount, r.margin && formatPriceMargin(r.margin)]),
      [
        ["minimum", "2.00", "−6.00 (−75%)"],
        ["catalogue", "40.00", "+32.00 (+400%)"],
        ["estimated", "12.00", "+4.00 (+50%)"],
        ["market", "10.00", "+2.00 (+25%)"],
        ["cost", "8.00", null],
        ["own", "11.00", "+3.00 (+38%)"],
      ]
    );
  });

  it("leave out a figure that does not exist, and a price of zero (#1184), but always draw Minimum, Market, Cost (#2333) and the offer's own price", () => {
    const rows = offerPriceRows({
      minimum: null,
      catalogue: "0.00",
      estimated: "12.00",
      market: null,
      cost: null,
      own: null,
    });
    assert.deepEqual(
      rows.map((r) => [r.key, r.amount]),
      [
        ["minimum", null],
        ["estimated", "12.00"],
        ["market", null],
        ["cost", null],
        ["own", null],
      ]
    );
  });

  it("draw a platform minimum of zero as no minimum (#1843)", () => {
    const rows = offerPriceRows({ minimum: "0.00", catalogue: null, estimated: null, market: null, cost: "5.00", own: null });
    assert.deepEqual(rows[0], { key: "minimum", amount: null, margin: null });
  });

  it("leave out every margin when the cost is unknown", () => {
    const rows = offerPriceRows({
      minimum: "2.00",
      catalogue: "40.00",
      estimated: null,
      market: null,
      cost: null,
      own: "5.00",
    });
    assert.ok(rows.every((r) => r.margin === null));
  });

  it("keep a cost of zero, which is a known cost", () => {
    const rows = offerPriceRows({
      minimum: null,
      catalogue: "40.00",
      estimated: null,
      market: null,
      cost: "0.00",
      own: null,
    });
    assert.deepEqual(
      rows.map((r) => [r.key, r.margin]),
      [
        ["minimum", null],
        ["catalogue", { amount: "40.00", percent: null }],
        ["market", null],
        ["cost", null],
        ["own", null],
      ]
    );
  });
});

describe("the Last sale rows (#2521)", () => {
  it("sit under Market and above Cost, each a price with its margin, and bound no zone", () => {
    const rows = offerPriceRows({
      minimum: "2.00",
      catalogue: "40.00",
      estimated: "12.00",
      market: "10.00",
      lastSalePlatform: "9.00",
      lastSaleAny: "14.00",
      cost: "8.00",
      own: null,
    });
    assert.deepEqual(
      rows.map((r) => [r.key, r.amount, r.margin && formatPriceMargin(r.margin)]),
      [
        ["minimum", "2.00", "−6.00 (−75%)"],
        ["catalogue", "40.00", "+32.00 (+400%)"],
        ["estimated", "12.00", "+4.00 (+50%)"],
        ["market", "10.00", "+2.00 (+25%)"],
        ["lastSalePlatform", "9.00", "+1.00 (+13%)"],
        ["lastSaleAny", "14.00", "+6.00 (+75%)"],
        ["cost", "8.00", null],
        ["own", null, null],
      ]
    );
    const without = offerPriceRows({ minimum: "2.00", catalogue: "40.00", estimated: "12.00", market: "10.00", cost: "8.00", own: null });
    assert.deepEqual(priceZones(rows), priceZones(without));
  });

  it("are drawn empty with no such sale, and not at all where the surface gives none", () => {
    const empty = offerPriceRows({
      minimum: null,
      catalogue: null,
      estimated: null,
      market: null,
      lastSalePlatform: null,
      lastSaleAny: null,
      cost: null,
      own: null,
    });
    assert.deepEqual(
      empty.filter((r) => r.key.startsWith("lastSale")).map((r) => [r.key, r.amount]),
      [
        ["lastSalePlatform", null],
        ["lastSaleAny", null],
      ]
    );
    const absent = offerPriceRows({ minimum: null, catalogue: null, estimated: null, market: null, cost: null, own: null });
    assert.equal(absent.some((r) => r.key.startsWith("lastSale")), false);
  });
});

// The figures themselves, over an offer's sets (#1894): one function for the offer's own screen and
// the Prepare screen, so the two cannot disagree.
describe("the price table's figures over an offer's sets", () => {
  const set = (over: {
    catalogue?: string;
    priced?: number;
    reduction?: string;
    reduced?: number;
    market?: string;
    marketCopies?: number;
    noEvidence?: number;
    cost?: string | null;
    estimates?: CopyEstimateInput[];
    unestimated?: number;
  } = {}): PriceFigureSet => ({
    holdings: {
      pricedCount: over.priced ?? 1,
      totalBaseAmount: over.catalogue ?? "30.00",
      faultReductionBaseAmount: over.reduction ?? "0.00",
      faultReducedCount: over.reduced ?? 0,
      market: {
        valuedCount: over.marketCopies ?? 0,
        totalBaseAmount: over.market ?? "0.00",
        noEvidenceCount: over.noEvidence ?? 0,
      },
    },
    cost: {
      amount: over.cost === undefined ? "10.00" : over.cost,
      knownCount: 1,
      estimatedCount: 0,
      unestimated: [],
      noneCount: 0,
      openingCount: 0,
      noOpeningValueCount: 0,
      notHeld: { notDelivered: 0, damaged: 0, disposed: 0 },
      estimated: false,
      opening: false,
    },
    estimates: over.estimates ?? [copy()],
    unestimated: over.unestimated,
  });

  it("gives no Estimated for an offer of partial sets, and says what their stamps come to (#3047)", () => {
    const figures = offerPriceFigures([set({ estimates: [copy(), copy({ catalogueBase: 50 })], unestimated: 1 })], 0.25);
    assert.equal(figures.suggestedPrice, null);
    assert.equal(figures.suggestedEstimate, null);
    assert.deepEqual(figures.estimatePartial, { amount: "11.25", estimatedCopies: 2, copies: 3 });
    // The Catalogue row still names the book the values were read in.
    assert.deepEqual(figures.catalogNames, ["Michel / Online"]);
  });

  it("prices from the complete sets and leaves the partial ones out (#3047)", () => {
    const figures = offerPriceFigures([set(), set({ estimates: [copy({ catalogueBase: 10 })], unestimated: 2 })], 1);
    assert.equal(figures.suggestedPrice, "30.00");
    assert.equal(figures.suggestedEstimate?.valuedSets, 1);
    assert.equal(figures.suggestedEstimate?.partialSets, 1);
    assert.equal(figures.estimatePartial, null);
  });

  it("averages each figure over the sets that carry it, in the offer's currency", () => {
    const figures = offerPriceFigures(
      [
        set({ catalogue: "30.00", market: "12.00", marketCopies: 1, cost: "10.00" }),
        set({ catalogue: "10.00", priced: 1, cost: null, estimates: [] }),
        set({ priced: 0, catalogue: "0.00", cost: "20.00", noEvidence: 1, estimates: [] }),
      ],
      2
    );
    // Catalogue over the two priced sets, ×2.
    assert.equal(figures.catalogPrice, "40.00");
    assert.equal(figures.catalogUnpricedSets, 1);
    // Estimated over the one set with an estimate: 100 × 0.3, ×2.
    assert.equal(figures.suggestedPrice, "60.00");
    assert.equal(figures.marketPrice?.amount, "24.00");
    assert.equal(figures.marketPrice?.noEvidenceCopies, 1);
    // COST over the two costed sets: (10 + 20) / 2, ×2.
    assert.equal(figures.costPrice, "30.00");
    assert.equal(figures.costAverageBase, 15);
  });

  it("names the full catalogue value only where a fault lowered it", () => {
    assert.equal(offerPriceFigures([set()], 1).catalogFullPrice, null);
    const lowered = offerPriceFigures([set({ catalogue: "20.00", reduction: "10.00", reduced: 1 })], 1);
    assert.equal(lowered.catalogFullPrice, "30.00");
    assert.equal(lowered.catalogFaultReducedCount, 1);
  });

  it("states nothing in a currency it has no rate for", () => {
    const figures = offerPriceFigures([set({ market: "12.00", marketCopies: 1 })], null);
    assert.equal(figures.catalogPrice, null);
    assert.equal(figures.suggestedPrice, null);
    assert.equal(figures.suggestedEstimate, null);
    assert.equal(figures.costPrice, null);
    assert.equal(figures.marketPrice, null);
    // Results exist; it is the rate that is missing — the Market row says so.
    assert.equal(figures.marketUnconvertible, true);
    // So does the Cost row (#2436): there is a cost, only no rate into the offer's currency.
    assert.equal(figures.costUnconvertible, true);
  });

  it("calls a missing cost unconvertible only when there is a cost to convert (#2436)", () => {
    assert.equal(offerPriceFigures([set()], 1).costUnconvertible, false);
    assert.equal(offerPriceFigures([set({ cost: null })], null).costUnconvertible, false);
  });
});

// Market trend (#2461): Market's copies, each brought to today by its stamp's price trend.
describe("Market trend per set (#2461)", () => {
  const trend = (over: Partial<TrendStatementInput> = {}): TrendStatementInput => ({
    rate: 0.14,
    measuredRate: 0.14,
    capped: false,
    n: 4,
    earliestAt: new Date("2022-06-01T00:00:00Z"),
    latestAt: new Date("2025-06-01T00:00:00Z"),
    borrowed: null,
    ...over,
  });
  const trended = (market: number, adjusted: number, t: TrendStatementInput | null = trend()): CopyMarketTrendInput => ({
    market,
    trended: adjusted,
    trend: t,
  });

  it("sums each set's trend-adjusted copies, a copy with no trend at its median, over Market's sets", () => {
    const result = marketTrendSets([[trended(10, 14), trended(5, 5, null)], [], [trended(8, 8, null)]]);
    assert.ok(result);
    // (14 + 5) and 8, over the two sets with results — the empty one is not a set worth nothing.
    assert.equal(result.averageBase, 13.5);
    assert.equal(result.valuedSets, 2);
    assert.equal(result.copies, 3);
    assert.equal(result.trendedCopies, 1);
    assert.equal(result.trends.length, 1);
  });

  it("is null when no copy has a trend, so the row is not drawn", () => {
    assert.equal(marketTrendSets([[trended(10, 10, null)]]), null);
    assert.equal(marketTrendSets([]), null);
  });

  it("names the rate, borrowed and capped as such, and a range across copies", () => {
    assert.equal(describeMarketTrendNote([trend()]), "+14%/yr");
    assert.equal(describeMarketTrendNote([trend({ rate: 0.09, borrowed: { bucketLabel: "Polska Ludowa, MNH" } })]), "borrowed, +9%/yr");
    assert.equal(describeMarketTrendNote([trend({ rate: 0.3, measuredRate: 0.45, capped: true })]), "+30%/yr, capped");
    assert.equal(describeMarketTrendNote([trend({ rate: 0.05 }), trend(), trend({ rate: -0.08 })]), "−8%/yr to +14%/yr");
  });

  it("draws Market trend under Market with its profit over cost, and leaves it out with no figure", () => {
    const figures = { minimum: null, catalogue: null, estimated: null, market: "10.00", cost: "8.00", own: null };
    const rows = offerPriceRows({ ...figures, marketTrend: "14.00" });
    assert.deepEqual(
      rows.map((r) => r.key),
      ["minimum", "market", "marketTrend", "cost", "own"]
    );
    assert.deepEqual(rows.find((r) => r.key === "marketTrend")?.margin, { amount: "6.00", percent: 75 });
    assert.deepEqual(
      offerPriceRows(figures).map((r) => r.key),
      ["minimum", "market", "cost", "own"]
    );
  });

  it("converts into the offer's currency and leaves Market as the plain median", () => {
    const set: PriceFigureSet = {
      holdings: {
        pricedCount: 0,
        totalBaseAmount: "0.00",
        faultReductionBaseAmount: "0.00",
        faultReducedCount: 0,
        market: { valuedCount: 1, totalBaseAmount: "10.00", noEvidenceCount: 0 },
      },
      cost: {
        amount: null,
        knownCount: 0,
        estimatedCount: 0,
        unestimated: [],
        noneCount: 1,
        openingCount: 0,
        noOpeningValueCount: 0,
        notHeld: { notDelivered: 0, damaged: 0, disposed: 0 },
        estimated: false,
        opening: false,
      },
      estimates: [],
      marketTrends: [trended(10, 14)],
    };
    const figures = offerPriceFigures([set], 2);
    assert.equal(figures.marketPrice?.amount, "20.00");
    assert.equal(figures.marketTrendPrice?.amount, "28.00");
    assert.equal(offerPriceFigures([set], null).marketTrendPrice, null);
    assert.equal(offerPriceFigures([{ ...set, marketTrends: [trended(10, 10, null)] }], 1).marketTrendPrice, null);
  });
});

describe("your price vs every other price (#2477)", () => {
  // The issue's own example: your price 0.19, Minimum 0.05, Catalogue 1.14, Estimated 0.68, Cost 0.07,
  // no Market.
  const figures = { minimum: "0.05", catalogue: "1.14", estimated: "0.68", market: null, cost: "0.07", own: "0.19" };
  const rows = offerPriceRows(figures);

  it("reads as an amount and a percentage of that row's price, — where the row has none", () => {
    assert.deepEqual(
      rows
        .filter((r) => r.key !== "own")
        .map((r) => {
          const vs = priceVsOwn(figures.own, r.amount);
          return [r.key, vs === null || vs === "unknown" ? vs : formatPriceMargin(vs)];
        }),
      [
        ["minimum", "+0.14 (+280%)"],
        ["catalogue", "−0.95 (−83%)"],
        ["estimated", "−0.49 (−72%)"],
        ["market", "unknown"],
        ["cost", "+0.12 (+171%)"],
      ]
    );
  });

  it("is empty while the offer has no price, and has no share against a reference of zero", () => {
    assert.equal(priceVsOwn(null, "1.14"), null);
    assert.equal(priceVsOwn("0.00", "1.14"), null);
    assert.deepEqual(priceVsOwn("0.19", "0.00"), { amount: "0.19", percent: null });
  });

  it("puts a tick at every known price on a linear scale from zero, your price marked apart", () => {
    const scale = priceScale(rows, 0)!;
    // Catalogue is the highest price, so the axis runs 10% past it (#2497): 1.254.
    assert.deepEqual(
      scale.ticks.map((t) => [t.key, Number(t.position.toFixed(3))]),
      [
        ["minimum", 0.04],
        ["cost", 0.056],
        ["estimated", 0.542],
        ["catalogue", 0.909],
      ]
    );
    assert.equal(Number(scale.own!.position.toFixed(3)), 0.152);
    // Between Cost and Estimated.
    assert.ok(scale.own!.position > 0.056 && scale.own!.position < 0.542);
  });

  it("alternates labels above and below the axis where ticks sit close together", () => {
    assert.deepEqual(
      priceScale(rows)!.ticks.map((t) => [t.key, t.side]),
      [
        ["minimum", "above"],
        ["cost", "below"],
        ["estimated", "above"],
        ["catalogue", "above"],
      ]
    );
  });

  it("runs to your price when it is the highest, and draws no marker while there is none", () => {
    const high = priceScale(offerPriceRows({ ...figures, own: "2.28" }))!;
    assert.equal(high.own!.position, 1);
    assert.equal(high.ticks.find((t) => t.key === "catalogue")!.position, 0.5);
    const none = priceScale(offerPriceRows({ ...figures, own: null }))!;
    assert.equal(none.own, null);
    assert.equal(none.ticks.length, 4);
  });

  it("has nothing to draw with no price at all", () => {
    assert.equal(
      priceScale(offerPriceRows({ minimum: null, catalogue: null, estimated: null, market: null, cost: null, own: null })),
      null
    );
  });
});

describe("the price scale's zones (#2497)", () => {
  // The issue's own example: Minimum 0.05, Cost 0.40, Estimated 1.19, Catalogue 2.00.
  const figures = { minimum: "0.05", catalogue: "2.00", estimated: "1.19", market: null, cost: "0.40" };
  const zoneAt = (scale: NonNullable<ReturnType<typeof priceScale>>, position: number) =>
    scale.zones.find((z) => z.start <= position && (position < z.end || z.end === 1))?.key;
  const zones = (scale: NonNullable<ReturnType<typeof priceScale>>) =>
    scale.zones.map((z) => [z.key, z.label, Number(z.start.toFixed(3)), Number(z.end.toFixed(3))]);

  it("colours the axis in five zones and moves your price through them as it rises", () => {
    const scale = priceScale(offerPriceRows({ ...figures, own: "0.29" }))!;
    // Axis to 2.20, 10% past Catalogue.
    assert.deepEqual(zones(scale), [
      ["below", "Below Min and Cost", 0, 0.023],
      ["minimumCost", "Min–Cost", 0.023, 0.182],
      ["costEstimated", "Cost–Est.", 0.182, 0.541],
      ["estimatedCatalogue", "Est.–Cat.", 0.541, 0.909],
      ["aboveCatalogue", "Above Cat.", 0.909, 1],
    ]);
    assert.equal(zoneAt(scale, scale.own!.position), "minimumCost");
    const at = (own: string) => {
      const s = priceScale(offerPriceRows({ ...figures, own }))!;
      return zoneAt(s, s.own!.position);
    };
    assert.equal(at("0.80"), "costEstimated");
    assert.equal(at("1.50"), "estimatedCatalogue");
    assert.equal(at("2.10"), "aboveCatalogue");
  });

  it("runs pale teal from Cost to Catalogue with no Estimated", () => {
    const scale = priceScale(offerPriceRows({ ...figures, estimated: null, own: "0.29" }))!;
    assert.deepEqual(
      scale.zones.map((z) => [z.key, z.label]),
      [
        ["below", "Below Min and Cost"],
        ["minimumCost", "Min–Cost"],
        ["costEstimated", "Cost–Cat."],
        ["aboveCatalogue", "Above Cat."],
      ]
    );
  });

  it("ends red at Minimum with no Cost, and draws no green where Estimated is above Catalogue", () => {
    const noCost = priceScale(offerPriceRows({ ...figures, cost: null, own: null }))!;
    assert.deepEqual(
      noCost.zones.map((z) => [z.key, z.label]),
      [
        ["below", "Below Min"],
        ["costEstimated", "Min–Est."],
        ["estimatedCatalogue", "Est.–Cat."],
        ["aboveCatalogue", "Above Cat."],
      ]
    );
    const high = priceScale(offerPriceRows({ ...figures, estimated: "2.40", own: null }))!;
    assert.deepEqual(
      high.zones.map((z) => [z.key, z.label]),
      [
        ["below", "Below Min and Cost"],
        ["minimumCost", "Min–Cost"],
        ["costEstimated", "Cost–Cat."],
        ["aboveCatalogue", "Above Cat."],
      ]
    );
    // Estimated is the highest price, so no headroom: the axis ends at it.
    assert.equal(high.zones.at(-1)!.end, 1);
  });

  it("orders the floor by price when Minimum is above Cost, and runs the last zone to the end with no Catalogue", () => {
    const scale = priceScale(
      offerPriceRows({ minimum: "0.50", catalogue: null, estimated: "1.00", market: "3.00", cost: "0.20", own: null })
    )!;
    assert.deepEqual(zones(scale), [
      ["below", "Below Min and Cost", 0, 0.067],
      ["minimumCost", "Cost–Min", 0.067, 0.167],
      ["costEstimated", "Min–Est.", 0.167, 0.333],
      ["estimatedCatalogue", "Above Est.", 0.333, 1],
    ]);
  });

  it("leaves Market out of the zones, and draws none when no bounding price is known", () => {
    const scale = priceScale(
      offerPriceRows({ minimum: null, catalogue: null, estimated: null, market: "1.00", cost: null, own: "0.50" })
    )!;
    assert.deepEqual(scale.zones, []);
    assert.equal(scale.ticks.length, 1);
  });
});

describe("the offer's price zones in prices (#2523)", () => {
  const figures = { minimum: "0.05", catalogue: "2.00", estimated: "1.19", market: null, cost: "0.40", own: null };

  it("gives the scale's zones as prices, the last one running on past every price", () => {
    assert.deepEqual(
      priceZones(offerPriceRows(figures)).map((z) => [z.key, z.from, z.to]),
      [
        ["below", 0, 0.05],
        ["minimumCost", 0.05, 0.4],
        ["costEstimated", 0.4, 1.19],
        ["estimatedCatalogue", 1.19, 2],
        ["aboveCatalogue", 2, null],
      ]
    );
  });

  it("names and bounds the zones exactly as the scale draws them", () => {
    for (const over of [{}, { estimated: null }, { cost: null }, { estimated: "2.40" }, { catalogue: null }, { minimum: null }]) {
      const rows = offerPriceRows({ ...figures, ...over });
      const scale = priceScale(rows)!;
      const max = scale.ticks.at(-1)!.amount;
      assert.deepEqual(
        priceZones(rows).map((z) => [z.key, z.label]).filter(([key]) => scale.zones.some((s) => s.key === key)),
        scale.zones.map((z) => [z.key, z.label]),
        `zones with ${JSON.stringify(over)} (highest ${max})`
      );
    }
  });

  it("does not depend on the offer's own price, and is empty with no bounding price", () => {
    assert.deepEqual(priceZones(offerPriceRows({ ...figures, own: "5.00" })), priceZones(offerPriceRows(figures)));
    assert.deepEqual(
      priceZones(offerPriceRows({ minimum: null, catalogue: null, estimated: null, market: "1.00", cost: null, own: null })),
      []
    );
  });
});
