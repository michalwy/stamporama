/**
 * What an offer's Items card (#423/#669) counts as still missing from its rows.
 *
 * Two gaps, in the card heading's own two words: a stamp with no catalogue entry behind it, and a
 * `stamp × condition` with no catalog value. The rule lives here rather than inline in the card so it
 * is pure arithmetic a unit test can reach, and so the `+ CV all` chip and anything else that counts
 * the same rows cannot disagree about it.
 *
 * The parameter types are structural subsets of `OfferPlatformItem` and of the copy rows the offer
 * screen holds, so this module imports nothing: it is pure arithmetic over two lists, and a lib
 * module with no imports cannot take part in a cycle.
 */

import type { CatalogPriceMark } from "./catalog-price-mark";
import { isMissingCatalogPrice } from "./valuation";

/** The part of an `OfferPlatformItem` the gap rule reads. */
export interface GapItem {
  stampId: string;
  /** Null for a piece's row (#2383): its value is its stamps' prices, never a `stamp × condition`. */
  conditionId: string | null;
  /** The platform's catalogue page for whatever this row stands under — null when unmatched. */
  catalogUrl: string | null;
  /** Set where the row's operative figure belongs to a variant tree that carries no price (#617). */
  unpricedVariantStampId: string | null;
}

/** The part of a copy row the gap rule reads. */
export interface GapCopy {
  stampId: string;
  conditionId: string | null;
  value: { unpriced: boolean; mark: CatalogPriceMark | null };
}

export interface ListingItemGaps {
  /** Rows whose entry was never matched to the platform's catalogue (#247). */
  unlinked: number;
  /** Rows with no catalog value recorded for their `stamp × condition` (#720) — not counting one the
   *  catalogue gives no price for (#1615), which has nothing to record. */
  unpriced: number;
}

/**
 * The two gaps across an offer's item rows.
 *
 * A row is `stamp × condition`, which is exactly what a catalog value is recorded against, so the
 * copies are consulted on that key. A row whose value would come from a **variant tree** that
 * carries no price of its own (#617) is not counted as unpriced: pricing the umbrella there does
 * not close anything, the rollup reading the variants instead, and the item card marks that row with
 * the variant price grid rather than with `+ CV`.
 */
export function listingItemGaps(items: GapItem[], copies: GapCopy[]): ListingItemGaps {
  const unpricedKeys = new Set<string>();
  for (const copy of copies) {
    // A piece has no condition (#2383) and no catalog value of its own to record: never a `+ CV`.
    if (copy.conditionId === null) continue;
    if (isMissingCatalogPrice(copy.value)) unpricedKeys.add(`${copy.stampId}|${copy.conditionId}`);
  }
  let unlinked = 0;
  let unpriced = 0;
  for (const item of items) {
    if (!item.catalogUrl) unlinked++;
    if (!item.unpricedVariantStampId && unpricedKeys.has(`${item.stampId}|${item.conditionId}`)) {
      unpriced++;
    }
  }
  return { unlinked, unpriced };
}

/**
 * The order the Items window draws its rows in (#3076): every row **not matched** on the platform's
 * catalogue first, then the rest, each part in the order it came. The unmatched rows are the work
 * left in the offer — they carry the amber Search / Link / Enter ID — and on an offer of a dozen
 * stamps they were scattered down the list between rows that needed nothing. Stable, so the server's
 * own order holds within each part and a row that gets matched moves down once rather than jumping
 * about.
 */
export function itemRowOrder<T extends Pick<GapItem, "catalogUrl">>(items: readonly T[]): T[] {
  return [...items.filter((i) => !i.catalogUrl), ...items.filter((i) => i.catalogUrl)];
}
