import "server-only";
import { isAdmin } from "../admin-access";
import { feedbackEnabled } from "../feedback-setting";
import { LIST_COLLECTIONS_TOOL } from "./mcp-reach";
import { OPERATIONS } from "./registry";
import {
  commentFeedbackOperation,
  getFeedbackAttachmentOperation,
  getFeedbackOperation,
  listFeedbackOperation,
  updateFeedbackOperation,
} from "./operations/feedback";
import {
  commentOnMyFeedbackOperation,
  getMyFeedbackOperation,
  listMyFeedbackOperation,
  reopenMyFeedbackOperation,
  sendFeedbackOperation,
} from "./operations/my-feedback";
import { getJobTimingOperation, listJobRunsOperation } from "./operations/job-timing";
import type { Operation } from "./types";
import { VIEW_ONLY_OPERATIONS } from "./view-registry";

// The administrator's operations (#2720) — a second, short list beside `OPERATIONS`, and
// deliberately not part of it.
//
// `OPERATIONS` is the contract of `/api/v1` and of every Assistant token: it is about one
// collection, and its OpenAPI document is what any token-holder reads. These are about the
// **instance** — the feedback reports, and background job timing (#3316) — so they are offered on `/api/mcp` only, and only to a
// credential whose account is an administrator. For anyone else they do not exist: absent from
// `tools/list`, and a call by name is answered exactly as a call to a tool that was never there.
// The scope check is the ordinary one, so a `read` credential is still refused on `update_feedback`.

/** Those about feedback reports, offered only where the installation takes them (#3477). */
const FEEDBACK_OPERATIONS: readonly Operation[] = [
  listFeedbackOperation,
  getFeedbackOperation,
  getFeedbackAttachmentOperation,
  updateFeedbackOperation,
  commentFeedbackOperation,
];

/**
 * A collector's own reports about the app (#3638): sending one, reading those they have sent, and writing about one (#3639). Another
 * short list, for the reasons above — they are about the installation and take no collection — but offered
 * to every account, wherever the installation takes feedback.
 */
export const REPORTER_OPERATIONS: readonly Operation[] = [
  sendFeedbackOperation,
  listMyFeedbackOperation,
  getMyFeedbackOperation,
  commentOnMyFeedbackOperation,
  reopenMyFeedbackOperation,
];

export const ADMIN_OPERATIONS: readonly Operation[] = [
  ...FEEDBACK_OPERATIONS,
  getJobTimingOperation,
  listJobRunsOperation,
];

/**
 * The tools one MCP caller may be offered: the registry, the view-only operations (#3237) and the
 * collector's own reports (#3638), plus the administrator's when it is one — without any of the feedback
 * tools where in-app feedback is off (#3477), and a call to one of those by name is then a call to a tool that does not exist. Which of them a *request* is offered is narrowed once more in
 * `mcp.ts`: the view-only ones go only to a request that declares the MCP Apps extension.
 */
export async function operationsForMcpCaller(ownerId: string): Promise<readonly Operation[]> {
  const takesFeedback = feedbackEnabled();
  const offered = [...OPERATIONS, ...VIEW_ONLY_OPERATIONS, ...(takesFeedback ? REPORTER_OPERATIONS : [])];
  if (!(await isAdmin(ownerId))) return offered;
  const forAdmin = takesFeedback
    ? ADMIN_OPERATIONS
    : ADMIN_OPERATIONS.filter((operation) => !FEEDBACK_OPERATIONS.includes(operation));
  return [...offered, ...forAdmin];
}

/** The name of every tool that `/api/mcp` can offer to anybody: what the figures of its calls start with (#3695). */
export const MCP_TOOL_NAMES: readonly string[] = [
  ...[...OPERATIONS, ...VIEW_ONLY_OPERATIONS, ...REPORTER_OPERATIONS, ...ADMIN_OPERATIONS].map(({ name }) => name),
  LIST_COLLECTIONS_TOOL,
];
