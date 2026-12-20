import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { addVariantsParentId, runVariantFamily } from "../../src/lib/run-variant-family";

const node = (stampId: string, parentId: string | null = null, actsAsVariant = false) => ({
  stampId,
  parentId,
  actsAsVariant,
});

describe("runVariantFamily", () => {
  it("offers nothing for a stamp without variants", () => {
    assert.equal(runVariantFamily([node("a"), node("b")], "a"), null);
  });

  it("offers nothing for a stamp it does not hold", () => {
    assert.equal(runVariantFamily([node("a")], "x"), null);
  });

  it("lists the umbrella first, then its variants in the members' order", () => {
    const members = [node("u"), node("b", "u", true), node("a", "u", true), node("other")];
    assert.deepEqual(runVariantFamily(members, "u"), [
      { stampId: "u", depth: 0 },
      { stampId: "b", depth: 1 },
      { stampId: "a", depth: 1 },
    ]);
  });

  it("reads the same family from a variant, climbing to the umbrella", () => {
    const members = [node("u"), node("a", "u", true), node("aI", "a", true), node("b", "u", true)];
    assert.deepEqual(runVariantFamily(members, "aI"), [
      { stampId: "u", depth: 0 },
      { stampId: "a", depth: 1 },
      { stampId: "aI", depth: 2 },
      { stampId: "b", depth: 1 },
    ]);
  });

  it("leaves out children that are not variants (a stamp of its own under the parent)", () => {
    const members = [node("u"), node("sheet", "u", false), node("a", "u", true)];
    assert.deepEqual(runVariantFamily(members, "u"), [
      { stampId: "u", depth: 0 },
      { stampId: "a", depth: 1 },
    ]);
    // …and a non-variant child is the head of its own family, which has none.
    assert.equal(runVariantFamily(members, "sheet"), null);
  });

  it("stops at a parent the members do not hold", () => {
    const members = [node("a", "elsewhere", true), node("aI", "a", true)];
    assert.deepEqual(runVariantFamily(members, "aI"), [
      { stampId: "a", depth: 0 },
      { stampId: "aI", depth: 1 },
    ]);
  });

  it("survives a malformed cycle", () => {
    const members = [node("a", "b", true), node("b", "a", true)];
    const family = runVariantFamily(members, "a");
    assert.ok(family);
    assert.equal(new Set(family.map((m) => m.stampId)).size, family.length);
  });
});

describe("addVariantsParentId", () => {
  it("adds under the stamp in hand when it is not a variant", () => {
    assert.equal(addVariantsParentId([node("u"), node("a", "u", true)], "u"), "u");
    assert.equal(addVariantsParentId([node("solo")], "solo"), "solo");
  });

  it("adds siblings under the parent when the stamp in hand is a variant", () => {
    assert.equal(addVariantsParentId([node("u"), node("a", "u", true)], "a"), "u");
  });

  it("adds under the stamp itself when its parent is not held or it is not a variant", () => {
    assert.equal(addVariantsParentId([node("a", "elsewhere", true)], "a"), "a");
    assert.equal(addVariantsParentId([node("u"), node("sheet", "u", false)], "sheet"), "sheet");
  });

  it("falls back to the stamp in hand when the members do not hold it yet", () => {
    assert.equal(addVariantsParentId([], "x"), "x");
  });
});
