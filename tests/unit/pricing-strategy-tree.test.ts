import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  blankPricingStrategy,
  starterPricingStrategy,
  type ColnectPricingState,
  type PricingFacts,
  type PricingFigure,
  type PricingNode,
  type PricingStrategyDoc,
} from "../../src/lib/pricing-strategy";
import { insertPricingQuestion, QUESTION_BLOCKS } from "../../src/lib/pricing-strategy-edit";
import { pricingTrace } from "../../src/lib/pricing-strategy-trace";
import {
  branchArrowKey,
  outArrowKey,
  PRICING_TREE_SIZES,
  pricingTreeGeometry,
  pricingTreeLayout,
  pricingTreePath,
  railArrowKey,
  startArrowKey,
  type PricingTreeLayout,
  type TreeBox,
} from "../../src/lib/pricing-strategy-tree";

// The Tree view's layout (#2954): every block on a grid, the arrows between them, and the tested
// offer's way through — held here because no test drives a browser.

function counter(prefix = "n"): () => string {
  let n = 0;
  return () => `${prefix}${++n}`;
}

// n1 *no offers?* → n2; n3 *lowest above Estimated?* → n4; n5 *some stamps only?* → n6; otherwise n7.
const starter = starterPricingStrategy(counter());

const price = (id: string, base: PricingFigure = "estimated"): PricingNode => ({ type: "price", id, price: { base } });

/** Questions inside questions, on both exits, with a block the strategy leaves alone. */
const branched: PricingStrategyDoc = {
  v: 2,
  final: [],
  root: {
    type: "if",
    id: "a",
    all: [{ kind: "offer", is: "set" }],
    yes: {
      type: "if",
      id: "b",
      all: [{ kind: "known", figure: "cost", known: true }],
      yes: {
        type: "if",
        id: "c",
        all: [{ kind: "colnect", is: "no-offers" }],
        yes: price("c-yes", "cost"),
        no: price("c-no"),
      },
      no: { type: "keep", id: "b-no" },
    },
    no: {
      type: "if",
      id: "d",
      all: [{ kind: "colnect", is: "every-stamp" }],
      yes: price("d-yes", "colnectLowest"),
      no: price("d-no"),
    },
  },
};

/** A strategy grown by putting questions on arrows in turn — every one a shape the editor can make. */
function grown(steps: number): PricingStrategyDoc {
  const newId = counter("g");
  let doc = blankPricingStrategy(newId);
  for (let i = 0; i < steps; i++) {
    const ids = pricingTreeLayout(doc).blocks.map((block) => block.node.id);
    doc = insertPricingQuestion(doc, ids[(i * 7) % ids.length], QUESTION_BLOCKS[i % QUESTION_BLOCKS.length].test, newId);
  }
  return doc;
}

const SHAPES: [string, PricingStrategyDoc][] = [
  ["a single price", blankPricingStrategy(counter())],
  ["the starter list", starter],
  ["a branched strategy", branched],
  ["a strategy grown to 25 questions", grown(25)],
];

const at = (layout: PricingTreeLayout, id: string) => {
  const block = layout.blocks.find((b) => b.node.id === id)!;
  return [block.col, block.row];
};

describe("pricingTreeLayout", () => {
  it("reads a rule list as its questions in a column, each one's price beside it", () => {
    const layout = pricingTreeLayout(starter);
    assert.deepEqual([layout.cols, layout.rows], [2, 4]);
    assert.deepEqual(
      ["n1", "n3", "n5", "n7"].map((id) => at(layout, id)),
      [
        [0, 0],
        [0, 1],
        [0, 2],
        [0, 3],
      ]
    );
    assert.deepEqual(
      ["n2", "n4", "n6"].map((id) => at(layout, id)),
      [
        [1, 0],
        [1, 1],
        [1, 2],
      ]
    );
  });

  it("leads a question's yes to the right and its no down, under all its yes holds", () => {
    const layout = pricingTreeLayout(branched);
    assert.deepEqual([layout.cols, layout.rows], [4, 5]);
    assert.deepEqual(at(layout, "a"), [0, 0]);
    assert.deepEqual(at(layout, "b"), [1, 0]);
    assert.deepEqual(at(layout, "c"), [2, 0]);
    assert.deepEqual(at(layout, "c-yes"), [3, 0]);
    assert.deepEqual(at(layout, "c-no"), [2, 1]);
    assert.deepEqual(at(layout, "b-no"), [1, 2]);
    // Under the three rows its yes takes.
    assert.deepEqual(at(layout, "d"), [0, 3]);
    assert.deepEqual(at(layout, "d-yes"), [1, 3]);
    assert.deepEqual(at(layout, "d-no"), [0, 4]);
  });

  it("says what each block hangs from", () => {
    const layout = pricingTreeLayout(branched);
    const parent = (id: string) => layout.blocks.find((b) => b.node.id === id)!.parent;
    assert.equal(parent("a"), null);
    assert.deepEqual(parent("b"), { id: "a", branch: "yes" });
    assert.deepEqual(parent("d"), { id: "a", branch: "no" });
    assert.deepEqual(parent("b-no"), { id: "b", branch: "no" });
  });

  for (const [name, doc] of SHAPES) {
    it(`places every block of ${name}, no two on one cell`, () => {
      const layout = pricingTreeLayout(doc);
      const expected: string[] = [];
      (function walk(node: PricingNode) {
        expected.push(node.id);
        if (node.type === "if") {
          walk(node.yes);
          walk(node.no);
        }
      })(doc.root);
      assert.deepEqual(layout.blocks.map((b) => b.node.id), expected);
      const cells = new Set(layout.blocks.map((b) => `${b.col}:${b.row}`));
      assert.equal(cells.size, layout.blocks.length);
      for (const b of layout.blocks) assert.ok(b.col >= 0 && b.col < layout.cols && b.row >= 0 && b.row < layout.rows);
    });

    it(`ends every row of ${name} in one leaf, with nothing to its right`, () => {
      const layout = pricingTreeLayout(doc);
      const leaves = layout.blocks.filter((b) => b.node.type !== "if");
      assert.equal(leaves.length, layout.rows);
      assert.equal(new Set(leaves.map((b) => b.row)).size, layout.rows);
      for (const leaf of leaves) {
        assert.ok(
          !layout.blocks.some((b) => b.row === leaf.row && b.col > leaf.col),
          `something stands right of ${leaf.node.id}`
        );
      }
    });

    it(`keeps the column under each question of ${name} clear down to its no block`, () => {
      const layout = pricingTreeLayout(doc);
      for (const block of layout.blocks) {
        if (block.node.type !== "if") continue;
        const [yesCol, yesRow] = at(layout, block.node.yes.id);
        assert.deepEqual([yesCol, yesRow], [block.col + 1, block.row]);
        const [noCol, noRow] = at(layout, block.node.no.id);
        assert.equal(noCol, block.col);
        assert.ok(noRow > block.row);
        assert.ok(
          !layout.blocks.some((b) => b.col === block.col && b.row > block.row && b.row < noRow),
          `something stands under ${block.node.id}`
        );
      }
    });
  }
});

describe("pricingTreeGeometry", () => {
  const overlap = (a: TreeBox, b: TreeBox) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  for (const [name, doc] of SHAPES) {
    it(`draws ${name} with no box over another, all inside the drawing`, () => {
      const g = pricingTreeGeometry(pricingTreeLayout(doc));
      const boxes = [g.start, ...g.blocks.map((b) => b.box), g.last, g.out];
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= g.width && box.y + box.height <= g.height);
        for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlap(box, boxes[j]), `boxes ${i} and ${j} overlap`);
      }
    });

    it(`runs every price of ${name} into the last block, and every arrow straight`, () => {
      const g = pricingTreeGeometry(pricingTreeLayout(doc));
      const prices = g.blocks.filter((b) => b.node.type === "price");
      const rails = g.arrows.filter((a) => a.kind === "rail");
      assert.deepEqual(rails.map((a) => a.key), prices.map((b) => railArrowKey(b.id)));
      for (const rail of rails) {
        const end = rail.points.at(-1)!;
        assert.equal(end.y, g.last.y);
        assert.ok(end.x > g.last.x && end.x < g.last.x + g.last.width);
        // Right of every block, so it crosses none on its way down.
        for (const b of g.blocks) assert.ok(end.x > b.box.x + b.box.width);
      }
      for (const arrow of g.arrows) {
        for (let i = 1; i < arrow.points.length; i++) {
          const [from, to] = [arrow.points[i - 1], arrow.points[i]];
          assert.ok(from.x === to.x || from.y === to.y, `${arrow.key} runs askew`);
        }
        const [before, end] = arrow.points.slice(-2);
        assert.equal(arrow.heading, before.x === end.x ? "down" : "right");
      }
    });
  }

  it("gives each question a yes and a no arrow into the blocks they lead to, each with its + and its word", () => {
    const g = pricingTreeGeometry(pricingTreeLayout(starter));
    const box = (id: string) => g.blocks.find((b) => b.id === id)!.box;
    const yes = g.arrows.find((a) => a.key === branchArrowKey("n1", "yes"))!;
    const no = g.arrows.find((a) => a.key === branchArrowKey("n1", "no"))!;
    assert.deepEqual([yes.kind, yes.to, yes.heading, yes.label?.text], ["yes", "n2", "right", "yes"]);
    assert.deepEqual([no.kind, no.to, no.heading, no.label?.text], ["no", "n3", "down", "no"]);
    assert.deepEqual(yes.points, [
      { x: box("n1").x + box("n1").width, y: box("n1").y + box("n1").height / 2 },
      { x: box("n2").x, y: box("n1").y + box("n1").height / 2 },
    ]);
    assert.deepEqual(no.points.at(-1), { x: box("n3").x + box("n3").width / 2, y: box("n3").y });
    // A + sits on its own arrow, between the two blocks.
    assert.ok(yes.plus && yes.plus.y === yes.points[0].y && yes.plus.x > yes.points[0].x && yes.plus.x < yes.points[1].x);
    assert.ok(no.plus && no.plus.x === no.points[0].x && no.plus.y > no.points[0].y && no.plus.y < no.points[1].y);
  });

  it("starts at the first block and ends under the last one", () => {
    const g = pricingTreeGeometry(pricingTreeLayout(starter));
    const start = g.arrows.find((a) => a.key === startArrowKey)!;
    assert.deepEqual([start.to, start.heading, start.plus !== null], ["n1", "down", true]);
    const out = g.arrows.find((a) => a.key === outArrowKey)!;
    assert.deepEqual([out.to, out.plus, out.label], [null, null, null]);
    assert.equal(out.points[0].y, g.last.y + g.last.height);
    assert.equal(out.points[1].y, g.out.y);
    assert.equal(g.last.y, g.blocks.find((b) => b.id === "n7")!.box.y + PRICING_TREE_SIZES.blockHeight + PRICING_TREE_SIZES.rowGap);
  });

  it("draws no line to the last block from a block that sets no price", () => {
    const g = pricingTreeGeometry(pricingTreeLayout(branched));
    assert.ok(!g.arrows.some((a) => a.key === railArrowKey("b-no")));
    assert.equal(g.arrows.filter((a) => a.kind === "rail").length, 4);
  });
});

describe("pricingTreePath", () => {
  function facts(
    colnect: ColnectPricingState,
    figures: Partial<Record<PricingFigure, string | null>> = {},
    isSet = false
  ): PricingFacts {
    return {
      figures: {
        minimum: "0.05",
        catalogue: null,
        estimated: null,
        market: null,
        colnectLowest: null,
        colnectSecondLowest: null,
        colnectMedian: null,
        cost: null,
        current: null,
        ...figures,
      },
      colnect,
      isSet,
    };
  }
  const way = (doc: PricingStrategyDoc, f: PricingFacts) => pricingTreePath(pricingTrace(doc, f));

  it("lights the questions passed, the exits taken, the price block and the way out", () => {
    const path = way(starter, facts("every-stamp", { estimated: "0.80", colnectLowest: "0.54" }));
    assert.deepEqual([...path.blocks], ["n1", "n3", "n5", "n7"]);
    assert.deepEqual(
      [...path.arrows],
      [startArrowKey, "n1:no", "n3:no", "n5:no", railArrowKey("n7"), outArrowKey]
    );
    assert.deepEqual([...path.badges], [["n7", { tone: "decides", text: "0.53" }]]);
    assert.deepEqual(path.last, { raised: false, below: false, stuck: false });
    assert.deepEqual(path.out, { kind: "price", text: "0.53" });
  });

  it("stops at the first yes, and says where the minimum raised the price", () => {
    const path = way(starter, facts("no-offers", { estimated: "0.03" }));
    assert.deepEqual([...path.blocks], ["n1", "n2"]);
    assert.deepEqual([...path.arrows], [startArrowKey, "n1:yes", railArrowKey("n2"), outArrowKey]);
    // The block shows what its rule built; the way out shows the price after the last block.
    assert.deepEqual(path.badges.get("n2"), { tone: "decides", text: "0.03" });
    assert.deepEqual(path.last, { raised: true, below: false, stuck: false });
    assert.deepEqual(path.out, { kind: "price", text: "0.05" });
  });

  it("marks the last block when a price ends under the minimum, or a final step could not be kept (#3033)", () => {
    const floorless: PricingStrategyDoc = { ...starter, final: [] };
    const below = way(floorless, facts("no-offers", { estimated: "0.03" }));
    assert.deepEqual(below.last, { raised: false, below: true, stuck: false });
    assert.deepEqual(below.out, { kind: "price", text: "0.03" });

    const atCost: PricingStrategyDoc = { ...starter, final: [{ id: "c", kind: "not-below", figure: "cost" }] };
    const stuck = way(atCost, facts("no-offers", { estimated: "0.80" }));
    assert.deepEqual([...stuck.blocks], ["n1", "n2"]);
    assert.deepEqual([...stuck.arrows], [startArrowKey, "n1:yes", railArrowKey("n2")]);
    assert.deepEqual(stuck.last, { raised: false, below: false, stuck: true });
    assert.deepEqual(stuck.out, { kind: "skip", text: "Skipped", reason: "No Cost figure" });
  });

  it("marks the question that could not tell, and takes no exit from it", () => {
    const path = way(starter, facts("not-read", { estimated: "0.80" }));
    assert.deepEqual([...path.blocks], ["n1"]);
    assert.deepEqual([...path.arrows], [startArrowKey]);
    assert.deepEqual([...path.badges], [["n1", { tone: "stuck", text: "cannot tell" }]]);
    assert.equal(path.last, null);
    assert.deepEqual(path.out, { kind: "skip", text: "Skipped", reason: "Colnect market not read yet" });
  });

  it("marks the price block that lacks its figure", () => {
    const path = way(starter, facts("no-offers"));
    assert.deepEqual([...path.blocks], ["n1", "n2"]);
    assert.deepEqual([...path.arrows], [startArrowKey, "n1:yes"]);
    assert.deepEqual(path.badges.get("n2"), { tone: "stuck", text: "cannot price" });
    assert.deepEqual(path.out, { kind: "skip", text: "Skipped", reason: "No Estimated value" });
  });

  it("ends at a block that leaves the offer as it is, short of the last block", () => {
    const path = way(branched, facts("every-stamp", {}, true));
    assert.deepEqual([...path.blocks], ["a", "b", "b-no"]);
    assert.deepEqual([...path.arrows], [startArrowKey, "a:yes", "b:no"]);
    assert.deepEqual(path.badges.get("b-no"), { tone: "decides", text: "decides" });
    assert.equal(path.last, null);
    assert.deepEqual(path.out, { kind: "keep", text: "Left as it is" });
  });

  it("lights only arrows the drawing has", () => {
    for (const f of [
      facts("every-stamp", { estimated: "0.80", colnectLowest: "0.54", cost: "0.10" }, true),
      facts("no-offers", { estimated: "0.80", cost: "0.10" }, true),
      facts("every-stamp", { estimated: "0.80", colnectLowest: "0.54" }),
      facts("not-read"),
    ]) {
      const keys = new Set(pricingTreeGeometry(pricingTreeLayout(branched)).arrows.map((a) => a.key));
      for (const key of way(branched, f).arrows) assert.ok(keys.has(key), key);
    }
  });
});
