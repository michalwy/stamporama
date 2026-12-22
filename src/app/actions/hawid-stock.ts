"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  createHawidStrip,
  updateHawidStrip,
  deleteHawidStrip,
  reorderHawidStrips,
  getHawidStrips,
  HawidStripTakenError,
  type HawidStripData,
} from "@/lib/hawid-stock";
import { parseHawidStripInput } from "@/lib/hawid";

// Server actions for the hawid stock (#765), `actions/ref-card-templates.ts`'s shape: `FormData`
// in, a parse result out, the pure rules file doing the reading.

export type HawidStripActionState =
  | { status: "idle" }
  | { status: "success" }
  | { status: "error"; message: string };

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

function readForm(formData: FormData) {
  const str = (key: string) => ((formData.get(key) as string | null) ?? "").trim();
  return parseHawidStripInput({
    heightMm: str("heightMm"),
    totalHeightMm: str("totalHeightMm"),
    stockLengthMm: str("stockLengthMm"),
    label: str("label"),
  });
}

/** A strip already in the stock under the same packet number and label is reported in its own words
 *  — the collector needs to be told to add a label, not to "please try again". */
function toErrorState(err: unknown, fallback: string): HawidStripActionState {
  if (err instanceof HawidStripTakenError) {
    return { status: "error", message: err.message };
  }
  return { status: "error", message: fallback };
}

export async function getHawidStripsAction(collectionId: string): Promise<HawidStripData[]> {
  const session = await getSession();
  return getHawidStrips(session.user.id, collectionId);
}

export async function createHawidStripAction(
  collectionId: string,
  formData: FormData
): Promise<HawidStripActionState> {
  const session = await getSession();
  const parsed = readForm(formData);
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    await createHawidStrip(session.user.id, collectionId, parsed.value);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to add the strip. Please try again.");
  }
}

export async function updateHawidStripAction(
  collectionId: string,
  stripId: string,
  formData: FormData
): Promise<HawidStripActionState> {
  const session = await getSession();
  const parsed = readForm(formData);
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    await updateHawidStrip(session.user.id, collectionId, stripId, parsed.value);
    return { status: "success" };
  } catch (err) {
    return toErrorState(err, "Failed to save the strip. Please try again.");
  }
}

export async function deleteHawidStripAction(
  collectionId: string,
  stripId: string
): Promise<HawidStripActionState> {
  const session = await getSession();
  try {
    await deleteHawidStrip(session.user.id, collectionId, stripId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to delete the strip. Please try again." };
  }
}

export async function reorderHawidStripsAction(
  collectionId: string,
  orderedIds: string[]
): Promise<HawidStripActionState> {
  const session = await getSession();
  try {
    await reorderHawidStrips(session.user.id, collectionId, orderedIds);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to reorder the stock. Please try again." };
  }
}
