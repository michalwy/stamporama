"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import {
  findCatalogDuplicatesForCandidates,
  findCatalogDuplicatesForStamp,
  listCatalogDuplicates,
  getCollectionDuplicateMode,
  type CatalogDuplicateGroup,
  type DuplicateCandidate,
  type DuplicateCatalogMode,
} from "@/lib/duplicate-catalog";
import { collectionDb } from "@/lib/db-handles";
import type { ResolvedCatalogPrefix } from "@/lib/catalog-number";

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

export interface CatalogDuplicateCheck {
  mode: DuplicateCatalogMode;
  groups: CatalogDuplicateGroup[];
}

/**
 * Live duplicate check for the stamp/issue forms (#85). `contextAreaId` is the area whose prefixes
 * apply to the candidates (an issue's area on add/auto-create), `contextIssueId` the issue whose
 * stored overrides win over it, and `contextPrefixes` the overrides typed into the form but not
 * saved yet — which is the only source the issue *create* dialog has (#377). When `stampId` is
 * given (edit), the stamp's own area and issue are the context and the stamp is excluded from the
 * matches. Returns the collection's policy so the form can both warn and, in block mode, disable
 * the save.
 */
export async function checkCatalogDuplicatesAction(
  collectionId: string,
  candidates: DuplicateCandidate[],
  opts: {
    contextAreaId?: string | null;
    contextIssueId?: string | null;
    contextPrefixes?: Record<string, ResolvedCatalogPrefix>;
    stampId?: string | null;
  } = {}
): Promise<CatalogDuplicateCheck> {
  const session = await getSession();
  const [mode, groups] = await Promise.all([
    getCollectionDuplicateMode(session.user.id, collectionId),
    opts.stampId
      ? findCatalogDuplicatesForStamp(session.user.id, collectionId, opts.stampId, candidates)
      : findCatalogDuplicatesForCandidates(
          session.user.id,
          collectionId,
          {
            areaId: opts.contextAreaId ?? null,
            issueId: opts.contextIssueId ?? null,
            prefixes: opts.contextPrefixes,
          },
          candidates,
          null
        ),
  ]);
  return { mode, groups };
}

/** Every duplicate catalog identity in the collection, for the Settings report. */
export async function listCollectionCatalogDuplicatesAction(
  collectionId: string
): Promise<CatalogDuplicateGroup[]> {
  const session = await getSession();
  return listCatalogDuplicates(session.user.id, collectionId);
}

export type DuplicateModeState =
  | { status: "idle" }
  | { status: "success"; mode: DuplicateCatalogMode }
  | { status: "error"; message: string };

/** Set the collection's duplicate policy (warn | block). */
export async function updateDuplicateCatalogModeAction(
  collectionId: string,
  mode: DuplicateCatalogMode
): Promise<DuplicateModeState> {
  const session = await getSession();
  if (mode !== "warn" && mode !== "block") {
    return { status: "error", message: "Invalid duplicate mode." };
  }
  const db = collectionDb(collectionId);
  const col = await db.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true, slug: true },
  });
  if (!col || col.ownerId !== session.user.id) {
    return { status: "error", message: "Collection not found or access denied." };
  }
  await db.collection.update({
    where: { id: collectionId },
    data: { duplicateCatalogMode: mode },
  });
  revalidatePath(`/c/${col.slug}/settings`);
  return { status: "success", mode };
}
