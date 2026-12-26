"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { Prisma } from "@/generated/prisma/client";
import {
  createCollectingGoal,
  deleteCollectingGoal,
  listCollectingGoals,
  renameCollectingGoal,
  reorderCollectingGoals,
  setCollectingGoalPaused,
  setItemKeepThisOne,
  updateCollectingGoal,
  type CollectingGoalData,
  type CollectingGoalInput,
} from "@/lib/collecting-goals";
import {
  countCollectionCopiesOutsideGoals,
  getGoalBoard,
  getGoalLineBoard,
  getGoalMarks,
  getGoalScopeCounters,
  getIntakeGoalHints,
  type GoalBoardRow,
  type GoalLineBoardRow,
  type GoalMarks,
  type GoalScopeCounters,
  type IntakeGoalHints,
} from "@/lib/collecting-goal-reads";
import {
  acceptGoalReplacement,
  getGoalWorklists,
  getStackGoalBests,
  moveCopyToCollection,
  type GoalWorklists,
  type StackGoalBest,
} from "@/lib/collecting-goal-worklists";
import {
  getAuctionSaleLineGoals,
  getPurchaseCopyGoals,
  getTradeReceiveLineGoals,
} from "@/lib/collecting-goal-line-reads";
import {
  getGoalAlbums,
  getGoalAlbumSheets,
  type GoalAlbums,
  type GoalAlbumSheets,
} from "@/lib/goal-albums";
import { ReplacementError } from "@/lib/replacements";
import { countUse } from "@/lib/platform/use-count";
import { used } from "@/lib/platform/use-events";

// Server actions for collecting goals (#3124; ADR-0087) and for the copy's *keep this one* marker.
//
// Typed object arguments rather than `FormData`: a goal is handed in whole — its lines and its
// ladder are lists of rows with open ends and optional choices that a form field cannot carry.

export type CollectingGoalActionState =
  | { status: "idle" }
  | { status: "success" }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

/** A refusal is reported in its own words; a database error gets the fallback. */
function toErrorState(err: unknown, fallback: string): CollectingGoalActionState {
  const own =
    err instanceof Error &&
    !(err instanceof Prisma.PrismaClientKnownRequestError) &&
    !(err instanceof Prisma.PrismaClientUnknownRequestError) &&
    !(err instanceof Prisma.PrismaClientValidationError);
  return { status: "error", message: own ? err.message : fallback };
}

export async function getCollectingGoalsAction(collectionId: string): Promise<CollectingGoalData[]> {
  const session = await getSession();
  return listCollectingGoals(session.user.id, collectionId);
}

export async function createCollectingGoalAction(
  collectionId: string,
  input: CollectingGoalInput
): Promise<CollectingGoalActionState> {
  const session = await getSession();
  try {
    await createCollectingGoal(session.user.id, collectionId, input);
    countUse(collectionId, used("goal_created"));
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to create the goal. Please try again.");
  }
}

export async function updateCollectingGoalAction(
  collectionId: string,
  goalId: string,
  input: CollectingGoalInput
): Promise<CollectingGoalActionState> {
  const session = await getSession();
  try {
    await updateCollectingGoal(session.user.id, collectionId, goalId, input);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to save the goal. Please try again.");
  }
}

export async function renameCollectingGoalAction(
  collectionId: string,
  goalId: string,
  name: string
): Promise<CollectingGoalActionState> {
  const session = await getSession();
  try {
    await renameCollectingGoal(session.user.id, collectionId, goalId, name);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to rename the goal. Please try again.");
  }
}

export async function setCollectingGoalPausedAction(
  collectionId: string,
  goalId: string,
  paused: boolean
): Promise<CollectingGoalActionState> {
  const session = await getSession();
  try {
    await setCollectingGoalPaused(session.user.id, collectionId, goalId, paused);
    return { status: "success" };
  } catch {
    return {
      status: "error",
      message: paused
        ? "Failed to pause the goal. Please try again."
        : "Failed to resume the goal. Please try again.",
    };
  }
}

export async function deleteCollectingGoalAction(
  collectionId: string,
  goalId: string
): Promise<CollectingGoalActionState> {
  const session = await getSession();
  try {
    await deleteCollectingGoal(session.user.id, collectionId, goalId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to delete the goal. Please try again." };
  }
}

export async function reorderCollectingGoalsAction(
  collectionId: string,
  orderedIds: string[]
): Promise<CollectingGoalActionState> {
  const session = await getSession();
  try {
    await reorderCollectingGoals(session.user.id, collectionId, orderedIds);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to reorder the goals. Please try again." };
  }
}

/** Set or clear a copy's *keep this one* marker (ADR-0087 §9). */
export async function setItemKeepThisOneAction(
  collectionId: string,
  itemId: string,
  keep: boolean
): Promise<CollectingGoalActionState> {
  const session = await getSession();
  try {
    await setItemKeepThisOne(session.user.id, collectionId, itemId, keep);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to update the copy. Please try again." };
  }
}

/**
 * What the goal editor is told about the scope it is holding (#3125): the positions, the stamps in
 * scope that no counted checklist names, and each line's stamps without a year. Asked for a scope
 * that need not be saved yet; one that cannot be saved answers with the refusal.
 */
export async function getGoalScopeCountersAction(
  collectionId: string,
  scope: Pick<CollectingGoalInput, "checklistKinds" | "lines" | "formats">
): Promise<{ status: "ok"; counters: GoalScopeCounters } | { status: "error"; message: string }> {
  const session = await getSession();
  try {
    return { status: "ok", counters: await getGoalScopeCounters(session.user.id, collectionId, scope) };
  } catch (err) {
    const state = toErrorState(err, "Could not count this scope.");
    return { status: "error", message: state.status === "error" ? state.message : "" };
  }
}

/**
 * What the goal hint at intake reads (#3126), for the stamps of a step or a whole run at once. Empty
 * while no goal is defined. Reading it writes nothing.
 */
export async function getIntakeGoalHintsAction(
  collectionId: string,
  stampIds: string[]
): Promise<IntakeGoalHints> {
  const session = await getSession();
  return getIntakeGoalHints(session.user.id, collectionId, stampIds);
}

/** What the goals say about the lines of an auction sale (#3130) — one read for the page. */
export async function getAuctionSaleLineGoalsAction(
  collectionId: string,
  saleId: string
): Promise<IntakeGoalHints> {
  const session = await getSession();
  return getAuctionSaleLineGoals(session.user.id, collectionId, saleId);
}

/** What the goals say about a trade's receive lines (#3130) — one read for the page. */
export async function getTradeReceiveLineGoalsAction(
  collectionId: string,
  tradeId: string
): Promise<IntakeGoalHints> {
  const session = await getSession();
  return getTradeReceiveLineGoals(session.user.id, collectionId, tradeId);
}

/** What the goals say about a purchase's copies (#3391) — one read for the purchase screen. */
export async function getPurchaseCopyGoalsAction(
  collectionId: string,
  purchaseId: string
): Promise<IntakeGoalHints> {
  const session = await getSession();
  return getPurchaseCopyGoals(session.user.id, collectionId, purchaseId);
}

// ── The stock work lists (#3127) ─────────────────────────────────────────────

/** *Suggested* and *To certify* on Replacements — derived on every read. */
export async function getGoalWorklistsAction(collectionId: string): Promise<GoalWorklists> {
  const session = await getSession();
  return getGoalWorklists(session.user.id, collectionId);
}

/** Take a suggested replacement: the pair the *Replaces* button records, and *In collection* alone
 *  on the copy from stock. */
export async function acceptGoalReplacementAction(
  collectionId: string,
  newItemId: string,
  oldItemId: string
): Promise<CollectingGoalActionState> {
  const session = await getSession();
  try {
    await acceptGoalReplacement(session.user.id, collectionId, { newItemId, oldItemId });
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof ReplacementError ? e.message : "Failed to record the replacement. Please try again.",
    };
  }
}

/** Move a copy from stock into the collection — *In collection* alone. */
export async function moveCopyToCollectionAction(
  collectionId: string,
  itemId: string
): Promise<CollectingGoalActionState> {
  const session = await getSession();
  try {
    await moveCopyToCollection(session.user.id, collectionId, itemId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to move the copy. Please try again." };
  }
}

/** How many *In collection* copies belong to no goal; null while there is no goal. */
export async function countCollectionCopiesOutsideGoalsAction(collectionId: string): Promise<number | null> {
  const session = await getSession();
  return countCollectionCopiesOutsideGoals(session.user.id, collectionId);
}

/** Which copies the goals rank best in each stack of the duplicate review — a hint only. */
export async function getStackGoalBestsAction(
  collectionId: string,
  stacks: { key: string; itemIds: string[] }[]
): Promise<Record<string, StackGoalBest[]>> {
  const session = await getSession();
  return getStackGoalBests(session.user.id, collectionId, stacks);
}

/** The goal board (#3128): each goal's four figures over its positions. */
export async function getGoalBoardAction(collectionId: string): Promise<GoalBoardRow[]> {
  const session = await getSession();
  return getGoalBoard(session.user.id, collectionId);
}

/** One goal's figures per scope line (#3259), for its page; null when the goal is not this collection's. */
export async function getGoalLineBoardAction(
  collectionId: string,
  goalId: string
): Promise<GoalLineBoardRow[] | null> {
  const session = await getSession();
  return getGoalLineBoard(session.user.id, collectionId, goalId);
}

/** The albums made from a goal, with what each is waiting for, and the goal's stamps in none of
 *  them (#3263) — the goal page's Albums card. Null when the goal is gone. */
export async function getGoalAlbumsAction(
  collectionId: string,
  goalId: string
): Promise<GoalAlbums | null> {
  const session = await getSession();
  try {
    return await getGoalAlbums(session.user.id, collectionId, goalId);
  } catch {
    return null;
  }
}

/** The sheets of each of those albums (#3263), by album id — every album's own plan, so asked for
 *  apart from the card's counts. */
export async function getGoalAlbumSheetsAction(
  collectionId: string,
  goalId: string
): Promise<Record<string, GoalAlbumSheets> | null> {
  const session = await getSession();
  try {
    return await getGoalAlbumSheets(session.user.id, collectionId, goalId);
  } catch {
    return null;
  }
}

/** How many stamps one call of {@link getGoalMarksAction} reads — a page of rows and its variants. */
const GOAL_MARKS_LIMIT = 2000;

/**
 * The goal marks of the stamps on screen (#3128) — one batched read for all of them, asked by the
 * rows' shared loader (`goal-mark.tsx`), never one per row.
 */
export async function getGoalMarksAction(collectionId: string, stampIds: string[]): Promise<GoalMarks> {
  const session = await getSession();
  const ids = [...new Set(stampIds.filter((id) => typeof id === "string" && id !== ""))];
  return getGoalMarks(session.user.id, collectionId, ids.slice(0, GOAL_MARKS_LIMIT));
}
