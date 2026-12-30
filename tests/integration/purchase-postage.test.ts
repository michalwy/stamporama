import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import { getPurchaseDetail } from "../../src/lib/lots";
import {
  addPostageStamps,
  deletePostageStamp,
  listPostagePurchases,
  listPostageStamps,
  PostageStampError,
  setPostageStampCount,
} from "../../src/lib/postage-stamps";
import {
  addPurchasePostageLines,
  deletePurchasePostageLine,
  updatePurchasePostageLine,
  type PurchasePostageLineInput,
} from "../../src/lib/purchase-postage";
import { ApiError } from "../../src/lib/agent-api/errors";
import { listStamps, stickStampsOn, suggestStamps } from "../../src/lib/agent-api/operations/franking";
import { addPostageLine, editPostageLine, readPurchase, removePostageLine } from "../../src/lib/agent-api/operations/purchases";
import { readSaleById } from "../../src/lib/agent-api/operations/sales";
import { createPurchase, deletePurchase, listPurchasesPaginated, updatePurchase } from "../../src/lib/purchases";
import { recordFranking, undoFranking } from "../../src/lib/sales/franking";
import { cancelSale, createSale, deleteSale, getSaleDetail, mergeSales, updateSaleShipping } from "../../src/lib/sales/sale-core";
import { listSalesPaginated } from "../../src/lib/sales/sale-list";
import { listSaleProfitRows } from "../../src/lib/sales/sale-profit";

// Postage stamps bought on a purchase, and what they cost the sale they are stuck on (#3753, ADR-0105).
// The order and the money are unit-tested in `postage-stock.test.ts`.

const TS = Date.now();

describe("postage stamps bought on a purchase (#3753)", () => {
  let userId: string;
  let collectionId: string;
  let platformId: string;

  before(async () => {
    userId = `test-user-purchase-postage-${TS}`;
    await prisma.user.create({
      data: { id: userId, name: userId, email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-purchase-postage-${TS}`, name: "Main", baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    platformId = (await prisma.platform.create({ data: { collectionId, name: "Post", platformCurrency: "PLN" } })).id;
  });

  beforeEach(async () => {
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.purchase.deleteMany({ where: { collectionId } });
    await prisma.postageStamp.deleteMany({ where: { collectionId } });
  });

  after(async () => {
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.purchase.deleteMany({ where: { collectionId } });
    await prisma.collection.delete({ where: { id: collectionId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  const printed = (value: string) => ({ mark: null, value, currency: "PLN" }) as const;
  const line = (value: string, quantity: number, price: number, more: object = {}): PurchasePostageLineInput => ({
    ...printed(value),
    quantity,
    price,
    ...more,
  });

  const purchase = async (purchasedAt = "2026-01-10", more: object = {}) =>
    (await createPurchase(userId, collectionId, { currency: "PLN", purchasedAt, ...more })).id;
  /** A purchase with these lines: the lines' ids. */
  async function bought(lines: PurchasePostageLineInput[], purchasedAt?: string, more?: object) {
    const id = await purchase(purchasedAt, more);
    return { id, lines: await addPurchasePostageLines(userId, collectionId, id, lines) };
  }

  const stampOf = async (value = "5.00") =>
    (await listPostageStamps(userId, collectionId)).find((s) => s.value === value)!;
  /** What every write has to leave true: the count is its batches and what is in none. */
  async function counts(value = "5.00") {
    const stamp = await stampOf(value);
    assert.equal(stamp.onHand, stamp.loose + stamp.batches.reduce((sum, b) => sum + b.left, 0));
    return { onHand: stamp.onHand, loose: stamp.loose, left: stamp.batches.map((b) => b.left) };
  }

  const sale = () =>
    createSale(userId, collectionId, {
      platformId,
      buyerId: null,
      soldAt: new Date("2026-02-01"),
      currency: "PLN",
      buyerHandling: "20.00",
      buyerPaidTotal: null,
      commission: null,
      externalRef: null,
      transactionUrl: null,
      shipping: { optionId: null, optionName: "Letter", cost: "10.00", currency: "PLN", sentAsServiceId: null },
    });
  const detail = async (id: string) => (await getSaleDetail(userId, collectionId, id))!;
  const frank = async (id: string, quantity: number, value = "5.00", due: string | null = null) =>
    recordFranking(userId, collectionId, id, { lines: [{ stampId: (await stampOf(value)).id, quantity }], due });
  async function letter(quantity: number) {
    const id = await sale();
    await frank(id, quantity);
    return id;
  }
  const refused = (words: RegExp) => (e: unknown) => e instanceof PostageStampError && words.test(e.message);

  it("raises the stock, and each batch costs its share of the shipping", async () => {
    const { id } = await bought([line("5.00", 20, 80), line("1.00", 10, 20)], "2026-01-10", { shippingCost: 10 });
    const order = (await getPurchaseDetail(userId, collectionId, id))!;
    assert.deepEqual(
      order.postageLines.map((l) => [l.stamp?.value, l.quantity, l.price, l.shippingShare, l.unitCost, l.left]),
      [
        ["5.00", 20, "80.00", "8.00", "4.4000", 20],
        ["1.00", 10, "20.00", "2.00", "2.2000", 10],
      ]
    );
    assert.equal(order.total, "110.00");
    assert.equal(order.spend.tx.price, "100.00");
    assert.equal(order.spend.lines?.postage, 2);
    const listed = (await listPurchasesPaginated(userId, collectionId)).items.find((p) => p.id === id)!;
    assert.equal(listed.total, order.total);
    assert.equal((await stampOf()).costOnHand, "88.00");
    assert.deepEqual(await counts(), { onHand: 20, loose: 0, left: [20] });
  });

  it("charges the sale what was paid, wherever its net is stated", async () => {
    await bought([line("5.00", 20, 80)]);
    const id = await sale();
    const before = await detail(id);
    const answer = await frank(id, 2, "5.00", "10.00");
    assert.deepEqual([answer.total, answer.over, answer.cost], ["10.00", "0.00", { base: "8.00", unratedStamps: 0, differs: true }]);
    const after = await detail(id);
    assert.equal(after.shippingCost, "10.00");
    assert.equal(after.shippingBase, "8.00");
    assert.equal(after.myShippingBase, "8.00");
    assert.equal(Number(after.netProceeds) - Number(before.netProceeds), 2);
    const row = (await listSalesPaginated(userId, collectionId)).items.find((s) => s.id === id)!;
    assert.equal(row.netProceeds, after.netProceeds);
    await undoFranking(userId, collectionId, id);
    assert.equal((await detail(id)).netProceeds, before.netProceeds);
    assert.deepEqual(await counts(), { onHand: 20, loose: 0, left: [20] });
  });

  it("states the same profit on the sale and in profit and loss", async () => {
    await bought([line("5.00", 20, 80)]);
    const id = await sale();
    const stamp = await prisma.stamp.create({ data: { collectionId, name: "Sold" } });
    const condition = await prisma.stampCondition.create({ data: { collectionId, name: "Mint", abbreviation: "M", sortOrder: 0 } });
    const copy = await prisma.item.create({
      data: { collectionId, stampId: stamp.id, conditionId: condition.id, itemNo: 1, costBasis: "1.00" },
    });
    await prisma.saleLine.create({ data: { saleId: id, price: "50.00", items: { create: [{ itemId: copy.id }] } } });
    const before = (await detail(id)).profit.profit;
    await frank(id, 2);
    const after = (await detail(id)).profit.profit;
    assert.equal(Number(after) - Number(before), 2);
    const [row] = await listSaleProfitRows(collectionId, "PLN");
    assert.equal(row.profit.profit, after);
    await prisma.sale.delete({ where: { id } });
    await prisma.item.delete({ where: { id: copy.id } });
  });

  it("takes the oldest first, and one letter from two batches", async () => {
    await bought([line("5.00", 3, 9)], "2026-01-20");
    await bought([line("5.00", 1, 4)], "2026-01-10");
    // On hand before the batches: what the release before them counted.
    await prisma.postageStamp.updateMany({ where: { collectionId }, data: { onHand: { increment: 1 } } });
    const id = await sale();
    // One without a purchase at 5.00, one at 4.00, one at 3.00.
    assert.equal((await frank(id, 3)).cost?.base, "12.00");
    assert.deepEqual(await counts(), { onHand: 2, loose: 0, left: [0, 2] });
    await undoFranking(userId, collectionId, id);
    assert.deepEqual(await counts(), { onHand: 5, loose: 1, left: [1, 3] });
  });

  it("counts stamps added without a purchase at face value, from the day they were added", async () => {
    await addPostageStamps(userId, collectionId, [{ ...printed("5.00"), count: 4 }]);
    await bought([line("5.00", 2, 6)], "2026-01-10");
    // Bought earlier than today, so those go first.
    const id = await letter(3);
    assert.equal((await detail(id)).franking?.cost?.base, "11.00");
    assert.deepEqual((await stampOf()).batches.map((b) => [b.purchase !== null, b.onLetters, b.left]), [
      [true, 2, 0],
      [false, 1, 3],
    ]);
  });

  it("follows a correction of the purchase", async () => {
    const { id: purchaseId, lines } = await bought([line("5.00", 20, 80)]);
    const id = await letter(2);
    await updatePurchasePostageLine(userId, collectionId, lines[0], { ...printed("5.00"), quantity: 20, price: 60 });
    assert.equal((await detail(id)).shippingBase, "6.00");
    await updatePurchase(userId, collectionId, purchaseId, { currency: "PLN", purchasedAt: "2026-01-10", shippingCost: 20 });
    assert.equal((await detail(id)).shippingBase, "8.00");
  });

  it("keeps a postage typed afterwards, which is then the cost", async () => {
    await bought([line("5.00", 20, 80)]);
    const id = await letter(2);
    await updateSaleShipping(userId, collectionId, id, { optionId: null, optionName: "Letter", cost: "11.00", currency: "PLN", sentAsServiceId: null });
    const now = await detail(id);
    assert.deepEqual([now.shippingBase, now.franking?.cost], ["11.00", null]);
  });

  it("leaves out the cost of stamps with no rate, and says so", async () => {
    const { id: purchaseId } = await bought([line("5.00", 10, 10)]);
    await prisma.purchase.update({ where: { id: purchaseId }, data: { currency: "XTS", fxRateToBase: null } });
    const id = await letter(2);
    const now = await detail(id);
    assert.deepEqual(now.franking?.cost, { base: "0.00", unratedStamps: 2, differs: true });
    assert.equal((await stampOf()).costOnHand, null);
    await prisma.purchase.update({ where: { id: purchaseId }, data: { fxRateToBase: "4" } });
    assert.equal((await detail(id)).shippingBase, "8.00");
  });

  it("puts each stamp back in its batch when the sale is cancelled or deleted, and keeps the record when not", async () => {
    await bought([line("5.00", 3, 9)], "2026-01-10");
    await bought([line("5.00", 9, 36)], "2026-01-20");
    const cancel = (id: string, returnStamps: boolean) =>
      cancelSale(userId, collectionId, id, { reason: null, offerOutcomes: {}, returnStamps });
    await cancel(await letter(4), true);
    await deleteSale(userId, collectionId, await letter(4));
    assert.deepEqual(await counts(), { onHand: 12, loose: 0, left: [3, 9] });
    const kept = await letter(4);
    await cancel(kept, false);
    assert.equal((await detail(kept)).franking?.stamps, 4);
    assert.deepEqual(await counts(), { onHand: 8, loose: 0, left: [0, 8] });
    // Used up and gone with the sale: the batches must not get them back.
    await deleteSale(userId, collectionId, await letter(2), { returnStamps: false });
    assert.deepEqual(await counts(), { onHand: 6, loose: 0, left: [0, 6] });
  });

  it("keeps which purchase each came from when two sales are merged", async () => {
    await bought([line("5.00", 3, 9)], "2026-01-10");
    await bought([line("5.00", 9, 36)], "2026-01-20");
    const [a, b] = [await letter(2), await letter(2)];
    await mergeSales(userId, collectionId, {
      remainingSaleId: a,
      otherSaleId: b,
      choices: { buyer: "remaining", commission: "remaining", postage: "sum" },
    });
    const merged = await detail(a);
    assert.deepEqual([merged.shippingCost, merged.shippingBase], ["20.00", "13.00"]);
    await undoFranking(userId, collectionId, a);
    assert.deepEqual(await counts(), { onHand: 12, loose: 0, left: [3, 9] });
  });

  it("takes over stamps already counted, or adds to them", async () => {
    await addPostageStamps(userId, collectionId, [{ ...printed("5.00"), count: 12 }]);
    await bought([line("5.00", 10, 30, { alreadyCounted: true })]);
    assert.equal((await counts()).onHand, 12);
    assert.equal((await stampOf()).withoutPurchase, 2);
    assert.equal((await stampOf()).costOnHand, "40.00");
    // Only two are left without a purchase, so eight are new.
    await bought([line("5.00", 10, 30, { alreadyCounted: true })]);
    assert.equal((await counts()).onHand, 20);
    await bought([line("5.00", 5, 15)]);
    assert.equal((await counts()).onHand, 25);
  });

  it("corrects a count: without a purchase first, then the oldest bought", async () => {
    await bought([line("5.00", 3, 9)], "2026-01-10");
    await bought([line("5.00", 4, 16)], "2026-01-20");
    await addPostageStamps(userId, collectionId, [{ ...printed("5.00"), count: 2 }]);
    const { id: stampId } = await stampOf();
    await setPostageStampCount(userId, collectionId, stampId, 6);
    assert.deepEqual(await counts(), { onHand: 6, loose: 0, left: [2, 4, 0] });
    await setPostageStampCount(userId, collectionId, stampId, 8);
    const now = await stampOf();
    assert.deepEqual([now.onHand, now.withoutPurchase], [8, 2]);
    // The lost ones raise nobody's cost: one stamp still costs what it was bought for.
    assert.equal(now.batches[0].unitCostBase, 3);
  });

  it("changes the stock with the line, and refuses to go below what letters used", async () => {
    const { id: purchaseId, lines } = await bought([line("5.00", 10, 40)]);
    const update = (quantity: number, value = "5.00") =>
      updatePurchasePostageLine(userId, collectionId, lines[0], { ...printed(value), quantity, price: 40 });
    await update(12);
    assert.equal((await counts()).onHand, 12);
    await setPostageStampCount(userId, collectionId, (await stampOf()).id, 10);
    // The two found missing are the two the line had too many of.
    await update(10);
    assert.equal((await counts()).onHand, 10);
    await update(10, "1.00");
    assert.deepEqual([(await counts()).onHand, (await counts("1.00")).onHand], [0, 10]);
    await update(10);
    const id = await letter(3);
    await assert.rejects(update(2), refused(/used 3 stamps/));
    await assert.rejects(update(10, "1.00"), refused(/used 3 stamps/));
    await assert.rejects(deletePurchasePostageLine(userId, collectionId, lines[0]), refused(/used 3 stamps/));
    const { saleNo } = await detail(id);
    await assert.rejects(deletePurchase(userId, collectionId, purchaseId), refused(new RegExp(`letter of sale #${saleNo},`)));
    await update(3);
    assert.equal((await counts()).onHand, 0);
    await undoFranking(userId, collectionId, id);
    await assert.rejects(deletePostageStamp(userId, collectionId, (await stampOf()).id), refused(/bought on: Order #/));
    await deletePurchase(userId, collectionId, purchaseId);
    assert.deepEqual(await counts(), { onHand: 0, loose: 0, left: [] });
  });

  it("takes a deleted line's stamps out of stock", async () => {
    await addPostageStamps(userId, collectionId, [{ ...printed("5.00"), count: 4 }]);
    const { lines } = await bought([line("5.00", 10, 40)]);
    await deletePurchasePostageLine(userId, collectionId, lines[0]);
    assert.equal((await counts()).onHand, 4);
  });

  it("is listed for the register as it was bought, whatever is left (#3756)", async () => {
    const order = await bought([line("5.00", 20, 80), line("1.00", 10, 20)], "2026-01-10", { shippingCost: 10 });
    const foreign = await bought([line("2.00", 5, 3)], "2026-01-20");
    await prisma.purchase.update({ where: { id: foreign.id }, data: { currency: "XTS", fxRateToBase: null } });
    await letter(2);
    await setPostageStampCount(userId, collectionId, (await stampOf()).id, 3);
    // As the release before the batches could leave it: a line whose kind is gone.
    await prisma.purchasePostageLine.update({ where: { id: order.lines[1] }, data: { stampId: null } });

    const listed = await listPostagePurchases(userId, collectionId);
    const of = (id: string) => listed.find((l) => l.id === id)!;
    assert.equal(listed.length, 3);
    const { recordedAt, purchase: from, ...first } = of(order.lines[0]);
    assert.ok(recordedAt);
    assert.deepEqual(first, {
      id: order.lines[0],
      stamp: { id: (await stampOf()).id, label: "5.00 PLN" },
      quantity: 20,
      unitCostBase: "4.4000",
      costBase: "88.00",
    });
    assert.deepEqual([from.id, from.kind, from.purchasedAt], [order.id, "purchase", "2026-01-10"]);
    assert.deepEqual([of(order.lines[1]).stamp, of(order.lines[1]).costBase], [null, "22.00"]);
    assert.deepEqual([of(foreign.lines[0]).unitCostBase, of(foreign.lines[0]).costBase], [null, null]);
    await assert.rejects(() => listPostagePurchases("somebody-else", collectionId));
  });

  it("is part of an opening balance, with a value", async () => {
    const { id } = await bought([line("5.00", 10, 40)], "2026-01-10", { kind: "opening_balance", title: "Start" });
    const order = (await getPurchaseDetail(userId, collectionId, id))!;
    assert.equal(order.postageLines[0].unitCost, "4.0000");
    assert.equal((await stampOf()).batches[0].purchase?.name, "Start");
  });

  it("refuses what is no line", async () => {
    const id = await purchase();
    const add = (...lines: PurchasePostageLineInput[]) => addPurchasePostageLines(userId, collectionId, id, lines);
    await assert.rejects(add(), refused(/at least one/));
    await assert.rejects(add(line("5.00", 0, 1)), refused(/How many/));
    await assert.rejects(add(line("5.00", 1, -1)), refused(/paid/));
    await assert.rejects(add({ mark: "A", quantity: 1, price: 1 }), refused(/worth/));
    await assert.rejects(add({ stampId: "nope", quantity: 1, price: 1 }), /not found/);
    // All or none: the first one was fine.
    await assert.rejects(add(line("7.00", 1, 1), line("5.00", 0, 1)), refused(/How many/));
    assert.equal(await stampOf("7.00"), undefined);
    await assert.rejects(addPurchasePostageLines("someone else", collectionId, id, [line("5.00", 1, 1)]), /not found|denied/);
  });

  it("never hands out one stamp twice", async () => {
    await bought([line("5.00", 5, 20)]);
    const { id: stampId } = await stampOf();
    const sales = await Promise.all(Array.from({ length: 4 }, () => sale()));
    const results = await Promise.allSettled([
      ...sales.map((id) => recordFranking(userId, collectionId, id, { lines: [{ stampId, quantity: 2 }] })),
      bought([line("5.00", 1, 4)], "2026-01-20"),
    ]);
    const franked = results.slice(0, 4).filter((r) => r.status === "fulfilled").length;
    assert.ok(franked === 2 || franked === 3);
    assert.equal(results[4].status, "fulfilled");
    assert.equal((await counts()).onHand, 6 - 2 * franked);
    const taken = await prisma.saleFrankingTake.aggregate({ where: { saleId: { in: sales } }, _sum: { quantity: true } });
    assert.equal(taken._sum.quantity, 2 * franked);
  });

  // The release before this one runs on the new schema for a while, and knows only the count.
  describe("through the agent API", () => {
    const context = () => ({ ownerId: userId, collectionId });
    const invalid = (words: RegExp) => (e: unknown) => e instanceof ApiError && words.test(e.message);

    it("adds a line, and tells where the stamps came from and what they cost", async () => {
      await addPostageStamps(userId, collectionId, [{ ...printed("5.00"), count: 3 }]);
      const purchaseId = await purchase();
      const first = await addPostageLine(context(), { purchaseId, stamp: "5", quantity: 10, price: "40.00", already_counted: true });
      const { lineId, stampId, ...said } = first.postageLine;
      assert.deepEqual(said, { stamp: "5.00 PLN", quantity: 10, price: "40.00", unitCost: "4.0000", onLetters: 0, left: 10 });
      assert.equal(first.purchaseSpend.paid.total, "40.00");

      const mark = await addPostageLine(context(), { purchaseId, stamp: "A", worth: "4.90", quantity: 2, price: "9.00" });
      assert.equal(mark.postageLine.stamp, "A");
      // The mark is known now, so naming it says enough.
      await addPostageLine(context(), { purchaseId, stamp: "a", quantity: 1, price: "4.50" });

      const order = await readPurchase(context(), { purchaseId });
      assert.deepEqual(order.postageLines.map((l) => [l.stamp, l.quantity]), [["5.00 PLN", 10], ["A", 2], ["A", 1]]);
      assert.equal(order.postageLines[0].lineId, lineId);

      const five = (await listStamps(context(), {})).items.find((s) => s.stampId === stampId)!;
      assert.deepEqual([five.onHand, five.worthOnHand, five.costOnHand, five.withoutPurchase], [10, "50.00", "40.00", 0]);
      assert.deepEqual(five.batches.map((b) => [b.purchaseId, b.date, b.left, b.unitCost]), [[purchaseId, "2026-01-10", 10, "4.0000"]]);
    });

    it("works out a price that is left out, and asks for it in another currency (#3764)", async () => {
      const purchaseId = await purchase();
      const add = (more: object) => addPostageLine(context(), { purchaseId, quantity: 3, ...more });
      assert.equal((await add({ stamp: "5.80" })).postageLine.price, "17.40");
      assert.equal((await add({ stamp: "A", worth: "4.90" })).postageLine.price, "14.70");
      assert.equal((await add({ stamp: "5.80", price: "0" })).postageLine.price, "0.00");
      await assert.rejects(add({ stamp: "1.20", currency: "EUR" }), invalid(/what was paid.*EUR.*PLN/));
      // Refused as a whole: the kind it would have made is not there either.
      assert.equal((await listPostageStamps(userId, collectionId)).length, 2);
    });

    it("tells what the stamps on a letter cost", async () => {
      await bought([line("5.00", 20, 80)]);
      const id = await sale();
      assert.equal((await suggestStamps(context(), { amount: "10.00" })).suggested?.cost, "8.00");
      const on = await stickStampsOn(context(), { saleId: id, stamps: ["5: 2"] });
      assert.deepEqual([on.shippingCost, on.stampsStuckOn?.total, on.stampsStuckOn?.cost], ["10.00", "10.00", "8.00"]);
    });

    it("corrects a line and removes it, down to what letters used", async () => {
      const { id, lines } = await bought([line("5.00", 20, 80), line("1.00", 5, 4)]);
      const sold = await letter(2);
      const edit = (more: object) => editPostageLine(context(), { lineId: lines[0], ...more });
      const changed = await edit({ quantity: 10 });
      assert.deepEqual([changed.postageLine.unitCost, changed.postageLine.left, changed.purchaseSpend.paid.total], ["8.0000", 8, "84.00"]);
      await edit({ price: "30.00" });
      assert.equal((await readSaleById(context(), sold)).stampsStuckOn?.cost, "6.00");
      await assert.rejects(edit({ quantity: 1 }), invalid(/2 stamps/));
      await assert.rejects(edit({ stamp: "3" }), invalid(/another kind/));
      await assert.rejects(edit({}), invalid(/Nothing to change/));
      await assert.rejects(removePostageLine(context(), { lineId: lines[0] }), invalid(/2 stamps/));
      assert.equal((await editPostageLine(context(), { lineId: lines[1], stamp: "2" })).postageLine.stamp, "2.00 PLN");
      assert.equal((await removePostageLine(context(), { lineId: lines[1] })).purchaseSpend.paid.total, "30.00");
      assert.equal((await readPurchase(context(), { purchaseId: id })).postageLines.length, 1);
      await assert.rejects(removePostageLine(context(), { lineId: lines[1] }), invalid(/No line of postage stamps/));
    });

    it("refuses what it cannot add", async () => {
      const purchaseId = await purchase();
      const add = (more: object) => addPostageLine(context(), { purchaseId, stamp: "5", quantity: 1, price: "4.00", ...more });
      await assert.rejects(add({ stamp: "B" }), invalid(/./));
      await assert.rejects(add({ worth: "3.00" }), invalid(/without a printed value/));
      await assert.rejects(add({ quantity: 0 }), invalid(/./));
      const opening = (await createPurchase(userId, collectionId, { currency: "PLN", purchasedAt: "2026-01-10", kind: "opening_balance", title: "Start" })).id;
      await assert.rejects(add({ purchaseId: opening }), invalid(/./));
      assert.equal((await listPostageStamps(userId, collectionId)).length, 0);
    });
  });

  describe("beside the previous release", () => {
    const old = (onHand: number) => prisma.postageStamp.updateMany({ where: { collectionId, value: "5.00" }, data: { onHand: { increment: onHand } } });

    it("keeps a letter it franked at face value, and settles what it took", async () => {
      await addPostageStamps(userId, collectionId, [{ ...printed("5.00"), count: 2 }]);
      await bought([line("5.00", 5, 20)], "2026-01-10");
      const { id: stampId } = await stampOf();
      const id = await sale();
      await prisma.saleFranking.create({
        data: { saleId: id, kind: "stock", currency: "PLN", due: "10.00", lines: { create: [{ stampId, quantity: 3, value: "5.00" }] } },
      });
      await prisma.sale.update({ where: { id }, data: { shippingCost: "15.00", shippingCurrency: "PLN" } });
      await old(-3);
      assert.deepEqual(await counts(), { onHand: 4, loose: 0, left: [4, 0] });
      const now = await detail(id);
      assert.deepEqual([now.shippingBase, now.franking?.cost], ["15.00", { base: "15.00", unratedStamps: 0, differs: false }]);
      await undoFranking(userId, collectionId, id);
      assert.deepEqual(await counts(), { onHand: 7, loose: 3, left: [4, 0] });
    });

    it("takes a count it raised as stamps without a purchase", async () => {
      await bought([line("5.00", 5, 20)]);
      await old(3);
      assert.deepEqual(await counts(), { onHand: 8, loose: 3, left: [5] });
      assert.equal((await stampOf()).withoutPurchase, 3);
    });

    it("lets it delete a kind and a purchase", async () => {
      const { id } = await bought([line("5.00", 5, 20), line("1.00", 5, 4)]);
      await prisma.postageStamp.deleteMany({ where: { collectionId, value: "5.00" } });
      const order = (await getPurchaseDetail(userId, collectionId, id))!;
      assert.deepEqual([order.total, order.postageLines[0].stamp, order.postageLines[0].quantity], ["24.00", null, 5]);
      // Named again, it is stock again.
      await updatePurchasePostageLine(userId, collectionId, order.postageLines[0].id, { ...printed("5.00"), quantity: 5, price: 20 });
      assert.equal((await counts()).onHand, 5);
      const letterId = await letter(2);
      await prisma.purchase.delete({ where: { id } });
      assert.deepEqual(await counts(), { onHand: 3, loose: 3, left: [] });
      assert.equal((await detail(letterId)).shippingBase, "10.00");
    });
  });
});
