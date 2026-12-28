import "server-only";
import { readCollectionAreas, type CollectionAreaData } from "../areas";
import { buildAreaVendorMaps, type AreaVendorMaps } from "../area-vendor";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { FIRST_ISSUE_MEMBERSHIP } from "../holdings/copies";
import { loadIssuePrefixMap } from "../issue-prefix";
import { packedFromPlaces } from "../location-moves";
import { getLocations, type LocationData } from "../locations";
import { isMultiStampCount } from "../multi-stamp";
import { offerLabellerOf, STAMP_LABEL_SELECT } from "../offer-labels";
import type { PackingCopy, PackingFormatSubject } from "../packing-list";
import { normalizeRole, sortPhotos, type PhotoRole } from "../photo-order";
import type { SaleLineName } from "../sale-line-name";
import { packingMarks } from "../sale-status";
import { STAMP_ISSUE_FORMAT_DISPLAY_SELECT, stampIssueFormatLabel } from "../stamp-issue-formats";
import { packingLookAlikes } from "./packing-look-alikes";
import { OFFER_SETS_ORDER_BY } from "./sale-core";
import { nameSaleLines } from "./sale-line-names";

// What a sale's packing list (#330) is printed from, and nothing else (#3630).
//
// The sheet used to take the sale's whole detail and its copies as the Copies list draws them: profit,
// cost estimates, catalogue values, open offers, trades, tags and scans, none of which it prints, and
// most of the time it took to open. A row's new column brings its field here.
//
// The reads run side by side, each on a transaction of its own: a handle reads the relations of one
// select one after another (`docs/agents/platform-prisma.md`).

/** One copy as the sheet prints it. */
export interface SalePackingCopy extends PackingCopy, PackingFormatSubject {
  id: string;
  /** The sale line (sold set) this copy left on. */
  saleLineId: string;
  /** Found damaged at the packing table (#3718), so not in the parcel. */
  damaged: boolean;
  /** The card it was packed onto in Packing mode (#3718), or null. */
  packingCardId: string | null;
  /** Its place in the order the sale was packed in, or null outside Packing mode. */
  packedSeq: number | null;
  /** The stamp's main catalogue number as it sorts, or null. */
  catalogSortKey: string | null;
  /** Front, back, then the rest. */
  photos: readonly { id: string; role: PhotoRole }[];
}

/** A card of the sale (#3718) as the buyer may read it. **Its supply is not here**: the packing list
 *  goes in the parcel, and what the collector's supplies are called is theirs (the owner,
 *  2026-12-28). Packing mode reads it apart (`packing-mode-read.ts`). */
export interface SalePackingCardHead {
  id: string;
  cardNo: number;
  name: string;
}

/** One sold set, as its section is headed. */
export interface SalePackingLine {
  id: string;
  offerId: string | null;
  /** Null on a set sold on no offer (#2021). */
  offerSetId: string | null;
  freeExtra: boolean;
  name: SaleLineName;
  /** In the sale's currency, 2 dp. */
  price: string;
}

export interface SalePacking {
  saleNo: number;
  platformName: string;
  buyerName: string | null;
  externalRef: string | null;
  soldAt: Date;
  currency: string;
  status: string;
  shippingOptionName: string | null;
  /** Copies found missing at the packing table (#3162). */
  missingItemCount: number;
  /** Copies found damaged there (#3718). */
  damagedItemCount: number;
  /** The cards it was packed onto, in the order they were started. */
  cards: SalePackingCardHead[];
  lines: SalePackingLine[];
  copies: SalePackingCopy[];
  /** What the rows are labelled with, read once for the sheet. */
  areas: CollectionAreaData[];
  maps: AreaVendorMaps;
  locations: LocationData[];
}

/** What a sale's printout is titled by, for the page's title. Null when the collection has no such sale. */
export async function readSaleTitle(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<{ saleNo: number; platformName: string } | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const sale = await collectionDb(collectionId).sale.findUnique({
    where: { id: saleId, collectionId },
    select: { saleNo: true, platform: { select: { name: true } } },
  });
  return sale && { saleNo: sale.saleNo, platformName: sale.platform.name };
}

/** Everything a sale's packing list prints. Null when the collection has no such sale; throws when the
 *  collection is not `ownerId`'s. */
export async function readSalePacking(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<SalePacking | null> {
  await assertCollectionOwner(ownerId, collectionId);
  const [sale, lineRows, copies, areas, issuePrefixes, locations] = await Promise.all([
    readHead(collectionId, saleId),
    readLines(collectionId, saleId),
    readCopies(collectionId, saleId),
    readCollectionAreas(collectionId),
    loadIssuePrefixMap(collectionId),
    getLocations(ownerId, collectionId),
  ]);
  if (!sale) return null;

  const maps = buildAreaVendorMaps(areas, issuePrefixes);
  const stampOf = new Map(copies.map((c) => [c.id, c.stampLabel]));
  const names = nameSaleLines(
    lineRows.map((l) => ({
      ...l,
      items: l.items.flatMap(({ itemId }) => {
        const stamp = stampOf.get(itemId);
        return stamp ? [{ itemId, item: { stamp } }] : [];
      }),
    })),
    offerLabellerOf(maps)
  );
  const lineOf = new Map(lineRows.flatMap((l) => l.items.map((i) => [i.itemId, { line: l, sold: i }] as const)));

  // A packed copy is off its location (#2278); the sheet keeps saying where it was pulled from.
  const takenFrom = await packedFromPlaces(
    collectionId,
    copies.filter((c) => c.locationId === null && lineOf.get(c.id)?.sold.packed).map((c) => c.id)
  );
  const placed = copies.map((c) => ({ ...c, ...takenFrom.get(c.id) }));
  // Other copies of the same stamp left on a copy's ref (#3383): the pieces not to pull by mistake.
  const lookAlikes = await packingLookAlikes(collectionId, placed);

  const marks = lineRows.flatMap((l) => l.items.map(packingMarks));

  return {
    saleNo: sale.saleNo,
    platformName: sale.platform.name,
    buyerName: sale.buyer?.name ?? null,
    externalRef: sale.externalRef,
    soldAt: sale.soldAt,
    currency: sale.currency,
    status: sale.status,
    shippingOptionName: sale.shippingOptionName,
    missingItemCount: marks.filter((m) => m.missing).length,
    damagedItemCount: marks.filter((m) => m.damaged).length,
    cards: sale.packingCards,
    lines: lineRows.map((l) => ({
      id: l.id,
      offerId: l.offerId,
      offerSetId: l.offerSetId,
      freeExtra: l.freeExtra,
      name: names.get(l.id)!.name,
      price: Number(l.price).toFixed(2),
    })),
    copies: placed.flatMap((copy) => {
      // The reads are not one snapshot: a copy added to the sale between them is on the next print.
      const at = lineOf.get(copy.id);
      if (!at) return [];
      return [
        {
          ...copy,
          saleLineId: at.line.id,
          ...packingMarks(at.sold),
          packingCardId: at.sold.packed ? at.sold.packingCardId : null,
          packedSeq: at.sold.packed ? at.sold.packedSeq : null,
          catalogSortKey: copy.stampLabel.primaryCatalogSortKey,
          freeExtra: at.line.freeExtra,
          offerNo: at.line.offer?.offerNo ?? null,
          lookAlikes: lookAlikes.get(copy.id) ?? [],
        },
      ];
    }),
    areas,
    maps,
    locations,
  };
}

function readHead(collectionId: string, saleId: string) {
  return collectionDb(collectionId).sale.findUnique({
    where: { id: saleId, collectionId },
    select: {
      saleNo: true,
      externalRef: true,
      soldAt: true,
      currency: true,
      status: true,
      shippingOptionName: true,
      platform: { select: { name: true } },
      buyer: { select: { name: true } },
      packingCards: { orderBy: { cardNo: "asc" }, select: { id: true, cardNo: true, name: true } },
    },
  });
}

/** The stamps of a set, as its numbers are derived from them. */
const LABEL_SET_SELECT = {
  id: true,
  title: true,
  items: { select: { itemId: true, sortOrder: true, item: { select: STAMP_LABEL_SELECT } } },
} as const;

/** The sale's lines in the order they were added (#2924), with what they are named by but the copies'
 *  stamps, which {@link readCopies} brings. */
async function readLines(collectionId: string, saleId: string) {
  const db = collectionDb(collectionId);
  const [lines, soldSets] = await Promise.all([
    db.saleLine.findMany({
      where: { saleId, sale: { collectionId } },
      orderBy: { id: "asc" },
      select: {
        id: true,
        offerId: true,
        offerSetId: true,
        price: true,
        freeExtra: true,
        offer: {
          select: { offerNo: true, name: true, sets: { orderBy: OFFER_SETS_ORDER_BY, select: { id: true } } },
        },
        items: {
          select: {
            itemId: true,
            packed: true,
            missingAt: true,
            damagedAt: true,
            packingCardId: true,
            packedSeq: true,
          },
        },
      },
    }),
    db.offerSet.findMany({
      where: { offer: { collectionId }, saleLines: { some: { saleId } } },
      select: LABEL_SET_SELECT,
    }),
  ]);
  // An offer with no title is named by all its sets. A titled one, which nearly every offer is, needs
  // only their ids, so what a big offer holds is not read for it.
  const untitled = lines.flatMap((l) => (l.offerId && l.offer && !l.offer.name?.trim() ? [l.offerId] : []));
  const otherSets =
    untitled.length === 0
      ? []
      : await db.offerSet.findMany({
          where: {
            offerId: { in: [...new Set(untitled)] },
            offer: { collectionId },
            id: { notIn: soldSets.map((s) => s.id) },
          },
          select: LABEL_SET_SELECT,
        });
  const setById = new Map([...soldSets, ...otherSets].map((s) => [s.id, s]));
  return lines.map((l) => ({
    ...l,
    offer: l.offer && {
      ...l.offer,
      sets: l.offer.sets.map((s) => setById.get(s.id) ?? { id: s.id, title: null, items: [] }),
    },
    offerSet: l.offerSetId ? (setById.get(l.offerSetId) ?? null) : null,
  }));
}

/** The sale's copies with what their rows print, read in two halves side by side: the piece, and its
 *  stamp. */
async function readCopies(collectionId: string, saleId: string) {
  const db = collectionDb(collectionId);
  const where = { collectionId, saleLineItems: { some: { saleLine: { saleId } } } };
  const [pieces, stamps] = await Promise.all([
    db.item.findMany({
      where,
      orderBy: { itemNo: "asc" },
      select: {
        id: true,
        itemNo: true,
        stampId: true,
        stampCount: true,
        formatId: true,
        locationId: true,
        locationRef: true,
        condition: { select: { id: true, name: true, abbreviation: true } },
        certificateStatus: { select: { id: true, name: true } },
        photos: { select: { id: true, role: true, sortOrder: true } },
      },
    }),
    db.item.findMany({
      where,
      select: {
        id: true,
        stamp: {
          select: {
            name: true,
            issuedDay: true,
            issuedMonth: true,
            issuedYear: true,
            catalogNumbers: { select: { catalogVendorId: true, number: true } },
            stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
            primaryCatalogSortKey: true,
            ...STAMP_ISSUE_FORMAT_DISPLAY_SELECT,
            // The series a stamp is listed under, as on every list of copies.
            issueMemberships: { ...FIRST_ISSUE_MEMBERSHIP, select: { issue: { select: { id: true, name: true } } } },
          },
        },
      },
    }),
  ]);
  const stampOf = new Map(stamps.map((s) => [s.id, s.stamp]));
  return pieces.flatMap((piece) => {
    const stamp = stampOf.get(piece.id);
    if (!stamp) return [];
    const links = stamp.stampAreaLinks;
    const issue = stamp.issueMemberships[0]?.issue ?? null;
    return [
      {
        id: piece.id,
        itemNo: piece.itemNo,
        stampId: piece.stampId,
        stampName: stamp.name,
        areaId: (links.find((l) => l.isPrimary) ?? links[0])?.collectionAreaId ?? null,
        issueId: issue?.id ?? null,
        issueName: issue?.name ?? null,
        catalogNumbers: stamp.catalogNumbers,
        issueFormat: stampIssueFormatLabel(stamp),
        issuedYear: stamp.issuedYear,
        issuedMonth: stamp.issuedMonth,
        issuedDay: stamp.issuedDay,
        formatId: piece.formatId,
        multiStamp: isMultiStampCount(piece.stampCount),
        conditionId: piece.condition?.id ?? null,
        conditionName: piece.condition?.name ?? null,
        conditionAbbreviation: piece.condition?.abbreviation ?? null,
        certificateStatusId: piece.certificateStatus?.id ?? null,
        certificateStatusName: piece.certificateStatus?.name ?? null,
        locationId: piece.locationId,
        locationRef: piece.locationRef,
        // What a set on no offer's set is named by (#2021).
        stampLabel: {
          name: stamp.name,
          catalogNumbers: stamp.catalogNumbers,
          stampAreaLinks: links,
          issueMemberships: issue ? [{ issueId: issue.id }] : [],
          primaryCatalogSortKey: stamp.primaryCatalogSortKey,
        },
        photos: piece.photos.map((p) => ({ ...p, role: normalizeRole(p.role) })).sort(sortPhotos),
      },
    ];
  });
}
