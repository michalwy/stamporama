"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { SaleShareLabels } from "@/lib/sale-share-labels";

// **Done choosing?** (#2910; the owner, 2026-12-08) — the buyer marks the choice as final, so the
// seller can pack without waiting for the link's expiry.
//
// A button and a confirm step, under the lines: confirming closes the choice for good (only the
// seller can reopen it), so it is asked once more, with what it means. While some line still has no
// pick, the step says so — those copies are then chosen for the buyer — which is why the lines report
// each saved pick here (`useChoiceProgress`): the page's own read of what was answered is as old as
// the page.
//
// The server decides: the route refuses a confirmation on a question already closed, and either
// way the page is drawn again from the server, closed under the *confirmed* banner or as it stands.

interface ChoiceProgress {
  /** A line's pick has been saved. */
  markAnswered: (lineId: string) => void;
}

const ChoiceProgressContext = createContext<ChoiceProgress | null>(null);

/** For a line to report a saved pick; null where no confirm panel is on the page (a closed choice). */
export function useChoiceProgress(): ChoiceProgress | null {
  return useContext(ChoiceProgressContext);
}

type Step = "idle" | "asking" | "saving" | "error";

export function ChoiceConfirm({
  token,
  unansweredLineIds,
  labels,
  children,
}: {
  token: string;
  /** The lines the buyer has not answered yet, as the page was read. */
  unansweredLineIds: string[];
  labels: SaleShareLabels;
  /** The lines, which report their picks through the context. */
  children: ReactNode;
}) {
  const router = useRouter();
  const [unanswered, setUnanswered] = useState<ReadonlySet<string>>(() => new Set(unansweredLineIds));
  const [step, setStep] = useState<Step>("idle");
  const progress = useMemo<ChoiceProgress>(
    () => ({
      markAnswered: (lineId) =>
        setUnanswered((current) => {
          if (!current.has(lineId)) return current;
          const next = new Set(current);
          next.delete(lineId);
          return next;
        }),
    }),
    []
  );

  async function confirm() {
    setStep("saving");
    try {
      const res = await fetch(`/api/s/${encodeURIComponent(token)}/confirm`, { method: "POST" });
      if (!res.ok) throw new Error("refused");
      // Drawn again by the server: closed, under the *confirmed* banner. The step stays on *saving*
      // until then, so the button cannot be pressed twice.
      router.refresh();
    } catch {
      // Most likely closed meanwhile (locked, expired, packed): the refreshed page says which.
      setStep("error");
      router.refresh();
    }
  }

  const asking = step === "asking" || step === "saving";
  return (
    <ChoiceProgressContext.Provider value={progress}>
      {children}
      <section className="ss-confirm" aria-live="polite">
        <div className="ss-confirm-text">
          <p className="ss-confirm-title">{asking ? labels.confirmQuestion : labels.confirmTitle}</p>
          {asking ? (
            unanswered.size > 0 && <p className="ss-confirm-warn">{labels.confirmUnanswered}</p>
          ) : (
            <p className="ss-confirm-note">
              {step === "error" ? labels.saveFailed : labels.confirmNote}
            </p>
          )}
        </div>
        <div className="ss-confirm-actions">
          {asking ? (
            <>
              <button
                type="button"
                className="ss-btn"
                disabled={step === "saving"}
                onClick={() => setStep("idle")}
              >
                {labels.confirmBack}
              </button>
              <button
                type="button"
                className="ss-btn ss-btn-primary"
                disabled={step === "saving"}
                onClick={() => void confirm()}
              >
                {step === "saving" ? labels.saving : labels.confirmYes}
              </button>
            </>
          ) : (
            <button type="button" className="ss-btn ss-btn-primary" onClick={() => setStep("asking")}>
              {labels.confirmButton}
            </button>
          )}
        </div>
      </section>
    </ChoiceProgressContext.Provider>
  );
}
