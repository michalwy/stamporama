import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  certifyReading,
  positionSuggestions,
  rankedBest,
  type PlacedCopy,
} from "../../src/lib/collecting-goal-suggestion-rules";
import type { GoalStandard } from "../../src/lib/collecting-goal-judging-rules";

// What the goals suggest about the stock already held, and what goes on *To certify* (#3127).

// MNH above MH = MNG above U; U is below the good enough line; FDC is off the list.
const preset = {
  entries: [
    { conditionId: "mnh", rank: 0 },
    { conditionId: "mh", rank: 1 },
    { conditionId: "mng", rank: 1 },
    { conditionId: "u", rank: 2 },
  ],
  goodEnoughRank: 1,
};
// From 500 a guarantee or a photo certificate; from 1,000 a photo certificate.
const ladder = [
  { minValue: 500, certificateStatusId: "gw" },
  { minValue: 1000, certificateStatusId: "photo" },
];
const standard: GoalStandard = { preset, ladder };
// Another goal that wants used above mint.
const usedFirst: GoalStandard = {
  preset: {
    entries: [
      { conditionId: "u", rank: 0 },
      { conditionId: "mnh", rank: 1 },
    ],
    goodEnoughRank: null,
  },
  ladder: [],
};

let no = 100;
const copy = (place: PlacedCopy["place"], over: Partial<PlacedCopy> = {}): PlacedCopy => {
  no += 1;
  return {
    itemId: `item-${no}`,
    itemNo: no,
    stampId: "s1",
    conditionId: "u",
    certificateStatusId: null,
    formatId: null,
    keepThisOne: false,
    value: 100,
    place,
    ...over,
  };
};
const ids = (copies: (PlacedCopy | null)[]) => copies.map((c) => c?.itemId ?? null);

describe("positionSuggestions — the stock against the collection", () => {
  it("suggests a better copy in stock as the replacement of the one in the collection", () => {
    const held = copy("collection", { conditionId: "u" });
    const worse = copy("stock", { conditionId: "u" });
    const better = copy("stock", { conditionId: "mh" });
    const best = copy("stock", { conditionId: "mnh" });
    const result = positionSuggestions({ standard, copies: [held, worse, better, best] });
    assert.equal(result.toCollection, null);
    assert.equal(result.replace.length, 1);
    assert.deepEqual(ids([result.replace[0].newCopy, result.replace[0].oldCopy]), [best.itemId, held.itemId]);
    assert.equal(result.replace[0].by, "tier");
  });

  it("suggests nothing when the stock is no better, or only as good", () => {
    const held = copy("collection", { conditionId: "mh" });
    const same = copy("stock", { conditionId: "mng" });
    const worse = copy("stock", { conditionId: "u" });
    assert.deepEqual(positionSuggestions({ standard, copies: [held, same, worse] }), {
      replace: [],
      toCollection: null,
    });
  });

  it("puts the certificate before the tier: a copy that meets the requirement replaces one that lacks it", () => {
    const held = copy("collection", { conditionId: "mnh", value: 600 });
    const certified = copy("stock", { conditionId: "mnh", value: 600, certificateStatusId: "gw" });
    const result = positionSuggestions({ standard, copies: [held, certified] });
    assert.deepEqual(ids([result.replace[0]?.newCopy]), [certified.itemId]);
    assert.equal(result.replace[0].by, "certificate");
  });

  it("offers the best copy in stock for a position held only outside the collection", () => {
    const used = copy("stock", { conditionId: "u" });
    const mint = copy("stock", { conditionId: "mnh", formatId: "block" });
    const offList = copy("stock", { conditionId: "fdc" });
    const result = positionSuggestions({ standard, copies: [used, mint, offList] });
    assert.deepEqual(result.replace, []);
    // Whatever its format: a stamp held as a block is held.
    assert.equal(result.toCollection?.itemId, mint.itemId);
    // Only copies off the goal's list in stock: nothing the goal would count.
    assert.equal(positionSuggestions({ standard, copies: [offList] }).toCollection, null);
    // Between equals the oldest stays.
    const first = copy("stock", { conditionId: "mh" });
    const second = copy("stock", { conditionId: "mng" });
    assert.equal(positionSuggestions({ standard, copies: [first, second] }).toCollection?.itemId, first.itemId);
  });

  it("reads a position whose only collection copy is off the list as held only in stock", () => {
    const fdc = copy("collection", { conditionId: "fdc" });
    const mint = copy("stock", { conditionId: "mnh" });
    const result = positionSuggestions({ standard, copies: [fdc, mint] });
    assert.equal(result.toCollection?.itemId, mint.itemId);
    assert.deepEqual(result.replace, []);
  });

  it("never proposes against a copy marked keep this one — and that copy fills its position", () => {
    const kept = copy("collection", { conditionId: "u", keepThisOne: true });
    const mint = copy("stock", { conditionId: "mnh" });
    assert.deepEqual(positionSuggestions({ standard, copies: [kept, mint] }), { replace: [], toCollection: null });
    // Kept in a condition off the list: still filled, still nothing proposed.
    const keptFdc = copy("collection", { conditionId: "fdc", keepThisOne: true });
    assert.deepEqual(positionSuggestions({ standard, copies: [keptFdc, mint] }), { replace: [], toCollection: null });
  });

  it("leaves a copy already the old side of an open pair alone", () => {
    const leaving = copy("being_replaced", { conditionId: "u" });
    const mint = copy("stock", { conditionId: "mnh" });
    // Not compared, and the position is not read as held only in stock: the pair is in hand.
    assert.deepEqual(positionSuggestions({ standard, copies: [leaving, mint] }), { replace: [], toCollection: null });
    // Beside another collection copy, only that one is compared.
    const staying = copy("collection", { conditionId: "mh" });
    const result = positionSuggestions({ standard, copies: [leaving, staying, mint] });
    assert.deepEqual(ids([result.replace[0]?.oldCopy]), [staying.itemId]);
  });

  it("suggests nothing that would worsen another goal the old copy serves", () => {
    const held = copy("collection", { conditionId: "u" });
    const mint = copy("stock", { conditionId: "mnh" });
    assert.equal(positionSuggestions({ standard, copies: [held, mint] }).replace.length, 1);
    // The other goal ranks used above mint: the swap would worsen it.
    assert.deepEqual(positionSuggestions({ standard, copies: [held, mint], othersOf: () => [usedFirst] }).replace, []);
    // A goal that agrees, or does not tell them apart, does not stand in the way.
    assert.equal(positionSuggestions({ standard, copies: [held, mint], othersOf: () => [standard] }).replace.length, 1);
    assert.equal(
      positionSuggestions({ standard, copies: [held, mint], othersOf: () => [{ preset: null, ladder: [] }] }).replace.length,
      1
    );
    // And one in which the new copy's condition is off the list cannot be compared: no proposal.
    const mhOnly: GoalStandard = { preset: { entries: [{ conditionId: "u", rank: 0 }], goodEnoughRank: null }, ladder: [] };
    assert.deepEqual(positionSuggestions({ standard, copies: [held, mint], othersOf: () => [mhOnly] }).replace, []);
  });

  it("keeps formats apart: a block replaces a block, never a single", () => {
    const single = copy("collection", { conditionId: "u" });
    const block = copy("collection", { conditionId: "mh", formatId: "block" });
    const mintBlock = copy("stock", { conditionId: "mnh", formatId: "block" });
    const mintPair = copy("stock", { conditionId: "mnh", formatId: "pair" });
    const result = positionSuggestions({ standard, copies: [single, block, mintBlock, mintPair] });
    assert.deepEqual(
      result.replace.map((r) => ids([r.newCopy, r.oldCopy])),
      [[mintBlock.itemId, block.itemId]]
    );
  });

  it("pairs copies of one stamp only, and ranks no copy with a candidate set", () => {
    const held = copy("collection", { conditionId: "u", stampId: "variant-x" });
    const otherVariant = copy("stock", { conditionId: "mnh", stampId: "variant-y" });
    assert.deepEqual(positionSuggestions({ standard, copies: [held, otherVariant] }).replace, []);
    const undecided = copy("stock", { conditionId: "mnh", stampId: "variant-x", candidateSet: true });
    assert.deepEqual(positionSuggestions({ standard, copies: [held, undecided] }).replace, []);
    assert.equal(positionSuggestions({ standard, copies: [undecided] }).toCollection, null);
  });

  it("with no condition preference suggests a swap only for the certificate", () => {
    const none: GoalStandard = { preset: null, ladder };
    const held = copy("collection", { conditionId: "u", value: 600 });
    const mint = copy("stock", { conditionId: "mnh", value: 600 });
    assert.deepEqual(positionSuggestions({ standard: none, copies: [held, mint] }).replace, []);
    const certified = copy("stock", { conditionId: "u", value: 600, certificateStatusId: "photo" });
    assert.equal(positionSuggestions({ standard: none, copies: [held, certified] }).replace.length, 1);
  });
});

describe("certifyReading — what goes on To certify", () => {
  const held = (over: Partial<PlacedCopy> = {}) => copy("collection", { conditionId: "mnh", ...over });

  it("lists a copy at or above a threshold without a certificate, and none below it", () => {
    assert.deepEqual(certifyReading(standard, held({ value: 499 })), { kind: "none" });
    assert.deepEqual(certifyReading(standard, held({ value: 500 })), {
      kind: "to_certify",
      step: { minValue: 500, certificateStatusIds: ["gw"] },
      acceptedStatusIds: ["gw", "photo"],
    });
    assert.deepEqual(certifyReading(standard, held({ value: 1500 })), {
      kind: "to_certify",
      step: { minValue: 1000, certificateStatusIds: ["photo"] },
      acceptedStatusIds: ["photo"],
    });
  });

  it("accepts a status from a higher step, and not one from a lower step or off the ladder", () => {
    assert.deepEqual(certifyReading(standard, held({ value: 600, certificateStatusId: "photo" })), { kind: "none" });
    assert.deepEqual(certifyReading(standard, held({ value: 600, certificateStatusId: "gw" })), { kind: "none" });
    assert.equal(certifyReading(standard, held({ value: 1500, certificateStatusId: "gw" })).kind, "to_certify");
    assert.equal(certifyReading(standard, held({ value: 600, certificateStatusId: "signed" })).kind, "to_certify");
  });

  it("reads a stamp with no price as not checked, apart from the list", () => {
    assert.deepEqual(certifyReading(standard, held({ value: null })), { kind: "not_checked" });
    // No ladder: nothing to check.
    assert.deepEqual(certifyReading({ preset, ladder: [] }, held({ value: null })), { kind: "none" });
  });

  it("never lists a copy marked keep this one", () => {
    assert.deepEqual(certifyReading(standard, held({ value: 1500, keepThisOne: true })), { kind: "none" });
    assert.deepEqual(certifyReading(standard, held({ value: null, keepThisOne: true })), { kind: "none" });
  });
});

describe("rankedBest — the hint on a stack of duplicates", () => {
  const held = (over: Partial<PlacedCopy> = {}) => copy("collection", over);

  it("names the copy the goal ranks above the others", () => {
    const used = held({ conditionId: "u" });
    const mint = held({ conditionId: "mnh" });
    const hinged = held({ conditionId: "mh" });
    assert.deepEqual(ids(rankedBest(standard, [used, mint, hinged])), [mint.itemId]);
  });

  it("names every copy tied at the top, and none when the goal tells no two apart", () => {
    const a = held({ conditionId: "mh" });
    const b = held({ conditionId: "mng" });
    const c = held({ conditionId: "u" });
    assert.deepEqual(ids(rankedBest(standard, [a, b, c])), [a.itemId, b.itemId]);
    assert.deepEqual(rankedBest(standard, [a, b]), []);
    assert.deepEqual(rankedBest({ preset: null, ladder: [] }, [a, c]), []);
    assert.deepEqual(rankedBest(standard, [a]), []);
  });

  it("puts the tier first, the certificate within a tier, and leaves out what the goal does not rank", () => {
    // A finer copy without its certificate ranks above a worse one with it (#3145).
    const bare = held({ conditionId: "mnh", value: 600 });
    const certifiedU = held({ conditionId: "u", value: 600, certificateStatusId: "gw" });
    assert.deepEqual(ids(rankedBest(standard, [bare, certifiedU])), [bare.itemId]);
    // In one tier the certified copy ranks above.
    const bareMh = held({ conditionId: "mh", value: 600 });
    const certified = held({ conditionId: "mng", value: 600, certificateStatusId: "gw" });
    assert.deepEqual(ids(rankedBest(standard, [bareMh, certified])), [certified.itemId]);
    const offList = held({ conditionId: "fdc" });
    const undecided = held({ conditionId: "mnh", candidateSet: true });
    const used = held({ conditionId: "u" });
    assert.deepEqual(rankedBest(standard, [offList, undecided, used]), []);
  });
});
