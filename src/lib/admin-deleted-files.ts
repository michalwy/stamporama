import "server-only";
import { rm } from "node:fs/promises";
import type { DbTransaction } from "./db";
import { CLOSED_TOO, collectionDb, instanceTaskDb } from "./db-handles";
import { scanUploadsOf, uploadDir } from "./scan-upload-parts";
import { isWholeIdentifier } from "./shell/closing-rules";
import { getConfiguredStorages, stagingPrefix } from "./storage";
import { logError } from "./platform/server-log";

// The files of a collection that is deleted (#3485, #3571; ADR-0098). They go after its rows, because they
// cannot be rolled back, and a row in `deleted_collection_files` remembers them until they are gone from every
// storage: the panel deletes them at once, and the hourly job whatever is left.
//
// What nobody has saved yet, a photo or a card scan on its way in, lies outside the collection's own files,
// under the identifier of its upload. So the note names those too.

/**
 * In the transaction that deletes the collection's rows, and before they go: write down whose files are left,
 * and delete the rows of its unsaved photos, which name the collection and are no part of it. Answers the
 * uploads the note names.
 */
export async function noteFilesLeft(tx: DbTransaction, collectionId: string): Promise<string[]> {
  const scans = await scanUploadsOf({ collectionId }, tx);
  const photos = await tx.photoUpload.findMany({ where: { collectionId }, select: { id: true } });
  await tx.photoUpload.deleteMany({ where: { collectionId } });
  const stagedIds = [...scans, ...photos].map(({ id }) => id);
  await tx.deletedCollectionFiles.create({ data: { collectionId, stagedIds } });
  return stagedIds;
}

/**
 * Delete the files of a collection whose rows are gone, from every storage there is. It throws when one of
 * them does not confirm that nothing is left, and may be asked again as often as it takes.
 */
export async function deleteFilesLeft(collectionId: string, noted: readonly string[]): Promise<void> {
  const there = await instanceTaskDb("background_work", CLOSED_TOO).collection.count({ where: { id: collectionId } });
  if (there > 0) throw new Error("The collection is there, so its files stay.");

  // An upload that was under way when the rows went has written its own afterwards.
  const uploads = collectionDb(collectionId).photoUpload;
  const late = (await uploads.findMany({ where: { collectionId }, select: { id: true } })).map(({ id }) => id);
  const stagedIds = [...noted, ...late];
  const wrong = [collectionId, ...stagedIds].find((id) => !isWholeIdentifier(id));
  if (wrong !== undefined) throw new Error(`"${wrong}" is not a whole identifier, so nothing was deleted.`);

  const refused = await refusals([collectionId, ...stagedIds.map(stagingPrefix)]);
  // A scan's parts wait on this machine's disk, beside the storage and not in it.
  for (const id of stagedIds) await rm(uploadDir(id), { recursive: true, force: true });
  throwAny(refused);
  await uploads.deleteMany({ where: { collectionId, id: { in: late } } });
}

/** Delete everything under these prefixes from every storage there is, and throw when one of them does not
 *  confirm that nothing is left. The caller has made sure that each names one thing, whole. */
export async function deleteEverywhere(prefixes: readonly string[]): Promise<void> {
  throwAny(await refusals(prefixes));
}

/** Whether `remove` went through. For whoever deletes at once: it reports instead of throwing, because the
 *  rows are gone and the hourly deletion tries again (`admin-due-deletion.ts`). */
export async function filesAtOnce(whose: string, remove: () => Promise<void>): Promise<boolean> {
  try {
    await remove();
    return true;
  } catch (error) {
    logError(`[admin] not every file of ${whose} could be deleted; the next hourly deletion tries again`, error);
    return false;
  }
}

function throwAny(refused: readonly unknown[]): void {
  if (refused.length > 0) throw refused.length === 1 ? refused[0] : new AggregateError(refused, "Not all files are gone.");
}

/** Every storage is asked, also after one has refused: why each did. */
async function refusals(prefixes: readonly string[]): Promise<unknown[]> {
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
  return refused;
}
