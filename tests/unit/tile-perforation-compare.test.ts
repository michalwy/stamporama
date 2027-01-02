import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { storedPerforation, tilePerforation, type TilePerforation } from "../../src/lib/tile-perforation";
import {
  perforationGroups,
  perforationGroupsText,
  tilePerforationMatches,
  tilesPerforationMatches,
  tilesStandingOut,
} from "../../src/lib/tile-perforation-compare";

// Tiles' perforations beside each other, and beside the stamps they could be (#3806): a difference of ½
// warns and ¼ does not, and what is not sure takes no part.

const DPI = { x: 1200, y: 1200 };
const side = (gauge: number) => ({ gauge, error: 0.02 });
/** A tile that read these gauges on all four sides. */
const read = (horizontal: number, vertical = horizontal): TilePerforation =>
  tilePerforation(
    storedPerforation(DPI, {
      sides: { top: side(horizontal), bottom: side(horizontal), left: side(vertical), right: side(vertical) },
      corners: 0.05,
    }),
    null,
    DPI
  );
/** …on one side of the horizontal pair only. */
const rough = (horizontal: number): TilePerforation =>
  tilePerforation(
    storedPerforation(DPI, {
      sides: { top: side(horizontal), bottom: "unread", left: "unread", right: "unread" },
      corners: null,
    }),
    null,
    DPI
  );
const corrected = (text: string) => tilePerforation(null, text, null);
const IMPERF: TilePerforation = { kind: "imperforate", sure: true };
const PROBABLY_IMPERF: TilePerforation = { kind: "imperforate", sure: false };
const UNREADABLE: TilePerforation = { kind: "unreadable" };

const groupsOf = (...perforations: (TilePerforation | null)[]) =>
  perforationGroups(perforations.map((perforation, i) => ({ id: String(i + 1), perforation })));
const warns = (...perforations: (TilePerforation | null)[]) => groupsOf(...perforations).length > 1;

describe("tiles ticked as one stamp", () => {
  it("warns from a half on the same axis, and a quarter says nothing", () => {
    assert.equal(warns(read(11.5), read(11.25)), false);
    assert.equal(warns(read(11.5), read(11)), true);
    assert.equal(warns(read(14, 11.5), read(14, 11)), true, "the vertical axis alone");
    // Two stamps a half apart read a little less than that as often as a little more.
    assert.equal(warns(read(11.5), read(11.06)), true);
    assert.equal(warns(read(11.5), read(11.16)), false);
  });

  it("leaves out what it is not sure of, and what it did not read", () => {
    assert.equal(warns(read(13), rough(10)), false);
    assert.equal(warns(read(13), PROBABLY_IMPERF), false);
    assert.equal(warns(read(13), UNREADABLE, null, { kind: "unmeasured", reason: "no_scale" }), false);
    assert.deepEqual(groupsOf(rough(10), UNREADABLE), []);
  });

  it("warns of a perforated stamp beside an imperforate one", () => {
    assert.equal(warns(read(13), IMPERF), true);
    assert.equal(warns(IMPERF, corrected("imperf")), false);
  });

  it("takes the collector's correction at its word", () => {
    assert.equal(warns(read(13), corrected("13 x 13¼")), false);
    assert.equal(warns(read(13), corrected("line 10")), true);
  });

  it("never lets a chain of quarters hide a half", () => {
    const groups = groupsOf(read(11), read(11.25), read(11.5));
    assert.deepEqual(groups.map((g) => g.tileIds), [["1", "2"], ["3"]]);
  });

  it("says which tile reads what, and marks the ones outside the largest group", () => {
    const groups = groupsOf(read(14), read(11.5, 11.25), read(11.25, 11));
    assert.equal(
      perforationGroupsText(groups, (id) => `#${id}`),
      "#1 reads 14 × 14, #2 and #3 read about 11½ × 11¼."
    );
    assert.deepEqual([...tilesStandingOut(groups)], ["1"]);
    assert.deepEqual([...tilesStandingOut(groupsOf(read(14), read(11)))], ["1", "2"], "no side is the larger one");
    assert.deepEqual([...tilesStandingOut(groupsOf(read(14), read(14)))], []);
  });

  it("names a handful of tiles and counts the rest", () => {
    const groups = groupsOf(...Array.from({ length: 9 }, () => read(11)), IMPERF, IMPERF);
    assert.equal(
      perforationGroupsText(groups, (id) => `#${id}`),
      "#1, #2, #3, #4, #5 and 4 more read 11 × 11, #10 and #11 read imperforate."
    );
  });
});

describe("a tile against a stamp it could be", () => {
  it("fits within a quarter, contradicts from three quarters, and says nothing between", () => {
    const at = (printed: string) => tilePerforationMatches(read(13.9, 14.1), printed);
    assert.equal(at("14 x 14¼"), "fits");
    assert.equal(at("comb 14"), "fits");
    assert.equal(at("14½"), "unknown");
    assert.equal(at("11¼"), "differs");
    assert.equal(at("14 x 12"), "differs", "one axis is enough");
    assert.equal(at("rouletted"), "unknown");
    assert.equal(tilePerforationMatches(read(14), null), "unknown");
  });

  it("does not contradict a stamp the piece would fit lying on its side", () => {
    assert.equal(tilePerforationMatches(read(11, 14), "14 x 11"), "unknown");
  });

  it("compares the sides it is sure of only", () => {
    const oneAxis = tilePerforation(
      storedPerforation(DPI, {
        sides: { top: side(12.5), bottom: side(12.5), left: "unread", right: side(9) },
        corners: null,
      }),
      null,
      DPI
    );
    assert.equal(tilePerforationMatches(oneAxis, "12½ x 13"), "fits");
    assert.equal(tilePerforationMatches(oneAxis, "10"), "differs");
    assert.equal(tilePerforationMatches(rough(10), "13"), "unknown");
    assert.equal(tilePerforationMatches(UNREADABLE, "13"), "unknown");
  });

  it("tells perforated from imperforate", () => {
    assert.equal(tilePerforationMatches(IMPERF, "imperf"), "fits");
    assert.equal(tilePerforationMatches(IMPERF, "14"), "differs");
    assert.equal(tilePerforationMatches(read(14), "imperf"), "differs");
    assert.equal(tilePerforationMatches(PROBABLY_IMPERF, "14"), "unknown");
    assert.equal(tilePerforationMatches(corrected("imperf"), "imperf"), "fits");
  });

  it("holds a correction to what a gauge measured by hand is held to", () => {
    assert.equal(tilePerforationMatches(corrected("11½ x 11"), "11½ x 11¼"), "fits");
    assert.equal(tilePerforationMatches(corrected("11½"), "11"), "differs");
  });

  it("marks a stamp for a run only where the tiles agree about it", () => {
    assert.equal(tilesPerforationMatches([read(14), read(14), null, UNREADABLE], "14"), "fits");
    assert.equal(tilesPerforationMatches([read(14), read(11)], "14"), "unknown");
    assert.equal(tilesPerforationMatches([read(14), read(11)], "9"), "differs");
    assert.equal(tilesPerforationMatches([null], "14"), "unknown");
  });
});
