import "server-only";
import { prisma } from "./db";
import {
  getPurchaseIntakePage,
  type CopyDispositionFilter,
  type ItemListItem,
  type LotStateFilter,
} from "./items";
import { isDelivered } from "./delivery-state";
import { sortCardKey, type SortCard } from "./sort-mode";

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
}

/** Read a page at a time, as the sort screen does, until the whole filtered set is in. */
const PAGE = 500;

export async function getPurchaseSortQueue(
  ownerId: string,
  collectionId: string,
  purchaseId: string,
  opts: { disposition?: CopyDispositionFilter; lotState?: LotStateFilter } = {}
): Promise<SortQueue> {
  // The intake page read asserts the owner, and is the same read the list on screen makes, so the
  // queue holds exactly the rows the filters show.
  const items: ItemListItem[] = [];
  let offset = 0;
  for (;;) {
    const page = await getPurchaseIntakePage(ownerId, collectionId, purchaseId, {
      filter: "to-sort",
      disposition: opts.disposition,
      lotState: opts.lotState,
      sort: "added",
      sortDir: "asc",
      offset,
      pageSize: PAGE,
    });
    items.push(...page.items);
    if (!page.nextCursor) break;
    offset = Number(page.nextCursor);
  }

  const wanted = new Map<string, { purchaseId: string; batchNo: number }>();
  for (const item of items) {
    if (!item.scan) continue;
    const key = sortCardKey(item.scan.tilePurchaseId, item.scan.batchNo);
    wanted.set(key, { purchaseId: item.scan.tilePurchaseId, batchNo: item.scan.batchNo });
  }
  if (wanted.size === 0) return { items, cards: [] };

  const tiles = await prisma.scanTile.findMany({
    where: {
      collectionId,
      OR: [...wanted.values()].map((w) => ({ purchaseId: w.purchaseId, batchNo: w.batchNo })),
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
      t.frontX !== null && t.frontY !== null && t.frontW !== null && t.frontH !== null
        ? { x: t.frontX, y: t.frontY, w: t.frontW, h: t.frontH }
        : t.backX !== null && t.backY !== null && t.backW !== null && t.backH !== null
          ? { x: t.backX, y: t.backY, w: t.backW, h: t.backH }
          : null;
    card.tiles.push({
      id: t.id,
      position: t.position,
      box,
      itemId: t.itemId,
      status:
        t.state === "consumed" && t.item && isDelivered(t.item.deliveryState) ? "stored" : "other",
    });
  }

  return { items, cards: [...cards.values()] };
}
