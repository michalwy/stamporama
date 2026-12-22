import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readAllegroListingSection } from "../../src/lib/allegro-listing-task";
import { readUnrecordedAllegroSales } from "../../src/lib/allegro-worklist";
import {
  backfillAllegroCategory,
  getAllegroOfferListingConfig,
  learnAllegroCategoryFromReadyOffer,
  setAllegroOfferCategory,
} from "../../src/lib/allegro-offer-listing";
import { loadColnectConditionMap } from "../../src/lib/colnect";
import { colnectMessageTarget } from "../../src/lib/colnect-buyer-message-rules";
import { colnectGradeFor } from "../../src/lib/colnect-conditions";
import {
  colnectMarketUrl,
  colnectSaleCode,
  colnectSearchUrl,
  colnectStampUrl,
} from "../../src/lib/colnect-link";
import {
  buildOfferColnectMarket,
  getOfferColnectMarket,
  loadConditionNamesByGrade,
  needsConditionNames,
} from "../../src/lib/colnect-market";
import {
  colnectEntryPeers,
  POSTED_STATES,
} from "../../src/lib/colnect-offer-collisions";
import { loadColnectParentItems } from "../../src/lib/colnect/parent-items";
import { prisma } from "../../src/lib/db";
import {
  getDelcampeOfferListingConfig,
  learnDelcampeCategoryFromReadyOffer,
  setDelcampeOfferCategory,
} from "../../src/lib/delcampe-offer-listing";
import {
  detachFacebookLot,
  facebookAuctionRefusal,
  facebookLotTypeRefusal,
  freezeFacebookPostText,
  getFacebookOfferKit,
  readKitLots,
  resolveFacebookOffer,
} from "../../src/lib/facebook-auctions";
import {
  claimNextFacebookLotPhoto,
  countQueuedFacebookLotPhotos,
  failFacebookLotPhoto,
  pruneFacebookLotPhotos,
  refreshFacebookLotPhotosForOffer,
  requeueStalledFacebookLotPhotos,
  runFacebookLotPhoto,
  syncFacebookPostLotPhotos,
} from "../../src/lib/facebook-lot-photos";
import {
  readFacebookBuyerMessageTemplate,
  readFacebookGroupRefreshThresholds,
} from "../../src/lib/facebook-groups";
import { writeFacebookPost } from "../../src/lib/facebook-posts";
import { resolveFacebookBuyer } from "../../src/lib/facebook-sales";
import { createItem } from "../../src/lib/holdings/copies";
import { getOfferListingKit } from "../../src/lib/listing-kit";
import { createOffer } from "../../src/lib/offers/create";
import { getOfferDetail } from "../../src/lib/offers/detail";
import { unrecordedPlatformSales } from "../../src/lib/offers/needs-action";
import {
  addSetToOfferInTransaction,
  writeGeneratedOffers,
} from "../../src/lib/offers/generation";
import {
  addItemsToOfferSet,
  addOfferSet,
  addOfferSetsPerCopy,
} from "../../src/lib/offers/sets";
import { listPlatformCategoryLessons } from "../../src/lib/platform-category";
import {
  backfillOfferListingCategories,
  catalogueMarket,
  groupPosts,
  learnOfferListingCategories,
  readListingKitSection,
  readOfferListingConfigs,
  readUnrecordedPlatformSales,
  serverPlatformModules,
  type CatalogueMarketHandlers,
  type GroupPostHandlers,
  type SyncedOrderHandlers,
} from "../../src/lib/platform-module-registry";
import {
  ALLEGRO_PLATFORM_MODULE,
  COLNECT_PLATFORM_MODULE,
  DELCAMPE_PLATFORM_MODULE,
  FACEBOOK_PLATFORM_MODULE,
  MODULE_PLATFORMS,
} from "../../src/lib/platform-modules";
import {
  readOpenPostProposal,
  syncPostProposalLots,
} from "../../src/lib/post-proposal-lots";

// The server-side platform module registry (#3311, ADR-0093): what the offers and sales cores call
// instead of importing a marketplace. The flows that go through it are held by their own suites —
// with a handler taken out, the suites of the post, the lot photos and the proposals fail. What
// those cannot say is that **each handler is the function it replaced**: several take one id and
// answer nothing, so two of them swapped would still type-check. This says it, handler by handler.

/** Every handler of the group, beside the Facebook function the cores called by name until #3311,
 *  or that holds what a core read itself until #3313 (the groups' settings). */
const WIRING: { [K in keyof GroupPostHandlers]: unknown } = {
  resolveOffer: resolveFacebookOffer,
  auctionRefusal: facebookAuctionRefusal,
  lotTypeRefusal: facebookLotTypeRefusal,
  detachLot: detachFacebookLot,
  writePost: writeFacebookPost,
  freezePostText: freezeFacebookPostText,
  readOfferKit: getFacebookOfferKit,
  readKitLots,
  readOpenProposal: readOpenPostProposal,
  syncProposalLots: syncPostProposalLots,
  readRefreshThresholds: readFacebookGroupRefreshThresholds,
  readBuyerMessageTemplate: readFacebookBuyerMessageTemplate,
  resolveBuyer: resolveFacebookBuyer,
  syncLotPhotos: syncFacebookPostLotPhotos,
  pruneLotPhotos: pruneFacebookLotPhotos,
  refreshLotPhotosForOffer: refreshFacebookLotPhotosForOffer,
  claimNextLotPhoto: claimNextFacebookLotPhoto,
  runLotPhoto: runFacebookLotPhoto,
  failLotPhoto: failFacebookLotPhoto,
  requeueStalledLotPhotos: requeueStalledFacebookLotPhotos,
  countQueuedLotPhotos: countQueuedFacebookLotPhotos,
};

/** Every member of Colnect's group (#3313), beside what the cores imported by name until then. The
 *  pure ones are here like the rest: a link builder swapped for another still type-checks. */
const CATALOGUE_WIRING: { [K in keyof CatalogueMarketHandlers]: unknown } = {
  loadConditionMap: loadColnectConditionMap,
  gradeFor: colnectGradeFor,
  itemUrl: colnectStampUrl,
  searchUrl: colnectSearchUrl,
  marketUrl: colnectMarketUrl,
  saleCode: colnectSaleCode,
  loadParentItems: loadColnectParentItems,
  entryPeers: colnectEntryPeers,
  postedStates: POSTED_STATES,
  readOfferMarket: getOfferColnectMarket,
  needsConditionNames,
  loadConditionNamesByGrade,
  buildOfferMarket: buildOfferColnectMarket,
  messageTarget: colnectMessageTarget,
};

/** Allegro's read of the orders its sync keeps (#3313), which the offers core held itself. */
const SYNCED_ORDER_WIRING: { [K in keyof SyncedOrderHandlers]: unknown } = {
  readUnrecordedSales: readUnrecordedAllegroSales,
};

describe("the server-side platform module registry (#3311)", () => {
  it("lists each module once, under a marker of the pure table", async () => {
    const modules = await serverPlatformModules();
    const markers = modules.map((m) => m.module);
    assert.ok(markers.length > 0, "the list is empty");
    assert.deepEqual(markers, [...new Set(markers)], "a module is listed twice");
    const known = new Set(MODULE_PLATFORMS.map((m) => m.module));
    assert.deepEqual(
      markers.filter((marker) => !known.has(marker)),
      [],
      "these are no markers of platform-modules.ts",
    );
  });

  it("has one module that sells lots of a post in a group: Facebook", async () => {
    const withPosts = (await serverPlatformModules()).filter(
      (m) => m.groupPosts,
    );
    assert.deepEqual(
      withPosts.map((m) => m.module),
      [FACEBOOK_PLATFORM_MODULE],
    );
    assert.equal(await groupPosts(), withPosts[0].groupPosts);
  });

  it("answers every group post handler with the function the core used to import", async () => {
    const handlers = await groupPosts();
    assert.deepEqual(
      Object.keys(handlers).sort(),
      Object.keys(WIRING).sort(),
      "a handler is registered that this test does not know, or one is missing",
    );
    for (const name of Object.keys(WIRING) as (keyof GroupPostHandlers)[]) {
      assert.equal(
        handlers[name],
        WIRING[name],
        `${name} is not the function it stands for`,
      );
    }
  });

  it("hands out the same list on every call, loaded once", async () => {
    assert.equal(await serverPlatformModules(), await serverPlatformModules());
  });

  it("has one module that is a catalogue with a market on it: Colnect (#3313)", async () => {
    const withMarket = (await serverPlatformModules()).filter(
      (m) => m.catalogueMarket,
    );
    assert.deepEqual(
      withMarket.map((m) => m.module),
      [COLNECT_PLATFORM_MODULE],
    );
    assert.equal(await catalogueMarket(), withMarket[0].catalogueMarket);
  });

  it("answers every catalogue market handler with what the cores used to import", async () => {
    const handlers = await catalogueMarket();
    assert.deepEqual(
      Object.keys(handlers).sort(),
      Object.keys(CATALOGUE_WIRING).sort(),
      "a handler is registered that this test does not know, or one is missing",
    );
    for (const name of Object.keys(
      CATALOGUE_WIRING,
    ) as (keyof CatalogueMarketHandlers)[]) {
      assert.equal(
        handlers[name],
        CATALOGUE_WIRING[name],
        `${name} is not what it stands for`,
      );
    }
  });

  it("has one module whose sync keeps the marketplace's orders: Allegro (#3313)", async () => {
    const withOrders = (await serverPlatformModules()).filter(
      (m) => m.syncedOrders,
    );
    assert.deepEqual(
      withOrders.map((m) => m.module),
      [ALLEGRO_PLATFORM_MODULE],
    );
    const handlers = withOrders[0].syncedOrders!;
    assert.deepEqual(
      Object.keys(handlers).sort(),
      Object.keys(SYNCED_ORDER_WIRING).sort(),
    );
    for (const name of Object.keys(
      SYNCED_ORDER_WIRING,
    ) as (keyof SyncedOrderHandlers)[]) {
      assert.equal(
        handlers[name],
        SYNCED_ORDER_WIRING[name],
        `${name} is not the function it stands for`,
      );
    }
  });
});

// The handlers of a marketplace with a sale form of its own (#3313): Allegro and Delcampe. The core
// asks every module that registers them, one after the other, and each answers for its own
// platform's offers. Delcampe's half is also held by its own suites (learned categories, listing
// profiles), which fail with a handler taken out; Allegro's had no test that reached the offers
// core, since its category match asks Allegro itself. What is said here needs only the database.
describe("the registry's listing handlers (#3313)", () => {
  let userId: string;
  let collectionId: string;
  let allegroId: string;
  let delcampeId: string;
  let elsewhereId: string;
  let areaId: string;
  let conditionId: string;

  const CATEGORY = {
    categoryId: "7945",
    categoryName: "Used stamps",
    categoryPath: "Stamps > Europe > Poland > Used stamps",
  };

  before(async () => {
    const ts = Date.now();
    userId = `test-user-pmregistry-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User pmregistry-${ts}`,
        email: `test-pmregistry-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: {
          slug: `col-pmregistry-${ts}`,
          name: `Collection pmregistry-${ts}`,
          baseCurrency: "EUR",
          ownerId: userId,
        },
      })
    ).id;
    const platform = async (name: string, platformModule: string | null) => {
      const { id } = await prisma.platform.create({
        data: { collectionId, name, platformCurrency: "EUR" },
      });
      await prisma.platform.update({ where: { id }, data: { platformModule } });
      return id;
    };
    allegroId = await platform("Allegro", ALLEGRO_PLATFORM_MODULE);
    delcampeId = await platform("Delcampe", DELCAMPE_PLATFORM_MODULE);
    elsewhereId = await platform("Elsewhere", null);
    areaId = (
      await prisma.collectionArea.create({
        data: { collectionId, name: "Poland" },
      })
    ).id;
    conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
      })
    ).id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  /** A copy of a Polish stamp of `issuedYear`, for sale. */
  async function copyOf(name: string, issuedYear: number): Promise<string> {
    const stamp = await prisma.stamp.create({
      data: {
        collectionId,
        name,
        issuedYear,
        stampAreaLinks: {
          create: [{ collectionAreaId: areaId, isPrimary: true }],
        },
      },
    });
    const item = await createItem(userId, collectionId, {
      stampId: stamp.id,
      conditionId,
      forSale: true,
    });
    return item.id;
  }

  const input = (platformId: string) => ({
    platformId,
    url: null,
    price: "10.00",
    currency: "EUR",
    listingDate: null,
  });

  /** One offer of one copy on a platform, made by the offers core. */
  async function offerOn(
    platformId: string,
    name: string,
    issuedYear: number,
  ): Promise<string> {
    return createOffer(userId, collectionId, input(platformId), {
      seedItemIds: [await copyOf(name, issuedYear)],
    });
  }

  it("asks the modules in the order the core called them by name", async () => {
    const modules = await serverPlatformModules();
    assert.deepEqual(
      modules.filter((m) => m.offerListing).map((m) => m.module),
      [ALLEGRO_PLATFORM_MODULE, DELCAMPE_PLATFORM_MODULE],
      "Allegro's listing handlers are asked before Delcampe's",
    );
    assert.deepEqual(
      modules.filter((m) => m.offerListing?.readKitSection).map((m) => m.module),
      [ALLEGRO_PLATFORM_MODULE],
      "the listing kit has a section of Allegro's alone",
    );
  });

  it("answers with the functions the core used to import, where a handler is one", async () => {
    const modules = await serverPlatformModules();
    const listing = (marker: string) =>
      modules.find((m) => m.module === marker)!.offerListing!;
    const allegro = listing(ALLEGRO_PLATFORM_MODULE);
    assert.equal(allegro.backfillCategory, backfillAllegroCategory);
    assert.equal(
      allegro.learnCategoryFromReadyOffer,
      learnAllegroCategoryFromReadyOffer,
    );
    assert.equal(allegro.readKitSection, readAllegroListingSection);
    assert.equal(
      listing(DELCAMPE_PLATFORM_MODULE).learnCategoryFromReadyOffer,
      learnDelcampeCategoryFromReadyOffer,
    );
  });

  it("reads each marketplace's listing card for its own offers, and none for the rest", async () => {
    const onAllegro = await offerOn(allegroId, "Poland 1951 A", 1951);
    const onDelcampe = await offerOn(delcampeId, "Poland 1951 B", 1951);
    const elsewhere = await offerOn(elsewhereId, "Poland 1951 C", 1951);

    const allegroCard = await getAllegroOfferListingConfig(userId, onAllegro);
    const delcampeCard = await getDelcampeOfferListingConfig(userId, onDelcampe);
    assert.ok(allegroCard, "an Allegro offer has Allegro's card");
    assert.ok(delcampeCard, "a Delcampe offer has Delcampe's card");

    assert.deepEqual(await readOfferListingConfigs(userId, collectionId, onAllegro), {
      allegro: allegroCard,
      delcampe: null,
    });
    assert.deepEqual(await readOfferListingConfigs(userId, collectionId, onDelcampe), {
      allegro: null,
      delcampe: delcampeCard,
    });
    assert.deepEqual(await readOfferListingConfigs(userId, collectionId, elsewhere), {
      allegro: null,
      delcampe: null,
    });

    // The offer's own screen reads them through the registry, under its two fields.
    const cards = async (offerId: string) => {
      const detail = (await getOfferDetail(userId, collectionId, offerId))!;
      return [detail.allegroListing, detail.delcampeListing];
    };
    assert.deepEqual(await cards(onAllegro), [allegroCard, null]);
    assert.deepEqual(await cards(onDelcampe), [null, delcampeCard]);
    assert.deepEqual(await cards(elsewhere), [null, null]);
  });

  it("reads the listing kit's section from the module of the offer's platform", async () => {
    const onAllegro = await offerOn(allegroId, "Poland 1952 A", 1952);
    const onDelcampe = await offerOn(delcampeId, "Poland 1952 B", 1952);
    const context = (offerId: string) => ({
      offerId,
      state: "preparing" as const,
      title: "Poland 1952",
      price: "10.00",
      quantity: 1,
      photosReady: false,
      photoCount: 0,
      setsInterchangeable: true,
      differingSetLabels: [],
    });

    const section = await readAllegroListingSection(
      userId,
      collectionId,
      context(onAllegro),
    );
    assert.ok(section, "an Allegro offer has Allegro's section");
    assert.deepEqual(
      await readListingKitSection(
        ALLEGRO_PLATFORM_MODULE,
        userId,
        collectionId,
        context(onAllegro),
      ),
      section,
    );
    // No section off Allegro: a module that registers none, one with no listing handlers, a
    // platform with no module — whatever offer is asked about.
    for (const marker of [
      DELCAMPE_PLATFORM_MODULE,
      FACEBOOK_PLATFORM_MODULE,
      COLNECT_PLATFORM_MODULE,
      null,
    ]) {
      assert.equal(
        await readListingKitSection(marker, userId, collectionId, context(onAllegro)),
        null,
        `${marker} has no section of the listing kit`,
      );
    }

    // The kit itself asks the registry.
    const kit = (await getOfferListingKit(userId, collectionId, onAllegro))!;
    assert.ok(kit.allegro, "the kit of an Allegro offer carries Allegro's section");
    assert.equal(kit.allegro.categoryId, section.categoryId);
    assert.equal(
      (await getOfferListingKit(userId, collectionId, onDelcampe))!.allegro,
      null,
    );
  });

  it("reads the offers sold on a marketplace with no sale recorded from the module that keeps its orders", async () => {
    const sold = await offerOn(allegroId, "Poland 1954 A", 1954);
    const unsold = await offerOn(allegroId, "Poland 1954 B", 1954);
    const orderId = `pmregistry-${Date.now()}`;
    const boughtAt = new Date("2026-12-01T10:00:00Z");
    const order = await prisma.allegroOrder.create({
      data: {
        collectionId,
        orderId,
        status: "BOUGHT",
        paymentStatus: "paid",
        boughtAt,
        currency: "PLN",
        observedAt: new Date(),
      },
    });
    await prisma.allegroOrderLine.create({
      data: {
        collectionId,
        allegroOrderId: order.id,
        lineItemId: `${orderId}-1`,
        platformOfferId: `1000${orderId}`,
        title: "Listing",
        quantity: 1,
        unitPrice: "10.00",
        currency: "PLN",
        boughtAt,
        offerId: sold,
        matchedBy: "external",
        observedAt: new Date(),
      },
    });

    // Allegro's own read, which the offers core held itself until #3313.
    const fromAllegro = await readUnrecordedAllegroSales(collectionId);
    assert.deepEqual(
      [...fromAllegro],
      [[sold, { orderId, paymentStatus: "paid", boughtAt }]],
    );
    // The registry answers with it, and the core's reader asks the registry.
    assert.deepEqual(await readUnrecordedPlatformSales(collectionId), fromAllegro);
    assert.deepEqual(await unrecordedPlatformSales(collectionId), fromAllegro);
    // Narrowed to the offers asked about, as the offer's own screen asks.
    assert.deepEqual(
      await readUnrecordedPlatformSales(collectionId, [sold]),
      fromAllegro,
    );
    assert.deepEqual(
      await readUnrecordedPlatformSales(collectionId, [unsold]),
      new Map(),
    );
    assert.deepEqual(await unrecordedPlatformSales(collectionId, []), new Map());
  });

  it("lets each marketplace's register learn from its own ready offer, and from no other", async () => {
    const onAllegro = await offerOn(allegroId, "Poland 1953 A", 1953);
    const onDelcampe = await offerOn(delcampeId, "Poland 1953 B", 1953);
    await setAllegroOfferCategory(userId, onAllegro, {
      ...CATEGORY,
      parameters: [],
    });
    await setDelcampeOfferCategory(userId, onDelcampe, CATEGORY);
    assert.deepEqual(await listPlatformCategoryLessons(collectionId, allegroId), []);
    assert.deepEqual(await listPlatformCategoryLessons(collectionId, delcampeId), []);

    await learnOfferListingCategories(onAllegro);
    assert.equal((await listPlatformCategoryLessons(collectionId, allegroId)).length, 1);
    assert.deepEqual(
      await listPlatformCategoryLessons(collectionId, delcampeId),
      [],
      "an Allegro offer teaches Delcampe's register nothing",
    );

    await learnOfferListingCategories(onDelcampe);
    assert.equal((await listPlatformCategoryLessons(collectionId, delcampeId)).length, 1);
    assert.equal((await listPlatformCategoryLessons(collectionId, allegroId)).length, 1);
  });

  it("fills in a Delcampe offer's category from what its register learned, as a set is added", async () => {
    // The lesson of the case above: a used Polish stamp of 1953 goes in this category on Delcampe.
    const next = await createOffer(userId, collectionId, input(delcampeId));
    assert.equal(
      (await getDelcampeOfferListingConfig(userId, next))?.categoryId,
      null,
      "an offer of no copies has nothing to be matched on",
    );
    await addOfferSet(userId, collectionId, next, [await copyOf("Poland 1953 C", 1953)]);
    const filled = await getDelcampeOfferListingConfig(userId, next);
    assert.equal(filled?.categoryId, CATEGORY.categoryId);
    assert.equal(filled?.source, "learned");

    // Asked again, a backfill changes nothing, and on a platform with no module it is a no-op.
    await backfillOfferListingCategories(userId, collectionId, next);
    assert.deepEqual(await getDelcampeOfferListingConfig(userId, next), filled);
    const elsewhere = await offerOn(elsewhereId, "Poland 1953 D", 1953);
    await backfillOfferListingCategories(userId, collectionId, elsewhere);
    assert.deepEqual(await readOfferListingConfigs(userId, collectionId, elsewhere), {
      allegro: null,
      delcampe: null,
    });
  });

  it("works out the category on every other path that gives an offer copies", async () => {
    // The register knows the kind from the cases above; each path below gives an offer with no
    // category a copy of that kind, and the category follows.
    assert.equal((await listPlatformCategoryLessons(collectionId, delcampeId)).length, 1);
    let made = 0;
    const copy = () => copyOf(`Poland 1953 path ${++made}`, 1953);
    const empty = () => createOffer(userId, collectionId, input(delcampeId));
    const categoryOf = async (offerId: string) =>
      (await getDelcampeOfferListingConfig(userId, offerId))?.categoryId;

    const perCopy = await empty();
    await addOfferSetsPerCopy(userId, collectionId, perCopy, [await copy(), await copy()]);
    assert.equal(await categoryOf(perCopy), CATEGORY.categoryId, "a set per copy");

    // A copy added to a set of an offer whose category is blank.
    const grown = await empty();
    const setId = await addOfferSet(userId, collectionId, grown, [await copy()]);
    await prisma.offer.update({
      where: { id: grown },
      data: {
        delcampeCategoryId: null,
        delcampeCategoryName: null,
        delcampeCategoryPath: null,
        delcampeCategorySource: null,
        delcampeCategoryMatchedOn: null,
      },
    });
    assert.equal(await categoryOf(grown), null);
    await addItemsToOfferSet(userId, collectionId, setId, [await copy()]);
    assert.equal(await categoryOf(grown), CATEGORY.categoryId, "a copy added to a set");

    // Generate offers adding a set to an offer that exists (#1287).
    const generated = await empty();
    await writeGeneratedOffers(userId, collectionId, {
      platformId: delcampeId,
      facebookGroupId: null,
      endsAt: null,
      newOffers: [],
      additions: [
        {
          offerId: generated,
          state: "preparing",
          setCount: 0,
          sets: [[await copy()]],
        },
      ],
    });
    assert.equal(await categoryOf(generated), CATEGORY.categoryId, "a generated set");

    // A composed series going to the offer that lists it, as a further set (#1369).
    const composed = await empty();
    await addSetToOfferInTransaction(userId, collectionId, {
      offerId: composed,
      platformId: delcampeId,
      itemIds: [await copy()],
      expected: { state: "preparing", setCount: 0 },
    });
    assert.equal(await categoryOf(composed), CATEGORY.categoryId, "a composed set");
  });
});
