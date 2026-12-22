"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { OWN_REF_NUMBERS } from "@/lib/ref-scheme";
import { auth } from "@/lib/auth";
import {
  getLocations,
  createLocation,
  updateLocation,
  deleteLocation,
  type LocationData,
  type LocationRefNumberingInput,
} from "@/lib/locations";

export type LocationActionState =
  | { status: "idle" }
  | { status: "success" }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

function str(formData: FormData, key: string): string {
  return ((formData.get(key) as string | null) ?? "").trim();
}

function optionalStr(formData: FormData, key: string): string | null {
  const v = str(formData, key);
  return v || null;
}

function bool(formData: FormData, key: string): boolean {
  return formData.get(key) === "true";
}

/** The numbering a location form states (#2928): absent when the form has no numbering field, so a
 * form without one changes nothing; a blank scheme is the running counter, and `own` the location's
 * own stockbook numbers (#2940). A number that does not parse reaches the domain check as NaN, which
 * refuses it with its own sentence. */
function refNumbering(formData: FormData): LocationRefNumberingInput | null | undefined {
  if (!formData.has("refSchemeId")) return undefined;
  const refSchemeId = str(formData, "refSchemeId");
  const refPrefix = str(formData, "refPrefix");
  if (!refSchemeId) return null;
  if (refSchemeId === OWN_REF_NUMBERS) {
    const cards = str(formData, "refCardCount");
    return {
      refPrefix,
      stripsPerPage: Number(str(formData, "refStripsPerPage")),
      cardCount: cards ? Number(cards) : null,
    };
  }
  return { refSchemeId, refPrefix };
}

/** Locations for the collection, for the client-side assignment/filter selects (#56).
 * Mirrors `getCertificateStatusesAction` — used where threading server props to every
 * row would be awkward (stamp/issue add-copy dialogs). */
export async function getLocationsAction(
  collectionId: string
): Promise<LocationData[]> {
  const session = await getSession();
  return getLocations(session.user.id, collectionId);
}

export async function createLocationAction(
  collectionId: string,
  formData: FormData
): Promise<LocationActionState> {
  const session = await getSession();
  const name = str(formData, "name");
  if (!name) return { status: "error", message: "Name is required." };
  try {
    await createLocation(session.user.id, collectionId, {
      name,
      code: str(formData, "code"),
      parentId: optionalStr(formData, "parentId"),
      description: optionalStr(formData, "description"),
      assignable: bool(formData, "assignable"),
      refNumbering: refNumbering(formData),
    });
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message:
        e instanceof Error ? e.message : "Failed to create location. Please try again.",
    };
  }
}

export async function updateLocationAction(
  collectionId: string,
  locationId: string,
  formData: FormData
): Promise<LocationActionState> {
  const session = await getSession();
  const name = str(formData, "name");
  if (!name) return { status: "error", message: "Name is required." };
  try {
    await updateLocation(session.user.id, collectionId, locationId, {
      name,
      code: str(formData, "code"),
      parentId: optionalStr(formData, "parentId"),
      description: optionalStr(formData, "description"),
      assignable: bool(formData, "assignable"),
      refNumbering: refNumbering(formData),
    });
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message:
        e instanceof Error ? e.message : "Failed to update location. Please try again.",
    };
  }
}

export async function deleteLocationAction(
  collectionId: string,
  locationId: string
): Promise<LocationActionState> {
  const session = await getSession();
  try {
    await deleteLocation(session.user.id, collectionId, locationId);
    return { status: "success" };
  } catch (e) {
    return {
      status: "error",
      message:
        e instanceof Error ? e.message : "Failed to delete location. Please try again.",
    };
  }
}
