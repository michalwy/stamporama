// The stamp writes that change the variant tree under copies (#3308, ADR-0092), split out of
// `stamps.ts`: deleting a stamp, and the stamp form's save when it changes the subtype. Besides the
// catalogue write each re-derives the copies identified as one of several candidate stamps
// (`refreshCandidateCopiesTx`, holdings) in the same transaction, so they sit in the composition
// layer, above both modules; the catalogue core knows nothing of copies.

import "server-only";
import { assertIssueFormatInCollection } from "../stamp-issue-formats";
import { stampSizeProfileWrite } from "../catalog/stamp-size-profile";
import { assertStampFormReferences } from "../catalog/collection-references";
import type { DbTransaction } from "../db";
import { collectionDb } from "../db-handles";
import { deletePhotoStorageRefs, stampPhotoStorageRefs, type PhotoStorageRef } from "../photos";
import { recomputeStampSortKeys } from "../catalog-sort-key-recompute";
import { putStampOnChecklists, syncChecklistsToIssueOrder } from "../checklists";
import { settleUmbrellaPrices, wouldActAsVariant } from "../umbrella-prices";
import { refreshCandidateCopiesTx } from "../item-candidates";
import type { UmbrellaPricesPolicy, UmbrellaWithOwnPrices } from "../umbrella-prices-question";
import type { TranslationValueMap } from "../translations";
import { pickStampAttributeWrites, type StampAttributeInput } from "../stamp-attribute-kinds";
import {
  type CatalogPriceInput,
  assertStampOwner,
  syncStampTranslations,
} from "../stamps";
import { NotFoundError } from "../platform/not-found";

/**
 * Clear the way for a stamp to be deleted: remove the copies that are copies *of* it, then refuse if
 * any piece still **carries** it (ADR-0044 §3).
 *
 * This *is* the ADR's `Restrict` on `ItemStamp.stampId`, enforced here rather than by the constraint.
 * It cannot be a constraint: PostgreSQL checks a RESTRICT immediately, before the referential actions
 * queued beside it have run, so it fired on the entry of every perfectly ordinary copy — whose own
 * cascade was about to remove it anyway — and made a whole collection undeletable. The migration that
 * introduces the table carries the measurement.
 *
 * The `deleteMany` is therefore load-bearing twice over: it is the deletion the cascade used to do,
 * and it is what leaves the check below looking only at the case worth refusing — an entry on
 * **another** piece, a cover whose leading stamp is a different one and which the collector still
 * owns. Deleting the catalogue position out from under that piece would quietly rewrite what it is,
 * so the collector is told which copy to edit first instead.
 */
async function clearStampFromCopiesTx(
  tx: DbTransaction,
  stampId: string
): Promise<void> {
  // A stamp named as one of a copy's possible identities (#1651) is refused for the reason a carried
  // one is: deleting it would quietly rewrite what that copy might be. Asked before the copies *of*
  // the stamp are removed, since a set's pointer is one of the stamps it names.
  const candidate = await tx.itemCandidate.findFirst({
    where: { stampId },
    select: { item: { select: { itemNo: true } } },
  });
  if (candidate) {
    throw new Error(
      `This stamp is one of the possible variants of copy #${candidate.item.itemNo}. Settle or narrow that copy before deleting the stamp.`
    );
  }
  await tx.item.deleteMany({ where: { stampId } });
  const carried = await tx.itemStamp.findFirst({
    where: { stampId },
    select: { item: { select: { itemNo: true } } },
  });
  if (carried) {
    throw new Error(
      `This stamp is one of the stamps on copy #${carried.item.itemNo}. Take it off that copy before deleting the stamp.`
    );
  }
}

async function deleteStampTreeTx(
  tx: DbTransaction,
  stampId: string,
  files: PhotoStorageRef[]
): Promise<void> {
  const children = await tx.stamp.findMany({
    where: { parentId: stampId },
    select: { id: true },
  });
  for (const child of children) {
    await deleteStampTreeTx(tx, child.id, files);
  }
  // Read before the copies and the stamp go: the cascade takes the rows, never the files (#3347).
  files.push(...(await stampPhotoStorageRefs(tx, [stampId])));
  await clearStampFromCopiesTx(tx, stampId);
  await tx.stamp.delete({ where: { id: stampId } });
}

/** Delete one stamp and bring its variants up a level, answering the issues it was filed under. The
 *  caller re-derives the candidate copies and the checklists' order once it has deleted what it deletes. */
async function deleteStampAloneTx(tx: DbTransaction, stampId: string, files: PhotoStorageRef[]): Promise<string[]> {
  const stamp = await tx.stamp.findUniqueOrThrow({
    where: { id: stampId },
    select: { parentId: true },
  });
  await tx.stamp.updateMany({
    where: { parentId: stampId },
    data: { parentId: stamp.parentId },
  });
  const issues = await tx.issueMember.findMany({ where: { stampId }, select: { issueId: true } });
  files.push(...(await stampPhotoStorageRefs(tx, [stampId])));
  await clearStampFromCopiesTx(tx, stampId);
  await tx.stamp.delete({ where: { id: stampId } });
  return issues.map((m) => m.issueId);
}

export async function deleteStamp(
  ownerId: string,
  collectionId: string,
  stampId: string,
  mode: "cascade" | "reparent" = "cascade"
): Promise<void> {
  await assertStampOwner(ownerId, collectionId, stampId);

  // The photo files of every stamp actually removed and of the copies removed with it, read inside
  // the transaction before the rows go and deleted after the commit (Prisma's cascade drops the
  // `Photo` rows, but not the stored files — #137, #3347; a read after the commit finds nothing).
  // A refused delete rolls back and deletes no file. Reparent removes only the target; cascade
  // removes the whole subtree.
  const files: PhotoStorageRef[] = [];

  if (mode === "reparent") {
    await collectionDb(collectionId).$transaction(async (tx) => {
      const issueIds = await deleteStampAloneTx(tx, stampId, files);
      // The children moved up a level, which can join or split the variant trees a candidate set
      // spans (#1651).
      await refreshCandidateCopiesTx(tx, collectionId);
      // ...and changes how the issue's tree reads down the page, which a checklist following the
      // issue reads too (#2208).
      await syncChecklistsToIssueOrder(tx, issueIds);
    });
  } else {
    await collectionDb(collectionId).$transaction(async (tx) => {
      await deleteStampTreeTx(tx, stampId, files);
    });
  }

  await deletePhotoStorageRefs(files);
}

/**
 * {@link deleteStamp} in its `reparent` mode over several stamps **in one transaction** (#3789): all
 * of them go or none does, in the order given — a variant before the stamp it hangs under. It is the
 * write of a file import's revert, so, unlike the screen's delete, **it never takes a copy**: a stamp
 * that has one refuses the whole call.
 */
export async function deleteStampsWithoutCopies(ownerId: string, collectionId: string, stampIds: readonly string[]): Promise<void> {
  if (stampIds.length === 0) return;
  for (const stampId of stampIds) await assertStampOwner(ownerId, collectionId, stampId);
  const files: PhotoStorageRef[] = [];
  await collectionDb(collectionId).$transaction(async (tx) => {
    const copy = await tx.item.findFirst({ where: { collectionId, stampId: { in: [...stampIds] } }, select: { itemNo: true } });
    if (copy) throw new Error(`Copy #${copy.itemNo} is a copy of one of these stamps.`);
    const issueIds = new Set<string>();
    for (const stampId of stampIds) {
      for (const issueId of await deleteStampAloneTx(tx, stampId, files)) issueIds.add(issueId);
    }
    await refreshCandidateCopiesTx(tx, collectionId);
    await syncChecklistsToIssueOrder(tx, [...issueIds]);
  });
  await deletePhotoStorageRefs(files);
}

/** Whether the stamp hangs under a parent — the only kind *on Colnect as its parent item* means
 *  anything on (#3053). */
async function hasParent(tx: DbTransaction, stampId: string): Promise<boolean> {
  const row = await tx.stamp.findUniqueOrThrow({ where: { id: stampId }, select: { parentId: true } });
  return row.parentId !== null;
}


export async function updateStampWithCatalog(
  ownerId: string,
  collectionId: string,
  stampId: string,
  data: {
    name?: string | null;
    issuedDay?: number | null;
    issuedMonth?: number | null;
    issuedYear?: number | null;
    catalogNumbers: { catalogVendorId: string; number: string }[];
    catalogPrices?: CatalogPriceInput[];
    // Colnect item-ID (#247). `undefined` leaves the stored value untouched (callers whose
    // form doesn't render the field); a string sets it; `null`/"" clears it.
    colnectId?: string | null;
    /** Per-language `name` overrides (#296), keyed by ISO 639-1 code then field key. Omitted
     * (undefined) by callers whose form doesn't render them, leaving every row untouched. */
    translations?: TranslationValueMap;
    /** Which checklists of {@link checklistIssueId} the stamp should be on afterwards (#531).
     *  `undefined` leaves every membership untouched — callers whose form does not render the
     *  field. Requires `checklistIssueId`: a checklist edit is always about one issue's goals. */
    checklistIds?: string[];
    /** The issue whose checklists {@link checklistIds} names. */
    checklistIssueId?: string | null;
    /** Whether the form offered the issue's specialised checklists (#1617). Without them, the
     *  stamp's places on those are left as they are — the form could not see them. */
    checklistsIncludeSpecialised?: boolean;
    // Child-only subtype classification (ADR-0010). `undefined` leaves the current
    // value untouched; for a child, `subtypeId: null` falls back to the collection
    // default. Top-level stamps are always forced back to null on both fields.
    subtypeId?: string | null;
    actsAsVariantOverride?: boolean | null;
    /** Whether the stamp, as an umbrella, can also be the main type (#2873). `undefined` leaves it
     *  untouched — callers whose form does not render it. */
    canBeMainType?: boolean;
    /** On Colnect as its parent item (#3053). `undefined` leaves it untouched — callers whose form
     *  does not render it. Stored as given on a child; a top-level stamp is always off. */
    colnectAsParent?: boolean;
    /** What becomes of the parent's own catalogue prices when this edit makes the stamp its first
     *  variant (#1573) — see {@link settleUmbrellaPrices}. Omitted, they are kept, as before. */
    umbrellaPrices?: UmbrellaPricesPolicy;
  } & StampAttributeInput
): Promise<{ umbrellas: UmbrellaWithOwnPrices[] }> {
  await assertStampOwner(ownerId, collectionId, stampId);
  await assertIssueFormatInCollection(collectionId, data.issueFormatId);
  await assertStampFormReferences(collectionId, data);
  // The parent this edit made an umbrella while it carried prices of its own, as the policy left
  // them (#1573) — told to a caller with no dialog to ask in, as `addVariantRangeToStamp` tells it.
  let umbrellas: UmbrellaWithOwnPrices[] = [];
  await collectionDb(collectionId).$transaction(async (tx) => {
    const managesSubtype =
      data.subtypeId !== undefined || data.actsAsVariantOverride !== undefined;
    const subtypeData: { subtypeId?: string | null; actsAsVariantOverride?: boolean | null } = {};
    if (managesSubtype) {
      const current = await tx.stamp.findUniqueOrThrow({
        where: { id: stampId },
        select: { parentId: true, subtypeId: true, actsAsVariantOverride: true },
      });
      if (current.parentId === null) {
        // Top-level stamps are never classified.
        subtypeData.subtypeId = null;
        subtypeData.actsAsVariantOverride = null;
      } else {
        if (data.subtypeId !== undefined) {
          let sid = data.subtypeId;
          if (sid) {
            const sub = await tx.stampSubtype.findFirst({
              where: { id: sid, collectionId },
              select: { id: true },
            });
            if (!sub) throw new NotFoundError("Subtype not found in this collection.");
          } else {
            const def = await tx.stampSubtype.findFirst({
              where: { collectionId, isDefault: true },
              select: { id: true },
            });
            sid = def?.id ?? null;
          }
          subtypeData.subtypeId = sid;
        }
        if (data.actsAsVariantOverride !== undefined) {
          subtypeData.actsAsVariantOverride = data.actsAsVariantOverride;
        }
        // A child that becomes a variant by this edit may make its parent an umbrella, whose own
        // prices would then override the value rolled up from its variants (#1573).
        const wasVariant = await wouldActAsVariant(tx, current.subtypeId, current.actsAsVariantOverride);
        const isVariant = await wouldActAsVariant(
          tx,
          subtypeData.subtypeId !== undefined ? subtypeData.subtypeId : current.subtypeId,
          subtypeData.actsAsVariantOverride !== undefined
            ? subtypeData.actsAsVariantOverride
            : current.actsAsVariantOverride
        );
        if (!wasVariant && isVariant) {
          umbrellas = await settleUmbrellaPrices(tx, collectionId, [current.parentId], data.umbrellaPrices ?? "keep");
        }
      }
    }
    await tx.stamp.update({
      where: { id: stampId },
      data: {
        name: data.name ?? null,
        issuedDay: data.issuedDay ?? null,
        issuedMonth: data.issuedMonth ?? null,
        issuedYear: data.issuedYear ?? null,
        // Omit when undefined so callers that don't manage the field leave it untouched;
        // a blank string clears it to null.
        ...(data.colnectId !== undefined ? { colnectId: data.colnectId || null } : {}),
        // Turning it on or off changes no copy (#2873; the owner, 2026-12-07): the copies already
        // filed under the umbrella keep what they say, which for every one of them is *unsettled*.
        ...(data.canBeMainType !== undefined ? { canBeMainType: data.canBeMainType } : {}),
        // Set by hand per variant (#3053, the owner's decision of 2026-12-12); never inferred.
        ...(data.colnectAsParent !== undefined
          ? { colnectAsParent: data.colnectAsParent && (await hasParent(tx, stampId)) }
          : {}),
        // The six catalogue attributes (#736) and the issue format (#2439), on the same rule: a key
        // absent from `data` is a field the caller's form did not render, and its stored value is
        // not touched.
        ...pickStampAttributeWrites(data),
        // What the size was measured with (#1443) — recorded, kept or cleared with the size.
        ...(await stampSizeProfileWrite(tx, collectionId, stampId, data)),
        ...subtypeData,
      },
    });
    // A stamp that starts or stops acting as a variant joins or splits variant trees, which moves
    // the counts of any copy whose candidate set spans them (#1651).
    if (managesSubtype) await refreshCandidateCopiesTx(tx, collectionId);
    await syncStampTranslations(tx, stampId, data.translations);
    if (data.checklistIds !== undefined && data.checklistIssueId) {
      await putStampOnChecklists(
        tx,
        collectionId,
        data.checklistIssueId,
        stampId,
        data.checklistIds,
        data.checklistsIncludeSpecialised ?? false
      );
    }
    await tx.stampCatalogNumber.deleteMany({ where: { stampId } });
    if (data.catalogNumbers.length > 0) {
      await tx.stampCatalogNumber.createMany({
        data: data.catalogNumbers.map((cn) => ({
          stampId,
          catalogVendorId: cn.catalogVendorId,
          number: cn.number,
        })),
        skipDuplicates: true,
      });
    }
    if (data.catalogPrices !== undefined) {
      await tx.stampCatalogPrice.deleteMany({ where: { stampId } });
      if (data.catalogPrices.length > 0) {
        await tx.stampCatalogPrice.createMany({
          data: data.catalogPrices.map((cp) => ({
            stampId,
            catalogEditionId: cp.catalogEditionId,
            conditionId: cp.conditionId,
            certificateStatusId: cp.certificateStatusId,
            formatId: cp.formatId ?? null,
            price: cp.mark ? null : cp.price,
            mark: cp.mark ?? null,
            currency: cp.currency,
          })),
          skipDuplicates: true,
        });
      }
    }
  });
  // Catalog numbers may have changed → refresh the denormalized sort key (#181).
  await recomputeStampSortKeys(collectionId, [stampId]);
  return { umbrellas };
}
