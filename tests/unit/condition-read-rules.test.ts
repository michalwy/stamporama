import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CONDITION_READ_SCHEMA,
  CONDITION_SYSTEM_PROMPT,
  conditionRequestText,
  fillAnswerOf,
  fillRequestText,
  sideReadsOf,
} from "../../src/lib/ai-suggestions/condition-read-rules";

// The condition check's two AI calls (#3425; ADR-0089 §17): the "what is seen" answer read into side
// reads, and Fill from names read into expectations.

describe("the what-is-seen read (#3425)", () => {
  it("asks for traits by side, never for a condition", () => {
    const front = (CONDITION_READ_SCHEMA.properties.front.anyOf[1] as { required: readonly string[] }).required;
    const back = (CONDITION_READ_SCHEMA.properties.back.anyOf[1] as { required: readonly string[] }).required;
    assert.deepEqual([...front], ["postmark", "onPiece", "perfin", "overprint"]);
    assert.deepEqual([...back], ["gum", "hinge"]);
    assert.match(conditionRequestText(["front"]), /The back is not sent/);
    assert.match(conditionRequestText(["front", "back"]), /the FRONT and the BACK/);
  });

  it("reads each sent side, unsure where the answer is missing or malformed, never clear when unsure", () => {
    const reads = sideReadsOf(
      {
        front: {
          postmark: { seen: "present", clear: true, where: "round black, right half" },
          onPiece: { seen: "piece?", clear: true, where: "" },
          perfin: { seen: "unsure", clear: true, where: "" },
          overprint: "violet handstamp Groszy",
        },
        back: null,
      },
      { front: "f-key", back: "b-key" },
      { model: "claude-haiku-5-5", at: "2026-12-20T00:00:00.000Z" }
    );
    assert.deepEqual(reads.front?.traits, {
      postmark: { seen: "present", clear: true, where: "round black, right half" },
      onPiece: { seen: "unsure", clear: false, where: "" },
      perfin: { seen: "unsure", clear: false, where: "" },
    });
    assert.equal(reads.front?.overprint, "violet handstamp Groszy");
    assert.equal(reads.front?.picture, "f-key");
    assert.deepEqual(reads.back?.traits, {
      gum: { seen: "unsure", clear: false, where: "" },
      hinge: { seen: "unsure", clear: false, where: "" },
    });
  });

  it("tells a face value of the design apart from an overprint (#3791)", () => {
    const rule = CONDITION_SYSTEM_PROMPT.split("\n").find((l) => l.startsWith("- overprint:")) ?? "";
    assert.match(rule, /face value is NOT an overprint/);
    assert.match(rule, /surcharge with a new value/);
    // The postmark's own rule still keeps a handstamped overprint from being taken for a cancel.
    const postmark = CONDITION_SYSTEM_PROMPT.split("\n").find((l) => l.startsWith("- postmark:")) ?? "";
    assert.match(postmark, /Do NOT count as a postmark: an overprint or surcharge/);
  });

  it("reads no side that was not sent", () => {
    const reads = sideReadsOf({ front: null, back: { gum: { seen: "none", clear: true, where: "" } } }, { front: "f" }, { model: "m", at: "t" });
    assert.deepEqual(Object.keys(reads), ["front"]);
  });
});

describe("Fill from names (#3425)", () => {
  it("lists the conditions by number with their symbols and other names", () => {
    const text = fillRequestText([
      { index: 1, name: "Mint Never Hinged", abbreviation: "MNH", symbol: "**", otherNames: ["Czysty"] },
      { index: 2, name: "Used", abbreviation: "U", symbol: null, otherNames: [] },
    ]);
    assert.match(text, /1\. Mint Never Hinged \(MNH\), symbol \*\*, also called Czysty/);
    assert.match(text, /2\. Used \(U\)\n/);
  });

  it("keeps one cleaned answer per asked index", () => {
    const answer = fillAnswerOf(
      {
        conditions: [
          { index: 1, postmark: "none", onPiece: "no", perfin: "any", gum: "present", hinge: "none" },
          { index: 1, postmark: "present", onPiece: "no", perfin: "any", gum: "any", hinge: "any" },
          { index: 2, postmark: "present", onPiece: "sideways", perfin: "any", gum: "any", hinge: "any" },
          { index: 9, postmark: "present", onPiece: "no", perfin: "any", gum: "any", hinge: "any" },
          "junk",
        ],
      },
      2
    );
    assert.deepEqual([...answer.keys()], [1, 2]);
    assert.deepEqual(answer.get(1), { postmark: "none", onPiece: "no", perfin: "any", gum: "present", hinge: "none" });
    assert.equal(answer.get(2)?.onPiece, "any");
    assert.equal(fillAnswerOf("nonsense", 2).size, 0);
  });
});
