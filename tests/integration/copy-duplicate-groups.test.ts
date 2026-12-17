import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { listItemDuplicateGroups } from "../../src/lib/holdings/copy-list-groups";
import { listItemsPaginated } from "../../src/lib/holdings/copy-list";
import { createOffer } from "../../src/lib/offers/create";

// Duplicate grouping on the Copies list (#372). What is worth pinning down is the *key*: the fixed
// stamp, and the three optional axes — condition (off by default since #1537, which is when the
// row learned to say which conditions it holds), format and certificate — and, since #692, that the grouping applies **no
// eligibility of its own**: it collapses exactly the copies the filters let through, so a
// not-for-sale or still-undelivered copy is grouped like any other and a sold one is out only
// because the list hides sold copies by default. Plus the two derived figures a group carries
// beyond a plain count: how many are already listed, and whether its members disagree on an axis
// left at *any*.

const ts = Date.now();

/** What the Copies list route always sends (#207): sold and traded-away copies stay out until the
 * collector asks for them. Since #692 it is the *only* thing keeping a copy out of a group. */
const LIST_DEFAULTS = { excludeGone: true } as const;

/** *Split by condition* on — #372's `stamp × condition` key, the default until #1537. */
const BY_CONDITION = { condition: true, format: false, certificate: false };

describe("duplicate groups", () => {
  let userId: string;
  let collectionId: string;
  let mnhId: string;
  let usedId: string;
  let pairFormatId: string;
  let certId: string;
  let stampId: string;
  let otherStampId: string;
  let listedItemId: string;

  before(async () => {
    userId = `test-user-dupgroups-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User dupgroups-${ts}`,
        email: `test-dupgroups-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-dupgroups-${ts}`, name: "Dup", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;

    mnhId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Mint never hinged", abbreviation: "MNH", sortOrder: 0 },
      })
    ).id;
    usedId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 1 },
      })
    ).id;
    pairFormatId = (
      await prisma.stampFormat.create({
        data: { collectionId, name: "Pair", abbreviation: "pair", sortOrder: 0 },
      })
    ).id;
    certId = (
      await prisma.certificateStatus.create({
        data: { collectionId, name: "Photo certificate", abbreviation: "cert", sortOrder: 0 },
      })
    ).id;

    stampId = (await prisma.stamp.create({ data: { collectionId, name: "Chopin" } })).id;
    otherStampId = (await prisma.stamp.create({ data: { collectionId, name: "Curie" } })).id;

    const sellable = { forSale: true, deliveryState: "delivered" as const };
    // Chopin / MNH: four sellable copies — three plain singles, one a pair (the outlier) and one of
    // the singles carrying a certificate. Ungrouped by format or certificate they are one group of
    // four, mixed on both axes.
    await createItem(userId, collectionId, { stampId, conditionId: mnhId, ...sellable });
    await createItem(userId, collectionId, { stampId, conditionId: mnhId, ...sellable });
    listedItemId = (
      await createItem(userId, collectionId, {
        stampId,
        conditionId: mnhId,
        certificateStatusId: certId,
        ...sellable,
      })
    ).id;
    await createItem(userId, collectionId, {
      stampId,
      conditionId: mnhId,
      formatId: pairFormatId,
      ...sellable,
    });
    // Same stamp, other condition — joined to the group above only while condition is not split.
    await createItem(userId, collectionId, { stampId, conditionId: usedId, ...sellable });
    // Another stamp, so the page holds more than one group.
    await createItem(userId, collectionId, {
      stampId: otherStampId,
      conditionId: mnhId,
      ...sellable,
    });
    await createItem(userId, collectionId, {
      stampId: otherStampId,
      conditionId: mnhId,
      ...sellable,
    });

    // Three copies the grouping used to exclude: not for sale, not in hand, and sold. Since #692
    // only the sold one is out, and only because the list hides sold copies until asked (#207).
    await createItem(userId, collectionId, { stampId, conditionId: mnhId, forSale: false });
    await createItem(userId, collectionId, {
      stampId,
      conditionId: mnhId,
      forSale: true,
      deliveryState: "in_transit",
    });
    const gone = await createItem(userId, collectionId, {
      stampId,
      conditionId: mnhId,
      ...sellable,
    });

    const platformId = (
      await prisma.platform.create({ data: { collectionId, name: "Colnect" } })
    ).id;
    const offer = await prisma.offer.create({
      // Written straight to the table, so it bypasses `allocateOfferNumber` (#416) — a number well
      // past the collection's counter keeps it from colliding with one `createOffer` hands out.
      data: { collectionId, offerNo: 9001, platformId, currency: "EUR", price: "5.00", state: "active" },
    });
    const offerSet = await prisma.offerSet.create({ data: { offerId: offer.id } });
    // One live listing over the certified copy — that is the `listedCount` the group reports.
    await prisma.offerSetItem.create({ data: { offerSetId: offerSet.id, itemId: listedItemId } });
    const sale = await prisma.sale.create({
      data: { collectionId, saleNo: 9001, platformId, soldAt: new Date(), currency: "EUR" },
    });
    const saleLine = await prisma.saleLine.create({
      data: { saleId: sale.id, offerId: offer.id, offerSetId: offerSet.id, price: "5.00" },
    });
    await prisma.saleLineItem.create({ data: { saleLineId: saleLine.id, itemId: gone.id } });
  });

  after(async () => {
    await prisma.saleLineItem.deleteMany({ where: { item: { collectionId } } });
    await prisma.saleLine.deleteMany({ where: { sale: { collectionId } } });
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.offerSetItem.deleteMany({ where: { item: { collectionId } } });
    await prisma.offerSet.deleteMany({ where: { offer: { collectionId } } });
    await prisma.offer.deleteMany({ where: { collectionId } });
    await prisma.item.deleteMany({ where: { collectionId } });
    await prisma.contact.deleteMany({ where: { collectionId } });
    await prisma.stampFormat.deleteMany({ where: { collectionId } });
    await prisma.certificateStatus.deleteMany({ where: { collectionId } });
    await prisma.stampCondition.deleteMany({ where: { collectionId } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.collection.delete({ where: { id: collectionId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("groups every condition of a stamp together by default, naming each with its count", async () => {
    const { groups } = await listItemDuplicateGroups(userId, collectionId, LIST_DEFAULTS);
    // Chopin (7 — six MNH, one Used), Curie (2).
    assert.deepEqual(
      groups.map((g) => g.count),
      [7, 2]
    );
    const chopin = groups[0];
    assert.equal(chopin.stampId, stampId);
    assert.equal(chopin.conditionId, null);
    assert.deepEqual(
      chopin.conditions.map((c) => [c.abbreviation, c.count]),
      [
        ["MNH", 6],
        ["U", 1],
      ]
    );
    assert.equal(chopin.mixedCondition, true);
    const curie = groups[1];
    assert.deepEqual(
      curie.conditions.map((c) => [c.id, c.count]),
      [[mnhId, 2]]
    );
    assert.equal(curie.mixedCondition, false);
  });

  it("groups by stamp × condition with Split by condition on, biggest stack first", async () => {
    const { groups } = await listItemDuplicateGroups(userId, collectionId, {
      ...LIST_DEFAULTS,
      axes: BY_CONDITION,
    });
    // Chopin/MNH (6 — four sellable, one not for sale, one still in transit), Curie/MNH (2),
    // Chopin/Used (1) — count descending.
    assert.deepEqual(
      groups.map((g) => g.count),
      [6, 2, 1]
    );
    const top = groups[0];
    assert.equal(top.stampId, stampId);
    assert.equal(top.conditionId, mnhId);
    assert.deepEqual(
      top.conditions.map((c) => c.abbreviation),
      ["MNH"]
    );
    // The two conditions of the same stamp are not merged, and so are not mixed.
    assert.equal(groups.filter((g) => g.stampId === stampId).length, 2);
    assert.ok(groups.every((g) => !g.mixedCondition));
  });

  it("groups exactly the copies the filters let through (#692)", async () => {
    const { groups } = await listItemDuplicateGroups(userId, collectionId, LIST_DEFAULTS);
    const total = groups.reduce((n, g) => n + g.count, 0);
    // Ten copies exist; only the sold one is missing, and only because the list hides sold copies
    // by default. Being unlistable — not for sale, not yet arrived — no longer keeps a copy out.
    assert.equal(total, 9);
    const withGone = await listItemDuplicateGroups(userId, collectionId, {});
    assert.equal(
      withGone.groups.reduce((n, g) => n + g.count, 0),
      10
    );
  });

  it("reports how many of a group are already listed", async () => {
    const { groups } = await listItemDuplicateGroups(userId, collectionId, {
      ...LIST_DEFAULTS,
      axes: BY_CONDITION,
    });
    const top = groups.find((g) => g.stampId === stampId && g.conditionId === mnhId)!;
    assert.equal(top.listedCount, 1);
    assert.equal(groups.find((g) => g.stampId === otherStampId)!.listedCount, 0);
  });

  it("marks a group mixed on the axes left at any", async () => {
    const { groups } = await listItemDuplicateGroups(userId, collectionId, {
      ...LIST_DEFAULTS,
      axes: BY_CONDITION,
    });
    const top = groups.find((g) => g.stampId === stampId && g.conditionId === mnhId)!;
    assert.equal(top.mixedFormat, true);
    assert.equal(top.mixedCertificate, true);
    const curie = groups.find((g) => g.stampId === otherStampId)!;
    assert.equal(curie.mixedFormat, false);
    assert.equal(curie.mixedCertificate, false);
  });

  it("splits on format and certificate when those axes join the key", async () => {
    const { groups } = await listItemDuplicateGroups(userId, collectionId, {
      ...LIST_DEFAULTS,
      axes: { condition: true, format: true, certificate: true },
    });
    const chopinMnh = groups.filter((g) => g.stampId === stampId && g.conditionId === mnhId);
    // Six copies become three groups: four plain singles, one certified single, one pair.
    assert.deepEqual(
      chopinMnh.map((g) => g.count).sort(),
      [1, 1, 4]
    );
    // With every axis on, nothing can be mixed by construction.
    assert.ok(groups.every((g) => !g.mixedCondition && !g.mixedFormat && !g.mixedCertificate));
    const pair = chopinMnh.find((g) => g.formatId === pairFormatId)!;
    assert.equal(pair.count, 1);
    assert.equal(pair.formatAbbreviation, "pair");
    const certified = chopinMnh.find((g) => g.certificateStatusId === certId)!;
    assert.equal(certified.count, 1);
    assert.equal(certified.certificateStatusName, "Photo certificate");
  });

  it("still narrows by the list's own filters — grouping and filtering compose", async () => {
    const { groups } = await listItemDuplicateGroups(userId, collectionId, {
      ...LIST_DEFAULTS,
      conditionIds: [usedId],
    });
    assert.equal(groups.length, 1);
    assert.deepEqual(
      groups[0].conditions.map((c) => c.id),
      [usedId]
    );
    assert.equal(groups[0].mixedCondition, false);
    assert.equal(groups[0].count, 1);
  });

  it("seeds an offer with one single-copy set per copy", async () => {
    // The group's own action (#372): one offer, one set each, so the listing carries a quantity —
    // the shape Colnect requires, since it refuses a second offer for the same stamp in the same
    // condition. `seedPerCopy` is the only difference from the single-set seed (#189).
    // Since #692 a group may hold copies that cannot be listed, so what is seeded is the listable
    // subset of it — the question the selection asks (#682), not one the group row answers.
    const { items } = await listItemsPaginated(userId, collectionId, {
      stampId,
      conditionIds: [mnhId],
      forSale: true,
      deliveryStates: ["delivered"],
      excludeGone: true,
    });
    assert.equal(items.length, 4);
    const platformId = (
      await prisma.platform.create({ data: { collectionId, name: "Delcampe" } })
    ).id;
    const offerId = await createOffer(
      userId,
      collectionId,
      {
        platformId,
        url: null,
        price: "4.00",
        currency: "EUR",
        listingDate: null,
      },
      { seedItemIds: items.map((i) => i.id), seedPerCopy: true }
    );
    const sets = await prisma.offerSet.findMany({
      where: { offerId },
      select: { sortOrder: true, items: { select: { itemId: true } } },
      orderBy: { sortOrder: "asc" },
    });
    assert.equal(sets.length, items.length);
    assert.ok(sets.every((s) => s.items.length === 1));
    assert.deepEqual(
      sets.map((s) => s.sortOrder),
      items.map((_, i) => i)
    );
  });

  it("paginates without splitting a group across a page boundary", async () => {
    const first = await listItemDuplicateGroups(userId, collectionId, {
      ...LIST_DEFAULTS,
      axes: BY_CONDITION,
      pageSize: 2,
    });
    assert.equal(first.groups.length, 2);
    assert.equal(first.nextCursor, "2");
    const second = await listItemDuplicateGroups(userId, collectionId, {
      ...LIST_DEFAULTS,
      axes: BY_CONDITION,
      pageSize: 2,
      offset: 2,
    });
    assert.equal(second.groups.length, 1);
    assert.equal(second.nextCursor, null);
    const keys = [...first.groups, ...second.groups].map((g) => g.key);
    assert.equal(new Set(keys).size, 3);
  });
});

// A group mixing conditions values its members differently, and says so rather than picking one
// figure (#1537) — the same *varies* a group mixed on format or certificate shows.
describe("duplicate groups — catalogue value across conditions", () => {
  let userId: string;
  let collectionId: string;
  let mnhId: string;
  let usedId: string;

  before(async () => {
    userId = `test-user-dupgroups-cv-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User dupgroups-cv-${ts}`,
        email: `test-dupgroups-cv-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-dupgroups-cv-${ts}`, name: "Dup CV", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const vendorId = (
      await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })
    ).id;
    const catalogName = await prisma.catalogName.create({
      data: { vendorId, name: "Michel Europa", currency: "EUR" },
    });
    const editionId = (
      await prisma.catalogEdition.create({ data: { catalogNameId: catalogName.id, year: 2026 } })
    ).id;
    const areaId = (
      await prisma.collectionArea.create({
        data: { collectionId, name: "Poland", primaryCatalogNameId: catalogName.id },
      })
    ).id;
    await prisma.collectionAreaCatalog.create({
      data: { collectionAreaId: areaId, catalogNameId: catalogName.id },
    });
    mnhId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Mint never hinged", abbreviation: "MNH", sortOrder: 0 },
      })
    ).id;
    usedId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 1 },
      })
    ).id;
    const stampId = (
      await prisma.stamp.create({
        data: {
          collectionId,
          name: "Chopin",
          stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
        },
      })
    ).id;
    for (const [conditionId, price] of [
      [mnhId, "10.00"],
      [usedId, "2.00"],
    ]) {
      await prisma.stampCatalogPrice.create({
        data: { stampId, catalogEditionId: editionId, conditionId, price, currency: "EUR" },
      });
    }
    await createItem(userId, collectionId, { stampId, conditionId: mnhId });
    await createItem(userId, collectionId, { stampId, conditionId: usedId });
  });

  after(async () => {
    await prisma.item.deleteMany({ where: { collectionId } });
    await prisma.stampCatalogPrice.deleteMany({ where: { stamp: { collectionId } } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.stampCondition.deleteMany({ where: { collectionId } });
    await prisma.collectionAreaCatalog.deleteMany({ where: { collectionArea: { collectionId } } });
    await prisma.collectionArea.deleteMany({ where: { collectionId } });
    await prisma.catalogEdition.deleteMany({ where: { catalogName: { vendor: { collectionId } } } });
    await prisma.catalogName.deleteMany({ where: { vendor: { collectionId } } });
    await prisma.catalogVendor.deleteMany({ where: { collectionId } });
    await prisma.collection.delete({ where: { id: collectionId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("shows varies for a group mixing conditions, one figure each once split", async () => {
    const mixed = await listItemDuplicateGroups(userId, collectionId, LIST_DEFAULTS);
    assert.equal(mixed.groups.length, 1);
    assert.equal(mixed.groups[0].value, null);
    assert.equal(mixed.groups[0].valueVaries, true);

    const split = await listItemDuplicateGroups(userId, collectionId, {
      ...LIST_DEFAULTS,
      axes: BY_CONDITION,
    });
    assert.equal(split.groups.length, 2);
    assert.ok(split.groups.every((g) => g.value !== null && !g.valueVaries));
  });
});
