// The pure half of `review_auction_listings` (#3238): how a listing and its lines are spelled, where
// a listing's price stands against the three figures, which tab a listing belongs in, and the text
// a host without the view — and the model — reads.
//
// **A listing is one string of `name=value` pairs**, the shape a lot line already has
// (`auction-writes.ts`), because a parameter on this surface is a scalar or a string list (#706).
// A title may carry a `;`, so `;;` stands for one inside a value. **A line is a lot line with the
// listing it belongs to**: `listing=2; stamp=Mi 309; condition=MNH|MH` — the same fields, read by
// the same parser, so a line that would be refused by `add_auction_lot` is refused here first.
//
// Pure: no Prisma, so `pnpm test:unit` holds every rule here.

import { invalidRequest } from "./errors";
import { parseAuctionAmount, parseInstant, parseLotLineSpec, parsePremiumPercent, type LotLineSpec } from "./auction-writes";
import {
  GOAL_OUTCOME_LABELS,
  PRICE_POSITION_LABELS,
  REVIEW_TABS,
  REVIEW_TAB_LABELS,
  isAuctionPhoto,
  lineGoalReadings,
  type AuctionReview,
  type PricePosition,
  type ReviewBid,
  type ReviewLine,
  type ReviewListing,
  type ReviewTab,
} from "./auction-review-shape";

/** The most listings one review takes — a page of search results, read in one go. */
export const MAX_REVIEW_LISTINGS = 30;

/** The most lines over all listings of one review. */
export const MAX_REVIEW_LINES = 200;

/** The fields a listing may carry. */
export const LISTING_FIELDS = [
  "url",
  "platform",
  "title",
  "price",
  "currency",
  "premium_percent",
  "premium_fixed",
  "ends_at",
  "image",
  "seller",
  "sale_name",
  "lot_number",
] as const;

type ListingField = (typeof LISTING_FIELDS)[number];

const LISTING_EXAMPLE =
  "`url=https://allegro.pl/oferta/fi-1025-1028-18795065609; platform=Allegro; title=Fi 1025–1028 ** Olympics 1960; price=24.00; currency=PLN; ends_at=2026-12-16T20:00:00+01:00; image=https://a.allegroimg.com/s400/…; seller=filatelista_pl`";

/** One listing as sent, its amounts and instant read, nothing resolved. */
export interface ListingSpec {
  readonly url: string;
  readonly platform: string;
  readonly title: string;
  readonly price: string;
  readonly currency: string | null;
  readonly premiumPercent: string | null;
  readonly premiumFixed: string | null;
  readonly endsAt: Date | null;
  readonly image: string | null;
  readonly seller: string | null;
  readonly saleName: string | null;
  readonly lotNumber: string | null;
}

const ESCAPED_SEMICOLON = "\u0000";

/** `name=value` pairs separated by `;`, where `;;` is a `;` inside a value. */
export function splitPairs(entry: string): { ok: true; pairs: [string, string][] } | { ok: false; reason: string } {
  const pairs: [string, string][] = [];
  for (const raw of entry.replaceAll(";;", ESCAPED_SEMICOLON).split(";")) {
    const part = raw.replaceAll(ESCAPED_SEMICOLON, ";");
    if (part.trim() === "") continue;
    const eq = part.indexOf("=");
    const name = eq < 0 ? "" : part.slice(0, eq).trim().toLocaleLowerCase();
    const value = eq < 0 ? "" : part.slice(eq + 1).trim();
    if (!name || !value) return { ok: false, reason: `"${part.trim()}" is not \`name=value\`.` };
    pairs.push([name, value]);
  }
  return { ok: true, pairs };
}

/** One listing, or the reason it is not one. Amounts, premium and closing time are refused as
 *  `add_auction_lot` refuses them, since Watch sends them on. */
export function parseListingSpec(entry: string, index: number): ListingSpec {
  const at = `Listing ${index} of "listings"`;
  const split = splitPairs(entry);
  if (!split.ok) throw invalidRequest(`${at}: ${split.reason} Write it as ${LISTING_EXAMPLE}; a ";" inside a value is written ";;".`);
  const fields = new Map<ListingField, string>();
  for (const [name, value] of split.pairs) {
    if (!(LISTING_FIELDS as readonly string[]).includes(name)) {
      throw invalidRequest(`${at}: "${name}" is not a listing field; a listing takes ${LISTING_FIELDS.join(", ")}.`);
    }
    if (fields.has(name as ListingField)) throw invalidRequest(`${at} names "${name}" twice.`);
    fields.set(name as ListingField, value);
  }
  const missing = (["url", "platform", "title", "price"] as const).filter((name) => !fields.has(name));
  if (missing.length > 0) {
    throw invalidRequest(`${at} has no ${missing.join(", no ")}. Write it as ${LISTING_EXAMPLE}.`);
  }
  const get = (name: ListingField) => fields.get(name) ?? null;
  const premiumPercent = get("premium_percent");
  const premiumFixed = get("premium_fixed");
  const endsAt = get("ends_at");
  return {
    url: fields.get("url")!,
    platform: fields.get("platform")!,
    title: fields.get("title")!,
    price: parseAuctionAmount(fields.get("price")!, `price of listing ${index}`),
    currency: get("currency")?.toUpperCase() ?? null,
    premiumPercent: premiumPercent === null ? null : parsePremiumPercent(premiumPercent, `premium_percent of listing ${index}`),
    premiumFixed: premiumFixed === null ? null : parseAuctionAmount(premiumFixed, `premium_fixed of listing ${index}`),
    endsAt: endsAt === null ? null : parseInstant(endsAt, `ends_at of listing ${index}`),
    image: get("image"),
    seller: get("seller"),
    saleName: get("sale_name"),
    lotNumber: get("lot_number"),
  };
}

/** One line, as `add_auction_lot` takes it, and the listing it belongs to. */
export interface ReviewLineSpec {
  /** The listing's place in `listings`, from 1. */
  readonly listing: number;
  readonly line: LotLineSpec;
}

/** Every line, or a refusal naming the first that does not parse. */
export function parseReviewLines(entries: readonly string[], listingCount: number): ReviewLineSpec[] {
  if (entries.length > MAX_REVIEW_LINES) {
    throw invalidRequest(
      `"lines" carries ${entries.length} lines; one review takes at most ${MAX_REVIEW_LINES}. Review the listings in two batches.`
    );
  }
  return entries.map((entry, i) => {
    const at = `Line ${i + 1} of "lines" ("${entry}")`;
    const match = /(^|;)\s*listing\s*=\s*([^;]*)/i.exec(entry);
    if (!match) {
      throw invalidRequest(`${at} names no listing. Start it with the listing's place in "listings": \`listing=1; stamp=Mi 309; condition=MNH\`.`);
    }
    const listing = Number(match[2].trim());
    if (!Number.isInteger(listing) || listing < 1 || listing > listingCount) {
      throw invalidRequest(`${at}: "listing=${match[2].trim()}" is not a listing's place — send 1 to ${listingCount}.`);
    }
    const rest = entry.slice(0, match.index) + entry.slice(match.index + match[0].length);
    const parsed = parseLotLineSpec(rest);
    if (!parsed.ok) throw invalidRequest(`${at}: ${parsed.reason}`);
    return { listing, line: parsed.line };
  });
}

/** A photo address, kept only on one of the marketplaces' image hosts. */
export function listingPhoto(image: string | null): { image?: string; imageOffList?: true } {
  if (image === null) return {};
  return isAuctionPhoto(image) ? { image: image.trim() } : { imageOffList: true };
}

function cents(amount: string): number {
  return Math.round(Number(amount) * 100);
}

/**
 * Where `price` — a hammer price — stands against the hammer figures. A level whose fees consume it
 * (`bid` absent) is passed by any price at all.
 */
export function pricePosition(price: string | null, bid: ReviewBid | undefined): PricePosition {
  if (price === null || bid?.fair === undefined) return "unpriced";
  const now = cents(price);
  const passes = (level: { bid?: string } | undefined) => level !== undefined && (level.bid === undefined || now > cents(level.bid));
  if (passes(bid.walkAway)) return "over_walk_away";
  if (passes(bid.fair)) return "above_fair";
  if (bid.floor?.bid !== undefined && now < cents(bid.floor.bid)) return "below_floor";
  return "below_fair";
}

/** How many lines fill a gap and how many better a copy, in some goal at some grade left open. */
export function goalGains(lines: readonly ReviewLine[]): { fills: number; better: number } {
  const has = (line: ReviewLine, outcome: string) =>
    line.grades.some((grade) => grade.goals.some((goal) => goal.outcome === outcome));
  return {
    fills: lines.filter((line) => has(line, "fills")).length,
    better: lines.filter((line) => has(line, "better") && !has(line, "fills")).length,
  };
}

/** The tab a listing belongs in — `REVIEW_TABS`' rule. */
export function reviewTab(tracked: boolean, gains: { fills: number; better: number }, position: PricePosition): ReviewTab {
  if (tracked) return "watching";
  if (gains.fills + gains.better === 0) return "nothing_for_goals";
  if (position === "over_walk_away") return "over_walk_away";
  return "worth_a_look";
}

/** How many listings each tab holds. */
export function tabCounts(listings: readonly { readonly tab: ReviewTab }[]): Record<ReviewTab | "all", number> {
  const counts = Object.fromEntries([...REVIEW_TABS, "all"].map((tab) => [tab, 0])) as Record<ReviewTab | "all", number>;
  for (const listing of listings) counts[listing.tab] += 1;
  counts.all = listings.length;
  return counts;
}

/** The ceiling Watch sets: **Fair, all-in** (the owner, 2026-12-15) — what `add_auction_lot` takes. */
export function watchCeiling(bid: ReviewBid | undefined): { ceiling?: string; ceiling_note?: string } {
  const fair = bid?.fair;
  if (fair === undefined) return {};
  const range = bid?.high?.fair !== undefined ? `, the cautious end of ${fair.allIn}–${bid.high.fair.allIn}` : "";
  return {
    ceiling: fair.allIn,
    ceiling_note: `Fair from the auction review (recommend_bid${range}), all-in ${fair.allIn} ${bid!.currency}.`,
  };
}

// ── The text a reader gets ──────────────────────────────────────────────────

function lineText(line: ReviewLine): string {
  const name = line.catalogNumber ?? line.written;
  const what = [name, line.condition, line.certificate, line.format, line.quantity > 1 ? `×${line.quantity}` : undefined]
    .filter((part) => part !== undefined)
    .join(" ");
  if (line.resolution === "unresolved") return `${what}: ${line.reason ?? "names no single stamp here"}`;
  const goals = lineGoalReadings(line).map((goal) => {
    const at = goal.grades === null ? "" : ` at ${goal.grades.join(", ")}`;
    const certificate = goal.certificate ? `, certificate ${goal.certificate}` : "";
    return `${GOAL_OUTCOME_LABELS[goal.outcome] ?? goal.outcome} in ${goal.goal}${at}${certificate}`;
  });
  const value = line.unitValue ? ` · ${line.unitValue}${line.unitValueHigh ? `–${line.unitValueHigh}` : ""} each` : "";
  return `${what}: ${goals.length > 0 ? goals.join("; ") : "in no goal"}${value}`;
}

function levelText(level: { allIn: string; bid?: string } | undefined): string {
  if (level === undefined) return "–";
  return level.bid === undefined ? `none (all-in ${level.allIn})` : level.bid;
}

function listingText(listing: ReviewListing): string[] {
  const bid = listing.bid;
  const figures =
    bid?.fair === undefined
      ? "not priced"
      : `${levelText(bid.floor)} / ${levelText(bid.fair)} / ${levelText(bid.walkAway)} ${bid.currency} hammer${
          bid.premiumPercent !== undefined || bid.premiumFixed !== undefined
            ? ` (premium ${bid.premiumPercent ?? 0}%${bid.premiumFixed ? ` + ${bid.premiumFixed}` : ""})`
            : ""
        }${bid.unanchoredLines + bid.unconvertibleLines > 0 ? `, partial: ${bid.unanchoredLines + bid.unconvertibleLines} line(s) unpriced` : ""}`;
  const unresolved = listing.lines.filter((line) => line.resolution === "unresolved").length;
  const unpriced =
    unresolved > 0 && bid?.fair !== undefined
      ? ` The figures leave out ${unresolved} line${unresolved === 1 ? "" : "s"} naming no single stamp.`
      : "";
  const tracked = listing.tracked
    ? `Tracked as lot ${listing.tracked.lotNumber ?? listing.tracked.lotId} (${[listing.tracked.outcome, listing.tracked.standing, listing.tracked.ceiling ? `ceiling ${listing.tracked.ceiling} ${listing.tracked.currency ?? ""}`.trim() : undefined].filter(Boolean).join(", ")})`
    : listing.watch
      ? `Watch: add_auction_lot, ceiling ${listing.watch.ceiling ?? "none"}`
      : `Cannot be watched: ${(listing.watchBlocked ?? "").replace(/\.$/, "")}`;
  return [
    `${listing.index}. [${REVIEW_TAB_LABELS[listing.tab]}] ${listing.title} — ${listing.platform}${listing.endsAt ? `, closes ${listing.endsAt}` : ""} — ${listing.url}`,
    `   Price ${listing.price} ${listing.currency}: ${PRICE_POSITION_LABELS[listing.pricePosition]}. Floor / Fair / Walk-away: ${figures}.${unpriced}`,
    ...listing.lines.map((line) => `   - ${lineText(line)}`),
    `   ${tracked}.`,
  ];
}

/** The compact table a host without the view shows, and the model reads: every fact the view draws. */
export function auctionReviewText(review: AuctionReview): string {
  const { counts, exposure } = review;
  const tabs = REVIEW_TABS.map((tab) => `${counts[tab]} ${REVIEW_TAB_LABELS[tab].toLowerCase()}`).join(", ");
  return [
    `Auction review of ${counts.all} listing${counts.all === 1 ? "" : "s"}: ${tabs}.`,
    `Open bids: ${exposure.committedTotal} ${exposure.currency} committed, ${exposure.ceilingTotal} ${exposure.currency} at ceiling, over ${exposure.countedLots} lot${exposure.countedLots === 1 ? "" : "s"}${exposure.uncappedLots > 0 ? ` (${exposure.uncappedLots} with neither bid nor ceiling)` : ""}.`,
    "Figures are hammer prices in each listing's currency; Watch adds the lot with ceiling Fair, all-in. Nothing bids.",
    "",
    ...review.listings.flatMap(listingText),
  ].join("\n");
}
