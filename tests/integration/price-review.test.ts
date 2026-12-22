import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { addOfferSet } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import { patchOffer } from "../../src/lib/offers/update";
import { listPreparingOffers } from "../../src/lib/offers/prepare";
import { setColnectConditionMapping } from "../../src/lib/colnect";
import { recordColnectMarketRead } from "../../src/lib/colnect-market";
import {
  applyPricingStrategy,
  createPricingStrategy,
  readOfferPricingFacts,
  reviewOfferPrices,
  updatePricingStrategy,
} from "../../src/lib/pricing-strategies";
import { markOffersPriceReviewed } from "../../src/lib/price-review-store";
import { getDashboardSection } from "../../src/lib/dashboard";
import { starterPricingStrategy } from "../../src/lib/pricing-strategy";

// Price review of live Colnect offers (#3046) against a real database: the dates a price write
// stamps, the strategy it remembers, which live offers the Listing *Price review* tab holds, and what
// *Review prices* writes — an update only when significant, otherwise the review recorded.

const DAY = 24 * 60 * 60 * 1000;
const cents = (amount: string) => Math.round(Number(amount) * 100);
const money = (c: number) => (c / 100).toFixed(2);

describe("price review of live Colnect offers (#3046)", () => {
  let userId: string;
  let collectionId: string;
  let colnectId: string;
  let copy: string;
  let strategyId: string;
  /** What the strategy gives against a Colnect market whose lowest other seller asks `lowest`. */
  let lowest: string;
  let undercut: string;

  const listing = (amount: string) => ({
    saleCode: `s-${amount}-${Math.random()}`,
    grade: "4",
    gradeLabel: "U - Used",
    amount,
    currency: "EUR",
    originalPrice: null,
    seller: "someone",
    note: null,
  });
  const read = (amount: string) => ({
    signedInAs: "me",
    items: [{ colnectId: "101", offers: [listing(amount)], lots: 1, unreadable: 0, pages: 1, truncated: false }],
  });

  async function offer(state: "preparing" | "ready" | "active" | "paused", price: string, setDaysAgo: number) {
    const offerId = await createOffer(userId, collectionId, {
      platformId: colnectId,
      url: null,
      price,
      currency: "EUR",
      listingDate: null,
    });
    await addOfferSet(userId, collectionId, offerId, [copy]);
    await prisma.offer.update({
      where: { id: offerId },
      data: { state, priceSetAt: new Date(Date.now() - setDaysAgo * DAY) },
    });
    return offerId;
  }

  const row = (offerId: string) =>
    prisma.offer.findUniqueOrThrow({
      where: { id: offerId },
      select: {
        price: true,
        priceSetAt: true,
        priceReviewedAt: true,
        pricingStrategyId: true,
        listingContentChangedAt: true,
      },
    });

  const reviewTab = async (review: NonNullable<Parameters<typeof listPreparingOffers>[2]>["review"] = {}) =>
    listPreparingOffers(userId, collectionId, { review });

  before(async () => {
    const ts = Date.now();
    userId = `test-user-price-review-${ts}`;
    await prisma.user.create({
      data: { id: userId, name: "Test User", email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-price-review-${ts}`, name: `Price review ${ts}`, baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    colnectId = (
      await prisma.platform.create({
        data: { collectionId, name: "Colnect", platformModule: "colnect", platformCurrency: "EUR", minimumPrice: "0.05" },
      })
    ).id;
    const vendor = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const catalogName = await prisma.catalogName.create({ data: { vendorId: vendor.id, name: "Michel Katalog", currency: "EUR" } });
    const edition = await prisma.catalogEdition.create({ data: { catalogNameId: catalogName.id, year: 2024 } });
    const areaId = (
      await prisma.collectionArea.create({ data: { collectionId, name: "Poland", primaryCatalogNameId: catalogName.id } })
    ).id;
    const usedId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;
    await setColnectConditionMapping(userId, collectionId, usedId, "4");
    const stamp = await prisma.stamp.create({
      data: { collectionId, name: "First", colnectId: "101", stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] } },
    });
    await prisma.stampCatalogPrice.create({
      data: { stampId: stamp.id, catalogEditionId: edition.id, conditionId: usedId, certificateStatusId: null, price: "30.00", currency: "EUR" },
    });
    copy = (await createItem(userId, collectionId, { stampId: stamp.id, conditionId: usedId, forSale: true })).id;
    strategyId = await createPricingStrategy(userId, collectionId, { name: "Undercut", doc: starterPricingStrategy() });

    // A market under the estimate, so the starter strategy undercuts it by a cent.
    const probe = await offer("ready", "0.00", 0);
    const [facts] = await readOfferPricingFacts(userId, collectionId, [probe]);
    lowest = money(cents(facts.facts.figures.estimated!) - 100);
    undercut = money(cents(lowest) - 1);
    await prisma.offer.delete({ where: { id: probe } });
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  describe("dating a price", () => {
    it("stamps a changed price, remembers the strategy that set it, and forgets it on a typed one", async () => {
      const id = await offer("ready", "0.00", 30);
      await recordColnectMarketRead(userId, collectionId, id, read(lowest));
      await applyPricingStrategy(userId, collectionId, strategyId, [{ offerId: id }]);
      const priced = await row(id);
      assert.equal(priced.price.toFixed(2), undercut);
      assert.equal(priced.pricingStrategyId, strategyId);
      assert.ok(Date.now() - priced.priceSetAt!.getTime() < 60_000);

      // The same figure again is no new price.
      await patchOffer(userId, collectionId, id, { price: undercut });
      assert.deepEqual((await row(id)).priceSetAt, priced.priceSetAt);
      assert.equal((await row(id)).pricingStrategyId, strategyId);

      await patchOffer(userId, collectionId, id, { price: "9.99" });
      const typed = await row(id);
      assert.equal(typed.pricingStrategyId, null);
      assert.ok(typed.priceSetAt!.getTime() >= priced.priceSetAt!.getTime());
    });

    it("dates a strategy's rules only when a save changes them", async () => {
      const at = async () =>
        (await prisma.pricingStrategy.findUniqueOrThrow({ where: { id: strategyId }, select: { definitionChangedAt: true } }))
          .definitionChangedAt;
      const doc = (await prisma.pricingStrategy.findUniqueOrThrow({ where: { id: strategyId }, select: { definition: true } }))
        .definition;
      const before = await at();
      await updatePricingStrategy(userId, collectionId, strategyId, { name: "Undercut (renamed)", doc });
      assert.deepEqual(await at(), before);
      await updatePricingStrategy(userId, collectionId, strategyId, { name: "Undercut", doc: starterPricingStrategy() });
      // starterPricingStrategy draws new block ids, so the document differs.
      assert.ok((await at()).getTime() > before.getTime());
    });
  });

  describe("the Price review tab", () => {
    let old: string;
    let paused: string;
    let recent: string;
    let preparing: string;

    before(async () => {
      old = await offer("active", "5.00", 40);
      paused = await offer("paused", "5.00", 40);
      recent = await offer("active", "5.00", 2);
      preparing = await offer("preparing", "5.00", 40);
    });

    it("holds nothing while the platform states no review period", async () => {
      const page = await reviewTab();
      assert.deepEqual(page.items, []);
      assert.equal(page.counts?.review, 0);
      const offers = await getDashboardSection(userId, collectionId, "offers");
      assert.equal(offers.groups.some((g) => g.id === "offers-price-review"), false);
    });

    it("holds the live offers whose period ran out, and counts them on every tab", async () => {
      await prisma.platform.update({ where: { id: colnectId }, data: { priceReviewDays: 30, priceReviewThresholdPct: "10" } });
      const page = await reviewTab();
      assert.deepEqual(new Set(page.items.map((o) => o.id)), new Set([old, paused]));
      assert.equal(page.counts?.review, 2);
      const due = page.items.find((o) => o.id === old)!;
      assert.equal(due.pricing.review?.reason, "period");
      assert.equal(due.pricing.review?.readFresh, false);
      assert.equal(due.pricing.thresholdPct, 10);
      assert.equal((await listPreparingOffers(userId, collectionId, {})).counts?.review, 2);
      assert.ok(!page.items.some((o) => o.id === preparing || o.id === recent));
    });

    it("adds an offer whose strategy was edited after its price, and filters by why and by read", async () => {
      await prisma.offer.update({ where: { id: recent }, data: { pricingStrategyId: strategyId } });
      await updatePricingStrategy(userId, collectionId, strategyId, { name: "Undercut", doc: starterPricingStrategy() });
      await recordColnectMarketRead(userId, collectionId, old, read(lowest));

      assert.deepEqual((await reviewTab({ reason: "strategy" })).items.map((o) => o.id), [recent]);
      assert.deepEqual(new Set((await reviewTab({ reason: "period" })).items.map((o) => o.id)), new Set([old, paused]));
      assert.deepEqual((await reviewTab({ read: "fresh" })).items.map((o) => o.id), [old]);
      assert.deepEqual(new Set((await reviewTab({ read: "stale" })).items.map((o) => o.id)), new Set([paused, recent]));

      const offers = await getDashboardSection(userId, collectionId, "offers");
      const group = offers.groups.find((g) => g.id === "offers-price-review");
      assert.equal(group?.count, 3);
      assert.equal(group?.href, "offers/listing?tab=review");
    });

    it("updates a significant change, keeps a small one as reviewed, and refuses one the preview did not show", async () => {
      // Twice the market: the strategy's price is far below — an update, made only in the app.
      await recordColnectMarketRead(userId, collectionId, paused, read(lowest));
      await patchOffer(userId, collectionId, paused, { price: money(cents(lowest) * 2) });
      await prisma.offer.update({ where: { id: paused }, data: { priceSetAt: new Date(Date.now() - 40 * DAY) } });
      // Already first and a few cents under the strategy's figure: kept, reviewed.
      const close = money(cents(undercut) - 2);
      await patchOffer(userId, collectionId, old, { price: close });
      await prisma.offer.update({ where: { id: old }, data: { priceSetAt: new Date(Date.now() - 40 * DAY) } });

      const result = await reviewOfferPrices(userId, collectionId, [
        { offerId: paused, strategyId, expected: { action: "update", price: undercut } },
        { offerId: old, strategyId, expected: { action: "keep" } },
        { offerId: recent, strategyId, expected: { action: "keep" } },
        { offerId: preparing, strategyId, expected: { action: "keep" } },
      ]);
      assert.deepEqual(result.updated, [paused]);
      assert.deepEqual(result.reviewed, [old]);
      assert.deepEqual(
        result.skipped.map((s) => [s.offerId, s.needsColnectRead]),
        [
          [recent, true],
          [preparing, false],
        ]
      );

      const updated = await row(paused);
      assert.equal(updated.price.toFixed(2), undercut);
      assert.equal(updated.pricingStrategyId, strategyId);
      // A live listing whose price changed waits under Needs action; nothing went to Colnect.
      assert.ok(updated.listingContentChangedAt);
      const kept = await row(old);
      assert.equal(kept.price.toFixed(2), close);
      assert.ok(kept.priceReviewedAt);

      assert.deepEqual((await reviewTab()).items.map((o) => o.id), [recent]);

      const stale = await reviewOfferPrices(userId, collectionId, [
        { offerId: recent, strategyId, expected: { action: "update", price: "0.01" } },
      ]);
      assert.deepEqual(stale.updated, []);
    });

    it("marks live offers reviewed by hand and names the others", async () => {
      const result = await markOffersPriceReviewed(userId, collectionId, [recent, preparing]);
      assert.deepEqual(result.reviewed, [recent]);
      assert.deepEqual(result.skipped.map((s) => s.offerId), [preparing]);
      assert.deepEqual((await reviewTab()).items, []);
    });
  });
});
