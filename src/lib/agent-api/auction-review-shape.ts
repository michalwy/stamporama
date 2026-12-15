// What `review_auction_listings` answers, as its view reads it (#3238) — the names, the tabs, the
// photo hosts and the answer's shape.
//
// **Imports nothing**, for two readers at once: the operation (`operations/auction-review.ts`) and
// the view's own bundle (`mcp-views/auction-review/`), which must not pull the server's modules in.
// So a tab the operation sorts a listing into and the tab the view draws are one constant, and the
// photo hosts the view's sandbox is opened to and the hosts the operation passes a photo from are
// one list.

/** The tool's name: the view is opened by it. */
export const REVIEW_AUCTION_LISTINGS_TOOL = "review_auction_listings";

/** The view's folder under `mcp-views/`, and the last part of its address. */
export const AUCTION_REVIEW_VIEW = "auction-review";

/**
 * **The marketplaces' image hosts — and only those** (#3238): the origins a listing's photo may come
 * from. The view's sandbox is opened to exactly these (`csp.resourceDomains`), and the operation
 * passes on a photo address only when it is on one of them, so the view never asks the host for an
 * address the sandbox would refuse.
 *
 * - `a.allegroimg.com` serves Allegro's listing photos (`https://a.allegroimg.com/original/…`,
 *   `…/s400/…`), as the Assistant extension reads them off a listing page.
 * - `www.philasearch.com` serves a Philasearch lot's pictures from the site itself; the lot pages
 *   name them by path, with no other host.
 *
 * The app fetches none of them: the photo loads in the view, from the marketplace, as a picture on
 * the marketplace's own page does.
 */
export const AUCTION_PHOTO_ORIGINS = ["https://a.allegroimg.com", "https://www.philasearch.com"] as const;

/** Whether `address` is a photo the view may draw: `https:` on one of {@link AUCTION_PHOTO_ORIGINS}. */
export function isAuctionPhoto(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return false;
  }
  return url.protocol === "https:" && (AUCTION_PHOTO_ORIGINS as readonly string[]).includes(url.origin);
}

/**
 * The tabs of the full review, in the order drawn, `all` last. A listing is in exactly one of the
 * first four:
 *
 * - `watching` — the collection already follows it (a lot records it);
 * - `nothing_for_goals` — no line of it fills a gap or betters a copy in any goal, at any grade the
 *   listing leaves open — **shown, never dropped** (the issue's decision);
 * - `over_walk_away` — it does something for a goal and today's price is past the walk-away;
 * - `worth_a_look` — the rest: it does something for a goal and the price is not past the walk-away,
 *   or nothing could price it, which is for the collector to judge rather than for a filter.
 */
export const REVIEW_TABS = ["worth_a_look", "watching", "over_walk_away", "nothing_for_goals"] as const;
export type ReviewTab = (typeof REVIEW_TABS)[number];

/** A tab's label, as the view writes it. */
export const REVIEW_TAB_LABELS: Readonly<Record<ReviewTab | "all", string>> = {
  worth_a_look: "Worth a look",
  watching: "Watching",
  over_walk_away: "Over walk-away",
  nothing_for_goals: "Nothing for goals",
  all: "All",
};

/**
 * Where today's price stands against the three figures, each compared as a **hammer price** — the
 * figure a bid box takes, `bid` of each level — since a listing's price is a hammer price too.
 * `unpriced` when there is no price to compare or nothing priced the lot.
 */
export const PRICE_POSITIONS = ["below_floor", "below_fair", "above_fair", "over_walk_away", "unpriced"] as const;
export type PricePosition = (typeof PRICE_POSITIONS)[number];

export const PRICE_POSITION_LABELS: Readonly<Record<PricePosition, string>> = {
  below_floor: "Below the bargain floor",
  below_fair: "Below fair",
  above_fair: "Above fair",
  over_walk_away: "Over walk-away: drop it",
  unpriced: "Not priced",
};

/** `match_goals`' outcomes, as a chip says them — the app's own words on a lot line. */
export const GOAL_OUTCOME_LABELS: Readonly<Record<string, string>> = {
  fills: "Fills gap",
  better: "Better",
  same: "Same tier",
  lower: "Lower",
  kept: "Kept copy",
  not_compared: "Not compared",
  format_not_collected: "Format not collected",
};

/** The outcomes that make a listing worth something to a goal. */
export const GOAL_GAINS: readonly string[] = ["fills", "better"];

// ── The answer ──────────────────────────────────────────────────────────────

/** One level of `recommend_bid`: all-in, and the hammer price that stays inside it. */
export interface ReviewLevel {
  readonly allIn: string;
  readonly bid?: string;
}

/** `recommend_bid`'s three figures for one listing, in the listing's currency. */
export interface ReviewBid {
  readonly currency: string;
  readonly floor?: ReviewLevel;
  readonly fair?: ReviewLevel;
  readonly walkAway?: ReviewLevel;
  /** The same three at the top grade, while some line's grade is open. */
  readonly high?: { readonly floor?: ReviewLevel; readonly fair?: ReviewLevel; readonly walkAway?: ReviewLevel };
  readonly premiumPercent?: number;
  readonly premiumFixed?: string;
  readonly unanchoredLines: number;
  readonly unconvertibleLines: number;
}

/** What one goal says about one line, at one grade — `match_goals`' entry, narrowed. */
export interface ReviewGoal {
  readonly goal: string;
  readonly outcome: string;
  readonly says: string;
  /** `met`, `unmet` or `not_checked` — whether the certificate stated answers the goal's ladder. */
  readonly certificate?: string;
  /** The certificate statuses that would answer it. */
  readonly certificateAccepted?: readonly string[];
  /** The ladder's threshold the stamp's value reached, in the collection's base currency. */
  readonly certificateFrom?: string;
}

/** What the goals say about a line at one of the grades it may be in. */
export interface ReviewGrade {
  readonly condition: string;
  readonly goals: readonly ReviewGoal[];
}

/** One line of a listing: the stamp it names, if it names one, and what it does for the goals. */
export interface ReviewLine {
  /** The stamp as the listing wrote it. */
  readonly written: string;
  /** `resolved`, or why it names no single stamp: `ambiguous`, `no_match`, `unknown_vendor`, … */
  readonly resolution: "resolved" | "unresolved";
  /** Why the line names no stamp, in a sentence; absent when it does. */
  readonly reason?: string;
  readonly stampId?: string;
  /** The stamp's catalogue number as the collector reads it. */
  readonly catalogNumber?: string;
  readonly stamp?: string;
  /** The grade, or `MNH or MH` / `any grade` while the listing leaves it open. */
  readonly condition: string;
  readonly certificate?: string;
  readonly format?: string;
  readonly quantity: number;
  /** One entry per grade asked at: one for a stated grade, several while it is open. */
  readonly grades: readonly ReviewGrade[];
  /** What one of them is worth, in the listing's currency — `recommend_bid`'s line figure. */
  readonly unitValue?: string;
  readonly unitValueHigh?: string;
  readonly anchoredOn?: "market" | "catalogue";
}

/** A lot the collection already has for a listing, and how it stands. */
export interface ReviewTracked {
  readonly lotId: string;
  readonly lotNumber?: number;
  readonly outcome: string;
  readonly standing?: "leading" | "outbid";
  readonly currency?: string;
  readonly ceiling?: string;
  readonly currentBid?: string;
  readonly myBid?: string;
  readonly path?: string;
}

/** Exactly what the view sends to `add_auction_lot` when Watch is pressed. */
export interface ReviewWatchInput {
  readonly platform: string;
  readonly seller?: string;
  readonly sale_name?: string;
  readonly url: string;
  readonly lot_number?: string;
  readonly title: string;
  readonly ends_at?: string;
  readonly ceiling?: string;
  readonly ceiling_note?: string;
  readonly lines?: readonly string[];
}

/** One listing, reviewed. */
export interface ReviewListing {
  /** Its place in the batch, from 1 — what a line's `listing=` names. */
  readonly index: number;
  readonly url: string;
  readonly platform: string;
  readonly title: string;
  readonly price: string;
  readonly currency: string;
  readonly endsAt?: string;
  readonly seller?: string;
  readonly saleName?: string;
  readonly lotNumber?: string;
  /** The photo, on one of {@link AUCTION_PHOTO_ORIGINS}. */
  readonly image?: string;
  /** A photo was sent from another host and is not drawn. */
  readonly imageOffList?: true;
  readonly tab: ReviewTab;
  readonly pricePosition: PricePosition;
  /** `find_tracked_auction_lots`' verdict on the listing. */
  readonly trackedVerdict: "tracked" | "not_tracked" | "unrecognized";
  readonly tracked?: ReviewTracked;
  readonly lines: readonly ReviewLine[];
  /** How many lines fill a gap, and how many better a copy held, in some goal. */
  readonly fills: number;
  readonly better: number;
  readonly bid?: ReviewBid;
  /** Present while Watch can add the lot: the arguments it sends. */
  readonly watch?: ReviewWatchInput;
  /** Why Watch cannot add it, in a sentence — a lot already tracked, a line naming no stamp. */
  readonly watchBlocked?: string;
}

/** `summarize_auction_exposure`, as the review states it. */
export interface ReviewExposure {
  readonly currency: string;
  readonly committedTotal: string;
  readonly ceilingTotal: string;
  readonly countedLots: number;
  readonly uncappedLots: number;
  readonly outpricedLots: number;
  readonly unconvertibleLots: number;
}

/** The whole answer: every listing, in the order sent, and the watchlist's exposure. */
export interface AuctionReview {
  readonly listings: readonly ReviewListing[];
  readonly counts: Readonly<Record<ReviewTab | "all", number>>;
  readonly exposure: ReviewExposure;
}

/** What one goal says of a line, with the grades it says it at — `null` when it says it at every
 *  grade asked, which a stated grade always is. */
export interface LineGoalReading extends ReviewGoal {
  readonly grades: readonly string[] | null;
}

/**
 * A line's goal answers with grades that agree folded into one: an open `MNH|MH` that fills the
 * same gap at both grades reads once, and only answers that differ by grade name their grades.
 */
export function lineGoalReadings(line: ReviewLine): LineGoalReading[] {
  const byAnswer = new Map<string, { goal: ReviewGoal; grades: string[] }>();
  for (const grade of line.grades) {
    for (const goal of grade.goals) {
      const key = `${goal.goal}\u0000${goal.outcome}\u0000${goal.certificate ?? ""}`;
      const entry = byAnswer.get(key) ?? { goal, grades: [] };
      entry.grades.push(grade.condition);
      byAnswer.set(key, entry);
    }
  }
  return [...byAnswer.values()].map(({ goal, grades }) => ({
    ...goal,
    grades: grades.length === line.grades.length ? null : grades,
  }));
}
