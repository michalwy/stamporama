import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  appendGoalFilterParams,
  asGoalFilterStatus,
  boardCounts,
  goalFilterQuery,
  goalListHref,
  goalMarkReading,
  matchesGoalFilter,
  readGoalFilter,
  readGoalFilterParams,
  servingCopy,
  worstStatus,
  type MarkCopy,
} from "../../src/lib/collecting-goal-mark-rules";
import type { GoalStandard } from "../../src/lib/collecting-goal-judging-rules";

// The goal mark, the board's figures and the Goal filter's status choice (#3128).

// MNH above MH = MNG above U; FDC is off the list. The line sits under MH/MNG by default here.
const entries = [
  { conditionId: "mnh", rank: 0 },
  { conditionId: "mh", rank: 1 },
  { conditionId: "mng", rank: 1 },
  { conditionId: "u", rank: 2 },
];
// From 500 a guarantee or a photo certificate; from 1,000 a photo certificate.
const ladder = [
  { minValue: 500, certificateStatusId: "gw" },
  { minValue: 1000, certificateStatusId: "photo" },
];
const standard: GoalStandard = { preset: { entries, goodEnoughRank: 1 }, ladder };
/** The same list with the line where a new preset puts it: under the last tier. */
const lineAtDefault: GoalStandard = { preset: { entries, goodEnoughRank: null }, ladder };
/** …and moved up, so that only MNH is good enough. */
const lineMoved: GoalStandard = { preset: { entries, goodEnoughRank: 0 }, ladder };

let no = 0;
const copy = (over: Partial<MarkCopy> = {}): MarkCopy => {
  no += 1;
  return {
    itemId: `item-${no}`,
    itemNo: no,
    conditionId: "mnh",
    certificateStatusId: null,
    formatId: null,
    keepThisOne: false,
    value: 100,
    ...over,
  };
};

describe("goalMarkReading — a position in each of its four states", () => {
  it("reads missing with no copy, and names what the goal is looking for", () => {
    const mark = goalMarkReading(standard, []);
    assert.equal(mark.status, "missing");
    assert.equal(mark.serving, null);
    assert.deepEqual(mark.betterConditionIds, ["mnh", "mh", "mng"]);
    assert.deepEqual(mark.certificate, { kind: "none" });
  });

  it("reads missing when the only copy is in a condition off the goal's list", () => {
    const mark = goalMarkReading(standard, [copy({ conditionId: "fdc" })]);
    assert.equal(mark.status, "missing");
    assert.equal(mark.serving, null);
  });

  it("reads fine for a copy on or above the line with nothing required", () => {
    const held = copy({ conditionId: "mh" });
    const mark = goalMarkReading(standard, [held]);
    assert.equal(mark.status, "fine");
    assert.equal(mark.serving, held);
    assert.equal(mark.tier, 1);
    assert.deepEqual(mark.betterConditionIds, ["mnh"]);
    assert.deepEqual(mark.certificate, { kind: "none" });
  });

  it("reads below the line for a copy under it, and says what would be better", () => {
    const held = copy({ conditionId: "u" });
    const mark = goalMarkReading(standard, [held]);
    assert.equal(mark.status, "below_line");
    assert.equal(mark.tier, 2);
    assert.deepEqual(mark.betterConditionIds, ["mnh", "mh", "mng"]);
  });

  it("reads without the required certificate at a value the ladder reaches", () => {
    const held = copy({ value: 800 });
    const mark = goalMarkReading(standard, [held]);
    assert.equal(mark.status, "without_certificate");
    assert.equal(mark.serving, held);
    assert.equal(mark.value, 800);
    assert.equal(mark.certificate.kind, "required");
    if (mark.certificate.kind === "required") {
      assert.equal(mark.certificate.step.minValue, 500);
      assert.deepEqual(mark.certificate.acceptedStatusIds, ["gw", "photo"]);
      assert.equal(mark.certificate.met, false);
    }
  });

  it("reads fine once the certificate asked for is there", () => {
    const mark = goalMarkReading(standard, [copy({ value: 800, certificateStatusId: "gw" })]);
    assert.equal(mark.status, "fine");
    assert.equal(mark.certificate.kind === "required" && mark.certificate.met, true);
  });

  it("states a requirement that could not be checked, and does not count it against the copy", () => {
    const mark = goalMarkReading(standard, [copy({ value: null })]);
    assert.equal(mark.status, "fine");
    assert.deepEqual(mark.certificate, { kind: "not_checked" });
  });
});

describe("goalMarkReading — the good enough line", () => {
  it("at its default every listed condition is fine", () => {
    assert.equal(goalMarkReading(lineAtDefault, [copy({ conditionId: "u" })]).status, "fine");
    assert.deepEqual(goalMarkReading(lineAtDefault, []).betterConditionIds, ["mnh", "mh", "mng", "u"]);
  });

  it("moved up, the conditions under it read below the line", () => {
    assert.equal(goalMarkReading(lineMoved, [copy({ conditionId: "mh" })]).status, "below_line");
    assert.equal(goalMarkReading(lineMoved, [copy({ conditionId: "mnh" })]).status, "fine");
    assert.deepEqual(goalMarkReading(lineMoved, []).betterConditionIds, ["mnh"]);
  });

  it("with no preset a held copy is fine and nothing is better", () => {
    const mark = goalMarkReading({ preset: null, ladder: [] }, [copy({ conditionId: "fdc" })]);
    assert.equal(mark.status, "fine");
    assert.equal(mark.tier, null);
    assert.deepEqual(mark.betterConditionIds, []);
  });
});

describe("goalMarkReading — a kept copy", () => {
  it("reads fine below the line, and looks for nothing better", () => {
    const kept = copy({ conditionId: "u", keepThisOne: true });
    const mark = goalMarkReading(standard, [kept]);
    assert.equal(mark.status, "fine");
    assert.equal(mark.serving, kept);
    assert.equal(mark.kept, true);
    assert.deepEqual(mark.betterConditionIds, []);
  });

  it("fills the position even in a condition off the goal's list", () => {
    const kept = copy({ conditionId: "fdc", keepThisOne: true });
    const mark = goalMarkReading(standard, [kept]);
    assert.equal(mark.status, "fine");
    assert.equal(mark.serving, kept);
    assert.equal(mark.tier, null);
  });

  it("reads fine without the certificate its value asks for", () => {
    const mark = goalMarkReading(standard, [copy({ value: 2000, keepThisOne: true })]);
    assert.equal(mark.status, "fine");
  });
});

describe("servingCopy — the one copy a position reads", () => {
  it("is the copy of the highest tier, with or without its certificate (#3145)", () => {
    const top = copy({ conditionId: "mnh", value: 800 }); // lacks its certificate
    const lower = copy({ conditionId: "u" }); // below the line, nothing required
    assert.equal(servingCopy(standard, [top, lower])?.copy, top);
    assert.equal(goalMarkReading(standard, [top, lower]).status, "without_certificate");
  });

  it("is the higher tier among copies of one standing, and the oldest among equals", () => {
    const mh = copy({ conditionId: "mh" });
    const mnh = copy({ conditionId: "mnh" });
    const mnhLater = copy({ conditionId: "mnh" });
    assert.equal(servingCopy(standard, [mh, mnh, mnhLater])?.copy, mnh);
  });

  it("reads the copies of every format together", () => {
    const block = copy({ conditionId: "mnh", formatId: "block4" });
    const single = copy({ conditionId: "u" });
    assert.equal(servingCopy(standard, [single, block])?.copy, block);
  });

  it("puts a kept copy ahead of every copy not kept, and a kept one with a tier ahead of one off the list", () => {
    const keptUsed = copy({ conditionId: "u", keepThisOne: true });
    const lacking = copy({ conditionId: "mnh", value: 800 });
    assert.equal(servingCopy(standard, [lacking, keptUsed])?.copy, keptUsed);
    // With the tier ranked first (#3145), a kept copy goes first outright: any other place for it
    // would make the order circular.
    const keptOff = copy({ conditionId: "fdc", keepThisOne: true });
    const fine = copy({ conditionId: "mh" });
    assert.equal(servingCopy(standard, [fine, keptOff])?.copy, keptOff);
    assert.equal(servingCopy(standard, [keptOff, keptUsed])?.copy, keptUsed);
  });

  it("is nobody when no copy counts", () => {
    assert.equal(servingCopy(standard, [copy({ conditionId: "fdc" })]), null);
  });
});

describe("the board's figures and the Goal filter", () => {
  it("counts the positions by status", () => {
    assert.deepEqual(boardCounts(["fine", "missing", "fine", "below_line"]), {
      missing: 1,
      without_certificate: 0,
      below_line: 1,
      fine: 2,
    });
  });

  it("keeps every position under any, and only its own under a status", () => {
    assert.equal(matchesGoalFilter("any", "missing"), true);
    assert.equal(matchesGoalFilter("fine", "fine"), true);
    assert.equal(matchesGoalFilter("fine", "below_line"), false);
  });

  it("reads the filter off a request, an unknown status as any", () => {
    assert.equal(readGoalFilter(null), undefined);
    assert.equal(readGoalFilter(""), undefined);
    assert.deepEqual(readGoalFilter("g1"), { goalId: "g1", status: "any" });
    assert.deepEqual(readGoalFilter("g1", "missing"), { goalId: "g1", status: "missing" });
    assert.deepEqual(readGoalFilter("g1", "nonsense"), { goalId: "g1", status: "any" });
    assert.equal(asGoalFilterStatus("below_line"), "below_line");
  });

  it("writes the filter as a query string, the status only when one is chosen", () => {
    assert.equal(goalFilterQuery({ goalId: "g1", status: "any" }), "goal=g1");
    assert.equal(goalFilterQuery({ goalId: "g1", status: "fine" }), "goal=g1&goalStatus=fine");
  });

  it("carries the positions in no album of the goal through the address and back (#3263)", () => {
    assert.deepEqual(readGoalFilter("g1", null, null, "none"), {
      goalId: "g1",
      status: "any",
      noAlbum: true,
    });
    // Anything but `none` is every position, in an album or not.
    assert.deepEqual(readGoalFilter("g1", "missing", "row1", "some"), {
      goalId: "g1",
      status: "missing",
      row: "row1",
    });
    assert.equal(
      goalFilterQuery({ goalId: "g1", status: "missing", noAlbum: true }),
      "goal=g1&goalStatus=missing&goalAlbum=none"
    );
    assert.equal(
      goalListHref("/c/x/stamps", { goalId: "g1", status: "any", noAlbum: true }),
      "/c/x/stamps?areaId=all&year=all&goal=g1&goalAlbum=none"
    );
    const params = new URLSearchParams("goal=g1&goalAlbum=none&areaId=a");
    assert.deepEqual(readGoalFilterParams(params), { goalId: "g1", status: "any", noAlbum: true });
    // Leaving the choice takes its parameter out; clearing the filter takes all four.
    appendGoalFilterParams(params, { goalId: "g1", status: "any" });
    assert.equal(params.toString(), "areaId=a&goal=g1");
    params.set("goalAlbum", "none");
    appendGoalFilterParams(params, undefined);
    assert.equal(params.toString(), "areaId=a");
  });

  it("colours a mark over several goals by the status furthest from fine", () => {
    assert.equal(worstStatus([]), null);
    assert.equal(worstStatus(["fine", "below_line"]), "below_line");
    assert.equal(worstStatus(["below_line", "missing", "without_certificate"]), "missing");
    assert.equal(worstStatus(["fine", "without_certificate"]), "without_certificate");
  });
});
