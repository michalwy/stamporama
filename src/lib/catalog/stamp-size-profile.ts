import "server-only";
import { prisma, type DbTransaction } from "../db";
import { sizeProfileAfterWrite, type StampSizeFields } from "../stamp-size";

// What a stamp's size was measured with (#1443): the check that a scanning profile is this
// collection's, and the `Stamp.sizeScanningProfileId` a stamp write sets. The catalogue writes it
// with the stamp, so it lives here rather than with the scanning profiles' own reads and writes
// (`scanning-profiles.ts`, intake), which take the error from here (#3308).

export class ScanningProfileError extends Error {}

/** Whether a profile id is one of this collection's — for a write that records what a size was
 * measured with, which must never record another collection's scanner. */
export async function assertCollectionProfile(
  client: DbTransaction | typeof prisma,
  collectionId: string,
  profileId: string
): Promise<void> {
  const profile = await client.scanningProfile.findFirst({
    where: { id: profileId, collectionId },
    select: { id: true },
  });
  if (!profile) throw new ScanningProfileError("That scanning profile is not one of this collection's.");
}

/**
 * The `sizeScanningProfileId` a stamp write sets (#1443), for the writes that take a size from the
 * stamp form — or nothing, when the write does not touch the size at all.
 *
 * `stampId` is null for a stamp being created, which has nothing recorded yet. The profile a
 * measurement names must be this collection's; the rule for when it is recorded, kept or cleared is
 * `sizeProfileAfterWrite`.
 */
export async function stampSizeProfileWrite(
  tx: DbTransaction,
  collectionId: string,
  stampId: string | null,
  data: Partial<StampSizeFields> & { sizeMeasuredWith?: string | null }
): Promise<{ sizeScanningProfileId?: string | null }> {
  const measuredWith = data.sizeMeasuredWith ?? null;
  if (data.widthMm === undefined && data.heightMm === undefined && !measuredWith) return {};
  if (measuredWith) await assertCollectionProfile(tx, collectionId, measuredWith);
  const current = stampId
    ? await tx.stamp.findUniqueOrThrow({
        where: { id: stampId },
        select: { widthMm: true, heightMm: true, sizeScanningProfileId: true },
      })
    : null;
  return {
    sizeScanningProfileId: sizeProfileAfterWrite(
      {
        widthMm: current?.widthMm?.toNumber() ?? null,
        heightMm: current?.heightMm?.toNumber() ?? null,
        profileId: current?.sizeScanningProfileId ?? null,
      },
      { widthMm: data.widthMm, heightMm: data.heightMm },
      measuredWith
    ),
  };
}
