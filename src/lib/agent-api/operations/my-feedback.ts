import "server-only";
import {
  FeedbackAttachmentError,
  countSignedInFeedback,
  getOwnFeedbackReport,
  listOwnFeedbackReports,
  sendFeedbackReport,
} from "../../feedback";
import { MAX_FEEDBACK_ATTACHMENTS, MAX_MCP_FEEDBACK_BYTES } from "../../feedback-attachment-rules";
import {
  FEEDBACK_KINDS,
  FEEDBACK_MESSAGE_MAX,
  MCP_FEEDBACK_ROUTE,
  SIGNED_IN_LIMIT,
  parseFeedbackSubmission,
  reporterStatus,
} from "../../feedback-rules";
import { ApiError, notFound } from "../errors";
import { listResponse, parseListWindow } from "../list";
import { agentOwnReportDetail, agentOwnReportRow, readFeedbackPictures, reportRefused } from "../my-feedback-reads";
import { requiredString, stringList } from "../params";
import type { Operation } from "../types";

// A collector's own reports about the app, through MCP (#3638): sending one as *Report a problem* does,
// and reading those they have sent. They are about the installation and not about a collection, so they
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
  "`status` is `new` (nobody has read it yet), `accepted` (read and taken up), `done` (settled; it does not say whether a change is in the version this installation runs) or `closed` (nothing will be done)";

export const sendFeedbackOperation: Operation = {
  name: "send_feedback",
  method: "POST",
  path: "/my-feedback",
  description:
    "Send a report about Stamporama itself — an error, a missing function, a question about how it works — to whoever runs this installation, as “Report a problem” in the app does. It is about the app and not about the collection, and it goes out in the collector's name. Leave out names, addresses and other details of buyers, sellers and other contacts, unless the collector wants them in. Afterwards tell the collector what you sent.",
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
    description: "The report's `id` and its `status`, `new`. Read it again with get_my_feedback.",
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
    if (!counted.ok) {
      const minutes = Math.ceil(counted.retryAfter / 60);
      throw new ApiError(
        "rate_limited",
        `This account has sent ${SIGNED_IN_LIMIT} reports within an hour, which is the most it may. The report was not sent: wait ${minutes} ${minutes === 1 ? "minute" : "minutes"} and send it again.`,
        undefined,
        counted.retryAfter
      );
    }
    try {
      const { id } = await sendFeedbackReport({ userId: context.ownerId, through: "mcp" }, parsed.submission, files);
      return { id, status: reporterStatus("new") };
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
    "List the reports about Stamporama this account has sent, from the app with “Report a problem” and with send_feedback, and where each stands. The one that changed last comes first.",
  writes: false,
  instance: true,
  parameters: [],
  result: {
    kind: "list",
    description: `Each report's \`id\`, \`kind\`, the start of its message (\`excerpt\`), \`status\`, when it was sent (\`createdAt\`) and last changed (\`updatedAt\`), and \`lastCommentBy\`, null while nobody has written in it. Read a report in full with get_my_feedback. ${STATUS_WORDS}.`,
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
  description: "Read one of the reports about Stamporama this account has sent, and where it stands.",
  writes: false,
  instance: true,
  parameters: [
    {
      name: "feedback_id",
      in: "path",
      type: "string",
      required: true,
      description: "The report's id, from send_feedback or list_my_feedback.",
    },
  ],
  result: {
    kind: "object",
    description: `The report with its whole \`message\`, its pictures (\`attachments\`: \`name\`, \`type\`, \`bytes\`; a closed report loses them after 90 days), its \`comments\`, and whether it can be commented on (\`canComment\`) or reopened (\`canReopen\`, \`reopenUntil\`). ${STATUS_WORDS}.`,
  },
  handler: async (context, params) => {
    const report = await getOwnFeedbackReport(context.ownerId, requiredString(params, "feedback_id"));
    if (!report) throw notFound("This account has sent no report with that id. Call list_my_feedback for those it has sent.");
    return agentOwnReportDetail(report);
  },
};
