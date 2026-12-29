import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./owner-db";
import type { Prisma } from "../../src/generated/prisma/client";
import { buildAreaVendorMaps } from "../../src/lib/area-vendor";
import { getCollectionAreas } from "../../src/lib/areas";
import { COPY_SORT_KEYS, sortCopies } from "../../src/lib/copy-sort";
import { enrichItemRows, readItemListRows, type ItemListItem } from "../../src/lib/holdings/copy-list";
import { itemCandidateIds } from "../../src/lib/holdings/value-summaries";
import { matchesIntakeGroup } from "../../src/lib/intake-groups";
import {
  getLotIntakePage,
  getLotIntakeSummary,
  getPurchaseIntakePage,
  getPurchaseIntakeSummary,
  listUnpricedItemIds,
} from "../../src/lib/intake/intake-copies";
import { readIntakeCopyFacts, readValuedIntakeCopies } from "../../src/lib/intake/intake-copy-facts";

// The intake screen's figures are worked out from a light read of its copies (#3759). It has to say of
// every kind of copy exactly what that copy's list row says, or the header and the rows under it would
// tell two stories; so the list row is the reference here. The amounts below are written out by hand
// besides, since both reads value through one function.

const ts = Date.now();

describe("intake copy facts (#3759)", () => {
  let userId: string;
  let collectionId: string;
  let purchaseId: string;
  let openLotId: string;
  let closedLotId: string;
  const copies: Record<string, string> = {};
  let areas: { poland: string; danzig: string };

  before(async () => {
    userId = `test-user-intake-facts-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: userId,
        email: `${userId}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-intake-facts-${ts}`, name: "Intake facts", baseCurrency: "PLN", ownerId: userId },
      })
    ).id;

    // Two catalogues, the first of them the one Poland is read in. Danzig is read in neither.
    const catalogue = async (name: string, currency: string) => {
      const vendor = await prisma.catalogVendor.create({
        data: { collectionId, name, abbreviation: name.slice(0, 2) },
      });
      const { id } = await prisma.catalogName.create({ data: { vendorId: vendor.id, name, currency } });
      const editions = [];
      for (const year of [2020, 2025]) {
        editions.push((await prisma.catalogEdition.create({ data: { catalogNameId: id, year } })).id);
      }
      return { vendorId: vendor.id, id, older: editions[0], latest: editions[1] };
    };
    const fischer = await catalogue("Fischer", "PLN");
    const michel = await catalogue("Michel", "PLN");
    const area = async (name: string, read?: { id: string; vendorId: string }) =>
      (
        await prisma.collectionArea.create({
          data: { collectionId, name, primaryCatalogNameId: read?.id, primaryCatalogVendorId: read?.vendorId },
        })
      ).id;
    areas = { poland: await area("Poland", fischer), danzig: await area("Danzig") };
    await prisma.collectionAreaVendor.create({
      data: { collectionAreaId: areas.poland, catalogVendorId: fischer.vendorId },
    });

    const condition = async (name: string, sortOrder: number) =>
      (
        await prisma.stampCondition.create({
          data: { collectionId, name, abbreviation: name.slice(0, 2), sortOrder },
        })
      ).id;
    const used = await condition("Used", 0);
    const mint = await condition("Mint", 1);
    const block = (
      await prisma.stampFormat.create({
        data: { collectionId, name: "Block of four", abbreviation: "B4", sortOrder: 0 },
      })
    ).id;
    const variant = (
      await prisma.stampSubtype.create({
        data: { collectionId, name: "Variant", actsAsVariant: true, sortOrder: 0 },
      })
    ).id;
    const issues: string[] = [];
    for (const [issueNo, name, year] of [[1, "First", 1920], [2, null, 1931]] as const) {
      issues.push(
        (
          await prisma.issue.create({
            data: { collectionId, issueNo, collectionAreaId: areas.poland, name, year },
          })
        ).id
      );
    }

    const stamp = async (
      name: string | null,
      data: Partial<Prisma.StampUncheckedCreateInput> & {
        numbers?: [string, string][];
        in?: string[];
        issues?: string[];
      } = {}
    ) => {
      const { numbers = [], in: links = [areas.poland], issues: of = [issues[0]], ...rest } = data;
      const { id } = await prisma.stamp.create({ data: { collectionId, name, ...rest } });
      for (const [catalogVendorId, number] of numbers) {
        await prisma.stampCatalogNumber.create({ data: { stampId: id, catalogVendorId, number } });
      }
      for (const [i, collectionAreaId] of links.entries()) {
        await prisma.stampCollectionArea.create({
          data: { stampId: id, collectionAreaId, isPrimary: i === links.length - 1 },
        });
      }
      for (const issueId of of) await prisma.issueMember.create({ data: { issueId, stampId: id } });
      return id;
    };
    const price = (
      stampId: string,
      catalogEditionId: string,
      amount: number | null,
      data: { conditionId?: string; formatId?: string; mark?: string } = {}
    ) =>
      prisma.stampCatalogPrice.create({
        data: { stampId, catalogEditionId, conditionId: used, price: amount, currency: "PLN", ...data },
      });

    const plain = await stamp("Eagle", { issuedYear: 1919, numbers: [[michel.vendorId, "77"], [fischer.vendorId, "10"]] });
    await price(plain, fischer.older, 9);
    await price(plain, fischer.latest, 12.35);
    await price(plain, fischer.latest, 40, { conditionId: mint });
    await price(plain, fischer.latest, 60.1, { formatId: block });
    await price(plain, michel.latest, 999);
    const older = await stamp("Arms", { numbers: [[fischer.vendorId, "9"]], issues: [...issues].reverse() });
    await price(older, fischer.older, 5.05);
    const marked = await stamp(null, { numbers: [[fischer.vendorId, "2 A"]], issues: [issues[1]] });
    await price(marked, fischer.latest, null, { mark: "nonexistent" });
    const elsewhere = await stamp("Kogge", { in: [areas.poland, areas.danzig], issues: [] });
    await price(elsewhere, fischer.latest, 70);
    const umbrella = await stamp("Sower", { numbers: [[fischer.vendorId, "30"]] });
    for (const [suffix, amount] of [["a", 8], ["b", 3.5]] as const) {
      await price(await stamp(`Sower ${suffix}`, { parentId: umbrella, subtypeId: variant }), fischer.latest, amount);
    }
    const mainType = await stamp("Mainly", { canBeMainType: true });
    await price(mainType, fischer.latest, 20);
    await price(await stamp("Mainly I", { parentId: mainType, subtypeId: variant }), fischer.latest, 25);
    await prisma.stampUnsettledPrice.create({
      data: { stampId: mainType, catalogEditionId: fischer.latest, conditionId: used, price: 15, currency: "PLN" },
    });

    const purchase = await prisma.purchase.create({
      data: { collectionId, purchaseNo: 1, purchasedAt: new Date("2026-01-01"), currency: "PLN" },
    });
    purchaseId = purchase.id;
    openLotId = (await prisma.purchaseLot.create({ data: { purchaseId, price: 100 } })).id;
    closedLotId = (await prisma.purchaseLot.create({ data: { purchaseId, price: 50, status: "closed" } })).id;

    let itemNo = 0;
    const copy = async (name: string, data: Partial<Prisma.ItemUncheckedCreateInput> & { stampId: string }) => {
      itemNo += 1;
      copies[name] = (
        await prisma.item.create({
          data: {
            collectionId,
            itemNo,
            conditionId: used,
            lotId: openLotId,
            // Two at a time share a moment, as copies taken in together do.
            createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, itemNo >> 1)),
            ...data,
          },
        })
      ).id;
    };
    await copy("plain", { stampId: plain, forSale: true });
    await copy("mint", { stampId: plain, conditionId: mint, inCollection: false, deliveryState: "to_sort" });
    await copy("block", { stampId: plain, formatId: block });
    await copy("faulty", { stampId: plain, faultReductionPercent: 50 });
    await copy("adjusted", { stampId: plain, valueModifierPercent: 10, valueModifierNote: "Rare postmark" });
    await copy("older edition", { stampId: older, forTrade: true });
    await copy("marked", { stampId: marked, deliveryState: "ordered" });
    await copy("no catalogue", { stampId: elsewhere });
    await copy("unknown variant", { stampId: umbrella });
    await copy("unsettled", { stampId: mainType });
    await copy("main type", { stampId: mainType, asMainType: true });
    await copy("never arrived", { stampId: older, deliveryState: "not_delivered" });
    await copy("disposed", { stampId: plain, disposedAt: new Date(), disposalReason: "lost" });
    await copy("in a closed lot", { stampId: plain, lotId: closedLotId, costBasis: 7.5 });
    await copy("to review", { stampId: plain, apiReviewAt: new Date(), apiReviewCreated: true });
    await copy("one of two", { stampId: plain, candidateTrees: 2 });
    for (const stampId of [plain, older]) {
      await prisma.itemCandidate.create({ data: { itemId: copies["one of two"], stampId } });
    }
    await copy("piece", { stampId: plain, stampCount: 2, conditionId: null });
    for (const [sortOrder, stampId] of [plain, older].entries()) {
      await prisma.itemStamp.create({ data: { itemId: copies.piece, stampId, sortOrder } });
    }
    await prisma.photo.create({
      data: {
        itemId: copies.plain,
        role: "front",
        storageKey: `intake-facts-${ts}`,
        mime: "image/jpeg",
        sizeBytes: 1,
        width: 1,
        height: 1,
      },
    });
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  const scope = () => ({ collectionId, lot: { purchaseId } });
  const orderBy: Prisma.ItemOrderByWithRelationInput[] = [{ createdAt: "asc" }, { id: "asc" }];
  const listRows = async (where: Prisma.ItemWhereInput = scope()): Promise<ItemListItem[]> =>
    enrichItemRows(collectionId, await readItemListRows(collectionId, { where, orderBy }));

  it("says of every copy what its list row says", async () => {
    const rows = await listRows();
    assert.equal(rows.length, Object.keys(copies).length);
    const expected = rows.map((row) => ({
      id: row.id,
      stampId: row.stampId,
      stampName: row.stampName,
      issuedYear: row.issuedYear,
      catalogNumbers: row.catalogNumbers,
      areaId: row.areaId,
      issueId: row.issueId,
      issueName: row.issueName,
      issueYear: row.issueYear,
      conditionId: row.conditionId,
      certificateStatusId: row.certificateStatusId,
      formatId: row.formatId,
      inCollection: row.inCollection,
      forSale: row.forSale,
      forTrade: row.forTrade,
      lotId: row.lotId,
      lotStatus: row.lotStatus,
      lotValued: row.lotValued,
      openingBalance: row.openingBalance,
      deliveryState: row.deliveryState,
      disposedAt: row.disposedAt,
      costBasis: row.costBasis,
      faultReductionPercent: row.faultReductionPercent,
      candidateStampIds: itemCandidateIds(row),
      photoCount: row.photos.length,
      toReview: row.apiReview !== null,
    }));
    const query = { where: scope(), orderBy };
    assert.deepEqual(await readIntakeCopyFacts(collectionId, query), expected);
    assert.deepEqual(
      await readValuedIntakeCopies(collectionId, query),
      expected.map((copy, i) => ({ ...copy, value: rows[i].value }))
    );
  });

  it("values each kind of copy from the right price", async () => {
    const valued = await readValuedIntakeCopies(collectionId, { where: scope() });
    const amounts = new Map(valued.map((copy) => [copy.id, copy.value.baseAmount]));
    const of = Object.fromEntries(Object.entries(copies).map(([name, id]) => [name, amounts.get(id)]));
    assert.deepEqual(
      { ...of, piece: undefined },
      {
        plain: 12.35,
        mint: 40,
        block: 60.1,
        faulty: 6.175,
        adjusted: 13.59,
        "older edition": 5.05,
        marked: null,
        "no catalogue": null,
        "unknown variant": 3.5,
        unsettled: 15,
        "main type": 20,
        "never arrived": 5.05,
        disposed: 12.35,
        "in a closed lot": 12.35,
        "to review": 12.35,
        "one of two": 5.05,
        piece: undefined,
      }
    );
  });

  it("counts and groups the lot and the order as their rows would", async () => {
    const rows = await listRows();
    const onLot = rows.filter((row) => row.lotId === openLotId);
    const blocking = (row: ItemListItem) =>
      row.deliveryState !== "not_delivered" && row.value.baseAmount == null;

    const lot = await getLotIntakeSummary(userId, collectionId, openLotId, { groupBy: ["area", "issue"] });
    assert.equal(lot.totalCount, onLot.length);
    assert.equal(lot.toSortCount, 1);
    assert.equal(lot.unsortedCount, 2);
    assert.equal(lot.blockingCount, onLot.filter(blocking).length);
    assert.equal(lot.noPhotoCount, onLot.length - 1);
    assert.equal(lot.apiReviewCount, 1);
    assert.match(lot.derivedLabel ?? "", /^Fi 10, Fi 9, Fi 2 A \+\d more$/);
    assert.equal(
      lot.groupTree.reduce((sum, node) => sum + node.count, 0),
      onLot.length
    );

    const order = await getPurchaseIntakeSummary(userId, collectionId, purchaseId, {
      filter: "unpriced",
      groupBy: ["issue"],
    });
    assert.equal(order.totalCount, rows.length);
    assert.equal(order.filteredCount, rows.filter(blocking).length);
    assert.equal(order.holdings.writeOff.count, 2);
    assert.equal(order.lotWeightBase[openLotId], lot.estimateWeightBase);
    assert.deepEqual(
      (await listUnpricedItemIds(collectionId, scope())).sort(),
      rows.filter(blocking).map((row) => row.id).sort()
    );
  });

  it("pages every order the list offers as the rows sort, across page ends", async () => {
    const rows = await listRows();
    const { primaryVendorByArea } = buildAreaVendorMaps(await getCollectionAreas(userId, collectionId));
    for (const sort of COPY_SORT_KEYS) {
      for (const sortDir of ["asc", "desc"] as const) {
        const seen: ItemListItem[] = [];
        for (let offset: number | null = 0; offset !== null; ) {
          const page = await getPurchaseIntakePage(userId, collectionId, purchaseId, {
            sort,
            sortDir,
            offset,
            pageSize: 5,
          });
          seen.push(...page.items);
          offset = page.nextCursor === null ? null : Number(page.nextCursor);
        }
        assert.deepEqual(seen, sortCopies(rows, sort, sortDir, primaryVendorByArea), `${sort} ${sortDir}`);
      }
    }
  });

  it("narrows a page to a heading and a filter", async () => {
    const rows = await listRows({ collectionId, lotId: openLotId });
    const page = async (opts: Parameters<typeof getLotIntakePage>[3]) =>
      (await getLotIntakePage(userId, collectionId, openLotId, opts)).items.map((item) => item.id);
    const ids = (keep: (row: ItemListItem) => boolean) => rows.filter(keep).map((row) => row.id);

    assert.deepEqual(await page({ areaKey: areas.danzig }), [copies["no catalogue"]]);
    assert.deepEqual(
      await page({ yearKey: "1919", filter: "no-photos" }),
      ids((row) => matchesIntakeGroup(row, "year", "1919") && row.photos.length === 0)
    );
    assert.deepEqual(
      await page({ filter: "unpriced", sort: "name" }),
      sortCopies(
        rows.filter((row) => row.deliveryState !== "not_delivered" && row.value.baseAmount == null),
        "name",
        "asc",
        new Map()
      ).map((row) => row.id)
    );
    assert.deepEqual(await page({ filter: "to-sort", yearKey: "1919" }), [copies.mint]);
  });
});
