// What the bid recommendation answers with, and the projection that builds it (#1168).
//
// **Pure, and structurally typed on purpose**, exactly as `collection-reads.ts` (#710)
// and `offer-reads.ts` (#711) are and for their reason (`agent-api.md`, *The
// module layout is the Prisma-free split*): `LineAnchor` carries a resolved line's whole read model
// and a projection naming its type would stop being readable as a statement of what an agent is
// actually told. Everything here is a function of plain objects — no Prisma, no `server-only` — so
// `pnpm test:unit` holds the decisions.
//
// ## The one decision this file exists for: three unanswerable cases stay three answers
//
// `BidRecommendation` already separates them and an agent that collapses them into a number will
// recommend bidding on something unpriceable. They are:
//
//  - **no anchor at all** — `unanchoredLines`. Nothing in the catalogue prices this
//    `stamp × condition × certificate × format` and no result has ever been recorded against it.
//    The lines that *were* anchored still add up; the count is what says the total is partial.
//  - **an anchor with no rate** — `unconvertibleLines`. There *is* a figure and it cannot be
//    expressed in the currency asked for. Reporting it as having no price would send the collector
//    off to enter a value that already exists, which is the distinction
//    `LotLineValue.unconvertible` has carried since #353.
//  - **a figure the fees alone consume** — a level whose `allIn` is stated and whose `bid` is
//    **absent**. That is a real answer and emphatically not a zero: it says *at this house's
//    premium there is no hammer price that stays inside the figure*, which is the clearest possible
//    "do not bother" and would read as "bid nothing" if it came back as `0.00`.
//
// A fourth case looks like one of these and is not: **no line anchored at all**, where `fair` is
// null outright. ADR-0029 §1 is explicit that a lot whose composition is entered but unpriceable is
// *unanswered, not worthless*, so the three levels are absent rather than nought.
//
// ## And the fees are echoed rather than assumed
//
// With no premium stated, `maxBidWithin` returns the all-in figure itself, so `bid` equals `allIn`
// and an agent reading only the hammer price would bid the whole fair valuation and pay the
// premium on top of it. Omitting fees therefore **overstates what may be bid**, which is the wrong
// direction for a control whose whole job is to say *do not bother*. It cannot be defaulted — there
// is no sale here, and the only place a premium lives is the seller — and requiring it would make
// an agent invent a number it does not have. So it is optional and the answer **says what it used**:
// the overstatement stops being silent, which is the part that was actually wrong.

import { compact } from "./collection-reads";
import { trendStatement } from "../price-trend";
import { ratioPercentOf, type RatioBucketLevel } from "../realization-ratio";

/** One of the three figures: the all-in valuation, and the hammer price to type to stay inside it. */
export interface AgentBidLevel {
  /** The all-in valuation — what the lot is worth *including* the buyer's premium. */
  readonly allIn: string;
  /**
   * The highest hammer price whose all-in still fits inside {@link allIn} — what a bid box takes.
   *
   * **Absent when the fees alone consume the figure**, which is a real answer rather than a zero.
   * With no fees stated it equals {@link allIn}, because there is then nothing to subtract.
   */
  readonly bid?: string;
}

/** What anchored one line, and the evidence behind it. */
export interface AgentBidLine {
  readonly stampId: string;
  readonly stamp?: string;
  readonly catalogNumber?: string;
  /** The grade, or — while it is not settled (#1623) — `MNH or MH` / `any grade`. */
  readonly condition: string;
  /** The grades the line may be in when its grade is not settled; absent when it is one grade. */
  readonly possibleConditions?: readonly string[];
  readonly certificate?: string;
  readonly format?: string;
  readonly quantity: number;
  /**
   * `market` — a median of what copies of this exact key actually fetched (ADR-0022); `catalogue` —
   * the catalogue figure times the ratio this collection's own results have learned for its area,
   * grade and period (ADR-0029 §2). **Absent when neither could price the line**, which is the
   * `unanchored` case.
   */
  readonly anchoredOn?: "market" | "catalogue";
  /** What **one** of them is worth, in the answer's currency. Absent when the line is unanchored or
   *  unconvertible — the two are told apart by {@link unconvertible}. The **low** end while the grade
   *  is not settled (#1623). */
  readonly unitValue?: string;
  /** The top of that range — the highest grade's figure; absent when the line is one figure. */
  readonly unitValueHigh?: string;
  /** There is a figure for this line and no rate carries it into the answer's currency. It is
   *  **not** unpriced: the value exists and cannot be summed. */
  readonly unconvertible?: true;
  /** Datapoints behind a market anchor, so a figure resting on one result is not read as a market. */
  readonly marketSampleSize?: number;
  /**
   * The **plain** median of the results a market anchor rests on, in {@link marketCurrency} — what
   * market value says everywhere else. The line is anchored on {@link marketTrend}'s `fair` instead
   * when a trend could be measured (#2460); otherwise on this.
   */
  readonly marketMedian?: string;
  /** What {@link marketMedian}, {@link marketTrend} and {@link marketResults} are stated in. */
  readonly marketCurrency?: string;
  /**
   * How a market anchor was brought to today's money (#2460): each result scaled by the yearly trend
   * of the stamp's prices, and `fair` the median of the scaled results. Absent when there was too
   * little evidence for a trend — the line is then anchored on the plain {@link marketMedian}.
   */
  readonly marketTrend?: AgentMarketTrend;
  /**
   * The results a market anchor rests on (#1634), newest first: each with its source, the market it
   * was sold in, and what it counted as per unit. Only results from markets that **anchor** the
   * stamp's area are here — the rest are {@link notCounted}.
   */
  readonly marketResults?: readonly AgentBidResult[];
  /**
   * Results at this exact key from markets that do **not** anchor the stamp's area (#1634), counted
   * per market — left out of every figure. A market absent here is one whose seller names none.
   */
  readonly notCounted?: readonly AgentMarketCount[];
  /** The bucket a learned ratio came from, named — `Polska Ludowa, MNH, 1945–1949` — because a
   *  ratio that cannot be argued with cannot be trusted (ADR-0029 §8). */
  readonly ratioBucket?: string;
  readonly ratioPercent?: number;
  /**
   * Set when the certificate asked about has **no catalogue price of its own** and there is one
   * without a certificate (#1636). With `percent`, the catalogue figure the ratio multiplies is that
   * price × the status's percentage — *derived from None × 120%*, never a figure the catalogue
   * printed. Without it, the status has no percentage, nothing was derived, and that is why the line
   * is unanchored.
   */
  readonly derivation?: AgentBidDerivation;
  /** Copies of this `stamp × condition` the collection already holds. **Evidence and never
   *  arithmetic** (ADR-0029 §7): it does not move a figure, because duplicates are bought
   *  deliberately for trade and a system-applied haircut would under-bid exactly that material. */
  readonly owned: number;
}

/** A market anchor's trend (#2460) — see {@link AgentBidLine.marketTrend}. */
export interface AgentMarketTrend {
  /** The median of the results once each is brought to today, in the line's `marketCurrency` — what
   *  the line is anchored on. */
  readonly fair: string;
  /** The yearly rate applied, in percent, rounded: `14` is +14% a year, `-8` is −8%. */
  readonly ratePercent: number;
  /** Set when the measured rate was beyond ±30% a year and held there; then the rate measured. */
  readonly capped?: true;
  readonly measuredRatePercent?: number;
  /** Set when the stamp had too few results of its own (fewer than 4, or within 12 months) and the
   *  trend was borrowed from its group — named as the catalogue ratio's bucket is. */
  readonly borrowedFrom?: string;
  /** The results the trend was measured over — the stamp's own, or the group's — and their years. */
  readonly results: number;
  readonly fromYear: number;
  readonly toYear: number;
  /** The figures in one sentence, to quote rather than rephrase. */
  readonly statement: string;
}

/** One result behind a market anchor (#1634). */
export interface AgentBidResult {
  /** `lot` — one of the collector's own closed lots; `observation` — a realised price recorded from
   *  someone else's auction. */
  readonly kind: "lot" | "observation";
  /** The observation's id — what `update_price_observation` and `delete_price_observation` take
   *  (#1635) — or the lot's, as `find_tracked_auction_lots` names it. Absent where the anchor came
   *  from a caller that did not carry it. */
  readonly id?: string;
  /** Where it was sold, as a reader would look it up — `Köhler 412 · lot 1234 · via Philasearch`. */
  readonly source: string;
  /** The country it was sold in; absent when its seller, house or platform names none, which counts
   *  as the collection's home market. */
  readonly market?: string;
  /** What one copy counted as: the hammer, in {@link currency}. */
  readonly amount: string;
  readonly currency: string;
  /** `YYYY-MM-DD`. */
  readonly soldOn: string;
  readonly url?: string;
}

/** How many results one market contributed (#1634). */
export interface AgentMarketCount {
  /** Absent for results whose seller names no market. */
  readonly market?: string;
  readonly results: number;
}

function marketCounts(counts: readonly { market: string | null; count: number }[]): AgentMarketCount[] {
  return counts.map((c) => compact({ market: c.market ?? undefined, results: c.count }) as AgentMarketCount);
}

/** How a certified line's catalogue figure was derived (#1636) — see {@link AgentBidLine.derivation}. */
export interface AgentBidDerivation {
  /** The certificate as it is named. */
  readonly certificate: string;
  /** The status's percentage of the price without a certificate; absent when it has none. */
  readonly percent?: number;
  /** One without a certificate, in the answer's currency — what the percentage was applied to. */
  readonly plainValue?: string;
  /** The derivation in one sentence, to quote rather than rephrase. */
  readonly statement: string;
}

/** The derivation as the agent reads it: the figures, and the sentence that states them. */
function derivationOf(derivation: {
  certificate: string;
  percent: number | null;
  plainUnitValue: string | null;
}): AgentBidDerivation {
  return compact({
    certificate: derivation.certificate,
    percent: derivation.percent ?? undefined,
    plainValue: derivation.plainUnitValue ?? undefined,
    statement:
      derivation.percent === null
        ? `No ${derivation.certificate} price, and ${derivation.certificate} has no percentage to derive one from None.`
        : `Derived from None × ${derivation.percent}% — no ${derivation.certificate} price is recorded.`,
  }) as AgentBidDerivation;
}

/** What `recommend_bid` answers with. */
export interface AgentBidRecommendation {
  /** What every figure here is stated in. */
  readonly currency: string;
  /** Below this the lot is a bargain. Absent exactly when {@link fair} is. */
  readonly floor?: AgentBidLevel;
  /**
   * The same three figures at the **top** of the range, when the grade is not settled (#1623) —
   * every line at its highest grade, where {@link floor}, {@link fair} and {@link walkAway} take the
   * lowest. Absent when the answer is one figure. Compare and bid against the low end.
   */
  readonly high?: {
    readonly floor?: AgentBidLevel;
    readonly fair?: AgentBidLevel;
    readonly walkAway?: AgentBidLevel;
  };
  /** What the recorded evidence says it is worth. */
  readonly fair?: AgentBidLevel;
  /** Past this it belongs to somebody else. */
  readonly walkAway?: AgentBidLevel;
  /** The percentages `floor` and `walkAway` were taken at — the collector's own trading style, not
   *  a measured spread (ADR-0029 §4). */
  readonly floorPercent: number;
  readonly walkAwayPercent: number;
  /** The fees the hammer prices were computed with, as the caller stated them. Absent means none
   *  were given, and then every `bid` equals its `allIn`. */
  readonly premiumPercent?: number;
  readonly premiumFixed?: string;
  /** Lines counted into the figures, by which anchor priced them. */
  readonly marketLines: number;
  readonly catalogueLines: number;
  /** Lines nothing could price. The total is over the rest, so this is what says it is partial. */
  readonly unanchoredLines: number;
  /** Lines with a figure and no rate into {@link currency}. */
  readonly unconvertibleLines: number;
  readonly lines: readonly AgentBidLine[];
  /** Stamp ids that are not in this collection. */
  readonly unknownStampIds?: readonly string[];
}

/** A `BidLevel` as the agent reads it: `bid` dropped when the fees consume the figure. */
function level(value: { allIn: string; bid: string | null } | null): AgentBidLevel | undefined {
  if (value === null) return undefined;
  return compact({ allIn: value.allIn, bid: value.bid ?? undefined }) as AgentBidLevel;
}

/** The dictionary names for a line's grade, certificate and format, resolved by the caller off the
 *  very vocabulary the agent sends values from. */
export interface LineNaming {
  readonly condition: string;
  /** The grades an unsettled line may be in (#1623); absent for one grade. */
  readonly possibleConditions?: readonly string[];
  readonly certificate: string | null;
  readonly format: string | null;
}

/**
 * One resolved line as the agent reads it.
 *
 * **A null certificate and a null format are absent rather than spelled**, which is
 * `collection-reads.ts`'s rule (#710) and the right one here: on a described line the null *is* the
 * whole answer — no certificate, a single — exactly as it is on a copy, so its absence says what a
 * spelling would. That is the opposite of `goal-reads.ts`, where a null is one **member of a set**
 * and dropping it changes the set; stated here so the difference reads as a decision.
 */
export function bidLine(
  anchor: {
    stampId: string;
    stampName: string | null;
    catalogLabel: string | null;
    quantity: number;
    anchor: number | null;
    /** The highest anchor over the grades the line may be in (#1623); absent reads as {@link anchor}. */
    anchorHigh?: number | null;
    source: "market" | "catalogue" | null;
    unconvertible: boolean;
    market: {
      n: number;
      /** The plain median, base currency; absent reads as not stated. */
      median?: string;
      /** #2460's trend; absent or null reads as none. */
      trend?: {
        fair: string;
        rate: number;
        measuredRate: number;
        capped: boolean;
        borrowed: { bucketLabel: string } | null;
        n: number;
        earliestAt: Date | string;
        latestAt: Date | string;
      } | null;
      /** #1634's results behind the median; absent reads as none listed. */
      results?: readonly {
        kind: "lot" | "observation";
        id?: string;
        source: string;
        market: string | null;
        amount: string;
        soldAt: Date | string;
        url: string | null;
      }[];
    } | null;
    /** What {@link market}'s amounts are in. */
    baseCurrency?: string;
    /** #1634's other-market results at this key; absent reads as none. */
    hintMarkets?: readonly { market: string | null; count: number }[];
    ratio: { ratio: number; level?: RatioBucketLevel; bucketLabel: string } | null;
    /** #1636's derived catalogue figure; absent reads as none. */
    derivation?: { certificate: string; percent: number | null; plainUnitValue: string | null } | null;
    owned: number;
  },
  naming: LineNaming
): AgentBidLine {
  const anchored = anchor.anchor !== null && !anchor.unconvertible;
  const high =
    anchored && anchor.anchorHigh != null && anchor.anchorHigh.toFixed(2) !== anchor.anchor!.toFixed(2)
      ? anchor.anchorHigh.toFixed(2)
      : undefined;
  return compact({
    stampId: anchor.stampId,
    stamp: anchor.stampName ?? undefined,
    catalogNumber: anchor.catalogLabel ?? undefined,
    condition: naming.condition,
    possibleConditions:
      naming.possibleConditions && naming.possibleConditions.length > 0
        ? naming.possibleConditions
        : undefined,
    certificate: naming.certificate ?? undefined,
    format: naming.format ?? undefined,
    quantity: anchor.quantity,
    // Read only where there is an anchor, exactly as `bid-recommendation.ts` reads `source`: an
    // unanchored line carries a route it never took.
    anchoredOn: anchored && anchor.source !== null ? anchor.source : undefined,
    unitValue: anchored ? anchor.anchor!.toFixed(2) : undefined,
    unitValueHigh: high,
    unconvertible: anchor.unconvertible ? (true as const) : undefined,
    marketSampleSize: anchor.market?.n,
    marketMedian: anchor.market?.median,
    marketCurrency: anchor.market && anchor.baseCurrency ? anchor.baseCurrency : undefined,
    marketTrend:
      anchor.market?.median !== undefined && anchor.market.trend
        ? marketTrendOf(anchor.market.trend, anchor.market.median, anchor.baseCurrency ?? "")
        : undefined,
    marketResults:
      anchor.market?.results && anchor.market.results.length > 0
        ? anchor.market.results.map(
            (r) =>
              compact({
                kind: r.kind,
                id: r.id,
                source: r.source,
                market: r.market ?? undefined,
                amount: r.amount,
                currency: anchor.baseCurrency ?? "",
                soldOn: new Date(r.soldAt).toISOString().slice(0, 10),
                url: r.url ?? undefined,
              }) as AgentBidResult
          )
        : undefined,
    notCounted:
      anchor.hintMarkets && anchor.hintMarkets.length > 0 ? marketCounts(anchor.hintMarkets) : undefined,
    ratioBucket: anchor.source === "catalogue" ? anchor.ratio?.bucketLabel : undefined,
    ratioPercent:
      anchor.source === "catalogue" && anchor.ratio
        ? ratioPercentOf(anchor.ratio.ratio, anchor.ratio.level ?? null)
        : undefined,
    derivation: anchor.derivation ? derivationOf(anchor.derivation) : undefined,
    owned: anchor.owned,
  }) as AgentBidLine;
}

/** A market anchor's trend as the agent reads it (#2460). */
function marketTrendOf(
  trend: NonNullable<NonNullable<Parameters<typeof bidLine>[0]["market"]>["trend"]>,
  median: string,
  currency: string
): AgentMarketTrend {
  const unit = currency ? ` ${currency}` : "";
  return compact({
    fair: trend.fair,
    ratePercent: Math.round(trend.rate * 100),
    capped: trend.capped ? (true as const) : undefined,
    measuredRatePercent: trend.capped ? Math.round(trend.measuredRate * 100) : undefined,
    borrowedFrom: trend.borrowed?.bucketLabel,
    results: trend.n,
    fromYear: new Date(trend.earliestAt).getUTCFullYear(),
    toYear: new Date(trend.latestAt).getUTCFullYear(),
    statement: `Fair ${trend.fair}${unit} (median ${median}${unit} · ${trendStatement(trend)}).`,
  }) as AgentMarketTrend;
}

/** The whole answer. */
export function bidRecommendation(
  source: {
    currency: string;
    band: { bidFloorPercent: number; bidCeilingPercent: number };
    fees: { premiumPercent?: string | number | null; premiumFixed?: string | number | null };
    recommendation: {
      fair: { allIn: string; bid: string | null } | null;
      floor: { allIn: string; bid: string | null } | null;
      walkAway: { allIn: string; bid: string | null } | null;
      marketLines: number;
      catalogueLines: number;
      unanchoredLines: number;
      unconvertibleLines: number;
      high?: {
        fair: { allIn: string; bid: string | null };
        floor: { allIn: string; bid: string | null };
        walkAway: { allIn: string; bid: string | null };
      } | null;
    };
    unknownStampIds: readonly string[];
  },
  lines: readonly AgentBidLine[]
): AgentBidRecommendation {
  const percent =
    source.fees.premiumPercent === null || source.fees.premiumPercent === undefined
      ? undefined
      : Number(source.fees.premiumPercent);
  const fixed =
    source.fees.premiumFixed === null || source.fees.premiumFixed === undefined
      ? undefined
      : Number(source.fees.premiumFixed).toFixed(2);

  return compact({
    currency: source.currency,
    floor: level(source.recommendation.floor),
    fair: level(source.recommendation.fair),
    walkAway: level(source.recommendation.walkAway),
    high: source.recommendation.high
      ? {
          floor: level(source.recommendation.high.floor),
          fair: level(source.recommendation.high.fair),
          walkAway: level(source.recommendation.high.walkAway),
        }
      : undefined,
    floorPercent: source.band.bidFloorPercent,
    walkAwayPercent: source.band.bidCeilingPercent,
    premiumPercent: Number.isFinite(percent) ? percent : undefined,
    premiumFixed: fixed,
    marketLines: source.recommendation.marketLines,
    catalogueLines: source.recommendation.catalogueLines,
    unanchoredLines: source.recommendation.unanchoredLines,
    unconvertibleLines: source.recommendation.unconvertibleLines,
    lines,
    unknownStampIds: source.unknownStampIds.length > 0 ? source.unknownStampIds : undefined,
  }) as AgentBidRecommendation;
}
