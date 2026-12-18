import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  goalChangeAside,
  goalChangeReadings,
  goalChangeText,
  shownGoalChange,
  type ChangeCopy,
} from "../../src/lib/collecting-goal-change-rules";
import type { GoalHintNames } from "../../src/lib/collecting-goal-hint-rules";
import type { GoalStandard } from "../../src/lib/collecting-goal-judging-rules";
import type { IntakeGoalHints, IntakeHintCopy } from "../../src/lib/collecting-goal-reads";

// What a copy on a purchase would change in its collecting goals (#3391): *now → with this copy*,
// both sides the goal mark's own reading.

// MNH above MH above U; only MNH is good enough; FDC is off the list.
const preset = {
  entries: [
    { conditionId: "mnh", rank: 0 },
    { conditionId: "mh", rank: 1 },
    { conditionId: "u", rank: 2 },
  ],
  goodEnoughRank: 0,
};
// From 1,000 a photo certificate.
const ladder = [{ minValue: 1000, certificateStatusId: "photo" }];
const standard: GoalStandard = { preset, ladder };

const names: GoalHintNames = {
  condition: (id) => id.toUpperCase(),
  certificateStatus: (id) => ({ photo: "Photo certificate" })[id] ?? id,
  amount: (value) => `${value.toLocaleString("en-US")} PLN`,
  itemNo: (no) => `#${no}`,
};

const held = (over: Partial<IntakeHintCopy> = {}): IntakeHintCopy => ({
  itemId: "held-1",
  itemNo: 2210,
  stampId: "s1",
  conditionId: "mh",
  certificateStatusId: null,
  formatId: null,
  keepThisOne: false,
  candidateSet: false,
  value: 60,
  hasFaults: false,
  ...over,
});

const hints = (
  copies: IntakeHintCopy[],
  values: Record<string, number | null> = { mnh: 100, mh: 60, u: 20, fdc: 10 },
  goals: { id: string; name: string; standard: GoalStandard }[] = [{ id: "g1", name: "Poland 1918–1939", standard }]
): IntakeGoalHints => ({
  baseCurrency: "PLN",
  goals: goals.map((g) => ({ ...g, rowNames: {} })),
  formatNames: {},
  stamps: {
    s1: {
      values,
      catalogue: null,
      goals: goals.map((g) => ({ goalId: g.id, positionId: "s1", rows: [null], copies })),
    },
  },
});

const copy = (over: Partial<ChangeCopy> = {}): ChangeCopy => ({
  itemId: "new-1",
  conditionId: "mnh",
  certificateStatusId: null,
  formatId: null,
  keepThisOne: false,
  ...over,
});

const one = (h: IntakeGoalHints, c: ChangeCopy) => {
  const [reading] = goalChangeReadings(h, "s1", c);
  return reading;
};

describe("now → with this copy", () => {
  it("fills a gap: Missing → Fine", () => {
    const r = one(hints([]), copy());
    assert.equal(r.kind, "improves");
    assert.equal(r.now, "missing");
    assert.equal(r.after, "fine");
    const text = goalChangeText(r, copy(), names);
    assert.equal(text.now, "nothing held counts for it");
    assert.equal(text.after, "MNH would fill the gap, good enough for the goal");
  });

  it("fills a gap below the line: Missing → Below line", () => {
    const r = one(hints([]), copy({ conditionId: "mh" }));
    assert.equal(r.kind, "improves");
    assert.equal(r.after, "below_line");
  });

  it("lifts a copy held below the line: Below line → Fine", () => {
    const r = one(hints([held()]), copy());
    assert.equal(r.kind, "improves");
    assert.equal(r.now, "below_line");
    assert.equal(r.after, "fine");
    assert.equal(r.held?.itemNo, 2210);
    const text = goalChangeText(r, copy(), names);
    assert.equal(text.now, "you hold #2210 in MH, below the goal's line");
    assert.equal(text.after, "MNH is good enough for the goal; this copy would serve the goal");
  });

  it("the same tier changes nothing", () => {
    const r = one(hints([held()]), copy({ conditionId: "mh" }));
    assert.equal(r.kind, "no_change");
    assert.equal(r.after, "below_line");
    assert.equal(goalChangeAside(r), "no change");
  });

  it("a better tier still below the line is a better copy", () => {
    const r = one(hints([held({ conditionId: "u", value: 20 })]), copy({ conditionId: "mh" }));
    assert.equal(r.kind, "better_copy");
    assert.equal(r.now, "below_line");
    assert.equal(r.after, "below_line");
    assert.equal(goalChangeAside(r), "better copy");
  });

  it("a worse copy changes nothing", () => {
    const r = one(hints([held({ conditionId: "mnh", value: 100 })]), copy({ conditionId: "u" }));
    assert.equal(r.kind, "no_change");
    assert.equal(r.now, "fine");
  });

  it("a kept copy held stays the one the goal reads", () => {
    const r = one(hints([held({ keepThisOne: true })]), copy());
    assert.equal(r.kind, "no_change");
    assert.equal(r.now, "fine");
    assert.equal(goalChangeText(r, copy(), names).after, "no change: the copy held is marked keep this one");
  });

  it("never counts the copy itself, also once it is in the collection", () => {
    const self = held({ itemId: "new-1", itemNo: 8328, conditionId: "mnh", value: 100 });
    const r = one(hints([self]), copy());
    assert.equal(r.now, "missing");
    assert.equal(r.after, "fine");
    assert.equal(r.kind, "improves");
  });

  it("a condition off the list changes nothing", () => {
    const r = one(hints([]), copy({ conditionId: "fdc" }));
    assert.equal(r.kind, "off_list");
    assert.equal(r.after, "missing");
    assert.equal(goalChangeText(r, copy({ conditionId: "fdc" }), names).after, "no change: FDC is not on the goal's condition priorities");
  });

  it("no condition yet: now → ?", () => {
    const r = one(hints([held()]), copy({ conditionId: null }));
    assert.equal(r.kind, "no_condition");
    assert.equal(r.now, "below_line");
    assert.equal(r.after, null);
  });

  it("a certificate: No cert. → Fine", () => {
    const h = hints([held({ conditionId: "mnh", value: 1200 })], { mnh: 1200, mh: 600, u: 20 });
    const r = one(h, copy({ certificateStatusId: "photo" }));
    assert.equal(r.now, "without_certificate");
    assert.equal(r.after, "fine");
    assert.equal(r.kind, "improves");
    assert.equal(
      goalChangeText(r, copy({ certificateStatusId: "photo" }), names).certificate,
      "requires Photo certificate from 1,000 PLN; this copy's certificate meets it"
    );
  });

  it("a format the goal does not collect here", () => {
    const rows: GoalStandard = {
      ...standard,
      formats: [{ id: "row-single", formatIds: [null] }],
    };
    const h = hints([], undefined, [{ id: "g1", name: "Singles", standard: rows }]);
    h.stamps.s1.goals[0].rows = ["row-single"];
    const r = one(h, copy({ formatId: "pair" }));
    assert.equal(r.kind, "not_collected");
    assert.equal(r.now, null);
  });

  it("nothing for a stamp no goal covers", () => {
    assert.deepEqual(goalChangeReadings(hints([]), "other", copy()), []);
    assert.deepEqual(goalChangeReadings(undefined, "s1", copy()), []);
  });
});

describe("the reading a chip shows", () => {
  it("is the goal the copy improves most", () => {
    const strict: GoalStandard = { preset: { ...preset, goodEnoughRank: 0 }, ladder: [] };
    const loose: GoalStandard = { preset: { ...preset, goodEnoughRank: 1 }, ladder: [] };
    const h = hints([held()], undefined, [
      { id: "loose", name: "Loose", standard: loose },
      { id: "strict", name: "Strict", standard: strict },
    ]);
    const readings = goalChangeReadings(h, "s1", copy());
    assert.deepEqual(
      readings.map((r) => [r.goalId, r.kind]),
      [
        ["loose", "better_copy"],
        ["strict", "improves"],
      ]
    );
    assert.equal(shownGoalChange(readings)?.goalId, "strict");
  });

  it("is null with no reading", () => {
    assert.equal(shownGoalChange([]), null);
  });
});
