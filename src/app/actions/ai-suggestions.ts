"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { aiActionsAvailable } from "@/lib/ai-suggestions/structured-call";
import {
  type AiSuggestionStatus,
  checkAiApiKey,
  getAiSuggestionStatus,
  removeAiApiKey,
  saveAiApiKey,
  updateAiSuggestionSettings,
} from "@/lib/ai-suggestions/settings";

// Settings → AI suggestions (#3180; ADR-0089). Every action answers with the page's fresh status —
// never with the key, which only ever travels the other way — or with a message to show.

export type AiSettingsActionState =
  | { status: "success"; settings: AiSuggestionStatus; notice?: string }
  | { status: "error"; message: string; settings?: AiSuggestionStatus };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

function failure(err: unknown, fallback: string): { status: "error"; message: string } {
  return { status: "error", message: err instanceof Error ? err.message : fallback };
}

/**
 * Save (or replace) the key, then check it at once, so the page can say straight away whether the
 * provider takes it. A key the provider refuses is still saved — the collector may be topping up the
 * account in the other tab — and the page says what the provider said.
 */
export async function saveAiApiKeyAction(collectionId: string, apiKey: string): Promise<AiSettingsActionState> {
  const session = await getSession();
  try {
    await saveAiApiKey(session.user.id, collectionId, apiKey);
  } catch (err) {
    return failure(err, "Failed to save the API key.");
  }
  const check = await checkAiApiKey(session.user.id, collectionId);
  const settings = await getAiSuggestionStatus(session.user.id, collectionId);
  return check.ok
    ? { status: "success", settings, notice: "Saved. The provider accepted the key." }
    : { status: "error", message: `Saved, but ${check.message.charAt(0).toLowerCase()}${check.message.slice(1)}`, settings };
}

export async function checkAiApiKeyAction(collectionId: string): Promise<AiSettingsActionState> {
  const session = await getSession();
  try {
    const check = await checkAiApiKey(session.user.id, collectionId);
    const settings = await getAiSuggestionStatus(session.user.id, collectionId);
    return check.ok
      ? { status: "success", settings, notice: "The provider accepted the key." }
      : { status: "error", message: check.message, settings };
  } catch (err) {
    return failure(err, "Failed to check the API key.");
  }
}

export async function removeAiApiKeyAction(collectionId: string): Promise<AiSettingsActionState> {
  const session = await getSession();
  try {
    await removeAiApiKey(session.user.id, collectionId);
    return { status: "success", settings: await getAiSuggestionStatus(session.user.id, collectionId) };
  } catch (err) {
    return failure(err, "Failed to remove the API key.");
  }
}

export async function updateAiSuggestionSettingsAction(
  collectionId: string,
  input: { enabled?: boolean; model?: string; runWhen?: string; monthlyLimitCents?: number; escalateWhenUnsure?: boolean }
): Promise<AiSettingsActionState> {
  const session = await getSession();
  try {
    await updateAiSuggestionSettings(session.user.id, collectionId, input);
    return { status: "success", settings: await getAiSuggestionStatus(session.user.id, collectionId) };
  } catch (err) {
    return failure(err, "Failed to save the AI suggestions settings.");
  }
}

/**
 * Whether this collection's AI actions are offered at all — a key saved and suggestions switched on
 * (#3268 and the uses after it). Without a key the app looks exactly as it did.
 */
export async function aiActionsAvailableAction(collectionId: string): Promise<boolean> {
  const session = await getSession();
  const owned = await prisma.collection.findFirst({
    where: { id: collectionId, ownerId: session.user.id },
    select: { id: true },
  });
  return owned ? aiActionsAvailable(collectionId) : false;
}
