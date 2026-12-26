"use client";

import { useState, type CSSProperties } from "react";
import type { MyFeedbackRow } from "@/app/api/my-feedback/route";
import { InfiniteScrollSentinel } from "@/app/c/[collectionSlug]/shared/infinite-scroll-sentinel";
import { ROW_OPEN_STYLE, RowTitleLink, useRowOpen } from "@/app/c/[collectionSlug]/shared/row-open";
import { FEEDBACK_KIND_LABELS, isFeedbackKind } from "@/lib/feedback-rules";
import type { FeedbackServerAdds } from "@/lib/feedback-sent-along";
import { formatInstant } from "../auctions/auction-format";
import { FeedbackMailSwitch } from "./feedback-mail-switch";
import { ReporterStatusChip } from "./reporter-status-chip";
import { SendFeedbackButton } from "./send-feedback-button";
import { useMyFeedbackInfinite } from "./use-my-feedback-query";

const TH: CSSProperties = {
  textAlign: "left",
  padding: "0.625rem 1.25rem",
  fontSize: "0.75rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--color-text-muted)",
  whiteSpace: "nowrap",
};

const TD: CSSProperties = {
  padding: "0.75rem 1.25rem",
  fontSize: "0.875rem",
  color: "var(--color-text-secondary)",
  verticalAlign: "top",
  whiteSpace: "nowrap",
};

const NOTE: CSSProperties = { padding: "2rem", fontSize: "0.9375rem", color: "var(--color-text-muted)" };

/** Everything the signed-in person has reported (#3640), from whichever collection it was sent, the one
 *  that changed last first. */
export function MyFeedbackList({
  adds,
  sentFromHere,
  mail,
}: {
  adds: FeedbackServerAdds;
  /** The person may have reports at other addresses too, so the screen says which these are. */
  sentFromHere: boolean;
  /** Whether they want mail about them; null where the installation sends none. */
  mail: boolean | null;
}) {
  const { data, isLoading, isError, hasNextPage, isFetchingNextPage, fetchNextPage } = useMyFeedbackInfinite();
  const reports = data?.pages.flatMap((page) => page.items) ?? [];
  const base = `/c/${adds.collection?.slug}/feedback`;

  return (
    <>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "1.5rem", marginBottom: "1.5rem" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600, color: "var(--color-text-primary)" }}>My feedback</h2>
          {sentFromHere && (
            <p style={{ margin: "0.375rem 0 0", maxWidth: "42rem", fontSize: "0.875rem", color: "var(--color-text-muted)" }}>
              These are the reports you sent from here. Any you sent from another Stamporama are listed there.
            </p>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "1.25rem", flexShrink: 0 }}>
          {mail !== null && <FeedbackMailSwitch initial={mail} />}
          <SendFeedbackButton adds={adds}>Send feedback</SendFeedbackButton>
        </div>
      </div>

      <div
        style={{
          border: "1px solid var(--color-border)",
          borderRadius: "0.75rem",
          overflow: "clip",
          background: "var(--color-bg-elevated)",
        }}
      >
        {isLoading ? (
          <div style={NOTE}>Loading your reports…</div>
        ) : isError && reports.length === 0 ? (
          <div style={NOTE}>Your reports could not be loaded. Try again in a moment.</div>
        ) : reports.length === 0 ? (
          <div style={NOTE}>
            Nothing sent yet. The problems, ideas and questions you send are listed here, with where each one stands and
            the answers to it.
          </div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ ...TH, width: "100%" }}>Report</th>
                <th style={TH}>Kind</th>
                <th style={TH}>Status</th>
                <th style={TH}>Last change</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((report) => (
                <ReportRow key={report.id} report={report} href={`${base}/${report.id}`} />
              ))}
            </tbody>
          </table>
        )}
        <InfiniteScrollSentinel onLoadMore={() => void fetchNextPage()} hasMore={hasNextPage} isLoading={isFetchingNextPage} />
      </div>
    </>
  );
}

function ReportRow({ report, href }: { report: MyFeedbackRow; href: string }) {
  const [hovered, setHovered] = useState(false);
  const rowOpen = useRowOpen(href);
  return (
    <tr
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      {...rowOpen}
      style={{
        ...ROW_OPEN_STYLE,
        borderTop: "1px solid var(--color-border)",
        background: hovered ? "var(--color-bg-row-hover)" : undefined,
      }}
    >
      <td style={{ ...TD, whiteSpace: "normal" }}>
        <div style={{ maxWidth: "60rem", color: "var(--color-text-primary)", overflowWrap: "anywhere" }}>
          <RowTitleLink href={href}>{report.excerpt}</RowTitleLink>
        </div>
        <div style={{ marginTop: "0.25rem", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
          Number {report.number} · Sent {formatInstant(report.createdAt)}
          {report.byAssistant && " · by your assistant"}
        </div>
      </td>
      <td style={TD}>{isFeedbackKind(report.kind) ? FEEDBACK_KIND_LABELS[report.kind] : report.kind}</td>
      <td style={TD}>
        <ReporterStatusChip status={report.status} />
        {report.lastCommentBy === "support" && (
          <span style={{ marginLeft: "0.5rem", fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>Reply</span>
        )}
      </td>
      <td style={TD}>{formatInstant(report.updatedAt)}</td>
    </tr>
  );
}
