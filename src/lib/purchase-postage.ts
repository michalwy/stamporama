import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import { roundAmount } from "./decimal-input";
import { NotFoundError } from "./platform/not-found";
import { lockPostageStampsTx, saveBatchesTx } from "./postage-batches";
import { faceValueOf, postageStampLabel } from "./franking-rules";
import {
  countOf,
  lockPostageKindsTx,
  POSTAGE_STAMP_SELECT,
  postageKindTx,
  PostageStampError,
  postageStampOf,
  type PostageStampKind,
} from "./postage-stamps";
import { lowerStock, withoutPurchase } from "./postage-stock";

// Postage stamps bought on a purchase (#3753, ADR-0105): the fourth kind of purchase line. Each is a batch in
// its kind's stock the moment it is written, as a packing-supply line is, and what one stamp of it costs is
// derived from the line. An opening balance can hold them too, with a required value.
//
// **What letters used of a line cannot go**: lowering it below that, changing its kind, deleting it and
// deleting its purchase are refused with the number.

/** Which kind: one in the list, or one as it is typed, made where it is not there yet. */
export type PostageKindChoice = { stampId: string } | PostageStampKind;

export type PurchasePostageLineInput = PostageKindChoice & {
  /** Whole stamps, at least one. */
  quantity: number;
  /** For all of them, in the purchase's currency; the opening value on an opening balance. */
  price: number;
  /** *Already counted*: the line takes over those on hand without a purchase, up to its own
   *  number, and only the rest raises the count. */
  alreadyCounted?: boolean;
};

/** A line to add whose price may be left out: it is then what the stamps pay (`faceValueOf`, #3764). */
export type PurchasePostageLineAddition = Omit<PurchasePostageLineInput, "price"> &
  PostageKindChoice & { price: number | null };

function lineData({ quantity, price }: { quantity: number; price: number }) {
  if (!Number.isFinite(price) || price < 0) throw new PostageStampError("What was paid must be 0 or more.");
  return { quantity: countOf(quantity, 1), price: new Prisma.Decimal(roundAmount(price)) };
}

function stamps(count: number): string {
  return `${count} ${count === 1 ? "stamp" : "stamps"}`;
}

/** The purchase, held, and proved to be the caller's. */
async function holdPurchase(
  tx: DbTransaction,
  ownerId: string,
  collectionId: string,
  purchaseId: string
): Promise<{ currency: string }> {
  await tx.$queryRaw`SELECT "id" FROM "purchase" WHERE "id" = ${purchaseId} AND "collectionId" = ${collectionId} FOR UPDATE`;
  const purchase = await tx.purchase.findUnique({
    where: { id: purchaseId, collectionId },
    select: { currency: true, collection: { select: { ownerId: true } } },
  });
  if (purchase?.collection.ownerId !== ownerId) throw new NotFoundError("Purchase not found or access denied.");
  return { currency: purchase.currency };
}

/** The price of a line that names none. */
async function faceValueTx(tx: DbTransaction, stampId: string, quantity: number, currency: string): Promise<number> {
  const stamp = postageStampOf(await tx.postageStamp.findUniqueOrThrow({ where: { id: stampId }, select: POSTAGE_STAMP_SELECT }));
  const price = faceValueOf(stamp, countOf(quantity, 1), currency);
  if (price === null) {
    throw new PostageStampError(
      `Say what was paid: ${postageStampLabel(stamp)} is worth an amount in ${stamp.currency}, and the purchase is in ${currency}.`
    );
  }
  return Number(price);
}

async function kindIdTx(tx: DbTransaction, collectionId: string, kind: PostageKindChoice): Promise<string> {
  if (!("stampId" in kind)) return postageKindTx(tx, collectionId, kind);
  const stamp = await tx.postageStamp.findUnique({ where: { id: kind.stampId, collectionId }, select: { id: true } });
  if (!stamp) throw new NotFoundError("Postage stamp not found.");
  return stamp.id;
}

/** Add postage lines to a purchase or an opening balance, all or none. Returns their ids, in order. */
export async function addPurchasePostageLines(
  ownerId: string,
  collectionId: string,
  purchaseId: string,
  lines: readonly PurchasePostageLineAddition[]
): Promise<string[]> {
  if (lines.length === 0) throw new PostageStampError("Enter at least one stamp.");
  return collectionDb(collectionId).$transaction(async (tx) => {
    await lockPostageKindsTx(tx, collectionId);
    const { currency } = await holdPurchase(tx, ownerId, collectionId, purchaseId);
    const kinds: string[] = [];
    for (const line of lines) kinds.push(await kindIdTx(tx, collectionId, line));
    await lockPostageStampsTx(tx, kinds);
    const ids: string[] = [];
    for (const [i, line] of lines.entries()) {
      const stampId = kinds[i];
      const price = line.price ?? (await faceValueTx(tx, stampId, line.quantity, currency));
      const data = lineData({ quantity: line.quantity, price });
      // Read again for each: one window can name a kind twice, at two prices.
      const { stock } = (await lockPostageStampsTx(tx, [stampId])).get(stampId)!;
      const over = line.alreadyCounted ? Math.min(data.quantity, withoutPurchase(stock)) : 0;
      await saveBatchesTx(tx, stock.batches, lowerStock(stock, over, { boughtToo: false }));
      const { id } = await tx.purchasePostageLine.create({
        data: { purchaseId, stampId, ...data },
        select: { id: true },
      });
      await tx.postageStampBatch.create({ data: { stampId, lineId: id, quantity: data.quantity } });
      await tx.postageStamp.update({
        where: { id: stampId },
        data: { onHand: { increment: data.quantity - over } },
      });
      ids.push(id);
    }
    return ids;
  });
}

const LINE_SELECT = {
  id: true,
  purchaseId: true,
  stampId: true,
  quantity: true,
  batch: { select: { id: true, quantity: true, takes: { select: { quantity: true } } } },
} as const;

/** The line this call is about, with its purchase held and then the kinds it touches. */
async function holdLine(tx: DbTransaction, ownerId: string, collectionId: string, lineId: string, stampIds: string[] = []) {
  const where = { id: lineId, purchase: { collectionId } };
  const found = await tx.purchasePostageLine.findUnique({ where, select: { purchaseId: true } });
  if (!found) throw new NotFoundError("Postage line not found or access denied.");
  await holdPurchase(tx, ownerId, collectionId, found.purchaseId);
  const { stampId } = await tx.purchasePostageLine.findUniqueOrThrow({ where, select: { stampId: true } });
  await lockPostageStampsTx(tx, stampId ? [stampId, ...stampIds] : stampIds);
  // Under the locks, since a letter may have taken from it meanwhile.
  const line = await tx.purchasePostageLine.findUniqueOrThrow({ where, select: LINE_SELECT });
  return { ...line, used: line.batch?.takes.reduce((sum, t) => sum + t.quantity, 0) ?? 0 };
}

/**
 * Restate a line's kind, number and price. More stamps go to stock. Fewer leave it, unless a corrected count
 * has taken them from this line already; fewer than letters used is refused, and so is another kind once a
 * letter has any.
 */
export async function updatePurchasePostageLine(
  ownerId: string,
  collectionId: string,
  lineId: string,
  input: PostageKindChoice & { quantity: number; price: number }
): Promise<void> {
  await collectionDb(collectionId).$transaction(async (tx) => {
    await lockPostageKindsTx(tx, collectionId);
    const stampId = await kindIdTx(tx, collectionId, input);
    const line = await holdLine(tx, ownerId, collectionId, lineId, [stampId]);
    const data = lineData(input);
    if (line.stampId !== stampId && line.used > 0) {
      throw new PostageStampError(`Letters have used ${stamps(line.used)} of this line, so it cannot become another kind.`);
    }
    if (data.quantity < line.used) {
      throw new PostageStampError(`Letters have used ${stamps(line.used)} of this line, so it cannot be fewer.`);
    }
    await tx.purchasePostageLine.update({ where: { id: lineId }, data: { stampId, ...data } });
    if (line.batch && line.stampId === stampId) {
      const quantity =
        data.quantity > line.quantity
          ? line.batch.quantity + data.quantity - line.quantity
          : Math.min(line.batch.quantity, data.quantity);
      await tx.postageStampBatch.update({ where: { id: line.batch.id }, data: { quantity } });
      await tx.postageStamp.update({
        where: { id: stampId },
        data: { onHand: { increment: quantity - line.batch.quantity } },
      });
      return;
    }
    // Another kind, or one deleted by the release before the batches: out of the one stock, into the other.
    if (line.batch && line.stampId) {
      await tx.postageStampBatch.delete({ where: { id: line.batch.id } });
      await tx.postageStamp.update({
        where: { id: line.stampId },
        data: { onHand: { decrement: line.batch.quantity } },
      });
    }
    await tx.postageStampBatch.create({ data: { stampId, lineId, quantity: data.quantity } });
    await tx.postageStamp.update({ where: { id: stampId }, data: { onHand: { increment: data.quantity } } });
  });
}

/** Remove a line, and its stamps from what is on hand; refused once a letter has any of them. */
export async function deletePurchasePostageLine(ownerId: string, collectionId: string, lineId: string): Promise<void> {
  await collectionDb(collectionId).$transaction(async (tx) => {
    const line = await holdLine(tx, ownerId, collectionId, lineId);
    if (line.used > 0) {
      throw new PostageStampError(`Letters have used ${stamps(line.used)} of this line, so it cannot be deleted.`);
    }
    if (line.batch && line.stampId) {
      await tx.postageStamp.update({
        where: { id: line.stampId },
        data: { onHand: { decrement: line.batch.quantity } },
      });
    }
    await tx.purchasePostageLine.delete({ where: { id: lineId } });
  });
}

/** Before a purchase goes: its stamps leave the stock. Refused, naming the sales, once letters have any. */
export async function takePurchasePostageOutTx(tx: DbTransaction, collectionId: string, purchaseId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "purchase" WHERE "id" = ${purchaseId} AND "collectionId" = ${collectionId} FOR UPDATE`;
  const where = { line: { purchaseId, purchase: { collectionId } } };
  const kinds = await tx.postageStampBatch.findMany({ where, select: { stampId: true } });
  if (kinds.length === 0) return;
  await lockPostageStampsTx(tx, kinds.map((k) => k.stampId));
  const takes = await tx.saleFrankingTake.findMany({
    where: { batch: where },
    select: { quantity: true, line: { select: { franking: { select: { sale: { select: { saleNo: true } } } } } } },
  });
  if (takes.length > 0) {
    const sales = [...new Set(takes.map((t) => t.line.franking.sale.saleNo))].sort((a, b) => a - b);
    const used = takes.reduce((sum, t) => sum + t.quantity, 0);
    throw new PostageStampError(
      `${stamps(used)} from this purchase ${used === 1 ? "is" : "are"} on the ${sales.length === 1 ? "letter of sale" : "letters of sales"} ${sales.map((no) => `#${no}`).join(", ")}, so it cannot be deleted. Undo the franking there first.`
    );
  }
  for (const batch of await tx.postageStampBatch.findMany({ where, select: { stampId: true, quantity: true } })) {
    await tx.postageStamp.update({ where: { id: batch.stampId }, data: { onHand: { decrement: batch.quantity } } });
  }
}
