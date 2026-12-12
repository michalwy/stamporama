"use client";

import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import {
  FINAL_STEP_KINDS,
  FINAL_STEP_LABEL,
  PRICING_FIGURES,
  PRICING_FIGURE_LABEL,
  PRICING_LIMITS,
  type PricingFinalStep,
  type PricingStrategyDoc,
} from "@/lib/pricing-strategy";
import {
  addPricingFinalStep,
  canAddPricingFinalStep,
  movePricingFinalStep,
  removePricingFinalStep,
  setPricingFinalStep,
} from "@/lib/pricing-strategy-edit";
import { TokenSelect } from "./pricing-controls";
import { LINK_BUTTON, TOKEN_LINE } from "./pricing-styles";

// The strategy's final steps (#3033): run in order on whichever price a rule built. *Never below
// Minimum* is the one every strategy starts with — an ordinary step since the owner's decision of
// 2026-12-12, changed, moved or removed like any other. The Rules view lays each step on its rule
// grid, so its menu stands in the rules' action column (#3031); the Tree view's side panel shows the
// lot as {@link PricingFinalSteps}.

type Change = (change: (doc: PricingStrategyDoc) => PricingStrategyDoc) => void;

const KINDS = FINAL_STEP_KINDS.map((kind) => ({ value: kind, label: FINAL_STEP_LABEL[kind] }));
const FIGURES = PRICING_FIGURES.map((figure) => ({ value: figure, label: PRICING_FIGURE_LABEL[figure] }));

const NOTE: React.CSSProperties = { margin: 0, fontSize: "0.75rem", color: "var(--color-text-muted)" };

/** One step's two dropdowns: which way, and to which figure. */
export function FinalStepTokens({ step, onChange }: { step: PricingFinalStep; onChange: Change }) {
  return (
    <div style={TOKEN_LINE}>
      <TokenSelect
        label="Which way the final step keeps the price"
        value={step.kind}
        onChange={(kind) => onChange((current) => setPricingFinalStep(current, step.id, { kind }))}
        choices={KINDS}
      />
      <TokenSelect
        label="The figure the final step keeps the price to"
        value={step.figure}
        onChange={(figure) => onChange((current) => setPricingFinalStep(current, step.id, { figure }))}
        choices={FIGURES}
        figure
      />
    </div>
  );
}

/** A step's menu: move it up or down among the steps, or remove it. */
export function FinalStepMenu({ doc, index, onChange }: { doc: PricingStrategyDoc; index: number; onChange: Change }) {
  const step = doc.final[index];
  const several = doc.final.length > 1;
  const actions: RowAction[] = [
    ...(several
      ? [
          {
            key: "up",
            label: "Move up",
            disabled: index === 0,
            onSelect: () => onChange((current) => movePricingFinalStep(current, index, index - 1)),
          },
          {
            key: "down",
            label: "Move down",
            disabled: index === doc.final.length - 1,
            onSelect: () => onChange((current) => movePricingFinalStep(current, index, index + 1)),
          },
        ]
      : []),
    {
      key: "delete",
      label: "Remove step",
      icon: "delete",
      danger: true,
      separatorBefore: several,
      onSelect: () => onChange((current) => removePricingFinalStep(current, step.id)),
    },
  ];
  return <RowActionsMenu ariaLabel={`Final step ${index + 1} actions`} actions={actions} />;
}

/** What is said of a strategy with no final step. */
export const NO_FINAL_STEP = "No final step: every price is what its rule built.";

/** *+ Add final step*, and a word when the strategy no longer keeps prices above the minimum. */
export function FinalStepsFooter({ doc, onChange }: { doc: PricingStrategyDoc; onChange: Change }) {
  const canAdd = canAddPricingFinalStep(doc);
  const hasFloor = doc.final.some((step) => step.kind === "not-below" && step.figure === "minimum");
  return (
    <>
      <button
        type="button"
        disabled={!canAdd}
        onClick={() => onChange((current) => addPricingFinalStep(current))}
        style={{ ...LINK_BUTTON, ...(canAdd ? {} : { color: "var(--color-text-muted)", cursor: "not-allowed" }) }}
      >
        + Add final step
      </button>
      {!canAdd && <span style={NOTE}>At most {PRICING_LIMITS.finalSteps} final steps.</span>}
      {!hasFloor && (
        <span style={NOTE}>
          Without <em>Never below Minimum</em> a price can end under the platform&apos;s minimum.
        </span>
      )}
    </>
  );
}

/** Every final step, each with its menu, and *+ Add final step* — the Tree view's side panel. */
export function PricingFinalSteps({ doc, onChange }: { doc: PricingStrategyDoc; onChange: Change }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
      {doc.final.length === 0 && <p style={{ ...NOTE, fontSize: "0.8125rem" }}>{NO_FINAL_STEP}</p>}
      {doc.final.map((step, index) => (
        <div key={step.id} style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <FinalStepTokens step={step} onChange={onChange} />
          <FinalStepMenu doc={doc} index={index} onChange={onChange} />
        </div>
      ))}
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.375rem 0.75rem" }}>
        <FinalStepsFooter doc={doc} onChange={onChange} />
      </div>
    </div>
  );
}
