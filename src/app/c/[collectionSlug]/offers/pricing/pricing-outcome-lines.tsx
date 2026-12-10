"use client";

import { Icon } from "@/app/icons";
import type { PricingStrategyDoc } from "@/lib/pricing-strategy";
import { pricingOutcomeLines } from "@/lib/pricing-strategy-list";
import type { PricingTrace } from "@/lib/pricing-strategy-trace";

// A strategy that is not a rule list (#2952; ADR-0085): one of its questions leads to another
// question, which a list of *if … → price* lines cannot say. It is read here instead, one line per
// way through it, and the live test still marks the line that decides. It is edited in the Tree view
// (#2954), which this points to.

export function PricingOutcomeLines({
  doc,
  trace,
  onOpenTree,
}: {
  doc: PricingStrategyDoc;
  trace: PricingTrace | null;
  onOpenTree: () => void;
}) {
  const lines = pricingOutcomeLines(doc);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      <p
        style={{
          margin: 0,
          padding: "0.625rem 0.75rem",
          borderRadius: "0.5rem",
          border: "1px solid var(--color-info-border)",
          background: "var(--color-info-soft)",
          color: "var(--color-info)",
          fontSize: "0.8125rem",
        }}
      >
        This strategy branches: one of its questions leads to another question, so it is not a rule list. It reads
        here as one line per outcome.{" "}
        <button
          type="button"
          onClick={onOpenTree}
          style={{
            padding: 0,
            border: "none",
            background: "none",
            color: "inherit",
            fontSize: "inherit",
            fontWeight: 600,
            textDecoration: "underline",
            cursor: "pointer",
          }}
        >
          Edit it in the Tree view
        </button>
      </p>
      {lines.map((line, index) => {
        const decides = trace !== null && trace.result.kind !== "skip" && trace.decidedBy === line.leaf.id;
        return (
          <div
            key={line.leaf.id}
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: "0.625rem",
              padding: "0.5rem 0.75rem",
              borderRadius: "0.5rem",
              border: `1px solid var(${decides ? "--color-success-border" : "--color-border"})`,
              background: `var(${decides ? "--color-success-soft" : "--color-bg-elevated"})`,
              fontSize: "0.8125rem",
              color: "var(--color-text-secondary)",
            }}
          >
            <span style={{ fontWeight: 600, color: "var(--color-text-muted)", fontVariantNumeric: "tabular-nums" }}>
              {index + 1}
            </span>
            <span style={{ flex: "1 1 0", minWidth: 0 }}>
              {line.conditions.length > 0 ? line.conditions.join(", ") : "Every offer"}{" "}
              <Icon name="next" size="xs" style={{ margin: "0 0.25rem" }} />{" "}
              <strong style={{ color: "var(--color-text-primary)" }}>{line.result}</strong>
            </span>
            {decides && (
              <span style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--color-success)", whiteSpace: "nowrap" }}>
                decides
                {trace.result.kind === "price" ? ` · ${trace.result.price}` : ""}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
