import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import { getCollectionAreas } from "../../src/lib/areas";
import { buildAreaVendorMaps } from "../../src/lib/area-vendor";
import { createItem } from "../../src/lib/holdings/copies";
import { loadIssuePrefixMap } from "../../src/lib/issue-prefix";
import { getLocations } from "../../src/lib/locations";
import { addOfferSet } from "../../src/lib/offers/sets";
import { createOffer } from "../../src/lib/offers/create";
import { setOfferState } from "../../src/lib/offers/lifecycle";
import { buildPackingList, packingFormatSummary, packingLocationLegend } from "../../src/lib/packing-list";
import { packingLookAlikes } from "../../src/lib/sales/packing-look-alikes";
import {
  addSaleLines,
  createSale,
  getSaleDetail,
  listSaleCopies,
  setSaleLineItemMissing,
  setSaleLineItemPacked,
} from "../../src/lib/sales/sale-core";
import { readSalePacking, readSaleTitle } from "../../src/lib/sales/sale-packing";

// The packing list has a read of its own (#3630), so that it does not wait for what only the sale's
// screen shows. What is pinned here: it prints exactly what the sale's screen and its list of copies
// say about the same sale: every row on each division of the sheet, the sets' names and prices, the
// header, the legend and the summary by issue format.

const ts = Date.now();

describe("a sale's packing list reads what the sale says (#3630)", () => {
  let userId: string;
  let otherUserId: string;
  let collectionId: string;
  let saleId: string;
  let packedId: string;
  let missingId: string;
  let twinNo: number;

  before(async () => {
    userId = `test-user-salepack-${ts}`;
    otherUserId = `test-user-salepack-other-${ts}`;
    for (const id of [userId, otherUserId]) {
      await prisma.user.create({
        data: {
          id,
          name: `Test User ${id}`,
          email: `${id}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
    }
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-salepack-${ts}`, name: "Packing", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;

    // Two catalogues, an area with a prefix of its own, and an issue that overrides it.
    const michel = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
    const fischer = await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } });
    const europe = await prisma.collectionArea.create({ data: { collectionId, name: "Europe" } });
    const poland = await prisma.collectionArea.create({
      data: {
        collectionId,
        name: "Poland",
        parentId: europe.id,
        primaryCatalogVendorId: fischer.id,
        collectionAreaVendors: {
          create: [
            { catalogVendorId: michel.id, areaPrefix: "PL" },
            { catalogVendorId: fischer.id, areaPrefix: null },
          ],
        },
      },
    });
    const issue = await prisma.issue.create({
      data: {
        collectionId,
        issueNo: 1,
        name: "General Government",
        collectionAreaId: poland.id,
        catalogPrefixes: { create: [{ catalogVendorId: fischer.id, areaPrefix: "GG" }] },
      },
    });
    const block = await prisma.stampIssueFormat.create({
      data: { collectionId, name: "Souvenir sheet", abbreviation: "Bl", sortOrder: 0 },
    });
    const pair = await prisma.stampFormat.create({
      data: { collectionId, name: "Pair", abbreviation: "P", sortOrder: 1 },
    });
    const used = await prisma.stampCondition.create({
      data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
    });
    const mint = await prisma.stampCondition.create({
      data: { collectionId, name: "Mint", abbreviation: "MNH", sortOrder: 1 },
    });
    const signed = await prisma.certificateStatus.create({
      data: { collectionId, name: "Signed", abbreviation: "S", sortOrder: 0 },
    });
    const shelf = await prisma.location.create({ data: { collectionId, code: "S", name: "Shelf" } });
    const book = await prisma.location.create({
      data: { collectionId, code: "A", name: "Klaser A", parentId: shelf.id },
    });
    const box = await prisma.location.create({ data: { collectionId, code: "B", name: "Box B" } });

    const stamp = async (n: number, more: { inIssue?: boolean; sheet?: boolean; year?: number } = {}) =>
      (
        await prisma.stamp.create({
          data: {
            collectionId,
            name: `Stamp ${n}`,
            primaryCatalogSortKey: String(n).padStart(6, "0"),
            issuedYear: more.year ?? null,
            issuedMonth: more.year ? 5 : null,
            issueFormatId: more.sheet ? block.id : null,
            catalogNumbers: {
              create: [
                { catalogVendorId: fischer.id, number: String(n) },
                { catalogVendorId: michel.id, number: String(n + 100) },
              ],
            },
            stampAreaLinks: { create: [{ collectionAreaId: poland.id, isPrimary: true }] },
            ...(more.inIssue ? { issueMemberships: { create: [{ issueId: issue.id }] } } : {}),
          },
        })
      ).id;
    const copy = async (stampId: string, locationId: string | null, locationRef: string | null, conditionId = used.id) =>
      (await createItem(userId, collectionId, { stampId, conditionId, forSale: true, locationId, locationRef })).id;

    const s1 = await stamp(1, { year: 1944 });
    const s2 = await stamp(2, { inIssue: true, year: 1940 });
    const s3 = await stamp(3, { inIssue: true });
    const s4 = await stamp(4, { sheet: true });

    // A titled offer of three sets, two of them sold, one under a title of its own.
    const [a, b, c] = [await copy(s1, book.id, "1"), await copy(s2, book.id, "2"), await copy(s3, box.id, "7", mint.id)];
    const unsold = await copy(s4, box.id, "8");
    // An offer without a title, named by its sets, one of which stays.
    const [d, e] = [await copy(s4, null, null), await copy(s2, book.id, "5", mint.id)];
    const [extra1, extra2] = [await copy(s3, box.id, "9"), await copy(s1, book.id, "3")];
    const onNoOffer = await copy(s3, box.id, "9");
    packedId = a;
    missingId = c;
    // Left on the same ref as a sold copy of the same stamp.
    const twin = await copy(s1, book.id, "3");
    twinNo = (await prisma.item.findUniqueOrThrow({ where: { id: twin } })).itemNo;

    await prisma.item.update({ where: { id: b }, data: { certificateStatusId: signed.id, formatId: pair.id, stampCount: 2 } });
    for (const [role, sortOrder] of [
      ["back", 0],
      ["front", 1],
    ] as const) {
      await prisma.photo.create({
        data: { itemId: b, role, sortOrder, storageKey: `${ts}-${role}`, mime: "image/jpeg", width: 1, height: 1, sizeBytes: 1 },
      });
    }

    const platformId = (await prisma.platform.create({ data: { collectionId, name: "Colnect" } })).id;
    const buyerId = (await prisma.contact.create({ data: { collectionId, name: "Anna", buyer: true } })).id;
    const offer = async (name: string | null, sets: string[][]) => {
      const offerId = await createOffer(userId, collectionId, {
        platformId,
        url: null,
        price: "5.00",
        currency: "EUR",
        listingDate: null,
      });
      await prisma.offer.update({ where: { id: offerId }, data: { name } });
      const setIds: string[] = [];
      for (const itemIds of sets) setIds.push(await addOfferSet(userId, collectionId, offerId, itemIds));
      await setOfferState(userId, collectionId, offerId, "ready");
      await setOfferState(userId, collectionId, offerId, "active");
      return { offerId, setIds };
    };
    const titled = await offer("Poland, war years", [[a, b], [c], [unsold]]);
    await prisma.offerSet.update({ where: { id: titled.setIds[1] }, data: { title: "The rare one" } });
    const untitled = await offer(null, [[d], [e]]);

    saleId = await createSale(userId, collectionId, {
      platformId,
      buyerId,
      externalRef: "ORD-1",
      transactionUrl: null,
      soldAt: new Date("2026-05-04"),
      currency: "EUR",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
    });
    await addSaleLines(userId, collectionId, saleId, [
      { offerId: titled.offerId, offerSetId: titled.setIds[0], price: "12.50", itemIds: [a, b] },
      { offerId: titled.offerId, offerSetId: titled.setIds[1], price: "3.00", itemIds: [c] },
      { offerId: untitled.offerId, offerSetId: untitled.setIds[0], price: "4.00", itemIds: [d] },
    ]);
    // A set on no offer (#2021), and the free extras (#2408).
    await prisma.saleLine.create({ data: { saleId, price: "2", items: { create: [{ itemId: onNoOffer }] } } });
    await prisma.saleLine.create({
      data: { saleId, price: "0", freeExtra: true, items: { create: [{ itemId: extra1 }, { itemId: extra2 }] } },
    });
    // Packed, which takes it off its location, and not found.
    await setSaleLineItemPacked(userId, collectionId, packedId, true);
    await setSaleLineItemMissing(userId, collectionId, missingId, true);
  });

  after(async () => {
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  it("prints the rows, the sets and the header the sale's screen shows", async () => {
    const [packing, detail, screenCopies, areas, prefixes, locations] = await Promise.all([
      readSalePacking(userId, collectionId, saleId),
      getSaleDetail(userId, collectionId, saleId),
      listSaleCopies(userId, collectionId, saleId),
      getCollectionAreas(userId, collectionId),
      loadIssuePrefixMap(collectionId),
      getLocations(userId, collectionId),
    ]);
    assert.ok(packing && detail);
    const maps = buildAreaVendorMaps(areas, prefixes);
    const lookAlikes = await packingLookAlikes(collectionId, screenCopies);
    const expected = screenCopies.map((c) => ({ ...c, lookAlikes: lookAlikes.get(c.id) ?? [] }));

    assert.deepEqual(
      packing.copies.map((c) => [c.id, c.saleLineId]),
      expected.map((c) => [c.id, c.saleLineId])
    );
    const setOf = (saleLineId: string) => {
      const line = detail.lines.find((l) => l.id === saleLineId)!;
      return {
        id: line.id,
        title: line.name.title,
        numbers: line.name.numbers,
        onNoOffer: line.offerSetId === null,
        freeExtra: line.freeExtra,
        price: line.price,
        position: detail.lines.indexOf(line),
      };
    };
    for (const grouping of ["location", "set", "none"] as const) {
      const options = { grouping, locationLabel: "code", freeExtrasApart: true } as const;
      assert.deepEqual(
        buildPackingList(
          packing.copies.map((c) => ({ ...c, set: setOf(c.saleLineId) })),
          packing.areas,
          packing.locations,
          packing.maps,
          options
        ),
        buildPackingList(
          expected.map((c) => ({ ...c, set: setOf(c.saleLineId) })),
          areas,
          locations,
          maps,
          options
        ),
        `the sheet by ${grouping}`
      );
    }
    assert.deepEqual(packingLocationLegend(packing.copies, packing.locations), packingLocationLegend(expected, locations));
    assert.deepEqual(packingFormatSummary(packing.copies, [], new Map()), packingFormatSummary(expected, [], new Map()));

    const line = (l: (typeof detail.lines)[number] | (typeof packing.lines)[number]) => ({
      id: l.id,
      offerId: l.offerId,
      offerSetId: l.offerSetId,
      freeExtra: l.freeExtra,
      name: l.name,
      price: l.price,
    });
    assert.deepEqual(packing.lines.map(line), detail.lines.map(line));

    const header = (s: typeof detail | typeof packing) => [
      s.saleNo,
      s.platformName,
      s.buyerName,
      s.externalRef,
      s.soldAt,
      s.currency,
      s.status,
      s.shippingOptionName,
      s.missingItemCount,
    ];
    assert.deepEqual(header(packing), header(detail));
    assert.deepEqual(await readSaleTitle(userId, collectionId, saleId), {
      saleNo: detail.saleNo,
      platformName: "Colnect",
    });
  });

  // The comparison above holds only as far as this sale really has each of these.
  it("covers a packed, a missing, a given-away and a mistakable copy, and every kind of set", async () => {
    const packing = await readSalePacking(userId, collectionId, saleId);
    assert.ok(packing);
    const packed = packing.copies.find((c) => c.id === packedId)!;
    assert.deepEqual([packed.packed, packed.locationRef], [true, "1"]);
    assert.equal(packing.copies.find((c) => c.id === missingId)!.missing, true);
    assert.equal(packing.missingItemCount, 1);
    assert.equal(packing.copies.filter((c) => c.freeExtra).length, 2);
    assert.deepEqual(
      packing.copies.flatMap((c) => c.lookAlikes ?? []),
      [twinNo]
    );
    assert.equal(packing.copies.filter((c) => c.issueFormat).length, 1);
    assert.equal(packing.copies.filter((c) => c.multiStamp).length, 1);
    assert.equal(packing.copies.filter((c) => c.photos.length === 2).length, 1);
    assert.equal(packing.lines.filter((l) => l.offerSetId === null).length, 2);
    assert.ok(packing.lines.some((l) => l.name.title?.includes("Poland, war years")));
  });

  it("knows no sale that is not there, and refuses another owner", async () => {
    assert.equal(await readSalePacking(userId, collectionId, "no-such-sale"), null);
    assert.equal(await readSaleTitle(userId, collectionId, "no-such-sale"), null);
    await assert.rejects(readSalePacking(otherUserId, collectionId, saleId), /not found or access denied/);
    await assert.rejects(readSaleTitle(otherUserId, collectionId, saleId), /not found or access denied/);
  });
});
