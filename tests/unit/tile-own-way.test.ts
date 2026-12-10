import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  OWN_WAY_DISPOSITION,
  ownWaySummary,
  ownWaysConflict,
  parseTileOwnWays,
  tileOwnWays,
  type PieceWay,
} from "../../src/lib/tile-own-way";

// A piece going its own way in a multi-tile identification (#2969): the pure half.

describe("tileOwnWays", () => {
  it("lists only the pieces with a choice, in the order of the pieces", () => {
    const ways = new Map<string, PieceWay>([
      ["t3", { kind: "replaces", itemId: "old" }],
      ["t1", { kind: "collection" }],
    ]);
    assert.deepEqual(tileOwnWays(["t1", "t2", "t3"], ways), [
      { tileId: "t1", replacesItemId: null },
      { tileId: "t3", replacesItemId: "old" },
    ]);
  });

  it("drops a choice for a piece no longer in the pass", () => {
    const ways = new Map<string, PieceWay>([["gone", { kind: "collection" }]]);
    assert.deepEqual(tileOwnWays(["t1"], ways), []);
  });
});

describe("parseTileOwnWays", () => {
  it("reads what the dialog writes", () => {
    const raw = JSON.stringify([
      { tileId: "t1", replacesItemId: null },
      { tileId: "t2", replacesItemId: "old" },
    ]);
    assert.deepEqual(parseTileOwnWays(raw), [
      { tileId: "t1", replacesItemId: null },
      { tileId: "t2", replacesItemId: "old" },
    ]);
  });

  it("drops what is malformed rather than guessing", () => {
    assert.deepEqual(parseTileOwnWays(null), []);
    assert.deepEqual(parseTileOwnWays(""), []);
    assert.deepEqual(parseTileOwnWays("{not json"), []);
    assert.deepEqual(parseTileOwnWays(JSON.stringify({ tileId: "t1" })), []);
    assert.deepEqual(
      parseTileOwnWays(JSON.stringify([null, { tileId: "" }, { tileId: 3 }, { tileId: "t1", replacesItemId: "" }])),
      [{ tileId: "t1", replacesItemId: null }]
    );
  });
});

describe("ownWaysConflict", () => {
  it("accepts each tile of the pass named once", () => {
    assert.equal(
      ownWaysConflict(["t1", "t2"], [
        { tileId: "t1", replacesItemId: null },
        { tileId: "t2", replacesItemId: "old" },
      ]),
      null
    );
  });

  it("refuses a tile not in the pass, or one named twice", () => {
    assert.match(
      ownWaysConflict(["t1"], [{ tileId: "t9", replacesItemId: null }]) ?? "",
      /not being identified/
    );
    assert.match(
      ownWaysConflict(["t1"], [
        { tileId: "t1", replacesItemId: null },
        { tileId: "t1", replacesItemId: "old" },
      ]) ?? "",
      /two choices/
    );
  });
});

describe("ownWaySummary", () => {
  it("says nothing while every piece follows the form", () => {
    assert.equal(ownWaySummary(3, "for sale", 0, []), null);
  });

  it("counts the rest and the pieces going into the collection", () => {
    assert.equal(ownWaySummary(3, "for sale", 1, []), "2 for sale, 1 into the collection");
    assert.equal(
      ownWaySummary(3, "for sale", 1, ["#7120"]),
      "2 for sale, 1 into the collection, replacing #7120"
    );
    assert.equal(ownWaySummary(2, null, 1, []), "1 as the form says, 1 into the collection");
    assert.equal(ownWaySummary(2, "for sale", 2, ["#1", "#2"]), "2 into the collection, replacing #1, #2");
  });
});

it("a piece going its own way is in the collection and nowhere else", () => {
  assert.deepEqual(OWN_WAY_DISPOSITION, { inCollection: true, forSale: false, forTrade: false });
});
