// The purchase intake screen's read model (#3307, split out of `items.ts`): a lot's or a purchase's
// copies page, its filters (disposition, to sort, unpriced, free photo slots), its summary and the
// issues its copies are in. It belongs to intake (`src/lib/modules.ts`), and reads copies through the
// copies module's list read model.

import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { TilePhotoRole } from "../tile-photo-roles";
import { assertCollectionOwner } from "../collection-owner";
import { collectionDb } from "../db-handles";
import { getCollectionBaseCurrency } from "../pricing";
import { aggregateHoldings, aggregateMarketHoldings, type HoldingsSummary } from "../valuation";
import { copyMarketMedian } from "../market-value";
import { aggregateCostBasis, splitCostBasis, type HoldingsCostInput } from "../cost-basis";
import { estimateWholeLots } from "../cost-estimates";
import { estimateWeightBase, type CostEstimate, type EstimateCopy } from "../purchase-allocation";
import { getCollectionAreas, type CollectionAreaData } from "../areas";
import { buildAreaVendorMaps, deriveLotLabel } from "../area-vendor";
import { loadIssuePrefixMap } from "../issue-prefix";
import { sortSortableCopies } from "../copy-sort";
import {
  buildIntakeGroups,
  matchesIntakeGroup,
  type IntakeGroupAxis,
  type IntakeGroupNode,
} from "../intake-groups";
import { isHeld } from "../disposal";
import { lotCatalogBasis, type CatalogBasisCopy, type LotCatalogBasis } from "../cost-to-catalog";
import { FIRST_ISSUE_MEMBERSHIP } from "../holdings/copies";
import {
  type ItemListItem,
  type PaginatedItemsResult,
  enrichItemRows,
  readItemListRows,
} from "../holdings/copy-list";
import { marketMediansFor } from "../holdings/value-summaries";
import {
  type IntakeCopyFacts,
  type ValuedIntakeCopy,
  readIntakeCopyFacts,
  readValuedIntakeCopies,
} from "./intake-copy-facts";

/** A copy as the live cost estimate weighs it (#172, #1696). */
function estimateCopyOf(item: ValuedIntakeCopy): EstimateCopy {
  return { deliveryState: item.deliveryState, weight: item.value.baseAmount };
}

/** The pending copies' estimates over copies **already valued** — every copy of each lot behind
 * them (#1881). The intake summaries' own read: they have just valued the whole order or lot, so
 * only the lots' money is read on top. */
function estimatesOfWholeLots(
  collectionId: string,
  items: ValuedIntakeCopy[],
  baseCurrency: string
): Promise<Map<string, CostEstimate>> {
  return estimateWholeLots(
    collectionId,
    items.map((i) => ({
      id: i.id,
      costBasis: i.costBasis,
      lotId: i.lotId,
      lotStatus: i.lotStatus,
      lotValued: i.lotValued,
      ...estimateCopyOf(i),
    })),
    baseCurrency
  );
}

// Delivery states that still await the sort pass — the close-confirmation warning's count
// (#121). Deliberately wider than the "to sort" chip: a lot whose copies are still `ordered`
// has not been through the sort pass either, and closing it should still warn.
const UNSORTED_DELIVERY_STATES = new Set(["ordered", "to_sort", "in_transit"]);

// The one state the "to sort" chip and its filter address (#375). A copy still `ordered` or
// `in_transit` has not arrived, so it is not waiting on the collector's sort pass — counting it
// under "to sort" sent them looking for a copy that is not on the table yet.
const TO_SORT_DELIVERY_STATE = "to_sort";

/** A staying copy that blocks a lot close: it is not excluded from the allocation
 * (delivery ≠ not_delivered) yet carries no base-currency catalog weight (#121). */
function isBlockingCopy(item: Pick<ItemListItem, "deliveryState" | "value">): boolean {
  return item.deliveryState !== "not_delivered" && item.value.baseAmount == null;
}

/**
 * The `where` fragment for "a copy that could take a tile carrying these roles" (#567).
 *
 * **Not** a `LotCopyFilter`. That union is a chip vocabulary and it also types
 * `LotBulkSelector.filter`, where a tile-shaped, role-parameterised filter would be meaningless to
 * a bulk write. This is an option of its own, asked for only by the assign list.
 *
 * One clause per role the tile carries, `AND`-ed: a tile with a front and a back needs a copy with
 * *neither*, and a front-only tile needs a copy with no front — a copy merely missing its back
 * cannot take it, which is the looseness this replaced. Empty roles means no constraint, so a caller
 * that asks for nothing is not silently given an empty list.
 *
 * Its in-memory twin is `canTakeTileRoles` in `tile-photo-roles.ts`, which is what the write's
 * refusal is built from. The two run over the same rows, and the tests hold them against each other
 * so a list that offers what the write refuses fails loudly rather than quietly.
 */
export function freePhotoSlotsWhere(
  roles: readonly TilePhotoRole[]
): Prisma.ItemWhereInput {
  if (roles.length === 0) return {};
  return { AND: roles.map((role) => ({ photos: { none: { role } } })) };
}

export type LotCopySort = "added" | "year" | "catalog" | "price" | "name";
export type LotCopyFilter = "none" | "unpriced" | "to-sort" | "no-photos";

/**
 * *What the copies on the sort screen are kept for* (#99), as a filter (#622).
 *
 * An **axis of its own**, beside {@link LotCopyFilter} rather than three more values of it, because
 * the two answer different questions and the filing pass asks both at once: *the stock copies I have
 * not put away yet* is `to-sort` **and** `for-sale`, and folding disposition into the chip
 * vocabulary would make the collector choose between the two halves of one sentence.
 *
 * A copy carries all three flags independently, so this matches on the one flag being set and says
 * nothing about the other two — *For sale* means "kept for sale", not "kept only for sale".
 */
export type CopyDispositionFilter = "in-collection" | "for-sale" | "for-trade";

/** The `where` fragment for a disposition filter — one boolean column each, so unlike `unpriced`
 * this axis is always answerable in SQL. Shared by the paged reads and the scoped bulk write, so
 * "select every copy this filter is showing" targets exactly the rows on screen (#622). */
export function dispositionFilterWhere(
  disposition: CopyDispositionFilter | undefined
): Prisma.ItemWhereInput {
  if (disposition === "in-collection") return { inCollection: true };
  if (disposition === "for-sale") return { forSale: true };
  if (disposition === "for-trade") return { forTrade: true };
  return {};
}

/** Does this copy carry the flag a disposition filter asks for? The in-memory twin of
 * {@link dispositionFilterWhere}, for the callers that have already read their copies. */
export function matchesDispositionFilter(
  item: Pick<ItemListItem, "inCollection" | "forSale" | "forTrade">,
  disposition: CopyDispositionFilter | undefined
): boolean {
  if (disposition === "in-collection") return item.inCollection;
  if (disposition === "for-sale") return item.forSale;
  if (disposition === "for-trade") return item.forTrade;
  return true;
}

/**
 * *Which lots the order's copies come from, by their state* (#1394) — a third axis beside
 * {@link LotCopyFilter} and {@link CopyDispositionFilter}, `AND`-ed with both. Absent means both
 * states, which is the default: nothing is hidden until the collector asks.
 *
 * Only the **order-level** reads take it. The by-lot view hides whole cards and does that from the
 * lots it already holds, so a lot's own reads never need to be told. Since a closed lot's copies can
 * be ticked and stored (#2936) it **also enters a selection**: a whole-order or issue-group
 * container records it (`CopyContainer.lotState` → `LotBulkSelector.lotState`) and is retired when
 * the chip changes, exactly as the other two axes are.
 */
export type LotStateFilter = "open" | "closed";

export interface LotIntakePageOptions {
  sort?: LotCopySort;
  sortDir?: "asc" | "desc";
  filter?: LotCopyFilter;
  /** Narrow to copies kept for one purpose (#622). Orthogonal to `filter` — both may be set, and
   * the read means their intersection. */
  disposition?: CopyDispositionFilter;
  /** Narrow to copies of open or of closed lots (#1394). Read by the order-level page alone. */
  lotState?: LotStateFilter;
  /** Restrict to copies that could take a scan tile carrying these photo roles (#567) — i.e. copies
   * holding **none** of them. Separate from `filter` because it is parameterised by the tile in
   * hand rather than being one of the header chips; see {@link freePhotoSlotsWhere}. */
  freePhotoSlots?: readonly TilePhotoRole[];
  /** Restrict to a single issue group: an issue id, or `"__none__"` for copies with no issue.
   * Feeds the grouped-by-issue lot view's per-group pagination (#172). */
  issueKey?: string;
  /** Restrict to one area heading (#1189): a collection-area id, or `"__none__"`.
   * @see {@link inMemoryGroupScope} for why this one is not a `where`. */
  areaKey?: string;
  /** Restrict to one year-of-issue heading (#1189): the year as digits, or `"__none__"`. */
  yearKey?: string;
  offset?: number;
  pageSize?: number;
}

/**
 * The `where` fragment for the intake filters a **column** can answer. `unpriced` is deliberately
 * absent: it is a derived valuation no column carries, so it is resolved to an id set instead (see
 * {@link listUnpricedItemIds}). Shared by the paged read and the scoped bulk write (#565), so
 * "select everything matching this filter" targets exactly the rows the list is showing.
 */
export function lotCopyFilterWhere(filter: LotCopyFilter | undefined): Prisma.ItemWhereInput {
  if (filter === "to-sort") return { deliveryState: TO_SORT_DELIVERY_STATE };
  if (filter === "no-photos") return { photos: { none: {} } };
  return {};
}

/** The ids within `where` that the `unpriced` filter selects — copies staying in the allocation
 * with no base-currency catalog weight, which is a valuation and not a column (#121). Bounded by
 * the scope, exactly as a page fetch under that filter already is. */
export async function listUnpricedItemIds(
  collectionId: string,
  where: Prisma.ItemWhereInput
): Promise<string[]> {
  const copies = await readValuedIntakeCopies(collectionId, { where });
  return copies.filter(isBlockingCopy).map((i) => i.id);
}

/**
 * The group headings a read must narrow to **in memory** (#1189), as axis/key pairs.
 *
 * Area and year are derived readings rather than columns — see {@link intakeGroupKey} — so they
 * are applied to the enriched set by the same function that built the heading and counted it.
 * That is what guarantees the page under a heading is exactly the copies the heading counted;
 * a hand-written `where` approximating "primary area link, or the first one" would not.
 *
 * The issue heading stays SQL (`issueKeyWhere`): it is a plain relation, it has paged that way
 * since #172, and it is the one the fast path exists for.
 */
function inMemoryGroupScope(opts: LotIntakePageOptions): [IntakeGroupAxis, string][] {
  const scope: [IntakeGroupAxis, string][] = [];
  if (opts.areaKey) scope.push(["area", opts.areaKey]);
  if (opts.yearKey) scope.push(["year", opts.yearKey]);
  return scope;
}

/** Prisma `where` fragment narrowing intake reads to a single lot or a whole purchase's lots. */
function issueKeyWhere(issueKey: string | undefined): Prisma.ItemWhereInput {
  if (!issueKey) return {};
  return issueKey === "__none__"
    ? { stamp: { issueMemberships: { none: {} } } }
    : { stamp: { issueMemberships: { some: { issueId: issueKey } } } };
}

/** One page of copies within a scope (a lot, or a whole purchase's lots), ordered/filtered
 * server-side so pagination is correct at any size (#172). `scopeWhere` is the collection-scoped
 * base (`{ lotId }` or `{ lot: { purchaseId } }`). `nextCursor` is the next offset or null. */
async function getIntakePage(
  ownerId: string,
  collectionId: string,
  scopeWhere: Prisma.ItemWhereInput,
  opts: LotIntakePageOptions
): Promise<PaginatedItemsResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const sort = opts.sort ?? "added";
  const sortDir = opts.sortDir ?? "asc";
  const filter = opts.filter ?? "none";
  // A column on every path (#622), so it narrows the SQL in both branches below rather than being
  // re-applied in memory the way `unpriced` has to be.
  const dispositionWhere = dispositionFilterWhere(opts.disposition);
  const freeSlots = opts.freePhotoSlots ?? [];
  const pageSize = opts.pageSize ?? 50;
  const offset = opts.offset ?? 0;
  const issueWhere = issueKeyWhere(opts.issueKey);
  const groupScope = inMemoryGroupScope(opts);

  // Fast path: the natural "added" order plus column-expressible filters page directly in SQL.
  // Sorting by catalog number, year, name or price, or filtering "unpriced", depends on readings no
  // single column carries, so those read the whole scope — each copy's facts, not its list row
  // (#3759) — and apply the shared sort to it before cutting the page.
  //
  // An **area or year heading** joins them, for the same reason and not out of caution: neither
  // key is a column. A copy's area is its stamp's *primary* link, falling back to whichever link
  // Prisma hands back first, and its year is `issuedYear` falling back to the issue's — derived
  // readings that SQL cannot reproduce, and a `where` that got them subtly wrong would put a copy
  // under a heading whose page never returns it. So the heading narrows the copies read, using
  // the very function that counted it (#1189).
  const needsWholeSet = sort !== "added" || filter === "unpriced" || groupScope.length > 0;
  const where: Prisma.ItemWhereInput = {
    collectionId,
    ...scopeWhere,
    ...issueWhere,
    ...lotCopyFilterWhere(filter),
    ...dispositionWhere,
    ...freePhotoSlotsWhere(freeSlots),
  };

  if (!needsWholeSet) {
    const rows = await readItemListRows(collectionId, {
      where,
      // `id` breaks ties on the non-unique `createdAt` so offset pagination is stable — bulk
      // intake can stamp many copies with near-identical timestamps (#172).
      orderBy: [{ createdAt: sortDir }, { id: sortDir }],
      take: pageSize + 1,
      skip: offset,
    });
    const hasMore = rows.length > pageSize;
    const page = hasMore ? rows.slice(0, pageSize) : rows;
    const items = await enrichItemRows(collectionId, page);
    return { items, nextCursor: hasMore ? String(offset + pageSize) : null };
  }

  const whole = { where, orderBy: [{ createdAt: "asc" }, { id: "asc" }] } satisfies Prisma.ItemFindManyArgs;
  // Valuing the scope is the dear half, so only what is told by a value asks for it.
  const values = new Map<string, number | null>();
  let copies: IntakeCopyFacts[];
  if (sort === "price" || filter === "unpriced") {
    const valued = await readValuedIntakeCopies(collectionId, whole);
    for (const copy of valued) values.set(copy.id, copy.value.baseAmount);
    copies = filter === "unpriced" ? valued.filter(isBlockingCopy) : valued;
  } else {
    copies = await readIntakeCopyFacts(collectionId, whole);
  }
  const { primaryVendorByArea } = buildAreaVendorMaps(await getCollectionAreas(ownerId, collectionId));

  const grouped = groupScope.length
    ? copies.filter((i) => groupScope.every(([axis, key]) => matchesIntakeGroup(i, axis, key)))
    : copies;
  const sorted = sortSortableCopies(
    grouped,
    sort,
    sortDir,
    primaryVendorByArea,
    (i) => values.get(i.id) ?? null
  );
  const pageIds = sorted.slice(offset, offset + pageSize).map((i) => i.id);
  const position = new Map(pageIds.map((id, i) => [id, i]));
  const rows = await readItemListRows(collectionId, { where: { collectionId, id: { in: pageIds } } });
  rows.sort((a, b) => position.get(a.id)! - position.get(b.id)!);
  const hasMore = offset + pageSize < sorted.length;
  return {
    items: await enrichItemRows(collectionId, rows),
    nextCursor: hasMore ? String(offset + pageSize) : null,
  };
}

/** One page of a lot's copies, ordered/filtered server-side so pagination is correct at any
 * lot size (#172), replacing the old 1000-copy cap. */
export async function getLotIntakePage(
  ownerId: string,
  collectionId: string,
  lotId: string,
  opts: LotIntakePageOptions = {}
): Promise<PaginatedItemsResult> {
  return getIntakePage(ownerId, collectionId, { lotId }, opts);
}

/** One page of a whole purchase's copies (across all its lots), for the order-level intake view
 * with "By lot" grouping off — a single globally-ordered flat/by-issue stream (#172). */
export async function getPurchaseIntakePage(
  ownerId: string,
  collectionId: string,
  purchaseId: string,
  opts: LotIntakePageOptions = {}
): Promise<PaginatedItemsResult> {
  // The lot state rides in the scope's own `lot` clause rather than beside it: both are about the
  // copy's lot, and a second `lot` key spread into the same `where` would replace the first.
  return getIntakePage(
    ownerId,
    collectionId,
    { lot: { purchaseId, ...(opts.lotState ? { status: opts.lotState } : {}) } },
    opts
  );
}

/**
 * *What the copies list is currently showing* — the chip and the disposition axis together (#622).
 *
 * The summaries take it as well as the reads, because the issue-group headers are the one part of
 * the screen that is **not** paged: they come from the summary, so a filter the summary knows
 * nothing about draws a heading (and a "No copies.") over every group the filter emptied (#623).
 */
export interface IntakeFilterOptions {
  filter?: LotCopyFilter;
  disposition?: CopyDispositionFilter;
  /** Open or closed lots only (#1394); the order summary is the one reader. */
  lotState?: LotStateFilter;
  /** How the list is piled up (#1189), outermost axis first — `[]` for a flat list. The summary
   * takes it for the same reason it takes the filters: the headings are the one part of the screen
   * that is not paged, so a summary that did not know how the list is grouped could not name
   * them. */
  groupBy?: readonly IntakeGroupAxis[];
}

/** Does this copy match the filters the list is showing? Applied over copies already valued, which
 * is why `unpriced` — a valuation no column carries — costs nothing here. */
function matchesIntakeFilters(item: ValuedIntakeCopy, opts: IntakeFilterOptions): boolean {
  if (!matchesDispositionFilter(item, opts.disposition)) return false;
  if (opts.lotState && item.lotStatus !== opts.lotState) return false;
  if (opts.filter === "unpriced") return isBlockingCopy(item);
  if (opts.filter === "to-sort") return item.deliveryState === TO_SORT_DELIVERY_STATE;
  if (opts.filter === "no-photos") return item.photoCount === 0;
  return true;
}

/** The headings the list draws over the copies it is showing (#1189), under the axes the view
 * asked for. Empty for an ungrouped list. Shared by both intake summaries. */
function buildGroupTree(
  items: IntakeCopyFacts[],
  opts: IntakeFilterOptions,
  areas: CollectionAreaData[]
): IntakeGroupNode[] {
  return buildIntakeGroups(items, opts.groupBy ?? [], {
    areaNameById: new Map(areas.map((a) => [a.id, a.name])),
  });
}

/** Bundle catalog value + actual purchase cost over a set of already-valued copies into a
 * `HoldingsSummary` (#179), reusing the same pure aggregators as the holdings bar (#134) so the
 * lot/PO summaries compare paid-vs-catalog exactly the way the Copies screen does. No extra
 * query — every valued copy already carries its `value`, `costBasis`, and `lotStatus`.
 *
 * The market medians (#458) are the one thing that cannot be read off a copy, so they
 * arrive as `readMarketMedians`' own map: this stays sync, and the caller — which has the
 * `collectionId` — does the one read. */
function summarizeHoldings(
  items: ValuedIntakeCopy[],
  baseCurrency: string,
  marketMedians: Map<string, number>,
  /** Every pending copy's estimate (#1881): the purchase order's summaries count a copy on an open
   *  lot at its estimated cost, so its cost figures are not left *not worked out* until the lots
   *  close. The Copies list's own bar is `makeHoldingsSummarizer`, which passes none. */
  estimates: Map<string, CostEstimate>
): HoldingsSummary {
  // Same held/gone partition as `makeHoldingsSummarizer` (#396) — a purchase's own screens value
  // what arrived, and report what did not as a write-off rather than as a hole in the total.
  const held = items.filter(isHeld);
  const gone = items.filter((i) => !isHeld(i));
  const costOf = (i: ValuedIntakeCopy): HoldingsCostInput => ({
    costBasis: i.costBasis,
    lotId: i.lotId,
    lotStatus: i.lotStatus,
    lotValued: i.lotValued,
    openingBalance: i.openingBalance,
    estimate: estimates.get(i.id)?.amount ?? null,
  });
  const withEstimates = { withEstimates: true };
  return {
    ...aggregateHoldings(
      held.map((i) => i.value),
      baseCurrency
    ),
    // Purchase cost and opening value apart (#1324); the write-off below is the whole loss, since an
    // opening value counts towards profit and loss.
    ...splitCostBasis(held.map(costOf), baseCurrency, withEstimates),
    writeOff: {
      cost: aggregateCostBasis(gone.map(costOf), baseCurrency, withEstimates),
      count: gone.length,
    },
    market: aggregateMarketHoldings(
      held.map((i) => ({
        median: copyMarketMedian(i, marketMedians),
        faultReductionPercent: i.faultReductionPercent,
      })),
      baseCurrency
    ),
  };
}

/** Whole-lot aggregates the paginated intake views need but can no longer compute client-side
 * once copies stream in pages (#172): header counts, the live cost-estimate denominator, the
 * derived lot label, and the issue-group headers. Computed by reading and valuing the whole lot
 * once, without its list rows (#3759). */
export interface LotIntakeSummary {
  totalCount: number;
  /** Copies matching the filters the list is showing (#622/#623) — what "select every copy the
   * current filter is showing" is about. Equals `totalCount` when nothing is filtered. */
  filteredCount: number;
  /** Copies actually in the `to_sort` state — the "N to sort" chip and its filter (#375). */
  toSortCount: number;
  /** Copies still awaiting the sort pass (ordered / to sort / in transit) — the wider count
   * the close confirmation warns on. */
  unsortedCount: number;
  /** Staying copies with no base-currency catalog weight — these block a close. */
  blockingCount: number;
  /** Copies with no attached photos (#177) — the "no photos" filter's target count. */
  noPhotoCount: number;
  /** Copies the agent API added or corrected and the collector has not confirmed (#2551) — the lot
   *  header's *to review* chip and what its *Confirm* reaches. */
  apiReviewCount: number;
  /** Σ positive base-currency catalog weight over staying copies; the denominator for the
   * per-copy live cost estimate (`poolBase * weight / estimateWeightBase`). */
  estimateWeightBase: number;
  /** Label derived from the lot's copies' catalog numbers, or null for an empty lot. The UI
   * still prefers a stored lot title over this. */
  derivedLabel: string | null;
  /** The headings the grouped view draws, nested in the order the chips ask for (#1189) — over
   * the copies the active filters leave (#623), so a heading is never drawn over an empty list.
   * Empty when the list is ungrouped. */
  groupTree: IntakeGroupNode[];
  /** Catalog value vs. actual purchase cost over the lot's copies (#179), for the CV-vs-cost
   * bar. Same shape/aggregators as the holdings bar (#134). */
  holdings: HoldingsSummary;
  /** What the lot's cost is read against as a fraction of catalogue (#1395), over the whole lot
   * whatever is filtered — the screen sets it beside the lot's pool (`lotCostToCatalog`). */
  catalogBasis: LotCatalogBasis;
}

/** Every count but `filteredCount` and the issue groups is over the **whole** lot on purpose: the
 * header chips are what the filters are pressed from, so a chip that counted only the copies its own
 * filter left on screen would drop to zero the moment it was used. */
export async function getLotIntakeSummary(
  ownerId: string,
  collectionId: string,
  lotId: string,
  filters: IntakeFilterOptions = {}
): Promise<LotIntakeSummary> {
  await assertCollectionOwner(ownerId, collectionId);
  const all = await readValuedIntakeCopies(collectionId, {
    where: { collectionId, lotId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const areas = await getCollectionAreas(ownerId, collectionId);
  // The derived lot label prints catalog numbers, so it needs the per-issue prefix overrides (#377)
  // as well as the area tree — one load for the whole lot, not one per copy.
  const maps = buildAreaVendorMaps(areas, await loadIssuePrefixMap(collectionId));
  const baseCurrency = await getCollectionBaseCurrency(collectionId);

  const staying = all.filter((i) => i.deliveryState !== "not_delivered");
  const weightBase = estimateWeightBase(all.map(estimateCopyOf));

  const matching = all.filter((i) => matchesIntakeFilters(i, filters));

  return {
    totalCount: all.length,
    filteredCount: matching.length,
    toSortCount: all.filter((i) => i.deliveryState === TO_SORT_DELIVERY_STATE).length,
    unsortedCount: all.filter((i) => UNSORTED_DELIVERY_STATES.has(i.deliveryState)).length,
    blockingCount: staying.filter((i) => i.value.baseAmount == null).length,
    noPhotoCount: all.filter((i) => i.photoCount === 0).length,
    apiReviewCount: all.filter((i) => i.toReview).length,
    estimateWeightBase: weightBase,
    derivedLabel: deriveLotLabel(all, maps),
    groupTree: buildGroupTree(matching, filters, areas),
    holdings: summarizeHoldings(
      all,
      baseCurrency,
      await marketMediansFor(collectionId, all),
      await estimatesOfWholeLots(collectionId, all, baseCurrency)
    ),
    catalogBasis: lotCatalogBasis(all.map(catalogBasisCopyOf)),
  };
}

/** A copy as the cost-to-catalogue figure reads it (#1395): its frozen cost and the catalogue value
 * the lot's pool is split by (`closeLot` weighs by the same `value.baseAmount`). */
function catalogBasisCopyOf(i: ValuedIntakeCopy): CatalogBasisCopy {
  return {
    deliveryState: i.deliveryState,
    costBasis: i.costBasis == null ? null : Number(i.costBasis),
    catalogValue: i.value.baseAmount,
  };
}

/** Whole-purchase aggregates for the order-level intake view with "By lot" grouping off (#172):
 * the per-copy cost-estimate denominator **per lot** (each copy's estimate uses its own lot's
 * pool and weight base), and the issue groups merged across every lot of the purchase. */
export interface PurchaseIntakeSummary {
  totalCount: number;
  /** Copies across the order matching the filters the list is showing (#622/#623). */
  filteredCount: number;
  /** Copies of the order actually in the `to_sort` state — the toolbar's "N to sort" chip (#375).
   * Over the **whole** order, for the same reason the lot summary's is over the whole lot: the chip
   * is what the filter is pressed from, so one counting its own filter's survivors would drop to
   * zero the moment it was used. */
  toSortCount: number;
  /** Staying copies of the order with no base-currency catalog weight — these block their lot's
   * close, and are what the "N unpriced" chip narrows to. */
  blockingCount: number;
  /** Copies of the order with no attached photos (#177) — the "no photos" chip's target count. */
  noPhotoCount: number;
  /** lot id → Σ positive base-currency catalog weight over that lot's staying copies. The
   * client computes a copy's estimate as `poolBase(lot) * weight / lotWeightBase[lotId]`. */
  lotWeightBase: Record<string, number>;
  /** The headings the grouped view draws, merged across every lot of the purchase and nested in
   * the order the chips ask for (#1189), over the copies the active filters leave (#623).
   * `openCount` is copies whose owning lot is still open (the bulk-action target across the
   * order). Empty when the list is ungrouped. */
  groupTree: IntakeGroupNode[];
  /** Catalog value vs. actual purchase cost over the whole order's copies (#179), for the
   * order-level CV-vs-cost bar. Same shape/aggregators as the holdings bar (#134). */
  holdings: HoldingsSummary;
  /** lot id → what that lot's cost is read against as a fraction of catalogue (#1395), over all its
   * copies whatever is filtered. A lot with no copies is absent. The order's own figure is these
   * read against each lot's pool (`orderCostToCatalog`). */
  lotCatalogBasis: Record<string, LotCatalogBasis>;
}

export async function getPurchaseIntakeSummary(
  ownerId: string,
  collectionId: string,
  purchaseId: string,
  filters: IntakeFilterOptions = {}
): Promise<PurchaseIntakeSummary> {
  await assertCollectionOwner(ownerId, collectionId);
  const all = await readValuedIntakeCopies(collectionId, {
    where: { collectionId, lot: { purchaseId } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const baseCurrency = await getCollectionBaseCurrency(collectionId);
  // Only the area headings need these (#1189) — one read of the collection's area tree, against
  // one heading per area on screen.
  const areas = await getCollectionAreas(ownerId, collectionId);

  // The estimate denominator is a property of the lot, not of the view: it stays Σ over **all** the
  // lot's staying copies, or a filtered view would print a different cost estimate per copy than the
  // same copy shows unfiltered.
  const lotWeightBase: Record<string, number> = {};
  for (const it of all) {
    if (!it.lotId) continue;
    lotWeightBase[it.lotId] = (lotWeightBase[it.lotId] ?? 0) + estimateWeightBase([estimateCopyOf(it)]);
  }
  const matching = all.filter((i) => matchesIntakeFilters(i, filters));

  const staying = all.filter((i) => i.deliveryState !== "not_delivered");

  const copiesByLot = new Map<string, CatalogBasisCopy[]>();
  for (const it of all) {
    if (!it.lotId) continue;
    const copies = copiesByLot.get(it.lotId) ?? [];
    copies.push(catalogBasisCopyOf(it));
    copiesByLot.set(it.lotId, copies);
  }
  const lotCatalogBases: Record<string, LotCatalogBasis> = {};
  for (const [lotId, copies] of copiesByLot) lotCatalogBases[lotId] = lotCatalogBasis(copies);

  return {
    totalCount: all.length,
    filteredCount: matching.length,
    toSortCount: all.filter((i) => i.deliveryState === TO_SORT_DELIVERY_STATE).length,
    blockingCount: staying.filter((i) => i.value.baseAmount == null).length,
    noPhotoCount: all.filter((i) => i.photoCount === 0).length,
    lotWeightBase,
    groupTree: buildGroupTree(matching, filters, areas),
    holdings: summarizeHoldings(
      all,
      baseCurrency,
      await marketMediansFor(collectionId, all),
      await estimatesOfWholeLots(collectionId, all, baseCurrency)
    ),
    lotCatalogBasis: lotCatalogBases,
  };
}

/**
 * The issues a lot's (or a whole order's) copies are grouped under — the same one-issue-per-copy
 * answer the intake summaries' issue headings give, without enriching a copy to get it (#563).
 *
 * A stamp's issue membership is many-to-many, but a copy reports under **one** issue: its stamp's
 * first membership, which is what `ItemListItem.issueId` says and what the grouped-by-issue view
 * already draws headers for. `FIRST_ISSUE_MEMBERSHIP` is that rule, read here rather than restated,
 * so a group can never appear on screen with no completeness read behind it or the other way round.
 *
 * Copies whose stamp is in no issue simply contribute nothing — the `No issue` group is not a set.
 */
export async function getIntakeIssueIds(
  ownerId: string,
  collectionId: string,
  scope: { lotId: string } | { purchaseId: string }
): Promise<string[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await collectionDb(collectionId).item.findMany({
    where: {
      collectionId,
      ...("lotId" in scope ? { lotId: scope.lotId } : { lot: { purchaseId: scope.purchaseId } }),
    },
    select: {
      stamp: {
        select: { issueMemberships: { ...FIRST_ISSUE_MEMBERSHIP, select: { issueId: true } } },
      },
    },
  });
  return [
    ...new Set(
      rows.map((r) => r.stamp.issueMemberships[0]?.issueId).filter((id) => id != null)
    ),
  ];
}
