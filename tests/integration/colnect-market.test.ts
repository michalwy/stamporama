import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { addOfferSet } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import { getOfferDetail } from "../../src/lib/offers/detail";
import {
  listPreparingOffers,
  readListingRowColnectMarket,
  readPrepareOffers,
} from "../../src/lib/offers/prepare";
import { setColnectConditionMapping } from "../../src/lib/colnect";
import { ColnectMarketReadError, recordColnectMarketRead, setColnectMarketVerdict } from "../../src/lib/colnect-market";
import {
  colnectMarketHeadline,
  colnectMarketHeadlineTotal,
  colnectMarketTaskItems,
} from "../../src/lib/colnect-market-rules";
import { PlatformFieldError, updatePlatform } from "../../src/lib/platforms";

// Check Colnect market (#2454) against a real database: a read the Assistant took is kept on the
// offer in the offer's currency, the collector's own listings set apart, and drawn as one row per
// condition named by the collection's mapping, the offer's own condition highlighted.

describe("Check Colnect market (#2454)", () => {
  let userId: string;
  let collectionId: string;
  let colnectId: string;
  let otherId: string;
  let offerId: string;
  let usedId: string;

  const offerRead = (over: Record<string, unknown> = {}) => ({
    saleCode: "s1",
    grade: "4",
    gradeLabel: "U - Used",
    amount: "0.25",
    currency: "EUR",
    originalPrice: null,
    seller: "someone",
    note: null,
    ...over,
  });
  const read = (offers: Record<string, unknown>[], signedInAs = "me") => ({
    signedInAs,
    items: [{ colnectId: "60512", offers, lots: 1, unreadable: 0, pages: 1, truncated: false }],
  });

  before(async () => {
    const ts = Date.now();
    userId = `test-user-colnect-market-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: "Test User",
        email: `test-colnect-market-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-colnect-market-${ts}`, name: "Market", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    colnectId = (
      await prisma.platform.create({
        data: { collectionId, name: "Colnect", platformModule: "colnect", platformCurrency: "PLN" },
      })
    ).id;
    otherId = (
      await prisma.platform.create({ data: { collectionId, name: "Elsewhere", platformCurrency: "PLN" } })
    ).id;
    const stampId = (
      await prisma.stamp.create({ data: { collectionId, name: "Knight", issuedYear: 1953, colnectId: "60512" } })
    ).id;
    usedId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;
    const mintId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Mint", abbreviation: "MNH", sortOrder: 1 } })
    ).id;
    await setColnectConditionMapping(userId, collectionId, usedId, "4");
    await setColnectConditionMapping(userId, collectionId, mintId, "1");
    await prisma.exchangeRate.createMany({
      data: [
        { collectionId, fromCurrency: "EUR", toCurrency: "EUR", rate: 1, fetchedAt: new Date() },
        { collectionId, fromCurrency: "EUR", toCurrency: "PLN", rate: 4, fetchedAt: new Date() },
      ],
    });

    offerId = await createOffer(userId, collectionId, {
      platformId: colnectId,
      url: null,
      listingType: "fixed",
      price: "0.00",
      currency: "PLN",
      listingDate: null,
    });
    const copy = (await createItem(userId, collectionId, { stampId, conditionId: usedId, forSale: true })).id;
    await addOfferSet(userId, collectionId, offerId, [copy]);

    // Another offer of this collection, live on Colnect under sale code `mine`.
    const live = await createOffer(userId, collectionId, {
      platformId: colnectId,
      url: null,
      listingType: "fixed",
      price: "1.00",
      currency: "PLN",
      listingDate: null,
    });
    await prisma.offer.update({ where: { id: live }, data: { colnectSaleId: "mine" } });
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  it("offers the card on Colnect only, asking about the item the offer is listed under", async () => {
    const detail = await getOfferDetail(userId, collectionId, offerId);
    assert.deepEqual(detail?.colnectMarket?.targets, [{ colnectId: "60512", label: "Knight", grades: ["4"], copies: 1 }]);
    assert.equal(detail?.colnectMarket?.readAt, null);
    assert.equal(detail?.colnectMarket?.step, "0.01");

    const elsewhere = await createOffer(userId, collectionId, {
      platformId: otherId,
      url: null,
      listingType: "fixed",
      price: "0.00",
      currency: "PLN",
      listingDate: null,
    });
    assert.equal((await getOfferDetail(userId, collectionId, elsewhere))?.colnectMarket, null);
    await assert.rejects(recordColnectMarketRead(userId, collectionId, elsewhere, read([])), ColnectMarketReadError);
  });

  it("keeps a read in the offer's currency, own listings set apart, and draws it per condition", async () => {
    await recordColnectMarketRead(
      userId,
      collectionId,
      offerId,
      read([
        offerRead({ amount: "0.25" }),
        offerRead({ saleCode: "s2", amount: "1.00", note: "Cachet rond" }),
        offerRead({ saleCode: "mine", amount: "0.10" }),
        offerRead({ saleCode: "s3", amount: "0.05", seller: "ME" }),
        offerRead({ saleCode: "s4", grade: "1", gradeLabel: "MNH - Mint Never Hinged", amount: "2.00" }),
      ])
    );
    const market = (await getOfferDetail(userId, collectionId, offerId))!.colnectMarket!;
    assert.ok(market.readAt instanceof Date);
    const rows = market.view.items[0].rows!;
    const used = rows.find((r) => r.key === "4")!;
    assert.equal(used.name, "Used");
    assert.equal(used.colnectGrade, "U");
    assert.equal(used.highlighted, true);
    // 0.25 € and 1.00 € at 4 PLN/€, the two of the collector's own counted apart.
    assert.deepEqual([used.lowest, used.median, used.count, used.ownCount], ["1.00", "2.50", 2, 2]);
    assert.equal(used.dots[1].note, "Cachet rond");
    assert.equal(used.dots[0].converted, true);
    const mint = rows.find((r) => r.key === "1")!;
    assert.deepEqual([mint.name, mint.highlighted, mint.lowest], ["Mint", false, "8.00"]);
    assert.equal(rows.find((r) => r.key === "2")!.count, 0);
    assert.equal(market.view.items[0].lots, 1);

    const stored = await prisma.offer.findUniqueOrThrow({ where: { id: offerId }, select: { colnectMarketRead: true } });
    assert.equal(JSON.stringify(stored.colnectMarketRead).includes("someone"), false);
  });

  it("draws the same read on the offer's Prepare row as on its own screen (#2808)", async () => {
    const [row] = await readPrepareOffers(userId, collectionId, [offerId]);
    const detail = (await getOfferDetail(userId, collectionId, offerId))!.colnectMarket;
    assert.ok(row.colnectMarket?.readAt instanceof Date);
    assert.deepEqual(row.colnectMarket, detail);

    const elsewhere = await createOffer(userId, collectionId, {
      platformId: otherId,
      url: null,
      listingType: "fixed",
      price: "0.00",
      currency: "PLN",
      listingDate: null,
    });
    const [other] = await readPrepareOffers(userId, collectionId, [elsewhere]);
    assert.equal(other.colnectMarket, null);
  });

  it("replaces the last read with the next", async () => {
    await recordColnectMarketRead(userId, collectionId, offerId, read([]));
    const market = (await getOfferDetail(userId, collectionId, offerId))!.colnectMarket!;
    assert.equal(market.view.anyListings, false);
  });

  it("refuses a read it cannot understand, and keeps the last one", async () => {
    await recordColnectMarketRead(userId, collectionId, offerId, read([offerRead()]));
    await assert.rejects(
      recordColnectMarketRead(userId, collectionId, offerId, read([offerRead({ amount: "free" })])),
      ColnectMarketReadError
    );
    const market = (await getOfferDetail(userId, collectionId, offerId))!.colnectMarket!;
    assert.equal(market.view.items[0].rows!.find((r) => r.key === "4")!.count, 1);
  });

  it("keeps the collector's word on a listing through the next read, and drops it with the listing (#3085)", async () => {
    const setRead = () =>
      read([
        offerRead({ saleCode: "set", amount: "0.25", note: "Set of 8 stamps Mi:PL 1338A-45A" }),
        offerRead({ saleCode: "s2", amount: "1.00" }),
        offerRead({ saleCode: "s5", amount: "1.50" }),
      ]);
    const used = async () => (await getOfferDetail(userId, collectionId, offerId))!.colnectMarket!.view.items[0].rows!.find((r) => r.key === "4")!;

    await recordColnectMarketRead(userId, collectionId, offerId, setRead());
    let row = await used();
    assert.equal(row.lowestListing?.saleCode, "set");
    assert.deepEqual(row.lowestListing?.setLike.map((m) => m.text), ["Set", "8 stamps", "1338A-45A"]);

    await setColnectMarketVerdict(userId, collectionId, offerId, "set", "out");
    row = await used();
    // 1.00 € and 1.50 € at 4 PLN/€; the set left out of every figure.
    assert.deepEqual([row.lowest, row.count, row.leftOut.map((l) => l.saleCode)], ["4.00", 2, ["set"]]);

    await recordColnectMarketRead(userId, collectionId, offerId, setRead());
    row = await used();
    assert.deepEqual([row.lowest, row.leftOut.length], ["4.00", 1]);

    await setColnectMarketVerdict(userId, collectionId, offerId, "set", null);
    assert.equal((await used()).lowest, "1.00");

    await setColnectMarketVerdict(userId, collectionId, offerId, "set", "out");
    await recordColnectMarketRead(userId, collectionId, offerId, read([offerRead({ saleCode: "s2", amount: "1.00" })]));
    const stored = await prisma.offer.findUniqueOrThrow({ where: { id: offerId }, select: { colnectMarketRead: true } });
    assert.equal((stored.colnectMarketRead as { verdicts?: unknown }).verdicts, undefined);

    await assert.rejects(setColnectMarketVerdict(userId, collectionId, offerId, "gone", "out"), ColnectMarketReadError);
    await assert.rejects(setColnectMarketVerdict("someone-else", collectionId, offerId, "s2", "out"), ColnectMarketReadError);
  });

  it("counts a lot of exactly a set offer's stamps as a price of the whole offer (#3087)", async () => {
    const second = (
      await prisma.stamp.create({ data: { collectionId, name: "Knight II", issuedYear: 1953, colnectId: "60513" } })
    ).id;
    const first = (await prisma.stamp.findFirstOrThrow({ where: { collectionId, colnectId: "60512" } })).id;
    const setOffer = await createOffer(userId, collectionId, {
      platformId: colnectId,
      url: null,
      listingType: "fixed",
      price: "0.00",
      currency: "EUR",
      listingDate: null,
    });
    const a = (await createItem(userId, collectionId, { stampId: first, conditionId: usedId, forSale: true })).id;
    const b = (await createItem(userId, collectionId, { stampId: second, conditionId: usedId, forSale: true })).id;
    await addOfferSet(userId, collectionId, setOffer, [a, b]);

    const before = (await getOfferDetail(userId, collectionId, setOffer))!.colnectMarket!;
    assert.deepEqual(colnectMarketTaskItems(before.targets).wholeOffer, { grades: ["4", "4"] });

    const items = [{ colnectId: "60512" }, { colnectId: "60513" }];
    await recordColnectMarketRead(userId, collectionId, setOffer, {
      signedInAs: "me",
      items: [
        { colnectId: "60512", offers: [offerRead({ saleCode: "x1", amount: "1.00" })], lots: 2, unreadable: 0, pages: 1, truncated: false },
        { colnectId: "60513", offers: [offerRead({ saleCode: "x2", amount: "1.50" })], lots: 2, unreadable: 0, pages: 1, truncated: false },
      ],
      lots: [
        { saleCode: "lot1", amount: "2.00", currency: "EUR", originalPrice: null, seller: "someone", note: null, items: items.map((i) => ({ ...i, grade: "4" })) },
        { saleCode: "lot2", amount: "1.20", currency: "EUR", originalPrice: null, seller: "me", note: null, items: items.map((i) => ({ ...i, grade: "4" })) },
      ],
      lotsUnchecked: 1,
    });

    const market = (await getOfferDetail(userId, collectionId, setOffer))!.colnectMarket!;
    assert.deepEqual(
      market.view.wholeOffer.map((w) => [w.kind, w.saleCode, w.amount]),
      [["lot", "lot1", "8.00"]] // the offer's currency, PLN at 4 to the euro
    );
    assert.equal(market.view.lotsUnchecked, 1);
    assert.deepEqual(market.view.items.map((i) => i.lots), [0, 0]);
    const total = colnectMarketHeadlineTotal(colnectMarketHeadline(market.view), market.view.wholeOffer);
    assert.deepEqual([total?.lowest, total?.median, total?.wholeOffer], ["8.00", "9.00", 1]);
  });

  it("takes the step from the Colnect platform's settings, and only there", async () => {
    const platform = await prisma.platform.findUniqueOrThrow({ where: { id: colnectId } });
    const saved = await updatePlatform(userId, collectionId, colnectId, {
      name: platform.name,
      platformCurrency: "PLN",
      marketPriceStep: "0.05",
    });
    assert.equal(saved.marketPriceStep, "0.05");
    assert.equal((await getOfferDetail(userId, collectionId, offerId))!.colnectMarket!.step, "0.05");
    await assert.rejects(
      updatePlatform(userId, collectionId, colnectId, { name: platform.name, platformCurrency: "PLN", marketPriceStep: "0" }),
      PlatformFieldError
    );
    const other = await updatePlatform(userId, collectionId, otherId, {
      name: "Elsewhere",
      platformCurrency: "PLN",
      marketPriceStep: "0.05",
    });
    assert.equal(other.marketPriceStep, null);
  });

  it("narrows Prepare to the linked offers or to those with an unlinked stamp, and counts the Items rows (#2810)", async () => {
    const stampId = (await prisma.stamp.create({ data: { collectionId, name: "Unlinked", issuedYear: 1954 } })).id;
    const unlinked = await createOffer(userId, collectionId, {
      platformId: colnectId,
      url: null,
      listingType: "fixed",
      price: "0.00",
      currency: "PLN",
      listingDate: null,
    });
    const copy = (await createItem(userId, collectionId, { stampId, conditionId: usedId, forSale: true })).id;
    await addOfferSet(userId, collectionId, unlinked, [copy]);

    const ids = async (links?: "linked" | "missing") =>
      (await listPreparingOffers(userId, collectionId, { platformId: colnectId, links, pageSize: 100 })).items.map((o) => o.id);
    const missing = await ids("missing");
    assert.ok(missing.includes(unlinked));
    assert.ok(!missing.includes(offerId));
    const linked = await ids("linked");
    assert.ok(linked.includes(offerId));
    assert.ok(!linked.includes(unlinked));
    const all = await ids();
    assert.ok(all.includes(offerId) && all.includes(unlinked));

    const [row] = await readPrepareOffers(userId, collectionId, [unlinked]);
    assert.equal(row.platformItemCount, 1);
    assert.ok(row.readyBlockers.some((b) => b.code === "missing-catalog-id"));
  });

  it("reads a live or Ready row's market back after a read, not only a Preparing one's (#3088)", async () => {
    for (const state of ["ready", "active", "paused"] as const) {
      await prisma.offer.update({ where: { id: offerId }, data: { state } });
      await recordColnectMarketRead(userId, collectionId, offerId, read([offerRead()]));
      const market = await readListingRowColnectMarket(userId, collectionId, offerId);
      assert.ok(market, `a ${state} row keeps its Colnect market`);
      assert.equal(market.targets.length, 1);
      assert.ok(market.readAt instanceof Date);
    }
    await prisma.offer.update({ where: { id: offerId }, data: { state: "sold" } });
    assert.equal(await readListingRowColnectMarket(userId, collectionId, offerId), null);
    await prisma.offer.update({ where: { id: offerId }, data: { state: "preparing" } });
  });
});
