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
