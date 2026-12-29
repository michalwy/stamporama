import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import { readEnvelopeSettings, saveEnvelopeSettings, saveEnvelopeTypeSettings } from "../../src/lib/envelope-settings";
import {
  createPackingSupply,
  createPurchaseSupplyLine,
  listPackingSupplies,
  listPackingSuppliesOnHand,
  renamePackingSupply,
} from "../../src/lib/packing-supplies";
import { cancelSale, createSale } from "../../src/lib/sales/sale-core";
import { readSuppliesOnSale, startPackingCard, takeSaleEnvelope } from "../../src/lib/sales/packing-cards";
import { createSaleSupplyLine, SaleSupplyShortError } from "../../src/lib/sale-supplies";

// Addressing envelopes (#3722): the settings, the size of an envelope, and the one envelope a sale uses
// however often it is printed. The buyer's address has no test here, because it never reaches the server.
// The sender's is made up.

const TS = Date.now();

describe("envelopes (#3722)", () => {
  let userId: string;
  let otherUserId: string;
  let collectionId: string;
  let otherCollectionId: string;
  let platformId: string;
  let purchaseNo = 1;

  before(async () => {
    const user = async (suffix: string) => {
      const id = `test-user-envelopes-${suffix}-${TS}`;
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
          data: { slug: `col-envelopes-${suffix}-${TS}`, name: suffix, baseCurrency: "EUR", homeMarket: "PL", ownerId },
        })
      ).id;
    collectionId = await collection(userId, "a");
    otherCollectionId = await collection(otherUserId, "b");
    platformId = (await prisma.platform.create({ data: { collectionId, name: "Delcampe" } })).id;
  });

  after(async () => {
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { id: { in: [collectionId, otherCollectionId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  async function envelope(onHand: number): Promise<string> {
    const id = await createPackingSupply(userId, collectionId, `C5 ${purchaseNo}`, { widthMm: 229, heightMm: 162 });
    const purchase = await prisma.purchase.create({
      data: { collectionId, purchaseNo: purchaseNo++, purchasedAt: new Date("2026-01-01"), currency: "EUR" },
    });
    if (onHand > 0) {
      await createPurchaseSupplyLine(userId, collectionId, purchase.id, { supplyId: id, quantity: onHand, price: onHand });
    }
    return id;
  }

  const sale = () =>
    createSale(userId, collectionId, {
      platformId,
      buyerId: null,
      soldAt: new Date("2026-02-01"),
      currency: "EUR",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
      externalRef: null,
      transactionUrl: null,
    });

  async function onHand(supplyId: string): Promise<number> {
    return (await listPackingSuppliesOnHand(userId, collectionId)).find((s) => s.id === supplyId)!.onHand;
  }

  describe("the settings", () => {
    beforeEach(() => prisma.envelopeSettings.deleteMany({ where: { collectionId } }));

    it("have a default each, the country from the home market", async () => {
      assert.deepEqual(await readEnvelopeSettings(userId, collectionId), {
        senderAddress: null,
        senderCountry: "PL",
        printSender: true,
        textSize: "normal",
        senderTextSize: "normal",
        countryInTwoLanguages: true,
        priorityMark: "service",
        recipientRightMm: 15,
        recipientBottomMm: 20,
        senderLeftMm: 10,
        senderTopMm: 10,
        priorityLeftMm: 10,
        priorityTopMm: 45,
        offsetXMm: 0,
        offsetYMm: 0,
        labelSheet: "8",
        usedLabels: [],
        types: [],
      });
    });

    it("of one size are only those it has of its own, and go back to the common ones (#3744)", async () => {
      await prisma.envelopeTypeSettings.deleteMany({ where: { collectionId } });
      const c5 = { widthMm: 229, heightMm: 162 };
      const types = async () => (await readEnvelopeSettings(userId, collectionId)).types;
      await saveEnvelopeTypeSettings(userId, collectionId, c5, { textSize: "large", recipientRightMm: 22.5 });
      await saveEnvelopeTypeSettings(userId, collectionId, { widthMm: 162, heightMm: 229 }, { printSender: false });
      assert.deepEqual(await types(), [{ ...c5, textSize: "large", recipientRightMm: 22.5, printSender: false }]);
      await saveEnvelopeTypeSettings(userId, collectionId, c5, { textSize: null, recipientRightMm: null });
      assert.deepEqual(await types(), [{ ...c5, printSender: false }]);
      await saveEnvelopeTypeSettings(userId, collectionId, c5, { printSender: null });
      assert.deepEqual(await types(), []);
      const refused = (size: typeof c5, change: object) =>
        assert.rejects(saveEnvelopeTypeSettings(userId, collectionId, size, change));
      await refused({ widthMm: 50, heightMm: 40 }, { textSize: "large" });
      await refused(c5, { textSize: "huge" });
      await refused(c5, { priorityMark: "sometimes" });
      await refused(c5, { priorityTopMm: 301 });
      await assert.rejects(saveEnvelopeTypeSettings(otherUserId, collectionId, c5, { textSize: "large" }));
    });

    it("keep what a change does not name", async () => {
      await saveEnvelopeSettings(userId, collectionId, { senderAddress: " Jan Przykładowy\nul. Przykładowa 5 ", offsetXMm: -1.25 });
      await saveEnvelopeSettings(userId, collectionId, { senderCountry: "DE", textSize: "large" });
      const saved = await readEnvelopeSettings(userId, collectionId);
      assert.equal(saved.senderAddress, "Jan Przykładowy\nul. Przykładowa 5");
      assert.equal(saved.senderCountry, "DE");
      assert.equal(saved.textSize, "large");
      assert.equal(saved.senderTextSize, "normal", "each address has its own (#3742)");
      await saveEnvelopeSettings(userId, collectionId, { senderTextSize: "largest" });
      const both = await readEnvelopeSettings(userId, collectionId);
      assert.deepEqual([both.textSize, both.senderTextSize], ["large", "largest"]);
      assert.equal(both.countryInTwoLanguages, true, "the database starts there too (#3744)");
      await saveEnvelopeSettings(userId, collectionId, { countryInTwoLanguages: false });
      assert.equal((await readEnvelopeSettings(userId, collectionId)).countryInTwoLanguages, false);
      assert.ok(Math.abs(saved.offsetXMm + 1.2) < 0.11);
      await saveEnvelopeSettings(userId, collectionId, { senderAddress: "  " });
      assert.equal((await readEnvelopeSettings(userId, collectionId)).senderAddress, null);
    });

    it("keep where the addresses stand, and start from the same places in the database (#3730)", async () => {
      await saveEnvelopeSettings(userId, collectionId, { textSize: "small" });
      const places = async () => {
        const s = await readEnvelopeSettings(userId, collectionId);
        return [s.recipientRightMm, s.recipientBottomMm, s.senderLeftMm, s.senderTopMm];
      };
      assert.deepEqual(await places(), [15, 20, 10, 10]);
      await saveEnvelopeSettings(userId, collectionId, { recipientRightMm: 12.5, recipientBottomMm: 18, senderLeftMm: 0 });
      assert.deepEqual(await places(), [12.5, 18, 0, 10]);
    });

    it("start another sheet of labels empty", async () => {
      await saveEnvelopeSettings(userId, collectionId, { usedLabels: [3, 1, 3, 0, 99] });
      assert.deepEqual((await readEnvelopeSettings(userId, collectionId)).usedLabels, [1, 3]);
      await saveEnvelopeSettings(userId, collectionId, { labelSheet: "10" });
      assert.deepEqual((await readEnvelopeSettings(userId, collectionId)).usedLabels, []);
    });

    it("refuse what is not on their lists, and a correction that is none", async () => {
      const refused = (change: object) => assert.rejects(saveEnvelopeSettings(userId, collectionId, change));
      await refused({ senderCountry: "ZZ" });
      await refused({ textSize: "huge" });
      await refused({ senderTextSize: "huge" });
      await refused({ labelSheet: "7" });
      await refused({ offsetYMm: 51 });
      await refused({ offsetYMm: Number.NaN });
      await refused({ recipientRightMm: -1 });
      await refused({ senderTopMm: 301 });
      await refused({ recipientBottomMm: Number.NaN });
      await refused({ senderAddress: "x".repeat(501) });
    });

    it("are the owner's alone", async () => {
      await assert.rejects(readEnvelopeSettings(otherUserId, collectionId));
      await assert.rejects(saveEnvelopeSettings(otherUserId, collectionId, { senderAddress: "Theirs" }));
    });
  });

  describe("the size of a supply", () => {
    it("is saved the longer side across, kept by a rename that says nothing of it, and taken away", async () => {
      const id = await createPackingSupply(userId, collectionId, `Envelope ${TS}`, { widthMm: 120, heightMm: 176 });
      const read = async () => (await listPackingSupplies(userId, collectionId)).find((s) => s.id === id)!.envelope;
      assert.deepEqual(await read(), { widthMm: 176, heightMm: 120 });
      await renamePackingSupply(userId, collectionId, id, `Mailer ${TS}`);
      assert.deepEqual(await read(), { widthMm: 176, heightMm: 120 });
      await assert.rejects(renamePackingSupply(userId, collectionId, id, `Mailer ${TS}`, { widthMm: 20, heightMm: 10 }));
      await renamePackingSupply(userId, collectionId, id, `Mailer ${TS}`, null);
      assert.equal(await read(), null);
    });
  });

  describe("the envelope of a sale", () => {
    it("is taken once, however often it is printed", async () => {
      const [supplyId, saleId] = [await envelope(5), await sale()];
      assert.deepEqual(await readSuppliesOnSale(userId, collectionId, saleId), []);
      assert.equal(await takeSaleEnvelope(userId, collectionId, saleId, supplyId), true);
      assert.equal(await takeSaleEnvelope(userId, collectionId, saleId, supplyId), false);
      assert.equal(await onHand(supplyId), 4);
      assert.deepEqual(await readSuppliesOnSale(userId, collectionId, saleId), [supplyId]);
    });

    it("is the one the sale has already", async () => {
      const [supplyId, saleId] = [await envelope(5), await sale()];
      await createSaleSupplyLine(userId, collectionId, saleId, { supplyId, quantity: 1 });
      assert.equal(await takeSaleEnvelope(userId, collectionId, saleId, supplyId), false);
      assert.equal(await onHand(supplyId), 4);
    });

    it("is another one than a packing card of the same supply", async () => {
      const [supplyId, saleId] = [await envelope(5), await sale()];
      await startPackingCard(userId, collectionId, saleId, { supplyId });
      assert.deepEqual(await readSuppliesOnSale(userId, collectionId, saleId), []);
      assert.equal(await takeSaleEnvelope(userId, collectionId, saleId, supplyId), true);
      assert.equal(await onHand(supplyId), 3);
    });

    it("is refused where there is none, where the sale is cancelled, and to anybody else", async () => {
      const [supplyId, saleId] = [await envelope(0), await sale()];
      await assert.rejects(takeSaleEnvelope(userId, collectionId, saleId, supplyId), SaleSupplyShortError);
      const some = await envelope(1);
      await assert.rejects(takeSaleEnvelope(otherUserId, collectionId, saleId, some));
      await assert.rejects(takeSaleEnvelope(otherUserId, otherCollectionId, saleId, some));
      assert.deepEqual(await readSuppliesOnSale(otherUserId, collectionId, saleId), []);
      await cancelSale(userId, collectionId, saleId, { reason: null, offerOutcomes: {} });
      await assert.rejects(takeSaleEnvelope(userId, collectionId, saleId, some));
      assert.equal(await onHand(some), 1);
    });
  });
});
