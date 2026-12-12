// What the pricing operations answer with, and how a strategy is read off the wire (#2984).
//
// **Pure, and structurally typed**, as every `*-reads.ts` beside it (`agent-api.md`, *The module
// layout is the Prisma-free split*): the Listing row's pricing facts and a strategy's stored row are
// named here by the fields read, never by importing the server module that builds them, so
// `pnpm test:unit` holds every rule below.
//
// Three things are decided here rather than in the handlers:
//
// - **What an agent is told of an offer's Colnect market** — the state a strategy sees, the two
//   figures where there are any, and how many of the offer's stamps they stand for. It is the
//   Listing row's own reading (`pricing-facts.ts`), never a second one.
// - **How a strategy travels.** The stored shape is a decision tree (`pricing-strategy.ts`); an agent
//   may send that tree or the rule list the collector mostly works in (`pricing-strategy-list.ts`),
//   and block ids it leaves out are filled in. Either way the result goes through
//   `parsePricingStrategy`, the same check every save from the editor meets.
// - **What a preview row says** — `pricingPreviewRows`' row, flattened, with a flag on a live
//   listing: a price written there marks it *Needs action* (#542), which the owner asked for when he
//   opened active offers to the Assistant (2026-12-11).

import { compact } from "./collection-reads";
import { invalidRequest } from "./errors";
import {
  COLNECT_QUESTIONS,
  COMPARE_OPS,
  DEFAULT_OUTLIER_PERCENT,
  describeFinalStep,
  describePricingLeaf,
  FINAL_STEP_KINDS,
  describePricingQuestions,
  OFFER_QUESTIONS,
  outlyingStamps,
  setLikeStamps,
  parsePricingStrategy,
  PRICE_CHANGES,
  PRICING_FIGURES,
  type ColnectPricingState,
  type ColnectStampSpread,
  type PricingFigure,
  type PricingStrategyDoc,
} from "../pricing-strategy";
import { pricingOutcomeLines, pricingRuleList } from "../pricing-strategy-list";
import type { PricingPreviewRow } from "../pricing-preview";

// ── An offer's Colnect market ────────────────────────────────────────────────────────────────────

/** The states an offer's Colnect market can be in, as `get_offer` and `list_offers` state it. */
export const AGENT_COLNECT_STATES: readonly ColnectPricingState[] = [
  "not-linked",
  "variant-unknown",
  "not-read",
  "unclear",
  "no-offers",
  "some-stamps",
  "every-stamp",
];

/** The pricing facts of one offer, as `pricing-strategies.ts` reads them off its Listing row. */
export interface OfferPricingFactsRow {
  readonly offerId: string;
  readonly offerNo: number;
  readonly state: string;
  readonly title: string;
  readonly currency: string;
  readonly auction: boolean;
  readonly facts: {
    readonly figures: Readonly<Record<PricingFigure, string | null>>;
    readonly colnect: ColnectPricingState;
    readonly isSet: boolean;
    readonly colnectStamps?: readonly ColnectStampSpread[];
  };
  readonly colnectCoverage: { readonly priced: number; readonly of: number } | null;
  readonly colnectReadAt: string | null;
  /** When the price was set, by which strategy, and whether it is due for a review (#3046). */
  readonly pricing?: {
    readonly strategyName: string | null;
    readonly priceSetAt: string;
    readonly priceReviewedAt: string | null;
    readonly review: {
      readonly due: boolean;
      readonly reason: "period" | "strategy" | null;
      readonly dueSince: string | null;
      readonly readFresh: boolean;
    } | null;
  };
}

/** One Colnect item of an offer, as the last read holds it (`MarketHeadlineItem`). */
export interface ColnectItemRow {
  readonly colnectId: string;
  readonly label: string;
  readonly unread: boolean;
  readonly rows: readonly {
    readonly name: string;
    readonly colnectGrade: string | null;
    readonly lowest: string | null;
    readonly median: string | null;
    readonly secondLowest: string | null;
    readonly count: number;
    readonly ownCount: number;
    /** Listings the collector left out of the figures (#3085); absent in older callers. */
    readonly leftOut?: readonly unknown[];
  }[];
}

export interface AgentColnectItem {
  readonly colnectId: string;
  readonly label: string;
  /** The item is not in the last read. */
  readonly unread?: true;
  /** The offer's own condition of the item: what is asked for it on Colnect. */
  readonly conditions?: {
    readonly condition: string;
    readonly colnectGrade?: string;
    readonly lowest?: string;
    readonly median?: string;
    /** The second-cheapest of the other sellers' listings (#3039). */
    readonly secondLowest?: string;
    /** Other sellers' listings counted. */
    readonly offers: number;
    /** The collector's own listings, left out of `lowest` and `median`. */
    readonly ownOffers?: number;
    /** Listings the collector left out of every figure (#3085) — a whole set listed as one stamp. */
    readonly leftOut?: number;
  }[];
}

/** An offer's Colnect market, on an open offer on Colnect (#2984). */
export interface AgentColnectMarket {
  readonly state: ColnectPricingState;
  /** Other sellers' lowest asking price in the offer's condition — for a set, the stamps' lowest
   *  added up — in the offer's currency. Only in `some-stamps` and `every-stamp`. */
  readonly lowest?: string;
  readonly median?: string;
  /** The stamps' second-lowest asking prices, added up for a set (#3039); absent where a stamp has
   *  only one offer. */
  readonly secondLowest?: string;
  /** The lowest is far below the rest: under half of the median of that stamp's other offers, on at
   *  least one stamp (#3039) — the Listing row's *lowest is an outlier* chip. */
  readonly lowestIsOutlier?: true;
  /** The seller's note on the lowest offer says it may be more than one stamp — a whole set listed
   *  as one — on at least one stamp, and the collector has not settled it (#3085). */
  readonly lowestMayBeSet?: true;
  /** How many of the offer's stamps `lowest` and `median` stand for: `some-stamps` is a partial figure. */
  readonly pricedStamps?: number;
  readonly stamps?: number;
  /** When the market was last read; absent before the first read. */
  readonly readAt?: string;
  /** Per Colnect item — `get_offer` only. */
  readonly items?: AgentColnectItem[];
  /** When the price was last set (#3046) — by hand, by a strategy or through this surface. */
  readonly priceSetAt?: string;
  /** The pricing strategy that set it; absent when it was set any other way. */
  readonly pricedBy?: string;
  /** The price review (#3046), on a live listing whose platform states a review period. */
  readonly priceReview?: {
    readonly due: boolean;
    readonly reason?: "period" | "strategy";
    readonly dueSince?: string;
    readonly reviewedAt?: string;
    /** The stored Colnect read is recent enough to review on; false means read the market first. */
    readonly readFresh?: boolean;
  };
}

function colnectItem(item: ColnectItemRow): AgentColnectItem {
  if (item.unread) return { colnectId: item.colnectId, label: item.label, unread: true };
  return {
    colnectId: item.colnectId,
    label: item.label,
    conditions: item.rows.map((row) =>
      compact({
        condition: row.name,
        colnectGrade: row.colnectGrade ?? undefined,
        lowest: row.lowest ?? undefined,
        median: row.median ?? undefined,
        secondLowest: row.secondLowest ?? undefined,
        offers: row.count,
        ownOffers: row.ownCount > 0 ? row.ownCount : undefined,
        leftOut: row.leftOut && row.leftOut.length > 0 ? row.leftOut.length : undefined,
      })
    ),
  };
}

/** The `colnect` block of an offer; `items` is given on `get_offer` only. */
export function agentColnectMarket(
  row: OfferPricingFactsRow,
  items?: readonly ColnectItemRow[]
): AgentColnectMarket {
  return compact({
    state: row.facts.colnect,
    lowest: row.facts.figures.colnectLowest ?? undefined,
    median: row.facts.figures.colnectMedian ?? undefined,
    secondLowest: row.facts.figures.colnectSecondLowest ?? undefined,
    lowestIsOutlier: outlyingStamps(row.facts).length > 0 ? (true as const) : undefined,
    lowestMayBeSet: setLikeStamps(row.facts).length > 0 ? (true as const) : undefined,
    pricedStamps: row.colnectCoverage?.priced,
    stamps: row.colnectCoverage?.of,
    readAt: row.colnectReadAt ?? undefined,
    items: items && items.length > 0 ? items.map(colnectItem) : undefined,
    priceSetAt: row.pricing?.priceSetAt,
    pricedBy: row.pricing?.strategyName ?? undefined,
    priceReview: row.pricing?.review
      ? compact({
          due: row.pricing.review.due,
          reason: row.pricing.review.reason ?? undefined,
          dueSince: row.pricing.review.dueSince ?? undefined,
          reviewedAt: row.pricing.priceReviewedAt ?? undefined,
          readFresh: row.pricing.review.due ? row.pricing.review.readFresh : undefined,
        })
      : undefined,
  });
}

/** What the price review fields mean — said once, in the result descriptions of the two reads. */
export const PRICE_REVIEW_SENTENCE =
  "`colnect.priceSetAt` is when the price was last set and `colnect.pricedBy` the pricing strategy that set it, absent when it was set by hand. On an active or paused listing whose platform states a review period, `colnect.priceReview.due` says whether the price is due for a fresh look (`reason`: `period` passed, or the `strategy` was edited since); `readFresh` false means the Colnect market must be read again first. Re-pricing an active listing only flags it for the collector to update on Colnect.";

/** What the states mean — said once, in the result descriptions of the two reads. */
export const COLNECT_STATE_SENTENCE =
  "`colnect.state` is what a pricing strategy sees: `not-linked` (a stamp has no Colnect item), `variant-unknown` (which variant a stamp lists under is not known), `not-read` (the market was never read, or the last read misses a stamp — the collector reads it from the Listing screen; nothing here reads Colnect), `unclear` (the offer's condition maps to no single Colnect grade), `no-offers` (read, and nobody else offers it), `some-stamps` (a partial figure: only `pricedStamps` of `stamps` have offers) and `every-stamp`. `lowest`, `secondLowest` and `median` leave the collector's own Colnect listings out; `lowestIsOutlier` marks a lowest below " +
  DEFAULT_OUTLIER_PERCENT +
  "% of the median of that stamp's other offers; `lowestMayBeSet` marks a lowest whose seller's note looks like a whole set listed as one stamp (the collector settles it on the Listing screen: left out of the figures, kept, or named the whole set). A listing the collector left out is in no figure. For a set offer, a Colnect lot of exactly its stamps (or a listing the collector named the whole set) is one more price of the whole offer: `lowest`, `secondLowest` and `median` take it in beside the stamps' sum, and `pricedStamps` is then every stamp.";

// ── A strategy ───────────────────────────────────────────────────────────────────────────────────

/** A stored strategy, as `listPricingStrategies` returns it. */
export interface PricingStrategyRow {
  readonly id: string;
  readonly name: string;
  readonly isDefault: boolean;
  readonly doc: PricingStrategyDoc | null;
  readonly updatedAt: string;
}

export interface AgentPricingStrategy {
  readonly strategyId: string;
  readonly name: string;
  readonly isDefault?: true;
  readonly updatedAt: string;
  /** The strategy in words: a numbered rule list, or one line per way through a branched tree. */
  readonly rules?: string[];
  /** The stored decision tree as JSON — edit it and send it back to `update_pricing_strategy`. */
  readonly definition?: string;
  /** Stored by a newer version of the app: it can be neither read nor run here. */
  readonly unreadable?: true;
}

/** The strategy in words, the way the editor's two views say it: its rules, then its final steps. */
export function describeStrategy(doc: PricingStrategyDoc): string[] {
  const finals = doc.final.map((step) => `Finally: ${describeFinalStep(step)}`);
  return [...describeRules(doc), ...finals];
}

function describeRules(doc: PricingStrategyDoc): string[] {
  const list = pricingRuleList(doc);
  if (list) {
    const lines = list.rules.map(
      (rule, i) => `${i + 1}. If ${describePricingQuestions(rule.all)} → ${describePricingLeaf(rule.then)}`
    );
    lines.push(
      list.rules.length > 0
        ? `${list.rules.length + 1}. Otherwise → ${describePricingLeaf(list.otherwise)}`
        : describePricingLeaf(list.otherwise)
    );
    return lines;
  }
  return pricingOutcomeLines(doc).map((line) =>
    line.conditions.length > 0 ? `When ${line.conditions.join(", ")} → ${line.result}` : line.result
  );
}

export function agentPricingStrategy(row: PricingStrategyRow): AgentPricingStrategy {
  return compact({
    strategyId: row.id,
    name: row.name,
    isDefault: row.isDefault ? (true as const) : undefined,
    updatedAt: row.updatedAt,
    rules: row.doc ? describeStrategy(row.doc) : undefined,
    definition: row.doc ? JSON.stringify(row.doc) : undefined,
    unreadable: row.doc ? undefined : (true as const),
  });
}

/** How a strategy is named in a call: its id or its name, the default when nothing is named. */
export function pickStrategy<T extends { readonly id: string; readonly name: string; readonly isDefault: boolean }>(
  strategies: readonly T[],
  value: string | null
): T {
  const names = strategies.map((s) => s.name);
  if (value === null) {
    const fallback = strategies.find((s) => s.isDefault);
    if (!fallback) {
      throw invalidRequest(
        "This collection has no pricing strategy yet. Create one with `create_pricing_strategy`, then name it here."
      );
    }
    return fallback;
  }
  const byId = strategies.find((s) => s.id === value);
  if (byId) return byId;
  const wanted = value.trim().toLowerCase();
  const byName = strategies.find((s) => s.name.toLowerCase() === wanted);
  if (byName) return byName;
  throw invalidRequest(`No pricing strategy is called "${value}". Name one of these, or its id.`, names);
}

// ── A strategy sent by an agent ──────────────────────────────────────────────────────────────────

/** The definition grammar, said once — the parameter's description on both writes. */
export const DEFINITION_SENTENCE = [
  "The strategy as JSON text, in one of two shapes.",
  'A **rule list** (first match wins): `{"rules":[{"when":[<question>…],"then":<leaf>}…],"otherwise":<leaf>,"final":[<final step>…]}`.',
  'Or the **decision tree** `list_pricing_strategies` returns: `{"v":2,"root":<node>,"final":[<final step>…]}`, a node being `{"type":"if","all":[<question>…],"yes":<node>,"no":<node>}` or a leaf; block `id`s may be left out.',
  'A leaf is `{"price":{"base":<figure>,"change":{"kind":<change>,"value":"0.01"},"notAbove":[<figure>…],"notBelow":[<figure>…]}}` (only `base` required; in the tree form `{"type":"price","price":{…}}`) or `{"keep":true}` (in the tree form `{"type":"keep"}`) to leave the offer as it is.',
  `A question is \`{"kind":"colnect","is":${COLNECT_QUESTIONS.map((q) => `"${q}"`).join("|")}}\`, \`{"kind":"compare","left":<figure>,"op":${COMPARE_OPS.map((o) => `"${o}"`).join("|")},"right":{"figure":<figure>} or {"amount":"1.50"}}\`, \`{"kind":"outlier","percent":"50"}\` (Colnect's lowest is below that percentage of the median of the stamp's other offers — for a set, on any stamp; never with fewer than two other offers), \`{"kind":"set-like"}\` (the seller's note on Colnect's lowest offer looks like a whole set listed as one stamp, and the collector has not settled it — for a set, on any stamp), \`{"kind":"known","figure":<figure>,"known":true|false}\` or \`{"kind":"offer","is":${OFFER_QUESTIONS.map((q) => `"${q}"`).join("|")}}\`.`,
  `Figures: ${PRICING_FIGURES.join(", ")}. Changes: ${PRICE_CHANGES.join(", ")} (amounts in the offer's currency, percentages as numbers).`,
  `A final step is \`{"kind":${FINAL_STEP_KINDS.map((k) => `"${k}"`).join("|")},"figure":<figure>}\`: run in order on whichever price a rule built (not on a leaf that leaves the offer as it is). Left out, \`final\` is \`[{"kind":"not-below","figure":"minimum"}]\` — never below the platform's minimum, which holds on a platform that sets none; send \`"final":[]\` for a strategy without that floor.`,
  "A question that cannot be answered (an unread market, a missing figure) skips the offer rather than guessing.",
].join(" ");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const NODE_TYPES = ["if", "price", "keep"];

/** A rule list's leaf (`{"price":…}` / `{"keep":true}`) as a tree leaf; anything else is left for
 *  the parser to refuse in its own words. */
function leafOf(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  if (typeof raw.type === "string") return raw;
  if (raw.keep === true && Object.keys(raw).every((k) => k === "keep" || k === "id")) {
    return { type: "keep", ...(raw.id !== undefined ? { id: raw.id } : {}) };
  }
  if (raw.price !== undefined && Object.keys(raw).every((k) => k === "price" || k === "id")) {
    return { type: "price", price: raw.price, ...(raw.id !== undefined ? { id: raw.id } : {}) };
  }
  return raw;
}

/** A tree whose blocks may lack an `id`, and whose leaves may be written the rule list's way: every
 *  block given an id no other block holds. Iterative, as the parser is. */
function withIds(root: unknown): unknown {
  const taken = new Set<string>();
  const scan: unknown[] = [root];
  while (scan.length > 0) {
    const node = scan.pop();
    if (!isRecord(node)) continue;
    if (typeof node.id === "string") taken.add(node.id);
    scan.push(node.yes, node.no);
  }
  let next = 1;
  const fresh = () => {
    while (taken.has(`b${next}`)) next += 1;
    taken.add(`b${next}`);
    return `b${next}`;
  };
  const copy = (raw: unknown): unknown => {
    const node = leafOf(raw);
    if (!isRecord(node) || !NODE_TYPES.includes(node.type as string)) return node;
    return { ...node, id: node.id ?? fresh() };
  };
  const out = copy(root);
  const pending: unknown[] = [out];
  while (pending.length > 0) {
    const node = pending.pop();
    if (!isRecord(node) || node.type !== "if") continue;
    node.yes = copy(node.yes);
    node.no = copy(node.no);
    pending.push(node.yes, node.no);
  }
  return out;
}

/** Final steps whose `id` may be left out, each given one no block of the tree holds. */
function finalWithIds(final: unknown, root: unknown): unknown {
  if (!Array.isArray(final)) return final;
  const taken = new Set<string>();
  const scan: unknown[] = [root, ...final];
  while (scan.length > 0) {
    const node = scan.pop();
    if (!isRecord(node)) continue;
    if (typeof node.id === "string") taken.add(node.id);
    scan.push(node.yes, node.no);
  }
  let next = 1;
  return final.map((step) => {
    if (!isRecord(step) || step.id !== undefined) return step;
    while (taken.has(`f${next}`)) next += 1;
    taken.add(`f${next}`);
    return { id: `f${next}`, ...step };
  });
}

/** A rule list as the tree it stands for: rule *n*'s *no* is rule *n+1*, the last one's *otherwise*. */
function treeOfRules(raw: Record<string, unknown>): unknown {
  if (!Array.isArray(raw.rules)) return raw;
  let node: unknown = raw.otherwise;
  for (let i = raw.rules.length - 1; i >= 0; i--) {
    const rule = raw.rules[i];
    if (!isRecord(rule) || !Object.keys(rule).every((k) => ["when", "then", "id"].includes(k))) {
      throw invalidRequest(`Rule ${i + 1} is not \`{"when":[…],"then":…}\`.`);
    }
    node = { type: "if", ...(rule.id !== undefined ? { id: rule.id } : {}), all: rule.when, yes: rule.then, no: node };
  }
  return node;
}

/**
 * A strategy sent as JSON text, as the stored document — or a refusal saying what is wrong with it,
 * in the parser's own sentence.
 */
export function parseStrategyDefinition(text: string): PricingStrategyDoc {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw invalidRequest('"definition" is not JSON. Send the strategy as JSON text — see the parameter\'s description.');
  }
  if (!isRecord(raw)) throw invalidRequest('"definition" must be a JSON object.');
  let root: unknown;
  if ("rules" in raw || "otherwise" in raw) {
    if (!Object.keys(raw).every((k) => k === "rules" || k === "otherwise" || k === "final")) {
      throw invalidRequest('A rule list holds only "rules", "otherwise" and "final".');
    }
    if (raw.otherwise === undefined) {
      throw invalidRequest('A rule list needs an "otherwise" leaf: what to do when no rule matches.');
    }
    root = treeOfRules(raw);
  } else {
    const tree = (raw.v === 1 || raw.v === 2) && Object.keys(raw).every((k) => k === "v" || k === "root" || k === "final");
    if (!tree || (raw.v === 1 && "final" in raw)) {
      throw invalidRequest('"definition" is neither a rule list (`rules`, `otherwise`) nor a tree (`v`: 2, `root`, `final`).');
    }
    root = raw.root;
  }
  // Left out, the floor every strategy had before final steps existed (#3033).
  const final = "final" in raw ? raw.final : [{ kind: "not-below", figure: "minimum" }];
  const parsed = parsePricingStrategy({ v: 2, root: withIds(root), final: finalWithIds(final, root) });
  if (!parsed.ok) throw invalidRequest(`The strategy cannot be saved: ${parsed.error}`);
  return parsed.doc;
}

// ── Preview and apply ────────────────────────────────────────────────────────────────────────────

/** The states in which a written price leaves a live listing out of date (#542). */
const LIVE_STATES = ["pending", "active", "paused"];

export interface AgentPricingPreviewRow {
  readonly offerId: string;
  readonly offerNo: number;
  readonly title: string;
  readonly state?: string;
  /** `new` (gets its first price), `change`, `same`, `kept` (a rule leaves it), `priced` (has a price
   *  and only unpriced offers were asked for) or `skip`. */
  readonly status: string;
  readonly currency?: string;
  readonly current?: string;
  readonly price?: string;
  readonly diff?: string;
  /** The rule that decided, in words. */
  readonly rule?: string;
  readonly notes?: string[];
  readonly reason?: string;
  /** Reading the offer's Colnect market (the collector's click on the Listing screen) could lift the skip. */
  readonly needsColnectRead?: true;
  /** A live listing: writing this price marks it *Needs action* until the collector updates it on the marketplace. */
  readonly liveListing?: true;
}

export function agentPricingPreviewRow(row: PricingPreviewRow, state: string | null): AgentPricingPreviewRow {
  const writes = row.status === "new" || row.status === "change";
  return compact({
    offerId: row.offerId,
    offerNo: row.offerNo,
    title: row.title,
    state: state ?? undefined,
    status: row.status,
    currency: row.currency ?? undefined,
    current: row.current ?? undefined,
    price: row.price ?? undefined,
    diff: row.diff?.replace("−", "-") ?? undefined,
    rule: row.decision ? (row.decision.number !== null ? `${row.decision.number}. ${row.decision.text}` : row.decision.text) : undefined,
    notes: row.notes.length > 0 ? row.notes.map((n) => n.text) : undefined,
    reason: row.reason ?? undefined,
    needsColnectRead: row.needsColnectRead ? (true as const) : undefined,
    liveListing: writes && state !== null && LIVE_STATES.includes(state) ? (true as const) : undefined,
  });
}

/** One offer to price: its id, optionally `=` the price the preview showed. */
export interface PricingOfferEntry {
  readonly offerId: string;
  readonly expected?: string;
}

const PRICE_PATTERN = /^\d{1,7}(\.\d{1,2})?$/;

export function parsePricingOfferEntries(entries: readonly string[]): PricingOfferEntry[] {
  const seen = new Set<string>();
  return entries.map((entry, i) => {
    const at = entry.indexOf("=");
    const offerId = (at < 0 ? entry : entry.slice(0, at)).trim();
    const expected = at < 0 ? undefined : entry.slice(at + 1).trim();
    if (!offerId) throw invalidRequest(`Entry ${i + 1} of "offers" names no offer.`);
    if (expected !== undefined && !PRICE_PATTERN.test(expected)) {
      throw invalidRequest(
        `Entry ${i + 1} of "offers" ("${entry}") holds no price after "=": send \`<offerId>=<price>\` with the price \`preview_offer_pricing\` gave, or the offer id alone.`
      );
    }
    if (seen.has(offerId)) throw invalidRequest(`Offer "${offerId}" is named twice in "offers".`);
    seen.add(offerId);
    return expected === undefined ? { offerId } : { offerId, expected };
  });
}
