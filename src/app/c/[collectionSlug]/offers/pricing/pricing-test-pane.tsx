"use client";

import { useState, useTransition } from "react";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import {
  COLNECT_FIGURES,
  PRICING_FIGURES,
  PRICING_FIGURE_LABEL,
  type ColnectPricingState,
  type PricingFigure,
} from "@/lib/pricing-strategy";
import type { PricingTrace, PricingTraceQuestion } from "@/lib/pricing-strategy-trace";
import {
  canTypeColnectFigures,
  COLNECT_STATES,
  COLNECT_STATE_LABEL,
  hasWhatIf,
  NO_WHAT_IF,
  typedFigure,
} from "@/lib/pricing-what-if";
import { DecimalField, TokenSelect } from "./pricing-controls";
import { CAP, LINK_BUTTON, TOKEN_INPUT, TOKEN_SELECT } from "./pricing-styles";
import { MADE_UP_OFFER, type PricingTest } from "./use-pricing-strategies";

// *Test on an offer* (#2952): the strategy in the editor run on one real offer — or a made-up one —
// with every step said, and re-run on each change of a rule. Its figures can be typed over to try
// *what if*; nothing typed here reaches the offer.

const OFFER_KINDS = [
  { value: "single" as const, label: "a single stamp" },
  { value: "set" as const, label: "a set" },
];

const ANSWER_COLOR: Record<PricingTraceQuestion["answer"], string> = {
  yes: "var(--color-success)",
  no: "var(--color-text-muted)",
  unknown: "var(--color-warning)",
};

const FACT_ROW: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  gap: "0.5rem",
  minHeight: "2rem",
};

const FACT_LABEL: React.CSSProperties = { fontSize: "0.8125rem", color: "var(--color-text-secondary)", minWidth: 0 };

const NOTE: React.CSSProperties = { margin: 0, fontSize: "0.75rem", lineHeight: 1.5, color: "var(--color-text-muted)" };

/** An offer in the dropdown: its number, then as much of its title as fits. */
function offerLabel(offer: { offerNo: number; title: string }): string {
  const title = offer.title.length > 48 ? `${offer.title.slice(0, 47)}…` : offer.title;
  return `#${offer.offerNo} · ${title}`;
}

export function PricingTestPane({ test, trace }: { test: PricingTest; trace: PricingTrace | null }) {
  const { offer, whatIf, setWhatIf, ownFacts, facts } = test;
  const colnectTypable = canTypeColnectFigures(whatIf);

  function typeFigure(figure: PricingFigure, value: string | null) {
    setWhatIf({ ...whatIf, figures: { ...whatIf.figures, [figure]: value } });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
      <p style={CAP}>Test on an offer</p>

      <select
        aria-label="The offer the strategy is tested on"
        value={test.picked}
        disabled={test.loading}
        onChange={(e) => test.pick(e.currentTarget.value)}
        style={{ ...TOKEN_SELECT, width: "100%", height: "2rem" }}
      >
        {test.offers.map((o) => (
          <option key={o.offerId} value={o.offerId}>
            {offerLabel(o)}
          </option>
        ))}
        <option value={MADE_UP_OFFER}>A made-up offer</option>
      </select>
      <FindOffer find={test.find} />

      <div>
        {PRICING_FIGURES.map((figure) => {
          const own = ownFacts.figures[figure];
          const typedOver = figure in whatIf.figures;
          const locked = COLNECT_FIGURES.includes(figure) && !colnectTypable;
          return (
            <div key={figure} style={FACT_ROW}>
              <span style={FACT_LABEL}>
                {PRICING_FIGURE_LABEL[figure]}
                {typedOver && (
                  <span style={{ color: "var(--color-text-muted)" }}> · the offer has {own ?? "none"}</span>
                )}
              </span>
              <DecimalField<string | null>
                label={`${PRICING_FIGURE_LABEL[figure]} to test with`}
                kind="amount"
                value={facts.figures[figure]}
                parse={typedFigure}
                onCommit={(value) => typeFigure(figure, value)}
                placeholder="none"
                width="5.5rem"
                disabled={locked}
              />
            </div>
          );
        })}
        <div style={FACT_ROW}>
          <span style={FACT_LABEL}>Colnect market</span>
          <TokenSelect<ColnectPricingState>
            label="The Colnect market to test with"
            value={facts.colnect}
            onChange={(colnect) => setWhatIf({ ...whatIf, colnect })}
            choices={COLNECT_STATES.map((state) => ({ value: state, label: COLNECT_STATE_LABEL[state] }))}
          />
        </div>
        <div style={FACT_ROW}>
          <span style={FACT_LABEL}>The offer is</span>
          <TokenSelect
            label="What kind of offer to test with"
            value={facts.isSet ? "set" : "single"}
            onChange={(kind) => setWhatIf({ ...whatIf, isSet: kind === "set" })}
            choices={OFFER_KINDS}
          />
        </div>
      </div>
      <p style={NOTE}>
        Type over a figure to try “what if”. The offer itself is not changed.
        {hasWhatIf(whatIf) && (
          <>
            {" "}
            <button type="button" onClick={() => setWhatIf(NO_WHAT_IF)} style={{ ...LINK_BUTTON, fontSize: "0.75rem" }}>
              Back to the offer’s own figures
            </button>
          </>
        )}
      </p>

      {trace && <Trace trace={trace} currency={offer?.currency ?? null} />}
    </div>
  );
}

/** Bring an offer in by its number: the dropdown holds only the first few of the Listing screen. */
function FindOffer({ find }: { find: (offerNo: number) => Promise<string | null> }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const offerNo = /^\d{1,9}$/.test(text.trim()) ? Number(text.trim()) : null;

  function run() {
    if (offerNo === null || isPending) return;
    startTransition(async () => {
      const failed = await find(offerNo);
      setProblem(failed);
      if (failed === null) setText("");
    });
  }

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "0.375rem" }}>
        <NumericInput
          kind="number"
          inputMode="numeric"
          aria-label="Offer number to test on"
          placeholder="Another offer, by number"
          value={text}
          onChange={(e) => {
            setText(e.currentTarget.value);
            setProblem(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") run();
          }}
          style={{ ...TOKEN_INPUT, flex: "1 1 0", minWidth: 0, width: "auto", height: "2rem", textAlign: "left" }}
        />
        <button
          type="button"
          onClick={run}
          disabled={offerNo === null || isPending}
          style={{
            ...TOKEN_SELECT,
            height: "2rem",
            padding: "0 0.75rem",
            fontWeight: 500,
            cursor: offerNo === null || isPending ? "not-allowed" : "pointer",
            opacity: offerNo === null || isPending ? 0.6 : 1,
          }}
        >
          {isPending ? "Looking…" : "Test it"}
        </button>
      </div>
      {problem && <p style={{ ...NOTE, marginTop: "0.25rem", color: "var(--color-error)" }}>{problem}</p>}
    </div>
  );
}

const STEP: React.CSSProperties = { margin: 0, fontSize: "0.8125rem", lineHeight: 1.5, color: "var(--color-text-secondary)" };

function Trace({ trace, currency }: { trace: PricingTrace; currency: string | null }) {
  const { result } = trace;
  const token = result.kind === "price" ? "success" : result.kind === "keep" ? "info" : "warning";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem", borderTop: "1px solid var(--color-border)", paddingTop: "0.75rem" }}>
      <p style={CAP}>How the price is reached</p>
      {trace.questions.map((question) => (
        <p key={question.nodeId} style={STEP}>
          <span style={{ color: ANSWER_COLOR[question.answer], fontWeight: 600 }}>
            {question.number !== null ? `${question.number}. ` : ""}
          </span>
          {question.text}
        </p>
      ))}
      {trace.built && <p style={{ ...STEP, color: "var(--color-text-primary)", fontWeight: 600 }}>{trace.built}</p>}
      {trace.finals.map((line, index) => (
        // A final step's line says what it did to this price; steps have no order of their own here.
        <p key={index} style={STEP}>
          {line}
        </p>
      ))}
      {trace.belowMinimum && <p style={{ ...STEP, color: "var(--color-warning)", fontWeight: 600 }}>{trace.belowMinimum}</p>}
      <div
        style={{
          marginTop: "0.375rem",
          padding: "0.625rem 0.75rem",
          borderRadius: "0.5rem",
          border: `1px solid var(--color-${token}-border)`,
          background: `var(--color-${token}-soft)`,
        }}
      >
        {result.kind === "price" && (
          <p style={{ margin: 0, display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "0.75rem" }}>
            <span style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>New price</span>
            <span style={{ fontSize: "1.125rem", fontWeight: 700, color: "var(--color-success)", fontVariantNumeric: "tabular-nums" }}>
              {result.price}
              {currency ? ` ${currency}` : ""}
            </span>
          </p>
        )}
        {result.kind === "keep" && (
          <p style={{ margin: 0, fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-info)" }}>
            The offer is left as it is
          </p>
        )}
        {result.kind === "skip" && (
          <>
            <p style={{ margin: 0, fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-warning)" }}>
              The offer is skipped
            </p>
            <p style={{ ...STEP, marginTop: "0.125rem" }}>{result.reason}</p>
          </>
        )}
      </div>
    </div>
  );
}
