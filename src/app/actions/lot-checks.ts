"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  addPhotosToLotCheck,
  deleteLotCheck,
  getLotCheck,
  readLotPhotoAgain,
  removeLotPhoto,
  startLotCheck,
  updateLotCheck,
  updateLotCheckStamp,
  type LotCheckView,
  type LotTerms,
} from "@/lib/ai-suggestions/lot-check";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

// "Worth buying?" (#3816, #3817; ADR-0089 §18), the phone's and the desk's. Everything that changes a check
// answers with the check as it then stands, because one change turns other rows too: a stamp put right is the
// second copy of another, and every figure moves.

export type LotCheckActionState = { status: "success"; check: LotCheckView } | { status: "error"; message: string };

async function signedIn(): Promise<string> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session.user.id;
}

async function answered(
  collectionId: string,
  checkId: string,
  change: (ownerId: string) => Promise<{ ok: true } | { ok: false; message: string } | void>
): Promise<LotCheckActionState> {
  const ownerId = await signedIn();
  try {
    const done = await change(ownerId);
    if (done && !done.ok) return { status: "error", message: done.message };
    const check = await getLotCheck(ownerId, collectionId, checkId);
    return check ? { status: "success", check } : { status: "error", message: "This lot check no longer exists." };
  } catch (err) {
    return { status: "error", message: err instanceof Error ? err.message : "That did not work. Please try again." };
  }
}

/** Start a check with its first photos, which the browser has uploaded. */
export async function startLotCheckAction(
  collectionId: string,
  uploadIds: string[],
  terms: LotTerms
): Promise<LotCheckActionState> {
  const ownerId = await signedIn();
  try {
    const started = await startLotCheck(ownerId, collectionId, { ...terms, uploadIds });
    if (!started.ok) return { status: "error", message: started.message };
    countUse(collectionId, used("ai_help_used", { kind: "photo_identified" }));
    const check = await getLotCheck(ownerId, collectionId, started.checkId);
    return check ? { status: "success", check } : { status: "error", message: "This lot check no longer exists." };
  } catch (err) {
    return { status: "error", message: err instanceof Error ? err.message : "The photos could not be checked. Please try again." };
  }
}

export async function addLotCheckPhotosAction(collectionId: string, checkId: string, uploadIds: string[]): Promise<LotCheckActionState> {
  return answered(collectionId, checkId, (ownerId) => addPhotosToLotCheck(ownerId, collectionId, checkId, uploadIds));
}

/** The price asked, its currency, the condition the stamps are judged in. */
export async function updateLotCheckAction(collectionId: string, checkId: string, terms: LotTerms): Promise<LotCheckActionState> {
  return answered(collectionId, checkId, (ownerId) => updateLotCheck(ownerId, collectionId, checkId, terms));
}

/** Another stamp than it was taken for, left out of the lot, or a copy of its own. */
export async function correctLotCheckStampAction(
  collectionId: string,
  checkId: string,
  entryId: string,
  change: { stampId?: string | null; leftOut?: boolean; countedApart?: boolean }
): Promise<LotCheckActionState> {
  return answered(collectionId, checkId, (ownerId) => updateLotCheckStamp(ownerId, collectionId, entryId, change));
}

export async function readLotPhotoAgainAction(collectionId: string, checkId: string, checkPhotoId: string): Promise<LotCheckActionState> {
  return answered(collectionId, checkId, (ownerId) => readLotPhotoAgain(ownerId, collectionId, checkPhotoId));
}

export async function removeLotPhotoAction(collectionId: string, checkId: string, checkPhotoId: string): Promise<LotCheckActionState> {
  return answered(collectionId, checkId, (ownerId) => removeLotPhoto(ownerId, collectionId, checkPhotoId));
}

export async function deleteLotCheckAction(
  collectionId: string,
  checkId: string
): Promise<{ status: "success" } | { status: "error"; message: string }> {
  const ownerId = await signedIn();
  try {
    await deleteLotCheck(ownerId, collectionId, checkId);
    return { status: "success" };
  } catch (err) {
    return { status: "error", message: err instanceof Error ? err.message : "The check could not be deleted." };
  }
}
