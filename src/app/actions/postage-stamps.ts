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
import {
  addPurchasePostageLines,
  deletePurchasePostageLine,
  updatePurchasePostageLine,
  type PostageKindChoice,
  type PurchasePostageLineInput,
} from "@/lib/purchase-postage";
import { recordFranking, recordPastFranking, undoFranking } from "@/lib/sales/franking";
import { setPostageStampWarning } from "@/lib/sales/letters";

// Server actions for the postage stamps letters are franked with (#3746): what is on hand, and what is
// stuck on a sale's letter, and those bought on a purchase (#3753). Thin wrappers over `postage-stamps.ts`,
// `purchase-postage.ts` and `sales/franking.ts`.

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

/** Postage stamps bought on a purchase, several kinds at once (#3753). */
export async function addPurchasePostageLinesAction(
  collectionId: string,
  purchaseId: string,
  lines: PurchasePostageLineInput[]
): Promise<PostageStampActionState> {
  const session = await getSession();
  return answer(() => addPurchasePostageLines(session.user.id, collectionId, purchaseId, lines), "Failed to add the stamps.");
}

export async function updatePurchasePostageLineAction(
  collectionId: string,
  lineId: string,
  input: PostageKindChoice & { quantity: number; price: number }
): Promise<PostageStampActionState> {
  const session = await getSession();
  return answer(() => updatePurchasePostageLine(session.user.id, collectionId, lineId, input), "Failed to save the line.");
}

export async function deletePurchasePostageLineAction(
  collectionId: string,
  lineId: string
): Promise<PostageStampActionState> {
  const session = await getSession();
  return answer(() => deletePurchasePostageLine(session.user.id, collectionId, lineId), "Failed to delete the line.");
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

/** From how few weeks on a stamp is running low (#3747). */
export async function setPostageStampWarnWeeksAction(collectionId: string, weeks: number): Promise<PostageStampActionState> {
  const session = await getSession();
  return answer(() => setPostageStampWarning(session.user.id, collectionId, { weeks }), "Failed to save the warning.");
}

/** How many stamps may go on one letter before another has to be bought (#3770). */
export async function setPostageStampsPerLetterAction(collectionId: string, mostOnLetter: number): Promise<PostageStampActionState> {
  const session = await getSession();
  return answer(
    () => setPostageStampWarning(session.user.id, collectionId, { mostOnLetter }),
    "Failed to save the number of stamps."
  );
}

/** A past letter filled in, or marked as not remembered with `lines` null (#3747). Takes nothing from stock. */
export async function recordPastFrankingAction(
  collectionId: string,
  saleId: string,
  lines: FrankingPick[] | null,
  setPostage: boolean
): Promise<PostageStampActionState> {
  const session = await getSession();
  return answer(
    () => recordPastFranking(session.user.id, collectionId, [saleId], { lines, setPostage }),
    "Failed to save the letter."
  );
}

/** A value that was on a past letter and is no longer there (#3747): kept with none on hand. */
export async function addPastPostageStampAction(
  collectionId: string,
  value: string,
  currency: string
): Promise<{ status: "success"; stampId: string } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    const [stampId] = await addPostageStamps(session.user.id, collectionId, [{ mark: null, value, currency, count: 0 }]);
    return { status: "success", stampId };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : "Failed to add the stamp." };
  }
}
