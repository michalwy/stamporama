"use client";

import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { newPricingNodeId, PRICING_LIMITS, type PricingStrategyDoc, type PricingTest } from "@/lib/pricing-strategy";
import {
  canAddPricingQuestionBlock,
  findPricingNode,
  insertPricingQuestion,
  pricingBranchSize,
  QUESTION_BLOCKS,
  removePricingBlock,
  swapPricingBranches,
  type PricingBranch,
} from "@/lib/pricing-strategy-edit";
import { PRICING_FINAL_BLOCK_ID } from "@/lib/pricing-strategy-tree";
import { PricingFinalSteps } from "./pricing-final-steps";
import { LeafEditor, RuleQuestions } from "./pricing-rules-view";
import { CAP, LINK_BUTTON } from "./pricing-styles";

// The Tree view's side panel (#2954): the selected block's parts, as the same controls a rule has in
// the Rules view, and what can be done with the block as a whole — a question taken out or its exits
// swapped, a question asked before a block that ends a branch.

type Change = (change: (doc: PricingStrategyDoc) => PricingStrategyDoc) => void;

const NOTE: React.CSSProperties = { margin: 0, fontSize: "0.75rem", lineHeight: 1.5, color: "var(--color-text-muted)" };

const MENU_LINK: React.CSSProperties = {
  padding: "0.125rem 0.375rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border-strong)",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-secondary)",
  fontSize: "0.8125rem",
  fontWeight: 500,
};

const blocks = (count: number) => `${count} block${count === 1 ? "" : "s"}`;

export function PricingBlockInspector({
  doc,
  blockId,
  onChange,
  onSelect,
}: {
  doc: PricingStrategyDoc;
  blockId: string;
  onChange: Change;
  onSelect: (id: string | null) => void;
}) {
  if (blockId === PRICING_FINAL_BLOCK_ID) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "0.625rem" }}>
        <p style={CAP}>Selected block · Finally</p>
        <PricingFinalSteps doc={doc} onChange={onChange} />
        <p style={NOTE}>
          Run in order on every price a block builds, whichever way the offer went; an offer left as it is skips them.
          A later step has the last word where two pull different ways.
        </p>
      </div>
    );
  }
  const node = findPricingNode(doc, blockId);
  if (!node) return null;
  const canAdd = canAddPricingQuestionBlock(doc);

  if (node.type === "if") {
    /** The question taken out; the block that takes its place is selected next. */
    const remove = (keep: PricingBranch) => {
      onChange((current) => removePricingBlock(current, node.id, keep));
      onSelect(node[keep].id);
    };
    const gone = (keep: PricingBranch) => blocks(pricingBranchSize(keep === "yes" ? node.no : node.yes));
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "0.625rem" }}>
        <p style={{ ...CAP, color: "var(--color-info)" }}>Selected block · Question</p>
        <RuleQuestions rule={node} onChange={onChange} />
        <p style={NOTE}>
          Offers it says yes to go on to the right, the others go down. <strong>+ and</strong> asks a further question
          in the same block: it then says yes only when every one of them does.
        </p>
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.5rem 0.75rem" }}>
          <button type="button" onClick={() => onChange((current) => swapPricingBranches(current, node.id))} style={LINK_BUTTON}>
            Swap yes and no
          </button>
          <RowActionsMenu
            ariaLabel="Delete this question"
            align="start"
            actions={[
              {
                key: "keep-no",
                label: "Delete, keep what follows on no",
                hint: `What follows on yes goes with it (${gone("no")})`,
                icon: "delete",
                danger: true,
                onSelect: () => remove("no"),
              },
              {
                key: "keep-yes",
                label: "Delete, keep what follows on yes",
                hint: `What follows on no goes with it (${gone("yes")})`,
                icon: "delete",
                danger: true,
                onSelect: () => remove("yes"),
              },
            ]}
            trigger={{ icon: "delete", label: "Delete question", style: MENU_LINK }}
          />
        </div>
      </div>
    );
  }

  /** A question asked before this block: it becomes the question's *no*, and the question is selected. */
  const ask = (test: PricingTest) => {
    const ids = [newPricingNodeId(), newPricingNodeId()];
    onChange((current) => {
      let next = 0;
      return insertPricingQuestion(current, node.id, test, () => ids[next++] ?? newPricingNodeId());
    });
    onSelect(ids[0]);
  };
  const questions: RowAction[] = QUESTION_BLOCKS.map((block) => ({
    key: block.key,
    label: block.label,
    disabled: !canAdd,
    hint: canAdd ? undefined : `A strategy holds at most ${PRICING_LIMITS.questions} questions`,
    onSelect: () => ask(block.test),
  }));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.625rem" }}>
      <p style={{ ...CAP, color: node.type === "price" ? "var(--color-accent)" : "var(--color-text-muted)" }}>
        Selected block · {node.type === "price" ? "Set price" : "Leave the offer as it is"}
      </p>
      <LeafEditor leaf={node} onChange={onChange} />
      {node.type === "price" ? (
        <p style={NOTE}>
          An amount is in the offer’s currency. A cut by a percentage is at least 0.01, so the price really is lower.
          Whatever is built here then goes through the strategy’s final steps, in the last block.
        </p>
      ) : (
        <p style={NOTE}>An offer that ends here keeps the price it has, or stays without one.</p>
      )}
      <div>
        <RowActionsMenu
          ariaLabel="Ask a question before this block"
          align="start"
          actions={questions}
          trigger={{ icon: "add", label: "Ask a question first", style: MENU_LINK, hint: "The question goes on the arrow into this block: the offers it says yes to get a new price block, the others still end here." }}
        />
      </div>
    </div>
  );
}
