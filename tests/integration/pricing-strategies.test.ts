import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { addOfferSet } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import { setColnectConditionMapping } from "../../src/lib/colnect";
import { recordColnectMarketRead } from "../../src/lib/colnect-market";
import {
  applyPricingStrategy,
  createPricingStrategy,
  deletePricingStrategy,
  findOfferPricingFacts,
  listPricingStrategies,
  listTestOfferPricingFacts,
  PricingStrategyInvalidError,
  PricingStrategyNameTakenError,
  readOfferPricingFacts,
  setDefaultPricingStrategy,
  updatePricingStrategy,
} from "../../src/lib/pricing-strategies";
import { blankPricingStrategy, starterPricingStrategy, type PricingStrategyDoc } from "../../src/lib/pricing-strategy";
import { pricingPreviewNeedingColnect, pricingPreviewRequests, pricingPreviewRows } from "../../src/lib/pricing-preview";

// Pricing strategies (#2951) against a real database: a collection's named strategies with one
// default among them, and a saved strategy pricing Listing offers from the figures their rows hold —
// the Colnect read included — through the same write a typed price takes.

const cents = (amount: string) => Math.round(Number(amount) * 100);
const money = (c: number) => (c / 100).toFixed(2);

describe("pricing strategies (#2951)", () => {
  let userId: string;
  let strangerId: string;
  let collectionId: string;
  let colnectId: string;
  let elsewhereId: string;
  let usedId: string;
  /** Linked to Colnect as 101 and 102, each with a catalogue value. */
  let first: string;
  let second: string;
  /** Has a catalogue value and no Colnect link. */
  let unlinked: string;
  /** The starter strategy, saved — the collection's default. */
  let strategyId: string;

  const MINIMUM = "0.50";

  const listing = (amount: string, over: Record<string, unknown> = {}) => ({
    saleCode: `s-${amount}`,
    grade: "4",
    gradeLabel: "U - Used",
    amount,
    currency: "EUR",
    originalPrice: null,
    seller: "someone",
    note: null,
    ...over,
  });
  /** A read taken as `me`: Colnect item → its listings. */
  const read = (items: Record<string, Record<string, unknown>[]>) => ({
    signedInAs: "me",
    items: Object.entries(items).map(([colnectId, offers]) => ({
      colnectId,
      offers,
      lots: offers.length,
      unreadable: 0,
      pages: 1,
      truncated: false,
    })),
  });

  async function offer(
    copies: string[],
    over: { price?: string; platform?: string; auction?: boolean; state?: "ready" | "active" } = {}
  ) {
    const offerId = await createOffer(userId, collectionId, {
      platformId: over.platform ?? colnectId,
      url: null,
      price: over.price ?? "0.00",
      currency: "EUR",
      listingDate: null,
      ...(over.auction ? { listingType: "auction" as const } : {}),
    });
    await addOfferSet(userId, collectionId, offerId, copies);
    if (over.state) await prisma.offer.update({ where: { id: offerId }, data: { state: over.state } });
    return offerId;
  }

  const stored = async (offerId: string) => {
    const row = await prisma.offer.findUniqueOrThrow({
      where: { id: offerId },
      select: { price: true, startingPrice: true },
    });
    return { price: row.price.toFixed(2), startingPrice: row.startingPrice?.toFixed(2) ?? null };
  };

  const estimatedOf = async (offerId: string) => {
    const [row] = await readOfferPricingFacts(userId, collectionId, [offerId]);
    assert.ok(row.facts.figures.estimated !== null, "the fixture gives every linked stamp an Estimated value");
    return row.facts.figures.estimated;
  };

  before(async () => {
    const ts = Date.now();
    userId = `test-user-pricing-${ts}`;
    strangerId = `test-user-pricing-other-${ts}`;
    for (const id of [userId, strangerId]) {
      await prisma.user.create({
        data: { id, name: "Test User", email: `${id}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
      });
    }
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-pricing-${ts}`, name: `Pricing ${ts}`, baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    colnectId = (
      await prisma.platform.create({
        data: { collectionId, name: "Colnect", platformModule: "colnect", platformCurrency: "EUR", minimumPrice: MINIMUM },
      })
    ).id;
    elsewhereId = (await prisma.platform.create({ data: { collectionId, name: "Elsewhere", platformCurrency: "EUR" } })).id;

    const vendor = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const catalogName = await prisma.catalogName.create({
      data: { vendorId: vendor.id, name: "Michel Katalog", currency: "EUR" },
    });
    const edition = await prisma.catalogEdition.create({ data: { catalogNameId: catalogName.id, year: 2024 } });
    const areaId = (
      await prisma.collectionArea.create({ data: { collectionId, name: "Poland", primaryCatalogNameId: catalogName.id } })
    ).id;
    usedId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;
    await setColnectConditionMapping(userId, collectionId, usedId, "4");

    const mkCopy = async (name: string, colnect: string | null, price: string) => {
      const stamp = await prisma.stamp.create({
        data: {
          collectionId,
          name,
          colnectId: colnect,
          stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
        },
      });
      await prisma.stampCatalogPrice.create({
        data: { stampId: stamp.id, catalogEditionId: edition.id, conditionId: usedId, certificateStatusId: null, price, currency: "EUR" },
      });
      return (await createItem(userId, collectionId, { stampId: stamp.id, conditionId: usedId, forSale: true })).id;
    };
    first = await mkCopy("First", "101", "30.00");
    second = await mkCopy("Second", "102", "20.00");
    unlinked = await mkCopy("Unlinked", null, "10.00");
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, strangerId] } } });
  });

  describe("the collection's strategies", () => {
    const names = async () => (await listPricingStrategies(userId, collectionId)).map((s) => [s.name, s.isDefault]);

    it("saves a strategy under its name; the first one becomes the default", async () => {
      const doc = starterPricingStrategy();
      strategyId = await createPricingStrategy(userId, collectionId, { name: "  Undercut Colnect  ", doc });
      const blank = await createPricingStrategy(userId, collectionId, { name: "At the estimate", doc: blankPricingStrategy() });
      const list = await listPricingStrategies(userId, collectionId);
      // The default first, whatever its name sorts as.
      assert.deepEqual(
        list.map((s) => [s.id, s.name, s.isDefault]),
        [
          [strategyId, "Undercut Colnect", true],
          [blank, "At the estimate", false],
        ]
      );
      assert.deepEqual(list[0].doc, doc);
    });

    it("refuses a second strategy of the same name, on saving and on renaming", async () => {
      await assert.rejects(
        createPricingStrategy(userId, collectionId, { name: "Undercut Colnect", doc: blankPricingStrategy() }),
        PricingStrategyNameTakenError
      );
      await assert.rejects(
        updatePricingStrategy(userId, collectionId, strategyId, { name: "At the estimate", doc: starterPricingStrategy() }),
        PricingStrategyNameTakenError
      );
    });

    it("refuses a name that is empty or too long, and a document that is no strategy", async () => {
      for (const input of [
        { name: "   ", doc: blankPricingStrategy() },
        { name: "x".repeat(81), doc: blankPricingStrategy() },
        { name: "Broken", doc: { v: 2, final: [], root: { type: "price", id: "a", price: { base: "weight" } } } },
        { name: "Future", doc: { v: 2, root: { type: "keep", id: "a" } } },
        { name: "Nothing", doc: null },
      ]) {
        await assert.rejects(createPricingStrategy(userId, collectionId, input), PricingStrategyInvalidError);
      }
      await assert.rejects(
        updatePricingStrategy(userId, collectionId, strategyId, { name: "Undercut Colnect", doc: { v: 1 } }),
        PricingStrategyInvalidError
      );
      assert.equal((await names()).length, 2);
    });

    it("renames a strategy and replaces its document as a whole", async () => {
      const id = await createPricingStrategy(userId, collectionId, { name: "Scratch", doc: blankPricingStrategy() });
      const doc: PricingStrategyDoc = { v: 2, final: [], root: { type: "keep", id: "k" } };
      await updatePricingStrategy(userId, collectionId, id, { name: "By hand", doc });
      const row = (await listPricingStrategies(userId, collectionId)).find((s) => s.id === id)!;
      assert.deepEqual([row.name, row.doc, row.isDefault], ["By hand", doc, false]);
      await deletePricingStrategy(userId, collectionId, id);
    });

    it("keeps exactly one default: choosing another moves it", async () => {
      const other = (await listPricingStrategies(userId, collectionId)).find((s) => s.name === "At the estimate")!.id;
      await setDefaultPricingStrategy(userId, collectionId, other);
      assert.deepEqual(await names(), [
        ["At the estimate", true],
        ["Undercut Colnect", false],
      ]);
      await setDefaultPricingStrategy(userId, collectionId, strategyId);
      assert.deepEqual(await names(), [
        ["Undercut Colnect", true],
        ["At the estimate", false],
      ]);
    });

    it("hands the default to the first of the rest by name when the default is deleted", async () => {
      const zed = await createPricingStrategy(userId, collectionId, { name: "Zed", doc: blankPricingStrategy() });
      await setDefaultPricingStrategy(userId, collectionId, zed);
      await deletePricingStrategy(userId, collectionId, zed);
      assert.deepEqual(await names(), [
        ["At the estimate", true],
        ["Undercut Colnect", false],
      ]);
      // Deleting one that is not the default moves nothing.
      const extra = await createPricingStrategy(userId, collectionId, { name: "Extra", doc: blankPricingStrategy() });
      await deletePricingStrategy(userId, collectionId, extra);
      await setDefaultPricingStrategy(userId, collectionId, strategyId);
      assert.deepEqual(await names(), [
        ["Undercut Colnect", true],
        ["At the estimate", false],
      ]);
    });

    it("lists a row this version cannot read without its document, and will not run it", async () => {
      const row = await prisma.pricingStrategy.create({
        data: { collectionId, name: "From the future", definition: { v: 99, root: {} } },
      });
      const listed = (await listPricingStrategies(userId, collectionId)).find((s) => s.id === row.id)!;
      assert.equal(listed.doc, null);
      const offerId = await offer([first]);
      await assert.rejects(
        applyPricingStrategy(userId, collectionId, row.id, [{ offerId }]),
        PricingStrategyInvalidError
      );
      assert.equal((await stored(offerId)).price, "0.00");
      await deletePricingStrategy(userId, collectionId, row.id);
    });

    it("answers only the collection's owner", async () => {
      const offerId = await offer([first]);
      const doc = blankPricingStrategy();
      await assert.rejects(listPricingStrategies(strangerId, collectionId));
      await assert.rejects(createPricingStrategy(strangerId, collectionId, { name: "Theirs", doc }));
      await assert.rejects(updatePricingStrategy(strangerId, collectionId, strategyId, { name: "Theirs", doc }));
      await assert.rejects(setDefaultPricingStrategy(strangerId, collectionId, strategyId));
      await assert.rejects(deletePricingStrategy(strangerId, collectionId, strategyId));
      await assert.rejects(readOfferPricingFacts(strangerId, collectionId, [offerId]));
      await assert.rejects(applyPricingStrategy(strangerId, collectionId, strategyId, [{ offerId }]));
      assert.deepEqual(await names(), [
        ["Undercut Colnect", true],
        ["At the estimate", false],
      ]);
      assert.equal((await stored(offerId)).price, "0.00");
    });

    it("does not run a strategy on another collection's offers", async () => {
      const theirs = await prisma.collection.create({
        data: { slug: `col-pricing-theirs-${Date.now()}`, name: "Theirs", baseCurrency: "EUR", ownerId: strangerId },
      });
      try {
        const offerId = await offer([first]);
        await assert.rejects(applyPricingStrategy(userId, theirs.id, strategyId, [{ offerId }]));
        await assert.rejects(applyPricingStrategy(strangerId, theirs.id, strategyId, [{ offerId }]));
        assert.equal((await stored(offerId)).price, "0.00");
      } finally {
        await prisma.collection.delete({ where: { id: theirs.id } });
      }
    });
  });

  describe("what a strategy prices from", () => {
    it("reads an offer's figures and Colnect state as its Listing row holds them, in the order asked", async () => {
      const single = await offer([first], { price: "3.00" });
      const set = await offer([first, second]);
      const estimated = await estimatedOf(single);
      await recordColnectMarketRead(
        userId,
        collectionId,
        single,
        // The collector's own listing is no part of the lowest.
        read({ "101": [listing("0.90"), listing("1.40"), listing("0.05", { seller: "ME" })] })
      );
      const rows = await readOfferPricingFacts(userId, collectionId, [set, single]);
      assert.deepEqual(
        rows.map((r) => r.offerId),
        [set, single]
      );
      const [setRow, singleRow] = rows;
      assert.deepEqual(singleRow.facts, {
        figures: {
          minimum: MINIMUM,
          catalogue: "30.00",
          estimated,
          market: null,
          colnectLowest: "0.90",
          colnectSecondLowest: "1.40",
          colnectMedian: "1.15",
          cost: null,
          current: "3.00",
        },
        colnect: "every-stamp",
        isSet: false,
        // One other offer is too few to tell an outlying lowest (#3039).
        colnectStamps: [{ lowest: "0.90", othersMedian: null }],
        // Nothing recorded and no factor: Estimated is the fallback percentage, and says so (#3049).
        estimatedFallback: true,
      });
      assert.deepEqual(singleRow.colnectCoverage, { priced: 1, of: 1 });
      assert.ok(singleRow.colnectReadAt);
      assert.deepEqual([singleRow.currency, singleRow.auction], ["EUR", false]);

      assert.deepEqual([setRow.facts.colnect, setRow.facts.isSet, setRow.colnectReadAt], ["not-read", true, null]);
      assert.deepEqual([setRow.facts.figures.colnectLowest, setRow.facts.figures.current], [null, null]);
    });

    it("answers for offers being prepared or Ready only", async () => {
      const ready = await offer([first], { price: "3.00", state: "ready" });
      const live = await offer([first], { price: "3.00", state: "active" });
      const rows = await readOfferPricingFacts(userId, collectionId, [live, ready]);
      assert.deepEqual(
        rows.map((r) => r.offerId),
        [ready]
      );
    });
  });

  describe("the offers the editor tests a strategy on (#2952)", () => {
    it("lists the first offers of the Listing screen as a strategy sees them", async () => {
      const mine = await offer([first], { price: "3.00" });
      const live = await offer([second], { price: "3.00", state: "active" });
      const rows = await listTestOfferPricingFacts(userId, collectionId);
      assert.ok(rows.length > 0 && rows.length <= 25, `${rows.length} offers listed`);
      const ids = rows.map((r) => r.offerId);
      assert.ok(!ids.includes(live), "an offer already live is not one a strategy may price");
      const states = await prisma.offer.findMany({ where: { id: { in: ids } }, select: { state: true, collectionId: true } });
      assert.ok(states.every((o) => o.collectionId === collectionId && (o.state === "preparing" || o.state === "ready")));
      // Each is the very row the preview reads for that offer.
      assert.deepEqual(rows, await readOfferPricingFacts(userId, collectionId, ids));
      await assert.rejects(listTestOfferPricingFacts(strangerId, collectionId));
      await prisma.offer.deleteMany({ where: { id: { in: [mine, live] } } });
    });

    it("finds an offer by its number while it is being prepared or Ready, and no other", async () => {
      const mine = await offer([first], { price: "3.00" });
      const live = await offer([second], { price: "3.00", state: "active" });
      const numbers = await prisma.offer.findMany({ where: { id: { in: [mine, live] } }, select: { id: true, offerNo: true } });
      const noOf = (id: string) => numbers.find((o) => o.id === id)!.offerNo;

      const found = await findOfferPricingFacts(userId, collectionId, noOf(mine));
      assert.deepEqual(found, (await readOfferPricingFacts(userId, collectionId, [mine]))[0]);
      assert.equal(found?.offerNo, noOf(mine));

      assert.equal(await findOfferPricingFacts(userId, collectionId, noOf(live)), null);
      assert.equal(await findOfferPricingFacts(userId, collectionId, 999_999), null);
      for (const notANumber of [0, -1, 1.5, Number.NaN]) {
        assert.equal(await findOfferPricingFacts(userId, collectionId, notANumber), null);
      }
      await assert.rejects(findOfferPricingFacts(strangerId, collectionId, noOf(mine)));
      await prisma.offer.deleteMany({ where: { id: { in: [mine, live] } } });
    });
  });

  describe("applying a strategy", () => {
    it("prices each offer by the rule that decides it, and names the ones it cannot price", async () => {
      const undercut = await offer([first]);
      const noOffers = await offer([first]);
      const dearer = await offer([first], { auction: true });
      const partSet = await offer([first, second]);
      const unread = await offer([first]);
      const noLink = await offer([first, unlinked]);
      const estimated = await estimatedOf(undercut);
      assert.ok(cents(estimated) > 300, "an estimate dear enough to price around");
      const below = money(cents(estimated) - 100);
      const above = money(cents(estimated) + 100);

      await recordColnectMarketRead(userId, collectionId, undercut, read({ "101": [listing(below), listing(above)] }));
      await recordColnectMarketRead(userId, collectionId, noOffers, read({ "101": [] }));
      await recordColnectMarketRead(userId, collectionId, dearer, read({ "101": [listing(above)] }));
      await recordColnectMarketRead(userId, collectionId, partSet, read({ "101": [listing("0.60")], "102": [] }));
      const setEstimate = await estimatedOf(partSet);

      const result = await applyPricingStrategy(
        userId,
        collectionId,
        strategyId,
        [undercut, noOffers, dearer, partSet, unread, noLink].map((offerId) => ({ offerId }))
      );
      assert.deepEqual(result.succeeded, [undercut, noOffers, dearer, partSet]);
      assert.deepEqual(result.unchanged, []);
      assert.deepEqual(result.raised, []);
      assert.deepEqual(result.skipped, [
        { offerId: unread, message: "Colnect market not read yet.", needsColnectRead: true },
        { offerId: noLink, message: "A stamp is not linked to Colnect.", needsColnectRead: false },
      ]);

      assert.equal((await stored(undercut)).price, money(cents(below) - 1));
      assert.equal((await stored(noOffers)).price, estimated);
      // An auction states its opening figure; its current price is the bidding's and stays as it was.
      assert.deepEqual(await stored(dearer), { price: "0.00", startingPrice: estimated });
      assert.equal((await stored(partSet)).price, setEstimate);
      assert.equal((await stored(unread)).price, "0.00");
      assert.equal((await stored(noLink)).price, "0.00");
    });

    it("never prices under the platform's minimum, and says which offers it raised", async () => {
      const cheap = await offer([first]);
      await recordColnectMarketRead(userId, collectionId, cheap, read({ "101": [listing("0.20")] }));
      const result = await applyPricingStrategy(userId, collectionId, strategyId, [{ offerId: cheap }]);
      assert.deepEqual([result.succeeded, result.raised], [[cheap], [cheap]]);
      assert.equal((await stored(cheap)).price, MINIMUM);

      // Asked again, the price already is the strategy's: nothing is written, and it still says why.
      const again = await applyPricingStrategy(userId, collectionId, strategyId, [{ offerId: cheap }]);
      assert.deepEqual([again.succeeded, again.unchanged, again.raised], [[], [cheap], [cheap]]);
    });

    it("runs a strategy stored before final steps with the floor it always had (#3033)", async () => {
      const starter = starterPricingStrategy();
      const row = await prisma.pricingStrategy.create({
        data: { collectionId, name: "Stored before #3033", definition: { v: 1, root: JSON.parse(JSON.stringify(starter.root)) } },
      });
      try {
        const listed = (await listPricingStrategies(userId, collectionId)).find((s) => s.id === row.id)!;
        assert.deepEqual(listed.doc?.final.map((step) => [step.kind, step.figure]), [["not-below", "minimum"]]);
        const cheap = await offer([first]);
        await recordColnectMarketRead(userId, collectionId, cheap, read({ "101": [listing("0.20")] }));
        const result = await applyPricingStrategy(userId, collectionId, row.id, [{ offerId: cheap }]);
        assert.deepEqual([result.succeeded, result.raised], [[cheap], [cheap]]);
        assert.equal((await stored(cheap)).price, MINIMUM);
      } finally {
        await deletePricingStrategy(userId, collectionId, row.id);
      }
    });

    it("lets a strategy without the floor price under the minimum (#3033)", async () => {
      const id = await createPricingStrategy(userId, collectionId, {
        name: "No floor",
        doc: { ...starterPricingStrategy(), final: [] },
      });
      try {
        const cheap = await offer([first]);
        await recordColnectMarketRead(userId, collectionId, cheap, read({ "101": [listing("0.20")] }));
        const result = await applyPricingStrategy(userId, collectionId, id, [{ offerId: cheap }]);
        assert.deepEqual([result.succeeded, result.raised], [[cheap], []]);
        assert.equal((await stored(cheap)).price, "0.19");
      } finally {
        await deletePricingStrategy(userId, collectionId, id);
      }
    });

    it("re-prices an offer that has a price, unless asked for the unpriced only", async () => {
      const priced = await offer([first], { price: "9.99" });
      const startingAt = await offer([second], { auction: true });
      await prisma.offer.update({ where: { id: startingAt }, data: { startingPrice: "9.99" } });
      const fresh = await offer([first]);
      for (const id of [priced, fresh]) await recordColnectMarketRead(userId, collectionId, id, read({ "101": [] }));
      await recordColnectMarketRead(userId, collectionId, startingAt, read({ "102": [] }));
      const estimated = await estimatedOf(priced);

      const careful = await applyPricingStrategy(
        userId,
        collectionId,
        strategyId,
        [priced, startingAt, fresh].map((offerId) => ({ offerId })),
        { onlyUnpriced: true }
      );
      assert.deepEqual(careful.succeeded, [fresh]);
      assert.deepEqual(careful.skipped, [
        { offerId: priced, message: "Already has a price.", needsColnectRead: false },
        { offerId: startingAt, message: "Already has a starting price.", needsColnectRead: false },
      ]);
      assert.equal((await stored(priced)).price, "9.99");

      const all = await applyPricingStrategy(userId, collectionId, strategyId, [{ offerId: priced }, { offerId: startingAt }]);
      assert.deepEqual(all.succeeded, [priced, startingAt]);
      assert.equal((await stored(priced)).price, estimated);
      assert.notEqual((await stored(startingAt)).startingPrice, "9.99");
    });

    it("writes only the price the preview showed", async () => {
      const offerId = await offer([first]);
      await recordColnectMarketRead(userId, collectionId, offerId, read({ "101": [] }));
      const estimated = await estimatedOf(offerId);
      const stale = await applyPricingStrategy(userId, collectionId, strategyId, [{ offerId, expected: "0.77" }]);
      assert.deepEqual(stale.succeeded, []);
      assert.deepEqual(stale.skipped, [
        {
          offerId,
          message: `Its figures changed since the preview — the strategy now gives ${estimated}.`,
          needsColnectRead: false,
        },
      ]);
      assert.equal((await stored(offerId)).price, "0.00");

      const shown = await applyPricingStrategy(userId, collectionId, strategyId, [{ offerId, expected: estimated }]);
      assert.deepEqual(shown.succeeded, [offerId]);
      assert.equal((await stored(offerId)).price, estimated);
    });

    it("sets exactly what the Listing preview showed, for the rows left ticked (#2953)", async () => {
      const undercut = await offer([first]);
      const dearer = await offer([second], { price: "9.99" });
      const auction = await offer([first], { auction: true });
      const unticked = await offer([first]);
      const unread = await offer([first]);
      const estimated = await estimatedOf(undercut);
      const below = money(cents(estimated) - 100);
      await recordColnectMarketRead(userId, collectionId, undercut, read({ "101": [listing(below)] }));
      await recordColnectMarketRead(userId, collectionId, dearer, read({ "102": [] }));
      await recordColnectMarketRead(userId, collectionId, auction, read({ "101": [] }));
      await recordColnectMarketRead(userId, collectionId, unticked, read({ "101": [] }));

      // The preview, as the dialog works it out: the server's facts, the browser's evaluator.
      const asked = [undercut, dearer, auction, unticked, unread];
      const facts = await readOfferPricingFacts(userId, collectionId, asked);
      const doc = (await listPricingStrategies(userId, collectionId)).find((s) => s.id === strategyId)!.doc!;
      const rows = pricingPreviewRows(
        doc,
        facts.map((f) => ({ offerId: f.offerId, offerNo: f.offerNo, title: f.title })),
        new Map(facts.map((f) => [f.offerId, f])),
        { onlyUnpriced: false }
      );
      assert.deepEqual(
        rows.map((r) => [r.status, r.current, r.price]),
        [
          ["new", null, money(cents(below) - 1)],
          ["change", "9.99", await estimatedOf(dearer)],
          ["new", null, estimated],
          ["new", null, estimated],
          ["skip", null, null],
        ]
      );
      assert.deepEqual(pricingPreviewNeedingColnect(rows), [unread]);

      const requests = pricingPreviewRequests(rows, new Set([unticked]));
      assert.deepEqual(
        requests.map((r) => r.offerId),
        [undercut, dearer, auction]
      );
      const result = await applyPricingStrategy(userId, collectionId, strategyId, requests);
      assert.deepEqual([result.succeeded, result.skipped], [[undercut, dearer, auction], []]);
      assert.equal((await stored(undercut)).price, requests[0].expected);
      assert.equal((await stored(dearer)).price, requests[1].expected);
      assert.deepEqual(await stored(auction), { price: "0.00", startingPrice: requests[2].expected });
      // Left out of the write: the unticked row, and the one the strategy could not price.
      assert.equal((await stored(unticked)).price, "0.00");
      assert.equal((await stored(unread)).price, "0.00");
    });

    it("prices a Ready offer, and leaves alone one that is no longer being prepared", async () => {
      const ready = await offer([first], { price: "9.99", state: "ready" });
      const live = await offer([first], { price: "9.99", state: "active" });
      for (const id of [ready, live]) await recordColnectMarketRead(userId, collectionId, id, read({ "101": [] }));
      const estimated = await estimatedOf(ready);
      const result = await applyPricingStrategy(userId, collectionId, strategyId, [{ offerId: live }, { offerId: ready }]);
      assert.deepEqual(result.succeeded, [ready]);
      assert.deepEqual(result.skipped, [{ offerId: live, message: "Not being prepared any more.", needsColnectRead: false }]);
      assert.equal((await stored(ready)).price, estimated);
      assert.equal((await stored(live)).price, "9.99");
    });

    it("prices an offer off Colnect by a strategy that asks nothing of Colnect, and skips it by one that does", async () => {
      const offerId = await offer([first], { platform: elsewhereId });
      const estimated = await estimatedOf(offerId);
      const byColnect = await applyPricingStrategy(userId, collectionId, strategyId, [{ offerId }]);
      assert.deepEqual(byColnect.skipped, [
        {
          offerId,
          message: "Not an offer on Colnect, so there is no Colnect market to price from.",
          needsColnectRead: false,
        },
      ]);
      const atEstimate = (await listPricingStrategies(userId, collectionId)).find((s) => s.name === "At the estimate")!.id;
      const plain = await applyPricingStrategy(userId, collectionId, atEstimate, [{ offerId }]);
      assert.deepEqual(plain.succeeded, [offerId]);
      assert.equal((await stored(offerId)).price, estimated);
    });

    it("leaves an offer as it is on a branch that says so", async () => {
      const keep = await createPricingStrategy(userId, collectionId, {
        name: "Sets by hand",
        doc: {
          v: 2,
          final: [],
          root: {
            type: "if",
            id: "set",
            all: [{ kind: "offer", is: "set" }],
            yes: { type: "keep", id: "hand" },
            no: { type: "price", id: "est", price: { base: "estimated" } },
          },
        },
      });
      const set = await offer([first, second]);
      const result = await applyPricingStrategy(userId, collectionId, keep, [{ offerId: set }]);
      assert.deepEqual(result.skipped, [
        { offerId: set, message: "The strategy leaves this offer as it is.", needsColnectRead: false },
      ]);
      assert.equal((await stored(set)).price, "0.00");
      await deletePricingStrategy(userId, collectionId, keep);
    });
  });
});
