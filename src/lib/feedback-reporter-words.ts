import type { ReporterStatus } from "./feedback-lifecycle";

// The words *My feedback* says a report's status in (#3640; the owner, 2026-12-25). Which status it is
// belongs to `feedback-lifecycle.ts`. Pure, so the screen imports it and `pnpm test:unit` holds it.

export const REPORTER_STATUS_LABELS: Record<ReporterStatus, string> = {
  new: "New",
  accepted: "Accepted",
  in_progress: "In progress",
  waiting: "Waiting on you",
  fix_ready: "Fix ready, awaiting release",
  done: "Done",
  closed: "Closed without change",
};

const SENTENCES: Record<ReporterStatus, string> = {
  new: "Nobody has looked at it yet.",
  accepted: "It was read and is on our list.",
  in_progress: "Somebody is working on it.",
  waiting: "There is a question for you below.",
  fix_ready: "It reaches you with the next update.",
  done: "It is settled. If something was changed, it is in the version you use.",
  closed: "The conversation says why.",
};

/** What a status means for the sender, or null where the sentence would promise a reason nobody wrote. */
export function reporterStatusSentence(status: ReporterStatus, supportWrote: boolean): string | null {
  return status === "closed" && !supportWrote ? null : SENTENCES[status];
}

/** Under a conversation, once: who may be writing. */
export const SUPPORT_MAY_BE_AI = "Answers from Support may be written by an AI assistant.";

/** A new report's text when the one it is about can no longer be reopened: it names that one, by its number
 *  for whoever triages and by its own words for the sender. */
export function followUpMessage(report: { number: string; excerpt: string; sentOn: string }): string {
  return `About my report ${report.number} of ${report.sentOn}: “${report.excerpt}”\n\n`;
}
