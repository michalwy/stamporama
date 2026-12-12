import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  colnectParentItemOf,
  parentWalkFrontier,
  type ParentWalkStamp,
} from "../../src/lib/colnect-parent-item";

// A variant listed on Colnect as its parent item (#3053).

function tree(...stamps: ParentWalkStamp[]): Map<string, ParentWalkStamp> {
  return new Map(stamps.map((s) => [s.id, s]));
}
const stamp = (id: string, parentId: string | null, colnectId: string | null, colnectAsParent = false) => ({
  id,
  parentId,
  colnectId,
  colnectAsParent,
});

describe("colnectParentItemOf (#3053)", () => {
  it("lists a flagged variant without an item-ID under its parent's", () => {
    const byId = tree(stamp("u", null, "123"), stamp("a", "u", null, true));
    assert.deepEqual(colnectParentItemOf("a", byId), { stampId: "u", catalogItemId: "123" });
  });

  it("leaves an unflagged variant without an item-ID unlinked — nothing is inferred", () => {
    const byId = tree(stamp("u", null, "123"), stamp("a", "u", null, false));
    assert.equal(colnectParentItemOf("a", byId), null);
  });

  it("lets the variant's own item-ID win over the flag", () => {
    const byId = tree(stamp("u", null, "123"), stamp("a", "u", "999", true));
    assert.equal(colnectParentItemOf("a", byId), null);
  });

  it("climbs through ancestors that are flagged too, to the nearest one with an item-ID", () => {
    const byId = tree(stamp("u", null, "123"), stamp("a", "u", null, true), stamp("a1", "a", null, true));
    assert.deepEqual(colnectParentItemOf("a1", byId), { stampId: "u", catalogItemId: "123" });
  });

  it("stops at the first ancestor with an item-ID, even a flagged one", () => {
    const byId = tree(stamp("u", null, "123"), stamp("a", "u", "456", true), stamp("a1", "a", null, true));
    assert.deepEqual(colnectParentItemOf("a1", byId), { stampId: "a", catalogItemId: "456" });
  });

  it("names the unlinked, unflagged ancestor as the stamp that wants linking", () => {
    const byId = tree(stamp("u", null, null), stamp("a", "u", null, true));
    assert.deepEqual(colnectParentItemOf("a", byId), { stampId: "u", catalogItemId: null });
  });

  it("does not apply to a top-level stamp, and gives no answer for an ancestor it was not handed", () => {
    assert.equal(colnectParentItemOf("u", tree(stamp("u", null, null, true))), null);
    assert.equal(colnectParentItemOf("a", tree(stamp("a", "u", null, true))), null);
    assert.equal(colnectParentItemOf("missing", tree()), null);
  });

  it("ends a cycle with no answer rather than looping", () => {
    const byId = tree(stamp("a", "b", null, true), stamp("b", "a", null, true));
    assert.equal(colnectParentItemOf("a", byId), null);
  });
});

describe("parentWalkFrontier (#3053)", () => {
  it("asks for the parents a walk still has to read, and nothing past an item-ID or an unflagged stamp", () => {
    const byId = tree(
      stamp("a", "u", null, true),
      stamp("b", "v", "777", true),
      stamp("c", "w", null, false),
      stamp("d", "a", null, true)
    );
    assert.deepEqual(parentWalkFrontier(byId).sort(), ["u"]);
  });
});
