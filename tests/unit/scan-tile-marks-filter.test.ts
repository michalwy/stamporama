import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  effectiveMarksFilter,
  isMarkedTile,
  marksFilterCounts,
  matchesMarksFilter,
  matchesTileFilter,
  parseMarksFilter,
  tilesInView,
  type FilterableTile,
} from "../../src/lib/scan-tile-filter";
import { batchBoxState, selectedInView, toggleBatch } from "../../src/lib/scan-tile-selection";
import { fillableTiles } from "../../src/lib/tile-mark-fill";
import { tileArrival } from "../../src/app/c/[collectionSlug]/scans/tile-arrival";

/**
 * The Marks filter on the card scans (#3004): every card's strip narrowed to the tiles still to be
 * marked, or to the marked ones — ANDed with the chip in force. Marked means a condition is marked,
 * and only a tile a mark can still seed (waiting or parked) is either.
 */

const tile = (id: string, state: string, conditionId: string | null = null) => ({
  id,
  state,
  frontBox: {},
  mark: conditionId ? { conditionId, certificateStatusId: null } : null,
});

const tiles = [
  tile("w1", "unidentified"),
  tile("w2", "unidentified", "mnh"),
  tile("p1", "parked"),
  tile("p2", "parked", "mh"),
  tile("c1", "consumed", "mnh"),
  tile("c2", "consumed"),
  tile("d1", "discarded"),
];
const ids = (ts: readonly { id: string }[]) => ts.map((t) => t.id);

describe("Marks filter (#3004)", () => {
  it("reads a condition as marked, and nothing else", () => {
    assert.equal(isMarkedTile({ state: "unidentified", mark: { conditionId: "mnh" } }), true);
    assert.equal(isMarkedTile({ state: "unidentified", mark: { conditionId: null } }), false);
    assert.equal(isMarkedTile({ state: "unidentified", mark: null }), false);
    assert.equal(isMarkedTile({ state: "unidentified" }), false);
  });

  it("shows only open tiles under either side; copies and discards hide", () => {
    assert.deepEqual(ids(tilesInView(tiles, "all", "all")), ids(tiles));
    assert.deepEqual(ids(tilesInView(tiles, "all", "unmarked")), ["w1", "p1"]);
    assert.deepEqual(ids(tilesInView(tiles, "all", "marked")), ["w2", "p2"]);
  });

  it("is ANDed with the chip", () => {
    assert.deepEqual(ids(tilesInView(tiles, "waiting", "unmarked")), ["w1"]);
    assert.deepEqual(ids(tilesInView(tiles, "parked", "marked")), ["p2"]);
    assert.equal(matchesTileFilter(tiles[0], "parked", "unmarked"), false);
  });

  it("defaults to all where no Marks narrowing is given", () => {
    assert.deepEqual(ids(tilesInView(tiles, "waiting")), ["w1", "w2"]);
    for (const t of tiles) assert.equal(matchesMarksFilter(t as FilterableTile, "all"), true);
  });

  it("counts each side under the chip in force", () => {
    assert.deepEqual(marksFilterCounts(tiles, "all"), { unmarked: 2, marked: 2, mistakes: 0 });
    assert.deepEqual(marksFilterCounts(tiles, "waiting"), { unmarked: 1, marked: 1, mistakes: 0 });
    assert.deepEqual(marksFilterCounts(tiles, "discarded"), { unmarked: 0, marked: 0, mistakes: 0 });
  });

  it("retires to all when its side would show nothing, and keeps the choice otherwise", () => {
    assert.equal(effectiveMarksFilter("unmarked", { unmarked: 0, marked: 3 }), "all");
    assert.equal(effectiveMarksFilter("marked", { unmarked: 3, marked: 0 }), "all");
    assert.equal(effectiveMarksFilter("unmarked", { unmarked: 1, marked: 0 }), "unmarked");
    assert.equal(effectiveMarksFilter("all", { unmarked: 0, marked: 0 }), "all");
  });

  it("reads anything unrecognised back as all", () => {
    assert.equal(parseMarksFilter("marked"), "marked");
    assert.equal(parseMarksFilter("unmarked"), "unmarked");
    assert.equal(parseMarksFilter("nope"), "all");
    assert.equal(parseMarksFilter(undefined), "all");
  });

  it("narrows the batch box, the selection in view and Mark all unmarked to the tiles it shows", () => {
    const none = new Set<string>();
    assert.deepEqual([...toggleBatch(none, tiles, "all", "unmarked")], ["w1", "p1"]);
    assert.equal(batchBoxState(new Set(["w1", "p1"]), tiles, "all", "unmarked"), "on");
    assert.equal(batchBoxState(new Set(["w1", "p1"]), tiles, "all"), "partial");
    assert.deepEqual(ids(selectedInView(new Set(["w1", "w2"]), tiles, "all", "marked")), ["w2"]);
    assert.deepEqual(ids(fillableTiles(tiles, "all", "unmarked")), ["w1", "p1"]);
  });

  it("lifts the Marks filter when a linked tile is hidden by it, and only then", () => {
    const batches = [{ batchNo: 1, doneAt: null, tiles }];
    const view = { filter: "all" as const, showDone: false, isExpanded: () => true };
    assert.equal(tileArrival("w2", batches, { ...view, marks: "unmarked" })?.clearMarks, true);
    assert.equal(tileArrival("w1", batches, { ...view, marks: "unmarked" })?.clearMarks, false);
    assert.equal(tileArrival("w2", batches, view)?.clearMarks, false);
  });
});
