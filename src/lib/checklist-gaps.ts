import "server-only";
import type { DbTransaction } from "./db";
import { collectionDb, personDb } from "./db-handles";
import { COUNTING_CHECKLIST_MEMBER } from "./issue-format-series";
import { COUNTED_COPY_WHERE } from "./checklist-completeness";
import { loadChecklistVariantRollup, rollUpStampIds } from "./checklist-variant-rollup";
import { asChecklistKind, shownChecklistWhere, type ChecklistKind } from "./checklist-kind";

// What each checklist of one issue is still missing, stamp by stamp — the completeness card's own
// fraction (`checklist-completeness.ts`, #519/#531) read from the other side: not *how many* are
// held but *which ones are not*.
//
// **Held is the card's held, by construction.** The copies are the ones `COUNTED_COPY_WHERE` counts,
// and a copy filed under a variant of a listed stamp is a copy of it (#661), attributed through the
// same rollup. An answer naming a stamp as missing that the card beside it calls held would be two
// rules for one fact.
//
// **Per checklist, never over the issue's merged membership.** Which member a variant copy answers
// for is a question about *one* membership: a `226yw` copy answers the basic list as `226` and the
// specialised one as itself. Asked of the union it would answer the specialised list and leave the
// basic list's umbrella looking missing.

/** One checklist's gap. */
export interface ChecklistGap {
  checklistId: string;
  name: string;
  /** Standard or specialised (#1617). */
  kind: ChecklistKind;
  /** How many stamps the checklist counts — the denominator. A stamp that does not count towards
   *  the series (#2470) is on the checklist and in neither number. */
  required: number;
  /** The counted stamps with no counted copy, in the checklist's own order. */
  missingStampIds: string[];
}

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const collection = await personDb(ownerId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!collection || collection.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/**
 * The gap of every checklist of one issue, in the order the issue lists them. Owner-authorized.
 *
 * One read of the copies for all of them, however many the issue carries — the overlap between a
 * basic set and its specialised counterpart is one set of rows attributed twice, not two reads.
 */
export async function getIssueChecklistGaps(
  ownerId: string,
  collectionId: string,
  issueId: string,
  /** Whether the issue's specialised checklists are read too (#1617). */
  includeSpecialised: boolean
): Promise<ChecklistGap[]> {
  await assertCollectionOwner(ownerId, collectionId);
  return collectionDb(collectionId).$transaction((tx) =>
    checklistGapsIn(tx, collectionId, issueId, includeSpecialised)
  );
}

async function checklistGapsIn(
  tx: DbTransaction,
  collectionId: string,
  issueId: string,
  includeSpecialised: boolean
): Promise<ChecklistGap[]> {
  const checklists = await tx.checklist.findMany({
    where: { collectionId, issueId, ...shownChecklistWhere(includeSpecialised) },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      kind: true,
      stamps: {
        where: COUNTING_CHECKLIST_MEMBER,
        orderBy: [{ sortOrder: "asc" }, { stampId: "asc" }],
        select: { stampId: true },
      },
    },
  });

  const stampIds = [...new Set(checklists.flatMap((c) => c.stamps.map((s) => s.stampId)))];
  const rollup = await loadChecklistVariantRollup(collectionId, stampIds, tx);
  const held =
    rollup.countingStampIds.length === 0
      ? []
      : await tx.item.findMany({
          where: {
            collectionId,
            stampId: { in: rollup.countingStampIds },
            ...COUNTED_COPY_WHERE,
          },
          distinct: ["stampId"],
          select: { stampId: true },
        });
  const heldStampIds = held.map((row) => row.stampId);

  return checklists.map((checklist) => {
    const members = checklist.stamps.map((s) => s.stampId);
    const satisfied = new Set(rollUpStampIds(heldStampIds, rollup, new Set(members)));
    return {
      checklistId: checklist.id,
      name: checklist.name,
      kind: asChecklistKind(checklist.kind),
      required: members.length,
      missingStampIds: members.filter((stampId) => !satisfied.has(stampId)),
    };
  });
}
