import type { CSSProperties } from "react";
import type { AdminJobTimingSummary } from "@/lib/admin-job-timing";
import { formatJobDuration } from "@/lib/platform/job-timing-rules";

// Background job timing on the administrator's panel (#3315): one row per job of the registry —
// its last run, how long it took, the last 24 hours' average and longest, failures with the last
// error, and what a queue holds — how many processes do the work, and how long the event loop was
// blocked. Read when the page is opened; nothing here changes anything.

const card: CSSProperties = {
  background: "var(--color-bg-elevated)",
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
  padding: "1.25rem 1.5rem",
};

const th: CSSProperties = {
  textAlign: "left",
  padding: "0.5rem 0.75rem",
  fontSize: "0.75rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--color-text-muted)",
  borderBottom: "1px solid var(--color-border)",
  whiteSpace: "nowrap",
};

const td: CSSProperties = {
  padding: "0.5rem 0.75rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  borderBottom: "1px solid var(--color-border)",
  verticalAlign: "top",
};

const numeric: CSSProperties = { textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };

const muted: CSSProperties = { color: "var(--color-text-muted)" };

/** `2026-12-17 14:05` in UTC, as the rest of the panel writes times. */
function when(date: Date): string {
  const iso = date.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

function kindLabel(kind: string): string {
  if (kind === "periodic") return "periodic";
  if (kind === "queue") return "queue";
  if (kind === "boot") return "at boot";
  return kind;
}

export function JobTimingSection({ summary }: { summary: AdminJobTimingSummary }) {
  const { eventLoop, processes } = summary;
  return (
    <section style={card} aria-labelledby="job-timing-title" data-testid="job-timing">
      <h2
        id="job-timing-title"
        style={{ margin: "0 0 0.25rem", fontSize: "1.0625rem", fontWeight: 600, color: "var(--color-text-primary)" }}
      >
        Background jobs
      </h2>
      <p style={{ margin: "0 0 0.75rem", fontSize: "0.8125rem", ...muted }}>
        Every run of every background job, kept for 30 days. Average, longest and failures
        count the last 24 hours. Times are UTC. Of the queued jobs, <em>can start</em> counts those
        another worker would take now; the others wait for their time or for their turn.
      </p>

      <p style={{ margin: "0 0 0.375rem", fontSize: "0.875rem", color: "var(--color-text-primary)" }}>
        <strong>At work:</strong>{" "}
        {processes === 0
          ? "no process does background work now."
          : `${processes} ${processes === 1 ? "process does" : "processes share"} the background work.`}
      </p>

      <p style={{ margin: "0 0 1rem", fontSize: "0.875rem", color: "var(--color-text-primary)" }}>
        <strong>Event loop:</strong>{" "}
        {eventLoop.latest ? (
          <>
            longest block in the last sample {formatJobDuration(eventLoop.latest.maxMs)} (99th percentile{" "}
            {formatJobDuration(eventLoop.latest.p99Ms)}, at {when(eventLoop.latest.sampledAt)})
            {eventLoop.longest && (
              <>
                ; longest in the last 24 hours {formatJobDuration(eventLoop.longest.maxMs)} (
                {when(eventLoop.longest.sampledAt)})
              </>
            )}
            .
          </>
        ) : (
          <span style={muted}>no sample yet.</span>
        )}
      </p>

      {summary.jobs.length === 0 ? (
        <p style={{ margin: 0, fontSize: "0.875rem", ...muted }}>No job has run yet.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={th}>Job</th>
                <th style={th}>Last run</th>
                <th style={{ ...th, textAlign: "right" }}>Duration</th>
                <th style={{ ...th, textAlign: "right" }}>Runs 24 h</th>
                <th style={{ ...th, textAlign: "right" }}>Average</th>
                <th style={{ ...th, textAlign: "right" }}>Longest</th>
                <th style={{ ...th, textAlign: "right" }}>Failures</th>
                <th style={th}>Last error</th>
                <th style={{ ...th, textAlign: "right" }}>Queued</th>
                <th style={{ ...th, textAlign: "right" }}>Can start</th>
                <th style={{ ...th, textAlign: "right" }}>In hand</th>
              </tr>
            </thead>
            <tbody>
              {summary.jobs.map((job) => {
                const lastFailed = job.lastRun?.outcome === "failed";
                return (
                  <tr key={job.job} data-job={job.job}>
                    <td style={td}>
                      <div style={{ fontWeight: 600 }}>{job.job}</div>
                      <div style={{ fontSize: "0.75rem", ...muted }}>{kindLabel(job.kind)}</div>
                    </td>
                    <td style={{ ...td, whiteSpace: "nowrap" }}>
                      {job.lastRun ? (
                        <>
                          {when(job.lastRun.startedAt)}
                          {lastFailed && (
                            <span style={{ marginLeft: "0.375rem", color: "var(--color-error)", fontWeight: 600 }}>failed</span>
                          )}
                        </>
                      ) : (
                        <span style={muted}>not yet</span>
                      )}
                    </td>
                    <td style={{ ...td, ...numeric }}>{job.lastRun ? formatJobDuration(job.lastRun.durationMs) : "—"}</td>
                    <td style={{ ...td, ...numeric }}>{job.window.runs}</td>
                    <td style={{ ...td, ...numeric }}>{formatJobDuration(job.window.averageMs)}</td>
                    <td style={{ ...td, ...numeric }}>{formatJobDuration(job.window.longestMs)}</td>
                    <td
                      style={{
                        ...td,
                        ...numeric,
                        ...(job.window.failures > 0 ? { color: "var(--color-error)", fontWeight: 600 } : {}),
                      }}
                    >
                      {job.window.failures}
                    </td>
                    <td style={{ ...td, maxWidth: "28rem", overflowWrap: "anywhere" }}>
                      {job.window.lastFailure ? (
                        <>
                          <span style={muted}>{when(job.window.lastFailure.startedAt)} </span>
                          {job.window.lastFailure.error ?? "no message"}
                        </>
                      ) : (
                        <span style={muted}>—</span>
                      )}
                    </td>
                    <td style={{ ...td, ...numeric }}>{job.queueDepth ?? "—"}</td>
                    <td style={{ ...td, ...numeric }}>
                      {job.load?.waiting ?? "—"}
                      {job.load?.since && (
                        <div style={{ fontSize: "0.75rem", ...muted }}>
                          for {formatJobDuration(Math.max(0, summary.at.getTime() - job.load.since.getTime()))}
                        </div>
                      )}
                    </td>
                    <td style={{ ...td, ...numeric }}>{job.load?.inHand ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
