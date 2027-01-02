import { createCollectingGoal } from "../../../src/lib/collecting-goals";
import { createConditionPreset } from "../../../src/lib/condition-presets";
import { createItem } from "../../../src/lib/holdings/copies";
import { quickSetCatalogPrices } from "../../../src/lib/stamps";
import { prisma } from "../owner-db";

/** What of the catalogue a lot is judged against (#3815), by face value. */
export type LotStampKey = "five" | "ten" | "twenty" | "twentyX" | "twentyY" | "forty" | "markRed" | "markBlue";

/**
 * A goal on Danzig, mint first, and the arms issue of 1921 in it. `five` is not held; `ten` is held used;
 * of `twenty` the variant X is held mint and Y is not; `forty` is held mint; the two 1 Mark stamps differ by
 * colour and neither is held. Each is worth twice as much MNH as hinged, and a fifth of it used.
 */
export async function lotCatalogue(ownerId: string, collectionId: string) {
  const condition = async (name: string, abbreviation: string, sortOrder: number, expectPostmark: string) =>
    (await prisma.stampCondition.create({ data: { collectionId, name, abbreviation, sortOrder, expectPostmark } })).id;
  const mnh = await condition("Mint Never Hinged", "MNH", 0, "none");
  const mh = await condition("Mint Hinged", "MH", 1, "none");
  const used = await condition("Used", "U", 2, "present");

  const vendor = await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } });
  const catalogNameId = (await prisma.catalogName.create({ data: { vendorId: vendor.id, name: "Michel Deutschland", currency: "EUR" } })).id;
  await prisma.catalogEdition.create({ data: { catalogNameId, year: 2025 } });
  const danzig = (await prisma.collectionArea.create({ data: { collectionId, name: "Danzig", primaryCatalogNameId: catalogNameId } })).id;
  const issueId = (
    await prisma.issue.create({ data: { collectionId, issueNo: 73, collectionAreaId: danzig, name: "Small arms", year: 1921 } })
  ).id;
  const variant = await prisma.stampSubtype.create({ data: { collectionId, name: "Variant", actsAsVariant: true, sortOrder: 0 } });

  const colours = new Map<string, string>();
  const stamp = async (number: string, denomination: string, colour: string, price: number, parentId?: string) => {
    if (!colours.has(colour)) colours.set(colour, (await prisma.stampColor.create({ data: { collectionId, name: colour, sortOrder: colours.size } })).id);
    const { id } = await prisma.stamp.create({
      data: {
        collectionId,
        name: "Coat of arms",
        denomination,
        colorId: colours.get(colour),
        issuedYear: 1921,
        catalogNumbers: { create: [{ catalogVendorId: vendor.id, number }] },
        stampAreaLinks: { create: [{ collectionAreaId: danzig, isPrimary: true }] },
        ...(parentId ? { parentId, subtypeId: variant.id } : {}),
      },
    });
    await prisma.issueMember.create({ data: { issueId, stampId: id } });
    for (const [conditionId, amount] of [[mnh, price], [mh, price / 2], [used, price / 5]] as const) {
      await quickSetCatalogPrices(ownerId, collectionId, id, conditionId, null, [{ catalogNameId, amount }]);
    }
    return id;
  };
  const twenty = await stamp("75", "20 Pf", "green", 30);
  const ids: Record<LotStampKey, string> = {
    five: await stamp("73", "5 Pf", "orange", 10),
    ten: await stamp("74", "10 Pf", "brown", 20),
    twenty,
    twentyX: await stamp("75x", "20 Pf", "green", 30, twenty),
    twentyY: await stamp("75y", "20 Pf", "green", 30, twenty),
    forty: await stamp("76", "40 Pf", "violet", 40),
    markRed: await stamp("80", "1 Mark", "red", 50),
    markBlue: await stamp("81", "1 Mark", "blue", 60),
  };
  await prisma.checklist.create({
    data: {
      collectionId,
      issueId,
      name: "All",
      kind: "standard",
      stamps: {
        create: [ids.five, ids.ten, ids.twentyX, ids.twentyY, ids.forty, ids.markRed, ids.markBlue].map((stampId, sortOrder) => ({
          stampId,
          sortOrder,
        })),
      },
    },
  });
  for (const [stampId, conditionId] of [[ids.ten, used], [ids.twentyX, mnh], [ids.forty, mnh]]) {
    await createItem(ownerId, collectionId, { stampId, conditionId, inCollection: true, deliveryState: "delivered" });
  }
  const presetId = await createConditionPreset(ownerId, collectionId, {
    name: "Mint first",
    tiers: [[mnh], [mh], [used]],
    goodEnoughTiers: null,
  });
  await createCollectingGoal(ownerId, collectionId, {
    name: "Danzig",
    presetId,
    checklistKinds: ["standard"],
    lines: [{ areaId: danzig, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
    ladder: [],
  });
  const numbered = await prisma.stamp.findMany({ where: { collectionId }, select: { id: true, stampNo: true } });
  const noOf = new Map(numbered.map((s) => [s.id, s.stampNo]));
  return { ids, conditions: { mnh, mh, used }, ref: (key: LotStampKey) => `st ${noOf.get(ids[key])}` };
}
