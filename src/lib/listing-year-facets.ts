// The Listing screen's year rail (#2814): how many offers each year would show, counted the way the
// year filter matches — an offer is of a year only when **every** copy's stamp is (#2811), so one whose
// copies span years counts under none and the facets never promise more than a click delivers. Oldest
// first, "No year" last (#703), the shared year panel's shape.

export interface ListingYearFacet {
  /** null is the "No year" bucket. */
  year: number | null;
  count: number;
}

/** Each offer as the years of its copies' stamps, one entry per copy. An offer with no copies has
 *  no year and is counted nowhere, as the filter matches it nowhere. */
export function listingYearFacets(offers: readonly (readonly (number | null)[])[]): ListingYearFacet[] {
  const counts = new Map<number | null, number>();
  for (const years of offers) {
    if (years.length === 0) continue;
    const first = years[0];
    if (years.some((y) => y !== first)) continue;
    counts.set(first, (counts.get(first) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([year, count]) => ({ year, count }))
    .sort((a, b) => (a.year === null ? 1 : b.year === null ? -1 : a.year - b.year));
}
