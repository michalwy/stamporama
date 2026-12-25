"use client";

import { attachedSentence, type FeedbackLabels } from "@/lib/feedback-labels";
import { sentAlong, type FeedbackPlace, type FeedbackServerAdds } from "@/lib/feedback-sent-along";
import type { FeedbackContext } from "@/lib/feedback-rules";

/**
 * What goes with a report beside the words typed: one sentence, and under it, on request, every field
 * with the value that will be stored (#3641, #3642).
 */
export function SentAlong({
  labels,
  place,
  adds,
  context,
  pictures,
}: {
  labels: FeedbackLabels;
  place: FeedbackPlace;
  adds: FeedbackServerAdds;
  context: FeedbackContext;
  /** The chosen pictures' names, as they are sent. */
  pictures: readonly string[];
}) {
  return (
    <div style={{ marginTop: "1.25rem", fontSize: "0.75rem", lineHeight: 1.5, color: "var(--color-text-muted)" }}>
      <p style={{ margin: 0 }}>{attachedSentence(labels, place, adds.account !== null)}</p>
      <details
        style={{ marginTop: "0.5rem" }}
        onToggle={(event) => {
          // It opens at the end of the dialog's scrolling part, often below what is in view.
          if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: "nearest" });
        }}
      >
        <summary style={{ cursor: "pointer", color: "var(--color-text-secondary)" }}>{labels.showAll}</summary>
        <dl
          style={{
            margin: "0.5rem 0 0",
            padding: "0.75rem 1rem",
            display: "grid",
            gridTemplateColumns: "max-content minmax(0, 1fr)",
            gap: "0.375rem 1.25rem",
            border: "1px solid var(--color-border)",
            borderRadius: "0.375rem",
            background: "var(--color-bg-muted)",
          }}
        >
          {sentAlong(place, adds, context, pictures).map(({ field, value }) => (
            <div key={field} style={{ display: "contents" }}>
              <dt>{labels.field[field]}</dt>
              <dd
                style={{
                  margin: 0,
                  whiteSpace: "pre-wrap",
                  overflowWrap: "anywhere",
                  color: value === null ? "var(--color-text-muted)" : "var(--color-text-primary)",
                }}
              >
                {value ?? labels.none}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}
