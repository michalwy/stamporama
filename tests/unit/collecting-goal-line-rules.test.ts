import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  goalLineAnswer,
  goalLineChipText,
  goalLineReadings,
  goalLineText,
  loudestLineReading,
  type GoalLine,
} from "../../src/lib/collecting-goal-line-rules";
import type { GoalHintNames } from "../../src/lib/collecting-goal-hint-rules";
import type { GoalStandard } from "../../src/lib/collecting-goal-judging-rules";
import { goalMarkReading } from "../../src/lib/collecting-goal-mark-rules";
import type { IntakeGoalHints, IntakeHintCopy } from "../../src/lib/collecting-goal-reads";

// What a collecting goal says about a line of an auction lot or of a trade's receive side (#3130),
// with and without a settled condition. The verdict is the intake hint's own rule; these hold what
// it comes to for a line, and the words it is said in.

// MNH above MH above U; U is below the good enough line; FDC is off the list.
const preset = {
  entries: [
    { conditionId: "mnh", rank: 0 },
    { conditionId: "mh", rank: 1 },
    { conditionId: "u", rank: 2 },
  ],
  goodEnoughRank: 1,
};
// From 1,000 a photo certificate.
const ladder = [{ minValue: 1000, certificateStatusId: "photo" }];
const standard: GoalStandard = { preset, ladder };

const names: GoalHintNames = {
  condition: (id) => id.toUpperCase(),
  certificateStatus: (id) => ({ photo: "Photo certificate", gw: "Guarantee" })[id] ?? id,
  amount: (value) => `${value.toLocaleString("en-US")} PLN`,
  itemNo: (no) => `#${no}`,
};

const copy = (over: Partial<IntakeHintCopy> = {}): IntakeHintCopy => ({
  itemId: "item-123",
  itemNo: 123,
  stampId: "s1",
  conditionId: "mh",
  certificateStatusId: null,
  formatId: null,
  keepThisOne: false,
  candidateSet: false,
  value: 100,
  hasFaults: false,
  ...over,
});

/** One goal over the stamp `s1`, holding the copies given, at the values given per condition. */
const hints = (
  copies: IntakeHintCopy[],
  values: Record<string, number | null> = { mnh: 100, mh: 60, u: 20 }
): IntakeGoalHints => ({
  baseCurrency: "PLN",
  goals: [{ id: "g1", name: "Poland 1918–1939", standard, rowNames: {} }],
  formatNames: {},
  stamps: { s1: { values, catalogue: null, goals: [{ goalId: "g1", positionId: "s1", rows: [null], copies }] } },
});

const line = (over: Partial<GoalLine> = {}): GoalLine => ({
  conditionId: "mnh",
  certificateStatusId: null,
  formatId: null,
  ...over,
});

const read = (h: IntakeGoalHints, l: GoalLine) => {
  const [reading] = goalLineReadings(h, "s1", l);
  return { reading, chip: goalLineChipText(reading), text: goalLineText(reading, l, names) };
};

describe("a line with a settled condition", () => {
  it("would fill a missing position", () => {
    const { reading, chip, text } = read(hints([]), line());
    assert.equal(reading.verdict, "fills");
    assert.equal(reading.certificate, "none");
    assert.equal(chip, "Fills gap");
    assert.deepEqual(text, { line: "missing from the collection", certificate: null });
  });

  it("ranks above the copy held", () => {
    const { reading, chip, text } = read(hints([copy({ conditionId: "mh" })]), line({ conditionId: "mnh" }));
    assert.equal(reading.verdict, "better");
    assert.equal(chip, "Better");
    assert.equal(text.line, "better than #123 (MH), worth replacing");
  });

  it("ranks below the copy held", () => {
    const { reading, chip, text } = read(hints([copy({ conditionId: "mnh" })]), line({ conditionId: "u" }));
    assert.equal(reading.verdict, "worse");
    assert.equal(chip, "Held better");
    assert.equal(text.line, "you hold a better one: #123 (MNH)");
  });

  it("sits at the same tier as the copy held", () => {
    const { reading, chip, text } = read(hints([copy({ conditionId: "mh" })]), line({ conditionId: "mh" }));
    assert.equal(reading.verdict, "same");
    assert.equal(chip, "Same tier");
    assert.equal(text.line, "same tier as #123");
  });

  it("says a better line is not looked for when the held copy is kept on purpose", () => {
    const { reading, chip } = read(hints([copy({ conditionId: "u", keepThisOne: true })]), line());
    assert.equal(reading.verdict, "kept");
    assert.equal(chip, "Kept copy");
  });

  it("is not compared in a condition off the goal's list, or in another format", () => {
    const off = read(hints([copy()]), line({ conditionId: "fdc" }));
    assert.equal(off.reading.verdict, "not_compared");
    assert.equal(off.chip, "Off list");
    assert.equal(off.text.line, "FDC is not on this goal's list: compare with #123 yourself");

    const pair = read(hints([copy()]), line({ formatId: "pair" }));
    assert.equal(pair.reading.verdict, "not_compared");
    assert.equal(pair.chip, "Compare");
    assert.equal(pair.text.line, "#123 is in another format: compare yourself");
  });

  it("states a certificate requirement the line does not meet", () => {
    const priced = hints([], { mnh: 1400, mh: 600, u: 20 });
    const { reading, chip, text } = read(priced, line());
    assert.equal(reading.verdict, "fills");
    assert.equal(reading.certificate, "unmet");
    assert.equal(reading.value, 1400);
    assert.equal(chip, "Fills gap · cert. needed");
    assert.equal(text.certificate, "requires Photo certificate from 1,000 PLN; this copy has none");

    // A certificate that is on no step of the ladder does not meet it either.
    const weak = read(priced, line({ certificateStatusId: "gw" }));
    assert.equal(weak.reading.certificate, "unmet");
    assert.equal(
      weak.text.certificate,
      "requires Photo certificate from 1,000 PLN; this copy's certificate does not meet it"
    );
  });

  it("states a certificate requirement the line meets", () => {
    const priced = hints([], { mnh: 1400, mh: 600, u: 20 });
    const { reading, chip, text } = read(priced, line({ certificateStatusId: "photo" }));
    assert.equal(reading.certificate, "met");
    assert.equal(chip, "Fills gap · cert. ok");
    assert.equal(text.certificate, "requires Photo certificate from 1,000 PLN; the certificate stated meets it");
  });

  it("asks for nothing under the lowest threshold, and cannot check a stamp with no price", () => {
    // MH is worth 600 here: under the threshold whatever MNH is worth.
    const under = read(hints([], { mnh: 1400, mh: 600, u: 20 }), line({ conditionId: "mh" }));
    assert.equal(under.reading.certificate, "none");
    assert.equal(under.text.certificate, null);

    const unpriced = read(hints([], {}), line());
    assert.equal(unpriced.reading.certificate, "not_checked");
    assert.equal(unpriced.reading.value, null);
    assert.equal(unpriced.chip, "Fills gap");
    assert.equal(unpriced.text.certificate, "No price: certificate requirement not checked");
  });

  it("ranks a certified line above a held copy lacking its certificate", () => {
    const h = hints([copy({ conditionId: "mnh", value: 1400 })], { mnh: 1400, mh: 600, u: 20 });
    const { reading, text } = read(h, line({ certificateStatusId: "photo" }));
    assert.equal(reading.verdict, "better");
    assert.equal(text.line, "better than #123: has the required certificate");
  });

  it("says nothing for a stamp in no goal, or before the read has answered", () => {
    assert.deepEqual(goalLineReadings(hints([]), "other-stamp", line()), []);
    assert.deepEqual(goalLineReadings(undefined, "s1", line()), []);
    assert.deepEqual(goalLineReadings({ baseCurrency: "", goals: [], formatNames: {}, stamps: {} }, "s1", line()), []);
    assert.equal(loudestLineReading([]), null);
  });

  it("ranks a finer line lacking its certificate above a held copy of which none is asked", () => {
    // The tier comes before the certificate step (#3145): mint at 1,400 without the photo
    // certificate beats the used copy held, which at its own value needs none — and says the
    // certificate is still needed.
    const h = hints([copy({ conditionId: "u", value: 20 })], { mnh: 1400, mh: 600, u: 20 });
    const { reading, chip } = read(h, line());
    assert.equal(reading.verdict, "better");
    assert.equal(reading.certificate, "unmet");
    assert.equal(chip, "Better · cert. needed");
  });

  it("gives each goal its own reading, and the chip the loudest", () => {
    // The second goal has no preference and no ladder, and already holds the copy: same standing.
    const two: IntakeGoalHints = {
      baseCurrency: "PLN",
      goals: [
        { id: "g2", name: "Everything", standard: { preset: null, ladder: [] }, rowNames: {} },
        { id: "g1", name: "Poland 1918–1939", standard, rowNames: {} },
      ],
      formatNames: {},
      stamps: {
        s1: {
          values: { mnh: 600 },
          catalogue: null,
          goals: [
            { goalId: "g2", positionId: "s1", rows: [null], copies: [copy({ conditionId: "u" })] },
            { goalId: "g1", positionId: "s1", rows: [null], copies: [copy({ conditionId: "u" })] },
          ],
        },
      },
    };
    const readings = goalLineReadings(two, "s1", line());
    assert.deepEqual(readings.map((r) => [r.goalName, r.verdict, r.certificate]), [
      ["Everything", "same", "none"],
      ["Poland 1918–1939", "better", "none"],
    ]);
    const shown = loudestLineReading(readings);
    assert.equal(shown?.goalId, "g1");
    assert.equal(goalLineChipText(shown!), "Better");
  });

  it("prefers, among equal verdicts, the goal whose certificate requirement is unmet", () => {
    const both: IntakeGoalHints = {
      baseCurrency: "PLN",
      goals: [
        { id: "g2", name: "Everything", standard: { preset: null, ladder: [] }, rowNames: {} },
        { id: "g1", name: "Poland 1918–1939", standard, rowNames: {} },
      ],
      formatNames: {},
      stamps: {
        s1: {
          values: { mnh: 1400 },
          catalogue: null,
          goals: [
            { goalId: "g2", positionId: "s1", rows: [null], copies: [] },
            { goalId: "g1", positionId: "s1", rows: [null], copies: [] },
          ],
        },
      },
    };
    const shown = loudestLineReading(goalLineReadings(both, "s1", line()));
    assert.equal(shown?.goalId, "g1");
    assert.equal(shown?.certificate, "unmet");
  });
});

describe("a line whose condition is not settled", () => {
  const open = { conditionId: null, certificateStatusId: null, formatId: null };

  it("is answered by the stamp's own goal mark, whatever is held", () => {
    assert.deepEqual(goalLineAnswer(hints([]), "s1", open), { by: "stamp" });
    assert.deepEqual(goalLineAnswer(hints([copy()]), "s1", open), { by: "stamp" });
    assert.deepEqual(goalLineAnswer(undefined, "s1", open), { by: "stamp" });
    // Settled, the line itself answers.
    const settled = goalLineAnswer(hints([]), "s1", line());
    assert.equal(settled.by, "line");
    assert.equal(settled.by === "line" && settled.readings[0].verdict, "fills");
  });

  it("then reads missing, held and looked for in a better condition, or fine — the mark's rule", () => {
    // What `GoalMark` draws for the stamp is `goalMarkReading` over the copies held for it.
    const mark = (copies: IntakeHintCopy[]) => goalMarkReading(standard, copies);
    assert.equal(mark([]).status, "missing");
    const below = mark([copy({ conditionId: "u" })]);
    assert.equal(below.status, "below_line");
    assert.deepEqual(below.betterConditionIds, ["mnh", "mh"]);
    assert.equal(mark([copy({ conditionId: "mh" })]).status, "fine");
  });
});
