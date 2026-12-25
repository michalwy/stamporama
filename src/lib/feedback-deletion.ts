import "server-only";
import { AdminError, assertAdmin } from "./admin-access";
import { deleteEverywhere, filesAtOnce } from "./admin-deleted-files";
import type { DbTransaction } from "./db";
import { instanceTaskDb } from "./db-handles";
import { isWholeIdentifier } from "./shell/closing-rules";

// Deleting feedback reports (#3652; the owner, 2026-12-25): all that an account sent, together with the
// account, and one by an administrator. The conversation and the rows of the pictures go with the report, by
// the database's cascade; the pictures themselves go after them, as a collection's files do, and a row in
// `deleted_feedback_files` remembers them until they are gone from every storage. The hourly deletion
// (`admin-due-deletion.ts`) finishes what is left.

const administration = instanceTaskDb("administration");

/** Where the pictures of one deleted report are. */
export interface ReportFiles {
  readonly feedbackReportId: string;
  readonly folders: readonly string[];
}

/**
 * Delete the rows of these reports and write down whose pictures are left, in a transaction that acts for the
 * administration. **Whoever deletes an account holds its row locked first**: a report that is just being sent
 * then either is here already or is refused, and never stays behind without its sender.
 */
export async function deleteReportRows(
  tx: Pick<DbTransaction, "deletedFeedbackFiles" | "feedbackReport">,
  which: { readonly userId: string } | { readonly id: string }
): Promise<{ reports: number; files: ReportFiles[] }> {
  const reports = await tx.feedbackReport.findMany({
    where: which,
    select: { id: true, attachments: { select: { storageKey: true } } },
  });
  const files = reports
    .filter(({ attachments }) => attachments.length > 0)
    // A picture has a folder of its own, with its thumbnail in it.
    .map(({ id, attachments }) => ({
      feedbackReportId: id,
      folders: [...new Set(attachments.map(({ storageKey }) => storageKey.slice(0, storageKey.lastIndexOf("/"))))],
    }));
  await tx.deletedFeedbackFiles.createMany({ data: files, skipDuplicates: true });
  const { count } = await tx.feedbackReport.deleteMany({ where: which });
  return { reports: count, files };
}

/** `feedback/<identifier>`, whole: files are deleted by the beginning of their address. */
function isPictureFolder(folder: string): boolean {
  const [root, id, ...more] = folder.split("/");
  return root === "feedback" && id !== undefined && isWholeIdentifier(id) && more.length === 0;
}

/**
 * Delete the pictures of a report whose rows are gone, from every storage there is. It throws when one of them
 * does not confirm that nothing is left, and may be asked again as often as it takes.
 */
export async function deleteReportFiles({ feedbackReportId, folders }: ReportFiles): Promise<void> {
  const there = await administration.feedbackReport.count({ where: { id: feedbackReportId } });
  if (there > 0) throw new Error("The report is there, so its pictures stay.");
  const wrong = folders.find((folder) => !isPictureFolder(folder));
  if (wrong !== undefined) throw new Error(`"${wrong}" is not a picture's folder, so nothing was deleted.`);
  await deleteEverywhere(folders);
}

/** The same, at once: whether all of them are gone. What is not, the hourly deletion tries again. */
export async function deleteReportFilesAtOnce(files: readonly ReportFiles[]): Promise<boolean> {
  let gone = true;
  for (const one of files) {
    if (!(await filesAtOnce(`feedback report ${one.feedbackReportId}`, () => deleteReportFiles(one)))) gone = false;
  }
  return gone;
}

/** Delete one report for good, with its conversation and its pictures. Administrators only. */
export async function deleteFeedbackReportAsAdmin(adminId: string, id: string): Promise<{ bytesDeleted: boolean }> {
  await assertAdmin(adminId);
  const { reports, files } = await administration.$transaction((tx) => deleteReportRows(tx, { id }));
  if (reports === 0) throw new AdminError("not_found", "That report no longer exists.");
  return { bytesDeleted: await deleteReportFilesAtOnce(files) };
}
