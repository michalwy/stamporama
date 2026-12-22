"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { Prisma } from "@/generated/prisma/client";
import {
  createConditionPreset,
  deleteConditionPreset,
  listConditionPresets,
  renameConditionPreset,
  reorderConditionPresets,
  updateConditionPreset,
  type ConditionPresetData,
  type ConditionPresetInput,
} from "@/lib/condition-presets";

// Server actions for condition priority presets (#3124; ADR-0087 §2, §3).
//
// Typed object arguments rather than `FormData`: a
// ranking is a list of tiers, each a list, and the *good enough* line is a number or the default —
// none of which a form field carries without a made-up encoding.

export type ConditionPresetActionState =
  | { status: "idle" }
  | { status: "success" }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

/** A refusal is reported in its own words — *already exists*, *used by the goal …*, *a condition can
 *  be in one tier only* are answers; a database error is not one, and gets the fallback. */
function toErrorState(err: unknown, fallback: string): ConditionPresetActionState {
  const own =
    err instanceof Error &&
    !(err instanceof Prisma.PrismaClientKnownRequestError) &&
    !(err instanceof Prisma.PrismaClientUnknownRequestError) &&
    !(err instanceof Prisma.PrismaClientValidationError);
  return { status: "error", message: own ? err.message : fallback };
}

export async function getConditionPresetsAction(collectionId: string): Promise<ConditionPresetData[]> {
  const session = await getSession();
  return listConditionPresets(session.user.id, collectionId);
}

export async function createConditionPresetAction(
  collectionId: string,
  input: ConditionPresetInput
): Promise<ConditionPresetActionState> {
  const session = await getSession();
  try {
    await createConditionPreset(session.user.id, collectionId, input);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to create the preset. Please try again.");
  }
}

export async function updateConditionPresetAction(
  collectionId: string,
  presetId: string,
  input: ConditionPresetInput
): Promise<ConditionPresetActionState> {
  const session = await getSession();
  try {
    await updateConditionPreset(session.user.id, collectionId, presetId, input);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to save the preset. Please try again.");
  }
}

export async function renameConditionPresetAction(
  collectionId: string,
  presetId: string,
  name: string
): Promise<ConditionPresetActionState> {
  const session = await getSession();
  try {
    await renameConditionPreset(session.user.id, collectionId, presetId, name);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to rename the preset. Please try again.");
  }
}

export async function deleteConditionPresetAction(
  collectionId: string,
  presetId: string
): Promise<ConditionPresetActionState> {
  const session = await getSession();
  try {
    await deleteConditionPreset(session.user.id, collectionId, presetId);
    return { status: "success" };
  } catch (err) {
    // *Used by the goal …* is the one refusal worth its own words here.
    return toErrorState(err, "Failed to delete the preset. Please try again.");
  }
}

export async function reorderConditionPresetsAction(
  collectionId: string,
  orderedIds: string[]
): Promise<ConditionPresetActionState> {
  const session = await getSession();
  try {
    await reorderConditionPresets(session.user.id, collectionId, orderedIds);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to reorder the presets. Please try again." };
  }
}
