// How a strategy priced one offer, in words (#2952, #2953; ADR-0085) — what the editor's *Test on an
// offer* lists and what a row of the *Apply pricing* preview says. Pure: the wording is tested here
// rather than read off a screen, and both screens say the same thing of the same offer.

import {
  describeFinalResult,
  describePriceSteps,
  describePricingLeaf,
  describePricingQuestions,
  describePricingSkip,
  evaluatePricingStrategy,
  PRICING_FIGURE_LABEL,
  pricingNodes,
  skipNeedsColnectRead,
  type PricingAnswer,
  type PricingFacts,
  type PricingOutcome,
  type PricingStrategyDoc,
} from "./pricing-strategy";
import { pricingRuleList } from "./pricing-strategy-list";

/** One question block the offer passed through. */
export interface PricingTraceQuestion {
  nodeId: string;
  /** The rule's number in the list, from 1; null in a strategy that is not a list. */
  number: number | null;
  /** `Colnect lowest is above Estimated: no (0.54 vs 0.80)`. */
  text: string;
  answer: PricingAnswer;
}

export type PricingTraceResult =
  | { kind: "price"; price: string }
  | { kind: "keep" }
  | { kind: "skip"; reason: string; needsColnectRead: boolean };

export interface PricingTrace {
  outcome: PricingOutcome;
  questions: PricingTraceQuestion[];
  /** How the figure was built — `Colnect lowest 0.54 − 0.01 = 0.53` — null where none was. */
  built: string | null;
  /** What each of the strategy's final steps did, in order — `Never below Minimum 0.05: fine`,
   *  `0.04 raised to Minimum 0.05` — empty where no price was built. */
  finals: string[];
  /** `Below the Minimum price 0.05`, when the price ends under the platform's minimum (#3033). */
  belowMinimum: string | null;
  result: PricingTraceResult;
  /** The block that settled it: the leaf that priced or kept the offer, or the block that could not
   *  tell — what the editor lights. */
  decidedBy: string;
}

const ANSWER_WORD: Record<PricingAnswer, string> = { yes: "yes", no: "no", unknown: "cannot tell" };

/** A strategy run on one offer, with every step said. */
export function pricingTrace(doc: PricingStrategyDoc, facts: PricingFacts): PricingTrace {
  const outcome = evaluatePricingStrategy(doc, facts);
  const nodes = new Map(pricingNodes(doc).map((node) => [node.id, node]));
  const list = pricingRuleList(doc);
  const numberOf = new Map((list?.rules ?? []).map((rule, index) => [rule.id, index + 1]));

  const questions = outcome.path.map((step): PricingTraceQuestion => {
    const node = nodes.get(step.nodeId);
    const asked = node?.type === "if" ? describePricingQuestions(node.all) : "";
    // What was compared, for the questions that compared anything: `0.54 vs 0.80`.
    const details = step.tests.map((t) => t.detail).filter((d): d is string => d !== null);
    return {
      nodeId: step.nodeId,
      number: numberOf.get(step.nodeId) ?? null,
      text: `${asked}: ${ANSWER_WORD[step.answer]}${details.length > 0 ? ` (${details.join("; ")})` : ""}`,
      answer: step.answer,
    };
  });

  if (outcome.kind === "skip") {
    const reason = describePricingSkip(outcome.reason);
    return {
      outcome,
      questions,
      built: null,
      finals: [],
      belowMinimum: null,
      result: { kind: "skip", reason, needsColnectRead: skipNeedsColnectRead(outcome.reason) },
      decidedBy: outcome.nodeId,
    };
  }
  if (outcome.kind === "keep") {
    return { outcome, questions, built: null, finals: [], belowMinimum: null, result: { kind: "keep" }, decidedBy: outcome.leafId };
  }
  let before = outcome.computed;
  const finals = outcome.finalSteps.map((step) => {
    const text = describeFinalResult(step, before);
    before = step.value;
    return text;
  });
  return {
    outcome,
    questions,
    built: describePriceSteps(outcome.steps),
    finals,
    belowMinimum: outcome.belowMinimum
      ? `Below the ${PRICING_FIGURE_LABEL.minimum} price ${facts.figures.minimum}`
      : null,
    result: { kind: "price", price: outcome.price },
    decidedBy: outcome.leafId,
  };
}

/** Which rule decided, and what it says — a preview row's *Decided by*. */
export interface PricingDecision {
  /** The rule's number in the list, the *otherwise* rule the last; null in a strategy that is not a list. */
  number: number | null;
  /** `Colnect has no offers → Estimated`, `Otherwise → Colnect lowest − 0.01`. */
  text: string;
}

/**
 * The rule behind an outcome, as one line. In a list it is the rule's own; in a branched strategy it
 * is the way that led there, every question as it was answered. Null for a skipped offer: no rule
 * decided it.
 */
export function pricingDecision(doc: PricingStrategyDoc, outcome: PricingOutcome): PricingDecision | null {
  if (outcome.kind === "skip") return null;
  const nodes = new Map(pricingNodes(doc).map((node) => [node.id, node]));
  const leaf = nodes.get(outcome.leafId);
  if (!leaf || leaf.type === "if") return null;
  const does = describePricingLeaf(leaf);
  const list = pricingRuleList(doc);
  if (list) {
    const index = list.rules.findIndex((rule) => rule.then.id === leaf.id);
    if (index >= 0) return { number: index + 1, text: `${describePricingQuestions(list.rules[index].all)} → ${does}` };
    return { number: list.rules.length + 1, text: list.rules.length > 0 ? `Otherwise → ${does}` : does };
  }
  const way = outcome.path.map((step) => {
    const node = nodes.get(step.nodeId);
    return node?.type === "if" ? describePricingQuestions(node.all, step.answer === "no") : "";
  });
  return { number: null, text: way.length > 0 ? `${way.join(", ")} → ${does}` : does };
}
