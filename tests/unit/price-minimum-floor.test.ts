import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { atLeastMinimum } from "../../src/lib/price-floor";

describe("atLeastMinimum (#2826)", () => {
  it("keeps a figure at or above the minimum", () => {
    assert.deepEqual(atLeastMinimum("3.00", "2.00"), { price: "3.00", raised: false });
    assert.deepEqual(atLeastMinimum("2.00", "2.00"), { price: "2.00", raised: false });
  });
  it("raises a figure below the minimum to it", () => {
    assert.deepEqual(atLeastMinimum("0.19", "0.50"), { price: "0.50", raised: true });
  });
  it("keeps the figure where the platform sets no minimum", () => {
    assert.deepEqual(atLeastMinimum("0.01", null), { price: "0.01", raised: false });
  });
});
