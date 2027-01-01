import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  NO_EXPECTATIONS,
  currentReads,
  fittingConditions,
  visibleFlags,
  type ConditionExpectations,
  type ConditionFlag,
  type ConditionSideRead,
  type SeenTrait,
  type TileConditionReads,
} from "../../src/lib/condition-traits";
import {
  markCheckChipText,
  markCheckCounts,
  markCheckText,
  overprintOf,
  tileMarkCheck,
  tileOverprintNote,
  withMarkChecks,
  type CheckableCondition,
  type MarkCheckSettings,
  type MarkCheckedTile,
  type TileConditionCheck,
} from "../../src/lib/tile-mark-check";
import {
  effectiveMarksFilter,
  marksFilterCounts,
  matchesMarksFilter,
  parseMarksFilter,
} from "../../src/lib/scan-tile-filter";

// Showing the condition mark check on the card scans (#3426): which tiles get a red or amber frame,
// what *Change to* offers, and the *Mistakes* filter.

const clear = (seen: SeenTrait["seen"], where = ""): SeenTrait => ({ seen, clear: true, where });
const faint = (seen: SeenTrait["seen"]): SeenTrait => ({ seen, clear: false, where: "" });

const MNH: ConditionExpectations = { postmark: "none", onPiece: "no", perfin: "any", gum: "present", hinge: "none" };
const USED: ConditionExpectations = { ...NO_EXPECTATIONS, postmark: "present", onPiece: "no" };
const CTO: ConditionExpectations = { ...NO_EXPECTATIONS, postmark: "present", onPiece: "no" };
const UP: ConditionExpectations = { ...NO_EXPECTATIONS, postmark: "present", onPiece: "piece" };

const conditions = new Map<string, CheckableCondition>([
  ["mnh", { id: "mnh", abbreviation: "MNH", name: "Mint never hinged", expectations: MNH }],
  ["u", { id: "u", abbreviation: "U", name: "Used", expectations: USED }],
  ["cto", { id: "cto", abbreviation: "CTO", name: "Cancelled to order", expectations: CTO }],
  ["up", { id: "up", abbreviation: "Up", name: "Used on piece", expectations: UP }],
  ["x", { id: "x", abbreviation: "X", name: "Says nothing", expectations: NO_EXPECTATIONS }],
]);

const FRONT = "sheet-f:1:2:3:4:0";
const side = (traits: ConditionSideRead["traits"], overprint: string | null = null, picture = FRONT): ConditionSideRead => ({
  model: "haiku",
  at: "2026-12-20T00:00:00Z",
  picture,
  traits,
  overprint,
});
const reads = (r: Partial<TileConditionReads>): TileConditionReads => ({
  front: null,
  frontSecond: null,
  back: null,
  backSecond: null,
  ...r,
});
const SETTINGS: MarkCheckSettings = { askSecond: true, showWeaker: false };
const check = (r: TileConditionReads, extra: Partial<TileConditionCheck> = {}): TileConditionCheck => ({
  reads: r,
  dismissed: [],
  reading: false,
  backScanned: false,
  settings: SETTINGS,
  ...extra,
});
const postmarked = reads({
  front: side({ postmark: clear("present", "round black, right half"), onPiece: clear("none"), perfin: clear("none") }),
  frontSecond: side({ postmark: clear("present", "round black"), onPiece: clear("none") }, null),
});

describe("tileMarkCheck", () => {
  it("flags an MNH mark red once both reads saw a clear postmark", () => {
    const c = tileMarkCheck({ state: "unidentified", mark: { conditionId: "mnh" }, conditionCheck: check(postmarked) }, conditions, SETTINGS);
    assert.ok(c);
    assert.equal(c.level, "red");
    assert.deepEqual(c.flags.map((f) => f.trait), ["postmark"]);
    assert.equal(markCheckChipText(c), "✦ MNH?");
    const text = markCheckText(c);
    assert.deepEqual(text.sentences, ["Marked MNH, but a postmark is visible (round black, right half)."]);
    assert.ok(text.notes.includes("A second read agreed."));
    assert.ok(text.notes.includes("Back not scanned, so gum and hinge were not checked."));
  });

  it("offers the conditions that fit what was seen, not the marked one nor one that says nothing", () => {
    const c = tileMarkCheck({ state: "unidentified", mark: { conditionId: "mnh" }, conditionCheck: check(postmarked) }, conditions, SETTINGS);
    assert.deepEqual(c?.fits.map((f) => f.id), ["u", "cto"]);
  });

  it("says nothing while the second read is still to come", () => {
    const r = reads({ front: postmarked.front });
    assert.equal(tileMarkCheck({ state: "unidentified", mark: { conditionId: "mnh" }, conditionCheck: check(r) }, conditions, SETTINGS), null);
    // With the second opinion switched off, the first read alone is red.
    const off = { askSecond: false, showWeaker: false };
    assert.equal(tileMarkCheck({ state: "unidentified", mark: { conditionId: "mnh" }, conditionCheck: check(r) }, conditions, off)?.level, "red");
  });

  it("shows the weaker cases only when asked", () => {
    const r = reads({ front: side({ postmark: clear("none") }) });
    const tile = { state: "unidentified", mark: { conditionId: "u" }, conditionCheck: check(r) };
    assert.equal(tileMarkCheck(tile, conditions, SETTINGS), null);
    const amber = tileMarkCheck(tile, conditions, { askSecond: true, showWeaker: true });
    assert.equal(amber?.level, "amber");
  });

  it("is quiet when the check is off, the tile is settled, unmarked, dismissed or its condition says nothing", () => {
    const base = { state: "unidentified", mark: { conditionId: "mnh" }, conditionCheck: check(postmarked) };
    assert.equal(tileMarkCheck(base, conditions, null), null);
    assert.equal(tileMarkCheck({ ...base, state: "consumed" }, conditions, SETTINGS), null);
    assert.equal(tileMarkCheck({ ...base, mark: null }, conditions, SETTINGS), null);
    assert.equal(tileMarkCheck({ ...base, mark: { conditionId: "x" } }, conditions, SETTINGS), null);
    assert.equal(tileMarkCheck({ ...base, conditionCheck: check(postmarked, { dismissed: ["postmark"] }) }, conditions, SETTINGS), null);
    assert.equal(tileMarkCheck({ ...base, state: "parked" }, conditions, SETTINGS)?.level, "red");
  });

  it("names an overprint told apart from a postmark", () => {
    const r = reads({ front: side({ postmark: clear("none") }, "violet “Groszy”") });
    assert.equal(overprintOf(r), "violet “Groszy”");
    assert.equal(overprintOf(null), null);
  });
});

describe("the overprint note under a tile (#3791)", () => {
  const r = reads({ front: side({ postmark: clear("none") }, "violet “Groszy”") });
  const tile = (conditionId: string | null, state = "unidentified"): MarkCheckedTile => ({
    state,
    mark: conditionId ? { conditionId } : null,
    conditionCheck: check(r),
  });

  it("shows only where the marked condition expects no postmark", () => {
    assert.equal(tileOverprintNote(tile("mnh"), conditions), "violet “Groszy”");
    assert.equal(tileOverprintNote(tile("mnh", "parked"), conditions), "violet “Groszy”");
    assert.equal(tileOverprintNote(tile("mnh", "consumed"), conditions), null);
    assert.equal(tileOverprintNote(tile("u"), conditions), null);
    assert.equal(tileOverprintNote(tile("x"), conditions), null);
    assert.equal(tileOverprintNote(tile(null), conditions), null);
    assert.equal(tileOverprintNote(tile("gone"), conditions), null);
  });

  it("is attached to the tile without making it a mistake, and not while the check is off", () => {
    const batch = { tiles: [tile("mnh"), tile("u")] };
    const [out] = withMarkChecks([batch], conditions, SETTINGS);
    assert.equal(out.tiles[0].overprintNote, "violet “Groszy”");
    assert.equal(out.tiles[0].markCheck, null);
    assert.equal(out.tiles[0].markMistake, false);
    assert.equal(out.tiles[1], batch.tiles[1]);
    assert.equal(withMarkChecks([batch], conditions, null)[0], batch);
  });
});

describe("withMarkChecks and the counts", () => {
  it("attaches the check, marks red tiles as mistakes and leaves untouched batches as they were", () => {
    const red: MarkCheckedTile = { state: "unidentified", mark: { conditionId: "mnh" }, conditionCheck: check(postmarked) };
    const fine: MarkCheckedTile = { state: "unidentified", mark: { conditionId: "u" }, conditionCheck: check(postmarked) };
    const quiet = { tiles: [fine] };
    const out = withMarkChecks([{ tiles: [red, fine] }, quiet], conditions, SETTINGS);
    assert.equal(out[0].tiles[0].markMistake, true);
    assert.equal(out[0].tiles[1], fine);
    assert.equal(out[1], quiet);
    assert.deepEqual(markCheckCounts(out[0].tiles), { mistakes: 1, toCheck: 0 });
  });
});

describe("the Mistakes side of the Marks filter", () => {
  const tiles = [
    { state: "unidentified", mark: { conditionId: "mnh" }, markMistake: true },
    { state: "unidentified", mark: { conditionId: "u" } },
    { state: "consumed", mark: { conditionId: "mnh" }, markMistake: true },
  ];
  it("narrows to the waiting or parked tiles with a red frame", () => {
    assert.deepEqual(tiles.map((t) => matchesMarksFilter(t, "mistakes")), [true, false, false]);
    assert.deepEqual(marksFilterCounts(tiles, "all"), { unmarked: 0, marked: 2, mistakes: 1 });
    assert.equal(parseMarksFilter("mistakes"), "mistakes");
  });
  it("retires when nothing is left under it", () => {
    assert.equal(effectiveMarksFilter("mistakes", { unmarked: 0, marked: 2, mistakes: 0 }), "all");
    assert.equal(effectiveMarksFilter("mistakes", { unmarked: 0, marked: 2, mistakes: 1 }), "mistakes");
  });
});

describe("the reads a screen is given", () => {
  it("drops a read of an older cut", () => {
    const r = currentReads(reads({ front: side({}), back: side({}, null, "old") }), { front: FRONT, back: "new" });
    assert.ok(r.front);
    assert.equal(r.back, null);
  });
  it("draws red always, amber only on request, pending never", () => {
    const f = (level: ConditionFlag["level"]): ConditionFlag => ({ trait: "postmark", side: "front", level, seen: faint("present"), confirmed: false });
    const flags = [f("red"), f("amber"), f("pending")];
    assert.deepEqual(visibleFlags(flags, false).map((x) => x.level), ["red"]);
    assert.deepEqual(visibleFlags(flags, true).map((x) => x.level), ["red", "amber"]);
  });
  it("ignores the back's traits when the back was not read", () => {
    const withGum = [{ id: "g", expectations: { ...NO_EXPECTATIONS, postmark: "none", gum: "present" } as ConditionExpectations }];
    const r = reads({ front: side({ postmark: clear("none") }) });
    assert.deepEqual(fittingConditions(withGum, r, null).map((c) => c.id), ["g"]);
    const noGum = reads({ front: side({ postmark: clear("none") }), back: side({ gum: clear("none") }, null, "b") });
    assert.deepEqual(fittingConditions(withGum, noGum, null), []);
  });
});

describe("Check marks and the flag precision (#3427)", () => {
  it("puts in line only waiting or parked tiles with a front and no front read, none already in line", async () => {
    const { tilesToCheck } = await import("../../src/lib/tile-mark-check");
    const read = check(reads({ front: side({}) }));
    const tiles = [
      { id: "never", state: "unidentified", frontPhotoId: "p", conditionCheck: null },
      { id: "parked", state: "parked", frontPhotoId: "p", conditionCheck: check(reads({})) },
      { id: "read", state: "unidentified", frontPhotoId: "p", conditionCheck: read },
      { id: "queued", state: "unidentified", frontPhotoId: "p", conditionCheck: check(reads({}), { reading: true }) },
      { id: "copy", state: "consumed", frontPhotoId: "p", conditionCheck: null },
      { id: "back-only", state: "unidentified", frontPhotoId: null, conditionCheck: null },
    ];
    assert.deepEqual(tilesToCheck(tiles), ["never", "parked"]);
  });

  it("says nothing before a red frame was answered, and the share right once some were", async () => {
    const { conditionChecksText, conditionPrecision } = await import("../../src/lib/ai-suggestions/status-text");
    assert.equal(conditionPrecision({ conditionChanged: 0, conditionKept: 0 }), null);
    assert.deepEqual(conditionPrecision({ conditionChanged: 7, conditionKept: 2 }), { answered: 9, changed: 7, kept: 2, rightPct: "78%" });
    assert.deepEqual(conditionPrecision({ conditionChanged: 0, conditionKept: 3 })?.rightPct, "0%");
    assert.equal(conditionChecksText({ conditionTiles: 0, conditionMicroUsd: 0 }), null);
    assert.equal(conditionChecksText({ conditionTiles: 412, conditionMicroUsd: 268_000 }), "412 tiles checked · 0.27 USD");
    assert.equal(conditionChecksText({ conditionTiles: 1, conditionMicroUsd: 400 }), "1 tile checked · 0.01 USD");
  });
});
