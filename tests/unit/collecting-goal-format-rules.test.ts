import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatClassKey,
  formatRowName,
  formatRowOf,
  formatRowShortName,
  GoalFormatsError,
  lineFormatRows,
  normalizeFormatRows,
  positionKey,
  sameFormatClass,
  type GoalFormats,
} from "../../src/lib/collecting-goal-format-rules";
import {
  formatRowsFor,
  GoalScopeError,
  normalizeScopeLine,
  resolveGoalScope,
  type GoalScopeLine,
} from "../../src/lib/collecting-goal-scope-rules";
import { bestCopy, compareCopies, type GoalCopy, type GoalStandard } from "../../src/lib/collecting-goal-judging-rules";
import { goalHint, goalHintText, type HintHeldCopy } from "../../src/lib/collecting-goal-hint-rules";
import { goalLineReadings, goalLineChipText, hintFormatNames } from "../../src/lib/collecting-goal-line-rules";
import { goalMarkRowSuffix } from "../../src/lib/collecting-goal-mark-rules";
import { positionSuggestions, type PlacedCopy } from "../../src/lib/collecting-goal-suggestion-rules";
import { phoneGoalRowMark } from "../../src/lib/phone-goal-view";
import { ApiError } from "../../src/lib/agent-api/errors";
import { goalRowName, markSpeaksForCopy, resolveGoalRow } from "../../src/lib/agent-api/goal-reads";
import type { IntakeGoalHints } from "../../src/lib/collecting-goal-reads";

// Formats as a second axis of a collecting goal (#3173; the owner, 2026-12-13): a goal of *Any
// format* reads as before; a goal with format rows has a position per stamp **per row**, each filled
// only by a copy in one of the row's formats, the formats of one row counting as the same.

// The collection's formats: horizontal and vertical pairs, a block, a margin copy, and a cover.
const NAMES: Record<string, string> = {
  hpair: "Horizontal pair",
  vpair: "Vertical pair",
  blk4: "Block of 4",
  cblk4: "Corner block of 4",
  margin: "Margin copy",
  cover: "Cover",
};
const nameOf = (id: string | null) => (id === null ? "Single" : NAMES[id]);

// Singles (a single or a margin copy) and pairs (either way round).
const ROWS: GoalFormats = [
  { id: "r-single", formatIds: [null, "margin"] },
  { id: "r-pair", formatIds: ["hpair", "vpair"] },
];

describe("a goal's format rows", () => {
  it("files a copy under the row holding its format — or nowhere", () => {
    assert.equal(formatRowOf(null, "blk4"), null, "Any format: the one position, whatever the format");
    assert.equal(formatRowOf(ROWS, null), "r-single");
    assert.equal(formatRowOf(ROWS, "margin"), "r-single");
    assert.equal(formatRowOf(ROWS, "vpair"), "r-pair");
    // A block is never split into pairs or singles (ADR-0020).
    assert.equal(formatRowOf(ROWS, "blk4"), undefined);
  });

  it("compares copies of one row whatever their format, and never across rows", () => {
    assert.equal(sameFormatClass(ROWS, "hpair", "vpair"), true);
    assert.equal(sameFormatClass(ROWS, null, "margin"), true);
    assert.equal(sameFormatClass(ROWS, null, "hpair"), false);
    assert.equal(sameFormatClass(ROWS, "blk4", "blk4"), false, "a format no row holds is compared with nothing");
    // Any format: the same format only, as before.
    assert.equal(sameFormatClass(null, "hpair", "vpair"), false);
    assert.equal(sameFormatClass(null, null, null), true);
    assert.equal(formatClassKey(ROWS, "vpair"), formatClassKey(ROWS, "hpair"));
    assert.equal(formatClassKey(ROWS, "blk4"), undefined);
    assert.notEqual(formatClassKey(null, "vpair"), formatClassKey(null, "hpair"));
  });

  it("gives a line the goal's rows, or its own choice, in the goal's order", () => {
    assert.deepEqual(lineFormatRows(null, ["r-pair"]), [null]);
    assert.deepEqual(lineFormatRows(ROWS, null), ["r-single", "r-pair"]);
    assert.deepEqual(lineFormatRows(ROWS, ["r-pair", "gone"]), ["r-pair"]);
  });

  it("keys a position by its stamp alone under Any format, by stamp and row otherwise", () => {
    assert.equal(positionKey("s1", null), "s1");
    assert.notEqual(positionKey("s1", "r-pair"), positionKey("s1", "r-single"));
  });

  it("names a row by its formats, and shortly by the words they share", () => {
    assert.equal(formatRowName(ROWS[1], nameOf), "Horizontal pair or Vertical pair");
    assert.equal(formatRowShortName(ROWS[1], nameOf), "Pair");
    assert.equal(formatRowShortName(ROWS[0], nameOf), "Single", "nothing shared: the first format");
    assert.equal(formatRowShortName({ id: "b", formatIds: ["blk4", "cblk4"] }, nameOf), "Block of 4");
    assert.equal(formatRowShortName({ id: "v", formatIds: ["vpair"] }, nameOf), "Vertical pair");
  });

  it("stores each format once per goal, refusing pieces and empty rows", () => {
    const usable = new Set(["hpair", "vpair", "blk4", "margin"]);
    assert.deepEqual(normalizeFormatRows([{ formatIds: [null, "margin", null] }, { formatIds: ["hpair"] }], usable), [
      { formatIds: [null, "margin"] },
      { formatIds: ["hpair"] },
    ]);
    assert.throws(() => normalizeFormatRows([{ formatIds: [null] }, { formatIds: [null, "hpair"] }], usable), GoalFormatsError);
    assert.throws(() => normalizeFormatRows([{ formatIds: ["cover"] }], usable), GoalFormatsError);
    assert.throws(() => normalizeFormatRows([{ formatIds: [] }], usable), GoalFormatsError);
  });
});

describe("a scope's rows per stamp", () => {
  const areas = [
    { id: "danzig", parentId: null },
    { id: "port", parentId: "danzig" },
  ];
  const line = (over: Partial<GoalScopeLine> & { areaId: string }): GoalScopeLine => ({
    yearFrom: null,
    yearTo: null,
    except: false,
    checklistKinds: null,
    formatRowIds: null,
    ...over,
  });
  const stamp = (areaId: string, issuedYear: number | null = 1925) => ({ areaIds: [areaId], issuedYear });

  it("reads every row of the goal on a line as the goal, and the line's own choice otherwise", () => {
    const scope = resolveGoalScope(
      {
        checklistKinds: ["standard"],
        formats: ROWS,
        lines: [line({ areaId: "danzig" }), line({ areaId: "port", yearFrom: 1930, formatRowIds: ["r-pair"] })],
      },
      areas
    );
    assert.deepEqual(formatRowsFor(scope, stamp("danzig")), ["r-single", "r-pair"]);
    // Overlapping lines add up.
    assert.deepEqual(formatRowsFor(scope, stamp("port", 1935)), ["r-single", "r-pair"]);
  });

  it("adds up only the rows the lines holding the stamp ask for, and an except line removes it whole", () => {
    const scope = resolveGoalScope(
      {
        checklistKinds: ["standard"],
        formats: ROWS,
        lines: [
          line({ areaId: "danzig", yearTo: 1929, formatRowIds: ["r-single"] }),
          line({ areaId: "port", formatRowIds: ["r-pair"] }),
          line({ areaId: "port", yearFrom: 1939, except: true }),
        ],
      },
      areas
    );
    assert.deepEqual(formatRowsFor(scope, stamp("danzig", 1925)), ["r-single"]);
    assert.deepEqual(formatRowsFor(scope, stamp("port", 1925)), ["r-single", "r-pair"]);
    assert.deepEqual(formatRowsFor(scope, stamp("port", 1935)), ["r-pair"]);
    assert.deepEqual(formatRowsFor(scope, stamp("port", 1939)), []);
    assert.deepEqual(formatRowsFor(scope, stamp("danzig", 1935)), [], "outside every line");
  });

  it("reads the one row null under Any format", () => {
    const scope = resolveGoalScope({ checklistKinds: ["standard"], lines: [line({ areaId: "danzig" })] }, areas);
    assert.deepEqual(formatRowsFor(scope, stamp("port")), [null]);
  });

  it("refuses a line's own formats on an except line, and an empty choice", () => {
    const base = { areaId: "port", yearFrom: null, yearTo: null, checklistKinds: null };
    assert.throws(() => normalizeScopeLine({ ...base, except: true, formatRowIds: ["r-pair"] }), GoalScopeError);
    assert.throws(() => normalizeScopeLine({ ...base, except: false, formatRowIds: [] }), GoalScopeError);
    assert.deepEqual(normalizeScopeLine({ ...base, except: false, formatRowIds: ["r-pair", "r-pair"] }).formatRowIds, [
      "r-pair",
    ]);
  });
});

// MNH above MH; U below the good-enough line.
const preset = {
  entries: [
    { conditionId: "mnh", rank: 0 },
    { conditionId: "mh", rank: 1 },
    { conditionId: "u", rank: 2 },
  ],
  goodEnoughRank: 1,
};
const byFormat: GoalStandard = { preset, ladder: [], formats: ROWS };
const anyFormat: GoalStandard = { preset, ladder: [] };

const copy = (over: Partial<GoalCopy> = {}): GoalCopy => ({
  conditionId: "mh",
  certificateStatusId: null,
  formatId: null,
  keepThisOne: false,
  value: null,
  ...over,
});

describe("judging inside a row", () => {
  it("ranks a vertical pair above a horizontal one of a lower tier, and never a pair against a single", () => {
    assert.equal(compareCopies(byFormat, copy({ formatId: "vpair", conditionId: "mnh" }), copy({ formatId: "hpair" })).result, "better");
    assert.deepEqual(compareCopies(byFormat, copy({ conditionId: "mnh" }), copy({ formatId: "hpair" })), {
      result: "not_comparable",
      reason: "format",
    });
    // Any format keeps today's rule: a vertical pair is not compared with a horizontal one.
    assert.equal(compareCopies(anyFormat, copy({ formatId: "vpair" }), copy({ formatId: "hpair" })).result, "not_comparable");
  });

  it("takes the best of the row asked, across its formats", () => {
    const copies = [copy({ formatId: "hpair" }), copy({ formatId: "vpair", conditionId: "mnh" }), copy({ conditionId: "mnh" })];
    assert.equal(bestCopy(byFormat, copies, "hpair").best, copies[1]);
    assert.equal(bestCopy(byFormat, copies, "margin").best, copies[2]);
    assert.equal(bestCopy(byFormat, copies, "blk4").best, null);
  });

  it("suggests a replacement within one row only", () => {
    let n = 0;
    const placed = (over: Partial<PlacedCopy>): PlacedCopy => {
      n += 1;
      return { ...copy(), itemId: `i-${n}`, itemNo: n, stampId: "s1", place: "collection", ...over };
    };
    const held = placed({ formatId: "hpair", conditionId: "u" });
    const better = placed({ formatId: "vpair", conditionId: "mnh", place: "stock" });
    const single = placed({ formatId: null, conditionId: "mnh", place: "stock" });
    const { replace } = positionSuggestions({ standard: byFormat, copies: [held, better, single] });
    assert.deepEqual(
      replace.map((r) => [r.oldCopy, r.newCopy]),
      [[held, better]]
    );
  });
});

describe("the hint for a piece in a format", () => {
  let no = 100;
  const heldCopy = (over: Partial<HintHeldCopy> = {}): HintHeldCopy => {
    no += 1;
    return {
      itemId: `item-${no}`,
      itemNo: no,
      conditionId: "u",
      certificateStatusId: null,
      formatId: null,
      keepThisOne: false,
      value: null,
      hasFaults: false,
      replaceable: true,
      ...over,
    };
  };
  const incoming = (formatId: string | null) => ({
    conditionId: "mnh",
    certificateStatusId: null,
    formatId,
    value: null,
    hasFaults: false,
  });
  const names = {
    condition: (id: string) => id.toUpperCase(),
    certificateStatus: (id: string) => id,
    amount: (v: number) => `${v} PLN`,
    itemNo: (n: number) => `#${n}`,
    format: (id: string | null) => nameOf(id),
    formatRow: (id: string) => (id === "r-pair" ? "Pair" : "Single"),
  };

  it("compares the piece only with the copies of its own row", () => {
    // A single is held; a pair comes in: the pair row is still missing.
    const hint = goalHint({ standard: byFormat, incoming: incoming("vpair"), held: [heldCopy()] });
    assert.equal(hint.kind, "missing");
    assert.equal(hint.rowId, "r-pair");
    const better = goalHint({ standard: byFormat, incoming: incoming("margin"), held: [heldCopy(), heldCopy({ formatId: "hpair" })] });
    assert.equal(better.kind, "better");
    assert.equal(better.rowId, "r-single");
  });

  it("says when the goal does not collect the piece's format, there or at all", () => {
    const block = goalHint({ standard: byFormat, incoming: incoming("blk4"), held: [] });
    assert.equal(block.kind, "format_not_collected");
    assert.equal(goalHintText(block, incoming("blk4"), names).line, "Block of 4 is not a format this goal collects");
    // The line holding the stamp asks for singles only.
    const pair = goalHint({ standard: byFormat, incoming: incoming("hpair"), held: [], rows: ["r-single"] });
    assert.equal(pair.kind, "format_not_collected");
    assert.equal(goalHintText(pair, incoming("hpair"), names).line, "collected here as Single only, not as Horizontal pair");
  });

  it("reads a line in a format no row holds as not collected, the quietest verdict", () => {
    const hints: IntakeGoalHints = {
      baseCurrency: "PLN",
      goals: [{ id: "g", name: "Danzig", standard: byFormat, rowNames: { "r-single": "Single", "r-pair": "Pair" } }],
      formatNames: { blk4: "Block of 4" },
      stamps: { s1: { values: {}, catalogue: null, goals: [{ goalId: "g", positionId: "s1", rows: ["r-single", "r-pair"], copies: [] }] } },
    };
    const [reading] = goalLineReadings(hints, "s1", { conditionId: "mnh", certificateStatusId: null, formatId: "blk4" });
    assert.equal(reading.verdict, "not_collected");
    assert.equal(goalLineChipText(reading), "Not this format");
    assert.equal(hintFormatNames(hints).format("blk4"), "Block of 4");
    assert.equal(hintFormatNames(hints).formatRow("r-pair"), "Pair");
  });
});

describe("a mark per row", () => {
  it("names the rows reading the worst status only when not every row does", () => {
    const marks = [
      { status: "fine" as const, rowShortName: "Single" },
      { status: "missing" as const, rowShortName: "Pair" },
    ];
    assert.equal(goalMarkRowSuffix(marks, "missing"), "pair");
    assert.equal(goalMarkRowSuffix([{ status: "missing", rowShortName: "Single" }, { status: "missing", rowShortName: "Pair" }], "missing"), null);
    // A goal of Any format beside it needs no row named.
    assert.equal(goalMarkRowSuffix([...marks, { status: "missing", rowShortName: null }], "missing"), null);
  });

  it("counts a goal once on the phone's chip, however many rows it reads", () => {
    const chip = phoneGoalRowMark([
      { goalId: "g", status: "fine", rowShortName: "Single" },
      { goalId: "g", status: "missing", rowShortName: "Pair" },
    ]);
    assert.deepEqual(chip, { text: "Goal: missing (pair)", status: "missing" });
  });

  it("lets a copy hear only the row its format is in", () => {
    assert.equal(markSpeaksForCopy({ rowFormatIds: null }, "blk4"), true);
    assert.equal(markSpeaksForCopy({ rowFormatIds: [null, "margin"] }, null), true);
    assert.equal(markSpeaksForCopy({ rowFormatIds: ["hpair", "vpair"] }, null), false);
  });
});

describe("the agent's format row", () => {
  const formats = new Map(Object.entries(NAMES));
  const goal = { name: "Danzig", formats: ROWS };

  it("is named by the row, by a format in it, or by its id", () => {
    assert.equal(goalRowName(ROWS[0], formats), "(single) or Margin copy");
    assert.equal(resolveGoalRow(goal, "Horizontal pair or Vertical pair", formats)?.id, "r-pair");
    assert.equal(resolveGoalRow(goal, "vertical pair", formats)?.id, "r-pair");
    assert.equal(resolveGoalRow(goal, "(single)", formats)?.id, "r-single");
    assert.equal(resolveGoalRow(goal, "single", formats)?.id, "r-single");
    assert.equal(resolveGoalRow(goal, "r-pair", formats)?.id, "r-pair");
  });

  it("is asked for when the goal has two rows, and refused on a goal of any format", () => {
    assert.throws(() => resolveGoalRow(goal, null, formats), ApiError);
    assert.throws(() => resolveGoalRow(goal, "Block of 4", formats), ApiError);
    assert.throws(() => resolveGoalRow({ name: "All", formats: null }, "(single)", formats), ApiError);
    assert.equal(resolveGoalRow({ name: "All", formats: null }, null, formats), null);
    assert.equal(resolveGoalRow({ name: "Pairs", formats: [ROWS[1]] }, null, formats)?.id, "r-pair");
  });
});
