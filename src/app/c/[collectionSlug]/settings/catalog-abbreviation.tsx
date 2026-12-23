import type { CSSProperties, ReactNode } from "react";

const STYLE: CSSProperties = {
  flexShrink: 0,
  fontSize: "0.8125rem",
  color: "var(--color-text-muted)",
  background: "var(--color-bg-page)",
  border: "1px solid var(--color-border)",
  borderRadius: "0.25rem",
  padding: "0.1rem 0.4rem",
  fontFamily: "monospace",
};

/** A catalogue vendor's abbreviation beside its name, as the Catalogs page draws it. */
export function CatalogAbbreviation({ children }: { children: ReactNode }) {
  return <span style={STYLE}>{children}</span>;
}
