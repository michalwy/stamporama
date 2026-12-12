// The **Colnect market handoff** (#2454): how "read what Colnect's market asks for this offer's
// stamps" crosses from an offer's own screen into the extension, and how the read crosses back.
//
// The close handoff's contract again (#729), on a seventh element: the page writes a task into a
// hidden node as JSON, the extension answers with `data-*` attributes on that same node, and the page
// keeps owning it. A node of its own, because the listing and close nodes on the same screen carry
// their own answers and two answers on one node overwrite each other.
//
// **The extension reads; the page records.** What crosses back is the read as the pages printed it —
// prices in the currency Colnect showed them in, conditions as Colnect's grade numbers, each listing's
// seller — and what any of it means here (which condition is the collector's, which listing is their
// own, what a price is in the offer's currency) is the instance's to decide, #407's rule.
//
// Mirrored by hand in `src/app/c/[collectionSlug]/offers/assistant-market-handoff.ts` — separate
// builds, no import path between them.

import type { ColnectMarketLotRead, ColnectMarketOfferRead, ColnectSaleItemRead } from "../platform/colnect/market";

/** Element id the task lives in, and the node whose attributes carry the read back. */
export const MARKET_ELEMENT_ID = "stamporama-assistant-colnect-market";

/** One Colnect item to read — a stamp of the offer, or the variant it is listed under (#616). */
export interface MarketTaskItem {
  colnectId: string;
  /** What the offer calls it — its catalogue number — for the sentences the run reports. */
  label: string;
}

/**
 * The offer as a whole (#3087), for telling which lots on the market could be it: one Colnect grade
 * per stamp it holds. Sent only for an offer of several stamps, one copy each, every one in a single
 * grade — the only offer a lot can be. Which lot *is* the offer the instance decides, off the items
 * the lot's page names; this only says which lots' pages are worth opening.
 */
export interface MarketWholeOffer {
  grades: string[];
}

/** What the page writes into the element when the collector presses the button. */
export interface MarketTask {
  offerId: string;
  collectionId: string;
  items: MarketTaskItem[];
  wholeOffer?: MarketWholeOffer;
}

export interface MarketHandoff {
  v: 1;
  /** Identifies this read, so an answer states which one it answers. Any non-empty string. */
  requestId: string;
  task: MarketTask;
}

/** What one item's listings turned out to be. */
export interface MarketItemRead {
  colnectId: string;
  offers: ColnectMarketOfferRead[];
  lots: number;
  /** The lots among them (#3087) — kept in the worker to pick the ones whose page is read; not sent
   *  back to the page, which gets {@link MarketRead.lots} instead. */
  lotListings?: ColnectMarketLotRead[];
  unreadable: number;
  /** Pages read, and whether there were more than {@link COLNECT_MARKET_MAX_PAGES} allows. */
  pages: number;
  truncated: boolean;
}

/** A lot that could be the offer (#3087), with the items its own page names. */
export interface MarketLotRead extends Omit<ColnectMarketLotRead, "grades" | "count"> {
  items: ColnectSaleItemRead[];
}

/** The whole read, as it goes back to the page. */
export interface MarketRead {
  /** The Colnect login the pages were read as — whose listings are the collector's own. */
  signedInAs: string | null;
  items: MarketItemRead[];
  /** Lots that could be the offer, each read off its own page (#3087). Absent for a task with no
   *  {@link MarketTask.wholeOffer}. */
  lots?: MarketLotRead[];
  /** Lots that could be the offer but whose page was not read — past {@link MARKET_MAX_LOT_PAGES}, or
   *  past the time the lot pages may take. */
  lotsUnchecked?: number;
}

/** At most this many lot pages in one read (#3087) — a safety ceiling, not a sample: the owner wanted
 *  no small cap, series often having more than five stamps. */
export const MARKET_MAX_LOT_PAGES = 50;

/**
 * Whether a lot on the list could be the offer (#3087): as many items as the offer has stamps, their
 * conditions the offer's, one for one, and a title count (where it states one) that agrees. Only such
 * a lot's own page is worth opening.
 */
export function lotCouldBeOffer(lot: ColnectMarketLotRead, whole: MarketWholeOffer): boolean {
  if (whole.grades.length < 2 || lot.grades.length !== whole.grades.length) return false;
  if (lot.count !== null && lot.count !== whole.grades.length) return false;
  if (lot.grades.some((g) => g === null)) return false;
  const a = [...(lot.grades as string[])].sort();
  const b = [...whole.grades].sort();
  return a.every((g, i) => g === b[i]);
}

/** The lots of a read worth opening (#3087): those that could be the offer, each once — a lot is on
 *  the list of every stamp it holds — cheapest first, so a ceiling reached leaves the dear ones. */
export function lotCandidates(items: readonly MarketItemRead[], whole: MarketWholeOffer): ColnectMarketLotRead[] {
  const out = new Map<string, ColnectMarketLotRead>();
  for (const item of items) {
    for (const lot of item.lotListings ?? []) {
      if (!lot.saleCode || out.has(lot.saleCode) || !lotCouldBeOffer(lot, whole)) continue;
      out.set(lot.saleCode, lot);
    }
  }
  return [...out.values()].sort((x, y) => Number(x.amount) - Number(y.amount));
}

/**
 * How far a read has got.
 *
 * - `running` — Colnect's pages are being read.
 * - `done` — the read is on the node (`data-market-result`), for the page to record.
 * - `error` — nothing was read that this build trusts; the card keeps its last read.
 */
export type MarketHandoffState = "running" | "done" | "error";

export const MARKET_STATE_ATTRIBUTE = "data-market-state";
export const MARKET_REQUEST_ATTRIBUTE = "data-market-request";
export const MARKET_MESSAGE_ATTRIBUTE = "data-market-message";
export const MARKET_RESULT_ATTRIBUTE = "data-market-result";

/** At most this many items in one read — an offer of a few hundred different stamps is a lot that is
 *  not priced off a strip per stamp, and reading it would be minutes of pages. */
export const MARKET_MAX_ITEMS = 40;

/**
 * Validate whatever the page wrote into the element, or `null`.
 *
 * Each item id is checked to be a plain Colnect item id, because it goes into a path on Colnect.
 */
export function parseMarketHandoff(raw: string | null | undefined): MarketHandoff | null {
  if (!raw || !raw.trim()) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const h = data as Record<string, unknown>;
  if (h.v !== 1) return null;

  const requestId = typeof h.requestId === "string" ? h.requestId.trim() : "";
  if (!requestId) return null;

  const task = h.task;
  if (typeof task !== "object" || task === null) return null;
  const t = task as Record<string, unknown>;
  const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const offerId = str(t.offerId);
  const collectionId = str(t.collectionId);
  if (!offerId || !collectionId || !Array.isArray(t.items)) return null;

  const items: MarketTaskItem[] = [];
  const seen = new Set<string>();
  for (const raw of t.items) {
    if (typeof raw !== "object" || raw === null) return null;
    const i = raw as Record<string, unknown>;
    const colnectId = str(i.colnectId);
    if (!/^\d+$/.test(colnectId)) return null;
    if (seen.has(colnectId)) continue;
    seen.add(colnectId);
    items.push({ colnectId, label: str(i.label) || colnectId });
  }
  if (items.length === 0 || items.length > MARKET_MAX_ITEMS) return null;

  let wholeOffer: MarketWholeOffer | undefined;
  if (t.wholeOffer !== undefined) {
    const w = t.wholeOffer as Record<string, unknown> | null;
    const grades = typeof w === "object" && w !== null && Array.isArray(w.grades) ? w.grades : null;
    if (!grades || grades.length > MARKET_MAX_ITEMS || !grades.every((g) => typeof g === "string" && /^\d+$/.test(g))) {
      return null;
    }
    if (grades.length >= 2) wholeOffer = { grades: grades as string[] };
  }

  return { v: 1, requestId, task: { offerId, collectionId, items, ...(wholeOffer ? { wholeOffer } : {}) } };
}

/** The sentence for a finished read. English and complete: the page renders it as it stands. */
export function describeMarketRead(read: MarketRead): string {
  const count = read.items.reduce((n, i) => n + i.offers.length, 0);
  return `Read ${count} Colnect listing${count === 1 ? "" : "s"}.`;
}
