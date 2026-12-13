import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  areaGoalMarks,
  areaGoalText,
  countGoalMark,
  countGoalText,
  goalAreaIdsToShow,
  goalYearsToShow,
  speakingGoals,
  yearFacetsCountGoals,
  type FacetGoal,
} from "../../src/lib/collecting-goal-facet-rules";
import type { GoalScopeLine } from "../../src/lib/collecting-goal-scope-rules";

// The side facets' goal marks and the *Only areas and years in goals* switch (#3169).

// Europe › Poland › (People's Republic, Upper Silesia › (Officials, Insurgent Post)); Europe › Danzig
// › Officials; Europe › Germany.
const areas = [
  { id: "europe", parentId: null },
  { id: "poland", parentId: "europe" },
  { id: "prl", parentId: "poland" },
  { id: "silesia", parentId: "poland" },
  { id: "silesia-off", parentId: "silesia" },
  { id: "insurgent", parentId: "silesia" },
  { id: "danzig", parentId: "europe" },
  { id: "danzig-off", parentId: "danzig" },
  { id: "germany", parentId: "europe" },
];

function line(areaId: string, yearFrom: number | null = null, yearTo: number | null = null, except = false): GoalScopeLine {
  return { areaId, yearFrom, yearTo, except, checklistKinds: null };
}

function goal(id: string, lines: GoalScopeLine[], paused = false): FacetGoal {
  return { id, name: id, paused, lines };
}

const danzig = goal("Danzig", [line("danzig")]);
const prl = goal("PRL", [line("prl", 1944, 1970)]);
const silesia = goal("Silesia", [line("silesia"), line("silesia-off", null, null, true)]);

describe("speakingGoals", () => {
  const paused = goal("Paused", [line("germany")], true);
  it("is every active goal with none chosen", () => {
    assert.deepEqual(speakingGoals([danzig, paused, prl]).map((g) => g.id), ["Danzig", "PRL"]);
  });
  it("is the chosen goal alone, paused or not", () => {
    assert.deepEqual(speakingGoals([danzig, paused], "Paused").map((g) => g.id), ["Paused"]);
  });
  it("is nothing for a goal the collection does not have, and nothing before the goals load", () => {
    assert.deepEqual(speakingGoals([danzig], "gone"), []);
    assert.deepEqual(speakingGoals(undefined), []);
  });
});

describe("areaGoalMarks", () => {
  it("marks an every-year area and everything under it full", () => {
    const { subtree, own } = areaGoalMarks(areas, [danzig]);
    assert.equal(subtree.get("danzig")?.mark, "full");
    assert.equal(subtree.get("danzig-off")?.mark, "full");
    assert.equal(own.get("danzig-off")?.mark, "full");
  });

  it("marks the parents of a goal's area partly, and nothing beside it", () => {
    const { subtree, own } = areaGoalMarks(areas, [danzig]);
    assert.equal(subtree.get("europe")?.mark, "part");
    assert.equal(own.has("europe"), false, "nothing filed on Europe itself is in the goal");
    assert.equal(subtree.has("germany"), false);
    assert.deepEqual(subtree.get("europe")?.goals, ["Danzig: some areas under it"]);
  });

  it("marks a line with years partly — a stamp outside them, or with none, is outside", () => {
    const { subtree, own } = areaGoalMarks(areas, [prl]);
    assert.equal(subtree.get("prl")?.mark, "part");
    assert.equal(own.get("prl")?.mark, "part");
    assert.deepEqual(subtree.get("prl")?.goals, ["PRL: 1944–1970"]);
  });

  it("an except line below breaks the full mark above it and unmarks its own area", () => {
    const { subtree, own } = areaGoalMarks(areas, [silesia]);
    assert.equal(subtree.get("silesia")?.mark, "part");
    assert.equal(own.get("silesia")?.mark, "full", "the stamps filed on Upper Silesia itself are all in");
    assert.equal(subtree.has("silesia-off"), false);
    assert.equal(subtree.get("insurgent")?.mark, "full");
  });

  it("an except line with years leaves its area partly in", () => {
    const g = goal("G", [line("silesia"), line("silesia-off", 1921, 1921, true)]);
    const { subtree } = areaGoalMarks(areas, [g]);
    assert.equal(subtree.get("silesia-off")?.mark, "part");
    assert.deepEqual(subtree.get("silesia-off")?.goals, ["G: all years, except 1921"]);
  });

  it("takes the strongest mark over several goals and names each", () => {
    const { subtree } = areaGoalMarks(areas, [prl, goal("All PRL", [line("prl")])]);
    assert.equal(subtree.get("prl")?.mark, "full");
    assert.deepEqual(subtree.get("prl")?.goals, ["PRL: 1944–1970", "All PRL: all years"]);
  });

  it("is empty with no goal", () => {
    const { subtree, own } = areaGoalMarks(areas, []);
    assert.equal(subtree.size + own.size, 0);
  });
});

describe("goalAreaIdsToShow", () => {
  it("keeps the areas a goal reaches with their parents, and the selected area with its path", () => {
    const { subtree } = areaGoalMarks(areas, [danzig]);
    const show = goalAreaIdsToShow(areas, subtree, "silesia");
    assert.deepEqual([...show].sort(), ["danzig", "danzig-off", "europe", "poland", "silesia"]);
  });
});

describe("year marks", () => {
  it("full when every row is in a goal, partly when some, none when none or unknown", () => {
    assert.equal(countGoalMark(10, 10), "full");
    assert.equal(countGoalMark(10, 3), "part");
    assert.equal(countGoalMark(10, 0), undefined);
    assert.equal(countGoalMark(10, undefined), undefined);
    assert.equal(countGoalText(119, 38), "38 of 119 in goals");
    assert.equal(countGoalText(5, 5), "All 5 in goals");
  });

  it("narrows to years with rows in a goal and the kept ones, only while the facets count goals", () => {
    const facets = [
      { year: 1945, count: 3, goalCount: 1 },
      { year: 1980, count: 4, goalCount: 0 },
      { year: 1990, count: 2, goalCount: 0 },
      { year: null, count: 1, goalCount: 0 },
    ];
    assert.deepEqual(
      goalYearsToShow(facets, (y) => y === 1990).map((f) => f.year),
      [1945, 1990]
    );
    const uncounted = [{ year: 1980, count: 4 }];
    assert.deepEqual(goalYearsToShow(uncounted, () => false), uncounted);
    assert.equal(yearFacetsCountGoals(facets), true);
    assert.equal(yearFacetsCountGoals(uncounted), false);
    assert.equal(yearFacetsCountGoals([]), false);
  });
});

describe("areaGoalText", () => {
  it("heads the hover with the reading and lists the goals", () => {
    assert.equal(
      areaGoalText("Danzig", { mark: "full", goals: ["Danzig: all years"] }),
      "Danzig is in a goal\nDanzig: all years"
    );
  });
});
