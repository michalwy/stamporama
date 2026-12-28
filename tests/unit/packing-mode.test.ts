import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_PACKING_SESSION,
  formatPackingWalk,
  leaveSkippedPacking,
  orderPackingWalk,
  packingCardChoices,
  packingRound,
  parsePackingSession,
  parsePackingWalk,
  reconcilePackingSession,
  revisitSkippedPacking,
  settlePackingCopy,
  skipPackingCopy,
  takePackingCopy,
  type PackingRoundCopy,
  type PackingState,
  type PackingWalk,
  type PackingWalkFields,
} from "../../src/lib/packing-mode";

// Packing mode's order and round (#3718), as the owner decided them on 2026-12-28.

const copy = (itemNo: number, over: Partial<PackingWalkFields> = {}): PackingWalkFields => ({
  itemNo,
  lineId: `line-${itemNo}`,
  freeExtra: false,
  catalog: `Mi ${itemNo}`,
  condition: null,
  locationPath: null,
  locationRef: null,
  issueName: null,
  issued: { year: null, month: null, day: null },
  areaRank: null,
  catalogSortKey: null,
  ...over,
});

const walked = (copies: PackingWalkFields[], order: PackingWalk["order"], lotsTogether = false) =>
  orderPackingWalk(copies, { order, lotsTogether }).map((c) => c.itemNo);

describe("the order a sale is packed in", () => {
  it("walks the locations, then their refs, and leaves the unfiled for last", () => {
    const copies = [
      copy(1),
      copy(2, { locationPath: "Shelf B", locationRef: "1" }),
      copy(3, { locationPath: "Shelf A", locationRef: "10" }),
      copy(4, { locationPath: "Shelf A", locationRef: "2" }),
    ];
    assert.deepEqual(walked(copies, "location"), [4, 3, 2, 1]);
  });

  it("orders by area, then by the catalogue number as it reads", () => {
    const copies = [
      copy(1, { areaRank: 2, catalogSortKey: "0000000001" }),
      copy(2, { areaRank: 1, catalogSortKey: "0000000150" }),
      copy(3, { areaRank: 1, catalogSortKey: "0000000020" }),
      copy(4, { areaRank: null, catalogSortKey: "0000000001" }),
      copy(5, { areaRank: 1, catalogSortKey: null }),
    ];
    assert.deepEqual(walked(copies, "area"), [3, 2, 5, 1, 4]);
  });

  it("orders by series, issue date and copy number", () => {
    const copies = [
      copy(1, { issueName: "Zeppelin", issued: { year: 1920, month: null, day: null } }),
      copy(2, { issueName: "Airmail", issued: { year: 1935, month: null, day: null } }),
      copy(3, { issueName: "Airmail", issued: { year: 1925, month: null, day: null } }),
    ];
    assert.deepEqual(walked(copies, "series"), [3, 2, 1]);
    assert.deepEqual(walked(copies, "issueDate"), [1, 3, 2]);
    assert.deepEqual(walked([...copies].reverse(), "itemNo"), [1, 2, 3]);
  });

  it("keeps a sold set whole, placed by its first copy", () => {
    const copies = [
      copy(1, { lineId: "a" }),
      copy(2, { lineId: "b" }),
      copy(3, { lineId: "a" }),
      copy(4, { lineId: "b" }),
      copy(5, { lineId: "c" }),
    ];
    assert.deepEqual(walked(copies, "itemNo"), [1, 2, 3, 4, 5]);
    assert.deepEqual(walked(copies, "itemNo", true), [1, 3, 2, 4, 5]);
  });

  it("puts the free extras last under every order, lots together or not", () => {
    const copies = [
      copy(1, { freeExtra: true, lineId: "free" }),
      copy(2, { lineId: "a" }),
      copy(3, { freeExtra: true, lineId: "free" }),
      copy(4, { lineId: "a" }),
    ];
    for (const order of ["location", "area", "series", "issueDate", "itemNo"] as const) {
      assert.deepEqual(walked(copies, order), [2, 4, 1, 3], order);
      assert.deepEqual(walked(copies, order, true), [2, 4, 1, 3], `${order}, lots together`);
    }
  });

  it("is written on the sale and read back", () => {
    for (const lotsTogether of [true, false]) {
      const walk: PackingWalk = { order: "issueDate", lotsTogether };
      assert.deepEqual(parsePackingWalk(formatPackingWalk(walk)), walk);
    }
    for (const bad of [null, "", "shelf", "+lots"]) assert.equal(parsePackingWalk(bad), null);
  });
});

describe("the packing round", () => {
  const round = (states: Record<string, PackingState>): PackingRoundCopy[] =>
    Object.entries(states).map(([id, state]) => ({ id, state, freeExtra: id.startsWith("free") }));
  const shown = (r: ReturnType<typeof packingRound>) => (r.kind === "copy" ? r.id : r);

  it("shows the next copy to pack, passing over what is packed, missing or damaged", () => {
    const copies = round({ a: "packed", b: "missing", c: "damaged", d: "todo" });
    assert.equal(shown(packingRound(copies, EMPTY_PACKING_SESSION)), "d");
  });

  it("brings the skipped back after the other sold copies, before the free extras", () => {
    const copies = round({ a: "todo", b: "todo", free1: "todo" });
    let s = skipPackingCopy(EMPTY_PACKING_SESSION, "a");
    assert.equal(shown(packingRound(copies, s)), "b");
    const packedB = round({ a: "todo", b: "packed", free1: "todo" });
    s = settlePackingCopy(s, "b", "packed");
    assert.deepEqual(packingRound(packedB, s), { kind: "skipped", count: 1, extras: 1 });
    assert.equal(shown(packingRound(packedB, revisitSkippedPacking(s))), "a");
    assert.equal(shown(packingRound(packedB, leaveSkippedPacking(s, "extras"))), "free1");
  });

  it("asks once more at the end about what was left behind, and lets it be left", () => {
    const copies = round({ a: "todo", free1: "packed" });
    const s = leaveSkippedPacking(skipPackingCopy(EMPTY_PACKING_SESSION, "a"), "extras");
    assert.deepEqual(packingRound(copies, s), { kind: "skipped", count: 1, extras: 0 });
    assert.deepEqual(packingRound(copies, leaveSkippedPacking(s, "end")), { kind: "done", left: 1 });
  });

  it("does not ask about a skipped free extra while others are to come", () => {
    const copies = round({ a: "packed", free1: "todo", free2: "todo" });
    const s = skipPackingCopy(EMPTY_PACKING_SESSION, "free1");
    assert.equal(shown(packingRound(copies, s)), "free2");
  });

  it("is done when nothing is to pack", () => {
    assert.deepEqual(packingRound(round({ a: "packed", b: "missing" }), EMPTY_PACKING_SESSION), {
      kind: "done",
      left: 0,
    });
  });

  it("shows a copy taken out of turn, and follows the order again after it", () => {
    const copies = round({ a: "todo", b: "todo", c: "todo" });
    const s = takePackingCopy(EMPTY_PACKING_SESSION, "c");
    assert.equal(shown(packingRound(copies, s)), "c");
    const after = settlePackingCopy(s, "c", "packed");
    assert.equal(shown(packingRound(round({ a: "todo", b: "todo", c: "packed" }), after)), "a");
  });

  it("drops what the sale no longer says: undone elsewhere, packed elsewhere, taken off the sale", () => {
    let s = settlePackingCopy(EMPTY_PACKING_SESSION, "a", "packed");
    s = settlePackingCopy(s, "gone", "missing");
    s = skipPackingCopy(s, "b");
    s = skipPackingCopy(s, "c");
    const kept = reconcilePackingSession(round({ a: "todo", b: "packed", c: "todo" }), s);
    assert.deepEqual(kept.skipped, ["c"]);
    assert.deepEqual(kept.history, [{ kind: "skipped", id: "c" }]);
    const same = reconcilePackingSession(round({ c: "todo" }), kept);
    assert.equal(same, kept);
  });

  it("reads a stored round back, and starts afresh on anything else", () => {
    const s = skipPackingCopy(settlePackingCopy(EMPTY_PACKING_SESSION, "a", "damaged"), "b");
    assert.deepEqual(parsePackingSession(JSON.stringify(s)), s);
    for (const bad of [null, "", "{", "null", "[]", '{"skipped":1}']) {
      assert.deepEqual(parsePackingSession(bad), EMPTY_PACKING_SESSION, String(bad));
    }
  });
});

describe("what the next card can be", () => {
  const supplies = [
    { id: "bag", name: "Bag", available: 3 },
    { id: "card", name: "Card", available: 1 },
    { id: "gone", name: "Gone", available: 0 },
  ];

  it("offers what was used before, then a card of no supply, then the rest that is on hand", () => {
    assert.deepEqual(
      packingCardChoices(supplies, ["card", "gone", "card"]).map((c) => c.id),
      ["card", null, "bag"]
    );
  });

  it("keeps the supply of the card being changed, though none is left", () => {
    assert.deepEqual(
      packingCardChoices(supplies, [], "gone").map((c) => c.id),
      [null, "bag", "card", "gone"]
    );
  });
});
