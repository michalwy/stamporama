import "server-only";
import type { DbTransaction } from "../db";
import { collectionDb } from "../db-handles";
import {
  frankingTotalCents,
  fromCents,
  MAX_FRANKING_DUE_CENTS,
  postageStampLabel,
  stampCount,
  toCents,
  type FrankingPick,
} from "../franking-rules";
import { NotFoundError } from "../platform/not-found";
import { POSTAGE_STAMP_SELECT, postageStampOf } from "../postage-stamps";
import { saleFrankingOf, SALE_FRANKING_SELECT, takeFrankingOffTx, type SaleFrankingData } from "../sale-franking";
import { saleFrankedAction, saleFrankingUndoneAction } from "../sale-review";
import { isSaleCancelled } from "../sale-status";
import { freezeFxRate, markSaleWrittenByApi, SaleActionBlockedError } from "./sale-core";

// Sticking postage stamps on a sale's letter, and *Undo* (#3746). The stamps leave the stock and **the
// sale's postage becomes what they are worth together**, an overpayment included (the owner, 2026-12-29).
// The packing supplies stay on top of it, as before.
//
// Each write locks the sale, then the stamps in the order of their ids.

export interface FrankingInput {
  lines: readonly FrankingPick[];
  /** What the letter had to be paid with; left out, what its service costs, where that is in the stamps'
   *  currency. The stamps have to pay at least that. */
  due?: string | null;
}

function blocked(message: string): SaleActionBlockedError {
  return new SaleActionBlockedError("franking", message);
}

/** The lines with each stamp once and a whole number above zero of it. */
function picksOf(lines: readonly FrankingPick[]): FrankingPick[] {
  const quantities = new Map<string, number>();
  for (const { stampId, quantity } of lines) {
    if (!Number.isInteger(quantity) || quantity < 1) throw blocked("Say how many of each stamp, at least 1.");
    quantities.set(stampId, (quantities.get(stampId) ?? 0) + quantity);
  }
  if (quantities.size === 0) throw blocked("Choose at least one stamp.");
  return [...quantities].map(([stampId, quantity]) => ({ stampId, quantity })).sort((a, b) => (a.stampId < b.stampId ? -1 : 1));
}

/** The sale, locked, and proved to be the caller's and still a sale. */
async function lockSale(tx: DbTransaction, ownerId: string, collectionId: string, saleId: string) {
  await tx.$queryRaw`SELECT "id" FROM "sale" WHERE "id" = ${saleId} AND "collectionId" = ${collectionId} FOR UPDATE`;
  const sale = await tx.sale.findUnique({
    where: { id: saleId, collectionId },
    select: {
      status: true,
      shippingCost: true,
      shippingCurrency: true,
      shippingFxRateToBase: true,
      sentAs: { select: { cost: true, currency: true } },
      shippingOption: { select: { service: { select: { cost: true, currency: true } } } },
      franking: { select: { kind: true } },
      collection: { select: { ownerId: true } },
    },
  });
  if (!sale || sale.collection.ownerId !== ownerId) throw new NotFoundError("Sale not found or access denied.");
  if (isSaleCancelled(sale.status)) {
    throw new SaleActionBlockedError("sale-cancelled", "This sale is cancelled and cannot be changed.");
  }
  return sale;
}

/**
 * *Stuck on*: these stamps are on the sale's letter. They leave the stock, and the sale's postage is their
 * values added up; what it was is kept for {@link undoFranking}. Refused for a letter franked already, for
 * stamps in two currencies, for more than there are, and for less than is due.
 */
export async function recordFranking(
  ownerId: string,
  collectionId: string,
  saleId: string,
  input: FrankingInput
): Promise<SaleFrankingData> {
  return recordFrankingIn(ownerId, collectionId, saleId, input);
}

/** {@link recordFranking} for the agent API: the sale marked *to review* (#1948) in the same transaction. */
export async function recordFrankingThroughApi(
  ownerId: string,
  collectionId: string,
  saleId: string,
  input: FrankingInput
): Promise<SaleFrankingData> {
  return recordFrankingIn(ownerId, collectionId, saleId, input, (tx, franking) =>
    markSaleWrittenByApi(tx, saleId, { kind: "changed", actions: [saleFrankedAction(franking)] })
  );
}

async function recordFrankingIn(
  ownerId: string,
  collectionId: string,
  saleId: string,
  input: FrankingInput,
  alsoInTransaction?: (tx: DbTransaction, franking: SaleFrankingData) => Promise<unknown>
): Promise<SaleFrankingData> {
  const picks = picksOf(input.lines);
  const db = collectionDb(collectionId);
  const where = { id: { in: picks.map((p) => p.stampId) }, collectionId };
  // The rate is asked for before the transaction, since it may come from outside; what it is for is
  // checked again inside.
  const [first, collection] = await Promise.all([
    db.postageStamp.findFirst({ where, select: POSTAGE_STAMP_SELECT }),
    db.collection.findUnique({ where: { id: collectionId }, select: { baseCurrency: true, ownerId: true } }),
  ]);
  if (!first || collection?.ownerId !== ownerId) throw new NotFoundError("Postage stamp not found.");
  const { currency } = postageStampOf(first);
  const rate = await freezeFxRate(collectionId, currency, collection.baseCurrency);

  return db.$transaction(async (tx) => {
    const sale = await lockSale(tx, ownerId, collectionId, saleId);
    if (sale.franking) {
      throw blocked("This letter has its stamps recorded already. Undo them first.");
    }
    await tx.$queryRaw`SELECT "id" FROM "postage_stamp" WHERE "id" = ANY(${picks.map((p) => p.stampId)}) ORDER BY "id" FOR UPDATE`;
    const stamps = (await tx.postageStamp.findMany({ where, select: POSTAGE_STAMP_SELECT })).map(postageStampOf);
    if (stamps.length !== picks.length) throw new NotFoundError("Postage stamp not found.");
    if (stamps.some((s) => s.currency !== currency)) throw blocked("The stamps on one letter are all in one currency.");
    const byId = new Map(stamps.map((s) => [s.id, s]));
    for (const { stampId, quantity } of picks) {
      const stamp = byId.get(stampId)!;
      if (stamp.onHand < quantity) throw blocked(`Only ${stamp.onHand} of ${postageStampLabel(stamp)} on hand.`);
    }

    const totalCents = frankingTotalCents(picks, stamps);
    const service = sale.sentAs ?? sale.shippingOption?.service ?? null;
    const due = input.due ?? (service?.currency === currency ? service.cost.toFixed(2) : null);
    const dueCents = due === null ? null : toCents(due);
    if (dueCents !== null && !(dueCents >= 0 && dueCents <= MAX_FRANKING_DUE_CENTS)) {
      throw blocked("What is due is not an amount of postage.");
    }
    if (dueCents !== null && totalCents < dueCents) {
      throw blocked(
        `${stampCount(picks)} stamps pay ${fromCents(totalCents)} ${currency}, and ${fromCents(dueCents)} is due.`
      );
    }

    for (const { stampId, quantity } of picks) {
      await tx.postageStamp.update({ where: { id: stampId }, data: { onHand: { decrement: quantity } } });
    }
    const row = await tx.saleFranking.create({
      data: {
        saleId,
        kind: "stock",
        due: dueCents === null ? null : fromCents(dueCents),
        currency,
        previousCost: sale.shippingCost,
        previousCurrency: sale.shippingCurrency,
        previousFxRateToBase: sale.shippingFxRateToBase,
        lines: { create: picks.map((p) => ({ ...p, value: byId.get(p.stampId)!.value })) },
      },
      select: SALE_FRANKING_SELECT,
    });
    await tx.sale.update({
      where: { id: saleId, collectionId },
      data: { shippingCost: fromCents(totalCents), shippingCurrency: currency, shippingFxRateToBase: rate },
    });
    const franking = saleFrankingOf(row)!;
    await alsoInTransaction?.(tx, franking);
    return franking;
  });
}

/** *Undo*: the stamps go back to stock and the postage is what it was before them. Whether it was put
 *  back: a postage typed since stays. */
export async function undoFranking(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<{ postageRestored: boolean }> {
  return undoFrankingIn(ownerId, collectionId, saleId);
}

/** {@link undoFranking} for the agent API, with the sale marked *to review* (#1948). */
export async function undoFrankingThroughApi(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<{ postageRestored: boolean }> {
  return undoFrankingIn(ownerId, collectionId, saleId, (tx, franking) =>
    markSaleWrittenByApi(tx, saleId, { kind: "changed", actions: [saleFrankingUndoneAction(franking)] })
  );
}

async function undoFrankingIn(
  ownerId: string,
  collectionId: string,
  saleId: string,
  alsoInTransaction?: (tx: DbTransaction, franking: SaleFrankingData) => Promise<unknown>
): Promise<{ postageRestored: boolean }> {
  return collectionDb(collectionId).$transaction(async (tx) => {
    await lockSale(tx, ownerId, collectionId, saleId);
    const taken = await takeFrankingOffTx(tx, saleId);
    if (!taken) throw blocked("No stamps are stuck on this letter.");
    await alsoInTransaction?.(tx, taken.franking);
    return { postageRestored: taken.postageRestored };
  });
}
