import "server-only";
import { collectionDb } from "./db-handles";
import { valuateLotItems } from "./item-valuation";
import { getCollectionBaseCurrency } from "./pricing";
import { resolveCostBasis, type CostBasisInput } from "./cost-basis";
import {
  estimateLotCopies,
  type CostEstimate,
  type EstimateCopy,
} from "./purchase-allocation";

// **What a copy on a still-open lot is estimated to cost** (#1696), read for the screens other than
// the purchase order: the copy's own page, the copies list, and the Valuation dialog's *What I paid*.
//
// The purchase order works its estimate out on the screen, from the lot's pool off the purchase
// detail and the lot's weight base off its intake summary (#172). This is the same arithmetic read
// server-side — the same pool rule (`lotPoolBase`), the same denominator (`estimateWeightBase`, over
// the **whole** lot whatever the reader is showing) and the same share (`estimateCopyCost`) — so a
// copy's page and its purchase order can never state two different figures.
//
// It is an estimate and stays one: nothing here is stored, nothing here is a cost basis, and a
// total that counts cost bases keeps counting these copies as pending (#1696).
//
// Kept out of `holdings/copy-list.ts`, which reads through it, so the two never import each other.

/** A copy as the estimate needs it: its cost-basis inputs, which say whether it is pending. */
export interface CostEstimateCopy extends CostBasisInput {
  id: string;
}

/**
 * The estimate of every **pending** copy among `copies` — id → estimate, or a gap saying why there
 * is none. A copy that is not pending (frozen, no lot, no opening value) is absent.
 *
 * Each open lot behind them is read whole, once: its purchase's money for the pool, and every copy
 * on it valued for the weight base. Caller must have asserted collection ownership.
 */
export async function loadCostEstimates(
  collectionId: string,
  copies: readonly CostEstimateCopy[]
): Promise<Map<string, CostEstimate>> {
  const pending = copies.filter((c) => resolveCostBasis(c).state === "pending");
  const lotIds = [...new Set(pending.map((c) => c.lotId!))];
  if (lotIds.length === 0) return new Map();

  // The lots' money beside their copies, each copy read once with what it is worth (#3772): a sale of
  // ten copies from a lot of thousands waits for all of them.
  const [lots, copiesByLot, baseCurrency] = await Promise.all([
    readLotMoney(collectionId, lotIds),
    valuateLotItems(collectionId, lotIds),
    getCollectionBaseCurrency(collectionId),
  ]);

  const estimates = new Map<string, CostEstimate>();
  for (const lot of lots) {
    const weighed = (copiesByLot.get(lot.id) ?? []).map((c) => ({
      id: c.id,
      deliveryState: c.deliveryState,
      weight: c.value.baseAmount,
    }));
    for (const [id, estimate] of estimateLotCopies(lot, weighed, baseCurrency)) {
      estimates.set(id, estimate);
    }
  }
  return onlyPending(pending, estimates);
}

/** What a lot's pool is worked out from: its own price and its purchase's money. */
function readLotMoney(collectionId: string, lotIds: string[]) {
  return collectionDb(collectionId).purchaseLot.findMany({
    where: { id: { in: lotIds }, purchase: { collectionId } },
    select: {
      id: true,
      price: true,
      purchase: {
        select: {
          currency: true,
          shippingCost: true,
          fxRateToBase: true,
          lots: { select: { id: true, price: true } },
          expenses: { select: { id: true, price: true } },
          supplyLines: { select: { id: true, price: true } },
          postageLines: { select: { id: true, price: true } },
        },
      },
    },
  });
}

/** Only the copies asked about, and only the pending ones among them. */
function onlyPending(
  pending: readonly CostEstimateCopy[],
  estimates: Map<string, CostEstimate>
): Map<string, CostEstimate> {
  const result = new Map<string, CostEstimate>();
  for (const c of pending) {
    const estimate = estimates.get(c.id);
    if (estimate) result.set(c.id, estimate);
  }
  return result;
}

/**
 * The same estimates for copies **already valued**, where `copies` holds every copy of each open lot
 * behind them — a purchase order's own summaries (#1881), which have just valued the whole order or
 * the whole lot and must not pay for it twice (the reason the intake reads skip
 * {@link loadCostEstimates}). Only the lots' money is read. Caller must have asserted collection
 * ownership.
 */
export async function estimateWholeLots(
  collectionId: string,
  copies: readonly (CostEstimateCopy & EstimateCopy)[],
  baseCurrency: string
): Promise<Map<string, CostEstimate>> {
  const pending = copies.filter((c) => resolveCostBasis(c).state === "pending");
  const lotIds = [...new Set(pending.map((c) => c.lotId!))];
  if (lotIds.length === 0) return new Map();

  const lots = await readLotMoney(collectionId, lotIds);

  const estimates = new Map<string, CostEstimate>();
  for (const lot of lots) {
    const onLot = copies.filter((c) => c.lotId === lot.id);
    for (const [id, estimate] of estimateLotCopies(lot, onLot, baseCurrency)) {
      estimates.set(id, estimate);
    }
  }
  return onlyPending(pending, estimates);
}
