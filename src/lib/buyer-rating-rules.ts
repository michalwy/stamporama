// The buyer rating a collector gives on a marketplace after a sale (#2788) — the pure half.
//
// Colnect lets the seller rate the buyer of a marketplace transaction *Positive*, *Neutral* or
// *Negative*, with a public comment, and **a rating once given cannot be changed** (Colnect's own
// help, *Transaction process › Ratings*). The Assistant never gives it: it fills Colnect's own form
// with what this module proposes and stops, and the collector presses Colnect's button (the owner,
// 2026-12-04, #2788). Afterwards the page states the rating, the Assistant reads it, and the instance
// records it on the sale — which is the other half of this module: reading what the page printed.

import { COLNECT_PLATFORM_MODULE } from "./platform-modules";

export const BUYER_RATINGS = ["positive", "neutral", "negative"] as const;
export type BuyerRating = (typeof BUYER_RATINGS)[number];

export function isBuyerRating(value: unknown): value is BuyerRating {
  return typeof value === "string" && (BUYER_RATINGS as readonly string[]).includes(value);
}

/** The word a screen prints for each rating. */
export const BUYER_RATING_LABELS: Record<BuyerRating, string> = {
  positive: "Positive",
  neutral: "Neutral",
  negative: "Negative",
};

/**
 * The comment the Assistant proposes (#2788: "Niech proponuje" — Stamporama proposes, the collector
 * edits it in Colnect's own form before submitting).
 *
 * English, because the comment is public on an international site and the buyer's language is not
 * something this sale reliably knows. Short and factual, as Colnect's help asks a rating to describe
 * how smooth the transaction was rather than how anyone felt.
 */
export const DEFAULT_BUYER_RATING_COMMENT = "Smooth transaction and prompt payment. Thank you!";

/** The fulfillment statuses (#191) in which the buyer has paid. */
const PAID_STATUSES: ReadonlySet<string> = new Set(["paid", "packed", "sent", "received"]);

/** What the Assistant fills into the rating form: a rating and a comment, both editable there. */
export interface BuyerRatingDraft {
  rating: BuyerRating;
  comment: string;
}

/**
 * The rating to propose for a sale, or null when none should be proposed.
 *
 * *Positive* once the buyer has paid — that is what the buyer's side of a marketplace transaction is.
 * Nothing before payment and nothing for a cancelled sale: what a buyer who has not paid deserves is
 * the collector's judgement, not a default, and proposing *Positive* there would be the one draft
 * that is wrong by construction. Nothing either once a rating is recorded: it cannot be given twice.
 */
export function proposeBuyerRating(sale: {
  status: string;
  buyerRating: string | null;
}): BuyerRatingDraft | null {
  if (sale.buyerRating) return null;
  if (!PAID_STATUSES.has(sale.status)) return null;
  return { rating: "positive", comment: DEFAULT_BUYER_RATING_COMMENT };
}

/**
 * What the sale's screen offers to have the Assistant fill on Colnect (#2792), or null where it
 * offers nothing: a sale on another platform, one with no transaction link to open, or one
 * {@link proposeBuyerRating} proposes nothing for.
 */
export function saleBuyerRatingDraft(sale: {
  platformModule: string | null;
  transactionUrl: string | null;
  status: string;
  buyerRating: string | null;
}): BuyerRatingDraft | null {
  if (sale.platformModule !== COLNECT_PLATFORM_MODULE) return null;
  if (!sale.transactionUrl?.trim()) return null;
  return proposeBuyerRating(sale);
}

/**
 * Read the rating a transaction page states as given, exactly as the page printed it — or null when
 * the text states none.
 *
 * The page's own word leads its line (`Positive`, `Neutral`, `Negative`, followed by the comment);
 * anything else — Colnect's *Rate now* link, a dash, a sentence this build has never seen — is no
 * rating, because recording a guess would mark a buyer rated who was not, or rated the wrong way.
 */
export function parseReportedBuyerRating(text: string | null | undefined): BuyerRating | null {
  const first = (text ?? "").trim().split(/[\s:,.()–—-]+/)[0]?.toLowerCase() ?? "";
  return isBuyerRating(first) ? first : null;
}
