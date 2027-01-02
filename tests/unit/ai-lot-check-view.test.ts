import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { LotCheckStampView, LotCheckView } from "@/lib/ai-suggestions/lot-check";
import type { LotGroup } from "@/lib/ai-suggestions/lot-check-verdict";
import { lotCheckProgress } from "@/lib/ai-suggestions/lot-check-rules";
import {
  boughtLot,
  checkedLotLines,
  lotCheckLine,
  lotRangeText,
  lotRows,
  lotStampTitle,
  notNeededFolds,
  priceSaid,
} from "@/lib/ai-suggestions/lot-check-view";

// What the screens of "Worth buying?" show of a lot (#3816; ADR-0089 §18).

const label = (stampId: string, more: Partial<NonNullable<LotCheckStampView["stamp"]>> = {}) => ({
  stampId,
  stampNo: 1,
  numbers: [`Mi ${stampId}`],
  value: "5 Pf",
  name: "Coat of arms",
  issue: "Small arms",
  year: 1921,
  colnectId: null,
  colnectSearch: null,
  ...more,
});

function entry(id: string, checkPhotoId: string, position: number, group: LotGroup, more: Partial<LotCheckStampView> = {}): LotCheckStampView {
  return {
    id,
    checkPhotoId,
    position,
    group,
    reason: null,
    reasonText: null,
    goal: null,
    conditions: [],
    conditionIds: [],
    value: null,
    sameAs: null,
    place: { x: 0, y: 0, width: 0.1, height: 0.1 },
    seen: "Danzig 5 Pf",
    postmark: "none",
    stamp: label(id),
    candidates: [],
    named: [],
    chosenByHand: false,
    countedApart: false,
    leftOut: false,
    ...more,
  };
}

const photo = (id: string, position: number) => ({ id, position, photoId: `file-${id}`, width: 900, height: 700, status: "done" as const, message: null });

function lot(stamps: LotCheckStampView[], more: Partial<LotCheckView> = {}): LotCheckView {
  return {
    id: "lot",
    createdAt: "2027-01-02T10:00:00.000Z",
    conditionId: null,
    purchaseId: null,
    reading: false,
    photos: [photo("p1", 1), photo("p2", 4)],
    stamps,
    counts: { wanted: 2, better: 1, check: 1, no: 4 },
    price: {
      currency: "PLN",
      asked: 120,
      needed: { low: 60, high: 95 },
      whole: { low: 140, high: 210 },
      walkAway: { low: 180, high: 270 },
      toCheck: null,
      withoutValue: 0,
      verdict: "with_rest",
      atBest: false,
      text: null,
    },
    ...more,
  };
}

describe("the stamps of a lot in their order", () => {
  const view = lot([
    entry("d", "p2", 1, "wanted"),
    entry("a", "p1", 1, "no"),
    entry("b", "p1", 2, "wanted"),
    entry("c", "p2", 2, "wanted", { sameAs: "b" }),
    entry("e", "p2", 3, "check", { leftOut: true }),
  ]);
  const { groups, leftOut, numberOf } = lotRows(view);

  it("are numbered on from photo to photo, so that no number is there twice", () => {
    assert.deepEqual(Object.fromEntries(numberOf), { a: 1, b: 2, d: 3, c: 4, e: 5 });
  });
  it("stand in their groups, one seen again on the row that counts", () => {
    assert.deepEqual(groups.wanted.map((r) => [r.entry.id, r.number, r.photo]), [["b", 2, 1], ["d", 3, 2]]);
    assert.deepEqual(groups.wanted[0].again, [{ entryId: "c", number: 4, photo: 2 }]);
    assert.deepEqual(groups.check, []);
    assert.deepEqual(leftOut.map((r) => r.entry.id), ["e"]);
  });
});

it("folds what is not needed by why, the largest first", () => {
  const goal = (verdict: string) => ({ goalId: "g", name: "Danzig", verdict, mark: "", text: "" }) as LotCheckStampView["goal"];
  const { groups } = lotRows(
    lot([
      entry("a", "p1", 1, "no", { reason: { kind: "second_copy", of: "b" } }),
      entry("b", "p1", 2, "no", { goal: goal("collected") }),
      entry("c", "p1", 3, "no", { goal: goal("collected") }),
      entry("d", "p1", 4, "no", { stamp: null, reason: { kind: "not_collected" } }),
      entry("e", "p1", 5, "no"),
      entry("f", "p1", 6, "no", { goal: goal("not_compared") }),
    ])
  );
  assert.deepEqual(
    notNeededFolds(groups.no).map((f) => [f.label, f.rows.map((r) => r.entry.id).join("")]),
    [
      ["You already have it", "bc"],
      ["A second copy in this lot", "a"],
      ["Not an area you have", "d"],
      ["None of your goals asks for it", "e"],
      ["Your goal does not compare it", "f"],
    ]
  );
});

it("names a stamp by its value and name, and one not found by what was read", () => {
  assert.equal(lotStampTitle(entry("a", "p1", 1, "no")), "5 Pf · Coat of arms");
  assert.equal(lotStampTitle(entry("a", "p1", 1, "no", { stamp: label("a", { name: null, value: null }) })), "Small arms");
  assert.equal(lotStampTitle(entry("a", "p1", 1, "no", { stamp: null })), "Danzig 5 Pf");
  assert.equal(lotStampTitle(entry("a", "p1", 1, "no", { stamp: null, seen: "" })), "A stamp that could not be read");
});

it("writes an estimate no more exactly than it is", () => {
  assert.equal(lotRangeText({ low: 60.4, high: 95.2 }, "PLN"), "60 to 95 PLN");
  assert.equal(lotRangeText({ low: 2, high: 2 }, "EUR"), "2 EUR");
  assert.equal(lotRangeText({ low: 1.5, high: 20.3 }, "EUR"), "1.50 to 20 EUR");
});

describe("what the price typed comes to", () => {
  const said = (asked: number | null, more: Partial<LotCheckView> = {}) => priceSaid(asked, lot([], more));
  it("is nothing without a price", () => assert.equal(said(null), null));
  it("follows the price, and says what it rests on", () => {
    assert.deepEqual([said(50)?.verdict, said(50)?.detail], ["collection", "3 stamps you need cover it; the rest comes on top."]);
    assert.deepEqual([said(120)?.verdict, said(120)?.detail], ["with_rest", "Too dear for the 3 stamps you need, fair for all 8."]);
    assert.equal(said(230)?.verdict, "stretch");
    assert.equal(said(500)?.verdict, "too_dear");
  });
  it("does not call for the rest where nothing is needed for sure", () => {
    const nothing = (check: number) => said(120, { counts: { wanted: 0, better: 0, check, no: 0 } })?.detail;
    assert.equal(nothing(1), "It is not needed for sure, and worth the price.");
    assert.equal(nothing(4), "Nothing in it is needed for sure; all 4 together are worth it.");
  });
});

it("opens the purchase with what is needed first, each stamp once", () => {
  const view = lot([
    entry("a", "p1", 1, "no"),
    entry("b", "p1", 2, "check"),
    entry("c", "p1", 3, "wanted"),
    entry("d", "p1", 4, "no", { stamp: label("c") }),
    entry("e", "p1", 5, "no", { stamp: null }),
    entry("f", "p2", 1, "better", { leftOut: true }),
  ]);
  const bought = boughtLot(view, 2);
  assert.deepEqual(bought.stamps.map((s) => s.stampId), ["c", "b"]);
  assert.deepEqual(bought.stamps[0], { stampId: "c", title: "5 Pf · Coat of arms", numbers: "Mi c · 1921" });
  assert.equal(bought.more, 1);
  assert.deepEqual([bought.amount, bought.currency, bought.photoIds], ["120.00", "PLN", ["file-p1", "file-p2"]]);
  assert.equal(boughtLot({ ...view, price: { ...view.price, asked: null } }, 9).amount, "");
});

it("makes an auction lot's lines of it, a stamp twice in one condition counted on one", () => {
  const view = lot([
    entry("a", "p1", 1, "no", { conditionIds: ["u"] }),
    entry("b", "p1", 2, "wanted", { conditionIds: ["mnh", "mh"] }),
    entry("c", "p1", 3, "no", { stamp: label("b"), conditionIds: ["mnh", "mh"] }),
    entry("d", "p1", 4, "no", { stamp: label("b"), conditionIds: ["u"] }),
    entry("e", "p2", 1, "wanted", { stamp: label("b"), conditionIds: ["mnh", "mh"], sameAs: "b" }),
    entry("f", "p2", 2, "check", { stamp: null }),
    entry("g", "p2", 3, "wanted", { leftOut: true }),
  ]);
  const { lines, unknown } = checkedLotLines(view);
  assert.deepEqual(lines.map((l) => [l.stampId, l.conditionIds.join("/"), l.quantity]), [["b", "mnh/mh", 2], ["a", "u", 1], ["b", "u", 1]]);
  assert.equal(unknown, 1);
});

it("lists an earlier check in one line", () => {
  const check = { stamps: 22, photos: 2, reading: false, asked: "120.00", currency: "PLN", purchaseId: null, createdAt: "2027-01-02T10:00:00.000Z" };
  assert.equal(lotCheckLine(check), "22 stamps on 2 photos · 120.00 PLN · 2027-01-02");
  assert.equal(lotCheckLine({ ...check, stamps: 1, photos: 1, asked: null, purchaseId: "p" }), "1 stamp on one photo · bought · 2027-01-02");
  assert.equal(lotCheckLine({ ...check, reading: true }), "Reading 2 photos · 120.00 PLN · 2027-01-02");
});

it("tells by one word whether a photo has moved on", () => {
  const before = lotCheckProgress([{ id: "a", status: "done" }, { id: "b", status: "reading" }]);
  assert.notEqual(before, lotCheckProgress([{ id: "a", status: "done" }, { id: "b", status: "done" }]));
  assert.notEqual(before, lotCheckProgress([{ id: "a", status: "done" }]));
});
