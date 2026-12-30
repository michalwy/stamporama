import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import { createCarrier, createCarrierService } from "../../src/lib/carriers";
import { getDashboardSection } from "../../src/lib/dashboard";
import { addPostageStamps } from "../../src/lib/postage-stamps";
import { recordFranking, recordPastFranking, undoFranking } from "../../src/lib/sales/franking";
import { getPostageStampUse, listPastLetters, setPostageStampWarning } from "../../src/lib/sales/letters";
import { cancelSale, createSale, getSaleDetail, mergeSales, setSaleStatus } from "../../src/lib/sales/sale-core";
import { fillLetters, listLetters, listStamps, setWarning, takeStampsOff } from "../../src/lib/agent-api/operations/franking";
import { ApiError } from "../../src/lib/agent-api/errors";

// Letters sent before their stamps were recorded, and how fast the stamps go (#3747). The rule is
// unit-tested (`postage-stamp-use.test.ts`); this is what it is fed with, and what filling in changes.

const TS = Date.now();

describe("past letters (#3747)", () => {
  let userId: string;
  let otherUserId: string;
  let collectionId: string;
  let platformId: string;
  let abroadId: string;
  let counterId: string;
  let stamps: { five: string; three: string };

  before(async () => {
    const user = async (suffix: string) => {
      const id = `test-user-letters-${suffix}-${TS}`;
      await prisma.user.create({
        data: { id, name: id, email: `${id}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
      });
      return id;
    };
    userId = await user("a");
    otherUserId = await user("b");
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-letters-${TS}`, name: "Letters", baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    platformId = (await prisma.platform.create({ data: { collectionId, name: "Post", platformCurrency: "PLN" } })).id;
    await createCarrier(userId, collectionId, { name: "Mail", trackingUrlTemplate: null });
    const carrierId = (await prisma.carrier.findFirstOrThrow({ where: { collectionId } })).id;
    const service = async (name: string, cost: string, stampLetter: "abroad" | null) => {
      await createCarrierService(userId, collectionId, carrierId, { name, cost, currency: "PLN", stampLetter });
      return (await prisma.carrierService.findFirstOrThrow({ where: { carrierId, name } })).id;
    };
    abroadId = await service("Letter abroad", "15.00", "abroad");
    counterId = await service("Registered", "12.00", null);
  });

  beforeEach(async () => {
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.postageStamp.deleteMany({ where: { collectionId } });
    await prisma.collection.update({ where: { id: collectionId }, data: { postageStampWarnWeeks: 4, postageStampsPerLetter: 5 } });
    const printed = (value: string, count: number) => ({ mark: null, value, currency: "PLN", count });
    const [five, three] = await addPostageStamps(userId, collectionId, [printed("5.00", 10), printed("3.00", 10)]);
    stamps = { five, three };
  });

  after(async () => {
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { id: collectionId } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  /** A sale of so many days ago, sent the next day. */
  async function sent(days: number, cost: string | null = "12.50", sentAsServiceId = abroadId): Promise<string> {
    const soldAt = new Date(Date.now() - days * 86_400_000);
    const id = await createSale(userId, collectionId, {
      platformId,
      buyerId: null,
      soldAt,
      currency: "PLN",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
      externalRef: null,
      transactionUrl: null,
      shipping: { optionId: null, optionName: "Letter", cost, currency: "PLN", sentAsServiceId },
    });
    await setSaleStatus(userId, collectionId, id, "sent");
    await prisma.saleStatusEvent.updateMany({ where: { saleId: id, status: "ordered" }, data: { changedAt: soldAt } });
    await prisma.saleStatusEvent.updateMany({
      where: { saleId: id, status: "sent" },
      data: { changedAt: new Date(soldAt.getTime() + 86_400_000) },
    });
    return id;
  }

  const fives = (quantity: number) => [{ stampId: stamps.five, quantity }];
  const use = async () => {
    const { stamps: rows } = await getPostageStampUse(userId, collectionId);
    return Object.fromEntries(rows.map((s) => [s.value, { onHand: s.onHand, went: s.went, low: s.runningLow }]));
  };
  const postage = async (id: string) => {
    const { shippingCost, shippingCurrency } = await prisma.sale.findUniqueOrThrow({ where: { id } });
    return [shippingCost?.toFixed(2) ?? null, shippingCurrency];
  };
  const left = async () => (await listPastLetters(userId, collectionId)).map((l) => l.saleId);

  it("lists sent letters without stamps, the latest first", async () => {
    const older = await sent(40);
    const latest = await sent(5);
    await sent(3, "12.00", counterId);
    const waiting = await sent(2);
    await setSaleStatus(userId, collectionId, waiting, "packed");
    assert.deepEqual(await left(), [latest, older]);
    const [letter] = await listPastLetters(userId, collectionId);
    assert.deepEqual([letter.service, letter.due, letter.postage], ["Mail / Letter abroad", "15.00", "12.50"]);
    await assert.rejects(listPastLetters(otherUserId, collectionId));
  });

  it("fills a letter in without touching stock or postage, and can be undone", async () => {
    const id = await sent(5);
    await recordPastFranking(userId, collectionId, [id], { lines: fives(3) });
    assert.deepEqual(await use(), { "5.00": { onHand: 10, went: 3, low: false }, "3.00": { onHand: 10, went: 0, low: false } });
    assert.deepEqual(await postage(id), ["12.50", "PLN"]);
    assert.deepEqual(await left(), []);
    const sale = await getSaleDetail(userId, collectionId, id);
    assert.deepEqual([sale?.franking?.kind, sale?.franking?.total], ["past", "15.00"]);

    assert.deepEqual(await undoFranking(userId, collectionId, id), { postageRestored: false });
    assert.equal((await use())["5.00"].onHand, 10);
    assert.deepEqual(await left(), [id]);
  });

  it("sets the postage when asked, and Undo puts back what was there, nothing included", async () => {
    const had = await sent(5);
    const none = await sent(5, null);
    await prisma.sale.update({ where: { id: none }, data: { shippingCost: null, shippingCurrency: null } });
    await recordPastFranking(userId, collectionId, [had, none], { lines: fives(3), setPostage: true });
    assert.deepEqual([await postage(had), await postage(none)], [["15.00", "PLN"], ["15.00", "PLN"]]);
    assert.equal((await undoFranking(userId, collectionId, had)).postageRestored, true);
    assert.equal((await undoFranking(userId, collectionId, none)).postageRestored, true);
    assert.deepEqual([await postage(had), await postage(none)], [["12.50", "PLN"], [null, null]]);
  });

  it("counts a letter marked as not remembered as one left empty, and asks no more", async () => {
    const [a, b] = [await sent(5), await sent(6)];
    const before = await use();
    // 15.00 by the suggestion: three fives a letter.
    assert.equal(before["5.00"].went, 6);
    await recordPastFranking(userId, collectionId, [a], { lines: null });
    assert.deepEqual(await use(), before);
    assert.deepEqual(await left(), [b]);
    // It can still be remembered.
    await recordPastFranking(userId, collectionId, [a], { lines: [{ stampId: stamps.three, quantity: 5 }] });
    assert.deepEqual(await use(), {
      "5.00": { onHand: 10, went: 0, low: false },
      "3.00": { onHand: 10, went: 10, low: false },
    });
  });

  it("refuses a letter not sent, or with its stamps recorded, and then records none", async () => {
    const good = await sent(5);
    const franked = await sent(5);
    await recordFranking(userId, collectionId, franked, { lines: fives(3) });
    await assert.rejects(recordPastFranking(userId, collectionId, [good, franked], { lines: fives(3) }), /recorded already/);
    await setSaleStatus(userId, collectionId, franked, "packed");
    await undoFranking(userId, collectionId, franked);
    await assert.rejects(recordPastFranking(userId, collectionId, [good, franked], { lines: fives(3) }), /already sent/);
    assert.deepEqual(await left(), [good]);
    await assert.rejects(recordPastFranking(otherUserId, collectionId, [good], { lines: fives(3) }));
  });

  it("counts stamps kept on a cancelled sale, which went all the same", async () => {
    const id = await sent(5);
    await setSaleStatus(userId, collectionId, id, "packed");
    await recordFranking(userId, collectionId, id, { lines: fives(3) });
    await cancelSale(userId, collectionId, id, { reason: null, offerOutcomes: {}, returnStamps: false });
    assert.deepEqual((await use())["5.00"], { onHand: 7, went: 3, low: false });
  });

  it("keeps the record that says more when two sales are merged", async () => {
    const [remaining, other] = [await sent(5), await sent(5)];
    for (const id of [remaining, other]) await setSaleStatus(userId, collectionId, id, "packed");
    await recordFranking(userId, collectionId, other, { lines: fives(3) });
    await prisma.saleFranking.create({ data: { saleId: remaining, kind: "unknown" } });
    await mergeSales(userId, collectionId, {
      remainingSaleId: remaining,
      otherSaleId: other,
      choices: { buyer: "remaining", commission: "remaining", postage: "other" },
    });
    const sale = await getSaleDetail(userId, collectionId, remaining);
    assert.deepEqual([sale?.franking?.kind, sale?.franking?.stamps], ["stock", 3]);
  });

  it("expects no more letters of a service that takes stamps no longer", async () => {
    await recordPastFranking(userId, collectionId, [await sent(5)], { lines: fives(3) });
    await prisma.postageStamp.updateMany({ where: { collectionId }, data: { onHand: 1 } });
    const five = async () => (await getPostageStampUse(userId, collectionId)).stamps.find((s) => s.value === "5.00");
    // One five on hand, two short.
    assert.deepEqual([(await five())?.went, (await five())?.toBuy], [3, 2]);
    await prisma.carrierService.update({ where: { id: abroadId }, data: { stampLetter: null } });
    assert.deepEqual([(await five())?.went, (await five())?.toBuy], [3, 0]);
    await prisma.carrierService.update({ where: { id: abroadId }, data: { stampLetter: "abroad" } });
  });

  it("shows what runs low on the dashboard as the tab marks it, and follows the warning", async () => {
    const group = async () =>
      (await getDashboardSection(userId, collectionId, "sales")).groups.find((g) => g.id === "postage-stamps-low");
    const ids = [await sent(5), await sent(6), await sent(7), await sent(8)];
    await recordPastFranking(userId, collectionId, ids, { lines: fives(3) });
    // Three letters at 15.00 are expected in eight weeks, now and in three and six: two fives short, which
    // the 3.00 stand in for, five on a letter.
    await prisma.postageStamp.update({ where: { id: stamps.five }, data: { onHand: 5 } });
    assert.equal((await group())?.count, 0);
    // With four on a letter at most they do not, and the second letter needs one more five, the third three.
    await setPostageStampWarning(userId, collectionId, { mostOnLetter: 4 });
    const low = await group();
    assert.deepEqual(low?.items.map((i) => [i.label, i.detail]), [["5.00 PLN", "5 left, for 3 weeks · buy 4"]]);
    assert.equal((await use())["5.00"].low, true);
    // It is not low where only a later letter needs it.
    await setPostageStampWarning(userId, collectionId, { weeks: 3 });
    assert.equal((await group())?.count, 0);
    assert.equal((await getPostageStampUse(userId, collectionId)).stamps.find((s) => s.value === "5.00")?.toBuy, 4);
    await assert.rejects(setPostageStampWarning(userId, collectionId, { weeks: 5 }), /weeks/);
    await assert.rejects(setPostageStampWarning(userId, collectionId, { mostOnLetter: 0 }), /stamps on a letter/);
    await assert.rejects(setPostageStampWarning(otherUserId, collectionId, { mostOnLetter: 3 }));

    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.postageStamp.deleteMany({ where: { collectionId } });
    assert.equal(await group(), undefined);
  });

  describe("through the agent API", () => {
    const context = () => ({ ownerId: userId, collectionId }) as Parameters<typeof listStamps>[0];
    const review = async (id: string) => (await prisma.sale.findUniqueOrThrow({ where: { id } })).apiReviewAt !== null;

    it("fills in many letters of one amount in one call", async () => {
      const ids = [await sent(5), await sent(6)];
      const page = await listLetters(context(), { due: "15" });
      assert.deepEqual([page.total, page.items.map((l) => l.saleId)], [2, ids]);
      assert.equal((await listLetters(context(), { due: "10.00" })).total, 0);
      assert.deepEqual(await fillLetters(context(), { sale_ids: ids, stamps: ["5: 3"] }), {
        letters: 2,
        recorded: "filled in afterwards",
      });
      // Only the history: nothing on the sale to review.
      assert.equal(await review(ids[0]), false);
      const five = (await listStamps(context(), {})).items.find((s) => s.stamp === "5.00 PLN");
      assert.deepEqual([five?.usedIn12Weeks, five?.lastsWeeks, five?.runningLow, five?.buyFor8Weeks], [6, 20, false, 0]);
      assert.equal((await takeStampsOff(context(), { saleId: ids[0] })).stampsStuckOn, null);
      assert.equal(await review(ids[0]), false);
    });

    it("marks a sale whose postage it set, and takes either stamps or not known", async () => {
      const id = await sent(5);
      const refuses = (params: object) =>
        assert.rejects(fillLetters(context(), { sale_ids: [id], ...params }), (e) => e instanceof ApiError);
      await refuses({});
      await refuses({ stamps: ["5: 3"], not_known: true });
      await refuses({ not_known: true, set_postage: true });
      await fillLetters(context(), { sale_ids: [id], not_known: true });
      assert.deepEqual(await left(), []);
      await fillLetters(context(), { sale_ids: [id], stamps: ["5: 3"], set_postage: true });
      assert.equal(await review(id), true);
      assert.deepEqual(await postage(id), ["15.00", "PLN"]);
    });

    it("sets the warning and the stamps on a letter, and reads both", async () => {
      assert.deepEqual(await setWarning(context(), { weeks: 6 }), { weeks: 6, mostStampsOnLetter: 5 });
      assert.deepEqual(await setWarning(context(), { most_stamps_on_letter: 3 }), { weeks: 6, mostStampsOnLetter: 3 });
      assert.deepEqual((await listStamps(context(), {})).warning, { weeks: 6, mostStampsOnLetter: 3 });
      await assert.rejects(setWarning(context(), {}), (e) => e instanceof ApiError);
      await assert.rejects(setWarning(context(), { most_stamps_on_letter: 21 }), (e) => e instanceof ApiError);
      await assert.rejects(setWarning(context(), { weeks: 5 }), (e) => e instanceof ApiError);
    });
  });
});
