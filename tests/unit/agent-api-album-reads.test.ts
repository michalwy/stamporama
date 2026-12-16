import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { albumRow, compareGoalAlbums, goalAlbumsByGoal } from "../../src/lib/agent-api/album-reads";
import type { AlbumFacts } from "../../src/lib/agent-api/album-reads";
import { collectingGoalEntry } from "../../src/lib/agent-api/goal-reads";

// The album reads' projections (#3264): what `list_albums` says of one album, and the albums a
// goal carries in the vocabulary. The figures themselves are the album screens' and are held by
// `tests/integration/agent-api-albums.test.ts`; what is held here is which facts survive and how
// they are spelled.

const AREAS = new Map([
  ["el", "Alsace"],
  ["lo", "Lorraine"],
  ["pl", "Poland"],
]);

const facts = (over: Partial<AlbumFacts> = {}): AlbumFacts => ({
  id: "a",
  name: "Occupations",
  language: "pl",
  goal: { id: "g", name: "German occupations" },
  yearFrom: null,
  yearTo: null,
  areaId: "occ",
  areaName: "German Occupation",
  entries: 3,
  chapters: [
    { areaIds: ["el"], prefix: "DE-EL", titlePage: true, entries: 2, years: "1940–1941" },
    { areaIds: ["lo"], prefix: "DE-LO", titlePage: false, entries: 1, years: "1940" },
  ],
  outsideChapters: 0,
  sheets: 5,
  printed: 2,
  waiting: 4,
  outside: 0,
  ...over,
});

describe("an album as list_albums states it (#3264)", () => {
  it("states an album on a goal with the goal, its chapters and what it waits for", () => {
    assert.deepEqual(albumRow(facts(), AREAS), {
      albumId: "a",
      name: "Occupations",
      language: "pl",
      source: "goal",
      goalId: "g",
      goal: "German occupations",
      chapters: [
        { areas: ["Alsace"], areaIds: ["el"], prefix: "DE-EL", titlePage: true, entries: 2, years: "1940–1941" },
        { areas: ["Lorraine"], areaIds: ["lo"], prefix: "DE-LO", titlePage: false, entries: 1, years: "1940" },
      ],
      entries: 3,
      liveSheets: 3,
      printedSheets: 2,
      waitingToGather: 4,
      // Nought is an answer: nothing the album holds is outside its goal.
      outsideGoal: 0,
    });
  });

  it("states the album's own years only where it has them", () => {
    const volume = albumRow(facts({ yearFrom: 1918, yearTo: null }), AREAS);
    assert.equal(volume.yearFrom, 1918);
    assert.ok(!("yearTo" in volume));
    const whole = albumRow(facts(), AREAS);
    assert.ok(!("yearFrom" in whole) && !("yearTo" in whole));
  });

  it("states an album with no goal by its area, and nothing of a goal", () => {
    const row = albumRow(
      facts({
        goal: null,
        // Years are a goal album's: a stale pair on an unlinked row is not stated.
        yearFrom: 1918,
        yearTo: 1939,
        areaId: "pl",
        areaName: "Poland",
        chapters: [{ areaIds: ["pl"], prefix: "PL", titlePage: false, entries: 3, years: "1920–1936" }],
        outside: 7,
      }),
      AREAS
    );
    assert.deepEqual([row.source, row.areaId, row.area], ["area", "pl", "Poland"]);
    for (const key of ["goal", "goalId", "yearFrom", "yearTo", "outsideGoal"]) {
      assert.ok(!(key in row), `${key} is stated on an album with no goal`);
    }
    assert.deepEqual(row.chapters, [
      { areas: ["Poland"], areaIds: ["pl"], prefix: "PL", titlePage: false, entries: 3, years: "1920–1936" },
    ]);
  });

  it("leaves out what a chapter does not have, and keeps a merged chapter's areas in order", () => {
    const row = albumRow(
      facts({
        chapters: [{ areaIds: ["lo", "el", "gone"], prefix: null, titlePage: true, entries: 0, years: "" }],
        outsideChapters: 2,
      }),
      AREAS
    );
    // No prefix and no years are absent; an area that has no name here is told by its id.
    assert.deepEqual(row.chapters, [
      { areas: ["Lorraine", "Alsace", "gone"], areaIds: ["lo", "el", "gone"], titlePage: true, entries: 0 },
    ]);
    assert.equal(row.entriesInNoChapter, 2);
    assert.ok(!("entriesInNoChapter" in albumRow(facts(), AREAS)));
  });

  it("counts live sheets as the plan's sheets less those on paper", () => {
    const row = albumRow(facts({ sheets: 4, printed: 4 }), AREAS);
    assert.deepEqual([row.liveSheets, row.printedSheets], [0, 4]);
  });
});

describe("a goal's albums in the vocabulary (#3264)", () => {
  const album = (id: string, goalId: string, yearFrom: number | null, yearTo: number | null, name = id) => ({
    id,
    name,
    goalId,
    yearFrom,
    yearTo,
  });

  it("lists volumes in the order of their years, an album of every year first", () => {
    const byGoal = goalAlbumsByGoal([
      album("late", "g", 1927, 1939),
      album("whole", "g", null, null),
      album("early", "g", 1918, 1926),
      album("open-ended", "g", 1927, null),
      album("other", "h", null, 1900),
    ]);
    assert.deepEqual(byGoal.get("g"), [
      { id: "whole", name: "whole" },
      { id: "early", name: "early", yearFrom: 1918, yearTo: 1926 },
      { id: "late", name: "late", yearFrom: 1927, yearTo: 1939 },
      { id: "open-ended", name: "open-ended", yearFrom: 1927 },
    ]);
    assert.deepEqual(byGoal.get("h"), [{ id: "other", name: "other", yearTo: 1900 }]);
    assert.equal(byGoal.get("nobody"), undefined);
  });

  it("breaks a tie of years by name", () => {
    assert.ok(compareGoalAlbums(album("a", "g", 1918, 1926, "Alpha"), album("b", "g", 1918, 1926, "Beta")) < 0);
  });

  it("is stated on a goal that has albums, and absent on one that has none", () => {
    const goal = { id: "g", name: "Poland", paused: false, presetId: null, checklistKinds: ["standard"], lines: [], ladder: [] };
    const names = { presets: new Map(), areas: new Map(), certificateStatuses: new Map() };
    const albums = [{ id: "a", name: "Polska 1918–1926", yearFrom: 1918, yearTo: 1926 }];
    assert.deepEqual(collectingGoalEntry(goal, names, albums).albums, albums);
    assert.ok(!("albums" in collectingGoalEntry(goal, names)));
    assert.ok(!("albums" in collectingGoalEntry(goal, names, [])));
  });
});
