// What the copies are worth, summed (#3307, split out of `items.ts`): the holdings valuation of a
// filtered Copies list, of an area subtree, of the copies outside every area, of given copies or
// groups of them, and the collection-structure facts. Reads only.

import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { getCollectionBaseCurrency } from "../pricing";
import { aggregateHoldings, aggregateMarketHoldings, type HoldingsSummary } from "../valuation";
import {
  COPY_VALUATION_SELECT,
  copyValuationOf,
  readUnknownVariants,
  valuateItemRows,
  type ValuationRow,
} from "../item-valuation";
import { copyMarketMedian, marketStampIdsOf } from "../market-value";
import { readMarketMedians } from "../market-values";
import {
  aggregateCostBasis,
  lotCostInputs,
  lotIsOpeningBalance,
  splitCostBasis,
  type HoldingsCostInput,
} from "../cost-basis";
import type { StructureCopy } from "../collection-structure-rules";
import { isHeld } from "../disposal";
import { copyIdsByAreaSubtree, copyIdsOutsideSubtrees } from "../value-snapshot-rules";
import {
  type ItemListFiltersPaginated,
  buildItemWhere,
  resolveLocationScope,
  withDerivedFilters,
} from "./copy-list";

/** The market medians every copy in a set might be valued at (#458), read once for the whole set.
 *
 * Only **held** copies are valued, so only their stamps are asked about: a market read is a query
 * over closed lots, and widening it to copies that are gone would buy figures nothing ever prints.
 * Deduplicated, since a set of copies routinely holds several of one stamp. */
export async function marketMediansFor(
  collectionId: string,
  items: {
    stampId: string;
    candidateStampIds: readonly string[] | null;
    disposedAt: Date | string | null;
    deliveryState: string;
  }[]
): Promise<Map<string, number>> {
  // A copy with a candidate set (#1651) is valued at its candidates' medians, so they are read too.
  return readMarketMedians(collectionId, marketStampIdsOf(items.filter(isHeld)));
}

/** The candidate ids of a list item, in the shape the market and valuation readers take (#1651). */
export function itemCandidateIds(item: { candidates: readonly { stampId: string }[] }): string[] | null {
  return item.candidates.length > 1 ? item.candidates.map((c) => c.stampId) : null;
}

/** Aggregate holdings valuation over every copy matching the given filters (the whole
 * filtered set, not one page). Mirrors the disposition/condition/certificate filters of
 * `listItemsPaginated` so the total reflects what the Copies screen is showing. */
export async function getHoldingsValuation(
  ownerId: string,
  collectionId: string,
  filters: ItemListFiltersPaginated = {}
): Promise<HoldingsSummary> {
  await assertCollectionOwner(ownerId, collectionId);

  const locationIds = await resolveLocationScope(collectionId, filters);

  // The disposal exclusion is deliberately lifted here (#396). Disposed copies are hidden from the
  // list by default, so a write-off summed over the *visible* set would read 0.00 in exactly the
  // case it exists for. The bar still sums one scope — it just partitions it into held and gone,
  // which is what the write-off line makes legible. Everything else, `excludeGone` included, is
  // taken as the list left it: a realised sale is not a write-off (#168 is where it belongs).
  //
  // *Held* (#1932) counts its stacks over the list's own scope even so: a disposed copy is not one
  // the `×N` on screen counts, and is kept or not with the stack of its stamp.
  const where = await withDerivedFilters(
    collectionId,
    {
      ...filters,
      includeDisposed: true,
      heldScope: filters.heldScope ?? filters,
    },
    buildItemWhere(collectionId, { ...filters, includeDisposed: true }, locationIds)
  );
  const rows = await collectionDb(collectionId).item.findMany({
    where,
    select: HOLDINGS_ROW_SELECT,
  });

  return (await makeHoldingsSummarizer(collectionId, rows))();
}

/** The copy fields a holdings summary is computed from — everything {@link makeHoldingsSummarizer}
 * reads off a copy, so any query feeding it can be checked against one shape. What it needs of the
 * copies' stamps and lots it reads itself, once for each (#3760). */
const HOLDINGS_ROW_SELECT = {
  id: true,
  stampId: true,
  conditionId: true,
  certificateStatusId: true,
  formatId: true,
  costBasis: true,
  lotId: true,
  // The two axes `isHeld` reads (#396) — which side of the summary a copy lands on.
  disposedAt: true,
  deliveryState: true,
  // A piece contributes the value its method computes, or counts as unpriced (#2359).
  ...COPY_VALUATION_SELECT,
} as const;

type HoldingsRow = Prisma.ItemGetPayload<{ select: typeof HOLDINGS_ROW_SELECT }>;

/**
 * Value an already-fetched copy set **once** (#134), then summarize it — whole, or any subset of
 * it. Split out of {@link getHoldingsValuation} because the offer summary bar (#317) needs the same
 * two totals over an explicit copy list *and* over each platform's slice of it: the valuation is
 * the expensive part (catalog prices, format factors, rates), and doing it per slice would repeat
 * it for every platform.
 *
 * The returned function takes copy ids and ignores any it was not given rows for, so a caller may
 * pass a slice's ids without pre-intersecting them.
 */
async function makeHoldingsSummarizer(
  collectionId: string,
  rows: HoldingsRow[]
): Promise<(itemIds?: string[]) => HoldingsSummary> {
  // Which copies the collector still has (#396). Everything the predicate rejects is moved to the
  // write-off side rather than dropped: a copy that is gone is worth nothing to its owner whatever
  // the catalog says, but it did cost what it cost.
  const heldIds = new Set(rows.filter(isHeld).map((r) => r.id));
  // The market total is keyed on the copy's own axes, so a slice needs the row back, not just its id.
  const rowById = new Map<string, HoldingsRow>(rows.map((row) => [row.id, row]));
  const { isUnknownVariant, lots } = await collectionDb(collectionId).$transaction(async (tx) => ({
    isUnknownVariant: await readUnknownVariants(tx, rows),
    lots: new Map(
      (
        await tx.purchaseLot.findMany({
          where: { id: { in: [...new Set(rows.map((row) => row.lotId))].filter((id) => id !== null) } },
          // `purchase.kind` tells an opening value from a purchase cost (#1324).
          select: { id: true, status: true, price: true, purchase: { select: { kind: true } } },
        })
      ).map((lot) => [lot.id, lot])
    ),
  }));
  const lotOf = (row: HoldingsRow) => (row.lotId === null ? null : lots.get(row.lotId));
  const valuationRows: ValuationRow[] = rows.map((row) => ({
    id: row.id,
    stampId: row.stampId,
    conditionId: row.conditionId,
    certificateStatusId: row.certificateStatusId,
    formatId: row.formatId,
    unknownVariant: isUnknownVariant(row),
    ...copyValuationOf(row),
  }));

  // Actual purchase cost-basis over the same copy set (#134). Snapshots are frozen in
  // the base currency, so this needs no rate handling — unlike the catalog valuation above.
  const costById = new Map<string, HoldingsCostInput>(
    rows.map((row) => [
      row.id,
      {
        costBasis: row.costBasis == null ? null : row.costBasis.toString(),
        lotId: row.lotId,
        ...lotCostInputs(lotOf(row)),
        openingBalance: lotIsOpeningBalance(lotOf(row)),
      },
    ])
  );

  const valuations = await valuateItemRows(collectionId, valuationRows);
  const baseCurrency = await getCollectionBaseCurrency(collectionId);
  // What the market paid for the same keys (#458), read once for the whole row set for the same
  // reason the catalogue valuation is: a per-slice read would repeat one query per platform.
  const marketMedians = await marketMediansFor(
    collectionId,
    rows.map((row) => ({ ...row, candidateStampIds: itemCandidateIds(row) }))
  );

  return (itemIds) => {
    const ids = itemIds ?? rows.map((r) => r.id);
    const held = ids.filter((id) => heldIds.has(id));
    const gone = ids.filter((id) => !heldIds.has(id) && costById.has(id));
    const writeOffCost = aggregateCostBasis(
      gone.map((id) => costById.get(id)!),
      baseCurrency
    );
    return {
      ...aggregateHoldings(
        held.map((id) => valuations.get(id)).filter((v) => v !== undefined),
        baseCurrency
      ),
      ...splitCostBasis(
        held.map((id) => costById.get(id)).filter((c) => c !== undefined),
        baseCurrency
      ),
      writeOff: { cost: writeOffCost, count: gone.length },
      market: aggregateMarketHoldings(
        held
          .map((id) => rowById.get(id))
          .filter((row) => row !== undefined)
          .map((row) => ({
            median: copyMarketMedian(
              { ...row, candidateStampIds: itemCandidateIds(row) },
              marketMedians
            ),
            faultReductionPercent: row.faultReductionPercent,
          })),
        baseCurrency
      ),
    };
  };
}

/**
 * The holdings summary of the whole collection and of every area's subtree, from one fetch and one
 * valuation (#652's daily snapshot). The collection figure is exactly {@link getHoldingsValuation}
 * at the Overview's scope (`excludeGone`, disposal lifted into the write-off); each area's is the
 * same figure with that area selected on the Copies screen — every copy whose stamp is linked into
 * the area's subtree (`copyIdsByAreaSubtree`). Valued once and sliced, so an area costs an
 * aggregation rather than a valuation.
 *
 * No ownership check: the only caller is the background sweep, which has no user.
 */
export async function getHoldingsValuationByAreaSubtree(
  collectionId: string,
  areas: { id: string; parentId: string | null }[]
): Promise<{ collection: HoldingsSummary; areas: Map<string, HoldingsSummary> }> {
  const filters: ItemListFiltersPaginated = { excludeGone: true, includeDisposed: true };
  const rows = await collectionDb(collectionId).item.findMany({
    where: buildItemWhere(collectionId, filters, null),
    select: {
      ...HOLDINGS_ROW_SELECT,
      stamp: { select: { stampAreaLinks: { select: { collectionAreaId: true } } } },
    },
  });
  const summarize = await makeHoldingsSummarizer(collectionId, rows);
  const idsByArea = copyIdsByAreaSubtree(
    areas,
    rows.map((row) => ({
      id: row.id,
      areaIds: row.stamp.stampAreaLinks.map((link) => link.collectionAreaId),
    }))
  );
  return {
    collection: summarize(),
    areas: new Map(areas.map((area) => [area.id, summarize(idsByArea.get(area.id) ?? [])])),
  };
}

/**
 * The holdings summary of every copy under **none** of the given areas' subtrees (#1330), at the
 * scope {@link getHoldingsValuationByAreaSubtree} records — so the Overview's *Other* line reads the
 * same copies, valued the same way, as the chosen areas' snapshot rows beside it.
 *
 * No ownership check: the Overview read asserts it before calling.
 */
export async function getHoldingsValuationOutsideAreas(
  collectionId: string,
  areas: { id: string; parentId: string | null }[],
  areaIds: string[]
): Promise<HoldingsSummary> {
  const filters: ItemListFiltersPaginated = { excludeGone: true, includeDisposed: true };
  // The rule asked of the areas themselves, so the database hands over only the copies outside and no
  // other is valued (#3760): a stamp is outside when none of its links leads into a chosen subtree.
  const outside = new Set(
    copyIdsOutsideSubtrees(
      areas,
      areas.map(({ id }) => ({ id, areaIds: [id] })),
      areaIds
    )
  );
  const inside = areas.map((area) => area.id).filter((id) => !outside.has(id));
  const rows = await collectionDb(collectionId).item.findMany({
    where: {
      AND: [
        buildItemWhere(collectionId, filters, null),
        { stamp: { stampAreaLinks: { none: { collectionAreaId: { in: inside } } } } },
      ],
    },
    select: HOLDINGS_ROW_SELECT,
  });
  return (await makeHoldingsSummarizer(collectionId, rows))();
}

/** Holdings summaries for several overlapping copy sets at once (#317): the offer summary's whole
 * filtered set alongside each platform's slice of it. Every copy is fetched and valued once, so
 * adding a platform costs an aggregation, not a valuation. Returned as group key → summary; a group
 * with no copies gets an all-zero summary rather than being absent. Ownership is the caller's to
 * assert; ids are still scoped to the collection here so a stray id cannot pull a foreign copy into
 * the total. */
export async function getHoldingsValuationByGroup(
  collectionId: string,
  groups: { key: string; itemIds: string[] }[]
): Promise<Map<string, HoldingsSummary>> {
  const allIds = [...new Set(groups.flatMap((g) => g.itemIds))];
  const rows =
    allIds.length === 0
      ? []
      : await collectionDb(collectionId).item.findMany({
          where: { id: { in: allIds }, collectionId },
          select: HOLDINGS_ROW_SELECT,
        });
  const summarize = await makeHoldingsSummarizer(collectionId, rows);
  return new Map(groups.map((g) => [g.key, summarize(g.itemIds)]));
}

/**
 * The facts the collection structure screen segments by (#1401), for every copy the Copies list
 * would show under `filters` — through the list's own three calls, so the screen's total is the
 * list's count.
 *
 * One narrow scan rather than a `groupBy` per dimension, for the reason the facets above are counted
 * in memory: area, year and subtype live on the related stamp and tags on a join table, and a copy
 * counts in several segments of the dimensions that overlap. The area, year and subtype are the
 * **leading** stamp's, as the list's filters read them (settled with the collector on 2026-09-27).
 *
 * The same scan carries what a holdings summary is computed from (#1402), and `summarize` values the
 * copies **once** and states any subset of them — the idiom the offer summary's platform slices use —
 * so a segment's values cost an aggregation, not a valuation, and are the figures the Copies list's
 * own bar states for the same copies.
 */
export async function listItemStructureFacts(
  ownerId: string,
  collectionId: string,
  filters: ItemListFiltersPaginated
): Promise<{ copies: StructureCopy[]; summarize: (itemIds: string[]) => HoldingsSummary }> {
  await assertCollectionOwner(ownerId, collectionId);
  const locationIds = await resolveLocationScope(collectionId, filters);
  const where = await withDerivedFilters(
    collectionId,
    filters,
    buildItemWhere(collectionId, filters, locationIds)
  );
  const rows = await collectionDb(collectionId).item.findMany({
    where,
    select: {
      ...HOLDINGS_ROW_SELECT,
      inCollection: true,
      forSale: true,
      forTrade: true,
      locationId: true,
      tags: { select: { tagId: true } },
      stamp: {
        select: {
          subtypeId: true,
          issuedYear: true,
          stampAreaLinks: { select: { collectionAreaId: true } },
        },
      },
    },
  });
  const summarize = await makeHoldingsSummarizer(collectionId, rows);
  const copies = rows.map((row) => ({
    id: row.id,
    inCollection: row.inCollection,
    forSale: row.forSale,
    forTrade: row.forTrade,
    deliveryState: row.deliveryState,
    conditionId: row.conditionId,
    certificateStatusId: row.certificateStatusId,
    formatId: row.formatId,
    subtypeId: row.stamp.subtypeId,
    issuedYear: row.stamp.issuedYear,
    areaIds: row.stamp.stampAreaLinks.map((link) => link.collectionAreaId),
    tagIds: row.tags.map((tag) => tag.tagId),
    locationId: row.locationId,
  }));
  return { copies, summarize: (itemIds) => summarize(itemIds) };
}
