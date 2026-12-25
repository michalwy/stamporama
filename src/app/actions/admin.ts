"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { signInPath } from "@/lib/sign-in-redirect";
import {
  AdminError,
  deleteAccountAsAdmin,
  deleteCollectionAsAdmin,
  restoreAccountAsAdmin,
  restoreCollectionAsAdmin,
  setRegistrationOpen,
} from "@/lib/admin";
import { updateFeedbackReport, type FeedbackUpdate } from "@/lib/feedback";
import { deleteFeedbackReportAsAdmin } from "@/lib/feedback-deletion";
import { logError } from "@/lib/platform/server-log";

// The administrator's panel's actions (#2719). Each resolves the session itself and hands the
// account's id to `src/lib/admin.ts`, which is where "is this an administrator" is decided — a
// server action is a public endpoint, whatever screen happens to call it.

export type AdminActionResult =
  | { status: "ok"; bytesDeleted?: boolean }
  | { status: "error"; message: string };

async function adminId(): Promise<string> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session.user.id;
}

async function run(work: (id: string) => Promise<{ bytesDeleted?: boolean } | void>): Promise<AdminActionResult> {
  const id = await adminId();
  try {
    const outcome = await work(id);
    // The panel is drawn from the server component's read, and an action refreshes nothing by
    // itself (#2426).
    revalidatePath("/admin");
    return { status: "ok", bytesDeleted: outcome?.bytesDeleted };
  } catch (error) {
    if (error instanceof AdminError) return { status: "error", message: error.message };
    logError("[admin] action failed", error);
    return { status: "error", message: "That did not work. Nothing was changed — try again." };
  }
}

export async function setRegistrationOpenAction(open: boolean): Promise<AdminActionResult> {
  return run(async (id) => {
    await setRegistrationOpen(id, open === true);
  });
}

export async function deleteCollectionAsAdminAction(collectionId: string): Promise<AdminActionResult> {
  return run((id) => deleteCollectionAsAdmin(id, String(collectionId)));
}

export async function deleteAccountAsAdminAction(userId: string): Promise<AdminActionResult> {
  return run((id) => deleteAccountAsAdmin(id, String(userId)));
}

/** Open an archived collection again (#3485). */
export async function restoreCollectionAsAdminAction(collectionId: string): Promise<AdminActionResult> {
  return run((id) => restoreCollectionAsAdmin(id, String(collectionId)));
}

/** Open a deleted account again, with its collections (#3485). */
export async function restoreAccountAsAdminAction(userId: string): Promise<AdminActionResult> {
  return run((id) => restoreAccountAsAdmin(id, String(userId)));
}

/** Change a feedback report's status, issue URL, fix and note from the panel, and write to its sender (#2720, #3639). */
export async function updateFeedbackReportAction(
  reportId: string,
  update: FeedbackUpdate
): Promise<AdminActionResult> {
  return run(async (id) => {
    await updateFeedbackReport(id, String(reportId), {
      status: typeof update.status === "string" ? update.status : undefined,
      issueUrl: typeof update.issueUrl === "string" ? update.issueUrl : undefined,
      adminNote: typeof update.adminNote === "string" ? update.adminNote : undefined,
      fixCommitSha: typeof update.fixCommitSha === "string" ? update.fixCommitSha : undefined,
      fixCommittedAt: typeof update.fixCommittedAt === "string" ? update.fixCommittedAt : undefined,
      comment: typeof update.comment === "string" ? update.comment : undefined,
    });
  });
}

/** Delete one feedback report for good, with its conversation and its pictures (#3652). */
export async function deleteFeedbackReportAction(reportId: string): Promise<AdminActionResult> {
  return run((id) => deleteFeedbackReportAsAdmin(id, String(reportId)));
}
