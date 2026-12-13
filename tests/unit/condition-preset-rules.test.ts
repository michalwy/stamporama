import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  compareConditions,
  conditionTier,
  goodEnoughTierCount,
  higherConditions,
  isGoodEnough,
  normalizePresetTiers,
  presetTiers,
  presetTiersInput,
  PresetTiersError,
  unlistedConditions,
  type PresetRanking,
} from "../../src/lib/condition-preset-rules";

// Condition priority presets (#3124; ADR-0087 §2, §3): tiers, ties, the *good enough* line at its
// default and moved, and a condition that is not on the list.

/** MNH › MH = MNG › U, the line at its default (after the last tier). */
const preset: PresetRanking = {
  entries: [
    { conditionId: "mnh", rank: 0 },
    { conditionId: "mh", rank: 1 },
    { conditionId: "mng", rank: 1 },
    { conditionId: "u", rank: 2 },
  ],
  goodEnoughRank: null,
};

describe("condition preset rules: tiers", () => {
  it("reads equal ranks as one tier, highest first", () => {
    assert.deepEqual(presetTiers(preset), [["mnh"], ["mh", "mng"], ["u"]]);
    assert.equal(conditionTier(preset, "mnh"), 0);
    assert.equal(conditionTier(preset, "mh"), 1);
    assert.equal(conditionTier(preset, "mng"), 1);
    assert.equal(conditionTier(preset, "u"), 2);
  });

  it("gives a condition off the list no tier at all, not the lowest one", () => {
    assert.equal(conditionTier(preset, "fdc"), null);
    assert.equal(isGoodEnough(preset, "fdc"), null);
  });

  it("needs no renumbering when a rank has lost its conditions", () => {
    // The dictionary row of the middle tier was deleted (a cascade): ranks 0 and 2 are left.
    const gapped: PresetRanking = {
      entries: [
        { conditionId: "mnh", rank: 0 },
        { conditionId: "u", rank: 2 },
      ],
      goodEnoughRank: 1,
    };
    assert.deepEqual(presetTiers(gapped), [["mnh"], ["u"]]);
    assert.equal(conditionTier(gapped, "u"), 1);
    // The line sat after the vanished tier: it still parts MNH from U.
    assert.equal(goodEnoughTierCount(gapped), 1);
    assert.equal(isGoodEnough(gapped, "mnh"), true);
    assert.equal(isGoodEnough(gapped, "u"), false);
  });

  it("is empty for a preset with no conditions", () => {
    const empty: PresetRanking = { entries: [], goodEnoughRank: null };
    assert.deepEqual(presetTiers(empty), []);
    assert.equal(goodEnoughTierCount(empty), 0);
    assert.equal(conditionTier(empty, "mnh"), null);
  });
});

describe("condition preset rules: the good enough line", () => {
  it("sits after the last tier by default, so every listed condition is good enough", () => {
    assert.equal(goodEnoughTierCount(preset), 3);
    for (const id of ["mnh", "mh", "mng", "u"]) assert.equal(isGoodEnough(preset, id), true);
  });

  it("parts the tiers when moved: on or above it held, below it looking for better", () => {
    const moved: PresetRanking = { ...preset, goodEnoughRank: 1 };
    assert.equal(goodEnoughTierCount(moved), 2);
    assert.equal(isGoodEnough(moved, "mnh"), true);
    assert.equal(isGoodEnough(moved, "mh"), true);
    assert.equal(isGoodEnough(moved, "mng"), true);
    assert.equal(isGoodEnough(moved, "u"), false);
  });
});

describe("condition preset rules: comparing two conditions", () => {
  it("reads higher, lower and the same tier", () => {
    assert.equal(compareConditions(preset, "mnh", "u"), "higher");
    assert.equal(compareConditions(preset, "u", "mh"), "lower");
    assert.equal(compareConditions(preset, "mh", "mng"), "same");
    assert.equal(compareConditions(preset, "mnh", "mnh"), "same");
  });

  it("does not compare when either condition is off the list", () => {
    assert.equal(compareConditions(preset, "fdc", "u"), "not_comparable");
    assert.equal(compareConditions(preset, "mnh", "fdc"), "not_comparable");
    assert.equal(compareConditions(preset, "fdc", "fdc"), "not_comparable");
  });

  it("names the conditions that would be better, highest tier first", () => {
    assert.deepEqual(higherConditions(preset, "u"), ["mnh", "mh", "mng"]);
    assert.deepEqual(higherConditions(preset, "mng"), ["mnh"]);
    assert.deepEqual(higherConditions(preset, "mnh"), []);
    assert.deepEqual(higherConditions(preset, "fdc"), []);
  });

  it("lists what the dictionary has and the preset leaves out, in the dictionary's order", () => {
    assert.deepEqual(unlistedConditions(preset, ["u", "fdc", "mnh", "cto", "mh", "mng"]), [
      "fdc",
      "cto",
    ]);
  });
});

describe("condition preset rules: what an editor hands in", () => {
  it("stores dense ranks and the default line as null", () => {
    const ranking = normalizePresetTiers({
      tiers: [["mnh"], ["mh", "mng"], ["u"]],
      goodEnoughTiers: null,
    });
    assert.deepEqual(ranking, preset);
    // The line after the last tier, stated outright, is the default too.
    assert.equal(
      normalizePresetTiers({ tiers: [["mnh"], ["u"]], goodEnoughTiers: 2 }).goodEnoughRank,
      null
    );
  });

  it("stores a moved line as the rank of the last good enough tier", () => {
    const ranking = normalizePresetTiers({
      tiers: [["mnh"], ["mh", "mng"], ["u"]],
      goodEnoughTiers: 1,
    });
    assert.equal(ranking.goodEnoughRank, 0);
    assert.equal(isGoodEnough(ranking, "mh"), false);
  });

  it("drops empty tiers and keeps the line counting the tiers that are left", () => {
    const ranking = normalizePresetTiers({ tiers: [["mnh"], [], ["u"]], goodEnoughTiers: 1 });
    assert.deepEqual(presetTiers(ranking), [["mnh"], ["u"]]);
    assert.equal(isGoodEnough(ranking, "u"), false);
  });

  it("refuses a condition in two tiers and a line above the first tier", () => {
    assert.throws(
      () => normalizePresetTiers({ tiers: [["mnh"], ["mnh", "u"]], goodEnoughTiers: null }),
      PresetTiersError
    );
    assert.throws(
      () => normalizePresetTiers({ tiers: [["mnh"], ["u"]], goodEnoughTiers: 0 }),
      PresetTiersError
    );
    assert.throws(
      () => normalizePresetTiers({ tiers: [["mnh"], ["u"]], goodEnoughTiers: 3 }),
      PresetTiersError
    );
  });

  it("round-trips through the editor's shape", () => {
    assert.deepEqual(presetTiersInput(preset), {
      tiers: [["mnh"], ["mh", "mng"], ["u"]],
      goodEnoughTiers: null,
    });
    assert.deepEqual(presetTiersInput({ ...preset, goodEnoughRank: 0 }), {
      tiers: [["mnh"], ["mh", "mng"], ["u"]],
      goodEnoughTiers: 1,
    });
  });
});
