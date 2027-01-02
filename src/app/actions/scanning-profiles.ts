"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  calibrateScanningProfile,
  createScanningProfile,
  deleteScanningProfile,
  setDefaultScanningProfile,
  updateScanningProfile,
} from "@/lib/scanning-profiles";
import { fillTilePerforations } from "@/lib/scan-perforation-backfill";
import { logError } from "@/lib/platform/server-log";
import { ScanningProfileError } from "@/lib/catalog/stamp-size-profile";
import { readCalibrationStretches, type CalibrationStretches } from "@/lib/scanning-profile";

// Settings → Scanners (#1443): the collection's scanning profiles. Every write here is a Settings
// act; the measuring tool switches profile for a sitting and never reaches any of these.

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

export type ScanningProfileActionState =
  | { status: "success" }
  | { status: "error"; message: string };

async function run(
  write: (ownerId: string) => Promise<unknown>,
  fallback: string
): Promise<ScanningProfileActionState> {
  const session = await getSession();
  try {
    await write(session.user.id);
    return { status: "success" };
  } catch (err) {
    if (err instanceof ScanningProfileError) return { status: "error", message: err.message };
    return { status: "error", message: fallback };
  }
}

/** The open tiles of a scan whose stated resolution is now another one are read again for their
 * perforation (#3805), in the background: nobody waits for it, and it does nothing to the others. */
function readTilesAgain(collectionId: string): void {
  void fillTilePerforations(collectionId).catch((err) => {
    logError("[tile-perforation] reading the tiles again after a changed resolution failed", err);
  });
}

export async function createScanningProfileAction(
  collectionId: string,
  name: string,
  nominalDpi: number
): Promise<ScanningProfileActionState> {
  if (typeof name !== "string" || typeof nominalDpi !== "number") {
    return { status: "error", message: "That profile could not be read." };
  }
  return run(
    (ownerId) => createScanningProfile(ownerId, collectionId, { name, nominalDpi }),
    "Failed to add the profile. Please try again."
  );
}

export async function updateScanningProfileAction(
  collectionId: string,
  profileId: string,
  patch: { name?: string; nominalDpi?: number }
): Promise<ScanningProfileActionState> {
  const name = typeof patch?.name === "string" ? patch.name : undefined;
  const nominalDpi = typeof patch?.nominalDpi === "number" ? patch.nominalDpi : undefined;
  return run(
    async (ownerId) => {
      await updateScanningProfile(ownerId, collectionId, profileId, { name, nominalDpi });
      if (nominalDpi !== undefined) readTilesAgain(collectionId);
    },
    "Failed to save the profile. Please try again."
  );
}

/**
 * Calibrate from the two stretches marked on the ruler's scan or scans — solved again on the server
 * from what was marked — or clear the calibration with null. The scans themselves never arrive.
 */
export async function calibrateScanningProfileAction(
  collectionId: string,
  profileId: string,
  stretches: CalibrationStretches | null
): Promise<ScanningProfileActionState> {
  // Read again rather than trusted: a server action's arguments are whatever the request carried.
  const read = stretches === null ? null : readCalibrationStretches(stretches);
  if (stretches !== null && !read) {
    return { status: "error", message: "Mark a stretch across and a stretch along before saving." };
  }
  return run(
    (ownerId) => calibrateScanningProfile(ownerId, collectionId, profileId, read),
    "Failed to save the calibration. Please try again."
  );
}

export async function setDefaultScanningProfileAction(
  collectionId: string,
  profileId: string
): Promise<ScanningProfileActionState> {
  return run(
    async (ownerId) => {
      await setDefaultScanningProfile(ownerId, collectionId, profileId);
      readTilesAgain(collectionId);
    },
    "Failed to change the default. Please try again."
  );
}

export async function deleteScanningProfileAction(
  collectionId: string,
  profileId: string
): Promise<ScanningProfileActionState> {
  return run(
    (ownerId) => deleteScanningProfile(ownerId, collectionId, profileId),
    "Failed to delete the profile. Please try again."
  );
}
