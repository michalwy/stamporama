import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { listItemsPaginated } from "../../src/lib/holdings/copy-list";
import { createLocation } from "../../src/lib/locations";
import { searchStampsForPicker } from "../../src/lib/stamps";
import { createOffer } from "../../src/lib/offers/create";
import { addOfferSet } from "../../src/lib/offers/sets";
import {
  setOfferState,
  setOfferInActiveBidding,
} from "../../src/lib/offers/lifecycle";

// Two inventory-read behaviours that share `buildItemWhere`:
//
//   #334 — "not offered on X" is an *availability* worklist. A copy held by an offer that is in
//          active bidding (#215) is committed to a pending sale, so it must drop out of the
//          filter on every platform, not just the one it is being bid on. For the same reason a
//          copy that never arrived or arrived damaged drops out — it is not in hand at all.
//   #303 — free text also matches a copy's `locationRef`, on the inventory list and on the
//          stamp picker (where the ref reaches the stamp through the copies filed under it).

describe("inventory availability + location-ref search", () => {
  let userId: string;
  let collectionId: string;
  let delcampeId: string;
  let allegroId: string;
  let plain: string, bidHeld: string, refFiled: string;
  let missing: string, damaged: string, inTransit: string;
  let stampAId: string;
  let stampBId: string;

  before(async () => {
    const ts = Date.now();
    userId = `test-user-avail-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User avail-${ts}`,
        email: `test-avail-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const col = await prisma.collection.create({
      data: {
        slug: `col-avail-${ts}`,
        name: `Collection avail-${ts}`,
        baseCurrency: "EUR",
        ownerId: userId,
      },
    });
    collectionId = col.id;

    const stampA = await prisma.stamp.create({ data: { collectionId, name: "Mercury" } });
    const stampB = await prisma.stamp.create({ data: { collectionId, name: "Zeppelin" } });
    // The delivery-outcome fixtures get a stamp of their own so they stay out of the identity
    // searches below, which assert on exact result sets.
    const stampC = await prisma.stamp.create({ data: { collectionId, name: "Kite" } });
    stampAId = stampA.id;
    stampBId = stampB.id;
    const condition = await prisma.stampCondition.create({
      data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
    });
    delcampeId = (
      await prisma.platform.create({ data: { collectionId, name: "Delcampe" } })
    ).id;
    allegroId = (
      await prisma.platform.create({ data: { collectionId, name: "Allegro" } })
    ).id;

    const box = await createLocation(userId, collectionId, { name: "Box 1", assignable: true });

    // A plain for-sale copy, offered nowhere.
    plain = (
      await createItem(userId, collectionId, {
        stampId: stampB.id,
        conditionId: condition.id,
        forSale: true,
      })
    ).id;
    // The repro copy: listed on both platforms, bid on at Allegro, withdrawn from Delcampe.
    bidHeld = (
      await createItem(userId, collectionId, {
        stampId: stampA.id,
        conditionId: condition.id,
        forSale: true,
      })
    ).id;
    // A copy filed under a shelf reference — the search subject. `locationRef` is only kept
    // when the copy actually sits in a location.
    refFiled = (
      await createItem(userId, collectionId, {
        stampId: stampA.id,
        conditionId: condition.id,
        forSale: true,
        locationId: box.id,
        locationRef: "A234",
      })
    ).id;

    // The delivery outcomes: a copy that never arrived and one that arrived damaged are for sale
    // on paper but not in hand, while a copy still on its way is a legitimate worklist entry.
    missing = (
      await createItem(userId, collectionId, {
        stampId: stampC.id,
        conditionId: condition.id,
        forSale: true,
        deliveryState: "not_delivered",
      })
    ).id;
    damaged = (
      await createItem(userId, collectionId, {
        stampId: stampC.id,
        conditionId: condition.id,
        forSale: true,
        deliveryState: "damaged",
      })
    ).id;
    inTransit = (
      await createItem(userId, collectionId, {
        stampId: stampC.id,
        conditionId: condition.id,
        forSale: true,
        deliveryState: "in_transit",
      })
    ).id;

    const allegro = await createOffer(userId, collectionId, {
      platformId: allegroId,
      url: null,
      price: "9.00",
      currency: "EUR",
      listingDate: null,
    });
    await addOfferSet(userId, collectionId, allegro, [bidHeld]);
    await setOfferState(userId, collectionId, allegro, "ready");
    await setOfferState(userId, collectionId, allegro, "active"); // only a live offer can take a bid
    await setOfferInActiveBidding(userId, collectionId, allegro, true);

    const delcampe = await createOffer(userId, collectionId, {
      platformId: delcampeId,
      url: null,
      price: "9.00",
      currency: "EUR",
      listingDate: null,
    });
    await addOfferSet(userId, collectionId, delcampe, [bidHeld]);
    await setOfferState(userId, collectionId, delcampe, "withdrawn"); // pulled after the bid landed elsewhere
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("keeps a copy held by an active-bidding offer out of 'not offered on X' (#334)", async () => {
    const { items } = await listItemsPaginated(userId, collectionId, {
      notOfferedPlatformId: delcampeId,
    });
    const ids = items.map((i) => i.id);
    assert.ok(
      !ids.includes(bidHeld),
      "the withdrawn-from-Delcampe copy is still committed by the Allegro bid"
    );
    assert.ok(ids.includes(plain), "an uncommitted for-sale copy is still on the worklist");
    assert.ok(ids.includes(refFiled), "…as is every other unoffered copy");
  });

  it("keeps missing and damaged copies off 'not offered on X', but not in-flight ones", async () => {
    const { items } = await listItemsPaginated(userId, collectionId, {
      notOfferedPlatformId: delcampeId,
    });
    const ids = items.map((i) => i.id);
    assert.ok(!ids.includes(missing), "a copy that never arrived cannot be listed");
    assert.ok(!ids.includes(damaged), "nor can one that arrived damaged");
    assert.ok(ids.includes(inTransit), "a copy on its way is still worth preparing a listing for");
  });

  it("still lists a copy offered elsewhere without a bid (#259 is unchanged)", async () => {
    const other = await createOffer(userId, collectionId, {
      platformId: allegroId,
      url: null,
      price: "5.00",
      currency: "EUR",
      listingDate: null,
    });
    await addOfferSet(userId, collectionId, other, [plain]);
    await setOfferState(userId, collectionId, other, "ready");
    await setOfferState(userId, collectionId, other, "active");

    const { items } = await listItemsPaginated(userId, collectionId, {
      notOfferedPlatformId: delcampeId,
    });
    assert.ok(
      items.map((i) => i.id).includes(plain),
      "multi-platform listing is expected — only a bid locks a copy"
    );
  });

  it("matches a copy by its location ref on the inventory list (#303)", async () => {
    const { items } = await listItemsPaginated(userId, collectionId, { search: "a23" });
    assert.deepEqual(
      items.map((i) => i.id),
      [refFiled],
      "case-insensitive substring of the shelf reference"
    );
  });

  it("keeps stamp-identity search working alongside the ref (#303)", async () => {
    const { items } = await listItemsPaginated(userId, collectionId, { search: "zepp" });
    assert.deepEqual(items.map((i) => i.id), [plain]);
  });

  it("composes the ref search with the other filters rather than clobbering them", async () => {
    const { items } = await listItemsPaginated(userId, collectionId, {
      search: "A234",
      stampId: stampAId,
    });
    assert.deepEqual(items.map((i) => i.id), [refFiled]);

    const none = await listItemsPaginated(userId, collectionId, {
      search: "A234",
      stampId: stampBId, // the ref belongs to a copy of stamp A
    });
    assert.deepEqual(none.items, [], "the stamp filter narrows the ref hit, it is not OR-ed in");
  });

  it("finds a stamp through the location ref of a copy filed under it (#303)", async () => {
    const hits = await searchStampsForPicker(userId, collectionId, "A234");
    assert.deepEqual(
      hits.map((h) => h.stampId),
      [stampAId],
      "the ref reaches the stamp through its copies"
    );
  });
});
