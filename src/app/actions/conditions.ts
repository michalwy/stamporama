"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  createStampCondition,
  updateStampCondition,
  deleteStampCondition,
  reorderStampConditions,
  getStampConditions,
  saveConditionExpectations,
  ConditionInUseError,
  ConditionUsedByRecordsError,
  CONDITION_TRANSLATION_FIELDS,
  type StampConditionData,
} from "@/lib/conditions";
import { parseTranslationValues } from "@/lib/translations";
import { isTagColor, type TagColor } from "@/lib/tag-colors";
import type { ConditionExpectations } from "@/lib/condition-traits";

export type ConditionActionState =
  | { status: "idle" }
  | { status: "success" }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

/** The conditions a copy can be in; with `withPriceOnly`, the price columns only too (#2374) — for
 *  a price surface only. */
export async function getStampConditionsAction(
  collectionId: string,
  withPriceOnly = false
): Promise<StampConditionData[]> {
  const session = await getSession();
  return getStampConditions(session.user.id, collectionId, { withPriceOnly });
}

function parseFields(formData: FormData): {
  name: string;
  abbreviation: string;
  symbol: string | null;
  color: TagColor | null;
  priceOnly: boolean | undefined;
} {
  // An unset or unrecognised colour (#728) is *no colour* — the neutral chip — rather than an
  // error: the field is a row of swatches with a None among them, so there is nothing to correct.
  const color = (formData.get("color") as string | null) ?? "";
  return {
    name: ((formData.get("name") as string | null) ?? "").trim(),
    abbreviation: ((formData.get("abbreviation") as string | null) ?? "").trim(),
    // Optional (#1739): blank is no symbol, never the abbreviation in its place.
    symbol: ((formData.get("symbol") as string | null) ?? "").trim() || null,
    color: isTagColor(color) ? color : null,
    // A price column only (#2374): a form without the field leaves it alone.
    priceOnly: formData.has("priceOnly") ? formData.get("priceOnly") === "true" : undefined,
  };
}

export async function createStampConditionAction(
  collectionId: string,
  formData: FormData
): Promise<ConditionActionState> {
  const session = await getSession();
  const { name, abbreviation, symbol, color, priceOnly } = parseFields(formData);
  if (!name) return { status: "error", message: "Name is required." };
  if (!abbreviation) return { status: "error", message: "Abbreviation is required." };
  try {
    await createStampCondition(session.user.id, collectionId, {
      name,
      abbreviation,
      symbol,
      color,
      priceOnly,
      translations: parseTranslationValues(formData, CONDITION_TRANSLATION_FIELDS),
    });
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to create condition. Please try again." };
  }
}

export async function updateStampConditionAction(
  collectionId: string,
  conditionId: string,
  formData: FormData
): Promise<ConditionActionState> {
  const session = await getSession();
  const { name, abbreviation, symbol, color, priceOnly } = parseFields(formData);
  if (!name) return { status: "error", message: "Name is required." };
  if (!abbreviation) return { status: "error", message: "Abbreviation is required." };
  try {
    await updateStampCondition(session.user.id, collectionId, conditionId, {
      name,
      abbreviation,
      symbol,
      color,
      priceOnly,
      translations: parseTranslationValues(formData, CONDITION_TRANSLATION_FIELDS),
    });
    return { status: "success" };
  } catch (err) {
    if (err instanceof ConditionUsedByRecordsError) return { status: "error", message: err.message };
    return { status: "error", message: "Failed to update condition. Please try again." };
  }
}

export async function deleteStampConditionAction(
  collectionId: string,
  conditionId: string
): Promise<ConditionActionState> {
  const session = await getSession();
  try {
    await deleteStampCondition(session.user.id, collectionId, conditionId);
    return { status: "success" };
  } catch (err) {
    if (err instanceof ConditionInUseError) {
      return {
        status: "error",
        message: "This condition is used by catalog prices and cannot be deleted.",
      };
    }
    return { status: "error", message: "Failed to delete condition. Please try again." };
  }
}

export async function reorderStampConditionsAction(
  collectionId: string,
  orderedIds: string[]
): Promise<ConditionActionState> {
  const session = await getSession();
  try {
    await reorderStampConditions(session.user.id, collectionId, orderedIds);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to reorder conditions. Please try again." };
  }
}

/** Save the Settings → Conditions table of what each condition says about the piece (#3425). */
export async function saveConditionExpectationsAction(
  collectionId: string,
  rows: { id: string; expectations: ConditionExpectations; fromNames: boolean }[]
): Promise<ConditionActionState> {
  const session = await getSession();
  try {
    await saveConditionExpectations(session.user.id, collectionId, rows);
    return { status: "success" };
  } catch (err) {
    return { status: "error", message: err instanceof Error ? err.message : "Failed to save." };
  }
}
