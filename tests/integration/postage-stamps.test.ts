import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import { createCarrier, createCarrierService, deleteCarrierService, updateCarrierService } from "../../src/lib/carriers";
import {
  addPostageStamps,
  deletePostageStamp,
  listPostageStamps,
  PostageStampError,
  setPostageStampCount,
  updatePostageStamp,
} from "../../src/lib/postage-stamps";
import { recordFranking, recordFrankingThroughApi, undoFranking, undoFrankingThroughApi } from "../../src/lib/sales/franking";
import {
  cancelSale,
  createSale,
  deleteSale,
  getSaleDetail,
  mergeSales,
  SaleActionBlockedError,
  updateSaleShipping,
} from "../../src/lib/sales/sale-core";
import {
  addStamps,
  editStamp,
  listStamps,
  setStampCount,
  stickStampsOn,
  suggestStamps,
  takeStampsOff,
} from "../../src/lib/agent-api/operations/franking";
import { ApiError } from "../../src/lib/agent-api/errors";

// Postage stamps for franking letters (#3746): what is on hand, and the stamps on a sale's letter, whose
// worth is the sale's postage. The rule of what to stick on is unit-tested (`franking-rules.test.ts`).

const TS = Date.now();

describe("postage stamps (#3746)", () => {
  let userId: string;
  let otherUserId: string;
  let collectionId: string;
  let otherCollectionId: string;
  let platformId: string;
  let carrierId: string;
  let homeId: string;
  let abroadId: string;
  let counterId: string;

  before(async () => {
    const user = async (suffix: string) => {
      const id = `test-user-postage-${suffix}-${TS}`;
      await prisma.user.create({
        data: { id, name: id, email: `${id}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
      });
      return id;
    };
    userId = await user("a");
    otherUserId = await user("b");
    const collection = async (ownerId: string, suffix: string) =>
      (
        await prisma.collection.create({
          data: { slug: `col-postage-${suffix}-${TS}`, name: suffix, baseCurrency: "PLN", ownerId },
        })
      ).id;
    collectionId = await collection(userId, "a");
    otherCollectionId = await collection(otherUserId, "b");
    platformId = (await prisma.platform.create({ data: { collectionId, name: "Post", platformCurrency: "PLN" } })).id;
    await createCarrier(userId, collectionId, { name: "Mail", trackingUrlTemplate: null });
    carrierId = (await prisma.carrier.findFirstOrThrow({ where: { collectionId } })).id;
    const service = async (name: string, cost: string, stampLetter: "domestic" | "abroad" | null) => {
      await createCarrierService(userId, collectionId, carrierId, { name, cost, currency: "PLN", stampLetter });
      return (await prisma.carrierService.findFirstOrThrow({ where: { carrierId, name } })).id;
    };
    homeId = await service("Letter", "4.90", "domestic");
    abroadId = await service("Letter abroad", "13.50", "abroad");
    counterId = await service("Registered", "12.00", null);
  });

  beforeEach(async () => {
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.postageStamp.deleteMany({ where: { collectionId } });
  });

  after(async () => {
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { id: { in: [collectionId, otherCollectionId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  const printed = (value: string, count: number) => ({ mark: null, value, currency: "PLN", count });

  async function stock(...additions: [string, number][]): Promise<Record<string, string>> {
    const ids = await addPostageStamps(userId, collectionId, additions.map(([value, count]) => printed(value, count)));
    return Object.fromEntries(additions.map(([value], i) => [value, ids[i]]));
  }

  const onHand = async () =>
    Object.fromEntries((await listPostageStamps(userId, collectionId)).map((s) => [s.mark ?? s.value, s.onHand]));

  const sale = (cost: string | null = "13.50", sentAsServiceId: string | null = abroadId) =>
    createSale(userId, collectionId, {
      platformId,
      buyerId: null,
      soldAt: new Date("2026-02-01"),
      currency: "PLN",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
      externalRef: null,
      transactionUrl: null,
      shipping: cost === null ? null : { optionId: null, optionName: "Letter", cost, currency: "PLN", sentAsServiceId },
    });

  const detail = async (id: string) => (await getSaleDetail(userId, collectionId, id))!;
  const refused = (words: RegExp) => (e: unknown) => e instanceof SaleActionBlockedError && words.test(e.message);

  describe("what is on hand", () => {
    it("adds a value already there to its count", async () => {
      const first = await stock(["5.00", 20], ["1.00", 3]);
      const again = await stock(["5", 5]);
      assert.equal(again["5"], first["5.00"]);
      assert.deepEqual(await onHand(), { "5.00": 25, "1.00": 3 });
    });

    it("keeps one row for a mark whatever its case, and needs its worth once", async () => {
      await assert.rejects(
        addPostageStamps(userId, collectionId, [{ mark: "A", count: 3 }]),
        (e) => e instanceof PostageStampError && /worth/.test(e.message)
      );
      await addPostageStamps(userId, collectionId, [{ mark: "A", worth: { serviceId: homeId }, count: 3 }]);
      await addPostageStamps(userId, collectionId, [{ mark: "a", count: 2 }]);
      const [stamp] = await listPostageStamps(userId, collectionId);
      assert.deepEqual([stamp.mark, stamp.value, stamp.onHand, stamp.abroad], ["A", "4.90", 5, false]);
      assert.equal(stamp.service?.label, "Mail / Letter");
    });

    it("adds all or nothing", async () => {
      await assert.rejects(addPostageStamps(userId, collectionId, [printed("5.00", 2), printed("0", 2)]), PostageStampError);
      assert.deepEqual(await onHand(), {});
    });

    it("follows its service's rate, and keeps the amount when the service goes", async () => {
      await createCarrierService(userId, collectionId, carrierId, { name: "Old", cost: "3.00", currency: "PLN" });
      const old = (await prisma.carrierService.findFirstOrThrow({ where: { carrierId, name: "Old" } })).id;
      await addPostageStamps(userId, collectionId, [{ mark: "B", worth: { serviceId: old }, count: 1 }]);
      await updateCarrierService(userId, collectionId, old, { name: "Old", cost: "3.30", currency: "PLN" });
      assert.equal((await listPostageStamps(userId, collectionId))[0].value, "3.30");
      await deleteCarrierService(userId, collectionId, old);
      const [stamp] = await listPostageStamps(userId, collectionId);
      assert.deepEqual([stamp.value, stamp.service], ["3.30", null]);
    });

    it("takes a count, and changes a stamp without a printed value only", async () => {
      const ids = await stock(["5.00", 2]);
      await setPostageStampCount(userId, collectionId, ids["5.00"], 0);
      assert.deepEqual(await onHand(), { "5.00": 0 });
      await assert.rejects(setPostageStampCount(userId, collectionId, ids["5.00"], -1), PostageStampError);
      await assert.rejects(updatePostageStamp(userId, collectionId, ids["5.00"], { abroad: true }), PostageStampError);
      const [mark, other] = await addPostageStamps(userId, collectionId, [
        { mark: "A", worth: { value: "4.90", currency: "PLN" }, count: 1 },
        { mark: "B", worth: { value: "5.90", currency: "PLN" }, count: 1 },
      ]);
      await updatePostageStamp(userId, collectionId, mark, { mark: "Priority", abroad: true, worth: { value: "6", currency: "PLN" } });
      await assert.rejects(updatePostageStamp(userId, collectionId, other, { mark: "priority" }), PostageStampError);
      const changed = (await listPostageStamps(userId, collectionId)).find((s) => s.id === mark)!;
      assert.deepEqual([changed.mark, changed.value, changed.abroad], ["Priority", "6.00", true]);
    });

    it("belongs to its owner", async () => {
      const ids = await stock(["5.00", 2]);
      await assert.rejects(listPostageStamps(otherUserId, collectionId));
      await assert.rejects(setPostageStampCount(otherUserId, otherCollectionId, ids["5.00"], 9));
      await assert.rejects(deletePostageStamp(otherUserId, otherCollectionId, ids["5.00"]));
      assert.deepEqual(await onHand(), { "5.00": 2 });
    });
  });

  describe("on a letter", () => {
    it("leaves the stock and becomes the postage, and Undo puts both back", async () => {
      const ids = await stock(["5.00", 20], ["2.00", 5]);
      const id = await sale();
      await recordFranking(userId, collectionId, id, {
        lines: [{ stampId: ids["5.00"], quantity: 2 }, { stampId: ids["2.00"], quantity: 2 }],
      });
      let now = await detail(id);
      assert.equal(now.shippingCost, "14.00");
      assert.deepEqual([now.franking?.total, now.franking?.due, now.franking?.over, now.franking?.stamps], ["14.00", "13.50", "0.50", 4]);
      assert.deepEqual(await onHand(), { "5.00": 18, "2.00": 3 });
      assert.equal(now.apiReview, null);

      await undoFranking(userId, collectionId, id);
      now = await detail(id);
      assert.equal(now.shippingCost, "13.50");
      assert.equal(now.franking, null);
      assert.deepEqual(await onHand(), { "5.00": 20, "2.00": 5 });
      await assert.rejects(undoFranking(userId, collectionId, id), refused(/No stamps/));
    });

    it("keeps a postage typed after the stamps when they are undone", async () => {
      const ids = await stock(["5.00", 20]);
      const id = await sale();
      await recordFranking(userId, collectionId, id, { lines: [{ stampId: ids["5.00"], quantity: 3 }] });
      await updateSaleShipping(userId, collectionId, id, {
        optionId: null,
        optionName: "Letter",
        cost: "20.00",
        currency: "PLN",
        sentAsServiceId: abroadId,
      });
      assert.deepEqual(await undoFranking(userId, collectionId, id), { postageRestored: false });
      assert.equal((await detail(id)).shippingCost, "20.00");
      assert.deepEqual(await onHand(), { "5.00": 20 });
    });

    it("is refused with too little, too few on hand, twice, or in two currencies", async () => {
      const ids = await stock(["5.00", 3]);
      const [euro] = await addPostageStamps(userId, collectionId, [{ mark: null, value: "5.00", currency: "EUR", count: 9 }]);
      const id = await sale();
      const five = (quantity: number) => ({ lines: [{ stampId: ids["5.00"], quantity }] });
      await assert.rejects(recordFranking(userId, collectionId, id, five(2)), refused(/13\.50 is due/));
      await assert.rejects(recordFranking(userId, collectionId, id, five(4)), refused(/Only 3/));
      await assert.rejects(recordFranking(userId, collectionId, id, { lines: [] }), refused(/at least one/));
      await assert.rejects(
        recordFranking(userId, collectionId, id, { lines: [...five(3).lines, { stampId: euro, quantity: 1 }] }),
        refused(/one currency/)
      );
      const left = async () => (await prisma.postageStamp.findUniqueOrThrow({ where: { id: ids["5.00"] } })).onHand;
      assert.equal(await left(), 3);
      await recordFranking(userId, collectionId, id, { ...five(2), due: "9.00" });
      await assert.rejects(recordFranking(userId, collectionId, id, five(1)), refused(/already/));
      assert.equal(await left(), 1);
    });

    it("is taken once when two windows stick the last stamps on", async () => {
      const ids = await stock(["5.00", 3]);
      const [a, b] = [await sale(), await sale()];
      const lines = [{ stampId: ids["5.00"], quantity: 3 }];
      const results = await Promise.allSettled([a, b].map((id) => recordFranking(userId, collectionId, id, { lines })));
      assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
      assert.deepEqual(await onHand(), { "5.00": 0 });
    });

    it("keeps its stamps from being deleted, and the value they had", async () => {
      const [mark] = await addPostageStamps(userId, collectionId, [{ mark: "A", worth: { value: "14", currency: "PLN" }, count: 2 }]);
      const id = await sale();
      await recordFranking(userId, collectionId, id, { lines: [{ stampId: mark, quantity: 1 }] });
      await assert.rejects(deletePostageStamp(userId, collectionId, mark), PostageStampError);
      await updatePostageStamp(userId, collectionId, mark, { worth: { value: "15", currency: "PLN" } });
      assert.equal((await detail(id)).franking?.total, "14.00");
      await undoFranking(userId, collectionId, id);
      await deletePostageStamp(userId, collectionId, mark);
      assert.deepEqual(await onHand(), {});
    });

    it("comes back when the sale is cancelled or deleted, unless it is said to be used", async () => {
      const ids = await stock(["5.00", 12]);
      const franked = async () => {
        const id = await sale();
        await recordFranking(userId, collectionId, id, { lines: [{ stampId: ids["5.00"], quantity: 3 }] });
        return id;
      };
      const cancel = (id: string, returnStamps?: boolean) =>
        cancelSale(userId, collectionId, id, { reason: null, offerOutcomes: {}, returnStamps });
      await cancel(await franked());
      assert.deepEqual(await onHand(), { "5.00": 12 });
      const kept = await franked();
      await cancel(kept, false);
      assert.deepEqual(await onHand(), { "5.00": 9 });
      assert.equal((await detail(kept)).franking?.stamps, 3);
      await assert.rejects(undoFranking(userId, collectionId, kept), refused(/cancelled/));
      await deleteSale(userId, collectionId, await franked());
      assert.deepEqual(await onHand(), { "5.00": 9 });
      await deleteSale(userId, collectionId, await franked(), { returnStamps: false });
      assert.deepEqual(await onHand(), { "5.00": 6 });
    });

    it("goes with its sale into another", async () => {
      const ids = await stock(["5.00", 12], ["1.00", 9]);
      const [a, b] = [await sale(), await sale("4.90", homeId)];
      await recordFranking(userId, collectionId, a, { lines: [{ stampId: ids["5.00"], quantity: 3 }] });
      await recordFranking(userId, collectionId, b, {
        lines: [{ stampId: ids["5.00"], quantity: 1 }, { stampId: ids["1.00"], quantity: 1 }],
      });
      const merged = await mergeSales(userId, collectionId, {
        remainingSaleId: a,
        otherSaleId: b,
        choices: { buyer: "remaining", commission: "remaining", postage: "remaining" },
      });
      const now = await detail(merged);
      assert.equal(now.franking?.stamps, 5);
      assert.equal(now.franking?.total, "21.00");
      await undoFranking(userId, collectionId, merged);
      assert.deepEqual(await onHand(), { "5.00": 12, "1.00": 9 });
    });

    it("waits for review when an assistant recorded or undid it", async () => {
      const ids = await stock(["5.00", 12]);
      const id = await sale();
      await recordFrankingThroughApi(userId, collectionId, id, { lines: [{ stampId: ids["5.00"], quantity: 3 }] });
      assert.equal((await detail(id)).apiReview?.actions.length, 1);
      await undoFrankingThroughApi(userId, collectionId, id);
      assert.equal((await detail(id)).apiReview?.actions.length, 2);
    });
  });

  describe("through the agent API", () => {
    const context = () => ({ ownerId: userId, collectionId });
    const invalid = (words: RegExp) => (e: unknown) => e instanceof ApiError && words.test(e.message);

    it("adds, counts, changes and lists what is on hand", async () => {
      const added = await addStamps(context(), { stamps: ["5: 20", "A: 10"], service: "letter" });
      assert.deepEqual(added.stamps.map((s) => [s.stamp, s.value, s.onHand]), [["5.00 PLN", "5.00", 20], ["A", "4.90", 10]]);
      const mark = added.stamps[1].stampId;
      assert.equal((await setStampCount(context(), { stampId: mark, count: 4 })).onHand, 4);
      assert.equal((await editStamp(context(), { stampId: mark, abroad: true })).abroad, true);
      const page = await listStamps(context(), { limit: 1 });
      assert.deepEqual([page.total, page.items.length, page.nextCursor], [2, 1, "1"]);
      await assert.rejects(addStamps(context(), { stamps: ["A: 1", "B: 1"], worth: "3.00" }), invalid(/one stamp/));
      await assert.rejects(editStamp(context(), { stampId: mark }), invalid(/Nothing to change/));
      await assert.rejects(setStampCount(context(), { stampId: "nope", count: 1 }), invalid(/No postage stamp/));
    });

    it("suggests for a sale or an amount, and leaves the stock alone", async () => {
      await addStamps(context(), { stamps: ["5: 20", "1: 20", "0.5: 9", "A: 10"], service: "Mail / Letter" });
      const abroad = await suggestStamps(context(), { sale_id: await sale() });
      assert.deepEqual([abroad.due, abroad.currency, abroad.takesStamps, abroad.suggested?.total], ["13.50", "PLN", true, "13.50"]);
      assert.ok(abroad.suggested!.stamps.every((s) => s.stamp !== "A"));
      const home = await suggestStamps(context(), { sale_id: await sale("4.90", homeId) });
      assert.deepEqual(home.suggested?.stamps.map((s) => s.stamp), ["A"]);
      const counter = await suggestStamps(context(), { sale_id: await sale("12.00", counterId) });
      assert.deepEqual([counter.takesStamps, counter.suggested, counter.short], [false, null, null]);
      assert.deepEqual((await suggestStamps(context(), { amount: "500.00" })).short, { have: "124.50", missing: "375.50" });
      await assert.rejects(suggestStamps(context(), {}), invalid(/amount/));
      assert.deepEqual((await onHand())["5.00"], 20);
    });

    it("records what is stuck on and takes it back", async () => {
      await addStamps(context(), { stamps: ["5: 20"] });
      const id = await sale();
      await assert.rejects(stickStampsOn(context(), { saleId: id, stamps: ["5: 2"] }), invalid(/is due/));
      const on = await stickStampsOn(context(), { saleId: id, stamps: ["5: 3"] });
      assert.deepEqual([on.shippingCost, on.stampsStuckOn?.over], ["15.00", "1.50"]);
      const off = await takeStampsOff(context(), { saleId: id });
      assert.deepEqual([off.shippingCost, off.stampsStuckOn], ["13.50", null]);
    });
  });
});
