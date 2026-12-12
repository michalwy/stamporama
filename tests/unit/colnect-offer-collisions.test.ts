import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  colnectEntryHolders,
  offerCompositions,
  type CollisionListingOffer,
} from "../../src/lib/colnect-offer-collisions";

// Colnect ID taken by #N (#3055): Colnect takes one offer per item and grade, so the second offer
// heading for the same entry is blocked, naming the one that holds it.

const copy = (catalogItemId: string | null, grade: string | null = "MNH", conditionId: string | null = "c1") => ({
  catalogItemId,
  platformCondition: grade,
  conditionId,
});

let seq = 0;
function offer(
  offerNo: number,
  sets: ReturnType<typeof copy>[][],
  over: Partial<CollisionListingOffer> = {}
): CollisionListingOffer {
  seq += 1;
  return {
    offerId: `o${offerNo}`,
    offerNo,
    state: "preparing",
    createdAt: new Date(Date.UTC(2026, 11, 1, 0, 0, seq)),
    sets: sets.map((copies) => ({ copies })),
    ...over,
  };
}

describe("offerCompositions (#3055)", () => {
  it("keys a set by its sorted, distinct item-ID × grade pairs", () => {
    const keys = offerCompositions(offer(1, [[copy("2"), copy("1"), copy("1")]]));
    assert.deepEqual([...keys], ["1@MNH|2@MNH"]);
  });

  it("stands our condition in for an unmapped grade", () => {
    assert.deepEqual([...offerCompositions(offer(1, [[copy("1", null, "c9")]]))], ["1@cond:c9"]);
  });

  it("leaves out a set with a copy that resolves to no item-ID", () => {
    assert.equal(offerCompositions(offer(1, [[copy("1"), copy(null)]])).size, 0);
  });
});

describe("colnectEntryHolders (#3055)", () => {
  it("blocks the later of two preparing offers on the same item and grade", () => {
    const a = offer(10, [[copy("119781")]]);
    const b = offer(11, [[copy("119781")]]);
    const holders = colnectEntryHolders([b, a]);
    assert.deepEqual(holders.get("o11"), { offerId: "o10", offerNo: 10 });
    assert.equal(holders.has("o10"), false);
  });

  it("does not block a different grade or a different composition (#732)", () => {
    const a = offer(10, [[copy("1")]]);
    const otherGrade = offer(11, [[copy("1", "MH")]]);
    const series = offer(12, [[copy("1"), copy("2")]]);
    assert.equal(colnectEntryHolders([a, otherGrade, series]).size, 0);
  });

  it("lets an offer already on Colnect hold the entry, whatever its age, and never blocks it", () => {
    const older = offer(10, [[copy("1")]]);
    const active = offer(20, [[copy("1")]], { state: "active" });
    const holders = colnectEntryHolders([older, active]);
    assert.deepEqual(holders.get("o10"), { offerId: "o20", offerNo: 20 });
    assert.equal(holders.has("o20"), false);
  });

  it("counts pending approval as on Colnect", () => {
    const ready = offer(10, [[copy("1")]], { state: "ready" });
    const pending = offer(20, [[copy("1")]], { state: "pending" });
    assert.deepEqual(colnectEntryHolders([ready, pending]).get("o10"), { offerId: "o20", offerNo: 20 });
  });

  it("orders same-time offers by number", () => {
    const at = new Date(Date.UTC(2026, 11, 1));
    const a = offer(31, [[copy("1")]], { createdAt: at });
    const b = offer(30, [[copy("1")]], { createdAt: at });
    assert.deepEqual(colnectEntryHolders([a, b]).get("o31"), { offerId: "o30", offerNo: 30 });
  });

  it("names the earliest holder when an offer collides with several", () => {
    const a = offer(1, [[copy("1")]]);
    const b = offer(2, [[copy("2")]]);
    const c = offer(3, [[copy("2")], [copy("1")]]);
    assert.deepEqual(colnectEntryHolders([c, b, a]).get("o3"), { offerId: "o1", offerNo: 1 });
  });

  it("does not compare sets with an unlinked copy", () => {
    const a = offer(1, [[copy("1"), copy(null)]]);
    const b = offer(2, [[copy("1"), copy(null)]]);
    assert.equal(colnectEntryHolders([a, b]).size, 0);
  });
});
