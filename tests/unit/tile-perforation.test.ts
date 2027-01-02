import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SideReading } from "../../src/lib/scan-perforation";
import {
  gaugeDifference,
  isRoughPerforation,
  parsePerforationCorrection,
  parseStoredPerforation,
  perforationLine,
  perforationOfTile,
  perforationText,
  perforationWords,
  picturePixelsPerMm,
  readingStands,
  storedPerforation,
  tilePerforation,
  turnedCorrection,
  type StoredPerforation,
  type TilePerforation,
} from "../../src/lib/tile-perforation";

// What a tile's perforation is said to be (#3805): the four sides as they were read, the collector's
// own word over them, and the scan's stated scale as it is today.

const DPI = { x: 1200, y: 1200 };
const at = (gauge: number, error = 0.02): SideReading => ({ gauge, error });
const reading = (
  sides: Partial<Record<"top" | "right" | "bottom" | "left", SideReading>> = {},
  corners: number | null = 0.06
): StoredPerforation => ({
  dpi: DPI,
  sides: { top: at(12.48), right: at(13.02), bottom: at(12.52), left: at(12.98), ...sides },
  corners,
});

describe("a tile's perforation (#3805)", () => {
  it("is both axes and the type where all four sides were read", () => {
    const got = tilePerforation(reading(), null, DPI);
    assert.equal(got.kind, "gauge");
    assert.equal(perforationText(got), "12½ x 13");
    assert.ok(got.kind === "gauge" && got.type === "comb_or_harrow");
    assert.equal(isRoughPerforation(got), false);
  });

  it("says line where the corners are off the grid, and nothing between the two", () => {
    const typeAt = (corners: number | null) => {
      const got = tilePerforation(reading({}, corners), null, DPI);
      return got.kind === "gauge" ? got.type : undefined;
    };
    assert.deepEqual([0.05, 0.13, 0.15, 0.18, 0.4, null].map(typeAt), [
      "comb_or_harrow", "comb_or_harrow", null, "line", "line", null,
    ]);
  });

  it("gives the better fitted of two sides more weight", () => {
    const got = tilePerforation(reading({ top: at(12.4, 0.2), bottom: at(12.6, 0.02) }), null, DPI);
    assert.ok(got.kind === "gauge" && got.horizontal.kind === "gauge");
    assert.ok(got.horizontal.gauge > 12.59, String(got.horizontal.gauge));
  });

  it("is rough with one side of an axis read, and says ? for an axis with none", () => {
    const oneSide = tilePerforation(reading({ top: "unread" }, null), null, DPI);
    assert.equal(perforationText(oneSide), "12½ x 13");
    assert.equal(isRoughPerforation(oneSide), true);
    const none = tilePerforation(reading({ left: "unread", right: "unread" }, null), null, DPI);
    assert.equal(perforationText(none), "12½ x ?");
    assert.equal(isRoughPerforation(none), true);
  });

  it("believes neither of two opposite sides that disagree", () => {
    const got = tilePerforation(reading({ top: at(11), bottom: at(13) }), null, DPI);
    assert.equal(perforationText(got), "? x 13");
  });

  it("is imperforate with no teeth on any side, and roughly so with one side not seen", () => {
    const straight = { top: "straight", right: "straight", bottom: "straight", left: "straight" } as const;
    assert.deepEqual(tilePerforation(reading(straight, null), null, DPI), { kind: "imperforate", sure: true });
    assert.deepEqual(tilePerforation(reading({ ...straight, left: "unread" }, null), null, DPI), { kind: "imperforate", sure: false });
    assert.deepEqual(tilePerforation(reading({ ...straight, left: "unread", top: "unread" }, null), null, DPI), { kind: "unreadable" });
    // Two sides straight and two perforated is a coil stamp, and both are said.
    const coil = tilePerforation(reading({ left: "straight", right: "straight" }, null), null, DPI);
    assert.equal(perforationText(coil), "12½ x imperf");
    assert.equal(isRoughPerforation(coil), false);
  });

  it("says nothing without a stated scale, and nothing usable where the picture had none", () => {
    assert.deepEqual(tilePerforation(reading(), null, null), { kind: "unmeasured", reason: "no_scale" });
    assert.deepEqual(tilePerforation(null, null, DPI), { kind: "unmeasured", reason: "not_read" });
    assert.deepEqual(tilePerforation({ dpi: DPI, sides: null, corners: null }, null, DPI), { kind: "unreadable" });
  });

  it("follows a calibration made after the reading, and waits to be read again at another resolution", () => {
    const calibrated = tilePerforation(reading(), null, { x: 1224, y: 1200 });
    assert.ok(calibrated.kind === "gauge" && calibrated.horizontal.kind === "gauge" && calibrated.vertical.kind === "gauge");
    assert.ok(Math.abs(calibrated.horizontal.gauge - 12.5 * 1.02) < 0.01);
    assert.ok(Math.abs(calibrated.vertical.gauge - 13) < 0.01);
    assert.equal(readingStands(reading(), { x: 600, y: 600 }), false);
    assert.deepEqual(tilePerforation(reading(), null, { x: 600, y: 600 }), { kind: "unmeasured", reason: "not_read" });
  });

  it("is the collector's own word where they gave one, with or without a reading", () => {
    for (const stored of [reading(), null]) {
      const got = tilePerforation(stored, "comb 11½ x 11", DPI);
      assert.equal(got.kind, "corrected");
      assert.equal(perforationText(got), "comb 11½ x 11");
    }
    assert.equal(tilePerforation(reading(), "comb 11½ x 11", null).kind, "corrected", "it needs no scale");
  });

  it("takes the sheet's scale in the picture's own frame", () => {
    const scanner = { x: 1200, y: 1224 };
    const tile = { frontPerforation: { ...reading(), dpi: { x: 1224, y: 1200 } }, perforationCorrection: null };
    const sideways = perforationOfTile({ ...tile, frontTurn: 90 }, scanner);
    assert.ok(sideways.kind === "gauge" && sideways.horizontal.kind === "gauge");
    assert.ok(Math.abs(sideways.horizontal.gauge - 12.5) < 0.01, "read at the very scale it is shown at");
  });

  it("rounds a difference to the quarter steps perforations are quoted in", () => {
    assert.equal(gaugeDifference(12.5, 12.9), 0.5);
    assert.equal(gaugeDifference(12.5, 12.85), 0.25);
    assert.equal(gaugeDifference(13, 10), 3);
  });
});

describe("what is stored of a reading", () => {
  it("comes back as it went in, and anything else reads as none", () => {
    const stored = storedPerforation(DPI, {
      sides: { top: at(12.48123, 0.01234), right: "straight", bottom: "unread", left: at(13) },
      corners: 0.06789,
    });
    assert.deepEqual(stored.sides?.top, { gauge: 12.481, error: 0.012 });
    assert.equal(stored.corners, 0.068);
    assert.deepEqual(parseStoredPerforation(JSON.parse(JSON.stringify(stored))), stored);
    const nothing = storedPerforation(DPI, null);
    assert.deepEqual(parseStoredPerforation(JSON.parse(JSON.stringify(nothing))), nothing);
    for (const other of [null, undefined, 12, "12½", [], {}, { dpi: DPI }, { dpi: { x: 0, y: 1 }, sides: null }, { dpi: DPI, sides: { top: "soft" } }]) {
      assert.equal(parseStoredPerforation(other), null, JSON.stringify(other));
    }
  });
});

describe("what the identify screens say of it (#3806)", () => {
  const straight = { top: "straight", right: "straight", bottom: "straight", left: "straight" } as const;
  const said = (perforation: TilePerforation) => ({ ...perforationWords(perforation), line: perforationLine(perforation) });

  it("is the value, the type and what was measured where every side was read", () => {
    assert.deepEqual(said(tilePerforation(reading(), null, DPI)), {
      value: "12½ × 13",
      tone: "sure",
      type: "comb or harrow",
      detail: "read from the scan: 12.5 × 13.0",
      line: "Perforation 12½ × 13, comb or harrow",
    });
    assert.equal(perforationWords(tilePerforation(reading({}, 0.4), null, DPI)).type, "line");
    assert.equal(perforationWords(tilePerforation(reading({}, 0.15), null, DPI)).type, null);
  });

  it("is about a value where a side was not", () => {
    assert.deepEqual(said(tilePerforation(reading({ left: "unread", right: "unread" }, null), null, DPI)), {
      value: "about 12½ × ?",
      tone: "rough",
      type: null,
      detail: "not every side could be read",
      line: "Perforation about 12½ × ?",
    });
  });

  it("is imperforate, and says how many straight edges that rests on", () => {
    assert.deepEqual(said(tilePerforation(reading(straight, null), null, DPI)), {
      value: "Imperforate",
      tone: "sure",
      type: null,
      detail: "four straight edges",
      line: "Imperforate",
    });
    const three = said(tilePerforation(reading({ ...straight, top: "unread" }, null), null, DPI));
    assert.deepEqual([three.value, three.tone, three.line], ["Probably imperforate", "rough", "Probably imperforate"]);
  });

  it("says that there is none, and why", () => {
    const unreadable = said(tilePerforation({ dpi: DPI, sides: null, corners: null }, null, DPI));
    assert.deepEqual([unreadable.value, unreadable.tone, unreadable.line], ["Could not be read", "none", "Perforation could not be read"]);
    const noScale = said(tilePerforation(reading(), null, null));
    assert.deepEqual([noScale.value, noScale.detail, noScale.line], ["Not measured", "the scan has no known resolution", null]);
    assert.equal(said(tilePerforation(null, null, DPI)).detail, "the scan has not been read yet");
  });

  it("is the collector's own word, as they typed it", () => {
    const own = said(tilePerforation(reading(), "comb 11½ x 11", DPI));
    assert.deepEqual([own.value, own.tone, own.detail], ["comb 11½ x 11", "sure", "corrected by hand"]);
    assert.equal(said(tilePerforation(reading(), "imperf", DPI)).line, "Imperforate");
  });
});

describe("the collector's correction", () => {
  it("is kept as it was typed, where it is a perforation", () => {
    assert.equal(parsePerforationCorrection("  11½  x 12 "), "11½ x 12");
    assert.equal(parsePerforationCorrection("Comb 14"), "Comb 14");
    assert.equal(parsePerforationCorrection("imperf"), "imperf");
    for (const text of ["", "about 12", "rouletted", "1932", "11 x 12 x 13 x 14"]) {
      assert.equal(parsePerforationCorrection(text), null, text);
    }
  });

  it("changes its axes with a picture turned by a quarter", () => {
    assert.equal(turnedCorrection("comb 11½ x 11", true), "comb 11 x 11½");
    assert.equal(turnedCorrection("comb 11½ x 11", false), "comb 11½ x 11");
    assert.equal(turnedCorrection("14", true), "14");
    assert.equal(turnedCorrection("imperf", true), "imperf");
    assert.equal(turnedCorrection(null, true), null);
  });
});

describe("the scale of a reduced picture", () => {
  it("comes from the stated resolution and the part of the scan it shows", () => {
    assert.equal(picturePixelsPerMm(1270, 1000, 1000), 50);
    assert.equal(picturePixelsPerMm(1270, 500, 1000), 25);
  });
});
