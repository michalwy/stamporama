import "server-only";
import { rm } from "node:fs/promises";
import { prisma } from "./db";
import { CLOSED_TOO, collectionDb, instanceTaskDb, personDb } from "./db-handles";
import { DELETE_TRANSACTION_TIMEOUT_MS, deleteCollectionRows } from "./admin";
import { Prisma } from "../generated/prisma/client";
import { scanUploadsOf, uploadDir } from "./scan-upload-parts";
import { RESTORABLE_HOURS, isWholeIdentifier } from "./shell/closing-rules";
import { getConfiguredStorages, stagingPrefix } from "./storage";

// Deleting for good what was closed long enough ago (#3485; ADR-0098). The hourly job of
// `instrumentation-node.ts`; the panel's own deletion (`admin.ts`) is at once and has nothing to do with this.
//
// **What is due is the database's to say, by its own clock**: a collection archived at least thirty days ago
// or whose deletion was asked for, an account deleted at least thirty days ago. A date still to come is not
// due. It is asked again at every step, the last time in the statement that locks the row, so nothing said a
// moment earlier deletes anything.
//
// **In three steps, each of which may be the last one a process makes:**
//
// 1. the start is written on the row, by one conditional update that a restore cannot win against any more;
// 2. the rows go, collection by collection, each in one transaction that also writes down whose files are
//    left (`deleted_collection_files`). An account's own row goes last;
// 3. the files go, on every storage there is, and the note only when each of them has confirmed it. It stays
//    for half an hour in any case, and the files are deleted once more after that: whatever was being
//    prepared when the collection was closed may have put one there since.
//
// The next run finds whatever was begun and goes on from there. One that fails is said in the log, by its
// identifier, and holds up no other.

/** Due since its mark was made, for one with a wait. */
const waited = (mark: Prisma.Sql) => Prisma.sql`${mark} <= now() - make_interval(hours => ${RESTORABLE_HOURS}::int)`;

/** A collection `c` that is due by itself. */
const COLLECTION_DUE = Prisma.sql`(c."deletionRequestedAt" <= now() OR ${waited(Prisma.sql`c."archivedAt"`)})`;

/** An account `u` that is due. */
const ACCOUNT_DUE = waited(Prisma.sql`u."deletedAt"`);

/** Long after anything that began before the rows were gone has come to its end. */
const NOTHING_UNDER_WAY = Prisma.sql`n."rowsDeletedAt" <= now() - interval '30 minutes'`;

/** What one run did, by identifier. */
export interface DueDeletion {
  accounts: string[];
  collections: string[];
  /** Whose files are gone from every storage, for good. */
  files: string[];
  /** What the next run has to finish: an account, a collection, or a collection's files. */
  left: string[];
}

export interface DueDeletionOptions {
  /** Only these, in a database other tests use beside this one. */
  only?: { readonly accounts: readonly string[]; readonly collections: readonly string[] };
}

/** Delete everything that is due, and the files that earlier runs left. */
export async function deleteWhatIsDue({ only }: DueDeletionOptions = {}): Promise<DueDeletion> {
  const done: DueDeletion = { accounts: [], collections: [], files: [], left: [] };
  const attempt = async (what: string, id: string, work: () => Promise<boolean>, gone: string[]) => {
    try {
      if (await work()) {
        gone.push(id);
        console.log(`[deletion] deleted ${what} ${id}`);
      }
    } catch (error) {
      done.left.push(id);
      console.error(`[deletion] ${what} ${id} could not be deleted; the next run tries again`, error);
    }
  };
  const everywhere = instanceTaskDb("background_work", CLOSED_TOO);

  const accounts = await everywhere.$queryRaw<{ id: string }[]>`SELECT u."id" FROM "user" u WHERE ${ACCOUNT_DUE} ORDER BY u."deletedAt"`;
  for (const { id } of accounts) {
    if (only && !only.accounts.includes(id)) continue;
    await attempt("account", id, () => deleteDueAccount(id, attempt, done), done.accounts);
  }

  const collections = await everywhere.$queryRaw<{ id: string }[]>`SELECT c."id" FROM "collection" c WHERE ${COLLECTION_DUE} ORDER BY c."id"`;
  for (const { id } of collections) {
    if (only && !only.collections.includes(id)) continue;
    await attempt("collection", id, () => deleteDueCollection(id), done.collections);
  }

  const files = await prisma.deletedCollectionFiles.findMany({ orderBy: { rowsDeletedAt: "asc" } });
  for (const { collectionId, stagedIds } of files) {
    if (only && !only.collections.includes(collectionId)) continue;
    await attempt("the files of collection", collectionId, () => deleteFiles(collectionId, stagedIds), done.files);
  }
  return done;
}

type Attempt = (what: string, id: string, work: () => Promise<boolean>, gone: string[]) => Promise<void>;

/** Whether the account is gone. Its collections go first, each by itself, and it only when none is left. */
async function deleteDueAccount(userId: string, attempt: Attempt, done: DueDeletion): Promise<boolean> {
  const person = personDb(userId, CLOSED_TOO);
  await person.$queryRaw`
    UPDATE "user" u SET "deletionStartedAt" = now()
    WHERE u."id" = ${userId} AND u."deletionStartedAt" IS NULL AND ${ACCOUNT_DUE}
    RETURNING u."id"`;
  // Restored since it was found.
  if ((await person.user.count({ where: { id: userId, deletionStartedAt: { not: null } } })) === 0) return false;

  const owned = await person.collection.findMany({ where: { ownerId: userId }, orderBy: { id: "asc" }, select: { id: true } });
  for (const { id } of owned) await attempt("collection", id, () => deleteStartedCollection(id), done.collections);

  // Deleting the account would take a collection along with it, and nothing would remember its files. So it
  // asks, in the same statement, whether one is left.
  const gone = await person.$queryRaw<{ id: string }[]>`
    DELETE FROM "user" u
    WHERE u."id" = ${userId} AND u."deletionStartedAt" IS NOT NULL AND ${ACCOUNT_DUE}
      AND NOT EXISTS (SELECT 1 FROM "collection" c WHERE c."ownerId" = u."id")
    RETURNING u."id"`;
  if (gone.length === 0) throw new Error("It still has a collection.");
  return true;
}

/** Whether the collection's rows are gone: false when it was restored since it was found. */
async function deleteDueCollection(collectionId: string): Promise<boolean> {
  await collectionDb(collectionId, CLOSED_TOO).$executeRaw`
    UPDATE "collection" c SET "deletionStartedAt" = now()
    WHERE c."id" = ${collectionId} AND c."deletionStartedAt" IS NULL AND ${COLLECTION_DUE}`;
  return deleteStartedCollection(collectionId);
}

/** Delete the rows of a collection whose deletion, or whose owner's, has begun, and write down whose files are
 *  left, both or neither. */
async function deleteStartedCollection(collectionId: string): Promise<boolean> {
  return collectionDb(collectionId, CLOSED_TOO).$transaction(
    async (tx) => {
      const [begun] = await tx.$queryRaw<{ id: string }[]>`
        SELECT c."id" FROM "collection" c JOIN "user" u ON u."id" = c."ownerId"
        WHERE c."id" = ${collectionId}
          AND ((c."deletionStartedAt" IS NOT NULL AND ${COLLECTION_DUE})
            OR (u."deletionStartedAt" IS NOT NULL AND ${ACCOUNT_DUE}))
        FOR UPDATE OF c`;
      if (!begun) return false;
      // What nobody has saved yet waits outside the collection's own files, under the identifier of the upload.
      const scans = await scanUploadsOf({ collectionId }, tx);
      const photos = await tx.photoUpload.findMany({ where: { collectionId }, select: { id: true } });
      await deleteCollectionRows(tx, collectionId);
      // These say which collection they are in and are no part of it, so they do not go with it.
      await tx.photoUpload.deleteMany({ where: { collectionId } });
      await tx.deletedCollectionFiles.create({
        data: { collectionId, stagedIds: [...scans, ...photos].map(({ id }) => id) },
      });
      return true;
    },
    { timeout: DELETE_TRANSACTION_TIMEOUT_MS }
  );
}

/** Delete the files of a collection whose rows are gone, and the note about them once nothing is left and
 *  nothing can be added. Whether the note is gone. */
async function deleteFiles(collectionId: string, stagedIds: readonly string[]): Promise<boolean> {
  const wrong = [collectionId, ...stagedIds].find((id) => !isWholeIdentifier(id));
  if (wrong !== undefined) throw new Error(`"${wrong}" is not a whole identifier, so nothing was deleted.`);
  const everywhere = instanceTaskDb("background_work", CLOSED_TOO);
  const there = await everywhere.collection.count({ where: { id: collectionId } });
  if (there > 0) throw new Error("The collection is there, so its files stay.");

  const prefixes = [collectionId, ...stagedIds.map(stagingPrefix)];
  const refused: unknown[] = [];
  for (const storage of getConfiguredStorages()) {
    try {
      for (const prefix of prefixes) {
        await storage.deletePrefix(prefix);
        const { objects } = await storage.usage(prefix);
        if (objects > 0) throw new Error(`${objects} file(s) are still there under ${prefix}.`);
      }
    } catch (error) {
      refused.push(new Error(`Not all files are gone from ${storage.backend}.`, { cause: error }));
    }
  }
  // A scan's parts wait on this machine's disk, beside the storage and not in it.
  for (const id of stagedIds) await rm(uploadDir(id), { recursive: true, force: true });
  if (refused.length > 0) throw refused.length === 1 ? refused[0] : new AggregateError(refused, "Not all files are gone.");

  const forgotten = await everywhere.$queryRaw<{ id: string }[]>`
    DELETE FROM "deleted_collection_files" n WHERE n."collectionId" = ${collectionId} AND ${NOTHING_UNDER_WAY}
    RETURNING n."collectionId" AS "id"`;
  return forgotten.length > 0;
}
