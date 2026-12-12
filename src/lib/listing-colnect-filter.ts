import type { ColnectPricingState } from "./pricing-strategy";

/**
 * The Listing screen's **Colnect price** filter (#3041, the owner 2026-12-12: "filtrowanie według
 * warunków cen colnect"). Its values are the Colnect states a pricing strategy already reads
 * (`colnectPricingFacts`), so what the filter calls *no offers* is exactly what a rule asking *no
 * offers* sees — and what the row's Colnect column shows. `not-colnect` is no value: the filter only
 * ever holds offers on Colnect. `lowest-outlier` (#3039) holds the offers whose row shows the yellow
 * *lowest is an outlier* chip — a stamp's lowest below half of the median of its other offers — and
 * `lowest-set-like` (#3085) those with the *may be a set* chip.
 *
 * `no-warnings` and `any-warning` (#3086, the owner 2026-12-12: a value meaning "Colnect price — all
 * OK", so pricing is applied in bulk to those and the rest checked by hand) split the read offers by
 * their chips: *no warnings* is a read market — no offers, some stamps or every stamp, which a strategy
 * has rules for — with no unsettled yellow chip on any stamp; *any warning* is an offer with one. A
 * chip settled on the row (Leave out / Keep) moves the offer from the second to the first.
 */
export type ListingColnectFilter =
  | Exclude<ColnectPricingState, "not-colnect">
  | "lowest-outlier"
  | "lowest-set-like"
  | "no-warnings"
  | "any-warning";

/** What the filter knows of one offer: its Colnect state, and which unsettled chips its lowest has. */
export interface ListingColnectFacts {
  state: ColnectPricingState;
  outlier: boolean;
  /** Some stamp's lowest may be a whole set listed as one stamp (#3085). */
  setLike?: boolean;
}

/** The values in the order the dropdown lists them: all clear or not first, the reads' answers, the
 *  chips, then the gaps. */
export const LISTING_COLNECT_FILTERS: readonly { value: ListingColnectFilter; label: string }[] = [
  { value: "no-warnings", label: "No warnings" },
  { value: "any-warning", label: "Any warning" },
  { value: "not-read", label: "Not read yet" },
  { value: "no-offers", label: "No offers" },
  { value: "some-stamps", label: "Offers for some stamps only" },
  { value: "every-stamp", label: "Offers for every stamp" },
  { value: "lowest-outlier", label: "Lowest is an outlier" },
  { value: "lowest-set-like", label: "Lowest may be a set" },
  { value: "not-linked", label: "A stamp not linked" },
  { value: "variant-unknown", label: "Variant not known yet" },
  { value: "unclear", label: "Condition has no single grade" },
];

/** The filter value an address names, or undefined for anything else. */
export function readListingColnectFilter(raw: string | null | undefined): ListingColnectFilter | undefined {
  return LISTING_COLNECT_FILTERS.find((f) => f.value === raw)?.value;
}

/** The states in which the market was read and answered — what a strategy can price from. */
const READ_STATES: readonly ColnectPricingState[] = ["no-offers", "some-stamps", "every-stamp"];

/** Whether an offer carries a yellow chip still to settle. */
function hasWarning(facts: ListingColnectFacts): boolean {
  return facts.outlier || facts.setLike === true;
}

function matches(facts: ListingColnectFacts, filter: ListingColnectFilter): boolean {
  switch (filter) {
    case "lowest-outlier":
      return facts.outlier;
    case "lowest-set-like":
      return facts.setLike === true;
    case "no-warnings":
      return READ_STATES.includes(facts.state) && !hasWarning(facts);
    case "any-warning":
      return hasWarning(facts);
    default:
      return facts.state === filter;
  }
}

/** The offers of `states` (id → what is known of its Colnect price) the filter keeps, in the order
 *  given. */
export function offersInColnectState(
  states: ReadonlyMap<string, ListingColnectFacts>,
  filter: ListingColnectFilter
): string[] {
  return [...states].filter(([, facts]) => matches(facts, filter)).map(([id]) => id);
}
