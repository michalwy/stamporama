import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  factorOfPercent,
  parseCatalogueFactor,
  parseCataloguePercent,
  parseManualShare,
  percentOfFactor,
} from "../../src/lib/manual-percentage";

describe("the manual percentage (#3773)", () => {
  it("reads blank as none, a point or a comma, and a percent sign", () => {
    assert.equal(parseCataloguePercent("  "), null);
    assert.equal(parseCataloguePercent("15"), 15);
    assert.equal(parseCataloguePercent("6,5"), 6.5);
    assert.equal(parseCataloguePercent(" 6.67 % "), 6.67);
    assert.equal(parseCataloguePercent("15%"), 15);
  });

  it("refuses what is not a positive percent", () => {
    for (const raw of ["0", "0.001", "-2", "abc", "1e3", "%", "10000.01", "15%%"]) {
      assert.equal(parseCataloguePercent(raw), "invalid", raw);
    }
  });

  it("reads every percent back as it was typed, through the ten places the column keeps", () => {
    for (let hundredths = 1; hundredths <= 1_000_000; hundredths++) {
      const percent = hundredths / 100;
      const stored = Number(factorOfPercent(percent).toFixed(10));
      if (percentOfFactor(stored) !== percent) assert.fail(`${percent} came back as ${percentOfFactor(stored)}`);
    }
  });

  it("shows a divisor typed before as the percent it always meant, and keeps it exact when saved unchanged", () => {
    assert.equal(percentOfFactor(15), 6.67);
    assert.equal(factorOfPercent(6.67, 15), 15);
    assert.equal(factorOfPercent(15, 15), 100 / 15);
    assert.equal(factorOfPercent(6.67), 100 / 6.67);
  });

  it("takes the divisor of a page opened before the update for a divisor, never for a percent", () => {
    assert.deepEqual(parseManualShare({ percent: null, factor: "15" }), { factor: 15 });
    assert.deepEqual(parseManualShare({ percent: "15", factor: null }), { percent: 15 });
    assert.equal(parseManualShare({ percent: "", factor: "15" }), null);
    assert.equal(parseManualShare({ percent: null, factor: "" }), null);
    assert.equal(parseManualShare({ percent: "x", factor: null }), "invalid");
    assert.equal(parseManualShare({ percent: null, factor: null }), undefined);
  });
});

describe("parseCatalogueFactor, for a page opened before #3773", () => {
  it("reads blank as none", () => {
    assert.equal(parseCatalogueFactor("  "), null);
  });

  it("takes a point or a comma, rounded to two places", () => {
    assert.equal(parseCatalogueFactor("10"), 10);
    assert.equal(parseCatalogueFactor("2,5"), 2.5);
    assert.equal(parseCatalogueFactor("3.333"), 3.33);
  });

  it("refuses what is not a positive number the column can hold", () => {
    for (const raw of ["0", "0.001", "-2", "abc", "1e3", "10000"]) {
      assert.equal(parseCatalogueFactor(raw), "invalid", raw);
    }
  });
});
