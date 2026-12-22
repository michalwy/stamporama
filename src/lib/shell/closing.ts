import "server-only";
import { CLOSED_TOO, collectionDb, personDb } from "../db-handles";

// Closing a collection or an account, and opening it again (#3485; ADR-0098). What *closed* means for
// everybody else is in `db-handles.ts`; what deletes it in the end is `admin-due-deletion.ts`.
//
// **Each of these is one conditional update**, and so is the start of a deletion, on the same columns. Of two
// that meet, the second waits for the first and then finds its condition no longer true: a restore and a
// deletion never both succeed. Every date is the database's own.

const NOT_THERE = "Collection not found or access denied.";

/** Whether this person's collection is there, closed or not. */
async function assertTheirs(ownerId: string, collectionId: string): Promise<void> {
  const found = await personDb(ownerId, CLOSED_TOO).collection.findFirst({
    where: { id: collectionId, ownerId },
    select: { id: true },
  });
  if (!found) throw new Error(NOT_THERE);
}

/** Close a collection. It may be restored for thirty days. One that is archived keeps its date. */
export async function archiveCollection(ownerId: string, collectionId: string): Promise<void> {
  await assertTheirs(ownerId, collectionId);
  await collectionDb(collectionId, CLOSED_TOO).$executeRaw`
    UPDATE "collection" SET "archivedAt" = now()
    WHERE "id" = ${collectionId} AND "ownerId" = ${ownerId}
      AND "archivedAt" IS NULL AND "deletionRequestedAt" IS NULL AND "deletionStartedAt" IS NULL`;
}

/** Close a collection and have it deleted by the job's next run. **There is no way back.** */
export async function requestCollectionDeletion(ownerId: string, collectionId: string): Promise<void> {
  await assertTheirs(ownerId, collectionId);
  await collectionDb(collectionId, CLOSED_TOO).$executeRaw`
    UPDATE "collection" SET "deletionRequestedAt" = now()
    WHERE "id" = ${collectionId} AND "ownerId" = ${ownerId}
      AND "deletionRequestedAt" IS NULL AND "deletionStartedAt" IS NULL`;
}

/**
 * Open an archived collection again. False when there was nothing to take back or it is too late: it is not
 * archived, its deletion was asked for, or it or its owner's account is being deleted. While the account is
 * deleted the collection stays closed with it.
 */
export async function restoreCollection(ownerId: string, collectionId: string): Promise<boolean> {
  await assertTheirs(ownerId, collectionId);
  const restored = await collectionDb(collectionId, CLOSED_TOO).$executeRaw`
    UPDATE "collection" c SET "archivedAt" = NULL
    WHERE c."id" = ${collectionId} AND c."ownerId" = ${ownerId}
      AND c."archivedAt" IS NOT NULL AND c."deletionRequestedAt" IS NULL AND c."deletionStartedAt" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "user" u WHERE u."id" = c."ownerId" AND u."deletionStartedAt" IS NOT NULL)`;
  return restored === 1;
}

/**
 * Delete an account in a way that can be taken back for thirty days: it is closed at once with every
 * collection it owns, and its sessions and connected apps end. The collections get no date of their own, so
 * one that was archived before stays archived when the account is restored.
 *
 * **Whoever calls this has warned the person that their collections go with the account, and has had that
 * confirmed** (the owner, 2026-12-22). Owning collections does not stop it.
 */
export async function deleteAccount(userId: string): Promise<void> {
  await personDb(userId, CLOSED_TOO).$transaction(async (tx) => {
    // A session made in this very moment is not found either: whoever looks for one asks about the account.
    const [found] = await tx.$queryRaw<{ id: string }[]>`
      UPDATE "user" SET "deletedAt" = COALESCE("deletedAt", now()) WHERE "id" = ${userId} RETURNING "id"`;
    if (!found) throw new Error("That account no longer exists.");
    await tx.session.deleteMany({ where: { userId } });
    await tx.oAuthAuthorizationCode.deleteMany({ where: { userId } });
    await tx.oAuthGrant.deleteMany({ where: { userId } });
  });
}

/**
 * Open a deleted account again, with its collections, and everything in them as it was. Its person signs in
 * again and connects their apps again. False when it is not deleted, or its deletion for good has begun.
 */
export async function restoreAccount(userId: string): Promise<boolean> {
  const restored = await personDb(userId, CLOSED_TOO).$queryRaw<{ id: string }[]>`
    UPDATE "user" SET "deletedAt" = NULL
    WHERE "id" = ${userId} AND "deletedAt" IS NOT NULL AND "deletionStartedAt" IS NULL
    RETURNING "id"`;
  return restored.length === 1;
}
