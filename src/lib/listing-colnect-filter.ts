import type { ColnectPricingState } from "./pricing-strategy";

/**
 * The Listing screen's **Colnect price** filter (#3041, the owner 2026-12-12: "filtrowanie według
 * warunków cen colnect"). Its values are the Colnect states a pricing strategy already reads
 * (`colnectPricingFacts`), so what the filter calls *no offers* is exactly what a rule asking *no
 * offers* sees — and what the row's Colnect column shows. `not-colnect` is no value: the filter only
 * ever holds offers on Colnect. `lowest-outlier` (#3039) holds the offers whose row shows the yellow
 * *lowest is an outlier* chip — a stamp's lowest below half of the median of its other offers.
 */
export type ListingColnectFilter = Exclude<ColnectPricingState, "not-colnect"> | "lowest-outlier";

/** What the filter knows of one offer: its Colnect state, and whether its lowest is an outlier. */
export interface ListingColnectFacts {
  state: ColnectPricingState;
  outlier: boolean;
}

/** The values in the order the dropdown lists them: the reads' answers first, then the gaps. */
export const LISTING_COLNECT_FILTERS: readonly { value: ListingColnectFilter; label: string }[] = [
  { value: "not-read", label: "Not read yet" },
  { value: "no-offers", label: "No offers" },
  { value: "some-stamps", label: "Offers for some stamps only" },
  { value: "every-stamp", label: "Offers for every stamp" },
  { value: "lowest-outlier", label: "Lowest is an outlier" },
  { value: "not-linked", label: "A stamp not linked" },
  { value: "variant-unknown", label: "Variant not known yet" },
  { value: "unclear", label: "Condition has no single grade" },
];

/** The filter value an address names, or undefined for anything else. */
export function readListingColnectFilter(raw: string | null | undefined): ListingColnectFilter | undefined {
  return LISTING_COLNECT_FILTERS.find((f) => f.value === raw)?.value;
}

/** The offers of `states` (id → what is known of its Colnect price) the filter keeps, in the order
 *  given. */
export function offersInColnectState(
  states: ReadonlyMap<string, ListingColnectFacts>,
  filter: ListingColnectFilter
): string[] {
  return [...states]
    .filter(([, facts]) => (filter === "lowest-outlier" ? facts.outlier : facts.state === filter))
    .map(([id]) => id);
}
