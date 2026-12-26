import "server-only";
import {
  FeedbackAttachmentError,
  countSignedInFeedback,
  getOwnFeedbackReport,
  listOwnFeedbackReports,
  sendFeedbackReport,
} from "../../feedback";
import { commentOnOwnReport, reopenOwnReport, type OwnReportWrite } from "../../feedback-conversation";
import { FEEDBACK_REOPEN_DAYS, reporterStatus } from "../../feedback-lifecycle";
import { MAX_FEEDBACK_ATTACHMENTS, MAX_MCP_FEEDBACK_BYTES } from "../../feedback-attachment-rules";
import {
  FEEDBACK_KINDS,
  FEEDBACK_MESSAGE_MAX,
  MCP_FEEDBACK_ROUTE,
  SIGNED_IN_LIMIT,
  parseFeedbackSubmission,
} from "../../feedback-rules";
import { feedbackNumber } from "../../feedback-number";
import { ApiError, invalidRequest, notFound } from "../errors";
import { listResponse, parseListWindow } from "../list";
import { agentOwnReportDetail, agentOwnReportRow, readFeedbackPictures, reportRefused } from "../my-feedback-reads";
import { requiredString, stringList } from "../params";
import type { Operation } from "../types";

// A collector's own reports about the app, through MCP (#3638): sending one as *Send feedback* does,
// reading those they have sent, and the conversation about one (#3639). They are about the installation and not about a collection, so they
// are **not** in `OPERATIONS` (`admin-registry.ts`, `REPORTER_OPERATIONS`) and read no collection.
//
// **It is the dialog's own way in**: the same checks, the same hourly count, the same notification. What
// differs is what an assistant does not have: no screen, no browser, no collection.
//
// **A connection that may only read can use them all**, sending included (the owner, 2026-12-25): the
// collector talks to whoever runs the app, and nothing in a collection changes.
//
// **They act for the account and not for what the connection reaches**: one given a single collection
// sees every report the account has sent, because a report is about the app and not about a collection.

const STATUS_WORDS =
  "`status` is `new` (nobody has read it yet), `accepted` (read and taken up), `in_progress` (somebody is working on it), `waiting` (there is a question for the collector: answer it with comment_on_my_feedback), `fix_ready` (the fix is made and comes with the next update of this installation), `done` (settled; where a fix was named, the version in use has it) or `closed` (closed without a change)";

const FEEDBACK_ID = {
  name: "feedback_id",
  in: "path",
  type: "string",
  required: true,
  description: "The report's id, from send_feedback or list_my_feedback.",
} as const;

const noSuchReport = () => notFound("This account has sent no report with that id. Call list_my_feedback for those it has sent.");

function tooMany(retryAfter: number, notDone: string): ApiError {
  const minutes = Math.ceil(retryAfter / 60);
  return new ApiError(
    "rate_limited",
    `This account has sent ${SIGNED_IN_LIMIT} reports within an hour, comments on them counted, which is the most it may. ${notDone}: wait ${minutes} ${minutes === 1 ? "minute" : "minutes"} and send it again.`,
    undefined,
    retryAfter
  );
}

/** The report after a comment or a reopening, or why there was none. */
function answerOf(result: OwnReportWrite) {
  switch (result.outcome) {
    case "written":
      return agentOwnReportDetail(result.report, new Date());
    case "refused":
      throw invalidRequest(`${result.message} Nothing was sent.`);
    case "not_found":
      throw noSuchReport();
    case "closed":
      throw invalidRequest(
        result.reopenUntil
          ? `This report is closed, so it takes no comment. Reopen it with reopen_my_feedback and the collector's reason, until ${result.reopenUntil.toISOString()}.`
          : TOO_LATE
      );
    case "open":
      throw invalidRequest("This report is open, so there is nothing to reopen. Write to it with comment_on_my_feedback.");
    case "too_late":
      throw invalidRequest(TOO_LATE);
    case "rate_limited":
      throw tooMany(result.retryAfter, "The comment was not sent");
  }
}

const TOO_LATE = `This report is closed, and a report can be reopened with reopen_my_feedback only within ${FEEDBACK_REOPEN_DAYS} days. Send a new one with send_feedback that names this one by its number.`;

export const sendFeedbackOperation: Operation = {
  name: "send_feedback",
  method: "POST",
  path: "/my-feedback",
  description:
    "Send a report about Stamporama itself — an error, a missing function, a question about how it works — to whoever runs this installation, as “Send feedback” in the app does. It is about the app and not about the collection, and it goes out in the collector's name. Leave out names, addresses and other details of buyers, sellers and other contacts, unless the collector wants them in. Afterwards tell the collector what you sent.",
  writes: true,
  readScopeSuffices: true,
  instance: true,
  parameters: [
    {
      name: "kind",
      in: "body",
      type: "string",
      required: true,
      description: "`problem` — something does not work; `idea` — something is missing or could be better; `question`.",
      values: FEEDBACK_KINDS,
    },
    {
      name: "message",
      in: "body",
      type: "string",
      required: true,
      description: `The report, up to ${FEEDBACK_MESSAGE_MAX.toLocaleString("en-US")} characters: what was done, what was expected and what happened, with the tool's name and its error where a tool failed. Nothing else says where it happened.`,
    },
    {
      name: "attachments",
      in: "body",
      type: "string[]",
      required: false,
      description: `Pictures, such as a screenshot: at most ${MAX_FEEDBACK_ATTACHMENTS}, and ${MAX_MCP_FEEDBACK_BYTES.toLocaleString("en-US")} bytes together before base64 (larger ones can be sent from the app), one string each with a field per line written \`name=value\`: \`data\` (the file's bytes in base64; a \`data:…;base64,\` prefix is fine, and it may wrap over lines) is required, \`name\` (the file's name, e.g. \`screen.png\`) is optional. PNG, JPEG or WebP, read from the bytes; one that is refused refuses the whole report.`,
    },
  ],
  result: {
    kind: "object",
    description:
      "The report's `id`, its `number` and its `status`, `new`. Tell the collector the number: it is what the app and its mails call the report. Read it again with get_my_feedback, by the `id`.",
  },
  handler: async (context, params) => {
    const parsed = parseFeedbackSubmission({
      kind: requiredString(params, "kind"),
      message: requiredString(params, "message"),
      route: MCP_FEEDBACK_ROUTE,
    });
    if (!parsed.ok) throw reportRefused(parsed.message);
    const files = readFeedbackPictures(stringList(params, "attachments"));

    const counted = await countSignedInFeedback(context.ownerId);
    if (!counted.ok) throw tooMany(counted.retryAfter, "The report was not sent");
    try {
      const { id } = await sendFeedbackReport({ userId: context.ownerId, through: "mcp" }, parsed.submission, files);
      return { id, number: feedbackNumber(id), status: reporterStatus({ status: "new", fixCommittedAt: null, doneAt: null }) };
    } catch (error) {
      if (error instanceof FeedbackAttachmentError) throw reportRefused(error.message);
      throw error;
    }
  },
};

export const listMyFeedbackOperation: Operation = {
  name: "list_my_feedback",
  method: "GET",
  path: "/my-feedback",
  description:
    "List the reports about Stamporama this account has sent, from the app with “Send feedback” and with send_feedback, and where each stands. The one that changed last comes first.",
  writes: false,
  instance: true,
  parameters: [],
  result: {
    kind: "list",
    description: `Each report's \`id\`, its \`number\` (what the app and its mails call it, such as 4W8PM; two reports can share one, so the tools take the \`id\`), \`kind\`, the start of its message (\`excerpt\`), \`status\`, when it was sent (\`createdAt\`) and last changed (\`updatedAt\`), and who wrote last in its conversation (\`lastCommentBy\`: \`you\` is the collector, \`support\` whoever runs the installation; null while nobody has). Read a report in full with get_my_feedback. ${STATUS_WORDS}.`,
  },
  handler: async (context, params) => {
    const window = parseListWindow(params);
    const { reports, total } = await listOwnFeedbackReports(context.ownerId, window);
    return listResponse(reports.map(agentOwnReportRow), total, window);
  },
};

export const getMyFeedbackOperation: Operation = {
  name: "get_my_feedback",
  method: "GET",
  path: "/my-feedback/{feedback_id}",
  description:
    "Read one of the reports about Stamporama this account has sent: where it stands, and the conversation about it with whoever runs this installation.",
  writes: false,
  instance: true,
  parameters: [FEEDBACK_ID],
  result: {
    kind: "object",
    description: `The report with its \`number\`, its whole \`message\`, its pictures (\`attachments\`: \`name\`, \`type\`, \`bytes\`; a closed report loses them after 90 days), its \`comments\`, oldest first (\`by\`: \`you\` is the collector, \`support\` whoever runs the installation, whose answers an AI assistant may have written; \`createdAt\`; \`message\`; \`reopened\` on the reason for a reopening), and whether it can be commented on (\`canComment\`) or reopened (\`canReopen\`, \`reopenUntil\`). ${STATUS_WORDS}.`,
  },
  handler: async (context, params) => {
    const report = await getOwnFeedbackReport(context.ownerId, requiredString(params, "feedback_id"));
    if (!report) throw noSuchReport();
    return agentOwnReportDetail(report, new Date());
  },
};

const IN_THEIR_NAME =
  "It goes to whoever runs this installation, in the collector's name. Leave out names, addresses and other details of buyers, sellers and other contacts, unless the collector wants them in. Afterwards tell the collector what you wrote.";

export const commentOnMyFeedbackOperation: Operation = {
  name: "comment_on_my_feedback",
  method: "POST",
  path: "/my-feedback/{feedback_id}/comments",
  description: `Answer a question asked in one of this account's reports about Stamporama, or add something to it, while the report is open. ${IN_THEIR_NAME}`,
  writes: true,
  readScopeSuffices: true,
  instance: true,
  parameters: [
    FEEDBACK_ID,
    {
      name: "message",
      in: "body",
      type: "string",
      required: true,
      description: `The comment, up to ${FEEDBACK_MESSAGE_MAX.toLocaleString("en-US")} characters of text. An answer says what the collector said, not what you suppose.`,
    },
  ],
  result: {
    kind: "object",
    description:
      "The report as get_my_feedback gives it, with the comment in it. An answer to a question gives the report back the status it had before. A closed report takes no comment: reopen it with reopen_my_feedback.",
  },
  handler: async (context, params) =>
    answerOf(await commentOnOwnReport(context.ownerId, requiredString(params, "feedback_id"), requiredString(params, "message"))),
};

export const reopenMyFeedbackOperation: Operation = {
  name: "reopen_my_feedback",
  method: "POST",
  path: "/my-feedback/{feedback_id}/reopen",
  description: `Reopen one of this account's reports about Stamporama that is \`done\` or \`closed\`, with the reason, within ${FEEDBACK_REOPEN_DAYS} days: when the problem is still there, or the collector does not agree. ${IN_THEIR_NAME}`,
  writes: true,
  readScopeSuffices: true,
  instance: true,
  parameters: [
    FEEDBACK_ID,
    {
      name: "reason",
      in: "body",
      type: "string",
      required: true,
      description: `Why it is not settled, up to ${FEEDBACK_MESSAGE_MAX.toLocaleString("en-US")} characters: what still happens, or what was missed.`,
    },
  ],
  result: {
    kind: "object",
    description: "The report as get_my_feedback gives it: `new` again, with the reason as the last of its comments.",
  },
  handler: async (context, params) =>
    answerOf(await reopenOwnReport(context.ownerId, requiredString(params, "feedback_id"), requiredString(params, "reason"))),
};
