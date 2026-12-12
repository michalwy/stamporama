// The *Apply pricing* preview (#2953; ADR-0085): what a strategy would do to each of the ticked
// offers, worked out before anything is written. Pure — the Listing dialog draws these rows, and the
// prices on them are the ones the write is then held to (`applyPricingStrategy`'s `expected`), so
// what was shown is what is set or nothing is.

import {
  DEFAULT_OUTLIER_PERCENT,
  describePricingLeaf,
  describePricingQuestions,
  evaluatePricingStrategy,
  describePricingSkip,
  outlyingStamps,
  PRICING_FIGURE_LABEL,
  setLikeStamps,
  skipNeedsColnectRead,
  type PricingFacts,
  type PricingStrategyDoc,
} from "./pricing-strategy";
import { FALLBACK_ESTIMATE_HINT } from "./offer-price-table";
import { pricingRuleList } from "./pricing-strategy-list";
import { pricingDecision, type PricingDecision } from "./pricing-strategy-trace";

/** The chip an Estimated resting on the collection's fallback percentage gets (#3049): policy, not
 *  evidence, said on every row it is true of, whatever the strategy did. Null otherwise. */
export function estimateFallbackNote(facts: PricingFacts): PricingPreviewNote | null {
  if (!facts.estimatedFallback || facts.figures.estimated === null) return null;
  return { kind: "fallback", text: "Estimated is a fallback", hint: FALLBACK_ESTIMATE_HINT };
}

/** An offer asked to be priced: what names it on the preview even when it can no longer be read. */
export interface PreviewOffer {
  offerId: string;
  offerNo: number;
  title: string;
}

/** What the preview knows of an offer that could be read — `OfferPricingFacts`, as much as is used. */
export interface PreviewFacts {
  currency: string;
  auction: boolean;
  facts: PricingFacts;
  colnectCoverage: { priced: number; of: number } | null;
}

/**
 * What the strategy does with one offer:
 *
 * - `new` — it has no price and gets one;
 * - `change` — its price becomes another;
 * - `same` — the strategy gives the price it already has;
 * - `kept` — a rule says to leave the offer as it is;
 * - `priced` — it has a price and only offers without one were asked for;
 * - `skip` — the strategy cannot price it, or it is not being prepared any more.
 */
export type PricingPreviewStatus = "new" | "change" | "same" | "kept" | "priced" | "skip";

/** A remark on a row's price: the figure was `raised` to the minimum — the row's price is not what
 *  its rule built — the price ends `below` the platform's minimum, which a strategy without the floor
 *  allows (#3033), its Colnect figure stands for only `part` of a set's stamps, or its Colnect lowest
 *  is an `outlier` (#3039) — said on every row it is true of, whatever the strategy did. */
export interface PricingPreviewNote {
  kind: "raised" | "below" | "part" | "outlier" | "set-like" | "fallback";
  text: string;
  /** The full sentence, for the note's hover; absent where the text says it all. */
  hint?: string;
}

/** The chip a Colnect lowest far below the rest gets (#3039): at the owner's default threshold, half
 *  of the median of the stamp's other offers. Null when no stamp's lowest is one. */
export function colnectOutlierNote(facts: PricingFacts): PricingPreviewNote | null {
  const outliers = outlyingStamps(facts, DEFAULT_OUTLIER_PERCENT);
  if (outliers.length === 0) return null;
  const stamps = facts.colnectStamps?.length ?? 0;
  const one = outliers[0];
  const hint =
    stamps > 1
      ? `On ${outliers.length} of ${stamps} stamps, Colnect's lowest offer is below ${DEFAULT_OUTLIER_PERCENT}% of the median of that stamp's other offers.`
      : `Colnect's lowest offer, ${one.lowest}, is below ${DEFAULT_OUTLIER_PERCENT}% of the median of the other offers, ${one.othersMedian}.`;
  return { kind: "outlier", text: "lowest is an outlier", hint };
}

/** The chip a Colnect lowest whose seller's note looks like a whole set gets (#3085), until the
 *  collector settles it on the Listing row. Null when no stamp's lowest is one. */
export function colnectSetLikeNote(facts: PricingFacts): PricingPreviewNote | null {
  const setLike = setLikeStamps(facts);
  if (setLike.length === 0) return null;
  const stamps = facts.colnectStamps?.length ?? 0;
  const hint =
    stamps > 1
      ? `On ${setLike.length} of ${stamps} stamps, the seller's note on Colnect's lowest offer says it may be more than one stamp — settle it on the Listing row.`
      : `The seller's note on Colnect's lowest offer, ${setLike[0].lowest}, says it may be more than one stamp — settle it on the Listing row.`;
  return { kind: "set-like", text: "lowest may be a set", hint };
}

export interface PricingPreviewRow extends PreviewOffer {
  status: PricingPreviewStatus;
  /** Null for an offer that could not be read. */
  currency: string | null;
  auction: boolean;
  /** The price it has now, null without one. */
  current: string | null;
  /** The price the strategy gives — for `new`, `change` and `same`. */
  price: string | null;
  /** How far the price moves, signed: `+0.10`, `−0.05`. Only for `change`. */
  diff: string | null;
  /** Which rule decided; null where none did. */
  decision: PricingDecision | null;
  /** What is worth knowing about a price. */
  notes: PricingPreviewNote[];
  /** Why nothing is set — for `kept`, `priced` and `skip`. */
  reason: string | null;
  /** A skip that reading Colnect's market could lift. */
  needsColnectRead: boolean;
}

function cents(amount: string): number {
  return Math.round(Number(amount) * 100);
}

function signed(diffCents: number): string {
  return `${diffCents > 0 ? "+" : "−"}${(Math.abs(diffCents) / 100).toFixed(2)}`;
}

/**
 * One row per offer asked for, in the order asked. `facts` holds the offers that could be read; one
 * that is missing from it left the Listing screen meanwhile and is said to be skipped.
 */
export function pricingPreviewRows(
  doc: PricingStrategyDoc,
  offers: readonly PreviewOffer[],
  facts: ReadonlyMap<string, PreviewFacts>,
  options: { onlyUnpriced: boolean; goneReason?: string }
): PricingPreviewRow[] {
  return offers.map((offer): PricingPreviewRow => {
    const read = facts.get(offer.offerId);
    const outlier = read ? colnectOutlierNote(read.facts) : null;
    const setLike = read ? colnectSetLikeNote(read.facts) : null;
    const fallback = read ? estimateFallbackNote(read.facts) : null;
    const blank = {
      ...offer,
      currency: read?.currency ?? null,
      auction: read?.auction ?? false,
      current: read?.facts.figures.current ?? null,
      price: null,
      diff: null,
      decision: null,
      notes: [setLike, outlier, fallback].filter((note) => note !== null),
      needsColnectRead: false,
    };
    if (!read) return { ...blank, status: "skip", reason: options.goneReason ?? "Not being prepared any more" };
    const current = read.facts.figures.current;
    if (options.onlyUnpriced && current !== null) {
      return { ...blank, status: "priced", reason: `Already has ${read.auction ? "a starting price" : "a price"}` };
    }
    const outcome = evaluatePricingStrategy(doc, read.facts);
    if (outcome.kind === "skip") {
      return {
        ...blank,
        status: "skip",
        reason: describePricingSkip(outcome.reason),
        needsColnectRead: skipNeedsColnectRead(outcome.reason),
      };
    }
    const decision = pricingDecision(doc, outcome);
    if (outcome.kind === "keep") {
      return { ...blank, status: "kept", decision, reason: "Left as it is" };
    }
    const notes: PricingPreviewNote[] = [...blank.notes];
    if (outcome.raised) {
      // The price the floor lifted: what the steps before it had made of the rule's figure.
      const at = outcome.finalSteps.findIndex((s) => s.changed && s.kind === "not-below" && s.figure === "minimum");
      const before = at > 0 ? outcome.finalSteps[at - 1].value : outcome.computed;
      notes.push({ kind: "raised", text: `${before} raised to ${PRICING_FIGURE_LABEL.minimum}` });
    }
    if (outcome.belowMinimum) {
      notes.push({ kind: "below", text: `Below ${PRICING_FIGURE_LABEL.minimum} ${read.facts.figures.minimum}` });
    }
    const coverage = read.colnectCoverage;
    if (read.facts.colnect === "some-stamps" && coverage) {
      notes.push({ kind: "part", text: `Colnect: ${coverage.priced} of ${coverage.of} stamps` });
    }
    const diffCents = current === null ? null : cents(outcome.price) - cents(current);
    return {
      ...blank,
      status: diffCents === null ? "new" : diffCents === 0 ? "same" : "change",
      price: outcome.price,
      diff: diffCents === null || diffCents === 0 ? null : signed(diffCents),
      decision,
      notes,
      reason: null,
    };
  });
}

/** The preview's filter: everything, what a price is written for, what stays, what could not be priced. */
export type PricingPreviewFilter = "all" | "change" | "same" | "skip";

export const PRICING_PREVIEW_FILTERS: readonly PricingPreviewFilter[] = ["all", "change", "same", "skip"];

export const PRICING_PREVIEW_FILTER_LABEL: Record<PricingPreviewFilter, string> = {
  all: "All",
  change: "Will change",
  same: "No change",
  skip: "Skipped",
};

/** Which of the three groups a row belongs to. */
export function pricingPreviewGroup(row: PricingPreviewRow): Exclude<PricingPreviewFilter, "all"> {
  if (row.status === "new" || row.status === "change") return "change";
  return row.status === "skip" ? "skip" : "same";
}

export function pricingPreviewCounts(rows: readonly PricingPreviewRow[]): Record<PricingPreviewFilter, number> {
  const counts = { all: rows.length, change: 0, same: 0, skip: 0 };
  for (const row of rows) counts[pricingPreviewGroup(row)] += 1;
  return counts;
}

export function filterPricingPreview(rows: readonly PricingPreviewRow[], filter: PricingPreviewFilter): PricingPreviewRow[] {
  return filter === "all" ? [...rows] : rows.filter((row) => pricingPreviewGroup(row) === filter);
}

/** What *Set N prices* writes: the rows whose price changes and that were left ticked, each with the
 *  price it was shown — the write refuses an offer the strategy now prices differently. */
export function pricingPreviewRequests(
  rows: readonly PricingPreviewRow[],
  unticked: ReadonlySet<string>
): { offerId: string; expected: string }[] {
  return rows.flatMap((row) =>
    pricingPreviewGroup(row) === "change" && row.price !== null && !unticked.has(row.offerId)
      ? [{ offerId: row.offerId, expected: row.price }]
      : []
  );
}

/** The skipped offers a Colnect market read could unblock — what the dialog offers to read. */
export function pricingPreviewNeedingColnect(rows: readonly PricingPreviewRow[]): string[] {
  return rows.filter((row) => row.status === "skip" && row.needsColnectRead).map((row) => row.offerId);
}

// ── The deciding rule at a glance (#3038) ────────────────────────────────────────────────────────

/** The colours a rule's chip takes — the app's tag colours, by name (`--color-tag-<tone>`). */
export type PricingRuleTone = "blue" | "violet" | "teal" | "pink" | "indigo" | "green" | "orange" | "amber" | "slate";

/** Told apart at a glance, and none of them the warning amber of a note — amber comes last. */
const RULE_TONES: readonly PricingRuleTone[] = ["blue", "violet", "teal", "pink", "indigo", "green", "orange", "amber"];

/** A rule's colour, by its number in the list — the same rule the same colour on every row. A way
 *  through a branched strategy has no number, and is grey. */
export function pricingRuleTone(number: number | null): PricingRuleTone {
  if (number === null || number < 1) return "slate";
  return RULE_TONES[(number - 1) % RULE_TONES.length];
}

/** One rule of the strategy, with how many of the previewed offers it decides. */
export interface PricingRuleCount {
  number: number;
  /** The rule as the *Decided by* column says it. */
  text: string;
  count: number;
}

/**
 * Every rule of a strategy that reads as a list — the *otherwise* rule last — with the number of
 * rows it decides, in the list's order; rules that decide none are kept, so the line reads as the
 * strategy does. Null for a branched strategy, which has no rule numbers.
 */
export function pricingRuleCounts(doc: PricingStrategyDoc, rows: readonly PricingPreviewRow[]): PricingRuleCount[] | null {
  const list = pricingRuleList(doc);
  if (!list) return null;
  const counts = new Map<number, number>();
  for (const row of rows) {
    const number = row.decision?.number;
    if (number !== undefined && number !== null) counts.set(number, (counts.get(number) ?? 0) + 1);
  }
  const rules = list.rules.map((rule, index) => ({
    number: index + 1,
    text: `${describePricingQuestions(rule.all)} → ${describePricingLeaf(rule.then)}`,
  }));
  const otherwise = describePricingLeaf(list.otherwise);
  rules.push({ number: rules.length + 1, text: rules.length > 0 ? `Otherwise → ${otherwise}` : otherwise });
  return rules.map((rule) => ({ ...rule, count: counts.get(rule.number) ?? 0 }));
}

/** The rows one rule decided, or all of them for `null`. */
export function filterPricingPreviewByRule(rows: readonly PricingPreviewRow[], number: number | null): PricingPreviewRow[] {
  return number === null ? [...rows] : rows.filter((row) => row.decision?.number === number);
}
