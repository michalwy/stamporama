// Check Colnect market (#2454) — the pure half: what a read from the Assistant may contain, what is
// kept of it on the offer, and how the offer's screen draws it. No Prisma, so `test:unit` holds it.
//
// Three stages, each a function:
//
// 1. {@link parseColnectMarketReadInput} — the read as the Assistant sends it, checked field by field.
//    It comes from a page on somebody else's site through the collector's own browser, so nothing in
//    it is taken on trust as a shape.
// 2. {@link storeColnectMarketRead} — what is kept: every listing in the **offer's currency**, the
//    collector's own listings marked, nothing about who the other sellers are. A price Colnect showed
//    in another currency is converted at the rate the app already holds and says so.
// 3. {@link colnectMarketView} — one block per Colnect item, one row per condition, each a strip of
//    dots on a logarithmic axis shared by the whole read.
//
// Which conditions are the collector's is decided at **view** time, off the collection's Colnect
// mapping (#404) as it stands — a mapping corrected after a read is honoured without reading again.

import { COLNECT_CONDITIONS } from "./colnect-conditions";
import { colnectMarketUrl } from "./colnect-link";
import { setLikeMatches, type SetLikeMatch } from "./colnect-set-words";

// ── 1. The read, as the Assistant sends it ──────────────────────────────────────────────────────────

/** Mirrored by hand from `extension/src/platform/colnect/market.ts` (`ColnectMarketOfferRead`). */
export interface ColnectMarketOfferInput {
  saleCode: string | null;
  grade: string | null;
  gradeLabel: string | null;
  amount: string;
  currency: string;
  originalPrice: string | null;
  seller: string | null;
  note: string | null;
}

/** Mirrored from `extension/src/core/colnect-market-handoff.ts` (`MarketItemRead`). */
export interface ColnectMarketItemInput {
  colnectId: string;
  offers: ColnectMarketOfferInput[];
  lots: number;
  unreadable: number;
  truncated: boolean;
}

/** One item of a lot, as its sale page names it (#3087). Mirrored from `ColnectSaleItemRead`. */
export interface ColnectMarketLotItemInput {
  colnectId: string;
  grade: string | null;
}

/** A lot that could be the offer, read off its own page (#3087). Mirrored from `MarketLotRead`. */
export interface ColnectMarketLotInput {
  saleCode: string | null;
  amount: string;
  currency: string;
  originalPrice: string | null;
  seller: string | null;
  note: string | null;
  items: ColnectMarketLotItemInput[];
}

/** Mirrored from `extension/src/core/colnect-market-handoff.ts` (`MarketRead`). */
export interface ColnectMarketReadInput {
  signedInAs: string | null;
  items: ColnectMarketItemInput[];
  /** Absent from a read by an Assistant older than #3087, or for an offer no lot can be. */
  lots?: ColnectMarketLotInput[];
  lotsUnchecked?: number;
}

/** More listings than one item can sensibly be said to have — ten pages of two hundred. */
const MAX_OFFERS_PER_ITEM = 2000;
const MAX_ITEMS = 40;
const MAX_TEXT = 300;
/** The Assistant reads at most fifty lot pages a read (#3087). */
const MAX_LOTS = 50;

function optionalText(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return undefined;
  const t = value.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
  return t || null;
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

/**
 * The read the Assistant handed over, or null when it is not one. All-or-nothing: a read with one
 * malformed listing is not trimmed to the readable rest, because a strip quietly missing listings is
 * a wrong answer to the question the collector asked.
 */
export function parseColnectMarketReadInput(raw: unknown): ColnectMarketReadInput | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const signedInAs = optionalText(r.signedInAs);
  if (signedInAs === undefined || !Array.isArray(r.items) || r.items.length > MAX_ITEMS) return null;

  const items: ColnectMarketItemInput[] = [];
  for (const rawItem of r.items) {
    if (typeof rawItem !== "object" || rawItem === null) return null;
    const i = rawItem as Record<string, unknown>;
    const colnectId = typeof i.colnectId === "string" ? i.colnectId.trim() : "";
    const lots = count(i.lots);
    const unreadable = count(i.unreadable);
    if (!/^\d+$/.test(colnectId) || lots === undefined || unreadable === undefined) return null;
    if (!Array.isArray(i.offers) || i.offers.length > MAX_OFFERS_PER_ITEM) return null;
    const offers: ColnectMarketOfferInput[] = [];
    for (const rawOffer of i.offers) {
      if (typeof rawOffer !== "object" || rawOffer === null) return null;
      const o = rawOffer as Record<string, unknown>;
      const amount = typeof o.amount === "string" ? o.amount.trim() : "";
      const currency = typeof o.currency === "string" ? o.currency.trim().toUpperCase() : "";
      if (!/^\d+(\.\d+)?$/.test(amount) || !(Number(amount) > 0) || !/^[A-Z]{3}$/.test(currency)) return null;
      const grade = optionalText(o.grade);
      const saleCode = optionalText(o.saleCode);
      const gradeLabel = optionalText(o.gradeLabel);
      const originalPrice = optionalText(o.originalPrice);
      const seller = optionalText(o.seller);
      const note = optionalText(o.note);
      if (
        grade === undefined ||
        (grade !== null && !/^\d+$/.test(grade)) ||
        saleCode === undefined ||
        gradeLabel === undefined ||
        originalPrice === undefined ||
        seller === undefined ||
        note === undefined
      ) {
        return null;
      }
      offers.push({ saleCode, grade, gradeLabel, amount, currency, originalPrice, seller, note });
    }
    items.push({ colnectId, offers, lots, unreadable, truncated: i.truncated === true });
  }

  if (r.lots === undefined) return { signedInAs, items };
  const lotsUnchecked = count(r.lotsUnchecked ?? 0);
  if (!Array.isArray(r.lots) || r.lots.length > MAX_LOTS || lotsUnchecked === undefined) return null;
  const lots: ColnectMarketLotInput[] = [];
  for (const rawLot of r.lots) {
    if (typeof rawLot !== "object" || rawLot === null) return null;
    const l = rawLot as Record<string, unknown>;
    const amount = typeof l.amount === "string" ? l.amount.trim() : "";
    const currency = typeof l.currency === "string" ? l.currency.trim().toUpperCase() : "";
    if (!/^\d+(\.\d+)?$/.test(amount) || !(Number(amount) > 0) || !/^[A-Z]{3}$/.test(currency)) return null;
    const saleCode = optionalText(l.saleCode);
    const originalPrice = optionalText(l.originalPrice);
    const seller = optionalText(l.seller);
    const note = optionalText(l.note);
    if (saleCode === undefined || originalPrice === undefined || seller === undefined || note === undefined) return null;
    if (!Array.isArray(l.items) || l.items.length === 0 || l.items.length > MAX_ITEMS) return null;
    const lotItems: ColnectMarketLotItemInput[] = [];
    for (const rawItem of l.items) {
      if (typeof rawItem !== "object" || rawItem === null) return null;
      const li = rawItem as Record<string, unknown>;
      const colnectId = typeof li.colnectId === "string" ? li.colnectId.trim() : "";
      const grade = optionalText(li.grade);
      if (!/^\d+$/.test(colnectId) || grade === undefined || (grade !== null && !/^\d+$/.test(grade))) return null;
      lotItems.push({ colnectId, grade });
    }
    lots.push({ saleCode, amount, currency, originalPrice, seller, note, items: lotItems });
  }
  return { signedInAs, items, lots, lotsUnchecked };
}

// ── 2. What is kept on the offer ────────────────────────────────────────────────────────────────────

/** One listing as kept: in the offer's currency, and nothing about who sells it but whether it is the
 *  collector's own. */
export interface StoredMarketOffer {
  /** Colnect's grade (the sale form's option value), or null where the page named one we cannot
   *  place — then {@link gradeLabel} is the only name it has. */
  grade: string | null;
  gradeLabel: string | null;
  /** In the offer's currency, two decimals. */
  amount: string;
  /** Not the figure the seller typed: Colnect converted it, or this app did. */
  converted: boolean;
  /** What the seller actually asks, where it was converted (`A$ 0.01`). */
  original: string | null;
  note: string | null;
  /** One of the collector's own listings — counted apart, never a dot, so the offer never undercuts
   *  itself. */
  own: boolean;
  /** Colnect's code for the sale (#3085) — what the collector's verdict on a listing is kept by.
   *  Absent from a read stored before it was kept. */
  saleCode?: string | null;
}

/** A lot that could be the offer (#3087), as kept: in the offer's currency, the items its page names.
 *  Whether it *is* the offer is decided at view time, against the offer as it then stands. */
export interface StoredMarketLot {
  saleCode: string | null;
  amount: string;
  converted: boolean;
  original: string | null;
  note: string | null;
  own: boolean;
  items: ColnectMarketLotItemInput[];
}

export interface StoredMarketItem {
  colnectId: string;
  offers: StoredMarketOffer[];
  lots: number;
  unreadable: number;
  truncated: boolean;
}

/**
 * The collector's word on one listing of the read (#3085, the owner on 2026-12-12): `out` leaves it
 * out of the figures — a whole set listed as one stamp — and `keep` says it is one stamp after all, so
 * its warning goes away. `set` (#3087) says it is this whole offer, listed under one of its stamps: it
 * leaves the stamp's figures and counts as a whole-offer listing, like a lot that is the offer.
 */
export type MarketVerdict = "out" | "keep" | "set";

export interface MarketVerdictEntry {
  saleCode: string;
  verdict: MarketVerdict;
}

/** The document `Offer.colnectMarketRead` holds. */
export interface StoredColnectMarketRead {
  v: 1;
  /** The offer's currency at the time of the read — every amount is in it. */
  currency: string;
  items: StoredMarketItem[];
  /** The collector's verdicts on listings of this offer's market (#3085), by sale code. Carried over
   *  to the next read for every sale code it still holds. */
  verdicts?: MarketVerdictEntry[];
  /** Lots that could be the offer, read off their own pages (#3087); absent before. */
  lots?: StoredMarketLot[];
  /** Lots that could be the offer whose page was not read (#3087). */
  lotsUnchecked?: number;
}

/** Integer cents for a 2-dp-or-finer decimal string, rounded half up. */
function cents(amount: string | number): number {
  return Math.round(Number(amount) * 100 + 1e-9);
}

function fromCents(c: number): string {
  return (c / 100).toFixed(2);
}

/**
 * What is kept of a read.
 *
 * `rateTo(currency)` answers the rate from a currency Colnect showed prices in to the offer's, or null
 * where the app holds none — and then the read is refused rather than kept with prices in the wrong
 * money: every listing on one read is shown in the same currency, so one missing rate is all of them.
 * `ownSaleCodes` are the sale codes this collection's offers record (#696): a listing is the
 * collector's own when it is one of those **or** when it is sold by the login the pages were read as.
 */
export function storeColnectMarketRead(
  input: ColnectMarketReadInput,
  options: {
    currency: string;
    rateTo: (currency: string) => number | null;
    ownSaleCodes: ReadonlySet<string>;
  }
): { ok: true; read: StoredColnectMarketRead } | { ok: false; error: string } {
  const me = input.signedInAs?.toLowerCase() ?? null;
  const rates = new Map<string, number | null>();
  const rate = (currency: string) => {
    if (!rates.has(currency)) rates.set(currency, currency === options.currency ? 1 : options.rateTo(currency));
    return rates.get(currency)!;
  };

  const isOwn = (saleCode: string | null, seller: string | null) =>
    (saleCode !== null && options.ownSaleCodes.has(saleCode)) || (me !== null && seller?.toLowerCase() === me);

  const items: StoredMarketItem[] = [];
  for (const item of input.items) {
    const offers: StoredMarketOffer[] = [];
    for (const o of item.offers) {
      const r = rate(o.currency);
      if (r === null) {
        return {
          ok: false,
          error: `Colnect showed prices in ${o.currency} and there is no ${o.currency} → ${options.currency} rate to convert them with.`,
        };
      }
      const same = o.currency === options.currency;
      offers.push({
        grade: o.grade,
        gradeLabel: o.gradeLabel,
        // Never below a cent: a price that converts to nothing is still somebody's listing.
        amount: fromCents(Math.max(1, cents(Number(o.amount) * r))),
        converted: !same || o.originalPrice !== null,
        original: o.originalPrice ?? (same ? null : `${o.amount} ${o.currency}`),
        note: o.note,
        own: isOwn(o.saleCode, o.seller),
        saleCode: o.saleCode,
      });
    }
    items.push({
      colnectId: item.colnectId,
      offers,
      lots: item.lots,
      unreadable: item.unreadable,
      truncated: item.truncated,
    });
  }
  if (input.lots === undefined) return { ok: true, read: { v: 1, currency: options.currency, items } };
  const lots: StoredMarketLot[] = [];
  for (const l of input.lots) {
    const r = rate(l.currency);
    if (r === null) {
      return {
        ok: false,
        error: `Colnect showed prices in ${l.currency} and there is no ${l.currency} → ${options.currency} rate to convert them with.`,
      };
    }
    const same = l.currency === options.currency;
    lots.push({
      saleCode: l.saleCode,
      amount: fromCents(Math.max(1, cents(Number(l.amount) * r))),
      converted: !same || l.originalPrice !== null,
      original: l.originalPrice ?? (same ? null : `${l.amount} ${l.currency}`),
      note: l.note,
      own: isOwn(l.saleCode, l.seller),
      items: l.items,
    });
  }
  return {
    ok: true,
    read: { v: 1, currency: options.currency, items, lots, lotsUnchecked: input.lotsUnchecked ?? 0 },
  };
}

/** Every sale code a read holds. */
function saleCodesOf(read: StoredColnectMarketRead): Set<string> {
  const codes = new Set<string>();
  for (const item of read.items) for (const o of item.offers) if (o.saleCode) codes.add(o.saleCode);
  return codes;
}

/**
 * The collector's verdicts (#3085) carried from the last read to a new one: each listing keeps its
 * verdict while the market still has it, and a listing gone from the market takes its verdict with it.
 */
export function carryMarketVerdicts(
  previous: StoredColnectMarketRead | null,
  next: StoredColnectMarketRead
): StoredColnectMarketRead {
  const codes = saleCodesOf(next);
  const verdicts = (previous?.verdicts ?? []).filter((v) => codes.has(v.saleCode));
  return verdicts.length > 0 ? { ...next, verdicts } : next;
}

/**
 * The read with the collector's verdict on one listing set (#3085) — or cleared, with `null`. Refused
 * for a sale code the read does not hold: a verdict on a listing nobody can see is not one to keep.
 */
export function withMarketVerdict(
  read: StoredColnectMarketRead,
  saleCode: string,
  verdict: MarketVerdict | null
): StoredColnectMarketRead | null {
  if (!saleCodesOf(read).has(saleCode)) return null;
  const verdicts = (read.verdicts ?? []).filter((v) => v.saleCode !== saleCode);
  if (verdict !== null) verdicts.push({ saleCode, verdict });
  const { verdicts: _old, ...rest } = read;
  void _old;
  return verdicts.length > 0 ? { ...rest, verdicts } : rest;
}

/** A stored read as it came back out of the JSON column, or null for anything this build did not
 *  write — a future shape is a read to take again, not one to misdraw. */
export function readStoredColnectMarketRead(raw: unknown): StoredColnectMarketRead | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Partial<StoredColnectMarketRead>;
  if (r.v !== 1 || typeof r.currency !== "string" || !Array.isArray(r.items)) return null;
  return r as StoredColnectMarketRead;
}

// ── 3. The card ─────────────────────────────────────────────────────────────────────────────────────

/** One listing on a strip. */
export interface MarketDot {
  amount: string;
  /** Where on the shared axis, 0–1 from the left. */
  position: number;
  converted: boolean;
  original: string | null;
  note: string | null;
}

/**
 * Listings at one price, drawn as **one dot** with their count beside it (#2464) rather than as dots
 * over one another.
 */
export interface MarketDotGroup {
  amount: string;
  position: number;
  count: number;
  /** Whether any of them Colnect showed in another currency. */
  converted: boolean;
  /** The prices as Colnect showed them, for those converted. */
  originals: string[];
  /** The sellers' notes, those that have one. */
  notes: string[];
}

/**
 * A listing a row names (#3085): the one that sets its lowest, or one the collector left out — with
 * what the window that settles it shows.
 */
export interface MarketListing {
  /** Null on a read stored before sale codes were kept: such a listing cannot be given a verdict
   *  until the market is read again. */
  saleCode: string | null;
  amount: string;
  /** Where on the shared axis. */
  position: number;
  converted: boolean;
  original: string | null;
  note: string | null;
  /** Where its note says it is more than one stamp (`setLikeMatches`); empty when it does not. */
  setLike: SetLikeMatch[];
  verdict: MarketVerdict | null;
}

/** Whether a row's lowest may be a whole set listed as one stamp, unsettled (#3085): its note looks
 *  like more than one stamp and the collector has not said it is one. */
export function lowestMayBeSet(row: { lowestListing: MarketListing | null }): boolean {
  const listing = row.lowestListing;
  return listing !== null && listing.setLike.length > 0 && listing.verdict !== "keep";
}

/** Whether the collector said a row's lowest is one stamp after all (#3085) — its warnings, the
 *  outlier's too, are settled. */
export function lowestKept(row: { lowestListing: MarketListing | null }): boolean {
  return row.lowestListing?.verdict === "keep";
}

/** One condition of one item. */
export interface MarketRow {
  key: string;
  /** The collector's own condition(s) mapped to this grade, or Colnect's name where none is. */
  name: string;
  /** Colnect's grade beside it (`MNH`), null where the row already is Colnect's name. */
  colnectGrade: string | null;
  /** The offer's own condition for this item — the row drawn highlighted. */
  highlighted: boolean;
  /** Another condition of an item that has a highlighted row: drawn toned down, so a price is not read
   *  from the wrong row (#2469). False on every row of an item with no highlighted row. */
  receded: boolean;
  dots: MarketDot[];
  /** The same listings, one entry per price, cheapest first — what the strip draws (#2464). */
  groups: MarketDotGroup[];
  lowest: string | null;
  median: string | null;
  /** The second-cheapest listing (#3039) — the next offer up, which may ask what the lowest does;
   *  null with fewer than two listings. */
  secondLowest: string | null;
  /** The median of every listing but the cheapest (#3039) — what an outlying lowest is measured
   *  against; null with fewer than two such listings, when no lowest is an outlier. */
  othersMedian: string | null;
  /** Where the two marks sit on the axis, null with no listings. */
  lowestPosition: number | null;
  medianPosition: number | null;
  count: number;
  /** The collector's own listings in this condition, left out of the strip. */
  ownCount: number;
  /** The listing that sets {@link lowest} (#3085); null with no listings. */
  lowestListing: MarketListing | null;
  /** Listings the collector left out (#3085), cheapest first — in no dot and no figure of the stamp;
   *  one named the whole set (#3087, verdict `set`) among them, counted for the offer instead. */
  leftOut: MarketListing[];
}

/**
 * A listing of the **whole offer** (#3087): a lot whose items are exactly the offer's, or a listing
 * the collector said is this whole set listed under one stamp (verdict `set`). It takes part in the
 * offer's figures beside the sum of its stamps' singles.
 */
export interface WholeOfferListing {
  saleCode: string | null;
  amount: string;
  converted: boolean;
  original: string | null;
  note: string | null;
  /** A lot of several items, or one listing the collector named the whole set. */
  kind: "lot" | "listing";
}

export interface MarketItemView {
  colnectId: string;
  label: string;
  /** Null for an item of the offer the last read did not cover — read again to see it. */
  rows: MarketRow[] | null;
  lots: number;
  unreadable: number;
  truncated: boolean;
}

/** A labelled point on the shared axis. */
export interface MarketTick {
  label: string;
  position: number;
}

/** The shared logarithmic axis: the prices at its two ends. */
export interface MarketAxis {
  lo: number;
  hi: number;
}

export interface ColnectMarketView {
  items: MarketItemView[];
  /** Round figures along the axis — 1, 2 and 5 of each decade, thinned to the ones that fit. */
  ticks: MarketTick[];
  /** The axis every strip is drawn on — so a price that is not a listing (the offer's own) can be
   * placed on it too (#2464). */
  axis: MarketAxis;
  /** Whether any condition of any item has a listing — the card says so when none does. */
  anyListings: boolean;
  /** The most listings at one price in any row of the read — the largest dot (#2473); 0 with none. */
  largestGroup: number;
  /** Listings of the whole offer (#3087), cheapest first — the collector's own left out. Empty for an
   *  offer no lot can be ({@link marketWholeOffer}). */
  wholeOffer: WholeOfferListing[];
  /** Lots that could have been the offer but whose page the last read did not open (#3087). */
  lotsUnchecked: number;
}

/**
 * How far a dot of `count` listings is from the smallest dot to the largest, 0–1, **by area**
 * (#2473): a single listing is 0, the read's {@link ColnectMarketView.largestGroup} is 1, and every
 * group between is proportional to its count. The scale is the read's, not fixed thresholds, so it
 * stays useful for a handful of listings and for hundreds; a read of single listings is all 0.
 */
export function dotAreaScale(count: number, largestGroup: number): number {
  if (largestGroup <= 1 || count <= 1) return 0;
  return Math.min(1, (count - 1) / (largestGroup - 1));
}

/**
 * The diameter of a dot whose area is `scale` of the way from a `smallest`-wide dot to a
 * `largest`-wide one.
 */
export function dotDiameter(scale: number, smallest: number, largest: number): number {
  return Math.sqrt(smallest ** 2 + (largest ** 2 - smallest ** 2) * scale);
}

/**
 * The counts the legend draws a dot for (#2473): one listing, about half the largest group, and the
 * largest group — each once, so a read whose largest group is 1 shows *1* alone, and one of 2 shows
 * *1* and *2*.
 */
export function dotLegendCounts(largestGroup: number): number[] {
  const out = [1];
  for (const c of [Math.round(largestGroup / 2), largestGroup]) {
    if (c > out.at(-1)!) out.push(c);
  }
  return out;
}

/** One of the offer's Colnect items, as the card is to show it. */
export interface MarketItemTarget {
  colnectId: string;
  /** The catalogue number it is named by. */
  label: string;
  /** Colnect grades the offer's copies of this item are in — the rows drawn highlighted. */
  grades: readonly string[];
  /** How many of the offer's copies stand under this item (#3087); absent where not known. */
  copies?: number;
}

/**
 * The offer as a whole a lot could be (#3087), or null when no lot can be it: several Colnect items,
 * one copy of each, each in a single grade — the offer a set's sum of singles prices. A lot "with 2 of
 * one stamp is not your set of singles" (the approved design, 2026-12-12), so an offer holding two
 * copies of a stamp has no whole-offer listings.
 */
export function marketWholeOffer(targets: readonly MarketItemTarget[]): { grades: string[] } | null {
  if (targets.length < 2) return null;
  if (targets.some((t) => t.grades.length !== 1 || (t.copies !== undefined && t.copies !== 1))) return null;
  return { grades: targets.map((t) => t.grades[0]) };
}

/** What a read asks the Assistant (#2454): the offer's items, and — for an offer a lot can be — the
 *  offer as a whole, so the lots that could be it are opened (#3087). */
export function colnectMarketTaskItems(targets: readonly MarketItemTarget[]): {
  items: { colnectId: string; label: string }[];
  wholeOffer?: { grades: string[] };
} {
  const whole = marketWholeOffer(targets);
  return {
    items: targets.map((t) => ({ colnectId: t.colnectId, label: t.label })),
    ...(whole ? { wholeOffer: whole } : {}),
  };
}

/** Whether a lot's items are exactly the offer's (#3087): the same Colnect items, each once, each in
 *  the grade the offer holds it in. */
export function lotIsOffer(lot: Pick<StoredMarketLot, "items">, targets: readonly MarketItemTarget[]): boolean {
  if (marketWholeOffer(targets) === null || lot.items.length !== targets.length) return false;
  const want = new Map(targets.map((t) => [t.colnectId, t.grades[0]]));
  const seen = new Set<string>();
  for (const item of lot.items) {
    if (seen.has(item.colnectId) || item.grade === null || want.get(item.colnectId) !== item.grade) return false;
    seen.add(item.colnectId);
  }
  return true;
}

/**
 * Where a price sits on the axis, 0–1 from the left; outside the read's range it is held at the
 * nearer end, and `outside` says which way it lies. Null for no price — nothing, or not above zero.
 */
export function axisPosition(
  axis: MarketAxis,
  amount: string | null | undefined
): { position: number; outside: "below" | "above" | null } | null {
  const value = Number(amount);
  if (amount == null || !Number.isFinite(value) || value <= 0) return null;
  const position = (Math.log(value) - Math.log(axis.lo)) / (Math.log(axis.hi) - Math.log(axis.lo));
  if (position < 0) return { position: 0, outside: "below" };
  if (position > 1) return { position: 1, outside: "above" };
  return { position, outside: null };
}

/**
 * **The offer's price zones on the market's axis** (#2523): each zone, given in prices (`from` up to
 * `to`, `to` null for one that runs on past every price — the offer's price zones of #2497), placed on
 * this logarithmic axis. The axis keeps its scale: a zone reaching past either end starts or ends at
 * that end, and a zone wholly outside it — or with no width on it — is dropped. A price of zero sits
 * at the left end, as the axis has no zero. Generic over the zone's key, so this module stays free of
 * the price table's.
 */
export function axisZones<Z extends { from: number; to: number | null }>(
  axis: MarketAxis,
  zones: readonly Z[]
): Array<Z & { start: number; end: number }> {
  const at = (value: number) =>
    value <= 0
      ? 0
      : Math.min(1, Math.max(0, (Math.log(value) - Math.log(axis.lo)) / (Math.log(axis.hi) - Math.log(axis.lo))));
  return zones.flatMap((zone) => {
    const start = at(zone.from);
    const end = zone.to === null ? 1 : at(zone.to);
    return end > start ? [{ ...zone, start, end }] : [];
  });
}

/** The 1-2-5 values next to `v`: the largest below it and the smallest above it. */
function oneTwoFiveBelow(v: number): number {
  const e = Math.floor(Math.log10(v));
  for (const candidate of [5 * 10 ** e, 2 * 10 ** e, 10 ** e, 5 * 10 ** (e - 1)]) {
    if (candidate < v * (1 - 1e-9)) return candidate;
  }
  return 5 * 10 ** (e - 1);
}
function oneTwoFiveAbove(v: number): number {
  const e = Math.floor(Math.log10(v));
  for (const candidate of [10 ** e, 2 * 10 ** e, 5 * 10 ** e, 10 ** (e + 1)]) {
    if (candidate > v * (1 + 1e-9)) return candidate;
  }
  return 10 ** (e + 1);
}

/** The labelled values of the 1-2-5 sequence (or the decades alone) between `lo` and `hi`. */
function oneTwoFiveTicks(lo: number, hi: number, multiples: readonly number[]): number[] {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) {
    for (const m of multiples) {
      const v = m * 10 ** e;
      if (v >= lo * (1 - 1e-9) && v <= hi * (1 + 1e-9)) out.push(v);
    }
  }
  return out;
}

/** A scale never shows fewer labelled lines than this, nor — 1-2-5 giving way to the decades — more
 * than {@link MOST_TICKS} (#2464). */
const FEWEST_TICKS = 3;
const MOST_TICKS = 9;

/** The median of sorted cents, rounded to a cent. */
function medianCents(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * The card's content: one block per item of the offer, in the offer's order, each with a row for
 * every Colnect condition (Colnect's five, then any other the read met) — an empty row says "no
 * listings" rather than disappearing, since *nobody sells it in this grade* is an answer too.
 *
 * `conditionNames` maps a Colnect grade to the collector's condition names mapped to it (#404).
 */
export function colnectMarketView(
  stored: StoredColnectMarketRead | null,
  targets: readonly MarketItemTarget[],
  conditionNames: ReadonlyMap<string, readonly string[]>
): ColnectMarketView {
  const byId = new Map((stored?.items ?? []).map((i) => [i.colnectId, i]));
  const verdicts = new Map((stored?.verdicts ?? []).map((v) => [v.saleCode, v.verdict]));
  const verdictOf = (o: StoredMarketOffer): MarketVerdict | null => (o.saleCode ? (verdicts.get(o.saleCode) ?? null) : null);
  const wholeOffer: WholeOfferListing[] = [];
  const isSet = marketWholeOffer(targets) !== null;
  // A lot that is the offer (#3087) counts once for the offer, not as a lot left out of each stamp.
  let matchedLots = 0;
  for (const lot of stored?.lots ?? []) {
    if (!lotIsOffer(lot, targets)) continue;
    matchedLots += 1;
    if (lot.own || (lot.saleCode && verdicts.get(lot.saleCode) === "out")) continue;
    wholeOffer.push({ saleCode: lot.saleCode, amount: lot.amount, converted: lot.converted, original: lot.original, note: lot.note, kind: "lot" });
  }

  // One axis for the whole read, so a condition can be compared with another at a glance — a listing
  // left out (#3085) is still drawn, struck, so it is on the axis too.
  const values = targets.flatMap((t) =>
    (byId.get(t.colnectId)?.offers ?? []).filter((o) => !o.own).map((o) => Number(o.amount))
  );
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (!Number.isFinite(lo)) lo = hi = 1;
  // A margin either side, so the cheapest and dearest dots are not drawn on the strip's edges, and a
  // read of one price still has an axis.
  lo = lo / 1.25;
  hi = hi * 1.25;
  // A narrow read is widened to the 1-2-5 values around it until the scale has a few labelled lines
  // (#2464) — a read of one price is otherwise a single line, and a scale of one figure says nothing.
  while (oneTwoFiveTicks(lo, hi, [1, 2, 5]).length < FEWEST_TICKS) {
    lo = oneTwoFiveBelow(lo);
    hi = oneTwoFiveAbove(hi);
  }
  const span = Math.log(hi) - Math.log(lo);
  const at = (amount: string | number) => (Math.log(Number(amount)) - Math.log(lo)) / span;

  let anyListings = false;
  const items = targets.map((target): MarketItemView => {
    const item = byId.get(target.colnectId);
    if (!item) {
      return { colnectId: target.colnectId, label: target.label, rows: null, lots: 0, unreadable: 0, truncated: false };
    }
    const highlighted = new Set(target.grades);

    // Colnect's five first, always; then a grade the read met that is not one of them, under the
    // name the page gave it.
    const rowKeys: { key: string; grade: string | null; label: string | null }[] = COLNECT_CONDITIONS.map((g) => ({
      key: g.value,
      grade: g.value,
      label: g.label,
    }));
    const keyOf = (o: StoredMarketOffer) =>
      o.grade !== null && COLNECT_CONDITIONS.some((g) => g.value === o.grade)
        ? o.grade
        : `other:${o.grade ?? ""}:${o.gradeLabel ?? ""}`;
    for (const o of item.offers) {
      const key = keyOf(o);
      if (!rowKeys.some((r) => r.key === key)) {
        rowKeys.push({ key, grade: o.grade, label: o.gradeLabel ?? "Unknown condition" });
      }
    }

    const isOwn = (grade: string | null) => grade !== null && highlighted.has(grade);
    const hasOwnRow = rowKeys.some((r) => isOwn(r.grade));
    const rows = rowKeys.map(({ key, grade, label }): MarketRow => {
      const inRow = item.offers.filter((o) => keyOf(o) === key);
      const notOwn = inRow.filter((o) => !o.own).sort((a, b) => cents(a.amount) - cents(b.amount));
      // A listing the collector said is the whole set (#3087) leaves the stamp's figures for the offer's
      // — and where the offer is no longer a set, it is no single stamp's price either.
      const listed = notOwn.filter((o) => verdictOf(o) !== "out" && verdictOf(o) !== "set");
      if (isSet && highlighted.size > 0) {
        for (const o of notOwn) {
          if (verdictOf(o) !== "set" || !isOwn(o.grade)) continue;
          wholeOffer.push({ saleCode: o.saleCode ?? null, amount: o.amount, converted: o.converted, original: o.original, note: o.note, kind: "listing" });
        }
      }
      const sorted = listed.map((o) => cents(o.amount));
      const listing = (o: StoredMarketOffer): MarketListing => ({
        saleCode: o.saleCode ?? null,
        amount: o.amount,
        position: at(o.amount),
        converted: o.converted,
        original: o.original,
        note: o.note,
        setLike: setLikeMatches(o.note),
        verdict: verdictOf(o),
      });
      // Of the listings at the lowest price, one whose note looks like a set and is unsettled is the
      // one named — the warning is about the price, whichever listing asks it.
      const atLowest = listed.filter((o) => cents(o.amount) === sorted[0]).map(listing);
      const lowestListing = atLowest.find((l) => lowestMayBeSet({ lowestListing: l })) ?? atLowest[0] ?? null;
      // A listing left out (#3085) is still drawn, struck, so the card has something to show.
      if (notOwn.length > 0) anyListings = true;
      const known = COLNECT_CONDITIONS.find((g) => g.value === key);
      const mine = (grade !== null && conditionNames.get(grade)) || [];
      const lowest = sorted.length ? fromCents(sorted[0]) : null;
      const median = sorted.length ? fromCents(medianCents(sorted)) : null;
      const others = sorted.slice(1);
      return {
        key,
        name: mine.length > 0 ? mine.join(" / ") : (label ?? key),
        colnectGrade: mine.length > 0 && known ? known.abbrev : null,
        highlighted: isOwn(grade),
        receded: hasOwnRow && !isOwn(grade),
        dots: listed.map((o) => ({
          amount: o.amount,
          position: at(o.amount),
          converted: o.converted,
          original: o.original,
          note: o.note,
        })),
        groups: groupByPrice(listed, at),
        lowest,
        median,
        secondLowest: others.length > 0 ? fromCents(others[0]) : null,
        othersMedian: others.length >= 2 ? fromCents(medianCents(others)) : null,
        lowestPosition: lowest === null ? null : at(lowest),
        medianPosition: median === null ? null : at(median),
        count: listed.length,
        ownCount: inRow.length - notOwn.length,
        lowestListing,
        // Named the whole set (#3087) is out of the stamp's figures too; its window puts it back.
        leftOut: notOwn.filter((o) => verdictOf(o) === "out" || verdictOf(o) === "set").map(listing),
      };
    });
    return {
      colnectId: target.colnectId,
      label: target.label,
      rows,
      lots: Math.max(0, item.lots - matchedLots),
      unreadable: item.unreadable,
      truncated: item.truncated,
    };
  });
  // 1-2-5 of every decade in range; where that would crowd the scale, the decades alone.
  const ticks: MarketTick[] = [];
  if (anyListings) {
    let values = oneTwoFiveTicks(lo, hi, [1, 2, 5]);
    if (values.length > MOST_TICKS) values = oneTwoFiveTicks(lo, hi, [1]);
    for (const v of values) {
      const e = Math.floor(Math.log10(v) + 1e-9);
      ticks.push({ label: v >= 1 ? String(Math.round(v)) : v.toFixed(Math.max(0, -e)), position: at(v) });
    }
  }
  // One dot scale for the whole read, as the axis is, so conditions compare by size too (#2473).
  let largestGroup = 0;
  for (const item of items) {
    for (const row of item.rows ?? []) {
      for (const group of row.groups) largestGroup = Math.max(largestGroup, group.count);
    }
  }
  wholeOffer.sort((a, b) => cents(a.amount) - cents(b.amount));
  return {
    items,
    ticks,
    axis: { lo, hi },
    anyListings: anyListings || wholeOffer.length > 0,
    largestGroup,
    wholeOffer,
    lotsUnchecked: stored?.lotsUnchecked ?? 0,
  };
}

/** Listings sorted cheapest first, one entry per price. */
function groupByPrice(
  listed: readonly StoredMarketOffer[],
  at: (amount: string) => number
): MarketDotGroup[] {
  const groups: MarketDotGroup[] = [];
  for (const o of listed) {
    let group = groups.at(-1);
    if (!group || cents(group.amount) !== cents(o.amount)) {
      group = { amount: o.amount, position: at(o.amount), count: 0, converted: false, originals: [], notes: [] };
      groups.push(group);
    }
    group.count += 1;
    if (o.converted) group.converted = true;
    if (o.converted && o.original) group.originals.push(o.original);
    if (o.note) group.notes.push(o.note);
  }
  return groups;
}

/** The step a click undercuts by, where the platform states none. */
export const DEFAULT_MARKET_PRICE_STEP = "0.01";

/**
 * The price a click on a market price sets: that price less the step, and never below a cent — an
 * offer cannot be listed for nothing, and a step that would take it there leaves it at the smallest
 * price there is.
 */
export function priceUnder(amount: string, step: string | null | undefined): string {
  const stepCents = cents(step && Number(step) > 0 ? step : DEFAULT_MARKET_PRICE_STEP);
  return fromCents(Math.max(1, cents(amount) - stepCents));
}

// ── The offer's side ───────────────────────────────────────────────────────────────────────────────

/** The part of an offer's item row (`OfferPlatformItem`) a market read is built from. */
export interface MarketItemSource {
  colnectItemId: string | null;
  colnectGrade: string | null;
  /** The variant the row is listed under (#616), named by its catalogue number. */
  catalogItemVariant: string | null;
  catalogNumbers: readonly string[];
  label: string;
  /** Set on an unknown-variant umbrella whose item-ID cannot be derived because its variants are not
   *  all priced (#617) — the row has no item, but nothing is missing a link (#2905). */
  unpricedVariantStampId?: string | null;
  /** How many of the offer's copies the row stands for (#3087). */
  copyCount?: number;
}

/**
 * The Colnect items an offer is listed under, in the order its sets list them, each with the grades
 * its copies are in. An umbrella reads the variant it is listed under (#616) — that is the item its
 * row carries — and a row with no item (unmatched) is not one there is a market to read for.
 */
export function colnectMarketTargets(rows: readonly MarketItemSource[]): MarketItemTarget[] {
  const targets = new Map<string, { colnectId: string; label: string; grades: string[]; copies?: number }>();
  for (const row of rows) {
    const id = row.colnectItemId?.trim();
    if (!id) continue;
    let target: { colnectId: string; label: string; grades: string[]; copies?: number } | undefined = targets.get(id);
    if (!target) {
      target = { colnectId: id, label: row.catalogItemVariant ?? row.catalogNumbers[0] ?? row.label, grades: [] };
      targets.set(id, target);
    }
    if (row.colnectGrade && !target.grades.includes(row.colnectGrade)) target.grades.push(row.colnectGrade);
    if (row.copyCount !== undefined) target.copies = (target.copies ?? 0) + row.copyCount;
  }
  return [...targets.values()];
}

/**
 * Why an offer has no Colnect item to read (#2905), or null when it has one.
 *
 * - `not-linked` — a stamp still has no Colnect item-ID: the *Missing links* filter's offer.
 * - `variant-unknown` — every item-less row is an unknown-variant umbrella whose variants are not all
 *   priced (#617), so which variant it lists under is not known yet. Nothing is missing a link — the
 *   *Linked* filter keeps such an offer — so the column must not say *not linked*.
 */
export type ColnectMarketGap = "not-linked" | "variant-unknown";

export function colnectMarketGap(rows: readonly MarketItemSource[]): ColnectMarketGap | null {
  if (rows.some((r) => r.colnectItemId?.trim())) return null;
  const itemless = rows.filter((r) => !r.colnectItemId?.trim());
  return itemless.length > 0 && itemless.every((r) => r.unpricedVariantStampId) ? "variant-unknown" : "not-linked";
}

/** What the offer's screen draws the Colnect market card from. */
export interface OfferColnectMarket {
  /** What a read asks the Assistant about — empty when no stamp of the offer is linked to Colnect. */
  targets: MarketItemTarget[];
  /** Why {@link targets} is empty (#2905); null when it is not. */
  gap: ColnectMarketGap | null;
  view: ColnectMarketView;
  /** When the last read was taken, null before the first. */
  readAt: Date | null;
  /** The step a click undercuts by, 2-dp, in {@link currency}. */
  step: string;
  /** The offer's currency, which every figure on the card is in. */
  currency: string;
}

// ── A Prepare row's line (#2808) ──────────────────────────────────────────────────────────────────

/** One condition of an item, as a Prepare row states it: the figures beside the strip, no strip. */
export interface MarketHeadlineRow {
  key: string;
  name: string;
  colnectGrade: string | null;
  lowest: string | null;
  median: string | null;
  /** {@link MarketRow.secondLowest} and {@link MarketRow.othersMedian} (#3039). */
  secondLowest: string | null;
  othersMedian: string | null;
  count: number;
  ownCount: number;
  /** {@link MarketRow.lowestListing} and {@link MarketRow.leftOut} (#3085). */
  lowestListing: MarketListing | null;
  leftOut: MarketListing[];
}

/** One Colnect item of an offer, as a Prepare row states it. */
export interface MarketHeadlineItem {
  colnectId: string;
  label: string;
  /** The item is not in the last read — read again to see it. */
  unread: boolean;
  /** The offer's own condition(s) of the item — the rows the offer's card highlights. Empty when the
   *  offer's condition maps to no Colnect grade, which the offer's screen shows in full. */
  rows: MarketHeadlineRow[];
}

/**
 * What a row of the Prepare screen says about a read (#2808): per item, only the condition the offer
 * is in — the highlighted row of the offer's card (#2463), the one it prices from — with its lowest
 * price, its median and its number of offers. The other conditions and the strip stay on the offer's
 * own screen: a row of a long list has room for the figure the price is set from and little else.
 */
export function colnectMarketHeadline(view: ColnectMarketView): MarketHeadlineItem[] {
  return view.items.map((item) => ({
    colnectId: item.colnectId,
    label: item.label,
    unread: item.rows === null,
    rows: (item.rows ?? [])
      .filter((row) => row.highlighted)
      .map((row) => ({
        key: row.key,
        name: row.name,
        colnectGrade: row.colnectGrade,
        lowest: row.lowest,
        median: row.median,
        secondLowest: row.secondLowest,
        othersMedian: row.othersMedian,
        count: row.count,
        ownCount: row.ownCount,
        lowestListing: row.lowestListing,
        leftOut: row.leftOut,
      })),
  }));
}

/**
 * A stamp's Colnect market search for the popup's per-stamp lines (#3253): the same search the row's
 * own "Colnect ↗" opens for the first stamp (#2848), in the line's condition — the row's own grade,
 * else the item's, else any item's of the offer (an unread item is still the same offer in the same
 * condition). Null where no condition is known: a condition-less search answers another question.
 */
export function colnectHeadlineMarketUrl(
  items: readonly MarketHeadlineItem[],
  item: MarketHeadlineItem,
  rowKey: string | null = null
): string | null {
  const slugOf = (key: string | null) =>
    key === null ? null : (COLNECT_CONDITIONS.find((g) => g.value === key)?.marketSlug ?? null);
  const itemSlug = (it: MarketHeadlineItem) => it.rows.map((r) => slugOf(r.key)).find((s) => s !== null) ?? null;
  const slug = slugOf(rowKey) ?? itemSlug(item) ?? items.map(itemSlug).find((s) => s !== null) ?? null;
  return colnectMarketUrl(item.colnectId, slug);
}

/** A whole offer's Colnect figures (#2848): its items' figures added up, for an offer that is a set. */
export interface MarketHeadlineTotal {
  /** The items' lowest prices added up, 2-dp. */
  lowest: string;
  /** The items' medians added up, 2-dp. */
  median: string;
  /** The same items' second-lowest prices added up (#3039), 2-dp — null when one of them has a single
   *  listing, since a sum missing a stamp would read lower than the lowest one. */
  secondLowest: string | null;
  /** How many items the sums hold — all of them where a whole-offer listing (#3087) stands for the
   *  offer. */
  priced: number;
  /** How many items the offer has on Colnect. */
  of: number;
  /** Whole-offer listings among the figures (#3087): lots that are the offer, and listings named the
   *  whole set. 0 for a sum of singles alone. */
  wholeOffer: number;
}

/**
 * The offer as one figure when it holds several Colnect items (#2848, the owner on 2026-12-06: a set
 * is priced as a whole, and a price per stamp says little): each item's lowest price and median in
 * the offer's condition, added up. An item counts only where its line is one condition with offers on
 * it — one unread, in several conditions or with none is left out, and `priced` against `of` says so.
 * Null for an offer of one item, or when no item has a figure.
 */
export function colnectMarketHeadlineTotal(
  items: readonly MarketHeadlineItem[],
  wholeOffer: readonly { amount: string }[] = []
): MarketHeadlineTotal | null {
  if (items.length < 2) return null;
  let lowest = 0;
  let median = 0;
  let secondLowest: number | null = 0;
  let priced = 0;
  for (const item of items) {
    if (item.unread || item.rows.length !== 1) continue;
    const row = item.rows[0];
    if (row.count === 0 || row.lowest === null || row.median === null) continue;
    // In cents, so twenty prices add up to what they say.
    lowest += Math.round(Number(row.lowest) * 100);
    median += Math.round(Number(row.median) * 100);
    secondLowest = secondLowest === null || row.secondLowest === null ? null : secondLowest + Math.round(Number(row.secondLowest) * 100);
    priced += 1;
  }
  if (wholeOffer.length === 0) {
    if (priced === 0) return null;
    return {
      lowest: (lowest / 100).toFixed(2),
      median: (median / 100).toFixed(2),
      secondLowest: secondLowest === null ? null : (secondLowest / 100).toFixed(2),
      priced,
      of: items.length,
      wholeOffer: 0,
    };
  }
  // Whole-offer listings (#3087, the owner on 2026-12-12) take part like any other listing: the
  // offer's candidates are they and the sum of singles — where that sum holds every stamp; a sum of
  // some stamps is no price for the whole offer. Lowest is the cheapest candidate, 2nd lowest the
  // next (the singles' own second-lowest sum among them), median the middle of the whole-offer
  // listings with the singles' summed median.
  const lots = wholeOffer.map((w) => Math.round(Number(w.amount) * 100));
  const full = priced === items.length;
  const asc = (a: number, b: number) => a - b;
  const lowests = [...lots, ...(full ? [lowest] : [])].sort(asc);
  const seconds = [...lots, ...(full ? [lowest, ...(secondLowest === null ? [] : [secondLowest])] : [])].sort(asc);
  const medians = [...lots, ...(full ? [median] : [])].sort(asc);
  return {
    lowest: (lowests[0] / 100).toFixed(2),
    median: (medianCents(medians) / 100).toFixed(2),
    secondLowest: seconds.length > 1 ? (seconds[1] / 100).toFixed(2) : null,
    priced: items.length,
    of: items.length,
    wholeOffer: wholeOffer.length,
  };
}

/**
 * Whether a set offer's read found no Colnect offers at all (#2903): every stamp read, in one
 * condition, with none on sale. The Listing row then says `no offers`, as it does for one stamp,
 * rather than `0 of M stamps` (the owner, 2026-12-08). A stamp unread or in no or several conditions
 * keeps the count, since the read does not say Colnect has nothing.
 */
export function isNoOffersHeadline(items: readonly MarketHeadlineItem[], wholeOffer: readonly unknown[] = []): boolean {
  return items.length > 1 && wholeOffer.length === 0 && items.every((item) => !item.unread && item.rows.length === 1 && item.rows[0].count === 0);
}

/**
 * Whether a set offer's Colnect figure covers only some of its stamps (#2885): the sum then stands
 * for part of the set, and a Listing row flags it so it is not read as the whole set's price.
 */
export function isPartialHeadlineTotal(total: MarketHeadlineTotal | null): boolean {
  return total !== null && total.priced < total.of;
}
