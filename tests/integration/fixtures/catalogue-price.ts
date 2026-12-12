import { prisma } from "../../../src/lib/db";

// A catalogue price for a test stamp (#3052). An offer holding a stamp with no catalogue price is
// neither priced by a strategy nor listed, so a fixture that is to be listed needs one: the stamp in
// an area read in some catalogue, and a price at the copy's condition in that catalogue.

const fixtureOf = new Map<string, Promise<{ areaId: string; catalogNameId: string }>>();

/** The collection's fixture catalogue, and an area read in it — made once per collection. */
function fixture(collectionId: string): Promise<{ areaId: string; catalogNameId: string }> {
  let made = fixtureOf.get(collectionId);
  if (!made) {
    made = (async () => {
      const vendor = await prisma.catalogVendor.create({
        data: { collectionId, name: `Fixture vendor ${collectionId}`, abbreviation: "Fx" },
      });
      const catalogName = await prisma.catalogName.create({
        data: { vendorId: vendor.id, name: "Fixture catalogue", currency: "EUR" },
      });
      const area = await prisma.collectionArea.create({
        data: { collectionId, name: `Fixture area ${collectionId}`, primaryCatalogNameId: catalogName.id },
      });
      return { areaId: area.id, catalogNameId: catalogName.id };
    })();
    fixtureOf.set(collectionId, made);
  }
  return made;
}

/** The catalogue an area is read in, its own or its nearest ancestor's; null where none is. */
async function catalogueOfArea(areaId: string): Promise<string | null> {
  let id: string | null = areaId;
  for (let depth = 0; id && depth < 50; depth++) {
    const area: { primaryCatalogNameId: string | null; parentId: string | null } =
      await prisma.collectionArea.findUniqueOrThrow({
        where: { id },
        select: { primaryCatalogNameId: true, parentId: true },
      });
    if (area.primaryCatalogNameId) return area.primaryCatalogNameId;
    id = area.parentId;
  }
  return null;
}

/**
 * Give `stampId` a catalogue price at `conditionId` (no certificate, no format), in the catalogue its
 * primary area is read in. A stamp with no primary area goes into the collection's fixture area; a
 * primary area read in no catalogue is set to read the fixture one. Asking twice for the same key
 * is a no-op.
 */
export async function giveCataloguePrice(
  collectionId: string,
  stampId: string,
  conditionId: string,
  price = "1.00"
): Promise<void> {
  const primary = await prisma.stampCollectionArea.findFirst({
    where: { stampId, isPrimary: true },
    select: { collectionAreaId: true },
  });
  let catalogNameId: string;
  if (!primary) {
    const own = await fixture(collectionId);
    await prisma.stampCollectionArea.create({ data: { stampId, collectionAreaId: own.areaId, isPrimary: true } });
    catalogNameId = own.catalogNameId;
  } else {
    const read = await catalogueOfArea(primary.collectionAreaId);
    if (read) {
      catalogNameId = read;
    } else {
      catalogNameId = (await fixture(collectionId)).catalogNameId;
      await prisma.collectionArea.update({
        where: { id: primary.collectionAreaId },
        data: { primaryCatalogNameId: catalogNameId },
      });
    }
  }
  const edition =
    (await prisma.catalogEdition.findFirst({
      where: { catalogNameId },
      orderBy: { year: "desc" },
      select: { id: true },
    })) ?? (await prisma.catalogEdition.create({ data: { catalogNameId, year: 2024 }, select: { id: true } }));
  const priced = await prisma.stampCatalogPrice.findFirst({
    where: { stampId, catalogEditionId: edition.id, conditionId, certificateStatusId: null, formatId: null },
    select: { id: true },
  });
  if (priced) return;
  await prisma.stampCatalogPrice.create({
    data: { stampId, catalogEditionId: edition.id, conditionId, certificateStatusId: null, price, currency: "EUR" },
  });
}
