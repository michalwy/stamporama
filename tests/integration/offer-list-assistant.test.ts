import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import { createItem } from "../../src/lib/holdings/copies";
import { addOfferSet, removeOfferSetsSoldElsewhere } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import { setOfferInActiveBidding } from "../../src/lib/offers/lifecycle";
import { markOfferListingSynced } from "../../src/lib/offers/update";
import { OfferActionBlockedError } from "../../src/lib/offers/errors";
import { getOfferDetail } from "../../src/lib/offers/detail";
import { listOffersPaginated } from "../../src/lib/offers/list";
import { needsActionRemedy } from "../../src/lib/offer-needs-action-remedy";
import { addSaleLines, cancelSale, createSale } from "../../src/lib/sales/sale-core";

// Update and close via the Assistant from the offers list (#1969), against a real database: a list
// row's Close-or-Update is the one the offer's own screen highlights (#1804), read off the same sets —
// a copy sold elsewhere, one in bidding elsewhere, nothing left to sell, a listing in step — and the
// sets an update removes first are the ones the screen would list.

describe("the offers list's Assistant facts (#1969)", () => {
  let userId: string;
  let collectionId: string;
  let platformId: string;
  let stampId: string;
  let conditionId: string;
  let saleId: string;

  const newItem = async () =>
    (await createItem(userId, collectionId, { stampId, conditionId, forSale: true })).id;
  const newOffer = async () =>
    createOffer(userId, collectionId, {
      platformId,
      url: null,
      listingType: "fixed",
      price: "10.00",
      currency: "EUR",
      listingDate: null,
    });
  const newSale = async () =>
    createSale(userId, collectionId, {
      platformId,
      buyerId: null,
      externalRef: null,
      transactionUrl: null,
      soldAt: new Date(),
      currency: "EUR",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
    });
  /** Live on Colnect, with the listing's address and sale code an update and a close need. Written
   *  straight to the row: Colnect's ready gate (catalogue item-IDs, grades) is not what is tested. */
  const goLive = async (id: string, code: string) => {
    await prisma.offer.update({
      where: { id },
      data: {
        state: "active",
        url: `https://colnect.com/en/stamps/sale/sale_id/${code}`,
        colnectSaleId: code,
        listingContentChangedAt: null,
      },
    });
  };

  before(async () => {
    const ts = Date.now();
    userId = `test-user-listassistant-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User listassistant-${ts}`,
        email: `test-listassistant-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-listassistant-${ts}`, name: `Collection listassistant-${ts}`, baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    platformId = (
      await prisma.platform.create({
        data: { collectionId, name: "Colnect", platformModule: "colnect", platformCurrency: "EUR" },
      })
    ).id;
    stampId = (await prisma.stamp.create({ data: { collectionId, name: "Copernicus", issuedYear: 1973 } })).id;
    conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Mint never hinged", abbreviation: "MNH", sortOrder: 0 },
      })
    ).id;
    saleId = await newSale();
  });

  after(async () => {
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  it("offers on each row the action the offer's screen highlights", async () => {
    const [lastCopy, keptCopy, goneCopy, bidCopy, quietCopy] = [
      await newItem(),
      await newItem(),
      await newItem(),
      await newItem(),
      await newItem(),
    ];
    // Its only set sold through another offer: Close.
    const toClose = await newOffer();
    await addOfferSet(userId, collectionId, toClose, [lastCopy]);
    // A set sold elsewhere beside one still for sale: Update, removing that set first.
    const toUpdate = await newOffer();
    await addOfferSet(userId, collectionId, toUpdate, [keptCopy]);
    const goneSet = await addOfferSet(userId, collectionId, toUpdate, [goneCopy]);
    // A copy another live auction is being bid on: Update.
    const bidOn = await newOffer();
    await addOfferSet(userId, collectionId, bidOn, [bidCopy]);
    // In step: nothing highlighted, both actions still possible from the offer's screen.
    const inStep = await newOffer();
    await addOfferSet(userId, collectionId, inStep, [quietCopy]);

    const seller = await newOffer();
    const sellerLast = await addOfferSet(userId, collectionId, seller, [lastCopy]);
    const sellerGone = await addOfferSet(userId, collectionId, seller, [goneCopy]);
    const bidder = await newOffer();
    await addOfferSet(userId, collectionId, bidder, [bidCopy]);

    for (const [id, code] of [
      [toClose, "c1"],
      [toUpdate, "c2"],
      [bidOn, "c3"],
      [inStep, "c4"],
      [seller, "c5"],
      [bidder, "c6"],
    ] as const) {
      await goLive(id, code);
    }
    await setOfferInActiveBidding(userId, collectionId, bidder, true);
    await addSaleLines(userId, collectionId, saleId, [
      { offerId: seller, offerSetId: sellerLast, price: "10.00", itemIds: [lastCopy] },
      { offerId: seller, offerSetId: sellerGone, price: "10.00", itemIds: [goneCopy] },
    ]);

    const { items } = await listOffersPaginated(userId, collectionId, { pageSize: 50 });
    const row = (id: string) => items.find((o) => o.id === id)!;

    for (const id of [toClose, toUpdate, bidOn, inStep]) {
      const detail = await getOfferDetail(userId, collectionId, id);
      assert.ok(detail);
      const screen = needsActionRemedy({
        state: detail.state,
        needsAction: detail.needsAction,
        listingOutOfDate: detail.listingOutOfDate !== null,
        sets: detail.sets,
      });
      assert.deepEqual(row(id).assistant?.remedy ?? null, screen, `row and screen agree for ${id}`);
      assert.deepEqual(
        row(id).assistant?.soldElsewhereSetIds,
        detail.sets.filter((s) => s.soldElsewhere).map((s) => s.id)
      );
    }

    assert.equal(row(toClose).assistant?.remedy?.action, "close");
    assert.equal(row(toUpdate).assistant?.remedy?.action, "update");
    assert.deepEqual(row(toUpdate).assistant?.soldElsewhereSetIds, [goneSet]);
    assert.equal(row(bidOn).assistant?.remedy?.action, "update");
    assert.equal(row(bidOn).assistant?.remedy?.hint, "A copy is in bidding elsewhere — update the listing");
    assert.equal(row(inStep).assistant?.remedy, null);
    assert.equal(row(inStep).assistant?.closeSaleId, "c4");
    assert.equal(row(inStep).assistant?.update, true);
    // The offer that sold them is sold out and no longer Active: nothing for the Assistant to do.
    const closed = await listOffersPaginated(userId, collectionId, { pageSize: 50, includeClosed: true });
    assert.equal(closed.items.find((o) => o.id === seller)?.assistant, null);
  });

  it("carries nothing on an offer that is not Active", async () => {
    const offerId = await newOffer();
    await addOfferSet(userId, collectionId, offerId, [await newItem()]);
    const { items } = await listOffersPaginated(userId, collectionId, { pageSize: 50 });
    assert.equal(items.find((o) => o.id === offerId)?.assistant, null);
  });

  // ── Prepared ahead of its turn (#3681) ────────────────────────────────────
  // The Assistant queue removes the sets sold elsewhere before the offer's form is opened on Colnect,
  // and the queue may be stopped, or the sale cancelled, in between.
  describe("an offer whose sets sold elsewhere were removed ahead of its update (#3681)", () => {
    /** A live listing of one set still for sale and one whose copy sold through another offer, in a sale
     *  of its own, so that a test can cancel it. */
    async function partlySold(code: string) {
      const [keptCopy, goneCopy] = [await newItem(), await newItem()];
      const offerId = await newOffer();
      const kept = await addOfferSet(userId, collectionId, offerId, [keptCopy]);
      const gone = await addOfferSet(userId, collectionId, offerId, [goneCopy]);
      const seller = await newOffer();
      const sold = await addOfferSet(userId, collectionId, seller, [goneCopy]);
      await goLive(offerId, code);
      await goLive(seller, `${code}s`);
      const sale = await newSale();
      await addSaleLines(userId, collectionId, sale, [
        { offerId: seller, offerSetId: sold, price: "10.00", itemIds: [goneCopy] },
      ]);
      // In step until the sale, so what is flagged afterwards is the removal's.
      await prisma.offer.update({ where: { id: offerId }, data: { listingContentChangedAt: null } });
      return { offerId, kept, gone, sale };
    }
    const flagged = async (offerId: string) =>
      (await listOffersPaginated(userId, collectionId, { pageSize: 50, needsAction: true })).items.find(
        (o) => o.id === offerId
      );
    const setsOf = async (offerId: string) =>
      (await prisma.offerSet.findMany({ where: { offerId }, select: { id: true } })).map((s) => s.id);
    const cancel = (sale: string) =>
      cancelSale(userId, collectionId, sale, { reason: null, offerOutcomes: {} });

    it("stays on Needs action, calling for the update alone, until that is saved", async () => {
      const { offerId, kept, gone } = await partlySold("p1");
      assert.deepEqual((await flagged(offerId))?.assistant?.soldElsewhereSetIds, [gone]);

      await removeOfferSetsSoldElsewhere(userId, collectionId, offerId, [gone]);

      // The queue was stopped here: nothing has been saved on Colnect.
      const row = await flagged(offerId);
      assert.ok(row, "still on Needs action");
      assert.ok(row.listingOutOfDate, "as a listing out of date");
      assert.equal(row.assistant?.remedy?.action, "update");
      assert.deepEqual(row.assistant?.soldElsewhereSetIds, [], "with nothing more to remove");

      await markOfferListingSynced(userId, collectionId, offerId);
      assert.equal(await flagged(offerId), undefined, "off it once its update is saved");
      assert.deepEqual(await setsOf(offerId), [kept]);
    });

    it("answers a second removal of the same sets as done", async () => {
      const { offerId, kept, gone } = await partlySold("p2");
      assert.equal((await removeOfferSetsSoldElsewhere(userId, collectionId, offerId, [gone])).removed, 1);
      assert.equal((await removeOfferSetsSoldElsewhere(userId, collectionId, offerId, [gone])).removed, 0);
      assert.deepEqual(await setsOf(offerId), [kept]);
    });

    it("keeps the set and refuses the removal when the sale was cancelled first", async () => {
      const { offerId, kept, gone, sale } = await partlySold("p3");
      await cancel(sale);
      await assert.rejects(
        removeOfferSetsSoldElsewhere(userId, collectionId, offerId, [gone]),
        (e: unknown) => e instanceof OfferActionBlockedError && e.reason === "sold-elsewhere"
      );
      assert.deepEqual((await setsOf(offerId)).sort(), [kept, gone].sort());
      assert.equal(await flagged(offerId), undefined, "nothing about it needs action any more");
    });

    it("does not bring the set back when the sale is cancelled afterwards, and stays on Needs action", async () => {
      const { offerId, kept, gone, sale } = await partlySold("p4");
      await removeOfferSetsSoldElsewhere(userId, collectionId, offerId, [gone]);
      await cancel(sale);
      assert.deepEqual(await setsOf(offerId), [kept]);
      assert.equal((await flagged(offerId))?.assistant?.remedy?.action, "update");
    });
  });
});
