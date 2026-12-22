import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { closeLot, createLot, getPurchaseDetail, intakeStamps } from "../../src/lib/lots";
import { createPurchase, getLotReturn, getPurchaseReturn } from "../../src/lib/purchases";
import { getHoldingsValuation } from "../../src/lib/holdings/value-summaries";
import { getItemListItem, listItemsPaginated } from "../../src/lib/holdings/copy-list";
import { getLotIntakeSummary, getPurchaseIntakeSummary } from "../../src/lib/intake/intake-copies";
import { getStampPurchaseCosts } from "../../src/lib/purchase-costs";
import { estimateCopyCost } from "../../src/lib/purchase-allocation";
import { addOfferSet } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import { getOfferDetail } from "../../src/lib/offers/detail";
import { buildLotProposal } from "../../src/lib/lot-builder";

// What a copy on a still-open lot is estimated to cost, read for the screens outside its purchase
// order (#1696): the copy's own page and the copies list (`ItemListItem.costEstimate`), and the
// Valuation dialog's *What I paid*. The arithmetic has its unit test; what this covers is that the
// figure read here is **the purchase order's own** — its pool off the purchase detail, its
// denominator off the lot summary — and that the gaps and the frozen side stay apart.
//
// One order, 4 EUR shipping over two lots by price (9 : 3 → 3 : 1):
//  - **open**, pool 12: a 2 EUR copy (→ 4.00), a 4 EUR copy (→ 8.00), an unpriced copy (no
//    catalogue value) and a 2 EUR copy that never arrived (out of the split);
//  - **closed**, pool 4: a 2 EUR and a 4 EUR copy, frozen at 1.33 and 2.67.

const TS = Date.now();

describe("an open lot's copy shows its estimated cost (#1696)", () => {
  let userId: string;
  let collectionId: string;
  let purchaseId: string;
  let openLotId: string;
  let cheapStampId: string;
  let cheapId: string;
  let dearId: string;
  let unpricedId: string;
  let lostId: string;
  let closedCheapId: string;

  before(async () => {
    userId = `test-user-costest-${TS}`;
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
        data: { slug: `col-costest-${TS}`, name: "Cost estimate", baseCurrency: "EUR", ownerId: userId },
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
    const conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
      })
    ).id;
    const stamp = async (name: string, price: string | null) => {
      const id = (await prisma.stamp.create({ data: { collectionId, name } })).id;
      await prisma.stampCollectionArea.create({
        data: { stampId: id, collectionAreaId: area.id, isPrimary: true },
      });
      if (price) {
        await prisma.stampCatalogPrice.create({
          data: {
            stampId: id,
            catalogEditionId: edition.id,
            conditionId,
            certificateStatusId: null,
            price,
            currency: "EUR",
          },
        });
      }
      return id;
    };
    cheapStampId = await stamp("Cheap", "2.00");
    const dearStampId = await stamp("Dear", "4.00");
    const unpricedStampId = await stamp("Unpriced", null);

    purchaseId = (
      await createPurchase(userId, collectionId, {
        purchasedAt: "2026-09-01",
        currency: "EUR",
        shippingCost: 4,
        status: "arrived",
      })
    ).id;
    const intake = async (lotId: string, stampId: string) =>
      (await intakeStamps(userId, collectionId, { lotId }, { stampId, conditionId }))[0].itemId;

    openLotId = await createLot(userId, collectionId, purchaseId, 9, null);
    cheapId = await intake(openLotId, cheapStampId);
    dearId = await intake(openLotId, dearStampId);
    unpricedId = await intake(openLotId, unpricedStampId);
    lostId = await intake(openLotId, cheapStampId);
    await prisma.item.update({ where: { id: lostId }, data: { deliveryState: "not_delivered" } });

    const closedLotId = await createLot(userId, collectionId, purchaseId, 3, null);
    closedCheapId = await intake(closedLotId, cheapStampId);
    await intake(closedLotId, dearStampId);
    assert.equal((await closeLot(userId, collectionId, closedLotId)).ok, true);
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  async function listed(ids: string[]) {
    const { items } = await listItemsPaginated(userId, collectionId, { ids, pageSize: ids.length });
    return new Map(items.map((i) => [i.id, i]));
  }

  it("is the figure the purchase order shows for the same copy", async () => {
    // The purchase order's own reading: the lot's pool off the detail, its denominator off the
    // summary, and each copy's weight off its row.
    const detail = await getPurchaseDetail(userId, collectionId, purchaseId);
    const lot = detail!.lots.find((l) => l.id === openLotId)!;
    assert.equal(lot.poolBase, "12.00");
    const summary = await getLotIntakeSummary(userId, collectionId, openLotId);
    assert.equal(summary.estimateWeightBase, 6);

    const items = await listed([cheapId, dearId]);
    for (const id of [cheapId, dearId]) {
      const item = items.get(id)!;
      const order: number | null = estimateCopyCost(
        { deliveryState: item.deliveryState, weight: item.value.baseAmount },
        Number(lot.poolBase),
        summary.estimateWeightBase
      ).amount;
      assert.equal(item.costEstimate, order!.toFixed(2));
    }
    assert.equal(items.get(cheapId)!.costEstimate, "4.00");
    assert.equal(items.get(dearId)!.costEstimate, "8.00");
    assert.equal(items.get(cheapId)!.costBasis, null);
  });

  it("reaches the copy's own page", async () => {
    const item = await getItemListItem(userId, collectionId, dearId);
    assert.equal(item.costEstimate, "8.00");
    assert.equal(item.costEstimateGap, null);
  });

  it("says why a pending copy has none", async () => {
    const items = await listed([unpricedId, lostId]);
    assert.equal(items.get(unpricedId)!.costEstimate, null);
    assert.equal(items.get(unpricedId)!.costEstimateGap, "no_catalog_value");
    assert.equal(items.get(lostId)!.costEstimate, null);
    assert.equal(items.get(lostId)!.costEstimateGap, "not_delivered");
  });

  it("is absent once the cost basis is frozen", async () => {
    const item = (await listed([closedCheapId])).get(closedCheapId)!;
    assert.equal(item.costBasis, "1.33");
    assert.equal(item.costEstimate, null);
    assert.equal(item.costEstimateGap, null);
  });

  it("sits beside What I paid's pending count, never in its average", async () => {
    const costs = await getStampPurchaseCosts(userId, collectionId, cheapStampId);
    assert.equal(costs.cells.length, 1);
    const [cell] = costs.cells;
    // The frozen 1.33 alone is the average; the open lot's 4.00 is the pending estimate. The copy
    // that never arrived is not held, so it is in neither.
    assert.equal(cell.average, "1.33");
    assert.equal(cell.knownCount, 1);
    assert.equal(cell.pendingCount, 1);
    assert.equal(cell.pendingEstimate, "4.00");
    assert.equal(cell.pendingEstimatedCount, 1);
  });

  it("is counted into the purchase order's own summary, beside the frozen sum (#1881)", async () => {
    // The order: the closed lot's 1.33 + 2.67 frozen, the open lot's 4.00 + 8.00 estimated, and the
    // unpriced copy pending with no estimate. The copy that never arrived is a write-off.
    const order = (await getPurchaseIntakeSummary(userId, collectionId, purchaseId)).holdings;
    assert.equal(order.cost.totalCostBasis, "4.00");
    assert.equal(order.cost.knownCount, 2);
    assert.equal(order.cost.pendingCount, 3);
    assert.deepEqual(order.cost.estimated, { count: 2, amount: "12.00" });
    assert.deepEqual(order.writeOff.cost.estimated, { count: 0, amount: "0.00" });
    assert.equal(order.writeOff.cost.pendingCount, 1);

    const lot = (await getLotIntakeSummary(userId, collectionId, openLotId)).holdings;
    assert.equal(lot.cost.knownCount, 0);
    assert.deepEqual(lot.cost.estimated, { count: 2, amount: "12.00" });

    // The Copies list reads no estimates: its purchase cost keeps these copies pending.
    const copies = await getHoldingsValuation(userId, collectionId);
    assert.equal(copies.cost.estimated, undefined);
  });

  it("is counted into what the order and the lot have returned (#1881)", async () => {
    const order = await getPurchaseReturn(userId, collectionId, purchaseId);
    assert.equal(order.spent.totalCostBasis, "4.00");
    assert.deepEqual(order.spent.estimated, { count: 2, amount: "12.00" });
    // Nothing has sold: the whole of the frozen and estimated cost is the net return so far.
    assert.equal(order.netReturn, "-16.00");
    assert.equal(order.netReturnPercent, -100);

    const lot = await getLotReturn(userId, collectionId, openLotId);
    assert.deepEqual(lot.spent.estimated, { count: 2, amount: "12.00" });
    assert.equal(lot.netReturn, "-12.00");
  });

  it("is counted into an offer's COST, marked, while its holdings keep it pending (#1736)", async () => {
    const platformId = (
      await prisma.platform.create({ data: { collectionId, name: "Delcampe" } })
    ).id;
    const offerId = await createOffer(userId, collectionId, {
      platformId,
      url: null,
      price: "5.00",
      currency: "EUR",
      listingDate: null,
    });
    // A pending copy beside a frozen one, and a pending copy beside one with no estimate.
    await addOfferSet(userId, collectionId, offerId, [cheapId, closedCheapId]);
    await addOfferSet(userId, collectionId, offerId, [dearId, unpricedId]);
    const detail = (await getOfferDetail(userId, collectionId, offerId))!;
    const [mixed, partial] = detail.sets;

    assert.equal(mixed.cost.amount, "5.33");
    assert.equal(mixed.cost.knownCount, 1);
    assert.equal(mixed.cost.estimatedCount, 1);
    assert.equal(mixed.cost.estimated, true);
    // The holdings figure is untouched: the open lot's copy is still pending there.
    assert.equal(mixed.holdings.cost.totalCostBasis, "1.33");
    assert.equal(mixed.holdings.cost.pendingCount, 1);

    assert.equal(partial.cost.amount, "8.00");
    assert.equal(partial.cost.estimatedCount, 1);
    assert.equal(partial.cost.unestimated.length, 1);
    assert.equal(partial.cost.estimated, true);
    assert.equal(partial.holdings.cost.knownCount, 0);

    const t = detail.setsTotals;
    assert.equal(t.costTotal, "13.33");
    assert.equal(t.costKnownSets, 2);
    assert.equal(t.costEstimatedCount, 2);
    assert.equal(t.costUnestimated.length, 1);
    assert.equal(t.costEstimated, true);
  });

  it("is counted into the Lot builder's proposed lot the same way (#1743)", async () => {
    // A platform of its own, so the offer above does not keep these copies out of the pool; and the
    // pool takes only copies for sale and in hand, so every arrived copy is made both.
    const platformId = (
      await prisma.platform.create({ data: { collectionId, name: "Allegro" } })
    ).id;
    await prisma.item.updateMany({
      where: { collectionId, id: { not: lostId } },
      data: { forSale: true, deliveryState: "delivered" },
    });
    const proposal = await buildLotProposal(userId, collectionId, {
      criteria: {
        platformId,
        areaId: null,
        areaSubtree: true,
        yearFrom: null,
        yearTo: null,
        conditionIds: [],
        formatIds: [],
        issueFormatIds: [],
        maxCatalogValue: null,
        // A target past the pool takes the whole of it.
        countMin: 1000,
        countMax: null,
        valueMin: null,
        valueMax: null,
        series: "neutral",
        maxPerStamp: null,
        duplicates: "neutral",
        nameTemplate: null,
        descriptionTemplate: null,
        listingType: null,
        facebookGroupId: null,
      },
      seed: "seed-1",
      pinnedItemIds: [],
      rejectedItemIds: [],
    });
    assert.equal(proposal.plan.itemIds.length, 5);
    // The closed lot's 1.33 + 2.67 frozen, the open lot's 4.00 + 8.00 estimated, the unpriced copy
    // named for having no figure.
    assert.equal(proposal.cost.amount, "16.00");
    assert.equal(proposal.cost.knownCount, 2);
    assert.equal(proposal.cost.estimatedCount, 2);
    assert.equal(proposal.cost.unestimated.length, 1);
    assert.match(proposal.cost.unestimated[0], /Unpriced/);
    assert.equal(proposal.cost.estimated, true);
  });
});
