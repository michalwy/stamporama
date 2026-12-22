"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  createRefCardTemplate,
  updateRefCardTemplate,
  deleteRefCardTemplate,
  duplicateRefCardTemplate,
  getRefCardTemplates,
  RefCardTemplateNameTakenError,
  type RefCardTemplateData,
} from "@/lib/ref-card-templates";
import { parseRefCardTemplateInput } from "@/lib/ref-card-template-rules";

// Server actions for the ref-card dictionary (#569), `actions/collage-templates.ts`'s shape:
// `FormData` in, a parse result out, no null-vs-empty distinction to carry.

export type RefCardTemplateActionState =
  | { status: "idle" }
  /** `id` is the template a create or a duplicate made, which the Settings page then selects (#1478); an edit or
   *  a delete has none to hand back. */
  | { status: "success"; id?: string }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

function readForm(formData: FormData) {
  const str = (key: string) => ((formData.get(key) as string | null) ?? "").trim();
  return parseRefCardTemplateInput({
    name: str("name"),
    cardWidthMm: str("cardWidthMm"),
    cardHeightMm: str("cardHeightMm"),
    fontSizeMm: str("fontSizeMm"),
    paddingTopMm: str("paddingTopMm"),
  });
}

/** A name clash is reported in its own words — "already exists" is an answer, "please try again"
 *  is not (#533). */
function toErrorState(err: unknown, fallback: string): RefCardTemplateActionState {
  if (err instanceof RefCardTemplateNameTakenError) {
    return { status: "error", message: err.message };
  }
  return { status: "error", message: fallback };
}

export async function getRefCardTemplatesAction(
  collectionId: string
): Promise<RefCardTemplateData[]> {
  const session = await getSession();
  return getRefCardTemplates(session.user.id, collectionId);
}

export async function createRefCardTemplateAction(
  collectionId: string,
  formData: FormData
): Promise<RefCardTemplateActionState> {
  const session = await getSession();
  const parsed = readForm(formData);
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    const id = await createRefCardTemplate(session.user.id, collectionId, parsed.value);
    return { status: "success", id };
  } catch (err) {
    return toErrorState(err, "Failed to create the ref card template. Please try again.");
  }
}

export async function updateRefCardTemplateAction(
  collectionId: string,
  templateId: string,
  formData: FormData
): Promise<RefCardTemplateActionState> {
  const session = await getSession();
  const parsed = readForm(formData);
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    await updateRefCardTemplate(session.user.id, collectionId, templateId, parsed.value);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to save the ref card template. Please try again.");
  }
}

/** A copy of the template under a *(copy)* name, every measurement carried over (#1478). */
export async function duplicateRefCardTemplateAction(
  collectionId: string,
  templateId: string
): Promise<RefCardTemplateActionState> {
  const session = await getSession();
  try {
    const id = await duplicateRefCardTemplate(session.user.id, collectionId, templateId);
    return { status: "success", id };
  } catch (err) {
    return toErrorState(err, "Failed to duplicate the ref card template. Please try again.");
  }
}

export async function deleteRefCardTemplateAction(
  collectionId: string,
  templateId: string
): Promise<RefCardTemplateActionState> {
  const session = await getSession();
  try {
    await deleteRefCardTemplate(session.user.id, collectionId, templateId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to delete the ref card template. Please try again." };
  }
}
