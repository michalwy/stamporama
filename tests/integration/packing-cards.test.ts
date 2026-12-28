import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import { prisma } from "./owner-db";
import { createItem } from "../../src/lib/holdings/copies";
import {
  addSaleCopySet,
  cancelSale,
  createSale,
  getSaleDetail,
  markSaleCopiesPacked,
  mergeSales,
  moveSaleLines,
  SaleActionBlockedError,
  setSaleLineItemDamaged,
  setSaleLineItemMissing,
  setSaleLineItemPacked,
} from "../../src/lib/sales/sale-core";
import {
  packOntoCard,
  removePackingCard,
  setPackingWalk,
  startPackingCard,
  updatePackingCard,
} from "../../src/lib/sales/packing-cards";
import { buildPackingList, countPackingFormats, packingFormatSummary, sortPackingList } from "../../src/lib/packing-list";
import { readSalePacking } from "../../src/lib/sales/sale-packing";
import { readPackingMode } from "../../src/lib/sales/packing-mode-read";
import { createPackingSupply, createPurchaseSupplyLine, getSuppliesStock } from "../../src/lib/packing-supplies";
import { createSaleSupplyLine, SaleSupplyShortError } from "../../src/lib/sale-supplies";

// Packing mode's writes, read back (#3718): the cards a sale is packed onto, the order its copies went
// on them, and the supply each card uses — taken when the card is started and given back when it is
// undone, never twice for one card.

const TS = Date.now();

describe("packing a sale onto cards (#3718)", () => {
  let userId: string;
  let otherUserId: string;
  let collectionId: string;
  let otherCollectionId: string;
  let platformId: string;
  let stampId: string;
  let conditionId: string;
  let locationId: string;
  let foreignSupplyId: string;
  let nextPurchaseNo = 1;

  before(async () => {
    const user = async (suffix: string) => {
      const id = `test-user-packing-cards-${suffix}-${TS}`;
      await prisma.user.create({
        data: { id, name: id, email: `${id}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
      });
      return id;
    };
    userId = await user("a");
    otherUserId = await user("b");
    const collection = async (ownerId: string, suffix: string) =>
      (
        await prisma.collection.create({
          data: { slug: `col-packing-cards-${suffix}-${TS}`, name: suffix, baseCurrency: "EUR", ownerId },
        })
      ).id;
    collectionId = await collection(userId, "a");
    otherCollectionId = await collection(otherUserId, "b");
    platformId = (await prisma.platform.create({ data: { collectionId, name: "Delcampe" } })).id;
    stampId = (await prisma.stamp.create({ data: { collectionId, name: "Stork" } })).id;
    conditionId = (
      await prisma.stampCondition.create({ data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 } })
    ).id;
    locationId = (await prisma.location.create({ data: { collectionId, code: "A", name: "Shelf A" } })).id;
    foreignSupplyId = await createPackingSupply(otherUserId, otherCollectionId, "Theirs");
  });

  after(async () => {
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { id: { in: [collectionId, otherCollectionId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  /** A supply with `onHand` units bought. */
  async function supply(name: string, onHand: number): Promise<string> {
    const id = await createPackingSupply(userId, collectionId, `${name} ${nextPurchaseNo}`);
    if (onHand > 0) {
      const purchase = await prisma.purchase.create({
        data: { collectionId, purchaseNo: nextPurchaseNo++, purchasedAt: new Date("2026-01-01"), currency: "EUR" },
      });
      await createPurchaseSupplyLine(userId, collectionId, purchase.id, { supplyId: id, quantity: onHand, price: onHand });
    }
    return id;
  }

  async function sale(copies: number, stamps: readonly string[] = []): Promise<{ saleId: string; itemIds: string[]; lineIds: string[] }> {
    const saleId = await createSale(userId, collectionId, {
      platformId,
      buyerId: null,
      externalRef: null,
      transactionUrl: null,
      soldAt: new Date("2026-12-01"),
      currency: "EUR",
      buyerHandling: null,
      buyerPaidTotal: null,
      commission: null,
    });
    const itemIds: string[] = [];
    for (let i = 0; i < copies; i++) {
      const { id } = await createItem(userId, collectionId, {
        stampId: stamps[i] ?? stampId,
        conditionId,
        forSale: true,
        locationId,
      });
      await addSaleCopySet(userId, collectionId, saleId, { itemIds: [id], price: "2.00" });
      itemIds.push(id);
    }
    const lines = await prisma.saleLine.findMany({ where: { saleId }, select: { id: true, items: true } });
    return {
      saleId,
      itemIds,
      lineIds: itemIds.map((id) => lines.find((l) => l.items.some((i) => i.itemId === id))!.id),
    };
  }

  const onHand = async (supplyId: string) =>
    (await getSuppliesStock(userId, collectionId)).supplies.find((s) => s.id === supplyId)!.onHand;
  const used = async (saleId: string) =>
    (await prisma.saleSupplyLine.findMany({ where: { saleId }, select: { supplyId: true, quantity: true } })).map(
      (l) => [l.supplyId, l.quantity] as const
    );
  const start = (saleId: string, supplyId: string | null, name?: string) =>
    startPackingCard(userId, collectionId, saleId, { supplyId, name });
  const pack = (cardId: string, itemId: string) => packOntoCard(userId, collectionId, cardId, itemId);
  const row = (itemId: string) => prisma.saleLineItem.findUniqueOrThrow({ where: { itemId } });
  const cards = (saleId: string) =>
    prisma.salePackingCard.findMany({ where: { saleId }, orderBy: { cardNo: "asc" } });

  it("packs copies onto a card, in the order they went on it, and takes them off their location", async () => {
    const { saleId, itemIds } = await sale(3);
    const one = await start(saleId, null);
    await pack(one, itemIds[2]);
    await pack(one, itemIds[0]);
    const two = await start(saleId, null, "  Big card  ");
    await pack(two, itemIds[1]);

    const data = await readPackingMode(userId, collectionId, saleId);
    assert.deepEqual(data.cards.map((c) => [c.cardNo, c.name]), [[1, "Card 1"], [2, "Big card"]]);
    assert.deepEqual(
      [...data.copies].sort((a, b) => a.packedSeq! - b.packedSeq!).map((c) => [c.id, c.cardId, c.state]),
      [
        [itemIds[2], one, "packed"],
        [itemIds[0], one, "packed"],
        [itemIds[1], two, "packed"],
      ]
    );
    assert.ok(data.copies.every((c) => c.locationPath === "Shelf A"), "it still says where each was taken from");
    assert.ok(data.copies.every((c) => c.locationId === locationId), "so the next copy can be told from it (#3733)");
    assert.equal((await prisma.item.findUniqueOrThrow({ where: { id: itemIds[0] } })).locationId, null);
    const detail = (await getSaleDetail(userId, collectionId, saleId))!;
    assert.equal(detail.allItemsPacked, true);
    assert.equal(detail.status, "ordered", "the status is the collector's to move");
  });

  it("moves a copy between cards to the end of the order, and leaves one already there alone", async () => {
    const { saleId, itemIds } = await sale(2);
    const one = await start(saleId, null);
    const two = await start(saleId, null);
    await pack(one, itemIds[0]);
    await pack(one, itemIds[1]);
    await pack(one, itemIds[0]);
    assert.equal((await row(itemIds[0])).packedSeq, 1);
    await pack(two, itemIds[0]);
    const moved = await row(itemIds[0]);
    assert.deepEqual([moved.packingCardId, moved.packedSeq], [two, 3]);
  });

  it("takes a copy off its card when it is unpacked, missing or damaged, and only one of them holds", async () => {
    const { saleId, itemIds } = await sale(1);
    const [itemId] = itemIds;
    const card = await start(saleId, null);
    const state = async () => {
      const r = await row(itemId);
      return [r.packed, r.missingAt !== null, r.damagedAt !== null, r.packingCardId, r.packedSeq];
    };
    await pack(card, itemId);
    await setSaleLineItemDamaged(userId, collectionId, itemId, true);
    assert.deepEqual(await state(), [false, false, true, null, null]);
    await setSaleLineItemMissing(userId, collectionId, itemId, true);
    assert.deepEqual(await state(), [false, true, false, null, null]);
    await setSaleLineItemDamaged(userId, collectionId, itemId, true);
    await pack(card, itemId);
    assert.deepEqual(await state(), [true, false, false, card, 1]);
    await setSaleLineItemPacked(userId, collectionId, itemId, false);
    assert.deepEqual(await state(), [false, false, false, null, null]);
  });

  it("counts a damaged copy apart, leaves it to Mark all packed, and changes nothing else on the sale", async () => {
    const { saleId, itemIds } = await sale(2);
    const before = (await getSaleDetail(userId, collectionId, saleId))!;
    await setSaleLineItemDamaged(userId, collectionId, itemIds[0], true);
    assert.equal(await markSaleCopiesPacked(userId, collectionId, saleId), 1);
    const detail = (await getSaleDetail(userId, collectionId, saleId))!;
    assert.deepEqual(
      [detail.damagedItemCount, detail.missingItemCount, detail.unpackedItemCount, detail.allItemsPacked],
      [1, 0, 0, true]
    );
    assert.equal(detail.status, before.status);
    assert.deepEqual(detail.lines.map((l) => [l.id, l.price]), before.lines.map((l) => [l.id, l.price]));
    const item = await prisma.item.findUniqueOrThrow({ where: { id: itemIds[0] } });
    assert.equal(item.locationId, locationId, "a damaged copy stays where it is filed");
    await setSaleLineItemDamaged(userId, collectionId, itemIds[0], false);
    assert.equal((await getSaleDetail(userId, collectionId, saleId))!.unpackedItemCount, 1);
  });

  it("uses a unit of the supply as each card is started, and gives it back when the card is undone", async () => {
    const cardSupply = await supply("Card", 3);
    const bag = await supply("Bag", 1);
    const { saleId } = await sale(1);
    await start(saleId, cardSupply);
    const two = await start(saleId, cardSupply);
    assert.deepEqual(await used(saleId), [[cardSupply, 2]]);
    assert.equal(await onHand(cardSupply), 1);

    await updatePackingCard(userId, collectionId, two, { supplyId: bag });
    assert.deepEqual([await onHand(cardSupply), await onHand(bag)], [2, 0]);
    await updatePackingCard(userId, collectionId, two, { supplyId: null });
    assert.deepEqual(await used(saleId), [[cardSupply, 1]]);
    assert.equal(await onHand(bag), 1);

    await removePackingCard(userId, collectionId, (await cards(saleId))[0].id);
    assert.deepEqual(await used(saleId), []);
    assert.equal(await onHand(cardSupply), 3);
  });

  it("does not count twice a supply the sale already carries, whichever card is undone", async () => {
    const cardSupply = await supply("Card", 3);
    const { saleId } = await sale(1);
    await createSaleSupplyLine(userId, collectionId, saleId, { supplyId: cardSupply, quantity: 1 });
    const one = await start(saleId, cardSupply);
    assert.deepEqual(await used(saleId), [[cardSupply, 1]], "the first card is the one already recorded");
    await start(saleId, cardSupply);
    assert.deepEqual(await used(saleId), [[cardSupply, 2]]);
    await removePackingCard(userId, collectionId, one);
    assert.deepEqual(await used(saleId), [[cardSupply, 1]]);
    await removePackingCard(userId, collectionId, (await cards(saleId))[0].id);
    assert.deepEqual(await used(saleId), [[cardSupply, 1]], "what was recorded by hand stays");
  });

  it("refuses a supply there is none of, and starts no card", async () => {
    const none = await supply("Gone", 0);
    const { saleId } = await sale(1);
    await assert.rejects(() => start(saleId, none), SaleSupplyShortError);
    assert.deepEqual(await cards(saleId), []);
    assert.deepEqual(await used(saleId), []);
  });

  it("removes only an empty card, and names a card by its number again when its name is cleared", async () => {
    const { saleId, itemIds } = await sale(1);
    const card = await start(saleId, null, "Mine");
    await pack(card, itemIds[0]);
    await assert.rejects(
      () => removePackingCard(userId, collectionId, card),
      (e: unknown) => e instanceof SaleActionBlockedError && e.reason === "packing-card"
    );
    await updatePackingCard(userId, collectionId, card, { name: "  " });
    assert.equal((await cards(saleId))[0].name, "Card 1");
  });

  it("keeps the order the sale is walked in, and offers the last card's supply again", async () => {
    const cardSupply = await supply("Card", 2);
    const { saleId } = await sale(1);
    assert.equal((await readPackingMode(userId, collectionId, saleId)).walk, null);
    await startPackingCard(userId, collectionId, saleId, {
      supplyId: cardSupply,
      walk: { order: "series", lotsTogether: true },
    });
    let data = await readPackingMode(userId, collectionId, saleId);
    assert.deepEqual(data.walk, { order: "series", lotsTogether: true });
    assert.equal(data.lastUsed, cardSupply);
    assert.equal(data.choices[0].id, cardSupply);
    await setPackingWalk(userId, collectionId, saleId, { order: "area", lotsTogether: false });
    data = await readPackingMode(userId, collectionId, saleId);
    assert.deepEqual(data.walk, { order: "area", lotsTogether: false });
  });

  it("numbers a merged sale's cards after the ones it joins, with their copies and supplies", async () => {
    const cardSupply = await supply("Card", 2);
    const kept = await sale(1);
    const other = await sale(2);
    await pack(await start(kept.saleId, cardSupply), kept.itemIds[0]);
    await pack(await start(other.saleId, cardSupply), other.itemIds[1]);
    await pack(await start(other.saleId, null, "Block"), other.itemIds[0]);
    await mergeSales(userId, collectionId, {
      remainingSaleId: kept.saleId,
      otherSaleId: other.saleId,
      choices: { buyer: "remaining", commission: "remaining", postage: "remaining" },
    });
    assert.deepEqual((await cards(kept.saleId)).map((c) => c.name), ["Card 1", "Card 2", "Block"]);
    const data = await readPackingMode(userId, collectionId, kept.saleId);
    assert.deepEqual(
      [...data.copies].sort((a, b) => a.packedSeq! - b.packedSeq!).map((c) => c.id),
      [kept.itemIds[0], other.itemIds[1], other.itemIds[0]]
    );
    assert.equal(await onHand(cardSupply), 0);
  });

  it("leaves the card behind when a packed set moves to another sale", async () => {
    const source = await sale(2);
    const card = await start(source.saleId, null);
    for (const id of source.itemIds) await pack(card, id);
    await moveSaleLines(userId, collectionId, {
      sourceSaleId: source.saleId,
      lineIds: [source.lineIds[0]],
      target: { newSale: true },
    });
    const moved = await row(source.itemIds[0]);
    assert.deepEqual([moved.packed, moved.packingCardId, moved.packedSeq], [true, null, null]);
    assert.equal((await row(source.itemIds[1])).packingCardId, card);
  });

  it("drops the cards of a cancelled sale, gives their supplies back, and packs it no more", async () => {
    const cardSupply = await supply("Card", 1);
    const { saleId, itemIds } = await sale(1);
    await pack(await start(saleId, cardSupply), itemIds[0]);
    await cancelSale(userId, collectionId, saleId, { reason: null, offerOutcomes: {} });
    assert.deepEqual(await cards(saleId), []);
    assert.equal(await onHand(cardSupply), 1);
    await assert.rejects(
      () => start(saleId, null),
      (e: unknown) => e instanceof SaleActionBlockedError && e.reason === "sale-cancelled"
    );
  });

  it("gives the packing list its cards by name, and no name of a packing supply (#3719)", async () => {
    const cardSupply = await supply("Secret transport card", 2);
    const { saleId, itemIds } = await sale(3);
    const one = await start(saleId, cardSupply);
    await pack(one, itemIds[1]);
    await pack(one, itemIds[0]);
    await setSaleLineItemDamaged(userId, collectionId, itemIds[2], true);
    const read = (await readSalePacking(userId, collectionId, saleId))!;
    assert.deepEqual(read.cards, [{ id: one, cardNo: 1, name: "Card 1" }]);
    const cards = new Map(read.cards.map((c) => [c.id, { id: c.id, name: c.name, position: c.cardNo }]));
    const list = sortPackingList(
      buildPackingList(
        read.copies.map((c) => ({ ...c, card: cards.get(c.packingCardId ?? "") ?? null })),
        read.areas,
        read.locations,
        read.maps,
        { grouping: "card" }
      ),
      "packed"
    );
    const nos = new Map(read.copies.map((c) => [c.id, c.itemNo]));
    assert.deepEqual(
      list.groups.map((g) => [g.location, g.rows.map((r) => r.itemNo)]),
      [
        ["Card 1", [nos.get(itemIds[1]), nos.get(itemIds[0])]],
        ["Not in the parcel", [nos.get(itemIds[2])]],
      ]
    );
    // Nor its id, by which it could be looked up.
    const everything = inspect([read, list], { depth: Infinity, maxArrayLength: Infinity, maxStringLength: Infinity });
    assert.ok(everything.includes("Card 1"));
    assert.ok(!everything.includes("Secret transport card") && !everything.includes(cardSupply));
  });

  it("starts the next sale in the order the last one was packed in, changed midway or not (#3732)", async () => {
    const first = await sale(1);
    const walk = { order: "series", lotsTogether: true } as const;
    await startPackingCard(userId, collectionId, first.saleId, { supplyId: null, walk });
    const next = await sale(1);
    let data = await readPackingMode(userId, collectionId, next.saleId);
    assert.deepEqual([data.walk, data.lastWalk], [null, walk]);

    const changed = { order: "itemNo", lotsTogether: false } as const;
    await setPackingWalk(userId, collectionId, first.saleId, changed);
    data = await readPackingMode(userId, collectionId, next.saleId);
    assert.deepEqual([data.walk, data.lastWalk], [null, changed]);

    // A sale already being packed keeps its own.
    await startPackingCard(userId, collectionId, next.saleId, { supplyId: null, walk });
    assert.deepEqual((await readPackingMode(userId, collectionId, first.saleId)).walk, changed);
  });

  it("counts what is not packed yet by issue format, as the packing list does (#3732)", async () => {
    const format = await prisma.stampIssueFormat.create({
      data: { collectionId, name: "Souvenir sheet", abbreviation: "Bl", sortOrder: 0 },
    });
    const sheet = await prisma.stamp.create({ data: { collectionId, name: "Sheet", issueFormatId: format.id } });
    const { saleId, itemIds } = await sale(5, [sheet.id, sheet.id]);
    const left = async () => {
      const { copies } = await readPackingMode(userId, collectionId, saleId);
      return countPackingFormats(copies.filter((c) => c.state === "todo").map((c) => c.formatPlace));
    };
    const printed = (await readSalePacking(userId, collectionId, saleId))!;
    assert.deepEqual(await left(), packingFormatSummary(printed.copies, [format.id], new Map()));
    assert.deepEqual((await left()).lines.map((l) => [l.label, l.count]), [["Stamps", 3], ["Souvenir sheet", 2]]);

    await pack(await start(saleId, null), itemIds[0]);
    await setSaleLineItemMissing(userId, collectionId, itemIds[2], true);
    await setSaleLineItemDamaged(userId, collectionId, itemIds[3], true);
    assert.deepEqual((await left()).lines.map((l) => [l.label, l.count]), [["Stamps", 1], ["Souvenir sheet", 1]]);
  });

  it("gives every photo of the copy to leave on a ref, the front first (#3734)", async () => {
    const { saleId, itemIds } = await sale(1);
    const left = await createItem(userId, collectionId, { stampId, conditionId, locationId });
    await prisma.item.updateMany({ where: { id: { in: [...itemIds, left.id] } }, data: { locationRef: "look-1" } });
    for (const role of ["back", "front"]) {
      await prisma.photo.create({
        data: {
          itemId: left.id,
          role,
          storageBackend: "local",
          storageKey: `packing-look-${left.id}-${role}`,
          mime: "image/jpeg",
          width: 10,
          height: 10,
          sizeBytes: 1,
        },
      });
    }
    const { copies } = await readPackingMode(userId, collectionId, saleId);
    const { itemNo } = await prisma.item.findUniqueOrThrow({ where: { id: left.id } });
    assert.deepEqual(
      copies[0].lookAlikes.map((l) => [l.itemNo, l.photos.map((p) => p.role)]),
      [[itemNo, ["front", "back"]]]
    );
  });

  it("reaches only the caller's own sale, card, copy and supply", async () => {
    const mine = await sale(1);
    const another = await sale(1);
    const card = await start(mine.saleId, null);
    const refused = /not found/i;
    await assert.rejects(() => startPackingCard(otherUserId, collectionId, mine.saleId, { supplyId: null }), refused);
    await assert.rejects(() => startPackingCard(otherUserId, otherCollectionId, mine.saleId, { supplyId: null }), refused);
    await assert.rejects(() => start(mine.saleId, foreignSupplyId), refused);
    await assert.rejects(() => updatePackingCard(userId, collectionId, card, { supplyId: foreignSupplyId }), refused);
    await assert.rejects(() => updatePackingCard(otherUserId, collectionId, card, { name: "x" }), refused);
    await assert.rejects(() => removePackingCard(otherUserId, collectionId, card), refused);
    await assert.rejects(() => packOntoCard(otherUserId, collectionId, card, mine.itemIds[0]), refused);
    await assert.rejects(() => pack(card, another.itemIds[0]), refused);
    await assert.rejects(
      () => setPackingWalk(otherUserId, collectionId, mine.saleId, { order: "area", lotsTogether: false }),
      refused
    );
    await assert.rejects(() => setSaleLineItemDamaged(otherUserId, collectionId, mine.itemIds[0], true), refused);
    await assert.rejects(() => readPackingMode(otherUserId, collectionId, mine.saleId), refused);
    assert.deepEqual((await cards(mine.saleId)).map((c) => [c.name, c.supplyId]), [["Card 1", null]]);
    assert.equal((await row(mine.itemIds[0])).packed, false);
  });
});
