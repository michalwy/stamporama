// A copy's (`Item`) writes on behalf of its purchase lot (#3312, ADR-0092): the copies module owns
// the copy table, so the purchase lot (`lots.ts`, intake) decides *what* happens to its copies —
// which ones, whether the lots are open, whether a copy may go — and calls these to write it.
//
// Each takes the caller's client: a transaction (`tx`) when the write is one step of the caller's
// own transaction, or `prisma` when it stands alone. None of them checks ownership or a lot's
// status; the caller has done that before it calls, exactly as it did when the writes were inline.

import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "../db";
import { copyPhotoStorageRefs, type PhotoStorageRef } from "../photos";
import { settleCopyConditionsTx } from "../item-condition";
import { applyItemTagChanges, hasItemTagChanges } from "../tags";
import { applyItemFaultChanges, hasItemFaultChanges } from "../faults";
import { isFaultReduction, type ValueModifier } from "../valuation";
import { assertValueModifier, valueModifierColumns } from "../value-modifier";
import { inCollectionForDelivery } from "../delivery-state";
import { setMoveSourceTx, type MoveSource } from "../location-moves";

// ---------------------------------------------------------------------------
// Creating and deleting a lot's copies
// ---------------------------------------------------------------------------

/** The columns an intake writes on a copy it creates on a lot (#121) — `intakeStamps` decides them. */
export type LotCopyCreateData = Prisma.ItemCreateManyInput;

/** What the intake needs back of each copy it created: its id, number and stamp. */
export interface CreatedLotCopy {
  id: string;
  itemNo: number;
  stampId: string;
}

const CREATED_LOT_COPY_SELECT = { id: true, itemNo: true, stampId: true } as const;

/** Create one copy on a lot (the single-stamp intake that carries photos, #148). */
export async function createLotCopyTx(
  tx: DbTransaction,
  data: LotCopyCreateData
): Promise<CreatedLotCopy> {
  return tx.item.create({ data, select: CREATED_LOT_COPY_SELECT });
}

/** Create several copies on a lot at once, handing each one back (intake, #121, #596). */
export async function createLotCopiesTx(
  tx: DbTransaction,
  data: LotCopyCreateData[]
): Promise<CreatedLotCopy[]> {
  return tx.item.createManyAndReturn({ data, select: CREATED_LOT_COPY_SELECT });
}

// A delete hands back where the deleted copies' photo files are (#3337): the cascade drops the
// `Photo` rows with the copies, never the stored files, and the files may go only once the
// caller's transaction has committed — `deletePhotoStorageRefs` in `photos.ts`, after it.

/** Delete every copy of a lot, the step before the lot itself is deleted (#121). Returns the
 *  deleted copies' photo files, for the caller to delete after its commit. */
export async function deleteLotCopiesTx(
  tx: DbTransaction,
  collectionId: string,
  lotId: string
): Promise<PhotoStorageRef[]> {
  const where = { lotId, collectionId };
  const files = await copyPhotoStorageRefs(tx, where);
  await tx.item.deleteMany({ where });
  return files;
}

/** Delete one copy taken off its lot (ADR-0009 §5, #121). The caller has asserted its owner.
 *  Returns its photo files, for the caller to delete after its commit. */
export async function deleteLotCopyTx(
  tx: DbTransaction,
  itemId: string
): Promise<PhotoStorageRef[]> {
  const files = await copyPhotoStorageRefs(tx, { id: itemId });
  await tx.item.delete({ where: { id: itemId } });
  return files;
}

/** Delete the named copies taken off their lots (#3010). The caller has refused the ones that may
 *  not go. Returns their photo files, for the caller to delete after its commit. */
export async function deleteLotCopiesByIdTx(
  tx: DbTransaction,
  collectionId: string,
  itemIds: string[]
): Promise<PhotoStorageRef[]> {
  const where = { id: { in: itemIds }, collectionId };
  const files = await copyPhotoStorageRefs(tx, where);
  await tx.item.deleteMany({ where });
  return files;
}

// ---------------------------------------------------------------------------
// Moving copies between lots
// ---------------------------------------------------------------------------

/**
 * Put copies on an open lot — the named ones, or every copy of the given lots — and return how many
 * moved. The cost basis is written when a lot closes, so a copy joining an open lot has a pending
 * one; setting it explicitly keeps that invariant true whichever way the copy arrived (#388, #1918).
 */
export async function setCopiesLotTx(
  tx: DbTransaction,
  collectionId: string,
  copies: { itemIds: string[] } | { fromLotIds: string[] },
  lotId: string
): Promise<number> {
  const where: Prisma.ItemWhereInput =
    "itemIds" in copies
      ? { id: { in: copies.itemIds }, collectionId }
      : { lotId: { in: copies.fromLotIds }, collectionId };
  const { count } = await tx.item.updateMany({ where, data: { lotId, costBasis: null } });
  return count;
}

// ---------------------------------------------------------------------------
// Cost basis: frozen at close, pending again on reopen (ADR-0009 §3)
// ---------------------------------------------------------------------------

/**
 * Freeze the cost-basis snapshots a lot close computed (ADR-0009 §3.5): one `updateMany` per
 * distinct value (#173), and a pending (null) basis for the copies that were not delivered.
 */
export async function freezeCopyCostBasesTx(
  tx: DbTransaction,
  byBasis: readonly { costBasis: Prisma.Decimal; itemIds: string[] }[],
  pendingItemIds: readonly string[]
): Promise<void> {
  for (const { costBasis, itemIds } of byBasis) {
    await tx.item.updateMany({ where: { id: { in: itemIds } }, data: { costBasis } });
  }
  if (pendingItemIds.length > 0) {
    await tx.item.updateMany({
      where: { id: { in: [...pendingItemIds] } },
      data: { costBasis: null },
    });
  }
}

/** Return every copy of a reopened lot to a pending (null) cost basis (ADR-0009 §5). */
export async function clearLotCostBasesTx(
  tx: DbTransaction,
  collectionId: string,
  lotId: string
): Promise<void> {
  await tx.item.updateMany({ where: { lotId, collectionId }, data: { costBasis: null } });
}

// ---------------------------------------------------------------------------
// Arrival
// ---------------------------------------------------------------------------

/**
 * A purchase arrived (#121): its `ordered` copies become `to_sort`, and — when a location is given —
 * every not-yet-sorted copy of it (`ordered` or `to_sort`) is filed there. Returns how many copies
 * became `to_sort`.
 */
export async function markPurchaseCopiesArrivedTx(
  tx: DbTransaction,
  collectionId: string,
  purchaseId: string,
  locationId: string | null
): Promise<number> {
  const moved = await tx.item.updateMany({
    where: { collectionId, lot: { purchaseId }, deliveryState: "ordered" },
    data: { deliveryState: "to_sort" },
  });
  if (locationId) {
    await tx.item.updateMany({
      where: {
        collectionId,
        lot: { purchaseId },
        deliveryState: { in: ["ordered", "to_sort"] },
      },
      data: { locationId },
    });
  }
  return moved.count;
}

// ---------------------------------------------------------------------------
// Bulk changes during sorting and from the Copies list
// ---------------------------------------------------------------------------

export interface CopyBulkChanges {
  locationId?: string | null;
  /** The in-location ref written on the filed copies (#565) — the ref card the transport card
   * carries. Only meaningful alongside a `locationId`, since a ref identifies a place *within* a
   * location; sending one without is refused rather than silently dropped. Empty/blank clears it,
   * and clearing the location clears the ref with it (a ref means nothing on an unfiled copy). */
  locationRef?: string | null;
  deliveryState?: string;
  inCollection?: boolean;
  forSale?: boolean;
  forTrade?: boolean;
  markSorted?: boolean;
  /** Mark-sorted only (#274): leave every copy's disposition exactly as it is, instead of
   * writing the given flags or falling back to `inCollection`. The location and the
   * `delivered` transition still apply — this is the disposition's "leave as is", mirroring
   * the one the location picker already offers. Ignored when any flag is given. */
  keepDisposition?: boolean;
  /**
   * The grade every targeted copy is re-stated to (#723). No null: a copy is always in some
   * condition (`Item.conditionId` is not nullable), so this axis has a *leave alone* and a value,
   * and never a third "none".
   */
  conditionId?: string;
  /** The certificate status written on the copies (#723). Present-but-`null` is *no certificate* —
   * a value on this axis rather than the absence of an answer (ADR-0006 §2), which is exactly why
   * it is `null` and not `undefined`: absent still means leave it alone. */
  certificateStatusId?: string | null;
  /** The physical format written on the copies (#723). Present-but-`null` is *single* (ADR-0020),
   * the same distinction the certificate above draws. */
  formatId?: string | null;
  /**
   * Tags put **on** every targeted copy (#1181), and tags taken **off** them. Deliberately two
   * lists rather than one set: the tags this pass does not name are left exactly as they are on
   * each copy, which is the *leave as is* rule every other field here already follows. A set would
   * flatten a mixed drawer onto whatever the dialog happened to be showing, and unlike a condition
   * or a location a copy carries any number of these — there is no single value to state.
   *
   * Written through `applyItemTagChanges` in `tags.ts`, inside this module's own transaction, so a
   * bulk edit remains **one** act: a failure half way leaves neither the fields nor the labels
   * written. Ids that are not the collection's own are dropped there rather than refused.
   */
  addTagIds?: string[];
  removeTagIds?: string[];
  /** Faults put on and taken off every targeted copy (#1557) — the tags' two lists exactly, written
   *  through `applyItemFaultChanges` in `faults.ts` inside the same transaction. */
  addFaultIds?: string[];
  removeFaultIds?: string[];
  /** The value reduction for faults written on every targeted copy (#1560): a whole percentage from
   *  1 to 100, or present-but-`null` to clear it — a value on this axis, like the certificate's. */
  faultReductionPercent?: number | null;
  /** The value modifier written on every targeted copy (#2357), or present-but-`null` to clear it —
   *  a value on this axis, like the fault reduction. */
  valueModifier?: ValueModifier | null;
}

/** The three identity axes a bulk change can re-state (#723), as a group: they are validated
 * together, written together, and are together the reason a bulk change can be more than a filing.
 * True when `changes` names any of them. */
export function hasVariantChange(changes: CopyBulkChanges): boolean {
  return (
    changes.conditionId !== undefined ||
    changes.certificateStatusId !== undefined ||
    changes.formatId !== undefined
  );
}

/** Apply the bulk `changes` to every copy matching `baseWhere`, in the caller's transaction. The
 * `baseWhere` is trusted to already scope to owner copies in a single collection, and the changes
 * to have been validated (the callers in `lots.ts` assert both). Shared by the id-list and
 * server-scoped bulk entry points (#121/#172). */
export async function applyCopyBulkChangesTx(
  tx: DbTransaction,
  collectionId: string,
  baseWhere: Prisma.ItemWhereInput,
  changes: CopyBulkChanges,
  move: MoveSource
): Promise<void> {
  const hasDisposition =
    changes.inCollection !== undefined ||
    changes.forSale !== undefined ||
    changes.forTrade !== undefined;
  if (changes.locationId !== undefined) {
    await setMoveSourceTx(tx, move);
    await tx.item.updateMany({
      where: baseWhere,
      data: changes.locationId
        ? {
            locationId: changes.locationId,
            // The ref rides with the location it belongs to, so filing a batch onto one card is
            // a single write (#565). Absent means "leave whatever each copy carries" — the plain
            // move action still has no ref to say anything about.
            ...(changes.locationRef !== undefined
              ? { locationRef: changes.locationRef?.trim() || null }
              : {}),
          }
        : { locationId: null, locationRef: null },
    });
  }
  if (hasVariantChange(changes)) {
    // The three identity axes in **one** write (#723): they are the same act — a batch relabelled
    // as a better grade is routinely the batch whose certificate has just come back — and a
    // separate `updateMany` each would be three passes over the same rows for one decision.
    // A `null` here is a value (no certificate, single), which is why presence and not
    // truthiness decides what is written.
    await tx.item.updateMany({
      where: baseWhere,
      data: {
        ...(changes.conditionId ? { conditionId: changes.conditionId } : {}),
        ...(changes.certificateStatusId !== undefined
          ? { certificateStatusId: changes.certificateStatusId }
          : {}),
        ...(changes.formatId !== undefined ? { formatId: changes.formatId } : {}),
      },
    });
    // A piece keeps no condition the batch was given, and a batch moved off a format with a kind
    // must have been given one in the same change (#2383).
    const touched = await tx.item.findMany({ where: baseWhere, select: { id: true } });
    await settleCopyConditionsTx(
      tx,
      touched.map((row) => row.id)
    );
  }
  if (changes.faultReductionPercent !== undefined) {
    if (changes.faultReductionPercent !== null && !isFaultReduction(changes.faultReductionPercent)) {
      throw new Error("The value reduction must be a whole percentage from 1 to 100.");
    }
    await tx.item.updateMany({
      where: baseWhere,
      data: { faultReductionPercent: changes.faultReductionPercent },
    });
  }
  if (changes.valueModifier !== undefined) {
    assertValueModifier(changes.valueModifier);
    await tx.item.updateMany({
      where: baseWhere,
      data: valueModifierColumns(changes.valueModifier),
    });
  }
  if (hasItemTagChanges(changes) || hasItemFaultChanges(changes)) {
    // The changes here that cannot be an `updateMany`: a tag or a fault is a row in a join table,
    // so the targeted copies have to be named. Resolved **inside** the transaction and only when
    // the pass actually carries tags or faults, so the scoped write (#172) pays for the extra read
    // exactly when it is asked for them and never otherwise.
    const targeted = (await tx.item.findMany({ where: baseWhere, select: { id: true } })).map(
      (r) => r.id
    );
    await applyItemTagChanges(tx, collectionId, targeted, changes);
    await applyItemFaultChanges(tx, collectionId, targeted, changes);
  }
  if (changes.deliveryState) {
    const inCollection = inCollectionForDelivery(changes.deliveryState);
    await tx.item.updateMany({
      where: baseWhere,
      data: {
        deliveryState: changes.deliveryState,
        ...(inCollection !== undefined ? { inCollection } : {}),
      },
    });
  }
  const dispositionData = {
    ...(changes.inCollection !== undefined ? { inCollection: changes.inCollection } : {}),
    ...(changes.forSale !== undefined ? { forSale: changes.forSale } : {}),
    ...(changes.forTrade !== undefined ? { forTrade: changes.forTrade } : {}),
  };
  if (changes.markSorted) {
    // Mark-sorted transitions only the not-yet-sorted copies to `delivered`, and files them
    // with the chosen disposition — or `inCollection` by default when none was given, unless
    // `keepDisposition` asks for each copy's own to be left standing (#274). The disposition
    // rides along here (same filtered set) rather than in the block below.
    const sortedDisposition = hasDisposition
      ? dispositionData
      : changes.keepDisposition
        ? {}
        : { inCollection: true };
    await tx.item.updateMany({
      where: { AND: [baseWhere, { deliveryState: { in: ["ordered", "to_sort", "in_transit"] } }] },
      data: { deliveryState: "delivered", ...sortedDisposition },
    });
  } else if (hasDisposition) {
    await tx.item.updateMany({ where: baseWhere, data: dispositionData });
  }
}
