// Pure Colnect URL helpers (no Prisma, no server imports) so the UI can link out to a
// stamp's Colnect page and `test:unit` can cover the formatting.
//
// A stamp's Colnect Marketplace item-ID is stored on `Stamp.colnectId` (#247) — a plain
// external identifier, not a catalog number. Colnect's canonical stamp URL carries a
// slug after the ID (`/en/stamps/stamp/1133075-X-Poland`), but the ID alone resolves:
// Colnect redirects `/en/stamps/stamp/<ID>` to the full slug. We only store the ID, so
// the ID-only form is what we link to.

const COLNECT_STAMP_BASE = "https://colnect.com/en/stamps/stamp/";

/**
 * The Colnect page URL for a stored item-ID (#290), or null when the ID is missing or
 * blank — callers use the null to skip the link entirely.
 */
export function colnectStampUrl(colnectId: string | null | undefined): string | null {
  const id = colnectId?.trim();
  if (!id) return null;
  return `${COLNECT_STAMP_BASE}${encodeURIComponent(id)}`;
}

// ── What the market is asking (#423) ─────────────────────────────────────────
//
// The catalog page says what a stamp *is*; the marketplace search says what people are asking for it
// right now, which is the other half of pricing a listing. Colnect states both in the path: the item
// and the **condition**, the latter by its own slug (`mint_never_hinged`) rather than by the numeric
// option its sale form submits — hence `ColnectGrade.marketSlug` beside `value`.
//
// Sorted by price, **ascending**. What a copy will actually sell for is set by the cheapest listings
// of the same stamp in the same grade — those are the offers a buyer sees first and the price this
// listing has to sit against, so the list opens on them rather than on the optimistic tail.

const COLNECT_MARKET_BASE = "https://colnect.com/en/market/list/category/stamps";

/**
 * The Colnect marketplace search for one item in one condition (#423), or null when either is
 * missing — an unmatched stamp (#247) or an unmapped condition (#404). Null rather than a
 * condition-less search: a price for "any grade" is not the figure being judged, and a link that
 * quietly answers a different question is worse than no link.
 */
export function colnectMarketUrl(
  colnectId: string | null | undefined,
  conditionSlug: string | null | undefined
): string | null {
  const id = colnectId?.trim();
  const slug = conditionSlug?.trim();
  if (!id || !slug) return null;
  return (
    `${COLNECT_MARKET_BASE}/condition/${encodeURIComponent(slug)}` +
    `/item/${encodeURIComponent(id)}/sort_order/ascending/sort/by_price`
  );
}

// ── Searching for a stamp we have not matched ────────────────────────────────
//
// An unmatched stamp (#247) has no item-ID and therefore no page and no market search of its own —
// but the collector still has to find it, and Colnect can be asked by catalog number. So a row that
// cannot link *to* the stamp links to the search that finds it, which is also the first step of
// recording the ID that would make the real links appear.
//
// The address is Colnect's **catalog-code list** (`/en/stamps/list/catalog_code/<code>`) rather than
// its site-wide search box: the question here is always "which stamp carries this number", which is
// the one question that page answers, and it answers it with the ordinary stamp-list cards the
// Assistant's matcher already reads (`div.pl-it`) instead of the search page's own result shape.
//
// The query is the catalog number as `catalogSearchValue` gives it: the **area prefix and the
// number**, the vendor abbreviation dropped — `RU-CH 35`, not `Mi·RU-CH 35`. Colnect indexes numbers
// under country codes and knows nothing of our abbreviations.

const COLNECT_SEARCH_BASE = "https://colnect.com/en/stamps/list/catalog_code/";

//
// **The code is encoded twice, spaces aside (#2796).** Colnect decodes the path segment once and then
// reads what is left as form-encoded, so a `+` that arrives as `%2B` turns back into `+` and then into
// a space (`PL 2240+2241` searched as `PL 2240 2241`, an empty list), and a `/` that arrives as `%2F`
// splits the path (`PL 12/56` searched as `PL 12`). Its own links carry the form we build:
// `/en/stamps/list/catalog_code/PL+2240%252B2241` — the code form-encoded (space as `+`), then that
// encoded again for the path, which only touches the `%`.

/**
 * The Colnect catalog-code list for a catalog number, or null when there is nothing to search for.
 * Spaces travel as `+` and every other escaped character as `%25XX`, the form Colnect's own links use.
 */
export function colnectSearchUrl(query: string | null | undefined): string | null {
  const q = query?.trim();
  if (!q) return null;
  const formEncoded = encodeURIComponent(q).replace(/%20/g, "+");
  return `${COLNECT_SEARCH_BASE}${formEncoded.replace(/%/g, "%25")}`;
}

// ── The listing's own id (#696) ──────────────────────────────────────────────
//
// Colnect names one sale entry at two addresses — the public entry `/<locale>/market/sale/<code>`
// that #412 captures, and the edit form `/<locale>/sell/edit/sale_id/<code>` that #462 posts an
// update to — and the locale segment is whatever Colnect served rather than the locale that was
// asked for. What both have in common, and the only part of either that identifies the listing, is
// the opaque code.
//
// It is stored on its own (`Offer.colnectSaleId`) because a code buried in a URL cannot be indexed,
// cannot be made unique, and cannot answer "which offer is this transaction about" (#698). This is
// the parser that gets it out of the address, and it is deliberately the same reading as the
// extension's own `colnectSaleCode()` (`extension/src/platform/colnect/listing.ts`), mirrored by
// hand as every other contract with the extension is — separate builds, no import path.

/**
 * The sale's own code, from either address Colnect states it at. Null for anything else, including
 * a Colnect page that is not a sale and any URL that will not parse — the caller stores the null,
 * which is the honest record of an address that names no listing.
 */
export function colnectSaleCode(url: string | null | undefined): string | null {
  if (!url?.trim()) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\./, "");
  if (host !== "colnect.com" && !host.endsWith(".colnect.com")) return null;
  const entry = /^\/[a-z]{2}\/market\/sale\/([^/]+)\/?$/.exec(u.pathname);
  if (entry) return decodeURIComponent(entry[1]);
  const edit = /^\/[a-z]{2}\/sell\/edit\/sale_id\/([^/]+)\/?$/.exec(u.pathname);
  return edit ? decodeURIComponent(edit[1]) : null;
}

// ── An item-ID typed in by hand (#741) ───────────────────────────────────────
//
// The collector who already found the stamp on Colnect has its page open, and what they reach for is
// the address bar — so the field that records an item-ID takes the whole URL as readily as the bare
// number. `colnectSaleCode` above reads an offer's listing out of an address for the same reason and
// in the same way; this is the stamp's half of it.
//
// Deliberately **not** a validator: an item-ID is Colnect's identifier, not ours, and nothing here
// knows which numbers exist. Anything that is not recognisably one of its addresses is handed back
// trimmed, and Colnect itself is what says whether it names a stamp — the collector sees that answer
// the moment the row's Catalog link opens.

/**
 * The item-ID out of what was typed: a Colnect stamp address (`/en/stamps/stamp/1133075-X-Poland`,
 * the trailing slug optional) reduced to its number, and anything else simply trimmed. Null when
 * nothing was typed, or when a Colnect stamp address carried no id at all.
 */
export function colnectItemIdInput(input: string | null | undefined): string | null {
  const text = input?.trim();
  if (!text) return null;
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return text;
  }
  const host = u.hostname.replace(/^www\./, "");
  if (host !== "colnect.com" && !host.endsWith(".colnect.com")) return text;
  // The slug after the id is Colnect's own decoration and identifies nothing (see the note on
  // `colnectStampUrl`), so it is dropped rather than stored.
  const stamp = /^\/[a-z]{2}\/stamps\/stamp\/(\d+)/.exec(u.pathname);
  return stamp ? stamp[1] : null;
}
