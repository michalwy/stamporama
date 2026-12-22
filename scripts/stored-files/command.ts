import { prisma } from "../../src/lib/db";
import { raiseDefaultMaxListeners } from "../../src/lib/max-listeners-rules";
import { parseArgs, type Args, type Direction } from "./args";
import { checkStoredFiles, moveStoredFiles } from "./mover";

// The command line of the mover, shared by `move-stored-files.ts` and `migrate-photos-to-gcs.ts`.

const log = (line: string) => console.log(line);

function sum<T>(kinds: readonly T[], of: (kind: T) => number): number {
  return kinds.reduce((total, kind) => total + of(kind), 0);
}

async function verify(tag: string, args: Args): Promise<void> {
  const compare = args.content && args.direction ? args.direction : undefined;
  const kinds = await checkStoredFiles({ log, compare });
  const problems = sum(kinds, (kind) => kind.problems.length);
  const backends = [...new Set(kinds.flatMap((kind) => Object.keys(kind.rowsOn)))].sort();
  console.log(
    `${tag} checked ${sum(kinds, (kind) => kind.files)} file(s) of ${sum(kinds, (kind) => kind.rows)} row(s): ` +
      (problems === 0 ? "all there" : `${problems} PROBLEM(S), listed above`) +
      backends.map((name) => `; ${sum(kinds, (kind) => kind.rowsOn[name] ?? 0)} row(s) on ${name}`).join("") +
      (backends.includes("filesystem") ? "" : "; nothing is on disk")
  );
  if (compare) {
    const noOriginal = sum(kinds, (kind) => kind.noOriginal);
    console.log(
      `${tag} compared ${sum(kinds, (kind) => kind.compared)} file(s) on ${compare.to} with ${compare.from}` +
        (noOriginal > 0 ? `; ${noOriginal} have no original there, being newer or deleted` : "")
    );
  }
  if (problems > 0) process.exitCode = 1;
}

async function move(tag: string, args: Args, direction: Direction): Promise<void> {
  const { from, to } = direction;
  const { dryRun, copyOnly, deleteSource } = args;
  console.log(
    `${tag} ${copyOnly ? "copying" : "moving"} stored files from ${from} to ${to}` +
      (dryRun ? " (dry run, no changes)" : "") +
      (deleteSource ? ` (will delete each file from ${from} once moved)` : "")
  );
  const kinds = await moveStoredFiles({ direction, dryRun, copyOnly, deleteSource, log });
  const left = sum(kinds, (kind) => kind.left);
  if (dryRun) {
    console.log(`${tag} ${left} row(s) would ${copyOnly ? "be copied" : "move"}.`);
    return;
  }
  const failed = sum(kinds, (kind) => kind.failed);
  console.log(
    `${tag} done: ` +
      (copyOnly
        ? `${sum(kinds, (kind) => kind.copied)} row(s) copied and left where they are, ${failed} failed.`
        : `${sum(kinds, (kind) => kind.moved)} row(s) moved, ${failed} failed, ${left} still on ${from}.` +
          (left > 0 ? " Run it again to take those." : " Check the result with --verify.")) +
      ` ${sum(kinds, (kind) => kind.filesSent)} file(s) sent, ${sum(kinds, (kind) => kind.filesThere)} already there.`
  );
  if (!copyOnly && (process.env.STAMPORAMA_STORAGE_BACKEND?.trim() || "filesystem") !== to) {
    console.log(`${tag} STAMPORAMA_STORAGE_BACKEND is not "${to}", so new files are still written elsewhere.`);
  }
  if (failed > 0) process.exitCode = 1;
}

/** Run the command. One that is for a single `direction` says so. */
export async function runCommand(tag: string, direction: Direction | null = null): Promise<void> {
  raiseDefaultMaxListeners();
  try {
    const args = parseArgs(process.argv.slice(2), direction);
    if (args.verify) await verify(tag, args);
    else if (args.direction) await move(tag, args, args.direction);
  } catch (err) {
    console.error(`${tag} fatal:`, err instanceof Error ? err.message : err);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
