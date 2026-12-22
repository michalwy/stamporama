import "server-only";
import { collectionDb } from "./db-handles";
import {
  getPurchaseIntakePage,
  type CopyDispositionFilter,
  type LotStateFilter,
} from "./intake/intake-copies";
import { type ItemListItem } from "./holdings/copy-list";
import { isDelivered } from "./delivery-state";
import { areaRailOrder } from "./attach-picker-sort";
import { sortCardKey, type SortCard, type SortCatalogueKey } from "./sort-mode";

/**
 * What Sort mode walks (#3024): the order's copies still **to sort**, under the screen's own *Kept
 * for* and *Lot state* filters, across every lot — and the card scans they were identified off, so
 * the dialog can draw each card's map.
 *
 * The copies come in **identification** order (the sort screen's *Order added*); the dialog orders
 * them by card itself (`orderSortQueue`), so switching between the two is not another read.
 */
export interface SortQueue {
  items: ItemListItem[];
  cards: SortCard[];
  /** Each copy's place in *Catalogue number* order (#3295), keyed by copy id. */
  catalogue: Record<string, SortCatalogueKey>;
}

/** Read a page at a time, as the sort screen does, until the whole filtered set is in. */
const PAGE = 500;

export async function getPurchaseSortQueue(
  ownerId: string,
  collectionId: string,
  purchaseId: string,
  opts: { disposition?: CopyDispositionFilter; lotState?: LotStateFilter } = {},
): Promise<SortQueue> {
  // The intake page read asserts the owner, and is the same read the list on screen makes, so the
  // queue holds exactly the rows the filters show.
  const items: ItemListItem[] = [];
  let offset = 0;
  for (;;) {
    const page = await getPurchaseIntakePage(
      ownerId,
      collectionId,
      purchaseId,
      {
        filter: "to-sort",
        disposition: opts.disposition,
        lotState: opts.lotState,
        sort: "added",
        sortDir: "asc",
        offset,
        pageSize: PAGE,
      },
    );
    items.push(...page.items);
    if (!page.nextCursor) break;
    offset = Number(page.nextCursor);
  }

  const catalogue = await readCatalogueKeys(collectionId, items);

  const wanted = new Map<string, { purchaseId: string; batchNo: number }>();
  for (const item of items) {
    if (!item.scan) continue;
    const key = sortCardKey(item.scan.tilePurchaseId, item.scan.batchNo);
    wanted.set(key, {
      purchaseId: item.scan.tilePurchaseId,
      batchNo: item.scan.batchNo,
    });
  }
  if (wanted.size === 0) return { items, cards: [], catalogue };

  const tiles = await collectionDb(collectionId).scanTile.findMany({
    where: {
      collectionId,
      OR: [...wanted.values()].map((w) => ({
        purchaseId: w.purchaseId,
        batchNo: w.batchNo,
      })),
    },
    orderBy: [{ purchaseId: "asc" }, { batchNo: "asc" }, { position: "asc" }],
    select: {
      id: true,
      purchaseId: true,
      batchNo: true,
      position: true,
      state: true,
      itemId: true,
      frontX: true,
      frontY: true,
      frontW: true,
      frontH: true,
      backX: true,
      backY: true,
      backW: true,
      backH: true,
      item: { select: { deliveryState: true } },
      frontSheet: { select: { label: true, width: true, height: true } },
      backSheet: { select: { label: true, width: true, height: true } },
    },
  });

  const cards = new Map<string, SortCard>();
  for (const t of tiles) {
    const key = sortCardKey(t.purchaseId, t.batchNo);
    let card = cards.get(key);
    const sheet = t.frontSheet ?? t.backSheet;
    if (!card) {
      card = {
        key,
        purchaseId: t.purchaseId,
        batchNo: t.batchNo,
        label: sheet?.label ?? null,
        width: sheet?.width ?? 0,
        height: sheet?.height ?? 0,
        tiles: [],
      };
      cards.set(key, card);
    }
    // A back-only tile is drawn where its back lies: the card's map is about where the piece sits,
    // and a back is cut from the same card turned over in place.
    if (t.frontSheet && card.width === 0) {
      card.width = t.frontSheet.width;
      card.height = t.frontSheet.height;
    }
    if (card.label === null && sheet?.label) card.label = sheet.label;
    const box =
      t.frontX !== null &&
      t.frontY !== null &&
      t.frontW !== null &&
      t.frontH !== null
        ? { x: t.frontX, y: t.frontY, w: t.frontW, h: t.frontH }
        : t.backX !== null &&
            t.backY !== null &&
            t.backW !== null &&
            t.backH !== null
          ? { x: t.backX, y: t.backY, w: t.backW, h: t.backH }
          : null;
    card.tiles.push({
      id: t.id,
      position: t.position,
      box,
      itemId: t.itemId,
      status:
        t.state === "consumed" && t.item && isDelivered(t.item.deliveryState)
          ? "stored"
          : "other",
    });
  }

  return { items, cards: [...cards.values()], catalogue };
}

/**
 * *Catalogue number* order's keys (#3295): the copy's area ranked down the area tree (the rail's
 * order — siblings by their order, then name), and its stamp's stored main catalogue sort key.
 */
async function readCatalogueKeys(
  collectionId: string,
  items: readonly ItemListItem[],
): Promise<Record<string, SortCatalogueKey>> {
  if (items.length === 0) return {};
  const [areas, stamps] = await Promise.all([
    collectionDb(collectionId).collectionArea.findMany({
      where: { collectionId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, parentId: true },
    }),
    collectionDb(collectionId).stamp.findMany({
      where: {
        collectionId,
        id: { in: [...new Set(items.map((i) => i.stampId))] },
      },
      select: { id: true, primaryCatalogSortKey: true },
    }),
  ]);
  const areaRank = new Map(areaRailOrder(areas).map((id, i) => [id, i]));
  const sortKey = new Map(stamps.map((s) => [s.id, s.primaryCatalogSortKey]));
  const out: Record<string, SortCatalogueKey> = {};
  for (const item of items) {
    out[item.id] = {
      areaRank: item.areaId ? (areaRank.get(item.areaId) ?? null) : null,
      sortKey: sortKey.get(item.stampId) ?? null,
    };
  }
  return out;
}
