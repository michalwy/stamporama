import "server-only";
import { prisma } from "./db";
import { CLOSED_TOO, collectionDb, instanceTaskDb, inTurnFor, personDb } from "./db-handles";
import { DELETE_TRANSACTION_TIMEOUT_MS, deleteCollectionRows } from "./admin";
import { deleteFilesLeft } from "./admin-deleted-files";
import { deleteReportFiles, deleteReportRows, type ReportFiles } from "./feedback-deletion";
import { Prisma } from "../generated/prisma/client";
import { RESTORABLE_HOURS } from "./shell/closing-rules";
import { logError, logInfo } from "./platform/server-log";

// Deleting for good what was closed long enough ago (#3485; ADR-0098). The hourly job of
// `instrumentation-node.ts`; the panel's own deletion (`admin.ts`) is at once and leaves this only the files
// that it could not delete, or that came later (#3571).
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
//    left (`deleted_collection_files`). An account's own row goes last, in one transaction with the feedback
//    reports it sent (#3652), which writes down their pictures the same way (`deleted_feedback_files`);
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
  /** Whose files are gone from every storage, for good: a collection's, or a feedback report's. */
  files: string[];
  /** What the next run has to finish: an account, a collection, or the files of one or of a report. */
  left: string[];
}

export interface DueDeletionOptions {
  /** Only these, in a database other tests use beside this one. */
  only?: { readonly accounts: readonly string[]; readonly collections: readonly string[]; readonly reports?: readonly string[] };
}

/** Delete everything that is due, and the files that earlier runs left. */
export async function deleteWhatIsDue({ only }: DueDeletionOptions = {}): Promise<DueDeletion> {
  const done: DueDeletion = { accounts: [], collections: [], files: [], left: [] };
  const attempt = async (what: string, id: string, work: () => Promise<boolean>, gone: string[]) => {
    try {
      if (await work()) {
        gone.push(id);
        logInfo(`[deletion] deleted ${what} ${id}`);
      }
    } catch (error) {
      done.left.push(id);
      logError(`[deletion] ${what} ${id} could not be deleted; the next run tries again`, error);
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
    await attempt("the files of collection", collectionId, () => deleteNotedFiles(collectionId, stagedIds), done.files);
  }

  const pictures = await prisma.deletedFeedbackFiles.findMany({ orderBy: { rowsDeletedAt: "asc" } });
  for (const report of pictures) {
    if (only && !only.reports?.includes(report.feedbackReportId)) continue;
    await attempt("the pictures of feedback report", report.feedbackReportId, () => deleteNotedPictures(report), done.files);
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

  await inTurnFor(async (tx, _actFor, administer) => {
    await administer();
    // Held until the account is gone, so that no report of its arrives in between.
    await tx.$executeRaw`SELECT 1 FROM "user" WHERE "id" = ${userId} FOR UPDATE`;
    await deleteReportRows(tx, { userId });
    // Deleting the account would take a collection along with it, and nothing would remember its files. So it
    // asks, in the same statement, whether one is left; and then its reports stay as well.
    const gone = await tx.$queryRaw<{ id: string }[]>`
      DELETE FROM "user" u
      WHERE u."id" = ${userId} AND u."deletionStartedAt" IS NOT NULL AND ${ACCOUNT_DUE}
        AND NOT EXISTS (SELECT 1 FROM "collection" c WHERE c."ownerId" = u."id")
      RETURNING u."id"`;
    if (gone.length === 0) throw new Error("It still has a collection.");
  });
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
      await deleteCollectionRows(tx, collectionId);
      return true;
    },
    { timeout: DELETE_TRANSACTION_TIMEOUT_MS }
  );
}

/** Delete the files of a collection whose rows are gone, and the note about them once nothing is left and
 *  nothing can be added. Whether the note is gone. */
async function deleteNotedFiles(collectionId: string, stagedIds: readonly string[]): Promise<boolean> {
  await deleteFilesLeft(collectionId, stagedIds);
  const forgotten = await instanceTaskDb("background_work", CLOSED_TOO).$queryRaw<{ id: string }[]>`
    DELETE FROM "deleted_collection_files" n WHERE n."collectionId" = ${collectionId} AND ${NOTHING_UNDER_WAY}
    RETURNING n."collectionId" AS "id"`;
  return forgotten.length > 0;
}

/** The same for the pictures of a feedback report. */
async function deleteNotedPictures(report: ReportFiles): Promise<boolean> {
  await deleteReportFiles(report);
  const forgotten = await instanceTaskDb("background_work", CLOSED_TOO).$queryRaw<{ id: string }[]>`
    DELETE FROM "deleted_feedback_files" n WHERE n."feedbackReportId" = ${report.feedbackReportId} AND ${NOTHING_UNDER_WAY}
    RETURNING n."feedbackReportId" AS "id"`;
  return forgotten.length > 0;
}
