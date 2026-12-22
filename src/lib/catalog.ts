import "server-only";
import { collectionDb, personDb } from "./db-handles";
import { forgetRealizationRatios } from "./realization-ratio-cache";
import { readLearnedCatalogueFactors } from "./realization-ratios";

async function assertCollectionOwner(
  ownerId: string,
  collectionId: string
): Promise<void> {
  const col = await personDb(ownerId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/** Refuse a vendor that is not one of the caller's own collection. */
async function assertVendor(ownerId: string, collectionId: string, vendorId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const vendor = await collectionDb(collectionId).catalogVendor.findFirst({
    where: { id: vendorId, collectionId },
    select: { id: true },
  });
  if (!vendor) throw new Error("Catalog vendor not found.");
}

async function assertName(ownerId: string, collectionId: string, nameId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const name = await collectionDb(collectionId).catalogName.findFirst({
    where: { id: nameId, vendor: { collectionId } },
    select: { id: true },
  });
  if (!name) throw new Error("Catalog name not found.");
}

async function assertEdition(ownerId: string, collectionId: string, editionId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const edition = await collectionDb(collectionId).catalogEdition.findFirst({
    where: { id: editionId, catalogName: { vendor: { collectionId } } },
    select: { id: true },
  });
  if (!edition) throw new Error("Catalog edition not found.");
}

export interface CatalogNameFlat {
  id: string;
  name: string;
  /** The vendor this book belongs to. Numbering and pricing are separate declarations on an area
   * (#675), so a surface that lists books has to be able to say whose they are. */
  vendorId: string;
  vendorName: string;
  vendorAbbreviation: string;
}

export interface CatalogEditionData {
  id: string;
  year: number;
}

export interface CatalogNameData {
  id: string;
  name: string;
  currency: string;
  /** The collector's estimate of how far this catalogue overstates, *catalogue ÷ realised* (#1828),
   * as a 2-dp string; null for none. */
  manualFactor: string | null;
  /** What this catalogue's own recorded results say, in the same unit, with its `n` — set only by
   * {@link getCatalogSettingsTree}, the one surface that shows it. */
  learnedFactor?: { factor: number | null; n: number };
  catalogEditions: CatalogEditionData[];
}

export interface CatalogVendorData {
  id: string;
  name: string;
  abbreviation: string;
  /** The factor every book of this vendor inherits while it has none of its own (#3049), as a 2-dp
   * string; null for none. */
  manualFactor: string | null;
  catalogNames: CatalogNameData[];
}

export async function getCatalogNames(
  ownerId: string,
  collectionId: string
): Promise<CatalogNameFlat[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const names = await collectionDb(collectionId).catalogName.findMany({
    where: { vendor: { collectionId } },
    orderBy: [{ vendor: { name: "asc" } }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      vendorId: true,
      vendor: { select: { name: true, abbreviation: true } },
    },
  });
  return names.map((n) => ({
    id: n.id,
    name: n.name,
    vendorId: n.vendorId,
    vendorName: n.vendor.name,
    vendorAbbreviation: n.vendor.abbreviation,
  }));
}

export async function getCatalogTree(
  ownerId: string,
  collectionId: string
): Promise<CatalogVendorData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const vendors = await collectionDb(collectionId).catalogVendor.findMany({
    where: { collectionId },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      abbreviation: true,
      manualFactor: true,
      catalogNames: {
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          currency: true,
          manualFactor: true,
          catalogEditions: {
            orderBy: { year: "asc" },
            select: { id: true, year: true },
          },
        },
      },
    },
  });
  return vendors.map((vendor) => ({
    ...vendor,
    manualFactor: vendor.manualFactor === null ? null : vendor.manualFactor.toFixed(2),
    catalogNames: vendor.catalogNames.map((name) => ({
      ...name,
      manualFactor: name.manualFactor === null ? null : name.manualFactor.toFixed(2),
    })),
  }));
}

/**
 * The tree as the catalogue settings show it: each catalogue with the factor learned from its own
 * recorded results beside the manual one (#1828), so the collector can see when the data has
 * overtaken the guess. The other readers of the tree have no use for it and do not pay for the ratio
 * load.
 */
export async function getCatalogSettingsTree(
  ownerId: string,
  collectionId: string
): Promise<CatalogVendorData[]> {
  const tree = await getCatalogTree(ownerId, collectionId);
  const learned = await readLearnedCatalogueFactors(collectionId);
  return tree.map((vendor) => ({
    ...vendor,
    catalogNames: vendor.catalogNames.map((name) => ({
      ...name,
      learnedFactor: learned.get(name.id) ?? { factor: null, n: 0 },
    })),
  }));
}

export async function createCatalogVendor(
  ownerId: string,
  collectionId: string,
  data: { name: string; abbreviation: string; manualFactor?: number | null }
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await collectionDb(collectionId).catalogVendor.create({
    data: { collectionId, name: data.name, abbreviation: data.abbreviation, manualFactor: data.manualFactor ?? null },
  });
  if (data.manualFactor != null) forgetRealizationRatios();
}

export async function updateCatalogVendor(
  ownerId: string,
  collectionId: string,
  vendorId: string,
  data: { name: string; abbreviation: string; manualFactor?: number | null }
): Promise<void> {
  await assertVendor(ownerId, collectionId, vendorId);
  await collectionDb(collectionId).catalogVendor.update({
    where: { id: vendorId },
    data: {
      name: data.name,
      abbreviation: data.abbreviation,
      // Omitted leaves the factor alone; null clears it.
      ...(data.manualFactor !== undefined && { manualFactor: data.manualFactor }),
    },
  });
  // The vendor's factor is every factor-less book's (#3049), so the ladder is read again.
  forgetRealizationRatios();
}

export async function deleteCatalogVendor(
  ownerId: string,
  collectionId: string,
  vendorId: string
): Promise<void> {
  await assertVendor(ownerId, collectionId, vendorId);
  await collectionDb(collectionId).catalogVendor.delete({ where: { id: vendorId } });
}

export async function createCatalogName(
  ownerId: string,
  collectionId: string,
  vendorId: string,
  data: { name: string; currency: string; manualFactor?: number | null }
): Promise<void> {
  await assertVendor(ownerId, collectionId, vendorId);
  await collectionDb(collectionId).catalogName.create({
    data: { vendorId, name: data.name, currency: data.currency, manualFactor: data.manualFactor ?? null },
  });
  forgetRealizationRatios();
}

export async function updateCatalogName(
  ownerId: string,
  collectionId: string,
  nameId: string,
  data: { name: string; currency: string; manualFactor?: number | null }
): Promise<void> {
  await assertName(ownerId, collectionId, nameId);
  await collectionDb(collectionId).catalogName.update({
    where: { id: nameId },
    data: {
      name: data.name,
      currency: data.currency,
      // Omitted leaves the factor alone; null clears it.
      ...(data.manualFactor !== undefined && { manualFactor: data.manualFactor }),
    },
  });
  forgetRealizationRatios();
}

export async function deleteCatalogName(
  ownerId: string,
  collectionId: string,
  nameId: string
): Promise<void> {
  await assertName(ownerId, collectionId, nameId);
  await collectionDb(collectionId).catalogName.delete({ where: { id: nameId } });
}

export async function createCatalogEdition(
  ownerId: string,
  collectionId: string,
  catalogNameId: string,
  data: { year: number }
): Promise<void> {
  await assertName(ownerId, collectionId, catalogNameId);
  await collectionDb(collectionId).catalogEdition.create({ data: { catalogNameId, year: data.year } });
}

export async function updateCatalogEdition(
  ownerId: string,
  collectionId: string,
  editionId: string,
  data: { year: number }
): Promise<void> {
  await assertEdition(ownerId, collectionId, editionId);
  await collectionDb(collectionId).catalogEdition.update({ where: { id: editionId }, data });
}

export async function deleteCatalogEdition(
  ownerId: string,
  collectionId: string,
  editionId: string
): Promise<void> {
  await assertEdition(ownerId, collectionId, editionId);
  await collectionDb(collectionId).catalogEdition.delete({ where: { id: editionId } });
}
