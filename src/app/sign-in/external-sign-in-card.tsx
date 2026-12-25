import type { CSSProperties, ReactNode } from "react";
import { policyLinks } from "@/lib/policy-links";
import { PolicyLinks } from "@/app/policy-links";
import { SourceCodeLink } from "@/app/source-code-link";

// The card of the pages an external provider's sign-in adds (#3479, ADR-0096): a heading, a few plain
// words and links. The sign-in screen's own card, at a phone's width too, and no page drawn in it
// sends the browser on by itself.

export function ExternalSignInCard({
  title,
  children,
  links,
}: {
  title: string;
  children: ReactNode;
  links: ReactNode;
}) {
  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "1rem",
        boxSizing: "border-box",
        background: "var(--color-bg-page)",
      }}
    >
      <div
        style={{
          background: "var(--color-bg-elevated)",
          border: "1px solid var(--color-border)",
          borderRadius: "0.75rem",
          padding: "clamp(1.5rem, 7vw, 2.5rem)",
          boxSizing: "border-box",
          width: "100%",
          maxWidth: "29rem",
          boxShadow: "0 1px 4px 0 rgb(0 0 0 / 0.06)",
        }}
      >
        <h1 style={{ margin: "0 0 1rem", fontSize: "1.5rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
          {title}
        </h1>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0.75rem",
            fontSize: "0.9375rem",
            lineHeight: 1.5,
            color: "var(--color-text-secondary)",
          }}
        >
          {children}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", marginTop: "1.5rem" }}>{links}</div>
        <p style={{ margin: "1.5rem 0 0", textAlign: "center", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
          <SourceCodeLink />
          <PolicyLinks links={policyLinks()} />
        </p>
      </div>
    </main>
  );
}

/**
 * A link of the card. A plain `<a>`, never Next's `<Link>`: each leads to a route that answers with
 * another site's address, which has to be opened by the browser and never fetched ahead.
 */
export function CardLink({ href, primary, children }: { href: string; primary?: boolean; children: ReactNode }) {
  const look: CSSProperties = primary
    ? { background: "var(--color-action-primary)", color: "#fff", border: "1px solid transparent" }
    : { background: "transparent", color: "var(--color-text-primary)", border: "1px solid var(--color-border-strong)" };
  return (
    <a
      href={href}
      rel="noreferrer"
      style={{
        ...look,
        padding: "0.625rem 1rem",
        borderRadius: "0.375rem",
        fontSize: "0.9375rem",
        fontWeight: 500,
        textDecoration: "none",
      }}
    >
      {children}
    </a>
  );
}
