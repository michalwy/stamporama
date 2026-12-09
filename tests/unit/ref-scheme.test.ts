import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  currentStockbookRef,
  firstFreeStockbookRef,
  formatStockbookRef,
  freeStockbookRefs,
  lastPageOf,
  nextStrip,
  parseStockbookRef,
  refPrefixProblem,
  refSchemeShapeProblem,
  refSchemeSummary,
  skippedStrips,
  stockbookPageRefs,
  stockbookRefProblem,
  stripCountOf,
  type StockbookRefScheme,
} from "../../src/lib/ref-scheme";

// "Klaser, 16 kart": 8 strips a page, 16 cards = 32 pages (#2928).
const K1: StockbookRefScheme = { prefix: "K1", stripsPerPage: 8, cardCount: 16 };
const OPEN: StockbookRefScheme = { prefix: "K2", stripsPerPage: 4, cardCount: null };

describe("stockbook scheme size", () => {
  it("counts two pages per card", () => {
    assert.equal(lastPageOf(K1), 32);
    assert.equal(stripCountOf(K1), 256);
  });

  it("has no last page without a card limit", () => {
    assert.equal(lastPageOf(OPEN), null);
    assert.equal(stripCountOf(OPEN), null);
  });
});

describe("parseStockbookRef / formatStockbookRef", () => {
  it("reads PREFIX-PAGE-STRIP", () => {
    assert.deepEqual(parseStockbookRef("K1-3-5", "K1"), { page: 3, strip: 5 });
    assert.equal(formatStockbookRef("K1", { page: 3, strip: 5 }), "K1-3-5");
  });

  it("matches the prefix ignoring case and tolerates spaces and leading zeros", () => {
    assert.deepEqual(parseStockbookRef(" k1 - 03 - 5 ", "K1"), { page: 3, strip: 5 });
  });

  it("does not read another stockbook's ref or a box ref", () => {
    assert.equal(parseStockbookRef("K2-3-5", "K1"), null);
    assert.equal(parseStockbookRef("K13-5", "K1"), null);
    assert.equal(parseStockbookRef("K1-3", "K1"), null);
    assert.equal(parseStockbookRef("A147", "K1"), null);
    assert.equal(parseStockbookRef("K1-0-5", "K1"), null);
  });

  it("reads and writes bare PAGE-STRIP with no prefix (#2940)", () => {
    assert.equal(formatStockbookRef("", { page: 3, strip: 8 }), "3-8");
    assert.equal(formatStockbookRef("  ", { page: 3, strip: 8 }), "3-8");
    assert.deepEqual(parseStockbookRef(" 03 - 8 ", ""), { page: 3, strip: 8 });
    assert.equal(parseStockbookRef("K1-3-8", ""), null);
    assert.equal(parseStockbookRef("A147", ""), null);
    assert.equal(parseStockbookRef("3", ""), null);
    assert.equal(parseStockbookRef("0-8", ""), null);
  });

  it("allows a prefix with a dash and digits of its own", () => {
    assert.deepEqual(parseStockbookRef("K-1-3-5", "K-1"), { page: 3, strip: 5 });
  });
});

describe("nextStrip", () => {
  it("rolls over to the next page after the last strip", () => {
    assert.deepEqual(nextStrip(K1, { page: 3, strip: 7 }), { page: 3, strip: 8 });
    assert.deepEqual(nextStrip(K1, { page: 3, strip: 8 }), { page: 4, strip: 1 });
  });

  it("stops after the last page", () => {
    assert.equal(nextStrip(K1, { page: 32, strip: 8 }), null);
    assert.deepEqual(nextStrip(OPEN, { page: 500, strip: 4 }), { page: 501, strip: 1 });
  });
});

describe("firstFreeStockbookRef", () => {
  it("is the first strip of an empty stockbook", () => {
    assert.equal(firstFreeStockbookRef(K1, []), "K1-1-1");
  });

  it("is the first gap, so a strip emptied by a sale is offered again (owner, 2026-12-09)", () => {
    assert.equal(firstFreeStockbookRef(K1, ["K1-1-1", "K1-1-2", "K1-1-4", "K1-3-1"]), "K1-1-3");
  });

  it("rolls over a full page", () => {
    const page1 = Array.from({ length: 8 }, (_, i) => `K1-1-${i + 1}`);
    assert.equal(firstFreeStockbookRef(K1, page1), "K1-2-1");
  });

  it("ignores refs that are not strips of this stockbook", () => {
    assert.equal(firstFreeStockbookRef(K1, ["A147", "K2-1-1", "", null]), "K1-1-1");
  });

  it("is null when every strip holds copies", () => {
    const tiny: StockbookRefScheme = { prefix: "S", stripsPerPage: 2, cardCount: 1 };
    assert.equal(firstFreeStockbookRef(tiny, ["S-1-1", "S-1-2", "S-2-1", "S-2-2"]), null);
  });
});

describe("freeStockbookRefs", () => {
  it("skips strips in use, starting at the given strip", () => {
    const occupied = ["K1-3-5", "K1-3-7", "K1-4-2"];
    assert.deepEqual(freeStockbookRefs(K1, occupied, 6, { page: 3, strip: 4 }), [
      "K1-3-4",
      "K1-3-6",
      "K1-3-8",
      "K1-4-1",
      "K1-4-3",
      "K1-4-4",
    ]);
  });

  it("stops at the end of the stockbook", () => {
    assert.deepEqual(freeStockbookRefs(K1, [], 5, { page: 32, strip: 6 }), ["K1-32-6", "K1-32-7", "K1-32-8"]);
  });

  it("answers nothing from a start outside the scheme", () => {
    assert.deepEqual(freeStockbookRefs(K1, [], 3, { page: 2, strip: 9 }), []);
    assert.deepEqual(freeStockbookRefs(K1, [], 3, { page: 33, strip: 1 }), []);
  });

  it("ends for a stockbook with no card limit", () => {
    assert.equal(freeStockbookRefs(OPEN, ["K2-1-1"], 10).length, 10);
  });
});

describe("stockbookPageRefs", () => {
  it("prints every strip of the pages, in use or not", () => {
    const refs = stockbookPageRefs(K1, 3, 4, 200);
    assert.equal(refs.length, 16);
    assert.equal(refs[0], "K1-3-1");
    assert.equal(refs[15], "K1-4-8");
  });

  it("is clamped to the last page and to the sheet's maximum", () => {
    assert.equal(stockbookPageRefs(K1, 31, 40, 200).length, 16);
    assert.equal(stockbookPageRefs(K1, 1, 32, 200).length, 200);
  });

  it("answers nothing for a reversed range", () => {
    assert.deepEqual(stockbookPageRefs(K1, 5, 3, 200), []);
  });
});

describe("currentStockbookRef", () => {
  it("is the latest filing that reads as a strip, not the highest", () => {
    assert.equal(currentStockbookRef(K1, ["A1", "k1-2-7", "K1-4-2"]), "K1-2-7");
  });

  it("is null when nothing filed reads as a strip", () => {
    assert.equal(currentStockbookRef(K1, ["A1", null]), null);
  });
});

describe("stockbookRefProblem", () => {
  it("names the bare shape when the stockbook has no prefix (#2940)", () => {
    const bare: StockbookRefScheme = { prefix: "", stripsPerPage: 8, cardCount: 16 };
    assert.equal(stockbookRefProblem("4-8", bare, "this stockbook"), null);
    assert.match(stockbookRefProblem("A147", bare, "this stockbook") ?? "", /read as page-strip/);
    assert.deepEqual(freeStockbookRefs(bare, ["1-1"], 2), ["1-2", "1-3"]);
  });

  it("accepts a strip of the scheme, and a blank ref", () => {
    assert.equal(stockbookRefProblem("K1-4-8", K1, "Klaser, 16 kart"), null);
    assert.equal(stockbookRefProblem("  ", K1, "Klaser, 16 kart"), null);
  });

  it("warns about a strip past the page", () => {
    assert.match(stockbookRefProblem("K1-4-9", K1, "Klaser, 16 kart") ?? "", /a page has 8 strips/);
  });

  it("warns about a page past the card limit", () => {
    assert.match(stockbookRefProblem("K1-33-1", K1, "Klaser, 16 kart") ?? "", /16 cards, 32 pages/);
  });

  it("warns about a ref in another shape", () => {
    assert.match(stockbookRefProblem("A147", K1, "Klaser, 16 kart") ?? "", /K1-page-strip/);
  });
});

describe("refSchemeShapeProblem / refPrefixProblem", () => {
  it("wants whole positive numbers", () => {
    assert.equal(refSchemeShapeProblem({ stripsPerPage: 8, cardCount: 16 }), null);
    assert.equal(refSchemeShapeProblem({ stripsPerPage: 8, cardCount: null }), null);
    assert.ok(refSchemeShapeProblem({ stripsPerPage: 0, cardCount: null }));
    assert.ok(refSchemeShapeProblem({ stripsPerPage: 2.5, cardCount: null }));
    assert.ok(refSchemeShapeProblem({ stripsPerPage: 8, cardCount: 0 }));
  });

  it("takes a prefix or none (#2940), but not an over-long one", () => {
    assert.equal(refPrefixProblem("K1"), null);
    assert.equal(refPrefixProblem("  "), null);
    assert.ok(refPrefixProblem("K".repeat(21)));
  });
});

describe("skippedStrips / refSchemeSummary", () => {
  it("counts the strips in use a free run stepped over", () => {
    const run = freeStockbookRefs(K1, ["K1-3-5", "K1-3-7", "K1-4-2"], 6, { page: 3, strip: 4 });
    assert.equal(skippedStrips(K1, run), 3);
    assert.equal(skippedStrips(K1, ["K1-1-1"]), 0);
  });

  it("says a scheme in one line", () => {
    assert.equal(refSchemeSummary(K1), "8 strips per page · 16 cards");
    assert.equal(refSchemeSummary({ stripsPerPage: 1, cardCount: null }), "1 strip per page · no card limit");
  });
});
