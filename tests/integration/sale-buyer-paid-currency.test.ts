import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import {
  getSaleDetail,
  updateSaleAmount,
  updateSaleBuyerPaidTotal,
  updateSaleHeader,
} from "../../src/lib/sales/sale-core";
import { listSalesPaginated } from "../../src/lib/sales/sale-list";

// The total the buyer paid, in the currency it was paid in (#2888; the owner's decision of
// 2026-12-08): an offer priced in EUR on Colnect paid by a transfer in PLN. The net proceeds are the
// payment as it arrived — exact when it is the base currency — and handling is derived through the
// two frozen rates, the exchange difference carried rather than flagged.
//
// The collection's base is PLN; the rate snapshot says 1 EUR = 4 PLN = 1.25 USD, and each sale in
// EUR has 4 frozen as its rate, so every figure below is exact.

const TS = Date.now();

describe("total paid by the buyer in another currency (#2888)", () => {
  let userId: string;
  let collectionId: string;
  let platformId: string;
  let nextNo = 1;

  before(async () => {
    userId = `test-user-paidccy-${TS}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Paid currency",
        email: `${userId}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-paidccy-${TS}`, name: "Paid currency", baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    platformId = (await prisma.platform.create({ data: { collectionId, name: "Colnect" } })).id;
    await prisma.exchangeRate.createMany({
      data: [
        { collectionId, fromCurrency: "EUR", toCurrency: "EUR", rate: 1, fetchedAt: new Date() },
        { collectionId, fromCurrency: "EUR", toCurrency: "PLN", rate: 4, fetchedAt: new Date() },
        { collectionId, fromCurrency: "EUR", toCurrency: "USD", rate: 1.25, fetchedAt: new Date() },
      ],
    });
  });

  after(async () => {
    await prisma.saleLine.deleteMany({ where: { sale: { collectionId } } });
    await prisma.saleStatusEvent.deleteMany({ where: { sale: { collectionId } } });
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.offerSet.deleteMany({ where: { offer: { collectionId } } });
    await prisma.offer.deleteMany({ where: { collectionId } });
    await prisma.exchangeRate.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  /** A sale in EUR, frozen at 4 PLN, with one sold set at `price`. */
  async function sale(price: string, extra: { commission?: string } = {}) {
    const no = nextNo++;
    const offer = await prisma.offer.create({
      data: { collectionId, offerNo: no, platformId, currency: "EUR", price },
    });
    const offerSet = await prisma.offerSet.create({ data: { offerId: offer.id } });
    const row = await prisma.sale.create({
      data: {
        collectionId,
        saleNo: no,
        platformId,
        soldAt: new Date("2026-12-01"),
        currency: "EUR",
        fxRateToBase: 4,
        commission: extra.commission ?? null,
      },
    });
    await prisma.saleLine.create({ data: { saleId: row.id, offerId: offer.id, offerSetId: offerSet.id, price } });
    return row.id;
  }

  async function columns(saleId: string) {
    return prisma.sale.findUniqueOrThrow({
      where: { id: saleId },
      select: { buyerPaidTotal: true, buyerPaidCurrency: true, buyerPaidFxRateToBase: true, buyerHandling: true },
    });
  }

  it("takes a payment in the base currency as the net, exactly, and derives handling through the rate", async () => {
    const saleId = await sale("11.80");
    await updateSaleBuyerPaidTotal(userId, collectionId, saleId, "52.00", "PLN");

    const stored = await columns(saleId);
    assert.equal(stored.buyerPaidCurrency, "PLN");
    // The base needs no rate of its own.
    assert.equal(stored.buyerPaidFxRateToBase, null);

    const detail = (await getSaleDetail(userId, collectionId, saleId))!;
    assert.equal(detail.buyerPaidTotal, "52.00");
    assert.equal(detail.buyerPaidCurrency, "PLN");
    assert.equal(detail.buyerPaidBase, "52.00");
    assert.equal(detail.buyerHandlingApprox, true);
    // 52 PLN / 4 = 13.00 EUR, less the 11.80 offer price.
    assert.equal(detail.buyerHandling, "1.20");
    assert.equal(detail.totalBelowGross, false);
    assert.equal(detail.netProceeds, "52.00");
    assert.equal(detail.lines[0].netBase, "52.00");

    const list = await listSalesPaginated(userId, collectionId, {});
    assert.equal(list.items.find((s) => s.id === saleId)!.netProceeds, "52.00");
  });

  it("carries a payment short of the offer prices at the frozen rate as the exchange difference", async () => {
    const saleId = await sale("11.80", { commission: "1.00" });
    await updateSaleBuyerPaidTotal(userId, collectionId, saleId, "46.00", "PLN");

    const detail = (await getSaleDetail(userId, collectionId, saleId))!;
    // 46 PLN / 4 = 11.50 EUR: 0.30 short, shown as it is rather than as an error.
    assert.equal(detail.buyerHandling, "-0.30");
    assert.equal(detail.totalBelowGross, false);
    // What arrived, less the commission at the sale's rate.
    assert.equal(detail.netProceeds, "42.00");
    assert.equal(detail.lines[0].netBase, "42.00");
  });

  it("freezes the rate of a third currency and converts through it", async () => {
    const saleId = await sale("11.80");
    await updateSaleBuyerPaidTotal(userId, collectionId, saleId, "16.00", "USD");

    const stored = await columns(saleId);
    assert.equal(stored.buyerPaidCurrency, "USD");
    assert.equal(Number(stored.buyerPaidFxRateToBase), 3.2);

    const detail = (await getSaleDetail(userId, collectionId, saleId))!;
    assert.equal(detail.buyerPaidBase, "51.20");
    assert.equal(detail.netProceeds, "51.20");
    // 51.20 PLN / 4 = 12.80 EUR, less 11.80.
    assert.equal(detail.buyerHandling, "1.00");
  });

  it("stores the sale's own currency as none, reading exactly as before", async () => {
    const saleId = await sale("11.80");
    await updateSaleBuyerPaidTotal(userId, collectionId, saleId, "52.00", "PLN");
    await updateSaleBuyerPaidTotal(userId, collectionId, saleId, "13.77", "EUR");

    const stored = await columns(saleId);
    assert.equal(stored.buyerPaidCurrency, null);
    assert.equal(stored.buyerPaidFxRateToBase, null);

    const detail = (await getSaleDetail(userId, collectionId, saleId))!;
    assert.equal(detail.buyerPaidCurrency, "EUR");
    assert.equal(detail.buyerHandlingApprox, false);
    assert.equal(detail.buyerHandling, "1.97");
    assert.equal(detail.netProceeds, "55.08");

    // The in-place amount write without a currency is the sale's currency too.
    await updateSaleBuyerPaidTotal(userId, collectionId, saleId, "52.00", "PLN");
    await updateSaleAmount(userId, collectionId, saleId, "buyerPaidTotal", "14.00");
    assert.equal((await columns(saleId)).buyerPaidCurrency, null);
  });

  it("clears the currency with the total when handling becomes the anchor", async () => {
    const saleId = await sale("11.80");
    await updateSaleBuyerPaidTotal(userId, collectionId, saleId, "52.00", "PLN");
    await updateSaleAmount(userId, collectionId, saleId, "buyerHandling", "2.00");

    const stored = await columns(saleId);
    assert.equal(stored.buyerPaidTotal, null);
    assert.equal(stored.buyerPaidCurrency, null);
    assert.equal(Number(stored.buyerHandling), 2);
    assert.equal((await getSaleDetail(userId, collectionId, saleId))!.buyerPaidCurrency, null);
  });

  it("records the currency from the sale header form", async () => {
    const saleId = await sale("11.80");
    await updateSaleHeader(userId, collectionId, saleId, {
      platformId,
      buyerId: null,
      externalRef: null,
      transactionUrl: null,
      soldAt: new Date("2026-12-01"),
      currency: "EUR",
      buyerHandling: null,
      buyerPaidTotal: "52.00",
      buyerPaidCurrency: "PLN",
      commission: null,
    });
    assert.equal((await columns(saleId)).buyerPaidCurrency, "PLN");
    assert.equal((await getSaleDetail(userId, collectionId, saleId))!.netProceeds, "52.00");
  });
});
