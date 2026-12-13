import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  collectingGoalEntry,
  conditionPriorityEntry,
  copyGoal,
  goalCertificate,
  goalMatchGoal,
  goalPosition,
  goalToCertify,
  stampGoal,
  type GoalMarkRow,
  type GoalNames,
} from "../../src/lib/agent-api/goal-reads";
import type { GoalLineReading } from "../../src/lib/collecting-goal-line-rules";
import type { GoalHint } from "../../src/lib/collecting-goal-hint-rules";

// What the agent API says about the collecting goals (#3132), as far as a pure test can hold it:
// the projections. Ids become the names the agent was told to send, and a key that says nothing is
// not sent. The rules behind the answers have their own suites (`collecting-goal-*-rules`), and the
// reads are held against a real collection in `tests/integration/agent-api-goals.test.ts`.

const names: GoalNames = {
  conditions: new Map([
    ["mnh", "Mint never hinged"],
    ["mh", "Mint hinged"],
    ["used", "Used"],
  ]),
  certificateStatuses: new Map([
    ["gw", "Guarantee"],
    ["photo", "Photo certificate"],
  ]),
  formats: new Map([["blk4", "Block of four"]]),
};

const mark = (over: Partial<GoalMarkRow> = {}): GoalMarkRow => ({
  goalId: "goal-1",
  goalName: "Poland",
  positionId: "stamp-1",
  rowName: null,
  rowFormatIds: null,
  status: "below_line",
  servingItemId: "copy-1",
  servingItemNo: 12,
  kept: false,
  conditionId: "used",
  betterConditionIds: ["mnh", "mh"],
  certificate: { kind: "none" },
  value: null,
  valueEdition: null,
  ...over,
});

describe("the vocabulary's presets and goals", () => {
  it("writes a preset's tiers by condition name and always states the line", () => {
    assert.deepEqual(
      conditionPriorityEntry({ id: "p", name: "Mint first", tiers: [["mnh"], ["mh", "used"]], goodEnoughTiers: 1 }, names.conditions),
      { id: "p", name: "Mint first", tiers: [["Mint never hinged"], ["Mint hinged", "Used"]], goodEnoughTiers: 1 }
    );
    // A line never moved counts every tier; a condition the dictionary lost is stated as its id.
    assert.deepEqual(
      conditionPriorityEntry({ id: "p", name: "Any", tiers: [["mnh"], ["gone"]], goodEnoughTiers: null }, names.conditions),
      { id: "p", name: "Any", tiers: [["Mint never hinged"], ["gone"]], goodEnoughTiers: 2 }
    );
  });

  it("states a goal with what it has and nothing it has not", () => {
    const goalNames = {
      presets: new Map([["p", "Mint first"]]),
      areas: new Map([
        ["pl", "Poland"],
        ["de", "Germany"],
      ]),
      certificateStatuses: names.certificateStatuses,
    };
    assert.deepEqual(
      collectingGoalEntry(
        {
          id: "g",
          name: "Poland",
          paused: true,
          presetId: "p",
          checklistKinds: ["standard"],
          lines: [
            { id: "l1", areaId: "pl", yearFrom: 1918, yearTo: 1939, except: false, checklistKinds: null },
            { areaId: "de", yearFrom: null, yearTo: null, except: true, checklistKinds: ["specialised"] },
          ],
          ladder: [{ minValue: 1000, certificateStatusIds: ["gw", "photo"] }],
        },
        goalNames
      ),
      {
        id: "g",
        name: "Poland",
        paused: true,
        conditionPriority: "Mint first",
        checklistKinds: ["standard"],
        scope: [
          { lineId: "l1", areaId: "pl", area: "Poland", yearFrom: 1918, yearTo: 1939 },
          { areaId: "de", area: "Germany", except: true, checklistKinds: ["specialised"] },
        ],
        certificateLadder: [{ fromValue: "1000.00", certificates: ["Guarantee", "Photo certificate"] }],
      }
    );
    // Running, no preset, no ladder: no `paused`, no `conditionPriority`, an empty ladder.
    assert.deepEqual(
      collectingGoalEntry(
        { id: "g", name: "Anything", paused: false, presetId: null, checklistKinds: ["standard"], lines: [], ladder: [] },
        goalNames
      ),
      { id: "g", name: "Anything", checklistKinds: ["standard"], scope: [], certificateLadder: [] }
    );
    // On a certificate requirement set (#3171): the set's name beside the ladder it reads.
    assert.deepEqual(
      collectingGoalEntry(
        {
          id: "g",
          name: "On a set",
          paused: false,
          presetId: null,
          certPresetName: "Standard certificates",
          checklistKinds: ["standard"],
          lines: [],
          ladder: [{ minValue: 100, certificateStatusIds: ["gw"] }],
        },
        goalNames
      ),
      {
        id: "g",
        name: "On a set",
        checklistKinds: ["standard"],
        scope: [],
        certificateRequirements: "Standard certificates",
        certificateLadder: [{ fromValue: "100.00", certificates: ["Guarantee"] }],
      }
    );
  });
});

describe("the certificate requirement", () => {
  const step = { minValue: 1000, certificateStatusIds: ["gw"] };

  it("is absent where nothing is asked, and its own state where nothing could be checked", () => {
    assert.equal(goalCertificate({ kind: "none" }, 50, names.certificateStatuses), undefined);
    assert.deepEqual(goalCertificate({ kind: "not_checked" }, null, names.certificateStatuses), { state: "not_checked" });
  });

  it("states what is asked, from which value, and whether it is met", () => {
    assert.deepEqual(
      goalCertificate({ kind: "required", step, acceptedStatusIds: ["gw", "photo"], met: false }, 1400, names.certificateStatuses),
      { state: "unmet", accepted: ["Guarantee", "Photo certificate"], fromValue: "1000.00", value: "1400.00" }
    );
    assert.equal(
      goalCertificate({ kind: "required", step, acceptedStatusIds: ["gw"], met: true }, 1400.5, names.certificateStatuses)?.state,
      "met"
    );
  });

  it("says when the value is an older edition's (#3207)", () => {
    assert.deepEqual(
      goalCertificate(
        { kind: "required", step, acceptedStatusIds: ["gw"], met: true },
        1400,
        names.certificateStatuses,
        2026
      ),
      { state: "met", accepted: ["Guarantee"], fromValue: "1000.00", value: "1400.00", valueEdition: 2026 }
    );
  });
});

describe("the goal status on a stamp and on a copy", () => {
  it("names the goal, the status, the serving copy and what is looked for", () => {
    assert.deepEqual(stampGoal("stamp-1", mark(), names), {
      goalId: "goal-1",
      goal: "Poland",
      status: "below_line",
      servingCopyId: "copy-1",
      servingItemNo: 12,
      condition: "Used",
      lookingFor: ["Mint never hinged", "Mint hinged"],
    });
  });

  it("states a missing position with no copy, and the position only when it is another stamp", () => {
    assert.deepEqual(
      stampGoal(
        "variant-1",
        mark({ status: "missing", servingItemId: null, servingItemNo: null, conditionId: null, positionId: "stamp-1" }),
        names
      ),
      {
        goalId: "goal-1",
        goal: "Poland",
        status: "missing",
        positionStampId: "stamp-1",
        lookingFor: ["Mint never hinged", "Mint hinged"],
      }
    );
  });

  it("marks a kept copy, which looks for nothing", () => {
    const kept = stampGoal("stamp-1", mark({ status: "fine", kept: true, betterConditionIds: [] }), names);
    assert.equal(kept.keepThisOne, true);
    assert.ok(!("lookingFor" in kept));
  });

  it("tells a copy whether it is the one serving, or which copy is", () => {
    const serving = copyGoal({ id: "copy-1", stampId: "stamp-1" }, mark(), names);
    assert.equal(serving.serves, true);
    assert.ok(!("servingCopyId" in serving));

    const other = copyGoal({ id: "copy-2", stampId: "stamp-1" }, mark(), names);
    assert.ok(!("serves" in other));
    assert.deepEqual([other.servingCopyId, other.servingItemNo], ["copy-1", 12]);

    // A missing position: this copy does not serve and no other does.
    const missing = copyGoal(
      { id: "copy-2", stampId: "stamp-1" },
      mark({ status: "missing", servingItemId: null, servingItemNo: null, conditionId: null }),
      names
    );
    assert.ok(!("serves" in missing) && !("servingCopyId" in missing));
  });
});

describe("a goal's position", () => {
  it("states the stamp, its status and every copy held for it", () => {
    const position = goalPosition(
      {
        stampId: "stamp-1",
        stampNo: 7,
        name: "Eagle",
        issuedYear: 1925,
        issueName: "Definitives",
        issueYear: 1925,
        status: "below_line",
        copies: [
          {
            itemId: "copy-1",
            itemNo: 12,
            stampId: "stamp-1",
            conditionId: "used",
            certificateStatusId: null,
            formatId: null,
            keepThisOne: false,
            judgement: { offList: false },
          },
          {
            itemId: "copy-2",
            itemNo: 30,
            stampId: "variant-1",
            conditionId: "gone",
            certificateStatusId: "gw",
            formatId: "blk4",
            keepThisOne: true,
            judgement: { offList: true },
          },
        ],
        servingItemId: "copy-1",
        betterConditionIds: ["mnh"],
        certificate: { kind: "not_checked" },
        value: null,
        valueEdition: null,
      },
      {
        catalogNumbers: [{ label: "Mi 7" } as never],
        area: "Poland",
        path: "/c/demo/stamps/stamp-1",
        names,
      }
    );
    assert.deepEqual(position.held, [
      { copyId: "copy-1", itemNo: 12, condition: "Used", serves: true },
      {
        copyId: "copy-2",
        itemNo: 30,
        stampId: "variant-1",
        condition: "gone",
        certificate: "Guarantee",
        format: "Block of four",
        keepThisOne: true,
        offList: true,
      },
    ]);
    assert.deepEqual(
      [position.status, position.lookingFor, position.certificate, position.stamp, position.area],
      ["below_line", ["Mint never hinged"], { state: "not_checked" }, "Eagle", "Poland"]
    );
  });
});

describe("a To certify row", () => {
  it("is the copy as a holdings row states it, with the goal, the value and the step", () => {
    assert.deepEqual(
      goalToCertify(
        {
          goal: { id: "goal-1", name: "Poland" },
          value: 1400,
          valueEdition: null,
          minValue: 1000,
          acceptedStatusIds: ["gw", "photo"],
        },
        {
          copyId: "copy-1",
          itemNo: 12,
          stampId: "stamp-1",
          stamp: "Eagle",
          catalogNumbers: ["Mi 7"],
          condition: "Mint never hinged",
          location: "Cabinet › Stockbook A",
          locationRef: "A-3",
        },
        names.certificateStatuses
      ),
      {
        goalId: "goal-1",
        goal: "Poland",
        copyId: "copy-1",
        itemNo: 12,
        stampId: "stamp-1",
        stamp: "Eagle",
        catalogNumbers: ["Mi 7"],
        condition: "Mint never hinged",
        location: "Cabinet › Stockbook A",
        locationRef: "A-3",
        value: "1400.00",
        fromValue: "1000.00",
        accepted: ["Guarantee", "Photo certificate"],
      }
    );
  });
});

describe("a To certify row read on an older edition", () => {
  it("names the edition beside the value (#3207)", () => {
    const row = goalToCertify(
      { goal: { id: "goal-1", name: "Poland" }, value: 1400, valueEdition: 2026, minValue: 1000, acceptedStatusIds: ["gw"] },
      { copyId: "copy-1", itemNo: 12, stampId: "stamp-1", catalogNumbers: [] },
      names.certificateStatuses
    );
    assert.deepEqual([row.value, row.valueEdition], ["1400.00", 2026]);
  });
});

describe("a match answer", () => {
  const hint = (over: Partial<GoalHint>): GoalHint => ({
    kind: "missing",
    against: null,
    by: null,
    reason: null,
    remark: null,
    betterConditionIds: [],
    certificate: { kind: "none" },
    action: null,
    keepMineItemId: null,
    worsens: null,
    rowId: null,
    collectedRowIds: [],
    collectedElsewhere: false,
    ...over,
  });
  const reading = (verdict: GoalLineReading["verdict"], over: Partial<GoalHint> = {}, value: number | null = null): GoalLineReading => ({
    goalId: "goal-1",
    goalName: "Poland",
    verdict,
    certificate: "none",
    value,
    hint: hint(over),
  });
  const held = {
    itemId: "copy-1",
    itemNo: 12,
    conditionId: "used",
    certificateStatusId: null,
    formatId: null,
    keepThisOne: false,
    value: null,
    hasFaults: false,
    replaceable: false,
  };

  it("names the outcome in the issue's words, and what decided it", () => {
    assert.deepEqual(goalMatchGoal(reading("fills"), { line: "missing from the collection", certificate: null }, names.certificateStatuses), {
      goalId: "goal-1",
      goal: "Poland",
      outcome: "fills",
      says: "missing from the collection",
    });
    const lower = goalMatchGoal(
      reading("worse", { kind: "worse", against: held, by: "tier" }),
      { line: "you hold a better one: #12 (Used)", certificate: null },
      names.certificateStatuses
    );
    assert.deepEqual([lower.outcome, lower.by, lower.heldCopyId, lower.heldItemNo], ["lower", "tier", "copy-1", 12]);
    // `by` belongs to better and lower only.
    const same = goalMatchGoal(reading("same", { kind: "same", against: held, by: "tier" }), { line: "same tier as #12", certificate: null }, names.certificateStatuses);
    assert.ok(!("by" in same));
    assert.equal(goalMatchGoal(reading("kept", { kind: "kept", against: held }), { line: "kept", certificate: null }, names.certificateStatuses).outcome, "kept");
  });

  it("says why two copies are not compared", () => {
    const reasons = [
      ["format", "other_format"],
      ["candidate_set", "held_copy_not_settled"],
      ["off_list_held", "held_condition_not_on_list"],
      ["off_list_incoming", "condition_not_on_list"],
    ] as const;
    for (const [reason, word] of reasons) {
      const answer = goalMatchGoal(
        reading("not_compared", { kind: "not_comparable", reason }),
        { line: "compare yourself", certificate: null },
        names.certificateStatuses
      );
      assert.deepEqual([answer.outcome, answer.reason], ["not_compared", word]);
    }
  });

  it("states the certificate requirement beside the outcome, and in the sentence", () => {
    const answer = goalMatchGoal(
      reading(
        "better",
        {
          kind: "better",
          against: held,
          by: "certificate",
          certificate: { kind: "required", step: { minValue: 1000, certificateStatusIds: ["gw"] }, acceptedStatusIds: ["gw"], met: true },
        },
        1400
      ),
      { line: "better than #12: has the required certificate", certificate: "requires Guarantee from 1000 PLN; the certificate stated meets it" },
      names.certificateStatuses
    );
    assert.deepEqual(answer.certificate, { state: "met", accepted: ["Guarantee"], fromValue: "1000.00", value: "1400.00" });
    assert.equal(
      answer.says,
      "better than #12: has the required certificate; requires Guarantee from 1000 PLN; the certificate stated meets it"
    );
  });
});
