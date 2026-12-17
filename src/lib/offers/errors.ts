import "server-only";
import type { OfferState } from "../offer-rules";

// Why an offer action is refused: the reasons a domain guard names, the error it raises, and the
// words a refusal uses for the move it refused. Split out of `offers.ts` (#3301); everything else in
// `src/lib/offers/` stands on this file, and it imports none of them.

export type OfferBlockReason =
  /** A merge (#3055/#3073) asked of two offers it cannot join — the same one, another platform, or one no
   *  longer being prepared. */
  | "not-joinable"
  | "not-eligible"
  | "terminal"
  | "bad-transition"
  | "no-platform"
  | "no-currency"
  | "empty"
  | "sold-set"
  /** Going live (#336) without an asking price set. */
  | "unpriced"
  /** A reorder (#306) did not carry the current composition — the client is stale. */
  | "bad-order"
  /** Recording a listing (#412) without the URL that *is* the record. */
  | "no-url"
  /** A listing URL whose sale code (#696) another offer in the collection already holds — two
   *  offers claiming one live listing. */
  | "duplicate-listing"
  /** Marking an offer ready (#418) while a listing precondition (#406) still fails. */
  | "listing-preconditions"
  /** Going live, or adding to a live listing (#639), with a copy promised in an agreed trade. Its
   *  own reason rather than a second wording of `not-eligible`: what is wrong is not the copy but a
   *  commitment made elsewhere, and the fix is on the trade's screen. */
  | "trade-committed"
  /** A Facebook auction (#1544; ADR-0061) missing its group, or naming one it may not. */
  | "facebook-group"
  /** A copy put into a second Facebook auction while one it is in is up (ADR-0061 §5). */
  | "facebook-auction"
  /** *Remove sets sold elsewhere* (#1805) with nothing to remove, or with nothing left to sell after
   *  it — the second is a listing to close, not to trim. */
  | "sold-elsewhere"
  /** Publishing a Ready offer (#2114) while its images are being made again. */
  | "photos-generating";

/** Raised when an offer action is refused by a domain guard. `message` is user-facing; the
 * server action maps it to an `{ status: "error" }` response. */
export class OfferActionBlockedError extends Error {
  readonly reason: OfferBlockReason;
  constructor(reason: OfferBlockReason, message: string) {
    super(message);
    this.name = "OfferActionBlockedError";
    this.reason = reason;
  }
}

/** How a refusal names the move it refused — "Add at least one set before …". */
export function transitionVerb(to: OfferState): string {
  if (to === "active") return "activating";
  if (to === "pending") return "submitting this offer for approval";
  return "marking this offer ready";
}
