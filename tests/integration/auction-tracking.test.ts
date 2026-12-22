import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import {
  createAuctionLot,
  createAuctionSale,
  deleteAuctionSale,
  findOpenAuctionSale,
  getAuctionSaleDetail,
  getAuctionSellerDefaults,
  listAuctionLots,
  auctionLotFilterCounts,
  auctionLotExposure,
  recordAuctionLotTransition,
  setAuctionLotBid,
  setAuctionLotMyBid,
  touchAuctionLotChecked,
  updateAuctionLot,
} from "../../src/lib/auctions";

// Auction tracking (#350–#352; ADR-0021). Three things are worth a real database: the **open-sale
// matching** that lets a lot be added by naming seller and platform, the seeding of the seller's
// terms onto the sale (and their independence from the contact afterwards), and the `checkedAt`
// stamping that the staleness signal is built on.

describe("auction tracking (#351/#352)", () => {
  let userId: string;
  let collectionId: string;
  let sellerId: string;
  let platformId: string;
  let otherSellerId: string;

  const hourFromNow = () => new Date(Date.now() + 60 * 60 * 1000);

  before(async () => {
    const ts = Date.now();
    userId = `test-user-auction-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User auction-${ts}`,
        email: `test-auction-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const col = await prisma.collection.create({
      data: {
        slug: `col-auction-${ts}`,
        name: `Collection auction-${ts}`,
        baseCurrency: "EUR",
        ownerId: userId,
      },
    });
    collectionId = col.id;
    sellerId = (
      await prisma.contact.create({
        data: {
          collectionId,
          name: "Philkam",
          seller: true,
          defaultCurrency: "PLN",
          defaultShippingCost: "15.00",
          buyerPremiumPercent: "10.00",
          buyerPremiumFixed: "2.00",
        },
      })
    ).id;
    otherSellerId = (
      await prisma.contact.create({ data: { collectionId, name: "Köhler", seller: true } })
    ).id;
    platformId = (
      await prisma.platform.create({ data: { collectionId, name: "Allegro" } })
    ).id;
  });

  it("seeds a new sale from the seller's own terms and keeps them independent afterwards", async () => {
    const saleId = await createAuctionSale(userId, collectionId, {
      sellerId,
      platformId,
      name: null,
      url: null,
      endsAt: null,
      currency: "",
      shippingCost: null,
      premiumPercent: null,
      premiumFixed: null,
    });
    const sale = await getAuctionSaleDetail(userId, collectionId, saleId);
    assert.equal(sale.currency, "PLN");
    assert.equal(sale.shippingCost, "15.00");
    assert.equal(sale.premiumPercent, "10.00");
    assert.equal(sale.premiumFixed, "2.00");
    // Blank name derives `Seller · Platform` — what actually identifies a marketplace basket.
    assert.equal(sale.name, "Philkam · Allegro");

    // Raising the seller's premium must not re-price a parcel already being tracked (#308/#319).
    await prisma.contact.update({
      where: { id: sellerId },
      data: { buyerPremiumPercent: "25.00" },
    });
    const again = await getAuctionSaleDetail(userId, collectionId, saleId);
    assert.equal(again.premiumPercent, "10.00");
    await prisma.contact.update({
      where: { id: sellerId },
      data: { buyerPremiumPercent: "10.00" },
    });
  });

  // A seller met for the first time has no currency of their own, and that is the common case for
  // the add-lot dialog: it creates the contact as it creates the lot. The platform's own fixed
  // currency (#196) answers it before the collection's base does — a lot on a zloty-only
  // marketplace was landing in a EUR sale.
  it("falls back to the platform's currency, then the collection's base, for a seller with none", async () => {
    await prisma.platform.update({
      where: { id: platformId },
      data: { platformCurrency: "PLN" },
    });
    const onPlatform = await createAuctionSale(userId, collectionId, {
      sellerId: otherSellerId,
      platformId,
      name: null,
      url: null,
      endsAt: null,
      currency: "",
      shippingCost: null,
      premiumPercent: null,
      premiumFixed: null,
    });
    assert.equal((await getAuctionSaleDetail(userId, collectionId, onPlatform)).currency, "PLN");

    // The seller still wins when they have one: an aggregator carries houses trading in EUR, CHF
    // and GBP alike, so the platform can never overrule them.
    const sellerWins = await createAuctionSale(userId, collectionId, {
      sellerId,
      platformId,
      name: "Second parcel",
      url: null,
      endsAt: null,
      currency: "",
      shippingCost: null,
      premiumPercent: null,
      premiumFixed: null,
    });
    assert.equal((await getAuctionSaleDetail(userId, collectionId, sellerWins)).currency, "PLN");

    // Neither side says anything: the collection's base, rather than a hard-coded currency.
    await prisma.platform.update({ where: { id: platformId }, data: { platformCurrency: null } });
    const neither = await createAuctionSale(userId, collectionId, {
      sellerId: otherSellerId,
      platformId,
      name: "Third parcel",
      url: null,
      endsAt: null,
      currency: "",
      shippingCost: null,
      premiumPercent: null,
      premiumFixed: null,
    });
    assert.equal((await getAuctionSaleDetail(userId, collectionId, neither)).currency, "EUR");

    // Housekeeping: these parcels are open sales for their pairs, and the matching tests that
    // follow expect the first sale to be the only one — and creating a sale also *remembers* the
    // platform on its seller, which a later test reads as never-tracked.
    await prisma.auctionSale.deleteMany({
      where: { id: { in: [onPlatform, sellerWins, neither] } },
    });
    await prisma.contact.update({
      where: { id: otherSellerId },
      data: { defaultAuctionPlatformId: null },
    });
  });

  it("proposes the open sale for a seller + platform pair, and only that pair", async () => {
    const proposal = await findOpenAuctionSale(userId, collectionId, sellerId, platformId);
    assert.ok(proposal, "the open sale for the pair should be proposed");
    assert.equal(proposal.currency, "PLN");

    // A different seller on the same platform is a different parcel.
    assert.equal(await findOpenAuctionSale(userId, collectionId, otherSellerId, platformId), null);

    // A closed sale is never proposed: winning after the parcel shipped starts a second one.
    await prisma.auctionSale.update({ where: { id: proposal.id }, data: { status: "closed" } });
    assert.equal(await findOpenAuctionSale(userId, collectionId, sellerId, platformId), null);
    await prisma.auctionSale.update({ where: { id: proposal.id }, data: { status: "open" } });
  });

  it("stamps checkedAt when a bid is recorded, and again when it is only confirmed", async () => {
    const sale = await findOpenAuctionSale(userId, collectionId, sellerId, platformId);
    assert.ok(sale);
    const lotId = await createAuctionLot(userId, collectionId, {
      auctionSaleId: sale.id,
      lotNo: "12",
      url: null,
      title: "Poland 1919 set",
      endsAt: hourFromNow(),
      startingPrice: "20.00",
      currentBid: "40.00",
      myBid: null,
      maxBid: "80.00",
      notes: null,
    });

    const created = await prisma.auctionLot.findUniqueOrThrow({
      where: { id: lotId },
      select: { checkedAt: true },
    });
    assert.ok(created.checkedAt, "recording a bid is an observation and must carry its time");

    // Editing something that is not the bid must not make a stale reading look current.
    await updateAuctionLot(userId, collectionId, lotId, {
      auctionSaleId: sale.id,
      lotNo: "12",
      url: null,
      title: "Poland 1919 set, mint",
      endsAt: hourFromNow(),
      startingPrice: "20.00",
      currentBid: "40.00",
      myBid: null,
      maxBid: "80.00",
      notes: null,
    });
    const afterTitleEdit = await prisma.auctionLot.findUniqueOrThrow({
      where: { id: lotId },
      select: { checkedAt: true },
    });
    assert.equal(afterTitleEdit.checkedAt?.getTime(), created.checkedAt.getTime());

    // The inline refresh stamps even when the figure has not moved: "still at 40" is the
    // observation the staleness signal is asking for.
    await new Promise((r) => setTimeout(r, 5));
    await touchAuctionLotChecked(userId, collectionId, lotId);
    const touched = await prisma.auctionLot.findUniqueOrThrow({
      where: { id: lotId },
      select: { checkedAt: true },
    });
    assert.ok(touched.checkedAt!.getTime() > created.checkedAt.getTime());

    // Clearing the bid clears the observation with it — there is then nothing to date.
    await setAuctionLotBid(userId, collectionId, lotId, null);
    const cleared = await prisma.auctionLot.findUniqueOrThrow({
      where: { id: lotId },
      select: { currentBid: true, checkedAt: true },
    });
    assert.equal(cleared.currentBid, null);
    assert.equal(cleared.checkedAt, null);

    // The starting price is untouched by any of it: it is what the lot opened at, not an
    // observation of what it is at now.
    const start = await prisma.auctionLot.findUniqueOrThrow({
      where: { id: lotId },
      select: { startingPrice: true },
    });
    assert.equal(start.startingPrice?.toFixed(2), "20.00");

    await setAuctionLotBid(userId, collectionId, lotId, "55.00");
  });

  it("costs a lot all-in with the premium, and the parcel with shipping once", async () => {
    const sale = await findOpenAuctionSale(userId, collectionId, sellerId, platformId);
    assert.ok(sale);
    await createAuctionLot(userId, collectionId, {
      auctionSaleId: sale.id,
      lotNo: "13",
      url: null,
      title: "Second lot",
      endsAt: hourFromNow(),
      startingPrice: null,
      currentBid: "100.00",
      myBid: null,
      maxBid: null,
      notes: null,
    });

    const detail = await getAuctionSaleDetail(userId, collectionId, sale.id);
    const second = detail.lots.find((l) => l.lotNo === "13");
    // 100 + 10% + 2 fixed — no shipping on the row, because the parcel ships once.
    assert.equal(second?.allIn, "112.00");
    // 155 in bids, premium on both lots, and 15 shipping added once:
    // (55 + 5.5 + 2) + (100 + 10 + 2) + 15 = 189.50
    assert.equal(detail.summary.bidTotal, "155.00");
    assert.equal(detail.summary.allInTotal, "189.50");
    assert.equal(detail.summary.payableCount, 2);
  });

  it("derives where the collector stands, and how much room a ceiling leaves", async () => {
    const sale = await findOpenAuctionSale(userId, collectionId, sellerId, platformId);
    assert.ok(sale);
    const detail = await getAuctionSaleDetail(userId, collectionId, sale.id);
    const lot = detail.lots.find((l) => l.lotNo === "12");
    assert.ok(lot);
    // Nothing placed yet: the question has no answer, which is not the same as "leading".
    assert.equal(lot.myBid, null);
    assert.equal(lot.standing, null);

    // The ceiling is 80 all-in on a 10% + 2 seller, so the most that fits is (80 − 2) / 1.1.
    assert.equal(lot.bidRoom, "70.90");

    await setAuctionLotMyBid(userId, collectionId, lot.id, lot.bidRoom);
    const after = (await getAuctionSaleDetail(userId, collectionId, sale.id)).lots.find((l) => l.id === lot.id);
    // 70.90 placed against a lot standing at 55 — still in front.
    assert.equal(after?.myBid, "70.90");
    assert.equal(after?.standing, "leading");
    // What that commitment costs: 70.90 + 10% + 2 = 79.99, just inside the 80 ceiling.
    assert.equal(after?.myAllIn, "79.99");
    assert.equal(after?.myBidOverCeiling, false);

    // A bid past the room the ceiling leaves is the collector's own doing, and is flagged apart
    // from the price having run away from them.
    await setAuctionLotMyBid(userId, collectionId, lot.id, "80.00");
    const over = (await getAuctionSaleDetail(userId, collectionId, sale.id)).lots.find((l) => l.id === lot.id);
    assert.equal(over?.myAllIn, "90.00");
    assert.equal(over?.myBidOverCeiling, true);
    await setAuctionLotMyBid(userId, collectionId, lot.id, "70.90");

    // Recording a bid is a commitment, not an observation: `checkedAt` must not move with it.
    const stamped = await prisma.auctionLot.findUniqueOrThrow({
      where: { id: lot.id },
      select: { checkedAt: true },
    });
    await new Promise((r) => setTimeout(r, 5));
    await setAuctionLotMyBid(userId, collectionId, lot.id, "72.00");
    const restamped = await prisma.auctionLot.findUniqueOrThrow({
      where: { id: lot.id },
      select: { checkedAt: true },
    });
    assert.equal(restamped.checkedAt?.getTime(), stamped.checkedAt?.getTime());

    // The price passing the placed bid flips the standing, with nothing else touched.
    await setAuctionLotBid(userId, collectionId, lot.id, "90.00");
    const outbid = (await getAuctionSaleDetail(userId, collectionId, sale.id)).lots.find((l) => l.id === lot.id);
    assert.equal(outbid?.standing, "outbid");
    await setAuctionLotBid(userId, collectionId, lot.id, "55.00");
  });

  it("lists lots flat across sales and facets the filters", async () => {
    const { items } = await listAuctionLots(userId, collectionId);
    assert.equal(items.length, 2);
    // The flat list carries the sale as a column, so a row names its own settlement.
    assert.ok(items.every((l) => l.saleName === "Philkam · Allegro"));

    const counts = await auctionLotFilterCounts(userId, collectionId, {});
    assert.equal(counts.outcomes.pending, 2);
    assert.equal(counts.sellers[sellerId], 2);
    assert.equal(counts.platforms[platformId], 2);
    assert.equal(counts.total, 2);
    assert.equal(counts.unfiltered, 2, "nothing narrowing: the two counts agree");

    // A seller with no lots narrows to nothing rather than falling back to everything.
    const narrowed = await listAuctionLots(userId, collectionId, { sellerId: otherSellerId });
    assert.equal(narrowed.items.length, 0);
  });

  /**
   * The denominator the band above the rows reports against (#1018) — *"8 of 143"*. Every filter on
   * this list is remembered now, so the band is what stops a list narrowed by yesterday's choice
   * from being narrowed silently, and a denominator that moved with the filters would say nothing:
   * `8 of 8` is what a broken one looks like, and it looks exactly like a list nobody has narrowed.
   */
  it("counts the whole watchlist as the baseline a narrowed list is reported against", async () => {
    const whole = await auctionLotFilterCounts(userId, collectionId, {});
    assert.equal(whole.unfiltered, 2);

    // Narrowing to a seller with nothing on the watchlist moves `total` and leaves the baseline
    // alone — which is the only shape in which the fraction says how much is being hidden.
    const empty = await auctionLotFilterCounts(userId, collectionId, { sellerId: otherSellerId });
    assert.equal(empty.total, 0);
    assert.equal(empty.unfiltered, 2, "the baseline ignores what is selected");

    // Every narrowing behaves the same way, including the four that only started being remembered
    // with this change — a stored `ended` window is the case the band exists for.
    for (const filters of [
      { closing: "ended" as const },
      { undescribed: true },
      { search: "nothing here matches this" },
      { outcome: "won" as const },
    ]) {
      const counts = await auctionLotFilterCounts(userId, collectionId, filters);
      assert.equal(
        counts.unfiltered,
        2,
        `${JSON.stringify(filters)} moved the baseline it is meant to be reported against`
      );
      assert.ok(counts.total <= counts.unfiltered, "a narrowed list cannot show more than the whole");
    }
  });

  /**
   * The *any* rows of the two dropdowns the outcome and closing chips became (#1070).
   *
   * Each is a facet row like every other control here — its own dimension dropped, the rest kept
   * (#1029) — and the reason both are **counted** rather than summed from the options beneath them
   * is exactly what this test pins. `sumCounts` works for the two party rows because those options
   * partition the list; neither of these does.
   */
  it("counts each dropdown's *any* row with its own dimension dropped, and not by summing", async () => {
    const anySellerId = (
      await prisma.contact.create({ data: { collectionId, name: "Any-row house" } })
    ).id;
    const saleId = await createAuctionSale(userId, collectionId, {
      sellerId: anySellerId,
      platformId,
      name: "Any-row sale",
      url: null,
      endsAt: null,
      currency: "EUR",
      shippingCost: null,
      premiumPercent: null,
      premiumFixed: null,
    });
    const lot = (lotNo: string) =>
      createAuctionLot(userId, collectionId, {
        auctionSaleId: saleId,
        lotNo,
        url: null,
        title: `Lot ${lotNo}`,
        // Inside the hour, so this lot is counted by **both** the `today` and the `week` window.
        endsAt: hourFromNow(),
        startingPrice: null,
        currentBid: "10.00",
        myBid: "50.00",
        maxBid: "50.00",
        notes: null,
      });
    await lot("201");
    const wonLotId = await lot("202");
    await recordAuctionLotTransition(userId, collectionId, wonLotId, {
      status: "closed",
      finalPrice: "30.00",
      wonTie: null,
    });

    const counts = (filters: Parameters<typeof auctionLotFilterCounts>[2]) =>
      auctionLotFilterCounts(userId, collectionId, { ...filters, sellerId: anySellerId });

    // **Outcome.** Each of the five options pins an explicit outcome, which wins over the
    // hide-closed default (#504) — so together they describe the mixed list while *Any outcome*
    // describes the open lots alone. Summing them would print the mixed total over a list holding
    // one lot, which is the failure #1029 fixed one control along.
    const openOnly = await counts({});
    assert.equal(openOnly.allOutcomes, 1, "*Any outcome* obeys the hide-closed default");
    assert.equal(openOnly.outcomes.pending, 1);
    assert.equal(openOnly.outcomes.won, 1);
    assert.notEqual(
      openOnly.allOutcomes,
      (openOnly.outcomes.pending ?? 0) + (openOnly.outcomes.won ?? 0),
      "summing the options is exactly what this row must not do"
    );

    // *Show closed* is what the row moves with, and it is the switch drawn inside this very
    // control — so opening the panel and ticking it makes the number above it change.
    assert.equal((await counts({ includeClosed: true })).allOutcomes, 2);

    // …and it drops its own dimension, like every other facet: picking an outcome does not change
    // what choosing *Any outcome* would show.
    assert.equal((await counts({ outcome: "won" })).allOutcomes, openOnly.allOutcomes);

    // **Closing.** The three windows overlap by construction — this lot closes within the hour, so
    // `today` and `week` both hold it — which is why their total is not a number about anything.
    assert.equal(openOnly.closing.today, 1);
    assert.equal(openOnly.closing.week, 1);
    assert.equal(openOnly.allClosing, 1, "*Any time* is the list with the window dropped");
    assert.notEqual(
      openOnly.allClosing,
      openOnly.closing.today + openOnly.closing.week + openOnly.closing.ended,
      "the windows overlap, so summing double-counts"
    );
    assert.equal((await counts({ closing: "ended" })).allClosing, openOnly.allClosing);

    await prisma.auctionLot.deleteMany({ where: { auctionSaleId: saleId } });
    await prisma.auctionSale.delete({ where: { id: saleId } });
    await prisma.contact.delete({ where: { id: anySellerId } });
  });

  // The watchlist is what is still to be decided (#504). Its own sale, so closing a lot here does
  // not move the figures the tests above and below assert on.
  it("keeps closed lots out of the list until they are asked for", async () => {
    // Its own seller too: creating a sale is what teaches a seller its default platform, and the
    // test below asserts on a seller that has never been bid with.
    const hiddenSellerId = (
      await prisma.contact.create({ data: { collectionId, name: "Hidden-by-default house" } })
    ).id;
    const saleId = await createAuctionSale(userId, collectionId, {
      sellerId: hiddenSellerId,
      platformId,
      name: "Hidden-by-default sale",
      url: null,
      endsAt: null,
      currency: "EUR",
      shippingCost: null,
      premiumPercent: null,
      premiumFixed: null,
    });
    const lot = (lotNo: string) =>
      createAuctionLot(userId, collectionId, {
        auctionSaleId: saleId,
        lotNo,
        url: null,
        title: `Lot ${lotNo}`,
        endsAt: hourFromNow(),
        startingPrice: null,
        currentBid: "10.00",
        myBid: "50.00",
        maxBid: "50.00",
        notes: null,
      });
    const openLotId = await lot("101");
    const wonLotId = await lot("102");
    await recordAuctionLotTransition(userId, collectionId, wonLotId, {
      status: "closed",
      finalPrice: "30.00",
      wonTie: null,
    });

    const inSale = async (filters: Parameters<typeof listAuctionLots>[2]) =>
      new Set(
        (await listAuctionLots(userId, collectionId, { ...filters, sellerId: hiddenSellerId })).items.map(
          (l) => l.id
        )
      );

    assert.deepEqual(await inSale({}), new Set([openLotId]), "a won lot is filed, not pending");
    assert.deepEqual(
      await inSale({ includeClosed: true }),
      new Set([openLotId, wonLotId]),
      "Show closed is the way back to both halves at once"
    );
    // An explicit outcome chip is already a request for closed lots, so the toggle has no say.
    assert.deepEqual(await inSale({ outcome: "won" }), new Set([wonLotId]));
    assert.deepEqual(await inSale({ outcome: "pending" }), new Set([openLotId]));

    // Each chip's own count is unaffected — a facet ignores its own dimension, so it never had the
    // default applied to it in the first place.
    const counts = await auctionLotFilterCounts(userId, collectionId, {
      sellerId: hiddenSellerId,
    });
    assert.equal(counts.outcomes.pending, 1);
    assert.equal(counts.outcomes.won, 1);
    // …while the total describes what the list is actually showing.
    assert.equal(counts.total, 1);
    assert.equal(
      (await auctionLotFilterCounts(userId, collectionId, {
        sellerId: hiddenSellerId,
        includeClosed: true,
      })).total,
      2
    );

    // `includeClosed` **widens** the list, so the band's baseline has to widen with it (#1018).
    // Held fixed, a collection of three open lots and one closed one showing all four would read
    // "4 of 3", which is the fraction saying the arithmetic is broken rather than saying anything
    // about the filters. Both here count the whole collection, not just this seller's sale.
    const openOnly = await auctionLotFilterCounts(userId, collectionId, {});
    const withClosed = await auctionLotFilterCounts(userId, collectionId, { includeClosed: true });
    assert.equal(withClosed.unfiltered, openOnly.unfiltered + 1);
    assert.ok(withClosed.total <= withClosed.unfiltered);

    await prisma.auctionLot.deleteMany({ where: { auctionSaleId: saleId } });
    await prisma.auctionSale.delete({ where: { id: saleId } });
    await prisma.contact.delete({ where: { id: hiddenSellerId } });
  });

  it("remembers which platform a seller was last tracked on", async () => {
    // Written server-side, because a seller and a platform typed in by name only become contacts
    // once the server has resolved them — that is where both ids first exist.
    const defaults = await getAuctionSellerDefaults(userId, collectionId, sellerId);
    assert.equal(defaults?.defaultPlatform?.id, platformId);
    assert.equal(defaults?.defaultPlatform?.name, "Allegro");

    // A seller never bid with remembers nothing, rather than inheriting someone else's platform.
    const untouched = await getAuctionSellerDefaults(userId, collectionId, otherSellerId);
    assert.equal(untouched?.defaultPlatform, null);

    // The next lot on another platform moves the memory with it.
    const otherPlatformId = (
      await prisma.platform.create({
        data: { collectionId, name: "philasearch" },
      })
    ).id;
    const otherSaleId = await createAuctionSale(userId, collectionId, {
      sellerId,
      platformId: otherPlatformId,
      name: "Köhler 385",
      url: null,
      endsAt: null,
      currency: "EUR",
      shippingCost: null,
      premiumPercent: null,
      premiumFixed: null,
    });
    const moved = await getAuctionSellerDefaults(userId, collectionId, sellerId);
    assert.equal(moved?.defaultPlatform?.id, otherPlatformId);
    await prisma.auctionSale.delete({ where: { id: otherSaleId } });
  });

  it("refuses to delete a sale that still holds lots", async () => {
    const sale = await findOpenAuctionSale(userId, collectionId, sellerId, platformId);
    assert.ok(sale);
    await assert.rejects(deleteAuctionSale(userId, collectionId, sale.id), /still holds/);
  });

  // Amounts read in the collection's own currency (#498). The rate is seeded rather than fetched —
  // the snapshot is the collection's cached ECB table (#20), so nothing here depends on the ECB
  // being reachable — and what is actually asserted is which rate each lot answers with.
  it("reads a foreign-currency sale in the base currency, and keeps a result's own rate", async () => {
    await prisma.exchangeRate.deleteMany({ where: { collectionId } });
    const seedRates = async (pln: number) => {
      await prisma.exchangeRate.deleteMany({ where: { collectionId } });
      await prisma.exchangeRate.createMany({
        data: [
          { collectionId, fromCurrency: "EUR", toCurrency: "EUR", rate: 1, fetchedAt: new Date() },
          { collectionId, fromCurrency: "EUR", toCurrency: "PLN", rate: pln, fetchedAt: new Date() },
        ],
      });
    };
    await seedRates(4);

    const saleId = await createAuctionSale(userId, collectionId, {
      sellerId: otherSellerId,
      platformId,
      name: "Warsaw 12",
      url: null,
      endsAt: null,
      currency: "PLN",
      shippingCost: null,
      premiumPercent: null,
      premiumFixed: null,
    });
    const lot = (lotNo: string) =>
      createAuctionLot(userId, collectionId, {
        auctionSaleId: saleId,
        lotNo,
        url: null,
        title: null,
        endsAt: hourFromNow(),
        startingPrice: null,
        currentBid: "100.00",
        myBid: "120.00",
        maxBid: null,
        notes: null,
      });
    const openLotId = await lot("1");
    const closedLotId = await lot("2");
    // Closing freezes the rate of the day, off the same snapshot: 100 PLN is 25 EUR at 4.
    await recordAuctionLotTransition(userId, collectionId, closedLotId, {
      status: "closed",
      finalPrice: "100.00",
      wonTie: null,
    });

    // The market moves — and with it every *live* figure, but nothing already recorded.
    await seedRates(5);

    const items = (await listAuctionLots(userId, collectionId, { saleId, includeClosed: true }))
      .items;
    const open = items.find((l) => l.id === openLotId);
    const closed = items.find((l) => l.id === closedLotId);
    assert.equal(open?.baseCurrency, "EUR");
    assert.equal(open?.baseRate, 0.2, "an open lot converts at today's rate");
    assert.equal(
      closed?.baseRate,
      0.25,
      "a result keeps the rate it was recorded at — the datapoint is dated"
    );

    // The parcel itself is a live figure, so it follows the market like the open lot does.
    const detail = await getAuctionSaleDetail(userId, collectionId, saleId);
    assert.equal(detail.baseCurrency, "EUR");
    assert.equal(detail.baseRate, 0.2);
    assert.equal(detail.lots.find((l) => l.id === closedLotId)?.baseRate, 0.25);

    // A sale already in the base currency has nothing to convert, and says so with a null rather
    // than a rate of 1 — a screen must draw no second line at all there.
    const homeSaleId = await createAuctionSale(userId, collectionId, {
      sellerId: otherSellerId,
      platformId,
      name: "Köhler 386",
      url: null,
      endsAt: null,
      currency: "EUR",
      shippingCost: null,
      premiumPercent: null,
      premiumFixed: null,
    });
    assert.equal((await getAuctionSaleDetail(userId, collectionId, homeSaleId)).baseRate, null);

    await deleteAuctionSale(userId, collectionId, homeSaleId);
    await prisma.auctionLot.deleteMany({ where: { auctionSaleId: saleId } });
    await deleteAuctionSale(userId, collectionId, saleId);
    await prisma.exchangeRate.deleteMany({ where: { collectionId } });
  });

  it("scopes everything to the owner", async () => {
    const sale = await findOpenAuctionSale(userId, collectionId, sellerId, platformId);
    assert.ok(sale);
    await assert.rejects(listAuctionLots("someone-else", collectionId), /not found/i);
    await assert.rejects(getAuctionSaleDetail("someone-else", collectionId, sale.id), /not found/i);
  });

  // The losing half of the fork (#354). The sale is deliberately in the **base** currency, so the
  // rate rule is exercised without the test depending on the ECB being reachable.
  it("records a lost lot's price, and carries nothing over from an outcome that has none", async () => {
    const saleId = await createAuctionSale(userId, collectionId, {
      sellerId: otherSellerId,
      platformId,
      name: "Köhler 385",
      url: null,
      endsAt: null,
      currency: "EUR",
      shippingCost: null,
      premiumPercent: null,
      premiumFixed: null,
    });
    const lotId = await createAuctionLot(userId, collectionId, {
      auctionSaleId: saleId,
      lotNo: "77",
      url: null,
      title: null,
      endsAt: hourFromNow(),
      startingPrice: null,
      currentBid: "40.00",
      myBid: "45.00",
      maxBid: null,
      notes: null,
    });
    const read = () =>
      prisma.auctionLot.findUniqueOrThrow({
        where: { id: lotId },
        select: { status: true, finalPrice: true, fxRateToBase: true, currentBid: true },
      });
    /** What the lot derives to — read through the list, so this asserts on the same figure the
     * screen shows rather than on a re-implementation of the rule. `includeClosed`, because the
     * outcomes asserted here are exactly the ones the list hides by default (#504). */
    const lotOutcomeOf = async (id: string) =>
      (await listAuctionLots(userId, collectionId, { includeClosed: true })).items.find(
        (l) => l.id === id
      )?.outcome;

    // The lot carries a maximum of 45.00, so every outcome below follows from what it fetched
    // against that figure — nothing here files a verdict (ADR-0021 §4).

    // Above the maximum: outbid.
    await recordAuctionLotTransition(userId, collectionId, lotId, {
      status: "closed",
      finalPrice: "62.00",
      wonTie: null,
    });
    const lost = await read();
    assert.equal(lost.status, "closed");
    assert.equal(lost.finalPrice?.toFixed(2), "62.00");
    // Base currency: there is no conversion to freeze, exactly as on a same-currency purchase.
    assert.equal(lost.fxRateToBase, null);
    // The last bid anyone saw is left alone — it is what the lot had reached, not what it fetched.
    assert.equal(lost.currentBid?.toFixed(2), "40.00");
    assert.equal((await lotOutcomeOf(lotId)), "lost");

    // Withdrawn or ended without a sale: no datapoint, so a price recorded before is cleared.
    await recordAuctionLotTransition(userId, collectionId, lotId, { status: "cancelled" });
    const cancelled = await read();
    assert.equal(cancelled.status, "cancelled");
    assert.equal(cancelled.finalPrice, null);
    assert.equal(cancelled.fxRateToBase, null);

    // Closing without a price is refused while a bid stands: the outcome is derived from the two
    // figures, and with one of them missing there is nothing to derive. The old model filed this
    // as "lost with no figure"; there is no such state to file into any more.
    await assert.rejects(
      recordAuctionLotTransition(userId, collectionId, lotId, {
        status: "closed",
        finalPrice: null,
        wonTie: null,
      }),
      /what this lot went for/i
    );

    // Clearing the bid is the honest way out, and it says something true: a lot never bid on is one
    // that was only watched. It may then close carrying no price at all.
    await setAuctionLotMyBid(userId, collectionId, lotId, null);
    await recordAuctionLotTransition(userId, collectionId, lotId, {
      status: "closed",
      finalPrice: null,
      wonTie: null,
    });
    assert.equal((await read()).status, "closed");
    assert.equal(await lotOutcomeOf(lotId), "observed");

    // Reversible: a lot filed by mistake goes back in play carrying no result.
    await recordAuctionLotTransition(userId, collectionId, lotId, { status: "open" });
    const reopened = await read();
    assert.equal(reopened.status, "open");
    assert.equal(reopened.finalPrice, null);
    assert.equal(await lotOutcomeOf(lotId), "pending");

    // Below the maximum: won, with no flag set anywhere — the money says so.
    await setAuctionLotMyBid(userId, collectionId, lotId, "60.00");
    await recordAuctionLotTransition(userId, collectionId, lotId, {
      status: "closed",
      finalPrice: "58.00",
      wonTie: null,
    });
    const won = await read();
    assert.equal(won.status, "closed");
    assert.equal(won.finalPrice?.toFixed(2), "58.00");
    assert.equal(await lotOutcomeOf(lotId), "won");

    // A won lot is payable, and is costed at what was paid rather than at the last bid observed.
    const sale = await getAuctionSaleDetail(userId, collectionId, saleId);
    assert.equal(sale.summary.wonCount, 1);
    assert.equal(sale.summary.payableCount, 1);
    assert.equal(sale.summary.bidTotal, "58.00");

    // Exactly the maximum: the one case the figures cannot settle, since bid order decided it.
    await assert.rejects(
      recordAuctionLotTransition(userId, collectionId, lotId, {
        status: "closed",
        finalPrice: "60.00",
        wonTie: null,
      }),
      /bid that amount first/i
    );
    await recordAuctionLotTransition(userId, collectionId, lotId, {
      status: "closed",
      finalPrice: "60.00",
      wonTie: true,
    });
    assert.equal(await lotOutcomeOf(lotId), "won");
    await recordAuctionLotTransition(userId, collectionId, lotId, {
      status: "closed",
      finalPrice: "60.00",
      wonTie: false,
    });
    assert.equal(await lotOutcomeOf(lotId), "lost");
    // …and the answer is dropped as soon as the figures stop tying, where it would mean nothing.
    await recordAuctionLotTransition(userId, collectionId, lotId, {
      status: "closed",
      finalPrice: "58.00",
      wonTie: true,
    });
    assert.equal(
      (await prisma.auctionLot.findUniqueOrThrow({ where: { id: lotId }, select: { wonTie: true } }))
        .wonTie,
      null
    );

    await recordAuctionLotTransition(userId, collectionId, lotId, { status: "open" });

    await assert.rejects(
      recordAuctionLotTransition("someone-else", collectionId, lotId, { status: "cancelled" }),
      /not found/i
    );

    await prisma.auctionLot.delete({ where: { id: lotId } });
    await deleteAuctionSale(userId, collectionId, saleId);
  });

  it("totals what the filtered watchlist can cost, per sale and in the base currency (#523)", async () => {
    const exposureSellerId = (
      await prisma.contact.create({
        data: { collectionId, name: `Exposure seller ${Date.now()}`, seller: true },
      })
    ).id;
    // 20% + 1/lot, 15 shipping — the same terms the pure tests use, so the arithmetic is checkable
    // by hand against them. The sale is in the collection's own currency, so no rate is involved.
    const saleId = await createAuctionSale(userId, collectionId, {
      sellerId: exposureSellerId,
      platformId,
      name: "Exposure parcel",
      url: null,
      endsAt: null,
      currency: "EUR",
      shippingCost: "15.00",
      premiumPercent: "20",
      premiumFixed: "1",
    });
    const lot = (lotNo: string, over: { myBid?: string | null; maxBid?: string | null }) =>
      createAuctionLot(userId, collectionId, {
        auctionSaleId: saleId,
        lotNo,
        url: null,
        title: `Exposure ${lotNo}`,
        endsAt: hourFromNow(),
        startingPrice: null,
        // What the lot stands at is an observation and must not reach either total *as a figure*.
        // It is kept well under the ceiling here so that it does not decide membership either —
        // a price past the ceiling drops the lot out of both totals (#600), which is exercised
        // on its own below.
        currentBid: "50.00",
        myBid: over.myBid ?? null,
        maxBid: over.maxBid ?? null,
        notes: null,
      });
    const placed = await lot("201", { myBid: "100.00", maxBid: "300.00" });
    await lot("202", { myBid: null, maxBid: null });

    const inSale = () => auctionLotExposure(userId, collectionId, { sellerId: exposureSellerId });

    const open = await inSale();
    assert.equal(open.baseCurrency, "EUR");
    // 100 + 20% + 1 = 121, plus one shipping of 15. The standing bid is nowhere in it.
    assert.equal(open.committedTotal, "136.00");
    // The ceiling as it stands (300) + shipping — never allIn(300).
    assert.equal(open.ceilingTotal, "315.00");
    assert.equal(open.payableCount, 2);
    assert.equal(open.uncappedCount, 1, "the lot with neither figure is named, not costed");
    assert.equal(open.unconvertibleCount, 0);

    // The price runs past the ceiling (#600): 500 all-in is 601 against a ceiling of 300, and the
    // 100 placed is behind it, so the lot can only be won by raising the ceiling. It leaves both
    // totals — shipping is all that is left of them — while staying on the list and in
    // `payableCount`, and the note's own count says so.
    await setAuctionLotBid(userId, collectionId, placed, "500.00");
    const outpriced = await inSale();
    assert.equal(outpriced.committedTotal, "15.00");
    assert.equal(outpriced.ceilingTotal, "15.00");
    assert.equal(outpriced.outpricedCount, 1);
    assert.equal(outpriced.payableCount, 2);
    assert.equal(outpriced.uncappedCount, 1);
    // Back within reach, and the lot is costed again exactly as before.
    await setAuctionLotBid(userId, collectionId, placed, "50.00");
    const back = await inSale();
    assert.equal(back.committedTotal, "136.00");
    assert.equal(back.ceilingTotal, "315.00");
    assert.equal(back.outpricedCount, 0);

    // A won lot is costed at what it fetched, in both figures.
    await recordAuctionLotTransition(userId, collectionId, placed, {
      status: "closed",
      finalPrice: "50.00",
      wonTie: null,
    });
    // The bar answers for the rows on screen, so the default watchlist — which files closed lots
    // away (#504) — drops it, and only the open uncapped lot's shipping is left.
    const stillOpen = await inSale();
    assert.equal(stillOpen.committedTotal, "15.00");
    assert.equal(stillOpen.payableCount, 1);

    // Under *Show closed*, where the won lot is on screen: 50 + 20% + 1 = 61, plus shipping once.
    const won = await auctionLotExposure(userId, collectionId, {
      sellerId: exposureSellerId,
      includeClosed: true,
    });
    assert.equal(won.committedTotal, "76.00");
    assert.equal(won.ceilingTotal, "76.00", "a won lot is settled money, whatever its ceiling said");
    assert.equal(won.payableCount, 2);
    assert.equal(won.uncappedCount, 1);

    // Lost money is nobody's exposure.
    await recordAuctionLotTransition(userId, collectionId, placed, {
      status: "closed",
      finalPrice: "900.00",
      wonTie: null,
    });
    const lost = await auctionLotExposure(userId, collectionId, {
      sellerId: exposureSellerId,
      includeClosed: true,
    });
    assert.equal(lost.committedTotal, "15.00", "shipping only — nothing payable but the open lot");
    assert.equal(lost.ceilingTotal, "15.00");

    await prisma.auctionLot.deleteMany({ where: { auctionSaleId: saleId } });
    await deleteAuctionSale(userId, collectionId, saleId);
  });
});
