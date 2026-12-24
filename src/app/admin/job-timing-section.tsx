import type { CSSProperties } from "react";
import type { AdminJobTimingSummary } from "@/lib/admin-job-timing";
import type { JobNow, JobsNow } from "@/lib/platform/jobs-now-rules";
import { formatJobDuration } from "@/lib/platform/job-timing-rules";

// Background job timing on the administrator's panel (#3315): one row per job of the registry —
// its last run, how long it took, the last 24 hours' average and longest, failures with the last
// error, and what a queue holds — how many processes do the work, and how long the event loop was
// blocked; and before the runs, which jobs run now and which come next (#3636). Read when the page is
// opened; nothing here changes anything.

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

const CLASS_MEANS = {
  interactive: "a person looks at the screen until it is done",
  soon: "a person wants the result, but does not look at the screen for it",
  background: "nobody waits",
  housekeeping: "nobody would miss it for a day",
} as const;

function stateOf(job: JobNow): string {
  if (job.state !== "later") return job.state;
  return job.until ? `later, not before ${when(job.until)}` : "later, on hold";
}

/** What runs at this moment, what waits and in what order (#3636). Ages count from when it was read. */
function JobsNowTable({ now }: { now: JobsNow }) {
  const { readAt, jobs } = now;
  if (!readAt) return <p style={{ margin: "0 0 1.25rem", fontSize: "0.875rem", ...muted }}>No process has said yet what runs now.</p>;
  const age = (since: Date | null) => (since ? formatJobDuration(Math.max(0, readAt.getTime() - since.getTime())) : "—");
  const unlisted = now.waiting + now.later - jobs.filter((job) => job.state !== "running").length;
  return (
    <div data-testid="jobs-now" style={{ marginBottom: "1.25rem" }}>
      <p style={{ margin: "0 0 0.5rem", fontSize: "0.875rem", color: "var(--color-text-primary)" }}>
        <strong>
          {now.running} running, {now.waiting} waiting, {now.later} later
        </strong>{" "}
        <span style={muted}>as of {when(readAt)}</span>
      </p>
      {jobs.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={th}>Job</th>
                <th style={th}>State</th>
                <th style={{ ...th, textAlign: "right" }}>Place</th>
                <th style={th}>Class</th>
                <th style={{ ...th, textAlign: "right" }}>Queued for</th>
                <th style={{ ...th, textAlign: "right" }}>Running for</th>
                <th style={{ ...th, textAlign: "right" }}>Attempt</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job, i) => (
                <tr key={i}>
                  <td style={td}>
                    <span style={{ fontWeight: 600 }}>{job.job}</span>{" "}
                    <span style={{ fontSize: "0.75rem", ...muted }}>{kindLabel(job.kind)}</span>
                  </td>
                  <td style={td}>{stateOf(job)}</td>
                  <td style={{ ...td, ...numeric }}>{job.place === 1 ? "next" : (job.place ?? "—")}</td>
                  <td style={td} title={CLASS_MEANS[job.class]}>
                    {job.class}
                  </td>
                  <td style={{ ...td, ...numeric }}>{age(job.queuedAt)}</td>
                  <td style={{ ...td, ...numeric }}>{age(job.startedAt)}</td>
                  <td style={{ ...td, ...numeric }}>{job.attempt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p style={{ margin: "0.5rem 0 0", fontSize: "0.8125rem", ...muted }}>
        {jobs.length === 0 && "Nothing runs or waits now. "}
        {unlisted > 0 && `${unlisted} more are not listed: only the first of each queue are. `}
        The place is what would be taken next if nothing new came. A job that has waited too long can come before a
        higher class, or take turns with it.
      </p>
    </div>
  );
}

export function JobTimingSection({ summary, now }: { summary: AdminJobTimingSummary; now: JobsNow }) {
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

      <JobsNowTable now={now} />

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
