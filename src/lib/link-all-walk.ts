// The Listing screen's **Link all** walk (#2820): the unlinked stamps of one or more offers, handed to
// the Assistant one Colnect search at a time, without the offer's Items window open.
//
// The pure half: what a row adds to the walk, and what the strip says about it. The page half — the
// match node, the doorbell, the fetch of an offer's items — is `use-link-all-walk.ts`.

/** One stamp waiting to be matched. */
export interface LinkWalkStamp {
  /** The stamp the match is written to (#1380) — a variant for a row standing under one. What the
   *  walk deduplicates on: two offers holding the same stamp need it linked once. */
  stampId: string;
  offerId: string;
  offerNo: number;
  /** The search the Assistant opens. */
  url: string;
  /** What the strip names — the catalogue entry the search was built from. */
  label: string;
}

/** The parts of an offer's Items row the walk reads (`OfferPlatformItem`). */
export interface LinkWalkItem {
  stampId: string;
  label: string;
  catalogNumbers: string[];
  searchUrl: string | null;
  catalogItemVariant: string | null;
  matchStampId: string | null;
}

/**
 * The stamps an offer adds to the walk: its rows without an item-ID (those carry a search), named
 * and handed over exactly as the Items card's own walk hands them over, minus any stamp the walk
 * already holds or has open.
 */
export function linkWalkStamps(
  offer: { id: string; offerNo: number },
  items: LinkWalkItem[],
  already: Iterable<string>
): LinkWalkStamp[] {
  const seen = new Set(already);
  const out: LinkWalkStamp[] = [];
  for (const item of items) {
    if (!item.searchUrl) continue;
    const stampId = item.matchStampId ?? item.stampId;
    if (seen.has(stampId)) continue;
    seen.add(stampId);
    out.push({
      stampId,
      offerId: offer.id,
      offerNo: offer.offerNo,
      url: item.searchUrl,
      label: item.catalogItemVariant ?? item.catalogNumbers[0] ?? item.label,
    });
  }
  return out;
}

/** The strip's count: "3 waiting · 2 linked · 1 skipped", the zero parts left out. */
export function linkWalkSummary(waiting: number, linked: number, skipped: number): string {
  return [
    waiting > 0 ? `${waiting} waiting` : null,
    linked > 0 ? `${linked} linked` : null,
    skipped > 0 ? `${skipped} skipped` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
