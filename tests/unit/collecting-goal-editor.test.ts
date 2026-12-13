import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  draftFingerprint,
  draftInput,
  draftLadder,
  draftScope,
  goalDraft,
  ladderDraft,
  type GoalDraft,
  type KeylessGoalDraft,
} from "../../src/lib/collecting-goal-draft";
import {
  areaDeleteNote,
  certificateStatusDeleteNote,
  certificateRequirementsLabel,
  checklistKindsLabel,
  conditionDeleteNote,
  goalStandardSummary,
  goalScopeSummary,
  ladderSummary,
  type SummarisedGoal,
} from "../../src/lib/collecting-goal-summaries";

// The goal editor's draft and the goals in words (#3125).

const line = (over: Partial<GoalDraft["lines"][number]> = {}): GoalDraft["lines"][number] => ({
  key: "k",
  areaId: "pl",
  years: "",
  except: false,
  kinds: null,
  formatRows: null,
  ...over,
});

const draft = (over: Partial<GoalDraft> = {}): GoalDraft => ({
  presetId: null,
  kinds: ["standard"],
  formats: null,
  lines: [line()],
  certSource: "none",
  certPresetId: null,
  ladder: [],
  ...over,
});

describe("goalDraft", () => {
  it("opens a new goal on Standard alone, with no preset, line or requirement", () => {
    assert.deepEqual(goalDraft(null), {
      presetId: null,
      kinds: ["standard"],
      formats: null,
      lines: [],
      certSource: "none",
      certPresetId: null,
      ladder: [],
    });
  });

  it("writes a stored goal's years and thresholds as they are typed", () => {
    const d = goalDraft({
      presetId: "p1",
      checklistKinds: ["standard", "specialised"],
      lines: [
        { id: "l1", areaId: "pl", yearFrom: 1918, yearTo: 1939, except: false, checklistKinds: null },
        { id: "l2", areaId: "pl", yearFrom: 1928, yearTo: 1928, except: true, checklistKinds: null },
        { id: "l3", areaId: "de", yearFrom: 1944, yearTo: null, except: false, checklistKinds: ["specialised"] },
      ],
      certPresetId: null,
      ladder: [
        { minValue: 500, certificateStatusIds: ["g", "c"] },
        { minValue: 1250.5, certificateStatusIds: ["c"] },
      ],
    });
    assert.deepEqual(
      d.lines.map((l) => [l.key, l.years, l.except, l.kinds]),
      [
        ["l1", "1918-1939", false, null],
        ["l2", "1928", true, null],
        ["l3", "1944-", false, ["specialised"]],
      ]
    );
    assert.deepEqual(
      d.ladder.map((s) => [s.minValue, s.certificateStatusIds]),
      [
        ["500", ["g", "c"]],
        ["1250.50", ["c"]],
      ]
    );
  });

  it("copies another goal's requirements as fresh rows", () => {
    const rows = ladderDraft([{ minValue: 100, certificateStatusIds: ["g"] }], "copied-1");
    assert.deepEqual(rows, [{ key: "copied-1-0", minValue: "100", certificateStatusIds: ["g"] }]);
  });
});

describe("draftScope", () => {
  it("reads the years in the list filter's syntax", () => {
    const read = draftScope(
      draft({
        kinds: ["specialised", "standard"],
        lines: [
          line({ years: "1918 – 1939" }),
          line({ years: "1920s" }),
          line({ years: "-1918", except: true, kinds: ["standard"] }),
          line({ years: "", kinds: ["specialised"] }),
        ],
      })
    );
    assert.ok(read.ok);
    assert.deepEqual(read.value.checklistKinds, ["standard", "specialised"]);
    assert.deepEqual(read.value.lines, [
      { areaId: "pl", yearFrom: 1918, yearTo: 1939, except: false, checklistKinds: null, formatRows: null },
      { areaId: "pl", yearFrom: 1920, yearTo: 1929, except: false, checklistKinds: null, formatRows: null },
      // An except line carries no checklist choice of its own.
      { areaId: "pl", yearFrom: null, yearTo: 1918, except: true, checklistKinds: null, formatRows: null },
      { areaId: "pl", yearFrom: null, yearTo: null, except: false, checklistKinds: ["specialised"], formatRows: null },
    ]);
  });

  it("refuses no kind of checklist, a line without an area, bad years, an empty own choice", () => {
    const refused = (d: GoalDraft) => {
      const read = draftScope(d);
      assert.equal(read.ok, false);
      return read.ok ? "" : read.message;
    };
    assert.match(refused(draft({ kinds: [] })), /at least one kind of checklist/);
    assert.match(refused(draft({ lines: [line({ areaId: "" })] })), /Choose an area/);
    assert.match(refused(draft({ lines: [line({ years: "none" })] })), /not a year or a span/);
    assert.match(refused(draft({ lines: [line({ years: "abc" })] })), /not a year or a span/);
    assert.match(refused(draft({ lines: [line({ kinds: [] })] })), /at least one kind/);
  });

  it("leaves an unfinished line out when the counters ask", () => {
    const read = draftScope(draft({ lines: [line(), line({ areaId: "" })] }), { skipUnfinished: true });
    assert.ok(read.ok);
    assert.equal(read.value.lines.length, 1);
  });
});

describe("draftLadder / draftInput", () => {
  it("reads the thresholds, a comma for the decimal point included, and drops an empty row", () => {
    const read = draftLadder(
      draft({
        ladder: [
          { key: "a", minValue: "500", certificateStatusIds: ["g", "c"] },
          { key: "b", minValue: "1250,50", certificateStatusIds: ["c"] },
          { key: "c", minValue: " ", certificateStatusIds: [] },
        ],
      })
    );
    assert.ok(read.ok);
    assert.deepEqual(read.value, [
      { minValue: 500, certificateStatusIds: ["g", "c"] },
      { minValue: 1250.5, certificateStatusIds: ["c"] },
    ]);
  });

  it("refuses a row without its value or without a status", () => {
    const noValue = draftLadder(draft({ ladder: [{ key: "a", minValue: "", certificateStatusIds: ["g"] }] }));
    assert.equal(noValue.ok, false);
    const noStatus = draftLadder(draft({ ladder: [{ key: "a", minValue: "10", certificateStatusIds: [] }] }));
    assert.equal(noStatus.ok, false);
    const negative = draftLadder(draft({ ladder: [{ key: "a", minValue: "-5", certificateStatusIds: ["g"] }] }));
    assert.equal(negative.ok, false);
  });

  it("hands in the whole goal, the name trimmed", () => {
    const read = draftInput("  Poland  ", draft({ presetId: "p1" }));
    assert.ok(read.ok);
    assert.deepEqual(read.value, {
      name: "Poland",
      presetId: "p1",
      checklistKinds: ["standard"],
      lines: [{ areaId: "pl", yearFrom: null, yearTo: null, except: false, checklistKinds: null, formatRows: null }],
      certPresetId: null,
      formats: null,
      ladder: [],
    });
  });

  it("reads back what the form carried", () => {
    const d = draft({
      kinds: ["specialised", "standard"],
      lines: [line({ key: "x", years: " 1928 " })],
      certSource: "own",
      ladder: [{ key: "y", minValue: "10", certificateStatusIds: ["b", "a"] }],
    });
    const carried = JSON.parse(draftFingerprint(d)) as KeylessGoalDraft;
    assert.deepEqual(carried, {
      presetId: null,
      kinds: ["standard", "specialised"],
      formats: null,
      lines: [{ areaId: "pl", years: "1928", except: false, kinds: null, formatRows: null }],
      certSource: "own",
      certPresetId: null,
      ladder: [{ minValue: "10", certificateStatusIds: ["a", "b"] }],
    });
    assert.ok(draftInput("n", carried).ok);
    // The row keys and the order statuses were ticked in are no change.
    const same = draft({
      kinds: ["standard", "specialised"],
      lines: [line({ key: "other", years: "1928" })],
      certSource: "own",
      ladder: [{ key: "z", minValue: "10", certificateStatusIds: ["a", "b"] }],
    });
    assert.equal(draftFingerprint(same), draftFingerprint(d));
  });

  // #3171: where the certificate requirements come from.
  it("hands in a set without the ladder, and an own ladder without a set", () => {
    const rows = [{ key: "a", minValue: "100", certificateStatusIds: ["g"] }];
    const onSet = draftInput("n", draft({ certSource: "set", certPresetId: "s1", ladder: rows }));
    assert.ok(onSet.ok);
    assert.equal(onSet.value.certPresetId, "s1");
    assert.deepEqual(onSet.value.ladder, []);
    const own = draftInput("n", draft({ certSource: "own", certPresetId: "s1", ladder: rows }));
    assert.ok(own.ok);
    assert.equal(own.value.certPresetId, null);
    assert.deepEqual(own.value.ladder, [{ minValue: 100, certificateStatusIds: ["g"] }]);
    const none = draftInput("n", draft({ certSource: "none", ladder: rows }));
    assert.ok(none.ok);
    assert.deepEqual([none.value.certPresetId, none.value.ladder], [null, []]);
    assert.equal(draftInput("n", draft({ certSource: "set", certPresetId: null })).ok, false);
  });

  it("opens a goal on its set, its own rows or none", () => {
    const base = { presetId: null, checklistKinds: ["standard"] as const, lines: [] };
    const ladder = [{ minValue: 100, certificateStatusIds: ["g"] }];
    assert.equal(goalDraft({ ...base, certPresetId: "s1", ladder }).certSource, "set");
    assert.equal(goalDraft({ ...base, certPresetId: null, ladder }).certSource, "own");
    assert.equal(goalDraft({ ...base, certPresetId: null, ladder: [] }).certSource, "none");
  });

  it("measures unsaved by what would be saved", () => {
    const rows = [{ key: "a", minValue: "100", certificateStatusIds: ["g"] }];
    // A set's rows held as the starting point of *Own* are no change while the set stays picked.
    assert.equal(
      draftFingerprint(draft({ certSource: "set", certPresetId: "s1", ladder: rows })),
      draftFingerprint(draft({ certSource: "set", certPresetId: "s1", ladder: [] }))
    );
    // *Own* left empty saves what *None* saves.
    assert.equal(draftFingerprint(draft({ certSource: "own" })), draftFingerprint(draft({ certSource: "none" })));
    assert.notEqual(
      draftFingerprint(draft({ certSource: "own", ladder: rows })),
      draftFingerprint(draft({ certSource: "set", certPresetId: "s1", ladder: rows }))
    );
  });
});

describe("a draft's formats (#3173)", () => {
  const rows = [
    { key: "r1", stored: true, formatIds: [null, "margin"] },
    { key: "new-2", stored: false, formatIds: ["hpair", "vpair"] },
  ];

  it("opens a stored goal's rows by their ids, and its lines' own choice", () => {
    const d = goalDraft({
      presetId: null,
      checklistKinds: ["standard"],
      formats: [{ id: "r1", formatIds: [null] }],
      lines: [{ id: "l1", areaId: "pl", yearFrom: null, yearTo: null, except: false, checklistKinds: null, formatRowIds: ["r1"] }],
      certPresetId: null,
      ladder: [],
    });
    assert.deepEqual(d.formats, [{ key: "r1", stored: true, formatIds: [null] }]);
    assert.deepEqual(d.lines[0].formatRows, ["r1"]);
  });

  it("hands in the rows — a stored row with its id — and a line's rows as positions", () => {
    const read = draftScope(draft({ formats: rows, lines: [line({ formatRows: ["new-2"] }), line()] }));
    assert.ok(read.ok);
    assert.deepEqual(read.value.formats, [{ id: "r1", formatIds: [null, "margin"] }, { formatIds: ["hpair", "vpair"] }]);
    assert.deepEqual(read.value.lines.map((l) => l.formatRows), [[1], null]);
  });

  it("drops a line's choice under Any format and on an except line, and refuses an empty one", () => {
    const any = draftScope(draft({ lines: [line({ formatRows: ["r1"] })] }));
    assert.ok(any.ok);
    assert.equal(any.value.lines[0].formatRows, null);
    const except = draftScope(draft({ formats: rows, lines: [line({ except: true, formatRows: ["r1"] })] }));
    assert.ok(except.ok);
    assert.equal(except.value.lines[0].formatRows, null);
    assert.equal(draftScope(draft({ formats: rows, lines: [line({ formatRows: [] })] })).ok, false);
    // A row removed since: the line's choice of it is gone, and nothing else is left.
    assert.equal(draftScope(draft({ formats: rows, lines: [line({ formatRows: ["gone"] })] })).ok, false);
    assert.equal(draftScope(draft({ formats: [] })).ok, false, "In these formats needs a row");
  });
});

describe("the goals in words", () => {
  const areaName = (id: string) => ({ pl: "Poland", de: "Germany" })[id] ?? "—";
  const statusName = (id: string) => ({ g: "Guarantee", c: "Photo certificate" })[id] ?? "—";
  const amount = (v: number) => `${v} PLN`;

  const goal: SummarisedGoal = {
    name: "Poland",
    checklistKinds: ["standard"],
    lines: [
      { areaId: "pl", yearFrom: 1918, yearTo: 1939, except: false, checklistKinds: null },
      { areaId: "pl", yearFrom: 1928, yearTo: 1928, except: true, checklistKinds: null },
      { areaId: "de", yearFrom: null, yearTo: null, except: false, checklistKinds: ["specialised"] },
      { areaId: "pl", yearFrom: 1944, yearTo: null, except: false, checklistKinds: null },
    ],
    ladder: [
      { minValue: 500, certificateStatusIds: ["g", "c"] },
      { minValue: 2000, certificateStatusIds: ["c"] },
    ],
  };

  it("names the kinds of checklist", () => {
    assert.equal(checklistKindsLabel(["standard"]), "Standard");
    assert.equal(checklistKindsLabel(["specialised"]), "Specialised");
    assert.equal(checklistKindsLabel(["specialised", "standard"]), "Standard and specialised");
  });

  it("writes the scope, the except lines last", () => {
    assert.equal(
      goalScopeSummary(goal, areaName),
      "Poland 1918–1939; Germany, all years (specialised); Poland 1944 onwards; except Poland 1928"
    );
    assert.equal(goalScopeSummary({ lines: [] }, areaName), "No scope yet");
  });

  it("writes the certificate requirements", () => {
    assert.equal(
      ladderSummary(goal.ladder, statusName, amount),
      "from 500 PLN: Guarantee or Photo certificate; from 2000 PLN: Photo certificate"
    );
    assert.equal(ladderSummary([], statusName, amount), "No certificate requirements");
  });

  it("names the standard a goal is held to, and nothing of its scope (#3170)", () => {
    assert.deepEqual(goalStandardSummary(goal, "Mint"), ["Mint", "Own certificate requirements", "Standard"]);
    assert.deepEqual(
      goalStandardSummary({ ...goal, ladder: [], checklistKinds: ["standard", "specialised"] }, "No condition preference"),
      ["No condition preference", "No certificate asked for", "Standard and specialised"]
    );
    assert.equal(certificateRequirementsLabel({ ladder: [] }), "No certificate asked for");
    // #3171: a goal on a set is named by the set.
    assert.equal(certificateRequirementsLabel({ ladder: goal.ladder, certPresetName: "Expertised" }), "Expertised");
    assert.deepEqual(goalStandardSummary({ ...goal, certPresetName: "Expertised" }, "Mint"), [
      "Mint",
      "Expertised",
      "Standard",
    ]);
  });

  it("says which scope lines go with an area", () => {
    const other: SummarisedGoal = { ...goal, name: "Germany", lines: [goal.lines[2]] };
    assert.equal(
      areaDeleteNote([goal, other], "pl"),
      "3 scope lines of the goal “Poland” name this area and are deleted with it."
    );
    assert.equal(
      areaDeleteNote([goal, other], "de"),
      "1 scope line of the goal “Poland” and 1 scope line of the goal “Germany” name this area and are deleted with it."
    );
    assert.equal(areaDeleteNote([other], "de"), "1 scope line of the goal “Germany” names this area and is deleted with it.");
    assert.equal(areaDeleteNote([goal], "fr"), null);
  });

  it("says which preset tiers lose a condition", () => {
    const presets = [
      { name: "Mint first", tiers: [["mnh"], ["mh", "mng"]] },
      { name: "Used", tiers: [["u"]] },
      { name: "Any", tiers: [["mnh", "mh"], ["u"]] },
    ];
    assert.equal(
      conditionDeleteNote(presets, "mh"),
      "It is ranked in the condition priorities “Mint first” (tier 2) and “Any” (tier 1) and is removed from those tiers."
    );
    assert.equal(
      conditionDeleteNote(presets, "mng"),
      "It is ranked in the condition priorities “Mint first” (tier 2) and is removed from that tier."
    );
    assert.equal(conditionDeleteNote(presets, "cto"), null);
  });

  it("says which certificate requirements ask for a status", () => {
    const other: SummarisedGoal = { ...goal, name: "Germany", ladder: [{ minValue: 100, certificateStatusIds: ["c"] }] };
    assert.equal(
      certificateStatusDeleteNote([goal, other], "c", amount),
      "The certificate requirements of the goals “Poland” (from 500 PLN and 2000 PLN) and “Germany” (from 100 PLN) ask for it; those rows are deleted with it."
    );
    assert.equal(
      certificateStatusDeleteNote([goal], "g", amount),
      "The certificate requirements of the goal “Poland” (from 500 PLN) ask for it; those rows are deleted with it."
    );
    assert.equal(certificateStatusDeleteNote([goal], "x", amount), null);
  });
});
