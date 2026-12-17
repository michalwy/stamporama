import "server-only";
import { isAdmin } from "../admin-access";
import { OPERATIONS } from "./registry";
import {
  getFeedbackAttachmentOperation,
  getFeedbackOperation,
  listFeedbackOperation,
  updateFeedbackOperation,
} from "./operations/feedback";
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

export const ADMIN_OPERATIONS: readonly Operation[] = [
  listFeedbackOperation,
  getFeedbackOperation,
  getFeedbackAttachmentOperation,
  updateFeedbackOperation,
  getJobTimingOperation,
  listJobRunsOperation,
];

/**
 * The tools one MCP caller may be offered: the registry and the view-only operations (#3237), plus
 * the administrator's when it is one. Which of them a *request* is offered is narrowed once more in
 * `mcp.ts`: the view-only ones go only to a request that declares the MCP Apps extension.
 */
export async function operationsForMcpCaller(ownerId: string): Promise<readonly Operation[]> {
  const offered = [...OPERATIONS, ...VIEW_ONLY_OPERATIONS];
  return (await isAdmin(ownerId)) ? [...offered, ...ADMIN_OPERATIONS] : offered;
}
