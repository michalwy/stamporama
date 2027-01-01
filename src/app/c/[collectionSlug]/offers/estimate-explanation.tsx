"use client";

import { explainEstimate, type EstimateExplanationInput } from "@/lib/offer-price-table";

/** How wide the hover may grow: a panel of labelled lines, not a sentence. */
export const ESTIMATE_EXPLANATION_WIDTH = "22rem";

const toned = (warn: boolean) => (warn ? "var(--color-warning)" : undefined);

/**
 * The hover on **Estimated** (#3773): what the figure is, then its facts one to a line, then what the
 * collector should know about it, each a short sentence of its own. One panel for every offer surface,
 * the Listing row, the price table and the listing kit, so they cannot explain one figure differently.
 */
export function EstimateExplanation(props: EstimateExplanationInput) {
  const { lead, facts, notes } = explainEstimate(props);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", textAlign: "left", whiteSpace: "normal" }}>
      <span>{lead}</span>
      {facts.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", columnGap: "1rem", rowGap: "0.2rem" }}>
          {facts.map((fact) => (
            <div key={fact.label} style={{ display: "contents" }}>
              <span style={{ color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>{fact.label}</span>
              <span style={{ fontWeight: 600 }}>{fact.value}</span>
            </div>
          ))}
        </div>
      )}
      {notes.map((note) => (
        <span key={note.text} style={{ color: toned(note.warn) }}>
          {note.text}
        </span>
      ))}
    </div>
  );
}
