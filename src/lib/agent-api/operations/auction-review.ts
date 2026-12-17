import "server-only";
import { COMMON_CURRENCIES } from "../../currencies";
import { getAuctionLotDetail } from "../../auctions";
import { recommendBidForLines } from "../../bid-recommendations";
import type { LineSpec } from "../../auction-lines";
import { watchlistLot } from "../auction-reads";
import {
  MAX_REVIEW_LISTINGS,
  MAX_REVIEW_LINES,
  auctionReviewText,
  goalGains,
  listingPhoto,
  parseListingSpec,
  parseReviewLines,
  pricePosition,
  reviewTab,
  tabCounts,
  watchCeiling,
  type ListingSpec,
  type ReviewLineSpec,
} from "../auction-review-reads";
import {
  AUCTION_PHOTO_ORIGINS,
  AUCTION_REVIEW_VIEW,
  REVIEW_AUCTION_LISTINGS_TOOL,
  type AuctionReview,
  type ReviewBid,
  type ReviewGoal,
  type ReviewGrade,
  type ReviewLine,
  type ReviewListing,
  type ReviewTracked,
  type ReviewWatchInput,
} from "../auction-review-shape";
import { bidLine, bidRecommendation } from "../bid-reads";
import { resolveAxisValue } from "../catalog-prices";
import { compact } from "../collection-reads";
import { invalidRequest, isApiError } from "../errors";
import type { AgentGoalMatch } from "../goal-reads";
import { MAX_LIST_LIMIT } from "../list";
import { stringList } from "../params";
import { ViewAnswer, type Operation, type OperationContext, type ParsedParams } from "../types";
import { viewUri } from "../views";
import { resolveVocabularyValue, type CollectionVocabulary } from "../vocabulary";
import { readAuctionExposure, readTrackedAuctionLots } from "./auctions";
import { readGoalMatches } from "./goals";
import { resolveSellerParam } from "./purchases";
import { collectionPath, loadCollectionHeader } from "./reads-shared";
import { loadStampLabels, resolveStampRefsEach } from "./stamp-refs";
import { readCollectionVocabulary } from "./vocabulary";

// **The auction review** (#3238): the listings the assistant found on Allegro and Philasearch, judged
// in one call against the collection's own evidence, and drawn as cards in the `auction-review`
// view — each with its photo, its lines as the collector's own stamps, what each line does for the
// goals, the three bid figures beside today's price, and whether the collection already follows it.
//
// ## Nothing here is a second rule
//
// The issue's condition, and `agent-api.md`'s standing one: every figure is what the single
// operation answers for the same input, **by calling it** where its parameters can say the question
// and by calling the function it calls where they cannot.
//
// | the review's | comes from |
// | --- | --- |
// | already tracked, and how | `readTrackedAuctionLots` (`find_tracked_auction_lots`), then the lot's own watchlist row |
// | the stamps | `resolveStampRefsEach` — `resolve_catalog_numbers`' resolver, answered per line |
// | the goals | `readGoalMatches` (`match_goals`), one call per grade, certificate and format asked |
// | the three figures | `recommendBidForLines`, the function `recommend_bid` and the lots screen call |
// | the open bids | `readAuctionExposure` (`summarize_auction_exposure`) |
//
// `recommend_bid` takes one grade per call because its parameters cannot say more (#1168); a listing
// mixing grades is one lot, and `recommendBidForLines` takes a grade per line — so the review calls
// that, as the lots screen does for a lot whose lines differ. For a listing at one grade the two
// agree to the cent, which `tests/integration/agent-api-auction-review.test.ts` holds.
//
// ## It reads, and Watch is the collector's
//
// `writes: false`: nothing is created, nothing is bid. What the review hands the view for each
// listing is `watch` — the exact arguments of `add_auction_lot`, ceiling **Fair, all-in** (the owner,
// 2026-12-15) — and the view sends them only when the collector presses Watch. A listing already
// tracked carries no `watch`; `add_auction_lot`'s own refusal still stands behind it.
//
// ## A line that names no stamp is an answer, not a refusal
//
// A listing's numbers are a stranger's, and `Mi 202` matching two stamps here is something to show,
// not a reason to refuse the other twenty-nine listings. So the stamps are resolved per line; what
// is refused is only what the agent spelt wrongly — a field, an amount, a grade name, a platform —
// which it corrects in one turn, as every other operation refuses it.

/** The name of a vocabulary entry. */
function nameOf(entries: readonly { id: string; name: string }[], id: string | null): string | undefined {
  if (id === null) return undefined;
  return entries.find((entry) => entry.id === id)?.name ?? id;
}

/** A line's grade, certificate and format, resolved off the vocabulary — refused when misspelt. */
interface ResolvedAxes {
  readonly conditionId: string | null;
  readonly possibleConditionIds: readonly string[];
  readonly certificateStatusId: string | null;
  readonly formatId: string | null;
}

function resolveAxes(vocabulary: CollectionVocabulary, spec: ReviewLineSpec, index: number): ResolvedAxes {
  const at = `line ${index + 1} of "lines"`;
  const grade = (value: string) =>
    resolveVocabularyValue(value, vocabulary.conditions, { vocabulary: "condition", parameter: at });
  const condition = spec.line.condition;
  return {
    conditionId: condition.kind === "one" ? grade(condition.value) : null,
    possibleConditionIds: condition.kind === "oneOf" ? [...new Set(condition.values.map(grade))] : [],
    certificateStatusId: resolveAxisValue(spec.line.certificate, vocabulary.certificateStatuses, "none", {
      vocabulary: "certificate status",
      parameter: at,
    }),
    formatId: resolveAxisValue(spec.line.format, vocabulary.formats, "single", { vocabulary: "format", parameter: at }),
  };
}

/** The grades `match_goals` is asked at for a line: its own, each it may be in, or every grade a
 *  copy can take while it is unknown. A price column describes no copy, so it is never asked. */
function gradesToAsk(vocabulary: CollectionVocabulary, axes: ResolvedAxes): string[] {
  const copyGrades = vocabulary.conditions.filter((entry) => !entry.priceOnly).map((entry) => entry.id);
  const asked =
    axes.conditionId !== null
      ? [axes.conditionId]
      : axes.possibleConditionIds.length > 0
        ? [...axes.possibleConditionIds]
        : copyGrades;
  return asked.filter((id) => copyGrades.includes(id));
}

function goalKey(conditionId: string, axes: ResolvedAxes): string {
  return `${conditionId}\u0000${axes.certificateStatusId ?? ""}\u0000${axes.formatId ?? ""}`;
}

/**
 * `match_goals` for every line at every grade asked, grouped so that one call answers every stamp
 * asked at one grade, certificate and format — in pages of the list's maximum.
 */
async function readGoals(
  context: OperationContext,
  asks: readonly { key: string; conditionId: string; axes: ResolvedAxes; stampId: string }[]
): Promise<Map<string, AgentGoalMatch>> {
  const groups = new Map<string, { conditionId: string; axes: ResolvedAxes; stampIds: Set<string> }>();
  for (const ask of asks) {
    const group = groups.get(ask.key) ?? { conditionId: ask.conditionId, axes: ask.axes, stampIds: new Set<string>() };
    group.stampIds.add(ask.stampId);
    groups.set(ask.key, group);
  }
  const answers = new Map<string, AgentGoalMatch>();
  for (const [key, group] of groups) {
    const stampIds = [...group.stampIds];
    for (let start = 0; start < stampIds.length; start += MAX_LIST_LIMIT) {
      const page = await readGoalMatches(context, {
        stamp_ids: stampIds.slice(start, start + MAX_LIST_LIMIT),
        condition: group.conditionId,
        certificate: group.axes.certificateStatusId ?? undefined,
        format: group.axes.formatId ?? undefined,
        limit: MAX_LIST_LIMIT,
      });
      for (const match of page.items) answers.set(`${key}\u0000${match.stampId}`, match);
    }
  }
  return answers;
}

function reviewGoal(goal: AgentGoalMatch["goals"][number]): ReviewGoal {
  return compact({
    goal: goal.goal,
    outcome: goal.outcome,
    says: goal.says,
    certificate: goal.certificate?.state,
    certificateAccepted: goal.certificate?.accepted,
    certificateFrom: goal.certificate?.fromValue,
  }) as ReviewGoal;
}

/** A tracked listing's lot, and how it stands — the watchlist's own row. */
async function readTracked(
  context: OperationContext,
  header: Awaited<ReturnType<typeof loadCollectionHeader>>,
  lotId: string,
  outcome: string
): Promise<ReviewTracked> {
  const lot = await getAuctionLotDetail(context.ownerId, context.collectionId, lotId);
  if (!lot) return { lotId, outcome };
  const path = collectionPath(header, `/auctions/sales/${encodeURIComponent(lot.saleId)}?lot=${encodeURIComponent(lot.id)}`);
  const row = watchlistLot(lot, new Date(), path);
  return compact({
    lotId,
    lotNumber: row.lotNumber,
    outcome,
    standing: row.standing,
    currency: row.currency,
    ceiling: row.ceiling,
    currentBid: row.currentBid,
    myBid: row.myBid,
    path: row.path,
  }) as ReviewTracked;
}

/** Whether a seller is on file, by `add_auction_lot`'s own lookup: the sentence that says not, or null. */
async function sellerProblem(context: OperationContext, seller: string): Promise<string | null> {
  try {
    await resolveSellerParam(context, seller, "seller");
    return null;
  } catch (err) {
    if (!isApiError(err)) throw err;
    return `The seller "${seller}" is not on file. Ask the assistant to add them (create_seller), then review again.`;
  }
}

/** One line as `add_auction_lot` takes it, its stamp named by id so it is the stamp reviewed. */
function watchLine(stampId: string, spec: ReviewLineSpec): string {
  const condition = spec.line.condition;
  const grade = condition.kind === "one" ? condition.value : condition.kind === "oneOf" ? condition.values.join("|") : "unknown";
  return [
    `stamp=${stampId}`,
    `condition=${grade}`,
    spec.line.certificate !== null ? `certificate=${spec.line.certificate}` : null,
    spec.line.format !== null ? `format=${spec.line.format}` : null,
    `quantity=${spec.line.quantity}`,
  ]
    .filter((part) => part !== null)
    .join("; ");
}

export async function reviewAuctionListings(context: OperationContext, params: ParsedParams): Promise<ViewAnswer> {
  const entries = stringList(params, "listings");
  if (entries.length === 0) {
    throw invalidRequest('"listings" is empty. Send each listing found as one entry of `name=value` pairs.');
  }
  if (entries.length > MAX_REVIEW_LISTINGS) {
    throw invalidRequest(
      `One review takes at most ${MAX_REVIEW_LISTINGS} listings and ${entries.length} were sent. Review them in batches.`
    );
  }
  const specs = entries.map((entry, i) => parseListingSpec(entry, i + 1));
  const lineSpecs = parseReviewLines(stringList(params, "lines"), specs.length);

  const header = await loadCollectionHeader(context);
  const vocabulary = await readCollectionVocabulary(context);

  // Everything the agent spelt is checked before anything is read: a refusal, in one turn.
  const platforms = specs.map((spec, i) =>
    nameOf(
      vocabulary.platforms,
      resolveVocabularyValue(spec.platform, vocabulary.platforms, {
        vocabulary: "platform",
        parameter: `platform of listing ${i + 1}`,
      })
    )!
  );
  for (const [i, spec] of specs.entries()) {
    if (spec.currency !== null && !(COMMON_CURRENCIES as readonly string[]).includes(spec.currency)) {
      throw invalidRequest(`"${spec.currency}" is not a currency for listing ${i + 1}.`, COMMON_CURRENCIES);
    }
  }
  const axes = lineSpecs.map((spec, i) => resolveAxes(vocabulary, spec, i));

  const [stampAnswers, tracked, exposure] = await Promise.all([
    lineSpecs.length === 0 ? new Map() : resolveStampRefsEach(context, lineSpecs.map((spec) => spec.line.stamp)),
    readTrackedAuctionLots(context, { listings: specs.map((spec) => spec.url) }),
    readAuctionExposure(context),
  ]);
  const stampOf = (spec: ReviewLineSpec) => {
    const answer = stampAnswers.get(spec.line.stamp.trim());
    return answer !== undefined && "stampId" in answer ? (answer.stampId as string) : null;
  };
  const resolvedIds = [...new Set(lineSpecs.map(stampOf).filter((id): id is string => id !== null))];

  const asks = lineSpecs.flatMap((spec, i) => {
    const stampId = stampOf(spec);
    if (stampId === null) return [];
    return gradesToAsk(vocabulary, axes[i]).map((conditionId) => ({
      key: goalKey(conditionId, axes[i]),
      conditionId,
      axes: axes[i],
      stampId,
    }));
  });

  const [labels, goals, trackedLots, sellerProblems] = await Promise.all([
    loadStampLabels(context, resolvedIds),
    readGoals(context, asks),
    Promise.all(
      tracked.listings.map((listing) =>
        listing.verdict === "tracked" && listing.lotId
          ? readTracked(context, header, listing.lotId, listing.outcome ?? "pending")
          : Promise.resolve(undefined)
      )
    ),
    (async () => {
      const sellers = [...new Set(specs.map((spec) => spec.seller).filter((seller): seller is string => seller !== null))];
      const problems = await Promise.all(sellers.map((seller) => sellerProblem(context, seller)));
      return new Map(sellers.map((seller, i) => [seller, problems[i]]));
    })(),
  ]);

  const listings: ReviewListing[] = [];
  for (const [i, spec] of specs.entries()) {
    const index = i + 1;
    const own = lineSpecs.map((line, at) => ({ line, at })).filter(({ line }) => line.listing === index);
    const currency = spec.currency ?? vocabulary.baseCurrency;
    const bid = await reviewBid(context, vocabulary, spec, currency, own.map(({ line, at }) => ({ line, axes: axes[at], stampId: stampOf(line) })));

    const lines: ReviewLine[] = own.map(({ line, at }, k) => {
      const stampId = stampOf(line);
      const lineAxes = axes[at];
      const condition =
        lineAxes.conditionId !== null
          ? nameOf(vocabulary.conditions, lineAxes.conditionId)!
          : lineAxes.possibleConditionIds.length > 0
            ? lineAxes.possibleConditionIds.map((id) => nameOf(vocabulary.conditions, id)!).join(" or ")
            : "any grade";
      const common = {
        written: line.line.stamp,
        condition,
        certificate: nameOf(vocabulary.certificateStatuses, lineAxes.certificateStatusId),
        format: nameOf(vocabulary.formats, lineAxes.formatId),
        quantity: line.line.quantity,
      };
      if (stampId === null) {
        const answer = stampAnswers.get(line.line.stamp.trim());
        return compact({
          ...common,
          resolution: "unresolved" as const,
          reason: answer !== undefined && "reason" in answer ? (answer.reason as string) : undefined,
          grades: [],
        }) as ReviewLine;
      }
      const label = labels.get(stampId);
      const grades: ReviewGrade[] = gradesToAsk(vocabulary, lineAxes).map((conditionId) => ({
        condition: nameOf(vocabulary.conditions, conditionId)!,
        goals: (goals.get(`${goalKey(conditionId, lineAxes)}\u0000${stampId}`)?.goals ?? []).map(reviewGoal),
      }));
      const value = bid.lineValues[k];
      return compact({
        ...common,
        resolution: "resolved" as const,
        stampId,
        catalogNumber: label?.catalogNumbers[0],
        stamp: label?.name ?? undefined,
        grades,
        unitValue: value?.unitValue,
        unitValueHigh: value?.unitValueHigh,
        anchoredOn: value?.anchoredOn,
      }) as ReviewLine;
    });

    const trackedVerdict = tracked.listings[i].verdict;
    const lot = trackedLots[i];
    const gains = goalGains(lines);
    const position = pricePosition(spec.price, bid.bid);
    const unresolved = lines.filter((line) => line.resolution === "unresolved");
    const sellerBlocked = spec.seller !== null ? sellerProblems.get(spec.seller) ?? null : null;
    const watchBlocked =
      lot !== undefined
        ? `Already tracked as lot ${lot.lotNumber ?? lot.lotId}: no second lot is made.`
        : unresolved.length > 0
          ? `${unresolved.length === 1 ? "A line names" : `${unresolved.length} lines name`} no single stamp here (${unresolved.map((line) => line.written).join(", ")}). Ask the assistant to settle ${unresolved.length === 1 ? "it" : "them"}, then review again.`
          : (sellerBlocked ?? undefined);
    const offerNumber = tracked.listings[i].offerNumber;
    const watch: ReviewWatchInput | undefined =
      watchBlocked !== undefined
        ? undefined
        : (compact({
            platform: platforms[i],
            seller: spec.seller ?? undefined,
            sale_name: spec.saleName ?? undefined,
            url: spec.url,
            lot_number: spec.lotNumber ?? (platforms[i].toLocaleLowerCase() === "allegro" ? offerNumber : undefined),
            title: spec.title,
            ends_at: spec.endsAt?.toISOString(),
            ...watchCeiling(bid.bid),
            lines: own.length > 0 ? own.map(({ line }) => watchLine(stampOf(line)!, line)) : undefined,
          }) as ReviewWatchInput);

    listings.push(
      compact({
        index,
        url: spec.url,
        platform: platforms[i],
        title: spec.title,
        price: spec.price,
        currency,
        endsAt: spec.endsAt?.toISOString(),
        seller: spec.seller ?? undefined,
        saleName: spec.saleName ?? undefined,
        lotNumber: spec.lotNumber ?? undefined,
        ...listingPhoto(spec.image),
        tab: reviewTab(lot !== undefined, gains, position),
        pricePosition: position,
        trackedVerdict,
        tracked: lot,
        lines,
        fills: gains.fills,
        better: gains.better,
        bid: bid.bid,
        watch,
        watchBlocked,
      }) as ReviewListing
    );
  }

  const review: AuctionReview = { listings, counts: tabCounts(listings), exposure };
  return new ViewAnswer({ ...review }, auctionReviewText(review));
}

/** `recommendBidForLines` over a listing's resolved lines, as `recommend_bid` states it. */
async function reviewBid(
  context: OperationContext,
  vocabulary: CollectionVocabulary,
  spec: ListingSpec,
  currency: string,
  lines: readonly { line: ReviewLineSpec; axes: ResolvedAxes; stampId: string | null }[]
): Promise<{
  bid?: ReviewBid;
  lineValues: ({ unitValue?: string; unitValueHigh?: string; anchoredOn?: "market" | "catalogue" } | undefined)[];
}> {
  const priced = lines.flatMap((entry, k) => (entry.stampId === null ? [] : [{ ...entry, stampId: entry.stampId, k }]));
  const lineValues: ({ unitValue?: string; unitValueHigh?: string; anchoredOn?: "market" | "catalogue" } | undefined)[] =
    lines.map(() => undefined);
  if (priced.length === 0) return { lineValues };

  const lineSpecs: LineSpec[] = priced.map(({ stampId, axes, line }) => ({
    stampId,
    conditionId: axes.conditionId,
    possibleConditionIds: [...axes.possibleConditionIds],
    certificateStatusId: axes.certificateStatusId,
    formatId: axes.formatId,
    quantity: line.line.quantity,
  }));
  const result = await recommendBidForLines(context.collectionId, currency, lineSpecs, {
    premiumPercent: spec.premiumPercent ?? undefined,
    premiumFixed: spec.premiumFixed ?? undefined,
  });
  const answer = bidRecommendation(result, []);
  // A line's own figure, where the valuation answered every line in the order asked — it does
  // whenever every stamp is this collection's, which the resolver has just proved.
  if (result.lines.length === priced.length && result.lines.every((line, n) => line.stampId === priced[n].stampId)) {
    result.lines.forEach((anchor, n) => {
      const projected = bidLine(anchor, {
        condition: nameOf(vocabulary.conditions, priced[n].axes.conditionId) ?? "",
        certificate: null,
        format: null,
      });
      lineValues[priced[n].k] = compact({
        unitValue: projected.unitValue,
        unitValueHigh: projected.unitValueHigh,
        anchoredOn: projected.anchoredOn,
      });
    });
  }
  return {
    lineValues,
    bid: compact({
      currency: answer.currency,
      floor: answer.floor,
      fair: answer.fair,
      walkAway: answer.walkAway,
      high: answer.high,
      premiumPercent: answer.premiumPercent,
      premiumFixed: answer.premiumFixed,
      unanchoredLines: answer.unanchoredLines,
      unconvertibleLines: answer.unconvertibleLines,
    }) as ReviewBid,
  };
}

const LISTINGS_DESCRIPTION = `The listings found, up to ${MAX_REVIEW_LISTINGS}, each one entry of \`name=value\` pairs separated by \`;\` (a \`;\` inside a value is written \`;;\`): \`url\` (the listing's address), \`platform\` (Allegro, Philasearch — a platform's name from \`get_collection_vocabulary\`), \`title\` (as listed), \`price\` (what it stands at now, a hammer price, \`24.00\`), and where known \`currency\` (default the collection's base currency), \`premium_percent\` and \`premium_fixed\` (the house's buyer's premium — leave them out on Allegro, which charges none), \`ends_at\` (ISO 8601 with its zone), \`image\` (the listing's photo address — drawn only from ${AUCTION_PHOTO_ORIGINS.join(" and ")}), \`seller\` (as \`add_auction_lot\` takes it), \`sale_name\` (a house's sale, on Philasearch) and \`lot_number\` (a house's lot number).`;

const LINES_DESCRIPTION = `What each listing holds, one line per stamp, at most ${MAX_REVIEW_LINES} in all: \`listing=1; stamp=Mi 309; condition=MNH|MH; quantity=2\` — \`listing\` is the listing's place in \`listings\`, from 1, and the rest is a line exactly as \`add_auction_lot\` takes it: \`stamp\` the catalogue number as the listing writes it (or a stamp id, or \`st 123\`), \`condition\` one grade, the grades the description leaves open separated by \`|\`, or \`unknown\` — never a guess — and \`certificate\`, \`format\` and \`quantity\` where stated. A listing with no lines is reviewed as one that holds nothing known.`;

export const reviewAuctionListingsOperation: Operation = {
  name: REVIEW_AUCTION_LISTINGS_TOOL,
  method: "POST",
  path: "/auctions/review",
  description:
    "Review auction listings found on Allegro or Philasearch against the collection in one call, and show them to the collector as cards they can act on. For each listing it answers what `find_tracked_auction_lots` (already followed?), `resolve_catalog_numbers` (which stamps), `match_goals` (fills a gap, better, same tier — and whether the certificate answers the goal) and `recommend_bid` (bargain floor, fair, walk-away) would, plus the open bids of `summarize_auction_exposure` — so call this instead of those five for a batch of listings. Send every listing found, including those that do nothing for the goals: they are shown under their own tab, never dropped. It only reads. The collector can press Watch on a card, which adds the lot with `add_auction_lot` at a ceiling of Fair; nothing ever bids.",
  writes: false,
  view: { resourceUri: viewUri(AUCTION_REVIEW_VIEW) },
  parameters: [
    { name: "listings", in: "body", type: "string[]", required: true, description: LISTINGS_DESCRIPTION },
    { name: "lines", in: "body", type: "string[]", required: false, description: LINES_DESCRIPTION },
  ],
  result: {
    kind: "object",
    description:
      "The text is a compact table, one block per listing in the order sent: its tab, title, platform, closing time and link; today's price and where it stands (`below the bargain floor`, `below fair`, `above fair`, `over walk-away`, `not priced`); the floor, fair and walk-away as hammer prices in the listing's currency (with the premium they assumed, and how many lines nothing priced); each line with its stamp, grade and what each goal says of it; and whether it is tracked already or what Watch would add. The data behind it (`listings`, `counts`, `exposure`) carries the same per listing: `tab` (`worth_a_look`, `watching`, `over_walk_away` or `nothing_for_goals`), `pricePosition`, `trackedVerdict` and `tracked` (the lot, its outcome, standing and ceiling), `lines` (each `resolved` to a `stampId` with its `catalogNumber`, or `unresolved` with the `reason`; `grades` holds the goals' answers per grade asked, several while the grade is open; `unitValue` is the line's own figure), `fills` and `better` (lines that fill a gap or better a copy), `bid` (`recommend_bid`'s `floor`, `fair` and `walkAway`, each `allIn` and `bid`, `high` while a grade is open), `watch` (the exact `add_auction_lot` arguments Watch sends — ceiling Fair all-in) or `watchBlocked` (why it cannot: tracked already, a line naming no single stamp, a seller not on file), and `image` (only a photo on the marketplaces' image hosts; `imageOffList` when one from elsewhere was left out). `exposure` is `summarize_auction_exposure`'s answer.",
  },
  handler: async (context, params) => reviewAuctionListings(context, params),
};

/** This module's operations, in the order the registry lists them (#3304). */
export const auctionReviewOperations: readonly Operation[] = [
  reviewAuctionListingsOperation,
];
