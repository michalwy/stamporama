import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  certificateAsked,
  goalHint,
  goalHintText,
  goalsAskCertificate,
  incomingThresholdValue,
  type GoalHintNames,
  type HintForm,
  type HintHeldCopy,
  type HintIncoming,
} from "../../src/lib/collecting-goal-hint-rules";
import type { GoalStandard } from "../../src/lib/collecting-goal-judging-rules";

// The goal hint at intake (#3126), row by row of the issue's table.

// MNH above MH = MNG above U; U is below the good enough line; FDC is off the list.
const preset = {
  entries: [
    { conditionId: "mnh", rank: 0 },
    { conditionId: "mh", rank: 1 },
    { conditionId: "mng", rank: 1 },
    { conditionId: "u", rank: 2 },
  ],
  goodEnoughRank: 1,
};
// From 500 a guarantee or a photo certificate; from 1,000 a photo certificate.
const ladder = [
  { minValue: 500, certificateStatusId: "gw" },
  { minValue: 1000, certificateStatusId: "photo" },
];
const standard: GoalStandard = { preset, ladder };
const noPreset: GoalStandard = { preset: null, ladder: [] };

const incoming = (over: Partial<HintIncoming> = {}): HintIncoming => ({
  conditionId: "mnh",
  certificateStatusId: null,
  formatId: null,
  value: 100,
  hasFaults: false,
  ...over,
});

let no = 122;
const held = (over: Partial<HintHeldCopy> = {}): HintHeldCopy => {
  no += 1;
  return {
    itemId: `item-${no}`,
    itemNo: no,
    conditionId: "u",
    certificateStatusId: null,
    formatId: null,
    keepThisOne: false,
    value: 100,
    hasFaults: false,
    replaceable: true,
    ...over,
  };
};
const c123 = (over: Partial<HintHeldCopy> = {}) => held({ itemId: "c123", itemNo: 123, ...over });

const names: GoalHintNames = {
  condition: (id) => id.toUpperCase(),
  certificateStatus: (id) => ({ gw: "a guarantee", photo: "a photo certificate" })[id] ?? id,
  amount: (v) => v.toLocaleString("en-US"),
  itemNo: (n) => `#${n}`,
};
const said = (h: ReturnType<typeof goalHint>, i: HintIncoming) => goalHintText(h, i, names);

describe("goalHint — the table of #3126", () => {
  it("nothing in the collection fills the position: missing, to collection", () => {
    const i = incoming();
    const hint = goalHint({ standard, incoming: i, held: [] });
    assert.equal(hint.kind, "missing");
    assert.deepEqual(hint.action, { kind: "to_collection" });
    assert.equal(said(hint, i).line, "missing from the collection");
    assert.equal(said(hint, i).certificate, null);
  });

  it("the incoming copy ranks above the best one held: better, replace, keep mine", () => {
    const i = incoming();
    const hint = goalHint({ standard, incoming: i, held: [c123()] });
    assert.equal(hint.kind, "better");
    assert.equal(hint.by, "tier");
    assert.deepEqual(hint.action, { kind: "replace", itemId: "c123", choose: false });
    assert.equal(hint.keepMineItemId, "c123");
    assert.equal(said(hint, i).line, "better than #123 (U), worth replacing");
  });

  it("the value exceeds a threshold and the incoming copy lacks the certificate", () => {
    const i = incoming({ value: 1200 });
    const hint = goalHint({ standard, incoming: i, held: [] });
    assert.equal(hint.kind, "missing");
    assert.equal(said(hint, i).certificate, "requires a photo certificate from 1,000; this copy has none");
    // A weaker certificate than the step asks for.
    const weak = incoming({ value: 1200, certificateStatusId: "gw" });
    assert.equal(
      said(goalHint({ standard, incoming: weak, held: [] }), weak).certificate,
      "requires a photo certificate from 1,000; this copy's certificate does not meet it"
    );
    // The lower step takes either status, and a met requirement says nothing.
    const lower = incoming({ value: 600 });
    assert.equal(
      said(goalHint({ standard, incoming: lower, held: [] }), lower).certificate,
      "requires a guarantee or a photo certificate from 500; this copy has none"
    );
    const met = incoming({ value: 600, certificateStatusId: "photo" });
    assert.equal(said(goalHint({ standard, incoming: met, held: [] }), met).certificate, null);
  });

  it("the held copy lacks the required certificate and the incoming one has it, in one tier", () => {
    // Held: MH without a certificate at 1,200. Incoming: MNG (the same tier), with the photo
    // certificate — within a tier the certificate step decides.
    const i = incoming({ conditionId: "mng", value: 1200, certificateStatusId: "photo" });
    const hint = goalHint({ standard, incoming: i, held: [c123({ conditionId: "mh", value: 1200 })] });
    assert.equal(hint.kind, "better");
    assert.equal(hint.by, "certificate");
    assert.deepEqual(hint.action, { kind: "replace", itemId: "c123", choose: false });
    assert.equal(said(hint, i).line, "better than #123: has the required certificate");
  });

  it("a worse condition with the certificate does not beat a finer one without it (#3145)", () => {
    // Held: MNH without a certificate at 1,200. Incoming: used, with the photo certificate — the
    // tier is decided before the certificate step: certify the copy held instead.
    const i = incoming({ conditionId: "u", value: 1200, certificateStatusId: "photo" });
    const hint = goalHint({ standard, incoming: i, held: [c123({ conditionId: "mnh", value: 1200 })] });
    assert.equal(hint.kind, "worse");
    assert.equal(hint.by, "tier");
  });

  it("same tier: a remark on faults or on a stronger certificate, compare", () => {
    const plain = incoming({ conditionId: "mng" });
    const same = goalHint({ standard, incoming: plain, held: [c123({ conditionId: "mh" })] });
    assert.equal(same.kind, "same");
    assert.equal(same.remark, null);
    assert.deepEqual(same.action, { kind: "compare" });
    assert.equal(same.keepMineItemId, null);
    assert.equal(said(same, plain).line, "same tier as #123");

    const faulty = incoming({ conditionId: "mh", hasFaults: true });
    const withFaults = goalHint({ standard, incoming: faulty, held: [c123({ conditionId: "mh" })] });
    assert.equal(said(withFaults, faulty).line, "same tier as #123; this copy has faults");

    const heldFaulty = goalHint({ standard, incoming: plain, held: [c123({ conditionId: "mh", hasFaults: true })] });
    assert.equal(said(heldFaulty, plain).line, "same tier as #123; #123 has faults");

    // Nothing is required at this value; the incoming copy's certificate is still the stronger one.
    const certified = incoming({ conditionId: "mh", certificateStatusId: "photo" });
    const stronger = goalHint({
      standard,
      incoming: certified,
      held: [c123({ conditionId: "mh", certificateStatusId: "gw" })],
    });
    assert.equal(stronger.kind, "same");
    assert.equal(said(stronger, certified).line, "same tier as #123; this copy has the stronger certificate");
  });

  it("the incoming copy ranks below: you hold a better one, nothing offered", () => {
    const i = incoming({ conditionId: "u" });
    const hint = goalHint({ standard, incoming: i, held: [c123({ conditionId: "mnh" })] });
    assert.equal(hint.kind, "worse");
    assert.equal(hint.action, null);
    assert.equal(said(hint, i).line, "you hold a better one: #123 (MNH)");
  });

  it("either condition is not on the preset's list: compare yourself", () => {
    const i = incoming();
    const heldOff = goalHint({ standard, incoming: i, held: [c123({ conditionId: "fdc" })] });
    assert.equal(heldOff.kind, "not_comparable");
    assert.equal(heldOff.reason, "off_list_held");
    assert.deepEqual(heldOff.action, { kind: "compare" });
    assert.equal(said(heldOff, i).line, "#123 (FDC) is not on this goal's list: compare yourself");

    const off = incoming({ conditionId: "fdc" });
    const incomingOff = goalHint({ standard, incoming: off, held: [c123()] });
    assert.equal(incomingOff.reason, "off_list_incoming");
    assert.equal(said(incomingOff, off).line, "FDC is not on this goal's list: compare with #123 yourself");
    const alone = goalHint({ standard, incoming: off, held: [] });
    assert.equal(alone.action, null);
    assert.equal(said(alone, off).line, "FDC is not on this goal's list");
  });

  it("no condition picked yet: what is held and what would be better", () => {
    const i = incoming({ conditionId: null, value: null });
    const hint = goalHint({ standard, incoming: i, held: [c123()] });
    assert.equal(hint.kind, "no_condition");
    assert.equal(hint.action, null);
    assert.deepEqual(hint.betterConditionIds, ["mnh", "mh", "mng"]);
    assert.equal(said(hint, i).line, "in collection: #123 U. Better would be: MNH, MH, MNG");
    // The value is not known before the condition is, so the certificate is not spoken of.
    assert.equal(said(hint, i).certificate, null);
    // The best held copy at the top tier: nothing would be better.
    const top = goalHint({ standard, incoming: i, held: [c123({ conditionId: "mnh" })] });
    assert.equal(said(top, i).line, "in collection: #123 MNH");
    // Nothing held is missing whatever the condition turns out to be.
    assert.equal(goalHint({ standard, incoming: i, held: [] }).kind, "missing");
  });

  it("no catalogue price in this condition: the requirement is not checked", () => {
    const i = incoming({ value: null });
    const hint = goalHint({ standard, incoming: i, held: [] });
    assert.equal(hint.certificate.kind, "not_checked");
    assert.equal(said(hint, i).certificate, "No price: certificate requirement not checked");
    // A goal with no ladder has nothing to check.
    assert.equal(goalHint({ standard: noPreset, incoming: i, held: [] }).certificate.kind, "none");
  });

  it("the held copy is marked keep this one: no replacement is proposed against it", () => {
    const i = incoming();
    const hint = goalHint({ standard, incoming: i, held: [c123({ keepThisOne: true })] });
    assert.equal(hint.kind, "kept");
    assert.equal(hint.action, null);
    assert.equal(hint.keepMineItemId, null);
    assert.equal(said(hint, i).line, "#123 (U) is marked keep this one, so no replacement is proposed");
    // A kept copy off the list fills the position, and is not compared.
    const keptOff = goalHint({ standard, incoming: i, held: [c123({ conditionId: "fdc", keepThisOne: true })] });
    assert.equal(keptOff.kind, "not_comparable");
    assert.equal(keptOff.action?.kind, "compare");
  });
});

describe("goalHint — beyond the table", () => {
  it("compares with the best held copy, and opens the picker when several could be replaced", () => {
    const i = incoming();
    const hint = goalHint({
      standard,
      incoming: i,
      held: [held({ conditionId: "u" }), c123({ conditionId: "mh" }), held({ conditionId: "u" })],
    });
    assert.equal(hint.against?.itemId, "c123");
    assert.deepEqual(hint.action, { kind: "replace", itemId: "c123", choose: true });
    assert.equal(said(hint, i).line, "better than #123 (MH), worth replacing");
  });

  it("two goals over one stamp: no replacement that worsens the other goal", () => {
    // This goal ranks mint first; the other wants used above mint.
    const usedFirst: GoalStandard = {
      preset: { entries: [{ conditionId: "u", rank: 0 }, { conditionId: "mnh", rank: 1 }], goodEnoughRank: null },
      ladder: [],
    };
    const i = incoming();
    const blocked = goalHint({
      standard,
      incoming: i,
      held: [c123()],
      others: [{ name: "Used Poland", standard: usedFirst }],
    });
    assert.equal(blocked.kind, "better");
    assert.deepEqual(blocked.action, { kind: "compare" });
    assert.equal(blocked.worsens, "Used Poland");
    assert.equal(blocked.keepMineItemId, null);
    assert.equal(
      said(blocked, i).line,
      "better than #123 (U), worth replacing — but replacing it would worsen the goal “Used Poland”"
    );
    // Another goal the swap improves or leaves as it is does not stand in the way.
    const fine = goalHint({
      standard,
      incoming: i,
      held: [c123()],
      others: [{ name: "Anything", standard: noPreset }, { name: "Mint too", standard }],
    });
    assert.equal(fine.action?.kind, "replace");
    // A goal that does not list the incoming condition cannot say the swap is harmless.
    const unlisted: GoalStandard = { preset: { entries: [{ conditionId: "u", rank: 0 }], goodEnoughRank: null }, ladder: [] };
    const silent = goalHint({ standard, incoming: i, held: [c123()], others: [{ name: "Used only", standard: unlisted }] });
    assert.equal(silent.worsens, "Used only");
  });

  it("a standard and a specialised checklist naming a stamp and its variant: the copy of the stamp above is not what Replaces offers", () => {
    // At the standard goal's position the held copy lies on the variant's sibling — a different
    // stamp — so the pair cannot be recorded by the Replaces button: compare, no replace.
    const i = incoming();
    const hint = goalHint({ standard, incoming: i, held: [c123({ replaceable: false })] });
    assert.equal(hint.kind, "better");
    assert.deepEqual(hint.action, { kind: "compare" });
    assert.equal(hint.keepMineItemId, null);
  });

  it("a batch of three copies of a missing stamp: only the first reads missing", () => {
    const first = goalHint({ standard, incoming: incoming({ conditionId: "mh" }), held: [] });
    assert.equal(first.kind, "missing");
    // The second sees the first, marked In collection in the same pass and not saved yet.
    const inBatch = held({ itemId: null, itemNo: null, conditionId: "mh", replaceable: false });
    const second = incoming({ conditionId: "mng" });
    const secondHint = goalHint({ standard, incoming: second, held: [inBatch] });
    assert.equal(secondHint.kind, "same");
    assert.equal(secondHint.action, null);
    assert.equal(said(secondHint, second).line, "same tier as another piece of this batch");
    // The third is better than the piece of the batch: said, with nothing to press.
    const third = incoming({ conditionId: "mnh" });
    const thirdHint = goalHint({ standard, incoming: third, held: [inBatch] });
    assert.equal(thirdHint.kind, "better");
    assert.equal(thirdHint.action, null);
    assert.equal(said(thirdHint, third).line, "better than another piece of this batch (MH), worth replacing");
  });

  it("a copy already being replaced is not compared", () => {
    const i = incoming();
    const hint = goalHint({ standard, incoming: i, held: [c123({ beingReplaced: true })] });
    assert.equal(hint.kind, "missing");
    const withAnother = goalHint({
      standard,
      incoming: i,
      held: [c123({ conditionId: "mnh", beingReplaced: true }), held({ itemId: "other", itemNo: 200, conditionId: "u" })],
    });
    assert.equal(withAnother.against?.itemId, "other");
    assert.equal(withAnother.kind, "better");
  });

  it("copies of different formats are not compared", () => {
    const i = incoming({ formatId: "block" });
    const hint = goalHint({ standard, incoming: i, held: [c123({ conditionId: "u" })] });
    assert.equal(hint.kind, "not_comparable");
    assert.equal(hint.reason, "format");
    assert.deepEqual(hint.action, { kind: "compare" });
    assert.equal(said(hint, i).line, "#123 is in another format: compare yourself");
    // With a copy of the same format beside it, that one is compared.
    const both = goalHint({
      standard,
      incoming: i,
      held: [c123({ conditionId: "u" }), held({ itemId: "blk", itemNo: 300, formatId: "block", conditionId: "mnh" })],
    });
    assert.equal(both.kind, "same");
    assert.equal(both.against?.itemId, "blk");
  });

  it("a held copy not settled between several stamps is named, not ranked", () => {
    const i = incoming();
    const hint = goalHint({ standard, incoming: i, held: [c123({ candidateSet: true })] });
    assert.equal(hint.reason, "candidate_set");
    assert.equal(said(hint, i).line, "#123 is not settled between several stamps: compare yourself");
  });

  it("a goal with no condition preference: any copy is of the same standing", () => {
    const i = incoming();
    const hint = goalHint({ standard: noPreset, incoming: i, held: [c123()] });
    assert.equal(hint.kind, "same");
    const none = goalHint({ standard: noPreset, incoming: incoming({ conditionId: null }), held: [c123()] });
    assert.equal(none.kind, "no_condition");
    assert.deepEqual(none.betterConditionIds, []);
  });

  it("says when a goal's ladder reaches the value, for showing the certificate field", () => {
    assert.equal(certificateAsked(standard, 499), false);
    assert.equal(certificateAsked(standard, 500), true);
    assert.equal(certificateAsked(standard, null), false);
    assert.equal(certificateAsked(noPreset, 5000), false);
  });
});

describe("the piece as a form holds it (#3126)", () => {
  // 100 EUR in MNH on file, nothing in U; one euro is four in the base currency.
  const stamp = {
    values: { mnh: 400, u: null },
    catalogue: { currency: "EUR", rate: 4 },
    goals: [{ goalId: "g", positionId: "s", rows: [null], copies: [] }],
  };
  const form = (over: Partial<HintForm> = {}): HintForm => ({
    conditionId: "mnh",
    certificateStatusId: "",
    formatId: "",
    hasFaults: false,
    ...over,
  });

  it("reads the value on file for the picked condition, and none before a condition is picked", () => {
    assert.equal(incomingThresholdValue(stamp, form()), 400);
    assert.equal(incomingThresholdValue(stamp, form({ conditionId: "u" })), null);
    assert.equal(incomingThresholdValue(stamp, form({ conditionId: "" })), null);
  });

  it("counts a figure typed in the step before it is saved, in base currency", () => {
    const typed = (amount: string, currency: string | null = "EUR") => ({ typed: { amount, currency } });
    assert.equal(incomingThresholdValue(stamp, form(typed("300"))), 1200);
    assert.equal(incomingThresholdValue(stamp, form({ conditionId: "u", ...typed("12,50") })), 50);
    // Blank, not a number, or in a currency the read knows no rate for: what is on file.
    assert.equal(incomingThresholdValue(stamp, form(typed(" "))), 400);
    assert.equal(incomingThresholdValue(stamp, form(typed("abc"))), 400);
    assert.equal(incomingThresholdValue(stamp, form(typed("300", "USD"))), 400);
    assert.equal(incomingThresholdValue({ ...stamp, catalogue: { currency: "EUR", rate: null } }, form(typed("300"))), 400);
    // With a certificate chosen the field holds the price with that certificate: not the threshold's.
    assert.equal(incomingThresholdValue(stamp, form({ certificateStatusId: "photo", ...typed("900") })), 400);
  });

  it("says when a goal over the stamp asks for a certificate at that value", () => {
    const hints = (value: GoalStandard) => ({
      baseCurrency: "PLN",
      goals: [{ id: "g", name: "Goal", standard: value, rowNames: {} }],
      formatNames: {},
      stamps: { s: stamp },
    });
    // 400 is under the first step at 500; a typed 300 EUR comes to 1,200.
    assert.equal(goalsAskCertificate(hints(standard), "s", form()), false);
    assert.equal(goalsAskCertificate(hints(standard), "s", form({ typed: { amount: "300", currency: "EUR" } })), true);
    assert.equal(goalsAskCertificate(hints(noPreset), "s", form({ typed: { amount: "300", currency: "EUR" } })), false);
    // No goal over the stamp, no stamp, nothing read yet: never.
    assert.equal(goalsAskCertificate(hints(standard), "other", form()), false);
    assert.equal(goalsAskCertificate(hints(standard), null, form()), false);
    assert.equal(goalsAskCertificate(undefined, "s", form()), false);
  });
});
