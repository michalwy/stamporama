import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import nextHeaders from "next/headers";
import { prisma } from "./owner-db";
import { createItem } from "../../src/lib/holdings/copies";
import { addOfferSet } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import { setOfferState } from "../../src/lib/offers/lifecycle";
import { addSaleLines, createSale } from "../../src/lib/sales/sale-core";
import { readOfferSpecification } from "../../src/lib/offer-specification";
import {
  canServeOfferSpecificationPhoto,
  createOfferSpecificationShareToken,
  readOfferSpecificationShareState,
  readSharedOfferSpecification,
  revokeOfferSpecificationShareToken,
  verifyOfferSpecificationShareToken,
} from "../../src/lib/offer-specification-share";
import { resetRateLimits } from "../../src/lib/rate-limit-store";
import { pageCalls } from "./isolation/pages";
import { wordsOf } from "./isolation/words";

// A buyer's link to an offer's specification (#1760), against a real database. The token names one
// offer and resolves to nothing else; a replaced or withdrawn link resolves to nothing at all; the
// page shows the specification only while it reads as it did when the link was made and the offer is
// open, and otherwise a notice; and the thumbnails it serves are exactly the ones the specification
// shows — a copy sold since, another scan of a listed copy, or anything else in the collection is
// refused.

describe("an offer's specification share link (#1760)", () => {
  let userId: string;
  let collectionId: string;
  let offerId: string;
  const photos: Record<string, string> = {};

  before(async () => {
    const ts = Date.now();
    userId = `test-user-specshare-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User specshare-${ts}`,
        email: `test-specshare-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-specshare-${ts}`, name: `Collection specshare-${ts}`, baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    const platformId = (
      await prisma.platform.create({ data: { collectionId, name: "Facebook" } })
    ).id;
    const stampId = (await prisma.stamp.create({ data: { collectionId, name: "Copernicus" } })).id;
    const conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
      })
    ).id;

    const newItem = async () =>
      (await createItem(userId, collectionId, { stampId, conditionId, forSale: true })).id;
    const kept = await newItem();
    const backOnly = await newItem();
    const soldElsewhere = await newItem();
    const soldHere = await newItem();
    const outside = await newItem();

    const photo = async (key: string, itemId: string, role: string) => {
      photos[key] = (
        await prisma.photo.create({
          data: {
            itemId,
            role,
            storageKey: `specshare-${ts}-${key}.jpg`,
            mime: "image/jpeg",
            width: 10,
            height: 10,
            sizeBytes: 100,
          },
        })
      ).id;
    };
    await photo("keptFront", kept, "front");
    await photo("keptBack", kept, "back");
    await photo("backOnly", backOnly, "back");
    await photo("soldElsewhere", soldElsewhere, "front");
    await photo("soldHere", soldHere, "front");
    await photo("outside", outside, "front");

    const newOffer = () =>
      createOffer(userId, collectionId, {
        platformId,
        url: null,
        listingType: "fixed",
        price: "10.00",
        currency: "PLN",
        listingDate: null,
      });
    offerId = await newOffer();
    await addOfferSet(userId, collectionId, offerId, [kept, backOnly, soldElsewhere]);
    const soldSet = await addOfferSet(userId, collectionId, offerId, [soldHere]);
    const elsewhere = await newOffer();
    const elsewhereSet = await addOfferSet(userId, collectionId, elsewhere, [soldElsewhere]);
    for (const id of [offerId, elsewhere]) {
      await setOfferState(userId, collectionId, id, "ready");
      await setOfferState(userId, collectionId, id, "active");
    }
    const saleId = await createSale(userId, collectionId, {
      platformId,
      buyerId: null,
      externalRef: null,
      transactionUrl: null,
      soldAt: new Date(),
      currency: "PLN",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
    });
    await addSaleLines(userId, collectionId, saleId, [
      { offerId, offerSetId: soldSet, price: "10.00", itemIds: [soldHere] },
      { offerId: elsewhere, offerSetId: elsewhereSet, price: "10.00", itemIds: [soldElsewhere] },
    ]);
  });

  after(async () => {
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  it("resolves to the one offer it was minted for, and records the visit", async () => {
    assert.equal((await readOfferSpecificationShareState(userId, collectionId, offerId)).link, null);
    const { token } = await createOfferSpecificationShareToken(userId, collectionId, offerId);
    assert.ok(token.startsWith("stmpo_"));

    const before = (await readOfferSpecificationShareState(userId, collectionId, offerId)).link;
    assert.ok(before);
    assert.equal(before.lastUsedAt, null);
    assert.equal(before.standing, "current");

    // A thumbnail is not a visit.
    const quiet = await verifyOfferSpecificationShareToken(token, { touch: false });
    assert.ok(quiet);
    assert.deepEqual(
      { offerId: quiet.offerId, ownerId: quiet.ownerId, collectionId: quiet.collectionId },
      { offerId, ownerId: userId, collectionId }
    );
    assert.equal((await readOfferSpecificationShareState(userId, collectionId, offerId)).link?.lastUsedAt, null);

    // The page is.
    assert.ok(await verifyOfferSpecificationShareToken(token));
    assert.ok((await readOfferSpecificationShareState(userId, collectionId, offerId)).link?.lastUsedAt);
  });

  it("shows the installation's privacy policy at the foot of the page, and of a refusal (#3654)", async () => {
    const { token } = await createOfferSpecificationShareToken(userId, collectionId, offerId);
    const asked = nextHeaders.headers;
    Object.assign(nextHeaders, { headers: async () => new Headers({ "x-forwarded-for": "203.0.113.80", "user-agent": "Buyer's browser" }) });
    process.env.STAMPORAMA_PRIVACY_POLICY_URL = "https://example.com/{language}/privacy";
    const open = async (address: string) => {
      const [call] = await pageCalls({ "spec/[token]/page": { params: () => ({ token: address }) } });
      return wordsOf(await call.make({} as never, {} as never, ""));
    };
    try {
      resetRateLimits();
      const page = await open(token);
      assert.match(page, /Copernicus/);
      assert.match(page, /Privacy policy href https:\/\/example\.com\/en\/privacy/);
      const refusal = await open("stmpo_nothing-like-this");
      assert.doesNotMatch(refusal, /Copernicus/);
      assert.match(refusal, /https:\/\/example\.com\/en\/privacy/);
      delete process.env.STAMPORAMA_PRIVACY_POLICY_URL;
      assert.doesNotMatch(await open(token), /example\.com|Privacy policy/);
    } finally {
      delete process.env.STAMPORAMA_PRIVACY_POLICY_URL;
      Object.assign(nextHeaders, { headers: asked });
    }
  });

  it("refuses an invented token and another credential's shape", async () => {
    assert.equal(await verifyOfferSpecificationShareToken("stmpo_nothing-like-this"), null);
    assert.equal(await verifyOfferSpecificationShareToken("stmps_abc"), null);
    assert.equal(await verifyOfferSpecificationShareToken(""), null);
  });

  it("serves exactly the thumbnails the specification shows", async () => {
    const { token } = await createOfferSpecificationShareToken(userId, collectionId, offerId);
    const access = await verifyOfferSpecificationShareToken(token, { touch: false });
    assert.ok(access);

    const spec = await readOfferSpecification(access.ownerId, collectionId, access.offerId);
    assert.ok(spec);
    const shown = new Set(spec.rows.flatMap((row) => (row.photoId ? [row.photoId] : [])));
    assert.deepEqual([...shown].sort(), [photos.keptFront, photos.backOnly].sort());

    for (const [key, id] of Object.entries(photos)) {
      assert.equal(
        await canServeOfferSpecificationPhoto(access, id),
        shown.has(id),
        `photo ${key}`
      );
    }
  });

  it("stops the old address working when a new link is generated", async () => {
    const { token: first } = await createOfferSpecificationShareToken(userId, collectionId, offerId);
    const { token: second } = await createOfferSpecificationShareToken(userId, collectionId, offerId);
    assert.notEqual(first, second);
    assert.equal(await verifyOfferSpecificationShareToken(first), null);
    assert.ok(await verifyOfferSpecificationShareToken(second));
    assert.equal(await prisma.offerSpecificationShareToken.count({ where: { offerId } }), 1);
  });

  it("shows nothing once withdrawn", async () => {
    const { token } = await createOfferSpecificationShareToken(userId, collectionId, offerId);
    await revokeOfferSpecificationShareToken(userId, collectionId, offerId);
    assert.equal(await verifyOfferSpecificationShareToken(token), null);
    assert.equal((await readOfferSpecificationShareState(userId, collectionId, offerId)).link, null);
  });

  it("is nobody else's to mint, read or withdraw", async () => {
    const other = `${userId}-other`;
    await assert.rejects(createOfferSpecificationShareToken(other, collectionId, offerId));
    await assert.rejects(readOfferSpecificationShareState(other, collectionId, offerId));
    await assert.rejects(revokeOfferSpecificationShareToken(other, collectionId, offerId));
    // Nor read through another collection's address.
    await assert.rejects(readOfferSpecificationShareState(userId, `${collectionId}-other`, offerId));
  });
  it("shows the specification it was made from, in the offer's language", async () => {
    const { token } = await createOfferSpecificationShareToken(userId, collectionId, offerId);
    const access = await verifyOfferSpecificationShareToken(token, { touch: false });
    assert.ok(access);
    const shared = await readSharedOfferSpecification(access);
    assert.ok(shared && shared.standing === "current");
    // The platform names no language, so the offer's is the collection's own.
    assert.equal(shared.spec.language, "en");
    assert.equal(shared.spec.rows.length, 2);

    await prisma.platform.updateMany({ where: { collectionId }, data: { titleLanguage: "pl" } });
    // A link keeps the language it was made in (#2605): the old one still shows English…
    const kept = await readSharedOfferSpecification(access);
    assert.ok(kept && kept.standing === "current");
    assert.equal(kept.spec.language, "en");
    assert.equal((await readOfferSpecificationShareState(userId, collectionId, offerId)).link?.language, "en");
    // …and a new one, made in the offer's language, speaks Polish.
    const { token: polish } = await createOfferSpecificationShareToken(userId, collectionId, offerId);
    const polishAccess = await verifyOfferSpecificationShareToken(polish, { touch: false });
    assert.ok(polishAccess);
    const polishShared = await readSharedOfferSpecification(polishAccess);
    assert.ok(polishShared && polishShared.standing === "current");
    assert.equal(polishShared.spec.language, "pl");
    const state = await readOfferSpecificationShareState(userId, collectionId, offerId);
    assert.equal(state.offerLanguage, "pl");
    assert.equal(state.link?.language, "pl");
  });

  it("is made in a chosen language, and keeps it (#2605)", async () => {
    // The platform lists in Polish (the test above); the collection's own is English.
    const { token } = await createOfferSpecificationShareToken(userId, collectionId, offerId, "en");
    const access = await verifyOfferSpecificationShareToken(token, { touch: false });
    assert.ok(access);
    assert.equal(access.language, "en");
    const shared = await readSharedOfferSpecification(access);
    assert.ok(shared && shared.standing === "current");
    assert.equal(shared.spec.language, "en");
    const state = await readOfferSpecificationShareState(userId, collectionId, offerId);
    assert.equal(state.offerLanguage, "pl");
    assert.equal(state.link?.language, "en");
    assert.equal(state.link?.standing, "current");
    assert.deepEqual([...state.languages].sort(), ["en", "pl"]);
    // A language the collection does not use is refused, and the link stays as it was.
    await assert.rejects(createOfferSpecificationShareToken(userId, collectionId, offerId, "de"));
    assert.ok(await verifyOfferSpecificationShareToken(token, { touch: false }));
  });

  it("says the offer has changed once anything on the specification has, and nothing of it", async () => {
    const { token } = await createOfferSpecificationShareToken(userId, collectionId, offerId);
    const access = await verifyOfferSpecificationShareToken(token, { touch: false });
    assert.ok(access);

    await prisma.offer.update({ where: { id: offerId }, data: { name: "Renamed since" } });
    const shared = await readSharedOfferSpecification(access);
    assert.ok(shared);
    assert.equal(shared.standing, "changed");
    assert.ok(!("spec" in shared));
    assert.equal((await readOfferSpecificationShareState(userId, collectionId, offerId)).link?.standing, "changed");
    // The link itself still opens.
    assert.ok(await verifyOfferSpecificationShareToken(token));

    // A new link records the specification as it is now.
    const { token: fresh } = await createOfferSpecificationShareToken(userId, collectionId, offerId);
    const freshAccess = await verifyOfferSpecificationShareToken(fresh, { touch: false });
    assert.ok(freshAccess);
    assert.equal((await readSharedOfferSpecification(freshAccess))?.standing, "current");
  });

  it("says the same once the offer has closed, and serves no thumbnail", async () => {
    const { token } = await createOfferSpecificationShareToken(userId, collectionId, offerId);
    const access = await verifyOfferSpecificationShareToken(token, { touch: false });
    assert.ok(access);
    assert.equal(await canServeOfferSpecificationPhoto(access, photos.keptFront), true);

    await prisma.offer.update({ where: { id: offerId }, data: { state: "withdrawn" } });
    assert.equal((await readSharedOfferSpecification(access))?.standing, "closed");
    assert.equal((await readOfferSpecificationShareState(userId, collectionId, offerId)).link?.standing, "closed");
    assert.equal(await canServeOfferSpecificationPhoto(access, photos.keptFront), false);
  });
});
