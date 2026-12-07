import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isMainTypeCopy, isUnknownVariantCopy } from "../../src/lib/variant-classification";
import { unsettledRowId, unsettledRowStampId } from "../../src/lib/variant-price-cells";

// #2873 — an umbrella that can also be the main type (Fischer 768 beside 768a): a copy filed under it
// is an unknown variant only while it is not the main type, and only where the umbrella has the option.

const variantChild = { actsAsVariantOverride: true, subtype: null };
const errorChild = { actsAsVariantOverride: false, subtype: null };

describe("isUnknownVariantCopy (#2873)", () => {
  it("keeps today's rule while the umbrella cannot be the main type, whatever the copy says", () => {
    const umbrella = { canBeMainType: false, variants: [variantChild] };
    assert.equal(isUnknownVariantCopy(umbrella, false), true);
    assert.equal(isUnknownVariantCopy(umbrella, true), true);
  });

  it("settles a main-type copy and leaves an unsettled one unknown", () => {
    const umbrella = { canBeMainType: true, variants: [variantChild] };
    assert.equal(isUnknownVariantCopy(umbrella, true), false);
    assert.equal(isUnknownVariantCopy(umbrella, false), true);
  });

  it("never makes a stamp without variant children an unknown variant", () => {
    const plain = { canBeMainType: true, variants: [errorChild] };
    assert.equal(isUnknownVariantCopy(plain, false), false);
    assert.equal(isUnknownVariantCopy(plain, true), false);
  });

  it("counts a copy as the main type only where the umbrella can be one", () => {
    assert.equal(isMainTypeCopy({ canBeMainType: true }, true), true);
    assert.equal(isMainTypeCopy({ canBeMainType: false }, true), false);
    assert.equal(isMainTypeCopy({ canBeMainType: true }, false), false);
  });
});

describe("the unsettled row of the variant price grid (#2873)", () => {
  it("round-trips the umbrella's id, and reads no ordinary stamp id as one", () => {
    assert.equal(unsettledRowStampId(unsettledRowId("cmabc123")), "cmabc123");
    assert.equal(unsettledRowStampId("cmabc123"), null);
  });
});
