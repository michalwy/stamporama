import "server-only";
import { collectionDb } from "../db-handles";
import { loadVariantChains } from "../checklist-variant-rollup";

/** What the lookup reads off a copy on the sheet. */
export interface LookAlikeSubject {
  id: string;
  stampId: string;
  locationId: string | null;
  locationRef: string | null;
}

const spotKey = (locationId: string | null, ref: string) => `${locationId ?? ""}\u0000${ref}`;

/**
 * The **look-alike copies** of each copy on a sale's packing list (#3383): the other copies filed in
 * the same location + ref whose stamp is the same stamp — a variant of it included, by the variant
 * chain's top (ADR-0010) — and that are **not** on this sheet. Those are the pieces the packer could
 * pull by mistake, so the line is marked and the copies to leave are named. Different stamps on one
 * ref are no warning: a stockbook strip routinely holds a whole set.
 *
 * Copies leave their location when they are packed or written off (`takeOffLocationTx`), so every
 * copy still filed in a spot is physically there. A copy with no ref names no spot and is never
 * marked. Returns copy id → the look-alikes' copy numbers, ascending; copies with none are absent.
 */
export async function packingLookAlikes(
  collectionId: string,
  copies: readonly LookAlikeSubject[]
): Promise<Map<string, number[]>> {
  const result = new Map<string, number[]>();
  const filed = copies.flatMap((c) => {
    const ref = c.locationRef?.trim();
    return ref ? [{ ...c, ref }] : [];
  });
  if (filed.length === 0) return result;

  const onSheet = new Set(copies.map((c) => c.id));
  const refsByLocation = new Map<string | null, Set<string>>();
  for (const c of filed) {
    const refs = refsByLocation.get(c.locationId) ?? new Set<string>();
    refs.add(c.ref);
    if (c.locationRef) refs.add(c.locationRef);
    refsByLocation.set(c.locationId, refs);
  }
  const neighbours = await collectionDb(collectionId).item.findMany({
    where: {
      collectionId,
      id: { notIn: [...onSheet] },
      OR: [...refsByLocation].map(([locationId, refs]) => ({ locationId, locationRef: { in: [...refs] } })),
    },
    select: { itemNo: true, stampId: true, locationId: true, locationRef: true },
  });
  if (neighbours.length === 0) return result;

  const chains = await loadVariantChains(collectionId, [
    ...filed.map((c) => c.stampId),
    ...neighbours.map((n) => n.stampId),
  ]);
  const family = (stampId: string) => chains.get(stampId)?.at(-1) ?? stampId;

  const bySpot = new Map<string, { itemNo: number; family: string }[]>();
  for (const n of neighbours) {
    const ref = n.locationRef?.trim();
    if (!ref) continue;
    const key = spotKey(n.locationId, ref);
    const list = bySpot.get(key) ?? [];
    list.push({ itemNo: n.itemNo, family: family(n.stampId) });
    bySpot.set(key, list);
  }
  for (const c of filed) {
    const mine = family(c.stampId);
    const alikes = (bySpot.get(spotKey(c.locationId, c.ref)) ?? [])
      .filter((n) => n.family === mine)
      .map((n) => n.itemNo)
      .sort((a, b) => a - b);
    if (alikes.length > 0) result.set(c.id, alikes);
  }
  return result;
}
