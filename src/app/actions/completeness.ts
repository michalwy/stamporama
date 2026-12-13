"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  getCompletenessReport,
  getChecklistMissingStamps,
  type CompletenessReport,
  type CompletenessScope,
} from "@/lib/completeness-screen";

// Server actions for the Completeness screen — a collecting goal's completeness, or one of its
// lines' (#3146). The goal decides which checklists count and which copies fill a position; the
// per-browser specialised switch is not read here.

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

/** The goal's (or the line's) figures and incomplete checklists; null for a goal or line that is
 *  not the collection's. */
export async function getCompletenessReportAction(
  collectionId: string,
  scope: CompletenessScope
): Promise<CompletenessReport | null> {
  const session = await getSession();
  return getCompletenessReport(session.user.id, collectionId, scope);
}

/** The goal's missing positions on one checklist, named by catalogue number. */
export async function getChecklistMissingStampsAction(
  collectionId: string,
  checklistId: string,
  scope: CompletenessScope
): Promise<string[]> {
  const session = await getSession();
  return getChecklistMissingStamps(session.user.id, collectionId, checklistId, scope);
}
