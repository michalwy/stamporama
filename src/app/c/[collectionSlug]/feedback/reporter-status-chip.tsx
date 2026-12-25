import type { CSSProperties } from "react";
import type { ReporterStatus } from "@/lib/feedback-lifecycle";
import { REPORTER_STATUS_LABELS } from "@/lib/feedback-reporter-words";

const tone = (token: string): CSSProperties => ({
  color: `var(--color-${token})`,
  background: `var(--color-${token}-soft)`,
  border: `1px solid var(--color-${token}-border)`,
});

/** Only the one that is the person's move stands out (#3640); done is green, and the rest are quiet. */
const TONES: Partial<Record<ReporterStatus, CSSProperties>> = {
  waiting: { ...tone("warning"), fontWeight: 600 },
  done: tone("success"),
};

export function ReporterStatusChip({ status }: { status: ReporterStatus }) {
  return (
    <span
      style={{
        display: "inline-block",
        padding: "0.125rem 0.5rem",
        border: "1px solid var(--color-border)",
        borderRadius: "0.375rem",
        fontSize: "0.8125rem",
        fontWeight: 500,
        whiteSpace: "nowrap",
        color: "var(--color-text-secondary)",
        background: "var(--color-bg-subtle)",
        ...TONES[status],
      }}
    >
      {REPORTER_STATUS_LABELS[status]}
    </span>
  );
}
