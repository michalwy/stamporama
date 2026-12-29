"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import type { EnvelopeSize } from "@/lib/envelope-layout";
import {
  saveEnvelopeSettings,
  saveEnvelopeTypeSettings,
  type EnvelopeSettingsChange,
  type EnvelopeTypeSettingsChange,
} from "@/lib/envelope-settings";
import { takeSaleEnvelope } from "@/lib/sales/packing-cards";

// Server actions for addressing envelopes (#3722). None of them takes the buyer's address: the browser
// lays the envelope out and prints it, and the address stays there.

export type EnvelopeActionState = { status: "success" } | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

function failure(e: unknown, fallback: string): EnvelopeActionState {
  return { status: "error", message: e instanceof Error ? e.message : fallback };
}

/** Save the settings the page changed, or the places of the label sheet that are used. */
export async function saveEnvelopeSettingsAction(
  collectionId: string,
  change: EnvelopeSettingsChange
): Promise<EnvelopeActionState> {
  const session = await getSession();
  try {
    await saveEnvelopeSettings(session.user.id, collectionId, change);
    return { status: "success" };
  } catch (e) {
    return failure(e, "Failed to save the envelope settings.");
  }
}

/** Save what one size of envelope has of its own; null hands a setting back to the common one (#3744). */
export async function saveEnvelopeTypeSettingsAction(
  collectionId: string,
  size: EnvelopeSize,
  change: EnvelopeTypeSettingsChange
): Promise<EnvelopeActionState> {
  const session = await getSession();
  try {
    await saveEnvelopeTypeSettings(session.user.id, collectionId, size, change);
    return { status: "success" };
  } catch (e) {
    return failure(e, "Failed to save the settings of this envelope.");
  }
}

/** Use one envelope of the collector's supplies on a sale, unless the sale has one already. */
export async function takeSaleEnvelopeAction(
  collectionId: string,
  saleId: string,
  supplyId: string
): Promise<EnvelopeActionState> {
  const session = await getSession();
  try {
    await takeSaleEnvelope(session.user.id, collectionId, saleId, supplyId);
    return { status: "success" };
  } catch (e) {
    return failure(e, "Failed to take the envelope from your supplies.");
  }
}
