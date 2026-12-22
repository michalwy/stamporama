import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { collectionDb } from "./db-handles";
import { isHeld } from "./disposal";
import { COPY_VALUATION_SELECT, copyValuationOf, valuateItemRows } from "./item-valuation";
import { loadRealizationRatios, primaryAreaIdOf } from "./realization-ratios";
import { isUnknownVariantCopy, VARIANT_FLAG_SELECT } from "./variant-classification";
import type { CopyEstimateInput } from "./offer-price-table";

// **Estimated value for a given list of copies** (#1829): each held copy's catalogue value × the
// learned realisation ratio its stamp's area, its condition and its issue year resolve to (#520,
// #1828). What the offer's price table suggests, and what a new offer is seeded with.
//
// The catalogue value is `valuateItemRows`'s — the area's primary catalogue, format factors, the
// unknown-variant rollup, the copy's fault reduction — the same figure the holdings summary and the
// ratio's own denominator read, so the two halves of the multiplication are about the same number.
// The ratio is asked about the copy's own stamp, which is what the ladder buckets on.
//
// Only **held** copies count (#396), the holdings summary's rule, so a sold set adds nothing. A piece
// valued by its method (#2359) is left out: the ratio is learned from stamps, and a cover's value is
// not a stamp's (the reason #2359 keeps pieces out of the ratio itself).
//
// Ownership is not checked here; every caller has already resolved the collection for its owner.

const ESTIMATE_ROW_SELECT = {
  id: true,
  stampId: true,
  conditionId: true,
  certificateStatusId: true,
  formatId: true,
  disposedAt: true,
  deliveryState: true,
  ...COPY_VALUATION_SELECT,
  stamp: {
    select: {
      issuedYear: true,
      stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
      canBeMainType: true, variants: { select: VARIANT_FLAG_SELECT },
    },
  },
} satisfies Prisma.ItemSelect;

/** One group's estimates: an entry per held copy that could be estimated, and how many held stamp
 *  copies could not (#3047) — no catalogue value in their condition, or no condition. Pieces valued by
 *  their method are in neither, as the ratio is learned from stamps (#2359). */
export interface GroupEstimates {
  copies: CopyEstimateInput[];
  unestimated: number;
}

/**
 * Each group's held copies as {@link CopyEstimateInput}s, with the count of those that could not be
 * estimated — a group with any is *partial*, and Estimated does not count it (#3047). Every group key
 * is answered, with an empty list where nothing could.
 */
export async function estimateCopiesByGroup(
  collectionId: string,
  groups: { key: string; itemIds: string[] }[]
): Promise<Map<string, GroupEstimates>> {
  const allIds = [...new Set(groups.flatMap((g) => g.itemIds))];
  const rows =
    allIds.length === 0
      ? []
      : await collectionDb(collectionId).item.findMany({
          where: { id: { in: allIds }, collectionId },
          select: ESTIMATE_ROW_SELECT,
        });
  const held = rows.filter(isHeld);
  const [valuations, ratios] = await Promise.all([
    valuateItemRows(
      collectionId,
      held.map((row) => ({
        id: row.id,
        stampId: row.stampId,
        conditionId: row.conditionId,
        certificateStatusId: row.certificateStatusId,
        formatId: row.formatId,
        unknownVariant: isUnknownVariantCopy(row.stamp, row.asMainType),
        ...copyValuationOf(row),
      }))
    ),
    held.length === 0 ? null : loadRealizationRatios(collectionId),
  ]);
  const byId = new Map<string, CopyEstimateInput>();
  const unestimable = new Set<string>();
  for (const row of held) {
    const valuation = valuations.get(row.id);
    // A piece valued by its method is outside Estimated altogether (#2359), not a gap in it.
    if (valuation && valuation.piece !== null) continue;
    // A piece has no condition (#2383); it was left out just above, by its valuation.
    if (!ratios || !valuation || valuation.baseAmount === null || row.conditionId === null) {
      unestimable.add(row.id);
      continue;
    }
    const ratio = ratios.resolve({
      areaId: primaryAreaIdOf(row.stamp.stampAreaLinks),
      conditionId: row.conditionId,
      issuedYear: row.stamp.issuedYear,
    });
    byId.set(row.id, {
      catalogueBase: valuation.baseAmount,
      ratio: ratio.ratio,
      level: ratio.level,
      bucketLabel: ratio.bucketLabel,
      n: ratio.n,
      catalogueName: valuation.catalogNameId ? ratios.catalogueName(valuation.catalogNameId) : null,
    });
  }
  return new Map(
    groups.map((g) => [
      g.key,
      {
        copies: g.itemIds.map((id) => byId.get(id)).filter((copy) => copy !== undefined),
        unestimated: g.itemIds.filter((id) => unestimable.has(id)).length,
      },
    ])
  );
}

/**
 * The held stamp copies among `itemIds` that have **no catalogue price** at their key — condition,
 * certificate, format — in their area's catalogue (#3052). A piece valued by its method is never one
 * (#2359): its value is its method's, not a catalogue cell's. A copy whose price exists but cannot be
 * converted is not one either; that is a missing rate, not a missing price.
 *
 * The owner's rule (2026-12-12): such a copy blocks pricing its offer by a strategy and listing it.
 */
export async function copiesWithoutCataloguePrice(collectionId: string, itemIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return new Set();
  const rows = await collectionDb(collectionId).item.findMany({
    where: { id: { in: ids }, collectionId },
    select: ESTIMATE_ROW_SELECT,
  });
  const held = rows.filter(isHeld);
  const valuations = await valuateItemRows(
    collectionId,
    held.map((row) => ({
      id: row.id,
      stampId: row.stampId,
      conditionId: row.conditionId,
      certificateStatusId: row.certificateStatusId,
      formatId: row.formatId,
      unknownVariant: isUnknownVariantCopy(row.stamp, row.asMainType),
      ...copyValuationOf(row),
    }))
  );
  const missing = new Set<string>();
  for (const row of held) {
    const valuation = valuations.get(row.id);
    if (valuation && valuation.piece !== null) continue;
    if (!valuation || valuation.amount === null) missing.add(row.id);
  }
  return missing;
}

