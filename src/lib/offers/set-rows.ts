import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { STAMP_LABEL_SELECT, type LabelSetItemRow } from "../offer-labels";
import { compareSetItems, sortSetItems } from "../offer-set-order";

// An offer's sets as every offer read selects them: the label select, the order sets and their
// copies are read in (#306), and the copies of a set in effective order. Split out of `offers.ts`
// (#3301).

/** Sets in their explicit order (#306); `id` keeps the result stable across equal positions. */
export const OFFER_SETS_ORDER_BY: Prisma.OfferSetOrderByWithRelationInput[] = [
  { sortOrder: "asc" },
  { id: "asc" },
];

export const OFFER_SETS_SELECT = {
  id: true,
  title: true,
  items: { select: { itemId: true, sortOrder: true, item: { select: STAMP_LABEL_SELECT } } },
  saleLines: { select: { id: true }, take: 1 },
} as const;

type OfferSetItemRow = LabelSetItemRow;

export type OfferSetRow = {
  id: string;
  title: string | null;
  items: OfferSetItemRow[];
  saleLines: { id: string }[];
};

/** The minimum a query needs to put a set's copies in effective order (#306), for the callers that
 * only care about the copy ids (composition, duplication) and not the labels. */
export const SET_ITEM_ORDER_SELECT = {
  itemId: true,
  sortOrder: true,
  item: { select: { stamp: { select: { primaryCatalogSortKey: true } } } },
} as const;

/** Copy ids of a set, in effective order (#306). */
export function orderedItemIds(
  items: readonly { itemId: string; sortOrder: number | null; item: { stamp: { primaryCatalogSortKey: string | null } } }[]
): string[] {
  return sortSetItems(
    items.map((li) => ({
      itemId: li.itemId,
      sortOrder: li.sortOrder,
      catalogSortKey: li.item.stamp.primaryCatalogSortKey,
    }))
  ).map((r) => r.itemId);
}

/** A set's copies in effective order (#306) — explicit positions first, then catalog order. */
export function orderedItems<T extends { itemId: string; sortOrder: number | null; item: { stamp: { primaryCatalogSortKey: string | null } } }>(
  items: readonly T[]
): T[] {
  return [...items].sort((a, b) =>
    compareSetItems(
      { itemId: a.itemId, sortOrder: a.sortOrder, catalogSortKey: a.item.stamp.primaryCatalogSortKey },
      { itemId: b.itemId, sortOrder: b.sortOrder, catalogSortKey: b.item.stamp.primaryCatalogSortKey }
    )
  );
}
