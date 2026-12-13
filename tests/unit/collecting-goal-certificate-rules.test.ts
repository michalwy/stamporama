import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  certificateRequirement,
  ladderSteps,
  LadderError,
  normalizeLadder,
  statusesMeeting,
  stepReached,
  type CertStepRow,
} from "../../src/lib/collecting-goal-certificate-rules";

// A collecting goal's certificate ladder (#3124; ADR-0087 §6): the step a value reaches and whether
// a copy's certificate status meets it.

/** From 200: a guarantee or a signature. From 1,000: a photo certificate. */
const ladder: CertStepRow[] = [
  { minValue: 1000, certificateStatusId: "photo" },
  { minValue: 200, certificateStatusId: "guarantee" },
  { minValue: 200, certificateStatusId: "signature" },
];

describe("certificate ladder: steps", () => {
  it("orders the steps by value and reads rows of one threshold as one step", () => {
    assert.deepEqual(ladderSteps(ladder), [
      { minValue: 200, certificateStatusIds: ["guarantee", "signature"] },
      { minValue: 1000, certificateStatusIds: ["photo"] },
    ]);
  });

  it("reaches the highest step whose threshold the value is at or above", () => {
    assert.equal(stepReached(ladder, 199.99), null);
    assert.equal(stepReached(ladder, 200)?.minValue, 200);
    assert.equal(stepReached(ladder, 999.99)?.minValue, 200);
    assert.equal(stepReached(ladder, 1000)?.minValue, 1000);
    assert.equal(stepReached(ladder, 25_000)?.minValue, 1000);
  });

  it("lets the statuses of the higher steps meet a lower one", () => {
    const [low, high] = ladderSteps(ladder);
    assert.deepEqual(statusesMeeting(ladder, low), ["guarantee", "signature", "photo"]);
    assert.deepEqual(statusesMeeting(ladder, high), ["photo"]);
  });
});

describe("certificate ladder: what it asks of a copy", () => {
  it("is met by a status of the step reached", () => {
    const requirement = certificateRequirement(ladder, 350, "guarantee");
    assert.equal(requirement.kind, "required");
    assert.equal(requirement.kind === "required" && requirement.met, true);
    assert.equal(requirement.kind === "required" && requirement.step.minValue, 200);
  });

  it("is met by any of several statuses on one step", () => {
    const requirement = certificateRequirement(ladder, 350, "signature");
    assert.equal(requirement.kind === "required" && requirement.met, true);
  });

  it("is met by a status from a higher step", () => {
    const requirement = certificateRequirement(ladder, 350, "photo");
    assert.equal(requirement.kind === "required" && requirement.met, true);
  });

  it("is not met by a status of a lower step", () => {
    const requirement = certificateRequirement(ladder, 1500, "guarantee");
    assert.equal(requirement.kind, "required");
    assert.equal(requirement.kind === "required" && requirement.met, false);
    assert.deepEqual(requirement.kind === "required" && requirement.acceptedStatusIds, ["photo"]);
  });

  it("is not met by a status that is on no step", () => {
    const requirement = certificateRequirement(ladder, 350, "opinion");
    assert.equal(requirement.kind === "required" && requirement.met, false);
  });

  it("is not met by no certificate", () => {
    const requirement = certificateRequirement(ladder, 350, null);
    assert.equal(requirement.kind === "required" && requirement.met, false);
  });

  it("asks for nothing below the lowest threshold, whatever the copy has", () => {
    assert.deepEqual(certificateRequirement(ladder, 199.99, null), { kind: "none" });
    assert.deepEqual(certificateRequirement(ladder, 0, "photo"), { kind: "none" });
  });

  it("reads not checked with no value, never as a value of zero", () => {
    assert.deepEqual(certificateRequirement(ladder, null, null), { kind: "not_checked" });
    assert.deepEqual(certificateRequirement(ladder, null, "photo"), { kind: "not_checked" });
  });

  it("asks for nothing when the goal has no ladder, with a value or without", () => {
    assert.deepEqual(certificateRequirement([], 5000, null), { kind: "none" });
    assert.deepEqual(certificateRequirement([], null, null), { kind: "none" });
  });
});

describe("certificate ladder: what an editor hands in", () => {
  it("stores one row per threshold and status, lowest threshold first", () => {
    assert.deepEqual(
      normalizeLadder([
        { minValue: 1000, certificateStatusIds: ["photo"] },
        { minValue: 200, certificateStatusIds: ["guarantee", "signature", "guarantee"] },
        { minValue: 200.004, certificateStatusIds: ["signature"] },
      ]),
      [
        { minValue: 200, certificateStatusId: "guarantee" },
        { minValue: 200, certificateStatusId: "signature" },
        { minValue: 1000, certificateStatusId: "photo" },
      ]
    );
  });

  it("lets one status sit on several steps", () => {
    const rows = normalizeLadder([
      { minValue: 200, certificateStatusIds: ["guarantee", "photo"] },
      { minValue: 1000, certificateStatusIds: ["photo"] },
    ]);
    assert.equal(rows.length, 3);
  });

  it("refuses a negative threshold, an amount too large and a step with no status", () => {
    assert.throws(() => normalizeLadder([{ minValue: -1, certificateStatusIds: ["a"] }]), LadderError);
    assert.throws(
      () => normalizeLadder([{ minValue: 1e9, certificateStatusIds: ["a"] }]),
      LadderError
    );
    assert.throws(
      () => normalizeLadder([{ minValue: Number.NaN, certificateStatusIds: ["a"] }]),
      LadderError
    );
    assert.throws(() => normalizeLadder([{ minValue: 200, certificateStatusIds: [] }]), LadderError);
  });
});
