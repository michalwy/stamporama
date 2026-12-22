import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createOffer } from "../../src/lib/offers/create";
import { acknowledgeOfferBiddingNotice } from "../../src/lib/offers/lifecycle";
import {
  recordObservedBidding,
  writeAllegroOfferColumns,
  writeColnectOfferColumns,
  writeDelcampeOfferColumns,
} from "../../src/lib/offers/marketplace-writes";
import { placeOfferInProposalTx } from "../../src/lib/offers/sale-writes";

// The writes the offers module makes for a marketplace, a sale or a proposal (#3310): what no other
// suite would notice going wrong. The Colnect and Delcampe columns, the sold and reopened states and
// a proposal's lots are held by the suites of the flows that call them (breaking each on purpose
// fails one of those); these are the four that were not:
//
//   - Allegro's columns, which only paths that talk to Allegro write;
//   - the bidding notice, raised with the flag and never on a refresh (#481);
//   - a write made through the caller's transaction, which stands or falls with it;
//   - the pick an offer joining a proposal must not bring with it (#2601).

const ts = Date.now();

describe("an offer's writes on behalf of other modules (#3310)", () => {
  let userId: string;
  let collectionId: string;
  let platformId: string;
  let buyerId: string;

  async function offer(price = "10.00"): Promise<string> {
    return createOffer(userId, collectionId, {
      platformId,
      url: null,
      price,
      currency: "EUR",
      listingDate: null,
    });
  }

  async function row(id: string) {
    return prisma.offer.findUniqueOrThrow({ where: { id } });
  }

  before(async () => {
    userId = `test-user-offer-outside-writes-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Outside writes",
        email: `${userId}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-offer-outside-writes-${ts}`, name: "Outside writes", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    platformId = (
      await prisma.platform.create({
        data: { collectionId, name: "Marketplace", platformCurrency: "EUR", maxPhotos: 6 },
      })
    ).id;
    buyerId = (await prisma.contact.create({ data: { collectionId, name: "Ewa", buyer: true } })).id;
  });

  after(async () => {
    await prisma.offer.deleteMany({ where: { collection: { ownerId: userId } } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  it("writes a marketplace's own columns, only the ones named, and nothing else of the offer", async () => {
    const id = await offer();
    const before = await row(id);
    const parameters = [
      { parameterId: "11323", parameterName: "Stan", describesProduct: false, value: { valuesIds: ["11323_1"] } },
    ];

    await writeAllegroOfferColumns(collectionId, id, {
      allegroCategoryId: "6092",
      allegroCategoryName: "Polska",
      allegroCategoryPath: "Kolekcje > Filatelistyka > Polska",
      allegroCategorySource: "manual",
      allegroCategoryMatchedOn: null,
      allegroCategoryParameters: parameters,
    });
    // The listing's id and status, written later and alone: the category stays as it was.
    await writeAllegroOfferColumns(collectionId, id, { allegroOfferId: "17334455", allegroPublishStatus: "INACTIVE" });
    await writeDelcampeOfferColumns(collectionId, id, { delcampeItemId: "2508054797" });

    const after = await row(id);
    assert.equal(after.allegroCategoryId, "6092");
    assert.equal(after.allegroCategoryName, "Polska");
    assert.equal(after.allegroCategoryPath, "Kolekcje > Filatelistyka > Polska");
    assert.equal(after.allegroCategorySource, "manual");
    assert.equal(after.allegroCategoryMatchedOn, null);
    assert.deepEqual(after.allegroCategoryParameters, parameters);
    assert.equal(after.allegroOfferId, "17334455");
    assert.equal(after.allegroPublishStatus, "INACTIVE");
    assert.equal(after.delcampeItemId, "2508054797");

    // Every other column of the row is what it was: state, price, texts, the other marketplaces'.
    const written = new Set([
      "allegroCategoryId",
      "allegroCategoryName",
      "allegroCategoryPath",
      "allegroCategorySource",
      "allegroCategoryParameters",
      "allegroOfferId",
      "allegroPublishStatus",
      "delcampeItemId",
    ]);
    const rest = (o: typeof after) => Object.fromEntries(Object.entries(o).filter(([key]) => !written.has(key)));
    assert.deepEqual(rest(after), rest(before));
  });

  it("raises the bidding notice in the write that raises the flag, and never on a refresh", async () => {
    const id = await offer("5.00");
    const first = new Date("2026-12-17T10:00:00Z");
    const endsAt = new Date("2026-12-20T19:00:00Z");

    await recordObservedBidding(
      collectionId,
      id,
      { inActiveBidding: true, price: "12.50", priceCheckedAt: first, bidderCount: 1, endsAt },
      first
    );
    const flagged = await row(id);
    assert.equal(flagged.inActiveBidding, true);
    assert.equal(flagged.biddingNoticeAt?.toISOString(), first.toISOString());
    assert.equal(flagged.price.toFixed(2), "12.50");
    assert.equal(flagged.priceCheckedAt?.toISOString(), first.toISOString());
    assert.equal(flagged.bidderCount, 1);
    assert.equal(flagged.endsAt?.toISOString(), endsAt.toISOString());

    // The collector opens the offer; the next pass sees a higher bid on an auction already flagged.
    await acknowledgeOfferBiddingNotice(userId, collectionId, id);
    const second = new Date("2026-12-17T10:02:00Z");
    await recordObservedBidding(collectionId, id, { price: "14.00", priceCheckedAt: second, bidderCount: 2 }, second);
    const refreshed = await row(id);
    assert.equal(refreshed.biddingNoticeAt, null);
    assert.equal(refreshed.inActiveBidding, true);
    assert.equal(refreshed.price.toFixed(2), "14.00");
    assert.equal(refreshed.priceCheckedAt?.toISOString(), second.toISOString());
    assert.equal(refreshed.bidderCount, 2);
    // A field the pass did not name is left alone.
    assert.equal(refreshed.endsAt?.toISOString(), endsAt.toISOString());
  });

  it("writes through the caller's transaction, so a rollback takes the write with it", async () => {
    const id = await offer();
    const before = await row(id);
    const now = new Date("2026-12-17T11:00:00Z");

    await assert.rejects(
      prisma.$transaction(async (tx) => {
        await writeColnectOfferColumns(collectionId, id, { colnectMarketRead: { items: [] }, colnectMarketReadAt: now }, tx);
        await writeAllegroOfferColumns(collectionId, id, { allegroOfferId: "1" }, tx);
        await writeDelcampeOfferColumns(collectionId, id, { delcampeItemId: "2" }, tx);
        await recordObservedBidding(collectionId, id, { inActiveBidding: true, bidderCount: 3 }, now, tx);
        throw new Error("the caller's own step failed");
      }),
      /the caller's own step failed/
    );
    assert.deepEqual(await row(id), before);
  });

  it("gives an offer joining a proposal no pick from anywhere", async () => {
    const id = await offer();
    const proposalId = (
      await prisma.proposal.create({ data: { collectionId, proposalNo: 1, contactId: buyerId } })
    ).id;
    // A pick left on the row, which nothing in the app leaves: the join clears it whatever put it there.
    await prisma.offer.update({ where: { id }, data: { proposalPickedAt: new Date("2026-12-01T09:00:00Z") } });

    await prisma.$transaction((tx) => placeOfferInProposalTx(tx, id, proposalId, 3));

    const lot = await row(id);
    assert.equal(lot.proposalId, proposalId);
    assert.equal(lot.proposalLotNo, 3);
    assert.equal(lot.proposalPickedAt, null);
  });
});
