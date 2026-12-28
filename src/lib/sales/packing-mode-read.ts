import "server-only";
import { catalogChipLabels, type CatalogChipLabel } from "../area-vendor";
import { areaRailOrder } from "../attach-picker-sort";
import { collectionDb } from "../db-handles";
import { packedFromPlaces } from "../location-moves";
import { buildPackingList, packingFormatPlace, type PackingFormatPlace } from "../packing-list";
import { listPackingSuppliesOnHand } from "../packing-supplies";
import {
  packingCardChoices,
  parsePackingWalk,
  type PackingCardChoice,
  type PackingState,
  type PackingWalk,
  type PackingWalkFields,
} from "../packing-mode";
import { NotFoundError } from "../platform/not-found";
import { normalizeRole, sortPhotos, type PhotoRole } from "../photo-order";
import { saleLinePackingHeading } from "../sale-line-name";
import { getStampFormats } from "../stamp-formats";
import { getStampIssueFormats } from "../stamp-issue-formats";
import { readSalePacking } from "./sale-packing";

// What Packing mode shows (#3718): the sale as its packing list reads it — so a copy is called, placed
// and ordered as the sheet does — with what only the collector sees beside it: the supply each card is.

/** One copy of the sale at the packing table. */
export interface PackingModeCopy extends PackingWalkFields {
  id: string;
  state: PackingState;
  /** The card it lies on, or null: not packed, or packed outside Packing mode. */
  cardId: string | null;
  packedSeq: number | null;
  stampName: string | null;
  numbers: CatalogChipLabel[];
  areaPath: string | null;
  conditionName: string | null;
  certificateStatusName: string | null;
  issueFormatName: string | null;
  /** Where the packing list's summary by issue format counts it (#3732). */
  formatPlace: PackingFormatPlace;
  /** The location it is taken from, or was taken from when it was packed; `location` is its code. */
  locationId: string | null;
  location: string | null;
  photos: { id: string; role: PhotoRole }[];
  /** Other copies of its stamp filed on the same ref (#3383): the ones to leave there. */
  lookAlikes: { itemNo: number; photos: { id: string; role: PhotoRole }[] }[];
}

export interface PackingModeCard {
  id: string;
  cardNo: number;
  name: string;
  /** Null: none of the collector's supplies. */
  supplyId: string | null;
  supplyName: string | null;
}

export interface PackingModeData {
  /** The order it is walked in, or null before packing starts. */
  walk: PackingWalk | null;
  copies: PackingModeCopy[];
  cards: PackingModeCard[];
  /** The sold sets, by line id, headed as the packing list heads them. */
  lots: Record<string, { title: string; numbers: string | null; freeExtra: boolean }>;
  /** What the next card can be, the likeliest first. */
  choices: PackingCardChoice[];
  /** What the collection's last card was, to offer it again: a supply's id, `null` for none of the
   *  supplies, or undefined when nothing was packed this way yet. */
  lastUsed?: string | null;
  /** The order the collection's last packed sale was walked in, which the next one starts with (#3732);
   *  null when nothing was packed this way yet. */
  lastWalk: PackingWalk | null;
}

/** How many of the collection's latest cards say what is usually packed onto. */
const RECENT_CARDS = 30;

export async function readPackingMode(
  ownerId: string,
  collectionId: string,
  saleId: string
): Promise<PackingModeData> {
  const db = collectionDb(collectionId);
  const [sale, head, supplies, recent, issueFormats, formats] = await Promise.all([
    readSalePacking(ownerId, collectionId, saleId),
    db.sale.findUnique({
      where: { id: saleId, collectionId },
      select: {
        packingOrder: true,
        packingCards: {
          orderBy: { cardNo: "asc" },
          select: { id: true, cardNo: true, name: true, supplyId: true, supply: { select: { name: true } } },
        },
        supplyLines: { select: { supplyId: true, quantity: true } },
      },
    }),
    listPackingSuppliesOnHand(ownerId, collectionId),
    db.salePackingCard.findMany({
      where: { sale: { collectionId } },
      orderBy: [{ createdAt: "desc" }, { cardNo: "desc" }],
      take: RECENT_CARDS,
      select: { supplyId: true, sale: { select: { packingOrder: true } } },
    }),
    getStampIssueFormats(ownerId, collectionId),
    getStampFormats(ownerId, collectionId),
  ]);
  if (!sale || !head) throw new NotFoundError("Sale not found or access denied.");

  // A copy taken back off its card is off its location too (#2278). It is on the table, so the mode
  // goes on saying where it came from; the packing list, which sends somebody to the shelf, does not.
  const unplaced = sale.copies.filter((c) => !c.packed && c.locationId === null).map((c) => c.id);
  const [cameFrom, lookAlikes] = await Promise.all([
    packedFromPlaces(collectionId, unplaced),
    readLookAlikePhotos(collectionId, sale.copies.flatMap((c) => c.lookAlikes ?? [])),
  ]);
  const copies = sale.copies.map((c) => ({ ...c, ...cameFrom.get(c.id) }));
  const rows = buildPackingList(copies, sale.areas, sale.locations, sale.maps, {
    grouping: "none",
    rowOrder: "given",
    locationLabel: "code",
  }).groups.flatMap((g) => g.rows);
  const issueFormatOrder = issueFormats.map((f) => f.id);
  const formatKinds = new Map(formats.map((f) => [f.id, f.pieceKind]));
  const areaRank = new Map(areaRailOrder(sale.areas).map((id, i) => [id, i]));

  // A unit the sale carries that no card stands for is there for the next card, whatever is on hand.
  const spare = (supplyId: string) =>
    Math.max(
      0,
      head.supplyLines.reduce((n, l) => n + (l.supplyId === supplyId ? l.quantity : 0), 0) -
        head.packingCards.filter((c) => c.supplyId === supplyId).length
    );

  return {
    walk: parsePackingWalk(head.packingOrder),
    copies: copies.map((copy, i) => {
      const row = rows[i];
      return {
        id: copy.id,
        itemNo: copy.itemNo,
        lineId: copy.saleLineId,
        freeExtra: copy.freeExtra ?? false,
        state: copy.packed ? "packed" : copy.missing ? "missing" : copy.damaged ? "damaged" : "todo",
        cardId: copy.packingCardId,
        packedSeq: copy.packedSeq,
        catalog: row.catalog,
        numbers: catalogChipLabels(
          copy.catalogNumbers,
          sale.maps.vendorMapFor(copy.areaId, copy.issueId),
          copy.areaId ? (sale.maps.primaryVendorByArea.get(copy.areaId) ?? null) : null
        ),
        stampName: copy.stampName,
        areaPath: row.areaPath,
        issueName: row.issueName,
        issued: row.issued,
        condition: row.condition,
        conditionName: row.conditionName,
        certificateStatusName: row.certificateStatusName,
        issueFormatName: row.issueFormatName,
        formatPlace: packingFormatPlace(copy, issueFormatOrder, formatKinds),
        locationId: copy.locationId,
        location: row.location,
        locationPath: row.locationPath,
        locationRef: row.locationRef,
        areaRank: copy.areaId ? (areaRank.get(copy.areaId) ?? null) : null,
        catalogSortKey: copy.catalogSortKey,
        photos: copy.photos.map((p) => ({ id: p.id, role: p.role })),
        lookAlikes: (copy.lookAlikes ?? []).map((itemNo) => ({ itemNo, photos: lookAlikes.get(itemNo) ?? [] })),
      };
    }),
    cards: head.packingCards.map(({ supply, ...card }) => ({ ...card, supplyName: supply?.name ?? null })),
    lots: Object.fromEntries(
      sale.lines.map((l) => [
        l.id,
        { title: saleLinePackingHeading(l.name), numbers: l.name.numbers, freeExtra: l.freeExtra },
      ])
    ),
    choices: packingCardChoices(
      supplies.map((s) => ({ id: s.id, name: s.name, available: s.onHand + spare(s.id) })),
      recent.flatMap((c) => c.supplyId ?? [])
    ),
    ...(recent.length > 0 ? { lastUsed: recent[0].supplyId } : {}),
    lastWalk: parsePackingWalk(recent.find((c) => c.sale.packingOrder)?.sale.packingOrder ?? null),
  };
}

/** The pictures of the copies to leave on a ref, by copy number. */
async function readLookAlikePhotos(
  collectionId: string,
  itemNos: readonly number[]
): Promise<Map<number, { id: string; role: PhotoRole }[]>> {
  if (itemNos.length === 0) return new Map();
  const items = await collectionDb(collectionId).item.findMany({
    where: { collectionId, itemNo: { in: [...new Set(itemNos)] } },
    select: { itemNo: true, photos: { select: { id: true, role: true, sortOrder: true } } },
  });
  return new Map(
    items.map((i) => {
      const photos = i.photos.map((p) => ({ ...p, role: normalizeRole(p.role) })).sort(sortPhotos);
      return [i.itemNo, photos.map((p) => ({ id: p.id, role: p.role }))];
    })
  );
}
