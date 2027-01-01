import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import { createLot, intakeStamps } from "../../src/lib/lots";
import { createPurchase } from "../../src/lib/purchases";
import { valuateItemsByIds, valuateLotItems } from "../../src/lib/item-valuation";

// What the copies of a lot are worth, read as the cost estimate reads them (#3772): a whole lot at
// once, each stamp with its prices in the conditions its copies are in and no others. The rule has
// its unit tests; what this covers is that leaving the other prices out changes no figure — so every
// stamp here is held, or could be, in two conditions whose prices are far apart.

const TS = Date.now();

describe("the copies of a lot and what they are worth (#3772)", () => {
  let userId: string;
  let collectionId: string;
  let usedId: string;
  let mintId: string;
  let lotId: string;
  let otherLotId: string;
  const stamps: Record<string, string> = {};
  const copies: Record<string, string> = {};

  before(async () => {
    userId = `test-user-lotval-${TS}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test ${userId}`,
        email: `${userId}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-lotval-${TS}`, name: "Lot", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const vendor = await prisma.catalogVendor.create({
      data: { collectionId, name: "Michel", abbreviation: "Mi" },
    });
    const catalogName = await prisma.catalogName.create({
      data: { vendorId: vendor.id, name: "Michel Katalog", currency: "EUR" },
    });
    const edition = await prisma.catalogEdition.create({
      data: { catalogNameId: catalogName.id, year: 2024 },
    });
    const area = await prisma.collectionArea.create({
      data: { collectionId, name: "Poland", primaryCatalogNameId: catalogName.id },
    });
    const condition = async (name: string, abbreviation: string, sortOrder: number) =>
      (await prisma.stampCondition.create({ data: { collectionId, name, abbreviation, sortOrder } })).id;
    usedId = await condition("Used", "U", 0);
    mintId = await condition("Mint", "M", 1);
    const variant = await prisma.stampSubtype.create({
      data: { collectionId, name: "Variant", actsAsVariant: true, isDefault: true, sortOrder: 0 },
    });

    const stamp = async (
      name: string,
      prices: { used?: string; mint?: string },
      parent?: string
    ) => {
      const { id } = await prisma.stamp.create({
        data: {
          collectionId,
          name,
          parentId: parent ? stamps[parent] : null,
          subtypeId: parent ? variant.id : null,
        },
      });
      stamps[name] = id;
      await prisma.stampCollectionArea.create({
        data: { stampId: id, collectionAreaId: area.id, isPrimary: true },
      });
      for (const [conditionId, price] of [
        [usedId, prices.used],
        [mintId, prices.mint],
      ] as const) {
        if (price === undefined) continue;
        await prisma.stampCatalogPrice.create({
          data: { stampId: id, catalogEditionId: edition.id, conditionId, price, currency: "EUR" },
        });
      }
    };
    await stamp("plain", { used: "2.00", mint: "50.00" });
    await stamp("mint only", { mint: "9.00" });
    await stamp("umbrella", {});
    await stamp("variant a", { used: "3.00", mint: "70.00" }, "umbrella");
    await stamp("variant b", { used: "4.00", mint: "60.00" }, "umbrella");

    const purchase = await createPurchase(userId, collectionId, {
      purchasedAt: "2026-09-01",
      currency: "EUR",
      status: "arrived",
    });
    lotId = await createLot(userId, collectionId, purchase.id, 9, null);
    otherLotId = await createLot(userId, collectionId, purchase.id, 1, null);
    const intake = async (name: string, stampName: string, conditionId: string, lot = lotId) => {
      const [{ itemId }] = await intakeStamps(
        userId,
        collectionId,
        { lotId: lot },
        { stampId: stamps[stampName], conditionId }
      );
      copies[name] = itemId;
    };
    await intake("used", "plain", usedId);
    await intake("mint", "plain", mintId);
    await intake("unpriced", "mint only", usedId);
    await intake("umbrella used", "umbrella", usedId);
    await intake("umbrella mint", "umbrella", mintId);
    await intake("one of two", "plain", mintId);
    await intake("adjusted", "plain", usedId);
    await intake("lost", "plain", usedId);
    await intake("other lot", "plain", mintId, otherLotId);
    await prisma.itemCandidate.createMany({
      data: ["plain", "mint only"].map((name) => ({
        itemId: copies["one of two"],
        stampId: stamps[name],
      })),
    });
    await prisma.item.update({
      where: { id: copies["adjusted"] },
      data: { valueModifierAmount: "1.25", valueModifierNote: "Plate flaw", faultReductionPercent: 20 },
    });
    await prisma.item.update({
      where: { id: copies["lost"] },
      data: { deliveryState: "not_delivered" },
    });
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  const expected: Record<string, number | null> = {
    used: 2,
    mint: 50,
    // Priced in another condition only, which is never a figure for this one.
    unpriced: null,
    // An unidentified variant is worth its cheapest one in the copy's own condition.
    "umbrella used": 3,
    "umbrella mint": 60,
    // The lowest of the two stamps it might be.
    "one of two": 9,
    // (2.00 + 1.25) less a fifth.
    adjusted: 2.6,
    lost: 2,
  };

  it("values each copy in its own condition", async () => {
    const lots = await valuateLotItems(collectionId, [lotId]);
    assert.deepEqual([...lots.keys()], [lotId]);
    const byId = new Map(lots.get(lotId)!.map((copy) => [copy.id, copy]));
    assert.equal(byId.size, Object.keys(expected).length);
    for (const [name, amount] of Object.entries(expected)) {
      assert.equal(byId.get(copies[name])!.value.baseAmount, amount, name);
    }
    assert.equal(byId.get(copies.lost)!.deliveryState, "not_delivered");
  });

  it("keeps lots apart, and names one with no copies", async () => {
    const empty = await prisma.purchaseLot.create({
      data: { purchaseId: (await prisma.purchaseLot.findUniqueOrThrow({ where: { id: lotId } })).purchaseId, price: 1 },
    });
    const lots = await valuateLotItems(collectionId, [lotId, otherLotId, empty.id]);
    assert.equal(lots.get(lotId)!.length, Object.keys(expected).length);
    assert.deepEqual(
      lots.get(otherLotId)!.map((copy) => [copy.id, copy.value.baseAmount]),
      [[copies["other lot"], 50]]
    );
    assert.deepEqual(lots.get(empty.id), []);
  });

  it("gives the figure the same copies have when asked for by id", async () => {
    const ids = Object.keys(expected).map((name) => copies[name]);
    const byId = await valuateItemsByIds(collectionId, ids);
    for (const copy of (await valuateLotItems(collectionId, [lotId])).get(lotId)!) {
      assert.deepEqual(copy.value, byId.get(copy.id));
    }
  });
});
