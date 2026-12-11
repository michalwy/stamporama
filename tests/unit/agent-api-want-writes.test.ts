import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ANY_VALUE,
  MISSING_WANTS_LISTED,
  NO_CERTIFICATE,
  SINGLE_FORMAT,
  missingWantsPreview,
  readAcceptanceAxis,
} from "../../src/lib/agent-api/want-writes";
import { isApiError } from "../../src/lib/agent-api/errors";

// What a want write sends (#2981) — an acceptance set named in the read's own words.
//
// **A write spells a set exactly as `list_wants` reads it back**, so an agent copies one want's
// terms to another without translating: `(any)` is the empty set, `(no certificate)` and `(single)`
// are the null members. The rules pinned here are the ones a later reader might "simplify": both
// spellings of *any* are taken, `(any)` beside a value is refused rather than read either way, and a
// parenthesised token that is not the axis's own null member is refused rather than looked up as a
// dictionary name.

function refusal(run: () => unknown): { message: string; accepted?: readonly string[] } {
  try {
    run();
  } catch (error) {
    assert.ok(isApiError(error), `expected an agent-facing refusal, got ${String(error)}`);
    return { message: error.message, accepted: error.accepted };
  }
  assert.fail("expected a refusal");
}

describe("readAcceptanceAxis (#2981)", () => {
  it("reads an empty list and a lone (any) as the same thing: the want takes anything", () => {
    assert.deepEqual(readAcceptanceAxis([], NO_CERTIFICATE, "certificates"), { any: true, names: [], withNull: false });
    assert.deepEqual(readAcceptanceAxis([ANY_VALUE], null, "conditions"), { any: true, names: [], withNull: false });
    assert.deepEqual(readAcceptanceAxis([ANY_VALUE, ANY_VALUE], SINGLE_FORMAT, "formats").any, true);
  });

  it("refuses (any) beside a value, because only the agent knows which it meant", () => {
    const { message } = refusal(() => readAcceptanceAxis([ANY_VALUE, "MNH"], null, "conditions"));
    assert.match(message, /"conditions"/);
    assert.match(message, /alone/);
  });

  it("reads the axis's null member as a member, beside named values", () => {
    assert.deepEqual(readAcceptanceAxis([NO_CERTIFICATE, "PZF"], NO_CERTIFICATE, "certificates"), {
      any: false,
      names: ["PZF"],
      withNull: true,
    });
    assert.deepEqual(readAcceptanceAxis([SINGLE_FORMAT], SINGLE_FORMAT, "formats"), {
      any: false,
      names: [],
      withNull: true,
    });
  });

  it("refuses a null member on the wrong axis, and conditions have none", () => {
    const onFormats = refusal(() => readAcceptanceAxis([NO_CERTIFICATE], SINGLE_FORMAT, "formats"));
    assert.deepEqual(onFormats.accepted, [ANY_VALUE, SINGLE_FORMAT]);
    const onConditions = refusal(() => readAcceptanceAxis([SINGLE_FORMAT], null, "conditions"));
    assert.deepEqual(onConditions.accepted, [ANY_VALUE]);
  });

  it("keeps each name once, in the order sent, trimmed", () => {
    assert.deepEqual(readAcceptanceAxis([" MNH", "U", "MNH "], null, "conditions").names, ["MNH", "U"]);
  });
});

describe("missingWantsPreview (#2981)", () => {
  const figures = { issues: 3, issuesWithoutChecklist: 1, issuesWithGaps: 2, missing: 0, toCreate: 0 };
  const stamp = (n: number) => ({ stampId: `s${n}`, stampNo: n, catalogNumbers: [`Mi ${n}`] });

  it("names every stamp it would want while they fit", () => {
    const preview = missingWantsPreview({ ...figures, missing: 2, toCreate: 2 }, [stamp(1), stamp(2)]);
    assert.equal(preview.stamps.length, 2);
    assert.equal(preview.stampsTruncated, false);
    assert.equal(preview.issuesWithoutChecklist, 1);
  });

  it("caps the list and says so, the figures still counting everything", () => {
    const many = Array.from({ length: MISSING_WANTS_LISTED + 1 }, (_, i) => stamp(i + 1));
    const preview = missingWantsPreview({ ...figures, missing: 400, toCreate: 300 }, many);
    assert.equal(preview.stamps.length, MISSING_WANTS_LISTED);
    assert.equal(preview.stampsTruncated, true);
    assert.equal(preview.toCreate, 300);
  });
});
