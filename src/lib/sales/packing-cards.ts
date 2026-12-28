import "server-only";
import type { DbTransaction } from "../db";
import { collectionDb } from "../db-handles";
import { takeOffLocationTx } from "../location-moves";
import {
  formatPackingWalk,
  PACKING_CARD_NAME_MAX,
  packingCardName,
  parsePackingWalk,
  type PackingWalk,
} from "../packing-mode";
import { NotFoundError } from "../platform/not-found";
import { isSaleCancelled } from "../sale-status";
import { returnSaleSupplyUnitTx, saleSupplyUnitsTx, takeSaleSupplyUnitTx } from "../sale-supplies";
import { SaleActionBlockedError } from "./sale-core";

// Packing mode's writes (#3718): the cards a sale is packed onto, and the copies put on them.
//
// **A card uses its supply when it is started** (the owner, 2026-12-28), not when it is closed: the
// card is on the table by then. It takes one unit through the sale's own supply lines, so what the
// parcel cost and what is on hand are the figures they were — and it takes none where the sale already
// carries a unit no card stands for, filled in from the carrier's usual supplies or typed by hand.
// `SalePackingCard.supplyTaken` says which cards took one, and undoing a card gives back only that.
//
// Every write locks the sale first, so two windows packing one sale number their cards and copies one
// after another.

/** The sale, locked, and proved to be the caller's and still a sale. */
async function lockSale(tx: DbTransaction, ownerId: string, collectionId: string, saleId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "sale" WHERE "id" = ${saleId} AND "collectionId" = ${collectionId} FOR UPDATE`;
  const sale = await tx.sale.findUnique({
    where: { id: saleId, collectionId },
    select: { status: true, collection: { select: { ownerId: true } } },
  });
  if (!sale || sale.collection.ownerId !== ownerId) throw new NotFoundError("Sale not found or access denied.");
  if (isSaleCancelled(sale.status)) {
    throw new SaleActionBlockedError("sale-cancelled", "This sale is cancelled and cannot be changed.");
  }
}

interface CardRow {
  id: string;
  saleId: string;
  supplyId: string | null;
  supplyTaken: boolean;
}

/** The card, with its sale locked. Read again under the lock, so what it says is what stands. */
async function lockCard(tx: DbTransaction, ownerId: string, collectionId: string, cardId: string): Promise<CardRow> {
  const select = { id: true, saleId: true, supplyId: true, supplyTaken: true } as const;
  const where = { id: cardId, sale: { collectionId } };
  const found = await tx.salePackingCard.findUnique({ where, select });
  if (!found) throw new NotFoundError("Packing card not found or access denied.");
  await lockSale(tx, ownerId, collectionId, found.saleId);
  const card = await tx.salePackingCard.findUnique({ where, select });
  if (!card) throw new NotFoundError("Packing card not found or access denied.");
  return card;
}

async function assertSupply(tx: DbTransaction, collectionId: string, supplyId: string): Promise<void> {
  const supply = await tx.packingSupply.findFirst({ where: { id: supplyId, collectionId }, select: { id: true } });
  if (!supply) throw new NotFoundError("Packing supply not found in this collection.");
}

/** Use one unit of an envelope that is addressed (#3722), unless the sale already carries one no card
 *  stands for: typed by hand, filled in from the carrier's usual supplies, or taken when it was printed
 *  before. So an envelope printed twice is used once. Whether a unit was taken now. */
export async function takeSaleEnvelope(
  ownerId: string,
  collectionId: string,
  saleId: string,
  supplyId: string
): Promise<boolean> {
  return collectionDb(collectionId).$transaction(async (tx) => {
    await lockSale(tx, ownerId, collectionId, saleId);
    await assertSupply(tx, collectionId, supplyId);
    return takeSupply(tx, saleId, supplyId);
  });
}

/** The supplies the sale has a unit of that no card stands for: an envelope among them is this sale's
 *  already, and addressing it takes none ({@link takeSaleEnvelope}). */
export async function readSuppliesOnSale(ownerId: string, collectionId: string, saleId: string): Promise<string[]> {
  const db = collectionDb(collectionId);
  const sale = { id: saleId, collectionId, collection: { ownerId } };
  const [lines, cards] = await Promise.all([
    db.saleSupplyLine.groupBy({ by: ["supplyId"], where: { sale }, _sum: { quantity: true } }),
    db.salePackingCard.groupBy({ by: ["supplyId"], where: { sale, supplyId: { not: null } }, _count: true }),
  ]);
  const onCards = new Map(cards.map((c) => [c.supplyId, c._count]));
  return lines.filter((l) => (l._sum.quantity ?? 0) > (onCards.get(l.supplyId) ?? 0)).map((l) => l.supplyId);
}

/** Use the supply for one more card. Whether a unit was taken: none is where the sale already carries
 *  one that no other card stands for. */
async function takeSupply(
  tx: DbTransaction,
  saleId: string,
  supplyId: string,
  exceptCardId?: string
): Promise<boolean> {
  const cards = await tx.salePackingCard.count({
    where: { saleId, supplyId, ...(exceptCardId ? { id: { not: exceptCardId } } : {}) },
  });
  if ((await saleSupplyUnitsTx(tx, saleId, supplyId)) > cards) return false;
  await takeSaleSupplyUnitTx(tx, saleId, supplyId);
  return true;
}

/** One card fewer of its supply: a unit that a card took goes back — this card's own, or where it was
 *  covered by what the sale carried already, the one a later card of the same supply took. */
async function releaseSupply(tx: DbTransaction, card: CardRow): Promise<void> {
  if (!card.supplyId) return;
  if (!card.supplyTaken) {
    const other = await tx.salePackingCard.findFirst({
      where: { saleId: card.saleId, supplyId: card.supplyId, supplyTaken: true, id: { not: card.id } },
      orderBy: { cardNo: "desc" },
      select: { id: true },
    });
    if (!other) return;
    await tx.salePackingCard.update({ where: { id: other.id }, data: { supplyTaken: false } });
  }
  await returnSaleSupplyUnitTx(tx, card.saleId, card.supplyId);
}

function cardName(name: string | null | undefined, cardNo: number): string {
  return name?.trim().slice(0, PACKING_CARD_NAME_MAX) || packingCardName(cardNo);
}

/** Start the next card: a unit of `supplyId`, or — null — a card that is none of the supplies. An
 *  empty name is *Card N*. `walk` is the order chosen on the start dialog. Returns its id. */
export async function startPackingCard(
  ownerId: string,
  collectionId: string,
  saleId: string,
  input: { supplyId: string | null; name?: string | null; walk?: PackingWalk | null }
): Promise<string> {
  return collectionDb(collectionId).$transaction(async (tx) => {
    await lockSale(tx, ownerId, collectionId, saleId);
    if (input.supplyId) await assertSupply(tx, collectionId, input.supplyId);
    const last = await tx.salePackingCard.aggregate({ where: { saleId }, _max: { cardNo: true } });
    const cardNo = (last._max.cardNo ?? 0) + 1;
    const supplyTaken = input.supplyId ? await takeSupply(tx, saleId, input.supplyId) : false;
    const card = await tx.salePackingCard.create({
      data: { saleId, cardNo, name: cardName(input.name, cardNo), supplyId: input.supplyId, supplyTaken },
      select: { id: true },
    });
    if (input.walk) {
      await tx.sale.update({ where: { id: saleId }, data: { packingOrder: formatPackingWalk(input.walk) } });
    }
    return card.id;
  });
}

/** Rename a card, or say it is another supply: what the old one took goes back and the new one is
 *  used. An empty name goes back to *Card N*. */
export async function updatePackingCard(
  ownerId: string,
  collectionId: string,
  cardId: string,
  input: { name?: string; supplyId?: string | null }
): Promise<void> {
  await collectionDb(collectionId).$transaction(async (tx) => {
    const card = await lockCard(tx, ownerId, collectionId, cardId);
    if (input.name !== undefined) {
      const { cardNo } = await tx.salePackingCard.findUniqueOrThrow({
        where: { id: cardId },
        select: { cardNo: true },
      });
      await tx.salePackingCard.update({ where: { id: cardId }, data: { name: cardName(input.name, cardNo) } });
    }
    if (input.supplyId === undefined || input.supplyId === card.supplyId) return;
    if (input.supplyId) await assertSupply(tx, collectionId, input.supplyId);
    await releaseSupply(tx, card);
    const supplyTaken = input.supplyId ? await takeSupply(tx, card.saleId, input.supplyId, cardId) : false;
    await tx.salePackingCard.update({ where: { id: cardId }, data: { supplyId: input.supplyId, supplyTaken } });
  });
}

/** Remove a card nothing lies on; what it took of its supply goes back. */
export async function removePackingCard(ownerId: string, collectionId: string, cardId: string): Promise<void> {
  await collectionDb(collectionId).$transaction(async (tx) => {
    const card = await lockCard(tx, ownerId, collectionId, cardId);
    const copies = await tx.saleLineItem.count({ where: { packingCardId: cardId, packed: true } });
    if (copies > 0) {
      throw new SaleActionBlockedError(
        "packing-card",
        "There are copies on this card. Take them off it first."
      );
    }
    await releaseSupply(tx, card);
    await tx.salePackingCard.delete({ where: { id: cardId } });
  });
}

/**
 * Put a sold copy on a card: it is packed, as ticking *Packed* on the sale does it — off its location
 * (#2278), and no longer missing or damaged — and comes last in the order the sale was packed in. A
 * copy on another card moves to this one; one already on it stays where it is in the order.
 */
export async function packOntoCard(
  ownerId: string,
  collectionId: string,
  cardId: string,
  itemId: string
): Promise<void> {
  await collectionDb(collectionId).$transaction(async (tx) => {
    const { saleId } = await lockCard(tx, ownerId, collectionId, cardId);
    const row = await tx.saleLineItem.findFirst({
      where: { itemId, saleLine: { saleId } },
      select: { packingCardId: true, packed: true },
    });
    if (!row) throw new NotFoundError("Sold copy not found on this sale.");
    if (row.packed && row.packingCardId === cardId) return;
    const last = await tx.saleLineItem.aggregate({ where: { saleLine: { saleId } }, _max: { packedSeq: true } });
    await tx.saleLineItem.update({
      where: { itemId },
      data: {
        packed: true,
        missingAt: null,
        damagedAt: null,
        packingCardId: cardId,
        packedSeq: (last._max.packedSeq ?? 0) + 1,
      },
    });
    await takeOffLocationTx(tx, { id: itemId }, { source: "sale_packing", sourceId: saleId });
  });
}

/** Keep the order the sale is walked in; what is packed already is untouched. */
export async function setPackingWalk(
  ownerId: string,
  collectionId: string,
  saleId: string,
  walk: PackingWalk
): Promise<void> {
  const packingOrder = formatPackingWalk(walk);
  if (!parsePackingWalk(packingOrder)) throw new Error("That is not an order to pack in.");
  await collectionDb(collectionId).$transaction(async (tx) => {
    await lockSale(tx, ownerId, collectionId, saleId);
    await tx.sale.update({ where: { id: saleId }, data: { packingOrder } });
  });
}
