import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AreaCatalogEntry, CollectionAreaData } from "../../src/lib/areas";
import type { LocationData } from "../../src/lib/locations";
import type { SaleCopyItem } from "../../src/lib/sales/sale-core";
import type { AreaVendorMaps } from "../../src/lib/area-vendor";
import {
  ALL_COPIES_LABEL,
  buildPackingList,
  countPackingFormats,
  FREE_EXTRAS_KEY,
  FREE_EXTRAS_LABEL,
  LEFT_OUT_LABEL,
  NO_GROUP_LABEL,
  NO_LOCATION_LABEL,
  NOT_ON_A_CARD_LABEL,
  packingFormatPlace,
  packingFormatSummary,
  packingLocationLegend,
  packingLookAlikeLines,
  packingSetOrder,
  parsePackingRowOrder,
  salePackingCopiesLabel,
  sortPackingList,
  type PackingCopy,
  type PackingLine,
  type PackingSet,
  type PackingValue,
} from "../../src/lib/packing-list";

const MICHEL_PL = {
  catalogVendorId: "mi",
  vendorAbbreviation: "Mi",
  prefix: "PL",
} as AreaCatalogEntry;

const VENDOR_MAP_BY_AREA = new Map([["pl", new Map([["mi", MICHEL_PL]])]]);
const MAPS: AreaVendorMaps = {
  primaryVendorByArea: new Map([["pl", "mi"]]),
  vendorMapByArea: VENDOR_MAP_BY_AREA,
  // No issue overrides in this fixture (#377), so every lookup is the area's own map.
  vendorMapFor: (areaId) => (areaId ? (VENDOR_MAP_BY_AREA.get(areaId) ?? new Map()) : new Map()),
};

const AREAS: CollectionAreaData[] = [
  { id: "pl", name: "Polska", parentId: null } as CollectionAreaData,
  { id: "iirp", name: "II RP", parentId: "pl" } as CollectionAreaData,
];

const LOCATIONS: LocationData[] = [
  // Codes collate against their paths on purpose — `Pudło 2` is the first shelf and `ZZ`, `Szafa 1 ›
  // Klaser A` the second and `S1.AA`, its levels' codes joined (#2235) — so a sheet printing codes is
  // seen to keep the paths' order.
  { id: "szafa", name: "Szafa 1", parentId: null, code: "S1" } as LocationData,
  { id: "klaser", name: "Klaser A", parentId: "szafa", code: "AA" } as LocationData,
  { id: "pudlo", name: "Pudło 2", parentId: null, code: "ZZ" } as LocationData,
];

let seq = 0;

/** A sold copy, which is a {@link PackingCopy} by construction (#643) — the return type is the
 *  projection rather than `SaleCopyItem`, so this fixture is also the assertion that a sale's copies
 *  still satisfy it. `line` is the trade's half, absent on a sale. */
function copy(
  over: Partial<SaleCopyItem> & { line?: PackingLine; set?: PackingSet | null; lookAlikes?: readonly number[] }
): PackingCopy {
  seq += 1;
  return {
    id: `item-${seq}`,
    itemNo: seq,
    offerNo: 7,
    stampId: "s1",
    stampName: "Chopin",
    issueName: "Composers",
    areaId: "pl",
    catalogNumbers: [{ catalogVendorId: "mi", number: "200" }],
    conditionId: "mint",
    conditionName: "Mint never hinged",
    conditionAbbreviation: "**",
    certificateStatusId: null,
    certificateStatusName: null,
    locationId: "klaser",
    locationRef: "A10",
    packed: false,
    photos: [],
    ...over,
  } as SaleCopyItem;
}

describe("buildPackingList", () => {
  it("sections copies by location path, unfiled last", () => {
    const list = buildPackingList(
      [
        copy({ locationId: null, locationRef: null }),
        copy({ locationId: "pudlo" }),
        copy({ locationId: "klaser" }),
      ],
      AREAS,
      LOCATIONS,
      MAPS
    );
    assert.deepEqual(
      list.groups.map((g) => g.location),
      ["Pudło 2", "Szafa 1 › Klaser A", NO_LOCATION_LABEL]
    );
  });

  it("lists every copy as its own row, even when nothing tells them apart (#2708)", () => {
    const list = buildPackingList([copy({}), copy({}), copy({})], AREAS, LOCATIONS, MAPS);
    assert.equal(list.groups.length, 1);
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.catalog),
      ["Mi·PL 200", "Mi·PL 200", "Mi·PL 200"]
    );
    assert.equal(new Set(list.groups[0].rows.map((r) => r.key)).size, 3);
    assert.equal(list.groups[0].copyCount, 3);
    assert.equal(list.totalCopies, 3);
  });

  it("reads copies of one stamp on one ref by copy number, ascending (#2708)", () => {
    const list = buildPackingList(
      [copy({ itemNo: 30 }), copy({ itemNo: 10 }), copy({ itemNo: 20 })],
      AREAS,
      LOCATIONS,
      MAPS
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.itemNo),
      [10, 20, 30]
    );
  });

  it("carries each copy's own offer number (#474, #2708)", () => {
    const list = buildPackingList(
      [copy({ offerNo: 5 }), copy({ offerNo: 2 }), copy({ offerNo: null })],
      AREAS,
      LOCATIONS,
      MAPS
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.offerNo),
      [5, 2, null]
    );
  });

  it("keeps packed and unpacked copies of the same stamp apart", () => {
    const list = buildPackingList([copy({}), copy({ packed: true })], AREAS, LOCATIONS, MAPS);
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.packed),
      [false, true]
    );
    assert.equal(list.packedCopies, 1);
    assert.equal(list.groups[0].packedCount, 1);
  });

  it("orders rows by ref prefix then number, blanks last", () => {
    const list = buildPackingList(
      [
        copy({ stampId: "a", locationRef: "A1200" }),
        copy({ stampId: "b", locationRef: null }),
        copy({ stampId: "c", locationRef: "B-3000" }),
        copy({ stampId: "d", locationRef: "A100" }),
      ],
      AREAS,
      LOCATIONS,
      MAPS
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.locationRef),
      ["A100", "A1200", "B-3000", null]
    );
  });

  it("gives every copy of one stamp its own photo (#2708)", () => {
    const list = buildPackingList(
      [
        copy({ photos: [] }),
        copy({ photos: [{ id: "p1" }] as SaleCopyItem["photos"] }),
        copy({ photos: [{ id: "p2" }, { id: "p3" }] as SaleCopyItem["photos"] }),
      ],
      AREAS,
      LOCATIONS,
      MAPS
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.photoId),
      [null, "p1", "p2"]
    );
  });

  it("keeps copies with a different certificate status apart", () => {
    const list = buildPackingList(
      [copy({}), copy({ certificateStatusId: "cert", certificateStatusName: "Certified" })],
      AREAS,
      LOCATIONS,
      MAPS
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.certificateStatusName),
      [null, "Certified"]
    );
  });

  it("carries the series name and the full area path", () => {
    const list = buildPackingList([copy({ areaId: "iirp" })], AREAS, LOCATIONS, MAPS);
    const row = list.groups[0].rows[0];
    assert.equal(row.issueName, "Composers");
    assert.equal(row.areaPath, "Polska › II RP");
  });

  it("falls back to the stamp name when a copy carries no catalog number", () => {
    const list = buildPackingList([copy({ catalogNumbers: [] })], AREAS, LOCATIONS, MAPS);
    assert.equal(list.groups[0].rows[0].catalog, "Chopin");
  });

  it("returns an empty list for a sale with no copies", () => {
    const list = buildPackingList([], AREAS, LOCATIONS, MAPS);
    assert.deepEqual(list.groups, []);
    assert.equal(list.totalCopies, 0);
    assert.equal(list.packedCopies, 0);
  });
});

// ── A trade's give side (#643) ────────────────────────────────────────────────
//
// The same builder over the same projection, with the transaction's own line carried on each copy.
// What that changes is stated as three things and tested as three things: a row that carries a line
// **is** that line, the sheet can be divided by the transaction's own structure instead of the shelf,
// and figures are summed per division with the priceless rows counted rather than added as zero.

function line(over: Partial<PackingLine> = {}): PackingLine {
  return {
    id: `line-${(seq += 1)}`,
    group: "Poland",
    verdict: "pending",
    verdictLabel: null,
    note: null,
    value: null,
    ...over,
  };
}

function value(amount: number, over: Partial<PackingValue> = {}): PackingValue {
  return { amount, currency: "EUR", attribution: null, uncertain: false, manual: false, ...over };
}

describe("buildPackingList over transaction lines", () => {
  it("keeps two indistinguishable copies apart when each carries its own line", () => {
    // A verdict is recorded per line, so each row is the line it carries.
    const first = line();
    const second = line();
    const list = buildPackingList(
      [copy({ line: first }), copy({ line: second })],
      AREAS,
      LOCATIONS,
      MAPS
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.line?.id),
      [first.id, second.id]
    );
  });

  it("divides the sheet by the line's group, in the order the copies came in", () => {
    const list = buildPackingList(
      [
        copy({ line: line({ group: "Zurich duplicates" }) }),
        copy({ line: line({ group: "Poland" }) }),
        copy({ line: line({ group: "Zurich duplicates" }) }),
      ],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "group" }
    );
    // Not collated: the section order is the trade's own, and the caller feeds it in that order.
    assert.deepEqual(
      list.groups.map((g) => g.location),
      ["Zurich duplicates", "Poland"]
    );
    assert.equal(list.groups[0].copyCount, 2);
  });

  it("labels rows the grouping does not place", () => {
    const list = buildPackingList(
      [copy({ line: line({ group: null }) })],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "group", ungroupedLabel: "Other" }
    );
    assert.equal(list.groups[0].location, "Other");
  });

  it("orders rows by catalog number where the sheet prints no refs", () => {
    const list = buildPackingList(
      [
        copy({ catalogNumbers: [{ catalogVendorId: "mi", number: "300" }], locationRef: "A1", line: line() }),
        copy({ catalogNumbers: [{ catalogVendorId: "mi", number: "200" }], locationRef: "A9", line: line() }),
      ],
      AREAS,
      LOCATIONS,
      MAPS,
      { rowOrder: "catalog" }
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.catalog),
      ["Mi·PL 200", "Mi·PL 300"]
    );
  });

  it("sums each division's figures and counts the rows without one", () => {
    const list = buildPackingList(
      [
        copy({ line: line({ group: "Poland", value: value(12.5) }) }),
        copy({ line: line({ group: "Poland", value: value(2.5) }) }),
        copy({ line: line({ group: "Poland", value: null }) }),
      ],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "group" }
    );
    assert.equal(list.groups[0].value, 15);
    // Counted, never summed as zero: a total that swallowed the priceless line would be one nobody
    // could reproduce.
    assert.equal(list.groups[0].valueMissing, 1);
    assert.equal(list.totalValue, 15);
    assert.equal(list.valueMissing, 1);
    assert.equal(list.currency, "EUR");
  });

  it("reports no currency for a sheet that carries no figures", () => {
    const list = buildPackingList([copy({ line: line() })], AREAS, LOCATIONS, MAPS);
    assert.equal(list.currency, null);
    assert.equal(list.totalValue, 0);
  });

  it("counts a ticked line toward the division's packed count", () => {
    const list = buildPackingList(
      [copy({ packed: true, line: line({ verdict: "fulfilled" }) }), copy({ line: line() })],
      AREAS,
      LOCATIONS,
      MAPS
    );
    assert.equal(list.packedCopies, 1);
    assert.equal(list.groups[0].packedCount, 1);
  });

  it("carries the line onto the row it stands for", () => {
    const subject = line({ verdict: "withdrawn", verdictLabel: "I withdrew it", note: "Gum toned" });
    const list = buildPackingList([copy({ line: subject })], AREAS, LOCATIONS, MAPS);
    assert.deepEqual(list.groups[0].rows[0].line, subject);
  });

  it("carries the full location path on the row, for a sheet divided by something else", () => {
    const list = buildPackingList(
      [copy({ line: line() })],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "group" }
    );
    assert.equal(list.groups[0].rows[0].location, "Szafa 1 › Klaser A");
  });
});

// ── Free extras (#2408) ───────────────────────────────────────────────────────

describe("buildPackingList with free extras", () => {
  it("marks a free extra's row beside the sold copies of the same stamp", () => {
    const list = buildPackingList(
      [copy({}), copy({ freeExtra: true }), copy({})],
      AREAS,
      LOCATIONS,
      MAPS
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.freeExtra),
      [false, true, false]
    );
  });

  it("reads a copy without the flag — a trade's give line — as not free", () => {
    const list = buildPackingList([copy({})], AREAS, LOCATIONS, MAPS);
    assert.equal(list.groups[0].rows[0].freeExtra, false);
  });
});

// ── Missing copies (#3162) ────────────────────────────────────────────────────

describe("buildPackingList with a copy found missing", () => {
  it("marks the missing copy's row, and only it", () => {
    const list = buildPackingList([copy({}), copy({ missing: true })], AREAS, LOCATIONS, MAPS);
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.missing),
      [false, true]
    );
  });

  it("reads a copy without the flag — a trade's give line — as not missing", () => {
    const list = buildPackingList([copy({})], AREAS, LOCATIONS, MAPS);
    assert.equal(list.groups[0].rows[0].missing, false);
  });
});

// ── A sale divided by sold set (#2187) ────────────────────────────────────────

function soldSet(position: number, over: Partial<PackingSet> = {}): PackingSet {
  return {
    id: `set-${position}`,
    title: `Set ${position}`,
    numbers: null,
    onNoOffer: false,
    freeExtra: false,
    price: "10.00 PLN",
    position,
    ...over,
  };
}

describe("buildPackingList by sold set", () => {
  it("makes one division per set, in the caller's order, carrying the set", () => {
    const first = soldSet(0, { title: "Chopin pair" });
    const second = soldSet(1, { title: "Composers lot", onNoOffer: true });
    const list = buildPackingList(
      [copy({ set: second }), copy({ set: first }), copy({ set: second })],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "set" }
    );
    assert.deepEqual(
      list.groups.map((g) => g.location),
      ["Chopin pair", "Composers lot"]
    );
    assert.deepEqual(list.groups[1].set, second);
    assert.equal(list.groups[1].copyCount, 2);
  });

  it("orders a set's copies by location, then ref, unfiled last", () => {
    const set = soldSet(0);
    const list = buildPackingList(
      [
        copy({ set, stampId: "a", locationId: null, locationRef: null }),
        copy({ set, stampId: "b", locationId: "pudlo", locationRef: "A1" }),
        copy({ set, stampId: "c", locationId: "klaser", locationRef: "A20" }),
        copy({ set, stampId: "d", locationId: "klaser", locationRef: "A3" }),
      ],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "set" }
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => [r.location, r.locationRef]),
      [
        ["Pudło 2", "A1"],
        ["Szafa 1 › Klaser A", "A3"],
        ["Szafa 1 › Klaser A", "A20"],
        [null, null],
      ]
    );
  });

  it("lists identical copies one row each, each in its own set", () => {
    const first = soldSet(0);
    const second = soldSet(1);
    const list = buildPackingList(
      [copy({ set: first }), copy({ set: first }), copy({ set: second })],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "set" }
    );
    assert.deepEqual(
      list.groups.map((g) => g.rows.length),
      [2, 1]
    );
  });

  it("keeps one ref in two locations apart inside a set", () => {
    const set = soldSet(0);
    const list = buildPackingList(
      [copy({ set, locationId: "klaser" }), copy({ set, locationId: "pudlo" })],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "set" }
    );
    assert.equal(list.groups[0].rows.length, 2);
  });

  it("puts a copy on no set in a trailing division", () => {
    const list = buildPackingList(
      [copy({ set: null }), copy({ set: soldSet(3), stampId: "x" })],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "set" }
    );
    assert.deepEqual(
      list.groups.map((g) => g.location),
      ["Set 3", NO_GROUP_LABEL]
    );
    assert.equal(list.groups[1].set, null);
  });

  it("leaves the set off every division of a sheet by location", () => {
    const list = buildPackingList([copy({ set: soldSet(0) })], AREAS, LOCATIONS, MAPS);
    assert.equal(list.groups[0].set, null);
  });
});

describe("buildPackingList undivided, free extras apart, row orders (#2834)", () => {
  const SET_A: PackingSet = {
    id: "a",
    title: "#1 · Set A",
    numbers: null,
    onNoOffer: false,
    freeExtra: false,
    price: "10.00 PLN",
    position: 0,
  };
  const FREE: PackingSet = { ...SET_A, id: "free", title: "Free extras", freeExtra: true, price: "free", position: 1 };

  function parcel(): PackingCopy[] {
    return [
      copy({ locationId: "pudlo", locationRef: "B1", set: SET_A }),
      copy({ locationId: "klaser", locationRef: "A2", set: SET_A, freeExtra: true }),
      copy({ locationId: "klaser", locationRef: "A1", set: SET_A }),
      copy({ locationId: null, locationRef: null, set: SET_A }),
    ];
  }

  it("prints one section holding every copy, read by location then ref", () => {
    const list = buildPackingList(parcel(), AREAS, LOCATIONS, MAPS, { grouping: "none" });
    assert.deepEqual(
      list.groups.map((g) => g.location),
      [ALL_COPIES_LABEL]
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.locationRef),
      ["B1", "A1", "A2", null]
    );
    assert.equal(list.totalCopies, 4);
  });

  for (const grouping of ["location", "set", "none"] as const) {
    it(`puts the free extras in their own last section when divided by ${grouping}`, () => {
      const copies = parcel().map((c) => (c.freeExtra ? { ...c, set: FREE } : c));
      const list = buildPackingList(copies, AREAS, LOCATIONS, MAPS, { grouping, freeExtrasApart: true });
      const last = list.groups[list.groups.length - 1];
      assert.equal(last.key, FREE_EXTRAS_KEY);
      assert.equal(last.location, FREE_EXTRAS_LABEL);
      assert.deepEqual(
        last.rows.map((r) => r.locationRef),
        ["A2"]
      );
      assert.ok(list.groups.slice(0, -1).every((g) => g.rows.every((r) => !r.freeExtra)));
      assert.equal(list.totalCopies, 4);
    });
  }

  it("mixes the free extras in where they are not asked apart", () => {
    const list = buildPackingList(parcel(), AREAS, LOCATIONS, MAPS, { grouping: "none" });
    assert.equal(list.groups.length, 1);
    assert.ok(list.groups[0].rows.some((r) => r.freeExtra));
  });

  it("re-orders every section's rows by catalogue number, sections untouched", () => {
    const list = buildPackingList(
      [
        copy({ catalogNumbers: [{ catalogVendorId: "mi", number: "300" }], locationRef: "A1" }),
        copy({ catalogNumbers: [{ catalogVendorId: "mi", number: "20" }], locationRef: "A2" }),
        copy({ catalogNumbers: [{ catalogVendorId: "mi", number: "100" }], locationRef: "A3", freeExtra: true }),
        copy({ catalogNumbers: [{ catalogVendorId: "mi", number: "5" }], locationRef: "A4", freeExtra: true }),
      ],
      AREAS,
      LOCATIONS,
      MAPS,
      { freeExtrasApart: true }
    );
    const sorted = sortPackingList(list, "catalog");
    assert.deepEqual(
      sorted.groups.map((g) => g.rows.map((r) => r.catalog)),
      [
        ["Mi·PL 20", "Mi·PL 300"],
        ["Mi·PL 5", "Mi·PL 100"],
      ]
    );
    assert.deepEqual(
      sorted.groups.map((g) => g.key),
      list.groups.map((g) => g.key)
    );
    // The list it was given is left as it was.
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.catalog),
      ["Mi·PL 300", "Mi·PL 20"]
    );
  });

  describe("on a sheet by set, places the sets by their first row (#3621)", () => {
    const numbered = (number: string, over: Parameters<typeof copy>[0]) =>
      copy({ catalogNumbers: [{ catalogVendorId: "mi", number }], ...over });
    const early = soldSet(0);
    const late = soldSet(1);
    const list = buildPackingList(
      [
        numbered("1589", { set: early, locationId: "pudlo", locationRef: "A1", issuedYear: 1960, itemNo: 10 }),
        numbered("1410", { set: early, locationId: "klaser", locationRef: "A9", issuedYear: 1970, itemNo: 40 }),
        numbered("1418", { set: late, locationId: "pudlo", locationRef: "A5", issuedYear: 1955, itemNo: 30 }),
        numbered("1409", { set: late, locationId: "klaser", locationRef: "A8", issuedYear: 1965, itemNo: 20 }),
        numbered("1", { set: null, locationId: "pudlo", locationRef: "A0", issuedYear: 1900, itemNo: 2 }),
        numbered("2", { freeExtra: true, locationId: "pudlo", locationRef: "A0", issuedYear: 1900, itemNo: 1 }),
      ],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "set", freeExtrasApart: true }
    );
    const trailing = ["__none__", FREE_EXTRAS_KEY];

    for (const [order, sets] of [
      ["ref", [early.id, late.id]],
      ["catalog", [late.id, early.id]],
      ["issueDate", [late.id, early.id]],
      ["itemNo", [early.id, late.id]],
    ] as const) {
      it(`by ${order}, sets whole, copies on no set and free extras last`, () => {
        const sorted = sortPackingList(list, order);
        assert.deepEqual(
          sorted.groups.map((g) => g.key),
          [...sets, ...trailing]
        );
        assert.deepEqual(
          sorted.groups.map((g) => g.rows.length),
          [2, 2, 1, 1]
        );
      });
    }

    it("leaves the sheet it was given in the sale's order", () => {
      assert.deepEqual(
        list.groups.map((g) => g.key),
        [early.id, late.id, ...trailing]
      );
    });
  });

  it("orders by issue date, year then month then day, unknown last", () => {
    const list = buildPackingList(
      [
        copy({ issuedYear: null, issuedMonth: null, issuedDay: null }),
        copy({ issuedYear: 1930, issuedMonth: 5, issuedDay: 2 }),
        copy({ issuedYear: 1930, issuedMonth: null, issuedDay: null }),
        copy({ issuedYear: 1928, issuedMonth: 12, issuedDay: 1 }),
        copy({ issuedYear: 1930, issuedMonth: 5, issuedDay: 1 }),
      ],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "none", rowOrder: "issueDate" }
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => [r.issued.year, r.issued.month, r.issued.day]),
      [
        [1928, 12, 1],
        [1930, 5, 1],
        [1930, 5, 2],
        [1930, null, null],
        [null, null, null],
      ]
    );
  });

  it("orders by series name, none last, then by issue date", () => {
    const list = buildPackingList(
      [
        copy({ issueName: null, issuedYear: 1900 }),
        copy({ issueName: "Kings", issuedYear: 1935 }),
        copy({ issueName: "Composers", issuedYear: 1960 }),
        copy({ issueName: "Kings", issuedYear: 1925 }),
      ],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "none", rowOrder: "series" }
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => `${r.issueName ?? "-"} ${r.issued.year}`),
      ["Composers 1960", "Kings 1925", "Kings 1935", "- 1900"]
    );
  });

  it("orders by copy number", () => {
    const list = buildPackingList(
      [copy({ itemNo: 900, locationRef: "A1" }), copy({ itemNo: 12, locationRef: "A9" })],
      AREAS,
      LOCATIONS,
      MAPS,
      { rowOrder: "itemNo" }
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.itemNo),
      [12, 900]
    );
  });

  it("reads a stored order back, the walk for anything unknown", () => {
    assert.equal(parsePackingRowOrder("series"), "series");
    assert.equal(parsePackingRowOrder("bogus"), "ref");
    assert.equal(parsePackingRowOrder(null), "ref");
  });
});

describe("buildPackingList by card, and as packed (#3719)", () => {
  const card = (position: number, name = `Card ${position}`) => ({ id: `card-${position}`, name, position });
  const on = (itemNo: number, position: number, packedSeq: number, over: Partial<PackingCopy> = {}) =>
    ({ ...copy({}), itemNo, packed: true, card: card(position), packedSeq, ...over });
  const build = (copies: PackingCopy[]) => buildPackingList(copies, AREAS, LOCATIONS, MAPS, { grouping: "card" });
  const read = (list: ReturnType<typeof build>) =>
    list.groups.map((g) => [g.location, g.rows.map((r) => r.itemNo)] as const);

  it("prints the cards as they were started, then what is on none, then what is not in the parcel", () => {
    const list = build([
      { ...copy({}), itemNo: 1, missing: true },
      { ...copy({}), itemNo: 2, packed: true },
      on(3, 10, 4),
      on(4, 2, 1),
      { ...copy({}), itemNo: 5, damaged: true },
      { ...copy({}), itemNo: 6 },
    ]);
    assert.deepEqual(
      read(list).map(([title, nos]) => [title, [...nos].sort()]),
      [["Card 2", [4]], ["Card 10", [3]], [NOT_ON_A_CARD_LABEL, [2, 6]], [LEFT_OUT_LABEL, [1, 5]]]
    );
    const out = list.groups.at(-1)!.rows;
    assert.deepEqual(out.map((r) => [r.itemNo, r.missing, r.damaged]).sort(), [[1, true, false], [5, false, true]]);
    assert.equal(list.totalCopies, 6);
    assert.equal(list.packedCopies, 3);
  });

  it("keeps a free extra on the card it lies on, marked as one", () => {
    const list = build([on(1, 1, 2, { freeExtra: true }), on(2, 1, 1)]);
    assert.equal(list.groups.length, 1);
    assert.deepEqual(list.groups[0].rows.map((r) => [r.itemNo, r.freeExtra]).sort(), [[1, true], [2, false]]);
  });

  it("reads a card in the order it was packed, and leaves the cards where they are", () => {
    const list = sortPackingList(build([on(1, 1, 5), on(2, 1, 4), on(3, 2, 1), on(4, 1, 6)]), "packed");
    assert.deepEqual(read(list), [["Card 1", [2, 1, 4]], ["Card 2", [3]]]);
  });

  it("puts copies packed in no order after the ones that have one, by the walk", () => {
    const undivided = buildPackingList(
      [
        { ...copy({}), itemNo: 1, locationId: "klaser", locationRef: "A10" },
        { ...copy({}), itemNo: 2, locationId: "klaser", locationRef: "A9" },
        on(3, 1, 2),
        on(4, 1, 1),
      ],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "none" }
    );
    assert.deepEqual(read(sortPackingList(undivided, "packed"))[0][1], [4, 3, 2, 1]);
    assert.equal(parsePackingRowOrder("packed"), "packed");
  });
});

describe("packingSetOrder", () => {
  it("keeps the sale's line order, with an offer's sets one after another", () => {
    const order = packingSetOrder([
      { id: "a", offerId: "o1" },
      { id: "b", offerId: "o2" },
      { id: "c", offerId: null },
      { id: "d", offerId: "o1" },
      { id: "e", offerId: null },
    ]);
    assert.deepEqual(
      [...order.entries()].sort((x, y) => x[1] - y[1]).map(([id]) => id),
      ["a", "d", "b", "c", "e"]
    );
  });
});

// ── Location codes and their legend (#2192, #2235) ─────────────────────────────

describe("buildPackingList printing location codes", () => {
  it("heads each location's section with its code, in the paths' shelf order", () => {
    const list = buildPackingList(
      [copy({ locationId: null, locationRef: null }), copy({ locationId: "pudlo" }), copy({ locationId: "klaser" })],
      AREAS,
      LOCATIONS,
      MAPS,
      { locationLabel: "code" }
    );
    assert.deepEqual(
      list.groups.map((g) => g.location),
      ["ZZ", "S1.AA", NO_LOCATION_LABEL]
    );
    assert.equal(list.groups[1].rows[0].location, "S1.AA");
    assert.equal(list.groups[1].rows[0].locationPath, "Szafa 1 › Klaser A");
  });

  it("prints codes in a set's rows, still ordered by path", () => {
    const set = soldSet(0);
    const list = buildPackingList(
      [
        copy({ set, stampId: "a", locationId: null, locationRef: null }),
        copy({ set, stampId: "b", locationId: "pudlo", locationRef: "A1" }),
        copy({ set, stampId: "c", locationId: "klaser", locationRef: "A2" }),
      ],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "set", locationLabel: "code" }
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.location),
      ["ZZ", "S1.AA", null]
    );
  });

  it("prints paths unless asked for codes", () => {
    const list = buildPackingList([copy({ locationId: "klaser" })], AREAS, LOCATIONS, MAPS);
    assert.equal(list.groups[0].location, "Szafa 1 › Klaser A");
  });
});

describe("packingLocationLegend", () => {
  it("lists each location on the sheet once, code beside path, in shelf order", () => {
    const legend = packingLocationLegend(
      [
        copy({ locationId: "pudlo" }),
        copy({ locationId: null }),
        copy({ locationId: "klaser" }),
        copy({ locationId: "pudlo" }),
      ],
      LOCATIONS
    );
    assert.deepEqual(legend, [
      { code: "ZZ", path: "Pudło 2" },
      { code: "S1.AA", path: "Szafa 1 › Klaser A" },
    ]);
  });

  it("is empty for a sheet of unfiled copies", () => {
    assert.deepEqual(packingLocationLegend([copy({ locationId: null })], LOCATIONS), []);
  });
});

describe("buildPackingList — issue format (#2444)", () => {
  const SHEET = { id: "if-bl", name: "Souvenir sheet", abbreviation: "Bl", color: "indigo" };

  it("carries the stamp's issue format abbreviation and name on the row", () => {
    const list = buildPackingList([copy({ issueFormat: SHEET })], AREAS, LOCATIONS, MAPS);
    const [row] = list.groups[0].rows;
    assert.equal(row.issueFormat, "Bl");
    assert.equal(row.issueFormatName, "Souvenir sheet");
  });

  it("leaves an ordinary stamp's row without one", () => {
    const list = buildPackingList(
      [copy({ issueFormat: null }), copy({ stampId: "s2" })],
      AREAS,
      LOCATIONS,
      MAPS
    );
    for (const row of list.groups[0].rows) {
      assert.equal(row.issueFormat, null);
      assert.equal(row.issueFormatName, null);
    }
  });

  it("prints each copy's own issue format, one row per copy", () => {
    const list = buildPackingList(
      [
        copy({ stampId: "sheet", issueFormat: SHEET }),
        copy({
          stampId: "ex",
          issueFormat: { id: "if-exbl", name: "Stamp from a souvenir sheet", abbreviation: "exBl", color: null },
        }),
        copy({ stampId: "sheet", issueFormat: SHEET }),
      ],
      AREAS,
      LOCATIONS,
      MAPS
    );
    const formats = list.groups[0].rows.map((r) => r.issueFormat);
    assert.deepEqual(formats.sort(), ["Bl", "Bl", "exBl"]);
  });
});

// ── The buyer's order summary (#2512): every copy its own row, in the order given ──

describe("buildPackingList for the order summary", () => {
  it("prints identical copies as separate rows", () => {
    const set = soldSet(0);
    const list = buildPackingList([copy({ set }), copy({ set }), copy({ set })], AREAS, LOCATIONS, MAPS, {
      grouping: "set",
    });
    assert.equal(list.groups[0].rows.length, 3);
    assert.equal(list.groups[0].copyCount, 3);
  });

  it("keeps the order the copies came in", () => {
    const set = soldSet(0);
    const list = buildPackingList(
      [
        copy({ set, stampId: "c", locationId: "klaser", locationRef: "A20" }),
        copy({ set, stampId: "a", locationId: null, locationRef: null }),
        copy({ set, stampId: "b", locationId: "pudlo", locationRef: "A1" }),
      ],
      AREAS,
      LOCATIONS,
      MAPS,
      { grouping: "set", rowOrder: "given" }
    );
    assert.deepEqual(
      list.groups[0].rows.map((r) => r.locationRef),
      ["A20", null, "A1"]
    );
  });
});

describe("countPackingFormats (#3732)", () => {
  it("counts what is left as the summary would, from each copy's own place", () => {
    const copies = [
      { issueFormat: { id: "bl", name: "Souvenir sheet", abbreviation: "Bl" } },
      { issueFormat: null },
      { formatId: "cover" },
      { issueFormat: { id: "bl", name: "Souvenir sheet", abbreviation: "Bl" } },
    ];
    const order = ["bl"];
    const kinds = new Map([["cover", "on_cover" as const]]);
    const places = copies.map((c) => packingFormatPlace(c, order, kinds));
    assert.deepEqual(countPackingFormats(places), packingFormatSummary(copies, order, kinds));
    assert.deepEqual(
      countPackingFormats(places.slice(1)).lines.map((l) => [l.label, l.count]),
      [["Stamps", 1], ["Souvenir sheet", 1], ["Covers", 1]]
    );
    assert.deepEqual(countPackingFormats([]), { lines: [], total: 0 });
  });
});

describe("packingFormatSummary (#2571)", () => {
  const BL = { id: "bl", name: "Souvenir sheet", abbreviation: "Bl" };
  const HBL = { id: "hbl", name: "Booklet pane", abbreviation: "HBl" };
  const FDC = { id: "fdc", name: "FDC", abbreviation: "FDC" };
  // The dictionary's own order: the booklet pane is listed before the souvenir sheet.
  const ORDER = ["hbl", "bl", "fdc"];
  const KINDS = new Map([
    ["cover", "on_cover" as const],
    ["fragment", "on_piece" as const],
    ["block4", null],
  ]);
  const times = <T,>(n: number, value: T): T[] => Array.from({ length: n }, () => value);

  it("counts 48 stamps, 6 souvenir sheets and 4 covers as 58 pieces", () => {
    const summary = packingFormatSummary(
      [
        ...times(4, { formatId: "cover", multiStamp: true }),
        ...times(6, { issueFormat: BL }),
        ...times(48, { issueFormat: null }),
      ],
      ORDER,
      KINDS
    );
    assert.deepEqual(
      summary.lines.map((l) => [l.label, l.abbreviation, l.count]),
      [
        ["Stamps", null, 48],
        ["Souvenir sheet", "Bl", 6],
        ["Covers", null, 4],
      ]
    );
    assert.equal(summary.total, 58);
  });

  it("lists the formats in the dictionary's order, stamps first and the pieces last", () => {
    const summary = packingFormatSummary(
      [
        { formatId: "fragment" },
        { formatId: "block4", multiStamp: true },
        { formatId: "cover" },
        { issueFormat: BL },
        { issueFormat: HBL },
        {},
      ],
      ORDER,
      KINDS
    );
    assert.deepEqual(
      summary.lines.map((l) => l.label),
      ["Stamps", "Booklet pane", "Souvenir sheet", "Covers", "Fragments", "Pieces"]
    );
  });

  it("counts a piece by its kind, never by the issue format of a stamp on it", () => {
    const summary = packingFormatSummary(
      [{ formatId: "cover", issueFormat: BL }, { formatId: "fragment", issueFormat: BL }],
      ORDER,
      KINDS
    );
    assert.deepEqual(
      summary.lines.map((l) => [l.label, l.count]),
      [
        ["Covers", 1],
        ["Fragments", 1],
      ]
    );
  });

  it("counts a copy in a format of no kind by its stamp", () => {
    const summary = packingFormatSummary([{ formatId: "block4", issueFormat: BL }], ORDER, KINDS);
    assert.deepEqual(
      summary.lines.map((l) => l.label),
      ["Souvenir sheet"]
    );
  });

  it("leaves out an abbreviation that only repeats the name", () => {
    const summary = packingFormatSummary([{ issueFormat: FDC }], ORDER, KINDS);
    assert.equal(summary.lines[0].abbreviation, null);
  });

  it("counts every copy, as the sheet's rows do", () => {
    const copies = times(5, copy({ issueFormat: { ...BL, color: null } }));
    const list = buildPackingList(copies, AREAS, LOCATIONS, MAPS);
    assert.equal(list.groups[0].rows.length, 5);
    const summary = packingFormatSummary(copies, ORDER, KINDS);
    assert.deepEqual(
      summary.lines.map((l) => [l.label, l.count]),
      [["Souvenir sheet", 5]]
    );
    assert.equal(summary.total, list.totalCopies);
  });
});

// ── A sale's Copies line (#2573) ─────────────────────────────────────────────

describe("salePackingCopiesLabel", () => {
  it("writes the total first and its parts in brackets, adding up to it", () => {
    assert.equal(salePackingCopiesLabel(61, 14, 5), "61 (56 in 14 sold sets + 5 free extras)");
  });

  it("reads as before for a sale with no free extras", () => {
    assert.equal(salePackingCopiesLabel(61, 14, 0), "61 in 14 sold sets");
  });

  it("speaks of one set and one extra in the singular", () => {
    assert.equal(salePackingCopiesLabel(3, 1, 1), "3 (2 in 1 sold set + 1 free extra)");
    assert.equal(salePackingCopiesLabel(1, 1, 0), "1 in 1 sold set");
  });
});

// ── Other copies of the same stamp on one ref (#3383) ────────────────────────

describe("buildPackingList — look-alike copies on a ref (#3383)", () => {
  const rowsOf = (list: ReturnType<typeof buildPackingList>) => list.groups.flatMap((g) => g.rows);

  it("carries each copy's look-alikes onto its row, none where it has none", () => {
    const list = buildPackingList(
      [copy({ itemNo: 789, lookAlikes: [456] }), copy({ itemNo: 790 })],
      AREAS,
      LOCATIONS,
      MAPS
    );
    assert.deepEqual(
      rowsOf(list).map((r) => [r.itemNo, r.lookAlikes]),
      [
        [789, [456]],
        [790, []],
      ]
    );
  });

  it("lists the marked lines in sheet order: spot, stamp, the copy to pack and the copies to leave", () => {
    const list = buildPackingList(
      [
        copy({ itemNo: 789, lookAlikes: [456, 457] }),
        copy({ itemNo: 790, catalogNumbers: [{ catalogVendorId: "mi", number: "201" }] }),
        copy({ itemNo: 791, locationRef: null, lookAlikes: [1] }),
      ],
      AREAS,
      LOCATIONS,
      MAPS,
      { locationLabel: "code" }
    );
    assert.deepEqual(packingLookAlikeLines(list), [
      { location: "S1.AA", ref: "A10", catalog: "Mi·PL 200", itemNo: 789, lookAlikes: [456, 457] },
    ]);
  });
});
