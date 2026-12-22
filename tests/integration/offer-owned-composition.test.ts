import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { createOffer } from "../../src/lib/offers/create";
import { addOfferSet } from "../../src/lib/offers/sets";
import {
  setOfferState,
  setOfferInActiveBidding,
} from "../../src/lib/offers/lifecycle";
import { listOffersPaginated } from "../../src/lib/offers/list";
import { getOfferDetail } from "../../src/lib/offers/detail";
import { createSale, addSaleLines, SaleActionBlockedError } from "../../src/lib/sales/sale-core";
import { listSellableOffers } from "../../src/lib/sales/sale-line-pickers";

// Offer-owned composition + cross-platform coordination (ADR-0013, #198). An offer owns its sets;
// the same physical copy can sit in sets across offers (the N:M thread), and each offer is tracked
// independently. This exercises:
//   - composing offers with sets and selling a set (whole-set integrity + no double sale);
//   - the "needs action" overlay: selling a copy flags the *other* offer holding it, not the one
//     it sold through;
//   - the quantity decrement (a partially-sold offer keeps its remaining sets sellable);
//   - the offer → sold flip once every set has sold through it.

describe("offer-owned composition + coordination", () => {
  let userId: string;
  let collectionId: string;
  let delcampeId: string;
  let allegroId: string;
  let x: string, y: string, z: string;
  let offerA: string, setA: string;
  let offerB: string, setB: string;
  let offerQD: string, setQDy: string, setQDz: string;
  let offerQA: string, setQAy: string;

  before(async () => {
    const ts = Date.now();
    userId = `test-user-owned-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User owned-${ts}`,
        email: `test-owned-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const col = await prisma.collection.create({
      data: { slug: `col-owned-${ts}`, name: `Collection owned-${ts}`, baseCurrency: "EUR", ownerId: userId },
    });
    collectionId = col.id;

    const stamp = await prisma.stamp.create({ data: { collectionId, name: "Stamp T" } });
    const condition = await prisma.stampCondition.create({
      data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
    });
    delcampeId = (await prisma.platform.create({ data: { collectionId, name: "Delcampe" } })).id;
    allegroId = (await prisma.platform.create({ data: { collectionId, name: "Allegro" } })).id;

    // Copies must be For sale + delivered to be composable.
    const mk = async () =>
      (await createItem(userId, collectionId, { stampId: stamp.id, conditionId: condition.id, forSale: true })).id;
    x = await mk();
    y = await mk();
    z = await mk();

    // Overlap: copy x listed independently on two platforms.
    offerA = await createOffer(userId, collectionId, { platformId: delcampeId, url: null, price: "5.00", currency: "EUR", listingDate: null });
    setA = await addOfferSet(userId, collectionId, offerA, [x]);
    offerB = await createOffer(userId, collectionId, { platformId: allegroId, url: null, price: "6.00", currency: "EUR", listingDate: null });
    setB = await addOfferSet(userId, collectionId, offerB, [x]);

    // Quantity: copies y, z as separate single-copy sets, on both platforms.
    offerQD = await createOffer(userId, collectionId, { platformId: delcampeId, url: null, price: "10.00", currency: "EUR", listingDate: null });
    setQDy = await addOfferSet(userId, collectionId, offerQD, [y]);
    setQDz = await addOfferSet(userId, collectionId, offerQD, [z]);
    offerQA = await createOffer(userId, collectionId, { platformId: allegroId, url: null, price: "11.00", currency: "EUR", listingDate: null });
    setQAy = await addOfferSet(userId, collectionId, offerQA, [y]);
    await addOfferSet(userId, collectionId, offerQA, [z]);

    // These are live listings (#188, #246): a new offer starts `preparing`, so advance each through
    // ready → active once its sets are composed. Only `active` offers hold a live claim
    // (needs-action / sellable derivations).
    for (const id of [offerA, offerB, offerQD, offerQA]) {
      await setOfferState(userId, collectionId, id, "ready");
      await setOfferState(userId, collectionId, id, "active");
    }
  });

  after(async () => {
    // Sales first: sale_line.offerSetId is Restrict, so sold sets can't cascade until the sale goes.
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("composes offers that own their sets independently", async () => {
    const detailA = await getOfferDetail(userId, collectionId, offerA);
    assert.equal(detailA?.sets.length, 1);
    assert.deepEqual(detailA?.sets[0].itemIds, [x]);
    const detailQD = await getOfferDetail(userId, collectionId, offerQD);
    assert.equal(detailQD?.sets.length, 2, "the quantity offer holds two single-copy sets");
  });

  it("flags the other offer (not the selling one) once a shared copy sells", async () => {
    const saleId = await createSale(userId, collectionId, {
      platformId: delcampeId, buyerId: null, externalRef: null,
      transactionUrl: null,
      soldAt: new Date(), currency: "EUR", buyerHandling: null, buyerPaidTotal: null, commission: null,
    });
    await addSaleLines(userId, collectionId, saleId, [{ offerId: offerA, offerSetId: setA, price: "5.00", itemIds: [x] }]);

    const soldOffer = await prisma.offer.findUnique({ where: { id: offerA }, select: { state: true } });
    assert.equal(soldOffer?.state, "sold", "an offer whose every set sold through it flips to sold");

    const needs = await listOffersPaginated(userId, collectionId, { needsAction: true });
    const ids = needs.items.map((o) => o.id);
    assert.ok(ids.includes(offerB), "the other platform's offer needs action");
    assert.ok(!ids.includes(offerA), "the sold offer is not flagged");
    assert.equal(needs.items.find((o) => o.id === offerB)!.soldCopyCount, 1);

    const all = await listOffersPaginated(userId, collectionId, {});
    assert.equal(all.items.find((o) => o.id === offerB)!.needsAction, true);
  });

  it("blocks selling a copy that has already sold (no double sale)", async () => {
    const saleId = await createSale(userId, collectionId, {
      platformId: allegroId, buyerId: null, externalRef: null,
      transactionUrl: null,
      soldAt: new Date(), currency: "EUR", buyerHandling: null, buyerPaidTotal: null, commission: null,
    });
    await assert.rejects(
      () => addSaleLines(userId, collectionId, saleId, [{ offerId: offerB, offerSetId: setB, price: "6.00", itemIds: [x] }]),
      (e: unknown) => e instanceof SaleActionBlockedError && e.reason === "already-sold"
    );
  });

  it("keeps a partially-sold offer live and decrements it; flags the twin elsewhere", async () => {
    const saleId = await createSale(userId, collectionId, {
      platformId: delcampeId, buyerId: null, externalRef: null,
      transactionUrl: null,
      soldAt: new Date(), currency: "EUR", buyerHandling: null, buyerPaidTotal: null, commission: null,
    });
    await addSaleLines(userId, collectionId, saleId, [{ offerId: offerQD, offerSetId: setQDy, price: "5.00", itemIds: [y] }]);

    const qd = await prisma.offer.findUnique({ where: { id: offerQD }, select: { state: true } });
    assert.equal(qd?.state, "active", "the offer still has its z-set to sell");

    const flagged = (await listOffersPaginated(userId, collectionId, { needsAction: true })).items;
    const needsIds = flagged.map((o) => o.id);
    assert.ok(needsIds.includes(offerQA), "the twin on the other platform must decrement (y is gone)");

    // The selling offer is flagged too since #700 — but for the other reason *Needs action* selects:
    // its live listing still advertises the set that has just gone (#542), not a copy committed
    // twice. It keeps hanging as a listing, which is why z stays for sale.
    const selling = flagged.find((o) => o.id === offerQD);
    assert.ok(selling, "the partially sold offer's listing is now out of step with it");
    assert.equal(selling.soldCopyCount, 0, "…and not as a dead copy: z is still sellable here");
    assert.notEqual(selling.listingOutOfDate, null);

    // Decrement: Delcampe's offer now exposes a single remaining sellable set (z).
    const sellable = (await listSellableOffers(userId, collectionId, { platformId: delcampeId })).find(
      (o) => o.offerId === offerQD
    );
    assert.ok(sellable, "the offer is still sellable for its remaining set");
    assert.equal(sellable!.sets.length, 1);
    assert.equal(sellable!.sets[0].offerSetId, setQDz);
    // (keeps setQAy referenced)
    assert.ok(setQAy);
  });

  it("flips the offer to sold once its last set sells through it, and resolves its bidding", async () => {
    // A bid was placed before the sale was recorded (#215) — which is exactly the state the sale
    // resolves (#469): a sold listing carrying "In bidding" reads as an auction still running.
    await setOfferInActiveBidding(userId, collectionId, offerQD, true);
    const saleId = await createSale(userId, collectionId, {
      platformId: delcampeId, buyerId: null, externalRef: null,
      transactionUrl: null,
      soldAt: new Date(), currency: "EUR", buyerHandling: null, buyerPaidTotal: null, commission: null,
    });
    await addSaleLines(userId, collectionId, saleId, [{ offerId: offerQD, offerSetId: setQDz, price: "5.00", itemIds: [z] }]);
    const qd = await prisma.offer.findUnique({
      where: { id: offerQD },
      select: { state: true, inActiveBidding: true },
    });
    assert.equal(qd?.state, "sold", "both sets sold through this offer → sold");
    assert.equal(qd?.inActiveBidding, false, "the sale is the bidding resolved");

    const row = (
      await listOffersPaginated(userId, collectionId, { includeClosed: true, pageSize: 100 })
    ).items.find((o) => o.id === offerQD);
    assert.equal(row?.inActiveBidding, false, "…so the list row carries no bidding marker");
  });
});
