import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  checklistKindsFor,
  GoalScopeError,
  normalizeChecklistKinds,
  normalizeScopeLine,
  parseScopeYears,
  resolveGoalScope,
  scopeAreaIds,
  scopeChecklistKinds,
  scopeYearsLabel,
  scopeYearsText,
  stampInScope,
  type GoalScope,
  type GoalScopeLine,
} from "../../src/lib/collecting-goal-scope-rules";

// A collecting goal's scope (#3124; ADR-0087 §4, §5): lines and *except* lines over area subtrees,
// the list filter's year semantics, and the kinds of checklists that apply to a stamp.

// Europe › Poland › (Generalgouvernement, Port Gdańsk); Europe › Germany; Themes › Copernicus.
const areas = [
  { id: "europe", parentId: null },
  { id: "poland", parentId: "europe" },
  { id: "gg", parentId: "poland" },
  { id: "port", parentId: "poland" },
  { id: "germany", parentId: "europe" },
  { id: "themes", parentId: null },
  { id: "copernicus", parentId: "themes" },
];

function line(over: Partial<GoalScopeLine> & { areaId: string }): GoalScopeLine {
  return { yearFrom: null, yearTo: null, except: false, checklistKinds: null, ...over };
}

function scope(lines: GoalScopeLine[], kinds: GoalScope["checklistKinds"] = ["standard"]) {
  return resolveGoalScope({ checklistKinds: kinds, lines }, areas);
}

const stamp = (areaIds: string[], issuedYear: number | null) => ({ areaIds, issuedYear });

describe("goal scope: lines", () => {
  it("covers the line's area and every area under it", () => {
    const s = scope([line({ areaId: "poland" })]);
    assert.equal(stampInScope(s, stamp(["poland"], 1925)), true);
    assert.equal(stampInScope(s, stamp(["gg"], 1941)), true);
    assert.equal(stampInScope(s, stamp(["germany"], 1925)), false);
    assert.equal(stampInScope(s, stamp(["europe"], 1925)), false);
    assert.equal(stampInScope(s, stamp([], 1925)), false);
  });

  it("holds several lines on one area as several spans", () => {
    const s = scope([
      line({ areaId: "poland", yearFrom: 1918, yearTo: 1939 }),
      line({ areaId: "poland", yearFrom: 1944, yearTo: 1952 }),
    ]);
    assert.equal(stampInScope(s, stamp(["poland"], 1918)), true);
    assert.equal(stampInScope(s, stamp(["poland"], 1939)), true);
    assert.equal(stampInScope(s, stamp(["poland"], 1941)), false);
    assert.equal(stampInScope(s, stamp(["poland"], 1944)), true);
    assert.equal(stampInScope(s, stamp(["poland"], 1953)), false);
  });

  it("reads open-ended spans from either end", () => {
    const upTo = scope([line({ areaId: "europe", yearTo: 1945 })]);
    assert.equal(stampInScope(upTo, stamp(["germany"], 1872)), true);
    assert.equal(stampInScope(upTo, stamp(["germany"], 1945)), true);
    assert.equal(stampInScope(upTo, stamp(["germany"], 1946)), false);
    const onwards = scope([line({ areaId: "europe", yearFrom: 1990 })]);
    assert.equal(stampInScope(onwards, stamp(["poland"], 1989)), false);
    assert.equal(stampInScope(onwards, stamp(["poland"], 1990)), true);
    assert.equal(stampInScope(onwards, stamp(["poland"], 2026)), true);
  });

  it("puts a stamp with no year only in a line that names no years", () => {
    assert.equal(stampInScope(scope([line({ areaId: "poland" })]), stamp(["poland"], null)), true);
    assert.equal(
      stampInScope(scope([line({ areaId: "poland", yearFrom: 1918 })]), stamp(["poland"], null)),
      false
    );
    assert.equal(
      stampInScope(scope([line({ areaId: "poland", yearTo: 1939 })]), stamp(["poland"], null)),
      false
    );
  });

  it("takes a stamp linked to several areas by any of its links", () => {
    const s = scope([line({ areaId: "copernicus" })]);
    assert.equal(stampInScope(s, stamp(["poland", "copernicus"], 1973)), true);
    assert.equal(stampInScope(s, stamp(["poland"], 1973)), false);
  });

  it("says nothing with no lines", () => {
    assert.equal(stampInScope(scope([]), stamp(["poland"], 1925)), false);
    assert.deepEqual(checklistKindsFor(scope([]), stamp(["poland"], 1925)), []);
  });
});

describe("goal scope: except lines", () => {
  it("removes its range whatever the other lines say, in any order", () => {
    // Europe up to 1945, but Poland only up to 1939.
    const lines = [
      line({ areaId: "europe", yearTo: 1945 }),
      line({ areaId: "poland", yearFrom: 1940, yearTo: 1945, except: true }),
    ];
    for (const s of [scope(lines), scope([...lines].reverse())]) {
      assert.equal(stampInScope(s, stamp(["germany"], 1942)), true);
      assert.equal(stampInScope(s, stamp(["poland"], 1939)), true);
      assert.equal(stampInScope(s, stamp(["poland"], 1942)), false);
      assert.equal(stampInScope(s, stamp(["gg"], 1942)), false);
      assert.deepEqual(checklistKindsFor(s, stamp(["gg"], 1942)), []);
    }
  });

  it("removes a stamp reached through any of its area links", () => {
    const s = scope([line({ areaId: "poland" }), line({ areaId: "copernicus", except: true })]);
    assert.equal(stampInScope(s, stamp(["poland"], 1973)), true);
    assert.equal(stampInScope(s, stamp(["poland", "copernicus"], 1973)), false);
  });

  it("includes nothing on its own", () => {
    const s = scope([line({ areaId: "poland", except: true })]);
    assert.equal(stampInScope(s, stamp(["poland"], 1925)), false);
    assert.equal(stampInScope(s, stamp(["germany"], 1925)), false);
    assert.deepEqual(scopeAreaIds(s), []);
  });
});

describe("goal scope: the kinds of checklists that apply", () => {
  it("is the goal's choice where the line has none", () => {
    const s = scope([line({ areaId: "poland" })], ["standard", "specialised"]);
    assert.deepEqual(checklistKindsFor(s, stamp(["poland"], 1925)), ["standard", "specialised"]);
    assert.deepEqual(checklistKindsFor(s, stamp(["germany"], 1925)), []);
  });

  it("is the line's own choice where it has one", () => {
    const s = scope([
      line({ areaId: "europe" }),
      line({ areaId: "themes", checklistKinds: ["specialised"] }),
    ]);
    assert.deepEqual(checklistKindsFor(s, stamp(["germany"], 1925)), ["standard"]);
    assert.deepEqual(checklistKindsFor(s, stamp(["copernicus"], 1973)), ["specialised"]);
  });

  it("adds up over overlapping lines", () => {
    // Europe by standard checklists; Poland 1918–1939 by specialised ones as well.
    const s = scope([
      line({ areaId: "europe" }),
      line({ areaId: "poland", yearFrom: 1918, yearTo: 1939, checklistKinds: ["specialised"] }),
    ]);
    assert.deepEqual(checklistKindsFor(s, stamp(["poland"], 1925)), ["standard", "specialised"]);
    assert.deepEqual(checklistKindsFor(s, stamp(["poland"], 1950)), ["standard"]);
    assert.deepEqual(checklistKindsFor(s, stamp(["germany"], 1925)), ["standard"]);
  });

  it("names every kind some line counts, leaving except lines out", () => {
    assert.deepEqual(
      scopeChecklistKinds({
        checklistKinds: ["standard"],
        lines: [
          line({ areaId: "europe" }),
          line({ areaId: "poland", checklistKinds: ["specialised"] }),
          line({ areaId: "germany", except: true }),
        ],
      }),
      ["standard", "specialised"]
    );
    assert.deepEqual(
      scopeChecklistKinds({
        checklistKinds: ["standard"],
        lines: [line({ areaId: "poland", checklistKinds: ["specialised"] })],
      }),
      ["specialised"]
    );
    assert.deepEqual(scopeChecklistKinds({ checklistKinds: ["standard"], lines: [] }), []);
  });

  it("reaches the areas of its lines' subtrees", () => {
    const s = scope([line({ areaId: "poland" }), line({ areaId: "copernicus" })]);
    assert.deepEqual(scopeAreaIds(s).sort(), ["copernicus", "gg", "poland", "port"]);
  });
});

describe("goal scope: what an editor hands in", () => {
  it("wants at least one kind of checklist, each once, in the vocabulary's order", () => {
    assert.deepEqual(normalizeChecklistKinds(["specialised", "standard", "standard"]), [
      "standard",
      "specialised",
    ]);
    assert.throws(() => normalizeChecklistKinds([]), GoalScopeError);
    assert.throws(() => normalizeChecklistKinds(["special"]), GoalScopeError);
  });

  it("puts a span typed backwards the right way round", () => {
    const stored = normalizeScopeLine({
      areaId: "poland",
      yearFrom: 1939,
      yearTo: 1918,
      except: false,
      checklistKinds: null,
    });
    assert.equal(stored.yearFrom, 1918);
    assert.equal(stored.yearTo, 1939);
  });

  it("refuses an except line with a checklist choice, a line with no area and a broken year", () => {
    const base = { areaId: "poland", yearFrom: null, yearTo: null, except: false, checklistKinds: null };
    assert.throws(
      () => normalizeScopeLine({ ...base, except: true, checklistKinds: ["standard"] }),
      GoalScopeError
    );
    assert.throws(() => normalizeScopeLine({ ...base, areaId: "" }), GoalScopeError);
    assert.throws(() => normalizeScopeLine({ ...base, yearFrom: 1918.5 }), GoalScopeError);
    assert.throws(() => normalizeScopeLine({ ...base, checklistKinds: [] }), GoalScopeError);
  });

  it("reads the years the list filter's box reads", () => {
    assert.deepEqual(parseScopeYears(""), { yearFrom: null, yearTo: null });
    assert.deepEqual(parseScopeYears("1928"), { yearFrom: 1928, yearTo: 1928 });
    assert.deepEqual(parseScopeYears("1918-1939"), { yearFrom: 1918, yearTo: 1939 });
    assert.deepEqual(parseScopeYears("1918 – 1939"), { yearFrom: 1918, yearTo: 1939 });
    assert.deepEqual(parseScopeYears("1944-"), { yearFrom: 1944, yearTo: null });
    assert.deepEqual(parseScopeYears("-1918"), { yearFrom: null, yearTo: 1918 });
    assert.deepEqual(parseScopeYears("1920s"), { yearFrom: 1920, yearTo: 1929 });
    assert.equal(parseScopeYears("none"), null);
    assert.equal(parseScopeYears("soon"), null);
  });

  it("writes the years back as text and as a label", () => {
    assert.equal(scopeYearsText(null, null), "");
    assert.equal(scopeYearsText(1918, 1939), "1918-1939");
    assert.equal(scopeYearsText(1944, null), "1944-");
    assert.equal(scopeYearsText(null, 1918), "-1918");
    assert.equal(scopeYearsLabel(null, null), "all years");
    assert.equal(scopeYearsLabel(1928, 1928), "1928");
    assert.equal(scopeYearsLabel(1918, 1939), "1918–1939");
    assert.equal(scopeYearsLabel(1944, null), "1944 onwards");
    assert.equal(scopeYearsLabel(null, 1918), "Up to 1918");
  });
});
