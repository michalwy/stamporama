// Pricing strategies (#2950, #2951; ADR-0085) — the pure half: what a strategy is, whether a
// document is one, and how it turns an offer's figures into a price. No Prisma, so `test:unit`
// holds it, and the editor runs the very same evaluation in the browser as the server does when it
// writes.
//
// A strategy is **one decision tree**, kept as a versioned JSON document. An inner node asks one or
// more questions joined by *and* and has a *yes* and a *no* branch; a leaf sets the price or leaves
// the offer as it is. The ordered rule list the collector mostly works in is a *view* of such a tree
// (`pricing-strategy-list.ts`), not a second model — the owner's decision of 2026-12-10.
//
// Three rules run through the module:
//
// - **The last steps are the strategy's own.** Whichever rule built a price, the strategy's *final
//   steps* run on it in order — *not below* or *not above* a figure. *Not below Minimum* is one the
//   collector can change, move or remove like any other (#3033, the owner on 2026-12-12; until then
//   the evaluator raised every price to the minimum itself). A `v: 1` document, written before final
//   steps existed, is read with exactly that one step, so it prices as it always did.
// - **What cannot be told skips the offer.** A question about a Colnect market that was not read, or
//   a comparison with a figure the offer lacks, has no answer — and an offer is then left unpriced
//   with the reason, never priced down the wrong branch. An unread market is never *no offers*. A
//   strategy that wants to decide such a case asks about it directly (*was not read yet*, *is not
//   linked*, *a figure is missing*), and those questions always have an answer.
// - **Money is counted in cents.** Every figure is a two-decimal string in the offer's currency, as
//   the price strip holds them; nothing here goes through a float sum.

// ── The figures ────────────────────────────────────────────────────────────────────────────────────

/** The figures a strategy can read — the ones a Listing row's price strip shows. */
export const PRICING_FIGURES = [
  "minimum",
  "catalogue",
  "estimated",
  "market",
  "colnectLowest",
  "colnectSecondLowest",
  "colnectMedian",
  "cost",
  "current",
] as const;

export type PricingFigure = (typeof PRICING_FIGURES)[number];

export const PRICING_FIGURE_LABEL: Record<PricingFigure, string> = {
  minimum: "Minimum",
  catalogue: "Catalogue",
  estimated: "Estimated",
  market: "Market",
  colnectLowest: "Colnect lowest",
  colnectSecondLowest: "Colnect 2nd lowest",
  colnectMedian: "Colnect median",
  cost: "Cost",
  current: "Current price",
};

/**
 * What is known of an offer's Colnect market, for pricing.
 *
 * The last three are *knowledge*: the market was read for every stamp of the offer, in the offer's
 * condition. The others say why nothing can be said — and a question about offers then has no answer.
 *
 * - `not-colnect` — the offer is on another platform; it has no Colnect market.
 * - `not-linked` — a stamp of the offer has no Colnect link.
 * - `variant-unknown` — which variant a stamp lists under is not known yet (#617, #2905).
 * - `not-read` — never read, or the last read does not hold every stamp.
 * - `unclear` — a stamp's condition maps to no Colnect grade, or to several.
 */
export type ColnectPricingState =
  | "not-colnect"
  | "not-linked"
  | "variant-unknown"
  | "not-read"
  | "unclear"
  | "no-offers"
  | "some-stamps"
  | "every-stamp";

/** The states in which nothing can be said of the offers on Colnect. */
export type ColnectGapState = Exclude<ColnectPricingState, "no-offers" | "some-stamps" | "every-stamp">;

const COLNECT_KNOWLEDGE: readonly ColnectPricingState[] = ["no-offers", "some-stamps", "every-stamp"];

function isColnectGap(state: ColnectPricingState): state is ColnectGapState {
  return !COLNECT_KNOWLEDGE.includes(state);
}

/** The Colnect figures a set offer sums (#2848, #3039). */
export const COLNECT_FIGURES: readonly PricingFigure[] = ["colnectLowest", "colnectSecondLowest", "colnectMedian"];

/** One stamp's Colnect offers in the offer's condition, as far as an outlying lowest is told from
 *  them (#3039): its lowest, and the median of the rest. */
export interface ColnectStampSpread {
  lowest: string;
  /** The median of every offer but the lowest; null with fewer than two of them — the lowest is then
   *  never an outlier (the owner, 2026-12-12). */
  othersMedian: string | null;
  /** Its lowest listing's note says it may be more than one stamp, and the collector has not settled
   *  it (#3085). */
  setLike?: boolean;
  /** The collector said its lowest listing is one stamp (#3085): neither warning holds for it. */
  kept?: boolean;
}

/** What a strategy is evaluated on: one offer, as its Listing row shows it. */
export interface PricingFacts {
  /** Two-decimal strings in the offer's currency; null for a figure the offer does not have. The
   *  Colnect figures are set only while {@link colnect} is `some-stamps` or `every-stamp`. */
  figures: Record<PricingFigure, string | null>;
  colnect: ColnectPricingState;
  /** The offer holds more than one stamp. */
  isSet: boolean;
  /** Each stamp with Colnect offers, in `some-stamps` and `every-stamp` (#3039) — what *Colnect lowest
   *  is an outlier* asks of. Left out, as on a made-up offer, no lowest is known to be one. */
  colnectStamps?: readonly ColnectStampSpread[];
  /** Set while Estimated is missing because only some of the offer's stamps have one (#3047) — what
   *  the skip then says. */
  estimatedPartial?: { estimatedCopies: number; copies: number } | null;
  /** Estimated rests, at least in part, on the collection's fallback percentage (#3049) — policy, not
   *  evidence. Said on the preview; the strategy prices from it as from any Estimated. */
  estimatedFallback?: boolean;
  /** How many of the offer's copies have no catalogue price (#3052). While any, the offer is not
   *  priced at all, whatever the rules say. Left out, as on a made-up offer, there are none. */
  noCataloguePrice?: number;
}

// ── The document ───────────────────────────────────────────────────────────────────────────────────

/** What a question can ask of the Colnect market. */
export const COLNECT_QUESTIONS = ["no-offers", "some-stamps", "every-stamp", "not-read", "not-linked"] as const;
export type ColnectQuestion = (typeof COLNECT_QUESTIONS)[number];

export const COMPARE_OPS = ["above", "below", "at-least", "at-most"] as const;
export type CompareOp = (typeof COMPARE_OPS)[number];

export const OFFER_QUESTIONS = ["set", "single", "priced", "unpriced"] as const;
export type OfferQuestion = (typeof OFFER_QUESTIONS)[number];

/** The right side of a comparison: another figure, or an amount typed into the rule. */
export type CompareOperand = { figure: PricingFigure } | { amount: string };

/** What *Colnect lowest is an outlier* measures against until the collector says otherwise: half of
 *  the other offers' median (the owner, 2026-12-12). */
export const DEFAULT_OUTLIER_PERCENT = "50";

/** One question of a rule. `outlier` asks whether a stamp's Colnect lowest is below `percent`% of
 *  the median of its other offers (#3039); `set-like` whether a stamp's lowest listing may be a whole
 *  set listed as one stamp (#3085). */
export type PricingTest =
  | { kind: "colnect"; is: ColnectQuestion }
  | { kind: "outlier"; percent: string }
  | { kind: "set-like" }
  | { kind: "compare"; left: PricingFigure; op: CompareOp; right: CompareOperand }
  | { kind: "known"; figure: PricingFigure; known: boolean }
  | { kind: "offer"; is: OfferQuestion };

export const PRICE_CHANGES = ["minus-amount", "plus-amount", "minus-percent", "plus-percent", "percent-of"] as const;
export type PriceChangeKind = (typeof PRICE_CHANGES)[number];

/** How a price's figure is changed. `value` is an amount in the offer's currency for the two
 *  `-amount` kinds and a percentage for the rest, as a decimal string of at most two places. */
export interface PriceChange {
  kind: PriceChangeKind;
  value: string;
}

/** How a leaf builds a price: one figure, optionally changed, optionally kept within others. */
export interface PriceRecipe {
  base: PricingFigure;
  change?: PriceChange;
  /** The price is lowered to the lowest of these where it is above it. */
  notAbove?: PricingFigure[];
  /** Then raised to the highest of these where it is below it. */
  notBelow?: PricingFigure[];
}

export interface PricingIfNode {
  type: "if";
  id: string;
  /** Joined by *and*: the node says *yes* only when every question does. */
  all: PricingTest[];
  yes: PricingNode;
  no: PricingNode;
}

export interface PricingPriceNode {
  type: "price";
  id: string;
  price: PriceRecipe;
}

/** Leave the offer as it is — a branch the collector prices by hand. */
export interface PricingKeepNode {
  type: "keep";
  id: string;
}

export type PricingLeafNode = PricingPriceNode | PricingKeepNode;
export type PricingNode = PricingIfNode | PricingLeafNode;

/** A step run on every price a strategy builds, whichever rule built it (#3033). */
export const FINAL_STEP_KINDS = ["not-below", "not-above"] as const;
export type PricingFinalStepKind = (typeof FINAL_STEP_KINDS)[number];

export interface PricingFinalStep {
  id: string;
  /** `not-below` raises a lower price to the figure; `not-above` lowers a higher one to it. */
  kind: PricingFinalStepKind;
  figure: PricingFigure;
}

export interface PricingStrategyDoc {
  v: 2;
  root: PricingNode;
  /** Run in order on the price whichever leaf built it; none on a *leave it* outcome. */
  final: PricingFinalStep[];
}

/** The floor every strategy written before #3033 had as its fixed last step, and every new one starts
 *  with: never below the platform's minimum price. */
export function minimumFloorStep(newId: () => string = newPricingNodeId): PricingFinalStep {
  return { id: newId(), kind: "not-below", figure: "minimum" };
}

/** Bounds on a document: generous for a hand-built strategy, small enough that one sent by a client
 *  cannot be made expensive to walk. */
export const PRICING_LIMITS = {
  questions: 60,
  testsPerQuestion: 6,
  limitsPerPrice: 4,
  finalSteps: 4,
} as const;

// ── Is it a strategy? ──────────────────────────────────────────────────────────────────────────────

const ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const AMOUNT_PATTERN = /^\d{1,7}(\.\d{1,2})?$/;

function isFigure(value: unknown): value is PricingFigure {
  return typeof value === "string" && (PRICING_FIGURES as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnly(record: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(record).every((k) => keys.includes(k));
}

/** A typed amount or percentage: digits with at most two decimals, above zero. */
function isPositiveDecimal(value: unknown): value is string {
  return typeof value === "string" && AMOUNT_PATTERN.test(value) && Number(value) > 0;
}

function parseTest(raw: unknown): PricingTest | string {
  if (!isRecord(raw)) return "A question is not an object.";
  switch (raw.kind) {
    case "colnect":
      if (!hasOnly(raw, ["kind", "is"]) || !(COLNECT_QUESTIONS as readonly unknown[]).includes(raw.is)) {
        return "A Colnect question asks something unknown.";
      }
      return { kind: "colnect", is: raw.is as ColnectQuestion };
    case "outlier":
      if (!hasOnly(raw, ["kind", "percent"]) || !isPositiveDecimal(raw.percent) || Number(raw.percent) > 100) {
        return "An outlier question needs a percentage above 0 and at most 100.";
      }
      return { kind: "outlier", percent: raw.percent };
    case "set-like":
      if (!hasOnly(raw, ["kind"])) return "A set-like question takes nothing but its kind.";
      return { kind: "set-like" };
    case "compare": {
      if (!hasOnly(raw, ["kind", "left", "op", "right"]) || !isFigure(raw.left)) {
        return "A comparison names an unknown figure.";
      }
      if (!(COMPARE_OPS as readonly unknown[]).includes(raw.op)) return "A comparison has an unknown operator.";
      const right = raw.right;
      if (!isRecord(right)) return "A comparison has nothing on its right side.";
      if (hasOnly(right, ["figure"]) && isFigure(right.figure)) {
        return { kind: "compare", left: raw.left, op: raw.op as CompareOp, right: { figure: right.figure } };
      }
      if (hasOnly(right, ["amount"]) && isPositiveDecimal(right.amount)) {
        return { kind: "compare", left: raw.left, op: raw.op as CompareOp, right: { amount: right.amount } };
      }
      return "A comparison's right side is neither a figure nor an amount.";
    }
    case "known":
      if (!hasOnly(raw, ["kind", "figure", "known"]) || !isFigure(raw.figure) || typeof raw.known !== "boolean") {
        return "A question about a figure being known is malformed.";
      }
      return { kind: "known", figure: raw.figure, known: raw.known };
    case "offer":
      if (!hasOnly(raw, ["kind", "is"]) || !(OFFER_QUESTIONS as readonly unknown[]).includes(raw.is)) {
        return "A question about the offer asks something unknown.";
      }
      return { kind: "offer", is: raw.is as OfferQuestion };
    default:
      return "A question is of an unknown kind.";
  }
}

function parseChange(raw: unknown): PriceChange | string {
  if (!isRecord(raw) || !hasOnly(raw, ["kind", "value"])) return "A price change is malformed.";
  if (!(PRICE_CHANGES as readonly unknown[]).includes(raw.kind)) return "A price change is of an unknown kind.";
  if (!isPositiveDecimal(raw.value)) return "A price change needs an amount above zero, with at most two decimals.";
  const kind = raw.kind as PriceChangeKind;
  if (kind === "minus-percent" && Number(raw.value) >= 100) return "A price cannot be cut by 100% or more.";
  if (kind !== "minus-amount" && kind !== "plus-amount" && Number(raw.value) > 1000) {
    return "A percentage cannot be above 1000.";
  }
  return { kind, value: raw.value };
}

function parseLimits(raw: unknown, what: string): PricingFigure[] | string | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > PRICING_LIMITS.limitsPerPrice || !raw.every(isFigure)) {
    return `A price's "${what}" figures are malformed.`;
  }
  if (new Set(raw).size !== raw.length) return `A price names a "${what}" figure twice.`;
  return raw.length > 0 ? [...raw] : undefined;
}

function parseRecipe(raw: unknown): PriceRecipe | string {
  if (!isRecord(raw) || !hasOnly(raw, ["base", "change", "notAbove", "notBelow"])) return "A price is malformed.";
  if (!isFigure(raw.base)) return "A price starts from an unknown figure.";
  const recipe: PriceRecipe = { base: raw.base };
  if (raw.change !== undefined) {
    const change = parseChange(raw.change);
    if (typeof change === "string") return change;
    recipe.change = change;
  }
  const notAbove = parseLimits(raw.notAbove, "not above");
  if (typeof notAbove === "string") return notAbove;
  if (notAbove) recipe.notAbove = notAbove;
  const notBelow = parseLimits(raw.notBelow, "not below");
  if (typeof notBelow === "string") return notBelow;
  if (notBelow) recipe.notBelow = notBelow;
  return recipe;
}

function parseFinalStep(raw: unknown): PricingFinalStep | string {
  if (!isRecord(raw) || !hasOnly(raw, ["id", "kind", "figure"])) return "A final step is malformed.";
  if (typeof raw.id !== "string" || !ID_PATTERN.test(raw.id)) return "A final step has no usable id.";
  if (!(FINAL_STEP_KINDS as readonly unknown[]).includes(raw.kind)) return "A final step is of an unknown kind.";
  if (!isFigure(raw.figure)) return "A final step names an unknown figure.";
  return { id: raw.id, kind: raw.kind as PricingFinalStepKind, figure: raw.figure };
}

/** The id a `v: 1` document's floor step is read with — the same on every read, so an unchanged
 *  strategy stays unchanged; numbered on in the unlikely case a block of it already holds the id. */
export const LEGACY_FLOOR_STEP_ID = "minimum-floor";

/**
 * The document, or why it is not one. All-or-nothing: a strategy with one unreadable node is not
 * trimmed to the readable rest, because a strategy quietly missing a branch prices offers by a rule
 * nobody wrote. An unknown version is refused the same way — a future shape is one to open with the
 * build that wrote it, not to misread.
 *
 * What comes back is a fresh object holding only what the shape names, so nothing a client sent
 * rides along into storage.
 */
export function parsePricingStrategy(raw: unknown): { ok: true; doc: PricingStrategyDoc } | { ok: false; error: string } {
  const legacy = isRecord(raw) && raw.v === 1 && hasOnly(raw, ["v", "root"]);
  if (!isRecord(raw) || (!legacy && (raw.v !== 2 || !hasOnly(raw, ["v", "root", "final"])))) {
    return { ok: false, error: "This is not a pricing strategy this version can read." };
  }
  const ids = new Set<string>();
  let questions = 0;
  // Iterative, so a document built to be deep cannot overflow the stack before the count refuses it.
  const fail = (error: string) => ({ ok: false as const, error });
  interface Slot {
    raw: unknown;
    put: (node: PricingNode) => void;
  }
  let root: PricingNode | null = null;
  const pending: Slot[] = [{ raw: raw.root, put: (node) => (root = node) }];
  while (pending.length > 0) {
    const slot = pending.pop()!;
    const node = slot.raw;
    if (!isRecord(node)) return fail("A block is not an object.");
    if (typeof node.id !== "string" || !ID_PATTERN.test(node.id)) return fail("A block has no usable id.");
    if (ids.has(node.id)) return fail("Two blocks share an id.");
    ids.add(node.id);
    if (node.type === "keep") {
      if (!hasOnly(node, ["type", "id"])) return fail("A block is malformed.");
      slot.put({ type: "keep", id: node.id });
    } else if (node.type === "price") {
      if (!hasOnly(node, ["type", "id", "price"])) return fail("A block is malformed.");
      const price = parseRecipe(node.price);
      if (typeof price === "string") return fail(price);
      slot.put({ type: "price", id: node.id, price });
    } else if (node.type === "if") {
      if (!hasOnly(node, ["type", "id", "all", "yes", "no"])) return fail("A block is malformed.");
      questions += 1;
      if (questions > PRICING_LIMITS.questions) {
        return fail(`A strategy holds at most ${PRICING_LIMITS.questions} questions.`);
      }
      if (!Array.isArray(node.all) || node.all.length === 0 || node.all.length > PRICING_LIMITS.testsPerQuestion) {
        return fail(`A rule asks between one and ${PRICING_LIMITS.testsPerQuestion} questions.`);
      }
      const all: PricingTest[] = [];
      for (const rawTest of node.all) {
        const test = parseTest(rawTest);
        if (typeof test === "string") return fail(test);
        all.push(test);
      }
      // The branches are filled in as they are read; the casts stand for "not read yet".
      const parsed: PricingIfNode = {
        type: "if",
        id: node.id,
        all,
        yes: null as unknown as PricingNode,
        no: null as unknown as PricingNode,
      };
      slot.put(parsed);
      pending.push({ raw: node.yes, put: (n) => (parsed.yes = n) }, { raw: node.no, put: (n) => (parsed.no = n) });
    } else {
      return fail("A block is of an unknown kind.");
    }
  }
  // A `v: 1` document had the floor as a step outside it; read, it is that strategy's first and only
  // final step (#3033), under an id none of its blocks holds.
  let legacyId = LEGACY_FLOOR_STEP_ID;
  for (let n = 2; ids.has(legacyId); n++) legacyId = `${LEGACY_FLOOR_STEP_ID}-${n}`;
  const rawFinal: unknown = legacy ? [{ id: legacyId, kind: "not-below", figure: "minimum" }] : raw.final;
  if (!Array.isArray(rawFinal) || rawFinal.length > PRICING_LIMITS.finalSteps) {
    return fail(`A strategy has at most ${PRICING_LIMITS.finalSteps} final steps.`);
  }
  const final: PricingFinalStep[] = [];
  for (const rawStep of rawFinal) {
    const step = parseFinalStep(rawStep);
    if (typeof step === "string") return fail(step);
    if (ids.has(step.id)) return fail("Two blocks share an id.");
    ids.add(step.id);
    final.push(step);
  }
  return { ok: true, doc: { v: 2, root: root!, final } };
}

/** Every node of a strategy, the root first, a question before its branches (*yes* before *no*). */
export function pricingNodes(doc: PricingStrategyDoc): PricingNode[] {
  const out: PricingNode[] = [];
  const pending: PricingNode[] = [doc.root];
  while (pending.length > 0) {
    const node = pending.pop()!;
    out.push(node);
    if (node.type === "if") pending.push(node.no, node.yes);
  }
  return out;
}

// ── Running it ─────────────────────────────────────────────────────────────────────────────────────

export type PricingAnswer = "yes" | "no" | "unknown";

/** Why an offer could not be priced. */
export type PricingSkipReason =
  /** The Colnect market cannot be asked about. */
  | { code: "colnect"; state: ColnectGapState }
  /** The offer lacks a figure the strategy reached for. */
  | {
      code: "no-figure";
      figure: PricingFigure;
      colnect: ColnectPricingState;
      /** On a missing Estimated: only some of the stamps have one (#3047). */
      partial?: { estimatedCopies: number; copies: number };
    }
  /** The figure a price starts from is zero — a cost of nothing, say — and zero is no price. */
  | { code: "zero"; figure: PricingFigure }
  /** Stamps of the offer have no catalogue price (#3052): an offer that cannot be valued is not priced
   *  (the owner, 2026-12-12). Checked before any rule. */
  | { code: "no-catalogue-price"; stamps: number };

/** One question's answer, with the figures it compared where it compared any. */
export interface PricingTestResult {
  answer: PricingAnswer;
  /** `0.54 vs 0.80` on a comparison that had both sides. */
  detail: string | null;
  /** Set on `unknown`: what was missing. */
  reason: PricingSkipReason | null;
}

/** One question block on the way. */
export interface PricingPathStep {
  nodeId: string;
  answer: PricingAnswer;
  tests: PricingTestResult[];
}

/** How a price was reached, in order. Every `value` is the price after that step. */
export type PriceStep =
  | { kind: "base"; figure: PricingFigure; value: string }
  | { kind: "change"; change: PriceChange; value: string }
  | { kind: "not-above"; figure: PricingFigure; value: string }
  | { kind: "not-below"; figure: PricingFigure; value: string };

/** What one final step did to a price. */
export interface PricingFinalResult {
  stepId: string;
  kind: PricingFinalStepKind;
  figure: PricingFigure;
  /** The figure's value; null for *not below Minimum* on a platform that sets no minimum, which
   *  holds. */
  limit: string | null;
  /** The price after the step. */
  value: string;
  /** The step moved the price. */
  changed: boolean;
}

export type PricingOutcome =
  | {
      kind: "price";
      /** What the offer is to be priced at: {@link computed} after the strategy's final steps. */
      price: string;
      /** What the rule that decided built, before the final steps. */
      computed: string;
      /** A *not below Minimum* final step raised the price. */
      raised: boolean;
      /** The price ends under the platform's minimum — possible once a strategy drops or outweighs
       *  its floor (#3033). */
      belowMinimum: boolean;
      leafId: string;
      path: PricingPathStep[];
      steps: PriceStep[];
      finalSteps: PricingFinalResult[];
    }
  | { kind: "keep"; leafId: string; path: PricingPathStep[] }
  | {
      kind: "skip";
      /** The block that could not tell or could not price — or the final step that could not be kept. */
      nodeId: string;
      reason: PricingSkipReason;
      path: PricingPathStep[];
      /** Set when a final step stopped it: the leaf whose price it could not keep. */
      leafId?: string;
    };

/** Integer cents of a two-decimal string. */
function cents(amount: string): number {
  return Math.round(Number(amount) * 100 + 1e-9);
}

function fromCents(c: number): string {
  return (c / 100).toFixed(2);
}

/** A percentage of at most two decimals as hundredths of a percent. */
function basisPoints(percent: string): number {
  return Math.round(Number(percent) * 100 + 1e-9);
}

/** `share` of `amountCents`, to the cent, half up. */
function shareOf(amountCents: number, percent: string): number {
  return Math.floor((amountCents * basisPoints(percent) + 5000) / 10000);
}

function missing(figure: PricingFigure, facts: PricingFacts): PricingSkipReason {
  // A Colnect figure is missing *because* of the market's state, and that is the reason worth
  // giving: "the market was not read" says what to do, "no Colnect lowest" does not.
  if (COLNECT_FIGURES.includes(figure) && isColnectGap(facts.colnect)) {
    return { code: "colnect", state: facts.colnect };
  }
  if (figure === "estimated" && facts.estimatedPartial) {
    // A set only some of whose stamps have an estimate has none (#3047): saying so tells the collector
    // which catalogue values to fill in, where "no Estimated" would not.
    return { code: "no-figure", figure, colnect: facts.colnect, partial: facts.estimatedPartial };
  }
  return { code: "no-figure", figure, colnect: facts.colnect };
}

function answer(value: boolean): PricingTestResult {
  return { answer: value ? "yes" : "no", detail: null, reason: null };
}

/** Whether a stamp's lowest is below `percent`% of the median of its other offers (#3039) — never
 *  with fewer than two others. Compared in hundredths of a cent, so nothing is rounded first. */
export function isOutlyingLowest(stamp: ColnectStampSpread, percent: string = DEFAULT_OUTLIER_PERCENT): boolean {
  // The collector looked and said it is one stamp (#3085): the warning is settled.
  if (stamp.othersMedian === null || stamp.kept) return false;
  return cents(stamp.lowest) * 10000 < cents(stamp.othersMedian) * basisPoints(percent);
}

/** The stamps of an offer whose Colnect lowest is an outlier at `percent`. */
export function outlyingStamps(facts: Pick<PricingFacts, "colnectStamps">, percent: string = DEFAULT_OUTLIER_PERCENT): ColnectStampSpread[] {
  return (facts.colnectStamps ?? []).filter((stamp) => isOutlyingLowest(stamp, percent));
}

/** *Colnect lowest is an outlier*: for a set, of any of its stamps — each stamp's lowest is measured
 *  against its own offers, since a sum of lowest prices hides which one is out of line. */
function runOutlierTest(percent: string, facts: PricingFacts): PricingTestResult {
  if (isColnectGap(facts.colnect)) {
    return { answer: "unknown", detail: null, reason: { code: "colnect", state: facts.colnect } };
  }
  const stamps = facts.colnectStamps ?? [];
  const outliers = outlyingStamps(facts, percent);
  const only = stamps.length === 1 ? stamps[0] : null;
  const detail =
    only && only.othersMedian !== null
      ? `${only.lowest} vs ${percentText(percent)}% of ${only.othersMedian} = ${fromCents(shareOf(cents(only.othersMedian), percent))}`
      : stamps.length > 1
        ? `${outliers.length} of ${stamps.length} stamps`
        : null;
  return { answer: outliers.length > 0 ? "yes" : "no", detail, reason: null };
}

/** The stamps of an offer whose lowest listing may be a whole set listed as one stamp (#3085). */
export function setLikeStamps(facts: Pick<PricingFacts, "colnectStamps">): ColnectStampSpread[] {
  return (facts.colnectStamps ?? []).filter((stamp) => stamp.setLike === true);
}

/** *Colnect lowest may be a set*: for a set, of any of its stamps (#3085). */
function runSetLikeTest(facts: PricingFacts): PricingTestResult {
  if (isColnectGap(facts.colnect)) {
    return { answer: "unknown", detail: null, reason: { code: "colnect", state: facts.colnect } };
  }
  const stamps = facts.colnectStamps ?? [];
  const setLike = setLikeStamps(facts);
  return {
    answer: setLike.length > 0 ? "yes" : "no",
    detail: stamps.length > 1 ? `${setLike.length} of ${stamps.length} stamps` : null,
    reason: null,
  };
}

function runTest(test: PricingTest, facts: PricingFacts): PricingTestResult {
  switch (test.kind) {
    case "colnect": {
      // Asking about the gap itself always has an answer.
      if (test.is === "not-read" || test.is === "not-linked") return answer(facts.colnect === test.is);
      if (isColnectGap(facts.colnect)) {
        return { answer: "unknown", detail: null, reason: { code: "colnect", state: facts.colnect } };
      }
      return answer(facts.colnect === test.is);
    }
    case "outlier":
      return runOutlierTest(test.percent, facts);
    case "set-like":
      return runSetLikeTest(facts);
    case "known":
      return answer((facts.figures[test.figure] !== null) === test.known);
    case "offer":
      if (test.is === "set" || test.is === "single") return answer(facts.isSet === (test.is === "set"));
      return answer((facts.figures.current !== null) === (test.is === "priced"));
    case "compare": {
      const left = facts.figures[test.left];
      if (left === null) return { answer: "unknown", detail: null, reason: missing(test.left, facts) };
      let right: string;
      if ("figure" in test.right) {
        const value = facts.figures[test.right.figure];
        if (value === null) return { answer: "unknown", detail: null, reason: missing(test.right.figure, facts) };
        right = value;
      } else {
        right = fromCents(cents(test.right.amount));
      }
      const a = cents(left);
      const b = cents(right);
      const holds = test.op === "above" ? a > b : test.op === "below" ? a < b : test.op === "at-least" ? a >= b : a <= b;
      return { answer: holds ? "yes" : "no", detail: `${fromCents(a)} vs ${fromCents(b)}`, reason: null };
    }
  }
}

/** Several questions joined by *and*: one *no* settles it whatever the others cannot tell; without
 *  one, a question that cannot tell leaves the whole block unable to. */
function runQuestions(tests: readonly PricingTest[], facts: PricingFacts): { answer: PricingAnswer; tests: PricingTestResult[] } {
  const results = tests.map((test) => runTest(test, facts));
  const overall: PricingAnswer = results.some((r) => r.answer === "no")
    ? "no"
    : results.some((r) => r.answer === "unknown")
      ? "unknown"
      : "yes";
  return { answer: overall, tests: results };
}

/** The smallest cut or rise a percentage makes: a cent, so `− 1%` of a cheap stamp still undercuts. */
const SMALLEST_STEP_CENTS = 1;

function runRecipe(
  recipe: PriceRecipe,
  facts: PricingFacts
): { ok: true; computed: string; steps: PriceStep[] } | { ok: false; reason: PricingSkipReason } {
  const base = facts.figures[recipe.base];
  if (base === null) return { ok: false, reason: missing(recipe.base, facts) };
  let value = cents(base);
  // Copies that cost nothing are a known cost (#1843), but pricing at it would be setting no price.
  if (value <= 0) return { ok: false, reason: { code: "zero", figure: recipe.base } };
  const steps: PriceStep[] = [{ kind: "base", figure: recipe.base, value: fromCents(value) }];
  if (recipe.change) {
    const { kind, value: by } = recipe.change;
    if (kind === "minus-amount") value -= cents(by);
    else if (kind === "plus-amount") value += cents(by);
    else if (kind === "minus-percent") value -= Math.max(SMALLEST_STEP_CENTS, shareOf(value, by));
    else if (kind === "plus-percent") value += Math.max(SMALLEST_STEP_CENTS, shareOf(value, by));
    else value = shareOf(value, by);
    // Never below a cent: an offer cannot be listed for nothing (`priceUnder`'s rule, #2454).
    value = Math.max(1, value);
    steps.push({ kind: "change", change: recipe.change, value: fromCents(value) });
  }
  for (const figure of recipe.notAbove ?? []) {
    const limit = facts.figures[figure];
    // A limit the offer does not have is a rule that cannot be kept, so the offer is not priced.
    if (limit === null) return { ok: false, reason: missing(figure, facts) };
    if (value > cents(limit)) {
      value = Math.max(1, cents(limit));
      steps.push({ kind: "not-above", figure, value: fromCents(value) });
    }
  }
  for (const figure of recipe.notBelow ?? []) {
    const limit = facts.figures[figure];
    if (limit === null) return { ok: false, reason: missing(figure, facts) };
    if (value < cents(limit)) {
      value = cents(limit);
      steps.push({ kind: "not-below", figure, value: fromCents(value) });
    }
  }
  return { ok: true, computed: fromCents(value), steps };
}

/**
 * What a strategy says of one offer: a price with the way to it, *leave it*, or a skip with the
 * reason. A built price has been through the strategy's final steps.
 */
export function evaluatePricingStrategy(doc: PricingStrategyDoc, facts: PricingFacts): PricingOutcome {
  const path: PricingPathStep[] = [];
  if ((facts.noCataloguePrice ?? 0) > 0) {
    return { kind: "skip", nodeId: doc.root.id, reason: { code: "no-catalogue-price", stamps: facts.noCataloguePrice! }, path };
  }
  let node = doc.root;
  while (node.type === "if") {
    const asked = runQuestions(node.all, facts);
    path.push({ nodeId: node.id, answer: asked.answer, tests: asked.tests });
    if (asked.answer === "unknown") {
      const reason = asked.tests.find((t) => t.answer === "unknown")!.reason!;
      return { kind: "skip", nodeId: node.id, reason, path };
    }
    node = asked.answer === "yes" ? node.yes : node.no;
  }
  if (node.type === "keep") return { kind: "keep", leafId: node.id, path };
  const built = runRecipe(node.price, facts);
  if (!built.ok) return { kind: "skip", nodeId: node.id, reason: built.reason, path };
  let value = cents(built.computed);
  let raised = false;
  const finalSteps: PricingFinalResult[] = [];
  for (const step of doc.final) {
    const limit = facts.figures[step.figure];
    if (limit === null) {
      // A platform that sets no minimum has no floor to keep — as the fixed floor before #3033 did.
      if (step.figure === "minimum") {
        finalSteps.push({ stepId: step.id, kind: step.kind, figure: step.figure, limit: null, value: fromCents(value), changed: false });
        continue;
      }
      // Any other figure the offer lacks is a step that cannot be kept, as a price's own limit is.
      return { kind: "skip", nodeId: step.id, reason: missing(step.figure, facts), path, leafId: node.id };
    }
    const before = value;
    if (step.kind === "not-below" && value < cents(limit)) value = cents(limit);
    if (step.kind === "not-above" && value > cents(limit)) value = Math.max(1, cents(limit));
    const changed = value !== before;
    if (changed && step.kind === "not-below" && step.figure === "minimum") raised = true;
    finalSteps.push({ stepId: step.id, kind: step.kind, figure: step.figure, limit, value: fromCents(value), changed });
  }
  const minimum = facts.figures.minimum;
  return {
    kind: "price",
    price: fromCents(value),
    computed: built.computed,
    raised,
    belowMinimum: minimum !== null && value < cents(minimum),
    leafId: node.id,
    path,
    steps: built.steps,
    finalSteps,
  };
}

// ── Saying it ──────────────────────────────────────────────────────────────────────────────────────

/** A Colnect question as the editor's dropdown names it, after *Colnect market*. */
export const COLNECT_QUESTION_LABEL: Record<ColnectQuestion, string> = {
  "no-offers": "has no offers",
  "some-stamps": "has offers for some stamps only",
  "every-stamp": "has offers for every stamp",
  "not-read": "was not read yet",
  "not-linked": "is not linked",
};

const COLNECT_SENTENCE: Record<ColnectQuestion, [yes: string, no: string]> = {
  "no-offers": ["Colnect has no offers", "Colnect has offers"],
  "some-stamps": ["Colnect has offers for some stamps only", "Colnect does not have offers for some stamps only"],
  "every-stamp": ["Colnect has offers for every stamp", "Colnect does not have offers for every stamp"],
  "not-read": ["The Colnect market was not read yet", "The Colnect market was read"],
  "not-linked": ["A stamp is not linked to Colnect", "Every stamp is linked to Colnect"],
};

export const COMPARE_OP_LABEL: Record<CompareOp, string> = {
  above: "is above",
  below: "is below",
  "at-least": "is at least",
  "at-most": "is at most",
};

/** The opposite of each comparison, in words — `not above` is `at most`. */
const COMPARE_OP_OPPOSITE: Record<CompareOp, CompareOp> = {
  above: "at-most",
  below: "at-least",
  "at-least": "below",
  "at-most": "above",
};

export const OFFER_QUESTION_LABEL: Record<OfferQuestion, string> = {
  set: "is a set",
  single: "is a single stamp",
  priced: "already has a price",
  unpriced: "has no price yet",
};

const OFFER_QUESTION_OPPOSITE: Record<OfferQuestion, OfferQuestion> = {
  set: "single",
  single: "set",
  priced: "unpriced",
  unpriced: "priced",
};

function operandText(operand: CompareOperand): string {
  return "figure" in operand ? PRICING_FIGURE_LABEL[operand.figure] : fromCents(cents(operand.amount));
}

/** A question as a sentence — or, `negated`, the sentence for its *no* branch. */
export function describePricingTest(test: PricingTest, negated = false): string {
  switch (test.kind) {
    case "colnect":
      return COLNECT_SENTENCE[test.is][negated ? 1 : 0];
    case "outlier":
      return `Colnect lowest is ${negated ? "not " : ""}an outlier (below ${percentText(test.percent)}% of the other offers' median)`;
    case "set-like":
      return negated ? "Colnect lowest does not look like a set" : "Colnect lowest may be a set";
    case "compare": {
      const op = negated ? COMPARE_OP_OPPOSITE[test.op] : test.op;
      return `${PRICING_FIGURE_LABEL[test.left]} ${COMPARE_OP_LABEL[op]} ${operandText(test.right)}`;
    }
    case "known":
      return `${PRICING_FIGURE_LABEL[test.figure]} is ${test.known !== negated ? "known" : "missing"}`;
    case "offer":
      return `The offer ${OFFER_QUESTION_LABEL[negated ? OFFER_QUESTION_OPPOSITE[test.is] : test.is]}`;
  }
}

/** A block's questions as one sentence, joined by *and*. Negated, it is *not all of them*, which only
 *  a single question has a plain sentence for. */
export function describePricingQuestions(tests: readonly PricingTest[], negated = false): string {
  if (!negated) return tests.map((t) => describePricingTest(t)).join(" and ");
  if (tests.length === 1) return describePricingTest(tests[0], true);
  return `not (${tests.map((t) => describePricingTest(t)).join(" and ")})`;
}

/** A percentage without trailing zeros: `5`, `2.5`. */
function percentText(value: string): string {
  return String(Number(value));
}

export function describePriceChange(change: PriceChange): string {
  switch (change.kind) {
    case "minus-amount":
      return `− ${fromCents(cents(change.value))}`;
    case "plus-amount":
      return `+ ${fromCents(cents(change.value))}`;
    case "minus-percent":
      return `− ${percentText(change.value)}%`;
    case "plus-percent":
      return `+ ${percentText(change.value)}%`;
    case "percent-of":
      return `× ${percentText(change.value)}%`;
  }
}

/** A price as one line: `Colnect lowest − 5%, not above Estimated`. */
export function describePriceRecipe(recipe: PriceRecipe): string {
  const parts = [PRICING_FIGURE_LABEL[recipe.base] + (recipe.change ? ` ${describePriceChange(recipe.change)}` : "")];
  if (recipe.notAbove?.length) parts.push(`not above ${recipe.notAbove.map((f) => PRICING_FIGURE_LABEL[f]).join(" or ")}`);
  if (recipe.notBelow?.length) parts.push(`not below ${recipe.notBelow.map((f) => PRICING_FIGURE_LABEL[f]).join(" or ")}`);
  return parts.join(", ");
}

/** What a leaf does, as one line. */
export function describePricingLeaf(leaf: PricingLeafNode): string {
  return leaf.type === "keep" ? "Leave the offer as it is" : describePriceRecipe(leaf.price);
}

export const FINAL_STEP_LABEL: Record<PricingFinalStepKind, string> = {
  "not-below": "Never below",
  "not-above": "Never above",
};

/** A final step as one line: `Never below Minimum`. */
export function describeFinalStep(step: Pick<PricingFinalStep, "kind" | "figure">): string {
  return `${FINAL_STEP_LABEL[step.kind]} ${PRICING_FIGURE_LABEL[step.figure]}`;
}

/** What a final step did, in words: `0.04 raised to Minimum 0.05`, `Minimum 0.05: fine`. */
export function describeFinalResult(result: PricingFinalResult, before: string): string {
  const label = PRICING_FIGURE_LABEL[result.figure];
  if (result.limit === null) return `No ${label} price on this platform`;
  if (!result.changed) return `${describeFinalStep(result)} ${result.limit}: fine`;
  return `${before} ${result.kind === "not-below" ? "raised" : "lowered"} to ${label} ${result.limit}`;
}

/** How a price was reached: `Colnect lowest 0.45 − 5% = 0.43, not above Estimated 0.40`. */
export function describePriceSteps(steps: readonly PriceStep[]): string {
  return steps
    .map((step) => {
      switch (step.kind) {
        case "base":
          return `${PRICING_FIGURE_LABEL[step.figure]} ${step.value}`;
        case "change":
          return ` ${describePriceChange(step.change)} = ${step.value}`;
        case "not-above":
          return `, not above ${PRICING_FIGURE_LABEL[step.figure]} ${step.value}`;
        case "not-below":
          return `, not below ${PRICING_FIGURE_LABEL[step.figure]} ${step.value}`;
      }
    })
    .join("");
}

const COLNECT_SKIP_TEXT: Record<ColnectGapState, string> = {
  "not-colnect": "Not an offer on Colnect, so there is no Colnect market to price from",
  "not-linked": "A stamp is not linked to Colnect",
  "variant-unknown": "Which variant it lists under is not known yet, so there is no Colnect market to read",
  "not-read": "Colnect market not read yet",
  unclear: "Its condition does not map to one Colnect grade, so the Colnect market cannot be told",
};

/** Why an offer was skipped, as the preview and the live test say it. */
export function describePricingSkip(reason: PricingSkipReason): string {
  if (reason.code === "colnect") return COLNECT_SKIP_TEXT[reason.state];
  if (reason.code === "zero") return `${PRICING_FIGURE_LABEL[reason.figure]} is zero, which is no price`;
  if (reason.code === "no-catalogue-price") {
    return reason.stamps === 1 ? "A stamp has no catalogue price" : `${reason.stamps} stamps have no catalogue price`;
  }
  if (COLNECT_FIGURES.includes(reason.figure) && reason.colnect === "no-offers") {
    return `Colnect has no offers, so there is no ${PRICING_FIGURE_LABEL[reason.figure]}`;
  }
  if (reason.figure === "colnectSecondLowest") {
    return reason.colnect === "some-stamps" || reason.colnect === "every-stamp"
      ? "A stamp has only one Colnect offer, so there is no Colnect 2nd lowest"
      : `No ${PRICING_FIGURE_LABEL[reason.figure]} figure`;
  }
  if (reason.figure === "estimated") {
    return reason.partial
      ? `No Estimated value — only ${reason.partial.estimatedCopies} of ${reason.partial.copies} stamps have a catalogue value`
      : "No Estimated value";
  }
  if (reason.figure === "minimum") return "The platform has no Minimum price";
  if (reason.figure === "current") return "No price yet";
  return `No ${PRICING_FIGURE_LABEL[reason.figure]} figure`;
}

/** Whether reading Colnect's market could unblock a skipped offer — what the preview offers to do. */
export function skipNeedsColnectRead(reason: PricingSkipReason): boolean {
  return reason.code === "colnect" && reason.state === "not-read";
}

// ── A place to start ───────────────────────────────────────────────────────────────────────────────

/** A short id for a new block. Unique within a document is all it has to be. */
export function newPricingNodeId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/**
 * The starter template, *Undercut Colnect's lowest*: no offers on Colnect → the Estimated value; the
 * lowest above the estimate → the estimate; offers for only some of the stamps → the estimate;
 * otherwise the lowest, less a cent. A template the collector edits, never behaviour of the app
 * (the owner, 2026-12-10).
 */
export function starterPricingStrategy(newId: () => string = newPricingNodeId): PricingStrategyDoc {
  const estimated = (): PricingPriceNode => ({ type: "price", id: newId(), price: { base: "estimated" } });
  const root: PricingNode = {
    type: "if",
    id: newId(),
    all: [{ kind: "colnect", is: "no-offers" }],
    yes: estimated(),
    no: {
      type: "if",
      id: newId(),
      all: [{ kind: "compare", left: "colnectLowest", op: "above", right: { figure: "estimated" } }],
      yes: estimated(),
      no: {
        type: "if",
        id: newId(),
        all: [{ kind: "colnect", is: "some-stamps" }],
        yes: estimated(),
        no: {
          type: "price",
          id: newId(),
          price: { base: "colnectLowest", change: { kind: "minus-amount", value: "0.01" } },
        },
      },
    },
  };
  return { v: 2, root, final: [minimumFloorStep(newId)] };
}

/** A blank strategy: one price block, the Estimated value — the smallest thing that prices an offer —
 *  and the floor every new strategy starts with (#3033). */
export function blankPricingStrategy(newId: () => string = newPricingNodeId): PricingStrategyDoc {
  return { v: 2, root: { type: "price", id: newId(), price: { base: "estimated" } }, final: [minimumFloorStep(newId)] };
}
