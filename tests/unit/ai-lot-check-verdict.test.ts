import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { GoalLineReading, GoalLineVerdict } from "@/lib/collecting-goal-line-rules";
import {
  alternativesOf,
  conditionsAsSeen,
  judgePrice,
  judgeStamp,
  lotPriceText,
  lotReasonText,
  secondCopies,
  seenAgain,
  type CountedEntry,
  type LotFigures,
  type VariantTree,
} from "@/lib/ai-suggestions/lot-check-verdict";

// What the collector is told about the stamps and the price of a lot (#3815; ADR-0089 §18).

const condition = (id: string, expectPostmark: string, more = {}) => ({ id, expectPostmark, expectPerfin: "any", expectOnPiece: "any", ...more });
const CONDITIONS = [
  condition("mnh", "none"),
  condition("mh", "none"),
  condition("used", "present"),
  condition("perfin", "present", { expectPerfin: "present" }),
  condition("fdc", "present", { expectOnPiece: "cover" }),
];

describe("the grade as seen", () => {
  it("is the collector's own choice when they made one", () => {
    assert.deepEqual(conditionsAsSeen(CONDITIONS, "mnh", "seen"), ["mnh"]);
  });
  it("is what the postmark allows, perfins and covers left out", () => {
    assert.deepEqual(conditionsAsSeen(CONDITIONS, null, "seen"), ["used"]);
    assert.deepEqual(conditionsAsSeen(CONDITIONS, null, "none"), ["mnh", "mh"]);
    assert.deepEqual(conditionsAsSeen(CONDITIONS, null, "unclear"), ["mnh", "mh", "used"]);
  });
  it("is never nothing", () => {
    assert.deepEqual(conditionsAsSeen([condition("mnh", "none")], null, "seen"), ["mnh"]);
  });
});

const TREE: VariantTree = {
  variantOf: new Map([["a1", "a"], ["a2", "a"], ["a2x", "a2"]]),
  variants: new Map([["a", ["a1", "a2"]], ["a2", ["a2x"]]]),
  mainTypes: new Set(),
};

describe("what the stamp may be", () => {
  it("is every finest variant under it and under what it cannot be told from", () => {
    const entry = { stampId: "a", chosenByHand: false, candidateIds: ["b"] };
    assert.deepEqual(alternativesOf(entry, TREE), ["a1", "a2x", "b"]);
    assert.deepEqual(alternativesOf({ ...entry, chosenByHand: true }, TREE), ["a1", "a2x"]);
    assert.deepEqual(alternativesOf({ ...entry, stampId: "a1", chosenByHand: true }, TREE), ["a1"]);
  });
  it("is also the main stamp, where that can be a stamp of its own", () => {
    const tree = { ...TREE, mainTypes: new Set(["a"]) };
    assert.deepEqual(alternativesOf({ stampId: "a", chosenByHand: false, candidateIds: [] }, tree), ["a", "a1", "a2x"]);
  });
});

const reading = (verdict: GoalLineVerdict) => ({ goalId: "g", goalName: "G", verdict, certificate: "none", value: null }) as GoalLineReading;
/** Verdicts by `stamp/condition`; what is not there has no goal. */
const goals = (said: Record<string, GoalLineVerdict>) => (stampId: string, conditionId: string) => {
  const verdict = said[`${stampId}/${conditionId}`];
  return verdict ? [reading(verdict)] : [];
};
const SURE = { sure: true, doubt: null, chosenByHand: false };

describe("one stamp", () => {
  it("is wanted, better or not needed when everything it may be agrees", () => {
    assert.equal(judgeStamp(SURE, ["a"], ["used"], goals({ "a/used": "fills" })).group, "wanted");
    assert.equal(judgeStamp(SURE, ["a"], ["used"], goals({ "a/used": "better" })).group, "better");
    assert.equal(judgeStamp(SURE, ["a", "b"], ["used"], goals({ "a/used": "same", "b/used": "worse" })).group, "no");
    assert.equal(judgeStamp(SURE, ["a"], ["used"], goals({})).group, "no");
    const mixed = judgeStamp(SURE, ["a", "b"], ["used"], goals({ "a/used": "better", "b/used": "fills" }));
    assert.equal(mixed.group, "wanted");
    assert.deepEqual(mixed.readingOf, { stampId: "b", conditionId: "used" });
  });
  it("is to be checked when the grade decides, and says which grade is wanted", () => {
    const verdict = judgeStamp(SURE, ["a", "b"], ["mnh", "mh"], goals({ "a/mnh": "fills", "b/mnh": "fills", "a/mh": "worse" }));
    assert.equal(verdict.group, "check");
    assert.deepEqual(verdict.reason, { kind: "condition", conditionIds: ["mnh"] });
  });
  it("is to be checked when the variant decides, and says which variant is wanted", () => {
    const verdict = judgeStamp(SURE, ["a", "b"], ["used"], goals({ "b/used": "fills", "a/used": "same" }));
    assert.equal(verdict.group, "check");
    assert.deepEqual(verdict.reason, { kind: "variant", stampIds: ["b"] });
  });
  it("is to be checked when the AI was unsure, until the collector chose the stamp", () => {
    const unsure = { sure: false, doubt: "value hidden", chosenByHand: false };
    assert.deepEqual(judgeStamp(unsure, ["a"], ["used"], goals({})).reason, { kind: "unsure", doubt: "value hidden" });
    assert.equal(judgeStamp({ ...unsure, chosenByHand: true }, ["a"], ["used"], goals({ "a/used": "fills" })).group, "wanted");
  });
});

describe("the reason in words", () => {
  const names = { condition: (id: string) => id.toUpperCase(), stamp: (id: string) => `Mi ${id}` };
  it("names the grades and the variants wanted, the first few of many", () => {
    assert.equal(lotReasonText({ kind: "condition", conditionIds: ["mnh", "mh"] }, names), "Wanted only as MNH or MH");
    assert.equal(lotReasonText({ kind: "variant", stampIds: ["1", "2", "3", "4", "5"] }, names), "Wanted only as Mi 1, Mi 2, Mi 3 or 2 more");
    assert.equal(lotReasonText({ kind: "unsure", doubt: "value hidden" }, names), "Not read for sure: value hidden");
  });
});

const entry = (id: string, photoId: string, stampId: string | null, more: Partial<CountedEntry> = {}): CountedEntry => ({
  id, photoId, stampId, postmark: "seen", countedApart: false, ...more,
});

describe("the same stamp again", () => {
  it("counts a stamp on two photos once, and two on one photo twice", () => {
    const again = seenAgain([entry("1", "p1", "x"), entry("2", "p1", "x"), entry("3", "p2", "x")], TREE);
    assert.deepEqual([...again], [["3", "1"]]);
  });
  it("keeps the larger number of the two photos", () => {
    const again = seenAgain([entry("1", "p1", "x"), entry("2", "p2", "x"), entry("3", "p2", "x")], TREE);
    assert.deepEqual([...again], [["2", "1"]]);
  });
  it("knows a main stamp and its variant for one, and no others", () => {
    assert.deepEqual([...seenAgain([entry("1", "p1", "a"), entry("2", "p2", "a2x")], TREE)], [["2", "1"]]);
    assert.equal(seenAgain([entry("1", "p1", "a1"), entry("2", "p2", "a2")], TREE).size, 0);
    assert.equal(seenAgain([entry("1", "p1", null), entry("2", "p2", null)], TREE).size, 0);
  });
  it("believes the collector and the postmark", () => {
    assert.equal(seenAgain([entry("1", "p1", "x"), entry("2", "p2", "x", { countedApart: true })], TREE).size, 0);
    assert.equal(seenAgain([entry("1", "p1", "x"), entry("2", "p2", "x", { postmark: "none" })], TREE).size, 0);
    assert.equal(seenAgain([entry("1", "p1", "x"), entry("2", "p2", "x", { postmark: "unclear" })], TREE).size, 1);
  });
  it("wants one copy of a stamp, not two", () => {
    const wanted = judgeStamp(SURE, ["x"], ["used"], goals({ "x/used": "fills" }));
    const none = judgeStamp(SURE, ["y"], ["used"], goals({}));
    const changed = secondCopies([
      { id: "1", stampId: "x", verdict: wanted },
      { id: "2", stampId: "y", verdict: none },
      { id: "3", stampId: "x", verdict: wanted },
    ]);
    assert.deepEqual([...changed.keys()], ["3"]);
    assert.deepEqual(changed.get("3")?.reason, { kind: "second_copy", of: "1" });
  });
});

describe("the price", () => {
  const figures = { needed: { low: 20, high: 30 }, whole: { low: 50, high: 60 }, walkAway: { low: 62.5, high: 75 } };
  const said = (asked: number, f: LotFigures = figures) => {
    const { verdict, atBest } = judgePrice(asked, f);
    return atBest ? `${verdict} at best` : verdict;
  };
  it("is compared with what is needed, then with the whole lot, the low end first", () => {
    assert.equal(said(20), "collection");
    assert.equal(said(25), "with_rest");
    assert.equal(said(50), "with_rest");
    assert.equal(said(55), "with_rest at best");
    assert.equal(said(62), "stretch");
    assert.equal(said(70), "stretch at best");
    assert.equal(said(80), "too_dear");
  });
  it("says the better grade would pay for it alone where the whole lot is worth no more", () => {
    assert.equal(said(25, { needed: { low: 20, high: 30 }, whole: { low: 20, high: 30 }, walkAway: null }), "collection at best");
  });
  it("says nothing without values", () => {
    assert.equal(judgePrice(10, { needed: null, whole: null, walkAway: null }).verdict, "unknown");
    assert.match(lotPriceText("collection", true), /better grade or variant\.$/);
  });
});
