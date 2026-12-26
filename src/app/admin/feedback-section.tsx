"use client";

import { useState, useTransition, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { baseBtn } from "@/app/button-style";
import { CONTROL_HEIGHT, formControl, multiLineFormControl } from "@/app/control-style";
import { DialogActions, DialogBody, DialogFormColumns, DialogShell, FORM_DIALOG_COLUMNS_WIDTH } from "@/app/dialog-shell";
import { useToast } from "@/app/toast-provider";
import { TextArea, TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import {
  FEEDBACK_ISSUE_URL_MAX,
  FEEDBACK_KIND_LABELS,
  FEEDBACK_MESSAGE_MAX,
  FEEDBACK_NOTE_MAX,
  FEEDBACK_STATUSES,
  FEEDBACK_STATUS_LABELS,
  feedbackExcerpt,
  isFeedbackKind,
  isFeedbackStatus,
  type FeedbackStatus,
} from "@/lib/feedback-rules";
import { deleteFeedbackReportAction, updateFeedbackReportAction } from "@/app/actions/admin";
import { RowActionsMenu } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { filesLeft, type PanelClosing } from "./admin-panel";
import { THUMB_OBJECT_FIT } from "@/app/photo-viewer";
import { formatAttachmentSize } from "@/lib/conversation-attachment-rules";

// The reports sent with "Send feedback", in the administrator's panel (#2720): the list, narrowed
// by status or to a number (#3687), and one report opened with everything sent with it, the conversation with its sender (#3639),
// and what an administrator sets — its status, the issue it became, the commit that fixes it, a note. One can
// be deleted for good, and one whose sender's account is closed says when it goes with it (#3652).

export interface PanelReport {
  id: string;
  /** What its sender calls it (#3687); two reports can share one. */
  number: string;
  createdAt: string;
  updatedAt: string;
  source: string;
  kind: string;
  message: string;
  status: string;
  issueUrl: string | null;
  adminNote: string | null;
  contact: string | null;
  route: string;
  sharedPage: string | null;
  appVersion: string;
  userAgent: string | null;
  viewport: string | null;
  language: string | null;
  timeZone: string | null;
  theme: string | null;
  recentErrors: string | null;
  /** When it was closed, when its fix was committed and when it became done here (#3639). */
  closedAt: string | null;
  fixCommitSha: string | null;
  fixCommittedAt: string | null;
  doneAt: string | null;
  user: { name: string; email: string; closing: PanelClosing | null } | null;
  collection: { name: string; slug: string } | null;
  /** The pictures sent with it (#2727), oldest first. */
  attachments: { id: string; fileName: string; sizeBytes: number }[];
  /** The conversation about it (#3639), oldest first. */
  comments: { author: string; createdAt: string; message: string; reopened: boolean }[];
}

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
};

const td: CSSProperties = {
  padding: "0.5rem 0.75rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  borderBottom: "1px solid var(--color-border)",
  verticalAlign: "top",
};

const field: CSSProperties = {
  ...formControl,
  width: "100%",
  padding: "0 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-primary)",
  fontSize: "0.875rem",
};

const label: CSSProperties = {
  display: "block",
  margin: "0 0 0.375rem",
  fontSize: "0.8125rem",
  fontWeight: 600,
  color: "var(--color-text-secondary)",
};

function when(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

function statusLabel(status: string): string {
  return isFeedbackStatus(status) ? FEEDBACK_STATUS_LABELS[status] : status;
}

function kindLabel(kind: string): string {
  return isFeedbackKind(kind) ? FEEDBACK_KIND_LABELS[kind] : kind;
}

/** A resolved report's fix, when one was named: whether this installation runs it yet. */
function fixState(report: PanelReport): string | null {
  if (report.status !== "resolved" || !report.fixCommittedAt) return null;
  return report.doneAt ? `In this version since ${when(report.doneAt)}` : "Not in this version yet";
}

function sender(report: PanelReport): string {
  if (report.user) return report.user.email;
  if (report.contact) return `${report.contact} (visitor)`;
  return report.source === "shared" ? "Visitor of a shared page" : "Deleted account";
}

/** When a report goes with its sender's account, which was deleted (#3652). */
function goesWithAccount(report: PanelReport): string | null {
  const closing = report.user?.closing;
  if (!closing) return null;
  return closing.state === "deleting" ? "Being deleted with its account" : `Will be deleted with its account on ${closing.deletedFrom.slice(0, 10)}`;
}

/** Where it was sent from: the page's address, or that a collector's assistant sent it (#3638). */
function sentFrom(report: PanelReport): string {
  return report.source === "mcp" ? "Sent by an assistant (MCP)" : report.route;
}

function chip(active: boolean): CSSProperties {
  return {
    ...baseBtn,
    cursor: "pointer",
    minHeight: "2rem",
    padding: "0.25rem 0.75rem",
    background: active ? "var(--color-accent-soft)" : "transparent",
    color: active ? "var(--color-accent)" : "var(--color-text-secondary)",
    border: `1px solid ${active ? "var(--color-accent-border)" : "var(--color-border-strong)"}`,
  };
}

/** Finds a report by its number, among every report there is and not only those listed (#3687). */
function NumberSearch({ searched }: { searched: string | null }) {
  const router = useRouter();
  const [typed, setTyped] = useState(searched ?? "");
  const [isPending, startTransition] = useTransition();
  const show = (number: string) =>
    startTransition(() => router.push(number ? `/admin?number=${encodeURIComponent(number)}` : "/admin", { scroll: false }));

  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        show(typed.trim());
      }}
      style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}
    >
      <TextInput
        aria-label="Report number"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        placeholder="Number, e.g. 4W8PM"
        maxLength={20}
        style={{ ...field, width: "12rem" }}
      />
      <button type="submit" disabled={isPending} style={{ ...chip(false), minHeight: CONTROL_HEIGHT }}>
        Find
      </button>
      {searched && (
        <button type="button" disabled={isPending} onClick={() => show("")} style={{ ...chip(false), minHeight: CONTROL_HEIGHT }}>
          Show all
        </button>
      )}
    </form>
  );
}

/** `searched` is the number typed into the search, whose matches `reports` then are. */
export function FeedbackSection({ reports, total, searched }: { reports: PanelReport[]; total: number; searched: string | null }) {
  const [status, setStatus] = useState<FeedbackStatus | "all">(searched ? "all" : "new");
  const [openId, setOpenId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const shown = status === "all" ? reports : reports.filter((report) => report.status === status);
  const open = reports.find((report) => report.id === openId) ?? null;
  const deleting = reports.find((report) => report.id === deletingId) ?? null;
  const counts = new Map<string, number>();
  for (const report of reports) counts.set(report.status, (counts.get(report.status) ?? 0) + 1);

  return (
    <section style={card}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", marginBottom: "0.75rem" }}>
        <h2 style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 600, color: "var(--color-text-primary)" }}>Feedback reports</h2>
        <NumberSearch searched={searched} />
      </div>
      <div role="radiogroup" aria-label="Status" style={{ display: "flex", gap: "0.5rem", marginBottom: "1rem", flexWrap: "wrap" }}>
        {FEEDBACK_STATUSES.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={status === option}
            onClick={() => setStatus(option)}
            style={chip(status === option)}
          >
            {FEEDBACK_STATUS_LABELS[option]} ({counts.get(option) ?? 0})
          </button>
        ))}
        <button type="button" role="radio" aria-checked={status === "all"} onClick={() => setStatus("all")} style={chip(status === "all")}>
          All ({reports.length})
        </button>
      </div>
      {total > reports.length && (
        <p style={{ margin: "0 0 0.75rem", fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
          Showing the newest {reports.length} of {total}.
        </p>
      )}
      {shown.length === 0 ? (
        <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--color-text-muted)" }}>
          {searched ? `No report has the number “${searched}”.` : status === "all" ? "No reports yet." : `No reports in “${FEEDBACK_STATUS_LABELS[status]}”.`}
        </p>
      ) : (
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th style={th}>Number</th>
              <th style={th}>Sent</th>
              <th style={th}>Kind</th>
              <th style={th}>Report</th>
              <th style={th}>From</th>
              <th style={th}>Page</th>
              <th style={th}>Status</th>
              <th style={th}>Issue</th>
              <th style={{ ...th, width: "2.5rem" }} />
            </tr>
          </thead>
          <tbody>
            {shown.map((report) => (
              <tr key={report.id}>
                <td style={{ ...td, whiteSpace: "nowrap" }}>{report.number}</td>
                <td style={{ ...td, whiteSpace: "nowrap" }}>{when(report.createdAt)}</td>
                <td style={td}>{kindLabel(report.kind)}</td>
                <td style={td}>
                  <button
                    type="button"
                    onClick={() => setOpenId(report.id)}
                    style={{
                      background: "none",
                      border: "none",
                      padding: 0,
                      font: "inherit",
                      textAlign: "left",
                      color: "var(--color-accent)",
                      cursor: "pointer",
                    }}
                  >
                    {feedbackExcerpt(report.message)}
                  </button>
                </td>
                <td style={td}>
                  {sender(report)}
                  {goesWithAccount(report) && (
                    <div style={{ fontSize: "0.75rem", color: "var(--color-text-secondary)" }}>{goesWithAccount(report)}</div>
                  )}
                </td>
                <td style={{ ...td, color: "var(--color-text-muted)", wordBreak: "break-all" }}>{sentFrom(report)}</td>
                <td style={{ ...td, whiteSpace: "nowrap" }}>
                  {statusLabel(report.status)}
                  {report.comments.at(-1)?.author === "reporter" && (
                    <div style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>The sender wrote last</div>
                  )}
                </td>
                <td style={{ ...td, whiteSpace: "nowrap" }}>
                  {report.issueUrl ? (
                    <a href={report.issueUrl} target="_blank" rel="noreferrer" style={{ color: "var(--color-accent)" }}>
                      #{report.issueUrl.split("/").pop()}
                    </a>
                  ) : (
                    "—"
                  )}
                </td>
                <td style={td}>
                  <RowActionsMenu
                    ariaLabel={`Actions for report ${report.number}`}
                    actions={[
                      {
                        key: "delete",
                        label: "Delete report…",
                        icon: "delete",
                        danger: true,
                        onSelect: () => setDeletingId(report.id),
                      },
                    ]}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && <ReportDialog key={open.id} report={open} onClose={() => setOpenId(null)} />}
      {deleting && <DeleteReportDialog key={deleting.id} report={deleting} onClose={() => setDeletingId(null)} />}
    </section>
  );
}

function DeleteReportDialog({ report, onClose }: { report: PanelReport; onClose: () => void }) {
  const { toast } = useToast();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function submit() {
    setError(null);
    startTransition(async () => {
      const result = await deleteFeedbackReportAction(report.id);
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      toast(result.bytesDeleted === false ? { message: filesLeft("Report deleted"), tone: "info" } : { message: "Report deleted" });
      onClose();
    });
  }

  return (
    <DialogShell title="Delete report" onClose={onClose} dismissable={!isPending}>
      <DialogBody>
        <p style={{ margin: "0 0 0.75rem", fontSize: "0.9375rem", lineHeight: 1.6, color: "var(--color-text-primary)", wordBreak: "break-word" }}>
          “{feedbackExcerpt(report.message)}”
        </p>
        <p style={{ margin: 0, fontSize: "0.9375rem", lineHeight: 1.6, color: "var(--color-text-primary)" }}>
          This deletes report {report.number} from {sender(report)} with its conversation and its pictures. It cannot be undone.
        </p>
      </DialogBody>
      <DialogActions
        actionLabel={isPending ? "Deleting…" : "Delete report"}
        variant="destructive"
        disabled={isPending}
        onCancel={onClose}
        onAction={submit}
        error={error}
      />
    </DialogShell>
  );
}

function Fact({ name, value }: { name: string; value: string | null }) {
  if (!value) return null;
  return (
    <>
      <dt style={{ color: "var(--color-text-muted)" }}>{name}</dt>
      <dd style={{ margin: 0, wordBreak: "break-word", whiteSpace: "pre-wrap" }}>{value}</dd>
    </>
  );
}

/** The pictures sent with a report (#2727): thumbnails, each opening the file as it came. */
function Pictures({ attachments }: { attachments: PanelReport["attachments"] }) {
  return (
    <div style={{ marginBottom: "1rem" }}>
      <span style={label}>Pictures ({attachments.length})</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
        {attachments.map((attachment) => {
          const href = `/api/admin/feedback-attachments/${encodeURIComponent(attachment.id)}`;
          return (
            <a
              key={attachment.id}
              href={href}
              target="_blank"
              rel="noreferrer"
              aria-label={`${attachment.fileName}, ${formatAttachmentSize(attachment.sizeBytes)}`}
              style={{
                display: "block",
                width: "7rem",
                height: "5.25rem",
                border: "1px solid var(--color-border)",
                borderRadius: "0.375rem",
                background: "var(--color-bg-muted)",
                overflow: "hidden",
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- served by our own route, sized here */}
              <img
                src={`${href}?variant=thumb`}
                alt={attachment.fileName}
                style={{ width: "100%", height: "100%", objectFit: THUMB_OBJECT_FIT }}
              />
            </a>
          );
        })}
      </div>
    </div>
  );
}

/** What was written about a report (#3639), oldest first. */
function Conversation({ comments }: { comments: PanelReport["comments"] }) {
  return (
    <div style={{ marginBottom: "1rem" }}>
      <span style={label}>Conversation</span>
      <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "0.5rem" }}>
        {comments.map((comment, index) => (
          <li
            key={index}
            style={{
              padding: "0.5rem 0.75rem",
              border: "1px solid var(--color-border)",
              borderRadius: "0.375rem",
              background: comment.author === "support" ? "var(--color-bg-muted)" : "transparent",
            }}
          >
            <div style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
              {comment.author === "support" ? "Support" : "Sender"} · {when(comment.createdAt)}
              {comment.reopened && " · reopened the report"}
            </div>
            <div style={{ fontSize: "0.875rem", lineHeight: 1.5, whiteSpace: "pre-wrap", wordBreak: "break-word", color: "var(--color-text-primary)" }}>
              {comment.message}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

const textArea: CSSProperties = {
  ...field,
  ...multiLineFormControl,
  padding: "0.5rem 0.625rem",
  minHeight: "7rem",
  resize: "vertical",
  fontFamily: "inherit",
  lineHeight: 1.5,
};

function ReportDialog({ report, onClose }: { report: PanelReport; onClose: () => void }) {
  const { toast } = useToast();
  // Null until one is picked: a comment then has the report wait for its sender, and shows that it will.
  const [picked, setPicked] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [issueUrl, setIssueUrl] = useState(report.issueUrl ?? "");
  const [adminNote, setAdminNote] = useState(report.adminNote ?? "");
  const [fixCommitSha, setFixCommitSha] = useState(report.fixCommitSha ?? "");
  const [fixCommittedAt, setFixCommittedAt] = useState(report.fixCommittedAt ?? "");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Somebody who sent it signed in, and whose account is still there, can be written to.
  const conversation = report.user !== null;
  const writes = conversation && comment.trim().length > 0;
  const status = picked ?? (writes ? "waiting" : report.status);

  function save() {
    setError(null);
    startTransition(async () => {
      // The status and the fix go along only when they are meant to change: the sender may have answered or
      // reopened the report since the panel was drawn.
      const refixed = fixCommitSha !== (report.fixCommitSha ?? "") || fixCommittedAt !== (report.fixCommittedAt ?? "");
      const result = await updateFeedbackReportAction(report.id, {
        issueUrl,
        adminNote,
        ...(writes || status !== report.status ? { status } : {}),
        ...(refixed ? { fixCommitSha, fixCommittedAt } : {}),
        ...(writes ? { comment } : {}),
      });
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      toast({ message: writes ? "Comment sent" : "Report updated" });
      onClose();
    });
  }

  return (
    <DialogShell
      title={`${report.number} · ${kindLabel(report.kind)} · ${when(report.createdAt)}`}
      onClose={onClose}
      maxWidth={FORM_DIALOG_COLUMNS_WIDTH}
      dismissable={!isPending}
    >
      <form
        // Fills the panel, so the report scrolls between the header and the buttons, which stay in view.
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <DialogBody>
          <DialogFormColumns>
            <div>
              <span style={label}>Report</span>
              <p style={{ margin: "0 0 1rem", fontSize: "0.9375rem", lineHeight: 1.6, whiteSpace: "pre-wrap", wordBreak: "break-word", color: "var(--color-text-primary)" }}>
                {report.message}
              </p>
              {report.attachments.length > 0 && <Pictures attachments={report.attachments} />}
              {report.comments.length > 0 && <Conversation comments={report.comments} />}
              <span style={label}>Sent with it</span>
              <dl
                style={{
                  margin: 0,
                  display: "grid",
                  gridTemplateColumns: "max-content 1fr",
                  gap: "0.25rem 1rem",
                  fontSize: "0.8125rem",
                  color: "var(--color-text-primary)",
                }}
              >
                <Fact name="From" value={sender(report)} />
                <Fact name="Account" value={report.user ? `${report.user.name} <${report.user.email}>` : null} />
                <Fact name="Collection" value={report.collection ? `${report.collection.name} (/c/${report.collection.slug})` : null} />
                <Fact name="Page" value={sentFrom(report)} />
                <Fact name="Shared page" value={report.sharedPage} />
                <Fact name="Version" value={report.appVersion} />
                <Fact name="Browser" value={report.userAgent} />
                <Fact name="Window" value={report.viewport} />
                <Fact name="Language" value={report.language} />
                <Fact name="Time zone" value={report.timeZone} />
                <Fact name="Theme" value={report.theme} />
                <Fact name="Recent errors" value={report.recentErrors} />
                <Fact name="Closed" value={report.closedAt ? when(report.closedAt) : null} />
                <Fact name="Fix" value={fixState(report)} />
              </dl>
            </div>
            <div>
              {goesWithAccount(report) && (
                <p
                  style={{
                    margin: "0 0 1rem",
                    padding: "0.5rem 0.75rem",
                    border: "1px solid var(--color-border)",
                    borderRadius: "0.375rem",
                    background: "var(--color-bg-muted)",
                    fontSize: "0.8125rem",
                    lineHeight: 1.5,
                    color: "var(--color-text-primary)",
                  }}
                >
                  <strong>{goesWithAccount(report)}</strong>, with its conversation and pictures. Keep what you still need of it in an issue.
                </p>
              )}
              {conversation && (
                <>
                  <label htmlFor="feedback-comment" style={label}>
                    Comment for the sender
                  </label>
                  <TextArea
                    id="feedback-comment"
                    value={comment}
                    onChange={(event) => setComment(event.target.value)}
                    maxLength={FEEDBACK_MESSAGE_MAX}
                    rows={4}
                    placeholder="They read it as an answer from support"
                    style={{ ...textArea, marginBottom: "1rem" }}
                  />
                </>
              )}
              <label htmlFor="feedback-status" style={label}>
                Status
              </label>
              <select
                id="feedback-status"
                value={status}
                onChange={(event) => setPicked(event.target.value)}
                style={{ ...field, marginBottom: "1rem" }}
              >
                {FEEDBACK_STATUSES.filter((option) => option !== "waiting" || conversation || report.status === "waiting").map((option) => (
                  <option key={option} value={option}>
                    {FEEDBACK_STATUS_LABELS[option]}
                  </option>
                ))}
              </select>
              <label htmlFor="feedback-issue" style={label}>
                GitHub issue
              </label>
              <TextInput
                id="feedback-issue"
                type="url"
                value={issueUrl}
                onChange={(event) => setIssueUrl(event.target.value)}
                placeholder="https://github.com/owner/repo/issues/123"
                maxLength={FEEDBACK_ISSUE_URL_MAX}
                style={{ ...field, marginBottom: "1rem" }}
              />
              <label htmlFor="feedback-fix" style={label}>
                Fixed by commit
              </label>
              <TextInput
                id="feedback-fix"
                value={fixCommitSha}
                onChange={(event) => setFixCommitSha(event.target.value)}
                placeholder="SHA of the commit on main"
                maxLength={40}
                style={{ ...field, marginBottom: "0.5rem" }}
              />
              <TextInput
                aria-label="When it was committed"
                value={fixCommittedAt}
                onChange={(event) => setFixCommittedAt(event.target.value)}
                placeholder="Its committer time, 2026-12-25T10:20:16+01:00"
                maxLength={40}
                style={{ ...field, marginBottom: "1rem" }}
              />
              <label htmlFor="feedback-note" style={label}>
                Note
              </label>
              <TextArea
                id="feedback-note"
                value={adminNote}
                onChange={(event) => setAdminNote(event.target.value)}
                maxLength={FEEDBACK_NOTE_MAX}
                rows={5}
                style={textArea}
              />
            </div>
          </DialogFormColumns>
        </DialogBody>
        <DialogActions
          actionLabel={isPending ? "Saving…" : "Save"}
          disabled={isPending}
          onCancel={onClose}
          error={error}
        />
      </form>
    </DialogShell>
  );
}
