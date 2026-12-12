// A variant listed on Colnect **as its parent item** (#3053) — the pure half.
//
// The catalogue often knows a stamp in more detail than Colnect does: the collection splits it into
// colour shades or papers, Colnect has the one higher-level stamp. The collector says so by hand, per
// variant (`Stamp.colnectAsParent`, the owner's decision of 2026-12-12), and while that variant has no
// Colnect item-ID of its own it is listed, read and priced under its parent's. Nothing is inferred: an
// unflagged variant without an item-ID stays unlinked, because "Colnect has no such variant" and "not
// linked yet" look the same from here, and guessing the first would list, read and price the stamp
// against another — often cheaper — item without anyone noticing.
//
// The walk goes **up** while each stamp on the way is itself flagged and carries no item-ID: a variant
// of a variant, both absent from Colnect, is on Colnect as the grandparent. It stops at the first
// ancestor with an item-ID (the answer) or at the first one without the flag (the stamp that wants
// linking). An own item-ID always wins and is never looked past.

/** One stamp as the walk reads it. */
export interface ParentWalkStamp {
  id: string;
  /** The stamp's own Colnect item-ID, trimmed, or null. */
  colnectId: string | null;
  colnectAsParent: boolean;
  parentId: string | null;
}

/** The Colnect item a flagged stamp is listed under. */
export interface ColnectParentItem {
  /** The ancestor whose item it is — or, when no ancestor on the way carries one, the ancestor that
   *  wants linking (the one a match would be recorded on). */
  stampId: string;
  /** That ancestor's item-ID, or null when the walk ended at an unlinked ancestor. */
  catalogItemId: string | null;
}

/**
 * The Colnect item `stampId` is listed under as its parent item (#3053), or null where the flag does
 * not apply: the stamp has an item-ID of its own, is not flagged, has no parent, or is not known.
 *
 * `byId` must hold the stamp and every ancestor the walk can reach; an ancestor missing from it ends
 * the walk with no answer rather than with a guess. A cycle (which the variant tree never holds) ends
 * the same way.
 */
export function colnectParentItemOf(
  stampId: string,
  byId: ReadonlyMap<string, ParentWalkStamp>
): ColnectParentItem | null {
  const start = byId.get(stampId);
  if (!start || start.colnectId || !start.colnectAsParent || !start.parentId) return null;
  const seen = new Set<string>([start.id]);
  let current = byId.get(start.parentId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    if (current.colnectId) return { stampId: current.id, catalogItemId: current.colnectId };
    if (!current.colnectAsParent || !current.parentId) {
      return { stampId: current.id, catalogItemId: null };
    }
    current = byId.get(current.parentId);
  }
  return null;
}

/** The parent ids a walk still has to read: every stamp in `byId` that continues the walk upward to
 *  a parent not yet held. The loader reads these level by level until none are left. */
export function parentWalkFrontier(byId: ReadonlyMap<string, ParentWalkStamp>): string[] {
  const out = new Set<string>();
  for (const stamp of byId.values()) {
    if (!stamp.colnectId && stamp.colnectAsParent && stamp.parentId && !byId.has(stamp.parentId)) {
      out.add(stamp.parentId);
    }
  }
  return [...out];
}
