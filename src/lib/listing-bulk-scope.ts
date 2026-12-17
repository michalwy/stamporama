import type { PrepareOffer } from "./offers/prepare";
import { pricingReadyFor } from "./offer-rules";
import { isCoverReadinessBlocker } from "./offer-photo-readiness";

/**
 * The Listing screen's bulk actions with **nothing ticked** (#3029), pure and Prisma-free. The owner
 * (2026-12-12): the selection bar's buttons should not need a selection — with no offer ticked, an
 * action reaches **every offer the current tab and filters match**, on every page, not only the rows
 * loaded so far. The screen gathers the whole filtered list (`gatherRemainingPages`), keeps the offers
 * the action applies to ({@link listingBulkTargets}) and asks first, naming the count
 * ({@link listingBulkConfirm}); with offers ticked every button acts on the ticked rows in view, as
 * before.
 *
 * Left out on purpose: *Delete offers* (cannot be undone — only ever the offers ticked by hand),
 * *↓ ZIP* and the Easy Uploader bundle (one archive built in one request; a whole list is the size
 * that request was not meant for), and *List on <platform>* (the Ready for listing tab's own
 * *List all* already covers it, #2907).
 */
export type ListingBulkAction =
  | "estimated"
  | "cost"
  | "clear"
  | "covers"
  | "link"
  | "market"
  | "ready"
  | "regenerate"
  // The Price review tab's own (#3046): read the offers whose Colnect read predates their due date,
  // and record a review of the price as it stands.
  | "review-market"
  | "reviewed";

type BulkOffer = Pick<
  PrepareOffer,
  "id" | "offerNo" | "state" | "listingType" | "price" | "startingPrice" | "suggestedPrice" | "costPrice" | "readyBlockers"
> & {
  /** No Estimated because only some stamps have one (#3047). Absent reads as none. */
  estimatePartial?: unknown;
  colnectMarket: { targets: readonly unknown[]; readAt: Date | string | null } | null;
  /** The price review's state (#3046); only the Price review tab's actions read it. */
  pricing?: { review: { due: boolean; readFresh: boolean } | null };
};

/** Due for a price review and its Colnect read is older than its due date (#3046) — what *Check
 *  Colnect market* reaches on the Price review tab: the read a review needs first. */
export function colnectMarketStaleForReview(offer: Pick<BulkOffer, "colnectMarket" | "pricing">): boolean {
  const review = offer.pricing?.review;
  return colnectReadable(offer) && !!review?.due && !review.readFresh;
}

/** The offer has no stated price yet — the figure *Use estimated price* fills. */
export function unpricedOffer(offer: Pick<BulkOffer, "listingType" | "price" | "startingPrice">): boolean {
  return !pricingReadyFor(offer.listingType, "ready", offer.price, offer.startingPrice);
}

/**
 * What *Use estimated price* takes: no stated price yet, and an Estimated value — or a partial one
 * (#3047), so that an offer whose Estimated covers only some of its stamps is named in the run with
 * that reason rather than left out without a word. The server never prices such an offer.
 */
export function estimatedPriceTarget(
  offer: Pick<BulkOffer, "listingType" | "price" | "startingPrice" | "suggestedPrice" | "estimatePartial">
): boolean {
  return unpricedOffer(offer) && (offer.suggestedPrice !== null || (offer.estimatePartial ?? null) !== null);
}

/** How many of the offer's photos its ready gate still wants checked for symbols (#1665). */
export function uncheckedCovers(offer: Pick<BulkOffer, "readyBlockers">): number {
  return offer.readyBlockers.find(isCoverReadinessBlocker)?.count ?? 0;
}

/** A stamp of the offer is linked to Colnect, so its market can be read (#2808). */
export function colnectReadable(offer: Pick<BulkOffer, "colnectMarket">): boolean {
  return (offer.colnectMarket?.targets.length ?? 0) > 0;
}

/** Linked to Colnect and its market never read (in the offer's currency) — what *Check Colnect
 *  market* reaches with nothing ticked (the owner, 2026-12-12: "nie mają jeszcze pobranych cen i są
 *  podlinkowane"). A ticked offer is read again whatever it has. */
export function colnectMarketUnread(offer: Pick<BulkOffer, "colnectMarket">): boolean {
  return colnectReadable(offer) && offer.colnectMarket!.readAt === null;
}

/** The offers of the whole filtered list one action applies to, in the list's order. */
export function listingBulkTargets<T extends BulkOffer>(action: ListingBulkAction, offers: readonly T[]): T[] {
  switch (action) {
    case "estimated":
      return offers.filter(estimatedPriceTarget);
    case "cost":
      return offers.filter((o) => unpricedOffer(o) && o.costPrice !== null);
    case "clear":
      // A Ready offer must keep its price (#336), so only those still being prepared lose theirs.
      return offers.filter((o) => o.state === "preparing" && !unpricedOffer(o));
    case "covers":
      return offers.filter((o) => uncheckedCovers(o) > 0);
    case "link":
      return offers.filter((o) => o.readyBlockers.some((b) => b.code === "missing-catalog-id"));
    case "market":
      return offers.filter(colnectMarketUnread);
    case "ready":
      return offers.filter((o) => o.state === "preparing");
    case "regenerate":
      return [...offers];
    case "review-market":
      return offers.filter(colnectMarketStaleForReview);
    case "reviewed":
      return offers.filter((o) => !!o.pricing?.review?.due);
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What each action does to one offer, after "the …" in the confirmation. */
const WHAT: Record<ListingBulkAction, { title: string; label: string; reach: string; then: string }> = {
  estimated: {
    title: "Use the estimated price",
    label: "Use estimated price",
    reach: "have no price yet and an estimated value to take",
    then: "Each gets its estimated value, never less than the platform's minimum price. Offers with a price keep it.",
  },
  cost: {
    title: "Use cost as price",
    label: "Use cost as price",
    reach: "have no price yet and a known cost to take",
    then: "Each gets what its copies cost, never less than the platform's minimum price. Offers with a price keep it.",
  },
  clear: {
    title: "Clear prices",
    label: "Clear prices",
    reach: "are being prepared and have a price",
    then: "Each loses its asking price (an auction its starting price), as emptying the row's price field does — only in the app; nothing is sent to Colnect. Ready offers keep theirs.",
  },
  covers: {
    title: "Check covers",
    label: "Check covers",
    reach: "have photos not yet checked for symbols",
    then: "Their photos are walked one after another, as with ticked offers.",
  },
  link: {
    title: "Link all",
    label: "Link all",
    reach: "have a stamp not yet linked",
    then: "Each unlinked stamp's search opens in the Assistant, one after another. Keep this screen open until the walk ends.",
  },
  market: {
    title: "Check Colnect market",
    label: "Check Colnect market",
    reach: "are linked to Colnect and have no Colnect price read yet",
    then: "Colnect's market is read for each, one after another in your own Colnect session, a few seconds apart — a failed read stops the rest, and Stop reading ends it at any time. Nothing is sent to Colnect.",
  },
  ready: {
    title: "Mark ready",
    label: "Mark ready",
    reach: "are still being prepared",
    then: "Missing or out-of-date photos are generated first and the offer turns ready once they are done; an offer that cannot be readied is named below the bar.",
  },
  "review-market": {
    title: "Check Colnect market",
    label: "Check Colnect market",
    reach: "are linked to Colnect and were last read before they became due for review",
    then: "Colnect's market is read for each, one after another in your own Colnect session, a few seconds apart — a failed read stops the rest, and Stop reading ends it at any time. Then Review prices judges them on the fresh read. Nothing is sent to Colnect.",
  },
  reviewed: {
    title: "Mark reviewed, price kept",
    label: "Mark reviewed",
    reach: "are due for a price review",
    then: "Each keeps its price and counts as reviewed today, so it leaves this tab until its period runs out again. Nothing is read or sent.",
  },
  regenerate: {
    title: "Regenerate photos",
    label: "Regenerate",
    reach: "match",
    then: "Their listing photos are queued for re-rendering. Current images keep being served until a run finishes, so anything already uploaded is unaffected.",
  },
};

/** The confirmation before an action runs on the whole filtered list: how many it reaches of how many
 *  the filters match, and what it does. */
export function listingBulkConfirm(
  action: ListingBulkAction,
  targets: number,
  matched: number,
  scope: "filtered" | "ticked" = "filtered"
): { title: string; message: string; actionLabel: string } {
  const what = WHAT[action];
  const of = scope === "ticked" ? "ticked" : "the filters match on this tab, on every page,";
  const which =
    targets === matched
      ? matched === 1
        ? "The one offer"
        : `All ${matched} offers`
      : `${targets} of the ${plural(matched, "offer", "offers")}`;
  const reach =
    action === "regenerate"
      ? `All ${plural(matched, "offer", "offers")} the filters match on this tab, on every page.`
      : scope === "ticked"
        ? `${which} ticked ${what.reach}.`
        : `${which} ${of} ${what.reach}.`;
  return {
    title: `${what.title} for ${plural(targets, "offer", "offers")}?`,
    message:
      scope === "ticked"
        ? `${reach} ${what.then}`
        : `Nothing is ticked, so this reaches the whole filtered list. ${reach} ${what.then}`,
    actionLabel: `${what.label} (${targets})`,
  };
}

/** Why nothing ran: the whole filtered list was read and no offer in it is one the action applies to. */
export function listingBulkNothing(action: ListingBulkAction, matched: number): string {
  if (matched === 0) return "No offer matches these filters.";
  return `None of the ${plural(matched, "offer", "offers")} the filters match ${WHAT[action].reach}.`;
}
