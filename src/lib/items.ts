import {
  DEFAULT_FRANKING,
  isFranking,
  isValuationMethod,
  type Franking,
  type ValuationMethod,
} from "./piece-valuation";
import { catalogVendorWhere } from "./catalog-search-scope";
import "server-only";
import { goalFilterCopyWhere } from "./collecting-goal-filter";
import { speakingGoalScopes } from "./collecting-goal-facet-where";
import { stampInScope } from "./collecting-goal-scope-rules";
import type { GoalFilter } from "./collecting-goal-mark-rules";
import { COUNTING_CHECKLIST_MEMBER } from "./issue-format-series";
import type { ApiReviewMark, StoredApiReview } from "./auction-review";
import { readCopyApiReview } from "./copy-review";
import { Prisma } from "@/generated/prisma/client";
import type { TilePhotoRole } from "./tile-photo-roles";
import { prisma, type DbTransaction } from "./db";
import { COPY_CONDITION_WHERE } from "./condition-price-only";
import { assertCopyFormatInCollection } from "./stamp-formats";
import {
  STAMP_ISSUE_FORMAT_DISPLAY_SELECT,
  stampIssueFormatLabel,
} from "./stamp-issue-formats";
import type { StampIssueFormatLabel } from "./stamp-issue-format-defaults";
import type { AreaFacet } from "./area-facets";
import { NOT_TRADED_AWAY, TRADED_AWAY } from "./trade-exit";
import {
  COMMITTING_FULFILLMENTS,
  hasLeftInTrade,
  isPromisedInTrade,
  readTradeFulfillment,
} from "./trade-realisation-rules";
import { isTradeStatus } from "./trade-rules";
import { getCollectionBaseCurrency } from "./pricing";
import {
  aggregateHoldings,
  aggregateMarketHoldings,
  isFaultReduction,
  isMissingCatalogPrice,
  type CopyValuation,
  type HoldingsSummary,
  type ValueModifier,
} from "./valuation";
import {
  COPY_VALUATION_SELECT,
  copyValuationOf,
  valuateItemRows,
  valuateItemsByIds,
  valueModifierOf,
  type ValuationRow,
} from "./item-valuation";
import { assertValueModifier, valueModifierColumns } from "./value-modifier";
import {
  isInMemoryCopySort,
  sortCopySortRows,
  type CopyListSortKey,
  type CopySortRow,
  type InMemoryCopySortKey,
} from "./copy-list-sort";
import { copyMarketMedian, marketStampIdsOf } from "./market-value";
import { readMarketMedians } from "./market-values";
import {
  aggregateCostBasis,
  lotCostInputs,
  lotIsOpeningBalance,
  splitCostBasis,
  type HoldingsCostInput,
} from "./cost-basis";
import { intakeDocumentName } from "./purchase-kind";
import { estimateWholeLots, loadCostEstimates } from "./cost-estimates";
import {
  estimateWeightBase,
  type CostEstimate,
  type CostEstimateGap,
  type EstimateCopy,
} from "./purchase-allocation";
import {
  isMainTypeCopy,
  isUnknownVariantCopy,
  isUnknownVariantStamp,
  subtypeLabel,
  VARIANT_FLAG_SELECT,
  type SubtypeLabel,
} from "./variant-classification";
import {
  deletePhotoBytesForItem,
  sortPhotos,
  type PhotoSummary,
} from "./photos";
import {
  createLeadingEntriesTx,
  listItemStamps,
  repointLeadingStampTx,
  setCopyAsMainTypeTx,
  setItemStampsTx,
  validateItemStampEntries,
  type ItemStampEntryInput,
} from "./item-stamps";
import { settleCopyConditionsTx } from "./item-condition";
import { clearCandidatesTx, loadCandidateTreeTx, setCopyStampTx } from "./item-candidates";
import {
  ACROSS_TREES,
  NO_CANDIDATES,
  NOT_ACROSS_TREES,
  VARIANT_SETTLED,
  VARIANT_TO_SETTLE,
} from "./candidate-set-predicates";
import { variantChain } from "./candidate-set-rules";
import {
  isMultiStampCount,
  MULTI_STAMP_GROUP_KEY,
  multiStampFilterWhere,
  NOT_PIECE,
  PIECE,
  pieceFilterWhere,
  type MultiStampFilter,
  type PieceFilter,
  type MultiStampGroupRow,
} from "./multi-stamp";
import { orderTagSummaries, TAG_SUMMARY_SELECT, type TagSummary } from "./tags";
import { tagFilterWhere, type TagFilterMode } from "./tag-filter";
import { orderFaultSummaries, FAULT_SUMMARY_SELECT, type FaultSummary } from "./faults";
import { faultFilterWhere } from "./fault-filter";
import { NO_AREA } from "./list-area-year-filter";
import { NO_CONDITION } from "./piece-condition";
import type { StructureCopy } from "./collection-structure-rules";
import { CLOSED_OFFER_STATES, OPEN_OFFER_STATES, isOfferState } from "./offer-rules";
import type { ItemOpenOffer, OwnOffers } from "./copy-open-offers";
import { getCollectionAreas, type CollectionAreaData } from "./areas";
import { buildAreaVendorMaps, deriveLotLabel } from "./area-vendor";
import { loadIssuePrefixMap } from "./issue-prefix";
import { sortCopies } from "./copy-sort";
import {
  buildIntakeGroups,
  matchesIntakeGroup,
  type IntakeGroupAxis,
  type IntakeGroupNode,
} from "./intake-groups";
import { parseItemNoOnlySearch, parseItemNoSearch } from "./item-number";
import type { CopySearchField } from "./copy-search-fields";
import { searchTextFilter } from "./search-fields";
import { nameSearchClauses } from "./search-fold";
import { isDeliveryState, isDelivered, UNAVAILABLE_DELIVERY_STATES } from "./delivery-state";
import { asChecklistKind, shownChecklistWhere, type ChecklistKind } from "./checklist-kind";
import {
  disposalNoteRequired,
  isDisposalReason,
  isHeld,
  type DisposalReason,
} from "./disposal";
import {
  copyGroupKey,
  encodeCopyGroupKey,
  mixedAxes,
  DEFAULT_GROUP_AXES,
  type CopyGroupAxes,
  type CopyGroupKey,
} from "./copy-groups";
import {
  compareLocationGroups,
  locationGroupKey,
  NO_LOCATION,
  NO_LOCATION_REF,
  type LocationGroupBy,
} from "./location-groups";
import {
  compareIssueGroups,
  issueGroupLabel,
  NO_ISSUE,
  type SortableIssueGroup,
} from "./issue-groups";
import {
  computeConditionCompleteness,
  type ConditionCompletenessCount,
} from "./checklist-completeness-rules";
import { loadChecklistVariantRollup, rollUpCounts } from "./checklist-variant-rollup";
import { issueMatchesCompleteness, type CompletenessFilter } from "./completeness-filter";
import { heldStackKeys, inHeldStack, type HeldFilter } from "./held-filter";
import { buildLocationPath } from "./location-path";
import { setMoveSourceTx, takeOffLocationTx, type MoveSource } from "./location-moves";
import { CHECKLIST_STAMP_ORDER } from "./checklists";
import { HOLDING_STATES, type HoldingState } from "./copy-card-states";
import { copyIdsByAreaSubtree, copyIdsOutsideSubtrees } from "./value-snapshot-rules";
import { issueFormatItemWhere } from "./issue-format-filter";
import {
  lotCatalogBasis,
  type CatalogBasisCopy,
  type LotCatalogBasis,
} from "./cost-to-catalog";
import { selectableMatchingIds, type SelectableCandidate } from "./select-all";
import {
  cleanCertificateText,
  dateOfCertificateIso,
  isCertificateDate,
  isCertificateVerdict,
  isoOfCertificateDate,
  type CopyCertificateDetails,
} from "./certificate-details";

// Server-side CRUD for physical copies (`Item`), collection-scoped. See ADR-0007
// and #98. One Item row per physical copy owned; `stampId` links to a stamp at any
// variant-tree level (base = unknown variant, variant row = identified). Updating
// `stampId` re-points the copy in place and appends an `ItemVariantHistory` row in
// the same transaction (variant refinement, ADR-0007 §6).

async function assertCollectionOwner(
  ownerId: string,
  collectionId: string
): Promise<void> {
  const col = await prisma.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

async function resolveItemCollection(itemId: string): Promise<string> {
  const item = await prisma.item.findUnique({
    where: { id: itemId },
    select: { collectionId: true },
  });
  if (!item) throw new Error("Item not found.");
  return item.collectionId;
}

/** Every referenced entity (stamp, condition, certificate status) must live in the
 * same collection as the item, otherwise a copy could point at another user's data. */
async function assertStampInCollection(collectionId: string, stampId: string): Promise<void> {
  const stamp = await prisma.stamp.findFirst({
    where: { id: stampId, collectionId },
    select: { id: true },
  });
  if (!stamp) throw new Error("Stamp not found in this collection.");
}

async function assertConditionInCollection(
  collectionId: string,
  conditionId: string
): Promise<void> {
  // Never a price column only (#2374): no copy is in one.
  const condition = await prisma.stampCondition.findFirst({
    where: { id: conditionId, collectionId, ...COPY_CONDITION_WHERE },
    select: { id: true },
  });
  if (!condition) throw new Error("Condition not found in this collection.");
}

async function assertCertificateStatusInCollection(
  collectionId: string,
  certificateStatusId: string
): Promise<void> {
  const cert = await prisma.certificateStatus.findFirst({
    where: { id: certificateStatusId, collectionId },
    select: { id: true },
  });
  if (!cert) throw new Error("Certificate status not found in this collection.");
}

/** The certificate's details (#3270) as columns: only the keys given, each cleaned — text folded and
 *  cut, a date checked as a real day, a verdict checked against the closed set. A bad date or verdict
 *  is refused with a sentence rather than by the column's CHECK as a failed save. */
function certificateColumns(details: Partial<CopyCertificateDetails> | undefined): {
  certificateExpert?: string | null;
  certificateNumber?: string | null;
  certificateDate?: Date | null;
  certificateVerdict?: string | null;
} {
  if (!details) return {};
  const out: ReturnType<typeof certificateColumns> = {};
  if (details.expert !== undefined) out.certificateExpert = cleanCertificateText(details.expert);
  if (details.number !== undefined) out.certificateNumber = cleanCertificateText(details.number);
  if (details.date !== undefined) {
    if (details.date !== null && !isCertificateDate(details.date)) {
      throw new Error("The certificate date is not a valid date.");
    }
    out.certificateDate = details.date === null ? null : dateOfCertificateIso(details.date);
  }
  if (details.verdict !== undefined) {
    if (details.verdict !== null && !isCertificateVerdict(details.verdict)) {
      throw new Error("Choose genuine, with remarks or forgery as the certificate's verdict.");
    }
    out.certificateVerdict = details.verdict;
  }
  return out;
}

/** A copy's certificate details (#3270), for the copy page and the copy form. */
export async function getCopyCertificate(
  ownerId: string,
  itemId: string
): Promise<CopyCertificateDetails> {
  const row = await prisma.item.findUnique({
    where: { id: itemId },
    select: {
      collectionId: true,
      certificateExpert: true,
      certificateNumber: true,
      certificateDate: true,
      certificateVerdict: true,
    },
  });
  if (!row) throw new Error("Item not found.");
  await assertCollectionOwner(ownerId, row.collectionId);
  return {
    expert: row.certificateExpert,
    number: row.certificateNumber,
    date: isoOfCertificateDate(row.certificateDate),
    verdict: isCertificateVerdict(row.certificateVerdict) ? row.certificateVerdict : null,
  };
}

/** A copy can only be filed in a location that lives in the same collection and is
 * marked `assignable` (grouping-only nodes cannot hold copies, #56). */
async function assertLocationAssignable(
  collectionId: string,
  locationId: string
): Promise<void> {
  const location = await prisma.location.findFirst({
    where: { id: locationId, collectionId },
    select: { assignable: true },
  });
  if (!location) throw new Error("Location not found in this collection.");
  if (!location.assignable) {
    throw new Error("This location cannot hold copies. Pick an assignable location.");
  }
}

/** The set of a location's own id plus every descendant id, for subtree filtering
 * ("show all copies in Klaser A", including nested locations). Built from one flat
 * read of the collection's locations. */
async function resolveLocationSubtree(
  collectionId: string,
  locationId: string
): Promise<string[]> {
  const all = await prisma.location.findMany({
    where: { collectionId },
    select: { id: true, parentId: true },
  });
  const childrenByParent = new Map<string, string[]>();
  for (const l of all) {
    if (!l.parentId) continue;
    const arr = childrenByParent.get(l.parentId) ?? [];
    arr.push(l.id);
    childrenByParent.set(l.parentId, arr);
  }
  const ids = new Set<string>([locationId]);
  const queue = [locationId];
  while (queue.length > 0) {
    const id = queue.pop()!;
    for (const child of childrenByParent.get(id) ?? []) {
      if (!ids.has(child)) {
        ids.add(child);
        queue.push(child);
      }
    }
  }
  return [...ids];
}

/** The location ids a filter narrows to: null when no location is selected, the subtree by
 * default (#56), or that one node when the collector has scoped the filter to it (#385). Every
 * read that filters by location goes through this, so the list, its holdings bar and its year
 * facets can never disagree about what "in Klaser A" means. */
async function resolveLocationScope(
  collectionId: string,
  filters: { locationId?: string; locationExact?: boolean }
): Promise<string[] | null> {
  // The unfiled bucket (#421) is not a subtree — `buildItemWhere` turns it into `locationId: null`.
  if (!filters.locationId || filters.locationId === NO_LOCATION) return null;
  if (filters.locationExact) return [filters.locationId];
  return resolveLocationSubtree(collectionId, filters.locationId);
}

/** Hand out `count` consecutive internal copy numbers for a collection (#268).
 *
 * The counter lives on `Collection.nextItemNo` and is bumped in one statement, so concurrent
 * creates can never collide (the `UPDATE` takes a row lock) and a whole bulk intake costs a single
 * round trip. It is deliberately not `max(itemNo) + 1`: a number written on a physical piece must
 * not be handed to a different copy after the first one is deleted.
 *
 * Pass the surrounding transaction client when the copies are created inside one, so a rolled-back
 * intake also rolls back the numbers it reserved. */
export async function allocateItemNumbers(
  client: DbTransaction,
  collectionId: string,
  count: number
): Promise<number[]> {
  if (count < 1) return [];
  const rows = await client.$queryRaw<{ nextItemNo: number }[]>`
    UPDATE "collection"
    SET "nextItemNo" = "nextItemNo" + ${count}
    WHERE "id" = ${collectionId}
    RETURNING "nextItemNo"
  `;
  if (rows.length === 0) throw new Error("Collection not found.");
  // The statement returns the value *after* the bump, so the reserved range ends just below it.
  const end = rows[0].nextItemNo;
  const start = end - count;
  return Array.from({ length: count }, (_, i) => start + i);
}

/** Convenience wrapper for the common single-copy case. */
export async function allocateItemNumber(
  client: DbTransaction,
  collectionId: string
): Promise<number> {
  const [itemNo] = await allocateItemNumbers(client, collectionId, 1);
  return itemNo;
}

/** Hand out the next short listing number for a collection (#416) — `Offer.offerNo`.
 *
 * Deliberately the same statement as {@link allocateItemNumbers}, off its own counter
 * (`Collection.nextOfferNo`): a number that has been published in a marketplace private note must
 * never come to mean a different listing, so it is not `max(offerNo) + 1` and a deleted offer
 * retires its number. Offers are created one at a time — even a duplicate run creates one — so
 * there is no range variant to mirror.
 *
 * Must be called with the transaction that creates the offer, so a rolled-back creation also rolls
 * back the number it reserved. */
export async function allocateOfferNumber(
  client: DbTransaction,
  collectionId: string
): Promise<number> {
  const rows = await client.$queryRaw<{ nextOfferNo: number }[]>`
    UPDATE "collection"
    SET "nextOfferNo" = "nextOfferNo" + 1
    WHERE "id" = ${collectionId}
    RETURNING "nextOfferNo"
  `;
  if (rows.length === 0) throw new Error("Collection not found.");
  // The statement returns the value *after* the bump, so the reserved number is the one below it.
  return rows[0].nextOfferNo - 1;
}

/** The collection counters that hand out a short per-entity number (#432), keyed by the entity they
 * count. Adding one is a column here and a `<entity>No` on the row — nothing else in this file. */
const ENTITY_NUMBER_COUNTERS = {
  issue: "nextIssueNo",
  purchase: "nextPurchaseNo",
  sale: "nextSaleNo",
  auctionLot: "nextAuctionLotNo",
  trade: "nextTradeNo",
  facebookPost: "nextFacebookPostNo",
  proposal: "nextProposalNo",
} as const;

export type NumberedEntity = keyof typeof ENTITY_NUMBER_COUNTERS;

/** Hand out the next short number for one of the remaining major entities (#432) — an issue, a
 * purchase, a sale or an auction lot.
 *
 * The same statement as {@link allocateItemNumbers} against a different column, and the same
 * reasoning: never `max + 1`, so a deleted row retires its number instead of passing it on. A
 * number a collector has quoted — typed into the quick-jump box (#431), written on a parcel — must
 * not later mean something else.
 *
 * Must be called with the transaction that creates the row, so a rolled-back creation also rolls
 * back the number it reserved. */
export async function allocateEntityNumber(
  client: DbTransaction,
  collectionId: string,
  entity: NumberedEntity
): Promise<number> {
  // The column name is chosen here from a closed set, never taken from a caller's string, so the
  // interpolation below cannot carry anything but one of the four identifiers above.
  const column = ENTITY_NUMBER_COUNTERS[entity];
  const rows = await client.$queryRawUnsafe<{ next: number }[]>(
    `UPDATE "collection" SET "${column}" = "${column}" + 1 WHERE "id" = $1 RETURNING "${column}" AS next`,
    collectionId
  );
  if (rows.length === 0) throw new Error("Collection not found.");
  // The statement returns the value *after* the bump, so the reserved number is the one below it.
  return rows[0].next - 1;
}

export interface ItemData {
  id: string;
  collectionId: string;
  /** Internal copy number (#268): per-collection, assigned on creation, never editable. */
  itemNo: number;
  stampId: string;
  /** Null exactly when the copy is a piece, which has no condition (#2383). */
  conditionId: string | null;
  certificateStatusId: string | null;
  /** Physical format; null = single. */
  formatId: string | null;
  inCollection: boolean;
  forSale: boolean;
  forTrade: boolean;
  /** Acquisition link: the `PurchaseLot` this copy came from (ADR-0009), or null when
   * the copy entered via another channel. */
  lotId: string | null;
  /** Physical delivery axis (ADR-0009 §5): in_transit | delivered | not_delivered | damaged. */
  deliveryState: string;
  /** Disposal axis (#394): when the copy left the collector's hands after arriving, or null
   * while it is still held. */
  disposedAt: Date | null;
  /** Why it left: lost | damaged | other, or null while the copy is held. */
  disposalReason: string | null;
  /** Free-text detail; required when the reason is `other`. */
  disposalNote: string | null;
  /** Base-currency cost-basis snapshot (ADR-0009). Null = pending. */
  costBasis: string | null;
  notes: string | null;
  /** Assignable storage location this copy is filed in (#56), or null. */
  locationId: string | null;
  /** Free-text identifier within the location (e.g. `A234`), or null. */
  locationRef: string | null;
  createdAt: Date;
}

export interface ItemVariantHistoryData {
  id: string;
  itemId: string;
  fromStampId: string;
  toStampId: string;
  /** Display label (catalog numbers + name) of the stamp the copy was re-pointed from. */
  fromStampLabel: string;
  /** Display label of the stamp the copy was re-pointed to. */
  toStampLabel: string;
  changedAt: Date;
  note: string | null;
}

/** Build a human label for a stamp from its catalog numbers and name, mirroring the
 * client-side `stampNodeLabel`. Kept here so history can be enriched server-side.
 *
 * Exported since #659: a requirement that resolved to nothing has to be named in the report, and a
 * stamp that read one way in the variant history and another in a trade's gap list would be two
 * spellings of the same piece. */
export function stampLabel(stamp: {
  name: string | null;
  catalogNumbers: { number: string }[];
}): string {
  const cn = stamp.catalogNumbers.map((c) => c.number).join(", ");
  const parts = [cn || null, stamp.name || null].filter(Boolean);
  return parts.join(" · ") || "(unnamed)";
}

/** Supplier + date — the pair the purchases list leads with — naming the order a copy came from
 * (#387), so its row menu says *which* purchase before navigating to it. An opening balance has no
 * supplier and is named by its title instead (#1323). */
function purchaseLabel(p: {
  kind: string;
  title: string | null;
  purchasedAt: Date;
  contact: { name: string } | null;
}): string {
  const date = p.purchasedAt.toISOString().slice(0, 10);
  const name = intakeDocumentName({ kind: p.kind, title: p.title, contactName: p.contact?.name ?? null });
  return name ? `${name} · ${date}` : date;
}

const ITEM_SELECT = {
  id: true,
  collectionId: true,
  itemNo: true,
  stampId: true,
  conditionId: true,
  certificateStatusId: true,
  formatId: true,
  inCollection: true,
  forSale: true,
  forTrade: true,
  lotId: true,
  deliveryState: true,
  disposedAt: true,
  disposalReason: true,
  disposalNote: true,
  costBasis: true,
  notes: true,
  locationId: true,
  locationRef: true,
  createdAt: true,
} as const;

/** Prisma row → ItemData, normalizing the Decimal cost-basis to a string so it
 * crosses the server/client boundary cleanly (mirrors catalog-price handling). */
function toItemData(row: {
  id: string;
  collectionId: string;
  itemNo: number;
  stampId: string;
  conditionId: string | null;
  certificateStatusId: string | null;
  formatId: string | null;
  inCollection: boolean;
  forSale: boolean;
  forTrade: boolean;
  lotId: string | null;
  deliveryState: string;
  disposedAt: Date | null;
  disposalReason: string | null;
  disposalNote: string | null;
  costBasis: { toString(): string } | null;
  notes: string | null;
  locationId: string | null;
  locationRef: string | null;
  createdAt: Date;
}): ItemData {
  return {
    ...row,
    costBasis: row.costBasis == null ? null : row.costBasis.toString(),
  };
}

export interface ItemCreateInput {
  stampId: string;
  /** Whether the copy is the **main type** of its stamp (#2873), read only when that stamp is an
   *  umbrella that can also be the main type. Absent takes the default there: the main type. */
  asMainType?: boolean;
  /** Required of a loose stamp; null or absent for a **piece**, which has none (#2383) — one given
   *  to a piece is dropped. */
  conditionId?: string | null;
  certificateStatusId?: string | null;
  /** The certificate's details (#3270); a key left out leaves that detail alone (none, on a new copy). */
  certificate?: Partial<CopyCertificateDetails>;
  /** Physical format; null or absent = single. A multiple is one copy in one format and is
   *  never recorded as, or counted as, several single copies. */
  formatId?: string | null;
  inCollection?: boolean;
  forSale?: boolean;
  forTrade?: boolean;
  notes?: string | null;
  /** Assignable storage location id (#56). Must be `assignable = true`. */
  locationId?: string | null;
  locationRef?: string | null;
  /** Acquisition link: the open `PurchaseLot` this copy is being identified into during
   * intake (ADR-0009 §5, #121). When set, the lot must live in the same collection and be
   * `open`; the copy's cost-basis stays pending (null) until the lot is closed. */
  lotId?: string | null;
  /** Physical delivery axis (ADR-0009 §5): in_transit | delivered | not_delivered |
   * damaged. Defaults to `delivered` (a manually added copy is in hand); intake passes
   * `in_transit`. */
  deliveryState?: string | null;
  /** Platforms this copy is never to be listed on (#506) — a copy can be added already knowing it
   * is not for one of them, so the add form asks the same question the edit form does. */
  excludedPlatformIds?: string[];
  /** How much this copy's faults take off its value (#1560): a whole percentage, 1–100, or null for
   *  none. Absent leaves it alone. Allowed on a copy with no listed faults. */
  faultReductionPercent?: number | null;
  /** The modifier on this copy's catalogue value (#2357), or null for none. Absent leaves it alone. */
  valueModifier?: ValueModifier | null;
  /** How the piece was franked and posted (#2359). Absent leaves it alone (a new copy: rate-correct). */
  franking?: Franking;
  /** The copy's own valuation method (#2359), or null to follow its area. Absent leaves it alone. */
  valuationMethod?: ValuationMethod | null;
  /** Two or more stamps the copy **might be** (#1651, ADR-0065), written in the create's own
   *  transaction; `stampId` is then only where the copy starts, re-pointed by the set. */
  candidateStampIds?: readonly string[];
}

// The delivery axis values a copy may carry live in `./delivery-state` (ADR-0009 §5). Both
// `ordered` and `to_sort` stay in the lot for allocation (only `not_delivered` is dropped)
// and keep the copy out of the collection until it is sorted.

/** A lot referenced during intake must belong to this collection and be open — a copy
 * cannot be identified into another user's lot, nor into a lot whose cost is already
 * frozen (ADR-0009 §5). Returns nothing; throws with a friendly message otherwise. */
async function assertLotOpenInCollection(
  collectionId: string,
  lotId: string
): Promise<void> {
  const lot = await prisma.purchaseLot.findFirst({
    where: { id: lotId, purchase: { collectionId } },
    select: { status: true },
  });
  if (!lot) throw new Error("Lot not found in this collection.");
  if (lot.status !== "open") {
    throw new Error("This lot is closed. Reopen it before identifying more copies.");
  }
}

export interface ItemUpdateInput {
  stampId?: string;
  /** Whether the copy is the **main type** of its (new) stamp (#2873). Absent leaves it alone — or,
   *  with the stamp changing, takes the new stamp's default. */
  asMainType?: boolean;
  /** Null for a piece, which has none (#2383); a piece turned back into a loose stamp must be given
   *  one in the same save. One given to a piece is dropped. */
  conditionId?: string | null;
  certificateStatusId?: string | null;
  /** The certificate's details (#3270); a key left out leaves that detail alone. */
  certificate?: Partial<CopyCertificateDetails>;
  /** Physical format; null = single (a copy that is one stamp on its own). */
  formatId?: string | null;
  inCollection?: boolean;
  forSale?: boolean;
  forTrade?: boolean;
  notes?: string | null;
  /** Assignable storage location id (#56). Must be `assignable = true`. */
  locationId?: string | null;
  locationRef?: string | null;
  /** Physical delivery axis (ADR-0009 §5): ordered | to_sort | in_transit | delivered |
   * not_delivered | damaged. Ignored when not one of those. */
  deliveryState?: string | null;
  /** The platforms this copy is never to be listed on (#506). Absent leaves the set alone; a list —
   * including an empty one — **replaces** it, which is what the edit dialog's multi-select means by
   * unticking the last platform. */
  excludedPlatformIds?: string[];
  /** Optional reason recorded on the ItemVariantHistory row when `stampId` changes. */
  variantChangeNote?: string | null;
  /** How much this copy's faults take off its value (#1560): a whole percentage, 1–100, or null for
   *  none. Absent leaves it alone. Allowed on a copy with no listed faults. */
  faultReductionPercent?: number | null;
  /** The modifier on this copy's catalogue value (#2357), or null for none. Absent leaves it alone. */
  valueModifier?: ValueModifier | null;
  /** How the piece was franked and posted (#2359). Absent leaves it alone (a new copy: rate-correct). */
  franking?: Franking;
  /** The copy's own valuation method (#2359), or null to follow its area. Absent leaves it alone. */
  valuationMethod?: ValuationMethod | null;
  /**
   * The stamps this copy carries, in the collector's order (#746) — **the whole list**, the leading
   * one included, or absent to leave the entries alone. Every other caller of this function has no
   * opinion on them, and the copy edit dialog is the one surface that owns the whole answer.
   *
   * A list of one takes a carrier back down to an ordinary copy of that stamp, and it re-enters
   * every count it had dropped out of (#745). That is an ordinary edit with no confirmation of its
   * own: the counts follow the facts.
   */
  stamps?: readonly ItemStampEntryInput[];
  /**
   * The copy's candidate set (#1651, ADR-0065) when the caller owns that answer: two or more stamps
   * set it, written after `stampId`/`stamps`, and an empty list drops a set the copy carried.
   * Absent leaves the set alone.
   */
  candidateStampIds?: readonly string[];
}

export interface ItemListFilters {
  conditionId?: string;
  inCollection?: boolean;
  forSale?: boolean;
  forTrade?: boolean;
}

/** The platforms of this collection among `ids` (#506). Anything else is **dropped**, not
 * refused: an id a form carries for a platform since deleted, or one belonging to another
 * collection, says the same thing as no exclusion at all, and a copy edit is no place to fail over
 * it. Deduplicated — the exclusions are a set. */
async function resolvePlatformIds(
  collectionId: string,
  ids: readonly string[]
): Promise<string[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return [];
  const rows = await prisma.platform.findMany({
    where: { id: { in: unique }, collectionId },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** A fault reduction (#1560) is a whole percentage from 1 to 100, or null for none — refused here
 *  with a sentence rather than by the column's CHECK as a failed save. Absent is not checked. */
function assertFaultReduction(percent: number | null | undefined): void {
  if (percent === undefined || percent === null) return;
  if (!isFaultReduction(percent)) {
    throw new Error("The value reduction must be a whole percentage from 1 to 100.");
  }
}

export async function createItem(
  ownerId: string,
  collectionId: string,
  data: ItemCreateInput,
  // What the copy's first entry in its location history says added it (#2277).
  move: MoveSource = { source: "copy_form" }
): Promise<ItemData> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertStampInCollection(collectionId, data.stampId);
  if (data.conditionId) await assertConditionInCollection(collectionId, data.conditionId);
  if (data.certificateStatusId) {
    await assertCertificateStatusInCollection(collectionId, data.certificateStatusId);
  }
  if (data.formatId) {
    await assertCopyFormatInCollection(collectionId, data.formatId);
  }
  if (data.locationId) {
    await assertLocationAssignable(collectionId, data.locationId);
  }
  if (data.lotId) {
    await assertLotOpenInCollection(collectionId, data.lotId);
  }
  assertFaultReduction(data.faultReductionPercent);
  assertValueModifier(data.valueModifier);
  const certificate = certificateColumns(data.certificate);
  const deliveryState = isDeliveryState(data.deliveryState) ? data.deliveryState : "delivered";
  const excludedPlatformIds = data.excludedPlatformIds
    ? await resolvePlatformIds(collectionId, data.excludedPlatformIds)
    : [];
  // One transaction, because the copy and the `ItemStamp` entry naming its stamp are one fact
  // (ADR-0044 §2): a copy with no entry is a copy whose stamps are unknown, and the number the
  // create reserved would be spent on it.
  const item = await prisma.$transaction(async (tx) => {
    await setMoveSourceTx(tx, move);
    const itemNo = await allocateItemNumber(tx, collectionId);
    const created = await tx.item.create({
      data: {
        platformExclusions: {
          create: excludedPlatformIds.map((platformId) => ({ platformId })),
        },
        collectionId,
        itemNo,
        stampId: data.stampId,
        conditionId: data.conditionId || null,
        certificateStatusId: data.certificateStatusId ?? null,
        ...certificate,
        formatId: data.formatId ?? null,
        inCollection: data.inCollection ?? true,
        forSale: data.forSale ?? false,
        forTrade: data.forTrade ?? false,
        notes: data.notes ?? null,
        locationId: data.locationId ?? null,
        // A ref only makes sense with a location; drop it when none is set.
        locationRef: data.locationId ? (data.locationRef ?? null) : null,
        lotId: data.lotId ?? null,
        deliveryState,
        faultReductionPercent: data.faultReductionPercent ?? null,
        ...valueModifierColumns(data.valueModifier ?? null),
        ...(data.franking ? { franking: data.franking } : {}),
        valuationMethod: data.valuationMethod ?? null,
      },
      select: ITEM_SELECT,
    });
    await createLeadingEntriesTx(tx, [
      { id: created.id, stampId: created.stampId, asMainType: data.asMainType },
    ]);
    if (data.candidateStampIds && data.candidateStampIds.length > 1) {
      await setCopyStampTx(tx, created.id, data.candidateStampIds);
    }
    // Read back: the candidate set may have re-pointed it, and a piece has dropped the condition it
    // was given (#2383).
    return tx.item.findUniqueOrThrow({ where: { id: created.id }, select: ITEM_SELECT });
  });
  return toItemData(item);
}

export async function getItem(ownerId: string, itemId: string): Promise<ItemData> {
  const collectionId = await resolveItemCollection(itemId);
  await assertCollectionOwner(ownerId, collectionId);
  const item = await prisma.item.findUniqueOrThrow({
    where: { id: itemId },
    select: ITEM_SELECT,
  });
  return toItemData(item);
}

/** Fetch one copy enriched as an {@link ItemListItem} — identical shape and valuation to
 * the Copies list. Used by the quick-offer flow (#241) to hand the freshly created copy to
 * the offer step without re-fetching the whole list. */
export async function getItemListItem(
  ownerId: string,
  itemId: string
): Promise<ItemListItem> {
  const collectionId = await resolveItemCollection(itemId);
  await assertCollectionOwner(ownerId, collectionId);
  const row = await prisma.item.findUniqueOrThrow({
    where: { id: itemId },
    select: ITEM_LIST_SELECT,
  });
  const [item] = await withCostEstimates(collectionId, await enrichItemRows(collectionId, [row]));
  return item;
}

/** Several copies of one collection as {@link ItemListItem}s, in the order asked — for a caller that
 *  knows its copies only by id. An id that names nothing in this collection is left out rather than
 *  refused. */
export async function getItemListItems(
  ownerId: string,
  collectionId: string,
  itemIds: readonly string[]
): Promise<ItemListItem[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return [];
  const rows = await prisma.item.findMany({
    where: { collectionId, id: { in: ids } },
    select: ITEM_LIST_SELECT,
  });
  const items = await withCostEstimates(collectionId, await enrichItemRows(collectionId, rows));
  const byId = new Map(items.map((item) => [item.id, item]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export async function listItems(
  ownerId: string,
  collectionId: string,
  filters?: ItemListFilters
): Promise<ItemData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const items = await prisma.item.findMany({
    where: {
      collectionId,
      ...(filters?.conditionId ? { conditionId: filters.conditionId } : {}),
      ...(filters?.inCollection !== undefined ? { inCollection: filters.inCollection } : {}),
      ...(filters?.forSale !== undefined ? { forSale: filters.forSale } : {}),
      ...(filters?.forTrade !== undefined ? { forTrade: filters.forTrade } : {}),
    },
    select: ITEM_SELECT,
    orderBy: { createdAt: "asc" },
  });
  return items.map(toItemData);
}

/** What an edit did: the copy as it now stands. */
export interface UpdateItemResult {
  item: ItemData;
}

export async function updateItem(
  ownerId: string,
  itemId: string,
  data: ItemUpdateInput,
  // What a change of the copy's location or ref is recorded as moved by (#2277).
  move: MoveSource = { source: "copy_form" },
  // The *to review* marker as it stands after this write (#2551), when the agent API makes it —
  // written in the same update, so the correction is never visible unmarked. Only
  // `lot-copies-api.ts` passes it; every other caller leaves the marker alone.
  apiReview?: StoredApiReview
): Promise<UpdateItemResult> {
  const current = await prisma.item.findUnique({
    where: { id: itemId },
    select: { collectionId: true, stampId: true, deliveryState: true },
  });
  if (!current) throw new Error("Item not found.");
  const collectionId = current.collectionId;
  await assertCollectionOwner(ownerId, collectionId);

  if (data.stampId !== undefined) {
    await assertStampInCollection(collectionId, data.stampId);
  }
  if (data.conditionId) {
    await assertConditionInCollection(collectionId, data.conditionId);
  }
  if (data.certificateStatusId) {
    await assertCertificateStatusInCollection(collectionId, data.certificateStatusId);
  }
  if (data.formatId) {
    await assertCopyFormatInCollection(collectionId, data.formatId);
  }
  if (data.locationId) {
    await assertLocationAssignable(collectionId, data.locationId);
  }
  assertFaultReduction(data.faultReductionPercent);
  assertValueModifier(data.valueModifier);
  if (data.stamps) {
    // Read-only checks, and so before the transaction: a stamp from another collection or a
    // duplicated `(stamp, format)` has to reach the collector as a sentence rather than as a
    // rolled-back save. `item-stamps.ts` owns them, as it owns the write.
    await validateItemStampEntries(collectionId, data.stamps);
  }

  const repointing =
    data.stampId !== undefined && data.stampId !== current.stampId;

  // Absent leaves the exclusions alone — every caller that is not the copy form (#506) has no
  // opinion on them, and a missing field must not read as "clear them".
  const excludedPlatformIds =
    data.excludedPlatformIds === undefined
      ? null
      : await resolvePlatformIds(collectionId, data.excludedPlatformIds);

  // `fields` is read key by key below, so the exclusions riding along in it reach no `update`.
  const { variantChangeNote, candidateStampIds, valueModifier, certificate, ...fields } = data;
  const updateData = {
    ...(fields.stampId !== undefined ? { stampId: fields.stampId } : {}),
    // Blank is none — a piece's answer (#2383); `settleCopyConditionsTx` refuses it for a loose stamp.
    ...(fields.conditionId !== undefined ? { conditionId: fields.conditionId || null } : {}),
    ...(fields.certificateStatusId !== undefined
      ? { certificateStatusId: fields.certificateStatusId }
      : {}),
    ...certificateColumns(certificate),
    ...(fields.formatId !== undefined ? { formatId: fields.formatId } : {}),
    ...(fields.inCollection !== undefined ? { inCollection: fields.inCollection } : {}),
    ...(fields.forSale !== undefined ? { forSale: fields.forSale } : {}),
    ...(fields.forTrade !== undefined ? { forTrade: fields.forTrade } : {}),
    ...(isDeliveryState(fields.deliveryState)
      ? { deliveryState: fields.deliveryState }
      : {}),
    ...(fields.notes !== undefined ? { notes: fields.notes } : {}),
    ...(fields.faultReductionPercent !== undefined
      ? { faultReductionPercent: fields.faultReductionPercent }
      : {}),
    ...(valueModifier !== undefined ? valueModifierColumns(valueModifier) : {}),
    ...(fields.franking !== undefined ? { franking: fields.franking } : {}),
    ...(fields.valuationMethod !== undefined ? { valuationMethod: fields.valuationMethod } : {}),
    ...(fields.locationId !== undefined ? { locationId: fields.locationId } : {}),
    // A ref only makes sense with a location; clear it whenever the location is
    // cleared, and only persist a ref update when a location is present.
    ...(fields.locationId !== undefined && !fields.locationId
      ? { locationRef: null }
      : fields.locationRef !== undefined
        ? { locationRef: fields.locationRef }
        : {}),
  };

  const item = await prisma.$transaction(async (tx) => {
    await setMoveSourceTx(tx, move);
    await tx.item.update({ where: { id: itemId }, data: { ...updateData, ...(apiReview ?? {}) } });
    if (excludedPlatformIds) {
      // A replace, expressed as a delete of what is no longer ticked plus a create of what is:
      // `skipDuplicates` leaves the rows that survive untouched, so an exclusion keeps the date it
      // was made on rather than being re-stamped by an unrelated edit.
      await tx.itemPlatformExclusion.deleteMany({
        where: { itemId, platformId: { notIn: excludedPlatformIds } },
      });
      if (excludedPlatformIds.length > 0) {
        await tx.itemPlatformExclusion.createMany({
          data: excludedPlatformIds.map((platformId) => ({ itemId, platformId })),
          skipDuplicates: true,
        });
      }
    }
    // The whole list of stamps on the piece, when the caller owns that answer (#746). It replaces
    // the entries and re-derives the pointer and the count through the one module allowed to write
    // them, so `repointLeadingStampTx` below would be doing the same job twice — and doing it to a
    // list that is about to be thrown away.
    const priorStampIds = data.stamps
      ? (
          await tx.itemStamp.findMany({ where: { itemId }, select: { stampId: true } })
        ).map((row) => row.stampId)
      : [];
    if (repointing) {
      // `Item.stampId` is a denormalised pointer at the first entry (ADR-0044 §2), so re-pointing
      // the copy means moving that entry — and only that one. The other stamps on a carrier are
      // facts about the piece that this edit says nothing about.
      if (!data.stamps) await repointLeadingStampTx(tx, itemId, data.stampId!, data.asMainType);
      // Re-identified as one stamp: a candidate set it carried (#1651) was the previous answer.
      await clearCandidatesTx(tx, itemId);
      // **A re-identification, not a reorder.** Refinement history is the record of this copy being
      // decided to be a *different* stamp (ADR-0007 §6), so it is written when the stamp now leading
      // was not on the piece before. Dragging Mi 205 to the front of a cover, or striking the
      // leading entry off it, also moves the pointer — and neither says the copy was mis-identified,
      // so neither leaves a history row claiming it was.
      if (!priorStampIds.includes(data.stampId!)) {
        await tx.itemVariantHistory.create({
          data: {
            itemId,
            fromStampId: current.stampId,
            toStampId: data.stampId!,
            note: variantChangeNote ?? null,
          },
        });
      }
    }
    if (data.stamps) {
      await setItemStampsTx(tx, itemId, data.stamps);
    }
    // Main type or unsettled (#2873), said of the stamp the copy is filed under *now* — after the
    // re-point or the new list of entries, either of which may have reset it to the new stamp's
    // default. Through `item-stamps.ts`, which keeps it false wherever it means nothing.
    if (data.asMainType !== undefined) {
      await setCopyAsMainTypeTx(tx, itemId, data.asMainType);
    }
    // The candidate set (#1651), after the stamps it is a statement about: two or more set it — the
    // write moving the pointer and writing the history itself — and an empty list drops it.
    if (candidateStampIds !== undefined) {
      if (candidateStampIds.length > 1) {
        await setCopyStampTx(tx, itemId, candidateStampIds, variantChangeNote);
      } else {
        await clearCandidatesTx(tx, itemId);
      }
    }
    // A format given a kind makes the copy a piece, whose condition goes; a piece turned back into a
    // loose stamp must have been given one in this same save (#2383).
    await settleCopyConditionsTx(tx, [itemId]);
    // Read the copy back: `stampId` and `stampCount` may just have been re-derived from the entries,
    // and the condition settled, and a caller handed the row as it stood before that would be
    // holding what the request proposed rather than what the piece now carries.
    return tx.item.findUniqueOrThrow({ where: { id: itemId }, select: ITEM_SELECT });
  });
  return { item: toItemData(item) };
}

/**
 * Set or clear the "never list this copy here" flag (#506) over one platform and any number of
 * copies — the row's own ⋮ entry passes one id, the bulk bar passes a whole selection, and both are
 * the same write, because a decision taken about one copy and about a thousand is the same decision.
 *
 * **Idempotent in both directions**: excluding is a `createMany … skipDuplicates`, allowing is a
 * `deleteMany`, so re-running either changes nothing. That is what makes it safe to point at a
 * selection whose copies are in a mix of states — which is the normal case when working through the
 * worklist, where some rows were already set aside.
 *
 * The copies are narrowed to the collection before anything is written, so an id from elsewhere is
 * ignored rather than trusted; an unknown platform, by contrast, is a **refusal**, since the whole
 * point of the call is that one platform. Returns how many copies the write actually addressed, for
 * the confirmation the bulk bar shows.
 */
export async function setItemPlatformExclusion(
  ownerId: string,
  collectionId: string,
  itemIds: readonly string[],
  platformId: string,
  excluded: boolean
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  const [platform] = await resolvePlatformIds(collectionId, [platformId]);
  if (!platform) throw new Error("Platform not found in this collection.");

  const ids = [...new Set(itemIds.filter(Boolean))];
  if (ids.length === 0) return 0;
  const rows = await prisma.item.findMany({
    where: { id: { in: ids }, collectionId },
    select: { id: true },
  });
  if (rows.length === 0) return 0;

  if (excluded) {
    await prisma.itemPlatformExclusion.createMany({
      data: rows.map((r) => ({ itemId: r.id, platformId: platform })),
      skipDuplicates: true,
    });
  } else {
    await prisma.itemPlatformExclusion.deleteMany({
      where: { itemId: { in: rows.map((r) => r.id) }, platformId: platform },
    });
  }
  return rows.length;
}

/** What a disposal records (#394): why the copy stopped being held, plus free-text detail that is
 * **required** for `other` — `lost` and `damaged` say what happened on their own, while `other`
 * says only that something did. */
export interface ItemDisposalInput {
  reason: DisposalReason;
  note?: string | null;
}

/** Names the offers a copy sits in that would have to be withdrawn first, most-recent first.
 * Non-terminal only: a sold or withdrawn listing holds nothing back. */
async function blockingOfferLabels(itemId: string): Promise<string[]> {
  const rows = await prisma.offerSetItem.findMany({
    where: {
      itemId,
      offerSet: { offer: { state: { notIn: [...CLOSED_OFFER_STATES] } } },
    },
    select: {
      offerSet: {
        select: {
          offer: {
            select: { name: true, createdAt: true, platform: { select: { name: true } } },
          },
        },
      },
    },
  });
  return rows
    .map((r) => r.offerSet.offer)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((o) => o.name ?? `the ${o.platform.name} listing`);
}

/**
 * Record that a copy is no longer held (#394) — lost, damaged in storage, discarded.
 *
 * Two preconditions, both of which explain themselves to the collector (#395):
 *
 *  - **Only a delivered copy can be disposed of.** Something that never arrived is the delivery
 *    axis's business (`not_delivered` / `damaged`), and #122 already gives it a different
 *    treatment — it leaves the lot and its share redistributes.
 *  - **A copy in a live offer must have that offer withdrawn first**, or the listing would be
 *    advertising something the collector cannot ship.
 *
 * The acquisition is deliberately untouched: `costBasis`, `lotId`, `itemNo`, photos and the
 * variant history all stay, because the cost really was incurred. That retained basis is what the
 * holdings bar reports as a write-off (#396), and `itemNo` is retired rather than reused for the
 * same reason a deleted copy's is.
 */
export async function disposeItem(
  ownerId: string,
  itemId: string,
  input: ItemDisposalInput
): Promise<ItemData> {
  const current = await prisma.item.findUnique({
    where: { id: itemId },
    select: { collectionId: true, deliveryState: true, disposedAt: true },
  });
  if (!current) throw new Error("Item not found.");
  await assertCollectionOwner(ownerId, current.collectionId);

  if (!isDisposalReason(input.reason)) {
    throw new Error("Pick why this copy is no longer held.");
  }
  const note = input.note?.trim() || null;
  if (disposalNoteRequired(input.reason) && !note) {
    throw new Error("Describe what happened to this copy.");
  }
  if (current.disposedAt != null) {
    throw new Error("This copy is already marked as no longer held.");
  }
  if (!isDelivered(current.deliveryState)) {
    throw new Error(
      "Only a delivered copy can be marked as no longer held — this one has not arrived yet."
    );
  }
  const offers = await blockingOfferLabels(itemId);
  if (offers.length > 0) {
    throw new Error(
      `This copy is listed on ${offers.join(", ")}. Withdraw ${
        offers.length > 1 ? "those offers" : "that offer"
      } first.`
    );
  }

  // Written off, the copy comes off its location (#2278) — its history says where it was — and a
  // restore does not put it back: a copy that turned up again is filed anew.
  const item = await prisma.$transaction(async (tx) => {
    await takeOffLocationTx(tx, { id: itemId }, { source: "write_off" });
    return tx.item.update({
      where: { id: itemId },
      data: { disposedAt: new Date(), disposalReason: input.reason, disposalNote: note },
      select: ITEM_SELECT,
    });
  });
  return toItemData(item);
}

/** Reverse a disposal — the copy turned up again (#394). Clears all three columns, so a restored
 * copy is indistinguishable from one that was never disposed of: the axis records possession, not
 * a history of it. */
export async function restoreItem(ownerId: string, itemId: string): Promise<ItemData> {
  const current = await prisma.item.findUnique({
    where: { id: itemId },
    select: { collectionId: true, disposedAt: true },
  });
  if (!current) throw new Error("Item not found.");
  await assertCollectionOwner(ownerId, current.collectionId);
  if (current.disposedAt == null) {
    throw new Error("This copy is not marked as no longer held.");
  }
  const item = await prisma.item.update({
    where: { id: itemId },
    data: { disposedAt: null, disposalReason: null, disposalNote: null },
    select: ITEM_SELECT,
  });
  return toItemData(item);
}

/** A copy is reported under **one** issue, even though issue membership is many-to-many: the first
 * one its stamp was added to. Ordering the `take: 1` explicitly is what makes it *one* answer — an
 * unordered take returns whatever the database hands back, so the row, the valuation and #424's
 * issue groups could each name a different issue for the same copy, and a group's count would stop
 * matching the rows under it. `issueId` ascending is creation order (a cuid carries its timestamp),
 * which is the only signal a membership row carries. */
const FIRST_ISSUE_MEMBERSHIP = { orderBy: { issueId: "asc" }, take: 1 } as const;

/** The Copies list's sort keys (#2300) — see `copy-list-sort.ts`. */
export type ItemSortBy = CopyListSortKey;

export interface ItemListFiltersPaginated extends Omit<ItemListFilters, "conditionId"> {
  /** The Goal filter (#3128): only the copies of the stamps that fill a position of this goal
   *  reading this status — the position itself and the variants under it. A narrowing by the copy's
   *  stamp, like area and years, so every other filter keeps working beside it; resolved inside the
   *  reads ({@link withDerivedFilters}), so the list, its counts, the facets and select-all agree. */
  goal?: GoalFilter;
  /** Restrict to copies in any of these conditions (#425) — an **OR**, empty/absent meaning every
   *  condition. A list rather than the single id the axis used to carry, because the question the
   *  Copies list asks of it is routinely "the mint grades" rather than one grade; a duplicate group
   *  addressing its own members passes the one condition it grouped on, which is the same filter
   *  with one entry in it and needs no second knob on the axis. */
  conditionIds?: string[];
  /** Restrict to copies carrying any of these certificate statuses (#428) — an **OR**, empty/absent
   *  meaning every status. The literal `"none"` is a tickable value like any other and matches the
   *  copies with no certificate: null *is* a value here (ADR-0006 §2), exactly as `"single"` is for
   *  format, and an absent filter cannot express it. A duplicate group addressing its own members
   *  passes the one status it grouped on (#372). */
  certificateStatusIds?: string[];
  /** Restrict to copies of any of these physical formats (#343, #427) — an **OR**, empty/absent
   *  meaning every format. The literal `"single"` is a tickable value like any other and matches the
   *  copies with no format: null *is* the single (ADR-0020), and an absent filter cannot express it.
   *  A duplicate group addressing its own members passes the one format it grouped on. */
  formatIds?: string[];
  /** Restrict to copies whose linked stamp carries any of these subtypes (#1002) — an **OR**,
   *  empty/absent meaning every subtype. The literal `"none"` is a tickable value like any other and
   *  matches the copies of a **base** stamp: a top-level stamp keeps `subtypeId = null` (ADR-0010 §2),
   *  so null is a value here exactly as `"single"` is for format — and without it, ticking every
   *  subtype but *Forgery* would silently drop every copy of a base stamp too (ADR-0049 §7). Read off
   *  the copy's leading stamp, as the area and the year are. */
  subtypeIds?: string[];
  /** Restrict to copies of stamps in any of these issue formats (#2440) — an **OR**, empty/absent
   *  meaning every one; `ORDINARY_STAMP_ISSUE_FORMAT` matches the ordinary stamps (no issue format).
   *  Unlike the subtype, read off **every** stamp the copy carries: a several-stamp piece matches
   *  when any of them does (`issue-format-filter.ts`). */
  issueFormatIds?: string[];
  /** Restrict to copies whose linked stamp belongs to any of these areas (the selected
   * area plus its descendants, resolved by the caller). Mirrors the stamps list area
   * sidebar (#106): matched via `Item.stamp` → `StampCollectionArea`. */
  areaIds?: string[];
  /** Free-text search over the linked stamp's name, its issue name, its catalog numbers, and
   * the copy's own `locationRef` (case-insensitive substring). Mirrors the stamps list search
   * (#106); the location ref is matched too so a copy can be found by where it is filed (#303). */
  search?: string;
  /** Parsed from the search box when it reads as a prefixed catalog number (#146):
   * the bare number, optionally narrowed to a vendor resolved from a leading
   * abbreviation. Matched in addition to `search` so "Mi PL 200" finds vendor Mi's
   * #200 even though the raw string isn't a substring of the stored number. */
  catalogVendorId?: string;
  catalogNumber?: string;
  /** The catalogues a catalogue number is searched in (#2529) — the collector's one shared choice;
   *  a typed prefix ({@link catalogVendorId}) wins over it. Absent is every one. */
  catalogScope?: string[];
  /** The fields {@link search} matches, when the collector has narrowed it (#2238); absent is every
   * field. Only the Copies list's box sends it — every other way into this search reads them all.
   * A `#123` search is the copy number whatever is here. */
  searchFields?: CopySearchField[];
  /** {@link search} was typed in double quotes (#2545): each field ticked must **equal** it rather
   * than contain it, letter case aside, and a catalogue number equal the number. Only the Copies
   * list's routes set it. */
  searchExact?: boolean;
  /** Restrict to copies of a single stamp (used by the stamp-level inventory popup, #110). */
  stampId?: string;
  /** Restrict to copies of **any** of these stamps (#657) — the plural of {@link stampId}, for a
   * caller holding a whole trade side's worth of keys at once and wanting one query rather than one
   * per stamp. One axis, so a caller passes one field or the other; `stampId` wins if both arrive. */
  stampIds?: string[];
  /** Restrict to copies of any stamp belonging to an issue (issue-level inventory popup, #110). */
  issueId?: string;
  /** Restrict to copies of the stamps a checklist lists — exactly, as {@link issueId} is exact —
   *  for the copies popup a checklist's branch on the Issues list opens (#1520). */
  checklistId?: string;
  /**
   * The copies that **might be** this stamp (#1651, ADR-0065 §8): one of several candidates across
   * variant trees, which {@link stampId} never lists — a copy that is *Mi 85 or Mi 101* is certainly
   * neither. Read beside `stampId` as a second, separately counted list.
   */
  possibleStampId?: string;
  /** {@link possibleStampId} for an issue: a copy with a candidate in it, across trees.
   *  {@link NO_ISSUE} is a candidate in no issue. */
  possibleIssueId?: string;
  /** Restrict to copies stored in this location or any of its descendants (#56). The literal
   *  {@link NO_LOCATION} matches the copies filed **nowhere** — null *is* a value here, exactly as
   *  `"single"` is for format, and an absent filter cannot express it. Needed to address the
   *  unfiled bucket of a location grouping (#421). */
  locationId?: string;
  /** Narrow {@link locationId} to that location **alone**, dropping its descendants (#385).
   * Absent / false keeps #56's subtree behaviour, which is what a collector browsing a tree
   * expects; this is the explicit "this location only" reading. */
  locationExact?: boolean;
  /** Restrict to copies carrying this exact in-location ref (#421) — the identifier written on the
   *  shelf (`A234`). Matched exactly rather than as a substring (the search box already does
   *  substrings, #303), so a ref group and its members can never disagree. The literal
   *  {@link NO_LOCATION_REF} matches the copies with none, blank refs included. */
  locationRef?: string;
  /** Restrict to copies identified into a single purchase lot (intake view, #121). */
  lotId?: string;
  /** Restrict to a fixed set of copy ids (e.g. the members of a sale lot, #164). */
  ids?: string[];
  /** Exclude a fixed set of copy ids (e.g. copies already represented in a quantity lot's
   * sub-lots, #164). */
  excludeIds?: string[];
  /** Restrict to copies in any of these physical delivery states (ADR-0009 §5, #427) — an **OR**,
   * empty/absent meaning every state. A list because "everything still on its way to me" is
   * *Ordered*, *In transit* and *To sort* together, and asking it three times over is not the same
   * question; a caller pinning one state (the sale-lot composition picker, #164, which only offers
   * copies actually in hand) passes a single-entry list through the same field. */
  deliveryStates?: string[];
  /** Exclude copies that have **left**, whichever way. Two mechanisms and one question: a sale
   * line naming the copy (the no-double-sale guard, ADR-0013) and a give line of a closed trade
   * naming it (#644). One filter over both because to a collector gone is gone, and a second toggle
   * beside the first would be a second thing to remember to press. */
  excludeGone?: boolean;
  /** Include copies disposed of after delivery (#394/#395). The list answers "what do I have",
   * so they are **hidden by default** — exactly as sold copies are (#207) — and this brings them
   * back. Mirrored on the years and valuation reads so the panel, its facets and its total never
   * disagree about which copies are in scope. */
  includeDisposed?: boolean;
  /** Exclude copies already packaged into any set of this offer (ADR-0013), so the composition
   * picker only offers copies not yet in the offer being built. */
  notInOfferId?: string;
  /** Restrict to the copies this lot could take on (#388): not already on it, and either on no
   * lot at all or on one still **open**. A copy on a closed lot is left out because its cost
   * basis has been frozen into that lot's split (ADR-0009 §3) — moving it would under-cost the
   * copies that stayed, so that lot has to be reopened first. */
  attachableToLotId?: string;
  /** Restrict to copies in any of these states (#2120, #2121) — `held`, `gone` (on a sale line or
   * the give line of a closed trade, {@link excludeGone}'s two mechanisms) or `disposed` — an
   * **OR**. Set, it replaces both defaults that hide the copies that have left: the attach picker
   * asks *which* of them it wants rather than turning each on beside the held ones. Absent is the
   * defaults, {@link excludeGone} and {@link includeDisposed} as given. */
  holdingStates?: readonly HoldingState[];
  /** Restrict to copies whose linked stamp has this issued year. A number matches
   * `stamp.issuedYear`; `"none"` matches stamps with no issued year. Mirrors the
   * stamps list year filter (#142). */
  year?: number | "none";
  /** Restrict to copies whose linked stamp was issued in a **span** of years (#759) — either bound
   * on its own, both together, and inclusive at each end. The bulk-lot builder asks its pool for
   * "the fifties", which the single-year axis above cannot express and which is not the same
   * question as eleven separate reads.
   *
   * A stamp with **no** issued year is outside every span: a bound is a claim about when the goods
   * were issued, and a copy that cannot answer it has not met it. `"none"` stays {@link year}'s
   * own value — the two axes are exclusive and `year` wins, since a caller that set both is asking
   * one exact question and one loose one about the same field. */
  yearFrom?: number;
  yearTo?: number;
  /** Restrict to copies with no attached photos (#177), so users can find pieces that
   * still need photographing (#112). */
  noPhotos?: boolean;
  /** Restrict to copies with at least one attached photo (#2491) — {@link noPhotos} inverted, so
   * offers can be generated only from copies that have a picture. Both set match nothing. */
  withPhotos?: boolean;
  /** Restrict to copies whose catalog valuation is `unpriced` — no price recorded for the
   * copy's own condition × certificate (#229), so users can find and fix pricing gaps. Since
   * "unpriced" is derived (no column carries it), the reads valuate the matching set once and
   * narrow to the resulting ids (see {@link resolveValuationNarrowedIds}). */
  missingCatalogValue?: boolean;
  /** Restrict to copies whose **catalog value** falls in a band (#711), either bound on its own and
   * inclusive at each end, stated in the collection's base currency. The agent API's
   * `find_unlisted_copies` asks it — *which of these is worth listing on its own, and which goes
   * into a job lot* — and it is the one axis of that question no stored column can answer.
   *
   * Narrowed exactly as {@link missingCatalogValue} is, through the same valuation pass and the
   * same id narrowing, so the list, its count and its holdings total cannot disagree about which
   * copies are in scope.
   *
   * **A copy with no catalog value is outside every band**, which is {@link yearFrom}'s own rule
   * one axis over: a bound is a claim about what the goods are worth, and a copy that cannot answer
   * it has not met it. It is deliberately *not* #758's reading — the bulk-lot builder's per-copy
   * ceiling admits an unpriced copy and reports it, because that pass is filling a lot and a gap
   * there may be read neither as "cheap enough" nor as zero. Here the caller is asking which copies
   * are in a band, and an unpriced copy is not known to be. `missingCatalogValue` is the filter for
   * finding those, and the two compose. */
  catalogValueMin?: number;
  catalogValueMax?: number;
  /** Restrict to for-sale copies not yet offered on this platform (#259): copies with no
   * *non-terminal* offer (any state except sold/withdrawn) on the given platform. A copy listed on
   * a different platform still matches — multi-platform listing is expected (#165) — unless that
   * offer is in active bidding (#215), which commits the copy to a pending sale and so excludes it
   * everywhere (#334). Implies the `forSale` disposition, so it surfaces exactly what still needs
   * listing there.
   *
   * Copies **excluded** from that platform (#506) are left out: the collector has already answered
   * for them, and a worklist that keeps asking is one nobody can work through. */
  notOfferedPlatformId?: string;
  /** The other half of {@link notOfferedPlatformId} (#506): the copies flagged as never to be listed
   * on this platform. The way back — auditing what was set aside, and undoing it — so it is the
   * exclusion and **nothing else**: no `forSale` implication, because a copy taken out of the
   * worklist and then taken off sale would otherwise vanish from both readings at once. */
  excludedPlatformId?: string;
  /** Restrict to the copies on **no open offer** on any platform (#2338) — open as for
   *  {@link notOfferedPlatformId}: any state but sold or withdrawn, so a Preparing offer counts. The
   *  copies to prefer when putting an offer or a proposal together: one picked from them never has to
   *  be closed elsewhere when it sells. No disposition implied — it says where a copy is listed, and
   *  nothing about whether it may be. */
  notOnOpenOffer?: boolean;
  /** The offers that do not count against a copy under {@link notOnOpenOffer} (#2338): the screen's
   *  own offer, or a proposal's or a post's lots, when a picker is opened from one — the same
   *  `OwnOffers` the row's open-offer chip leaves out (#2337). Read by nothing else. */
  openOfferExcept?: OwnOffers;
  /** Narrow to the copies carrying these tags (#1182), under `tagMode`'s reading — *any of them* by
   *  default, *all of them* on request. Empty or omitted is *every tag*, the absence of the filter.
   *
   *  The **copy's own** tags. Nothing is inherited (#1181), so this never reaches the tags on the
   *  stamp a copy is linked to — which is the one thing a reader will look for here, because every
   *  other axis on this filter set that mentions a stamp (`areaIds`, `year`, `search`) deliberately
   *  reads *through* `Item.stamp`. A label like *for expertising* is a statement about the piece in
   *  hand and was never a statement about the catalogue entry. */
  tagIds?: string[];
  tagMode?: TagFilterMode;
  /** Restrict to copies carrying **any** of these faults (#1557), the copy's own. The literal
   *  `"none"` (`NO_FAULTS`) is a tickable value matching the copies with no fault at all, ORed with
   *  the real ones. Empty or omitted is no filter. See `fault-filter.ts`. */
  faultIds?: string[];
  /** The multi-stamp copies (#748; ADR-0044 §7): `only` the carriers, or everything `exclude` them.
   *  Absent is both — the list's default, since a carrier stays an ordinary copy for everything the
   *  list does. Narrows through the very fragments the counts spread (`multi-stamp.ts`). */
  multiStamp?: MultiStampFilter;
  /** For or against the pieces (#2383) — several stamps, or one on a cover. Not on the bar: a grouped
   *  list's member reads set it, `exclude` under a stamp's group and `only` in the pieces bucket. */
  piece?: PieceFilter;
  /** The issues a copy's issue must be complete — or incomplete — in (#1884): `any` keeps the copies
   *  whose issue has a checklist held whole in any conditions, `one` one held whole in a single
   *  condition, `incomplete` the rest of the issues that have chips. Absent is *All*. Judged over
   *  the copies **every other filter** lets through — the same figures the issue group header's
   *  chips draw (`listIssueGroupCompleteness`) — and a copy belongs to its stamp's **first** issue,
   *  the one it is grouped under. See `completeness-filter.ts` and {@link withDerivedFilters}. */
  complete?: CompletenessFilter;
  /** Whether specialised checklists count toward {@link complete} (#1617) — the screens' switch,
   *  which the route reads and the domain never does. Read by nothing else. */
  completeIncludesSpecialised?: boolean;
  /** How many times a copy's stamp is held (#1932): `once` keeps the copies of the stacks of one,
   *  `several` those of two or more. Absent is *Any*. A stack is what duplicate grouping counts —
   *  `copyGroupKey` under {@link heldAxes}, carriers of several stamps in none — over the copies
   *  **every other filter** lets through, so it agrees with the `×N` on screen. See
   *  `held-filter.ts` and {@link withHeldFilter}. */
  held?: HeldFilter;
  /** The *Split by …* switches {@link held} counts a stack under — sent only while the list is
   *  grouped by duplicates, the one grouping they apply to. Absent is one stack per stamp. */
  heldAxes?: CopyGroupAxes;
  /** Where a read is narrower than the list it belongs to, **the list's own filters**, which
   *  {@link held} counts its stacks over instead of this read's. A group's member read pins one
   *  stamp, issue or location, and a stamp held once there and once elsewhere is still held twice;
   *  the holdings total reads the disposed copies too, which the stacks on screen do not count.
   *  Read by nothing else. */
  heldScope?: ItemListFiltersPaginated;
  /** The copies whose **variant is to settle** (#1651): `true` those with a candidate set or on an
   *  unknown-variant umbrella, `false` the rest. Absent is both. See `candidate-set-predicates.ts`. */
  variantToSettle?: boolean;
  /** The copies the agent API wrote on and the collector has not confirmed (#2551, #2985): the
   *  *To review · API* chip. Absent is every copy. */
  toReview?: boolean;
  /** Leave out every copy with a candidate set (#1651) — for the reads that match a copy to a stamp
   *  someone asked for, which such a copy satisfies only if every candidate would, and so never. */
  excludeCandidateSets?: boolean;
  sortBy?: ItemSortBy;
  sortDir?: "asc" | "desc";
  offset?: number;
  pageSize?: number;
}

/** Build the Prisma `where` shared by `listItemsPaginated` and `getHoldingsValuation`, so
 * the list and its holdings total filter over exactly the same copies. `locationIds` is
 * the pre-resolved location subtree (or null when no location filter is set) since it
 * needs an async lookup the caller already did. */
/**
 * The `where` fragment for a multi-value axis whose **null is a value** (#427, #428) — format, where
 * `"single"` is the absence of one (ADR-0020), certificate, where `"none"` is (ADR-0006 §2), and
 * condition, where {@link NO_CONDITION} is a piece's (#2383). Not a plain `in` like delivery state,
 * because a null can never be a member of an `in`
 * list: ticking the sentinel alongside a real value is two branches ORed together, and ticking it
 * alone is the null test on its own — the reading each single-select already had.
 *
 * Returns null when the filter is off. An `OR` goes to the caller's **AND list** rather than to the
 * top level, where the search's own `OR` would collide with it.
 */
function nullableIdWhere(
  field: "formatId" | "certificateStatusId" | "subtypeId" | "conditionId",
  ids: readonly string[] | undefined,
  nullSentinel: string
): Record<string, unknown> | null {
  if (!ids || ids.length === 0) return null;
  const wantsNull = ids.includes(nullSentinel);
  const real = ids.filter((id) => id !== nullSentinel);
  if (!wantsNull) return { [field]: { in: real } };
  if (real.length === 0) return { [field]: null };
  return { OR: [{ [field]: null }, { [field]: { in: real } }] };
}

function buildItemWhere(
  collectionId: string,
  filters: ItemListFiltersPaginated,
  locationIds: string[] | null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): any {
  // Constraints on the linked stamp (issue membership, area membership, year) live under a
  // single `stamp` relation filter so they compose without clobbering each other.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stampWhere: any = {};
  if (filters.issueId) {
    // `NO_ISSUE` is a value on this axis, not the absence of the filter (#424): it is what an
    // issue group of copies belonging to no series addresses its own members with.
    stampWhere.issueMemberships =
      filters.issueId === NO_ISSUE ? { none: {} } : { some: { issueId: filters.issueId } };
  }
  if (filters.checklistId) {
    stampWhere.checklistEntries = { some: { checklistId: filters.checklistId } };
  }
  if (filters.areaIds && filters.areaIds.length > 0) {
    // `NO_AREA` is a value on this axis, as `NO_ISSUE` is on the issue one (#1401): the copies whose
    // stamp is filed nowhere, which the structure screen counts as its *No area* segment.
    stampWhere.stampAreaLinks = filters.areaIds.includes(NO_AREA)
      ? { none: {} }
      : { some: { collectionAreaId: { in: filters.areaIds } } };
  }
  if (filters.year !== undefined) {
    stampWhere.issuedYear = filters.year === "none" ? null : filters.year;
  } else if (filters.yearFrom !== undefined || filters.yearTo !== undefined) {
    // A span (#759). Written as one comparison object rather than two clauses so a caller giving
    // both bounds narrows the same key instead of the second spread silently replacing the first.
    stampWhere.issuedYear = {
      ...(filters.yearFrom !== undefined ? { gte: filters.yearFrom } : {}),
      ...(filters.yearTo !== undefined ? { lte: filters.yearTo } : {}),
    };
  }
  // Constraints that would otherwise collide on the same top-level key (several
  // `offerSetMemberships` filters, the search `OR`) are collected here and AND-ed.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const and: any[] = [];
  // A number written with the `#` (#2136) is the copy with that number and nothing else — it is how
  // the app writes a copy's number, so it is read as one. The other filters still apply beside it.
  const onlyItemNo = filters.search ? parseItemNoOnlySearch(filters.search) : null;
  if (onlyItemNo !== null) {
    and.push({ itemNo: onlyItemNo });
  } else if (filters.search) {
    const s = filters.search;
    // The fields the collector ticked beside the Copies list's box (#2238); absent is every one.
    const ticked = filters.searchFields ? new Set(filters.searchFields) : null;
    const on = (field: CopySearchField) => !ticked || ticked.has(field);
    // Contained in a field, or — typed in double quotes (#2545) — equal to it.
    const text = searchTextFilter(s, filters.searchExact);
    // Free text spans two levels — the linked stamp's identity and the copy's own filing
    // reference (#303) — so the OR sits on the item, not inside `stampWhere` (whose other
    // entries must stay AND-ed).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const or: any[] = [];
    // Every stamp the copy **carries** (#748; ADR-0044 §3), not only the one `Item.stampId` points
    // at: a carrier's stamps are a description of the piece and stay searchable, and a buyer — or
    // the collector — looking for the third number on a cover must find the cover. The leading
    // stamp's branches stay as they are: they are the same question about it, and reach a copy an
    // older build left with no entry at all.
    const carried: Prisma.StampWhereInput[] = [];
    // A name is also matched folded (#3274) — case, diacritics and punctuation aside, in the row's
    // own name or any of its translations — beside the plain match, never instead of it.
    if (on("stampName")) {
      const name: Prisma.StampWhereInput = { OR: nameSearchClauses(text, s, filters.searchExact) };
      or.push({ stamp: name });
      carried.push(name);
    }
    if (on("issueName")) {
      const issue: Prisma.StampWhereInput = {
        issueMemberships: { some: { issue: { OR: nameSearchClauses(text, s, filters.searchExact) } } },
      };
      or.push({ stamp: issue });
      carried.push(issue);
    }
    if (on("catalogNumber")) {
      // In the ticked catalogues only (#2529); a prefix typed with the number is read below.
      const catalog: Prisma.StampWhereInput = {
        catalogNumbers: {
          some: {
            number: text,
            ...catalogVendorWhere(null, filters.catalogScope),
          },
        },
      };
      or.push({ stamp: catalog });
      carried.push(catalog);
      // Prefixed catalog input (#146): match the parsed number (narrowed to a vendor
      // when one was recognized) so "Mi PL 200" resolves even though the raw text
      // isn't a substring of the stored "200".
      if (filters.catalogNumber) {
        const parsed: Prisma.StampWhereInput = {
          catalogNumbers: {
            some: {
              number: searchTextFilter(filters.catalogNumber, filters.searchExact),
              ...catalogVendorWhere(filters.catalogVendorId, filters.catalogScope),
            },
          },
        };
        or.push({ stamp: parsed });
        carried.push(parsed);
      }
    }
    if (on("locationRef")) or.push({ locationRef: text });
    // Internal copy number (#268): a bare numeric entry also looks up the copy by its own number,
    // `123` or `00123` from a label written while numbers were padded (#2096).
    // Added to the OR rather than replacing it — `200` is a plausible catalog number too.
    if (on("copyNumber")) {
      const itemNo = parseItemNoSearch(s);
      if (itemNo !== null) or.push({ itemNo });
    }
    if (carried.length > 0) or.push({ stamps: { some: { stamp: { OR: carried } } } });
    // Only *Copy number* ticked and text that is not a number: nothing can match, said outright
    // rather than left to how an empty `OR` happens to read.
    and.push(or.length > 0 ? { OR: or } : { id: { in: [] } });
  }
  if (filters.notOfferedPlatformId) {
    // "For sale, not yet offered on platform X" (#259): exclude copies already sitting in a
    // non-terminal offer on that platform…
    and.push({
      offerSetMemberships: {
        none: {
          offerSet: {
            offer: {
              platformId: filters.notOfferedPlatformId,
              state: { notIn: [...CLOSED_OFFER_STATES] },
            },
          },
        },
      },
    });
    // …and copies held by an offer in active bidding on *any* platform (#334). A bid commits
    // the copy to a pending sale, so listing it again elsewhere would risk double-selling —
    // the same availability principle that hides sold copies (#207).
    and.push({
      offerSetMemberships: {
        none: { offerSet: { offer: { state: "active", inActiveBidding: true } } },
      },
    });
    // …and copies that never arrived or arrived damaged: they are paid for but not in hand and
    // never will be, so they can't be listed. The in-flight states stay — a copy still on its
    // way is exactly what one plans a listing for.
    and.push({ deliveryState: { notIn: [...UNAVAILABLE_DELIVERY_STATES] } });
    // …and the copies the collector has decided are never listed there (#506). Every other clause
    // here says a copy *cannot* be listed yet; this one says the question has been answered.
    and.push({
      platformExclusions: { none: { platformId: filters.notOfferedPlatformId } },
    });
  }
  // On no open offer anywhere (#2338), the screen's own offers excepted.
  if (filters.notOnOpenOffer) {
    // A proposal's or a post's own lots are spelled with the null branch: `not` alone would leave out
    // every offer on no proposal, which is most of them.
    const own = filters.openOfferExcept;
    const except: Prisma.OfferWhereInput[] = [];
    if (own?.offerId) except.push({ id: { not: own.offerId } });
    if (own?.proposalId) {
      except.push({ OR: [{ proposalId: null }, { proposalId: { not: own.proposalId } }] });
    }
    if (own?.facebookPostId) {
      except.push({ OR: [{ facebookPostId: null }, { facebookPostId: { not: own.facebookPostId } }] });
    }
    and.push({
      offerSetMemberships: {
        none: {
          offerSet: {
            offer: {
              state: { notIn: [...CLOSED_OFFER_STATES] },
              ...(except.length > 0 ? { AND: except } : {}),
            },
          },
        },
      },
    });
  }
  // The review read (#506) — what was set aside on this platform, so it can be audited and undone.
  // Deliberately not paired with a disposition: this filter answers about the decision itself.
  if (filters.excludedPlatformId) {
    and.push({
      platformExclusions: { some: { platformId: filters.excludedPlatformId } },
    });
  }
  const formats = nullableIdWhere("formatId", filters.formatIds, "single");
  if (formats) and.push(formats);
  // One condition or several, one shape (#425): a single-entry `in` is what a duplicate group's
  // member read passes, so the axis has exactly one filter on it — and *No condition* matches the
  // pieces, which have none (#2383).
  const conditions = nullableIdWhere("conditionId", filters.conditionIds, NO_CONDITION);
  if (conditions) and.push(conditions);
  // For or against the pieces (#2383), on the AND list: it shares `conditionId` with the line above.
  if (filters.piece) and.push(pieceFilterWhere(filters.piece));
  const certificates = nullableIdWhere(
    "certificateStatusId",
    filters.certificateStatusIds,
    "none"
  );
  if (certificates) and.push(certificates);
  // The third null-bearing axis (#1002), and the one on the linked **stamp** rather than the copy —
  // so it is wrapped in `stamp`, and still goes into the AND list: its `OR` would collide with the
  // search's at the top level exactly as the two above would.
  const subtypes = nullableIdWhere("subtypeId", filters.subtypeIds, "none");
  if (subtypes) and.push({ stamp: subtypes });
  // The stamp's issue format (#2440), over the leading and the carried stamps, so its `OR` goes in
  // the AND list for the same reason as the line above.
  const issueFormats = issueFormatItemWhere(filters.issueFormatIds);
  if (issueFormats) and.push(issueFormats);
  // "No ref" (#421) is two stored values — null, and the empty string a cleared field can leave —
  // so it goes in the AND list rather than as a top-level `OR` the search would collide with.
  if (filters.locationRef === NO_LOCATION_REF) {
    and.push({ OR: [{ locationRef: null }, { locationRef: "" }] });
  }
  // The collector's own labels (#1182), on the **copy** rather than through `stamp` — the one axis
  // here that does not read the linked stamp. In the `and` list because under *all* the clause is
  // itself an `AND`, and because the search's `OR` is already here.
  const tags = tagFilterWhere(filters);
  if (tags) and.push(tags);
  // The copy's faults (#1557), in the AND list for the tags' reason: *no faults* beside real ones is
  // an `OR` of its own.
  const faults = faultFilterWhere(filters);
  if (faults) and.push(faults);
  // Variant to settle (#1651) — an `OR` of its own (a candidate set, or an umbrella stamp), so it
  // rides in the AND list rather than beside `stamp`.
  if (filters.variantToSettle !== undefined) {
    and.push(filters.variantToSettle ? VARIANT_TO_SETTLE : VARIANT_SETTLED);
  }
  if (filters.excludeCandidateSets) and.push(NO_CANDIDATES);
  // Waiting for the collector's review of what the agent API wrote (#2985).
  if (filters.toReview) and.push({ apiReviewAt: { not: null } });
  // **A copy whose candidates span variant trees is certainly none of them** (#1651, ADR-0065 §8),
  // so the filters naming a stamp, an issue or a checklist leave it out — its pointer is merely the
  // first candidate — and the `possible…` filters find it instead, as *possibly* this one.
  if (filters.stampId || (filters.stampIds && filters.stampIds.length > 0) || filters.issueId || filters.checklistId) {
    and.push(NOT_ACROSS_TREES);
  }
  if (filters.possibleStampId) {
    and.push(ACROSS_TREES, { candidates: { some: { stampId: filters.possibleStampId } } });
  }
  if (filters.possibleIssueId) {
    and.push(ACROSS_TREES, {
      candidates: {
        some: {
          stamp: {
            issueMemberships:
              filters.possibleIssueId === NO_ISSUE
                ? { none: {} }
                : { some: { issueId: filters.possibleIssueId } },
          },
        },
      },
    });
  }
  if (filters.attachableToLotId) {
    // Two branches rather than one `lotId: { not: … }`: a copy on no lot must pass, and an
    // inequality is not a reliable way to say that about a nullable column.
    and.push({
      OR: [
        { lotId: null },
        {
          AND: [
            { lotId: { not: filters.attachableToLotId } },
            { lot: { status: "open" } },
          ],
        },
      ],
    });
  }
  if (filters.holdingStates) {
    // An `OR` of the states asked for, into the AND list so it cannot collide with the search's.
    const branches: Prisma.ItemWhereInput[] = [];
    for (const state of filters.holdingStates) {
      if (state === "held") {
        branches.push({ saleLineItems: { none: {} }, ...NOT_TRADED_AWAY, disposedAt: null });
      } else if (state === "gone") {
        branches.push({ OR: [{ saleLineItems: { some: {} } }, TRADED_AWAY] });
      } else {
        branches.push({ disposedAt: { not: null } });
      }
    }
    and.push({ OR: branches });
  }

  return {
    collectionId,
    // One stamp or a set of them, **one clause** on the axis (#425's shape) — spread as two, the
    // second would silently overwrite the first.
    ...(filters.stampId
      ? { stampId: filters.stampId }
      : filters.stampIds && filters.stampIds.length > 0
        ? { stampId: { in: filters.stampIds } }
        : {}),
    ...(filters.ids ? { id: { in: filters.ids } } : {}),
    ...(filters.excludeIds && filters.excludeIds.length > 0
      ? { id: { notIn: filters.excludeIds } }
      : {}),
    ...(Object.keys(stampWhere).length > 0 ? { stamp: stampWhere } : {}),
    // The unfiled bucket is a value, not the absence of a filter (#421); a resolved subtree is the
    // ordinary case (#56/#385).
    ...(filters.locationId === NO_LOCATION
      ? { locationId: null }
      : locationIds
        ? { locationId: { in: locationIds } }
        : {}),
    ...(filters.locationRef && filters.locationRef !== NO_LOCATION_REF
      ? { locationRef: filters.locationRef }
      : {}),
    ...(filters.lotId ? { lotId: filters.lotId } : {}),
    ...(filters.deliveryStates && filters.deliveryStates.length > 0
      ? { deliveryState: { in: filters.deliveryStates } }
      : {}),
    ...(filters.excludeGone ? { saleLineItems: { none: {} }, ...NOT_TRADED_AWAY } : {}),
    // Disposed copies are hidden unless asked for (#395) — `disposedAt` doubles as the flag, so
    // this stays a plain `where` rather than a derived narrowing.
    ...(filters.includeDisposed || filters.holdingStates ? {} : { disposedAt: null }),
    // For or against the multi-stamp copies (#748). A flat `stampCount` clause like the counts', and
    // nothing else in this `where` touches that column, so it spreads without colliding.
    ...multiStampFilterWhere(filters.multiStamp),
    ...(filters.notInOfferId
      ? { offerSetMemberships: { none: { offerSet: { offerId: filters.notInOfferId } } } }
      : {}),
    ...(filters.inCollection !== undefined ? { inCollection: filters.inCollection } : {}),
    ...(filters.forTrade !== undefined ? { forTrade: filters.forTrade } : {}),
    // *No photos* and *With photos* (#2491) — one relation filter, so both set match nothing
    // rather than one silently overwriting the other.
    ...(filters.noPhotos || filters.withPhotos
      ? {
          photos: {
            ...(filters.noPhotos ? { none: {} } : {}),
            ...(filters.withPhotos ? { some: {} } : {}),
          },
        }
      : {}),
    // The not-offered-on-platform filter (#259) implies the for-sale disposition; its offer
    // exclusions live in `and` above. Merged with the explicit forSale toggle so both being
    // set is a no-op, not a clobbered constraint.
    ...(filters.notOfferedPlatformId
      ? { forSale: true }
      : filters.forSale !== undefined
        ? { forSale: filters.forSale }
        : {}),
    ...(and.length > 0 ? { AND: and } : {}),
  };
}

/** The ids of copies matching `baseWhere` whose catalog valuation is `unpriced` — no price
 * recorded for the copy's own condition × certificate (#229). "Unpriced" is derived (no column
 * carries it), so this valuates the whole matching set once; callers then narrow their read to
 * `id IN (…)`, keeping pagination/aggregation in SQL and the list, holdings total, and year
 * facets consistent under the "missing catalog value" filter. */
async function resolveValuationNarrowedIds(
  collectionId: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  baseWhere: any,
  keep: (valuation: CopyValuation) => boolean
): Promise<string[]> {
  const rows = await prisma.item.findMany({
    where: baseWhere,
    select: {
      id: true,
      stampId: true,
      conditionId: true,
      certificateStatusId: true,
      formatId: true,
      ...COPY_VALUATION_SELECT,
      stamp: { select: { parentId: true, canBeMainType: true, variants: { select: VARIANT_FLAG_SELECT } } },
    },
  });
  const valuationRows: ValuationRow[] = rows.map((row) => ({
    id: row.id,
    stampId: row.stampId,
    conditionId: row.conditionId,
    certificateStatusId: row.certificateStatusId,
    formatId: row.formatId,
    unknownVariant: isUnknownVariantCopy(row.stamp, row.asMainType),
    ...copyValuationOf(row),
  }));
  const valuations = await valuateItemRows(collectionId, valuationRows);
  return rows.filter((row) => keep(valuations.get(row.id)!)).map((row) => row.id);
}

/** Whether a copy's catalog valuation falls inside the band a caller asked for (#711). Pure, and a
 * function of the valuation alone, so the rule reads in one place: an **unpriced** copy is outside
 * every band — see {@link ItemListFiltersPaginated.catalogValueMin} — and so is one priced in a
 * currency with no rate to base, which is the same statement about a figure that cannot be
 * compared. `baseAmount` is the only figure a band could be stated against, every other one being
 * in a currency the caller never named. */
function valuationInBand(
  valuation: CopyValuation,
  min: number | undefined,
  max: number | undefined
): boolean {
  if (valuation.unpriced || valuation.baseAmount === null) return false;
  if (min !== undefined && valuation.baseAmount < min) return false;
  if (max !== undefined && valuation.baseAmount > max) return false;
  return true;
}

/** Wrap a base `where` with every filter that is **derived** rather than a column — the catalog
 * valuation (#229, #711), then how many times a stamp is held (#1932), then the issue's
 * completeness (#1884). Returns the base `where` untouched when none is set. Kept as one helper,
 * and called by every read, so the list, its counts, the holdings total, the facets and the groups
 * narrow identically.
 *
 * Completeness comes **last** because it is judged over the copies every other filter lets
 * through, the valuation band included — exactly the set the issue group header counts. *Held*
 * comes before it, so *Complete* and *More than once* together are the series held whole in
 * duplicate; and since a copy belongs to its stamp's issue, completeness keeps or drops a stack
 * whole and never changes the count *Held* judged. */
async function withDerivedFilters(
  collectionId: string,
  filters: ItemListFiltersPaginated,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  baseWhere: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  return withCompletenessFilter(
    collectionId,
    filters,
    await withHeldFilter(
      collectionId,
      filters,
      await withValuationFilter(
        collectionId,
        filters,
        await withGoalFilter(collectionId, filters, baseWhere)
      )
    )
  );
}

/**
 * The Goal filter's narrowing (#3128): of the copies `where` lets through, those of the stamps that
 * fill a position the filter keeps — in a format the goal collects there, for a goal collecting by
 * format (#3173). Returns `where` untouched when the filter is off.
 *
 * It comes **first** of the derived filters, being a narrowing by the copy's stamp like the area
 * and years it sits beside: *Held* and *Complete* are then judged over the goal's copies. A copy
 * whose candidates span variant trees is certainly none of them (#1651) and no goal reads it, so
 * it is left out as the filters naming a stamp leave it out.
 */
async function withGoalFilter(
  collectionId: string,
  filters: Pick<ItemListFiltersPaginated, "goal">,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  where: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  const goalWhere = await goalFilterCopyWhere(collectionId, filters.goal);
  if (!goalWhere) return where;
  return { AND: [where, goalWhere, NOT_ACROSS_TREES] };
}

/**
 * The *Held* filter's narrowing (#1932): of the copies `where` already lets through, those in a
 * stack of one (`once`) or of several (`several`). Returns `where` untouched when the filter is off.
 *
 * A stack is **what duplicate grouping counts**: the copies `where` lets through less the carriers
 * of several stamps (#748), keyed by `copyGroupKey` under the *Split by …* switches the list is
 * grouped with — so it keeps exactly the rows whose `×N` says so, and a carrier, in no stack, is
 * kept by neither value. Two adjustments keep that true where a read is not the list itself:
 * `heldScope` counts over the list's own filters when this read is narrower (a filing group's
 * members, the holdings total), and with the *Complete* filter on — which leaves out the copies
 * whose candidates span variant trees, filed under their first candidate's stack — the stacks are
 * counted without them too, or a stack would be judged at a size it is not shown at.
 */
async function withHeldFilter(
  collectionId: string,
  filters: ItemListFiltersPaginated,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  where: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  const filter = filters.held;
  if (!filter) return where;
  const axes = filters.heldAxes ?? DEFAULT_GROUP_AXES;
  const scope = filters.heldScope;
  const stackSelect = { id: true, stampId: true, conditionId: true, formatId: true, certificateStatusId: true };

  const countedWhere = scope
    ? await withValuationFilter(
        collectionId,
        scope,
        await withGoalFilter(
          collectionId,
          scope,
          buildItemWhere(collectionId, scope, await resolveLocationScope(collectionId, scope))
        )
      )
    : where;
  const counted = await prisma.item.findMany({
    where: {
      AND: [countedWhere, NOT_PIECE, ...((scope ?? filters).complete ? [NOT_ACROSS_TREES] : [])],
    },
    select: stackSelect,
  });
  const kept = heldStackKeys(counted, axes, filter);
  const rows = scope
    ? await prisma.item.findMany({ where: { AND: [where, NOT_PIECE] }, select: stackSelect })
    : counted;
  const ids = rows.flatMap((row) => (inHeldStack(row, axes, kept) ? [row.id] : []));
  return { AND: [where, { id: { in: ids } }] };
}

/** Wrap a base `where` so it also matches only copies whose **derived** catalog valuation answers
 * what the caller asked — missing a value (#229), or inside a band (#711). Returns the base `where`
 * untouched when neither filter is set.
 *
 * The two compose: asking for both is asking for the copies that are unpriced *and* in the band,
 * which is empty by {@link valuationInBand}'s own rule. That is the truthful answer to a
 * contradictory question rather than a refusal — the same thing `notOfferedPlatformId` beside a
 * `forSale: false` would give. */
async function withValuationFilter(
  collectionId: string,
  filters: ItemListFiltersPaginated,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  baseWhere: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  const banded = filters.catalogValueMin !== undefined || filters.catalogValueMax !== undefined;
  if (!filters.missingCatalogValue && !banded) return baseWhere;
  const ids = await resolveValuationNarrowedIds(
    collectionId,
    baseWhere,
    (valuation) =>
      // A copy the catalogue gives no price for (#1615) is not missing one — nothing to enter.
      (!filters.missingCatalogValue || isMissingCatalogPrice(valuation)) &&
      (!banded || valuationInBand(valuation, filters.catalogValueMin, filters.catalogValueMax))
  );
  return { AND: [baseWhere, { id: { in: ids } }] };
}

/** A trade a copy is marked by on the row — the promise that commits it or the departure that has
 *  already taken it. One shape for both, because what the collector is shown is the same sentence
 *  about the same partner, and only the tense differs. */
export interface ItemTradeMark {
  tradeId: string;
  tradeNo: number;
  partnerName: string;
}

/** The sale a copy left on (#2281), so a row that has gone can say where: the sale's number and the
 *  day it was sold, linking to it. At most one — `SaleLineItem.itemId` is unique. */
export interface ItemSaleMark {
  saleId: string;
  saleNo: number;
  /** The sale's date, `YYYY-MM-DD`. */
  soldAt: string;
}

/** A copy enriched with the display data the list screen needs: the linked stamp's
 * identity (catalog numbers, name, issued date, owning issue), condition and
 * certificate labels, disposition flags, and acquisition/purchase fields. */
/** Where a copy's images came from (#1188): the scan batch, and the card's own name at the moment
 * the list was read. `batchNo` rides along because a card need not be named and the number is what
 * the scans card leads with — {@link scanBatchName} is the one place that decides between them. The
 * tile rides along too (#1924): on a card of dozens, the card's name says which sheet to pull and
 * only the tile's number says where on it to look. */
export interface ItemScanOrigin {
  batchNo: number;
  /** The card's name (#587/#603), or null when it has none. */
  label: string | null;
  /** The tile itself (#1924) — what the marker links to, so the scans card can open on it. */
  tileId: string;
  /** The order whose scans the tile is on (#1924). Usually the one the copy is listed under, but a
   * copy attached to another order's lot keeps the card it was identified off, so the link goes
   * where the tile is rather than assuming. */
  tilePurchaseId: string;
  /** The tile's place on the card, zero-based — drawn as `tile N` through {@link scanTileNumber}, the
   * number the cut editor and identification give the same tile. Stable for as long as the link
   * exists: a batch holding a consumed tile refuses a re-cut, and deleting the batch deletes the
   * tile, which takes the whole marker with it rather than leaving a number pointing nowhere. */
  tilePosition: number;
}

/** One stamp a multi-stamp copy carries, as its row on the Copies list names it (#748). Only what a
 *  catalogue-number chip needs — the number, and the area and issue it is prefix-formatted against —
 *  plus the component's own quantity and format, which are part of what the piece *is*. */
export interface CarriedStamp {
  stampId: string;
  stampName: string | null;
  quantity: number;
  formatName: string | null;
  formatAbbreviation: string | null;
  catalogNumbers: { catalogVendorId: string; number: string }[];
  areaId: string | null;
  issueId: string | null;
  /** Every issue this stamp is filed in, `issueId`'s first — see {@link ItemListItem.issues}. */
  issues: ItemIssueRef[];
  /** The stamp's issue format (#2440); null is an ordinary stamp. */
  issueFormatId: string | null;
}

/** One issue a copy's stamp is filed in, as a row menu names it (#1382). */
export interface ItemIssueRef {
  id: string;
  name: string | null;
  year: number | null;
}

export interface ItemListItem {
  id: string;
  /** Internal copy number (#268): per-collection, assigned on creation, never editable.
   *  Rendered through `formatItemNo` (`#123`). */
  itemNo: number;
  /** The *to review* marker (#2551): the agent API added this copy to its lot, or corrected it,
   *  and the collector has not confirmed it yet. Null when there is nothing to review. */
  apiReview: ApiReviewMark | null;
  stampId: string;
  stampName: string | null;
  /** True when the copy links to a base stamp (parentId === null) that has variants,
   * i.e. the specific variant is unknown (ADR-0007 §2). */
  unknownVariant: boolean;
  /** True when the copy is filed as the **main type** of an umbrella that can also be one (#2873) —
   *  which is why it is no unknown variant. */
  mainType: boolean;
  /** The linked stamp's subtype for display (#340), or null for a base stamp. */
  subtype: SubtypeLabel | null;
  /** True when the copy has at least one `ItemVariantHistory` entry (has been refined). */
  hasHistory: boolean;
  /** True when the copy has left on a sale line (#166). Sold copies are hidden by default and only
   * appear when *Include sold* is on (#207), which is exactly when the row needs to say so (#393).
   * Soldness stays outside `isHeld` (#394) — it has its own mechanism at every reader. */
  sold: boolean;
  /** The sale it left on (#2281), or null — what `sold` says, with where. */
  soldIn: ItemSaleMark | null;
  /** Every open offer the copy is in (#2337), whatever the platform — the row's chip. */
  openOffers: ItemOpenOffer[];
  issuedDay: number | null;
  issuedMonth: number | null;
  issuedYear: number | null;
  /** The stamp's issue format (#2440); null is an ordinary stamp. A several-stamp piece's carried
   *  stamps carry their own on {@link carriedStamps}. */
  issueFormatId: string | null;
  catalogNumbers: { catalogVendorId: string; number: string }[];
  /** The stamp's Colnect Marketplace item-ID (#247), or null when unset — shown as a
   *  link to its Colnect page next to the catalog numbers (#290). */
  colnectId: string | null;
  /** Area the stamp is primarily linked to, used to resolve catalog-vendor display. */
  areaId: string | null;
  issueId: string | null;
  issueName: string | null;
  issueYear: number | null;
  /** **Every** issue the copy's stamp is filed in (#1382), in the order `issueId` is picked from, so
   *  the first entry is always the issue above. Membership is many-to-many, and the fields above
   *  report one issue because a row is *listed under* one; a menu that opens an issue's page offers
   *  each of them instead of silently choosing. Empty for a stamp filed in no issue, and for a
   *  multi-stamp copy read `carriedStamps[].issues` instead. */
  issues: ItemIssueRef[];
  /** Null for a piece, which has no condition (#2383); its state is its franking and its faults. */
  conditionId: string | null;
  conditionName: string | null;
  conditionAbbreviation: string | null;
  certificateStatusId: string | null;
  certificateStatusName: string | null;
  /** The form the copy's stamp was issued in (#2439) — souvenir sheet, booklet pane… — or null for
   *  an ordinary stamp. The stamp's, never the copy's: {@link formatId} is the copy's own. */
  issueFormat: StampIssueFormatLabel | null;
  /** Physical format; null = single. A multiple is one row, never N single rows. */
  formatId: string | null;
  formatName: string | null;
  formatAbbreviation: string | null;
  inCollection: boolean;
  forSale: boolean;
  forTrade: boolean;
  /** *Keep this one* (ADR-0087 §9): the collecting goals never propose replacing this copy and
   *  never list it under *To certify*. Set from the copy's page, its form and the goals' hints. */
  keepThisOne: boolean;
  /** Platforms this copy is never to be listed on (#506) — the collector's own decision, not a
   * property of the goods. Ids only: the row resolves the names from the collection's contacts,
   * exactly as it resolves locations. */
  excludedPlatformIds: string[];
  /** The **agreed** trade this copy is promised in (#639), or null. Not a stored flag: it is read
   * off the trade, the same way `sold` is read off the sale line, so there is only ever one place
   * for it to be wrong. A trade still being prepared or shared is deliberately absent — that is a
   * negotiation, and it reserves nothing. */
  promisedTo: ItemTradeMark | null;
  /** The **closed** trade this copy went out on (#644), or null. A copy carrying one has left the
   *  collection: no sale, no proceeds, no disposal reason — the give line of a closed trade is the
   *  record, and every held read is narrowed by the same relation this is drawn from. */
  tradedAway: ItemTradeMark | null;
  /** Acquisition link: the `PurchaseLot` this copy came from (ADR-0009), or null. */
  lotId: string | null;
  /** Owning lot's lifecycle status (`open | closed`), or null when the copy has no lot.
   * Feeds `resolveCostBasis` so a null cost-basis on an open lot reads as **pending**
   * rather than "no cost" (#123). */
  lotStatus: string | null;
  /** Whether the owning lot carries a value to split, or null when the copy has no lot. `false`
   *  on an opening balance's lot without an opening value, whose copies' cost is *not applicable*
   *  rather than pending (#1323). */
  lotValued: boolean | null;
  /** Whether the owning lot is on an opening balance (#1324): the copy's cost basis is then an
   *  opening value, summed apart from what purchases cost. False when the copy has no lot. */
  openingBalance: boolean;
  /** The purchase order the owning lot belongs to (#387), or null when the copy has no lot.
   * `label` is what the row menu names it by — supplier + date, the same pair the purchases
   * list leads with — so "Go to purchase" says *which* purchase before it navigates. */
  purchase: { id: string; label: string } | null;
  /** Physical delivery axis (ADR-0009 §5): in_transit | delivered | not_delivered | damaged. */
  deliveryState: string;
  /** Disposal axis (#394): when this copy stopped being held, or null while it still is. */
  disposedAt: Date | null;
  /** Why it stopped being held: lost | damaged | other, or null. */
  disposalReason: string | null;
  /** Free-text detail on the disposal; required when the reason is `other`. */
  disposalNote: string | null;
  /** Base-currency cost-basis snapshot (ADR-0009), or null when pending. */
  costBasis: string | null;
  /** While the cost basis is **pending**, what this copy is estimated to cost (#1696): its share of
   *  the open lot's pool by catalogue value, base currency, 2 dp — the figure its purchase order
   *  shows. Never a cost basis, and never added into a total. Null when the copy is not pending, or
   *  when `costEstimateGap` says why there is no estimate. */
  costEstimate: string | null;
  /** Why a pending copy has no estimate, or null. */
  costEstimateGap: CostEstimateGap | null;
  notes: string | null;
  /** Assignable storage location this copy is filed in (#56), or null. The display
   * name/path is resolved client-side from the collection's locations list. */
  locationId: string | null;
  /** Free-text identifier within the location (e.g. `A234`), or null. */
  locationRef: string | null;
  createdAt: Date;
  /** The collector's own labels on this copy (#152/#1181), in the dictionary's own alphabetical
   * order. Empty is the normal case. **Nothing is inherited**: a tag on this copy's stamp — or on
   * any of the stamps a multi-stamp copy carries (ADR-0044) — is not reported here. */
  tags: TagSummary[];
  /** What is wrong with this piece (#1557), in the fault dictionary's own order. Empty is the
   * normal case. The copy's own, like its tags. */
  faults: FaultSummary[];
  /** How much this copy's faults take off its value (#1560) — a whole percentage, or null for none.
   *  Already applied to {@link value}; carried for the copy dialog that edits it and for the market
   *  total, which lowers a key's median by it. */
  faultReductionPercent: number | null;
  /** The modifier on this copy's catalogue value (#2357), or null for none. Already applied to
   *  {@link value} (whose `valueModifier` says so); carried for the copy dialog that edits it. */
  valueModifier: ValueModifier | null;
  /** How the piece was franked and posted (#2359) — read only once the copy is a piece; carried for
   *  the copy dialog that edits it. */
  franking: Franking;
  /** The copy's own valuation method (#2359), or null to follow its area; for the copy dialog. */
  valuationMethod: ValuationMethod | null;
  /** Attached photos (#112), ordered front, back, then extras by sortOrder. Metadata only —
   * the collection-scoped serving route addresses variant bytes by photo id. */
  photos: PhotoSummary[];
  /** The card scan this copy was identified from (#1188), or **null** when it came from anywhere
   * else — entered by hand, or attached to the lot already made. Read through the `ScanTile` that
   * was consumed into it (#567), so a copy that merely took a tile's *photographs* names that
   * tile's card too: the picture on the row did come off that sheet.
   *
   * The **current** name, never a snapshot: renaming a card renames it here next time the list is
   * read, because this is a label on the sheet rather than a record of what it was called when the
   * piece was identified. */
  scan: ItemScanOrigin | null;
  /** Catalog valuation of this copy (ADR-0007 §7). Uncertain for unknown variants. */
  value: CopyValuation;
  /** More than one catalogue position on one indivisible piece, so a copy of none of them (#745) —
   *  read off `stampCount` through `isMultiStampCount`, the same test the copy's own screen chips on,
   *  so the row and the page cannot disagree about which pieces are carriers (#748). */
  multiStamp: boolean;
  /** Every stamp the piece carries, in the collector's order (`sortOrder`), for a multi-stamp copy;
   *  **empty** for any other. The row names them all rather than hiding them behind a count (#748),
   *  and an ordinary copy's one stamp is already the row's own identity. */
  carriedStamps: CarriedStamp[];
  /** The stamps the copy **might be** (#1651, ADR-0065), in catalogue order — **empty** for an
   *  ordinary copy. With a set, `stampId` is only its pointer: the shared variant ancestor, or across
   *  trees the first candidate, and never read as the copy's identity. */
  candidates: CandidateStamp[];
  /** How many variant trees {@link candidates} span — 0 without a set, 2+ when the copy counts
   *  towards no completeness until it is settled. */
  candidateTrees: number;
  /** Which variant this copy is has still to be settled (#1651): it points at an unknown-variant
   *  umbrella, or carries a candidate set. What *Identify variant* is offered on. */
  variantToSettle: boolean;
}

/** One stamp of a copy's candidate set (#1651), labelled as a carried stamp is. */
export interface CandidateStamp {
  stampId: string;
  stampName: string | null;
  catalogNumbers: { catalogVendorId: string; number: string }[];
  areaId: string | null;
  issueId: string | null;
}

export interface PaginatedItemsResult {
  items: ItemListItem[];
  nextCursor: string | null;
}

/** Prisma select producing every field {@link toItemListItem} needs to build an
 * `ItemListItem`. Shared by the Copies list and the lot-intake reads (#172) so every
 * screen enriches copies identically. */
const ITEM_LIST_SELECT = {
  id: true,
  itemNo: true,
  // The *to review* marker (#2551).
  apiReviewAt: true,
  apiReviewCreated: true,
  apiReviewFields: true,
  stampId: true,
  // How many variant trees the copy's candidate set spans (#1651) — 0 for none.
  candidateTrees: true,
  inCollection: true,
  forSale: true,
  forTrade: true,
  keepThisOne: true,
  lotId: true,
  lot: {
    select: {
      status: true,
      // Whether the lot carries a value to split (#1323) — null only on an opening balance.
      price: true,
      // The owning order, for the copy's "Go to purchase" action (#387).
      purchase: {
        select: {
          id: true,
          kind: true,
          title: true,
          purchasedAt: true,
          contact: { select: { name: true } },
        },
      },
    },
  },
  deliveryState: true,
  disposedAt: true,
  disposalReason: true,
  disposalNote: true,
  costBasis: true,
  notes: true,
  locationId: true,
  locationRef: true,
  createdAt: true,
  // `variantHistory` drives the "refined" marker; `saleLineItems` is the copy's soldness (#393) —
  // the very relation `excludeGone` filters on (#207), so the chip and the filter cannot disagree.
  _count: { select: { variantHistory: true, saleLineItems: true } },
  // …and which sale (#2281), so a sold row names it. One at most: the copy is unique on the relation.
  saleLineItems: {
    take: 1,
    select: { saleLine: { select: { sale: { select: { id: true, saleNo: true, soldAt: true } } } } },
  },
  // The platforms this copy is kept off (#506) — the same relation the *not offered on X* filter
  // narrows by, so the row's chip and the worklist can never disagree.
  platformExclusions: { select: { platformId: true } },
  // The agreed trade that has promised this copy away (#639), if any. Read here rather than looked
  // up per screen because a commitment is a fact about the **copy** — a flag shown on a list is
  // shown on the thing's own screen too, from the same source — and because the reservation gate
  // refuses on exactly this relation, so the chip and the refusal cannot come to disagree. At most
  // one: `@@unique([tradeId, itemId])` stops one trade naming a copy twice, and the gate stops a
  // second agreed trade naming it at all.
  // …and the closed one that has taken it away (#644), read through the same relation for the same
  // reason: the exit is not written on the copy, so the chip and the guard that hides the copy from
  // every held read are the same fact asked twice. Two, because a copy could in principle carry both
  // an agreed promise and a closed departure; which is which is judged below rather than by order.
  tradeLines: {
    // Narrowed to the lines that still hold the copy, so at most two rows can match — one agreed
    // promise and one closed departure — and neither can be crowded out by lines withdrawn from
    // older trades, which say nothing about where this copy is.
    where: {
      side: "give",
      trade: { status: { in: ["agreed", "closed"] } },
      fulfillment: { in: [...COMMITTING_FULFILLMENTS] },
    },
    take: 2,
    select: {
      fulfillment: true,
      trade: {
        select: {
          id: true,
          tradeNo: true,
          status: true,
          partner: { select: { name: true } },
        },
      },
    },
  },
  photos: { select: { id: true, role: true, title: true, sortOrder: true } },
  // The open offers it is in (#2337) — the row's chip. Open is the complement of sold and withdrawn,
  // so a Preparing offer counts.
  offerSetMemberships: {
    where: { offerSet: { offer: { state: { in: [...OPEN_OFFER_STATES] } } } },
    select: {
      offerSet: {
        select: {
          offer: {
            select: {
              id: true,
              offerNo: true,
              state: true,
              proposalId: true,
              facebookPostId: true,
              platform: { select: { name: true } },
            },
          },
        },
      },
    },
  },
  // The card scan this copy was identified from (#1188). At most one is read: a copy is made from
  // one tile, and the pathological case of two tiles pointing at it (a second tile handing an
  // existing copy its photographs) still came off *a* card, so the earliest is the answer rather
  // than a list. The name lives on the sheet, written to both sides of a batch, so `front ?? back`
  // always finds it and a back-only tile (`frontSheetId` null) is not the exception it looks like.
  scanTiles: {
    orderBy: { createdAt: "asc" },
    take: 1,
    select: {
      id: true,
      purchaseId: true,
      batchNo: true,
      position: true,
      frontSheet: { select: { label: true } },
      backSheet: { select: { label: true } },
    },
  },
  // The collector's own labels on this very copy (#1181) — never the stamp's. Two columns on a
  // handful of rows, so they ride on the row rather than through a batch loader, exactly as the
  // stamp and issue reads carry theirs.
  tags: TAG_SUMMARY_SELECT,
  // Its faults (#1557), riding on the row for the tags' reason.
  faults: FAULT_SUMMARY_SELECT,
  condition: { select: { id: true, name: true, abbreviation: true } },
  certificateStatus: { select: { id: true, name: true } },
  format: { select: { id: true, name: true, abbreviation: true } },
  // Whether the piece is a carrier, and what it carries (#748). Read for every row because a select
  // cannot be conditional on the row it selects; an ordinary copy has exactly one entry, so the cost
  // is one narrow row each, and the mapping below drops it again.
  // …and whether it is a piece valued by its method (#2359), `stampCount` included, and what the
  // copy's faults take off its value (#1560).
  ...COPY_VALUATION_SELECT,
  // The candidate set (#1651), labelled, in catalogue order. Replaces the bare ids the valuation
  // select spreads above; an ordinary copy has none, so the cost is nothing.
  candidates: {
    orderBy: [{ stamp: { primaryCatalogSortKey: { sort: "asc", nulls: "last" } } }, { stampId: "asc" }],
    select: {
      stampId: true,
      stamp: {
        select: {
          name: true,
          catalogNumbers: { select: { catalogVendorId: true, number: true } },
          stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
          issueMemberships: { ...FIRST_ISSUE_MEMBERSHIP, select: { issue: { select: { id: true } } } },
        },
      },
    },
  },
  stamps: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      stampId: true,
      quantity: true,
      format: { select: { name: true, abbreviation: true } },
      stamp: {
        select: {
          name: true,
          // The carried stamp's issue format (#2440), for a filter run over rows already read.
          issueFormatId: true,
          catalogNumbers: { select: { catalogVendorId: true, number: true } },
          stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
          // Every membership rather than the first (#1382), for the row menu's issue entries; the
          // first is still the one `issueId` reports.
          issueMemberships: {
            orderBy: FIRST_ISSUE_MEMBERSHIP.orderBy,
            select: { issue: { select: { id: true, name: true, year: true } } },
          },
        },
      },
    },
  },
  stamp: {
    select: {
      parentId: true,
      name: true,
      issuedDay: true,
      issuedMonth: true,
      issuedYear: true,
      catalogNumbers: { select: { catalogVendorId: true, number: true } },
      colnectId: true,
      stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
      canBeMainType: true, variants: { select: VARIANT_FLAG_SELECT },
      // The copy's own stamp's subtype, for the row's chip (#340).
      subtype: { select: { name: true, isDefault: true } },
      // The stamp's issue format (#2439), which the packing list can print (#2444).
      ...STAMP_ISSUE_FORMAT_DISPLAY_SELECT,
      // Its issue format (#2440), for a filter run over rows already read.
      issueFormatId: true,
      // Every membership rather than the first (#1382): the row is still listed under the first, and
      // the rest are what the row menu offers beside it. A stamp is filed in one issue far more
      // often than in two, so this is the same one narrow row almost always.
      issueMemberships: {
        orderBy: FIRST_ISSUE_MEMBERSHIP.orderBy,
        select: { issue: { select: { id: true, name: true, year: true } } },
      },
    },
  },
} satisfies Prisma.ItemSelect;

type ItemListRow = Prisma.ItemGetPayload<{ select: typeof ITEM_LIST_SELECT }>;

/** The valuation input for one enriched copy row — its stamp/condition/certificate/format plus
 * the unknown-variant flag — as consumed by {@link valuateItemRows}. */
function valuationInputFromRow(row: ItemListRow): ValuationRow {
  return {
    id: row.id,
    stampId: row.stampId,
    conditionId: row.condition?.id ?? null,
    certificateStatusId: row.certificateStatus?.id ?? null,
    formatId: row.format?.id ?? null,
    unknownVariant: isUnknownVariantCopy(row.stamp, row.asMainType),
    ...copyValuationOf(row),
  };
}

/** The trade a copy is marked by, at one status: **agreed** is the promise that commits it (#639),
 *  **closed** is the departure that has already taken it (#644). One relation, two questions, and a
 *  withdrawn line answers neither — it promises nothing and it took nothing. Both judgements come
 *  from `trade-realisation-rules.ts`, the same pair the guards that hide the copy read. */
function tradeMark(row: ItemListRow, tense: "promised" | "left"): ItemTradeMark | null {
  const judge = tense === "left" ? hasLeftInTrade : isPromisedInTrade;
  const line = row.tradeLines.find(
    (l) =>
      isTradeStatus(l.trade.status) &&
      judge(l.trade.status, readTradeFulfillment(l.fulfillment))
  );
  if (!line) return null;
  return {
    tradeId: line.trade.id,
    tradeNo: line.trade.tradeNo,
    partnerName: line.trade.partner.name,
  };
}

function saleMark(row: ItemListRow): ItemSaleMark | null {
  const sale = row.saleLineItems[0]?.saleLine.sale;
  if (!sale) return null;
  return { saleId: sale.id, saleNo: sale.saleNo, soldAt: sale.soldAt.toISOString().slice(0, 10) };
}

/** The open offers a copy is in (#2337), one entry per offer — a copy in two sets of one offer is in
 *  that offer once. */
function openOffersOf(row: ItemListRow): ItemOpenOffer[] {
  const byId = new Map<string, ItemOpenOffer>();
  for (const { offerSet } of row.offerSetMemberships) {
    const offer = offerSet.offer;
    if (byId.has(offer.id) || !isOfferState(offer.state)) continue;
    byId.set(offer.id, {
      offerId: offer.id,
      offerNo: offer.offerNo,
      platformName: offer.platform.name,
      state: offer.state,
      proposalId: offer.proposalId,
      facebookPostId: offer.facebookPostId,
    });
  }
  return [...byId.values()];
}

/** Map an enriched copy row plus its resolved catalog valuation into the list-item shape. */
function toItemListItem(row: ItemListRow, valuation: CopyValuation): ItemListItem {
  const firstIssue = row.stamp.issueMemberships[0]?.issue ?? null;
  const primaryLink = row.stamp.stampAreaLinks.find((l) => l.isPrimary);
  const areaId =
    primaryLink?.collectionAreaId ?? row.stamp.stampAreaLinks[0]?.collectionAreaId ?? null;
  return {
    id: row.id,
    itemNo: row.itemNo,
    apiReview: readCopyApiReview(row),
    stampId: row.stampId,
    stampName: row.stamp.name,
    unknownVariant: isUnknownVariantCopy(row.stamp, row.asMainType),
    mainType: isUnknownVariantStamp(row.stamp) && isMainTypeCopy(row.stamp, row.asMainType),
    subtype: subtypeLabel(row.stamp),
    hasHistory: row._count.variantHistory > 0,
    sold: row._count.saleLineItems > 0,
    soldIn: saleMark(row),
    openOffers: openOffersOf(row),
    issuedDay: row.stamp.issuedDay,
    issuedMonth: row.stamp.issuedMonth,
    issuedYear: row.stamp.issuedYear,
    issueFormatId: row.stamp.issueFormatId,
    catalogNumbers: row.stamp.catalogNumbers,
    colnectId: row.stamp.colnectId,
    areaId,
    issueId: firstIssue?.id ?? null,
    issueName: firstIssue?.name ?? null,
    issueYear: firstIssue?.year ?? null,
    issues: row.stamp.issueMemberships.map((m) => m.issue),
    conditionId: row.condition?.id ?? null,
    conditionName: row.condition?.name ?? null,
    conditionAbbreviation: row.condition?.abbreviation ?? null,
    certificateStatusId: row.certificateStatus?.id ?? null,
    certificateStatusName: row.certificateStatus?.name ?? null,
    issueFormat: stampIssueFormatLabel(row.stamp),
    formatId: row.format?.id ?? null,
    formatName: row.format?.name ?? null,
    formatAbbreviation: row.format?.abbreviation ?? null,
    inCollection: row.inCollection,
    forSale: row.forSale,
    forTrade: row.forTrade,
    keepThisOne: row.keepThisOne,
    excludedPlatformIds: row.platformExclusions.map((e) => e.platformId),
    promisedTo: tradeMark(row, "promised"),
    // The third exit path (#644), read off the very line that hides this copy from every held count
    // — so *Traded away* on the row and *not in the collection any more* in the arithmetic are one
    // fact, never two that can drift.
    tradedAway: tradeMark(row, "left"),
    lotId: row.lotId,
    ...lotCostInputs(row.lot),
    openingBalance: lotIsOpeningBalance(row.lot),
    purchase: row.lot?.purchase
      ? { id: row.lot.purchase.id, label: purchaseLabel(row.lot.purchase) }
      : null,
    deliveryState: row.deliveryState,
    disposedAt: row.disposedAt,
    disposalReason: row.disposalReason,
    disposalNote: row.disposalNote,
    costBasis: row.costBasis == null ? null : row.costBasis.toString(),
    // Filled in by `withCostEstimates`, which reads each open lot whole (#1696).
    costEstimate: null,
    costEstimateGap: null,
    notes: row.notes,
    locationId: row.locationId,
    locationRef: row.locationRef,
    createdAt: row.createdAt,
    tags: orderTagSummaries(row.tags),
    faults: orderFaultSummaries(row.faults),
    faultReductionPercent: row.faultReductionPercent,
    valueModifier: valueModifierOf(row),
    franking: isFranking(row.franking) ? row.franking : DEFAULT_FRANKING,
    valuationMethod: isValuationMethod(row.valuationMethod) ? row.valuationMethod : null,
    photos: row.photos
      .map((p) => ({
        id: p.id,
        role: (p.role === "front" || p.role === "back" ? p.role : null) as
          | "front"
          | "back"
          | null,
        title: p.title,
        sortOrder: p.sortOrder,
      }))
      .sort(sortPhotos),
    scan: scanOriginOf(row),
    value: valuation,
    multiStamp: isMultiStampCount(row.stampCount),
    carriedStamps: isMultiStampCount(row.stampCount) ? row.stamps.map(carriedStampOf) : [],
    candidates: row.candidates.length > 1 ? row.candidates.map(candidateStampOf) : [],
    candidateTrees: row.candidateTrees,
    variantToSettle: isUnknownVariantCopy(row.stamp, row.asMainType) || row.candidates.length > 1,
  };
}

/** One entry of a carrier, in the shape its row names it by (#748). The area is the stamp's primary
 *  one, falling back to its first, exactly as the copy's own `areaId` is resolved above. */
function carriedStampOf(entry: ItemListRow["stamps"][number]): CarriedStamp {
  const links = entry.stamp.stampAreaLinks;
  return {
    stampId: entry.stampId,
    stampName: entry.stamp.name,
    quantity: entry.quantity,
    formatName: entry.format?.name ?? null,
    formatAbbreviation: entry.format?.abbreviation ?? null,
    catalogNumbers: entry.stamp.catalogNumbers,
    areaId: (links.find((l) => l.isPrimary) ?? links[0])?.collectionAreaId ?? null,
    issueId: entry.stamp.issueMemberships[0]?.issue.id ?? null,
    issues: entry.stamp.issueMemberships.map((m) => m.issue),
    issueFormatId: entry.stamp.issueFormatId,
  };
}

function candidateStampOf(entry: ItemListRow["candidates"][number]): CandidateStamp {
  const links = entry.stamp.stampAreaLinks;
  return {
    stampId: entry.stampId,
    stampName: entry.stamp.name,
    catalogNumbers: entry.stamp.catalogNumbers,
    areaId: (links.find((l) => l.isPrimary) ?? links[0])?.collectionAreaId ?? null,
    issueId: entry.stamp.issueMemberships[0]?.issue.id ?? null,
  };
}

/** The card a copy was identified from (#1188), or null when no tile ever pointed at it. */
function scanOriginOf(row: ItemListRow): ItemScanOrigin | null {
  const tile = row.scanTiles[0];
  if (!tile) return null;
  return {
    batchNo: tile.batchNo,
    label: tile.frontSheet?.label ?? tile.backSheet?.label ?? null,
    tileId: tile.id,
    tilePurchaseId: tile.purchaseId,
    tilePosition: tile.position,
  };
}

/**
 * Valuate a set of enriched copy rows and map them to list items, preserving row order.
 *
 * The one funnel every copies view goes through — the Copies list, a purchase order's intake, the
 * lot and group readers. Scoped to the rows handed in.
 */
async function enrichItemRows(
  collectionId: string,
  rows: ItemListRow[]
): Promise<ItemListItem[]> {
  const valuations = await valuateItemRows(collectionId, rows.map(valuationInputFromRow));
  return rows.map((row) => toItemListItem(row, valuations.get(row.id)!));
}

/** A copy as the live cost estimate weighs it (#172, #1696). */
function estimateCopyOf(item: ItemListItem): EstimateCopy {
  return { deliveryState: item.deliveryState, weight: item.value.baseAmount };
}

/** The pending copies' estimates over copies **already valued** — every copy of each lot behind
 * them (#1881). The intake summaries' own read: they have just valued the whole order or lot, so
 * only the lots' money is read on top. */
function estimatesOfWholeLots(
  collectionId: string,
  items: ItemListItem[],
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

/** The pending copies' estimated cost (#1696), on the readers that show a copy's cost basis outside
 * its purchase order — the copy's page, the copies list, and every picker drawn from it. The intake
 * reads leave it out: the purchase order works the same figure out on the screen from its own lot
 * summary, and reading every open lot whole again inside that summary would value it twice. */
async function withCostEstimates(
  collectionId: string,
  items: ItemListItem[]
): Promise<ItemListItem[]> {
  const estimates = await loadCostEstimates(collectionId, items);
  if (estimates.size === 0) return items;
  return items.map((item) => {
    const estimate = estimates.get(item.id);
    if (!estimate) return item;
    return {
      ...item,
      costEstimate: estimate.amount != null ? estimate.amount.toFixed(2) : null,
      costEstimateGap: estimate.gap,
    };
  });
}

/** Paginated, enriched copy list for the Copies screen. Filters by disposition flags,
 * condition, and certificate status; sorts by any key of `copy-list-sort.ts` (#2300); offset-paginated
 * to feed the shared infinite-scroll primitive (mirrors `listStampsPaginated`). */
/**
 * Which copies match these filters — **ids only, nothing enriched** (#637).
 *
 * The same `where` the list read builds, run for its ids. It exists because a caller that has to
 * *arrange* a set before paging it needs to know the whole matching set first, and enriching two
 * thousand copies to find out which fifty go on the page is the cost the trade screen's two columns
 * would otherwise pay on every scroll. Ordering is `createdAt`, so a caller that does not rearrange
 * gets the list's own order.
 */
/**
 * The **exact** `where` {@link listItemsPaginated} reads over, for a caller assembling a query of
 * its own against the same scope (#759).
 *
 * The bulk-lot builder's candidate pool is `notOfferedPlatformId` plus the structural axes, and its
 * summary is a second read over the same set — the idiom {@link getHoldingsValuation} already shares
 * with the list so that a list and its total can never disagree about which copies they are about.
 * Exported rather than reimplemented because the availability question alone is four clauses (#259,
 * #334, the in-hand states, #506) and a second copy of them would drift the day one of them changes.
 *
 * Ownership is the caller's to assert, as it is on {@link getHoldingsValuationForItems}: this
 * builds a `where`, it does not run one. The location subtree and the derived "unpriced" narrowing
 * are resolved here, so a caller cannot forget either.
 */
export async function buildItemFilterWhere(
  collectionId: string,
  filters: ItemListFiltersPaginated = {}
): Promise<Prisma.ItemWhereInput> {
  const locationIds = await resolveLocationScope(collectionId, filters);
  return (await withDerivedFilters(
    collectionId,
    filters,
    buildItemWhere(collectionId, filters, locationIds)
  )) as Prisma.ItemWhereInput;
}

export async function filterItemIds(
  ownerId: string,
  collectionId: string,
  filters: ItemListFiltersPaginated = {}
): Promise<string[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const locationIds = await resolveLocationScope(collectionId, filters);
  const where = await withDerivedFilters(
    collectionId,
    filters,
    buildItemWhere(collectionId, filters, locationIds)
  );
  const rows = await prisma.item.findMany({
    where,
    orderBy: [{ createdAt: filters.sortDir ?? "asc" }],
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/**
 * **Every copy matching the filters that the Copies list's select-all would tick** (#2538), as ids
 * in list order — what the selection bar counts when it offers *Select all N copies matching the
 * filters*, and what taking the offer selects.
 *
 * The rule for which copies is pure, in `select-all.ts`; this reads what it needs. A copy still
 * held is one a box is offered for (#682). Under duplicate grouping (`axes` set) the stacks and the
 * pieces are read apart through {@link NOT_PIECE} / {@link PIECE}, exactly as the groups and their
 * bucket are counted, so an outlier the group's own box leaves out stays out here too (#398). Read
 * light — the grouping fields only — because the bar asks before anything is taken; the rows
 * themselves are read once the collector takes the offer.
 */
export async function listSelectableItemIds(
  ownerId: string,
  collectionId: string,
  filters: ItemListFiltersPaginated = {},
  axes: CopyGroupAxes | null = null
): Promise<string[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const where = await buildItemFilterWhere(collectionId, filters);
  const read = (narrow: Prisma.ItemWhereInput | null) =>
    prisma.item.findMany({
      where: narrow ? { AND: [where, narrow] } : where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        stampId: true,
        conditionId: true,
        formatId: true,
        certificateStatusId: true,
        disposedAt: true,
      },
    });
  const candidates = (rows: Awaited<ReturnType<typeof read>>): SelectableCandidate[] =>
    rows.map(({ disposedAt, ...row }) => ({ ...row, held: disposedAt == null }));
  if (!axes) return selectableMatchingIds(candidates(await read(null)), [], null);
  const [stacks, pieces] = await Promise.all([read(NOT_PIECE), read(PIECE)]);
  return selectableMatchingIds(candidates(stacks), candidates(pieces), axes);
}

/** The fields of a copy's list row that a picker searches, facets and sorts by (#2179) — read
 * without enriching anything, so a picker can order its whole matching set and enrich only the page
 * it draws. Each field is resolved exactly as {@link toItemListItem} resolves it: the area is the
 * stamp's primary link, else its first; the issue is its first membership. Ownership is the
 * caller's, as on {@link buildItemFilterWhere}, whose `where` this is meant to run. */
export interface ItemListKeys {
  id: string;
  itemNo: number;
  createdAt: Date;
  stampId: string;
  stampName: string | null;
  issuedYear: number | null;
  catalogNumbers: { catalogVendorId: string; number: string }[];
  areaId: string | null;
  issueId: string | null;
  issueName: string | null;
  issueYear: number | null;
  locationRef: string | null;
}

export async function readItemListKeys(where: Prisma.ItemWhereInput): Promise<ItemListKeys[]> {
  const rows = await prisma.item.findMany({
    where,
    select: {
      id: true,
      itemNo: true,
      createdAt: true,
      stampId: true,
      locationRef: true,
      stamp: {
        select: {
          name: true,
          issuedYear: true,
          catalogNumbers: { select: { catalogVendorId: true, number: true } },
          stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
          issueMemberships: {
            ...FIRST_ISSUE_MEMBERSHIP,
            select: { issue: { select: { id: true, name: true, year: true } } },
          },
        },
      },
    },
  });
  return rows.map((row) => {
    const links = row.stamp.stampAreaLinks;
    const firstIssue = row.stamp.issueMemberships[0]?.issue ?? null;
    return {
      id: row.id,
      itemNo: row.itemNo,
      createdAt: row.createdAt,
      stampId: row.stampId,
      stampName: row.stamp.name,
      issuedYear: row.stamp.issuedYear,
      catalogNumbers: row.stamp.catalogNumbers,
      areaId: (links.find((l) => l.isPrimary) ?? links[0])?.collectionAreaId ?? null,
      issueId: firstIssue?.id ?? null,
      issueName: firstIssue?.name ?? null,
      issueYear: firstIssue?.year ?? null,
      locationRef: row.locationRef,
    };
  });
}

export async function listItemsPaginated(
  ownerId: string,
  collectionId: string,
  filters: ItemListFiltersPaginated = {}
): Promise<PaginatedItemsResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;
  const sortBy = filters.sortBy ?? "created";
  const dir = filters.sortDir ?? "asc";

  const locationIds = await resolveLocationScope(collectionId, filters);

  const where = await withDerivedFilters(
    collectionId,
    filters,
    buildItemWhere(collectionId, filters, locationIds)
  );

  // A key no column carries (#2300) orders the whole matching set by id first, and only the page
  // it cuts is read whole and enriched.
  if (isInMemoryCopySort(sortBy)) {
    const ordered = sortCopySortRows(await readCopySortRows(collectionId, where, sortBy), dir);
    const pageIds = ordered.slice(offset, offset + pageSize).map((r) => r.id);
    const rows = await prisma.item.findMany({
      where: { id: { in: pageIds } },
      select: ITEM_LIST_SELECT,
    });
    const position = new Map(pageIds.map((id, i) => [id, i]));
    rows.sort((a, b) => position.get(a.id)! - position.get(b.id)!);
    const items = await withCostEstimates(collectionId, await enrichItemRows(collectionId, rows));
    const hasMore = offset + pageSize < ordered.length;
    return { items, nextCursor: hasMore ? String(offset + pageSize) : null };
  }

  const rows = await prisma.item.findMany({
    where,
    orderBy: copyListOrderBy(sortBy, dir),
    take: pageSize + 1,
    skip: offset,
    select: ITEM_LIST_SELECT,
  });

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;
  const items = await withCostEstimates(collectionId, await enrichItemRows(collectionId, page));

  const nextCursor = hasMore ? String(offset + pageSize) : null;
  return { items, nextCursor };
}

/**
 * The SQL order of the Copies list for a key a column carries (#2300). Every key ends on catalogue
 * number, copy number and `id`, all ascending: the first two are the issue's tiebreak, and `id` is
 * what makes an offset page stable over ties (#710) — `createdAt` alone is not a total order, since
 * `createMany` gives a bulk intake's copies the same millisecond, and a page boundary falling inside
 * such a tie would repeat one row and skip another. A blank sorts last in either direction.
 */
function copyListOrderBy(
  sortBy: Exclude<ItemSortBy, InMemoryCopySortKey>,
  dir: "asc" | "desc"
): Prisma.ItemOrderByWithRelationInput[] {
  const last = { sort: dir, nulls: "last" } as const;
  const tieBreak: Prisma.ItemOrderByWithRelationInput[] = [
    { stamp: { primaryCatalogSortKey: { sort: "asc", nulls: "last" } } },
    { itemNo: "asc" },
    { id: "asc" },
  ];
  switch (sortBy) {
    case "created":
      return [{ createdAt: dir }, ...tieBreak];
    case "catalogNumber":
      return [{ stamp: { primaryCatalogSortKey: last } }, ...tieBreak.slice(1)];
    case "issueDate":
      return [
        { stamp: { issuedYear: last } },
        { stamp: { issuedMonth: last } },
        { stamp: { issuedDay: last } },
        ...tieBreak,
      ];
    case "name":
      return [{ stamp: { name: last } }, ...tieBreak];
    case "copyNo":
      return [{ itemNo: dir }, { id: "asc" }];
  }
}

/**
 * Every copy under `where` with the one figure an in-memory sort orders it by (#2300), resolved as
 * its row resolves it: the issue is the stamp's first membership; the catalogue value is the copy's
 * valuation in the base currency, faults and all; the cost is the frozen cost basis, else — while
 * its lot is open — the estimate its row shows with a `~`, else nothing. Ownership is the caller's.
 */
async function readCopySortRows(
  collectionId: string,
  where: Prisma.ItemWhereInput,
  sortBy: InMemoryCopySortKey
): Promise<CopySortRow[]> {
  const rows = await prisma.item.findMany({
    where,
    select: {
      id: true,
      itemNo: true,
      costBasis: true,
      lotId: true,
      lot: { select: { status: true, price: true } },
      stamp: {
        select: {
          primaryCatalogSortKey: true,
          issueMemberships: {
            ...FIRST_ISSUE_MEMBERSHIP,
            select: { issue: { select: { name: true } } },
          },
        },
      },
    },
  });
  const base = rows.map((row) => ({
    id: row.id,
    itemNo: row.itemNo,
    catalogSortKey: row.stamp.primaryCatalogSortKey,
  }));
  if (sortBy === "issueName") {
    return rows.map((row, i) => ({
      ...base[i],
      value: row.stamp.issueMemberships[0]?.issue.name ?? null,
    }));
  }
  if (sortBy === "catalogueValue") {
    const values = await valuateItemsByIds(collectionId, rows.map((r) => r.id));
    return base.map((r) => ({ ...r, value: values.get(r.id)?.baseAmount ?? null }));
  }
  const costInputs = rows.map((row) => ({
    id: row.id,
    costBasis: row.costBasis == null ? null : row.costBasis.toString(),
    lotId: row.lotId,
    ...lotCostInputs(row.lot),
  }));
  const estimates = await loadCostEstimates(collectionId, costInputs);
  return costInputs.map((input, i) => ({
    ...base[i],
    value:
      input.costBasis != null
        ? Number(input.costBasis)
        : (estimates.get(input.id)?.amount ?? null),
  }));
}

/**
 * How many copies the current filter holds (#845) — the figure the Copies list's summary bar states
 * and the toolbar cannot, the list itself being cursor-paginated and so never knowing its own
 * length.
 *
 * Deliberately **the list's own `where`**, built by the same three calls {@link listItemsPaginated}
 * makes, rather than derived from the holdings summary beside it. The two scopes are not the same:
 * `getHoldingsValuation` lifts the disposal exclusion on purpose (#396) so it can state a write-off
 * line, so a count read off its buckets would be wrong by exactly the disposed copies, and wrong in
 * a way nobody would notice until they counted. A count that disagrees with the rows under it is
 * worse than no count.
 */
export async function countItems(
  ownerId: string,
  collectionId: string,
  filters: ItemListFiltersPaginated = {}
): Promise<number> {
  await assertCollectionOwner(ownerId, collectionId);
  const locationIds = await resolveLocationScope(collectionId, filters);
  const where = await withDerivedFilters(
    collectionId,
    filters,
    buildItemWhere(collectionId, filters, locationIds)
  );
  return prisma.item.count({ where });
}

/** How many copies the current filter holds **in each holding state** (#2281) — held, gone (sold or
 * traded away) and written off — for the state chips of a stamp's and an issue's Copies card. Each
 * figure is {@link countItems} with the one state asked for, so a chip's count and the rows it
 * brings into view are the same `where`. Whatever states the filters ask for are replaced: the
 * question is every state, one at a time. */
export async function countItemsByHoldingState(
  ownerId: string,
  collectionId: string,
  filters: ItemListFiltersPaginated = {}
): Promise<Record<HoldingState, number>> {
  const base: ItemListFiltersPaginated = {
    ...filters,
    excludeGone: undefined,
    includeDisposed: undefined,
  };
  const [held, gone, disposed] = await Promise.all(
    HOLDING_STATES.map((state) =>
      countItems(ownerId, collectionId, { ...base, holdingStates: [state] })
    )
  );
  return { held, gone, disposed };
}

/** How many copies the current filter holds, **broken down by condition** (#710) — the same
 * question {@link countItems} answers, asked one axis further in.
 *
 * Deliberately beside it and through the same three calls, so the breakdown narrows over exactly
 * the `where` the list pages and the count totals: a breakdown taken over a different scope is a
 * sentence whose halves describe different copies, which is `copy-counts.ts`' own argument for
 * grouping condition and disposition in one `groupBy` rather than two.
 *
 * It exists for the agent API's holdings read (`agent-api.md`): that surface returns at most a
 * hundred rows and states the full `total`, so an agent asked *what do I hold from this area and in
 * what condition* can see that it was trimmed but could not answer the second half from the page.
 * This answers it over the whole matched set for the price of one `groupBy`.
 *
 * The counts are returned by **id**, not by name: the caller already holds the condition dictionary
 * (`get_collection_vocabulary`), and resolving a name here would be a second place for a dictionary
 * row to be spelled.
 */
export async function countItemsByCondition(
  ownerId: string,
  collectionId: string,
  filters: ItemListFiltersPaginated = {}
): Promise<Map<string, number>> {
  await assertCollectionOwner(ownerId, collectionId);
  const locationIds = await resolveLocationScope(collectionId, filters);
  const where = await withDerivedFilters(
    collectionId,
    filters,
    buildItemWhere(collectionId, filters, locationIds)
  );
  const rows = await prisma.item.groupBy({
    by: ["conditionId"],
    where,
    _count: { _all: true },
  });
  // A piece has no condition (#2383) and is counted under `NO_CONDITION`, the filter's own value.
  return new Map(rows.map((row) => [row.conditionId ?? NO_CONDITION, row._count._all]));
}

// ── Duplicate groups (#372) ──────────────────────────────────────────────────

/** One row of the grouped Copies list: a bag of copies of one stamp (see `copy-groups.ts` for which
 * axes can split it, and why condition became one of them in #1537). Carries the stamp identity a
 * copy row shows, plus what the group adds — how many, in which conditions, how many are already
 * listed, and where its members disagree. */
export interface CopyGroupRow {
  /** Encoded {@link CopyGroupKey} + axes — the React key, and the token the row action expands. */
  key: string;
  stampId: string;
  stampName: string | null;
  unknownVariant: boolean;
  subtype: SubtypeLabel | null;
  issuedDay: number | null;
  issuedMonth: number | null;
  issuedYear: number | null;
  /** The group's stamp's issue format (#2439), drawn as its chip (#2441); null is an ordinary stamp. */
  issueFormatId: string | null;
  catalogNumbers: { catalogVendorId: string; number: string }[];
  colnectId: string | null;
  areaId: string | null;
  issueId: string | null;
  issueName: string | null;
  issueYear: number | null;
  /** Set only when the Condition axis joins the key (#1537). */
  conditionId: string | null;
  /** The conditions the members are in, each with how many — one entry whenever the Condition axis
   *  joins the key, and as many as there are when it does not. Most copies first, then the
   *  collection's own condition order, so `MNH ×2 · MH ×1` reads the same on every row. */
  conditions: CopyGroupCondition[];
  /** Set only when the Format axis joins the key; null both for "single" and for "not grouped on". */
  formatId: string | null;
  formatName: string | null;
  formatAbbreviation: string | null;
  /** Set only when the Certificate axis joins the key. */
  certificateStatusId: string | null;
  certificateStatusName: string | null;
  /** How many eligible copies the group holds. */
  count: number;
  /** How many of them already sit in a non-terminal offer (any platform) — `3 of 10 already
   * listed`. Informational: which are free *for a given platform* is the listing dialog's question,
   * and it asks the copies query with `notOfferedPlatformId`. */
  listedCount: number;
  /** Members disagree on an axis currently set to *any*. Derived, never stored: with the axis
   * joined to the key this cannot occur by construction. */
  mixedCondition: boolean;
  mixedFormat: boolean;
  mixedCertificate: boolean;
  /** The per-copy catalog value, when every member values identically — which every axis joined
   * guarantees for the catalogue, the key then being the key `valuateItemRows` is computed on,
   * unless members carry different fault reductions (#1560), which are the copy's own. Null when
   * the members disagree; {@link CopyGroupRow.valueVaries} tells that apart from "no members". */
  value: CopyValuation | null;
  valueVaries: boolean;
}

/** One of the conditions a duplicate group's members are in (#1537). */
export interface CopyGroupCondition {
  id: string;
  name: string;
  abbreviation: string;
  count: number;
}

export interface PaginatedCopyGroupsResult {
  groups: CopyGroupRow[];
  nextCursor: string | null;
  /** The multi-stamp bucket (#748), on the **last** page only and only when the filter holds a
   *  carrier — null everywhere else, so a list reading every page meets it exactly once, after the
   *  groups it is not one of. */
  multiStampGroup: MultiStampGroupRow | null;
}

/** The stamp identity a group row shows — the stamp half of {@link ITEM_LIST_SELECT}, resolved once
 * per page of groups rather than per member copy. */
const GROUP_STAMP_SELECT = {
  id: true,
  parentId: true,
  name: true,
  issuedDay: true,
  issuedMonth: true,
  issuedYear: true,
  issueFormatId: true,
  catalogNumbers: { select: { catalogVendorId: true, number: true } },
  colnectId: true,
  stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
  canBeMainType: true, variants: { select: VARIANT_FLAG_SELECT },
  subtype: { select: { name: true, isDefault: true } },
  issueMemberships: {
    ...FIRST_ISSUE_MEMBERSHIP,
    select: { issue: { select: { id: true, name: true, year: true } } },
  },
} satisfies Prisma.StampSelect;

/** Two valuations describing the same figure. Compared field by field rather than by identity —
 * the members are valued independently, so a group agrees when the *results* agree. */
function sameValuation(a: CopyValuation, b: CopyValuation): boolean {
  return (
    a.unpriced === b.unpriced &&
    a.mark === b.mark &&
    a.uncertain === b.uncertain &&
    a.amount === b.amount &&
    a.currency === b.currency &&
    a.baseAmountDisplay === b.baseAmountDisplay &&
    // The group's shared figure carries its fault reduction (#1560), so the members must agree on it
    // too, or the row would mark — or fail to mark — a figure some of them do not have.
    (a.faultReduction?.percent ?? null) === (b.faultReduction?.percent ?? null) &&
    // …and its value modifier (#2357), for the same reason, note included: the row names it.
    (a.valueModifier?.percent ?? null) === (b.valueModifier?.percent ?? null) &&
    (a.valueModifier?.amount ?? null) === (b.valueModifier?.amount ?? null) &&
    (a.valueModifier?.note ?? null) === (b.valueModifier?.note ?? null)
  );
}

/**
 * The Copies list collapsed to **one row per duplicate key** (#372). Grouping is computed here and
 * not in the client because the list is offset-paginated: a client-side grouping would split a
 * group across a page boundary and report two half-counts.
 *
 * Ordered **count descending**, then the key's own columns — deterministic under pagination, and
 * the order the feature exists for (biggest stack of duplicates first). Which axes join the key comes from
 * `axes`; the panel's own condition / format / certificate *filters* still narrow which copies are
 * grouped at all, since grouping and filtering answer different questions.
 *
 * The groups are computed over **exactly the filtered set** — no eligibility of its own (#692).
 * Until then a group was forced to *for sale, delivered, unsold*, the offer picker's eligibility,
 * because listing the group was the only thing a group was for; since #682 that question belongs to
 * the *selection* and not to the row, and the filing and issue groupings (#421/#424) never forced
 * anything. A grouping mode must not silently decide which copies are being looked at.
 *
 * The page's member copies are read once (bounded: a page of groups is a page of copies) and carry
 * three things at once — the counts, the mixed markers, and the valuation agreement — so no
 * per-group query exists.
 */
export async function listItemDuplicateGroups(
  ownerId: string,
  collectionId: string,
  filters: ItemListFiltersPaginated & { axes?: CopyGroupAxes } = {}
): Promise<PaginatedCopyGroupsResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const axes = filters.axes ?? DEFAULT_GROUP_AXES;
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;

  const locationIds = await resolveLocationScope(collectionId, filters);
  const filtered = await withDerivedFilters(
    collectionId,
    filters,
    buildItemWhere(collectionId, filters, locationIds)
  );

  // A duplicate group is keyed **on a stamp**, so a piece cannot be in one (#748, #2383; ADR-0044
  // §3, ADR-0079): filed under its leading stamp it would be counted as a duplicate of a stamp it is
  // not a copy of — a cover carrying one stamp as much as one carrying several. The pieces are
  // counted into one bucket of their own below instead. Narrowed here, once, so the group counts and
  // the member read that follows agree about it.
  const where = { AND: [filtered, NOT_PIECE] };

  // `by` is chosen at runtime from the axes, which Prisma's generic `groupBy` signature cannot
  // express — the alternative is four literal call sites of the same query.
  const by = [
    "stampId",
    ...(axes.condition ? ["conditionId"] : []),
    ...(axes.format ? ["formatId"] : []),
    ...(axes.certificate ? ["certificateStatusId"] : []),
  ];
  const grouped: {
    stampId: string;
    conditionId?: string;
    formatId?: string | null;
    certificateStatusId?: string | null;
  }[] =
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (prisma.item.groupBy as any)({
      by,
      where,
      // Selected because it is what the ordering reads: biggest stack of duplicates first, then
      // every key column so the order is total and pagination cannot repeat or skip a group — the
      // stamp alone is not, once a split puts two groups of one stamp at the same count.
      _count: { id: true },
      orderBy: [{ _count: { id: "desc" } }, ...by.map((field) => ({ [field]: "asc" }))],
      take: pageSize + 1,
      skip: offset,
    });

  const hasMore = grouped.length > pageSize;
  const page = hasMore ? grouped.slice(0, pageSize) : grouped;
  const nextCursor = hasMore ? String(offset + pageSize) : null;
  const multiStampGroup = hasMore ? null : await readMultiStampGroup(filtered);
  if (page.length === 0) return { groups: [], nextCursor, multiStampGroup };

  const keys: CopyGroupKey[] = page.map((g) => ({
    stampId: g.stampId,
    conditionId: axes.condition ? (g.conditionId ?? null) : null,
    formatId: axes.format ? (g.formatId ?? null) : null,
    certificateStatusId: axes.certificate ? (g.certificateStatusId ?? null) : null,
  }));

  // Every member of this page's groups, in one read narrowed by the same `where` — so a member can
  // never be one the filters excluded. `offerSetMemberships` is probed (take 1) rather than
  // counted: the row reports *how many copies* are listed, not how many listings each is in.
  const members = await prisma.item.findMany({
    where: { AND: [where, { OR: keys.map((k) => memberWhere(k, axes)) }] },
    select: {
      id: true,
      stampId: true,
      conditionId: true,
      formatId: true,
      certificateStatusId: true,
      ...COPY_VALUATION_SELECT,
      stamp: { select: { parentId: true, canBeMainType: true, variants: { select: VARIANT_FLAG_SELECT } } },
      offerSetMemberships: {
        where: { offerSet: { offer: { state: { notIn: [...CLOSED_OFFER_STATES] } } } },
        select: { itemId: true },
        take: 1,
      },
    },
  });

  const valuations = await valuateItemRows(
    collectionId,
    members.map((m) => ({
      id: m.id,
      stampId: m.stampId,
      conditionId: m.conditionId,
      certificateStatusId: m.certificateStatusId,
      formatId: m.formatId,
      unknownVariant: isUnknownVariantCopy(m.stamp, m.asMainType),
      ...copyValuationOf(m),
    }))
  );

  const membersByKey = new Map<string, typeof members>();
  for (const m of members) {
    const encoded = encodeCopyGroupKey(copyGroupKey(m, axes), axes);
    const bucket = membersByKey.get(encoded);
    if (bucket) bucket.push(m);
    else membersByKey.set(encoded, [m]);
  }

  const [stamps, conditions, formats, certificates] = await Promise.all([
    prisma.stamp.findMany({
      where: { id: { in: [...new Set(keys.map((k) => k.stampId))] } },
      select: GROUP_STAMP_SELECT,
    }),
    // Read from the members rather than the keys: with the Condition axis off a key names no
    // condition, and the row still says which ones it holds (#1537).
    prisma.stampCondition.findMany({
      where: { id: { in: compactIds(members.map((m) => m.conditionId)) } },
      select: { id: true, name: true, abbreviation: true, sortOrder: true },
    }),
    axes.format
      ? prisma.stampFormat.findMany({
          where: { id: { in: compactIds(keys.map((k) => k.formatId)) } },
          select: { id: true, name: true, abbreviation: true },
        })
      : Promise.resolve([]),
    axes.certificate
      ? prisma.certificateStatus.findMany({
          where: { id: { in: compactIds(keys.map((k) => k.certificateStatusId)) } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ]);
  const stampById = new Map(stamps.map((s) => [s.id, s]));
  const conditionById = new Map(conditions.map((c) => [c.id, c]));
  const formatById = new Map(formats.map((f) => [f.id, f]));
  const certificateById = new Map(certificates.map((c) => [c.id, c]));

  const groups: CopyGroupRow[] = [];
  for (const key of keys) {
    const encoded = encodeCopyGroupKey(key, axes);
    const bucket = membersByKey.get(encoded) ?? [];
    const stamp = stampById.get(key.stampId);
    const conditionCounts = groupConditions(bucket, conditionById);
    // A group whose stamp or members vanished between the two reads has nothing to render.
    if (!stamp || conditionCounts.length === 0) continue;
    const firstIssue = stamp.issueMemberships[0]?.issue ?? null;
    const primaryLink = stamp.stampAreaLinks.find((l) => l.isPrimary);
    const format = key.formatId ? formatById.get(key.formatId) : undefined;
    const certificate = key.certificateStatusId
      ? certificateById.get(key.certificateStatusId)
      : undefined;
    const mixed = mixedAxes(bucket, axes);
    const values = bucket.map((m) => valuations.get(m.id)!).filter(Boolean);
    const agreed = values.length > 0 && values.every((v) => sameValuation(v, values[0]));
    groups.push({
      key: encoded,
      stampId: key.stampId,
      stampName: stamp.name,
      unknownVariant: isUnknownVariantStamp(stamp),
      subtype: subtypeLabel(stamp),
      issuedDay: stamp.issuedDay,
      issuedMonth: stamp.issuedMonth,
      issuedYear: stamp.issuedYear,
      issueFormatId: stamp.issueFormatId,
      catalogNumbers: stamp.catalogNumbers,
      colnectId: stamp.colnectId,
      areaId:
        primaryLink?.collectionAreaId ?? stamp.stampAreaLinks[0]?.collectionAreaId ?? null,
      issueId: firstIssue?.id ?? null,
      issueName: firstIssue?.name ?? null,
      issueYear: firstIssue?.year ?? null,
      conditionId: key.conditionId,
      conditions: conditionCounts,
      formatId: key.formatId,
      formatName: format?.name ?? null,
      formatAbbreviation: format?.abbreviation ?? null,
      certificateStatusId: key.certificateStatusId,
      certificateStatusName: certificate?.name ?? null,
      count: bucket.length,
      listedCount: bucket.filter((m) => m.offerSetMemberships.length > 0).length,
      mixedCondition: mixed.condition,
      mixedFormat: mixed.format,
      mixedCertificate: mixed.certificate,
      value: agreed ? values[0] : null,
      valueVaries: values.length > 0 && !agreed,
    });
  }
  return { groups, nextCursor, multiStampGroup };
}

/**
 * The multi-stamp bucket of a grouped Copies list (#748): how many carriers the list's own filtered
 * `where` holds, or null when it holds none. One count, taken by the grouping reads on their **last**
 * page — the bucket sorts after every group it is not one of, the way `No issue` does, and a page
 * boundary cannot split a group that is a single row.
 */
async function readMultiStampGroup(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  filtered: any
): Promise<MultiStampGroupRow | null> {
  const count = await prisma.item.count({ where: { AND: [filtered, PIECE] } });
  return count > 0 ? { key: MULTI_STAMP_GROUP_KEY, count } : null;
}

// ── Filing groups: by location and by ref (#421) ─────────────────────────────

/** One row of the Copies list grouped by where its copies are filed. Deliberately thin next to
 * {@link CopyGroupRow}: a filing group is a *place*, so the row states the place and how many
 * copies are in it, and the copies themselves are what the expanded members show. */
export interface LocationGroupRow {
  /** Stable per-group key — the React key. Built, never parsed: members are addressed by the
   * row's own fields. */
  key: string;
  /** Null is the unfiled bucket — copies with no location at all. */
  locationId: string | null;
  /** Breadcrumb path (`Szafa 1 › Klaser A`), resolved once for the whole page. */
  locationPath: string | null;
  /** The location's own name, for the row's lead line. */
  locationName: string | null;
  /** Set in `ref` mode only; null is "no ref written on these copies". */
  locationRef: string | null;
  /** How many copies of the *filtered* set this group holds. */
  count: number;
}

export interface PaginatedLocationGroupsResult {
  groups: LocationGroupRow[];
  nextCursor: string | null;
}

/**
 * The Copies list collapsed to **one row per storage location** — or, in `ref` mode, per
 * `(location, ref)` pair (#421). Grouped server-side for the same reason duplicate groups are
 * (#372): the list is offset-paginated, and a client-side grouping would split a group at a page
 * boundary and report two half-counts.
 *
 * Unlike duplicate grouping this forces **no eligibility**. Where a copy is filed is a question
 * about the whole list — the sold copy still on the shelf is exactly the one being looked for — so
 * the panel's own filters are all that narrow it, `Include sold` and `Include no longer held`
 * included.
 *
 * The groups are read **whole** and paged in memory, because the reading order is by location path
 * and then by {@link compareLocationRef}'s prefix-then-number rule (#330), neither of which SQL can
 * express. That is affordable and bounded: a collection has as many groups as it has locations
 * (times the refs actually in use), not as many as it has copies. The order is total, so paging over
 * it can neither repeat nor skip a group.
 */
export async function listItemLocationGroups(
  ownerId: string,
  collectionId: string,
  filters: ItemListFiltersPaginated & { by?: LocationGroupBy } = {}
): Promise<PaginatedLocationGroupsResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const by: LocationGroupBy = filters.by ?? "location";
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;

  const locationIds = await resolveLocationScope(collectionId, filters);
  const where = await withDerivedFilters(
    collectionId,
    filters,
    buildItemWhere(collectionId, filters, locationIds)
  );

  const [grouped, locations] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (prisma.item.groupBy as any)({
      by: by === "ref" ? ["locationId", "locationRef"] : ["locationId"],
      where,
      _count: { id: true },
    }) as Promise<
      { locationId: string | null; locationRef?: string | null; _count: { id: number } }[]
    >,
    prisma.location.findMany({
      where: { collectionId },
      select: { id: true, name: true, parentId: true },
    }),
  ]);

  const locationById = new Map(locations.map((l) => [l.id, l]));

  // Fold the raw buckets into the rows the list shows. A blank ref and a null one are one group —
  // "nothing is written on these" — which the database cannot merge for us.
  const rows = new Map<string, LocationGroupRow>();
  for (const g of grouped) {
    const locationRef = by === "ref" ? (g.locationRef?.trim() || null) : null;
    const key = locationGroupKey({ locationId: g.locationId, locationRef }, by);
    const existing = rows.get(key);
    if (existing) {
      existing.count += g._count.id;
      continue;
    }
    rows.set(key, {
      key,
      locationId: g.locationId,
      locationPath: buildLocationPath(locations, g.locationId),
      locationName: g.locationId ? (locationById.get(g.locationId)?.name ?? null) : null,
      locationRef,
      count: g._count.id,
    });
  }

  const ordered = [...rows.values()].sort(compareLocationGroups);
  const page = ordered.slice(offset, offset + pageSize);
  const nextCursor = offset + pageSize < ordered.length ? String(offset + pageSize) : null;
  return { groups: page, nextCursor };
}

// ── Issue groups (#424) ──────────────────────────────────────────────────────

/** One row of the Copies list grouped by the issue its copies belong to. Thin like a filing group
 * (#421) and for the same reason: a series is a *subject*, so the row names it and counts what is
 * held under it, and what those copies are is the question the member rows answer. */
export interface IssueGroupRow {
  /** Stable per-group key — the React key, and the value the members are read back with: an issue
   * id, or `NO_ISSUE` for the copies whose stamp is in no issue. */
  key: string;
  /** Null is the issue-less bucket. */
  issueId: string | null;
  /** Ready-made label (`Chopin (1949)`), written by the shared `issueGroupLabel`. */
  label: string;
  issueName: string | null;
  issueYear: number | null;
  /** How many copies of the *filtered* set this group holds. */
  count: number;
  /** How many more **might** belong here (#1651, ADR-0065 §8): copies whose candidates span variant
   *  trees, one of them in this issue. Counted apart, and in every candidate's issue — a copy that
   *  is *Mi 85 or Mi 101* is possibly in both and certainly in neither, so it is in no `count`. */
  possibleCount: number;
}

export interface PaginatedIssueGroupsResult {
  groups: IssueGroupRow[];
  nextCursor: string | null;
  /** The multi-stamp bucket (#748) — on the last page, after `No issue`. See
   *  {@link PaginatedCopyGroupsResult.multiStampGroup}. */
  multiStampGroup: MultiStampGroupRow | null;
}

/**
 * The Copies list collapsed to **one row per issue** (#424) — "what have I got of this series",
 * which is the reading a collector works a set through. Grouped server-side for the same reason the
 * duplicate (#372) and filing (#421) groups are: the list is offset-paginated, and a client-side
 * grouping would split a group at a page boundary and report two half-counts.
 *
 * Like the filing groups and unlike the duplicate ones this forces **no eligibility** — what a
 * collector holds of a series includes the copy that has sold and the one no longer held, if the
 * panel's own filters let them through.
 *
 * A group is *counted* on the first membership and its members are *read back* through the ordinary
 * `issueId` filter, which matches **any** membership — the same pair the lot intake's issue groups
 * have carried since #172, and deliberately not a third rule. They differ only for a stamp filed in
 * two issues, which is not how the model is used in practice (the valuation read says as much), and
 * the alternative — an issue filter meaning "and no earlier one" — would make the sidebar's own
 * issue filter answer a question nobody asks of it.
 *
 * The issue lives on the *stamp*, which `groupBy` cannot reach, so the matching copies are read and
 * counted in memory — the same shape `listItemYearFacets` uses for the year, which is on the stamp
 * for the same reason. Only the two ids come back per row, so the cost is one narrow scan of the
 * filtered set rather than a page of enriched copies.
 *
 * A copy whose candidates span variant trees (#1651, ADR-0065 §8) is in no group's `count` and in each
 * of its candidates' issues' `possibleCount`, so the counts partition the list **less** those copies.
 *
 * The groups are then read **whole** and paged in memory, because the reading order is the Issues
 * list's own (`compareIssueGroups`) and the counts are the whole point. That is bounded by the
 * number of issues a collection has entered, not by its copies. The order is total, so paging over
 * it can neither repeat nor skip a group.
 */
export async function listItemIssueGroups(
  ownerId: string,
  collectionId: string,
  filters: ItemListFiltersPaginated = {}
): Promise<PaginatedIssueGroupsResult> {
  await assertCollectionOwner(ownerId, collectionId);
  const pageSize = filters.pageSize ?? 50;
  const offset = filters.offset ?? 0;

  const locationIds = await resolveLocationScope(collectionId, filters);
  const where = await withDerivedFilters(
    collectionId,
    filters,
    buildItemWhere(collectionId, filters, locationIds)
  );

  // A piece is filed under **no** issue (#748, #2383; ADR-0044 §3, ADR-0079). Its leading stamp's
  // series is a claim about one of its stamps, and a cover franked from three series would otherwise
  // sit under whichever was put first — and a cover carrying one stamp is no copy of it either. The
  // pieces are one bucket after the issue-less one instead, so the groups still partition the list
  // and their counts still add up to it.
  // A copy whose candidates span variant trees (#1651) is in no group's own count either: it is
  // counted below as *possibly* in each of its candidates' issues, so the groups' own counts and the
  // carriers' bucket still partition the rest of the list.
  const rows = await prisma.item.findMany({
    where: { AND: [where, NOT_PIECE, NOT_ACROSS_TREES] },
    select: {
      stamp: {
        select: {
          // A copy is reported under **one** issue — its stamp's first membership, the same one
          // `ItemListItem.issueId` reports and the lot intake groups on (#172) — so the groups
          // partition the list and their counts add up to it.
          issueMemberships: {
            ...FIRST_ISSUE_MEMBERSHIP,
            select: {
              issue: {
                select: { id: true, name: true, year: true, primaryCatalogSortKey: true },
              },
            },
          },
        },
      },
    },
  });

  const groups = new Map<string, IssueGroupRow & SortableIssueGroup>();
  for (const row of rows) {
    const issue = row.stamp.issueMemberships[0]?.issue ?? null;
    const key = issue?.id ?? NO_ISSUE;
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
      continue;
    }
    groups.set(key, {
      key,
      issueId: issue?.id ?? null,
      label: issueGroupLabel(issue?.id ?? null, issue?.name ?? null, issue?.year ?? null),
      issueName: issue?.name ?? null,
      issueYear: issue?.year ?? null,
      catalogSortKey: issue?.primaryCatalogSortKey ?? null,
      count: 1,
      possibleCount: 0,
    });
  }

  // …and the copies that might be in an issue (#1651): each counted once per issue its candidates
  // are in, however many of its candidates share it. An issue only such a copy reaches still gets a
  // group, holding nothing certain.
  const possible = await prisma.item.findMany({
    where: { AND: [where, NOT_PIECE, ACROSS_TREES] },
    select: {
      candidates: {
        select: {
          stamp: {
            select: {
              issueMemberships: {
                ...FIRST_ISSUE_MEMBERSHIP,
                select: {
                  issue: { select: { id: true, name: true, year: true, primaryCatalogSortKey: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  for (const row of possible) {
    const issues = new Map(
      row.candidates.map((c) => {
        const issue = c.stamp.issueMemberships[0]?.issue ?? null;
        return [issue?.id ?? NO_ISSUE, issue] as const;
      })
    );
    for (const [key, issue] of issues) {
      const existing = groups.get(key);
      if (existing) {
        existing.possibleCount += 1;
        continue;
      }
      groups.set(key, {
        key,
        issueId: issue?.id ?? null,
        label: issueGroupLabel(issue?.id ?? null, issue?.name ?? null, issue?.year ?? null),
        issueName: issue?.name ?? null,
        issueYear: issue?.year ?? null,
        catalogSortKey: issue?.primaryCatalogSortKey ?? null,
        count: 0,
        possibleCount: 1,
      });
    }
  }

  const ordered = [...groups.values()].sort(compareIssueGroups);
  const page = ordered.slice(offset, offset + pageSize);
  const nextCursor = offset + pageSize < ordered.length ? String(offset + pageSize) : null;
  const multiStampGroup = nextCursor ? null : await readMultiStampGroup(where);
  // `catalogSortKey` is an ordering input, not something a row states — it is a denormalized
  // column, and a screen has the catalog numbers themselves.
  return {
    groups: page.map(({ key, issueId, label, issueName, issueYear, count, possibleCount }) => ({
      key,
      issueId,
      label,
      issueName,
      issueYear,
      count,
      possibleCount,
    })),
    nextCursor,
    multiStampGroup,
  };
}

/** One condition's figure on an issue group header (#594) — the dictionary labels beside the two
 *  counts, so the chip can be drawn without a second lookup per row. */
export interface IssueGroupConditionCompleteness {
  conditionId: string;
  name: string;
  abbreviation: string;
  /** Stamps of the checklist held in this condition, of the copies the list is showing. */
  owned: number;
  /** How many times over the whole checklist can be assembled from them. */
  completeSets: number;
}

/** One checklist of one issue group, as its header states it. */
export interface IssueGroupChecklistCompleteness {
  checklistId: string;
  /** Printed only where the issue carries more than one (ADR-0031, #563's rule). */
  name: string;
  /** Standard or specialised (#1617) — a specialised one is counted only while switched on. */
  kind: ChecklistKind;
  /** Stamps on the checklist — the denominator of every `owned` below. */
  requiredCount: number;
  /** Over every condition at once: *have I got the series at all*. */
  owned: number;
  completeSets: number;
  /** The conditions something is actually held in, in dictionary order. */
  conditions: IssueGroupConditionCompleteness[];
}

/** Every checklist of every issue asked about, keyed by issue id. An issue with no checklist
 *  answers with an empty array rather than being absent, so the header cannot mistake "this series
 *  is no set" for "not loaded yet". */
export type IssueGroupCompleteness = Record<string, IssueGroupChecklistCompleteness[]>;

/**
 * How complete each checklist of the issue groups on screen is, per condition (#594).
 *
 * **Counted over the copies the list is showing** — the same `where` the group rows themselves are
 * built from, narrowed to the checklist's stamps. A group header describes the rows under it, so a
 * figure taken over a wider set would contradict them: a list filtered to one location would report
 * a series as complete out of copies filed three rooms away. That is the deliberate opposite of
 * #563's lot header, whose fraction ranges over the whole for-sale stock precisely because it is
 * about acting on stock that is *not* on screen. The consequence to know is that the fraction moves
 * with the filters, which is why the chip's hover says what it ranged over.
 *
 * **Batched over the issues, never per row**, on `getLotSetCompleteness`' reasoning: the groups are
 * offset-paged fifty at a time, so the whole screen's answer is a fixed handful of queries however
 * many copies scroll past. This is what #133 meant by keeping the expensive breakdown off the base
 * list query — the grid is still one issue's question, asked on its own page.
 *
 * Membership is the **checklist's**, not the grouping's: a stamp on this issue's checklist whose
 * *first* issue is another one is counted here while its copies sit in that other group (#172's
 * pair again). A completeness figure is about the set, and a set does not stop being incomplete
 * because one of its stamps is filed under a neighbouring series.
 */
export async function listIssueGroupCompleteness(
  ownerId: string,
  collectionId: string,
  issueIds: string[],
  filters: ItemListFiltersPaginated = {},
  /** Whether specialised checklists are counted too (#1617). */
  includeSpecialised = false
): Promise<IssueGroupCompleteness> {
  await assertCollectionOwner(ownerId, collectionId);

  const ids = [...new Set(issueIds)];
  if (ids.length === 0) return {};

  // The *Complete* filter (#1884) is left out of the copies these figures count: it is decided
  // **from** them, so counting under it would let it narrow its own evidence — a checklist stamp
  // whose copies sit under another issue's group would drop out, and the chip would contradict the
  // filter that kept it.
  //
  // *Held* (#1932) still narrows them, its stacks counted over the list as it stands, *Complete*
  // included — which leaves the copies whose candidates span trees out of them.
  const counted = { ...filters, heldScope: filters.heldScope ?? filters };
  delete counted.complete;
  delete counted.completeIncludesSpecialised;
  const locationIds = await resolveLocationScope(collectionId, counted);
  const where = await withDerivedFilters(
    collectionId,
    counted,
    buildItemWhere(collectionId, counted, locationIds)
  );
  return readIssueGroupCompleteness(collectionId, ids, where, includeSpecialised);
}

/** {@link listIssueGroupCompleteness}' figures over an already-built copy `where` — the header's
 *  read and the *Complete* filter's (#1884), so the two cannot compute a chip two ways. */
async function readIssueGroupCompleteness(
  collectionId: string,
  ids: string[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  where: any,
  includeSpecialised: boolean
): Promise<IssueGroupCompleteness> {
  if (ids.length === 0) return {};

  const checklists = await prisma.checklist.findMany({
    where: { collectionId, issueId: { in: ids }, ...shownChecklistWhere(includeSpecialised) },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      issueId: true,
      name: true,
      kind: true,
      // The stamps a set is still missing are named in the order the set reads (#764).
      stamps: { where: COUNTING_CHECKLIST_MEMBER, select: { stampId: true }, orderBy: [...CHECKLIST_STAMP_ORDER] },
    },
  });
  const byIssue: IssueGroupCompleteness = Object.fromEntries(ids.map((id) => [id, []]));
  if (checklists.length === 0) return byIssue;

  // One `groupBy` for every checklist on screen, however many issues they span — the overlap
  // between a basic set and its specialized counterpart must not be counted twice.
  const stampIds = [...new Set(checklists.flatMap((c) => c.stamps.map((s) => s.stampId)))];
  // A copy filed under a variant of a listed stamp is a copy of it (#661), so the read reaches
  // below the membership and each row is attributed back to the member it answers for.
  const rollup = await loadChecklistVariantRollup(collectionId, stampIds);

  const [rows, conditions] = await Promise.all([
    rollup.countingStampIds.length === 0
      ? []
      : prisma.item.groupBy({
          by: ["stampId", "conditionId"],
          // AND-ed rather than spread: the filter `where` already carries an `AND` list and an
          // `OR` of its own, and a stray key would silently replace one of them.
          // …and `NOT_PIECE` beside it (#745/#748, #2383): a set figure is a count of copies *of* the
          // checklist's stamps, which a piece is not, and the header sits over groups that already
          // leave the pieces out.
          where: {
            // …and a copy whose candidates span several variant trees (#1651), which completes no
            // set until it is settled.
            AND: [where, NOT_PIECE, NOT_ACROSS_TREES, { stampId: { in: rollup.countingStampIds } }],
          },
          _count: { _all: true },
        }),
    prisma.stampCondition.findMany({
      where: { collectionId, ...COPY_CONDITION_WHERE },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, abbreviation: true },
    }),
  ]);

  const counts: ConditionCompletenessCount[] = rows.map((r) => ({
    stampId: r.stampId,
    conditionId: r.conditionId,
    count: r._count._all,
  }));
  const conditionIds = conditions.map((c) => c.id);
  const conditionById = new Map(conditions.map((c) => [c.id, c]));

  for (const checklist of checklists) {
    // A checklist reached through `issueId in ids` always has one; the guard is for the type.
    if (!checklist.issueId) continue;
    // Attributed per checklist: the same variant copy answers as its umbrella on the basic list
    // and as itself on the specialized one (#661).
    const members = new Set(checklist.stamps.map((s) => s.stampId));
    const result = computeConditionCompleteness(
      [...members],
      rollUpCounts(counts, rollup, members),
      conditionIds
    );
    byIssue[checklist.issueId].push({
      checklistId: checklist.id,
      name: checklist.name,
      kind: asChecklistKind(checklist.kind),
      requiredCount: result.requiredCount,
      owned: result.any.owned,
      completeSets: result.any.completeSets,
      conditions: result.conditions.flatMap((c) => {
        const dictionary = c.conditionId ? conditionById.get(c.conditionId) : undefined;
        return dictionary
          ? [{
              conditionId: dictionary.id,
              name: dictionary.name,
              abbreviation: dictionary.abbreviation,
              owned: c.owned,
              completeSets: c.completeSets,
            }]
          : [];
      }),
    });
  }
  return byIssue;
}

/**
 * The *Complete* filter's narrowing (#1884): of the copies `where` already lets through, those whose
 * issue answers `filters.complete`. Returns `where` untouched when the filter is off.
 *
 * **Judged over `where` itself** — every other filter in force — through the very read the issue
 * group header draws its chips from ({@link readIssueGroupCompleteness}), so a value kept here is a
 * header that says so on screen, under any combination of the other filters.
 *
 * A copy belongs to its stamp's **first** issue (`FIRST_ISSUE_MEMBERSHIP`), the group it sits in,
 * so grouped or not the filter keeps exactly the copies of the groups it keeps. The copies in no
 * issue group are in no kept one either: a carrier of several stamps (#748), which is filed under
 * none, and a copy whose candidates span variant trees (#1651), which is only *possibly* in one —
 * and a copy whose stamp is in no issue has no completeness to judge.
 */
async function withCompletenessFilter(
  collectionId: string,
  filters: ItemListFiltersPaginated,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  where: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  const filter = filters.complete;
  if (!filter) return where;
  const rows = await prisma.item.findMany({
    where: { AND: [where, NOT_PIECE, NOT_ACROSS_TREES] },
    select: {
      id: true,
      stamp: { select: { issueMemberships: { ...FIRST_ISSUE_MEMBERSHIP, select: { issueId: true } } } },
    },
  });
  const issueOf = (row: (typeof rows)[number]) => row.stamp.issueMemberships[0]?.issueId ?? null;
  const issueIds = [...new Set(rows.flatMap((row) => issueOf(row) ?? []))];
  const byIssue = await readIssueGroupCompleteness(
    collectionId,
    issueIds,
    where,
    filters.completeIncludesSpecialised ?? false
  );
  const kept = new Set(
    issueIds.filter((id) => issueMatchesCompleteness(byIssue[id] ?? [], filter))
  );
  const ids = rows.flatMap((row) => {
    const issueId = issueOf(row);
    return issueId !== null && kept.has(issueId) ? [row.id] : [];
  });
  return { AND: [where, { id: { in: ids } }] };
}

/** The conditions one group's members are in, each with its count — most copies first, then the
 * collection's own condition order. A condition deleted between the two reads drops out. */
function groupConditions(
  // Never a piece: the groups leave them out (`NOT_PIECE`, #2383), and a null would count nowhere.
  members: { conditionId: string | null }[],
  conditionById: Map<string, { id: string; name: string; abbreviation: string; sortOrder: number }>
): CopyGroupCondition[] {
  const counts = new Map<string, number>();
  for (const m of members) {
    if (m.conditionId !== null) counts.set(m.conditionId, (counts.get(m.conditionId) ?? 0) + 1);
  }
  return [...counts]
    .flatMap(([id, count]) => {
      const condition = conditionById.get(id);
      return condition ? [{ condition, count }] : [];
    })
    .sort((a, b) => b.count - a.count || a.condition.sortOrder - b.condition.sortOrder)
    .map(({ condition, count }) => ({
      id: condition.id,
      name: condition.name,
      abbreviation: condition.abbreviation,
      count,
    }));
}

/** The `where` addressing exactly one group's members. Only the axes that joined the key are
 * constrained — an axis set to *any* must not narrow, or the group's own members would be split. */
function memberWhere(key: CopyGroupKey, axes: CopyGroupAxes): Prisma.ItemWhereInput {
  return {
    stampId: key.stampId,
    ...(axes.condition ? { conditionId: key.conditionId ?? undefined } : {}),
    ...(axes.format ? { formatId: key.formatId } : {}),
    ...(axes.certificate ? { certificateStatusId: key.certificateStatusId } : {}),
  };
}

function compactIds(ids: (string | null)[]): string[] {
  return [...new Set(ids.filter((id): id is string => !!id))];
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
function isBlockingCopy(item: ItemListItem): boolean {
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
 * {@link dispositionFilterWhere}, for the callers that have already enriched their rows. */
export function matchesDispositionFilter(
  item: ItemListItem,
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
  const rows = await prisma.item.findMany({ where, select: ITEM_LIST_SELECT });
  const enriched = await enrichItemRows(collectionId, rows);
  return enriched.filter(isBlockingCopy).map((i) => i.id);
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

  // Fast path: the natural "added" order plus column-expressible filters page directly in SQL,
  // valuating only the returned page. Sorting by catalog/price or filtering "unpriced" depends
  // on each copy's derived valuation, which no single column carries, so those fall back to
  // enriching the whole scope and applying the shared `sortCopies` before slicing — byte-for-byte
  // identical to the client ordering, at the cost of valuing the scope per page fetch.
  //
  // An **area or year heading** joins them, for the same reason and not out of caution: neither
  // key is a column. A copy's area is its stamp's *primary* link, falling back to whichever link
  // Prisma hands back first, and its year is `issuedYear` falling back to the issue's — derived
  // readings that SQL cannot reproduce, and a `where` that got them subtly wrong would put a copy
  // under a heading whose page never returns it. So the heading narrows the enriched set, using
  // the very function that counted it (#1189).
  const needsWholeSet = sort !== "added" || filter === "unpriced" || groupScope.length > 0;

  if (!needsWholeSet) {
    const rows = await prisma.item.findMany({
      where: {
        collectionId,
        ...scopeWhere,
        ...issueWhere,
        ...lotCopyFilterWhere(filter),
        ...dispositionWhere,
        ...freePhotoSlotsWhere(freeSlots),
      },
      // `id` breaks ties on the non-unique `createdAt` so offset pagination is stable — bulk
      // intake can stamp many copies with near-identical timestamps (#172).
      orderBy: [{ createdAt: sortDir }, { id: sortDir }],
      take: pageSize + 1,
      skip: offset,
      select: ITEM_LIST_SELECT,
    });
    const hasMore = rows.length > pageSize;
    const page = hasMore ? rows.slice(0, pageSize) : rows;
    const items = await enrichItemRows(collectionId, page);
    return { items, nextCursor: hasMore ? String(offset + pageSize) : null };
  }

  const rows = await prisma.item.findMany({
    where: {
      collectionId,
      ...scopeWhere,
      ...issueWhere,
      ...dispositionWhere,
      ...freePhotoSlotsWhere(freeSlots),
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: ITEM_LIST_SELECT,
  });
  const all = await enrichItemRows(collectionId, rows);
  const areas = await getCollectionAreas(ownerId, collectionId);
  const { primaryVendorByArea } = buildAreaVendorMaps(areas);

  const filtered =
    filter === "unpriced"
      ? all.filter(isBlockingCopy)
      : filter === "to-sort"
        ? all.filter((i) => i.deliveryState === TO_SORT_DELIVERY_STATE)
        : filter === "no-photos"
          ? all.filter((i) => i.photos.length === 0)
          : all;
  const grouped = groupScope.length
    ? filtered.filter((i) => groupScope.every(([axis, key]) => matchesIntakeGroup(i, axis, key)))
    : filtered;
  const sorted = sortCopies(grouped, sort, sortDir, primaryVendorByArea);
  const slice = sorted.slice(offset, offset + pageSize);
  const hasMore = offset + pageSize < sorted.length;
  return { items: slice, nextCursor: hasMore ? String(offset + pageSize) : null };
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

/** Does this copy match the filters the list is showing? Applied over already-enriched rows, which
 * is why `unpriced` — a valuation no column carries — costs nothing here. */
function matchesIntakeFilters(item: ItemListItem, opts: IntakeFilterOptions): boolean {
  if (!matchesDispositionFilter(item, opts.disposition)) return false;
  if (opts.lotState && item.lotStatus !== opts.lotState) return false;
  if (opts.filter === "unpriced") return isBlockingCopy(item);
  if (opts.filter === "to-sort") return item.deliveryState === TO_SORT_DELIVERY_STATE;
  if (opts.filter === "no-photos") return item.photos.length === 0;
  return true;
}

/** The headings the list draws over the copies it is showing (#1189), under the axes the view
 * asked for. Empty for an ungrouped list. Shared by both intake summaries. */
function buildGroupTree(
  items: ItemListItem[],
  opts: IntakeFilterOptions,
  areas: CollectionAreaData[]
): IntakeGroupNode[] {
  return buildIntakeGroups(items, opts.groupBy ?? [], {
    areaNameById: new Map(areas.map((a) => [a.id, a.name])),
  });
}

/** The market medians every copy in a set might be valued at (#458), read once for the whole set.
 *
 * Only **held** copies are valued, so only their stamps are asked about: a market read is a query
 * over closed lots, and widening it to copies that are gone would buy figures nothing ever prints.
 * Deduplicated, since a set of copies routinely holds several of one stamp. */
async function marketMediansFor(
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
function itemCandidateIds(item: { candidates: readonly { stampId: string }[] }): string[] | null {
  return item.candidates.length > 1 ? item.candidates.map((c) => c.stampId) : null;
}

/** Bundle catalog value + actual purchase cost over a set of already-enriched copies into a
 * `HoldingsSummary` (#179), reusing the same pure aggregators as the holdings bar (#134) so the
 * lot/PO summaries compare paid-vs-catalog exactly the way the Copies screen does. No extra
 * query — every enriched copy already carries its `value`, `costBasis`, and `lotStatus`.
 *
 * The market medians (#458) are the one thing that cannot be read off an enriched copy, so they
 * arrive as `readMarketMedians`' own map: this stays sync, and the caller — which has the
 * `collectionId` — does the one read. */
function summarizeHoldings(
  items: ItemListItem[],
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
  const costOf = (i: ItemListItem): HoldingsCostInput => ({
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
        median: copyMarketMedian({ ...i, candidateStampIds: itemCandidateIds(i) }, marketMedians),
        faultReductionPercent: i.faultReductionPercent,
      })),
      baseCurrency
    ),
  };
}

/** Whole-lot aggregates the paginated intake views need but can no longer compute client-side
 * once copies stream in pages (#172): header counts, the live cost-estimate denominator, the
 * derived lot label, and the issue-group headers. Computed by enriching the whole lot once. */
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
  const rows = await prisma.item.findMany({
    where: { collectionId, lotId },
    orderBy: { createdAt: "asc" },
    select: ITEM_LIST_SELECT,
  });
  const all = await enrichItemRows(collectionId, rows);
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
    noPhotoCount: all.filter((i) => i.photos.length === 0).length,
    apiReviewCount: all.filter((i) => i.apiReview !== null).length,
    estimateWeightBase: weightBase,
    derivedLabel: deriveLotLabel(all, maps),
    groupTree: buildGroupTree(matching, filters, areas),
    holdings: summarizeHoldings(
      all,
      baseCurrency,
      await marketMediansFor(
        collectionId,
        all.map((i) => ({ ...i, candidateStampIds: itemCandidateIds(i) }))
      ),
      await estimatesOfWholeLots(collectionId, all, baseCurrency)
    ),
    catalogBasis: lotCatalogBasis(all.map(catalogBasisCopyOf)),
  };
}

/** A copy as the cost-to-catalogue figure reads it (#1395): its frozen cost and the catalogue value
 * the lot's pool is split by (`closeLot` weighs by the same `value.baseAmount`). */
function catalogBasisCopyOf(i: ItemListItem): CatalogBasisCopy {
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
  const rows = await prisma.item.findMany({
    where: { collectionId, lot: { purchaseId } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: ITEM_LIST_SELECT,
  });
  const all = await enrichItemRows(collectionId, rows);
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
    noPhotoCount: all.filter((i) => i.photos.length === 0).length,
    lotWeightBase,
    groupTree: buildGroupTree(matching, filters, areas),
    holdings: summarizeHoldings(
      all,
      baseCurrency,
      await marketMediansFor(
        collectionId,
        all.map((i) => ({ ...i, candidateStampIds: itemCandidateIds(i) }))
      ),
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
  const rows = await prisma.item.findMany({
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

export async function deleteItem(ownerId: string, itemId: string): Promise<void> {
  const collectionId = await resolveItemCollection(itemId);
  await assertCollectionOwner(ownerId, collectionId);
  // Prisma cascade removes the copy's `Photo` rows, but not their stored bytes. Delete the
  // files first so no orphans are left behind (#112).
  await deletePhotoBytesForItem(itemId);
  await prisma.item.delete({ where: { id: itemId } });
}

/** Variant refinement trail for a copy, oldest change first. Each entry carries the
 * from/to stamp labels so the UI can render the change without extra lookups. */
export async function getItemVariantHistory(
  ownerId: string,
  itemId: string
): Promise<ItemVariantHistoryData[]> {
  const collectionId = await resolveItemCollection(itemId);
  await assertCollectionOwner(ownerId, collectionId);
  const rows = await prisma.itemVariantHistory.findMany({
    where: { itemId },
    orderBy: { changedAt: "asc" },
    select: {
      id: true,
      itemId: true,
      fromStampId: true,
      toStampId: true,
      changedAt: true,
      note: true,
      fromStamp: { select: { name: true, catalogNumbers: { select: { number: true } } } },
      toStamp: { select: { name: true, catalogNumbers: { select: { number: true } } } },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    itemId: row.itemId,
    fromStampId: row.fromStampId,
    toStampId: row.toStampId,
    fromStampLabel: stampLabel(row.fromStamp),
    toStampLabel: stampLabel(row.toStamp),
    changedAt: row.changedAt,
    note: row.note,
  }));
}

/** One stamp on a copy, with everything a screen needs to name it (#746) — the entry's own facts
 *  plus the stamp identity every list already draws: the catalog numbers **raw**, prefix-formatted
 *  by the caller against the stamp's own area, exactly as a copy row's are. */
export interface ItemStampSummary {
  /** The entry's id — what a remove or a reorder addresses. */
  id: string;
  stampId: string;
  /** Described components, not sheets of paper (ADR-0044 §4): a block of four is 1. */
  quantity: number;
  /** The **component's** own format — a block of four *on* this cover. Null = single, which is what
   *  it is for every entry of an ordinary copy, whose own `formatId` already describes it. */
  formatId: string | null;
  formatName: string | null;
  formatAbbreviation: string | null;
  /** The collector's order, `0..n-1` (ADR-0044 §8: it is what `{catalog}` enumerates). */
  sortOrder: number;
  stampName: string | null;
  catalogNumbers: { catalogVendorId: string; number: string }[];
  colnectId: string | null;
  unknownVariant: boolean;
  subtype: SubtypeLabel | null;
  /** The stamp's issue format (#2439), drawn as its chip (#2441); null is an ordinary stamp. */
  issueFormatId: string | null;
  /** The stamp's primary area and first issue — the context a copy row shows, and what the catalog
   *  numbers are prefix-formatted against. */
  areaId: string | null;
  issueId: string | null;
  issueName: string | null;
  issueYear: number | null;
}

/** The stamps one copy carries, and whether carrying them puts it outside the catalogue counts. */
export interface ItemStampsRead {
  /** `Item.stampCount` **as stored** — the summed quantity, derived by `item-stamps.ts` and read
   *  here rather than added up again: re-deriving it on a screen is how the column and the rows it
   *  is summed from start to disagree. */
  stampCount: number;
  /** More than one catalogue position on one indivisible piece, so a copy of none of them (#745). */
  multiStamp: boolean;
  entries: ItemStampSummary[];
}

/**
 * The stamps a copy carries, labelled — for the copy dialog that edits them (#746) and the copy's
 * own screen that shows them.
 *
 * The entries themselves come from `item-stamps.ts`, which owns their order, and are hydrated here
 * with the stamp identity, because that identity is a **copy read model**: `ItemListItem` builds the
 * same fields from the same columns, and a second spelling of "which issue is this stamp under" would
 * let the dialog and the row it was opened from name different issues for one stamp.
 */
export async function getItemStamps(ownerId: string, itemId: string): Promise<ItemStampsRead> {
  const collectionId = await resolveItemCollection(itemId);
  await assertCollectionOwner(ownerId, collectionId);
  const [{ stampCount }, entries] = await Promise.all([
    prisma.item.findUniqueOrThrow({ where: { id: itemId }, select: { stampCount: true } }),
    listItemStamps(ownerId, itemId),
  ]);

  const stampIds = [...new Set(entries.map((entry) => entry.stampId))];
  const formatIds = [
    ...new Set(entries.map((entry) => entry.formatId).filter((id): id is string => !!id)),
  ];
  const [stamps, formats] = await Promise.all([
    stampIds.length === 0
      ? Promise.resolve([])
      : prisma.stamp.findMany({
          where: { id: { in: stampIds } },
          select: {
            id: true,
            name: true,
            issueFormatId: true,
            catalogNumbers: { select: { catalogVendorId: true, number: true } },
            colnectId: true,
            stampAreaLinks: { select: { collectionAreaId: true, isPrimary: true } },
            canBeMainType: true, variants: { select: VARIANT_FLAG_SELECT },
            subtype: { select: { name: true, isDefault: true } },
            issueMemberships: {
              ...FIRST_ISSUE_MEMBERSHIP,
              select: { issue: { select: { id: true, name: true, year: true } } },
            },
          },
        }),
    formatIds.length === 0
      ? Promise.resolve([])
      : prisma.stampFormat.findMany({
          where: { id: { in: formatIds } },
          select: { id: true, name: true, abbreviation: true },
        }),
  ]);
  const byStamp = new Map(stamps.map((stamp) => [stamp.id, stamp]));
  const byFormat = new Map(formats.map((format) => [format.id, format]));

  return {
    stampCount,
    multiStamp: isMultiStampCount(stampCount),
    entries: entries.map((entry) => {
      const stamp = byStamp.get(entry.stampId);
      const format = entry.formatId ? byFormat.get(entry.formatId) : undefined;
      const firstIssue = stamp?.issueMemberships[0]?.issue ?? null;
      const primaryLink = stamp?.stampAreaLinks.find((link) => link.isPrimary);
      return {
        id: entry.id,
        stampId: entry.stampId,
        quantity: entry.quantity,
        formatId: entry.formatId,
        formatName: format?.name ?? null,
        formatAbbreviation: format?.abbreviation ?? null,
        sortOrder: entry.sortOrder,
        stampName: stamp?.name ?? null,
        catalogNumbers: stamp?.catalogNumbers ?? [],
        colnectId: stamp?.colnectId ?? null,
        unknownVariant: stamp ? isUnknownVariantStamp(stamp) : false,
        subtype: stamp ? subtypeLabel(stamp) : null,
        issueFormatId: stamp?.issueFormatId ?? null,
        areaId:
          primaryLink?.collectionAreaId ?? stamp?.stampAreaLinks[0]?.collectionAreaId ?? null,
        issueId: firstIssue?.id ?? null,
        issueName: firstIssue?.name ?? null,
        issueYear: firstIssue?.year ?? null,
      };
    }),
  };
}

/** First-class variant refinement (ADR-0007 §6): re-point an unknown-variant copy from
 * its base stamp to a **descendant** variant and append an `ItemVariantHistory` row, in
 * one transaction. The descendant guard keeps this a genuine refinement — a copy can only
 * be resolved to a more specific variant of the same stamp, never re-pointed elsewhere. */
export async function resolveItemVariant(
  ownerId: string,
  itemId: string,
  toStampId: string,
  note?: string | null
): Promise<ItemData> {
  const current = await prisma.item.findUnique({
    where: { id: itemId },
    select: {
      collectionId: true,
      stampId: true,
      deliveryState: true,
      candidates: { select: { stampId: true } },
    },
  });
  if (!current) throw new Error("Item not found.");
  await assertCollectionOwner(ownerId, current.collectionId);
  await assertStampInCollection(current.collectionId, toStampId);

  // A copy with a candidate set (#1651) is settled to one of its candidates, or to a variant of one:
  // the set is what is known about it, and the pointer — a shared ancestor, or across trees merely
  // the first candidate — is not.
  if (current.candidates.length > 0) {
    const candidateIds = current.candidates.map((c) => c.stampId);
    const item = await prisma.$transaction(async (tx) => {
      const tree = await loadCandidateTreeTx(tx, current.collectionId, [toStampId]);
      if (!variantChain(toStampId, tree).some((id) => candidateIds.includes(id))) {
        throw new Error("A copy can only be settled to one of its candidates, or a variant of one.");
      }
      await setCopyStampTx(tx, itemId, [toStampId], note);
      return tx.item.findUniqueOrThrow({ where: { id: itemId }, select: ITEM_SELECT });
    });
    return toItemData(item);
  }

  if (toStampId === current.stampId) {
    // Settled as the umbrella's own **main type** (#2873) — possible only where the umbrella can also
    // be one. The copy stays filed where it is, so no history row records a move.
    const stamp = await prisma.stamp.findUniqueOrThrow({
      where: { id: toStampId },
      select: { canBeMainType: true },
    });
    if (!stamp.canBeMainType) {
      throw new Error("Pick a variant different from the current stamp.");
    }
    const item = await prisma.$transaction(async (tx) => {
      await setCopyAsMainTypeTx(tx, itemId, true);
      return tx.item.findUniqueOrThrow({ where: { id: itemId }, select: ITEM_SELECT });
    });
    return toItemData(item);
  }
  if (!(await isDescendantStamp(toStampId, current.stampId))) {
    throw new Error("A copy can only be resolved to a variant of its current stamp.");
  }

  const item = await prisma.$transaction(async (tx) => {
    const updated = await tx.item.update({
      where: { id: itemId },
      data: { stampId: toStampId },
      select: ITEM_SELECT,
    });
    // …and the entry the pointer points at moves with it (ADR-0044 §2).
    await repointLeadingStampTx(tx, itemId, toStampId);
    await tx.itemVariantHistory.create({
      data: {
        itemId,
        fromStampId: current.stampId,
        toStampId,
        note: note ?? null,
      },
    });
    return updated;
  });
  return toItemData(item);
}

/** True when `stampId` is a descendant (child, grandchild, …) of `ancestorId` by walking
 * the variant tree upward. Bounded by the tree depth; the collection scope is already
 * asserted by the caller. */
async function isDescendantStamp(
  stampId: string,
  ancestorId: string
): Promise<boolean> {
  let cursor: string | null = stampId;
  // Guard against cycles/very deep trees; variant trees are shallow in practice.
  for (let hops = 0; cursor && hops < 50; hops++) {
    const node: { parentId: string | null } | null = await prisma.stamp.findUnique({
      where: { id: cursor },
      select: { parentId: true },
    });
    if (!node) return false;
    if (node.parentId === ancestorId) return true;
    cursor = node.parentId;
  }
  return false;
}

// Copy valuation (ADR-0007 §7) lives in `item-valuation.ts`, below both this module and
// `market-values.ts` so the two can share it without importing each other. Re-exported here
// because every existing caller reaches it through `items.ts`.
// `valuateItemsByIds` moved there too (#1696), so the cost-estimate read can value a lot's copies
// without importing this module back.
export { valuateItemRows, valuateItemsByIds, type ValuationRow } from "./item-valuation";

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
  const rows = await prisma.item.findMany({
    where,
    select: HOLDINGS_ROW_SELECT,
  });

  return (await makeHoldingsSummarizer(collectionId, rows))();
}

/** The copy fields a holdings summary is computed from — everything {@link makeHoldingsSummarizer}
 * reads, so any query feeding it can be checked against one shape. */
const HOLDINGS_ROW_SELECT = {
  id: true,
  stampId: true,
  conditionId: true,
  certificateStatusId: true,
  formatId: true,
  costBasis: true,
  lotId: true,
  // `purchase.kind` tells an opening value from a purchase cost (#1324).
  lot: { select: { status: true, price: true, purchase: { select: { kind: true } } } },
  // The two axes `isHeld` reads (#396) — which side of the summary a copy lands on.
  disposedAt: true,
  deliveryState: true,
  // A piece contributes the value its method computes, or counts as unpriced (#2359).
  ...COPY_VALUATION_SELECT,
  stamp: { select: { parentId: true, canBeMainType: true, variants: { select: VARIANT_FLAG_SELECT } } },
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
  const valuationRows: ValuationRow[] = rows.map((row) => ({
    id: row.id,
    stampId: row.stampId,
    conditionId: row.conditionId,
    certificateStatusId: row.certificateStatusId,
    formatId: row.formatId,
    unknownVariant: isUnknownVariantCopy(row.stamp, row.asMainType),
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
        ...lotCostInputs(row.lot),
        openingBalance: lotIsOpeningBalance(row.lot),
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
  const rows = await prisma.item.findMany({
    where: buildItemWhere(collectionId, filters, null),
    select: {
      ...HOLDINGS_ROW_SELECT,
      stamp: {
        select: {
          ...HOLDINGS_ROW_SELECT.stamp.select,
          stampAreaLinks: { select: { collectionAreaId: true } },
        },
      },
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
  const rows = await prisma.item.findMany({
    where: buildItemWhere(collectionId, filters, null),
    select: {
      ...HOLDINGS_ROW_SELECT,
      stamp: {
        select: {
          ...HOLDINGS_ROW_SELECT.stamp.select,
          stampAreaLinks: { select: { collectionAreaId: true } },
        },
      },
    },
  });
  const summarize = await makeHoldingsSummarizer(collectionId, rows);
  return summarize(
    copyIdsOutsideSubtrees(
      areas,
      rows.map((row) => ({
        id: row.id,
        areaIds: row.stamp.stampAreaLinks.map((link) => link.collectionAreaId),
      })),
      areaIds
    )
  );
}

/** Holdings summary over an explicit set of copy ids (#317) — the copies sitting under a set of
 * offers, deduplicated by the caller. Ownership is the caller's to assert; ids are still scoped to
 * the collection here so a stray id cannot pull a foreign copy into the total. */
export async function getHoldingsValuationForItems(
  collectionId: string,
  itemIds: string[]
): Promise<HoldingsSummary> {
  return (await getHoldingsValuationByGroup(collectionId, [{ key: "", itemIds }])).get("")!;
}

/** Holdings summaries for several overlapping copy sets at once (#317): the offer summary's whole
 * filtered set alongside each platform's slice of it. Every copy is fetched and valued once, so
 * adding a platform costs an aggregation, not a valuation. Returned as group key → summary; a group
 * with no copies gets an all-zero summary rather than being absent. */
export async function getHoldingsValuationByGroup(
  collectionId: string,
  groups: { key: string; itemIds: string[] }[]
): Promise<Map<string, HoldingsSummary>> {
  const allIds = [...new Set(groups.flatMap((g) => g.itemIds))];
  const rows =
    allIds.length === 0
      ? []
      : await prisma.item.findMany({
          where: { id: { in: allIds }, collectionId },
          select: HOLDINGS_ROW_SELECT,
        });
  const summarize = await makeHoldingsSummarizer(collectionId, rows);
  return new Map(groups.map((g) => [g.key, summarize(g.itemIds)]));
}

export interface ItemYearFacet {
  /** null represents the "No year" bucket. */
  year: number | null;
  count: number;
  /** Of `count`, the copies whose stamp is inside a speaking collecting goal's scope (#3169);
   *  absent while no goal speaks. */
  goalCount?: number;
}

/**
 * Rows per area for the Copies rail's counts (#843), each area's **own** copies — the roll-up onto
 * parents is the client's (`rollUpAreaCounts`), which is where the subtree scope (#385) lives.
 *
 * The mirror of {@link listItemYearFacets}: that one drops the year and keeps the areas, this one
 * drops the area selection and keeps the year, so each row promises what selecting it would list.
 * With no year picked the two are counted over one `where` and an area's number is the sum of the
 * years drawn under it.
 *
 * Counted in memory for the same reason the year facets are, and one more besides: the area lives
 * on the related stamp, through a link table `groupBy` cannot reach. A copy whose stamp is filed in
 * two areas is counted under both — each of those areas would show it — so the rail's numbers need
 * not add up to the length of the list. Only the link ids come back, so the cost is one narrow scan
 * of the filtered set rather than a page of enriched copies.
 */
export async function listItemAreaFacets(
  ownerId: string,
  collectionId: string,
  filters: Omit<ItemListFiltersPaginated, "areaIds" | "offset" | "pageSize" | "sortBy" | "sortDir">
): Promise<AreaFacet[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const locationIds = await resolveLocationScope(collectionId, filters);
  const where = await withDerivedFilters(
    collectionId,
    filters,
    buildItemWhere(collectionId, filters, locationIds)
  );
  const rows = await prisma.item.findMany({
    where,
    select: { stamp: { select: { stampAreaLinks: { select: { collectionAreaId: true } } } } },
  });
  const counts = new Map<string, number>();
  for (const row of rows) {
    // A copy whose stamp is filed nowhere is counted under `NO_AREA` (#1401), the rail's *No area*
    // entry — an id no tree holds, so the roll-up (`rollUpAreaCounts`) never draws it as an area.
    const areaIds =
      row.stamp.stampAreaLinks.length > 0
        ? row.stamp.stampAreaLinks.map((link) => link.collectionAreaId)
        : [NO_AREA];
    for (const areaId of areaIds) counts.set(areaId, (counts.get(areaId) ?? 0) + 1);
  }
  return [...counts.entries()].map(([areaId, count]) => ({ areaId, count }));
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
  const rows = await prisma.item.findMany({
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
          ...HOLDINGS_ROW_SELECT.stamp.select,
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

/** Distinct issued years (of the linked stamps) present in the copy list for the
 * given filters (year filter itself is ignored), each with a count of matching
 * copies. Sorted ascending, null ("No year") last (#703). Mirrors the stamps list year
 * facets (#142); the year lives on the related stamp so counts are aggregated in
 * memory rather than via `groupBy` (which cannot group by a relation field). */
export async function listItemYearFacets(
  ownerId: string,
  collectionId: string,
  filters: Omit<ItemListFiltersPaginated, "year" | "offset" | "pageSize" | "sortBy" | "sortDir">
): Promise<ItemYearFacet[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const locationIds = await resolveLocationScope(collectionId, filters);
  const where = await withDerivedFilters(
    collectionId,
    filters,
    buildItemWhere(collectionId, filters, locationIds)
  );
  const scopes = await speakingGoalScopes(collectionId, filters.goal?.goalId);
  const rows = await prisma.item.findMany({
    where,
    select: {
      stamp: {
        select: {
          issuedYear: true,
          // Only while a goal speaks (#3169): the areas are what its scope reads.
          ...(scopes.length > 0 ? { stampAreaLinks: { select: { collectionAreaId: true } } } : {}),
        },
      },
    },
  });
  const counts = new Map<number | null, number>();
  const inGoals = scopes.length > 0 ? new Map<number | null, number>() : null;
  for (const row of rows) {
    const y = row.stamp.issuedYear;
    counts.set(y, (counts.get(y) ?? 0) + 1);
    if (inGoals) {
      // The copy's stamp inside a speaking goal's scope — `stampInScope`, the scope's own rule.
      const stamp = {
        areaIds: (row.stamp.stampAreaLinks ?? []).map((link) => link.collectionAreaId),
        issuedYear: y,
      };
      if (scopes.some((scope) => stampInScope(scope, stamp))) inGoals.set(y, (inGoals.get(y) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([year, count]) => ({
      year,
      count,
      ...(inGoals ? { goalCount: inGoals.get(year) ?? 0 } : {}),
    }))
    .sort((a, b) => {
      // Oldest first (#703): the facet is a timeline of the collection, and a collector scanning it
      // for a period reads it the way the album is arranged. "No year" stays last either way — it is
      // not a point on that line.
      if (a.year === null) return 1;
      if (b.year === null) return -1;
      return a.year - b.year;
    });
}
