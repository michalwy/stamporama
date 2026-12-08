import { foldForSearch } from "./fold-for-search";
import { formatEntityNo } from "./quick-jump";
import { isSaleCancelled, isSaleSent } from "./sale-status";
import type { StoredSaleApiReview } from "./sale-review";

/**
 * Merging one sale into another (#2041) — the pure half: which two sales can be merged, and what
 * the merged sale's amounts are.
 *
 * Two sales become one when they were made by mistake for the same buyer, or when one buyer bid
 * from two accounts and asked for everything to go together. One sale **remains** — its buyer, date,
 * order number, transaction link, shipping option and status — and the other is deleted once every
 * sold set and packing supply has moved to it. The collector chooses, for each amount, whether the
 * merged sale takes the remaining sale's, the other's, or their sum (settled 2026-10-18).
 *
 * Amounts travel as 2-dp strings (or null for *not recorded*), the form every read model gives them,
 * and are summed in cents so no float creeps into a stored figure.
 */

/** Whose figure the merged sale takes for one amount. */
export type SaleMergePick = "remaining" | "other" | "sum";

export const SALE_MERGE_PICKS: readonly SaleMergePick[] = ["remaining", "other", "sum"];

export function isSaleMergePick(value: unknown): value is SaleMergePick {
  return typeof value === "string" && (SALE_MERGE_PICKS as readonly string[]).includes(value);
}

/** The three amounts the merge dialog asks about. */
export interface SaleMergeChoices {
  /** Buyer handling, or the total the buyer paid where that is the sale's anchor (#205). */
  buyer: SaleMergePick;
  commission: SaleMergePick;
  /** The postage (`shippingCost`), with its currency and frozen rate (#206). */
  postage: SaleMergePick;
}

/** One sale as the merge reads it. */
export interface SaleMergeSide {
  saleNo: number;
  platformId: string;
  currency: string;
  status: string;
  /** The sum of its line prices. */
  gross: string;
  buyerHandling: string | null;
  buyerPaidTotal: string | null;
  /** The currency the total was paid in when not the sale's (#2888), else null. */
  buyerPaidCurrency: string | null;
  /** Its frozen base rate, at full precision; null with no currency of its own or no rate. */
  buyerPaidFxRateToBase: string | null;
  commission: string | null;
  shippingCost: string | null;
  shippingCurrency: string | null;
  shippingFxRateToBase: string | null;
}

/** The stored amounts of the merged sale — what the remaining sale's row is written with. */
export interface MergedSaleAmounts {
  buyerHandling: string | null;
  buyerPaidTotal: string | null;
  buyerPaidCurrency: string | null;
  buyerPaidFxRateToBase: string | null;
  commission: string | null;
  shippingCost: string | null;
  shippingCurrency: string | null;
  shippingFxRateToBase: string | null;
}

const cents = (v: string): number => Math.round(Number(v) * 100);
const fromCents = (c: number): string => (c / 100).toFixed(2);
const sumOf = (...values: (string | null)[]): string | null => {
  const present = values.filter((v): v is string => v != null);
  return present.length === 0 ? null : fromCents(present.reduce((s, v) => s + cents(v), 0));
};

/**
 * Why sale `b` cannot be merged with sale `a`, or null when it can: **the same platform, the same
 * currency, and neither sent yet** — a sale already *Sent* or *Delivered* is a parcel gone, and two
 * of those are two parcels, not one. Every line of a sale is in its currency and on its platform, so
 * the two are what keeps the moved lines true.
 */
export function saleMergeRefusal(
  a: Pick<SaleMergeSide, "saleNo" | "platformId" | "currency" | "status">,
  b: Pick<SaleMergeSide, "saleNo" | "platformId" | "currency" | "status">
): string | null {
  if (a.saleNo === b.saleNo) return "A sale cannot be merged with itself.";
  if (a.platformId !== b.platformId) return "Only sales on the same platform can be merged.";
  if (a.currency !== b.currency) return "Only sales in the same currency can be merged.";
  for (const side of [a, b]) {
    if (isSaleCancelled(side.status)) {
      return `Sale ${formatEntityNo(side.saleNo)} is cancelled — a cancelled sale cannot be merged.`;
    }
    if (isSaleSent(side.status)) {
      return `Sale ${formatEntityNo(side.saleNo)} has already been sent — a sent sale cannot be merged.`;
    }
  }
  return null;
}

/**
 * Why the two postages cannot be summed, or null when they can. Postage is paid in a currency of its
 * own (#206), and two amounts in two currencies have no sum to store — the merged sale takes one of
 * them instead. A sale with no postage recorded sums with anything.
 */
export function postageSumRefusal(
  a: Pick<SaleMergeSide, "shippingCost" | "shippingCurrency">,
  b: Pick<SaleMergeSide, "shippingCost" | "shippingCurrency">
): string | null {
  if (a.shippingCost == null || b.shippingCost == null) return null;
  if (a.shippingCurrency === b.shippingCurrency) return null;
  return `The postages are in ${a.shippingCurrency} and ${b.shippingCurrency} — take one of them.`;
}

/** The currency what the buyer paid on one sale is in: the total's own (#2888), else the sale's. */
function buyerPaidCurrencyOf(side: SaleMergeSide): string {
  return (side.buyerPaidTotal != null ? side.buyerPaidCurrency : null) ?? side.currency;
}

/**
 * Why the two buyer sides cannot be summed, or null when they can (#2888). A total paid in another
 * currency than the sale's sums only with a total paid in that same currency — two amounts in two
 * currencies have no sum to store — so the merged sale takes one of them instead.
 */
export function buyerSumRefusal(
  a: Pick<SaleMergeSide, "currency" | "buyerPaidTotal" | "buyerPaidCurrency">,
  b: Pick<SaleMergeSide, "currency" | "buyerPaidTotal" | "buyerPaidCurrency">
): string | null {
  const ca = buyerPaidCurrencyOf(a as SaleMergeSide);
  const cb = buyerPaidCurrencyOf(b as SaleMergeSide);
  if (ca === cb) return null;
  return `What the buyers paid is in ${ca} and ${cb} — take one of them.`;
}

/** What the buyer paid on one sale: the total where that is the anchor, else gross + handling. */
function buyerPaid(side: SaleMergeSide): string {
  return side.buyerPaidTotal ?? fromCents(cents(side.gross) + cents(side.buyerHandling ?? "0"));
}

/**
 * The merged sale's stored amounts, one choice per amount.
 *
 * - **Buyer side.** Taking one sale's takes its anchor as it stands — a handling stays a handling and
 *   a total paid stays a total, so *the first sale's total* is a buyer who paid once for everything.
 *   The sum adds handlings while neither sale is anchored on a total; once either is, it is the sum of
 *   what each buyer paid (a handling-anchored sale paying its gross plus its handling), stored as the
 *   total. Neither sale recorded → nothing recorded.
 * - **Commission** — one or the other, or the sum of those recorded.
 * - **Postage** — one sale's cost with its currency and the rate frozen for it, or the sum in their
 *   shared currency at the remaining sale's rate. Throws when the sum is asked of two currencies:
 *   {@link postageSumRefusal} is the check to run first.
 */
export function mergedSaleAmounts(
  remaining: SaleMergeSide,
  other: SaleMergeSide,
  choices: SaleMergeChoices
): MergedSaleAmounts {
  const pick = (choice: SaleMergePick) => (choice === "other" ? other : remaining);

  let buyerHandling: string | null;
  let buyerPaidTotal: string | null;
  let buyerPaidCurrency: string | null = null;
  let buyerPaidFxRateToBase: string | null = null;
  if (choices.buyer !== "sum") {
    const side = pick(choices.buyer);
    buyerHandling = side.buyerPaidTotal == null ? side.buyerHandling : null;
    buyerPaidTotal = side.buyerPaidTotal;
    if (side.buyerPaidTotal != null) {
      buyerPaidCurrency = side.buyerPaidCurrency;
      buyerPaidFxRateToBase = side.buyerPaidFxRateToBase;
    }
  } else if (remaining.buyerPaidTotal == null && other.buyerPaidTotal == null) {
    buyerHandling = sumOf(remaining.buyerHandling, other.buyerHandling);
    buyerPaidTotal = null;
  } else {
    const refusal = buyerSumRefusal(remaining, other);
    if (refusal) throw new Error(refusal);
    buyerHandling = null;
    buyerPaidTotal = sumOf(buyerPaid(remaining), buyerPaid(other));
    // One currency on both sides by now; the remaining sale's rate, as the postage sum takes it.
    const anchor = remaining.buyerPaidTotal != null ? remaining : other;
    buyerPaidCurrency = anchor.buyerPaidCurrency;
    buyerPaidFxRateToBase =
      buyerPaidCurrency == null
        ? null
        : (remaining.buyerPaidFxRateToBase ?? other.buyerPaidFxRateToBase);
  }

  const commission =
    choices.commission === "sum"
      ? sumOf(remaining.commission, other.commission)
      : pick(choices.commission).commission;

  let postage: Pick<MergedSaleAmounts, "shippingCost" | "shippingCurrency" | "shippingFxRateToBase">;
  if (choices.postage !== "sum") {
    const side = pick(choices.postage);
    postage = {
      shippingCost: side.shippingCost,
      shippingCurrency: side.shippingCost == null ? null : side.shippingCurrency,
      shippingFxRateToBase: side.shippingCost == null ? null : side.shippingFxRateToBase,
    };
  } else {
    const refusal = postageSumRefusal(remaining, other);
    if (refusal) throw new Error(refusal);
    // One recorded: it is the sum, with its own currency and rate. Both: one currency, and the
    // remaining sale's rate — the sale whose date the merged one keeps.
    const anchor = remaining.shippingCost != null ? remaining : other;
    const cost = sumOf(remaining.shippingCost, other.shippingCost);
    postage = {
      shippingCost: cost,
      shippingCurrency: cost == null ? null : anchor.shippingCurrency,
      shippingFxRateToBase:
        cost == null ? null : (anchor.shippingFxRateToBase ?? remaining.shippingFxRateToBase ?? other.shippingFxRateToBase),
    };
  }

  return { buyerHandling, buyerPaidTotal, buyerPaidCurrency, buyerPaidFxRateToBase, commission, ...postage };
}

/** The merged sale as the dialog previews it, before anything changes. */
export interface MergedSalePreview extends MergedSaleAmounts {
  /** Both sales' line prices together. */
  gross: string;
  /** The handling the merged sale works with — the stored one, or derived from the total (#205).
   * Null for a total paid in another currency (#2888): the sale screen derives it, at its rates. */
  effectiveHandling: string | null;
  /** The total paid is below the merged sale's gross — the sale screen's own warning. */
  totalBelowGross: boolean;
  /** What the buyer pays in all: gross plus handling — or the total paid in another currency. */
  buyerTotal: string;
  /** {@link buyerTotal}'s currency when it is not the sale's (#2888), else null. */
  buyerTotalCurrency: string | null;
}

/** {@link mergedSaleAmounts} with the figures the dialog shows beside them. */
export function mergedSalePreview(
  remaining: SaleMergeSide,
  other: SaleMergeSide,
  choices: SaleMergeChoices
): MergedSalePreview {
  const amounts = mergedSaleAmounts(remaining, other, choices);
  const grossCents = cents(remaining.gross) + cents(other.gross);
  if (amounts.buyerPaidTotal != null && amounts.buyerPaidCurrency != null) {
    return {
      ...amounts,
      gross: fromCents(grossCents),
      effectiveHandling: null,
      totalBelowGross: false,
      buyerTotal: amounts.buyerPaidTotal,
      buyerTotalCurrency: amounts.buyerPaidCurrency,
    };
  }
  let handlingCents: number;
  let totalBelowGross = false;
  if (amounts.buyerPaidTotal != null) {
    const derived = cents(amounts.buyerPaidTotal) - grossCents;
    handlingCents = Math.max(0, derived);
    totalBelowGross = derived < 0;
  } else {
    handlingCents = cents(amounts.buyerHandling ?? "0");
  }
  return {
    ...amounts,
    gross: fromCents(grossCents),
    effectiveHandling: fromCents(handlingCents),
    totalBelowGross,
    buyerTotal: fromCents(grossCents + handlingCents),
    buyerTotalCurrency: null,
  };
}

/**
 * The remaining sale's *to review* marker (#1948) after the merge. A sale the agent API wrote and the
 * collector has not confirmed **makes the merged sale *to review* too** — what it wrote is now on the
 * merged sale, and merging is not reviewing it (settled for #2041). Its actions follow, after a line
 * naming the merge, so the hint still says what the agent did; *recorded* stays the remaining sale's
 * own, since the agent did not record the sale that remains.
 *
 * Nothing here clears a marker: an unmarked other sale leaves the remaining one as it was.
 */
export function mergedSaleApiReview(
  remaining: StoredSaleApiReview,
  other: StoredSaleApiReview & { saleNo: number }
): StoredSaleApiReview {
  if (other.apiReviewAt === null) {
    return {
      apiReviewAt: remaining.apiReviewAt,
      apiReviewCreated: remaining.apiReviewCreated,
      apiReviewActions: [...remaining.apiReviewActions],
    };
  }
  const marked = remaining.apiReviewAt !== null;
  const actions = marked ? [...remaining.apiReviewActions] : [];
  const merged = other.apiReviewCreated
    ? `merged in sale ${formatEntityNo(other.saleNo)}, recorded through the agent API`
    : `merged in sale ${formatEntityNo(other.saleNo)}`;
  for (const action of [merged, ...other.apiReviewActions]) {
    if (!actions.includes(action)) actions.push(action);
  }
  const at =
    marked && remaining.apiReviewAt!.getTime() > other.apiReviewAt.getTime()
      ? remaining.apiReviewAt!
      : other.apiReviewAt;
  return {
    apiReviewAt: at,
    apiReviewCreated: marked && remaining.apiReviewCreated,
    apiReviewActions: actions,
  };
}

/** A candidate sale as the merge dialog's table finds and groups it (#2565). */
export interface SaleMergeListing {
  saleNo: number;
  buyerId: string | null;
  buyerName: string | null;
  externalRef: string | null;
}

/**
 * Does a candidate match the merge dialog's search box (#2565): its **buyer**, its **sale number**
 * (with or without the leading `#`) or its **order number** contains what is typed — case and
 * diacritics folded. An empty search matches every candidate.
 */
export function matchesSaleMergeSearch(candidate: SaleMergeListing, search: string): boolean {
  const q = foldForSearch(search.trim());
  if (q === "") return true;
  const number = q.startsWith("#") ? q.slice(1) : q;
  return (
    (candidate.buyerName != null && foldForSearch(candidate.buyerName).includes(q)) ||
    (number !== "" && String(candidate.saleNo).includes(number)) ||
    (candidate.externalRef != null && foldForSearch(candidate.externalRef).includes(q))
  );
}

/**
 * The merge dialog's two groups (#2565): the candidates **to this sale's buyer** first, then those
 * to **other buyers** — each in the order given (the candidates come newest first), narrowed by
 * {@link matchesSaleMergeSearch}. A sale with no buyer has no *same buyer*: everything is *other*.
 */
export function saleMergeCandidateGroups<T extends SaleMergeListing>(
  sale: Pick<SaleMergeListing, "buyerId">,
  candidates: readonly T[],
  search: string
): { sameBuyer: T[]; otherBuyers: T[] } {
  const sameBuyer: T[] = [];
  const otherBuyers: T[] = [];
  for (const candidate of candidates) {
    if (!matchesSaleMergeSearch(candidate, search)) continue;
    if (sale.buyerId !== null && candidate.buyerId === sale.buyerId) sameBuyer.push(candidate);
    else otherBuyers.push(candidate);
  }
  return { sameBuyer, otherBuyers };
}
