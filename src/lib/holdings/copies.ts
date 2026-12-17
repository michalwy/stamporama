// The copies core (#3307, ADR-0092): a copy's (`Item`) writes and single-copy reads — create, update,
// dispose, restore, delete, the variant history, the stamps a copy carries, the number allocators —
// and the checks they share. The list read models (the Copies list, its groups and facets, holdings
// values) are in the files beside this one and import it; nothing here imports them.

import { type Franking, type ValuationMethod } from "../piece-valuation";
import "server-only";
import type { StoredApiReview } from "../auction-review";
import { prisma, type DbTransaction } from "../db";
import { COPY_CONDITION_WHERE } from "../condition-price-only";
import { assertCopyFormatInCollection } from "../stamp-formats";
import { isFaultReduction, type ValueModifier } from "../valuation";
import { assertValueModifier, valueModifierColumns } from "../value-modifier";
import {
  isUnknownVariantStamp,
  subtypeLabel,
  VARIANT_FLAG_SELECT,
  type SubtypeLabel,
} from "../variant-classification";
import { deletePhotoBytesForItem } from "../photos";
import {
  createLeadingEntriesTx,
  listItemStamps,
  repointLeadingStampTx,
  setCopyAsMainTypeTx,
  setItemStampsTx,
  validateItemStampEntries,
  type ItemStampEntryInput,
} from "../item-stamps";
import { settleCopyConditionsTx } from "../item-condition";
import { clearCandidatesTx, loadCandidateTreeTx, setCopyStampTx } from "../item-candidates";
import { variantChain } from "../candidate-set-rules";
import { isMultiStampCount } from "../multi-stamp";
import { CLOSED_OFFER_STATES } from "../offer-rules";
import { isDeliveryState, isDelivered } from "../delivery-state";
import { disposalNoteRequired, isDisposalReason, type DisposalReason } from "../disposal";
import { setMoveSourceTx, takeOffLocationTx, type MoveSource } from "../location-moves";
import {
  cleanCertificateText,
  dateOfCertificateIso,
  isCertificateDate,
  isCertificateVerdict,
  isoOfCertificateDate,
  type CopyCertificateDetails,
} from "../certificate-details";

// Server-side CRUD for physical copies (`Item`), collection-scoped. See ADR-0007
// and #98. One Item row per physical copy owned; `stampId` links to a stamp at any
// variant-tree level (base = unknown variant, variant row = identified). Updating
// `stampId` re-points the copy in place and appends an `ItemVariantHistory` row in
// the same transaction (variant refinement, ADR-0007 §6).

export async function assertCollectionOwner(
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

export async function resolveItemCollection(itemId: string): Promise<string> {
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

export const ITEM_SELECT = {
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
export function toItemData(row: {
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
export const FIRST_ISSUE_MEMBERSHIP = { orderBy: { issueId: "asc" }, take: 1 } as const;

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
