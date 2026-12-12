import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  colnectEntryPeers,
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

const ids = (peers: { offerId: string }[] | undefined) => (peers ?? []).map((p) => p.offerId);

describe("colnectEntryPeers (#3073)", () => {
  it("tells every offer on the same item and grade about all the others, by number", () => {
    const a = offer(12, [[copy("119781")]]);
    const b = offer(10, [[copy("119781")]]);
    const c = offer(11, [[copy("119781")]]);
    const peers = colnectEntryPeers([a, b, c]);
    assert.deepEqual(ids(peers.get("o12")), ["o10", "o11"]);
    assert.deepEqual(ids(peers.get("o10")), ["o11", "o12"]);
    assert.deepEqual(ids(peers.get("o11")), ["o10", "o12"]);
  });

  it("does not group a different grade or a different composition (#732)", () => {
    const a = offer(10, [[copy("1")]]);
    const otherGrade = offer(11, [[copy("1", "MH")]]);
    const series = offer(12, [[copy("1"), copy("2")]]);
    assert.equal(colnectEntryPeers([a, otherGrade, series]).size, 0);
  });

  it("counts an offer already on Colnect as one of the group, and states its state", () => {
    const preparing = offer(10, [[copy("1")]]);
    const active = offer(20, [[copy("1")]], { state: "active" });
    const peers = colnectEntryPeers([preparing, active]);
    assert.deepEqual(peers.get("o10"), [{ offerId: "o20", offerNo: 20, state: "active" }]);
    assert.deepEqual(ids(peers.get("o20")), ["o10"]);
  });

  it("joins the groups of an offer that shares two entries", () => {
    const a = offer(1, [[copy("1")]]);
    const b = offer(2, [[copy("2")]]);
    const c = offer(3, [[copy("2")], [copy("1")]]);
    assert.deepEqual(ids(colnectEntryPeers([a, b, c]).get("o3")), ["o1", "o2"]);
    assert.deepEqual(ids(colnectEntryPeers([a, b, c]).get("o1")), ["o3"]);
  });

  it("does not compare sets with an unlinked copy", () => {
    const a = offer(1, [[copy("1"), copy(null)]]);
    const b = offer(2, [[copy("1"), copy(null)]]);
    assert.equal(colnectEntryPeers([a, b]).size, 0);
  });
});
