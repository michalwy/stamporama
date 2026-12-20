import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  NO_EXPECTATIONS,
  cleanExpectations,
  conditionFlags,
  conditionWorkNeeded,
  contradiction,
  flagSentence,
  parseSideRead,
  pictureKey,
  saysAnything,
  type ConditionExpectations,
  type ConditionSideRead,
  type SeenTrait,
} from "../../src/lib/condition-traits";

// The condition mark check's rules (#3425; ADR-0089 §17): what a mark contradicts, how firmly, and
// what the worker still has to read.

const clear = (seen: SeenTrait["seen"], where = ""): SeenTrait => ({ seen, clear: true, where });
const faint = (seen: SeenTrait["seen"]): SeenTrait => ({ seen, clear: false, where: "" });

const MNH: ConditionExpectations = { postmark: "none", onPiece: "no", perfin: "any", gum: "present", hinge: "none" };
const MH: ConditionExpectations = { postmark: "none", onPiece: "no", perfin: "any", gum: "present", hinge: "present" };
const USED: ConditionExpectations = { ...NO_EXPECTATIONS, postmark: "present", onPiece: "no" };
const UP: ConditionExpectations = { ...NO_EXPECTATIONS, postmark: "present", onPiece: "piece" };
const PERFIN: ConditionExpectations = { ...NO_EXPECTATIONS, perfin: "present" };

const FRONT = "sheet-f:10:10:200:300:0";
const BACK = "sheet-b:10:10:200:300:180";

function read(picture: string, traits: ConditionSideRead["traits"], model = "claude-haiku-5-5"): ConditionSideRead {
  return { model, at: "2026-12-20T00:00:00.000Z", picture, traits, overprint: null };
}

describe("contradiction — one trait against what the condition says (#3425)", () => {
  it("says nothing for `any`, for an unsure read and for no read", () => {
    assert.equal(contradiction("postmark", "any", clear("present")), null);
    assert.equal(contradiction("postmark", "none", clear("unsure")), null);
    assert.equal(contradiction("postmark", "none", undefined), null);
  });

  it("a postmark on an unused mark is hard; none seen on a used mark is weak", () => {
    assert.equal(contradiction("postmark", "none", clear("present")), "hard");
    assert.equal(contradiction("postmark", "present", clear("none")), "weak");
    assert.equal(contradiction("postmark", "present", clear("present")), null);
    assert.equal(contradiction("postmark", "none", clear("none")), null);
  });

  it("a hard contradiction not seen clearly is weak", () => {
    assert.equal(contradiction("postmark", "none", faint("present")), "weak");
    assert.equal(contradiction("hinge", "none", faint("present")), "weak");
  });

  it("on piece: a piece on a loose mark and no piece on a piece mark are hard; piece against cover is weak", () => {
    assert.equal(contradiction("onPiece", "no", clear("piece")), "hard");
    assert.equal(contradiction("onPiece", "no", clear("cover")), "hard");
    assert.equal(contradiction("onPiece", "piece", clear("none")), "hard");
    assert.equal(contradiction("onPiece", "cover", clear("none")), "hard");
    assert.equal(contradiction("onPiece", "piece", clear("cover")), "weak");
    assert.equal(contradiction("onPiece", "cover", clear("piece")), "weak");
    assert.equal(contradiction("onPiece", "piece", clear("piece")), null);
    assert.equal(contradiction("onPiece", "no", clear("none")), null);
  });

  it("perfin: seen where none was said is hard, missed is weak", () => {
    assert.equal(contradiction("perfin", "none", clear("present")), "hard");
    assert.equal(contradiction("perfin", "present", clear("none")), "weak");
  });

  it("gum: none on a gummed mark is hard, gum on a no-gum mark is weak (a scan flattens the shine)", () => {
    assert.equal(contradiction("gum", "present", clear("none")), "hard");
    assert.equal(contradiction("gum", "none", clear("present")), "weak");
  });

  it("hinge: a hinge on a never-hinged mark is hard, none seen on a hinged mark is weak", () => {
    assert.equal(contradiction("hinge", "none", clear("present")), "hard");
    assert.equal(contradiction("hinge", "present", clear("none")), "weak");
  });
});

describe("conditionFlags — a tile's flags against its mark (#3425)", () => {
  const pictures = { front: FRONT, back: BACK };
  const postmarked = read(FRONT, { postmark: clear("present", "round black, right half"), onPiece: clear("none"), perfin: clear("none") });

  it("waits for the second model before a hard contradiction is red", () => {
    const flags = conditionFlags({
      expectations: MNH,
      reads: { front: postmarked, frontSecond: null, back: null, backSecond: null },
      pictures,
      dismissed: [],
      askSecond: true,
    });
    assert.deepEqual(flags.map((f) => [f.trait, f.level]), [["postmark", "pending"]]);
  });

  it("is red when the second model agrees, amber when it does not", () => {
    const agree = read(FRONT, { postmark: clear("present"), onPiece: clear("none"), perfin: clear("none") }, "claude-sonnet-5-5");
    const disagree = read(FRONT, { postmark: clear("none"), onPiece: clear("none"), perfin: clear("none") }, "claude-sonnet-5-5");
    const base = { expectations: MNH, pictures, dismissed: [], askSecond: true };
    const red = conditionFlags({ ...base, reads: { front: postmarked, frontSecond: agree, back: null, backSecond: null } });
    assert.deepEqual(red.map((f) => [f.trait, f.level, f.confirmed]), [["postmark", "red", true]]);
    const amber = conditionFlags({ ...base, reads: { front: postmarked, frontSecond: disagree, back: null, backSecond: null } });
    assert.deepEqual(amber.map((f) => [f.trait, f.level]), [["postmark", "amber"]]);
  });

  it("is red on the first read alone with the second opinion switched off", () => {
    const flags = conditionFlags({
      expectations: MNH,
      reads: { front: postmarked, frontSecond: null, back: null, backSecond: null },
      pictures,
      dismissed: [],
      askSecond: false,
    });
    assert.deepEqual(flags.map((f) => f.level), ["red"]);
  });

  it("raises nothing for a dismissed trait, for a condition that says nothing, or for an agreeing mark", () => {
    const reads = { front: postmarked, frontSecond: null, back: null, backSecond: null };
    assert.deepEqual(conditionFlags({ expectations: MNH, reads, pictures, dismissed: ["postmark"], askSecond: true }), []);
    assert.deepEqual(conditionFlags({ expectations: NO_EXPECTATIONS, reads, pictures, dismissed: [], askSecond: true }), []);
    assert.deepEqual(conditionFlags({ expectations: USED, reads, pictures, dismissed: [], askSecond: true }), []);
  });

  it("ignores a read of an older cut of the side", () => {
    const flags = conditionFlags({
      expectations: MNH,
      reads: { front: postmarked, frontSecond: null, back: null, backSecond: null },
      pictures: { front: "sheet-f:10:10:200:300:90", back: null },
      dismissed: [],
      askSecond: true,
    });
    assert.deepEqual(flags, []);
  });

  it("weak cases are amber: used with no postmark seen, perfin not seen", () => {
    const clean = read(FRONT, { postmark: clear("none"), onPiece: clear("none"), perfin: clear("none") });
    const reads = { front: clean, frontSecond: null, back: null, backSecond: null };
    assert.deepEqual(conditionFlags({ expectations: USED, reads, pictures, dismissed: [], askSecond: true }).map((f) => [f.trait, f.level]), [
      ["postmark", "amber"],
    ]);
    assert.deepEqual(conditionFlags({ expectations: PERFIN, reads, pictures, dismissed: [], askSecond: true }).map((f) => [f.trait, f.level]), [
      ["perfin", "amber"],
    ]);
    // Used on piece, and no piece: hard.
    assert.deepEqual(conditionFlags({ expectations: UP, reads, pictures, dismissed: [], askSecond: false }).map((f) => [f.trait, f.level]), [
      ["postmark", "amber"],
      ["onPiece", "red"],
    ]);
  });

  it("reads the back for gum and a hinge", () => {
    const back = read(BACK, { gum: clear("present"), hinge: clear("present", "hinge remnant, top") });
    const reads = { front: null, frontSecond: null, back, backSecond: null };
    assert.deepEqual(conditionFlags({ expectations: MNH, reads, pictures, dismissed: [], askSecond: true }).map((f) => [f.side, f.trait, f.level]), [
      ["back", "hinge", "pending"],
    ]);
    assert.deepEqual(conditionFlags({ expectations: MH, reads, pictures, dismissed: [], askSecond: true }), []);
  });
});

describe("conditionWorkNeeded — what the worker still reads (#3425)", () => {
  const pictures = { front: FRONT, back: BACK };

  it("reads a side with no current read, the back only when it is sent", () => {
    const none = { front: null, frontSecond: null, back: null, backSecond: null };
    assert.deepEqual(conditionWorkNeeded({ reads: none, pictures, sendBack: true, flags: [] }), { first: ["front", "back"], second: [] });
    assert.deepEqual(conditionWorkNeeded({ reads: none, pictures, sendBack: false, flags: [] }), { first: ["front"], second: [] });
    assert.deepEqual(conditionWorkNeeded({ reads: none, pictures: { front: FRONT, back: null }, sendBack: true, flags: [] }), {
      first: ["front"],
      second: [],
    });
  });

  it("reads a side again when its picture changed, and asks the second model only for a pending flag", () => {
    const front = read("sheet-f:old", {});
    const reads = { front, frontSecond: null, back: read(BACK, {}), backSecond: null };
    assert.deepEqual(conditionWorkNeeded({ reads, pictures, sendBack: true, flags: [] }).first, ["front"]);
    const pending = [{ trait: "hinge" as const, side: "back" as const, level: "pending" as const, seen: clear("present"), confirmed: false }];
    assert.deepEqual(
      conditionWorkNeeded({ reads: { ...reads, front: read(FRONT, {}) }, pictures, sendBack: true, flags: pending }),
      { first: [], second: ["back"] }
    );
  });
});

describe("expectations and stored reads (#3425)", () => {
  it("cleans anything not offered to `any`", () => {
    assert.deepEqual(cleanExpectations({ postmark: "present", onPiece: "present", gum: 3, hinge: "none" }), {
      postmark: "present",
      onPiece: "any",
      perfin: "any",
      gum: "any",
      hinge: "none",
    });
    assert.equal(saysAnything(NO_EXPECTATIONS), false);
    assert.equal(saysAnything(MNH), true);
  });

  it("names a side's picture by its cut, and none without a sheet", () => {
    assert.equal(pictureKey({ sheetId: "s", x: 1, y: 2, w: 3, h: 4, turn: 90 }), "s:1:2:3:4:90");
    assert.equal(pictureKey({ sheetId: null, x: null, y: null, w: null, h: null, turn: 0 }), null);
  });

  it("parses a stored read and drops what is not one", () => {
    assert.equal(parseSideRead(null), null);
    assert.equal(parseSideRead({ model: "m" }), null);
    const parsed = parseSideRead({
      model: "m",
      at: "t",
      picture: FRONT,
      traits: { postmark: { seen: "present", clear: true, where: "corner" }, bogus: { seen: "present" }, perfin: { seen: "maybe" } },
      overprint: "  Groszy  ",
    });
    assert.deepEqual(parsed, {
      model: "m",
      at: "t",
      picture: FRONT,
      traits: { postmark: { seen: "present", clear: true, where: "corner" } },
      overprint: "Groszy",
    });
  });

  it("says the flag in one sentence", () => {
    const flag = { trait: "postmark" as const, side: "front" as const, level: "red" as const, seen: clear("present", "round black, right half"), confirmed: true };
    assert.equal(flagSentence("MNH", flag), "Marked MNH, but a postmark is visible (round black, right half).");
    const piece = { ...flag, trait: "onPiece" as const, seen: clear("none") };
    assert.equal(flagSentence("Up", piece), "Marked Up, but no piece of cover is visible.");
    const hinge = { ...flag, trait: "hinge" as const, seen: clear("present") };
    assert.equal(flagSentence("MNH", hinge), "Marked MNH, but a hinge is visible.");
  });
});
