import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { comparePostageStamps, frankingTotalCents, fromCents, stampCount, toCents } from "./franking-rules";
import { lockPostageStampsTx, POSTAGE_LINE_COST_SELECT, postageUnitCostBase } from "./postage-batches";
import { stampsCost, type StampsCost } from "./postage-stock";

// The stamps on a sale's letter (#3746), as the sale reads them and as cancelling, deleting and merging
// carry them. Sticking them on and *Undo* are `sales/franking.ts`, which the sales core cannot import.

/** One kind of stamp on the letter, at what one was worth when it was stuck on. */
export interface SaleFrankingLineData {
  stampId: string;
  mark: string | null;
  value: string;
  currency: string;
  quantity: number;
}

export interface SaleFrankingData {
  /** `stock`: the stamps left the stock and are the sale's postage. `past`: filled in afterwards, which took
   *  nothing from stock. `unknown`: the collector does not remember, so there are no lines (#3747). */
  kind: string;
  lines: SaleFrankingLineData[];
  stamps: number;
  /** The values added up. */
  total: string;
  currency: string | null;
  due: string | null;
  /** The total above what was due; null where that was not recorded. */
  over: string | null;
  at: Date;
}

/** What the stamps on a letter cost the collector (#3753), beside what they are worth on it. */
export interface FrankingCost {
  /** Base currency, 2 dp; without the stamps of {@link unratedStamps}. */
  base: string;
  /** From a purchase with no rate into the base currency, so left out of the cost. */
  unratedStamps: number;
  /** It is not the face value: some were bought for more or less. */
  differs: boolean;
}

/** A letter's stamps with their cost; null where the sale's postage is not theirs. */
export type CostedFranking = SaleFrankingData & { cost: FrankingCost | null };

/** What a sale's postage costs, off its franking: which purchase each stamp came from. */
export const FRANKING_COST_SELECT = {
  kind: true,
  currency: true,
  lines: {
    select: {
      stampId: true,
      quantity: true,
      value: true,
      stamp: { select: { mark: true } },
      takes: { select: { quantity: true, batch: { select: { line: { select: POSTAGE_LINE_COST_SELECT } } } } },
    },
  },
} as const;

export type FrankingCostRow = Prisma.SaleFrankingGetPayload<{ select: typeof FRANKING_COST_SELECT }>;

/** What the stamps on a letter cost. Those from no purchase cost face value. */
export function frankingStampsCost(row: FrankingCostRow, baseCurrency: string): StampsCost {
  return stampsCost(
    row.lines.map((l) => ({
      quantity: l.quantity,
      value: l.value.toFixed(2),
      bought: l.takes.flatMap(({ quantity, batch }) =>
        batch.line ? [{ quantity, unitCostBase: postageUnitCostBase(batch.line, baseCurrency) }] : []
      ),
    }))
  );
}

export const SALE_FRANKING_SELECT = {
  kind: true,
  due: true,
  currency: true,
  createdAt: true,
  lines: { select: { stampId: true, quantity: true, value: true, stamp: { select: { mark: true } } } },
} as const;

type SaleFrankingRow = Prisma.SaleFrankingGetPayload<{ select: typeof SALE_FRANKING_SELECT }>;

export function saleFrankingOf(row: SaleFrankingRow | null): SaleFrankingData | null {
  if (!row) return null;
  const currency = row.currency ?? "";
  const lines = row.lines
    .map((l) => ({ stampId: l.stampId, mark: l.stamp.mark, value: l.value.toFixed(2), currency, quantity: l.quantity }))
    .sort(comparePostageStamps);
  const total = frankingTotalCents(lines, lines.map((l) => ({ id: l.stampId, value: l.value })));
  return {
    kind: row.kind,
    lines,
    stamps: stampCount(lines),
    total: fromCents(total),
    currency: row.currency,
    due: row.due?.toFixed(2) ?? null,
    over: row.due ? fromCents(total - toCents(row.due.toFixed(2))) : null,
    at: row.createdAt,
  };
}

/** A letter's face value, as {@link postageIsStamps} compares it. */
export function frankingTotal(lines: readonly { quantity: number; value: { toString(): string } }[]): string {
  return fromCents(lines.reduce((sum, l) => sum + l.quantity * toCents(l.value.toString()), 0));
}

/** Whether the sale's postage is still what the stamps made it: nobody has typed another since. */
export function postageIsStamps(
  sale: { shippingCost: { toString(): string } | null; shippingCurrency: string | null },
  franking: { total: string; currency: string | null }
): boolean {
  return (
    sale.shippingCost !== null &&
    toCents(sale.shippingCost.toString()) === toCents(franking.total) &&
    sale.shippingCurrency === franking.currency
  );
}

/**
 * Take the stamps off a letter: they go back to stock, each to the batch it came from (its take goes with
 * the record, #3753), the record goes, and the sale's postage is what it
 * was before them — unless somebody has typed another since, which stays. Null where there are none.
 *
 * Only stamps taken **from stock** are taken off, unless `recordsToo`: then what was filled in afterwards,
 * or marked as not remembered, goes too (#3747). It gives nothing to stock, and restores the postage only
 * where filling it in had set it. The caller holds the sale's row.
 */
export async function takeFrankingOffTx(
  tx: DbTransaction,
  saleId: string,
  { recordsToo = false }: { recordsToo?: boolean } = {}
): Promise<{ franking: SaleFrankingData; postageRestored: boolean } | null> {
  const row = await tx.saleFranking.findUnique({
    where: { saleId },
    select: {
      ...SALE_FRANKING_SELECT,
      previousCost: true,
      previousCurrency: true,
      previousFxRateToBase: true,
      sale: { select: { shippingCost: true, shippingCurrency: true } },
    },
  });
  if (!row || (row.kind !== "stock" && !recordsToo)) return null;
  const franking = saleFrankingOf(row)!;
  const fromStock = row.kind === "stock" ? row.lines : [];
  await lockPostageStampsTx(tx, fromStock.map((l) => l.stampId));
  for (const line of fromStock) {
    await tx.postageStamp.update({ where: { id: line.stampId }, data: { onHand: { increment: line.quantity } } });
  }
  await tx.saleFranking.delete({ where: { saleId } });
  // A past letter that set the postage kept a currency even where there was no postage before.
  const setPostage = row.kind === "stock" || row.previousCurrency !== null;
  const postageRestored = setPostage && postageIsStamps(row.sale, franking);
  if (postageRestored) {
    await tx.sale.update({
      where: { id: saleId },
      data: {
        shippingCost: row.previousCost,
        shippingCurrency: row.previousCost && row.previousCurrency,
        shippingFxRateToBase: row.previousFxRateToBase,
      },
    });
  }
  return { franking, postageRestored };
}

/**
 * Before a sale is deleted whose stamps are used up, not given back (#3753): they leave their batches for
 * good, or the batches would hold stamps that are gone with the letter's record. The caller holds the sale.
 */
export async function useUpFrankingTx(tx: DbTransaction, saleId: string): Promise<void> {
  const where = { saleId };
  const kinds = await tx.saleFrankingTake.findMany({ where, select: { stampId: true } });
  await lockPostageStampsTx(tx, kinds.map((k) => k.stampId));
  for (const { batchId, quantity } of await tx.saleFrankingTake.findMany({ where, select: { batchId: true, quantity: true } })) {
    await tx.postageStampBatch.update({ where: { id: batchId }, data: { quantity: { decrement: quantity } } });
  }
}

/** Why two sales' stamps cannot be put together, or null. */
export async function frankingMergeRefusalTx(
  tx: DbTransaction,
  saleIds: readonly [string, string]
): Promise<string | null> {
  const rows = await tx.saleFranking.findMany({
    where: { saleId: { in: [...saleIds] }, kind: "stock" },
    select: { currency: true },
  });
  return rows.length === 2 && rows[0].currency !== rows[1].currency
    ? "Both sales have postage stamps stuck on, in two currencies. Undo the franking of one of them first."
    : null;
}

const KINDS = ["unknown", "past", "stock"];

/** The other sale's stamps onto the remaining one, before the other is deleted: its record where the
 *  remaining sale has none, else both together. What *Undo* puts back is then both earlier postages. Of two
 *  records of different kinds the one that says more stays alone: stamps from stock before those filled in
 *  afterwards, and either before *not remembered* (#3747). */
export async function mergeFrankingTx(tx: DbTransaction, otherSaleId: string, remainingSaleId: string): Promise<void> {
  const select = {
    kind: true,
    due: true,
    previousCost: true,
    previousCurrency: true,
    previousFxRateToBase: true,
    currency: true,
    lines: { select: { stampId: true, quantity: true, value: true, takes: { select: { batchId: true, quantity: true } } } },
  } as const;
  const other = await tx.saleFranking.findUnique({ where: { saleId: otherSaleId }, select });
  if (!other) return;
  const remaining = await tx.saleFranking.findUnique({ where: { saleId: remainingSaleId }, select });
  if (!remaining || KINDS.indexOf(other.kind) > KINDS.indexOf(remaining.kind)) {
    if (remaining) await tx.saleFranking.delete({ where: { saleId: remainingSaleId } });
    await tx.saleFranking.update({ where: { saleId: otherSaleId }, data: { saleId: remainingSaleId } });
    return;
  }
  if (other.kind !== remaining.kind || other.currency !== remaining.currency) return;
  for (const line of other.lines) {
    // One row per stamp: where the rate changed between the two, at what the remaining sale's was worth.
    const { takes, ...own } = line;
    await tx.saleFrankingLine.upsert({
      where: { saleId_stampId: { saleId: remainingSaleId, stampId: line.stampId } },
      create: { saleId: remainingSaleId, ...own },
      update: { quantity: { increment: line.quantity } },
    });
    // Each stamp stays from the batch it came from (#3753); the other sale's own takes go with it.
    for (const take of takes) {
      const key = { saleId: remainingSaleId, stampId: line.stampId, batchId: take.batchId };
      await tx.saleFrankingTake.upsert({
        where: { saleId_stampId_batchId: key },
        create: { ...key, quantity: take.quantity },
        update: { quantity: { increment: take.quantity } },
      });
    }
  }
  const before = remaining.previousCost ? remaining : other;
  const bothBefore =
    remaining.previousCost && other.previousCost && remaining.previousCurrency === other.previousCurrency
      ? remaining.previousCost.add(other.previousCost)
      : before.previousCost;
  await tx.saleFranking.update({
    where: { saleId: remainingSaleId },
    data: {
      due: remaining.due && other.due ? remaining.due.add(other.due) : (remaining.due ?? other.due),
      previousCost: bothBefore,
      previousCurrency: before.previousCurrency,
      previousFxRateToBase: before.previousFxRateToBase,
    },
  });
}
