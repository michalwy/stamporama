"use client";

import type { CSSProperties } from "react";
import { Icon } from "@/app/icons";
import { formControl } from "@/app/control-style";
import type { CertificateStatusData } from "@/lib/certificate-statuses";
import type { LadderStep } from "@/lib/collecting-goal-certificate-rules";
import type { GoalDraftStep } from "@/lib/collecting-goal-draft";
import { generatedAmount, roundAmount } from "@/lib/decimal-input";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";

// A certificate ladder (#3125, #3171) — edited as rows of *from this value, any of these statuses*,
// or shown read-only as a table. One editor for both places a ladder is written: a goal's own
// requirements in the Edit goal dialog and a certificate requirement set in Settings.

const INPUT: CSSProperties = {
  ...formControl,
  padding: "0.5rem 0.75rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
  width: "8rem",
};

const ROW_BOX: CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: "0.375rem",
  padding: "0.5rem 0.625rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.375rem",
  background: "var(--color-bg-elevated)",
  flexShrink: 0,
};

const CHECK_LABEL: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const MUTED: CSSProperties = { fontSize: "0.8125rem", color: "var(--color-text-muted)" };

const TH: CSSProperties = {
  textAlign: "left",
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--color-text-muted)",
  padding: "0 0.5rem 0.375rem",
  borderBottom: "1px solid var(--color-border)",
};

const TD: CSSProperties = {
  padding: "0.5rem",
  borderBottom: "1px solid var(--color-border)",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  verticalAlign: "top",
};

let stepSeq = 0;
/** A blank row for *+ Add requirement* — its key is never stored. */
export function blankLadderStep(): GoalDraftStep {
  stepSeq += 1;
  return { key: `step-new-${stepSeq}`, minValue: "", certificateStatusIds: [] };
}

/** The rows of a ladder as editable boxes; the caller places them and adds rows. */
export function CertificateLadderRows({
  steps,
  onChange,
  statuses,
  baseCurrency,
}: {
  steps: GoalDraftStep[];
  onChange: (steps: GoalDraftStep[]) => void;
  statuses: readonly CertificateStatusData[];
  baseCurrency: string;
}) {
  function setStep(key: string, change: Partial<GoalDraftStep>) {
    onChange(steps.map((s) => (s.key === key ? { ...s, ...change } : s)));
  }
  return (
    <>
      {steps.map((step) => (
        <div key={step.key} style={ROW_BOX}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={{ fontSize: "0.875rem" }}>From</span>
            <NumericInput
              kind="amount"
              aria-label="From value"
              value={step.minValue}
              onChange={(e) => setStep(step.key, { minValue: e.currentTarget.value })}
              placeholder="0.00"
              style={INPUT}
            />
            <span style={{ fontSize: "0.875rem" }}>{baseCurrency}</span>
            <span style={{ flex: 1 }} />
            <button
              type="button"
              aria-label="Remove this requirement"
              onClick={() => onChange(steps.filter((s) => s.key !== step.key))}
              style={{
                border: "none",
                background: "transparent",
                padding: 0,
                cursor: "pointer",
                color: "var(--color-text-muted)",
                display: "inline-flex",
              }}
            >
              <Icon name="delete" size="sm" />
            </button>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem 1rem" }}>
            {statuses.length === 0 && <span style={MUTED}>The collection has no certificate statuses yet.</span>}
            {statuses.map((status) => (
              <label key={status.id} style={CHECK_LABEL}>
                <input
                  type="checkbox"
                  checked={step.certificateStatusIds.includes(status.id)}
                  onChange={(e) =>
                    setStep(step.key, {
                      certificateStatusIds: e.target.checked
                        ? [...step.certificateStatusIds, status.id]
                        : step.certificateStatusIds.filter((id) => id !== status.id),
                    })
                  }
                />
                {status.name}
              </label>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

/** A ladder read-only: from which value, which statuses. */
export function CertificateLadderTable({
  ladder,
  statusName,
  baseCurrency,
}: {
  ladder: readonly LadderStep[];
  statusName: (id: string) => string;
  baseCurrency: string;
}) {
  if (ladder.length === 0) return <span style={MUTED}>No certificate asked for.</span>;
  return (
    <table style={{ width: "100%", borderCollapse: "collapse" }}>
      <thead>
        <tr>
          <th style={TH}>From catalogue value</th>
          <th style={TH}>A copy needs one of</th>
        </tr>
      </thead>
      <tbody>
        {ladder.map((step) => (
          <tr key={step.minValue}>
            <td style={{ ...TD, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
              {generatedAmount(roundAmount(step.minValue))} {baseCurrency}
            </td>
            <td style={TD}>{step.certificateStatusIds.map(statusName).join(", ")}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
