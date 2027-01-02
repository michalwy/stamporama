// **Reading which picture Colnect shows for a stamp** (#3788), so the identify dialog can hold it beside
// the collector's own scan without the stamp's page being opened.
//
// Mapped from the live site on 2027-01-01, signed in, on items 1133075 and 873427:
//
// ```
// GET /en/stamps/stamp/<id>                     redirects to the same address with the stamp's name
//   #name                                       what the stamp is called
//   #item_pics_row > div.item_z_pic > img       its pictures, lazy: a `data:` placeholder in `src`,
//                                               the address in `data-src` (//i.colnect.net/f/…, ~300 px
//                                               tall — the largest the page carries). A second, empty
//                                               div.item_z_pic may stand beside the first.
//   meta[property="og:image"]                   the first picture again, absolute
// ```
//
// and, on 2027-01-02, what the same page states about variants (#3812), on seven items of each kind:
//
// ```
//   #item_full_details dl                       the stamp's own facts, a dt and a dd each
//     dt "Variants:"    dd a[href*="/stamps/list/variant/<id>"]     the stamp has variants
//     dt ""             dd.minor_variants_dd "Has minor variants: 17"
//     dt ""             dd.minor_variants_dd "Minor variant of #873427"
//   #minorvariants.nested_items li[data-id]     its minor variants, each with a dl of the same labels
// ```
//
// A stamp may have both kinds at once (873427, 149698), and one with neither has neither row (133204).
//
// It **reads only**, for `market.ts`'s reasons and in the same place: same-origin from a colnect.com
// tab, in the collector's own session.

/** Where a stamp's page is. Relative, for `colnectMarketPath`'s reason; throws on an id that is not a
 *  plain Colnect item id. */
export function colnectStampPath(colnectId: string): string {
  const id = colnectId.trim();
  if (!/^\d+$/.test(id)) throw new Error(`Not a Colnect item id: ${colnectId}`);
  return `/en/stamps/stamp/${id}`;
}

/** An address Colnect's own picture server answers for, absolute — or null for anything else, a lazy
 *  loader's `data:` placeholder included. */
function pictureAddress(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  let url: URL;
  try {
    url = new URL(raw.trim(), "https://colnect.com/");
  } catch {
    return null;
  }
  return url.protocol === "https:" && url.hostname.endsWith(".colnect.net") ? url.href : null;
}

/** What a stamp's page states about its variants. All three empty is a statement too: it has none. */
export interface ColnectVariantFacts {
  /** It is one of several variants Colnect lists side by side. */
  variants: boolean;
  /** How many minor variants stand under it. */
  minorVariants: number;
  /** The item id of the stamp it is a minor variant of. */
  minorVariantOf: string | null;
}

/** Whether a page is a stamp's own — asked before anything else is made of it. */
export function isColnectStampPage(doc: Document): boolean {
  return doc.querySelector("#item_full_top, #item_pics_row") !== null;
}

/**
 * The stamp's main picture off its page, or null where the page shows none. Throws on a page that is
 * not a stamp's: "no picture" read off something else would be a statement about the stamp.
 */
export function readColnectStampPhoto(doc: Document): string | null {
  if (!isColnectStampPage(doc)) throw new Error("Colnect did not show the stamp's page");
  for (const img of Array.from(doc.querySelectorAll(".item_z_pic img"))) {
    const url = pictureAddress(img.getAttribute("data-src")) ?? pictureAddress(img.getAttribute("src"));
    if (url) return url;
  }
  return null;
}

/**
 * What the page states about the stamp's variants (#3812), or **null where that could not be told**: the
 * collector decides from it whether the stamp may be picked at once, so "none" is said only of a page
 * whose facts were found and name no variants.
 */
export function readColnectStampVariants(doc: Document): ColnectVariantFacts | null {
  // The stamp's own rows only: each of its minor variants repeats the same labels about itself.
  const own = (el: Element) => el.closest(".nested_items") === null;
  const labels = Array.from(doc.querySelectorAll("#item_full_details dt")).filter(own);
  if (labels.length === 0) return null;

  const facts: ColnectVariantFacts = { variants: false, minorVariants: 0, minorVariantOf: null };
  for (const dt of labels) {
    const dd = dt.nextElementSibling;
    if (!dd) continue;
    if (/^\s*variants\s*:?\s*$/i.test(dt.textContent ?? "") || dd.querySelector('a[href*="/stamps/list/variant/"]')) {
      facts.variants = true;
    }
    if (dd.classList.contains("minor_variants_dd")) {
      const text = dd.textContent ?? "";
      const count = text.match(/has minor variants\s*:\s*(\d+)/i);
      const parent = text.match(/minor variant of\s*#\s*(\d+)/i);
      if (count) facts.minorVariants = Number(count[1]);
      else if (parent) facts.minorVariantOf = parent[1];
      else return null;
    }
  }
  // A list of minor variants the facts do not mention: the page is not the one mapped above.
  if (facts.minorVariants === 0 && doc.querySelector("#minorvariants li[data-id]")) return null;
  return facts;
}
