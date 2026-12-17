import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { phoneGoalRowMark } from "../../src/lib/phone-goal-view";
import {
  goalCertificateLines,
  stampGoalSections,
  type GoalMarkSource,
  type GoalRuleSource,
  type GoalSayingNames,
} from "../../src/lib/goals/stamp-goal-words";

// What the collecting goals say about a stamp on the phone (#3129): the wording of each status and
// of the certificate rule per condition. The statuses themselves are the desk's goal mark's.

const names: GoalSayingNames = {
  condition: (id) => id.toUpperCase(),
  certificateStatus: (id) => ({ gw: "Guarantee", photo: "Photo certificate" })[id] ?? id,
  amount: (value) => `${value.toLocaleString("en-US")} PLN`,
  itemNo: (no) => `#${no}`,
};

// From 500 a guarantee or a photo certificate; from 1,000 a photo certificate.
const ladder = [
  { minValue: 500, certificateStatusId: "gw" },
  { minValue: 1000, certificateStatusId: "photo" },
];

const mark = (over: Partial<GoalMarkSource> = {}): GoalMarkSource => ({
  goalId: "g1",
  goalName: "Poland 1918–1939",
  status: "fine",
  servingItemNo: 123,
  kept: false,
  conditionId: "mnh",
  betterConditionIds: [],
  certificate: { kind: "none" },
  value: null,
  ...over,
});

describe("phoneGoalRowMark — the chip on a row", () => {
  it("is absent for a stamp no goal covers", () => {
    assert.equal(phoneGoalRowMark([]), null);
  });

  it("words each status", () => {
    assert.deepEqual(phoneGoalRowMark([{ status: "missing" }]), { text: "Goal: missing", status: "missing" });
    assert.deepEqual(phoneGoalRowMark([{ status: "below_line" }]), {
      text: "Goal: looking for better",
      status: "below_line",
    });
    assert.deepEqual(phoneGoalRowMark([{ status: "without_certificate" }]), {
      text: "Goal: no certificate",
      status: "without_certificate",
    });
    assert.deepEqual(phoneGoalRowMark([{ status: "fine" }]), { text: "Goal: fine", status: "fine" });
  });

  it("says the status furthest from fine for a stamp in two goals", () => {
    assert.deepEqual(phoneGoalRowMark([{ status: "fine" }, { status: "below_line" }]), {
      text: "2 goals: looking for better",
      status: "below_line",
    });
    assert.deepEqual(phoneGoalRowMark([{ status: "missing" }, { status: "fine" }]), {
      text: "2 goals: missing",
      status: "missing",
    });
  });
});

describe("stampGoalSections — the stamp screen", () => {
  it("has no section for a stamp in no goal", () => {
    assert.deepEqual(stampGoalSections([], [], names), []);
  });

  it("words a missing stamp with what the goal is looking for", () => {
    const [section] = stampGoalSections(
      [mark({ status: "missing", servingItemNo: null, conditionId: null, betterConditionIds: ["mnh", "mh"] })],
      [],
      names
    );
    assert.equal(section.headline, "Missing");
    assert.deepEqual(section.lines, ["Looking for: MNH, MH."]);
    assert.deepEqual(section.certificateLines, []);
  });

  it("words a copy held below the line with the tiers that would be better", () => {
    const [section] = stampGoalSections(
      [mark({ status: "below_line", conditionId: "u", betterConditionIds: ["mnh", "mh"] })],
      [],
      names
    );
    assert.equal(section.headline, "Held, looking for better");
    assert.deepEqual(section.lines, ["You hold U, #123.", "Better would be: MNH, MH."]);
  });

  it("words a fine copy, and one kept on purpose", () => {
    assert.deepEqual(stampGoalSections([mark()], [], names)[0].lines, ["You hold MNH, #123."]);
    const [kept] = stampGoalSections([mark({ conditionId: "u", kept: true })], [], names);
    assert.equal(kept.headline, "Fine");
    assert.deepEqual(kept.lines, ["You hold U, #123 — marked Keep this one."]);
  });

  it("words a copy held without the certificate its value asks for", () => {
    const [section] = stampGoalSections(
      [
        mark({
          status: "without_certificate",
          value: 1400,
          certificate: { kind: "required", step: { minValue: 1000 }, acceptedStatusIds: ["photo"], met: false },
        }),
      ],
      [],
      names
    );
    assert.equal(section.headline, "Held without the required certificate");
    assert.deepEqual(section.lines, [
      "You hold MNH, #123.",
      "#123 is at 1,400 PLN and has no such certificate — from 1,000 PLN: Photo certificate.",
    ]);
  });

  it("says nothing more of a requirement that is met", () => {
    const [section] = stampGoalSections(
      [
        mark({
          value: 1400,
          certificate: { kind: "required", step: { minValue: 1000 }, acceptedStatusIds: ["photo"], met: true },
        }),
      ],
      [],
      names
    );
    assert.deepEqual(section.lines, ["You hold MNH, #123."]);
  });

  it("gives each of two goals its own entry and its own certificate rule", () => {
    const rules: GoalRuleSource[] = [
      { goalId: "g2", ladder, values: [{ conditionId: "mnh", value: 1400 }] },
    ];
    const sections = stampGoalSections(
      [mark(), mark({ goalId: "g2", goalName: "Classics", status: "missing", servingItemNo: null, conditionId: null })],
      rules,
      names
    );
    assert.deepEqual(sections.map((s) => [s.goalName, s.headline]), [
      ["Poland 1918–1939", "Fine"],
      ["Classics", "Missing"],
    ]);
    // The first goal has no ladder: nothing is said about certificates.
    assert.deepEqual(sections[0].certificateLines, []);
    assert.deepEqual(sections[1].certificateLines, ["MNH, 1,400 PLN — from 1,000 PLN: Photo certificate"]);
  });
});

describe("an older-edition value (#3207)", () => {
  it("names the edition beside the amount, on the held copy and in the rule", () => {
    const [section] = stampGoalSections(
      [
        mark({
          status: "without_certificate",
          value: 1400,
          valueEdition: 2026,
          certificate: { kind: "required", step: { minValue: 1000 }, acceptedStatusIds: ["photo"], met: false },
        }),
      ],
      [{ goalId: "g1", ladder, values: [{ conditionId: "mnh", value: 1400, edition: 2026 }] }],
      names
    );
    assert.deepEqual(section.lines, [
      "You hold MNH, #123.",
      "#123 is at 1,400 PLN (2026 edition) and has no such certificate — from 1,000 PLN: Photo certificate.",
    ]);
    assert.deepEqual(section.certificateLines, [
      "MNH, 1,400 PLN (2026 edition) — from 1,000 PLN: Photo certificate",
    ]);
  });
});

describe("goalCertificateLines — the certificate rule before buying", () => {
  it("says what is asked for per condition that has a price", () => {
    assert.deepEqual(
      goalCertificateLines(
        {
          goalId: "g1",
          ladder,
          values: [
            { conditionId: "mnh", value: 1400 },
            { conditionId: "mh", value: 600 },
            { conditionId: "u", value: 40 },
          ],
        },
        names
      ),
      [
        "MNH, 1,400 PLN — from 1,000 PLN: Photo certificate",
        // A status of a higher step meets a lower one too.
        "MH, 600 PLN — from 500 PLN: Guarantee or Photo certificate",
        "U: no certificate asked at this value.",
      ]
    );
  });

  it("takes a value at the threshold as reaching it", () => {
    assert.deepEqual(
      goalCertificateLines({ goalId: "g1", ladder, values: [{ conditionId: "mnh", value: 500 }] }, names),
      ["MNH, 500 PLN — from 500 PLN: Guarantee or Photo certificate"]
    );
  });

  it("names the conditions under every threshold together", () => {
    assert.deepEqual(
      goalCertificateLines(
        { goalId: "g1", ladder, values: [{ conditionId: "mh", value: 60 }, { conditionId: "u", value: 40 }] },
        names
      ),
      ["MH, U: no certificate asked at this value."]
    );
  });

  it("says the rule cannot be checked for a stamp with no price, and states the rule", () => {
    assert.deepEqual(goalCertificateLines({ goalId: "g1", ladder, values: [] }, names), [
      "No catalogue value, so the certificate rule cannot be checked (from 500 PLN: Guarantee or Photo certificate; from 1,000 PLN: Photo certificate).",
    ]);
  });

  it("says nothing for a goal with no ladder", () => {
    assert.deepEqual(
      goalCertificateLines({ goalId: "g1", ladder: [], values: [{ conditionId: "mnh", value: 9000 }] }, names),
      []
    );
  });
});
