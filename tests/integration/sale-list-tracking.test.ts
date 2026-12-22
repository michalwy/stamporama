import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createCarrier, getCarriers } from "../../src/lib/carriers";
import { createSale, getSaleDetail, updateSaleShipment } from "../../src/lib/sales/sale-core";
import { listSalesPaginated } from "../../src/lib/sales/sale-list";

// The Sales list row's tracking chip (#3001): the row carries the parcel's tracking link off the same
// carrier in force the sale's own screen reads (#491) — and nothing when no link can be built.

describe("the Sales list's tracking link (#3001)", () => {
  let userId: string;
  let collectionId: string;
  let platformId: string;
  let trackedId: string;
  let untrackedId: string;

  async function sale(): Promise<string> {
    return createSale(userId, collectionId, {
      platformId,
      buyerId: null,
      externalRef: null,
      transactionUrl: null,
      soldAt: new Date("2026-12-01"),
      currency: "PLN",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
    });
  }

  const row = async (saleId: string) =>
    (await listSalesPaginated(userId, collectionId)).items.find((s) => s.id === saleId)!;

  before(async () => {
    const ts = Date.now();
    userId = `test-user-sale-list-tracking-${ts}`;
    await prisma.user.create({
      data: { id: userId, name: userId, email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-sale-list-tracking-${ts}`, name: "Tracking", baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    platformId = (
      await prisma.platform.create({ data: { collectionId, name: "Colnect", platformCurrency: "PLN" } })
    ).id;
    await createCarrier(userId, collectionId, {
      name: "Tracked Post",
      trackingUrlTemplate: "https://track.example.com/?n={code}",
    });
    await createCarrier(userId, collectionId, { name: "Plain Post", trackingUrlTemplate: null });
    const carriers = await getCarriers(userId, collectionId);
    trackedId = carriers.find((c) => c.name === "Tracked Post")!.id;
    untrackedId = carriers.find((c) => c.name === "Plain Post")!.id;
  });

  after(async () => {
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("carries the link the sale's own screen draws when the carrier has a tracking address", async () => {
    const saleId = await sale();
    await updateSaleShipment(userId, collectionId, saleId, { carrierId: trackedId, trackingCode: "RR 123/PL" });
    const r = await row(saleId);
    const detail = (await getSaleDetail(userId, collectionId, saleId))!;
    assert.equal(r.trackingUrl, "https://track.example.com/?n=RR%20123%2FPL");
    assert.equal(r.trackingUrl, detail.trackingUrl);
    assert.equal(r.trackingCode, "RR 123/PL");
    assert.equal(r.carrierName, "Tracked Post");
  });

  it("has no link without a tracking number", async () => {
    const saleId = await sale();
    await updateSaleShipment(userId, collectionId, saleId, { carrierId: trackedId, trackingCode: null });
    const r = await row(saleId);
    assert.equal(r.trackingUrl, null);
    assert.equal(r.trackingCode, null);
  });

  it("has no link when the carrier has no tracking address", async () => {
    const saleId = await sale();
    await updateSaleShipment(userId, collectionId, saleId, { carrierId: untrackedId, trackingCode: "PL999" });
    const r = await row(saleId);
    assert.equal(r.trackingUrl, null);
    assert.equal(r.trackingCode, "PL999");
    assert.equal(r.carrierName, "Plain Post");
  });

  it("has no link with neither carrier nor number", async () => {
    const r = await row(await sale());
    assert.equal(r.trackingUrl, null);
    assert.equal(r.carrierName, null);
  });
});
