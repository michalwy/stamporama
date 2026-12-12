// Price review of live listings (#3046, the owner 2026-12-12) — the pure half: when a live offer is
// due for a re-check of its price, whether a Colnect read is fresh enough to review it on, and
// whether a re-priced figure is worth an update on the marketplace. No Prisma, so `test:unit`
// covers it; the database half is `price-review-store.ts`.
//
// The owner's rules, as decided on 2026-12-12:
// - The period is the platform's (`Platform.priceReviewDays`); none set, nothing is ever due.
// - An offer carries two dates, when its price was last **set** and when a review last **kept** it;
//   the period runs from the **later** one.
// - Editing the strategy that set the price makes the offer due at once.
// - A change is significant when it moves the price by at least the platform's percentage — relative,
//   never an amount — **or** when it takes the offer into or out of first place among the other
//   sellers on Colnect. Anything smaller keeps the price and records the review.

const DAY_MS = 24 * 60 * 60 * 1000;

/** The longest price review period a platform may state (#3046): ten years. */
export const PRICE_REVIEW_DAYS_MAX = 3650;

/** The states whose price is on a marketplace and can go stale: up, or up and paused. `pending`
 *  (posted, still waiting for the marketplace's approval) is not reviewed — it is not up yet. */
export const PRICE_REVIEW_STATES = ["active", "paused"] as const;
export type PriceReviewState = (typeof PRICE_REVIEW_STATES)[number];

/** What makes an offer due: its period ran out, or its strategy was edited after its price. */
export type PriceReviewReason = "period" | "strategy";

export interface PriceReviewInput {
  /** When the stated price last changed; null on an offer never dated (the migration dated them all,
   *  so this is a fallback only). */
  priceSetAt: Date | null;
  priceReviewedAt: Date | null;
  /** The fallback chain the migration used for `priceSetAt`: the listing date, else creation. */
  listingDate: Date | null;
  createdAt: Date;
  /** When the strategy that set the price last had its rules changed; null when the price was not
   *  set by a strategy (typed, or from before strategies were remembered). */
  strategyChangedAt: Date | null;
  /** The platform's review period in days; null is review off. */
  periodDays: number | null;
}

export interface PriceReviewStatus {
  /** The later of price set and reviewed — what the period counts from. */
  reference: Date;
  /** When the period runs out; null with no period. */
  periodDueAt: Date | null;
  due: boolean;
  /** Why it is due, the period first when both hold; null when not due. */
  reason: PriceReviewReason | null;
  /** Since when it has been due: the period's end, or the strategy's edit. Null when not due. */
  dueSince: Date | null;
  /** A Colnect read taken at or after this counts as fresh for the review; null when not due. For
   *  the period it is the period's end — a read from before then is as stale as the price. For a
   *  strategy edit alone it is the reference: the market read since the price was last set or
   *  reviewed still stands, and only the rules changed. */
  freshReadFrom: Date | null;
}

/** The later of two dates, either of which may be missing. */
function later(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

/** Whether a live offer is due for a price review at `now`, and why. */
export function priceReviewStatus(input: PriceReviewInput, now: Date): PriceReviewStatus {
  const set = input.priceSetAt ?? input.listingDate ?? input.createdAt;
  const reference = later(set, input.priceReviewedAt) ?? set;
  const days = input.periodDays !== null && input.periodDays > 0 ? input.periodDays : null;
  if (days === null) {
    return { reference, periodDueAt: null, due: false, reason: null, dueSince: null, freshReadFrom: null };
  }
  const periodDueAt = new Date(reference.getTime() + days * DAY_MS);
  if (periodDueAt.getTime() <= now.getTime()) {
    return { reference, periodDueAt, due: true, reason: "period", dueSince: periodDueAt, freshReadFrom: periodDueAt };
  }
  const changed = input.strategyChangedAt;
  if (changed && changed.getTime() > reference.getTime() && changed.getTime() <= now.getTime()) {
    return { reference, periodDueAt, due: true, reason: "strategy", dueSince: changed, freshReadFrom: reference };
  }
  return { reference, periodDueAt, due: false, reason: null, dueSince: null, freshReadFrom: null };
}

/** Whether a Colnect read taken at `readAt` is fresh enough to review this offer on. A read is never
 *  fresh before the price it would judge was set or last reviewed. */
export function priceReviewReadIsFresh(status: PriceReviewStatus, readAt: Date | null): boolean {
  if (!readAt) return false;
  const from = status.freshReadFrom ?? status.reference;
  return readAt.getTime() >= from.getTime();
}

// ── Significance ───────────────────────────────────────────────────────────────────────────────────

/** First place among the **other** sellers: strictly cheaper than the lowest of them (a tie is not
 *  first). Null when it cannot be said — no stated price, or the market not known for every stamp. */
export function isFirstOnColnect(price: string | null, othersLowest: string | null, knownForEveryStamp: boolean): boolean | null {
  if (price === null || Number(price) <= 0) return null;
  if (!knownForEveryStamp) return null;
  if (othersLowest === null) return true; // nobody else sells it
  return cents(price) < cents(othersLowest);
}

export type PriceReviewVerdict =
  /** The figure stays; the review is recorded. */
  | { action: "keep"; why: "no-change" | "within-threshold"; changePct: number | null }
  /** The figure changes; on a live listing that makes the offer out of date (*Needs action*). */
  | { action: "update"; why: "threshold" | "first-place" | "no-price"; changePct: number | null };

export interface PriceChangeInput {
  /** The stated figure now; null or 0.00 when there is none. */
  current: string | null;
  /** What the strategy gives. */
  proposed: string;
  /** The platform's threshold in %; null counts every move. */
  thresholdPct: number | null;
  /** First place before and after, from {@link isFirstOnColnect}; null where unknown. */
  firstBefore: boolean | null;
  firstAfter: boolean | null;
}

function cents(amount: string): number {
  return Math.round(Number(amount) * 100);
}

/** The relative change from `current` to `proposed`, in %, one decimal; null without a current price. */
export function priceChangePct(current: string | null, proposed: string): number | null {
  if (current === null) return null;
  const from = cents(current);
  if (from <= 0) return null;
  return Math.round(((cents(proposed) - from) / from) * 1000) / 10;
}

/** Whether a re-priced figure is worth an update: the owner's relative threshold, or a change of
 *  first place on Colnect, whichever applies. */
export function priceReviewVerdict(input: PriceChangeInput): PriceReviewVerdict {
  const changePct = priceChangePct(input.current, input.proposed);
  if (input.current === null || cents(input.current) <= 0) {
    return { action: "update", why: "no-price", changePct: null };
  }
  if (cents(input.current) === cents(input.proposed)) return { action: "keep", why: "no-change", changePct: 0 };
  if (input.firstBefore !== null && input.firstAfter !== null && input.firstBefore !== input.firstAfter) {
    return { action: "update", why: "first-place", changePct };
  }
  const threshold = input.thresholdPct ?? 0;
  // Compared in cents, so a figure exactly on the threshold counts as reaching it.
  const moved = Math.abs(cents(input.proposed) - cents(input.current)) * 100;
  if (moved >= threshold * cents(input.current)) return { action: "update", why: "threshold", changePct };
  return { action: "keep", why: "within-threshold", changePct };
}

/** The verdict in the collector's words, for the preview's Result column. */
export function describePriceReviewVerdict(verdict: PriceReviewVerdict, thresholdPct: number | null): string {
  if (verdict.action === "keep") {
    return verdict.why === "no-change" ? "Keep — no change" : `Keep — within ${formatPct(thresholdPct ?? 0)}`;
  }
  if (verdict.why === "first-place") return "Update — first place changes";
  if (verdict.why === "no-price") return "Update — no price yet";
  return "Update";
}

/** A percentage as the screens write it: no trailing zeros, at most one decimal. */
export function formatPct(pct: number): string {
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

/** A price change as the Review prices dialog's Change column writes it: signed, whole percent, so
 *  the column lines up (#3097). A change that rounds to nothing still shows its direction: "<1%". */
export function formatChangePct(pct: number): string {
  if (pct === 0) return "0%";
  const sign = pct > 0 ? "+" : "−";
  const whole = Math.round(Math.abs(pct));
  return whole === 0 ? `${sign}<1%` : `${sign}${whole}%`;
}

/** Whole days from `from` to `to`, rounded down; never negative. */
export function daysBetween(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / DAY_MS));
}

/** How a Listing row says why and since when an offer is due: "Due 18 days ago", "Strategy edited
 *  today". */
export function priceReviewDueWords(reason: PriceReviewReason, dueSince: Date, now: Date): string {
  const days = daysBetween(dueSince, now);
  const when = days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
  return reason === "strategy" ? `Strategy edited ${when}` : `Due ${when}`;
}
