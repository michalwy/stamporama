import "server-only";
import { prisma, type DbTransaction } from "./db";
import { claimAgentFileLink } from "./agent-file-links";
import type { AgentFileLinkRefusal } from "./agent-file-link-rules";
import {
  IMPORT_ABANDONED_AFTER_MS,
  IMPORT_BUSY_MS,
  MAX_IMPORT_PROBLEMS,
  readImportLinkSpec,
  type ImportFileRow,
  type ImportKind,
  type ImportRowVerdict,
  type ImportStatus,
  type StoredImportRow,
} from "./agent-api/imports";

// The rows of a file import (#3108): the import, the lines of its file, the verdict a preview gave
// each and what an apply did with it. The rules — kinds, limits, how a row is read — are the pure
// `agent-api/imports.ts`; what a row *means* is the operations' (`agent-api/operations/imports.ts`).
// This module only keeps the rows, and every read and write here is by the import's collection.
//
// **An import is held while it is worked on.** A preview rewrites every row and an apply walks them
// in order, so two calls on one import at once would interleave; `holdAgentImport` takes it in one
// statement — only where nobody holds it — and the hold runs out by itself, so a call that died
// does not lock the import for good.

/** How many rows one statement writes or reads. */
const ROW_BATCH = 1_000;

/** The statuses of an import nothing was written from: it may be swept, and re-previewed. */
const UNAPPLIED: ImportStatus[] = ["awaiting_upload", "uploaded", "previewed"];

export interface AgentImportRecord {
  readonly id: string;
  readonly kind: string;
  readonly status: string;
  readonly rowCount: number;
}

const IMPORT_SELECT = { id: true, kind: true, status: true, rowCount: true } as const;

/**
 * Make an import that waits for its file.
 *
 * Imports never applied are deleted on the way once they are a week old, as dead file links are
 * swept by the next mint: an abandoned import is up to ten thousand rows nobody will read again.
 * One that was applied, even in part, is kept — its rows say what each write replaced.
 */
export async function createAgentImport(collectionId: string, kind: ImportKind, now: Date = new Date()): Promise<string> {
  await prisma.agentImport.deleteMany({
    where: { status: { in: UNAPPLIED }, createdAt: { lt: new Date(now.getTime() - IMPORT_ABANDONED_AFTER_MS) } },
  });
  const created = await prisma.agentImport.create({ data: { collectionId, kind }, select: { id: true } });
  return created.id;
}

/** An import of this collection, or null — an id from another collection names nothing here. */
export async function findAgentImport(collectionId: string, importId: string): Promise<AgentImportRecord | null> {
  return prisma.agentImport.findFirst({ where: { id: importId, collectionId }, select: IMPORT_SELECT });
}

/** Thrown inside the upload's transaction to undo the link's claim when there is nothing to upload to. */
class UploadTargetGone extends Error {}

export type StoredImportUpload =
  | { readonly ok: true; readonly importId: string; readonly kind: string; readonly rows: number }
  | { readonly ok: false; readonly reason: AgentFileLinkRefusal };

/**
 * Take an uploaded file's rows into the import its link was made for — **the link's claim and the
 * rows in one transaction**, so the link is spent exactly when the file is in: an upload refused
 * for its shape never reaches here and leaves the link good, and two uploads racing on one link
 * store one file.
 *
 * Which import the rows go to comes from the link's own row and nothing in the request.
 */
export async function storeAgentImportUpload(
  rawKey: string,
  rows: readonly ImportFileRow[],
  now: Date = new Date()
): Promise<StoredImportUpload> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        const claimed = await claimAgentFileLink(rawKey, now, tx);
        if (!claimed.ok) return claimed;
        const spec = claimed.purpose === "import_upload" ? readImportLinkSpec(claimed.spec) : null;
        if (!spec) throw new UploadTargetGone();
        const moved = await tx.agentImport.updateMany({
          where: { id: spec.importId, collectionId: claimed.collectionId, status: "awaiting_upload" },
          data: { status: "uploaded", rowCount: rows.length, uploadedAt: now },
        });
        if (moved.count !== 1) throw new UploadTargetGone();
        for (let i = 0; i < rows.length; i += ROW_BATCH) {
          await tx.agentImportRow.createMany({
            data: rows.slice(i, i + ROW_BATCH).map((row) => ({ importId: spec.importId, line: row.line, raw: row.raw })),
          });
        }
        const stored = await tx.agentImport.findUniqueOrThrow({ where: { id: spec.importId }, select: { kind: true } });
        return { ok: true as const, importId: spec.importId, kind: stored.kind, rows: rows.length };
      },
      { timeout: 60_000, maxWait: 10_000 }
    );
  } catch (err) {
    if (err instanceof UploadTargetGone) return { ok: false, reason: "unknown" };
    throw err;
  }
}

/**
 * Take hold of an import that stands at one of `from`, for a preview or an apply — or answer false
 * when it stands elsewhere or another call holds it. One statement, so of two calls arriving
 * together one holds it and the other is told to wait.
 */
export async function holdAgentImport(
  collectionId: string,
  importId: string,
  from: readonly ImportStatus[],
  now: Date = new Date()
): Promise<boolean> {
  const held = await prisma.agentImport.updateMany({
    where: {
      id: importId,
      collectionId,
      status: { in: [...from] },
      OR: [{ busyUntil: null }, { busyUntil: { lt: now } }],
    },
    data: { busyUntil: new Date(now.getTime() + IMPORT_BUSY_MS) },
  });
  return held.count === 1;
}

/** Let go of an import, leaving it at `status` when the work moved it on. */
export async function releaseAgentImport(
  importId: string,
  moved: { readonly status?: ImportStatus; readonly previewedAt?: Date; readonly appliedAt?: Date } = {}
): Promise<void> {
  await prisma.agentImport.update({ where: { id: importId }, data: { busyUntil: null, ...moved } });
}

/** Every line of the import's file, in the order of the file. */
export async function loadAgentImportLines(importId: string): Promise<ImportFileRow[]> {
  return prisma.agentImportRow.findMany({ where: { importId }, select: { line: true, raw: true }, orderBy: { line: "asc" } });
}

/**
 * Replace the import's rows with the preview's verdicts — every row rewritten in one transaction,
 * so a preview is whole or absent: a reader never sees half of one, and a second preview leaves
 * nothing of the first.
 */
export async function storeAgentImportVerdicts(
  importId: string,
  lines: readonly ImportFileRow[],
  verdicts: readonly ImportRowVerdict[]
): Promise<void> {
  const byLine = new Map(verdicts.map((verdict) => [verdict.line, verdict]));
  await prisma.$transaction(
    async (tx) => {
      await tx.agentImportRow.deleteMany({ where: { importId } });
      for (let i = 0; i < lines.length; i += ROW_BATCH) {
        await tx.agentImportRow.createMany({
          data: lines.slice(i, i + ROW_BATCH).map((row) => {
            const verdict = byLine.get(row.line);
            if (!verdict) throw new Error(`Import ${importId}: line ${row.line} was given no verdict.`);
            return {
              importId,
              line: row.line,
              raw: row.raw,
              status: verdict.status,
              reason: verdict.reason ?? null,
              detail: JSON.stringify(verdict.detail),
              payload: verdict.payload ? JSON.stringify(verdict.payload) : null,
            };
          }),
        });
      }
    },
    { timeout: 120_000, maxWait: 10_000 }
  );
}

/** How many of the import's rows carry each verdict, and each outcome. */
export async function countAgentImportRows(importId: string): Promise<{
  statuses: { value: string | null; count: number }[];
  outcomes: { value: string | null; count: number }[];
}> {
  const [statuses, outcomes] = await Promise.all([
    prisma.agentImportRow.groupBy({ by: ["status"], where: { importId }, _count: { _all: true } }),
    prisma.agentImportRow.groupBy({ by: ["outcome"], where: { importId, status: "write" }, _count: { _all: true } }),
  ]);
  return {
    statuses: statuses.map((row) => ({ value: row.status, count: row._count._all })),
    outcomes: outcomes.map((row) => ({ value: row.outcome, count: row._count._all })),
  };
}

const STORED_ROW_SELECT = { line: true, status: true, reason: true, detail: true, outcome: true, outcomeReason: true } as const;

/** The first rows the preview would not write, in the order of the file. */
export async function firstAgentImportProblems(importId: string): Promise<StoredImportRow[]> {
  return prisma.agentImportRow.findMany({
    where: { importId, status: { in: ["refused", "conflict"] } },
    select: STORED_ROW_SELECT,
    orderBy: { line: "asc" },
    take: MAX_IMPORT_PROBLEMS,
  });
}

/** The first rows the apply did not write, in the order of the file. */
export async function firstAgentImportApplyProblems(importId: string): Promise<StoredImportRow[]> {
  return prisma.agentImportRow.findMany({
    where: { importId, status: "write", outcome: { in: ["changed_since_preview", "refused"] } },
    select: STORED_ROW_SELECT,
    orderBy: { line: "asc" },
    take: MAX_IMPORT_PROBLEMS,
  });
}

/** The next rows the preview meant to write that no apply has reached, in the order of the file. */
export async function nextAgentImportWrites(
  importId: string,
  take: number
): Promise<{ line: number; payload: string | null; detail: string | null }[]> {
  return prisma.agentImportRow.findMany({
    where: { importId, status: "write", outcome: null },
    select: { line: true, payload: true, detail: true },
    orderBy: { line: "asc" },
    take,
  });
}

/**
 * Record what the apply did with one row — only where nothing is recorded yet, so a row is never
 * answered for twice — and say whether this call was the one that recorded it. `db` is a
 * transaction where the row's own writes run in one (#3109): the record is then there exactly when
 * they are, and a caller that learns the row was answered already can give its writes up. `detail`
 * replaces the row's stored detail in the same statement (#3110) — the detail with the ids of what
 * the row created.
 */
export async function recordAgentImportOutcome(
  importId: string,
  line: number,
  outcome: string,
  outcomeReason: string | null,
  db: Pick<DbTransaction, "agentImportRow"> = prisma,
  detail?: string
): Promise<boolean> {
  const recorded = await db.agentImportRow.updateMany({
    where: { importId, line, outcome: null },
    data: { outcome, outcomeReason, ...(detail !== undefined ? { detail } : {}) },
  });
  return recorded.count === 1;
}

/** The import's rows from `afterLine` on, a page at a time — for the result file. */
export async function readAgentImportRows(importId: string, afterLine: number): Promise<StoredImportRow[]> {
  return prisma.agentImportRow.findMany({
    where: { importId, line: { gt: afterLine } },
    select: STORED_ROW_SELECT,
    orderBy: { line: "asc" },
    take: ROW_BATCH,
  });
}
