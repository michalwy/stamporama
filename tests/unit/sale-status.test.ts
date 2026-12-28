import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isSaleSent, packingCounts, UNSENT_SALE_STATUSES } from "../../src/lib/sale-status";

// Which sales the *Sell* dialog offers to add to, and which ones refuse more sets (#1950).
describe("isSaleSent", () => {
  it("is true once the parcel has gone, and false before", () => {
    assert.equal(isSaleSent("sent"), true);
    assert.equal(isSaleSent("received"), true);
    for (const s of UNSENT_SALE_STATUSES) assert.equal(isSaleSent(s), false, s);
  });

  it("does not read an unknown token as sent", () => {
    assert.equal(isSaleSent("shipped"), false);
  });
});

// A copy found missing at the packing table (#3162) is neither packed nor to pack.
describe("packingCounts", () => {
  const c = (packed: boolean, missing = false, damaged = false) => ({ packed, missing, damaged });

  it("counts the copies still to pack", () => {
    assert.deepEqual(packingCounts([c(true), c(false), c(false)]), { allPacked: false, unpacked: 2, missing: 0, damaged: 0 });
  });

  it("reads every copy packed as all packed", () => {
    assert.deepEqual(packingCounts([c(true), c(true)]), { allPacked: true, unpacked: 0, missing: 0, damaged: 0 });
  });

  it("leaves a missing copy out of both the packed and the to-pack counts", () => {
    assert.deepEqual(packingCounts([c(true), c(false, true)]), { allPacked: true, unpacked: 0, missing: 1, damaged: 0 });
    assert.deepEqual(packingCounts([c(false), c(false, true)]), { allPacked: false, unpacked: 1, missing: 1, damaged: 0 });
  });

  it("leaves a damaged copy out of both, counted apart from the missing (#3718)", () => {
    assert.deepEqual(packingCounts([c(true), c(false, false, true), c(false, true)]), {
      allPacked: true,
      unpacked: 0,
      missing: 1,
      damaged: 1,
    });
    assert.equal(packingCounts([c(false, false, true)]).allPacked, false);
  });

  it("does not read a sale whose every copy is missing, or one with no copies, as all packed", () => {
    assert.deepEqual(packingCounts([c(false, true)]), { allPacked: false, unpacked: 0, missing: 1, damaged: 0 });
    assert.deepEqual(packingCounts([]), { allPacked: false, unpacked: 0, missing: 0, damaged: 0 });
  });
});
