"use client";

import { useState } from "react";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import {
  ENVELOPE_PLACE_MAX_MM,
  ENVELOPE_TEXT_SIZES,
  envelopeTextSize,
  type EnvelopeTextSize,
} from "@/lib/envelope-layout";

// The fields that say how the addresses on an envelope look, in Settings → Envelopes and in the *Envelope*
// dialog (#3744).

/** A text size of one address; `points` says each, where it is known what it will be. */
export function TextSizeField({
  label,
  value,
  points,
  disabled,
  selectStyle,
  onChange,
}: {
  label: string;
  value: EnvelopeTextSize;
  points: ((size: EnvelopeTextSize) => number) | null;
  disabled: boolean;
  selectStyle: React.CSSProperties;
  onChange: (size: EnvelopeTextSize) => void;
}) {
  return (
    <label style={FIELD}>
      {label}
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(envelopeTextSize(e.target.value))}
        style={selectStyle}
      >
        {ENVELOPE_TEXT_SIZES.map((s) => (
          <option key={s.key} value={s.key}>
            {points ? `${s.label} · ${points(s.key)} pt` : s.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A length in millimetres, handed over when the field is left and it changed. */
export function MmField({
  label,
  value,
  inputStyle,
  onSave,
  onInvalid,
}: {
  label: string;
  value: number;
  inputStyle: React.CSSProperties;
  onSave: (value: number) => void;
  onInvalid: () => void;
}) {
  // What is typed, while it is; otherwise the field shows the value, which the picture can change too.
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <label style={FIELD}>
      {label}
      <NumericInput
        kind="number"
        value={typed ?? String(value)}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={(e) => {
          const next = Number(normalizeDecimalInput(e.currentTarget.value) || "0");
          if (!Number.isFinite(next)) {
            onInvalid();
            return;
          }
          setTyped(null);
          if (next !== value) onSave(next);
        }}
        style={inputStyle}
      />
      mm
    </label>
  );
}

/** A distance from an edge that the picture follows while it is typed. What is no distance changes nothing,
 *  and the field goes back to the last one that was when it is left. */
export function LiveDistanceField({
  label,
  value,
  disabled,
  inputStyle,
  onChange,
}: {
  label: string;
  value: number;
  disabled: boolean;
  inputStyle: React.CSSProperties;
  onChange: (value: number) => void;
}) {
  // What is typed, while it is; otherwise the field shows the value, so a reset or a drag shows at once.
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <label style={FIELD}>
      {label}
      <NumericInput
        kind="number"
        value={typed ?? String(value)}
        disabled={disabled}
        onChange={(e) => {
          setTyped(e.target.value);
          const text = normalizeDecimalInput(e.target.value);
          const next = Math.round(Number(text) * 10) / 10;
          if (text !== "" && next >= 0 && next <= ENVELOPE_PLACE_MAX_MM) onChange(next);
        }}
        onBlur={() => setTyped(null)}
        style={inputStyle}
      />
      mm
    </label>
  );
}

const FIELD: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.5rem",
  fontSize: "0.875rem",
  color: "var(--color-text-secondary)",
};
