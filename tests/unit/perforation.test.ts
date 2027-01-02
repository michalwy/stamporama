import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parsePerforation,
  perforationMatches,
  PERFORATION_TOLERANCE,
  swapPerforationAxes,
} from "../../src/lib/perforation";

// Reading the printed forms of a perforation (#740), and comparing a measured gauge against one.
// The rule the whole module turns on is that a string it cannot read matches **nothing** — so the
// unreadable cases below matter more than the readable ones.

describe("parsePerforation", () => {
  it("reads the vulgar fractions a catalogue prints", () => {
    assert.deepEqual(parsePerforation("11½"), { kind: "gauge", horizontal: 11.5, vertical: 11.5 });
    assert.deepEqual(parsePerforation("11¼"), { kind: "gauge", horizontal: 11.25, vertical: 11.25 });
    assert.deepEqual(parsePerforation("11¾"), { kind: "gauge", horizontal: 11.75, vertical: 11.75 });
    assert.deepEqual(parsePerforation("12"), { kind: "gauge", horizontal: 12, vertical: 12 });
  });

  it("reads a fraction written out, with or without a space", () => {
    assert.deepEqual(parsePerforation("11 1/2"), {
      kind: "gauge",
      horizontal: 11.5,
      vertical: 11.5,
    });
    assert.deepEqual(parsePerforation("11 ½"), { kind: "gauge", horizontal: 11.5, vertical: 11.5 });
    assert.deepEqual(parsePerforation("23/2"), { kind: "gauge", horizontal: 11.5, vertical: 11.5 });
  });

  it("reads a decimal", () => {
    assert.deepEqual(parsePerforation("11.5"), { kind: "gauge", horizontal: 11.5, vertical: 11.5 });
    assert.deepEqual(parsePerforation(" 11.75 "), {
      kind: "gauge",
      horizontal: 11.75,
      vertical: 11.75,
    });
  });

  it("reads two axes, however they are separated", () => {
    for (const printed of ["11½:12", "11½ : 12", "11½x12", "11½ x 12", "11½×12"]) {
      assert.deepEqual(
        parsePerforation(printed),
        { kind: "gauge", horizontal: 11.5, vertical: 12 },
        printed
      );
    }
  });

  it("reads an imperforate stamp as the absence it is", () => {
    assert.deepEqual(parsePerforation("imperf"), { kind: "imperf" });
    assert.deepEqual(parsePerforation("Imperforate"), { kind: "imperf" });
    assert.deepEqual(parsePerforation("imperforated"), { kind: "imperf" });
  });

  it("reads the type a catalogue states beside the figures (#3804)", () => {
    const cases: [string, object][] = [
      ["comb 11½ x 11", { kind: "gauge", horizontal: 11.5, vertical: 11, type: "comb" }],
      ["Harrow 12½ x 12¾", { kind: "gauge", horizontal: 12.5, vertical: 12.75, type: "harrow" }],
      ["line 10¾", { kind: "gauge", horizontal: 10.75, vertical: 10.75, type: "line" }],
      ["Line perf. 11 1/2", { kind: "gauge", horizontal: 11.5, vertical: 11.5, type: "line" }],
      ["comb-perforated 14", { kind: "gauge", horizontal: 14, vertical: 14, type: "comb" }],
      ["comb: 11½:12", { kind: "gauge", horizontal: 11.5, vertical: 12, type: "comb" }],
      ["11½ x 11 comb", { kind: "gauge", horizontal: 11.5, vertical: 11, type: "comb" }],
    ];
    for (const [printed, expected] of cases) assert.deepEqual(parsePerforation(printed), expected, printed);
  });

  it("reads nothing at all as nothing", () => {
    assert.equal(parsePerforation(null), null);
    assert.equal(parsePerforation(undefined), null);
    assert.equal(parsePerforation("   "), null);
  });

  // Everything the grammar deliberately does not cover. Each of these is a real thing a catalogue
  // or a collector writes; reading them is a later issue's job, and guessing at them is nobody's.
  it("refuses what it cannot read rather than guessing", () => {
    for (const printed of [
      "11½-12", // a range
      "11½ x 12 x 11½ x 12", // a four-sided compound
      "11½ (some 12)", // a note
      "perf 11½", // a label
      "roulette",
      "12,5", // a comma is a list separator as often as a decimal point
      "abc",
      "-",
      // A type word is not a figure, and only the three known ones are read past (#3804).
      "comb",
      "comb 11½-12",
      "comb line 11½",
      "rouletted 11½",
      "syncopated 11¼",
      "combined 11½",
      "line 1945",
    ]) {
      assert.equal(parsePerforation(printed), null, printed);
    }
  });

  // The bound that stops a year, a catalogue number or a size in millimetres from being read as a
  // gauge — the same range the measuring side calls plausible.
  it("refuses a figure outside what perforations occupy", () => {
    assert.equal(parsePerforation("1945"), null);
    assert.equal(parsePerforation("2"), null);
    assert.equal(parsePerforation("46"), null);
  });
});

describe("perforationMatches", () => {
  it("fits a reading on the stated gauge", () => {
    assert.equal(perforationMatches(11.5, "11½"), "fits");
    assert.equal(perforationMatches(11.5 + PERFORATION_TOLERANCE, "11½"), "fits");
    assert.equal(perforationMatches(11.5 - PERFORATION_TOLERANCE, "11½"), "fits");
  });

  it("does not fit a reading past the tolerance", () => {
    assert.equal(perforationMatches(12.5, "11½"), "differs");
    assert.equal(perforationMatches(11.5 + PERFORATION_TOLERANCE + 0.01, "11½"), "differs");
  });

  // The collector marked a run along *some* border and nothing records which, so either axis will
  // do — a piece gauging 12 was measured down the side of an 11½:12.
  it("accepts either axis of a two-figure perforation", () => {
    assert.equal(perforationMatches(11.5, "11½:12"), "fits");
    assert.equal(perforationMatches(12, "11½:12"), "fits");
    assert.equal(perforationMatches(13, "11½:12"), "differs");
  });

  it("compares a value written with its type as it compares one without (#3804)", () => {
    assert.equal(perforationMatches(11.3, "comb 11½ x 11"), "fits");
    assert.equal(perforationMatches(14, "comb 11½ x 11"), "differs");
    assert.equal(perforationMatches(10.7, "line 10¾"), "fits");
  });

  it("rules out an imperforate stamp, which is the one thing a reading contradicts", () => {
    assert.equal(perforationMatches(11.5, "imperf"), "differs");
  });

  // The whole point: nothing to compare leaves the list exactly as it was.
  it("says nothing without a reading or without a readable stated value", () => {
    assert.equal(perforationMatches(null, "11½"), "unknown");
    assert.equal(perforationMatches(undefined, "11½"), "unknown");
    assert.equal(perforationMatches(11.5, null), "unknown");
    assert.equal(perforationMatches(11.5, ""), "unknown");
    assert.equal(perforationMatches(11.5, "11½-12"), "unknown");
    assert.equal(perforationMatches(Number.NaN, "11½"), "unknown");
  });
});

// A picture turned by a quarter (#3805): what ran across the stamp now runs down it.
describe("swapPerforationAxes", () => {
  it("changes the two figures over and keeps the rest as it was written", () => {
    assert.equal(swapPerforationAxes("11½ x 12"), "12 x 11½");
    assert.equal(swapPerforationAxes("11 1/2:12.25"), "12.25:11 1/2");
    assert.equal(swapPerforationAxes("comb 11½ x 11"), "comb 11 x 11½");
    assert.equal(swapPerforationAxes("11½x11 line"), "11x11½ line");
  });

  it("leaves one figure, imperf and what it cannot read alone", () => {
    for (const printed of ["11½", "comb 14", "imperf", "11½-12 x 13", ""]) {
      assert.equal(swapPerforationAxes(printed), printed);
    }
  });
});
