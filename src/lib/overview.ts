import "server-only";
import { lotCostInputs } from "./cost-basis";
import { collectionDb, personDb } from "./db-handles";
import { countItems } from "./holdings/copy-list";
import { getHoldingsValuation, getHoldingsValuationOutsideAreas } from "./holdings/value-summaries";
import { listIssueGroupCompleteness } from "./holdings/copy-list-groups";
import type { HoldingsSummary } from "./valuation";
import { offersSummary } from "./offers/summary";
import { auctionLotExposure } from "./auctions";
import { realizedProceedsByGroup, realizedProfit } from "./sales/sale-profit";
import type { ProfitFigures } from "./sale-profit";
import { SALE_CANCELLED } from "./sale-status";
import { summarizePurchaseReturn, type PurchaseReturnCopy } from "./purchase-return";
import { readOverviewAreaIds } from "./overview-areas";
import { costBasisCopyCount } from "./valuation";
import {
  buildGrowthSeries,
  classifyPurchaseReturns,
  HOLDINGS_FIGURES,
  holdingsFigureFilters,
  resolveAreaBreakdown,
  summariseGoalCoverage,
  tallyChecklists,
  type GoalCoverage,
  type ChecklistTally,
  type GrowthMonth,
  type HoldingsFigureKey,
  type PurchaseRecoupTally,
} from "./overview-rules";
import { buildValueHistory, type ValueHistory } from "./value-history-rules";
import { shownChecklistWhere } from "./checklist-kind";
import { getGoalBoard } from "./collecting-goal-reads";

/**
 * The Overview screen's two reads (#649–#651; decided in #397): a financial and a progress
 * picture of one collection, every figure an aggregate of reads that already exist. The screen is
 * an entry point — each tile links into the list screen holding the underlying rows — so nothing
 * here is a source of truth: it states sums the detail screens can be asked to itemize.
 *
 * The rules the figures hold to (#650): everything is in the collection's base currency, with
 * unpriced and unconvertible rows **counted apart rather than silently dropped**
 * (`offer-summary.ts`'s own separation); catalogue value and market value are different claims and
 * are never summed into one figure; and each tile is one server read over the whole set — no N+1
 * across copies, which is what `realizedProceedsByGroup` exists for.
 */

async function assertCollectionOwner(
  ownerId: string,
  collectionId: string
): Promise<{ baseCurrency: string }> {
  const collection = await personDb(ownerId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true, baseCurrency: true },
  });
  if (!collection || collection.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
  return { baseCurrency: collection.baseCurrency };
}

// ── Holdings (#1398) ─────────────────────────────────────────────────────────

/** How many copies the collection holds, by disposition and by where they are in intake. */
export type OverviewHoldings = Record<HoldingsFigureKey, number>;

/**
 * The holdings tile (#1398): every figure is `countItems` — the count the Copies list's own summary
 * bar states — under the filter the figure's link opens, so the tile cannot count a copy the list
 * would not show. Counts only: what the copies are worth is the Value section's.
 */
export async function getOverviewHoldings(
  ownerId: string,
  collectionId: string
): Promise<OverviewHoldings> {
  await assertCollectionOwner(ownerId, collectionId);
  const counts = await Promise.all(
    HOLDINGS_FIGURES.map((figure) =>
      countItems(ownerId, collectionId, holdingsFigureFilters(figure))
    )
  );
  return Object.fromEntries(
    HOLDINGS_FIGURES.map((figure, i) => [figure.key, counts[i]])
  ) as OverviewHoldings;
}

// ── Value (#650) ─────────────────────────────────────────────────────────────

export interface OverviewValue {
  baseCurrency: string;
  /** Holdings vs. acquisition cost — catalogue value, market value where known, cost and
   * write-off, straight from the holdings read (`getHoldingsValuation`, the Copies screen's own
   * default scope). Catalogue and market stay two figures. */
  holdings: HoldingsSummary;
  /** Capital on the market: what active listings ask and what open auction bids commit — money
   * committed rather than held, and two different claims (would receive vs. would pay), so they
   * are stated side by side and never summed. */
  market: {
    asking: {
      amount: string;
      offerCount: number;
      setCount: number;
      unpricedCount: number;
      unconvertibleCount: number;
    };
    exposure: {
      committed: string;
      ceiling: string;
      payableCount: number;
      uncappedCount: number;
      unconvertibleCount: number;
    };
  };
  /** Realized P/L over recorded sales (#168): every sale's own profit figure — net proceeds
   * (handling, commission, my shipping and the frozen FX already inside) against the cost basis of
   * the copies it could count — added up. Copies with no rate, a pending or missing cost, or an
   * unsplittable share are left out of both sides and counted by why; unknown is not zero. */
  realized: ProfitFigures & { saleCount: number };
  /** Which purchases have returned their cost (#559's per-order figure, classified across every
   * measured order at once). */
  purchases: PurchaseRecoupTally;
}

export async function getOverviewValue(
  ownerId: string,
  collectionId: string
): Promise<OverviewValue> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const [holdings, offers, exposure, realized, purchases, saleCount] = await Promise.all([
    // The Copies screen's own default scope, so the tile and the list it links to agree.
    getHoldingsValuation(ownerId, collectionId, { excludeGone: true }),
    // Active listings only — the tile claims money *on the market*, and it links to
    // `/offers?state=active`, so the figure must range over exactly those rows.
    offersSummary(ownerId, collectionId, { states: ["active"] }),
    // The watchlist's own default scope (open lots), for the same entry-point reason.
    auctionLotExposure(ownerId, collectionId, {}),
    realizedProfit(collectionId, baseCurrency),
    purchaseRecoup(collectionId, baseCurrency),
    // A cancelled sale counts nowhere (#2500).
    collectionDb(collectionId).sale.count({ where: { collectionId, status: { not: SALE_CANCELLED } } }),
  ]);

  return {
    baseCurrency,
    holdings,
    market: {
      asking: {
        amount: offers.askingBaseAmount,
        offerCount: offers.offerCount,
        setCount: offers.setCount,
        unpricedCount: offers.unpricedCount,
        unconvertibleCount: offers.unconvertibleCount,
      },
      exposure: {
        committed: exposure.committedTotal,
        ceiling: exposure.ceilingTotal,
        payableCount: exposure.payableCount,
        uncappedCount: exposure.uncappedCount,
        unconvertibleCount: exposure.unconvertibleCount,
      },
    },
    realized: { ...realized, saleCount },
    purchases,
  };
}

/** Every purchase's return in one pass: the arrived copies grouped by purchase, the sale side
 * attributed per purchase by `realizedProceedsByGroup`, and #559's own roll-up run per group. */
async function purchaseRecoup(
  collectionId: string,
  baseCurrency: string
): Promise<PurchaseRecoupTally> {
  // `returnOverCopies`' scope (#559): everything that arrived, sold or not, disposed included —
  // that money really was spent — and never-delivered copies left out, carrying no cost basis.
  // Purchases only: an opening balance spent nothing, so it has no cost to have returned (#1324),
  // and its opening value must not sit in the tile's *spent* total.
  const rows = await collectionDb(collectionId).item.findMany({
    where: {
      collectionId,
      lotId: { not: null },
      lot: { purchase: { kind: "purchase" } },
      deliveryState: { not: "not_delivered" },
    },
    select: {
      id: true,
      costBasis: true,
      lotId: true,
      lot: { select: { status: true, price: true, purchaseId: true } },
    },
  });

  const groupOf = new Map<string, string>();
  for (const row of rows) {
    if (row.lot?.purchaseId) groupOf.set(row.id, row.lot.purchaseId);
  }
  const proceedsByPurchase = await realizedProceedsByGroup(collectionId, groupOf);

  const copiesByPurchase = new Map<string, PurchaseReturnCopy[]>();
  for (const row of rows) {
    const purchaseId = row.lot?.purchaseId;
    if (!purchaseId) continue;
    const proceeds = proceedsByPurchase.get(purchaseId)!;
    const copy: PurchaseReturnCopy = {
      id: row.id,
      costBasis: row.costBasis == null ? null : row.costBasis.toFixed(2),
      lotId: row.lotId,
      ...lotCostInputs(row.lot),
      sold: proceeds.resolved.has(row.id) || proceeds.unresolved.has(row.id),
      proceedsResolved: proceeds.resolved.has(row.id),
    };
    const list = copiesByPurchase.get(purchaseId);
    if (list) list.push(copy);
    else copiesByPurchase.set(purchaseId, [copy]);
  }

  const returns = [...copiesByPurchase.entries()].map(([purchaseId, copies]) =>
    summarizePurchaseReturn(copies, proceedsByPurchase.get(purchaseId)!.total, baseCurrency)
  );
  return classifyPurchaseReturns(returns);
}

// ── Value over time (#653) ───────────────────────────────────────────────────

/**
 * The value-over-time chart's series: the daily snapshots #652 recorded, read as stored and never
 * re-valued (ADR-0053). Every recorded day is returned — the chart's span is the collection's whole
 * history — with each split area's subtree value beside it: the top-level areas, or the areas the
 * collector chose (#1330).
 *
 * The one figure not read from stored rows is *Other*, the catalogue value outside the chosen areas
 * today. Snapshots record no such figure and it cannot be derived from the area rows — a stamp filed
 * in two areas counts under both — so it is valued live, at the snapshot's own scope, and has no
 * history (settled with the collector on #1330).
 */
export async function getOverviewValueHistory(
  ownerId: string,
  collectionId: string
): Promise<ValueHistory> {
  const { baseCurrency } = await assertCollectionOwner(ownerId, collectionId);
  const [allAreas, chosenIds] = await Promise.all([
    collectionDb(collectionId).collectionArea.findMany({
      where: { collectionId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, parentId: true, name: true },
    }),
    readOverviewAreaIds(collectionId),
  ]);
  const breakdown = resolveAreaBreakdown(allAreas, chosenIds);
  const nameOf = new Map(allAreas.map((area) => [area.id, area.name]));

  const [rows, other] = await Promise.all([
    collectionDb(collectionId).collectionValueSnapshot.findMany({
      where: { collectionId },
      orderBy: { day: "asc" },
      select: {
        day: true,
        baseCurrency: true,
        catalogueValue: true,
        acquisitionCost: true,
        marketValue: true,
        marketValuedCount: true,
        copiesHeld: true,
        catalogueUnpricedCount: true,
        catalogueUnconvertibleCount: true,
        costPendingCount: true,
        costNoneCount: true,
        areas: {
          where: { collectionAreaId: { in: breakdown.areaIds } },
          select: { collectionAreaId: true, catalogueValue: true },
        },
      },
    }),
    breakdown.outsideAreaIds.length > 0
      ? getHoldingsValuationOutsideAreas(collectionId, allAreas, breakdown.areaIds)
      : null,
  ]);

  const history = buildValueHistory(
    rows.map((row) => ({
      ...row,
      catalogueValue: row.catalogueValue.toFixed(2),
      acquisitionCost: row.acquisitionCost.toFixed(2),
      marketValue: row.marketValue.toFixed(2),
      areas: row.areas.map((area) => ({
        collectionAreaId: area.collectionAreaId,
        catalogueValue: area.catalogueValue.toFixed(2),
      })),
    })),
    baseCurrency,
    breakdown.areaIds.map((id) => ({ areaId: id, name: nameOf.get(id) ?? "" })),
    breakdown.chosen
  );
  return {
    ...history,
    other: other
      ? {
          catalogueValue: other.totalBaseAmount,
          copiesHeld: costBasisCopyCount(other.cost) + costBasisCopyCount(other.openingValue),
          unpricedCount: other.unpricedCount,
          unconvertibleCount: other.unconvertibleCount,
        }
      : null,
  };
}

// ── Progress (#651) ──────────────────────────────────────────────────────────

/** How many months the growth tile looks back, current month included. */
const GROWTH_MONTHS = 12;

export interface OverviewProgress {
  /** Completeness per collecting goal (#3156), worst-covered first — the goal board's figures.
   * Completeness exists only for goals (#3146), so there is no figure per area. */
  coverage: GoalCoverage;
  checklists: ChecklistTally;
  /** Copies and issues added per month, derived from creation dates with no new storage (#397's
   * "history is recorded, not reconstructed"). */
  growth: { months: GrowthMonth[] };
}

export async function getOverviewProgress(
  ownerId: string,
  collectionId: string,
  /** Whether specialised checklists count towards the Checklists tile too (#1617). Goals count the
   * kinds they name themselves, never this per-browser switch (#3123). */
  includeSpecialised = false
): Promise<OverviewProgress> {
  await assertCollectionOwner(ownerId, collectionId);

  const issues = await collectionDb(collectionId).issue.findMany({
    where: { collectionId, checklists: { some: shownChecklistWhere(includeSpecialised) } },
    select: { id: true },
  });

  const [completeness, growthMonths, board, goals] = await Promise.all([
    // The held-copy scope the Copies screen defaults to — the tally counts what is actually held.
    listIssueGroupCompleteness(
      ownerId,
      collectionId,
      issues.map((i) => i.id),
      { excludeGone: true },
      includeSpecialised
    ),
    growthSeries(collectionId),
    getGoalBoard(ownerId, collectionId),
    collectionDb(collectionId).collectingGoal.findMany({
      where: { collectionId },
      select: { id: true, name: true, paused: true },
    }),
  ]);

  const checklistRows = issues.flatMap((issue) =>
    (completeness[issue.id] ?? []).map((c) => ({
      checklistId: c.checklistId,
      issueId: issue.id,
      name: c.name,
      owned: c.owned,
      requiredCount: c.requiredCount,
    }))
  );
  const goalById = new Map(goals.map((goal) => [goal.id, goal]));

  return {
    coverage: summariseGoalCoverage(
      board.flatMap((row) => {
        const goal = goalById.get(row.goalId);
        if (!goal) return [];
        return [
          {
            goalId: row.goalId,
            name: goal.name,
            paused: goal.paused,
            positions: row.positions,
            held: row.positions - row.counts.missing,
          },
        ];
      })
    ),
    checklists: tallyChecklists(checklistRows),
    growth: { months: growthMonths },
  };
}

/** Monthly creation counts for the growth tile — grouped in SQL rather than fetched row by row,
 * since the input is every copy the collection ever gained. Timestamps are stored UTC, so the
 * month boundary is UTC too, matching `monthKey`. */
async function growthSeries(collectionId: string): Promise<GrowthMonth[]> {
  const now = new Date();
  const windowStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (GROWTH_MONTHS - 1), 1)
  );
  const { copies, issues } = await collectionDb(collectionId).$transaction(async (tx) => ({
    copies: await tx.$queryRaw<{ month: string; count: number }[]>`
      SELECT to_char(date_trunc('month', "createdAt"), 'YYYY-MM') AS month,
             COUNT(*)::int AS count
      FROM "item"
      WHERE "collectionId" = ${collectionId} AND "createdAt" >= ${windowStart}
      GROUP BY 1`,
    issues: await tx.$queryRaw<{ month: string; count: number }[]>`
      SELECT to_char(date_trunc('month', "createdAt"), 'YYYY-MM') AS month,
             COUNT(*)::int AS count
      FROM "issue"
      WHERE "collectionId" = ${collectionId} AND "createdAt" >= ${windowStart}
      GROUP BY 1`,
  }));
  return buildGrowthSeries(copies, issues, GROWTH_MONTHS, now);
}
