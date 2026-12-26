import "server-only";
import { collectionDb } from "./db-handles";
import { valuateLineSpecs, type AuctionLotComposition, type LineSpec } from "./auction-lines";
import type { AuctionFees } from "./auction-lot";
import {
  anchorLine,
  loadAnchorContext,
  pricedFromResults,
  resolveAuctionLotAnchors,
  toBidLines,
  toCatalogueBidLines,
  type AuctionLotLineAnchor,
  type LineAnchor,
} from "./auction-lot-anchors";
import {
  recommendBid,
  DEFAULT_BID_CEILING_PERCENT,
  DEFAULT_BID_FLOOR_PERCENT,
  type BidBandPercents,
  type BidRecommendation,
} from "./bid-recommendation";
import { NotFoundError } from "./platform/not-found";

// **What a lot is worth bidding, read for a screen** (#511; ADR-0029 §3, §5, §8) — the domain half
// of the pure `bid-recommendation.ts`, exactly as `market-values.ts` is of `market-value.ts` and
// `realization-ratios.ts` of `realization-ratio.ts`.
//
// It decides nothing. `auction-lot-anchors.ts` (#510) says what anchors each line and in what
// currency, `bid-recommendation.ts` (#509) does the arithmetic, and the collection's band (#508) is
// two columns. What is left is reading them together, once per screen.
//
// **Three reads, because three surfaces ask different questions.**
//
//   - {@link resolveLotRecommendations} answers *what would the quick fill write* for a whole page
//     of lots. That is three figures per row, and it is what the `REC` control needs before it is
//     ever clicked, so it rides on the lot list itself.
//   - {@link getAuctionLotBidEvidence} answers *why* for **one** lot — a row per composition line
//     with what anchored it, the market evidence or the learned ratio behind it, and the ownership
//     counts. Fetched only while the popover is open, on the rule the composition editor already
//     follows (#353): a forty-lot watchlist must not pull forty lots' evidence to draw forty
//     collapsed rows.
//   - {@link recommendBidForLines} answers *is this worth looking at at all* for a lot that **does
//     not exist here** (#1168) — an auctioneer's description and an opening price, no lot, no sale,
//     no line. It is stateless: it reads and computes and writes nothing.
//
// **The third one is the reason the first two were not left keyed on lots.** It goes through the
// same `loadAnchorContext` + `anchorLine` and the same `recommendBid` rather than a lot-free copy
// of either, because a bid recommendation the agent states and one the lot row states must be the
// same figure — and two spellings of the anchoring rule is precisely the defect nothing would ever
// go red over (`agent-api.md`).
//
// **Nothing is stored** (ADR-0029 §10) — not the recommendation and not the ratios behind it. The
// figures move as results accumulate, and that is the point: a lot recommended differently a month
// apart is the price base having learned something, not a cache going stale.

/** The collection's band (#508), falling back to the ADR's own defaults for a row the migration has
 * not reached. Read per screen rather than threaded through the lot reads: it is two integers, and
 * the alternative is every caller of a list remembering to fetch them. */
export async function readBidBand(collectionId: string): Promise<BidBandPercents> {
  const collection = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { bidFloorPercent: true, bidCeilingPercent: true },
  });
  return {
    bidFloorPercent: collection?.bidFloorPercent ?? DEFAULT_BID_FLOOR_PERCENT,
    bidCeilingPercent: collection?.bidCeilingPercent ?? DEFAULT_BID_CEILING_PERCENT,
  };
}

/**
 * The three figures for a whole page of lots.
 *
 * `feesOf` is asked per lot because the premium lives on the **sale** and a page spans sales; the
 * caller has the row in hand and this module has no reason to read one. Shipping is ignored by
 * `recommendBid` itself — a parcel ships once, however many lots are in it.
 *
 * `valued` is the composition pass the caller has already made for its catalogue-value column, so
 * a page is valued once and not twice. Lots with no composition are simply absent from the result:
 * a lot nobody has described has nothing to recommend, which is what `lotNeedsComposition` (#442)
 * already says on the row.
 */
export async function resolveLotRecommendations(
  collectionId: string,
  lotIds: string[],
  valued: Map<string, AuctionLotComposition>,
  feesOf: (lotId: string) => AuctionFees
): Promise<Map<string, BidRecommendation>> {
  const described = lotIds.filter((lotId) => valued.has(lotId));
  if (described.length === 0) return new Map();

  const [band, anchors] = await Promise.all([
    readBidBand(collectionId),
    resolveAuctionLotAnchors(collectionId, described, valued),
  ]);

  const out = new Map<string, BidRecommendation>();
  for (const [lotId, resolved] of anchors) {
    out.set(lotId, recommendBid(toBidLines(resolved.lines), band, feesOf(lotId)));
  }
  return out;
}

/** What a set of described lines is worth bidding, with the evidence behind each of them. */
export interface LineBidRecommendation {
  /** What every figure here is in. */
  currency: string;
  /** What the market medians are in, so a reader can label them where the two differ. */
  baseCurrency: string;
  band: BidBandPercents;
  /** The fees the hammer prices were computed with — **stated rather than assumed**. With none, the
   * bid equals the all-in figure, and a caller that did not know the house's premium must be able
   * to see that rather than read an overstatement as an answer (#1168). */
  fees: AuctionFees;
  recommendation: BidRecommendation;
  lines: LineAnchor[];
  /** Stamp ids the caller asked about that are not in this collection. Reported rather than
   * dropped: answering short about one would read as *this is worth nothing*. */
  unknownStampIds: string[];
}

/**
 * **What a lot would be worth, for a lot that does not exist** (#1168).
 *
 * The agent workflow this answers is the one before anything is recorded: an auctioneer's page
 * describes a stamp and opens at a price, and the only question is whether the lot is worth a
 * second look. Nothing is created and nothing is read back — no `AuctionSale`, no `AuctionLot`, no
 * `AuctionLotLine`.
 *
 * **It is the lots screen's own answer and not a second one.** `valuateLineSpecs` calls
 * `valuateItemRows` and `lotLineValueOf`, `loadAnchorContext` + `anchorLine` are the very functions
 * `resolveAuctionLotAnchors` goes through, the band is the collection's, and `recommendBid` is
 * reused unchanged. The point of the whole arrangement is that the agent's figure and the figure on
 * the lot row cannot disagree — a divergence there is the defect class no test can see.
 */
export async function recommendBidForLines(
  collectionId: string,
  currency: string,
  specs: LineSpec[],
  fees: AuctionFees
): Promise<LineBidRecommendation> {
  const [band, lines] = await Promise.all([
    readBidBand(collectionId),
    valuateLineSpecs(collectionId, currency, specs),
  ]);

  const resolved = new Set(lines.map((line) => line.stampId));
  const unknownStampIds = [...new Set(specs.map((spec) => spec.stampId))].filter(
    (stampId) => !resolved.has(stampId)
  );

  const context = await loadAnchorContext(
    collectionId,
    lines.map((line) => line.stampId),
    [currency]
  );
  const anchors = lines.map((line) => anchorLine(line, context));

  return {
    currency,
    baseCurrency: context.baseCurrency,
    band,
    fees,
    recommendation: recommendBid(toBidLines(anchors), band, fees),
    lines: anchors,
    unknownStampIds,
  };
}

/** Everything the evidence popover renders for one lot (ADR-0029 §8). */
export interface AuctionLotBidEvidence {
  lotId: string;
  /** What every figure on the recommendation is in — the sale's. */
  currency: string;
  /** What the market medians are in, so the popover can label them where the two differ. */
  baseCurrency: string;
  /** The percentages the floor and walk-away were taken at, so the popover can state them rather
   * than leave two figures whose relationship to `fair` has to be inferred. */
  band: BidBandPercents;
  recommendation: BidRecommendation;
  /**
   * The same three figures with every line priced **from the catalogue** (#2087) — catalogue × the
   * learned ratio, results or none — so one thin result does not hide what the catalogue says.
   * **Null unless some line was priced from results**: without one it would only repeat
   * {@link recommendation}. Shown beside it and bid from the panel only; {@link recommendation}
   * stays the one the row recommends and the agent API answers with.
   */
  catalogueRecommendation: BidRecommendation | null;
  /** One per composition line, in the composition's own order. Carries what anchored it and the
   * evidence behind that — the whole point of the popover being that every figure on it can be
   * traced back to something recorded. */
  lines: AuctionLotLineAnchor[];
}

/**
 * The evidence for one lot, or **null** when it has no composition — the same answer the row gives
 * itself: there is nothing to recommend for a lot nobody has said anything about yet.
 *
 * Authorized by the lot, as every other per-lot read here is.
 */
export async function getAuctionLotBidEvidence(
  ownerId: string,
  collectionId: string,
  lotId: string
): Promise<AuctionLotBidEvidence | null> {
  const lot = await collectionDb(collectionId).auctionLot.findFirst({
    where: { id: lotId, auctionSale: { collectionId, collection: { ownerId } } },
    select: {
      id: true,
      auctionSale: {
        select: { premiumPercent: true, premiumFixed: true },
      },
    },
  });
  if (!lot) throw new NotFoundError("Auction lot not found");

  const [band, anchors] = await Promise.all([
    readBidBand(collectionId),
    resolveAuctionLotAnchors(collectionId, [lotId]),
  ]);
  const resolved = anchors.get(lotId);
  if (!resolved) return null;

  const fees: AuctionFees = {
    premiumPercent: lot.auctionSale.premiumPercent?.toFixed(2) ?? null,
    premiumFixed: lot.auctionSale.premiumFixed?.toFixed(2) ?? null,
  };

  return {
    lotId,
    currency: resolved.currency,
    baseCurrency: resolved.baseCurrency,
    band,
    recommendation: recommendBid(toBidLines(resolved.lines), band, fees),
    catalogueRecommendation: resolved.lines.some(pricedFromResults)
      ? recommendBid(toCatalogueBidLines(resolved.lines), band, fees)
      : null,
    lines: resolved.lines,
  };
}
