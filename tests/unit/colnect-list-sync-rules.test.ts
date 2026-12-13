import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  COLNECT_LIST_BUCKETS,
  COLNECT_LIST_SOURCES,
  COLNECT_LIST_SOURCES_OF_TRUTH,
  COLNECT_STANDARD_LISTS,
  COLNECT_WISH_LIST,
  colnectListBucketLabel,
  colnectListSourceFlag,
  colnectListSourceLabel,
  colnectLocalFixesFor,
  colnectStandardList,
  isColnectListBucket,
  isColnectListDifferenceKind,
  isColnectListSource,
  isColnectListSourceOfTruth,
} from "../../src/lib/colnect-list-sync-rules";

// The vocabulary Colnect list sync is configured in (#684). What is worth asserting here is not
// that the constants exist but that the *defaults* are the ones the design settled on — and that
// Colnect's Wish list, which mirrored the retired want list, is not among the lists synced (#3133).

describe("COLNECT_STANDARD_LISTS", () => {
  it("carries the three lists this app syncs, by Colnect's own ids and in its own order", () => {
    assert.deepEqual(
      COLNECT_STANDARD_LISTS.map((l) => [l.lt, l.label]),
      [
        [2, "Collection"],
        [3, "Swap"],
        [5, "Sell"],
      ]
    );
  });

  it("mirrors each list with the predicate it is about", () => {
    assert.deepEqual(
      COLNECT_STANDARD_LISTS.map((l) => [l.lt, l.defaultSource]),
      [
        [2, "items_in_collection"],
        [3, "items_for_trade"],
        [5, "items_for_sale"],
      ]
    );
  });

  it("trusts this collection for every one of them", () => {
    assert.deepEqual(
      COLNECT_STANDARD_LISTS.map((l) => [l.label, l.defaultSourceOfTruth]),
      [
        ["Collection", "local"],
        ["Swap", "local"],
        ["Sell", "local"],
      ]
    );
  });

  it("leaves Colnect's Wish list out: nothing here stands behind it any more (#3133)", () => {
    assert.equal(COLNECT_WISH_LIST, 4);
    assert.equal(COLNECT_STANDARD_LISTS.some((l) => l.lt === COLNECT_WISH_LIST), false);
    assert.equal(colnectStandardList(COLNECT_WISH_LIST), null);
  });

  it("proposes every default out of the vocabularies that can be stored", () => {
    for (const list of COLNECT_STANDARD_LISTS) {
      assert.ok(isColnectListSource(list.defaultSource));
      assert.ok(isColnectListSourceOfTruth(list.defaultSourceOfTruth));
    }
  });
});

describe("colnectStandardList", () => {
  it("finds a standard list by its Colnect id", () => {
    assert.equal(colnectStandardList(3)?.label, "Swap");
  });

  it("answers null for a custom list, which Settings does not offer", () => {
    assert.equal(colnectStandardList(16), null);
    assert.equal(colnectStandardList(0), null);
  });
});

describe("the write-side guards", () => {
  it("accept every offered value and nothing else", () => {
    for (const source of COLNECT_LIST_SOURCES) assert.ok(isColnectListSource(source.value));
    for (const side of COLNECT_LIST_SOURCES_OF_TRUTH) assert.ok(isColnectListSourceOfTruth(side.value));
    assert.equal(isColnectListSource("items"), false);
    assert.equal(isColnectListSource(""), false);
    // The predicate behind the Wish list went with the want list (#3133): a row still storing it
    // is one this build cannot evaluate.
    assert.equal(isColnectListSource("wants_open"), false);
    assert.equal(isColnectListSourceOfTruth("Colnect"), false);
  });

  it("know the difference kinds an acceptance can be filed against", () => {
    assert.ok(isColnectListDifferenceKind("only-colnect"));
    assert.ok(isColnectListDifferenceKind("only-local"));
    // Added by the report (#686) — a plain string in the database is what made that free.
    assert.ok(isColnectListDifferenceKind("quantity"));
    assert.ok(isColnectListDifferenceKind("grade"));
    // A bucket, but never a decision: it is keyed by a Colnect id these rows do not have.
    assert.equal(isColnectListDifferenceKind("not-comparable"), false);
    assert.equal(isColnectListDifferenceKind("in-sync"), false);
  });
});

describe("COLNECT_LIST_BUCKETS (#686)", () => {
  it("holds the report's five buckets, membership first", () => {
    assert.deepEqual(
      COLNECT_LIST_BUCKETS.map((b) => b.value),
      ["only-local", "only-colnect", "quantity", "grade", "not-comparable"]
    );
  });

  it("marks every bucket decidable except the one with no Colnect id to key by", () => {
    assert.deepEqual(
      COLNECT_LIST_BUCKETS.filter((b) => !b.decidable).map((b) => b.value),
      ["not-comparable"]
    );
  });

  it("recognises its own values and nothing else", () => {
    assert.ok(isColnectListBucket("not-comparable"));
    assert.equal(isColnectListBucket("in-sync"), false);
  });

  it("names a bucket the way the chip does, and prints an unknown one rather than a blank", () => {
    assert.equal(colnectListBucketLabel("only-local"), "Missing on Colnect");
    assert.equal(colnectListBucketLabel("only-there"), "only-there");
  });
});

describe("colnectListSourceFlag (#686)", () => {
  it("resolves each predicate to its own flag on a copy", () => {
    assert.equal(colnectListSourceFlag("items_in_collection"), "inCollection");
    assert.equal(colnectListSourceFlag("items_for_trade"), "forTrade");
    assert.equal(colnectListSourceFlag("items_for_sale"), "forSale");
  });

  it("covers every predicate the picker offers", () => {
    const flags = COLNECT_LIST_SOURCES.map((s) => colnectListSourceFlag(s.value));
    assert.equal(new Set(flags).size, COLNECT_LIST_SOURCES.length, "one flag per predicate");
  });
});

describe("colnectListSourceLabel", () => {
  it("names a predicate the way the picker does", () => {
    assert.equal(colnectListSourceLabel("items_for_trade"), "Copies for trade");
  });

  it("prints a value it no longer offers rather than a blank", () => {
    assert.equal(colnectListSourceLabel("items_on_loan"), "items_on_loan");
    assert.equal(colnectListSourceLabel("wants_open"), "wants_open");
  });
});

describe("colnectLocalFixesFor (#687)", () => {
  const swap = { sourceOfTruth: "local" } as const;
  const sell = { sourceOfTruth: "colnect" } as const;

  it("always offers clearing a Missing-on-Colnect row, whichever side wins", () => {
    assert.deepEqual(
      colnectLocalFixesFor({ ...swap, bucket: "only-local", candidateCopies: null }),
      ["clear"],
      "saying our own flag is out of date needs nobody's permission"
    );
    assert.deepEqual(colnectLocalFixesFor({ ...sell, bucket: "only-local", candidateCopies: null }), [
      "clear",
    ]);
  });

  it("offers setting the flag only where Colnect wins and a copy exists to set it on", () => {
    assert.deepEqual(colnectLocalFixesFor({ ...sell, bucket: "only-colnect", candidateCopies: 2 }), [
      "set",
    ]);
    assert.deepEqual(
      colnectLocalFixesFor({ ...sell, bucket: "only-colnect", candidateCopies: 0 }),
      [],
      "nothing to flag — and a fix never conjures a copy out of a list entry"
    );
    assert.deepEqual(
      colnectLocalFixesFor({ ...sell, bucket: "only-colnect", candidateCopies: null }),
      [],
      "no count is no copy"
    );
    assert.deepEqual(
      colnectLocalFixesFor({ ...swap, bucket: "only-colnect", candidateCopies: 3 }),
      [],
      "this side wins, so the correction belongs on Colnect"
    );
  });

  it("never admits a grade fix: a copy's condition is not corrected from a list", () => {
    for (const side of [swap, sell]) {
      assert.deepEqual(
        colnectLocalFixesFor({ ...side, bucket: "grade", candidateCopies: null }),
        [],
        "a copy's condition is a judgement about the piece, not about a list entry"
      );
    }
  });

  it("offers nothing for a quantity or an unlinked row", () => {
    assert.deepEqual(colnectLocalFixesFor({ ...swap, bucket: "quantity", candidateCopies: 4 }), []);
    assert.deepEqual(colnectLocalFixesFor({ ...sell, bucket: "quantity", candidateCopies: null }), []);
    assert.deepEqual(
      colnectLocalFixesFor({ ...swap, bucket: "not-comparable", candidateCopies: null }),
      [],
      "nothing was checked, so there is nothing to correct"
    );
  });
});
