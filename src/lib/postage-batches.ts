import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { postageStock, type PostageStock } from "./postage-stock";
import { canExpressInBase, computeSupplyBatchCost, PURCHASE_COST_SELECT, purchaseCostsOf } from "./purchase-allocation";

// The batches of the postage stamps on hand (#3753, ADR-0105), read and written. The rules are the pure
// `postage-stock.ts`.
//
// **Every write that changes what is on hand goes through {@link lockPostageStampsTx}**: it locks the kinds,
// so two writes cannot hand out one stamp. The order of locks is the collection or the sale, then the
// purchase, then the kinds by id.

/** A purchase's postage line, with all that its unit cost is derived from. */
export const POSTAGE_LINE_COST_SELECT = {
  id: true,
  quantity: true,
  purchase: { select: { currency: true, ...PURCHASE_COST_SELECT } },
} as const;

type PostageLineCostRow = Prisma.PurchasePostageLineGetPayload<{ select: typeof POSTAGE_LINE_COST_SELECT }>;

/** What a postage line cost with its share of the shipping, in the purchase's currency and in the base one,
 *  null there where the purchase has no rate into it. */
export function postageLineCost(line: PostageLineCostRow, baseCurrency: string) {
  const costs = purchaseCostsOf(line.purchase);
  return computeSupplyBatchCost(costs, line.id, canExpressInBase(costs.fxRateToBase, line.purchase.currency, baseCurrency));
}

/** What one stamp of a postage line cost, base currency, unrounded. */
export function postageUnitCostBase(line: PostageLineCostRow, baseCurrency: string): number | null {
  const { costBase } = postageLineCost(line, baseCurrency);
  return costBase === null ? null : costBase / line.quantity;
}

export const POSTAGE_BATCH_SELECT = {
  id: true,
  quantity: true,
  addedOn: true,
  createdAt: true,
  takes: { select: { quantity: true } },
  line: { select: { purchase: { select: { purchasedAt: true } } } },
} as const;

type PostageBatchRow = Prisma.PostageStampBatchGetPayload<{ select: typeof POSTAGE_BATCH_SELECT }>;

/** A kind's stock from its rows. */
export function postageStockOf(row: { onHand: number; batches: readonly PostageBatchRow[] }): PostageStock {
  return postageStock(
    row.onHand,
    row.batches.map((b) => ({
      id: b.id,
      bought: b.line !== null,
      boughtOn: (b.line?.purchase.purchasedAt ?? b.addedOn ?? b.createdAt).toISOString().slice(0, 10),
      createdAt: b.createdAt.toISOString(),
      quantity: b.quantity,
      used: b.takes.reduce((sum, t) => sum + t.quantity, 0),
    }))
  );
}

export interface LockedStamp {
  onHand: number;
  stock: PostageStock;
}

/** Lock these kinds, in the order of their ids, and read their stock. */
export async function lockPostageStampsTx(
  tx: DbTransaction,
  stampIds: readonly string[]
): Promise<Map<string, LockedStamp>> {
  const ids = [...new Set(stampIds)];
  if (ids.length === 0) return new Map();
  await tx.$queryRaw`SELECT "id" FROM "postage_stamp" WHERE "id" = ANY(${ids}) ORDER BY "id" FOR UPDATE`;
  const rows = await tx.postageStamp.findMany({
    where: { id: { in: ids } },
    select: { id: true, onHand: true, batches: { select: POSTAGE_BATCH_SELECT } },
  });
  const locked = new Map<string, LockedStamp>();
  for (const row of rows) {
    const stock = postageStockOf(row);
    // What the release before the batches left behind is put right before anything is built on it.
    await saveBatchesTx(tx, row.batches, stock);
    locked.set(row.id, { onHand: row.onHand, stock });
  }
  return locked;
}

/** Store the batches of `after` whose quantity is not the one they had. */
export async function saveBatchesTx(
  tx: DbTransaction,
  before: readonly { id: string; quantity: number }[],
  after: PostageStock
): Promise<void> {
  const had = new Map(before.map((b) => [b.id, b.quantity]));
  for (const { id, quantity } of after.batches) {
    if (had.get(id) !== quantity) await tx.postageStampBatch.update({ where: { id }, data: { quantity } });
  }
}

/** Stamps added without a purchase, as of today. The caller holds the kind. */
export async function addLoosePostageTx(tx: DbTransaction, stampId: string, count: number): Promise<void> {
  if (count === 0) return;
  await tx.postageStampBatch.create({
    data: { stampId, quantity: count, addedOn: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`) },
  });
  await tx.postageStamp.update({ where: { id: stampId }, data: { onHand: { increment: count } } });
}
