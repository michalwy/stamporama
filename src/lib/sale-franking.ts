import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { comparePostageStamps, frankingTotalCents, fromCents, stampCount, toCents } from "./franking-rules";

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
 * Take the stamps off a letter: they go back to stock, the record goes, and the sale's postage is what it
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
  // In one order, as they are taken, so two sales with the same stamps never wait for each other.
  const fromStock = row.kind === "stock" ? row.lines : [];
  for (const line of [...fromStock].sort((a, b) => (a.stampId < b.stampId ? -1 : 1))) {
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
    lines: { select: { stampId: true, quantity: true, value: true } },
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
    await tx.saleFrankingLine.upsert({
      where: { saleId_stampId: { saleId: remainingSaleId, stampId: line.stampId } },
      create: { saleId: remainingSaleId, ...line },
      update: { quantity: { increment: line.quantity } },
    });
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
