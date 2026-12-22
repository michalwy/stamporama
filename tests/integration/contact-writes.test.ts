import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import {
  fillContactBlanksTx,
  fillContactColnectUserIdTx,
  findOrCreateContactTx,
  markContactBuyerTx,
  rememberSellerAuctionPlatformTx,
} from "../../src/lib/contacts/contact-writes";

// The one write path for `Contact` outside the address book's screens (#3309). The two matching
// rules it keeps — by name, and a marketplace's own match passed in — are pinned here, since the
// order imports' own suites exercise them only in passing.

describe("contact writes (#3309)", () => {
  let userId: string;
  let collectionId: string;
  let otherCollectionId: string;

  before(async () => {
    const ts = Date.now();
    userId = (
      await prisma.user.create({
        data: {
          id: `test-user-contact-writes-${ts}`,
          name: "Contact writes",
          email: `contact-writes-${ts}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      })
    ).id;
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-cw-${ts}`, name: "CW", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    otherCollectionId = (
      await prisma.collection.create({
        data: { slug: `col-cw-other-${ts}`, name: "CW other", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  const read = (id: string) =>
    prisma.contact.findUniqueOrThrow({
      where: { id },
      select: {
        name: true,
        buyer: true,
        seller: true,
        email: true,
        fullName: true,
        colnectUserId: true,
        defaultAuctionPlatformId: true,
        facebookProfiles: { select: { url: true } },
      },
    });

  it("creates under the name with the role, then finds it case-insensitively without adding a role", async () => {
    const created = await findOrCreateContactTx(prisma, collectionId, { name: " seller_one ", role: "seller" });
    assert.ok(created?.created);
    assert.deepEqual(
      { ...(await read(created.contactId)), facebookProfiles: undefined },
      {
        name: "seller_one",
        buyer: false,
        seller: true,
        email: null,
        fullName: null,
        colnectUserId: null,
        defaultAuctionPlatformId: null,
        facebookProfiles: undefined,
      }
    );

    const again = await findOrCreateContactTx(prisma, collectionId, { name: "SELLER_ONE", role: "buyer" });
    assert.deepEqual(again, { contactId: created.contactId, created: false });
    // The name rule sets a role only on create.
    assert.equal((await read(created.contactId)).buyer, false);
  });

  it("honours an explicit id only in its own collection, and returns null with nothing to go on", async () => {
    const mine = await findOrCreateContactTx(prisma, collectionId, { name: "picked" });
    const elsewhere = await findOrCreateContactTx(prisma, otherCollectionId, { name: "foreign" });
    assert.ok(mine && elsewhere);

    const byId = await findOrCreateContactTx(prisma, collectionId, { id: mine.contactId, name: "ignored" });
    assert.deepEqual(byId, { contactId: mine.contactId, created: false });

    const tampered = await findOrCreateContactTx(prisma, collectionId, { id: elsewhere.contactId, name: "picked" });
    assert.deepEqual(tampered, { contactId: mine.contactId, created: false });

    assert.equal(await findOrCreateContactTx(prisma, collectionId, { id: elsewhere.contactId }), null);
    assert.equal(await findOrCreateContactTx(prisma, collectionId, { name: "  " }), null);
  });

  it("works inside a transaction", async () => {
    const result = await prisma.$transaction((tx) =>
      findOrCreateContactTx(tx, collectionId, { name: "in-a-transaction", role: "buyer" })
    );
    assert.ok(result?.created);
    assert.equal((await read(result.contactId)).buyer, true);
  });

  it("takes a marketplace's own match: the found contact gains the role, and a link only when it has none", async () => {
    const bare = await findOrCreateContactTx(prisma, collectionId, { name: "fb_bare" });
    assert.ok(bare);
    const result = await findOrCreateContactTx(prisma, collectionId, {
      name: "not looked for",
      role: "buyer",
      matched: bare.contactId,
      roleOnFound: true,
      facebookProfileUrl: "https://www.facebook.com/fb.bare",
    });
    assert.deepEqual(result, { contactId: bare.contactId, created: false });
    const found = await read(bare.contactId);
    assert.equal(found.buyer, true);
    assert.deepEqual(found.facebookProfiles, [{ url: "https://www.facebook.com/fb.bare" }]);

    await findOrCreateContactTx(prisma, collectionId, {
      role: "buyer",
      matched: bare.contactId,
      roleOnFound: true,
      facebookProfileUrl: "https://www.facebook.com/fb.second",
    });
    assert.deepEqual((await read(bare.contactId)).facebookProfiles, [{ url: "https://www.facebook.com/fb.bare" }]);
  });

  it("creates a new contact with the role and the link when the marketplace's match found nobody", async () => {
    // A contact of the same name exists in another case; the marketplace's rule said nobody, so the
    // name rule is not applied on top of it.
    await findOrCreateContactTx(prisma, collectionId, { name: "Fb_New" });
    const result = await findOrCreateContactTx(prisma, collectionId, {
      name: "fb_new",
      role: "buyer",
      matched: null,
      roleOnFound: true,
      facebookProfileUrl: "https://www.facebook.com/fb.new",
    });
    assert.ok(result?.created);
    const created = await read(result.contactId);
    assert.equal(created.name, "fb_new");
    assert.equal(created.buyer, true);
    assert.deepEqual(created.facebookProfiles, [{ url: "https://www.facebook.com/fb.new" }]);
  });

  it("reads back a name another writer took instead of failing", async () => {
    const first = await findOrCreateContactTx(prisma, collectionId, { name: "raced" });
    assert.ok(first);
    // As if the name lookup had run before the other writer committed: `matched: null` skips it.
    const second = await findOrCreateContactTx(prisma, collectionId, {
      name: "raced",
      role: "buyer",
      matched: null,
      roleOnFound: true,
    });
    assert.deepEqual(second, { contactId: first.contactId, created: false });
    assert.equal((await read(first.contactId)).buyer, true);
  });

  it("fills only the empty fields, and only on a contact of this collection", async () => {
    const contact = await findOrCreateContactTx(prisma, collectionId, { name: "blanks" });
    assert.ok(contact);
    await fillContactBlanksTx(prisma, collectionId, contact.contactId, { email: "a@example.com", fullName: null });
    await fillContactBlanksTx(prisma, collectionId, contact.contactId, {
      email: "b@example.com",
      fullName: "Anna Nowak",
    });
    await fillContactBlanksTx(prisma, otherCollectionId, contact.contactId, { fullName: "Someone Else" });
    await fillContactBlanksTx(prisma, collectionId, contact.contactId, { fullName: "Second Name" });
    const filled = await read(contact.contactId);
    assert.equal(filled.email, "a@example.com");
    assert.equal(filled.fullName, "Anna Nowak");
  });

  it("gives a Colnect user id only where the contact has none", async () => {
    const contact = await findOrCreateContactTx(prisma, collectionId, { name: "colnect_buyer" });
    assert.ok(contact);
    await fillContactColnectUserIdTx(prisma, collectionId, contact.contactId, "111");
    await fillContactColnectUserIdTx(prisma, collectionId, contact.contactId, "222");
    assert.equal((await read(contact.contactId)).colnectUserId, "111");
  });

  it("marks a buyer, and remembers a seller's auction platform", async () => {
    const contact = await findOrCreateContactTx(prisma, collectionId, { name: "proposal_buyer" });
    assert.ok(contact);
    await markContactBuyerTx(prisma, collectionId, contact.contactId);
    assert.equal((await read(contact.contactId)).buyer, true);

    const platform = await prisma.platform.create({ data: { collectionId, name: "Auction site" } });
    await rememberSellerAuctionPlatformTx(prisma, collectionId, contact.contactId, platform.id);
    await rememberSellerAuctionPlatformTx(prisma, collectionId, contact.contactId, platform.id);
    assert.equal((await read(contact.contactId)).defaultAuctionPlatformId, platform.id);
  });
});
