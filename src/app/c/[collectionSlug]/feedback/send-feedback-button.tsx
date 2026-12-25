"use client";

import { baseBtn } from "@/app/button-style";
import type { FeedbackDraft } from "@/app/feedback/feedback-dialog";
import { SendFeedback } from "@/app/feedback/report-problem";
import type { FeedbackServerAdds } from "@/lib/feedback-sent-along";

/** The form's button on *My feedback* (#3640): the sidebar's own dialog, filled in when it follows up an
 *  earlier report. */
export function SendFeedbackButton({
  adds,
  initial,
  children,
}: {
  adds: FeedbackServerAdds;
  initial?: FeedbackDraft;
  children: string;
}) {
  return (
    <SendFeedback adds={adds} initial={initial}>
      {(open) => (
        <button type="button" onClick={open} style={{ ...baseBtn, background: "var(--color-action-primary)", color: "#fff" }}>
          {children}
        </button>
      )}
    </SendFeedback>
  );
}
