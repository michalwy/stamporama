import "server-only";
import { collectionDb } from "../db-handles";
import {
  colnectParentItemOf,
  parentWalkFrontier,
  type ColnectParentItem,
  type ParentWalkStamp,
} from "../colnect-parent-item";

// A variant listed on Colnect **as its parent item** (#3053) — the half that reads; the walk itself
// is `colnect-parent-item.ts`. Until #3313 this was in the offers core (`listing-catalog-ids.ts`),
// which asks for it through the platform module registry now (ADR-0093, `colnect-server-module.ts`).

/**
 * Which ancestor's Colnect item each of these stamps is listed under as its parent item (#3053),
 * for the flagged ones only — a stamp absent from the answer is not flagged, has an item-ID of its
 * own, or has no parent.
 *
 * One query for the stamps themselves, which answers the common case — nothing flagged — at once, and
 * then one per level of the variant tree that the walk actually climbs.
 */
export async function loadColnectParentItems(
  collectionId: string,
  stampIds: Iterable<string>
): Promise<Map<string, ColnectParentItem>> {
  const ids = [...new Set(stampIds)];
  if (ids.length === 0) return new Map();
  const select = { id: true, colnectId: true, colnectAsParent: true, parentId: true } as const;
  const toWalk = (r: { id: string; colnectId: string | null; colnectAsParent: boolean; parentId: string | null }): ParentWalkStamp => ({
    id: r.id,
    colnectId: r.colnectId?.trim() || null,
    colnectAsParent: r.colnectAsParent,
    parentId: r.parentId,
  });
  const flagged = await collectionDb(collectionId).stamp.findMany({
    where: { id: { in: ids }, collectionId, colnectAsParent: true, parentId: { not: null } },
    select,
  });
  const out = new Map<string, ColnectParentItem>();
  if (flagged.length === 0) return out;
  const byId = new Map<string, ParentWalkStamp>(flagged.map((r) => [r.id, toWalk(r)]));
  // The variant tree is shallow; the bound only guards against a loop the tree never holds.
  for (let depth = 0; depth < 32; depth++) {
    const frontier = parentWalkFrontier(byId);
    if (frontier.length === 0) break;
    const rows = await collectionDb(collectionId).stamp.findMany({ where: { id: { in: frontier }, collectionId }, select });
    if (rows.length === 0) break;
    for (const r of rows) byId.set(r.id, toWalk(r));
  }
  for (const stamp of flagged) {
    const item = colnectParentItemOf(stamp.id, byId);
    if (item) out.set(stamp.id, item);
  }
  return out;
}
