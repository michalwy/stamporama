import "server-only";
import { prisma } from "../db";
import { SCANNING_SETUP_SELECT, toScanningSetup } from "../scanning-profiles";

// **Collection access** (#3300): the read every collection route makes to find its collection,
// and the owner's list. Split out of `collections.ts` so a route that only reads its collection
// loads the database client and the scanning-profile shape, not the create-and-seed path and every
// module's settings setter behind it. Creating a collection is `collection-setup.ts`; each
// module's collection setting lives in that module's folder.

export async function getCollectionsByOwner(ownerId: string) {
  return prisma.collection.findMany({
    where: { ownerId },
    orderBy: { createdAt: "asc" },
    select: { id: true, slug: true, name: true, baseCurrency: true, createdAt: true },
  });
}

export async function getCollectionBySlug(ownerId: string, slug: string) {
  const row = await prisma.collection.findUnique({
    where: { ownerId_slug: { ownerId, slug } },
    select: {
      id: true,
      name: true,
      slug: true,
      baseCurrency: true,
      defaultLanguage: true,
      homeMarket: true,
      duplicateCatalogMode: true,
      valuationMethod: true,
      bidFloorPercent: true,
      bidCeilingPercent: true,
      bidFallbackPercent: true,
      closedOfferPhotoTtlDays: true,
      scanSheetTtlDays: true,
      departedCopyPhotoTtlDays: true,
      ...SCANNING_SETUP_SELECT,
    },
  });
  if (!row) return null;
  const { defaultScanningProfileId, scanningProfiles, ...rest } = row;
  // The collection's scanning profiles (#1443), handed to everything that measures in place of
  // #598's single `scanDpi`.
  return { ...rest, scanning: toScanningSetup({ defaultScanningProfileId, scanningProfiles }) };
}
