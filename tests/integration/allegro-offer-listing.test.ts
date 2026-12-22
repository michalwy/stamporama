import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createOffer } from "../../src/lib/offers/create";
import {
  backfillAllegroCategory,
  describeAllegroOfferParameters,
  getAllegroOfferListingConfig,
  rematchAllegroOfferCategory,
  setAllegroOfferCategory,
  setAllegroOfferParameter,
  setAllegroOfferProfile,
} from "../../src/lib/allegro-offer-listing";

// The offer's Allegro card (#494): what each write stores for the collection's owner, and that every
// function of the card checks the collection, as the Delcampe card's do. Nothing here talks to
// Allegro: the paths that would are asked only as an account that is refused before they get there.

const ts = Date.now();

const CATEGORY = {
  categoryId: "260",
  categoryName: "Poland",
  categoryPath: "Collections > Stamps > Poland",
  parameters: [
    { parameterId: "1", parameterName: "Condition", describesProduct: false, value: { valuesIds: ["1_1"] } },
    { parameterId: "2", parameterName: "Year", describesProduct: true, value: { values: ["1935"] } },
  ],
};

async function createUser(suffix: string): Promise<string> {
  const id = `test-user-allegro-card-${suffix}-${ts}`;
  await prisma.user.create({
    data: {
      id,
      name: id,
      email: `${id}@example.com`,
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
  return id;
}

describe("the offer's Allegro card", () => {
  let ownerId: string;
  let otherId: string;
  let collectionId: string;
  let otherCollectionId: string;
  let platformId: string;
  let profileId: string;

  before(async () => {
    ownerId = await createUser("owner");
    otherId = await createUser("other");
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-allegro-card-${ts}`, name: "Allegro card", baseCurrency: "PLN", ownerId },
      })
    ).id;
    otherCollectionId = (
      await prisma.collection.create({
        data: { slug: `col-allegro-card-other-${ts}`, name: "Other", baseCurrency: "PLN", ownerId: otherId },
      })
    ).id;
    platformId = (
      await prisma.platform.create({
        data: { collectionId, name: "Allegro", platformCurrency: "PLN", platformModule: "allegro" },
      })
    ).id;
    profileId = (
      await prisma.allegroListingProfile.create({
        data: {
          collectionId,
          platformId,
          name: "Letters",
          shippingRatesId: "rates-1",
          locationCity: "Warszawa",
          locationPostCode: "00-001",
        },
      })
    ).id;
  });

  after(async () => {
    await prisma.offer.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: { in: [ownerId, otherId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, otherId] } } });
  });

  async function offer(): Promise<string> {
    return createOffer(ownerId, collectionId, {
      platformId,
      url: null,
      price: "10.00",
      currency: "PLN",
      listingDate: null,
    });
  }

  it("stores the owner's category, one corrected answer and the profile", async () => {
    const offerId = await offer();
    const chosen = await setAllegroOfferCategory(ownerId, collectionId, offerId, CATEGORY);
    assert.equal(chosen?.categoryId, "260");
    assert.equal(chosen?.source, "manual");
    assert.deepEqual(chosen?.parameters, CATEGORY.parameters);

    const answered = await setAllegroOfferParameter(ownerId, collectionId, offerId, {
      parameterId: "1",
      parameterName: "Condition",
      describesProduct: false,
      value: { valuesIds: ["1_2"] },
    });
    assert.deepEqual(answered?.parameters, [
      { ...CATEGORY.parameters[0], value: { valuesIds: ["1_2"] } },
      CATEGORY.parameters[1],
    ]);

    const profiled = await setAllegroOfferProfile(ownerId, collectionId, offerId, profileId);
    assert.equal(profiled?.profile?.id, profileId);
    assert.equal(profiled?.profileIsOverride, true);
    assert.equal((await setAllegroOfferProfile(ownerId, collectionId, offerId, null))?.profileIsOverride, false);
  });

  it("checks the collection, and leaves the offer as it is", async () => {
    const offerId = await offer();
    await setAllegroOfferCategory(ownerId, collectionId, offerId, CATEGORY);
    await setAllegroOfferProfile(ownerId, collectionId, offerId, profileId);
    const stored = await prisma.offer.findUniqueOrThrow({ where: { id: offerId } });

    const calls: [string, () => Promise<unknown>][] = [
      ["category", () => setAllegroOfferCategory(otherId, collectionId, offerId, { ...CATEGORY, categoryId: "999" })],
      [
        "answer",
        () =>
          setAllegroOfferParameter(otherId, collectionId, offerId, {
            parameterId: "1",
            parameterName: "Condition",
            describesProduct: false,
            value: null,
          }),
      ],
      ["profile", () => setAllegroOfferProfile(otherId, collectionId, offerId, null)],
      ["match again", () => rematchAllegroOfferCategory(otherId, collectionId, offerId)],
      ["read", () => getAllegroOfferListingConfig(otherId, collectionId, offerId)],
      ["parameters", () => describeAllegroOfferParameters(otherId, collectionId, offerId)],
    ];
    for (const [name, call] of calls) {
      await assert.rejects(call, /Collection not found/, name);
      assert.deepEqual(await prisma.offer.findUniqueOrThrow({ where: { id: offerId } }), stored, name);
    }
    // Asked for in a collection of their own, it is an offer that is not there.
    assert.equal(await describeAllegroOfferParameters(otherId, otherCollectionId, offerId), null);
  });

  it("leaves an offer without a category alone when the backfill is not its owner's", async () => {
    const offerId = await offer();
    await backfillAllegroCategory(otherId, collectionId, offerId);
    const row = await prisma.offer.findUniqueOrThrow({ where: { id: offerId } });
    assert.equal(row.allegroCategoryId, null);
  });
});
