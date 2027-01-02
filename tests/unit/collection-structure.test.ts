import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  NOT_FILED,
  STRUCTURE_OVERLAP_NOTE,
  decodeSteps,
  encodeSteps,
  readStructureNarrowing,
  stepBackUpdates,
  structureSegments,
  structureValueGaps,
  structureValuesOf,
  tabulateStructure,
  type StructureCopy,
  type StructureValues,
  type StructureStep,
  type StructureVocabulary,
} from "../../src/lib/collection-structure-rules";
import { copiesListQueryParams } from "../../src/lib/copies-list-url";
import { readYearFilter } from "../../src/lib/list-area-year-filter";
import { NO_LOCATION } from "../../src/lib/location-groups";
import { tagFilterWhere } from "../../src/lib/tag-filter";
import type { HoldingsSummary } from "../../src/lib/valuation";

// The collection structure screen's pure half (#1401): the segments each dimension offers, the
// counting, the drill-down steps, and the Copies list values the screen needed the list to learn
// (a decade, *No area*, *No tags*). That each count equals the list its link opens is held against a
// database in `tests/integration/collection-structure.test.ts`.

let copyNo = 0;

function copy(overrides: Partial<StructureCopy> = {}): StructureCopy {
  return {
    id: `c${++copyNo}`,
    inCollection: true,
    forSale: false,
    forTrade: false,
    deliveryState: "delivered",
    conditionId: "used",
    certificateStatusId: null,
    formatId: null,
    subtypeId: null,
    issuedYear: 1950,
    areaIds: [],
    tagIds: [],
    locationId: null,
    ...overrides,
  };
}

const vocab: StructureVocabulary = {
  conditions: [
    { id: "mint", name: "Mint" },
    { id: "used", name: "Used" },
  ],
  certificateStatuses: [{ id: "expert", name: "Expertised" }],
  formats: [{ id: "pair", name: "Pair" }],
  subtypes: [{ id: "forgery", name: "Forgery" }],
  areas: [
    { id: "europe", name: "Europe", parentId: null },
    { id: "poland", name: "Poland", parentId: "europe" },
    { id: "galicia", name: "Galicia", parentId: "poland" },
    { id: "asia", name: "Asia", parentId: null },
  ],
  locations: [
    { id: "cabinet", name: "Cabinet", parentId: null },
    { id: "album", name: "Album", parentId: "cabinet" },
  ],
  tags: [
    { id: "birds", name: "birds" },
    { id: "check", name: "to check" },
  ],
  includeSubAreas: true,
  includeSubLocations: true,
};

function narrowing(url: Record<string, string> = {}) {
  return readStructureNarrowing(new URLSearchParams(url), vocab.areas);
}

function labels(dimension: Parameters<typeof structureSegments>[0], copies: StructureCopy[], url = {}) {
  return structureSegments(dimension, copies, vocab, narrowing(url)).map((s) => s.label);
}

describe("structure segments (#1401)", () => {
  it("offers the dictionaries in their settings' order, the no-value segment where the list's filter puts it", () => {
    assert.deepEqual(labels("condition", []), ["Mint", "Used"]);
    assert.deepEqual(labels("certificate", []), ["No certificate", "Expertised"]);
    assert.deepEqual(labels("format", []), ["Single", "Pair"]);
    assert.deepEqual(labels("subtype", []), ["No subtype", "Forgery"]);
  });

  it("offers the disposition marks and the intake stages, as the holdings tile does", () => {
    assert.deepEqual(labels("disposition", []), [
      "In collection",
      "For sale",
      "For trade",
      "Ordered",
      "In transit",
      "To sort",
    ]);
  });

  it("restricts a dimension to what the screen's own filter on it admits", () => {
    assert.deepEqual(labels("condition", [], { conditionIds: "used" }), ["Used"]);
    assert.deepEqual(labels("disposition", [], { deliveryStates: "ordered,delivered" }), [
      "In collection",
      "For sale",
      "For trade",
      "Ordered",
    ]);
    assert.deepEqual(labels("tags", [], { tagIds: "check,none" }), ["to check", "No tags"]);
  });

  it("opens a tree level by level, with the unfiled copies beside the top level", () => {
    assert.deepEqual(labels("area", []), ["Europe", "Asia", "No area"]);
    assert.deepEqual(labels("area", [], { areaId: "europe" }), ["Poland"]);
    assert.deepEqual(labels("area", [], { areaId: "galicia" }), ["Galicia"]);
    assert.deepEqual(labels("area", [], { areaId: "none" }), ["No area"]);
    assert.deepEqual(labels("location", []), ["Cabinet", "Not filed"]);
    assert.deepEqual(labels("location", [], { locationId: "cabinet" }), ["Album"]);
  });

  it("reads a tree node by node when the collector reads it this-area-only", () => {
    const only = { ...vocab, includeSubAreas: false };
    const at = (url: Record<string, string>) =>
      structureSegments("area", [], only, narrowing(url)).map((s) => s.label);
    assert.deepEqual(at({}), ["Europe", "Asia", "No area"]);
    // A child would select copies the narrowed screen does not show.
    assert.deepEqual(at({ areaId: "europe" }), ["Europe"]);
    const [europe] = structureSegments("area", [], only, narrowing());
    assert.equal(europe.match(copy({ areaIds: ["poland"] })), false);
  });

  it("counts a subtree under its root with the switch on", () => {
    const [europe] = structureSegments("area", [], vocab, narrowing());
    assert.equal(europe.match(copy({ areaIds: ["galicia"] })), true);
    assert.equal(europe.match(copy({ areaIds: ["asia"] })), false);
  });

  it("opens the year by decade, a decade into its years, and keeps No year last", () => {
    const copies = [1952, 1958, 1963, null].map((issuedYear) => copy({ issuedYear }));
    assert.deepEqual(labels("year", copies), ["1950s", "1960s", "No year"]);
    assert.deepEqual(labels("year", copies, { decade: "1950s" }), ["1952", "1958"]);
    assert.deepEqual(labels("year", copies, { year: "1958" }), ["1958"]);
    // A span from the rail (#2258) opens into the years inside it, as a decade does.
    assert.deepEqual(labels("year", copies, { year: "1955-1963" }), ["1958", "1963"]);
    assert.deepEqual(labels("year", copies, { year: "-1958" }), ["1952", "1958"]);
    const [fifties] = structureSegments("year", copies, vocab, narrowing());
    assert.deepEqual(fifties.params, { year: "all", decade: "1950s" });
    // While the rail stands on numbers (#3822) a step into a year leaves them there.
    const beside = (url: Record<string, string>) =>
      structureSegments("year", copies, vocab, narrowing({ year: "no.100-199", ...url })).map((s) => s.params);
    assert.deepEqual(beside({})[0], { decade: "1950s" });
    assert.deepEqual(beside({}).at(-1), { decade: "none" });
    assert.deepEqual(beside({ decade: "1950s" })[0], { decade: "1952" });
  });

  it("restates an all-of-several tag filter rather than narrowing it to one tag", () => {
    const [birds] = structureSegments("tags", [], vocab, narrowing({ tagIds: "birds,check", tagMode: "all" }));
    assert.deepEqual(birds.params, { tagIds: "birds,check", tagMode: "all" });
    const [anyBirds] = structureSegments("tags", [], vocab, narrowing({ tagIds: "birds,check" }));
    assert.deepEqual(anyBirds.params, { tagIds: "birds", tagMode: "" });
  });

  it("names the dimensions whose segments overlap, and only those", () => {
    const overlapping = Object.entries(STRUCTURE_OVERLAP_NOTE)
      .filter(([, note]) => note !== null)
      .map(([dimension]) => dimension);
    assert.deepEqual(overlapping, ["disposition", "area", "tags"]);
  });

  it("spells the unfiled copies as the Copies list does", () => {
    assert.equal(NOT_FILED, NO_LOCATION);
  });
});

describe("tabulateStructure (#1401)", () => {
  const copies = [
    copy({ conditionId: "mint", forSale: true, tagIds: ["birds", "check"] }),
    copy({ conditionId: "used", tagIds: ["birds"] }),
    copy({ conditionId: "used", inCollection: false }),
  ];

  it("counts a copy in every segment it is in and in the total once", () => {
    const table = tabulateStructure(
      copies,
      structureSegments("tags", copies, vocab, narrowing()),
      null,
      { rows: false, columns: false }
    );
    assert.deepEqual(
      table.rows.map((r) => [r.label, r.count]),
      [
        ["birds", 2],
        ["to check", 1],
        ["No tags", 1],
      ]
    );
    assert.equal(table.total, 3);
  });

  it("crosses two dimensions cell by cell and counts what falls in no row", () => {
    const table = tabulateStructure(
      copies,
      structureSegments("disposition", copies, vocab, narrowing()),
      structureSegments("condition", copies, vocab, narrowing()),
      { rows: true, columns: true }
    );
    const byLabel = Object.fromEntries(table.rows.map((r) => [r.label, r.cells]));
    assert.deepEqual(byLabel["In collection"], [1, 1]);
    assert.deepEqual(byLabel["For sale"], [1, 0]);
    assert.deepEqual(table.columns.map((c) => c.count), [1, 2]);
    // Out of the collection and offered nowhere.
    assert.equal(table.outsideRows, 1);
  });

  it("drops empty segments of an open-ended dimension and keeps a dictionary's", () => {
    const tags = tabulateStructure(copies, structureSegments("area", copies, vocab, narrowing()), null, {
      rows: false,
      columns: false,
    });
    assert.deepEqual(tags.rows.map((r) => r.label), ["No area"]);
    const formats = tabulateStructure(copies, structureSegments("format", copies, vocab, narrowing()), null, {
      rows: true,
      columns: false,
    });
    assert.deepEqual(formats.rows.map((r) => [r.label, r.count]), [
      ["Single", 3],
      ["Pair", 0],
    ]);
  });
});

describe("the values beside each count (#1402)", () => {
  const copies = [
    copy({ id: "a", conditionId: "mint", forSale: true, tagIds: ["birds", "check"] }),
    copy({ id: "b", conditionId: "used", tagIds: ["birds"] }),
    copy({ id: "c", conditionId: "used", inCollection: false }),
  ];

  /** Values that name the copies they were asked about, so each figure shows whose it is. */
  function whose(members: StructureCopy[]): StructureValues {
    const ids = members.map((m) => m.id).sort().join(",");
    return {
      catalogue: { amount: ids, unpriced: 0, unconvertible: 0, faultReduced: 0, faultReduction: "0.00" },
      market: { amount: ids, noEvidence: 0, faultReduced: 0, faultReduction: "0.00" },
      cost: { amount: ids, pending: 0, none: 0 },
      opening: { amount: "0.00", copies: 0, pending: 0, none: 0 },
      notHeld: 0,
    };
  }

  it("values every heading, cell and total over exactly the copies it counts", () => {
    const table = tabulateStructure(
      copies,
      structureSegments("tags", copies, vocab, narrowing()),
      structureSegments("condition", copies, vocab, narrowing()),
      { rows: false, columns: true },
      whose
    );
    const rows = Object.fromEntries(table.rows.map((r) => [r.label, r]));
    // A copy with two tags carries its values into both, and the total holds it once.
    assert.equal(rows.birds.values?.catalogue.amount, "a,b");
    assert.equal(rows["to check"].values?.catalogue.amount, "a");
    assert.equal(rows["No tags"].values?.catalogue.amount, "c");
    assert.deepEqual(
      rows.birds.cellValues.map((v) => v?.catalogue.amount),
      ["a", "b"]
    );
    assert.deepEqual(
      rows["No tags"].cellValues.map((v) => v?.catalogue.amount),
      ["", "c"]
    );
    assert.deepEqual(
      table.columns.map((c) => c.values?.catalogue.amount),
      ["a", "b,c"]
    );
    assert.equal(table.totalValues?.catalogue.amount, "a,b,c");
  });

  it("states no values where the table was counted without them", () => {
    const table = tabulateStructure(
      copies,
      structureSegments("condition", copies, vocab, narrowing()),
      null,
      { rows: true, columns: false }
    );
    assert.equal(table.totalValues, null);
    assert.ok(table.rows.every((r) => r.values === null));
  });

  const summary: HoldingsSummary = {
    baseCurrency: "PLN",
    totalBaseAmount: "120.00",
    pricedCount: 5,
    unpricedCount: 2,
    markedCount: 0,
    unconvertibleCount: 1,
    uncertainCount: 0,
    uncertainBaseAmount: "0.00",
    faultReducedCount: 3,
    olderEditionCount: 0,
    faultReductionBaseAmount: "12.00",
    cost: {
      baseCurrency: "PLN",
      totalCostBasis: "40.00",
      knownCount: 3,
      pendingCount: 1,
      noneCount: 2,
      noOpeningValueCount: 0,
    },
    openingValue: {
      baseCurrency: "PLN",
      totalCostBasis: "15.00",
      knownCount: 1,
      pendingCount: 0,
      noneCount: 1,
      noOpeningValueCount: 1,
    },
    writeOff: {
      cost: {
        baseCurrency: "PLN",
        totalCostBasis: "9.00",
        knownCount: 1,
        pendingCount: 0,
        noneCount: 0,
        noOpeningValueCount: 0,
      },
      count: 1,
    },
    market: { baseCurrency: "PLN", totalBaseAmount: "80.00", valuedCount: 4, noEvidenceCount: 4, faultReducedCount: 1, faultReductionBaseAmount: "5.00" },
  };

  it("states the Overview's figures, opening value apart from cost", () => {
    assert.deepEqual(structureValuesOf(summary), {
      // #1560: the copies lowered for their faults ride beside the figure they are counted in.
      catalogue: { amount: "120.00", unpriced: 2, unconvertible: 1, faultReduced: 3, faultReduction: "12.00" },
      market: { amount: "80.00", noEvidence: 4, faultReduced: 1, faultReduction: "5.00" },
      cost: { amount: "40.00", pending: 1, none: 2 },
      opening: { amount: "15.00", copies: 2, pending: 0, none: 1 },
      notHeld: 1,
    });
  });

  it("counts what each figure leaves out, and says why, never reading it as zero", () => {
    const values = structureValuesOf(summary);
    assert.deepEqual(structureValueGaps(values, "catalogue"), {
      count: 4,
      reasons: ["2 unpriced", "1 priced in a currency with no exchange rate", "1 no longer in hand"],
    });
    assert.deepEqual(structureValueGaps(values, "market"), {
      count: 5,
      reasons: ["4 with no auction results to value them by", "1 no longer in hand"],
    });
    assert.deepEqual(structureValueGaps(values, "cost"), {
      count: 4,
      reasons: ["1 with the cost pending on an open lot", "2 with no cost recorded", "1 no longer in hand"],
    });
    // The opening value is stated over the held copies from opening balances alone.
    assert.deepEqual(structureValueGaps(values, "opening"), {
      count: 1,
      reasons: ["1 with no opening value"],
    });
    const whole = structureValuesOf({
      ...summary,
      unpricedCount: 0,
      unconvertibleCount: 0,
      writeOff: { ...summary.writeOff, count: 0 },
    });
    assert.deepEqual(structureValueGaps(whole, "catalogue"), { count: 0, reasons: [] });
  });
});

describe("drill-down steps (#1401)", () => {
  const steps: StructureStep[] = [
    { label: "Europe", params: { areaId: "europe" }, prev: { areaId: "" } },
    { label: "Used", params: { conditionIds: "used" }, prev: { conditionIds: "mint,used" } },
    { label: "Poland", params: { areaId: "poland" }, prev: { areaId: "europe" } },
  ];

  it("round-trips through the address and drops what is malformed", () => {
    assert.deepEqual(decodeSteps(encodeSteps(steps)), steps);
    assert.deepEqual(decodeSteps("not json"), []);
    assert.deepEqual(decodeSteps(JSON.stringify([["x", { a: 1 }]])), []);
    assert.equal(encodeSteps([]), "");
  });

  it("steps back to where each later step found the filters", () => {
    assert.deepEqual(stepBackUpdates(steps, 0), { conditionIds: "mint,used", areaId: "europe" });
    assert.deepEqual(stepBackUpdates(steps, -1), { areaId: "", conditionIds: "mint,used" });
    assert.deepEqual(stepBackUpdates(steps, 2), {});
  });
});

describe("the Copies list's address, as a route reads it (#1401)", () => {
  const ctx = {
    areas: vocab.areas,
    includeSubAreas: true,
    includeSubLocations: true,
    catalogVendors: [{ id: "mi", abbreviation: "Mi" }],
  };
  const read = (url: Record<string, string>, over = {}) =>
    Object.fromEntries(copiesListQueryParams(new URLSearchParams(url), { ...ctx, ...over }));

  it("resolves an area into its subtree, or itself alone, and No area as a value", () => {
    assert.equal(read({ areaId: "europe" }).areaIds, "europe,poland,galicia");
    assert.equal(read({ areaId: "europe" }, { includeSubAreas: false }).areaIds, "europe");
    assert.equal(read({ areaId: "none" }).areaIds, "none");
    assert.equal(read({ areaId: "all" }).areaIds, undefined);
    assert.equal(read({ areaId: "deleted" }).areaIds, undefined);
  });

  it("reads a decade only while the rail names no single year", () => {
    assert.equal(read({ year: "all", decade: "1950s" }).year, "1950s");
    assert.equal(read({ year: "1955", decade: "1950s" }).year, "1955");
    assert.equal(read({ decade: "195" }).year, undefined);
  });

  it("keeps the rail's numbers and the year opened beside them (#3822)", () => {
    assert.equal(read({ year: "no.100-199" }).year, "no.100-199");
    assert.equal(read({ year: "no.100-199", decade: "1950s" }).year, "no.100-199@1950s");
    assert.equal(read({ year: "no.100-199", decade: "1955" }).year, "no.100-199@1955");
    assert.equal(read({ year: "no.100-199", decade: "none" }).year, "no.100-199@none");
    // With years on the rail a stray `decade` still says nothing.
    assert.equal(read({ year: "all", decade: "1955" }).year, undefined);
  });

  it("carries a span of years from the rail, but not a decade spelt in the rail's place (#2258)", () => {
    assert.equal(read({ year: "1945-1960" }).year, "1945-1960");
    assert.equal(read({ year: "1945-" }).year, "1945-");
    assert.equal(read({ year: "1950s" }).year, undefined);
  });

  it("scopes a location as the list's switch does, and parses a catalogue search", () => {
    assert.equal(read({ locationId: "cabinet" }).locationExact, undefined);
    assert.equal(read({ locationId: "cabinet" }, { includeSubLocations: false }).locationExact, "true");
    const search = read({ search: "Mi PL 200" });
    assert.equal(search.catalogVendorId, "mi");
    assert.equal(search.catalogNumber, "200");
  });
});

describe("the list values the screen needed (#1401)", () => {
  it("reads a decade as a span of ten years, beside a year and No year", () => {
    assert.deepEqual(readYearFilter("1950s"), { yearFrom: 1950, yearTo: 1959 });
    assert.deepEqual(readYearFilter("1955"), { year: 1955 });
    assert.deepEqual(readYearFilter("none"), { year: "none" });
    assert.deepEqual(readYearFilter("1955s"), {});
    assert.deepEqual(readYearFilter(null), {});
  });

  it("matches the untagged things alone, or beside the tags ticked with them", () => {
    assert.deepEqual(tagFilterWhere({ tagIds: ["none"] }), { tags: { none: {} } });
    assert.deepEqual(tagFilterWhere({ tagIds: ["none", "a", "b"], tagMode: "all" }), {
      OR: [
        { tags: { none: {} } },
        { AND: [{ tags: { some: { tagId: "a" } } }, { tags: { some: { tagId: "b" } } }] },
      ],
    });
  });
});
