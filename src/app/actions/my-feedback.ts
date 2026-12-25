"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { commentOnOwnReport, reopenOwnReport, type OwnReportWrite } from "@/lib/feedback-conversation";
import { FEEDBACK_REOPEN_DAYS } from "@/lib/feedback-lifecycle";
import { setFeedbackMail } from "@/lib/feedback-news";
import { SIGNED_IN_LIMIT } from "@/lib/feedback-rules";
import { feedbackEnabled } from "@/lib/feedback-setting";
import { signInPath } from "@/lib/sign-in-redirect";
import { logError } from "@/lib/platform/server-log";

// What a person writes about their own reports from *My feedback* (#3640). Whose the report is, what may
// be done with it and how often is `feedback-conversation.ts`, as for the MCP tools; here it is said in
// the screen's words.

export type MyFeedbackActionState = { status: "success" } | { status: "error"; message: string };

const NO_REPORTS = "This installation does not take reports.";
const TOO_LATE = `A report can be reopened within ${FEEDBACK_REOPEN_DAYS} days after it was closed, and this one was closed earlier. Send a new one.`;

function refusal(result: Exclude<OwnReportWrite, { outcome: "written" }>): string {
  switch (result.outcome) {
    case "refused":
      return result.message;
    case "not_found":
      return "That report is not there any more.";
    case "closed":
      return result.reopenUntil ? "This report has been closed since. Reopen it to go on." : TOO_LATE;
    case "open":
      return "This report is open again. Send what you wrote as a comment.";
    case "too_late":
      return TOO_LATE;
    case "rate_limited": {
      const minutes = Math.ceil(result.retryAfter / 60);
      return `You have sent ${SIGNED_IN_LIMIT} reports and comments within an hour, which is the most. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
    }
  }
}

async function write(work: (userId: string) => Promise<OwnReportWrite>): Promise<MyFeedbackActionState> {
  if (!feedbackEnabled()) return { status: "error", message: NO_REPORTS };
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  try {
    const result = await work(session.user.id);
    return result.outcome === "written" ? { status: "success" } : { status: "error", message: refusal(result) };
  } catch (error) {
    logError("[feedback] could not write about a report", error);
    return { status: "error", message: "That could not be sent. Try again in a moment." };
  }
}

export async function commentOnMyFeedbackAction(reportId: string, message: string): Promise<MyFeedbackActionState> {
  return write((userId) => commentOnOwnReport(userId, String(reportId), String(message)));
}

export async function reopenMyFeedbackAction(reportId: string, reason: string): Promise<MyFeedbackActionState> {
  return write((userId) => reopenOwnReport(userId, String(reportId), String(reason)));
}

/** Whether the person is told by mail when a report of theirs is answered or done (#3643). */
export async function setFeedbackMailAction(on: boolean): Promise<MyFeedbackActionState> {
  if (!feedbackEnabled()) return { status: "error", message: NO_REPORTS };
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  try {
    await setFeedbackMail(session.user.id, on === true);
    return { status: "success" };
  } catch (error) {
    logError("[feedback] could not save whether to send mail", error);
    return { status: "error", message: "That could not be saved. Try again in a moment." };
  }
}
