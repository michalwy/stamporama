import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  IMPORT_REVERTIBLE_MS,
  IMPORT_REVERTIBLE_STATUSES,
  IMPORT_REVERT_OUTCOMES,
  IMPORT_STATUSES,
  changedSinceImport,
  countImportRows,
  importMadeIds,
  importResultLine,
  importRevertProblem,
  importRevertStep,
  importRevertSteps,
  importRevertibleUntil,
  readChecklistPayload,
} from "../../src/lib/agent-api/imports";

// The pure rules of undoing a file import (#3111): which rows a revert puts back, which it leaves
// alone, how long an import stays revertible (the owner, 2026-12-13: seven days), and what a row
// keeps for it. The revert through the real routes is `tests/integration/agent-api-import-revert.test.ts`.

describe("what a revert does with a row (#3111)", () => {
  it("puts back a target that still holds what the import wrote", () => {
    assert.equal(importRevertStep({ now: "5", written: "5", original: "4" }), "revert");
    assert.equal(importRevertStep({ now: "5", written: "5", original: null }), "revert");
  });

  it("does nothing to a target that already holds again what it held before", () => {
    assert.equal(importRevertStep({ now: "4", written: "5", original: "4" }), "unchanged");
    assert.equal(importRevertStep({ now: null, written: "5", original: null }), "unchanged");
  });

  it("leaves alone a target changed since the import", () => {
    assert.equal(importRevertStep({ now: "9", written: "5", original: "4" }), "changed_since_import");
    assert.equal(importRevertStep({ now: null, written: "5", original: "4" }), "changed_since_import");
    assert.equal(importRevertStep({ now: "9", written: "5", original: null }), "changed_since_import");
  });

  it("puts back several values written together only when none has moved elsewhere", () => {
    const mi = { now: "11", written: "11", original: "10" };
    assert.equal(importRevertSteps([mi, { now: "8", written: "8", original: null }]), "revert");
    assert.equal(importRevertSteps([{ ...mi, now: "10" }, { now: null, written: "8", original: null }]), "unchanged");
    // One already back, one still as written: the rest is put back.
    assert.equal(importRevertSteps([{ ...mi, now: "10" }, { now: "8", written: "8", original: "7" }]), "revert");
    assert.equal(importRevertSteps([mi, { now: "9", written: "8", original: "7" }]), "changed_since_import");
  });

  it("says what the import wrote and what is there now", () => {
    const sentence = changedSinceImport("The cell", "12.50", null);
    assert.match(sentence, /"12\.50" by the import/);
    assert.match(sentence, /holds nothing now/);
    assert.match(sentence, /left alone/);
  });
});

describe("how long an import can be reverted (#3111)", () => {
  it("is seven days, the owner's decision of 2026-12-13", () => {
    assert.equal(IMPORT_REVERTIBLE_MS, 7 * 24 * 60 * 60 * 1000);
  });

  it("counts from when the apply finished, or from when the import was made if it never did", () => {
    const createdAt = new Date("2026-12-01T10:00:00Z");
    const appliedAt = new Date("2026-12-02T10:00:00Z");
    assert.equal(importRevertibleUntil({ appliedAt, createdAt }).toISOString(), "2026-12-09T10:00:00.000Z");
    assert.equal(importRevertibleUntil({ appliedAt: null, createdAt }).toISOString(), "2026-12-08T10:00:00.000Z");
  });

  it("is reached only from an import something was written from, and ends at its own statuses", () => {
    assert.deepEqual([...IMPORT_REVERTIBLE_STATUSES].sort(), ["applied", "applying", "reverting"]);
    assert.deepEqual(IMPORT_STATUSES.slice(-2), ["reverting", "reverted"]);
  });
});

describe("what a revert reads back of a row (#3111)", () => {
  const after = { name: "Set A", type: "standard", names: { de: "Satz A" }, stampIds: ["s1", "s2"] };

  it("keeps the checklist a row left beside the row's update", () => {
    const created = readChecklistPayload({
      update: { kind: "create", issueId: null, name: "Set A", stampIds: ["s1", "s2"] },
      after,
      checklistId: "c1",
    });
    assert.deepEqual(created?.after, after);
    assert.equal(created?.checklistId, "c1");
  });

  it("reads a payload kept before a revert existed, without it", () => {
    const old = readChecklistPayload({ update: { kind: "create", issueId: null, name: "Set A" } });
    assert.ok(old);
    assert.equal(old.after, undefined);
  });

  it("refuses an after that is not a checklist", () => {
    assert.equal(readChecklistPayload({ update: { kind: "create", issueId: null, name: "Set A" }, after: { name: "x" } }), null);
  });

  it("finds what a row made in its detail", () => {
    assert.deepEqual(importMadeIds(JSON.stringify({ area: "Poland", issueId: "i1", stampIds: ["s1", "s2"] })), {
      issueId: "i1",
      stampIds: ["s1", "s2"],
    });
    assert.deepEqual(importMadeIds(JSON.stringify({ checklistId: "c1" })), { checklistId: "c1" });
    assert.deepEqual(importMadeIds(null), {});
    assert.deepEqual(importMadeIds("not json"), {});
  });
});

describe("what a revert answers (#3111)", () => {
  const row = {
    line: 3,
    status: "write",
    reason: null,
    detail: JSON.stringify({ stampId: "s1", colnectId: "77" }),
    outcome: "written",
    outcomeReason: null,
  };

  it("adds the revert's outcome to a row of the result file", () => {
    const line = JSON.parse(importResultLine({ ...row, revertOutcome: "changed_since_import", revertReason: "moved" }));
    assert.equal(line.revertOutcome, "changed_since_import");
    assert.equal(line.revertReason, "moved");
    assert.equal(line.outcome, "written");
    assert.equal("revertOutcome" in JSON.parse(importResultLine(row)), false);
  });

  it("lists a row it did not put back with its reason", () => {
    assert.deepEqual(importRevertProblem({ ...row, revertOutcome: "refused", revertReason: "has a copy" }), {
      line: 3,
      outcome: "refused",
      reason: "has a copy",
    });
  });

  it("counts every outcome, a zero included", () => {
    assert.deepEqual(countImportRows([{ value: "reverted", count: 4 }, { value: null, count: 2 }], IMPORT_REVERT_OUTCOMES), {
      reverted: 4,
      unchanged: 0,
      changed_since_import: 0,
      refused: 0,
    });
  });
});
