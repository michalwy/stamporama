// A pricing strategy as a tree of blocks (#2954; ADR-0085): where each block stands, how the arrows
// between them run, and which of them the tested offer took. Pure — the Tree view draws what this
// says and decides nothing itself, so `test:unit` holds the layout without a browser.
//
// **Blocks arrange themselves** (the owner, 2026-12-10): there are no positions in the document and
// nothing is dragged about. A question's *yes* leads to the right, its *no* leads down, under
// everything its *yes* holds. So a rule list reads as it does in the Rules view — the questions in a
// column, each one's price beside it — and a question on a *yes* branch simply opens a further column.
//
// Two things follow from that rule, and the tests hold both. Every row ends in exactly one leaf,
// with nothing to its right, so a price block's line to the final steps' block runs clear along its
// row. And nothing stands in the column under a question before its *no* block, so that arrow runs
// clear too.

import type { PricingNode, PricingStrategyDoc } from "./pricing-strategy";
import type { PricingBranch } from "./pricing-strategy-edit";
import type { PricingTrace } from "./pricing-strategy-trace";

/** What the Tree view selects to edit the strategy's final steps (#3033): the block every price runs
 *  into. No block of a document can have this id — a colon is not in a block id's alphabet. */
export const PRICING_FINAL_BLOCK_ID = ":final";

export interface PricingTreeBlock {
  node: PricingNode;
  /** Counted from 0, left to right. */
  col: number;
  /** Counted from 0, top to bottom. */
  row: number;
  /** The question it hangs from and by which exit; null for the strategy's first block. */
  parent: { id: string; branch: PricingBranch } | null;
}

export interface PricingTreeLayout {
  /** In reading order: a question, then all its *yes* leads to, then all its *no* leads to. */
  blocks: PricingTreeBlock[];
  cols: number;
  rows: number;
}

/** Every block of a strategy on a grid. */
export function pricingTreeLayout(doc: PricingStrategyDoc): PricingTreeLayout {
  const blocks: PricingTreeBlock[] = [];
  let cols = 0;
  // Answers how many rows the block and everything under it take. A strategy holds at most
  // `PRICING_LIMITS.questions` question blocks, so the recursion is shallow.
  function place(node: PricingNode, col: number, row: number, parent: PricingTreeBlock["parent"]): number {
    blocks.push({ node, col, row, parent });
    cols = Math.max(cols, col + 1);
    if (node.type !== "if") return 1;
    const yesRows = place(node.yes, col + 1, row, { id: node.id, branch: "yes" });
    return yesRows + place(node.no, col, row + yesRows, { id: node.id, branch: "no" });
  }
  const rows = place(doc.root, 0, 0, null);
  return { blocks, cols, rows };
}

// ── From the grid to the drawing ───────────────────────────────────────────────────────────────────

/** The drawing's measures, in CSS pixels. */
export const PRICING_TREE_SIZES = {
  blockWidth: 208,
  blockHeight: 64,
  colGap: 56,
  rowGap: 30,
  pad: 16,
  /** The pill the tree starts from, naming the tested offer. */
  startHeight: 26,
  /** From the last column to the line every price runs down. */
  railGap: 40,
  /** The pill the tree ends in, saying what became of the tested offer. */
  outWidth: 176,
  outHeight: 30,
} as const;

export interface TreePoint {
  x: number;
  y: number;
}

export interface TreeBox extends TreePoint {
  width: number;
  height: number;
}

/**
 * An arrow of the drawing:
 *
 * - `start` — from the tested offer into the strategy's first block;
 * - `yes`, `no` — a question's exits;
 * - `rail` — a price block's line to the final steps' block;
 * - `out` — from the last block to the outcome.
 */
export type PricingTreeArrowKind = "start" | "yes" | "no" | "rail" | "out";

export interface PricingTreeArrow {
  /** `start`, `<question id>:yes`, `<question id>:no`, `rail:<leaf id>`, `out`. */
  key: string;
  kind: PricingTreeArrowKind;
  /** The corners it runs through, first to last; its head is at the last. */
  points: TreePoint[];
  /** Which way the head points. */
  heading: "right" | "down";
  /** The block it leads into — where a question put on this arrow goes. Null for `rail` and `out`. */
  to: string | null;
  /** Where its *yes* or *no* is written. */
  label: (TreePoint & { text: PricingBranch }) | null;
  /** The middle of its **+**, for the arrows a question can be put on. */
  plus: TreePoint | null;
}

export interface PricingTreeGeometry {
  width: number;
  height: number;
  start: TreeBox;
  blocks: { id: string; node: PricingNode; box: TreeBox }[];
  arrows: PricingTreeArrow[];
  /** The block every price runs into: the strategy's final steps (#3033). */
  last: TreeBox;
  /** What became of the tested offer. */
  out: TreeBox;
}

export const startArrowKey = "start";
export const outArrowKey = "out";
export const branchArrowKey = (questionId: string, branch: PricingBranch) => `${questionId}:${branch}`;
export const railArrowKey = (leafId: string) => `rail:${leafId}`;

/** The drawing of a laid-out strategy: every box and every arrow, in pixels from the top left. */
export function pricingTreeGeometry(layout: PricingTreeLayout): PricingTreeGeometry {
  const S = PRICING_TREE_SIZES;
  const top = S.pad + S.startHeight + S.rowGap;
  const boxOf = (col: number, row: number): TreeBox => ({
    x: S.pad + col * (S.blockWidth + S.colGap),
    y: top + row * (S.blockHeight + S.rowGap),
    width: S.blockWidth,
    height: S.blockHeight,
  });
  const boxes = new Map(layout.blocks.map((block) => [block.node.id, boxOf(block.col, block.row)]));
  const midX = (box: TreeBox) => box.x + box.width / 2;
  const midY = (box: TreeBox) => box.y + box.height / 2;

  // The line every price runs down, right of the last column, and under it the last block.
  const railX = boxOf(layout.cols - 1, 0).x + S.blockWidth + S.railGap;
  const last: TreeBox = { ...boxOf(0, layout.rows), x: railX - S.blockWidth / 2 };
  const out: TreeBox = {
    x: railX - S.outWidth / 2,
    y: last.y + last.height + S.rowGap,
    width: S.outWidth,
    height: S.outHeight,
  };

  const first = boxes.get(layout.blocks[0].node.id)!;
  const start: TreeBox = { x: first.x + 32, y: S.pad, width: first.width - 64, height: S.startHeight };

  const arrows: PricingTreeArrow[] = [
    {
      key: startArrowKey,
      kind: "start",
      points: [
        { x: midX(first), y: start.y + start.height },
        { x: midX(first), y: first.y },
      ],
      heading: "down",
      to: layout.blocks[0].node.id,
      label: null,
      plus: { x: midX(first), y: start.y + start.height + S.rowGap / 2 },
    },
  ];
  for (const block of layout.blocks) {
    const box = boxes.get(block.node.id)!;
    if (block.node.type === "if") {
      const yes = boxes.get(block.node.yes.id)!;
      const no = boxes.get(block.node.no.id)!;
      arrows.push(
        {
          key: branchArrowKey(block.node.id, "yes"),
          kind: "yes",
          points: [
            { x: box.x + box.width, y: midY(box) },
            { x: yes.x, y: midY(box) },
          ],
          heading: "right",
          to: block.node.yes.id,
          label: { x: box.x + box.width + 5, y: midY(box) - 18, text: "yes" },
          plus: { x: box.x + box.width + S.colGap / 2 + 4, y: midY(box) },
        },
        {
          key: branchArrowKey(block.node.id, "no"),
          kind: "no",
          points: [
            { x: midX(box), y: box.y + box.height },
            { x: midX(box), y: no.y },
          ],
          heading: "down",
          to: block.node.no.id,
          label: { x: midX(box) + 14, y: box.y + box.height + 7, text: "no" },
          // Just under the question, however far down its *no* block stands.
          plus: { x: midX(box), y: box.y + box.height + S.rowGap / 2 },
        }
      );
    } else if (block.node.type === "price") {
      arrows.push({
        key: railArrowKey(block.node.id),
        kind: "rail",
        points: [
          { x: box.x + box.width, y: midY(box) },
          { x: railX, y: midY(box) },
          { x: railX, y: last.y },
        ],
        heading: "down",
        to: null,
        label: null,
        plus: null,
      });
    }
  }
  arrows.push({
    key: outArrowKey,
    kind: "out",
    points: [
      { x: railX, y: last.y + last.height },
      { x: railX, y: out.y },
    ],
    heading: "down",
    to: null,
    label: null,
    plus: null,
  });

  return {
    width: last.x + last.width + S.pad,
    height: out.y + out.height + S.pad,
    start,
    blocks: layout.blocks.map((block) => ({ id: block.node.id, node: block.node, box: boxes.get(block.node.id)! })),
    arrows,
    last,
    out,
  };
}

// ── The tested offer's way through ─────────────────────────────────────────────────────────────────

/** What is said on a block the tested offer reached: the figure a price block built, or why the
 *  strategy stopped there. */
export interface PricingTreeBadge {
  tone: "decides" | "stuck";
  text: string;
}

export interface PricingTreePath {
  /** The blocks the offer passed, the one that settled it included. */
  blocks: ReadonlySet<string>;
  /** The arrows it took, by {@link PricingTreeArrow.key}. */
  arrows: ReadonlySet<string>;
  badges: ReadonlyMap<string, PricingTreeBadge>;
  /** Set when a price reached the final steps' block: `raised` when one raised it to the minimum,
   *  `below` when it ends under the minimum, `stuck` when a step there could not be kept (#3033). */
  last: { raised: boolean; below: boolean; stuck: boolean } | null;
  /** What became of the offer: its new price, *left as it is*, or *skipped* with the reason. */
  out: { kind: "price"; text: string } | { kind: "keep"; text: string } | { kind: "skip"; text: string; reason: string };
}

/** The way a tested offer took through the strategy, as the Tree view lights it. */
export function pricingTreePath(trace: PricingTrace): PricingTreePath {
  const blocks = new Set<string>();
  const arrows = new Set<string>([startArrowKey]);
  const badges = new Map<string, PricingTreeBadge>();
  for (const question of trace.questions) {
    blocks.add(question.nodeId);
    if (question.answer === "unknown") badges.set(question.nodeId, { tone: "stuck", text: "cannot tell" });
    else arrows.add(branchArrowKey(question.nodeId, question.answer));
  }
  blocks.add(trace.decidedBy);

  if (trace.outcome.kind === "price") {
    badges.set(trace.decidedBy, { tone: "decides", text: trace.outcome.computed });
    arrows.add(railArrowKey(trace.decidedBy));
    arrows.add(outArrowKey);
    return {
      blocks,
      arrows,
      badges,
      last: { raised: trace.outcome.raised, below: trace.outcome.belowMinimum, stuck: false },
      out: { kind: "price", text: trace.outcome.price },
    };
  }
  if (trace.result.kind === "keep") {
    badges.set(trace.decidedBy, { tone: "decides", text: "decides" });
    return { blocks, arrows, badges, last: null, out: { kind: "keep", text: "Left as it is" } };
  }
  // Skipped by a final step: the leaf built a price that a step could not keep.
  if (trace.outcome.kind === "skip" && trace.outcome.leafId !== undefined) {
    const leafId = trace.outcome.leafId;
    blocks.delete(trace.decidedBy);
    blocks.add(leafId);
    badges.set(leafId, { tone: "decides", text: "built" });
    arrows.add(railArrowKey(leafId));
    return {
      blocks,
      arrows,
      badges,
      last: { raised: false, below: false, stuck: true },
      out: { kind: "skip", text: "Skipped", reason: trace.result.kind === "skip" ? trace.result.reason : "" },
    };
  }
  // Skipped. A question that could not tell is marked above; otherwise the strategy stopped at a
  // price block that lacks its figure.
  if (!badges.has(trace.decidedBy)) badges.set(trace.decidedBy, { tone: "stuck", text: "cannot price" });
  return {
    blocks,
    arrows,
    badges,
    last: null,
    out: { kind: "skip", text: "Skipped", reason: trace.result.kind === "skip" ? trace.result.reason : "" },
  };
}
