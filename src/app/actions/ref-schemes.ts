"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  createRefScheme,
  updateRefScheme,
  deleteRefScheme,
  RefSchemeInUseError,
  RefSchemeNameTakenError,
  type RefSchemeInput,
} from "@/lib/ref-schemes";
import { refSchemeShapeProblem } from "@/lib/ref-scheme";

// Server actions for the stockbook ref numbering schemes (#2928), `actions/ref-card-templates.ts`'s
// shape: `FormData` in, a state out.

export type RefSchemeActionState =
  | { status: "idle" }
  /** `id` is the scheme a create made, which the Settings page then selects. */
  | { status: "success"; id?: string }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

function readForm(formData: FormData): { ok: true; value: RefSchemeInput } | { ok: false; message: string } {
  const str = (key: string) => ((formData.get(key) as string | null) ?? "").trim();
  const name = str("name");
  if (!name) return { ok: false, message: "A scheme needs a name." };
  const strips = str("stripsPerPage");
  const cards = str("cardCount");
  const value: RefSchemeInput = {
    name,
    stripsPerPage: strips ? Number(strips) : NaN,
    cardCount: cards ? Number(cards) : null,
  };
  const problem = refSchemeShapeProblem(value);
  return problem ? { ok: false, message: problem } : { ok: true, value };
}

/** A name clash and a scheme in use are reported in their own words; anything else is a failed save. */
function toErrorState(err: unknown, fallback: string): RefSchemeActionState {
  if (err instanceof RefSchemeNameTakenError || err instanceof RefSchemeInUseError) {
    return { status: "error", message: err.message };
  }
  return { status: "error", message: fallback };
}

export async function createRefSchemeAction(
  collectionId: string,
  formData: FormData
): Promise<RefSchemeActionState> {
  const session = await getSession();
  const parsed = readForm(formData);
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    const id = await createRefScheme(session.user.id, collectionId, parsed.value);
    return { status: "success", id };
  } catch (err) {
    return toErrorState(err, "Failed to create the ref scheme. Please try again.");
  }
}

export async function updateRefSchemeAction(
  collectionId: string,
  schemeId: string,
  formData: FormData
): Promise<RefSchemeActionState> {
  const session = await getSession();
  const parsed = readForm(formData);
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    await updateRefScheme(session.user.id, collectionId, schemeId, parsed.value);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to save the ref scheme. Please try again.");
  }
}

export async function deleteRefSchemeAction(
  collectionId: string,
  schemeId: string
): Promise<RefSchemeActionState> {
  const session = await getSession();
  try {
    await deleteRefScheme(session.user.id, collectionId, schemeId);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to delete the ref scheme. Please try again.");
  }
}
