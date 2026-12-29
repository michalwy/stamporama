// Proceeds and profit across sales (#3306, split out of `sales.ts`): what given copies or groups of
// them realised, the profit rows of the profit-and-loss report, and a copy's own sale record. Reads
// only, over the money helpers of `sale-core.ts`.

import "server-only";
import { collectionDb } from "../db-handles";
import {
  computeCopySaleProfit,
  sumProfitFigures,
  type CopySaleProfit,
  type ProfitFigures,
} from "../sale-profit";
import { dateRangeBounds, type DateRange } from "../profit-and-loss-rules";
import { valuateItemsByIds } from "../item-valuation";
import { attributeLineToPurchase } from "../purchase-return";
import { SALE_SUPPLY_COST_SELECT } from "../sale-supplies";
import { FRANKING_COST_SELECT } from "../sale-franking";
import { SALE_CANCELLED } from "../sale-status";
import {
  SALE_PROFIT_COPY_SELECT,
  profitOfSales,
  resolveSaleNets,
  toProfitLines,
} from "./sale-core";
import { NotFoundError } from "../platform/not-found";

/** The columns of a sale its line nets are resolved from. */
const SALE_AMOUNTS_SELECT = {
  currency: true,
  fxRateToBase: true,
  buyerHandling: true,
  buyerPaidTotal: true,
  buyerPaidCurrency: true,
  buyerPaidFxRateToBase: true,
  commission: true,
  shippingCost: true,
  shippingCurrency: true,
  shippingFxRateToBase: true,
  supplyLines: SALE_SUPPLY_COST_SELECT,
  franking: { select: FRANKING_COST_SELECT },
} as const;

// ── Realized proceeds, per copy ───────────────────────────────────────────────

/** What a set of copies has fetched, net, in the base currency (#559). */
export interface RealizedProceeds {
  /** Σ base-currency net proceeds attributed to the asked-about copies, 2 dp. May be negative — a
   * sale whose fees exceeded its price. */
  total: number;
  /** The asked-about copies that have sold and whose proceeds are inside {@link total}. It is a
   * figure over the group, not per copy: a line carried whole (see below) never says what each of
   * its copies fetched, and inventing a per-copy share would be a number nothing computed. */
  resolved: Set<string>;
  /** Copies that have sold but whose share of a mixed sale line could not be resolved (ADR-0012
   * §6.3 blocked the split). They sold; what they fetched is unknown, which is not zero. */
  unresolved: Set<string>;
}

/**
 * Net proceeds attributed to specific copies, across every sale they left on (#559).
 *
 * The allocation is the sale's own (`distributeSaleShared` → `allocateSaleLine`, ADR-0012 §6), run
 * over the **whole** sale rather than the asked-about copies: the shared amounts are distributed
 * across every line by price, so a figure derived from a subset of a sale's lines would not be the
 * one the sale screen shows. A line whose copies are *all* in the asked-about set takes its net
 * whole, without a per-copy split — see `attributeLineToPurchase`, which owns that rule.
 *
 * Ownership is the caller's to assert: this is a read model over ids it is handed.
 */
export async function realizedProceedsForItems(
  collectionId: string,
  itemIds: string[]
): Promise<RealizedProceeds> {
  const byGroup = await realizedProceedsByGroup(
    collectionId,
    new Map(itemIds.map((id) => [id, ""]))
  );
  return byGroup.get("") ?? { total: 0, resolved: new Set(), unresolved: new Set() };
}

/**
 * {@link realizedProceedsForItems} attributed per group, in **one** allocation pass (#650): the
 * Overview's purchase-ROI tile asks the question of every purchase at once, and running the
 * per-items read per purchase would load every touched sale once per purchase — the N+1 the tile
 * rules forbid. `groupOf` maps each asked-about copy to its group key (the purchase id, for that
 * tile); the whole-line shortcut is judged **per group**, so a line made entirely of one group's
 * copies is carried whole exactly as the single-group read carries it, and a line mixing groups is
 * split by the same catalogue weights for each.
 *
 * Every group key in `groupOf` gets an entry, an untouched one the empty figure — a purchase
 * nothing has sold from is a zero, not an absence. Ownership is the caller's to assert.
 */
export async function realizedProceedsByGroup(
  collectionId: string,
  groupOf: Map<string, string>
): Promise<Map<string, RealizedProceeds>> {
  const result = new Map<string, RealizedProceeds>();
  const totalsCents = new Map<string, number>();
  for (const group of groupOf.values()) {
    if (!result.has(group)) {
      result.set(group, { total: 0, resolved: new Set(), unresolved: new Set() });
      totalsCents.set(group, 0);
    }
  }
  const itemIds = [...groupOf.keys()];
  if (itemIds.length === 0) return result;

  const sales = await collectionDb(collectionId).sale.findMany({
    where: { collectionId, lines: { some: { items: { some: { itemId: { in: itemIds } } } } } },
    select: {
      ...SALE_AMOUNTS_SELECT,
      collection: { select: { baseCurrency: true } },
      lines: { select: { id: true, price: true, items: { select: { itemId: true } } } },
    },
  });
  if (sales.length === 0) return result;

  // Only a line that mixes groups is split by catalogue weights — the same rule the sale screen uses —
  // so only its copies are valued, in one read for every sale (#3760).
  const mixed = sales.flatMap((s) =>
    s.lines.filter((l) => new Set(l.items.map((i) => groupOf.get(i.itemId))).size > 1)
  );
  const valuations = await valuateItemsByIds(
    collectionId,
    [...new Set(mixed.flatMap((l) => l.items.map((i) => i.itemId)))]
  );

  // Accumulated in whole cents: a sum of 2-dp shares is exact there and drifts in floats.
  for (const sale of sales) {
    // The sale screen's own nets — a zero-priced sale's lines stand at their price, which is zero.
    const { netBaseOf } = resolveSaleNets(sale, sale.collection.baseCurrency);

    for (const line of sale.lines) {
      const lineItems = line.items.map((i) => ({
        id: i.itemId,
        catalogPrice: valuations.get(i.itemId)?.baseAmount ?? null,
      }));
      // The groups this line touches — each gets its own attribution over the same line, so the
      // carried-whole rule is judged against that group's copies alone.
      const groups = new Set<string>();
      for (const i of line.items) {
        const group = groupOf.get(i.itemId);
        if (group !== undefined) groups.add(group);
      }
      for (const group of groups) {
        const attributed = attributeLineToPurchase(
          netBaseOf(line),
          lineItems,
          (itemId) => groupOf.get(itemId) === group
        );
        const entry = result.get(group)!;
        for (const id of attributed.unresolvedItemIds) entry.unresolved.add(id);
        for (const id of attributed.resolvedItemIds) entry.resolved.add(id);
        totalsCents.set(group, totalsCents.get(group)! + Math.round(attributed.proceeds * 100));
      }
    }
  }
  for (const [group, cents] of totalsCents) result.get(group)!.total = cents / 100;
  return result;
}

// ── Realized profit (#168) ─────────────────────────────────────────────────────

/**
 * Profit and loss over every sale in the collection — the Overview's realized figure. It is each
 * sale's own figure (the one its screen shows, `profitOfSales`) added up by `sumProfitFigures`, so
 * the tile and the sale screens agree by construction rather than by two calculations kept in step —
 * except that a sale screen counts a copy on a still-open lot at its estimate (#1814) and this keeps
 * it pending, and counts a copy with no cost recorded at none (#1875) where this leaves it out.
 *
 * Ownership is the caller's to assert.
 */
export async function realizedProfit(
  collectionId: string,
  baseCurrency: string
): Promise<ProfitFigures> {
  const rows = await listSaleProfitRows(collectionId, baseCurrency);
  return sumProfitFigures(rows.map((row) => row.profit));
}

/** One sale and its own profit figure — a row of the profit and loss screen (#1305). */
export interface SaleProfitRow {
  id: string;
  saleNo: number;
  soldAt: Date;
  platformId: string;
  platformName: string;
  buyerName: string | null;
  /** The figure the sale's own screen shows (`SaleDetail.profit`), by the same `profitOfSales` — less
   * the open-lot estimates that screen counts (#1814), here pending, and the copies it counts with no
   * cost recorded (#1875), here left out. */
  profit: ProfitFigures;
}

/**
 * Every sale's own profit figure over a range of sale dates, newest first — the one read behind the
 * Overview's realized figure and the profit and loss screen (#1305), so the two cannot disagree over
 * the same scope. `page` narrows to one page of that order; catalogue weights are then loaded for
 * that page alone.
 *
 * Ownership is the caller's to assert.
 */
export async function listSaleProfitRows(
  collectionId: string,
  baseCurrency: string,
  range: DateRange = { from: null, to: null },
  page?: { skip: number; take: number }
): Promise<SaleProfitRow[]> {
  const bounds = dateRangeBounds(range);
  const sales = await collectionDb(collectionId).sale.findMany({
    // A cancelled sale counts nowhere (#2500): it is no row here, so in no profit figure either.
    where: {
      collectionId,
      status: { not: SALE_CANCELLED },
      ...(bounds.gte || bounds.lt ? { soldAt: bounds } : {}),
    },
    orderBy: [{ soldAt: "desc" }, { createdAt: "desc" }, { id: "asc" }],
    ...(page ? { skip: page.skip, take: page.take } : {}),
    select: {
      id: true,
      saleNo: true,
      soldAt: true,
      platformId: true,
      platform: { select: { name: true } },
      buyer: { select: { name: true } },
      ...SALE_AMOUNTS_SELECT,
      lines: { select: { id: true, price: true, items: { select: SALE_PROFIT_COPY_SELECT } } },
    },
  });
  const profits = await profitOfSales(
    collectionId,
    sales.map((sale) => {
      const resolved = resolveSaleNets(sale, baseCurrency);
      return {
        rateMissing: resolved.rateMissing,
        lines: sale.lines.map((l) => ({ id: l.id, netBase: resolved.netBaseOf(l), items: l.items })),
      };
    })
  );
  return sales.map((sale, i) => {
    // The sale's figure without its per-unit breakdown, which only the sale screen draws.
    const { copyCount, countedCount, leftOut, proceeds, cost, profit } = profits[i];
    return {
      id: sale.id,
      saleNo: sale.saleNo,
      soldAt: sale.soldAt,
      platformId: sale.platformId,
      platformName: sale.platform.name,
      buyerName: sale.buyer?.name ?? null,
      profit: { copyCount, countedCount, leftOut, proceeds, cost, profit },
    };
  });
}

/** How one copy left the collection — the sale it went out on, from the copy's own side (#517). */
export interface ItemSaleRecord {
  saleId: string;
  saleNo: number;
  soldAt: Date;
  status: string;
  currency: string;
  platformName: string;
  buyerName: string | null;
  /** The sale line's price, in the sale's transaction currency. A line can carry several copies,
   *  so this is the *line's* price and never "what this copy fetched" — there is no such figure. */
  linePrice: string;
  /** How many copies left on that same line, so the price above can be read for what it is. */
  lineItemCount: number;
  /** Whether this individual copy has been packed (#192). */
  packed: boolean;
  /** The number of the offer the copy left through, or null when the offer is since deleted. */
  offerNo: number | null;
  offerId: string | null;
  baseCurrency: string;
  /** What this copy earned (#168): its share of the unit's net, its cost basis and the difference —
   * each stated as missing, with why, rather than as zero. */
  profit: CopySaleProfit;
}

/**
 * The sale a copy left on, or null while it is still held. `SaleLineItem` is `@@unique([itemId])`
 * — the no-double-sale invariant (ADR-0012) — so there is at most one, which is what lets the copy
 * detail screen (#517) show a *Sale* card rather than a list.
 */
export async function getItemSaleRecord(
  ownerId: string,
  collectionId: string,
  itemId: string
): Promise<ItemSaleRecord | null> {
  const row = await collectionDb(collectionId).saleLineItem.findUnique({
    where: { itemId, item: { collectionId } },
    select: {
      packed: true,
      saleLine: {
        select: {
          id: true,
          price: true,
          offerId: true,
          offer: { select: { offerNo: true } },
          _count: { select: { items: true } },
          items: { select: SALE_PROFIT_COPY_SELECT },
          sale: {
            select: {
              id: true,
              saleNo: true,
              soldAt: true,
              status: true,
              ...SALE_AMOUNTS_SELECT,
              collection: { select: { ownerId: true, baseCurrency: true } },
              platform: { select: { name: true } },
              buyer: { select: { name: true } },
              // Every line's price, since the shared amounts are apportioned across all of them.
              lines: { select: { id: true, price: true } },
            },
          },
        },
      },
    },
  });
  if (!row) return null;
  const sale = row.saleLine.sale;
  if (sale.collection.ownerId !== ownerId) {
    throw new NotFoundError("Copy not found or access denied.");
  }

  const baseCurrency = sale.collection.baseCurrency;
  const resolved = resolveSaleNets(sale, baseCurrency);
  const line = row.saleLine;
  // A unit of one takes its whole net; a unit of several is split by catalogue weight, whatever
  // its copies' cost states, because the question here is what this one piece fetched.
  const weights =
    line.items.length > 1 && !resolved.rateMissing
      ? await valuateItemsByIds(collectionId, line.items.map((i) => i.itemId))
      : new Map<string, { baseAmount: number | null }>();
  const [profitLine] = toProfitLines(
    {
      rateMissing: resolved.rateMissing,
      lines: [{ id: line.id, netBase: resolved.netBaseOf(line), items: line.items }],
    },
    (id) => weights.get(id)?.baseAmount ?? null
  );

  return {
    saleId: sale.id,
    saleNo: sale.saleNo,
    soldAt: sale.soldAt,
    status: sale.status,
    currency: sale.currency,
    platformName: sale.platform.name,
    buyerName: sale.buyer?.name ?? null,
    linePrice: row.saleLine.price.toFixed(2),
    lineItemCount: row.saleLine._count.items,
    packed: row.packed,
    offerNo: row.saleLine.offer?.offerNo ?? null,
    offerId: row.saleLine.offerId,
    baseCurrency,
    profit: computeCopySaleProfit(profitLine, itemId, resolved.rateMissing),
  };
}
