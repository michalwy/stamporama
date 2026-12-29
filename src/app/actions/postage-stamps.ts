"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import type { FrankingPick } from "@/lib/franking-rules";
import {
  addPostageStamps,
  deletePostageStamp,
  setPostageStampCount,
  updatePostageStamp,
  type PostageStampAddition,
  type PostageStampWorth,
} from "@/lib/postage-stamps";
import { recordFranking, undoFranking } from "@/lib/sales/franking";

// Server actions for the postage stamps letters are franked with (#3746): what is on hand, and what is
// stuck on a sale's letter. Thin wrappers over `postage-stamps.ts` and `sales/franking.ts`.

export type PostageStampActionState = { status: "success" } | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

async function answer(work: () => Promise<unknown>, fallback: string): Promise<PostageStampActionState> {
  try {
    await work();
    return { status: "success" };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : fallback };
  }
}

export async function addPostageStampsAction(
  collectionId: string,
  additions: PostageStampAddition[]
): Promise<PostageStampActionState> {
  const session = await getSession();
  return answer(() => addPostageStamps(session.user.id, collectionId, additions), "Failed to add the stamps.");
}

/** What is on hand, as counted. */
export async function setPostageStampCountAction(
  collectionId: string,
  stampId: string,
  count: number
): Promise<PostageStampActionState> {
  const session = await getSession();
  return answer(() => setPostageStampCount(session.user.id, collectionId, stampId, count), "Failed to save the count.");
}

/** Change a stamp without a printed value. */
export async function updatePostageStampAction(
  collectionId: string,
  stampId: string,
  change: { mark?: string; worth?: PostageStampWorth; abroad?: boolean }
): Promise<PostageStampActionState> {
  const session = await getSession();
  return answer(() => updatePostageStamp(session.user.id, collectionId, stampId, change), "Failed to save the stamp.");
}

export async function deletePostageStampAction(
  collectionId: string,
  stampId: string
): Promise<PostageStampActionState> {
  const session = await getSession();
  return answer(() => deletePostageStamp(session.user.id, collectionId, stampId), "Failed to delete the stamp.");
}

/** *Stuck on*: the stamps leave the stock, and the sale's postage is what they are worth. */
export async function recordFrankingAction(
  collectionId: string,
  saleId: string,
  lines: FrankingPick[],
  due: string
): Promise<PostageStampActionState> {
  const session = await getSession();
  return answer(() => recordFranking(session.user.id, collectionId, saleId, { lines, due }), "Failed to record the stamps.");
}

/** *Undo*: the stamps go back to stock, and the postage to what it was. */
export async function undoFrankingAction(collectionId: string, saleId: string): Promise<PostageStampActionState> {
  const session = await getSession();
  return answer(() => undoFranking(session.user.id, collectionId, saleId), "Failed to take the stamps off.");
}
