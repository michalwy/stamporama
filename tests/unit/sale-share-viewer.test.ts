import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  backFromViewer,
  commonScale,
  isSetChoice,
  openViewerAt,
  paperSize,
  stepViewer,
  viewerTitle,
  type ViewerChoiceShape,
} from "../../src/lib/sale-share-viewer";

// Browsing a line's choices in one viewer on the buyer's page (#3150): where a click opens, where a
// step leads, where Escape goes, and the one scale of the whole-set view.

const open = { canOpen: true };
const shut = { canOpen: false };
const sets: ViewerChoiceShape[] = [
  { stamps: [open, open, open] },
  { stamps: [open, shut, open] },
  { stamps: [open, open, open] },
];
const copies: ViewerChoiceShape[] = [{ stamps: [open] }, { stamps: [shut] }, { stamps: [open] }];

describe("openViewerAt", () => {
  it("opens a set whole, whichever stamp was clicked (the owner, 2026-12-13)", () => {
    assert.deepEqual(openViewerAt(sets, 1), { choice: 1, stamp: null });
    assert.equal(isSetChoice(sets[0]), true);
  });

  it("opens a single copy straight on itself, or whole where it cannot open alone", () => {
    assert.deepEqual(openViewerAt(copies, 0), { choice: 0, stamp: 0 });
    assert.deepEqual(openViewerAt(copies, 1), { choice: 1, stamp: null });
    assert.equal(isSetChoice(copies[0]), false);
  });

  it("opens nothing for a choice that is not there", () => {
    assert.equal(openViewerAt(sets, 3), null);
    assert.equal(openViewerAt([{ stamps: [] }], 0), null);
  });
});

describe("stepViewer", () => {
  it("moves between whole sets", () => {
    assert.deepEqual(stepViewer(sets, { choice: 0, stamp: null }, 1), { choice: 1, stamp: null });
    assert.deepEqual(stepViewer(sets, { choice: 2, stamp: null }, -1), { choice: 1, stamp: null });
  });

  it("does not wrap around at either end", () => {
    assert.equal(stepViewer(sets, { choice: 0, stamp: null }, -1), null);
    assert.equal(stepViewer(sets, { choice: 2, stamp: 0 }, 1), null);
    assert.equal(stepViewer(sets, { choice: 1, stamp: null }, 0), null);
  });

  it("keeps the stamp open alone on the next set", () => {
    assert.deepEqual(stepViewer(sets, { choice: 0, stamp: 2 }, 1), { choice: 1, stamp: 2 });
  });

  it("opens the next set whole where its stamp cannot open alone", () => {
    assert.deepEqual(stepViewer(sets, { choice: 0, stamp: 1 }, 1), { choice: 1, stamp: null });
  });

  it("moves between single copies as a click on each would open it", () => {
    assert.deepEqual(stepViewer(copies, { choice: 0, stamp: 0 }, 1), { choice: 1, stamp: null });
    assert.deepEqual(stepViewer(copies, { choice: 1, stamp: null }, 1), { choice: 2, stamp: 0 });
  });
});

describe("backFromViewer", () => {
  it("goes from one stamp of a set back to the whole set", () => {
    assert.deepEqual(backFromViewer(sets, { choice: 1, stamp: 2 }), { choice: 1, stamp: null });
  });

  it("closes from the whole set and from a single copy", () => {
    assert.equal(backFromViewer(sets, { choice: 1, stamp: null }), null);
    assert.equal(backFromViewer(copies, { choice: 0, stamp: 0 }), null);
  });
});

describe("one scale for the whole set", () => {
  it("reads a picture's paper size from its pixels and resolution", () => {
    assert.deepEqual(paperSize({ width: 600, height: 1200 }, 600), { width: 25.4, height: 50.8 });
    assert.equal(paperSize(null, 600), null);
    assert.equal(paperSize({ width: 600, height: 1200 }, null), null);
    assert.equal(paperSize({ width: 600, height: 1200 }, 0), null);
  });

  it("takes the largest scale at which every picture fits its column and the tallest its row", () => {
    // 20 × 25 mm and 40 × 25 mm in 100-pixel columns, 200-pixel rows: the wide one sets it.
    assert.equal(
      commonScale([{ width: 20, height: 25 }, { width: 40, height: 25 }], 100, 200),
      2.5
    );
    // A tall one in a short row.
    assert.equal(commonScale([{ width: 20, height: 50 }], 400, 100), 2);
  });

  it("has no common scale where any picture's size is unknown", () => {
    assert.equal(commonScale([{ width: 20, height: 25 }, null], 100, 200), null);
    assert.equal(commonScale([], 100, 200), null);
    assert.equal(commonScale([{ width: 20, height: 25 }], 0, 200), null);
  });
});

describe("viewerTitle", () => {
  it("names each stamp once, in the line's order", () => {
    assert.equal(
      viewerTitle([{ name: "Birth (set)" }, { name: "Birth (set)" }, { name: null }, { name: "Castle" }]),
      "Birth (set) · Castle"
    );
    assert.equal(viewerTitle([{ name: null }, { name: "  " }]), "");
  });
});
