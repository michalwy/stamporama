"use client";

import { useMemo, useState } from "react";
import { Icon } from "@/app/icons";
import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import {
  describeFinalStep,
  describePricingLeaf,
  describePricingQuestions,
  newPricingNodeId,
  PRICING_LIMITS,
  type PricingLeafNode,
  type PricingNode,
  type PricingStrategyDoc,
  type PricingTest,
} from "@/lib/pricing-strategy";
import {
  canAddPricingQuestionBlock,
  insertPricingQuestion,
  QUESTION_BLOCKS,
  setPricingLeafType,
} from "@/lib/pricing-strategy-edit";
import type { PricingTrace } from "@/lib/pricing-strategy-trace";
import {
  PRICING_FINAL_BLOCK_ID,
  pricingTreeGeometry,
  pricingTreeLayout,
  pricingTreePath,
  type PricingTreeArrow,
  type PricingTreeBadge,
  type TreeBox,
} from "@/lib/pricing-strategy-tree";
import { CAP } from "./pricing-styles";

// A strategy as a tree of blocks (#2954; ADR-0085): a question with a *yes* exit to the right and a
// *no* exit down, a block that sets the price, a block that leaves the offer as it is, and the last
// block every price runs into — the strategy's final steps (#3033), edited in the side panel. The same document the Rules view shows, so a change here is
// there in the other — and the one view in which a question can hang from another question's *yes*.
//
// Where each block stands, how the arrows run and which of them the tested offer took are worked out
// in `pricing-strategy-tree.ts`; this file draws that and nothing else. Every change of the strategy
// goes through `pricing-strategy-edit.ts`, as the Rules view's do.

type Change = (change: (doc: PricingStrategyDoc) => PricingStrategyDoc) => void;

/** What is being dragged out of the strip of blocks. */
type Dragged = { kind: "question"; test: PricingTest } | { kind: "leaf"; type: PricingLeafNode["type"] };

/** The two blocks a way through a strategy can end in, as the strip offers them. */
const LEAF_BLOCKS: { type: PricingLeafNode["type"]; label: string }[] = [
  { type: "price", label: "Set price" },
  { type: "keep", label: "Leave the offer as it is" },
];

type Tint = "question" | "price" | "keep" | "last";

const TINT: Record<Tint, React.CSSProperties> = {
  question: {
    border: "1.5px solid var(--color-info-border)",
    background: "var(--color-info-soft)",
  },
  price: {
    border: "1.5px solid var(--color-accent-border)",
    background: "var(--color-accent-soft)",
  },
  keep: {
    border: "1.5px solid var(--color-border-strong)",
    background: "var(--color-bg-subtle)",
  },
  last: {
    border: "1.5px solid var(--color-border-strong)",
    background: "var(--color-bg-elevated)",
  },
};

const KIND_COLOR: Record<Tint, string> = {
  question: "var(--color-info)",
  price: "var(--color-accent)",
  keep: "var(--color-text-muted)",
  last: "var(--color-text-secondary)",
};

const KIND_WORD: Record<PricingNode["type"], string> = { if: "If", price: "Set price", keep: "No price" };

const tintOf = (node: PricingNode): Tint => (node.type === "if" ? "question" : node.type);

const BLOCK: React.CSSProperties = {
  position: "absolute",
  boxSizing: "border-box",
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
  gap: "0.125rem",
  padding: "0.25rem 0.625rem",
  borderRadius: "0.625rem",
  color: "var(--color-text-primary)",
  fontSize: "0.78125rem",
  lineHeight: 1.3,
  textAlign: "left",
};

const BLOCK_KIND: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.25rem",
  fontSize: "0.625rem",
  fontWeight: 700,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
};

/** A block's sentence: two lines, the rest cut — the whole of it is in the side panel once selected. */
const BLOCK_TEXT: React.CSSProperties = {
  display: "-webkit-box",
  WebkitLineClamp: 2,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
  overflowWrap: "anywhere",
};

const PILL: React.CSSProperties = {
  position: "absolute",
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "0.5rem",
  padding: "0 0.75rem",
  borderRadius: "999px",
  border: "1.5px solid var(--color-border-strong)",
  background: "var(--color-bg-elevated)",
  fontSize: "0.78125rem",
  fontWeight: 600,
  whiteSpace: "nowrap",
  overflow: "hidden",
};

const BADGE: React.CSSProperties = {
  position: "absolute",
  right: "-0.5rem",
  top: "-0.625rem",
  padding: "0 0.4375rem",
  borderRadius: "999px",
  fontSize: "0.71875rem",
  fontWeight: 700,
  lineHeight: "1.125rem",
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
};

const BADGE_TONE: Record<PricingTreeBadge["tone"], React.CSSProperties> = {
  decides: { background: "var(--color-success)", color: "var(--color-bg-elevated)" },
  stuck: { background: "var(--color-warning)", color: "var(--color-bg-elevated)" },
};

const LIT = "var(--color-success)";
/** The ring round a block on the tested offer's way, and the wider one round the block selected. */
const LIT_RING = `0 0 0 2px ${LIT}`;
const SELECTED_RING = "0 0 0 3px var(--color-text-primary)";
const DROP_RING = "0 0 0 3px var(--color-accent)";

const STRIP_BLOCK: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "0.25rem 0.625rem",
  borderRadius: "0.5rem",
  fontSize: "0.78125rem",
  whiteSpace: "nowrap",
  userSelect: "none",
};

/** How far a + reaches for a block dropped on it — the button itself is smaller. */
const PLUS_REACH = 28;
const PLUS_SIZE = "1.25rem";

const pathOf = (arrow: PricingTreeArrow) => arrow.points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" ");

/** The arrow's head: a small triangle whose tip is the arrow's last point. */
function headOf(arrow: PricingTreeArrow): string {
  const tip = arrow.points[arrow.points.length - 1];
  return arrow.heading === "down"
    ? `${tip.x - 4.5},${tip.y - 8} ${tip.x + 4.5},${tip.y - 8} ${tip.x},${tip.y}`
    : `${tip.x - 8},${tip.y - 4.5} ${tip.x - 8},${tip.y + 4.5} ${tip.x},${tip.y}`;
}

const place = (box: TreeBox): React.CSSProperties => ({ left: box.x, top: box.y, width: box.width, height: box.height });

export function PricingTreeView({
  doc,
  trace,
  startLabel,
  selectedId,
  onSelect,
  onChange,
}: {
  doc: PricingStrategyDoc;
  /** How the strategy prices the offer under test: its way through the tree is lit. */
  trace: PricingTrace | null;
  /** What the tree starts from: the tested offer, named. */
  startLabel: string;
  /** The block whose parts the side panel shows. */
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onChange: Change;
}) {
  const geometry = useMemo(() => pricingTreeGeometry(pricingTreeLayout(doc)), [doc]);
  const path = useMemo(() => (trace ? pricingTreePath(trace) : null), [trace]);
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const canAdd = canAddPricingQuestionBlock(doc);
  const kinds = new Map(geometry.blocks.map((block) => [block.id, block.node.type]));

  /** A block of the strip starts being dragged. What is dragged is noted a moment later: a page
   *  redrawn while the browser is still starting the drag can have the drag called off. */
  function pickUp(e: React.DragEvent, label: string, block: Dragged) {
    e.dataTransfer.setData("text/plain", label);
    e.dataTransfer.effectAllowed = "copy";
    setTimeout(() => setDragged(block), 0);
  }

  /** A question put on the arrow into `beforeId`, and selected, so its parts can be set at once. */
  function ask(beforeId: string, test: PricingTest) {
    // The ids are made here and handed over in order, so that the change gives the same strategy
    // however often React runs it.
    const ids = [newPricingNodeId(), newPricingNodeId()];
    onChange((current) => {
      let next = 0;
      return insertPricingQuestion(current, beforeId, test, () => ids[next++] ?? newPricingNodeId());
    });
    onSelect(ids[0]);
  }

  function endIn(leafId: string, type: PricingLeafNode["type"]) {
    onChange((current) => setPricingLeafType(current, leafId, type));
    onSelect(leafId);
  }

  /** What a + offers: the four questions, and — where its arrow ends in a leaf — the other kind of
   *  ending for that leaf. */
  function plusActions(arrow: PricingTreeArrow): RowAction[] {
    if (arrow.to === null) return [];
    const to = arrow.to;
    const into = kinds.get(to);
    return [
      ...QUESTION_BLOCKS.map(
        (block): RowAction => ({
          key: block.key,
          label: `Ask: ${block.label}`,
          disabled: !canAdd,
          hint: canAdd ? undefined : `A strategy holds at most ${PRICING_LIMITS.questions} questions`,
          onSelect: () => ask(to, block.test),
        })
      ),
      ...(into === "price"
        ? [{ key: "keep", label: "Leave the offer as it is here", separatorBefore: true, onSelect: () => endIn(to, "keep") }]
        : into === "keep"
          ? [{ key: "price", label: "Set a price here", separatorBefore: true, onSelect: () => endIn(to, "price") }]
          : []),
    ];
  }

  // The arrows the offer took are drawn last, over the others: the lines to the last block share
  // their way down.
  const arrows = [...geometry.arrows].sort((a, b) => Number(path?.arrows.has(a.key) ?? false) - Number(path?.arrows.has(b.key) ?? false));
  const skipped = path?.out.kind === "skip" ? path.out.reason : null;
  const lastBadge: PricingTreeBadge | null = path?.last
    ? path.last.stuck
      ? { tone: "stuck", text: "cannot keep" }
      : path.last.below
        ? { tone: "stuck", text: "below Minimum" }
        : path.last.raised
          ? { tone: "stuck", text: "raised" }
          : null
    : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.625rem", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.375rem 0.5rem" }}>
        <span style={{ ...CAP, marginRight: "0.125rem" }}>Blocks</span>
        {QUESTION_BLOCKS.map((block) => (
          <span
            key={block.key}
            draggable={canAdd}
            onDragStart={(e) => pickUp(e, block.label, { kind: "question", test: block.test })}
            onDragEnd={() => setDragged(null)}
            style={{
              ...STRIP_BLOCK,
              ...TINT.question,
              color: KIND_COLOR.question,
              cursor: canAdd ? "grab" : "not-allowed",
              opacity: canAdd ? 1 : 0.5,
            }}
          >
            {block.label}
          </span>
        ))}
        {LEAF_BLOCKS.map((block) => (
          <span
            key={block.type}
            draggable
            onDragStart={(e) => pickUp(e, block.label, { kind: "leaf", type: block.type })}
            onDragEnd={() => setDragged(null)}
            style={{ ...STRIP_BLOCK, ...TINT[block.type], color: KIND_COLOR[block.type], cursor: "grab" }}
          >
            {block.label}
          </span>
        ))}
      </div>
      <p style={{ margin: 0, fontSize: "0.75rem", lineHeight: 1.5, color: "var(--color-text-muted)" }}>
        Drag a question onto a <strong>+</strong>, or press a <strong>+</strong> and choose. Drag <em>Set price</em> or{" "}
        <em>Leave the offer as it is</em> onto a block that ends a branch. Click a block to change it in the panel on the
        right. Blocks arrange themselves.
      </p>

      <div
        style={{
          overflow: "auto",
          maxHeight: "calc(100vh - 16rem)",
          border: "1px solid var(--color-border)",
          borderRadius: "0.5rem",
          background:
            "radial-gradient(circle, var(--color-border) 1px, transparent 1.2px) 0 0 / 18px 18px, var(--color-bg-page)",
        }}
        // A click on the canvas itself, beside every block, lets go of the selection.
        onClick={() => onSelect(null)}
      >
        <div style={{ position: "relative", width: geometry.width, height: geometry.height, margin: "0 auto" }}>
          <svg
            width={geometry.width}
            height={geometry.height}
            aria-hidden
            style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none" }}
          >
            {arrows.map((arrow) => {
              const lit = path?.arrows.has(arrow.key) ?? false;
              const color = lit ? LIT : "var(--color-border-strong)";
              return (
                <g key={arrow.key}>
                  <path
                    d={pathOf(arrow)}
                    style={{
                      fill: "none",
                      stroke: color,
                      strokeWidth: lit ? 2.25 : 1.25,
                      // A price's line to the last block is a quieter kind of arrow than a question's exit.
                      strokeDasharray: arrow.kind === "rail" && !lit ? "4 4" : undefined,
                    }}
                  />
                  <polygon points={headOf(arrow)} style={{ fill: color }} />
                </g>
              );
            })}
          </svg>

          <div style={{ ...PILL, ...place(geometry.start), color: "var(--color-text-secondary)" }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{startLabel}</span>
          </div>

          {geometry.arrows.map((arrow) => {
            if (!arrow.label) return null;
            const lit = path?.arrows.has(arrow.key) ?? false;
            return (
              <span
                key={arrow.key}
                style={{
                  position: "absolute",
                  left: arrow.label.x,
                  top: arrow.label.y,
                  padding: "0 0.1875rem",
                  borderRadius: "0.25rem",
                  background: "var(--color-bg-page)",
                  color: lit ? LIT : "var(--color-text-muted)",
                  fontSize: "0.6875rem",
                  fontWeight: 700,
                  lineHeight: "0.875rem",
                }}
              >
                {arrow.label.text}
              </span>
            );
          })}

          {geometry.blocks.map(({ id, node, box }) => {
            const tint = tintOf(node);
            const lit = path?.blocks.has(id) ?? false;
            const badge = path?.badges.get(id) ?? null;
            const selected = id === selectedId;
            const takes = dragged?.kind === "leaf" && node.type !== "if" && node.type !== dragged.type;
            const rings = [selected ? SELECTED_RING : null, takes ? DROP_RING : null, lit && !selected ? LIT_RING : null];
            return (
              <button
                key={id}
                type="button"
                aria-pressed={selected}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(id);
                }}
                onDragOver={
                  takes
                    ? (e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "copy";
                      }
                    : undefined
                }
                onDrop={
                  takes
                    ? (e) => {
                        e.preventDefault();
                        setDragged(null);
                        endIn(id, dragged.type);
                      }
                    : undefined
                }
                style={{
                  ...BLOCK,
                  ...TINT[tint],
                  ...place(box),
                  cursor: "pointer",
                  boxShadow: rings.filter((ring) => ring !== null).join(", ") || undefined,
                }}
              >
                <span style={{ ...BLOCK_KIND, color: KIND_COLOR[tint] }}>
                  {node.type === "price" && <Icon name="prices" size="xs" />}
                  {KIND_WORD[node.type]}
                </span>
                <span style={BLOCK_TEXT}>
                  {node.type === "if" ? describePricingQuestions(node.all) : describePricingLeaf(node)}
                </span>
                {badge && <span style={{ ...BADGE, ...BADGE_TONE[badge.tone] }}>{badge.text}</span>}
              </button>
            );
          })}

          <button
            type="button"
            aria-pressed={selectedId === PRICING_FINAL_BLOCK_ID}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(PRICING_FINAL_BLOCK_ID);
            }}
            style={{
              ...BLOCK,
              ...TINT.last,
              ...place(geometry.last),
              cursor: "pointer",
              boxShadow:
                selectedId === PRICING_FINAL_BLOCK_ID ? SELECTED_RING : path?.last ? LIT_RING : undefined,
            }}
          >
            <span style={{ ...BLOCK_KIND, color: KIND_COLOR.last }}>Finally</span>
            <span style={BLOCK_TEXT}>
              {doc.final.length > 0 ? doc.final.map((step) => describeFinalStep(step)).join(", then ") : "No final step"}
            </span>
            {lastBadge && <span style={{ ...BADGE, ...BADGE_TONE[lastBadge.tone] }}>{lastBadge.text}</span>}
          </button>

          <div
            style={{
              ...PILL,
              ...place(geometry.out),
              ...(path?.out.kind === "price" ? { border: `1.5px solid ${LIT}` } : {}),
              color: path?.out.kind === "skip" ? "var(--color-warning)" : "var(--color-text-primary)",
            }}
          >
            {path === null ? (
              <span style={{ color: "var(--color-text-muted)" }}>New price</span>
            ) : path.out.kind === "price" ? (
              <>
                <span>New price</span>
                <span style={{ color: LIT, fontVariantNumeric: "tabular-nums" }}>{path.out.text}</span>
              </>
            ) : (
              <span>{path.out.text}</span>
            )}
          </div>

          {geometry.arrows.map((arrow) => {
            if (!arrow.plus || arrow.to === null) return null;
            const to = arrow.to;
            const takes = dragged?.kind === "question" && canAdd;
            return (
              <span
                key={arrow.key}
                onClick={(e) => e.stopPropagation()}
                onDragOver={
                  takes
                    ? (e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "copy";
                      }
                    : undefined
                }
                onDrop={
                  takes
                    ? (e) => {
                        e.preventDefault();
                        setDragged(null);
                        ask(to, dragged.test);
                      }
                    : undefined
                }
                style={{
                  position: "absolute",
                  left: arrow.plus.x - PLUS_REACH / 2,
                  top: arrow.plus.y - PLUS_REACH / 2,
                  width: PLUS_REACH,
                  height: PLUS_REACH,
                  display: "grid",
                  placeItems: "center",
                  borderRadius: "999px",
                  boxShadow: takes ? DROP_RING : undefined,
                  background: takes ? "var(--color-accent-soft)" : undefined,
                }}
              >
                <RowActionsMenu
                  ariaLabel="Put a block on this arrow"
                  align="start"
                  actions={plusActions(arrow)}
                  trigger={{ icon: "add", size: PLUS_SIZE }}
                />
              </span>
            );
          })}
        </div>
      </div>

      {skipped && (
        <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-warning)" }}>
          The tested offer is skipped: {skipped}.
        </p>
      )}
    </div>
  );
}
