"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { Prisma } from "@/generated/prisma/client";
import {
  createCertificatePreset,
  deleteCertificatePreset,
  listCertificatePresets,
  reorderCertificatePresets,
  updateCertificatePreset,
  type CertificatePresetData,
  type CertificatePresetInput,
} from "@/lib/certificate-presets";

// Server actions for certificate requirement sets (#3171).
//
// Typed object arguments rather than `FormData`: a ladder is a list of steps, each with a list of
// certificate statuses, which a form field carries only in a made-up encoding.

export type CertificatePresetActionState =
  | { status: "idle" }
  | { status: "success"; id?: string }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

/** A refusal is reported in its own words — *already exists*, *used by the goal …*, *a threshold must
 *  be an amount* are answers; a database error is not one, and gets the fallback. */
function toErrorState(err: unknown, fallback: string): CertificatePresetActionState {
  const own =
    err instanceof Error &&
    !(err instanceof Prisma.PrismaClientKnownRequestError) &&
    !(err instanceof Prisma.PrismaClientUnknownRequestError) &&
    !(err instanceof Prisma.PrismaClientValidationError);
  return { status: "error", message: own ? err.message : fallback };
}

export async function getCertificatePresetsAction(collectionId: string): Promise<CertificatePresetData[]> {
  const session = await getSession();
  return listCertificatePresets(session.user.id, collectionId);
}

export async function createCertificatePresetAction(
  collectionId: string,
  input: CertificatePresetInput
): Promise<CertificatePresetActionState> {
  const session = await getSession();
  try {
    // The id, so *Save as a set…* in the goal editor can pick the new set at once.
    const id = await createCertificatePreset(session.user.id, collectionId, input);
    return { status: "success", id };
  } catch (err) {
    return toErrorState(err, "Failed to create the set. Please try again.");
  }
}

export async function updateCertificatePresetAction(
  collectionId: string,
  presetId: string,
  input: CertificatePresetInput
): Promise<CertificatePresetActionState> {
  const session = await getSession();
  try {
    await updateCertificatePreset(session.user.id, collectionId, presetId, input);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to save the set. Please try again.");
  }
}

export async function deleteCertificatePresetAction(
  collectionId: string,
  presetId: string
): Promise<CertificatePresetActionState> {
  const session = await getSession();
  try {
    await deleteCertificatePreset(session.user.id, collectionId, presetId);
    return { status: "success" };
  } catch (err) {
    // *Used by the goal …* is the one refusal worth its own words here.
    return toErrorState(err, "Failed to delete the set. Please try again.");
  }
}

export async function reorderCertificatePresetsAction(
  collectionId: string,
  orderedIds: string[]
): Promise<CertificatePresetActionState> {
  const session = await getSession();
  try {
    await reorderCertificatePresets(session.user.id, collectionId, orderedIds);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to reorder the sets. Please try again." };
  }
}
