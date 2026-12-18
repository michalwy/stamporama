import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_SORT_SESSION,
  afterSortStore,
  currentSortId,
  describeTilePlace,
  orderSortQueue,
  parseStoredSortMode,
  pendingSortIds,
  placeCurrent,
  reconcileSortSession,
  revisitSkipped,
  skipCurrent,
  stepBack,
  summarizeSortLog,
  takeSortId,
  tilePlace,
  unpileSortId,
  sortStartChoices,
  type SortCard,
  type SortQueueEntry,
} from "../../src/lib/sort-mode";
import { catalogSortKeyOf } from "../../src/lib/catalog-sort-key";

const P = "purchase-1";

function entry(
  id: string,
  batchNo?: number,
  tilePosition?: number,
  purchaseId = P,
): SortQueueEntry {
  return {
    id,
    scan:
      batchNo === undefined
        ? null
        : {
            tilePurchaseId: purchaseId,
            batchNo,
            tilePosition: tilePosition ?? 0,
            tileId: `t-${id}`,
          },
  };
}

describe("orderSortQueue (#3024)", () => {
  // Identification order: the order the copies arrive in (the sort screen's *Order added*).
  const queue = [
    entry("a", 2, 3),
    entry("b", 1, 5),
    entry("loose"),
    entry("c", 2, 0),
    entry("other", 1, 0, "purchase-0"),
    entry("d", 1, 1),
  ];

  it("keeps the identification order as it came", () => {
    assert.deepEqual(
      orderSortQueue(queue, "identification", P).map((e) => e.id),
      ["a", "b", "loose", "c", "other", "d"],
    );
  });

  it("orders by card, then tile; this order's cards first, copies with no tile last", () => {
    assert.deepEqual(
      orderSortQueue(queue, "card", P).map((e) => e.id),
      ["d", "b", "c", "a", "other", "loose"],
    );
  });
});

describe("orderSortQueue: Catalogue number (#3295)", () => {
  const queue = [
    entry("x"),
    entry("b1501"),
    entry("a1500a"),
    entry("nonum"),
    entry("noarea"),
    entry("a1500"),
    entry("b0"),
  ];
  const catalogue = {
    a1500a: { areaRank: 1, sortKey: catalogSortKeyOf("1500a") },
    a1500: { areaRank: 1, sortKey: catalogSortKeyOf("1500") },
    b1501: { areaRank: 1, sortKey: catalogSortKeyOf("1501") },
    nonum: { areaRank: 1, sortKey: null },
    b0: { areaRank: 0, sortKey: catalogSortKeyOf("9000") },
    noarea: { areaRank: null, sortKey: catalogSortKeyOf("1") },
  };

  it("orders by area first, then the catalogue number read naturally; blanks last", () => {
    assert.deepEqual(
      orderSortQueue(queue, "catalogue", P, catalogue).map((e) => e.id),
      ["b0", "a1500", "a1500a", "b1501", "nonum", "noarea", "x"],
    );
  });

  it("is remembered as a stored order", () => {
    assert.equal(
      parseStoredSortMode(JSON.stringify({ order: "catalogue" })).order,
      "catalogue",
    );
    assert.equal(
      parseStoredSortMode(JSON.stringify({ order: "bogus" })).order,
      "card",
    );
  });
});

function box(x: number, y: number, w = 100, h = 80) {
  return { x, y, w, h };
}

const card: SortCard = {
  key: `${P}:1`,
  purchaseId: P,
  batchNo: 1,
  label: "Card 1",
  width: 400,
  height: 300,
  tiles: [
    { id: "t0", position: 0, box: box(0, 0), itemId: null, status: "stored" },
    { id: "t1", position: 1, box: box(120, 5), itemId: null, status: "other" },
    { id: "t2", position: 2, box: box(240, 0), itemId: null, status: "other" },
    { id: "t3", position: 3, box: box(0, 120), itemId: null, status: "other" },
    {
      id: "t4",
      position: 4,
      box: box(120, 118),
      itemId: null,
      status: "other",
    },
    { id: "t5", position: 5, box: null, itemId: null, status: "other" },
  ],
};

describe("tilePlace / describeTilePlace (#3024)", () => {
  it("names the strip and the place in it, as the numbering reads them", () => {
    assert.deepEqual(tilePlace(card, "t1"), {
      row: 1,
      rows: 2,
      column: 2,
      columns: 3,
    });
    assert.deepEqual(tilePlace(card, "t3"), {
      row: 2,
      rows: 2,
      column: 1,
      columns: 2,
    });
    assert.equal(
      describeTilePlace(tilePlace(card, "t0")!),
      "row 1, 1st from the left",
    );
    assert.equal(
      describeTilePlace(tilePlace(card, "t4")!),
      "row 2, 2nd from the left",
    );
  });

  it("reads the last of a longer row from the right", () => {
    assert.equal(
      describeTilePlace(tilePlace(card, "t2")!),
      "row 1, last on the right",
    );
  });

  it("has no place for a tile without a box, or one not on the card", () => {
    assert.equal(tilePlace(card, "t5"), null);
    assert.equal(tilePlace(card, "nope"), null);
  });

  it("counts 11th to 13th as th", () => {
    assert.equal(
      describeTilePlace({ row: 1, rows: 1, column: 12, columns: 20 }),
      "row 1, 12th from the left",
    );
    assert.equal(
      describeTilePlace({ row: 1, rows: 1, column: 22, columns: 30 }),
      "row 1, 22nd from the left",
    );
  });
});

describe("the sort session (#3024)", () => {
  const q = ["a", "b", "c", "d"];

  it("places the copy on screen onto the pile and moves on", () => {
    let s = placeCurrent(q, EMPTY_SORT_SESSION);
    s = placeCurrent(q, s);
    assert.deepEqual(s.pile, ["a", "b"]);
    assert.equal(currentSortId(q, s), "c");
    assert.deepEqual(pendingSortIds(q, s), ["c", "d"]);
  });

  it("brings skipped copies back only at the end of the round", () => {
    let s = skipCurrent(q, EMPTY_SORT_SESSION); // a
    s = placeCurrent(q, s); // b
    s = placeCurrent(q, s); // c
    s = placeCurrent(q, s); // d
    assert.equal(currentSortId(q, s), null);
    assert.deepEqual(s.skipped, ["a"]);
    s = revisitSkipped(s);
    assert.equal(currentSortId(q, s), "a");
    assert.deepEqual(s.skipped, []);
  });

  it("goes back one step at a time, undoing a place or a skip", () => {
    let s = placeCurrent(q, EMPTY_SORT_SESSION); // a
    s = skipCurrent(q, s); // b
    s = stepBack(s);
    assert.equal(currentSortId(q, s), "b");
    assert.deepEqual(s.skipped, []);
    s = stepBack(s);
    assert.equal(currentSortId(q, s), "a");
    assert.deepEqual(s.pile, []);
    assert.equal(stepBack(s), s);
  });

  it("takes a copy out of turn, then carries on in turn", () => {
    let s = takeSortId(q, EMPTY_SORT_SESSION, "c");
    assert.equal(currentSortId(q, s), "c");
    s = placeCurrent(q, s);
    assert.deepEqual(s.pile, ["c"]);
    assert.equal(currentSortId(q, s), "a");
  });

  it("takes a copy back off the pile onto the screen, or back to its turn", () => {
    let s = placeCurrent(q, placeCurrent(q, EMPTY_SORT_SESSION)); // a, b
    const taken = takeSortId(q, s, "a");
    assert.deepEqual(taken.pile, ["b"]);
    assert.equal(currentSortId(q, taken), "a");
    s = unpileSortId(s, "a");
    assert.deepEqual(s.pile, ["b"]);
    assert.equal(currentSortId(q, s), "a");
    assert.deepEqual(s.history, [{ kind: "place", id: "b" }]);
  });

  it("ignores a take of a copy the queue does not hold", () => {
    assert.equal(takeSortId(q, EMPTY_SORT_SESSION, "zz"), EMPTY_SORT_SESSION);
  });

  it("empties the pile of what was stored and keeps the skipped", () => {
    let s = skipCurrent(q, EMPTY_SORT_SESSION); // a
    s = placeCurrent(q, s); // b
    s = placeCurrent(q, s); // c
    s = afterSortStore(s, ["b", "c"]);
    assert.deepEqual(s.pile, []);
    assert.deepEqual(s.skipped, ["a"]);
    assert.deepEqual(s.history, [{ kind: "skip", id: "a" }]);
  });

  it("drops ids the queue no longer holds, and is a no-op when nothing changed", () => {
    const s = placeCurrent(q, skipCurrent(q, EMPTY_SORT_SESSION)); // skip a, place b
    assert.equal(reconcileSortSession(q, s), s);
    const r = reconcileSortSession(["a", "c", "d"], s);
    assert.deepEqual(r.pile, []);
    assert.deepEqual(r.skipped, ["a"]);
    assert.deepEqual(r.history, [{ kind: "skip", id: "a" }]);
  });
});

describe("parseStoredSortMode (#3024)", () => {
  it("reads back what was written", () => {
    const s = placeCurrent(["a", "b"], EMPTY_SORT_SESSION);
    const parsed = parseStoredSortMode(
      JSON.stringify({ order: "identification", session: s }),
    );
    assert.equal(parsed.order, "identification");
    assert.deepEqual(parsed.session, s);
  });

  it("reads nothing, junk or a stray shape as a fresh round in card order", () => {
    assert.deepEqual(parseStoredSortMode(null), {
      order: "card",
      session: EMPTY_SORT_SESSION,
      log: [],
    });
    assert.deepEqual(parseStoredSortMode("{nope"), {
      order: "card",
      session: EMPTY_SORT_SESSION,
      log: [],
    });
    const odd = parseStoredSortMode(
      JSON.stringify({
        order: "x",
        session: { pile: ["a", 3], history: [{ kind: "jump", id: "a" }] },
      }),
    );
    assert.deepEqual(odd, {
      order: "card",
      session: { pile: ["a"], skipped: [], history: [], current: null },
      log: [],
    });
  });

  it("keeps the session log and drops entries it cannot read (#3026)", () => {
    const log = [
      {
        at: "2026-12-12T00:41:00.000Z",
        locationId: "L1",
        ref: "S2-8-4",
        copies: [{ id: "a", photoId: "p1" }],
      },
      { at: 3, locationId: "L1", ref: "x", copies: [{ id: "b" }] },
      {
        at: "2026-12-12T00:50:00.000Z",
        locationId: "L2",
        copies: [{ id: "c" }, { nope: 1 }],
      },
      {
        at: "2026-12-12T00:51:00.000Z",
        locationId: "L2",
        ref: "A1",
        copies: [],
      },
    ];
    const parsed = parseStoredSortMode(
      JSON.stringify({ order: "card", session: EMPTY_SORT_SESSION, log }),
    );
    assert.deepEqual(parsed.log, [
      log[0],
      {
        at: "2026-12-12T00:50:00.000Z",
        locationId: "L2",
        ref: "",
        copies: [{ id: "c", photoId: null }],
      },
    ]);
  });
});

describe("summarizeSortLog (#3026)", () => {
  const c = (id: string) => ({ id, photoId: `p-${id}` });

  it("is empty for no log", () => {
    assert.deepEqual(summarizeSortLog([]), {
      startedAt: null,
      endedAt: null,
      stores: 0,
      count: 0,
      refCount: 0,
      locations: [],
    });
  });

  it("groups refs by location, in first-filed order, refs in reading order and blank last", () => {
    const sum = summarizeSortLog([
      { at: "t1", locationId: "S2", ref: "S2-8-10", copies: [c("a"), c("b")] },
      { at: "t2", locationId: "BOX", ref: "A147", copies: [c("c")] },
      { at: "t3", locationId: "S2", ref: "S2-8-9", copies: [c("d")] },
      { at: "t4", locationId: "S2", ref: "", copies: [c("e")] },
      { at: "t5", locationId: "S2", ref: "s2-8-10 ", copies: [c("f")] },
    ]);
    assert.equal(sum.startedAt, "t1");
    assert.equal(sum.endedAt, "t5");
    assert.equal(sum.stores, 5);
    assert.equal(sum.count, 6);
    assert.equal(sum.refCount, 4);
    assert.deepEqual(
      sum.locations.map((l) => [
        l.locationId,
        l.count,
        l.refs.map((r) => [r.ref, r.copies.map((x) => x.id)]),
      ]),
      [
        [
          "S2",
          5,
          [
            ["S2-8-9", ["d"]],
            ["S2-8-10", ["a", "b", "f"]],
            ["", ["e"]],
          ],
        ],
        ["BOX", 1, [["A147", ["c"]]]],
      ],
    );
  });

  it("counts a copy filed twice once, where it was filed last", () => {
    const sum = summarizeSortLog([
      { at: "t1", locationId: "S2", ref: "S2-1-1", copies: [c("a"), c("b")] },
      { at: "t2", locationId: "BOX", ref: "A1", copies: [c("a")] },
    ]);
    assert.equal(sum.count, 2);
    assert.deepEqual(
      sum.locations.map((l) => [
        l.locationId,
        l.refs.map((r) => [r.ref, r.copies.map((x) => x.id)]),
      ]),
      [
        ["S2", [["S2-1-1", ["b"]]]],
        ["BOX", [["A1", ["a"]]]],
      ],
    );
  });
});

describe("sortStartChoices (#3387)", () => {
  it("offers the next strip by default and the last one with its count", () => {
    const c = sortStartChoices({
      refs: [
        { ref: "S2-8-4", count: 20 },
        { ref: "S2-8-5", count: 12 },
      ],
      highest: "S2-8-5",
      suggestion: "S2-8-6",
    });
    assert.deepEqual(c, {
      next: { ref: "S2-8-6", count: 0 },
      last: { ref: "S2-8-5", count: 12 },
      initial: "next",
    });
  });

  it("falls back to the last strip when there is no next one", () => {
    const c = sortStartChoices({ refs: [{ ref: "7", count: 3 }], highest: "7", suggestion: null });
    assert.equal(c.next, null);
    assert.equal(c.initial, "last");
  });

  it("does not offer the same strip twice", () => {
    const c = sortStartChoices({ refs: [], highest: "a1", suggestion: "A1" });
    assert.equal(c.next, null);
    assert.deepEqual(c.last, { ref: "a1", count: 0 });
  });

  it("asks for a typed ref when the location uses none", () => {
    const c = sortStartChoices({ refs: [], highest: null, suggestion: null });
    assert.deepEqual(c, { next: null, last: null, initial: "other" });
  });
});
