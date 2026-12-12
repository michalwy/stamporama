// Editing a pricing strategy (#2952; ADR-0085) — every change the editor makes, as a pure change of
// the document: it takes a strategy and returns another, the one given left as it was. The editor
// holds one draft document and replaces it; nothing here knows about a screen, so `test:unit` holds
// the lot, and the tree view (#2954) edits through the same functions as the rule list.
//
// A change that cannot be made — a rule the document does not hold, one question too many — returns
// the document it was given, so a stale click changes nothing rather than throwing at the screen.

import {
  COLNECT_QUESTIONS,
  COLNECT_QUESTION_LABEL,
  COMPARE_OPS,
  COMPARE_OP_LABEL,
  DEFAULT_OUTLIER_PERCENT,
  minimumFloorStep,
  newPricingNodeId,
  parsePricingStrategy,
  PRICING_FIGURES,
  PRICING_FIGURE_LABEL,
  PRICING_LIMITS,
  pricingNodes,
  type ColnectQuestion,
  type CompareOp,
  type CompareOperand,
  type PriceChange,
  type PriceRecipe,
  type PricingFigure,
  type PricingFinalStep,
  type PricingIfNode,
  type PricingLeafNode,
  type PricingNode,
  type PricingPriceNode,
  type PricingStrategyDoc,
  type PricingTest,
} from "./pricing-strategy";
import { pricingRuleList, pricingStrategyOfRules } from "./pricing-strategy-list";

// ── Blocks ─────────────────────────────────────────────────────────────────────────────────────────

/** The block of that id, or null. */
export function findPricingNode(doc: PricingStrategyDoc, id: string): PricingNode | null {
  return pricingNodes(doc).find((node) => node.id === id) ?? null;
}

/** The document with one block replaced by what `change` makes of it; the same document when it holds
 *  no such block. Every block on the way down is copied, so the document given is never touched. */
export function replacePricingNode(
  doc: PricingStrategyDoc,
  id: string,
  change: (node: PricingNode) => PricingNode
): PricingStrategyDoc {
  // A strategy holds at most `PRICING_LIMITS.questions` question blocks, so the recursion is shallow.
  function walk(node: PricingNode): PricingNode {
    if (node.id === id) return change(node);
    if (node.type !== "if") return node;
    const yes = walk(node.yes);
    const no = walk(node.no);
    return yes === node.yes && no === node.no ? node : { ...node, yes, no };
  }
  const root = walk(doc.root);
  return root === doc.root ? doc : { ...doc, root };
}

/** What a new rule asks until the collector says otherwise — the first question of the dropdown. */
export const NEW_RULE_QUESTION: PricingTest = { kind: "colnect", is: "no-offers" };

/** What a new price block does: the Estimated value, the figure every offer with a catalogue value has. */
export function newPriceLeaf(newId: () => string = newPricingNodeId): PricingPriceNode {
  return { type: "price", id: newId(), price: { base: "estimated" } };
}

function questionCount(doc: PricingStrategyDoc): number {
  return pricingNodes(doc).filter((node) => node.type === "if").length;
}

/** Whether another question block fits ({@link PRICING_LIMITS}). */
export function canAddPricingQuestionBlock(doc: PricingStrategyDoc): boolean {
  return questionCount(doc) < PRICING_LIMITS.questions;
}

// ── The rule list ──────────────────────────────────────────────────────────────────────────────────

/** A new rule at the end of the list, just above *otherwise*. Nothing changes for a strategy that is
 *  not a list, or one that is full. */
export function addPricingRule(doc: PricingStrategyDoc, newId: () => string = newPricingNodeId): PricingStrategyDoc {
  const list = pricingRuleList(doc);
  if (!list || !canAddPricingQuestionBlock(doc)) return doc;
  return pricingStrategyOfRules({
    rules: [...list.rules, { id: newId(), all: [NEW_RULE_QUESTION], then: newPriceLeaf(newId) }],
    otherwise: list.otherwise,
  }, doc.final);
}

/** The list without that rule: the offers it decided fall to the rules below it. */
export function removePricingRule(doc: PricingStrategyDoc, ruleId: string): PricingStrategyDoc {
  const list = pricingRuleList(doc);
  if (!list || !list.rules.some((rule) => rule.id === ruleId)) return doc;
  return pricingStrategyOfRules({ rules: list.rules.filter((rule) => rule.id !== ruleId), otherwise: list.otherwise }, doc.final);
}

/** The rule at `from` moved to stand at `to` — both positions in the list, counted from 0. The order
 *  is the meaning: the first rule that matches decides. */
export function movePricingRule(doc: PricingStrategyDoc, from: number, to: number): PricingStrategyDoc {
  const list = pricingRuleList(doc);
  if (!list || from === to) return doc;
  if (from < 0 || to < 0 || from >= list.rules.length || to >= list.rules.length) return doc;
  const rules = [...list.rules];
  const [moved] = rules.splice(from, 1);
  rules.splice(to, 0, moved);
  return pricingStrategyOfRules({ rules, otherwise: list.otherwise }, doc.final);
}

// ── The final steps (#3033) ────────────────────────────────────────────────────────────────────────

/** Whether another final step fits ({@link PRICING_LIMITS}). */
export function canAddPricingFinalStep(doc: PricingStrategyDoc): boolean {
  return doc.final.length < PRICING_LIMITS.finalSteps;
}

/** A new final step at the end: *never below Minimum* while the strategy has none at the Minimum —
 *  the floor put back is the likeliest reason to add one — otherwise *never below Cost*. */
export function addPricingFinalStep(doc: PricingStrategyDoc, newId: () => string = newPricingNodeId): PricingStrategyDoc {
  if (!canAddPricingFinalStep(doc)) return doc;
  const hasFloor = doc.final.some((step) => step.figure === "minimum");
  const step: PricingFinalStep = hasFloor ? { id: newId(), kind: "not-below", figure: "cost" } : minimumFloorStep(newId);
  return { ...doc, final: [...doc.final, step] };
}

export function removePricingFinalStep(doc: PricingStrategyDoc, stepId: string): PricingStrategyDoc {
  if (!doc.final.some((step) => step.id === stepId)) return doc;
  return { ...doc, final: doc.final.filter((step) => step.id !== stepId) };
}

/** A final step with its direction or its figure changed. */
export function setPricingFinalStep(
  doc: PricingStrategyDoc,
  stepId: string,
  change: Partial<Pick<PricingFinalStep, "kind" | "figure">>
): PricingStrategyDoc {
  if (!doc.final.some((step) => step.id === stepId)) return doc;
  return { ...doc, final: doc.final.map((step) => (step.id === stepId ? { ...step, ...change } : step)) };
}

/** The final step at `from` moved to `to`, both counted from 0. The order matters where two steps
 *  pull different ways: the later one has the last word. */
export function movePricingFinalStep(doc: PricingStrategyDoc, from: number, to: number): PricingStrategyDoc {
  if (from === to || from < 0 || to < 0 || from >= doc.final.length || to >= doc.final.length) return doc;
  const final = [...doc.final];
  const [moved] = final.splice(from, 1);
  final.splice(to, 0, moved);
  return { ...doc, final };
}

// ── The tree (#2954) ───────────────────────────────────────────────────────────────────────────────

/** A question's two exits. */
export type PricingBranch = "yes" | "no";

/** The question blocks the Tree view's strip offers, each with the question it starts as — the four
 *  kinds of question, so a block is picked by what it is about and refined once it stands. */
export const QUESTION_BLOCKS: readonly { key: string; label: string; test: PricingTest }[] = [
  { key: "colnect", label: "Colnect market is…", test: { kind: "colnect", is: "no-offers" } },
  { key: "outlier", label: "Colnect lowest is an outlier", test: { kind: "outlier", percent: DEFAULT_OUTLIER_PERCENT } },
  { key: "set-like", label: "Colnect lowest may be a set", test: { kind: "set-like" } },
  {
    key: "compare",
    label: "Compare two figures",
    test: { kind: "compare", left: "colnectLowest", op: "above", right: { figure: "estimated" } },
  },
  { key: "known", label: "Figure is known", test: { kind: "known", figure: "estimated", known: true } },
  { key: "offer", label: "Offer is a set", test: { kind: "offer", is: "set" } },
];

/**
 * A question put on the arrow that leads into a block. The offers it says *yes* to get a new price
 * block; the rest go on, by its *no*, to the block the arrow led into — so a question is a case
 * carved out of what was there, wherever it is put: before the first block it is a new first rule, on
 * a *no* arrow a rule between two others, on a *yes* arrow a question inside a question, which is
 * what the rule list cannot say. Nothing changes for a strategy that is full.
 */
export function insertPricingQuestion(
  doc: PricingStrategyDoc,
  beforeId: string,
  test: PricingTest,
  newId: () => string = newPricingNodeId
): PricingStrategyDoc {
  if (!canAddPricingQuestionBlock(doc)) return doc;
  return replacePricingNode(doc, beforeId, (node) => ({
    type: "if",
    id: newId(),
    all: [test],
    yes: newPriceLeaf(newId),
    no: node,
  }));
}

/** A question block taken out: what hung from the exit kept takes its place, and what hung from the
 *  other goes with the question. A leaf is not taken out — every way through ends in one. */
export function removePricingBlock(doc: PricingStrategyDoc, id: string, keep: PricingBranch): PricingStrategyDoc {
  return replacePricingNode(doc, id, (node) => (node.type === "if" ? node[keep] : node));
}

/** A question's two exits swapped: what its *yes* led to now hangs from its *no*, and the other way
 *  round. The question itself is not turned into its opposite. */
export function swapPricingBranches(doc: PricingStrategyDoc, id: string): PricingStrategyDoc {
  return replacePricingNode(doc, id, (node) => (node.type === "if" ? { ...node, yes: node.no, no: node.yes } : node));
}

/** How many blocks an exit holds — what taking the question out without that exit removes. */
export function pricingBranchSize(node: PricingNode): number {
  return node.type === "if" ? 1 + pricingBranchSize(node.yes) + pricingBranchSize(node.no) : 1;
}

// ── A block's questions ────────────────────────────────────────────────────────────────────────────

function changeQuestions(
  doc: PricingStrategyDoc,
  nodeId: string,
  change: (all: PricingTest[]) => PricingTest[] | null
): PricingStrategyDoc {
  return replacePricingNode(doc, nodeId, (node) => {
    if (node.type !== "if") return node;
    const all = change(node.all);
    return all === null ? node : ({ ...node, all } satisfies PricingIfNode);
  });
}

/** One more question on a block, joined to the others by *and*. */
export function addPricingQuestion(doc: PricingStrategyDoc, nodeId: string): PricingStrategyDoc {
  return changeQuestions(doc, nodeId, (all) =>
    all.length >= PRICING_LIMITS.testsPerQuestion ? null : [...all, NEW_RULE_QUESTION]
  );
}

/** A block's question changed. */
export function setPricingQuestion(
  doc: PricingStrategyDoc,
  nodeId: string,
  index: number,
  test: PricingTest
): PricingStrategyDoc {
  return changeQuestions(doc, nodeId, (all) =>
    index < 0 || index >= all.length ? null : all.map((t, i) => (i === index ? test : t))
  );
}

/** A block's question removed. Its last one stays: a block that asks nothing is not a question. */
export function removePricingQuestion(doc: PricingStrategyDoc, nodeId: string, index: number): PricingStrategyDoc {
  return changeQuestions(doc, nodeId, (all) =>
    all.length <= 1 || index < 0 || index >= all.length ? null : all.filter((_, i) => i !== index)
  );
}

// ── What a question is about ───────────────────────────────────────────────────────────────────────

/** What a question's first dropdown names: the Colnect market, one of the figures, or the offer. */
export type QuestionSubject = "colnect" | PricingFigure | "offer";

export const QUESTION_SUBJECTS: readonly QuestionSubject[] = ["colnect", ...PRICING_FIGURES, "offer"];

export const QUESTION_SUBJECT_LABEL: Record<QuestionSubject, string> = {
  colnect: "Colnect market",
  ...PRICING_FIGURE_LABEL,
  offer: "The offer",
};

export function questionSubject(test: PricingTest): QuestionSubject {
  if (test.kind === "colnect" || test.kind === "outlier" || test.kind === "set-like") return "colnect";
  if (test.kind === "offer") return "offer";
  return test.kind === "compare" ? test.left : test.figure;
}

/** What can be asked of the Colnect market: one of its states, whether its lowest is an outlier
 *  (#3039), or whether its lowest may be a whole set listed as one stamp (#3085). */
export type ColnectAsked = ColnectQuestion | "outlier" | "set-like";

export const COLNECT_ASKED: readonly ColnectAsked[] = [...COLNECT_QUESTIONS, "outlier", "set-like"];

export const COLNECT_ASKED_LABEL: Record<ColnectAsked, string> = {
  ...COLNECT_QUESTION_LABEL,
  outlier: "has an outlying lowest",
  "set-like": "has a lowest that may be a set",
};

/** Which of the Colnect market's questions this one is; null for a question about something else. */
export function colnectAsked(test: PricingTest): ColnectAsked | null {
  if (test.kind === "colnect") return test.is;
  if (test.kind === "set-like") return "set-like";
  return test.kind === "outlier" ? "outlier" : null;
}

/** A Colnect question after what is asked of the market was changed. An outlier question starts at
 *  the owner's default, half of the other offers' median. */
export function withColnectAsked(test: PricingTest, asked: ColnectAsked): PricingTest {
  if (asked === "outlier") return test.kind === "outlier" ? test : { kind: "outlier", percent: DEFAULT_OUTLIER_PERCENT };
  if (asked === "set-like") return { kind: "set-like" };
  return { kind: "colnect", is: asked };
}

/** A typed outlier threshold: a percentage above 0 and at most 100, or null. */
export function typedOutlierPercent(text: string): string | null {
  const value = typedDecimal(text);
  return value !== null && Number(value) <= 100 ? value : null;
}

/** What can be asked of a figure: the four comparisons, and whether it is there at all. */
export type FigureQuestion = CompareOp | "known" | "missing";

export const FIGURE_QUESTIONS: readonly FigureQuestion[] = [...COMPARE_OPS, "known", "missing"];

export const FIGURE_QUESTION_LABEL: Record<FigureQuestion, string> = {
  ...COMPARE_OP_LABEL,
  known: "is known",
  missing: "is missing",
};

/** Which of a figure's questions this one is; null for a question about something else. */
export function figureQuestion(test: PricingTest): FigureQuestion | null {
  if (test.kind === "compare") return test.op;
  if (test.kind === "known") return test.known ? "known" : "missing";
  return null;
}

/** What a figure is compared with until the collector chooses: the Estimated value — the owner's own
 *  flow compares Colnect's lowest with it — and Colnect's lowest for the estimate itself. */
function defaultRight(left: PricingFigure): CompareOperand {
  return { figure: left === "estimated" ? "colnectLowest" : "estimated" };
}

/**
 * The question after its subject was changed. What still makes sense is carried over — a comparison
 * stays that comparison of another figure — and the rest starts at the subject's first question.
 */
export function withQuestionSubject(test: PricingTest, subject: QuestionSubject): PricingTest {
  if (questionSubject(test) === subject) return test;
  if (subject === "colnect") return { kind: "colnect", is: "no-offers" };
  if (subject === "offer") return { kind: "offer", is: "set" };
  if (test.kind === "known") return { ...test, figure: subject };
  if (test.kind === "compare") {
    // A figure is not compared with itself: the right side moves off the new left.
    const clash = "figure" in test.right && test.right.figure === subject;
    return { ...test, left: subject, right: clash ? defaultRight(subject) : test.right };
  }
  return { kind: "compare", left: subject, op: "above", right: defaultRight(subject) };
}

/** A question about a figure, after what is asked of it was changed. */
export function withFigureQuestion(test: PricingTest, asked: FigureQuestion): PricingTest {
  if (test.kind !== "compare" && test.kind !== "known") return test;
  const figure = test.kind === "compare" ? test.left : test.figure;
  if (asked === "known" || asked === "missing") return { kind: "known", figure, known: asked === "known" };
  if (test.kind === "compare") return { ...test, op: asked };
  return { kind: "compare", left: figure, op: asked, right: defaultRight(figure) };
}

/** The figures a comparison's right side offers: every one but its left. */
export function compareRightFigures(left: PricingFigure): PricingFigure[] {
  return PRICING_FIGURES.filter((figure) => figure !== left);
}

// ── What a leaf does ───────────────────────────────────────────────────────────────────────────────

/** A leaf turned into a price block or a *leave the offer* block, its id kept so the branch above it
 *  and the live test's trace still point at it. A price block that becomes one again keeps its price. */
export function setPricingLeafType(
  doc: PricingStrategyDoc,
  leafId: string,
  type: PricingLeafNode["type"]
): PricingStrategyDoc {
  return replacePricingNode(doc, leafId, (node) => {
    if (node.type === "if" || node.type === type) return node;
    return type === "keep" ? { type: "keep", id: node.id } : { type: "price", id: node.id, price: { base: "estimated" } };
  });
}

/** A price block's price changed. */
export function setPricingPrice(
  doc: PricingStrategyDoc,
  leafId: string,
  change: (price: PriceRecipe) => PriceRecipe
): PricingStrategyDoc {
  return replacePricingNode(doc, leafId, (node) => (node.type === "price" ? { ...node, price: change(node.price) } : node));
}

/** The price starting from another figure. A limit that named that figure is dropped: a price is
 *  never above or below itself. */
export function withPriceBase(price: PriceRecipe, base: PricingFigure): PriceRecipe {
  const next: PriceRecipe = { ...price, base };
  for (const side of ["notAbove", "notBelow"] as const) {
    const kept = (price[side] ?? []).filter((figure) => figure !== base);
    if (kept.length > 0) next[side] = kept;
    else delete next[side];
  }
  return next;
}

/** The price with its change set, or taken off (`null`). */
export function withPriceChange(price: PriceRecipe, change: PriceChange | null): PriceRecipe {
  const next: PriceRecipe = { ...price };
  if (change) next.change = change;
  else delete next.change;
  return next;
}

export type PriceLimitSide = "notAbove" | "notBelow";

/** The figures a limit may still name: every one but the price's own and those the side holds. */
export function priceLimitChoices(price: PriceRecipe, side: PriceLimitSide): PricingFigure[] {
  const taken = price[side] ?? [];
  if (taken.length >= PRICING_LIMITS.limitsPerPrice) return [];
  return PRICING_FIGURES.filter((figure) => figure !== price.base && !taken.includes(figure));
}

/** One more figure the price is kept not above, or not below. */
export function addPriceLimit(price: PriceRecipe, side: PriceLimitSide, figure: PricingFigure): PriceRecipe {
  if (!priceLimitChoices(price, side).includes(figure)) return price;
  return { ...price, [side]: [...(price[side] ?? []), figure] };
}

/** A limit taken off. */
export function removePriceLimit(price: PriceRecipe, side: PriceLimitSide, figure: PricingFigure): PriceRecipe {
  const kept = (price[side] ?? []).filter((f) => f !== figure);
  const next: PriceRecipe = { ...price };
  if (kept.length > 0) next[side] = kept;
  else delete next[side];
  return next;
}

// ── A price's change, as the editor's three controls hold it ──────────────────────────────────────

/** Which way a change moves the figure: down, up, or to a share of it. */
export type ChangeDirection = "minus" | "plus" | "times";
/** What a change is counted in. *Times* is always a percentage. */
export type ChangeUnit = "amount" | "percent";

export const CHANGE_DIRECTION_LABEL: Record<ChangeDirection, string> = {
  minus: "− minus",
  plus: "+ plus",
  times: "× times",
};

export function changeParts(change: PriceChange): { direction: ChangeDirection; unit: ChangeUnit } {
  switch (change.kind) {
    case "minus-amount":
      return { direction: "minus", unit: "amount" };
    case "plus-amount":
      return { direction: "plus", unit: "amount" };
    case "minus-percent":
      return { direction: "minus", unit: "percent" };
    case "plus-percent":
      return { direction: "plus", unit: "percent" };
    case "percent-of":
      return { direction: "times", unit: "percent" };
  }
}

export function changeOfParts(direction: ChangeDirection, unit: ChangeUnit, value: string): PriceChange {
  if (direction === "times") return { kind: "percent-of", value };
  return { kind: `${direction}-${unit}` as const, value };
}

/** The change a click on *+ change* adds: the smallest undercut, a cent. */
export const NEW_PRICE_CHANGE: PriceChange = { kind: "minus-amount", value: "0.01" };

/** What a change's value starts at when its kind is switched and the old value would not do. */
const FALLBACK_VALUE: Record<ChangeUnit, string> = { amount: "0.01", percent: "5" };

/** Why a change cannot be kept, in the parser's own words, or null when it can. Asked of the parser
 *  itself, so the editor and the server never disagree about what a change may be. */
export function priceChangeProblem(change: PriceChange): string | null {
  const parsed = parsePricingStrategy({ v: 2, root: { type: "price", id: "x", price: { base: "estimated", change } }, final: [] });
  return parsed.ok ? null : parsed.error;
}

/** A change moved to another direction or unit. Its value is kept where the new kind allows it — a
 *  cut of 150 is fine as an amount and impossible as a percentage — and reset where it does not. */
export function withChangeParts(change: PriceChange, direction: ChangeDirection, unit: ChangeUnit): PriceChange {
  const next = changeOfParts(direction, unit, change.value);
  if (priceChangeProblem(next) === null) return next;
  return changeOfParts(direction, unit, FALLBACK_VALUE[direction === "times" ? "percent" : unit]);
}

/** What was typed into an amount or a percentage field, as the document keeps it — digits with at
 *  most two decimals, a comma read as a point — or null while it is not that yet. */
export function typedDecimal(text: string): string | null {
  const value = text.trim().replace(",", ".");
  return /^\d{1,7}(\.\d{1,2})?$/.test(value) && Number(value) > 0 ? value : null;
}

// ── Names ──────────────────────────────────────────────────────────────────────────────────────────

/** A name no strategy of the collection has yet: `base`, or `base 2`, `base 3`, … A strategy is
 *  picked by its name, so a new one never starts out as a clash. Case is ignored, as the eye does. */
export function uniqueStrategyName(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map((name) => name.trim().toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const name = `${base} ${n}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}

/** Whether two strategies say the same thing, block for block — what *unsaved changes* compares. */
export function samePricingStrategy(a: PricingStrategyDoc | null, b: PricingStrategyDoc | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}
