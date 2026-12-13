import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  mergeTierUp,
  moveLine,
  moveTier,
  moveToNewTier,
  moveToTier,
  presetDraft,
  removeCondition,
  tiersForSaving,
  type PresetDraft,
} from "../../src/lib/condition-preset-edits";

// The moves of the condition priorities editor (#3125).

const draft = (tiers: string[][], line: number): PresetDraft => ({ tiers, line });

describe("presetDraft / tiersForSaving", () => {
  it("opens the default line after the last tier and saves it back as the default", () => {
    const d = presetDraft({ tiers: [["mnh"], ["mh", "mng"]], goodEnoughTiers: null });
    assert.deepEqual(d, draft([["mnh"], ["mh", "mng"]], 2));
    assert.deepEqual(tiersForSaving(d), { tiers: [["mnh"], ["mh", "mng"]], goodEnoughTiers: null });
  });

  it("keeps a line that is not after the last tier", () => {
    const d = presetDraft({ tiers: [["mnh"], ["mh"], ["u"]], goodEnoughTiers: 1 });
    assert.equal(d.line, 1);
    assert.deepEqual(tiersForSaving(d).goodEnoughTiers, 1);
  });

  it("opens a new preset empty", () => {
    assert.deepEqual(presetDraft({ tiers: [], goodEnoughTiers: null }), draft([], 0));
  });
});

describe("moveToNewTier", () => {
  it("adds the first condition as the one tier, good enough", () => {
    assert.deepEqual(moveToNewTier(draft([], 0), "mnh", 0, true), draft([["mnh"]], 1));
  });

  it("appends a tier above the default line, which stays after the last tier", () => {
    assert.deepEqual(
      moveToNewTier(draft([["mnh"]], 1), "mh", 1, true),
      draft([["mnh"], ["mh"]], 2)
    );
  });

  it("appends a tier below the line, which then is no longer the default", () => {
    const next = moveToNewTier(draft([["mnh"]], 1), "u", 1, false);
    assert.deepEqual(next, draft([["mnh"], ["u"]], 1));
    assert.equal(tiersForSaving(next).goodEnoughTiers, 1);
  });

  it("inserts between tiers above the line and moves the line down with it", () => {
    assert.deepEqual(
      moveToNewTier(draft([["mnh"], ["mh"], ["u"]], 2), "mng", 1, true),
      draft([["mnh"], ["mng"], ["mh"], ["u"]], 3)
    );
  });

  it("inserts below the line without moving it", () => {
    assert.deepEqual(
      moveToNewTier(draft([["mnh"], ["mh"], ["u"]], 1), "mng", 2, true),
      draft([["mnh"], ["mh"], ["mng"], ["u"]], 1)
    );
  });

  it("takes a condition out of a shared tier into a tier of its own", () => {
    assert.deepEqual(
      moveToNewTier(draft([["mnh"], ["mh", "mng"]], 2), "mng", 2, true),
      draft([["mnh"], ["mh"], ["mng"]], 3)
    );
  });

  it("moves a condition that had its own tier, the emptied tier going", () => {
    // `u` from the last tier to the top: gap 0.
    assert.deepEqual(
      moveToNewTier(draft([["mnh"], ["mh"], ["u"]], 2), "u", 0, true),
      draft([["u"], ["mnh"], ["mh"]], 3)
    );
    // `mnh` from the top to below everything, under the line.
    assert.deepEqual(
      moveToNewTier(draft([["mnh"], ["mh"], ["u"]], 2), "mnh", 3, false),
      draft([["mh"], ["u"], ["mnh"]], 1)
    );
  });
});

describe("moveToTier", () => {
  it("joins a tier as one of equal standing", () => {
    assert.deepEqual(
      moveToTier(draft([["mnh"], ["mh"]], 2), "mng", 1),
      draft([["mnh"], ["mh", "mng"]], 2)
    );
  });

  it("merges two tiers by moving the only condition of one, the line following", () => {
    assert.deepEqual(
      moveToTier(draft([["mnh"], ["mh"], ["u"]], 2), "mnh", 1),
      draft([["mh", "mnh"], ["u"]], 1)
    );
  });

  it("does nothing when the condition is already there or the tier is not", () => {
    const d = draft([["mnh"], ["mh"]], 2);
    assert.equal(moveToTier(d, "mnh", 0), d);
    assert.equal(moveToTier(d, "mnh", 5), d);
  });
});

describe("removeCondition", () => {
  it("leaves a condition out, and its tier when it was alone", () => {
    assert.deepEqual(removeCondition(draft([["mnh"], ["mh"], ["u"]], 2), "mh"), draft([["mnh"], ["u"]], 1));
    assert.deepEqual(removeCondition(draft([["mnh"], ["mh", "mng"]], 2), "mng"), draft([["mnh"], ["mh"]], 2));
  });

  it("never leaves the line above the first tier", () => {
    assert.deepEqual(removeCondition(draft([["mnh"], ["u"]], 1), "mnh"), draft([["u"]], 1));
  });

  it("empties the preset", () => {
    assert.deepEqual(removeCondition(draft([["mnh"]], 1), "mnh"), draft([], 0));
  });
});

describe("moveTier / mergeTierUp / moveLine", () => {
  it("swaps a tier with its neighbour, the line staying where it is counted", () => {
    assert.deepEqual(moveTier(draft([["a"], ["b"], ["c"]], 1), 2, -1), draft([["a"], ["c"], ["b"]], 1));
    assert.deepEqual(moveTier(draft([["a"], ["b"]], 2), 0, 1), draft([["b"], ["a"]], 2));
  });

  it("does not move a tier past either end", () => {
    const d = draft([["a"], ["b"]], 2);
    assert.equal(moveTier(d, 0, -1), d);
    assert.equal(moveTier(d, 1, 1), d);
  });

  it("merges a tier into the one above", () => {
    assert.deepEqual(mergeTierUp(draft([["a"], ["b"], ["c"]], 3), 1), draft([["a", "b"], ["c"]], 2));
    assert.deepEqual(mergeTierUp(draft([["a"], ["b"], ["c"]], 1), 2), draft([["a"], ["b", "c"]], 1));
    // Merging across the line: the merged tier stands where the upper one stood.
    assert.deepEqual(mergeTierUp(draft([["a"], ["b"], ["c"]], 1), 1), draft([["a", "b"], ["c"]], 1));
  });

  it("steps the line between the first tier and the end", () => {
    const d = draft([["a"], ["b"], ["c"]], 2);
    assert.equal(moveLine(d, 1).line, 1);
    assert.equal(moveLine(d, 0).line, 1);
    assert.equal(moveLine(d, 9).line, 3);
  });
});
