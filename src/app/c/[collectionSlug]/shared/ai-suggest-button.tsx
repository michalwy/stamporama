"use client";

import { Tooltip } from "./tooltip";

// The small ✦ button an AI action is offered by beside a field or a list (#3268): violet, like the
// AI's rows in *It could be*, so it reads as the AI's at a glance. Shown only where `useAiAvailable`
// says the collection has a key and suggestions on.

const buttonStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.2rem",
  flexShrink: 0,
  padding: "0.125rem 0.375rem",
  border: "1px solid var(--color-tag-violet-border)",
  borderRadius: "0.375rem",
  background: "var(--color-tag-violet-soft)",
  color: "var(--color-tag-violet)",
  fontSize: "0.75rem",
  fontWeight: 600,
  lineHeight: 1.4,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

export function AiSuggestButton({
  label = "Suggest",
  busyLabel = "Suggesting…",
  busy,
  disabled,
  tooltip,
  onClick,
  ariaLabel,
}: {
  label?: string;
  busyLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  tooltip?: string;
  onClick: () => void;
  ariaLabel?: string;
}) {
  const button = (
    <button
      type="button"
      onClick={onClick}
      // Pressed from inside a field's row, it must not take the field's blur-save with it.
      onMouseDown={(e) => e.preventDefault()}
      disabled={disabled || busy}
      aria-label={ariaLabel}
      style={{ ...buttonStyle, opacity: disabled || busy ? 0.6 : 1, cursor: disabled || busy ? "default" : "pointer" }}
    >
      <span aria-hidden>✦</span>
      {busy ? busyLabel : label}
    </button>
  );
  return tooltip ? (
    <Tooltip content={tooltip} style={{ flexShrink: 0 }}>
      {button}
    </Tooltip>
  ) : (
    button
  );
}
