import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  NO_NUMBER_VALUE,
  NUMBER_BLOCK_SIZE,
  NUMBER_PART_SIZE,
  numberFacetsInGoals,
  numberFacetsOf,
  numberFacetsOfKeys,
  numberKeyWhere,
  numberRangeLabel,
  numberRangeValue,
  numberSelects,
  numbersWithYears,
  parseTypedNumber,
  placeOfKey,
  placesUpTo,
  rangeOf,
  readNumberSelection,
  selectionTouchesNumberRange,
  selectsWholeNumberRange,
  spanEndOf,
  stretchNumberRange,
  type NumberSelection,
} from "../../src/lib/catalog-number-ranges";
import { catalogSortKeyOf } from "../../src/lib/catalog-sort-key";
import {
  railSelects,
  readYearFilter,
  readYearSelection,
  singleYear,
  yearSelects,
} from "../../src/lib/list-area-year-filter";
import { parseAttachYear } from "../../src/lib/attach-picker-filters";

const span = (series: string, from: number | null, to: number | null): NumberSelection => ({
  kind: "span",
  series,
  from,
  to,
});

/** Whether the value the rail writes selects a stamp numbered so. */
const selects = (value: string, number: string | null) =>
  numberSelects(readNumberSelection(value)!, catalogSortKeyOf(number));

describe("catalogue number ranges on the year rail (#3822)", () => {
  describe("the spelling", () => {
    it("reads back what it writes", () => {
      for (const [series, from, to, value] of [
        ["", 100, 199, "no.100-199"],
        ["bl", 1, 99, "no.bl1-99"],
        ["", 100, null, "no.100-"],
        ["bl", null, 99, "no.bl-99"],
        ["", 100, 100, "no.100"],
      ] as const) {
        assert.equal(numberRangeValue(series, from, to), value);
        assert.deepEqual(readNumberSelection(value), span(series, from, to));
      }
      assert.deepEqual(readNumberSelection(NO_NUMBER_VALUE), { kind: "none" });
      assert.equal(numberRangeValue("", null, null), null);
    });

    it("puts a span written backwards the right way round", () => {
      assert.equal(numberRangeValue("", 199, 100), "no.100-199");
      assert.deepEqual(readNumberSelection("no.199-100"), span("", 100, 199));
    });

    it("takes nothing that speaks of years, and nothing unreadable", () => {
      for (const value of [null, "", "all", "none", "1950", "1950s", "1945-1960", "no.", "no.-", "no.bl-", "no.1-2-3"])
        assert.equal(readNumberSelection(value), null);
    });

    it("is a selection of the rail's own value, which no year reading mistakes for a year", () => {
      assert.equal(readYearSelection("no.100-199").kind, "numbers");
      assert.deepEqual(readYearFilter("no.100-199"), { numbers: span("", 100, 199) });
      assert.equal(singleYear("no.100"), null);
      assert.equal(yearSelects("no.100-199", 1950), true);
      assert.equal(parseAttachYear("no.100-199"), "no.100-199");
      assert.equal(railSelects("no.100-199", { year: 1950, key: catalogSortKeyOf("150") }), true);
      assert.equal(railSelects("no.100-199", { year: 1950, key: catalogSortKeyOf("250") }), false);
      assert.equal(railSelects("1950", { year: 1950, key: null }), true);
    });

    it("can carry years beside the numbers, for the structure screen's link", () => {
      const value = numbersWithYears("no.100-199", "1950s");
      assert.deepEqual(readYearFilter(value), { yearFrom: 1950, yearTo: 1959, numbers: span("", 100, 199) });
      assert.deepEqual(readYearFilter(numbersWithYears("no.none", "none")), { year: "none", numbers: { kind: "none" } });
      assert.equal(numbersWithYears("no.100-199", null), "no.100-199");
      // Nothing beside the numbers can take their place.
      assert.deepEqual(readYearFilter("no.100@no.200"), { numbers: span("", 100, 100) });
    });
  });

  describe("what a range holds", () => {
    it("takes both ends, and a variant with its number", () => {
      for (const number of ["100", "100a", "150", "199", "199xa"]) assert.ok(selects("no.100-199", number), number);
      for (const number of ["99", "99z", "200", "1000", "Bl 150", "P150", null, "XII"])
        assert.ok(!selects("no.100-199", number), String(number));
    });

    it("keeps a series apart from the basic numbers and from a series it begins", () => {
      assert.ok(selects("no.p1-99", "P15"));
      assert.ok(!selects("no.p1-99", "15"));
      assert.ok(!selects("no.p1-", "PA15"));
      assert.ok(selects("no.p1-", "P15000"));
      assert.ok(!selects("no.-99", "Bl 3"));
    });

    it("leaves an end open, and takes a number 0 along with the first range", () => {
      assert.ok(selects("no.100-", "12345"));
      assert.ok(selects("no.-99", "1"));
      assert.ok(selects("no.1-99", "0"));
      assert.ok(!selects("no.1", "0"));
      assert.ok(selects("no.1", "1"));
    });

    it("selects what has no number on its own", () => {
      assert.ok(selects(NO_NUMBER_VALUE, null));
      assert.ok(selects(NO_NUMBER_VALUE, "XII"));
      assert.ok(!selects(NO_NUMBER_VALUE, "12"));
      assert.equal(numberKeyWhere({ kind: "none" }), null);
    });
  });

  it("reads a number as it is typed", () => {
    assert.deepEqual(parseTypedNumber(" 100 "), { series: "", number: 100 });
    assert.deepEqual(parseTypedNumber("Bl 3"), { series: "bl", number: 3 });
    assert.deepEqual(parseTypedNumber("Bl.3"), { series: "bl", number: 3 });
    assert.deepEqual(parseTypedNumber("12a"), { series: "", number: 12 });
    for (const text of ["", "Bl", "1-2", "12/3", "1234567890"]) assert.equal(parseTypedNumber(text), null);
  });

  it("writes a range as a collector does", () => {
    assert.equal(numberRangeLabel(rangeOf("", 0, NUMBER_BLOCK_SIZE)), "1–99");
    assert.equal(numberRangeLabel(rangeOf("", 100, NUMBER_PART_SIZE)), "100–109");
    assert.equal(numberRangeLabel(rangeOf("bl", 0, NUMBER_PART_SIZE)), "Bl 1–9");
    assert.equal(numberRangeLabel(rangeOf("p", 0, NUMBER_PART_SIZE)), "P 1–9");
    assert.equal(numberRangeLabel({ series: "", from: 100, to: null }), "100 onwards");
    assert.equal(numberRangeLabel({ series: "bl", from: null, to: 9 }), "Up to Bl 9");
    assert.equal(numberRangeLabel({ series: "bl", from: 3, to: 3 }), "Bl 3");
  });

  it("marks a range as whole or as holding some of the selection", () => {
    const first = rangeOf("", 0, 100);
    const second = rangeOf("", 100, 100);
    assert.ok(selectsWholeNumberRange(span("", 1, 99), first));
    assert.ok(selectsWholeNumberRange(span("", null, 99), first));
    assert.ok(!selectsWholeNumberRange(span("bl", 1, 99), first));
    assert.ok(selectionTouchesNumberRange(span("", 105, 250), second));
    assert.ok(!selectionTouchesNumberRange(span("", 105, 250), first));
    assert.ok(!selectionTouchesNumberRange({ kind: "none" }, first));
  });

  it("stretches a Shift-click over both ranges whole, within one series", () => {
    const tens = (start: number) => rangeOf("", start, 10);
    assert.equal(stretchNumberRange(tens(20), tens(50)), "no.20-59");
    assert.equal(stretchNumberRange(tens(50), tens(20)), "no.20-59");
    assert.equal(stretchNumberRange(span("", 100, null), tens(50)), "no.50-");
    assert.equal(stretchNumberRange(tens(20), rangeOf("bl", 0, 10)), null);
    assert.equal(stretchNumberRange(null, tens(20)), null);
  });

  describe("the counts", () => {
    const keys = ["1", "12", "12a", "105", "199", "Bl 3", "P7", "XII", null].map((n) => ({ key: catalogSortKeyOf(n) }));

    it("gathers hundreds of tens, the basic numbers first and every series after them", () => {
      const facets = numberFacetsOfKeys(keys);
      assert.deepEqual(
        facets.blocks.map((b) => [b.series, b.start, b.count, b.parts.map((p) => [p.start, p.count])]),
        [
          ["", 0, 3, [[0, 1], [10, 2]]],
          ["", 100, 2, [[100, 1], [190, 1]]],
          ["bl", 0, 1, [[0, 1]]],
          ["p", 0, 1, [[0, 1]]],
        ]
      );
      assert.deepEqual(facets.none, { count: 2 });
    });

    it("loses no row: every one is in a block or has no number", () => {
      const facets = numberFacetsOfKeys(keys);
      assert.equal(facets.blocks.reduce((n, b) => n + b.count, facets.none!.count), keys.length);
    });

    it("counts what choosing each range selects", () => {
      const facets = numberFacetsOfKeys(keys);
      const held = (value: string) => keys.filter((k) => numberSelects(readNumberSelection(value)!, k.key)).length;
      for (const b of facets.blocks) {
        const block = rangeOf(b.series, b.start, NUMBER_BLOCK_SIZE);
        assert.equal(held(numberRangeValue(b.series, block.from, block.to)!), b.count);
        for (const p of b.parts) {
          const part = rangeOf(b.series, p.start, NUMBER_PART_SIZE);
          assert.equal(held(numberRangeValue(b.series, part.from, part.to)!), p.count);
        }
      }
    });

    it("puts a row reaching several ranges in each, once in the hundred that holds them", () => {
      const facets = numberFacetsOf([{ places: placesUpTo(catalogSortKeyOf("95")!, 112) }]);
      assert.deepEqual(
        facets.blocks.map((b) => [b.start, b.count, b.parts.map((p) => p.start)]),
        [
          [0, 1, [90]],
          [100, 1, [100, 110]],
        ]
      );
    });

    it("counts a set of copies only where all of it falls", () => {
      const places = (...numbers: string[]) => ({ places: numbers.map((n) => placeOfKey(catalogSortKeyOf(n))) });
      const facets = numberFacetsOf([places("101", "105"), places("101", "115"), places("99", "100"), { places: [] }], {
        whole: true,
      });
      assert.deepEqual(
        facets.blocks.map((b) => [b.start, b.count, b.parts.map((p) => [p.start, p.count])]),
        [[100, 2, [[100, 1]]]]
      );
      assert.equal(facets.none, null);
    });

    it("keeps, under goals only, the ranges in a goal and the one selected", () => {
      const facets = numberFacetsOfKeys([
        { key: catalogSortKeyOf("5"), goalCount: 1 },
        { key: catalogSortKeyOf("15"), goalCount: 0 },
        { key: catalogSortKeyOf("105"), goalCount: 0 },
        { key: catalogSortKeyOf("205"), goalCount: 0 },
        { key: null, goalCount: 0 },
      ]);
      const shown = numberFacetsInGoals(facets, span("", 200, 209));
      assert.deepEqual(
        shown.blocks.map((b) => [b.start, b.parts.map((p) => p.start)]),
        [
          [0, [0]],
          [200, [200]],
        ]
      );
      assert.equal(shown.none, null);
    });
  });

  it("reads an issue's declared range only where it is one", () => {
    const end = (first: string, last: string | null) =>
      spanEndOf(catalogSortKeyOf(first)!, catalogSortKeyOf(last));
    assert.equal(end("100", "110"), 110);
    assert.equal(end("Bl 3", "Bl 5"), 5);
    assert.equal(end("100", null), null);
    assert.equal(end("100", "Bl 5"), null);
    assert.equal(end("110", "100"), null);
    assert.equal(end("1", "99999"), null);
  });
});
