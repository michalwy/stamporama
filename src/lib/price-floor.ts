// The platform's floor for a bulk *Use … price* (#2826, the owner on 2026-12-06: neither the
// estimated value nor the cost may set a price below the platform's minimum).

/** A figure raised to the platform's minimum price: never under `minimum` where one is set. Both are
 *  two-decimal strings in the offer's currency — an offer takes its platform's currency (#196). */
export function atLeastMinimum(figure: string, minimum: string | null): { price: string; raised: boolean } {
  if (minimum === null || !(Number(minimum) > Number(figure))) return { price: figure, raised: false };
  return { price: Number(minimum).toFixed(2), raised: true };
}
