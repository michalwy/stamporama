import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  chosenGoalId,
  chosenLineId,
  completenessPercent,
  goalCompleteness,
  incompleteClosestFirst,
  positionHeld,
} from "../../src/lib/completeness-screen-rules";

// The Completeness screen's pure rules — a collecting goal's completeness (#3146): a position is
// held when it reads anything but *missing*, counted once in the summary and on each checklist
// naming it; the goal and line the address names, or the first goal and the whole of it.

describe("goalCompleteness", () => {
  it("counts each position once, and on every checklist naming it", () => {
    const { summary, figures } = goalCompleteness([
      { stampId: "a", status: "fine", checklistIds: ["basic", "papers"] },
      { stampId: "b", status: "below_line", checklistIds: ["basic"] },
      { stampId: "c", status: "without_certificate", checklistIds: ["basic"] },
      { stampId: "d", status: "missing", checklistIds: ["basic", "later"] },
      { stampId: "e", status: "missing", checklistIds: ["later"] },
    ]);
    assert.deepEqual(summary, {
      positions: 5,
      held: 3,
      statuses: { fine: 1, below_line: 1, without_certificate: 1, missing: 2 },
      completeChecklists: 1,
      checklists: 3,
    });
    assert.deepEqual(Object.fromEntries(figures), {
      basic: { owned: 3, requiredCount: 4 },
      papers: { owned: 1, requiredCount: 1 },
      later: { owned: 0, requiredCount: 2 },
    });
  });

  it("is nothing for a goal with no positions", () => {
    const { summary, figures } = goalCompleteness([]);
    assert.equal(summary.positions, 0);
    assert.equal(summary.checklists, 0);
    assert.equal(figures.size, 0);
  });

  it("holds a position below the line or without its certificate — only missing is not held", () => {
    assert.equal(positionHeld("missing"), false);
    for (const status of ["fine", "below_line", "without_certificate"] as const) {
      assert.equal(positionHeld(status), true);
    }
  });
});

describe("the goal and the line chosen", () => {
  const goals = [{ id: "g1" }, { id: "g2" }];
  it("takes the goal named when it is the collection's, else the first, else none", () => {
    assert.equal(chosenGoalId(goals, "g2"), "g2");
    assert.equal(chosenGoalId(goals, "gone"), "g1");
    assert.equal(chosenGoalId(goals, null), "g1");
    assert.equal(chosenGoalId([], "g1"), null);
  });

  it("takes a line of the goal's own, never an except line, else the whole goal", () => {
    const lines = [
      { id: "l1", except: false },
      { id: "l2", except: true },
    ];
    assert.equal(chosenLineId(lines, "l1"), "l1");
    assert.equal(chosenLineId(lines, "l2"), null);
    assert.equal(chosenLineId(lines, "other"), null);
    assert.equal(chosenLineId(lines, null), null);
  });
});

describe("completenessPercent", () => {
  it("rounds down, so nothing reads complete before it is", () => {
    assert.equal(completenessPercent(199, 200), 99);
    assert.equal(completenessPercent(200, 200), 100);
    assert.equal(completenessPercent(0, 0), null);
  });
});

describe("incompleteClosestFirst", () => {
  const row = (name: string, owned: number, requiredCount: number, issueYear: number | null = 1950) => ({
    name,
    owned,
    requiredCount,
    issueYear,
    issueName: "Issue",
  });

  it("drops complete and empty checklists and lists the larger share first, then the smaller gap", () => {
    const ordered = incompleteClosestFirst([
      row("half", 1, 2),
      row("complete", 3, 3),
      row("empty", 0, 0),
      row("eleven", 11, 12),
      row("half of twenty", 10, 20),
    ]);
    assert.deepEqual(
      ordered.map((r) => r.name),
      ["eleven", "half", "half of twenty"]
    );
  });

  it("breaks a tie by the issue's year, then the names", () => {
    const ordered = incompleteClosestFirst([
      row("b", 1, 2, 1960),
      row("a", 1, 2, null),
      row("c", 1, 2, 1950),
    ]);
    assert.deepEqual(
      ordered.map((r) => r.name),
      ["c", "b", "a"]
    );
  });
});
