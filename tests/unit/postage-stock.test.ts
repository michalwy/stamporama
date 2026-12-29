import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  costOfOldest,
  describeUnratedStamps,
  lowerStock,
  postageStock,
  stampsCost,
  stampsCostBase,
  takeOldest,
  withoutPurchase,
  type PostageBatch,
} from "../../src/lib/postage-stock";

// Which postage stamps leave first and what they cost (#3753, ADR-0105).

const batch = (id: string, boughtOn: string, quantity: number, more: Partial<PostageBatch> = {}): PostageBatch => ({
  id,
  bought: true,
  boughtOn,
  createdAt: `${boughtOn}T10:00:00.000Z`,
  quantity,
  used: 0,
  ...more,
});
const quantities = (stock: { batches: PostageBatch[] }) => Object.fromEntries(stock.batches.map((b) => [b.id, b.quantity]));

describe("the stock of a kind", () => {
  it("is what the count says: what no batch accounts for is without a purchase", () => {
    const stock = postageStock(30, [batch("b", "2026-03-01", 20)]);
    assert.equal(stock.loose, 10);
    assert.equal(withoutPurchase(stock), 10);
  });

  it("puts the oldest first, by day, then by the order of entry", () => {
    const stock = postageStock(6, [
      batch("late", "2026-03-02", 1),
      batch("second", "2026-03-01", 1, { createdAt: "2026-03-05T12:00:00.000Z" }),
      batch("first", "2026-03-01", 1, { createdAt: "2026-03-05T11:00:00.000Z" }),
    ]);
    assert.deepEqual(stock.batches.map((b) => b.id), ["first", "second", "late"]);
  });

  it("settles a count lowered below its batches: without a purchase first, then the oldest bought", () => {
    const stock = postageStock(4, [
      batch("old", "2026-01-01", 5, { used: 2 }),
      batch("added", "2026-02-01", 2, { bought: false }),
      batch("new", "2026-03-01", 3),
    ]);
    assert.equal(stock.loose, 0);
    assert.deepEqual(quantities(stock), { old: 3, added: 0, new: 3 });
  });
});

describe("lowering a count", () => {
  const stock = postageStock(12, [
    batch("old", "2026-01-01", 4),
    batch("added", "2026-02-01", 3, { bought: false }),
    batch("new", "2026-03-01", 3),
  ]);

  it("takes those without a purchase first", () => {
    const after = lowerStock(stock, 4);
    assert.equal(after.loose, 0);
    assert.deepEqual(quantities(after), { old: 4, added: 1, new: 3 });
  });

  it("then the oldest bought, and never those on letters", () => {
    assert.deepEqual(quantities(lowerStock(stock, 7)), { old: 2, added: 0, new: 3 });
    assert.deepEqual(quantities(lowerStock(stock, 11)), { old: 0, added: 0, new: 1 });
  });

  it("takes only those without a purchase for a line that takes them over", () => {
    assert.deepEqual(quantities(lowerStock(stock, 5, { boughtToo: false })), { old: 4, added: 0, new: 3 });
  });
});

describe("the stamps of a letter", () => {
  it("are the oldest, from two batches where one is not enough", () => {
    const stock = postageStock(6, [batch("new", "2026-03-01", 3), batch("old", "2026-01-01", 5, { used: 3 })]);
    assert.deepEqual(takeOldest(stock, 4), [
      { batchId: null, quantity: 1 },
      { batchId: "old", quantity: 2 },
      { batchId: "new", quantity: 1 },
    ]);
  });
});

describe("what stamps cost", () => {
  it("is what was paid for those bought, and face value for the others", () => {
    const cost = stampsCost([
      { quantity: 3, value: "5.00", bought: [{ quantity: 2, unitCostBase: 4 }] },
      { quantity: 1, value: "1.50", bought: [] },
    ]);
    assert.deepEqual(cost, { faceCents: 650, boughtBaseCents: 800, boughtStamps: 2, unratedStamps: 0 });
    assert.equal(stampsCostBase(cost, 1), "14.50");
  });

  it("rounds once for the letter", () => {
    const cost = stampsCost([{ quantity: 3, value: "1.00", bought: [{ quantity: 3, unitCostBase: 1 / 3 }] }]);
    assert.equal(cost.boughtBaseCents, 100);
  });

  it("leaves out those with no rate, and says how many, never zero", () => {
    const cost = stampsCost([
      { quantity: 3, value: "5.00", bought: [{ quantity: 2, unitCostBase: null }, { quantity: 1, unitCostBase: 4 }] },
    ]);
    assert.equal(cost.boughtBaseCents, 400);
    assert.equal(cost.unratedStamps, 2);
    assert.equal(stampsCostBase(cost, 1), null);
    assert.equal(describeUnratedStamps(2), "2 stamps bought without a rate into the base currency");
    assert.equal(describeUnratedStamps(0), null);
  });

  it("needs a rate only for those that cost face value", () => {
    assert.equal(stampsCostBase(stampsCost([{ quantity: 1, value: "2.00", bought: [] }]), null), null);
    assert.equal(stampsCostBase(stampsCost([{ quantity: 1, value: "2.00", bought: [] }]), 4), "8.00");
    assert.equal(
      stampsCostBase(stampsCost([{ quantity: 1, value: "2.00", bought: [{ quantity: 1, unitCostBase: 7 }] }]), null),
      "7.00"
    );
  });

  it("is that of the oldest for a number of those on hand", () => {
    const onHand = {
      value: "5.00",
      loose: 1,
      batches: [
        { purchase: {}, left: 2, unitCostBase: 4 },
        { purchase: null, left: 1, unitCostBase: null },
        { purchase: {}, left: 5, unitCostBase: 3 },
      ],
    };
    // One loose and one added at 5.00, two at 4.00, one at 3.00.
    assert.equal(stampsCostBase(stampsCost([costOfOldest(onHand, 5)]), 1), "21.00");
    assert.equal(stampsCostBase(stampsCost([costOfOldest(onHand, 2)]), 1), "9.00");
  });
});
