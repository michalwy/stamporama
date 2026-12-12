"use client";

import {
  OFFER_QUESTIONS,
  OFFER_QUESTION_LABEL,
  PRICING_FIGURES,
  PRICING_FIGURE_LABEL,
  type PricingFigure,
  type PricingTest,
} from "@/lib/pricing-strategy";
import {
  COLNECT_ASKED,
  COLNECT_ASKED_LABEL,
  colnectAsked,
  compareRightFigures,
  figureQuestion,
  FIGURE_QUESTIONS,
  FIGURE_QUESTION_LABEL,
  QUESTION_SUBJECT_LABEL,
  questionSubject,
  typedDecimal,
  typedOutlierPercent,
  withColnectAsked,
  withFigureQuestion,
  withQuestionSubject,
  type ColnectAsked,
  type FigureQuestion,
  type QuestionSubject,
} from "@/lib/pricing-strategy-edit";
import { DecimalField, TokenSelect } from "./pricing-controls";

// One question of a rule, as the dropdowns that make its sentence (#2952): what it is about, what is
// asked of that, and — for a comparison — what it is compared with. Every change goes through
// `pricing-strategy-edit.ts`, which keeps what still makes sense when a dropdown is turned.

/** The value the right-hand dropdown holds for *an amount typed here* rather than a figure. */
const AMOUNT = "amount";

/** What a comparison is set against when its right side is switched to a typed amount. */
const FIRST_AMOUNT = "1.00";

const SUBJECT_GROUPS = [
  { label: "Colnect", choices: [{ value: "colnect" as QuestionSubject, label: QUESTION_SUBJECT_LABEL.colnect }] },
  {
    label: "A figure",
    choices: PRICING_FIGURES.map((figure) => ({ value: figure as QuestionSubject, label: PRICING_FIGURE_LABEL[figure] })),
  },
  { label: "The offer", choices: [{ value: "offer" as QuestionSubject, label: QUESTION_SUBJECT_LABEL.offer }] },
];

export function PricingQuestionEditor({
  test,
  onChange,
}: {
  test: PricingTest;
  onChange: (test: PricingTest) => void;
}) {
  const subject = questionSubject(test);
  return (
    <>
      <TokenSelect
        label="What the question is about"
        value={subject}
        onChange={(next) => onChange(withQuestionSubject(test, next))}
        groups={SUBJECT_GROUPS}
        figure={subject !== "colnect" && subject !== "offer"}
      />
      {(test.kind === "colnect" || test.kind === "outlier" || test.kind === "set-like") && (
        <TokenSelect<ColnectAsked>
          label="What is asked of the Colnect market"
          value={colnectAsked(test) ?? "no-offers"}
          onChange={(asked) => onChange(withColnectAsked(test, asked))}
          choices={COLNECT_ASKED.map((q) => ({ value: q, label: COLNECT_ASKED_LABEL[q] }))}
        />
      )}
      {test.kind === "outlier" && (
        // The lowest is an outlier below this share of the median of the other offers (#3039).
        <>
          <span style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>below</span>
          <DecimalField
            label="The share of the other offers' median the lowest is an outlier below"
            kind="number"
            value={test.percent}
            parse={(text) => typedOutlierPercent(text) ?? undefined}
            onCommit={(percent) => onChange({ kind: "outlier", percent })}
          />
          <span style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>% of the others’ median</span>
        </>
      )}
      {test.kind === "offer" && (
        <TokenSelect
          label="What is asked of the offer"
          value={test.is}
          onChange={(is) => onChange({ kind: "offer", is })}
          choices={OFFER_QUESTIONS.map((q) => ({ value: q, label: OFFER_QUESTION_LABEL[q] }))}
        />
      )}
      {(test.kind === "compare" || test.kind === "known") && (
        <TokenSelect<FigureQuestion>
          label="What is asked of the figure"
          value={figureQuestion(test) ?? "above"}
          onChange={(asked) => onChange(withFigureQuestion(test, asked))}
          groups={[
            {
              label: "Compared with",
              choices: FIGURE_QUESTIONS.filter((q) => q !== "known" && q !== "missing").map((q) => ({
                value: q,
                label: FIGURE_QUESTION_LABEL[q],
              })),
            },
            {
              label: "On its own",
              choices: (["known", "missing"] as const).map((q) => ({ value: q, label: FIGURE_QUESTION_LABEL[q] })),
            },
          ]}
        />
      )}
      {test.kind === "compare" && (
        <>
          <TokenSelect<PricingFigure | typeof AMOUNT>
            label="What it is compared with"
            value={"figure" in test.right ? test.right.figure : AMOUNT}
            onChange={(right) =>
              onChange({
                ...test,
                right:
                  right === AMOUNT
                    ? { amount: "amount" in test.right ? test.right.amount : FIRST_AMOUNT }
                    : { figure: right },
              })
            }
            groups={[
              {
                label: "A figure",
                choices: compareRightFigures(test.left).map((figure) => ({
                  value: figure,
                  label: PRICING_FIGURE_LABEL[figure],
                })),
              },
              { label: "A number", choices: [{ value: AMOUNT, label: "an amount…" }] },
            ]}
            figure={"figure" in test.right}
          />
          {"amount" in test.right && (
            <DecimalField
              label="The amount it is compared with"
              kind="amount"
              value={test.right.amount}
              parse={(text) => typedDecimal(text) ?? undefined}
              onCommit={(amount) => onChange({ ...test, right: { amount } })}
            />
          )}
        </>
      )}
    </>
  );
}
