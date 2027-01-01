import "server-only";
import { assertCollectionOwner } from "./collection-owner";
import { collectionDb } from "./db-handles";
import { forgetRealizationRatios } from "./realization-ratio-cache";
import { factorOfPercent, percentOfFactor, type ManualShare } from "./manual-percentage";
import { readLearnedCatalogueRatios } from "./realization-ratios";
import { hasStandardVendor, type StandardCatalogVendor } from "./standard-catalogs";
import { NotFoundError } from "./platform/not-found";

/** Books in the order a person reads their titles: *Europa 2* before *Europa 10* (#3607), which the
 *  database's own order by text gets the other way round. */
const BOOK_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Refuse a vendor that is not one of the caller's own collection. */
async function assertVendor(ownerId: string, collectionId: string, vendorId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const vendor = await collectionDb(collectionId).catalogVendor.findFirst({
    where: { id: vendorId, collectionId },
    select: { id: true },
  });
  if (!vendor) throw new NotFoundError("Catalog vendor not found.");
}

async function assertName(ownerId: string, collectionId: string, nameId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const name = await collectionDb(collectionId).catalogName.findFirst({
    where: { id: nameId, vendor: { collectionId } },
    select: { id: true },
  });
  if (!name) throw new NotFoundError("Catalog name not found.");
}

async function assertEdition(ownerId: string, collectionId: string, editionId: string): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const edition = await collectionDb(collectionId).catalogEdition.findFirst({
    where: { id: editionId, catalogName: { vendor: { collectionId } } },
    select: { id: true },
  });
  if (!edition) throw new NotFoundError("Catalog edition not found.");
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

/** What the `manualFactor` column takes for it: `stored` itself where the percent typed is the one it is
 *  shown as, so saving a pane for another field moves no estimate. */
function storedFactor(manual: ManualShare, stored: { toString(): string } | null): number | null {
  if (manual === null) return null;
  if ("factor" in manual) return manual.factor;
  return factorOfPercent(manual.percent, stored === null ? null : Number(stored));
}

export interface CatalogEditionData {
  id: string;
  year: number;
}

export interface CatalogNameData {
  id: string;
  name: string;
  currency: string;
  /** The collector's estimate of what this catalogue's stamps sell for, as a percent of the catalogue
   * price (#1828, #3773); null for none. */
  manualPercent: number | null;
  /** What this catalogue's own recorded results say, as a unitless ratio with its `n` — set only by
   * {@link getCatalogSettingsTree}, the one surface that shows it. */
  learnedRatio?: { ratio: number | null; n: number };
  catalogEditions: CatalogEditionData[];
}

export interface CatalogVendorData {
  id: string;
  name: string;
  abbreviation: string;
  /** The percent every book of this vendor inherits while it has none of its own (#3049); null for
   * none. */
  manualPercent: number | null;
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
  // The vendors stay as the database ordered them; only the books of one vendor change places.
  const vendorOrder = new Map([...new Set(names.map((n) => n.vendorId))].map((id, i) => [id, i]));
  names.sort(
    (a, b) =>
      vendorOrder.get(a.vendorId)! - vendorOrder.get(b.vendorId)! || BOOK_COLLATOR.compare(a.name, b.name)
  );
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
  return vendors.map(({ manualFactor, ...vendor }) => ({
    ...vendor,
    manualPercent: manualFactor === null ? null : percentOfFactor(Number(manualFactor)),
    catalogNames: vendor.catalogNames
      .map(({ manualFactor: bookFactor, ...name }) => ({
        ...name,
        manualPercent: bookFactor === null ? null : percentOfFactor(Number(bookFactor)),
      }))
      .sort((a, b) => BOOK_COLLATOR.compare(a.name, b.name)),
  }));
}

/**
 * The tree as the catalogue settings show it: each catalogue with the share learned from its own
 * recorded results beside the manual one (#1828), so the collector can see when the data has
 * overtaken the guess. The other readers of the tree have no use for it and do not pay for the ratio
 * load.
 */
export async function getCatalogSettingsTree(
  ownerId: string,
  collectionId: string
): Promise<CatalogVendorData[]> {
  const tree = await getCatalogTree(ownerId, collectionId);
  const learned = await readLearnedCatalogueRatios(collectionId);
  return tree.map((vendor) => ({
    ...vendor,
    catalogNames: vendor.catalogNames.map((name) => ({
      ...name,
      learnedRatio: learned.get(name.id) ?? { ratio: null, n: 0 },
    })),
  }));
}

export async function createCatalogVendor(
  ownerId: string,
  collectionId: string,
  data: { name: string; abbreviation: string; manual?: ManualShare }
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const manualFactor = storedFactor(data.manual ?? null, null);
  await collectionDb(collectionId).catalogVendor.create({
    data: { collectionId, name: data.name, abbreviation: data.abbreviation, manualFactor },
  });
  if (manualFactor !== null) forgetRealizationRatios();
}

/**
 * Create standard vendors with their books (#3607), all of them or none. A vendor the collection
 * already has — by name or abbreviation — is skipped whole, so loading again changes nothing.
 *
 * Nothing in the schema forbids two vendors of one name (a collector may keep two), so two loads at
 * once would each find the vendor missing. The collection's row is locked first: the second load
 * waits, then reads what the first one wrote.
 */
export async function loadStandardCatalogs(
  ownerId: string,
  collectionId: string,
  vendors: readonly StandardCatalogVendor[]
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "collection" WHERE "id" = ${collectionId} FOR NO KEY UPDATE`;
    const existing = await tx.catalogVendor.findMany({
      where: { collectionId },
      select: { name: true, abbreviation: true },
    });
    for (const vendor of vendors) {
      if (hasStandardVendor(existing, vendor)) continue;
      await tx.catalogVendor.create({
        data: {
          collectionId,
          name: vendor.name,
          abbreviation: vendor.abbreviation,
          catalogNames: { create: vendor.books.map((name) => ({ name, currency: vendor.currency })) },
        },
      });
    }
  });
  forgetRealizationRatios();
}

export async function updateCatalogVendor(
  ownerId: string,
  collectionId: string,
  vendorId: string,
  data: { name: string; abbreviation: string; manual?: ManualShare }
): Promise<void> {
  await assertVendor(ownerId, collectionId, vendorId);
  const { manual } = data;
  await collectionDb(collectionId).$transaction(async (tx) => {
    const before =
      manual && (await tx.catalogVendor.findUniqueOrThrow({ where: { id: vendorId }, select: { manualFactor: true } }));
    await tx.catalogVendor.update({
      where: { id: vendorId },
      data: {
        name: data.name,
        abbreviation: data.abbreviation,
        // Omitted leaves the figure alone; null clears it.
        ...(manual !== undefined && { manualFactor: storedFactor(manual, before?.manualFactor ?? null) }),
      },
    });
  });
  // The vendor's percentage is that of every book with none (#3049), so the ladder is read again.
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
  data: { name: string; currency: string; manual?: ManualShare }
): Promise<void> {
  await assertVendor(ownerId, collectionId, vendorId);
  await collectionDb(collectionId).catalogName.create({
    data: { vendorId, name: data.name, currency: data.currency, manualFactor: storedFactor(data.manual ?? null, null) },
  });
  forgetRealizationRatios();
}

export async function updateCatalogName(
  ownerId: string,
  collectionId: string,
  nameId: string,
  data: { name: string; currency: string; manual?: ManualShare }
): Promise<void> {
  await assertName(ownerId, collectionId, nameId);
  const { manual } = data;
  await collectionDb(collectionId).$transaction(async (tx) => {
    const before =
      manual && (await tx.catalogName.findUniqueOrThrow({ where: { id: nameId }, select: { manualFactor: true } }));
    await tx.catalogName.update({
      where: { id: nameId },
      data: {
        name: data.name,
        currency: data.currency,
        // Omitted leaves the figure alone; null clears it.
        ...(manual !== undefined && { manualFactor: storedFactor(manual, before?.manualFactor ?? null) }),
      },
    });
  });
  forgetRealizationRatios();
}

/** Whose manual percentage is meant: a vendor's, or one catalogue's own. */
export type ManualPercentTarget = { vendorId: string } | { catalogNameId: string };

/** Set the manual percentage alone (#3776), or clear it with null; the pane's rules for what is stored. */
export async function setManualPercent(
  ownerId: string,
  collectionId: string,
  target: ManualPercentTarget,
  percent: number | null
): Promise<void> {
  const manual = percent === null ? null : { percent };
  const select = { manualFactor: true };
  if ("vendorId" in target) {
    await assertVendor(ownerId, collectionId, target.vendorId);
    const where = { id: target.vendorId };
    await collectionDb(collectionId).$transaction(async (tx) => {
      const before = await tx.catalogVendor.findUniqueOrThrow({ where, select });
      await tx.catalogVendor.update({ where, data: { manualFactor: storedFactor(manual, before.manualFactor) } });
    });
  } else {
    await assertName(ownerId, collectionId, target.catalogNameId);
    const where = { id: target.catalogNameId };
    await collectionDb(collectionId).$transaction(async (tx) => {
      const before = await tx.catalogName.findUniqueOrThrow({ where, select });
      await tx.catalogName.update({ where, data: { manualFactor: storedFactor(manual, before.manualFactor) } });
    });
  }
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
