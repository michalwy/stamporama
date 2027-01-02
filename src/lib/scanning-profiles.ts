import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import { DEFAULT_SCAN_DPI, MAX_SCAN_DPI, MIN_SCAN_DPI } from "./scan-measure";
import {
  calibrateProfile,
  isNominalDpi,
  MAX_PROFILE_NAME,
  parseProfileName,
  profileScale,
  type MeasureScale,
  type ScanningProfileListRow,
  type ScanningProfileView,
  type CalibrationStretches,
  type ScanningSetup,
} from "./scanning-profile";
import { ScanningProfileError } from "./catalog/stamp-size-profile";

// Scanning profiles (#1443) — the reads and writes. The arithmetic is `scanning-profile.ts`.
//
// A collection always has a default profile: `createCollection` writes one, and the migration gave
// every existing collection one at its old `scanDpi`. **A profile in use cannot be deleted**
// (collector's call, 2026-09-28) — the default, one a scan was taken with, one a stamp's size was
// measured with, one a photo was given as its scale (#2061) — and the refusal says which, so the collector knows what to change first.

/** What a new collection's first profile is called. The resolution is printed beside the name
 * wherever a profile is named, so the name needs no figure in it. */
export const FIRST_PROFILE_NAME = "Scanner";

export const SCANNING_PROFILE_SELECT = {
  id: true,
  name: true,
  nominalDpi: true,
  calibratedDpiX: true,
  calibratedDpiY: true,
} satisfies Prisma.ScanningProfileSelect;

type ProfileRow = Prisma.ScanningProfileGetPayload<{ select: typeof SCANNING_PROFILE_SELECT }>;

export function toScanningProfileView(row: ProfileRow): ScanningProfileView {
  return {
    id: row.id,
    name: row.name,
    nominalDpi: row.nominalDpi,
    calibration:
      row.calibratedDpiX !== null && row.calibratedDpiY !== null
        ? { x: row.calibratedDpiX.toNumber(), y: row.calibratedDpiY.toNumber() }
        : null,
  };
}

/** What a collection read selects to hand its pages a {@link ScanningSetup}. */
export const SCANNING_SETUP_SELECT = {
  defaultScanningProfileId: true,
  scanningProfiles: { select: SCANNING_PROFILE_SELECT, orderBy: [{ createdAt: "asc" }, { name: "asc" }] },
} satisfies Prisma.CollectionSelect;

export function toScanningSetup(row: {
  defaultScanningProfileId: string | null;
  scanningProfiles: ProfileRow[];
}): ScanningSetup {
  return {
    profiles: row.scanningProfiles.map(toScanningProfileView),
    defaultProfileId: row.defaultScanningProfileId,
  };
}

/** A collection's profiles, for a caller that has already established whose collection it is. */
export async function getScanningSetup(collectionId: string): Promise<ScanningSetup> {
  const row = await collectionDb(collectionId).collection.findUniqueOrThrow({
    where: { id: collectionId },
    select: SCANNING_SETUP_SELECT,
  });
  return toScanningSetup(row);
}

/** The scale a sheet measures at, from the profile it was scanned with, else the collection's default
 * one. Null only where there is neither. */
export function sheetScaleOf(
  profile: ProfileRow | null | undefined,
  fallback: ProfileRow | null | undefined
): MeasureScale | null {
  const row = profile ?? fallback;
  return row ? profileScale(toScanningProfileView(row)) : null;
}

/**
 * The scale each sheet named measures at: the profile it was scanned with, else the collection's
 * default, as a picture cut from it is given (`sheetScaleProfileId`, #2061). In the **scan's** own
 * frame; a side turned a quarter swaps the axes (`scaleForTurn`).
 */
export async function sheetScales(
  collectionId: string,
  sheetIds: readonly string[]
): Promise<Map<string, MeasureScale | null>> {
  const ids = [...new Set(sheetIds)];
  if (ids.length === 0) return new Map();
  const [sheets, collection] = await Promise.all([
    collectionDb(collectionId).scanSheet.findMany({
      where: { id: { in: ids }, collectionId },
      select: { id: true, scanningProfile: { select: SCANNING_PROFILE_SELECT } },
    }),
    collectionDb(collectionId).collection.findUnique({
      where: { id: collectionId },
      select: { defaultScanningProfile: { select: SCANNING_PROFILE_SELECT } },
    }),
  ]);
  return new Map(
    sheets.map((sheet) => [sheet.id, sheetScaleOf(sheet.scanningProfile, collection?.defaultScanningProfile)])
  );
}

/** The first profile of a new collection, made its default — inside the transaction that creates
 * the collection, so there is no moment at which a collection has nothing to measure with. */
export async function createFirstScanningProfile(
  tx: DbTransaction,
  collectionId: string
): Promise<void> {
  const profile = await tx.scanningProfile.create({
    data: { collectionId, name: FIRST_PROFILE_NAME, nominalDpi: DEFAULT_SCAN_DPI },
    select: { id: true },
  });
  await tx.collection.update({
    where: { id: collectionId },
    data: { defaultScanningProfileId: profile.id },
  });
}

export async function listScanningProfiles(
  ownerId: string,
  collectionId: string
): Promise<ScanningProfileListRow[]> {
  const collection = await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).scanningProfile.findMany({
    where: { collectionId },
    orderBy: [{ createdAt: "asc" }, { name: "asc" }],
    select: {
      ...SCANNING_PROFILE_SELECT,
      _count: { select: { scanSheets: true, stampSizes: true, photos: true } },
    },
  });
  return rows.map((row) => ({
    ...toScanningProfileView(row),
    isDefault: row.id === collection.defaultScanningProfileId,
    scanCount: row._count.scanSheets,
    stampSizeCount: row._count.stampSizes,
    photoCount: row._count.photos,
  }));
}

function parseName(name: string): string {
  const parsed = parseProfileName(name);
  if (!parsed) {
    throw new ScanningProfileError(`Name the scanner, in at most ${MAX_PROFILE_NAME} characters.`);
  }
  return parsed;
}

function checkNominalDpi(dpi: number): number {
  if (!isNominalDpi(dpi)) {
    throw new ScanningProfileError(
      `The resolution must be a whole number between ${MIN_SCAN_DPI} and ${MAX_SCAN_DPI} dpi.`
    );
  }
  return dpi;
}

function rethrowNameClash(err: unknown, name: string): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    throw new ScanningProfileError(`A profile called "${name}" already exists.`);
  }
  throw err;
}

export async function createScanningProfile(
  ownerId: string,
  collectionId: string,
  input: { name: string; nominalDpi: number }
): Promise<ScanningProfileView> {
  await assertCollectionOwner(ownerId, collectionId);
  const name = parseName(input.name);
  const nominalDpi = checkNominalDpi(input.nominalDpi);
  try {
    const row = await collectionDb(collectionId).scanningProfile.create({
      data: { collectionId, name, nominalDpi },
      select: SCANNING_PROFILE_SELECT,
    });
    return toScanningProfileView(row);
  } catch (err) {
    rethrowNameClash(err, name);
  }
}

/**
 * Rename a profile or change its nominal resolution.
 *
 * **A new nominal resolution drops the calibration.** A calibration is how far the scanner is from
 * the resolution it was set to; set to another one, it is another measurement, and a calibration
 * carried across would be checked against a figure it was never taken at.
 */
export async function updateScanningProfile(
  ownerId: string,
  collectionId: string,
  profileId: string,
  input: { name?: string; nominalDpi?: number }
): Promise<ScanningProfileView> {
  const profile = await assertProfileOwner(ownerId, collectionId, profileId);
  const data: Prisma.ScanningProfileUpdateInput = {};
  if (input.name !== undefined) data.name = parseName(input.name);
  if (input.nominalDpi !== undefined && input.nominalDpi !== profile.nominalDpi) {
    data.nominalDpi = checkNominalDpi(input.nominalDpi);
    data.calibratedDpiX = null;
    data.calibratedDpiY = null;
  }
  try {
    const row = await collectionDb(collectionId).scanningProfile.update({
      where: { id: profileId },
      data,
      select: SCANNING_PROFILE_SELECT,
    });
    return toScanningProfileView(row);
  } catch (err) {
    rethrowNameClash(err, (data.name as string | undefined) ?? profile.name);
  }
}

/**
 * Calibrate a profile from the two stretches marked on its ruler scans, or clear the calibration
 * with null.
 *
 * The scans themselves never leave the browser, but the stretches do — two ends in scan pixels and
 * a length each — so the calibration is solved again here rather than taken from the browser's
 * figure (#1486): a stretch shorter than `MIN_CALIBRATION_MM`, one far off its axis or an answer
 * past `MAX_CALIBRATION_DEVIATION` is refused whoever sent it, on one scan or two alike.
 */
export async function calibrateScanningProfile(
  ownerId: string,
  collectionId: string,
  profileId: string,
  stretches: CalibrationStretches | null
): Promise<ScanningProfileView> {
  const profile = await assertProfileOwner(ownerId, collectionId, profileId);
  let calibration: { x: number; y: number } | null = null;
  if (stretches) {
    const result = calibrateProfile(profile.nominalDpi, stretches.across, stretches.along);
    if (!result.ok) throw new ScanningProfileError(result.reason);
    calibration = result.calibration;
  }
  const row = await collectionDb(collectionId).scanningProfile.update({
    where: { id: profileId },
    data: {
      calibratedDpiX: calibration?.x ?? null,
      calibratedDpiY: calibration?.y ?? null,
    },
    select: SCANNING_PROFILE_SELECT,
  });
  return toScanningProfileView(row);
}

export async function setDefaultScanningProfile(
  ownerId: string,
  collectionId: string,
  profileId: string
): Promise<void> {
  await assertProfileOwner(ownerId, collectionId, profileId);
  await collectionDb(collectionId).collection.update({
    where: { id: collectionId },
    data: { defaultScanningProfileId: profileId },
  });
}

/**
 * Delete a profile nothing uses. The default, a profile a scan was taken with and one a stamp's size
 * was measured with are refused, with what uses them — the references would otherwise either go
 * dangling or quietly change what an old measurement says it was taken with.
 */
export async function deleteScanningProfile(
  ownerId: string,
  collectionId: string,
  profileId: string
): Promise<void> {
  await assertProfileOwner(ownerId, collectionId, profileId);
  const collection = await collectionDb(collectionId).collection.findUniqueOrThrow({
    where: { id: collectionId },
    select: { defaultScanningProfileId: true },
  });
  if (collection.defaultScanningProfileId === profileId) {
    throw new ScanningProfileError(
      "This is the default profile. Make another one the default before deleting it."
    );
  }
  const [scans, sizes, photos] = await Promise.all([
    collectionDb(collectionId).scanSheet.count({ where: { scanningProfileId: profileId } }),
    collectionDb(collectionId).stamp.count({ where: { sizeScanningProfileId: profileId } }),
    collectionDb(collectionId).photo.count({ where: { scanningProfileId: profileId } }),
  ]);
  const uses = [
    scans > 0 ? `${scans} ${scans === 1 ? "scan was" : "scans were"} taken with it` : null,
    sizes > 0 ? `${sizes} stamp ${sizes === 1 ? "size was" : "sizes were"} measured with it` : null,
    // A picture's scale (#2061) is what draws it beside others in a collage; deleting the profile
    // would quietly take that away.
    photos > 0 ? `${photos} ${photos === 1 ? "photo was" : "photos were"} scanned with it` : null,
  ].filter(Boolean);
  if (uses.length > 0) {
    throw new ScanningProfileError(`This profile is in use: ${uses.join(", and ")}.`);
  }
  await collectionDb(collectionId).scanningProfile.delete({ where: { id: profileId } });
}

/**
 * The profile a new scan is recorded with: the one chosen, which must be this collection's, or the
 * collection's default when none was — so the collector who owns one scanner is asked nothing new.
 */
export async function resolveScanProfileId(
  client: DbTransaction,
  collectionId: string,
  chosen: string | null | undefined
): Promise<string | null> {
  if (chosen) {
    const profile = await client.scanningProfile.findFirst({
      where: { id: chosen, collectionId },
      select: { id: true },
    });
    if (!profile) throw new ScanningProfileError("That scanning profile is not one of this collection's.");
    return profile.id;
  }
  const collection = await client.collection.findUniqueOrThrow({
    where: { id: collectionId },
    select: { defaultScanningProfileId: true },
  });
  return collection.defaultScanningProfileId;
}

async function assertCollectionOwner(
  ownerId: string,
  collectionId: string
): Promise<{ defaultScanningProfileId: string | null }> {
  const col = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true, defaultScanningProfileId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new ScanningProfileError("Collection not found or access denied.");
  }
  return col;
}

async function assertProfileOwner(
  ownerId: string,
  collectionId: string,
  profileId: string
): Promise<{ name: string; nominalDpi: number }> {
  const profile = await collectionDb(collectionId).scanningProfile.findUnique({
    where: { id: profileId, collectionId },
    select: { name: true, nominalDpi: true, collection: { select: { ownerId: true } } },
  });
  if (!profile || profile.collection.ownerId !== ownerId) {
    throw new ScanningProfileError("Scanning profile not found.");
  }
  return profile;
}
