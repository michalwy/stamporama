import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  bestCopy,
  compareCopies,
  judgeCopy,
  positionStatus,
  worthReplacing,
  type GoalCopy,
  type GoalStandard,
} from "../../src/lib/collecting-goal-judging-rules";

// How a copy is judged in a collecting goal (#3124; ADR-0087 §7, §9): the tier before the
// certificate step (#3145), formats apart, and the *keep this one* marker.

/** MNH › MH = MNG › U with the line after the second tier; from 200 a guarantee, from 1,000 a photo
 *  certificate. */
const goal: GoalStandard = {
  preset: {
    entries: [
      { conditionId: "mnh", rank: 0 },
      { conditionId: "mh", rank: 1 },
      { conditionId: "mng", rank: 1 },
      { conditionId: "u", rank: 2 },
    ],
    goodEnoughRank: 1,
  },
  ladder: [
    { minValue: 200, certificateStatusId: "guarantee" },
    { minValue: 1000, certificateStatusId: "photo" },
  ],
};

function copy(over: Partial<GoalCopy> = {}): GoalCopy {
  return {
    conditionId: "mnh",
    certificateStatusId: null,
    formatId: null,
    keepThisOne: false,
    value: 50,
    ...over,
  };
}

describe("judging a copy", () => {
  it("reads fine on or above the line with nothing required", () => {
    const judged = judgeCopy(goal, copy({ conditionId: "mh" }));
    assert.equal(judged.standing, "fine");
    assert.equal(judged.tier, 1);
    assert.equal(judged.belowLine, false);
    assert.deepEqual(judged.certificate, { kind: "none" });
  });

  it("reads below the line under it", () => {
    const judged = judgeCopy(goal, copy({ conditionId: "u" }));
    assert.equal(judged.standing, "below_line");
    assert.equal(judged.belowLine, true);
  });

  it("reads without the required certificate before it reads the tier", () => {
    // A top-tier copy and a copy below the line, both worth 350 with no certificate.
    assert.equal(judgeCopy(goal, copy({ value: 350 })).standing, "without_certificate");
    const low = judgeCopy(goal, copy({ conditionId: "u", value: 350 }));
    assert.equal(low.standing, "without_certificate");
    assert.equal(low.belowLine, true);
    // With the certificate the tier speaks.
    assert.equal(judgeCopy(goal, copy({ value: 350, certificateStatusId: "guarantee" })).standing, "fine");
    assert.equal(
      judgeCopy(goal, copy({ conditionId: "u", value: 350, certificateStatusId: "photo" })).standing,
      "below_line"
    );
  });

  it("states a value it does not have as not checked and does not count it against the copy", () => {
    const judged = judgeCopy(goal, copy({ value: null }));
    assert.deepEqual(judged.certificate, { kind: "not_checked" });
    assert.equal(judged.lacksCertificate, false);
    assert.equal(judged.standing, "fine");
  });

  it("does not count a copy whose condition is off the list", () => {
    const judged = judgeCopy(goal, copy({ conditionId: "fdc" }));
    assert.equal(judged.offList, true);
    assert.equal(judged.counts, false);
    assert.equal(judged.standing, null);
    assert.equal(judged.tier, null);
  });

  it("reads a copy marked keep this one as fine, whatever the goal would say of it", () => {
    for (const over of [
      { conditionId: "u" },
      { value: 5000 },
      { conditionId: "u", value: 5000 },
      { conditionId: "fdc" },
    ]) {
      const judged = judgeCopy(goal, copy({ ...over, keepThisOne: true }));
      assert.equal(judged.standing, "fine");
      assert.equal(judged.counts, true);
      assert.equal(judged.kept, true);
    }
    // What it would have read stays stated, for a screen that explains the marker.
    assert.equal(judgeCopy(goal, copy({ value: 5000, keepThisOne: true })).lacksCertificate, true);
  });

  it("has no tier and no line with no preset: every condition counts and is fine", () => {
    const anyCondition: GoalStandard = { preset: null, ladder: goal.ladder };
    const judged = judgeCopy(anyCondition, copy({ conditionId: "fdc" }));
    assert.equal(judged.counts, true);
    assert.equal(judged.offList, false);
    assert.equal(judged.tier, null);
    assert.equal(judged.standing, "fine");
    // The ladder still asks.
    assert.equal(
      judgeCopy(anyCondition, copy({ conditionId: "fdc", value: 350 })).standing,
      "without_certificate"
    );
  });
});

describe("a position's status", () => {
  const status = (...copies: GoalCopy[]) => positionStatus(copies.map((c) => judgeCopy(goal, c)));

  it("is missing with no copy, and with only copies off the list", () => {
    assert.equal(status(), "missing");
    assert.equal(status(copy({ conditionId: "fdc" })), "missing");
  });

  it("is the standing of the best copy", () => {
    assert.equal(status(copy({ conditionId: "u" })), "below_line");
    assert.equal(status(copy({ conditionId: "u" }), copy({ conditionId: "mng" })), "fine");
    assert.equal(status(copy({ value: 350 })), "without_certificate");
  });

  it("reads the finer copy lacking its certificate, not a worse one that needs none (#3145)", () => {
    // MNH at 350 with no certificate; U at 40, where nothing is required.
    assert.equal(status(copy({ value: 350 }), copy({ conditionId: "u", value: 40 })), "without_certificate");
    assert.equal(
      status(copy({ value: 350 }), copy({ conditionId: "mh", value: 250, certificateStatusId: "guarantee" })),
      "without_certificate"
    );
  });

  it("reads the copy that meets the requirement within one tier", () => {
    // MH and MNG share a tier: the certified MNG is the best of the two.
    assert.equal(
      status(
        copy({ conditionId: "mh", value: 350 }),
        copy({ conditionId: "mng", value: 300, certificateStatusId: "guarantee" })
      ),
      "fine"
    );
  });

  it("is fine with a kept copy among the others", () => {
    assert.equal(status(copy({ conditionId: "u", keepThisOne: true }), copy({ value: 350 })), "fine");
  });

  it("reads the copies of every format together", () => {
    assert.equal(status(copy({ conditionId: "u" }), copy({ formatId: "block4" })), "fine");
  });
});

describe("comparing two copies", () => {
  it("decides by the tier within one certificate group", () => {
    assert.deepEqual(compareCopies(goal, copy(), copy({ conditionId: "u" })), {
      result: "better",
      by: "tier",
    });
    assert.deepEqual(compareCopies(goal, copy({ conditionId: "u" }), copy({ conditionId: "mh" })), {
      result: "worse",
      by: "tier",
    });
  });

  it("reads two conditions of one tier as the same", () => {
    assert.deepEqual(compareCopies(goal, copy({ conditionId: "mh" }), copy({ conditionId: "mng" })), {
      result: "same",
    });
  });

  it("puts the tier before the certificate step (#3145)", () => {
    // MNH lacking its certificate beats U, of which none is asked — and the other way round loses.
    const lacking = copy({ value: 350 });
    const meeting = copy({ conditionId: "u", value: 40 });
    assert.deepEqual(compareCopies(goal, lacking, meeting), { result: "better", by: "tier" });
    assert.deepEqual(compareCopies(goal, meeting, lacking), { result: "worse", by: "tier" });
    // Even against a worse copy that has its certificate.
    const certified = copy({ conditionId: "u", value: 300, certificateStatusId: "guarantee" });
    assert.deepEqual(compareCopies(goal, lacking, certified), { result: "better", by: "tier" });
    // Both lacking: the tier decides.
    assert.deepEqual(compareCopies(goal, copy({ value: 350 }), copy({ conditionId: "u", value: 300 })), {
      result: "better",
      by: "tier",
    });
  });

  it("decides by the certificate step within one tier", () => {
    const lacking = copy({ conditionId: "mh", value: 350 });
    const meeting = copy({ conditionId: "mng", value: 300, certificateStatusId: "guarantee" });
    assert.deepEqual(compareCopies(goal, meeting, lacking), { result: "better", by: "certificate" });
    assert.deepEqual(compareCopies(goal, lacking, meeting), { result: "worse", by: "certificate" });
    // A copy whose value asks for nothing meets the requirement too.
    const none = copy({ conditionId: "mng", value: 40 });
    assert.deepEqual(compareCopies(goal, none, lacking), { result: "better", by: "certificate" });
  });

  it("does not let a stronger certificate at the same tier be better", () => {
    const guaranteed = copy({ value: 350, certificateStatusId: "guarantee" });
    const photographed = copy({ value: 350, certificateStatusId: "photo" });
    assert.deepEqual(compareCopies(goal, photographed, guaranteed), { result: "same" });
  });

  it("keeps formats apart", () => {
    assert.deepEqual(compareCopies(goal, copy({ formatId: "block4" }), copy({ conditionId: "u" })), {
      result: "not_comparable",
      reason: "format",
    });
    assert.deepEqual(
      compareCopies(goal, copy({ formatId: "block4" }), copy({ formatId: "block4", conditionId: "u" })),
      { result: "better", by: "tier" }
    );
  });

  it("does not compare a condition off the list, or a copy with a candidate set", () => {
    assert.deepEqual(compareCopies(goal, copy(), copy({ conditionId: "fdc" })), {
      result: "not_comparable",
      reason: "off_list",
    });
    assert.deepEqual(compareCopies(goal, copy({ candidateSet: true }), copy({ conditionId: "u" })), {
      result: "not_comparable",
      reason: "candidate_set",
    });
  });

  it("has only the certificate step to go by with no preset", () => {
    const anyCondition: GoalStandard = { preset: null, ladder: goal.ladder };
    assert.deepEqual(compareCopies(anyCondition, copy(), copy({ conditionId: "fdc" })), {
      result: "same",
    });
    assert.deepEqual(
      compareCopies(anyCondition, copy({ value: 350, certificateStatusId: "guarantee" }), copy({ value: 350 })),
      { result: "better", by: "certificate" }
    );
  });
});

describe("what is worth replacing", () => {
  it("proposes a better copy, and never against a copy marked keep this one", () => {
    const held = copy({ conditionId: "u" });
    assert.equal(worthReplacing(goal, copy(), held), true);
    assert.equal(worthReplacing(goal, copy(), { ...held, keepThisOne: true }), false);
    assert.equal(worthReplacing(goal, copy({ conditionId: "u" }), held), false);
    assert.equal(worthReplacing(goal, copy({ conditionId: "u" }), copy()), false);
    assert.equal(worthReplacing(goal, copy({ formatId: "block4" }), held), false);
  });

  it("picks the best copy of one format and names those it could not compare", () => {
    const u = copy({ conditionId: "u" });
    const mh = copy({ conditionId: "mh" });
    const mng = copy({ conditionId: "mng" });
    const fdc = copy({ conditionId: "fdc" });
    const block = copy({ formatId: "block4" });
    const lacking = copy({ value: 350 });
    const picked = bestCopy(goal, [u, mh, mng, fdc, block, lacking], null);
    // MNH ranks first even without its certificate (#3145).
    assert.equal(picked.best, lacking);
    assert.deepEqual(picked.notCompared, [fdc]);
    // MH and MNG are one tier: the first given stays.
    assert.equal(bestCopy(goal, [u, mh, mng], null).best, mh);
    assert.equal(bestCopy(goal, [u, mh, block], "block4").best, block);
    assert.equal(bestCopy(goal, [u, mh], "block4").best, null);
  });
});
