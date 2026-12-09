// Stockbook ref numbering (#2928) — the pure half: no React, no Prisma, so the printing sheet, the
// filing dialogs' ref field and the unit tests share one reading.
//
// A stockbook is addressed by **page and strip**, not by a running number: `K1-3-5` is strip 5 of
// page 3 of the stockbook whose location carries prefix `K1`. The owner's rules (2026-12-09):
//
// - one strips-per-page number for the whole stockbook;
// - a page is one side of a card, a card has two pages, and the optional limit is counted in cards;
// - the next ref is the **first free strip** in page/strip order — a strip emptied by a sale is
//   offered again, unlike a box's card number, which never is;
// - nothing already written is rewritten: a ref that does not read as this scheme is simply not a
//   strip of it, and is warned about rather than refused.

/** What a location numbered by a stockbook scheme needs to count: its own prefix and the scheme's
 * shape. The prefix may be empty (#2940, the owner): the refs are then bare `PAGE-STRIP`. */
export interface StockbookRefScheme {
  prefix: string;
  stripsPerPage: number;
  /** The optional limit, in cards; null is no limit. */
  cardCount: number | null;
}

/** A stockbook scheme as the dictionary holds it — the shape without a location's prefix. */
export interface RefSchemeShape {
  stripsPerPage: number;
  cardCount: number | null;
}

/** A strip's address: page and strip, both counted from 1. */
export interface StripAddress {
  page: number;
  strip: number;
}

/** The most strips per page and cards a scheme may state — generous for any real stockbook, and
 * small enough that a mistyped number cannot describe a book nobody could page through. */
export const MAX_STRIPS_PER_PAGE = 99;
export const MAX_CARD_COUNT = 999;

/** A card has two pages (owner, 2026-12-09). */
export const PAGES_PER_CARD = 2;

/** The last page a scheme has, or null when it states no card limit. */
export function lastPageOf(scheme: RefSchemeShape): number | null {
  return scheme.cardCount == null ? null : scheme.cardCount * PAGES_PER_CARD;
}

/** How many strips the whole stockbook holds, or null when it is unbounded. */
export function stripCountOf(scheme: RefSchemeShape): number | null {
  const last = lastPageOf(scheme);
  return last == null ? null : last * scheme.stripsPerPage;
}

/** `K1-3-5`, or `3-5` with no prefix (#2940). The separator is fixed: one way of writing a strip is
 * what lets a typed ref, a printed card and the next suggestion be compared at all. */
export function formatStockbookRef(prefix: string, address: StripAddress): string {
  const p = prefix.trim();
  return `${p ? `${p}-` : ""}${address.page}-${address.strip}`;
}

/** How a ref looks to the collector: `K1-page-strip`, or `page-strip` with no prefix. */
export function stockbookRefShape(prefix: string): string {
  const p = prefix.trim();
  return `${p ? `${p}-` : ""}page-strip`;
}

const ADDRESS_PATTERN = /^\s*-\s*0*(\d{1,6})\s*-\s*0*(\d{1,6})\s*$/;
const BARE_ADDRESS_PATTERN = /^\s*0*(\d{1,6})\s*-\s*0*(\d{1,6})\s*$/;

/**
 * Read `ref` as a strip of the stockbook with `prefix`, or null when it is not one: another prefix,
 * no page and strip, or a zero. The prefix is matched ignoring case, the way a collector reads it
 * off a card; whether the page and strip lie inside the scheme is {@link stockbookRefProblem}'s
 * question, not this one.
 */
export function parseStockbookRef(ref: string, prefix: string): StripAddress | null {
  const p = prefix.trim();
  const r = ref.trim();
  let m: RegExpExecArray | null;
  if (!p) {
    m = BARE_ADDRESS_PATTERN.exec(r);
  } else {
    if (r.length <= p.length) return null;
    if (r.slice(0, p.length).toLocaleLowerCase() !== p.toLocaleLowerCase()) return null;
    m = ADDRESS_PATTERN.exec(r.slice(p.length));
  }
  if (!m) return null;
  const page = Number(m[1]);
  const strip = Number(m[2]);
  if (page < 1 || strip < 1) return null;
  return { page, strip };
}

/** Whether an address lies inside the scheme. */
function fits(scheme: RefSchemeShape, a: StripAddress): boolean {
  const last = lastPageOf(scheme);
  return a.strip <= scheme.stripsPerPage && (last == null || a.page <= last);
}

/**
 * Why a typed ref is not a strip of this stockbook, in one sentence — or null when it is one, or
 * when nothing is typed. A warning, never a refusal (#2928): the ref is free text, and a stockbook
 * that does have a tenth strip on one page is the collector's to know.
 */
export function stockbookRefProblem(
  ref: string,
  scheme: StockbookRefScheme,
  schemeName: string
): string | null {
  const trimmed = ref.trim();
  if (!trimmed) return null;
  const a = parseStockbookRef(trimmed, scheme.prefix);
  if (!a) {
    return `${trimmed} does not read as ${stockbookRefShape(scheme.prefix)}, the numbering of ${schemeName}.`;
  }
  if (a.strip > scheme.stripsPerPage) {
    return `${trimmed} does not fit ${schemeName}: a page has ${scheme.stripsPerPage} ${
      scheme.stripsPerPage === 1 ? "strip" : "strips"
    }.`;
  }
  const last = lastPageOf(scheme);
  if (last != null && a.page > last) {
    return `${trimmed} does not fit ${schemeName}: it has ${scheme.cardCount} ${
      scheme.cardCount === 1 ? "card" : "cards"
    }, ${last} pages.`;
  }
  return null;
}

/** The strip after `a`, rolling over to the next page — or null past the last one. */
export function nextStrip(scheme: RefSchemeShape, a: StripAddress): StripAddress | null {
  const next =
    a.strip < scheme.stripsPerPage ? { page: a.page, strip: a.strip + 1 } : { page: a.page + 1, strip: 1 };
  return fits(scheme, next) ? next : null;
}

/** The strips of `refs` that read as this stockbook, as `page-strip` keys — the occupied set the
 * free-strip walk skips. */
function occupiedKeys(scheme: StockbookRefScheme, refs: Iterable<string | null | undefined>): Set<string> {
  const keys = new Set<string>();
  for (const ref of refs) {
    if (!ref) continue;
    const a = parseStockbookRef(ref, scheme.prefix);
    if (a) keys.add(`${a.page}-${a.strip}`);
  }
  return keys;
}

/**
 * Up to `count` free strips, in page/strip order, starting **at** `from` (or at the first strip) —
 * the run a sheet of blank cards prints, and with `count` 1 the next ref intake offers. A strip that
 * already holds copies is skipped: its card is in the pocket already. Stops at the scheme's last
 * strip, so a full stockbook answers fewer, or none.
 *
 * `occupied` is the refs **currently** holding copies in the location — not its history, because a
 * strip emptied by a sale is free again (owner, 2026-12-09).
 */
export function freeStockbookRefs(
  scheme: StockbookRefScheme,
  occupied: Iterable<string | null | undefined>,
  count: number,
  from: StripAddress = { page: 1, strip: 1 }
): string[] {
  const taken = occupiedKeys(scheme, occupied);
  const out: string[] = [];
  let at: StripAddress | null = fits(scheme, from) ? from : null;
  // Every step either emits a strip or skips a taken one, so the walk ends within
  // `count + taken.size` steps even for a stockbook with no limit.
  let budget = count + taken.size + 1;
  while (at && out.length < count && budget-- > 0) {
    if (!taken.has(`${at.page}-${at.strip}`)) out.push(formatStockbookRef(scheme.prefix, at));
    at = nextStrip(scheme, at);
  }
  return out;
}

/** How many strips a run of free strips stepped over — the strips in use between its first and its
 * last, which the sheet's header names so a gap in the printed numbers is not taken for a mistake. */
export function skippedStrips(scheme: StockbookRefScheme, run: readonly string[]): number {
  if (run.length < 2) return 0;
  const first = parseStockbookRef(run[0], scheme.prefix);
  const last = parseStockbookRef(run[run.length - 1], scheme.prefix);
  if (!first || !last) return 0;
  const slot = (a: StripAddress) => (a.page - 1) * scheme.stripsPerPage + a.strip;
  return slot(last) - slot(first) + 1 - run.length;
}

/** The first free strip of the stockbook, or null when every strip holds copies. */
export function firstFreeStockbookRef(
  scheme: StockbookRefScheme,
  occupied: Iterable<string | null | undefined>
): string | null {
  return freeStockbookRefs(scheme, occupied, 1)[0] ?? null;
}

/**
 * Every strip of pages `fromPage` to `toPage`, in order, whether in use or not — the *Pages* mode of
 * the printing sheet, for cutting the cards of a fresh stockbook at once. Clamped to the scheme's last
 * page and to `max` cards; a reversed or empty range answers nothing.
 */
export function stockbookPageRefs(
  scheme: StockbookRefScheme,
  fromPage: number,
  toPage: number,
  max: number
): string[] {
  const last = lastPageOf(scheme);
  const first = Math.max(1, Math.floor(fromPage));
  const end = Math.min(Math.floor(toPage), last ?? Number.MAX_SAFE_INTEGER);
  const out: string[] = [];
  for (let page = first; page <= end && out.length < max; page++) {
    for (let strip = 1; strip <= scheme.stripsPerPage && out.length < max; strip++) {
      out.push(formatStockbookRef(scheme.prefix, { page, strip }));
    }
  }
  return out;
}

/**
 * The strip the collector is packing now — the default of the filing dialogs (#629) for a stockbook:
 * the **latest** ref filed into the location that reads as a strip of it. Not the highest, as for a
 * box: with gaps being refilled, the highest strip is no longer the one on the desk. `recentRefs` is
 * the location's filings, newest first. Null when none reads as a strip.
 */
export function currentStockbookRef(
  scheme: StockbookRefScheme,
  recentRefs: Iterable<string | null | undefined>
): string | null {
  for (const ref of recentRefs) {
    if (!ref) continue;
    const a = parseStockbookRef(ref, scheme.prefix);
    if (a) return formatStockbookRef(scheme.prefix, a);
  }
  return null;
}

/** One line for a scheme: `8 strips per page · 16 cards`. */
export function refSchemeSummary(shape: RefSchemeShape): string {
  return `${shape.stripsPerPage} ${shape.stripsPerPage === 1 ? "strip" : "strips"} per page · ${
    shape.cardCount == null ? "no card limit" : `${shape.cardCount} ${shape.cardCount === 1 ? "card" : "cards"}`
  }`;
}

/** Why a scheme's numbers cannot be saved, or null. Shared by the server action and the dialog. */
export function refSchemeShapeProblem(shape: { stripsPerPage: number; cardCount: number | null }): string | null {
  if (!Number.isInteger(shape.stripsPerPage) || shape.stripsPerPage < 1 || shape.stripsPerPage > MAX_STRIPS_PER_PAGE) {
    return `Strips per page must be a whole number from 1 to ${MAX_STRIPS_PER_PAGE}.`;
  }
  if (
    shape.cardCount != null &&
    (!Number.isInteger(shape.cardCount) || shape.cardCount < 1 || shape.cardCount > MAX_CARD_COUNT)
  ) {
    return `Cards must be a whole number from 1 to ${MAX_CARD_COUNT}, or left empty for no limit.`;
  }
  return null;
}

/** Why a location's prefix cannot be saved with a stockbook scheme, or null. Optional (#2940, the
 * owner): a collector with one stockbook needs nothing in front of `3-8`; telling two stockbooks'
 * cards apart is then theirs to do. */
export function refPrefixProblem(prefix: string): string | null {
  const p = prefix.trim();
  if (p.length > MAX_REF_PREFIX_LENGTH) return `A prefix is at most ${MAX_REF_PREFIX_LENGTH} characters.`;
  return null;
}

/** A prefix is printed on a strip-sized card, so it is kept short. */
export const MAX_REF_PREFIX_LENGTH = 20;

/** The prefix proposed for a location switching to a stockbook scheme: its own level code, as typed.
 * Proposed only; once saved, the prefix is the location's own and the code no longer moves it. */
export function suggestRefPrefix(code: string): string {
  return code.trim();
}

/** The Location dialog's *Ref numbering* value for the location's own stockbook numbers (#2940) —
 * not a scheme id, which is a cuid and never this word. */
export const OWN_REF_NUMBERS = "own";
