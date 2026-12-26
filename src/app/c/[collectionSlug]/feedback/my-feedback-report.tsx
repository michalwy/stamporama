"use client";

import { useState, useTransition, type CSSProperties } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { MyFeedbackReport as Report } from "@/app/api/my-feedback/[reportId]/route";
import { baseBtn } from "@/app/button-style";
import { formControl, multiLineFormControl } from "@/app/control-style";
import { DialogError } from "@/app/dialog-shell";
import { MY_FEEDBACK_KEY } from "@/app/feedback/my-feedback-key";
import { useToast } from "@/app/toast-provider";
import { DetailCard } from "@/app/c/[collectionSlug]/shared/detail-page";
import { TextArea } from "@/app/c/[collectionSlug]/shared/text-input";
import { formatAttachmentSize } from "@/lib/conversation-attachment-rules";
import { SUPPORT_MAY_BE_AI, followUpMessage, reporterStatusSentence } from "@/lib/feedback-reporter-words";
import { FEEDBACK_KIND_LABELS, FEEDBACK_MESSAGE_MAX, feedbackExcerpt, isFeedbackKind } from "@/lib/feedback-rules";
import type { FeedbackServerAdds } from "@/lib/feedback-sent-along";
import { formatDay, formatInstant } from "../auctions/auction-format";
import { ReporterStatusChip } from "./reporter-status-chip";
import { SendFeedbackButton } from "./send-feedback-button";
import { useMyFeedbackReport } from "./use-my-feedback-query";

/** A line of text is kept to a width that reads, however wide the window is. */
const TEXT: CSSProperties = {
  margin: 0,
  maxWidth: "46rem",
  fontSize: "0.9375rem",
  lineHeight: 1.6,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  color: "var(--color-text-primary)",
};

const MUTED: CSSProperties = { margin: 0, fontSize: "0.8125rem", color: "var(--color-text-muted)" };

const FIELD: CSSProperties = {
  ...formControl,
  ...multiLineFormControl,
  width: "100%",
  minHeight: "8rem",
  padding: "0.5rem 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-primary)",
  fontFamily: "inherit",
  fontSize: "0.875rem",
  lineHeight: 1.5,
  resize: "vertical",
};

/**
 * One of the person's own reports (#3640): what they sent on the left; where it stands, the conversation
 * and the field to go on with it on the right. What may be done with it now is the server's to say.
 */
export function MyFeedbackReport({ reportId, adds }: { reportId: string; adds: FeedbackServerAdds }) {
  const { data: report, isError } = useMyFeedbackReport(reportId);
  if (!report) {
    return <p style={MUTED}>{isError ? "The report could not be loaded. Try again in a moment." : "Loading the report…"}</p>;
  }
  const sentence = reporterStatusSentence(report.status, report.comments.some(({ by }) => by === "support"));
  return (
    <>
      <h2 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600, color: "var(--color-text-primary)" }}>
        {isFeedbackKind(report.kind) ? FEEDBACK_KIND_LABELS[report.kind] : report.kind} sent on {formatDay(report.createdAt)}
      </h2>
      <p style={{ ...MUTED, margin: "0.375rem 0 1.5rem", fontSize: "0.875rem" }}>Number {report.number}</p>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 2fr) minmax(0, 3fr)",
          alignItems: "start",
          gap: "1.25rem",
        }}
      >
        <DetailCard title="Your report">
          <p style={TEXT}>{report.message}</p>
          {report.attachments.length > 0 && (
            <div style={{ marginTop: "1rem" }}>
              <p style={MUTED}>{report.attachments.length === 1 ? "Picture sent with it" : "Pictures sent with it"}</p>
              <ul style={{ margin: "0.25rem 0 0", paddingLeft: "1.125rem", fontSize: "0.875rem", color: "var(--color-text-secondary)" }}>
                {report.attachments.map((picture, index) => (
                  <li key={index} style={{ overflowWrap: "anywhere" }}>
                    {picture.name} ({formatAttachmentSize(picture.bytes)})
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p style={{ ...MUTED, marginTop: "1rem" }}>
            Sent {formatInstant(report.createdAt)}
            {report.byAssistant && " by your assistant"}
          </p>
        </DetailCard>

        <div style={{ display: "grid", gap: "1.25rem" }}>
          <DetailCard title="Status">
            <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
              <ReporterStatusChip status={report.status} />
              {sentence && <span style={{ fontSize: "0.875rem", color: "var(--color-text-primary)" }}>{sentence}</span>}
            </div>
          </DetailCard>
          <DetailCard title="Conversation">
            {report.comments.length > 0 && <Conversation comments={report.comments} />}
            <Writing report={report} adds={adds} />
            <p style={{ ...MUTED, marginTop: "1rem" }}>{SUPPORT_MAY_BE_AI}</p>
          </DetailCard>
        </div>
      </div>
    </>
  );
}

function Conversation({ comments }: { comments: Report["comments"] }) {
  return (
    <ol style={{ listStyle: "none", margin: "0 0 1.25rem", padding: 0, display: "grid", gap: "0.75rem" }}>
      {comments.map((comment, index) => (
        <li
          key={index}
          style={{
            padding: "0.75rem 1rem",
            border: "1px solid var(--color-border)",
            borderRadius: "0.5rem",
            background: comment.by === "support" ? "var(--color-bg-muted)" : undefined,
          }}
        >
          <p style={{ ...MUTED, marginBottom: "0.25rem" }}>
            <strong style={{ fontWeight: 600, color: "var(--color-text-secondary)" }}>{comment.by === "support" ? "Support" : "You"}</strong>
            {" · "}
            {formatInstant(comment.createdAt)}
            {comment.reopened && " · reopened the report"}
          </p>
          <p style={TEXT}>{comment.message}</p>
        </li>
      ))}
    </ol>
  );
}

/** What the person can write now: a comment while the report is open, a reason to reopen it for a while
 *  after, and then a new report that names this one. */
function Writing({ report, adds }: { report: Report; adds: FeedbackServerAdds }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  if (!report.canComment && !report.canReopen) {
    return (
      <div style={{ display: "grid", justifyItems: "start", gap: "0.75rem" }}>
        <p style={{ ...TEXT, fontSize: "0.875rem" }}>
          This report can no longer be reopened. If there is more to say, send a new one that names it.
        </p>
        <SendFeedbackButton
          adds={adds}
          initial={{
            kind: isFeedbackKind(report.kind) ? report.kind : "problem",
            message: followUpMessage({
              number: report.number,
              excerpt: feedbackExcerpt(report.message),
              sentOn: formatDay(report.createdAt),
            }),
          }}
        >
          Send a new report
        </SendFeedbackButton>
      </div>
    );
  }

  const reopening = !report.canComment;
  const label = reopening ? "Why should it be reopened?" : report.status === "waiting" ? "Your answer" : "Add a comment";

  function send() {
    setError(null);
    startTransition(async () => {
      const { commentOnMyFeedbackAction, reopenMyFeedbackAction } = await import("@/app/actions/my-feedback");
      const result = await (reopening ? reopenMyFeedbackAction : commentOnMyFeedbackAction)(report.id, text);
      if (result.status === "success") {
        setText("");
        toast({ message: reopening ? "Report reopened" : "Sent" });
      } else {
        setError(result.message);
      }
      // After a refusal too: the report may have been closed or reopened since it was read.
      await queryClient.invalidateQueries({ queryKey: MY_FEEDBACK_KEY });
    });
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!isPending && text.trim().length > 0) send();
      }}
      style={{ display: "grid", gap: "0.5rem", maxWidth: "48rem" }}
    >
      <label htmlFor="my-feedback-text" style={{ fontSize: "0.875rem", fontWeight: 600, color: "var(--color-text-secondary)" }}>
        {label}
      </label>
      {reopening && report.reopenUntil && (
        <p style={MUTED}>You can reopen this report until {formatInstant(report.reopenUntil)}.</p>
      )}
      <TextArea
        id="my-feedback-text"
        value={text}
        onChange={(event) => setText(event.target.value)}
        maxLength={FEEDBACK_MESSAGE_MAX}
        rows={5}
        disabled={isPending}
        style={FIELD}
      />
      <DialogError>{error}</DialogError>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button
          type="submit"
          disabled={isPending || text.trim().length === 0}
          style={{
            ...baseBtn,
            background: "var(--color-action-primary)",
            color: "#fff",
            opacity: isPending || text.trim().length === 0 ? 0.6 : 1,
          }}
        >
          {isPending ? "Sending…" : reopening ? "Reopen" : "Send"}
        </button>
      </div>
    </form>
  );
}
