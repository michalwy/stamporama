"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  createChecklist,
  renameChecklist,
  deleteChecklist,
  reorderChecklists,
  reorderChecklistStamps,
  followIssueOrder,
  setChecklistStamps,
  getChecklistsForIssue,
  getRunChecklist,
  getOneStampRun,
  listSpanningChecklists,
  addStampsToSpanningChecklist,
  getChecklistUsage,
  setChecklistKind,
  type ChecklistData,
  type SpanningChecklistSummary,
} from "@/lib/checklists";
import {
  getSpanningChecklistOverview,
  type SpanningChecklistOverview,
} from "@/lib/spanning-checklists";
import { getIssueCompleteness } from "@/lib/checklist-completeness";
import { headlineCompleteness } from "@/lib/checklist-completeness-rules";
import type { RunChecklist, RunReadSubject } from "@/lib/issue-run";
import { getRunCatalogValues, type RunCatalogValues } from "@/lib/issue-run-values";
import type { TranslationValueMap } from "@/lib/translations";
import { isChecklistKind, type ChecklistKind } from "@/lib/checklist-kind";
import { readIncludeSpecialised } from "@/lib/specialised-checklists-preference";
import { getIssueListItem } from "@/lib/shell/issue-reads";
import type { IssueListItem } from "@/lib/issues";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

// Server actions for the checklists editors: an issue's own (#531), scoped to that issue — ADR-0020
// §7's rule, and the reason those take no anchor the calling screen has already answered — and the
// Checklists screen's (#1416), for the ones that span issues and so have no issue to be scoped to.
//
// Every read that lists checklists honours the specialised-checklists switch (#1617), read from the
// cookie the screens write — the switch is the collector's, so no screen has to remember to pass it.

export type ChecklistActionState =
  | { status: "idle" }
  | { status: "success" }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

/** The checklists anchored to one issue, with their stamps — what the editor dialog reads. */
export async function getChecklistsForIssueAction(
  collectionId: string,
  issueId: string
): Promise<ChecklistData[]> {
  const session = await getSession();
  return getChecklistsForIssue(
    session.user.id,
    collectionId,
    issueId,
    await readIncludeSpecialised(collectionId)
  );
}

/** How complete one checklist of an issue is, as its branch heading on the Issues list says it. */
export interface ChecklistHeadline {
  owned: number;
  completeSets: number;
}

/**
 * Each of an issue's checklists summed up by the issue page's own cell (#1278) — any disposition,
 * any condition, every format — for the branch headings of the Issues list's tree mode (#1520). The
 * same grid read, so a heading and the issue page cannot disagree.
 */
export async function getIssueChecklistHeadlinesAction(
  collectionId: string,
  issueId: string
): Promise<Record<string, ChecklistHeadline>> {
  const session = await getSession();
  const { checklists } = await getIssueCompleteness(
    session.user.id,
    collectionId,
    issueId,
    await readIncludeSpecialised(collectionId)
  );
  return Object.fromEntries(
    checklists.map((grid) => {
      const { owned, completeSets } = headlineCompleteness(grid);
      return [grid.checklistId, { owned, completeSets }];
    })
  );
}

/** One checklist as a run of scan tiles reads it (#1225) — its stamps in its own order and the
 *  issues it covers. Null when it is gone. */
export async function getRunChecklistAction(
  collectionId: string,
  checklistId: string
): Promise<RunChecklist | null> {
  const session = await getSession();
  return getRunChecklist(session.user.id, collectionId, checklistId);
}

/** An issue a card's AI reads point at (#3412), with its checklists — what the card's sets band
 *  names a set by and opens its run on. */
export interface AiSetIssue {
  issue: IssueListItem;
  checklists: { id: string; name: string; stampIds: string[] }[];
}

/** The most issues one card's band asks for at once — far more than a card holds sets. */
const AI_SET_ISSUES_MAX = 40;

/** The issues a card's sets are on (#3412), each with its checklists in the issue's order. An id
 *  that is not this collection's issue is left out. */
export async function getAiSetIssuesAction(
  collectionId: string,
  issueIds: string[]
): Promise<AiSetIssue[]> {
  const session = await getSession();
  const includeSpecialised = await readIncludeSpecialised(collectionId);
  const ids = [...new Set(issueIds)].slice(0, AI_SET_ISSUES_MAX);
  const found = await Promise.all(
    ids.map(async (issueId) => {
      const issue = await getIssueListItem(session.user.id, collectionId, issueId, {
        includeSpecialised,
      });
      if (!issue) return null;
      const checklists = await getChecklistsForIssue(
        session.user.id,
        collectionId,
        issueId,
        includeSpecialised
      );
      return {
        issue,
        checklists: checklists.map((c) => ({ id: c.id, name: c.name, stampIds: c.stampIds })),
      };
    })
  );
  return found.filter((f): f is AiSetIssue => f !== null);
}

/** A run of one stamp (#3008) — several tiles identified as the same stamp, each copy its own. */
export async function getOneStampRunAction(
  collectionId: string,
  stampId: string
): Promise<RunChecklist | null> {
  const session = await getSession();
  return getOneStampRun(session.user.id, collectionId, stampId);
}

/** A run's catalogue values, its umbrellas' trees with them, in one read (#2260). */
export async function getRunCatalogValuesAction(collectionId: string, request: {
  subjects: RunReadSubject[];
  umbrellaIds: string[];
}): Promise<({ status: "success" } & RunCatalogValues) | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    return { status: "success", ...(await getRunCatalogValues(session.user.id, collectionId, request)) };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Could not read the catalog values.",
    };
  }
}

/** The collection's checklists that span issues — what the run picker offers beside an issue's own
 *  (#1225). */
export async function listSpanningChecklistsAction(
  collectionId: string
): Promise<SpanningChecklistSummary[]> {
  const session = await getSession();
  return listSpanningChecklists(
    session.user.id,
    collectionId,
    await readIncludeSpecialised(collectionId)
  );
}

/** A created checklist's id comes back, so the issue's editor can go on filling the one it made
 *  (#2206). */
export type CreateChecklistActionState =
  | { status: "success"; checklistId: string }
  | { status: "error"; message: string };

export async function createChecklistAction(
  collectionId: string,
  /** Null creates a checklist that spans issues (#1416). */
  issueId: string | null,
  name: string,
  translations?: TranslationValueMap,
  /** Standard unless chosen otherwise (#1617). */
  kind?: ChecklistKind
): Promise<CreateChecklistActionState> {
  const session = await getSession();
  try {
    if (kind !== undefined && !isChecklistKind(kind)) throw new Error("Unknown checklist type.");
    const checklistId = await createChecklist(session.user.id, collectionId, {
      issueId,
      name,
      translations,
      kind,
    });
    countUse(collectionId, used("checklist_created"));
    return { status: "success", checklistId };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to create checklist. Please try again.",
    };
  }
}

export async function renameChecklistAction(
  collectionId: string,
  checklistId: string,
  name: string,
  translations?: TranslationValueMap,
  /** Its type (#1617), when the form carried one. */
  kind?: ChecklistKind
): Promise<ChecklistActionState> {
  const session = await getSession();
  try {
    if (kind !== undefined && !isChecklistKind(kind)) throw new Error("Unknown checklist type.");
    await renameChecklist(session.user.id, collectionId, checklistId, name, translations, kind);
    return { status: "success" };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to rename checklist. Please try again.",
    };
  }
}

/** Make a checklist standard or specialised (#1617). */
export async function setChecklistKindAction(
  collectionId: string,
  checklistId: string,
  kind: ChecklistKind
): Promise<ChecklistActionState> {
  const session = await getSession();
  try {
    if (!isChecklistKind(kind)) throw new Error("Unknown checklist type.");
    await setChecklistKind(session.user.id, collectionId, checklistId, kind);
    return { status: "success" };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to change the checklist's type.",
    };
  }
}

export async function deleteChecklistAction(
  collectionId: string,
  checklistId: string
): Promise<ChecklistActionState> {
  const session = await getSession();
  try {
    await deleteChecklist(session.user.id, collectionId, checklistId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to delete checklist. Please try again." };
  }
}

export async function reorderChecklistsAction(
  collectionId: string,
  issueId: string | null,
  checklistIds: string[]
): Promise<ChecklistActionState> {
  const session = await getSession();
  try {
    await reorderChecklists(session.user.id, collectionId, issueId, checklistIds);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to reorder checklists. Please try again." };
  }
}

/** Replace a checklist's stamps with exactly this set — the editor submits the ticked boxes of the
 *  whole tree, so a diff computed server-side could not match what was on screen. */
export async function setChecklistStampsAction(
  collectionId: string,
  checklistId: string,
  stampIds: string[]
): Promise<ChecklistActionState> {
  const session = await getSession();
  try {
    await setChecklistStamps(session.user.id, collectionId, checklistId, stampIds);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to save the checklist. Please try again." };
  }
}

/** Put a checklist's stamps in the order the set reads (#764) — the collection-wide answer an
 *  album page then prints as a row of boxes. Sent whole, like every other reorder here. */
export async function reorderChecklistStampsAction(
  collectionId: string,
  checklistId: string,
  stampIds: string[]
): Promise<ChecklistActionState> {
  const session = await getSession();
  try {
    await reorderChecklistStamps(session.user.id, collectionId, checklistId, stampIds);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to reorder the stamps. Please try again." };
  }
}

/** Put an issue's checklist back to reading in the issue's stamp order (#2208) — *Follow the issue's
 *  order*, undoing the order of its own a drag gave it. */
export async function followIssueOrderAction(
  collectionId: string,
  checklistId: string
): Promise<ChecklistActionState> {
  const session = await getSession();
  try {
    await followIssueOrder(session.user.id, collectionId, checklistId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to put the checklist back in the issue's order." };
  }
}

/** The Checklists screen's rows (#1416): every checklist spanning issues, with its figures. */
export async function getSpanningChecklistOverviewAction(
  collectionId: string
): Promise<SpanningChecklistOverview[]> {
  const session = await getSession();
  return getSpanningChecklistOverview(
    session.user.id,
    collectionId,
    await readIncludeSpecialised(collectionId)
  );
}

/** What deleting a checklist would take with it — the confirmation names it (#1416). */
export async function getChecklistUsageAction(
  collectionId: string,
  checklistId: string
): Promise<{ albums: { id: string; name: string }[] }> {
  const session = await getSession();
  return getChecklistUsage(session.user.id, collectionId, checklistId);
}

export type AddStampsToChecklistState =
  | { status: "success"; added: number }
  | { status: "error"; message: string };

/** The Issues list's ticked stamps (#808) put on a checklist spanning issues (#1416). */
export async function addStampsToSpanningChecklistAction(
  collectionId: string,
  checklistId: string,
  stampIds: string[]
): Promise<AddStampsToChecklistState> {
  const session = await getSession();
  try {
    const added = await addStampsToSpanningChecklist(session.user.id, collectionId, checklistId, stampIds);
    return { status: "success", added };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to add the stamps. Please try again.",
    };
  }
}

export type CreateSpanningChecklistState =
  | { status: "success"; checklistId: string }
  | { status: "error"; message: string };

/** A new checklist spanning issues (#1416), answering with its id — the selection bar creates one
 *  and fills it in the same gesture, so it needs to know what it made. */
export async function createSpanningChecklistAction(
  collectionId: string,
  name: string,
  translations?: TranslationValueMap,
  kind?: ChecklistKind
): Promise<CreateSpanningChecklistState> {
  const session = await getSession();
  try {
    if (kind !== undefined && !isChecklistKind(kind)) throw new Error("Unknown checklist type.");
    const checklistId = await createChecklist(session.user.id, collectionId, {
      issueId: null,
      name,
      translations,
      kind,
    });
    countUse(collectionId, used("checklist_created"));
    return { status: "success", checklistId };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to create checklist. Please try again.",
    };
  }
}
