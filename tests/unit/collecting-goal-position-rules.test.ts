import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  finestPosition,
  goalPositions,
  positionsAnswered,
  type ChecklistKindsOf,
  type CountedChecklist,
} from "../../src/lib/collecting-goal-position-rules";
import type { ChecklistKind } from "../../src/lib/checklist-kind";

// A collecting goal's positions (#3124; ADR-0087 §5): the stamps the counted checklists name, and
// which of them a copy answers for — counted as Completeness counts a copy (#661).

// 226 is an umbrella with variants 226x and 226y; 226yw is a variant of 226y. 227 has no variants.
const chains = {
  "226": ["226"],
  "226x": ["226x", "226"],
  "226y": ["226y", "226"],
  "226yw": ["226yw", "226y", "226"],
  "227": ["227"],
  "300": ["300"],
};

const standard: CountedChecklist = {
  id: "standard-list",
  kind: "standard",
  members: new Set(["226", "227"]),
};
const specialised: CountedChecklist = {
  id: "specialised-list",
  kind: "specialised",
  members: new Set(["226x", "226y", "227"]),
};
const thematic: CountedChecklist = {
  id: "thematic-list",
  kind: "standard",
  members: new Set(["227", "300"]),
};

/** Every stamp in scope, counted by the kinds given. */
const all =
  (...kinds: ChecklistKind[]): ChecklistKindsOf =>
  () =>
    kinds;

describe("goal positions: what a goal consists of", () => {
  it("is the stamps the counted checklists name", () => {
    const positions = goalPositions([standard, specialised], all("standard"));
    assert.deepEqual([...positions.keys()].sort(), ["226", "227"]);
  });

  it("takes both kinds when both are counted: a stamp and its variants are each a position", () => {
    const positions = goalPositions([standard, specialised], all("standard", "specialised"));
    assert.deepEqual([...positions.keys()].sort(), ["226", "226x", "226y", "227"]);
  });

  it("makes one position of a stamp named on several counted checklists", () => {
    const positions = goalPositions([standard, specialised, thematic], all("standard", "specialised"));
    assert.deepEqual(positions.get("227"), ["standard-list", "specialised-list", "thematic-list"]);
    assert.equal([...positions.keys()].filter((id) => id === "227").length, 1);
  });

  it("leaves out a stamp outside the scope, and a kind that does not apply to a stamp", () => {
    // 227 is outside the goal; 226 and its variants count on specialised checklists only.
    const kindsOf: ChecklistKindsOf = (stampId) => (stampId === "227" ? [] : ["specialised"]);
    const positions = goalPositions([standard, specialised], kindsOf);
    assert.deepEqual([...positions.keys()].sort(), ["226x", "226y"]);
  });

  it("gives a stamp no counted checklist names no position", () => {
    const positions = goalPositions([standard], all("standard", "specialised"));
    assert.equal(positions.has("300"), false);
    assert.equal(positions.has("226y"), false);
  });
});

describe("goal positions: what a copy answers for", () => {
  it("lets a copy of a variant answer the position above it", () => {
    assert.deepEqual(positionsAnswered(chains["226y"], [standard], all("standard")), ["226"]);
    assert.deepEqual(positionsAnswered(chains["226yw"], [standard], all("standard")), ["226"]);
  });

  it("answers a standard and a specialised checklist each as that checklist names it", () => {
    const kinds = all("standard", "specialised");
    // The variant is itself on the specialised checklist and the 226 it is a variant of on the
    // standard one: two positions, the variant the finest.
    assert.deepEqual(positionsAnswered(chains["226y"], [standard, specialised], kinds), ["226y", "226"]);
    assert.equal(finestPosition(chains["226y"], [standard, specialised], kinds), "226y");
    // A deeper variant fills the nearest stamp each checklist names.
    assert.deepEqual(positionsAnswered(chains["226yw"], [standard, specialised], kinds), ["226y", "226"]);
    // An unsettled copy of the umbrella is no variant: it fills 226 alone.
    assert.deepEqual(positionsAnswered(chains["226"], [standard, specialised], kinds), ["226"]);
  });

  it("answers one position once, however many checklists name the stamp", () => {
    const kinds = all("standard", "specialised");
    assert.deepEqual(positionsAnswered(chains["227"], [standard, specialised, thematic], kinds), ["227"]);
  });

  it("answers none for a stamp on no counted checklist, itself or through a stamp above it", () => {
    assert.deepEqual(positionsAnswered(chains["300"], [standard, specialised], all("standard")), []);
    assert.equal(finestPosition(chains["300"], [standard, specialised], all("standard")), null);
  });

  it("does not count a checklist of a kind that does not apply to the stamp it names", () => {
    // Standard only: the specialised checklist's 226y is not a position, so the copy fills 226.
    assert.deepEqual(positionsAnswered(chains["226y"], [standard, specialised], all("standard")), ["226"]);
    // Specialised only: 226 on the standard checklist is not one either.
    assert.deepEqual(positionsAnswered(chains["226y"], [standard, specialised], all("specialised")), [
      "226y",
    ]);
    assert.deepEqual(positionsAnswered(chains["226"], [standard, specialised], all("specialised")), []);
  });

  it("judges the scope on the position's stamp, as the checklist names it", () => {
    // 226 is in the goal and its variant 226y — a later printing, say — is not: the copy still
    // fills 226 through the standard checklist, exactly as Completeness counts it.
    const kindsOf: ChecklistKindsOf = (stampId) => (stampId === "226" ? ["standard"] : []);
    assert.deepEqual(positionsAnswered(chains["226y"], [standard, specialised], kindsOf), ["226"]);
  });
});
