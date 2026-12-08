import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  exclusiveIdentifyDisposition,
  toggleIdentifyDisposition,
} from "../../src/lib/disposition-choice";

const none = { inCollection: false, forSale: false, forTrade: false };

describe("toggleIdentifyDisposition (#2881)", () => {
  it("turning In collection on clears For sale and For trade", () => {
    assert.deepEqual(
      toggleIdentifyDisposition(
        { inCollection: false, forSale: true, forTrade: true },
        "inCollection",
        true,
      ),
      { inCollection: true, forSale: false, forTrade: false },
    );
  });

  it("turning For sale or For trade on clears In collection", () => {
    const held = { ...none, inCollection: true };
    assert.deepEqual(toggleIdentifyDisposition(held, "forSale", true), {
      ...none,
      forSale: true,
    });
    assert.deepEqual(toggleIdentifyDisposition(held, "forTrade", true), {
      ...none,
      forTrade: true,
    });
  });

  it("For sale and For trade still combine", () => {
    assert.deepEqual(
      toggleIdentifyDisposition({ ...none, forSale: true }, "forTrade", true),
      {
        inCollection: false,
        forSale: true,
        forTrade: true,
      },
    );
  });

  it("turning a flag off touches nothing else", () => {
    const both = { inCollection: false, forSale: true, forTrade: true };
    assert.deepEqual(toggleIdentifyDisposition(both, "forSale", false), {
      ...none,
      forTrade: true,
    });
    assert.deepEqual(
      toggleIdentifyDisposition(
        { ...none, inCollection: true },
        "inCollection",
        false,
      ),
      none,
    );
  });

  it("does not mutate its input", () => {
    const values = { ...none, forSale: true };
    toggleIdentifyDisposition(values, "inCollection", true);
    assert.deepEqual(values, { ...none, forSale: true });
  });
});

describe("exclusiveIdentifyDisposition (#2881)", () => {
  it("a remembered combination with In collection keeps In collection alone", () => {
    assert.deepEqual(
      exclusiveIdentifyDisposition({
        inCollection: true,
        forSale: true,
        forTrade: false,
      }),
      {
        ...none,
        inCollection: true,
      },
    );
  });

  it("leaves an already exclusive value as it is", () => {
    const surplus = { inCollection: false, forSale: true, forTrade: true };
    assert.deepEqual(exclusiveIdentifyDisposition(surplus), surplus);
    assert.deepEqual(exclusiveIdentifyDisposition(none), none);
  });
});
