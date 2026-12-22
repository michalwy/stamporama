"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import { externalProvider } from "@/lib/auth-source";
import { createAssistantToken, revokeAssistantToken } from "@/lib/api-tokens";
import { createAssistantRegistrationCode } from "@/lib/assistant-registration";
import {
  isAssistantTokenKind,
  isAssistantTokenScope,
  ASSISTANT_TOKEN_KINDS,
  ASSISTANT_TOKEN_SCOPES,
} from "@/lib/assistant-token-scope";

// Server actions behind Settings → Assistant & API (#252, part of #155): the one-click registration the
// extension consumes, plus the manual token generate/revoke it coexists with (a token is still
// useful from a script, or from a browser without the extension installed).

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

export type AssistantActionState =
  | { status: "idle" }
  | { status: "success" }
  | { status: "error"; message: string };

// ── Registration (#252) ──────────────────────────────────────────────────────

export type AssistantRegistrationState =
  | { status: "idle" }
  | { status: "success"; regCode: string; expiresAt: string }
  | { status: "error"; message: string };

/**
 * Mint the one-time code the page then exposes for the extension to read. Minted on demand rather
 * than on every render, so a live credential is only ever on screen because the user asked for one;
 * each call supersedes the collection's previous code.
 */
export async function createAssistantRegistrationAction(
  collectionId: string
): Promise<AssistantRegistrationState> {
  const session = await getSession();
  try {
    const { code, expiresAt } = await createAssistantRegistrationCode(session.user.id, collectionId);
    return { status: "success", regCode: code, expiresAt };
  } catch {
    return { status: "error", message: "Failed to prepare registration. Please try again." };
  }
}

// ── Tokens (#253) ────────────────────────────────────────────────────────────

export type AssistantTokenCreateState =
  | { status: "idle" }
  | { status: "success"; token: string }
  | { status: "error"; message: string };

/**
 * Mint a token by hand, with the scope and the client kind the form chose (#707).
 *
 * Both are **rejected** rather than defaulted when the value is not one this build knows: the two
 * pickers offer exactly these values, so anything else is a form that was tampered with or a stale
 * page, and quietly widening either one is how a token ends up with more reach than the collector
 * chose. That is the opposite call from the one the stored-row readers make, and for the opposite
 * reason — a stored row that predates the column has to go on working, and a form field has no such
 * claim on us.
 */
export async function createAssistantTokenAction(
  collectionId: string,
  formData: FormData
): Promise<AssistantTokenCreateState> {
  const session = await getSession();
  const label = ((formData.get("label") as string | null) ?? "").trim();
  const scope = formData.get("scope");
  const kind = formData.get("kind");
  if (!isAssistantTokenScope(scope)) {
    return {
      status: "error",
      message: `Choose what the token may do: ${ASSISTANT_TOKEN_SCOPES.join(" or ")}.`,
    };
  }
  if (!isAssistantTokenKind(kind)) {
    return {
      status: "error",
      message: `Choose what the token is for: ${ASSISTANT_TOKEN_KINDS.join(" or ")}.`,
    };
  }
  // An agent's token comes from the external provider then, and one made here would open nothing
  // (#3481; ADR-0096 decision 7). The extension's goes on being made here.
  if (kind === "agent" && externalProvider()) {
    return { status: "error", message: "Access for an agent is given in your account, not here." };
  }
  try {
    const { token } = await createAssistantToken(session.user.id, collectionId, {
      label: label || null,
      scope,
      kind,
    });
    return { status: "success", token };
  } catch {
    return { status: "error", message: "Failed to generate token. Please try again." };
  }
}

export async function revokeAssistantTokenAction(
  collectionId: string,
  tokenId: string
): Promise<AssistantActionState> {
  const session = await getSession();
  try {
    await revokeAssistantToken(session.user.id, collectionId, tokenId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to revoke token. Please try again." };
  }
}
