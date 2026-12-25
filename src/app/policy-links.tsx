import { Fragment } from "react";
import type { PolicyLink } from "@/lib/policy-links";

/**
 * The installation's privacy policy and terms of use (#3654), as quiet as the source link they stand
 * after: they take the size and colour of the line. `noreferrer` because a shared page's address is a
 * secret. Nothing where the installation has neither.
 */
export function PolicyLinks({ links, first = false }: { links: readonly PolicyLink[]; first?: boolean }) {
  return links.map(({ label, href }, index) => (
    <Fragment key={href + label}>
      {(!first || index > 0) && " · "}
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        style={{ color: "inherit", textDecoration: "underline", whiteSpace: "nowrap" }}
      >
        {label}
      </a>
    </Fragment>
  ));
}

/** The same on a line of its own, for a page whose foot has nothing else. Not on paper. */
export function PolicyFooter({ links }: { links: readonly PolicyLink[] }) {
  if (links.length === 0) return null;
  return (
    <footer
      className="no-print"
      style={{ marginTop: "1.5rem", textAlign: "center", fontSize: "0.75rem", color: "var(--color-text-muted)" }}
    >
      <PolicyLinks links={links} first />
    </footer>
  );
}
