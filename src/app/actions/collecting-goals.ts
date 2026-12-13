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
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to create the goal. Please try again.");
  }
}

export async function updateCollectingGoalAction(
  goalId: string,
  input: CollectingGoalInput
): Promise<CollectingGoalActionState> {
  const session = await getSession();
  try {
    await updateCollectingGoal(session.user.id, goalId, input);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to save the goal. Please try again.");
  }
}

export async function renameCollectingGoalAction(
  goalId: string,
  name: string
): Promise<CollectingGoalActionState> {
  const session = await getSession();
  try {
    await renameCollectingGoal(session.user.id, goalId, name);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to rename the goal. Please try again.");
  }
}

export async function setCollectingGoalPausedAction(
  goalId: string,
  paused: boolean
): Promise<CollectingGoalActionState> {
  const session = await getSession();
  try {
    await setCollectingGoalPaused(session.user.id, goalId, paused);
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

export async function deleteCollectingGoalAction(goalId: string): Promise<CollectingGoalActionState> {
  const session = await getSession();
  try {
    await deleteCollectingGoal(session.user.id, goalId);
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
  itemId: string,
  keep: boolean
): Promise<CollectingGoalActionState> {
  const session = await getSession();
  try {
    await setItemKeepThisOne(session.user.id, itemId, keep);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to update the copy. Please try again." };
  }
}
