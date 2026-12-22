"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  createStampAttribute,
  updateStampAttribute,
  deleteStampAttribute,
  reorderStampAttributes,
  getStampAttributeLists,
  getStampAttributeValues,
  setStampAttributeColnectValue,
  StampAttributeInUseError,
  STAMP_ATTRIBUTE_TRANSLATION_FIELDS,
  type StampAttributeLists,
  type StampAttributeValues,
} from "@/lib/stamp-attributes";
import { STAMP_ATTRIBUTE_LABELS, type StampAttributeKind } from "@/lib/stamp-attribute-kinds";
import { parseTranslationValues } from "@/lib/translations";

// The four attribute dictionaries' actions (#72), one set dispatching over the kind — the panel
// renders the same list four times and only the noun in its messages changes.

export type StampAttributeActionState =
  | { status: "idle" }
  | { status: "success" }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

export async function getStampAttributeListsAction(
  collectionId: string
): Promise<StampAttributeLists> {
  const session = await getSession();
  return getStampAttributeLists(session.user.id, collectionId);
}

/** One stamp's stored attribute values, for seeding the stamp form (#736). Fetched by id like the
 * subtype assignment and the photos, so no caller's row shape has to carry them. */
export async function getStampAttributeValuesAction(
  collectionId: string,
  stampId: string
): Promise<StampAttributeValues> {
  const session = await getSession();
  return getStampAttributeValues(session.user.id, collectionId, stampId);
}

export async function createStampAttributeAction(
  collectionId: string,
  kind: StampAttributeKind,
  formData: FormData
): Promise<StampAttributeActionState> {
  const session = await getSession();
  const name = ((formData.get("name") as string | null) ?? "").trim();
  if (!name) return { status: "error", message: "Name is required." };
  try {
    await createStampAttribute(session.user.id, collectionId, kind, {
      name,
      translations: parseTranslationValues(formData, STAMP_ATTRIBUTE_TRANSLATION_FIELDS),
    });
    return { status: "success" };
  } catch {
    return {
      status: "error",
      message: `Failed to create ${STAMP_ATTRIBUTE_LABELS[kind].noun}. Please try again.`,
    };
  }
}

export async function updateStampAttributeAction(
  collectionId: string,
  kind: StampAttributeKind,
  attributeId: string,
  formData: FormData
): Promise<StampAttributeActionState> {
  const session = await getSession();
  const name = ((formData.get("name") as string | null) ?? "").trim();
  if (!name) return { status: "error", message: "Name is required." };
  try {
    await updateStampAttribute(session.user.id, collectionId, kind, attributeId, {
      name,
      translations: parseTranslationValues(formData, STAMP_ATTRIBUTE_TRANSLATION_FIELDS),
    });
    return { status: "success" };
  } catch {
    return {
      status: "error",
      message: `Failed to update ${STAMP_ATTRIBUTE_LABELS[kind].noun}. Please try again.`,
    };
  }
}

/**
 * Say what Colnect prints for one dictionary row (#739) — the Settings → Colnect mapping.
 *
 * One write per select, like the condition mapping's own panel (#404): there is no draft and no
 * Save, the field *is* the control. The clash the domain refuses is reported in its own words, since
 * it names something the collector typed rather than a failure they can only retry.
 */
export async function setStampAttributeColnectValueAction(
  collectionId: string,
  kind: StampAttributeKind,
  attributeId: string,
  colnectValue: string
): Promise<StampAttributeActionState> {
  const session = await getSession();
  try {
    await setStampAttributeColnectValue(session.user.id, collectionId, kind, attributeId, colnectValue);
    return { status: "success" };
  } catch (err) {
    return {
      status: "error",
      message:
        err instanceof Error && err.message.includes("already mapped")
          ? err.message
          : `Failed to map that ${STAMP_ATTRIBUTE_LABELS[kind].noun}. Please try again.`,
    };
  }
}

export async function deleteStampAttributeAction(
  collectionId: string,
  kind: StampAttributeKind,
  attributeId: string
): Promise<StampAttributeActionState> {
  const session = await getSession();
  try {
    await deleteStampAttribute(session.user.id, collectionId, kind, attributeId);
    return { status: "success" };
  } catch (err) {
    if (err instanceof StampAttributeInUseError) {
      return {
        status: "error",
        message: `This ${STAMP_ATTRIBUTE_LABELS[kind].noun} is assigned to stamps and cannot be deleted.`,
      };
    }
    return {
      status: "error",
      message: `Failed to delete ${STAMP_ATTRIBUTE_LABELS[kind].noun}. Please try again.`,
    };
  }
}

export async function reorderStampAttributesAction(
  collectionId: string,
  kind: StampAttributeKind,
  orderedIds: string[]
): Promise<StampAttributeActionState> {
  const session = await getSession();
  try {
    await reorderStampAttributes(session.user.id, collectionId, kind, orderedIds);
    return { status: "success" };
  } catch {
    return {
      status: "error",
      message: `Failed to reorder ${STAMP_ATTRIBUTE_LABELS[kind].plural}. Please try again.`,
    };
  }
}
