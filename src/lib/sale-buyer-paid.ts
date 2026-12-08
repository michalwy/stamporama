// **The total the buyer paid, in the currency it was paid in** (#2888). Pure — no Prisma, no
// `server-only` — so the server reads, the merge rules and the sale screen share one rule.
//
// A sale's amounts are in its transaction currency (ADR-0012), but the buyer's money does not have
// to be: an offer priced in EUR on Colnect is often paid by a transfer in PLN. `Sale.buyerPaidTotal`
// is then stored as it arrived, with `buyerPaidCurrency` and that currency's base rate frozen when
// it was saved (`buyerPaidFxRateToBase`, the pattern *My shipping* uses, #206). A null currency is
// the sale's own — every sale recorded before #2888 reads that way.
//
// Two figures are derived from it:
//
//   in base       the payment converted straight to the base currency at its own rate — exact when
//                 it was paid in the base currency, which is what the net proceeds rest on;
//   in the sale   the payment converted to the sale's currency through the two frozen rates, so
//                 handling can still be derived as total − gross (#205). An approximation whenever
//                 the currencies differ, and the screen says so.

/** A rate or an amount as the database hands it over (a Prisma `Decimal`), or as a number or string. */
type Amount = { toString(): string } | number | string | null | undefined;

/** The columns of a sale the buyer-paid figures are computed from. */
export interface BuyerPaidSale {
  /** The sale's transaction currency. */
  currency: string;
  /** The sale currency's frozen base rate; null when it is the base or no rate is known. */
  fxRateToBase: Amount;
  buyerPaidTotal: Amount;
  /** Null = the sale's own currency. */
  buyerPaidCurrency?: string | null;
  buyerPaidFxRateToBase?: Amount;
}

function numberOf(value: Amount): number | null {
  if (value == null) return null;
  const n = Number(typeof value === "number" ? value : value.toString());
  return Number.isFinite(n) ? n : null;
}

/** The currency the total was paid in: its own, or the sale's. */
export function buyerPaidCurrencyOf(sale: Pick<BuyerPaidSale, "currency" | "buyerPaidCurrency">): string {
  return sale.buyerPaidCurrency ?? sale.currency;
}

/** Whether the total was paid in a currency other than the sale's. */
export function buyerPaidInOtherCurrency(
  sale: Pick<BuyerPaidSale, "currency" | "buyerPaidCurrency" | "buyerPaidTotal">
): boolean {
  return sale.buyerPaidTotal != null && buyerPaidCurrencyOf(sale) !== sale.currency;
}

/**
 * The column value to store for a total paid in `currency` on a sale in `saleCurrency`: null when it
 * is the sale's own (or unnamed), so a sale says "the sale's currency" one way only.
 */
export function storedBuyerPaidCurrency(
  currency: string | null | undefined,
  saleCurrency: string
): string | null {
  const trimmed = currency?.trim().toUpperCase();
  return !trimmed || trimmed === saleCurrency ? null : trimmed;
}

/**
 * The total paid in the base currency, unrounded: the amount itself when it was paid in the base,
 * else converted at its own frozen rate. Null when no total is recorded or no rate is known.
 */
export function buyerPaidInBase(sale: BuyerPaidSale, baseCurrency: string): number | null {
  const total = numberOf(sale.buyerPaidTotal);
  if (total == null) return null;
  const currency = buyerPaidCurrencyOf(sale);
  if (currency === baseCurrency) return total;
  // Paid in the sale's own currency: the sale's rate is the one frozen for it.
  const rate = numberOf(currency === sale.currency ? sale.fxRateToBase : sale.buyerPaidFxRateToBase);
  return rate == null ? null : total * rate;
}

/**
 * The total paid in the sale's currency, unrounded — what handling (total − gross) is derived from
 * (#205). The amount itself when it was paid in the sale's currency; otherwise converted through the
 * base at the two frozen rates. Null when no total is recorded or a rate it needs is missing.
 */
export function buyerPaidInSaleCurrency(sale: BuyerPaidSale, baseCurrency: string): number | null {
  const total = numberOf(sale.buyerPaidTotal);
  if (total == null) return null;
  if (buyerPaidCurrencyOf(sale) === sale.currency) return total;
  const inBase = buyerPaidInBase(sale, baseCurrency);
  if (inBase == null) return null;
  if (sale.currency === baseCurrency) return inBase;
  const saleRate = numberOf(sale.fxRateToBase);
  return saleRate == null || saleRate === 0 ? null : inBase / saleRate;
}

/**
 * Whether a total paid in another currency cannot be converted — a rate it needs is missing — so no
 * handling can be derived from it and no base figure exists for the sale.
 */
export function buyerPaidRateMissing(sale: BuyerPaidSale, baseCurrency: string): boolean {
  return buyerPaidInOtherCurrency(sale) && buyerPaidInSaleCurrency(sale, baseCurrency) == null;
}
