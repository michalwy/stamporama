// A pricing strategy as an **ordered rule list** (#2950, #2951): *if … → price*, first match wins,
// and a last *otherwise*. The list is a view of the strategy's decision tree (`pricing-strategy.ts`),
// not a second model: a tree every *yes* branch of which is a leaf **is** such a list — the questions
// down its *no* branches, top to bottom — and a list builds that tree back, block ids kept, so the
// two views of one strategy cannot drift apart.
//
// A tree with a question on a *yes* branch is not a list. It is edited in the tree view, and read
// here as one line per outcome ({@link pricingOutcomeLines}). Pure: `test:unit` holds it.

import {
  describePricingLeaf,
  describePricingQuestions,
  type PricingFinalStep,
  type PricingIfNode,
  type PricingLeafNode,
  type PricingNode,
  type PricingStrategyDoc,
  type PricingTest,
} from "./pricing-strategy";

/** One rule: its questions, joined by *and*, and what it does when they all say yes. */
export interface PricingRule {
  /** The id of the tree's question block the rule stands for. */
  id: string;
  all: PricingTest[];
  then: PricingLeafNode;
}

export interface PricingRuleList {
  /** Tried from the top; the first whose questions all say yes decides. */
  rules: PricingRule[];
  /** What happens when no rule matched. */
  otherwise: PricingLeafNode;
}

/** The strategy as a rule list, or null when a *yes* branch asks a further question. */
export function pricingRuleList(doc: PricingStrategyDoc): PricingRuleList | null {
  const rules: PricingRule[] = [];
  let node: PricingNode = doc.root;
  while (node.type === "if") {
    if (node.yes.type === "if") return null;
    rules.push({ id: node.id, all: node.all, then: node.yes });
    node = node.no;
  }
  return { rules, otherwise: node };
}

/** The tree a rule list stands for: each rule a question block whose *yes* is its leaf and whose
 *  *no* is the next rule, the last one's *no* the *otherwise* leaf — with the strategy's `final`
 *  steps, which are no rule's (#3033). */
export function pricingStrategyOfRules(list: PricingRuleList, final: PricingFinalStep[]): PricingStrategyDoc {
  let node: PricingNode = list.otherwise;
  for (let i = list.rules.length - 1; i >= 0; i--) {
    const rule = list.rules[i];
    const block: PricingIfNode = { type: "if", id: rule.id, all: rule.all, yes: rule.then, no: node };
    node = block;
  }
  return { v: 2, root: node, final };
}

/** Which rule of the list a leaf belongs to, counted from 1 — the *otherwise* leaf is the last
 *  number. Null for a leaf of no rule, or a strategy that is not a list. */
export function pricingRuleNumber(doc: PricingStrategyDoc, leafId: string): number | null {
  const list = pricingRuleList(doc);
  if (!list) return null;
  const index = list.rules.findIndex((rule) => rule.then.id === leafId);
  if (index >= 0) return index + 1;
  return list.otherwise.id === leafId ? list.rules.length + 1 : null;
}

/** One way through a strategy: the answers that lead to a leaf. */
export interface PricingOutcomeLine {
  leaf: PricingLeafNode;
  /** The questions on the way, each as answered — *yes* in its own words, *no* in its opposite's. */
  conditions: string[];
  /** What the leaf does. */
  result: string;
}

/** Every way through a strategy, in the order the tree is read (*yes* before *no*) — how a branched
 *  strategy is shown where it cannot be shown as a list. A strategy that is one leaf has one line
 *  with no conditions. */
export function pricingOutcomeLines(doc: PricingStrategyDoc): PricingOutcomeLine[] {
  const lines: PricingOutcomeLine[] = [];
  const pending: { node: PricingNode; conditions: string[] }[] = [{ node: doc.root, conditions: [] }];
  while (pending.length > 0) {
    const { node, conditions } = pending.pop()!;
    if (node.type !== "if") {
      lines.push({ leaf: node, conditions, result: describePricingLeaf(node) });
      continue;
    }
    // Pushed *no* first, so *yes* is read first.
    pending.push(
      { node: node.no, conditions: [...conditions, describePricingQuestions(node.all, true)] },
      { node: node.yes, conditions: [...conditions, describePricingQuestions(node.all)] }
    );
  }
  return lines;
}
