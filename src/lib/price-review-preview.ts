// *Review prices* (#3046): the Apply pricing preview read for live listings. Pure — the Listing
// dialog draws these rows and the server re-computes them with the same function before it writes
// (`reviewOfferPrices`), so what was shown is what is done or nothing is.
//
// The strategy prices each offer exactly as *Apply pricing* does (`pricingPreviewRows`); what this
// adds is the owner's reading of the result (2026-12-12): a change is made only when it is
// significant — at least the platform's percentage, or a move into or out of first place on Colnect
// — and every other priced offer keeps its price and counts as reviewed. An offer whose Colnect read
// predates its due date is skipped: it is to be read first.

import { pricingPreviewRows, type PreviewFacts, type PreviewOffer, type PricingPreviewRow } from "./pricing-preview";
import type { PricingStrategyDoc } from "./pricing-strategy";
import {
  describePriceReviewVerdict,
  isFirstOnColnect,
  priceReviewVerdict,
  type PriceReviewVerdict,
} from "./price-review";

/** An offer asked to be reviewed, with the strategy it is reviewed by and what its row knows. */
export interface ReviewPreviewOffer extends PreviewOffer {
  /** The strategy this offer is re-priced by; null when the collection has none to run. */
  strategyId: string | null;
  /** Its Colnect read was taken late enough to review on. */
  readFresh: boolean;
  /** The platform's threshold in %; null counts every move. */
  thresholdPct: number | null;
}

/** What a review does with one offer: changes its price, keeps it (and records the review), or
 *  leaves it untouched and still due. */
export type ReviewAction = "update" | "keep" | "skip";

export interface ReviewPreviewRow extends PricingPreviewRow {
  strategyId: string | null;
  action: ReviewAction;
  verdict: PriceReviewVerdict | null;
  /** The relative change in %, signed; null without a new price or a current one. */
  changePct: number | null;
  /** First place among the other sellers on Colnect now and after; null where it cannot be said. */
  firstBefore: boolean | null;
  firstAfter: boolean | null;
  /** The Result column's words. */
  result: string;
}

export const STALE_READ_REASON = "Colnect read before due date — check Colnect market first";
const NO_STRATEGY_REASON = "No pricing strategy to review by";

/** Whether the offer's Colnect market is known for every stamp, so first place can be told. */
function marketKnown(facts: PreviewFacts | undefined): boolean {
  return facts?.facts.colnect === "every-stamp" || facts?.facts.colnect === "no-offers";
}

/**
 * One row per offer asked for, in the order asked. `strategies` holds every strategy the offers
 * name; `facts` the offers that could be read — one missing from it is no longer live and is
 * skipped.
 */
export function reviewPreviewRows(
  strategies: ReadonlyMap<string, PricingStrategyDoc>,
  offers: readonly ReviewPreviewOffer[],
  facts: ReadonlyMap<string, PreviewFacts>
): ReviewPreviewRow[] {
  return offers.map((offer): ReviewPreviewRow => {
    const read = facts.get(offer.offerId);
    const doc = offer.strategyId ? strategies.get(offer.strategyId) : undefined;
    const skipped = (base: PricingPreviewRow, reason: string, needsColnectRead: boolean): ReviewPreviewRow => ({
      ...base,
      status: "skip",
      price: null,
      diff: null,
      reason,
      needsColnectRead,
      strategyId: offer.strategyId,
      action: "skip",
      verdict: null,
      changePct: null,
      firstBefore: null,
      firstAfter: null,
      result: `Skipped — ${reason}`,
    });
    const blank: PricingPreviewRow = {
      offerId: offer.offerId,
      offerNo: offer.offerNo,
      title: offer.title,
      status: "skip",
      currency: read?.currency ?? null,
      auction: read?.auction ?? false,
      current: read?.facts.figures.current ?? null,
      price: null,
      diff: null,
      decision: null,
      notes: [],
      reason: null,
      needsColnectRead: false,
    };
    if (!read) return skipped(blank, "Not live any more", false);
    if (!doc) return skipped(blank, NO_STRATEGY_REASON, false);
    if (!offer.readFresh) return skipped(blank, STALE_READ_REASON, true);

    const [base] = pricingPreviewRows(doc, [offer], facts, { onlyUnpriced: false });
    const lowest = read.facts.figures.colnectLowest;
    const known = marketKnown(read);
    const firstBefore = isFirstOnColnect(base.current, lowest, known);
    const common = { ...base, strategyId: offer.strategyId };
    if (base.status === "skip") {
      return skipped(base, base.reason ?? "The strategy cannot price it", base.needsColnectRead);
    }
    if (base.status === "kept") {
      return {
        ...common,
        action: "keep",
        verdict: null,
        changePct: null,
        firstBefore,
        firstAfter: firstBefore,
        result: "Keep — the strategy leaves it as it is",
      };
    }
    const price = base.price!;
    const firstAfter = isFirstOnColnect(price, lowest, known);
    const verdict = priceReviewVerdict({
      current: base.current,
      proposed: price,
      thresholdPct: offer.thresholdPct,
      firstBefore,
      firstAfter,
    });
    return {
      ...common,
      action: verdict.action,
      verdict,
      changePct: verdict.changePct,
      firstBefore,
      firstAfter,
      result: describePriceReviewVerdict(verdict, offer.thresholdPct),
    };
  });
}

/** The preview's segments on the Price review tab. */
export type ReviewPreviewFilter = "all" | ReviewAction;

export const REVIEW_PREVIEW_FILTERS: readonly ReviewPreviewFilter[] = ["all", "update", "keep", "skip"];

export const REVIEW_PREVIEW_FILTER_LABEL: Record<ReviewPreviewFilter, string> = {
  all: "All",
  update: "Update",
  keep: "Keep (reviewed, OK)",
  skip: "Skipped",
};

export function reviewPreviewCounts(rows: readonly ReviewPreviewRow[]): Record<ReviewPreviewFilter, number> {
  const counts = { all: rows.length, update: 0, keep: 0, skip: 0 };
  for (const row of rows) counts[row.action] += 1;
  return counts;
}

export function filterReviewPreview(rows: readonly ReviewPreviewRow[], filter: ReviewPreviewFilter): ReviewPreviewRow[] {
  return filter === "all" ? [...rows] : rows.filter((row) => row.action === filter);
}

/** One offer the write is asked to review, with what the preview showed for it. */
export interface ReviewRequest {
  offerId: string;
  strategyId: string;
  /** `update` with the price shown, or `keep`. */
  expected: { action: "update"; price: string } | { action: "keep" };
}

/** What *Update N prices · mark M reviewed* writes: the ticked rows that update or keep. */
export function reviewPreviewRequests(rows: readonly ReviewPreviewRow[], unticked: ReadonlySet<string>): ReviewRequest[] {
  return rows.flatMap((row): ReviewRequest[] => {
    if (unticked.has(row.offerId) || row.strategyId === null) return [];
    if (row.action === "update" && row.price !== null) {
      return [{ offerId: row.offerId, strategyId: row.strategyId, expected: { action: "update", price: row.price } }];
    }
    if (row.action === "keep") return [{ offerId: row.offerId, strategyId: row.strategyId, expected: { action: "keep" } }];
    return [];
  });
}

/** Which strategy reviews an offer (the owner's B, 2026-12-12): the one forced by the picker, else
 *  the one that set its price while it still exists, else the collection's default. */
export function reviewStrategyFor(
  forced: string | null,
  own: string | null,
  available: ReadonlySet<string>,
  defaultId: string | null
): string | null {
  if (forced) return forced;
  if (own && available.has(own)) return own;
  return defaultId;
}

/** The *Result* filter (#3095; the owner, 2026-12-12: "filtrowanie też tam będzie pomocne"): each
 *  distinct Result line with how many offers have it, in the order the rows first show it. */
export function reviewResultCounts(rows: readonly ReviewPreviewRow[]): { result: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.result, (counts.get(row.result) ?? 0) + 1);
  return [...counts].map(([result, count]) => ({ result, count }));
}

/** Which way a price moves, for the *Change* filter (#3095): `down` and `up` only for a new price. */
export type ReviewChangeFilter = "any" | "down" | "up";

export const REVIEW_CHANGE_FILTER_LABEL: Record<ReviewChangeFilter, string> = {
  any: "Any change",
  down: "Price goes down",
  up: "Price goes up",
};

/** The rows the dialog's narrowings keep: the segment, the rule, the Result line and the direction. */
export function narrowReviewPreview(
  rows: readonly ReviewPreviewRow[],
  narrow: { filter: ReviewPreviewFilter; rule: number | null; result: string | null; change: ReviewChangeFilter }
): ReviewPreviewRow[] {
  return filterReviewPreview(rows, narrow.filter).filter(
    (row) =>
      (narrow.rule === null || row.decision?.number === narrow.rule) &&
      (narrow.result === null || row.result === narrow.result) &&
      (narrow.change === "any" ||
        (row.changePct !== null && (narrow.change === "down" ? row.changePct < 0 : row.changePct > 0)))
  );
}
