import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ALBUM_KIND_CHOICES,
  AlbumGoalError,
  albumAreaForGoal,
  albumChoiceKinds,
  albumGathersChecklist,
  albumKindChoice,
  albumSourceKinds,
  albumYearsHold,
  albumYearsLabel,
  albumYearsText,
  goalCoversArea,
  goalLinesSummary,
  isAlbumKindChoice,
  normalizeAlbumYears,
  type AlbumGoalChecklist,
  type AlbumGoalSource,
} from "../../src/lib/album-goal-rules";
import type { ChecklistKind } from "../../src/lib/checklist-kind";
import {
  resolveGoalScope,
  type GoalScope,
  type GoalScopeLine,
} from "../../src/lib/collecting-goal-scope-rules";

// An album on a collecting goal (#3261): which checklists it gathers — the goal's lines and *except*
// lines, the album's years, the kinds per goal, line and album, checklists spanning issues — and the
// two questions asked of a goal and an area: where a new album is made, and whether *Link* is offered.

// Europe › Poland › (Second Republic, Postage Due, Generalgouvernement); Europe › Germany; Themes.
const areas = [
  { id: "europe", parentId: null },
  { id: "poland", parentId: "europe" },
  { id: "republic", parentId: "poland" },
  { id: "due", parentId: "poland" },
  { id: "gg", parentId: "poland" },
  { id: "germany", parentId: "europe" },
  { id: "themes", parentId: null },
];

function line(over: Partial<GoalScopeLine> & { areaId: string }): GoalScopeLine {
  return { yearFrom: null, yearTo: null, except: false, checklistKinds: null, ...over };
}

function scope(lines: GoalScopeLine[], kinds: GoalScope["checklistKinds"] = ["standard"]) {
  return resolveGoalScope({ checklistKinds: kinds, lines }, areas);
}

function source(
  lines: GoalScopeLine[],
  over: Partial<Omit<AlbumGoalSource, "scope">> & { goalKinds?: ChecklistKind[] } = {}
): AlbumGoalSource {
  return {
    scope: scope(lines, over.goalKinds ?? ["standard"]),
    yearFrom: over.yearFrom ?? null,
    yearTo: over.yearTo ?? null,
    checklistKinds: over.checklistKinds ?? null,
  };
}

const stamp = (areaIds: string[], issuedYear: number | null) => ({ areaIds, issuedYear });

function checklist(
  stamps: AlbumGoalChecklist["stamps"],
  kind: ChecklistKind = "standard"
): AlbumGoalChecklist {
  return { kind, stamps };
}

describe("album on a goal: the goal's lines", () => {
  it("gathers a checklist naming a stamp inside a line, and none outside every line", () => {
    const s = source([line({ areaId: "republic" }), line({ areaId: "due" })]);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["republic"], 1925)])), true);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["due"], 1930)])), true);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["gg"], 1941)])), false);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["germany"], 1925)])), false);
  });

  it("reads a line's own years", () => {
    const s = source([line({ areaId: "due", yearTo: 1939 })]);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["due"], 1939)])), true);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["due"], 1945)])), false);
    // A stamp with no year is outside a line that names years.
    assert.equal(albumGathersChecklist(s, checklist([stamp(["due"], null)])), false);
  });

  it("gathers a checklist whole when one of its stamps is inside the goal", () => {
    const s = source([line({ areaId: "republic", yearTo: 1939 })]);
    assert.equal(
      albumGathersChecklist(s, checklist([stamp(["republic"], 1946), stamp(["republic"], 1938)])),
      true
    );
  });

  it("gathers nothing from a checklist naming no stamp", () => {
    assert.equal(albumGathersChecklist(source([line({ areaId: "poland" })]), checklist([])), false);
  });
});

describe("album on a goal: except lines", () => {
  it("leaves out a checklist whose only goal stamps an except line removes", () => {
    const s = source([
      line({ areaId: "poland" }),
      line({ areaId: "gg", except: true }),
      line({ areaId: "republic", yearFrom: 1930, yearTo: 1932, except: true }),
    ]);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["gg"], 1941)])), false);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["republic"], 1931)])), false);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["republic"], 1933)])), true);
  });

  it("still gathers a checklist that names one stamp the except line does not remove", () => {
    const s = source([line({ areaId: "poland" }), line({ areaId: "gg", except: true })]);
    assert.equal(
      albumGathersChecklist(s, checklist([stamp(["gg"], 1941), stamp(["due"], 1938)])),
      true
    );
  });
});

describe("album on a goal: the album's years", () => {
  const lines = [line({ areaId: "poland" })];

  it("narrows the goal to a span, either end open", () => {
    const span = source(lines, { yearFrom: 1918, yearTo: 1926 });
    assert.equal(albumGathersChecklist(span, checklist([stamp(["republic"], 1918)])), true);
    assert.equal(albumGathersChecklist(span, checklist([stamp(["republic"], 1926)])), true);
    assert.equal(albumGathersChecklist(span, checklist([stamp(["republic"], 1927)])), false);
    const onwards = source(lines, { yearFrom: 1927 });
    assert.equal(albumGathersChecklist(onwards, checklist([stamp(["republic"], 1926)])), false);
    assert.equal(albumGathersChecklist(onwards, checklist([stamp(["republic"], 1939)])), true);
    const upTo = source(lines, { yearTo: 1918 });
    assert.equal(albumGathersChecklist(upTo, checklist([stamp(["republic"], 1918)])), true);
    assert.equal(albumGathersChecklist(upTo, checklist([stamp(["republic"], 1919)])), false);
  });

  it("only narrows: a year the goal's line leaves out stays out", () => {
    const s = source([line({ areaId: "republic", yearTo: 1939 })], { yearFrom: 1930, yearTo: 1950 });
    assert.equal(albumGathersChecklist(s, checklist([stamp(["republic"], 1935)])), true);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["republic"], 1945)])), false);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["republic"], 1925)])), false);
  });

  it("asks the year of the very stamp that is inside the goal", () => {
    // One stamp inside the goal but outside the album's years, one inside the years but outside the
    // goal: no single stamp is both, so the checklist is not this volume's.
    const s = source([line({ areaId: "republic" })], { yearFrom: 1927, yearTo: 1939 });
    assert.equal(
      albumGathersChecklist(s, checklist([stamp(["republic"], 1920), stamp(["germany"], 1930)])),
      false
    );
  });

  it("puts a stamp with no year outside every span and inside an album that names none", () => {
    assert.equal(albumYearsHold({ yearFrom: null, yearTo: null }, { issuedYear: null }), true);
    assert.equal(albumYearsHold({ yearFrom: 1918, yearTo: null }, { issuedYear: null }), false);
    assert.equal(
      albumGathersChecklist(source(lines, { yearTo: 1939 }), checklist([stamp(["republic"], null)])),
      false
    );
  });
});

describe("album on a goal: kinds of checklist", () => {
  it("counts the goal's kinds where neither a line nor the album says otherwise", () => {
    const s = source([line({ areaId: "poland" })]);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["republic"], 1925)], "standard")), true);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["republic"], 1925)], "specialised")), false);
    const both = source([line({ areaId: "poland" })], { goalKinds: ["standard", "specialised"] });
    assert.equal(albumGathersChecklist(both, checklist([stamp(["republic"], 1925)], "specialised")), true);
  });

  it("counts a line's own kinds for the stamps that line holds", () => {
    const s = source([
      line({ areaId: "republic", checklistKinds: ["standard", "specialised"] }),
      line({ areaId: "due" }),
    ]);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["republic"], 1925)], "specialised")), true);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["due"], 1925)], "specialised")), false);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["due"], 1925)], "standard")), true);
    assert.deepEqual(albumSourceKinds(s), ["standard", "specialised"]);
  });

  it("lets the album's own choice replace the goal's and every line's", () => {
    const lines = [
      line({ areaId: "republic", checklistKinds: ["standard", "specialised"] }),
      line({ areaId: "due" }),
    ];
    const standardOnly = source(lines, { checklistKinds: ["standard"] });
    assert.equal(
      albumGathersChecklist(standardOnly, checklist([stamp(["republic"], 1925)], "specialised")),
      false
    );
    assert.deepEqual(albumSourceKinds(standardOnly), ["standard"]);
    const specialisedOnly = source(lines, { checklistKinds: ["specialised"] });
    assert.equal(
      albumGathersChecklist(specialisedOnly, checklist([stamp(["due"], 1925)], "specialised")),
      true
    );
    assert.equal(
      albumGathersChecklist(specialisedOnly, checklist([stamp(["due"], 1925)], "standard")),
      false
    );
    assert.deepEqual(albumSourceKinds(specialisedOnly), ["specialised"]);
  });

  it("never lets the album's choice reach a stamp outside the goal", () => {
    const s = source([line({ areaId: "republic" }), line({ areaId: "gg", except: true })], {
      checklistKinds: ["standard", "specialised"],
    });
    assert.equal(albumGathersChecklist(s, checklist([stamp(["germany"], 1925)], "specialised")), false);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["gg"], 1941)], "standard")), false);
  });

  it("round-trips the screen's choice and the stored kinds", () => {
    for (const choice of ALBUM_KIND_CHOICES) {
      assert.equal(albumKindChoice(albumChoiceKinds(choice)), choice);
    }
    assert.equal(albumChoiceKinds("goal"), null);
    assert.deepEqual(albumChoiceKinds("both"), ["standard", "specialised"]);
    assert.equal(isAlbumKindChoice("both"), true);
    assert.equal(isAlbumKindChoice("everything"), false);
    assert.equal(isAlbumKindChoice(null), false);
  });
});

describe("album on a goal: checklists spanning issues", () => {
  it("gathers a spanning checklist that names a goal stamp among others", () => {
    // *Grosik 1928–1932* names stamps of several issues, some of them outside the goal.
    const s = source([line({ areaId: "republic" })], { yearFrom: 1927, yearTo: 1939 });
    const spanning = checklist([
      stamp(["germany"], 1928),
      stamp(["republic"], 1929),
      stamp(["republic"], 1932),
    ]);
    assert.equal(albumGathersChecklist(s, spanning), true);
  });

  it("leaves a spanning checklist with no goal stamp in the album's years alone", () => {
    const s = source([line({ areaId: "republic" })], { yearFrom: 1918, yearTo: 1926 });
    assert.equal(
      albumGathersChecklist(s, checklist([stamp(["republic"], 1929), stamp(["germany"], 1920)])),
      false
    );
  });

  it("reads every area a stamp is linked to", () => {
    const s = source([line({ areaId: "themes" })]);
    assert.equal(albumGathersChecklist(s, checklist([stamp(["republic", "themes"], 1925)])), true);
  });
});

describe("album years as they are stored and written", () => {
  it("puts years typed backwards the right way round", () => {
    assert.deepEqual(normalizeAlbumYears(1939, 1918), { yearFrom: 1918, yearTo: 1939 });
    assert.deepEqual(normalizeAlbumYears(1918, null), { yearFrom: 1918, yearTo: null });
    assert.deepEqual(normalizeAlbumYears(null, null), { yearFrom: null, yearTo: null });
  });

  it("refuses anything that is not a whole year", () => {
    assert.throws(() => normalizeAlbumYears(1918.5, null), AlbumGoalError);
    assert.throws(() => normalizeAlbumYears(null, 0), AlbumGoalError);
    assert.throws(() => normalizeAlbumYears(10000, null), AlbumGoalError);
  });

  it("writes them for the years box and for the collector", () => {
    assert.equal(albumYearsText(1918, 1926), "1918-1926");
    assert.equal(albumYearsText(null, null), null);
    assert.equal(albumYearsLabel(1918, 1926), "1918–1926");
    assert.equal(albumYearsLabel(1927, null), "1927 onwards");
    assert.equal(albumYearsLabel(null, 1918), "up to 1918");
    assert.equal(albumYearsLabel(1928, 1928), "1928");
    assert.equal(albumYearsLabel(null, null), null);
  });
});

describe("a goal's lines in one line of text", () => {
  const names: Record<string, string> = {
    republic: "Second Republic",
    due: "Postage Due",
    gg: "Generalgouvernement",
    poland: "Poland",
  };
  const name = (id: string) => names[id] ?? id;

  it("names each line with its years, and the except lines after them", () => {
    assert.equal(
      goalLinesSummary(
        [
          line({ areaId: "gg", except: true }),
          line({ areaId: "republic" }),
          line({ areaId: "due", yearTo: 1939 }),
        ],
        name
      ),
      "Second Republic · Postage Due up to 1939 · except Generalgouvernement"
    );
    assert.equal(
      goalLinesSummary([line({ areaId: "poland", yearFrom: 1918, yearTo: 1939 })], name),
      "Poland 1918–1939"
    );
    assert.equal(goalLinesSummary([], name), "");
  });
});

describe("the area a new album on a goal is made on", () => {
  it("is the line's own area for a goal of one line", () => {
    assert.equal(albumAreaForGoal([line({ areaId: "republic" })], areas), "republic");
  });

  it("is the deepest area holding every line", () => {
    assert.equal(
      albumAreaForGoal(
        [line({ areaId: "republic" }), line({ areaId: "due" }), line({ areaId: "gg" })],
        areas
      ),
      "poland"
    );
    assert.equal(albumAreaForGoal([line({ areaId: "republic" }), line({ areaId: "germany" })], areas), "europe");
    // A line on the shared area itself: that area, not the one above it.
    assert.equal(albumAreaForGoal([line({ areaId: "poland" }), line({ areaId: "gg" })], areas), "poland");
  });

  it("is the first line's area where the lines share none", () => {
    assert.equal(albumAreaForGoal([line({ areaId: "themes" }), line({ areaId: "poland" })], areas), "themes");
  });

  it("ignores except lines, and is nothing for a goal with no line of its own", () => {
    assert.equal(
      albumAreaForGoal([line({ areaId: "republic" }), line({ areaId: "germany", except: true })], areas),
      "republic"
    );
    assert.equal(albumAreaForGoal([line({ areaId: "gg", except: true })], areas), null);
    assert.equal(albumAreaForGoal([], areas), null);
  });
});

describe("whether a goal covers an album's area", () => {
  it("covers the line's area and every area under it, whatever the line's years", () => {
    const s = scope([line({ areaId: "poland", yearTo: 1939 })]);
    assert.equal(goalCoversArea(s, "poland"), true);
    assert.equal(goalCoversArea(s, "republic"), true);
    assert.equal(goalCoversArea(s, "germany"), false);
    // A goal on a part does not cover the whole.
    assert.equal(goalCoversArea(scope([line({ areaId: "republic" })]), "poland"), false);
  });

  it("does not cover an area an except line of every year removes", () => {
    const s = scope([line({ areaId: "poland" }), line({ areaId: "gg", except: true })]);
    assert.equal(goalCoversArea(s, "gg"), false);
    assert.equal(goalCoversArea(s, "due"), true);
  });

  it("still covers an area an except line removes only some years of", () => {
    const s = scope([
      line({ areaId: "poland" }),
      line({ areaId: "republic", yearFrom: 1930, yearTo: 1932, except: true }),
    ]);
    assert.equal(goalCoversArea(s, "republic"), true);
  });

  it("covers nothing with no line of its own", () => {
    assert.equal(goalCoversArea(scope([line({ areaId: "poland", except: true })]), "poland"), false);
    assert.equal(goalCoversArea(scope([]), "poland"), false);
  });
});
