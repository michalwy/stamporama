"use client";

import { useContext, useState, type CSSProperties, type ReactNode } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { feedbackLabels } from "@/lib/feedback-labels";
import type { FeedbackServerAdds } from "@/lib/feedback-sent-along";
import type { PolicyLink } from "@/lib/policy-links";
import { PolicyLinks } from "@/app/policy-links";
import { SourceCodeLink } from "@/app/source-code-link";
import { FeedbackDialog, type FeedbackDraft } from "./feedback-dialog";
import { MY_FEEDBACK_KEY } from "./my-feedback-key";
// Loaded with the entry point, not with the dialog: the page's errors are remembered from the
// moment a screen carrying it is drawn.
import "./feedback-context";

/**
 * The entry point inside a collection (#2720): whoever offers it hands in how it is drawn — the
 * sidebar's icon, a button of *My feedback* (#3640) — and this adds only the dialog behind it.
 */
export function SendFeedback({
  adds,
  initial,
  children,
}: {
  adds: FeedbackServerAdds;
  /** What the form begins with; empty when left out. */
  initial?: FeedbackDraft;
  children: (open: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // *My feedback* may be the screen it is opened over, and then shows the new report.
  const queryClient = useContext(QueryClientContext);
  return (
    <>
      {children(() => setOpen(true))}
      {open && (
        <FeedbackDialog
          labels={feedbackLabels("en")}
          place="app"
          adds={adds}
          initial={initial}
          onSent={() => void queryClient?.invalidateQueries({ queryKey: MY_FEEDBACK_KEY })}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

const SHARED_LINK: CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  font: "inherit",
  fontSize: "0.75rem",
  color: "var(--color-text-muted)",
  textDecoration: "underline",
  cursor: "pointer",
};

/**
 * The entry point on a page shared with a customer (#2720): one muted line at the foot of the page,
 * in the page's language, and nothing on paper. Discreet on purpose — the page is the seller's
 * document for their buyer, and this is not part of it. Beside it, as quietly, the link to the
 * program's source (#3441), which stands alone where the installation takes no in-app feedback
 * (#3477): a buyer is not sent to the program's own issue page. After it, the installation's privacy
 * policy and terms, where it has them (#3654).
 */
export function SharedPageFeedback({
  language,
  adds,
  policies,
}: {
  language?: string | null;
  /** What the server would add to a report, or null where the installation takes none. */
  adds: FeedbackServerAdds | null;
  /** `policyLinks()` in the page's language. */
  policies: readonly PolicyLink[];
}) {
  const [open, setOpen] = useState(false);
  const labels = feedbackLabels(language);
  return (
    <footer className="no-print" style={{ marginTop: "2.5rem", textAlign: "center" }}>
      {adds && (
        <button type="button" onClick={() => setOpen(true)} style={SHARED_LINK}>
          {labels.entry.shared}
        </button>
      )}
      <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
        {adds && " · "}
        <SourceCodeLink language={language} />
        <PolicyLinks links={policies} />
      </span>
      {open && adds && <FeedbackDialog labels={labels} place="shared" adds={adds} onClose={() => setOpen(false)} />}
    </footer>
  );
}
