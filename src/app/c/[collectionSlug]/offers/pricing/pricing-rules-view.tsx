"use client";

import type { ReactNode } from "react";
import { Icon } from "@/app/icons";
import {
  DragGrip,
  dragStyle,
  InsertionLine,
  showLineAt,
  useReorderList,
} from "@/app/c/[collectionSlug]/shared/reorder-list";
import { RowActionsMenu } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import {
  COLNECT_QUESTIONS,
  COLNECT_QUESTION_LABEL,
  COMPARE_OPS,
  COMPARE_OP_LABEL,
  OFFER_QUESTIONS,
  OFFER_QUESTION_LABEL,
  PRICING_FIGURES,
  PRICING_FIGURE_LABEL,
  PRICING_LIMITS,
  type PriceRecipe,
  type PricingLeafNode,
  type PricingStrategyDoc,
} from "@/lib/pricing-strategy";
import {
  addPricingQuestion,
  addPricingRule,
  canAddPricingQuestionBlock,
  movePricingRule,
  removePricingQuestion,
  removePricingRule,
  setPricingLeafType,
  setPricingPrice,
  setPricingQuestion,
} from "@/lib/pricing-strategy-edit";
import type { PricingRule, PricingRuleList } from "@/lib/pricing-strategy-list";
import type { PricingTrace } from "@/lib/pricing-strategy-trace";
import { RemoveToken } from "./pricing-controls";
import {
  FinalStepMenu,
  FinalStepsFooter,
  FinalStepTokens,
  NO_FINAL_STEP,
} from "./pricing-final-steps";
import { PricingLeafEditor } from "./pricing-leaf-editor";
import { PricingQuestionEditor } from "./pricing-question-editor";
import {
  CAP,
  KEYWORD,
  LINK_BUTTON,
  TOKEN_HEIGHT,
  TOKEN_LINE,
} from "./pricing-styles";

// A strategy as its rule list (#2952): *if … → price*, tried from the top, the first that matches
// deciding, then *otherwise*, then the strategy's final steps (#3033). The list is a view of the
// strategy's decision tree (ADR-0085), so every edit here is an edit of that tree.

type Change = (change: (doc: PricingStrategyDoc) => PricingStrategyDoc) => void;

/** What the live test says of one line of the list. */
type Verdict =
  | { tone: "decides"; text: string }
  | { tone: "stuck"; text: string }
  | null;

/** The verdict on one line: the leaf that priced or kept the tested offer, or — for an offer the
 *  strategy skips — the rule whose question had no answer, or whose price had no figure to start from. */
function verdictOf(
  trace: PricingTrace | null,
  rule: { id?: string; leafId: string },
): Verdict {
  if (!trace) return null;
  if (trace.result.kind === "skip") {
    if (rule.id !== undefined && trace.decidedBy === rule.id)
      return { tone: "stuck", text: "cannot tell" };
    return trace.decidedBy === rule.leafId
      ? { tone: "stuck", text: "cannot price" }
      : null;
  }
  if (trace.decidedBy !== rule.leafId) return null;
  return {
    tone: "decides",
    text:
      trace.result.kind === "price"
        ? `decides · ${trace.result.price}`
        : "decides · left as it is",
  };
}

const ROW: React.CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: "0.625rem",
  padding: "0.625rem 0.75rem",
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
  background: "var(--color-bg-elevated)",
};

const DECIDES_ROW: React.CSSProperties = {
  border: "1px solid var(--color-success-border)",
  background: "var(--color-success-soft)",
};

const STUCK_ROW: React.CSSProperties = {
  border: "1px solid var(--color-warning-border)",
  background: "var(--color-warning-soft)",
};

/** The rule rows and the *Otherwise* row share one set of columns — grip, number, the rule's
 *  body, the verdict badge, the menu — so a badge on one row does not narrow that row's body, and
 *  every row's action starts in one column (#3031). */
const RULE_GRID: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "auto auto minmax(0, 1fr) auto auto",
  rowGap: "0.5rem",
};

/** A row, or a rule's wrapper, laid on {@link RULE_GRID}'s columns. */
const SPAN_GRID: React.CSSProperties = {
  gridColumn: "1 / -1",
  display: "grid",
  gridTemplateColumns: "subgrid",
};

/** A cell as tall as a token, so a row's fixed parts line up with its first line of dropdowns. */
const LEAD: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  height: TOKEN_HEIGHT,
  flexShrink: 0,
};

const NUMBER: React.CSSProperties = {
  ...LEAD,
  justifyContent: "center",
  minWidth: "1.5rem",
  fontSize: "0.8125rem",
  fontWeight: 600,
  color: "var(--color-text-muted)",
  fontVariantNumeric: "tabular-nums",
};

/** The grip's column, kept on the lines that cannot be dragged so every line starts at one edge. */
const GRIP_WIDTH = "1.375rem";

/** The verdict badge's cell, kept (empty) on a row without one so the columns stay in place. */
function VerdictBadge({ verdict }: { verdict: Verdict }) {
  if (!verdict) return <span />;
  const token = verdict.tone === "decides" ? "success" : "warning";
  return (
    <span
      style={{
        ...LEAD,
        padding: "0 0.5rem",
        borderRadius: "999px",
        background: "var(--color-bg-elevated)",
        border: `1px solid var(--color-${token}-border)`,
        color: `var(--color-${token})`,
        fontSize: "0.75rem",
        fontWeight: 600,
        whiteSpace: "nowrap",
        fontVariantNumeric: "tabular-nums",
        justifySelf: "end",
      }}
    >
      {verdict.text}
    </span>
  );
}

function rowStyle(verdict: Verdict): React.CSSProperties {
  const row = { ...ROW, ...SPAN_GRID };
  if (!verdict) return row;
  return { ...row, ...(verdict.tone === "decides" ? DECIDES_ROW : STUCK_ROW) };
}

/** A rule's two halves — what it asks and what it does — side by side, the second under the first
 *  where the pane is too narrow for both. */
function RuleBody({ asks, does }: { asks: ReactNode; does: ReactNode }) {
  return (
    <div
      style={{
        minWidth: 0,
        display: "flex",
        flexWrap: "wrap",
        alignItems: "flex-start",
        gap: "0.5rem 0.75rem",
      }}
    >
      <div style={{ flex: "1.3 1 19rem", minWidth: 0 }}>{asks}</div>
      <div
        style={{
          flex: "1 1 15rem",
          minWidth: 0,
          display: "flex",
          alignItems: "flex-start",
          gap: "0.5rem",
        }}
      >
        <span style={{ ...LEAD, color: "var(--color-text-muted)" }}>
          <Icon name="next" size="sm" />
        </span>
        <div style={{ minWidth: 0 }}>{does}</div>
      </div>
    </div>
  );
}

/** A question block's questions, each a line of dropdowns, joined by *and* — a rule's in this list,
 *  and the selected block's in the Tree view's side panel (#2954). */
export function RuleQuestions({
  rule,
  onChange,
}: {
  rule: Pick<PricingRule, "id" | "all">;
  onChange: Change;
}) {
  const full = rule.all.length >= PRICING_LIMITS.testsPerQuestion;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
      {rule.all.map((test, index) => (
        // A rule's questions have no ids of their own, and they are edited in place rather than
        // reordered, so their position is their key.
        <div key={index} style={TOKEN_LINE}>
          <span style={{ ...KEYWORD, minWidth: "1.5rem" }}>
            {index === 0 ? "If" : "and"}
          </span>
          <PricingQuestionEditor
            test={test}
            onChange={(next) =>
              onChange((doc) => setPricingQuestion(doc, rule.id, index, next))
            }
          />
          {rule.all.length > 1 && (
            <RemoveToken
              label="Remove this question"
              onRemove={() =>
                onChange((doc) => removePricingQuestion(doc, rule.id, index))
              }
            />
          )}
          {index === rule.all.length - 1 && !full && (
            <button
              type="button"
              onClick={() =>
                onChange((doc) => addPricingQuestion(doc, rule.id))
              }
              style={LINK_BUTTON}
            >
              + and
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/** What a way through the strategy ends in — a price or *leave the offer as it is* — as its controls. */
export function LeafEditor({
  leaf,
  onChange,
}: {
  leaf: PricingLeafNode;
  onChange: Change;
}) {
  return (
    <PricingLeafEditor
      leaf={leaf}
      onType={(type) =>
        onChange((doc) => setPricingLeafType(doc, leaf.id, type))
      }
      onPrice={(change: (price: PriceRecipe) => PriceRecipe) =>
        onChange((doc) => setPricingPrice(doc, leaf.id, change))
      }
    />
  );
}

export function PricingRulesView({
  doc,
  list,
  trace,
  onChange,
}: {
  doc: PricingStrategyDoc;
  list: PricingRuleList;
  /** How the strategy prices the offer under test, to mark the line that decides it. */
  trace: PricingTrace | null;
  onChange: Change;
}) {
  const drag = useReorderList(
    list.rules.length > 1,
    (from, to) => onChange((current) => movePricingRule(current, from, to)),
    { handleOnly: true },
  );
  const canAdd = canAddPricingQuestionBlock(doc);
  const otherwiseVerdict = verdictOf(trace, { leafId: list.otherwise.id });
  // A final step the tested offer's price could not get past (#3033).
  const stuckStep =
    trace?.outcome.kind === "skip" && trace.outcome.leafId !== undefined
      ? trace.outcome.nodeId
      : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      <div {...(drag?.containerProps ?? {})} style={RULE_GRID}>
        {list.rules.map((rule, index) => {
          const verdict = verdictOf(trace, {
            id: rule.id,
            leafId: rule.then.id,
          });
          return (
            <div key={rule.id} style={SPAN_GRID}>
              {showLineAt(drag, index) && (
                <div style={{ gridColumn: "1 / -1" }}>
                  <InsertionLine />
                </div>
              )}
              <div
                {...(drag?.itemProps(index) ?? {})}
                style={{ ...rowStyle(verdict), ...dragStyle(drag, index) }}
              >
                <span
                  style={{ ...LEAD, width: GRIP_WIDTH }}
                  {...(drag?.handleProps(index) ?? {})}
                >
                  {drag && <DragGrip label="Drag to change the order" />}
                </span>
                <span style={NUMBER}>{index + 1}</span>
                <RuleBody
                  asks={<RuleQuestions rule={rule} onChange={onChange} />}
                  does={<LeafEditor leaf={rule.then} onChange={onChange} />}
                />
                <VerdictBadge verdict={verdict} />
                <span style={LEAD}>
                  <RowActionsMenu
                    ariaLabel={`Rule ${index + 1} actions`}
                    actions={[
                      {
                        key: "up",
                        label: "Move up",
                        disabled: index === 0,
                        onSelect: () =>
                          onChange((current) =>
                            movePricingRule(current, index, index - 1),
                          ),
                      },
                      {
                        key: "down",
                        label: "Move down",
                        disabled: index === list.rules.length - 1,
                        onSelect: () =>
                          onChange((current) =>
                            movePricingRule(current, index, index + 1),
                          ),
                      },
                      {
                        key: "delete",
                        label: "Delete rule",
                        icon: "delete",
                        danger: true,
                        separatorBefore: true,
                        onSelect: () =>
                          onChange((current) =>
                            removePricingRule(current, rule.id),
                          ),
                      },
                    ]}
                  />
                </span>
              </div>
            </div>
          );
        })}
        {showLineAt(drag, list.rules.length) && (
          <div style={{ gridColumn: "1 / -1" }}>
            <InsertionLine />
          </div>
        )}

        <div style={rowStyle(otherwiseVerdict)}>
          <span style={{ ...LEAD, width: GRIP_WIDTH }} />
          <span style={NUMBER}>{list.rules.length + 1}</span>
          <RuleBody
            asks={
              <span style={{ ...LEAD, ...KEYWORD }}>
                {list.rules.length > 0 ? "Otherwise" : "Every offer"}
              </span>
            }
            does={<LeafEditor leaf={list.otherwise} onChange={onChange} />}
          />
          <VerdictBadge verdict={otherwiseVerdict} />
          <span />
        </div>

        {/* The strategy's final steps (#3033), one row each on the same columns. */}
        {(doc.final.length > 0 ? doc.final : [null]).map((step, index) => (
          <div
            key={step?.id ?? "none"}
            style={{
              ...ROW,
              ...SPAN_GRID,
              ...(step !== null && step.id === stuckStep
                ? STUCK_ROW
                : { background: "var(--color-bg-subtle)" }),
            }}
          >
            <span style={{ ...LEAD, width: GRIP_WIDTH }} />
            <span style={NUMBER} />
            <RuleBody
              asks={
                <span style={{ ...LEAD, ...KEYWORD }}>
                  {index === 0 ? "Finally" : "Then"}
                </span>
              }
              does={
                step ? (
                  <FinalStepTokens step={step} onChange={onChange} />
                ) : (
                  <span
                    style={{
                      ...LEAD,
                      fontSize: "0.8125rem",
                      color: "var(--color-text-secondary)",
                    }}
                  >
                    {NO_FINAL_STEP}
                  </span>
                )
              }
            />
            <VerdictBadge
              verdict={
                step !== null && step.id === stuckStep
                  ? { tone: "stuck", text: "cannot keep" }
                  : null
              }
            />
            <span style={LEAD}>
              {step && (
                <FinalStepMenu doc={doc} index={index} onChange={onChange} />
              )}
            </span>
          </div>
        ))}
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "0.375rem 0.75rem",
          marginTop: "0.25rem",
        }}
      >
        <button
          type="button"
          disabled={!canAdd}
          onClick={() => onChange((current) => addPricingRule(current))}
          style={{
            ...LINK_BUTTON,
            ...(canAdd
              ? {}
              : { color: "var(--color-text-muted)", cursor: "not-allowed" }),
          }}
        >
          + Add rule
        </button>
        {!canAdd && (
          <span
            style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}
          >
            A strategy holds at most {PRICING_LIMITS.questions} rules.
          </span>
        )}
        <FinalStepsFooter doc={doc} onChange={onChange} />
      </div>
    </div>
  );
}

const LEGEND_LINE: React.CSSProperties = {
  margin: "0.25rem 0 0",
  fontSize: "0.75rem",
  lineHeight: 1.5,
  color: "var(--color-text-secondary)",
};

function LegendLine({
  about,
  children,
}: {
  about: string;
  children: ReactNode;
}) {
  return (
    <p style={LEGEND_LINE}>
      <strong style={{ color: "var(--color-text-primary)" }}>{about}</strong>{" "}
      {children}
    </p>
  );
}

function listed(words: readonly string[]): string {
  return words.join(" · ");
}

/** What a rule can be made of, under the list — the dropdowns' contents read at a glance. */
export function PricingRulesLegend() {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(18rem, 1fr))",
        gap: "1rem 2rem",
        marginTop: "1.25rem",
        paddingTop: "1rem",
        borderTop: "1px solid var(--color-border)",
      }}
    >
      <div>
        <p style={CAP}>What a rule can ask</p>
        <LegendLine about="Colnect market">
          {listed(COLNECT_QUESTIONS.map((q) => COLNECT_QUESTION_LABEL[q]))}
        </LegendLine>
        <LegendLine about="A figure, compared">
          {listed(COMPARE_OPS.map((op) => COMPARE_OP_LABEL[op]))} another figure
          or an amount
        </LegendLine>
        <LegendLine about="A figure, on its own">
          is known · is missing
        </LegendLine>
        <LegendLine about="The offer">
          {listed(OFFER_QUESTIONS.map((q) => OFFER_QUESTION_LABEL[q]))}
        </LegendLine>
        <LegendLine about="+ and">
          joins several questions in one rule
        </LegendLine>
      </div>
      <div>
        <p style={CAP}>What a price is built from</p>
        <LegendLine about="A figure">
          {listed(
            PRICING_FIGURES.map((figure) => PRICING_FIGURE_LABEL[figure]),
          )}
        </LegendLine>
        <LegendLine about="Changed by">
          minus or plus an amount · minus or plus a percentage · times a
          percentage
        </LegendLine>
        <LegendLine about="Limits">
          not above a figure · not below a figure
        </LegendLine>
        <LegendLine about="Or">leave the offer as it is</LegendLine>
        <LegendLine about="Finally">never below · never above a figure — run in order on every price a rule built</LegendLine>
      </div>
    </div>
  );
}
