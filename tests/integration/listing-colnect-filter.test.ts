import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { addOfferSet } from "../../src/lib/offers/sets";
import { clearOfferPrices } from "../../src/lib/offers/listing-actions";
import { createOffer } from "../../src/lib/offers/create";
import { listPreparingOffers } from "../../src/lib/offers/prepare";
import { setColnectConditionMapping } from "../../src/lib/colnect";
import { recordColnectMarketRead, setColnectMarketVerdict } from "../../src/lib/colnect-market";

// The Listing screen's Colnect price filter and Clear prices (#3041): the filter narrows to the
// offers on Colnect whose price is in one state — the state a pricing strategy reads — across every
// offer the other filters hold; Clear prices empties the stated price of the offers being prepared.

const ts = Date.now();

describe("the Listing screen's Colnect price filter and Clear prices (#3041)", () => {
  let userId: string;
  let collectionId: string;
  let colnectId: string;
  let elsewhereId: string;
  /** A copy of a stamp linked to Colnect item 101. */
  let linked: string;
  /** A copy of a stamp linked to Colnect item 102. */
  let linked2: string;
  /** A copy of a stamp with no Colnect link. */
  let unlinked: string;

  const listing = (amount: string) => ({
    saleCode: `s-${amount}-${Math.random()}`,
    grade: "4",
    gradeLabel: "U - Used",
    amount,
    currency: "EUR",
    originalPrice: null,
    seller: "someone",
    note: null as string | null,
  });
  const read = (items: Record<string, ReturnType<typeof listing>[]>) => ({
    signedInAs: "me",
    items: Object.entries(items).map(([colnect, offers]) => ({
      colnectId: colnect,
      offers,
      lots: offers.length,
      unreadable: 0,
      pages: 1,
      truncated: false,
    })),
  });

  async function offer(itemIds: string[], over: { price?: string; platform?: string; state?: "ready"; auction?: boolean } = {}) {
    const offerId = await createOffer(userId, collectionId, {
      platformId: over.platform ?? colnectId,
      url: null,
      price: over.price ?? "0.00",
      currency: "EUR",
      listingDate: null,
      ...(over.auction ? { listingType: "auction" as const } : {}),
    });
    await addOfferSet(userId, collectionId, offerId, itemIds);
    if (over.state) await prisma.offer.update({ where: { id: offerId }, data: { state: over.state } });
    return offerId;
  }

  const ids = async (filters: Parameters<typeof listPreparingOffers>[2]) =>
    (await listPreparingOffers(userId, collectionId, { pageSize: 100, states: ["preparing", "ready"], ...filters })).items
      .map((o) => o.id)
      .sort();

  before(async () => {
    userId = `test-user-colnectfilter-${ts}`;
    await prisma.user.create({
      data: { id: userId, name: "Test User", email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-colnectfilter-${ts}`, name: `Colnect filter ${ts}`, baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    colnectId = (
      await prisma.platform.create({
        data: { collectionId, name: "Colnect", platformModule: "colnect", platformCurrency: "EUR" },
      })
    ).id;
    elsewhereId = (await prisma.platform.create({ data: { collectionId, name: "Elsewhere", platformCurrency: "EUR" } })).id;
    const areaId = (await prisma.collectionArea.create({ data: { collectionId, name: "Poland" } })).id;
    const usedId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;
    await setColnectConditionMapping(userId, collectionId, usedId, "4");
    const copy = async (name: string, colnect: string | null) => {
      const stamp = await prisma.stamp.create({
        data: {
          collectionId,
          name,
          colnectId: colnect,
          stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
        },
      });
      return (await createItem(userId, collectionId, { stampId: stamp.id, conditionId: usedId, forSale: true })).id;
    };
    linked = await copy("Linked", "101");
    linked2 = await copy("Linked two", "102");
    unlinked = await copy("Unlinked", null);
  });

  after(async () => {
    await prisma.offer.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  it("narrows to each Colnect state, across the other filters, and never to an offer elsewhere", async () => {
    const notRead = await offer([linked]);
    const every = await offer([linked]);
    await recordColnectMarketRead(userId, collectionId, every, read({ "101": [listing("0.90"), listing("1.40")] }));
    const none = await offer([linked], { price: "2.00", state: "ready" });
    await recordColnectMarketRead(userId, collectionId, none, read({ "101": [] }));
    const some = await offer([linked, linked2]);
    await recordColnectMarketRead(userId, collectionId, some, read({ "101": [listing("0.80")], "102": [] }));
    const notLinked = await offer([unlinked]);
    const elsewhere = await offer([linked], { platform: elsewhereId });

    assert.deepEqual(await ids({ colnect: "not-read" }), [notRead]);
    assert.deepEqual(await ids({ colnect: "every-stamp" }), [every]);
    assert.deepEqual(await ids({ colnect: "no-offers" }), [none]);
    assert.deepEqual(await ids({ colnect: "some-stamps" }), [some]);
    assert.deepEqual(await ids({ colnect: "not-linked" }), [notLinked]);
    // With the other filters: the tab, the platform, *No price yet*.
    assert.deepEqual(await ids({ colnect: "no-offers", states: ["preparing"] }), []);
    assert.deepEqual(await ids({ colnect: "not-read", platformId: elsewhereId }), []);
    assert.deepEqual(await ids({ colnect: "every-stamp", noPrice: true }), [every]);
    // No filter: every offer, the one elsewhere too.
    const all = await ids({});
    assert.ok([notRead, every, none, some, notLinked, elsewhere].every((id) => all.includes(id)));
    // The first page's tab counts follow the filter.
    const page = await listPreparingOffers(userId, collectionId, { colnect: "no-offers", states: ["preparing", "ready"] });
    assert.deepEqual(page.counts, { preparing: 0, ready: 1, review: 0 });
  });

  it("splits the read offers into no warnings and any warning, a settled chip moving one across (#3086)", async () => {
    const clean = await offer([linked]);
    await recordColnectMarketRead(userId, collectionId, clean, read({ "101": [listing("0.90"), listing("1.40")] }));
    const setLike = await offer([linked]);
    const set = { ...listing("0.50"), saleCode: `set-${ts}`, note: "Set of 8 stamps" };
    await recordColnectMarketRead(userId, collectionId, setLike, read({ "101": [set, listing("1.40"), listing("1.60")] }));
    const outlier = await offer([linked]);
    await recordColnectMarketRead(userId, collectionId, outlier, read({ "101": [listing("0.05"), listing("1.40"), listing("1.60")] }));
    const notRead = await offer([linked]);

    const noWarnings = await ids({ colnect: "no-warnings" });
    const anyWarning = await ids({ colnect: "any-warning" });
    assert.ok(noWarnings.includes(clean));
    assert.ok(![setLike, outlier, notRead].some((id) => noWarnings.includes(id)));
    assert.deepEqual([setLike, outlier].every((id) => anyWarning.includes(id)), true);
    assert.ok(![clean, notRead].some((id) => anyWarning.includes(id)));
    assert.deepEqual(await ids({ colnect: "lowest-set-like" }), [setLike]);

    await setColnectMarketVerdict(userId, collectionId, setLike, set.saleCode, "out");
    assert.ok((await ids({ colnect: "no-warnings" })).includes(setLike));
    assert.ok(!(await ids({ colnect: "any-warning" })).includes(setLike));
  });

  it("clears the price of the offers being prepared, and names the Ready and the unpriced ones", async () => {
    const quick = await offer([linked], { price: "3.00" });
    const auction = await offer([linked]);
    await prisma.offer.update({ where: { id: auction }, data: { listingType: "auction", startingPrice: "4.00" } });
    const ready = await offer([linked], { price: "5.00", state: "ready" });
    const unpriced = await offer([linked]);

    const result = await clearOfferPrices(userId, collectionId, [quick, auction, ready, unpriced]);
    assert.deepEqual(result.succeeded, [quick, auction]);
    assert.deepEqual(
      result.skipped.map((s) => s.offerId),
      [ready, unpriced]
    );
    assert.match(result.skipped[0].message, /Ready offers keep their price/);
    assert.match(result.skipped[1].message, /no price to clear/);

    const after = await prisma.offer.findMany({
      where: { id: { in: [quick, auction, ready] } },
      select: { id: true, price: true, startingPrice: true },
    });
    const by = new Map(after.map((o) => [o.id, o]));
    assert.equal(by.get(quick)?.price.toFixed(2), "0.00");
    assert.equal(by.get(auction)?.startingPrice, null);
    assert.equal(by.get(ready)?.price.toFixed(2), "5.00");
  });
});
