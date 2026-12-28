"use client";

import type { CSSProperties } from "react";
import { COUNTRIES, isCountryCode } from "@/lib/countries";

/** A country, chosen from all of them by its English name (#3722). A code the list does not have —
 *  written before, or by a home market of its own — stays on it. */
export function CountrySelect({
  id,
  value,
  onChange,
  placeholder,
  disabled,
  style,
  "aria-label": ariaLabel,
}: {
  id?: string;
  /** The code, or "" while none is chosen. */
  value: string;
  onChange: (code: string) => void;
  /** The row for no country; left out where there always is one. */
  placeholder?: string;
  disabled?: boolean;
  style: CSSProperties;
  "aria-label"?: string;
}) {
  return (
    <select
      id={id}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      style={{ ...style, cursor: "pointer" }}
    >
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {value && !isCountryCode(value) && <option value={value}>{value}</option>}
      {COUNTRIES.map((c) => (
        <option key={c.code} value={c.code}>
          {c.label}
        </option>
      ))}
    </select>
  );
}
