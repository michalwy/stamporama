import "dotenv/config";
import { prisma } from "../src/lib/db";
import { parseArgs } from "./stored-files/args";
import { checkStoredFiles, moveStoredFiles } from "./stored-files/mover";

// Optional move of an installation's stored files from disk to the GCS bucket (#138, #3457;
// ADR-0011 §7). Copies each row's files under the *same* keys, checks the copies, then flips the
// row's `storageBackend` to `gcs`. The name says photos because that is what it moved at first; it
// moves every kind of file the app keeps (`stored-files/kinds.ts`), so that the volume can be given
// up. Enabling GCS does NOT require it: new files go to the bucket and old ones keep being read from
// disk. Only rows still on disk are taken, so running it again resumes. Unsaved uploads are left to
// expire.
//
//   pnpm photos:migrate:gcs                   # copy, check, point the rows at the bucket; keep the files on disk
//   pnpm photos:migrate:gcs --delete-source   # and delete each file from disk once its row points at the bucket
//   pnpm photos:migrate:gcs --dry-run         # say what would move, change nothing
//   pnpm photos:migrate:gcs --verify          # compare every row with what is stored, change nothing
//
// Requires the GCS env (STAMPORAMA_GCS_BUCKET, GOOGLE_APPLICATION_CREDENTIALS, …) to be set.

const TAG = "[photos:migrate:gcs]";
const log = (line: string) => console.log(line);

async function verify(): Promise<void> {
  const kinds = await checkStoredFiles({ log });
  const sum = (of: (kind: (typeof kinds)[number]) => number) =>
    kinds.reduce((total, kind) => total + of(kind), 0);
  const problems = sum((kind) => kind.problems.length);
  const onDisk = sum((kind) => kind.onDisk);
  console.log(
    `${TAG} checked ${sum((kind) => kind.files)} file(s) of ${sum((kind) => kind.rows)} row(s): ` +
      (problems === 0 ? "all there" : `${problems} PROBLEM(S), listed above`) +
      (onDisk > 0 ? `; ${onDisk} row(s) still have their files on disk` : "; nothing is on disk")
  );
  if (problems > 0) process.exitCode = 1;
}

async function move(dryRun: boolean, deleteSource: boolean): Promise<void> {
  console.log(
    `${TAG} moving stored files from disk to the bucket` +
      (dryRun ? " (dry run, no changes)" : "") +
      (deleteSource ? " (will delete each file from disk once moved)" : "")
  );
  const kinds = await moveStoredFiles({ dryRun, deleteSource, log });
  const sum = (of: (kind: (typeof kinds)[number]) => number) =>
    kinds.reduce((total, kind) => total + of(kind), 0);
  const left = sum((kind) => kind.left);
  if (dryRun) {
    console.log(`${TAG} ${left} row(s) would move.`);
    return;
  }
  const failed = sum((kind) => kind.failed);
  console.log(
    `${TAG} done: ${sum((kind) => kind.moved)} row(s) moved, ${failed} failed, ${left} still on disk.` +
      (left > 0 ? " Run it again to take those." : " Check the result with --verify.")
  );
  if (process.env.STAMPORAMA_STORAGE_BACKEND?.trim() !== "gcs") {
    console.log(
      `${TAG} STAMPORAMA_STORAGE_BACKEND is not "gcs", so new files are still written to disk.`
    );
  }
  if (failed > 0) process.exitCode = 1;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  await (args.verify ? verify() : move(args.dryRun, args.deleteSource));
}

main()
  .catch((err) => {
    console.error(`${TAG} fatal:`, err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
