// What the auction review view decides before it draws (#3238): which listings the inline card
// shows, what a tab holds, where the figures sit on the scale, how a closing time reads. No DOM and
// no library here, so `pnpm test:unit` holds it.

import {
  GOAL_GAINS,
  GOAL_OUTCOME_LABELS,
  REVIEW_TABS,
  lineGoalReadings,
  type AuctionReview,
  type ReviewGoal,
  type ReviewLine,
  type ReviewListing,
  type ReviewTab,
} from "../../src/lib/agent-api/auction-review-shape";

/** How many listings the inline card shows — a short row, as an inline card should be. */
export const INLINE_LISTINGS = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The review in a tool answer's data, or null when the data is not one. */
export function reviewOf(data: Readonly<Record<string, unknown>>): AuctionReview | null {
  if (!Array.isArray(data.listings) || !isRecord(data.counts) || !isRecord(data.exposure)) return null;
  return data as unknown as AuctionReview;
}

/** The listings worth a look, the soonest closing first — those without a closing time last. */
export function inlineListings(listings: readonly ReviewListing[]): ReviewListing[] {
  const closing = (listing: ReviewListing) => (listing.endsAt ? Date.parse(listing.endsAt) : Number.POSITIVE_INFINITY);
  return listings
    .filter((listing) => listing.tab === "worth_a_look")
    .sort((a, b) => closing(a) - closing(b) || a.index - b.index)
    .slice(0, INLINE_LISTINGS);
}

/** The listings a tab shows, in the order sent. */
export function listingsIn(listings: readonly ReviewListing[], tab: ReviewTab | "all"): ReviewListing[] {
  return tab === "all" ? [...listings] : listings.filter((listing) => listing.tab === tab);
}

/** How many listings each tab holds, after what the collector did in the view. */
export function countTabs(listings: readonly ReviewListing[]): Record<ReviewTab | "all", number> {
  const counts = Object.fromEntries([...REVIEW_TABS, "all"].map((tab) => [tab, 0])) as Record<ReviewTab | "all", number>;
  for (const listing of listings) counts[listing.tab] += 1;
  counts.all = listings.length;
  return counts;
}

/** `in 5 h`, `in 2 days`, `in 40 min`, or `closed`. */
export function closesIn(endsAt: string | undefined, now: number): string | null {
  if (endsAt === undefined) return null;
  const at = Date.parse(endsAt);
  if (Number.isNaN(at)) return null;
  const minutes = Math.round((at - now) / 60_000);
  if (minutes <= 0) return "closed";
  if (minutes < 60) return `closes in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `closes in ${hours} h`;
  return `closes in ${Math.round(hours / 24)} days`;
}

/**
 * Where the floor, fair, walk-away and today's price sit on a scale from nothing to a quarter past
 * the walk-away, in percent — hammer prices, as the figures are compared. Null when there is no fair
 * figure to draw a scale around.
 */
export function scalePositions(
  price: string,
  bid: ReviewListing["bid"]
): { floor?: number; fair: number; walkAway?: number; now: number } | null {
  const hammer = (level: { allIn: string; bid?: string } | undefined) =>
    level === undefined ? undefined : Number(level.bid ?? 0);
  const fair = hammer(bid?.fair);
  if (fair === undefined) return null;
  const floor = hammer(bid?.floor);
  const walkAway = hammer(bid?.walkAway);
  const top = Math.max((walkAway ?? fair) * 1.25, Number(price) * 1.05, 0.01);
  const at = (value: number) => Math.min(100, Math.max(0, (value / top) * 100));
  return {
    ...(floor !== undefined ? { floor: at(floor) } : {}),
    fair: at(fair),
    ...(walkAway !== undefined ? { walkAway: at(walkAway) } : {}),
    now: at(Number(price)),
  };
}

/** One chip on a line: what a goal says of it, at one grade when the grade is open. */
export interface GoalChip {
  readonly outcome: string;
  readonly label: string;
  /** The app's own sentence, for a tooltip. */
  readonly says: string;
}

/** A line's chips: one per goal, per grade asked; `In no goal` when no goal covers the stamp. */
export function goalChips(line: ReviewLine): GoalChip[] {
  const readings = lineGoalReadings(line);
  const goals = new Set(readings.map((reading) => reading.goal));
  const chips = readings.map((reading) => {
    const parts = [GOAL_OUTCOME_LABELS[reading.outcome] ?? reading.outcome];
    if (goals.size > 1) parts.push(reading.goal);
    const label = parts.join(" · ");
    return {
      outcome: reading.outcome,
      label: reading.grades === null ? label : `${reading.grades.join(", ")}: ${label}`,
      says: reading.says,
    };
  });
  return chips.length > 0 || line.resolution !== "resolved" ? chips : [{ outcome: "none", label: "In no goal", says: "" }];
}

/** A listing's best chip, for the inline card: `Fills gap ×2`, `Better`, or the first goal's word. */
export function headlineChip(listing: ReviewListing): GoalChip | null {
  if (listing.fills > 0) {
    return { outcome: "fills", label: `Fills gap${listing.fills > 1 ? ` ×${listing.fills}` : ""}`, says: "" };
  }
  if (listing.better > 0) {
    return { outcome: "better", label: `Better${listing.better > 1 ? ` ×${listing.better}` : ""}`, says: "" };
  }
  return null;
}

/** The certificate verdicts of a listing's goals that ask for one, once each. */
export function certificateVerdicts(listing: ReviewListing): { state: string; text: string }[] {
  const seen = new Map<string, { state: string; text: string }>();
  for (const line of listing.lines) {
    for (const grade of line.grades) {
      for (const goal of grade.goals as readonly ReviewGoal[]) {
        if (goal.certificate === undefined || !GOAL_GAINS.includes(goal.outcome)) continue;
        const text =
          goal.certificate === "met"
            ? `Certificate meets ${goal.goal}'s rule`
            : goal.certificate === "unmet"
              ? `${goal.goal} asks for a certificate${goal.certificateAccepted?.length ? ` (${goal.certificateAccepted.join(", ")})` : ""}${goal.certificateFrom ? ` from ${goal.certificateFrom}` : ""}`
              : `${goal.goal}: certificate not checked (no catalogue value)`;
        seen.set(`${goal.certificate}\u0000${text}`, { state: goal.certificate, text });
      }
    }
  }
  return [...seen.values()];
}

/** The listing as it is after Watch added it: on the Watching tab, with its new lot. */
export function watched(listing: ReviewListing, lot: { lotId: string; lotNumber?: number; ceiling?: string }): ReviewListing {
  const rest: ReviewListing = { ...listing };
  delete (rest as { watch?: unknown }).watch;
  return {
    ...rest,
    tab: "watching",
    tracked: {
      lotId: lot.lotId,
      ...(lot.lotNumber !== undefined ? { lotNumber: lot.lotNumber } : {}),
      outcome: "pending",
      currency: listing.currency,
      ...(lot.ceiling !== undefined ? { ceiling: lot.ceiling } : {}),
    },
  };
}
