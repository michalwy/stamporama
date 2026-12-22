import "server-only";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import { agentFileLinkCollection, claimAgentFileLink } from "./agent-file-links";
import type { AgentFileLinkRefusal } from "./agent-file-link-rules";
import {
  IMPORT_ABANDONED_AFTER_MS,
  IMPORT_BUSY_MS,
  IMPORT_REVERTIBLE_MS,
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

/** The statuses of an import something may have been written from (#3111). */
const WRITTEN_FROM: ImportStatus[] = ["applying", "applied", "reverting", "reverted"];

export interface AgentImportRecord {
  readonly id: string;
  readonly kind: string;
  readonly status: string;
  readonly rowCount: number;
  readonly appliedAt: Date | null;
  readonly createdAt: Date;
}

const IMPORT_SELECT = { id: true, kind: true, status: true, rowCount: true, appliedAt: true, createdAt: true } as const;

/**
 * Delete a collection's imports that nobody can use any more: one never applied a week after it was
 * made, as dead file links are swept by the next mint — an abandoned import is up to ten thousand
 * rows nobody will read again — and one that was applied once it can no longer be reverted (#3111; the
 * owner, 2026-12-13): seven days after its apply finished, or after it was made where its apply never
 * finished. Its rows say what each write replaced, and past that they are not kept.
 */
export async function sweepAgentImports(
  collectionId: string,
  now: Date = new Date()
): Promise<void> {
  const revertCutoff = new Date(now.getTime() - IMPORT_REVERTIBLE_MS);
  await collectionDb(collectionId).agentImport.deleteMany({
    where: {
      collectionId,
      OR: [
        { status: { in: UNAPPLIED }, createdAt: { lt: new Date(now.getTime() - IMPORT_ABANDONED_AFTER_MS) } },
        { status: { in: WRITTEN_FROM }, appliedAt: { lt: revertCutoff } },
        { status: { in: WRITTEN_FROM }, appliedAt: null, createdAt: { lt: revertCutoff } },
      ],
    },
  });
}

/** Delete one import of this collection — one past its time to be reverted (#3111). */
export async function deleteAgentImport(collectionId: string, importId: string): Promise<void> {
  await collectionDb(collectionId).agentImport.deleteMany({ where: { id: importId, collectionId } });
}

/**
 * Make an import that waits for its file — sweeping on the way the imports nobody can use any more
 * ({@link sweepAgentImports}).
 */
export async function createAgentImport(collectionId: string, kind: ImportKind, now: Date = new Date()): Promise<string> {
  await sweepAgentImports(collectionId, now);
  const created = await collectionDb(collectionId).agentImport.create({ data: { collectionId, kind }, select: { id: true } });
  return created.id;
}

/** An import of this collection, or null — an id from another collection names nothing here. */
export async function findAgentImport(collectionId: string, importId: string): Promise<AgentImportRecord | null> {
  return collectionDb(collectionId).agentImport.findFirst({ where: { id: importId, collectionId }, select: IMPORT_SELECT });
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
  const collectionId = await agentFileLinkCollection(rawKey);
  if (!collectionId) return { ok: false, reason: "unknown" };
  try {
    return await collectionDb(collectionId).$transaction(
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
  const held = await collectionDb(collectionId).agentImport.updateMany({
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
  collectionId: string,
  importId: string,
  moved: { readonly status?: ImportStatus; readonly previewedAt?: Date; readonly appliedAt?: Date; readonly revertedAt?: Date } = {}
): Promise<void> {
  await collectionDb(collectionId).agentImport.update({ where: { id: importId }, data: { busyUntil: null, ...moved } });
}

/** Every line of the import's file, in the order of the file. */
export async function loadAgentImportLines(
  collectionId: string,
  importId: string
): Promise<ImportFileRow[]> {
  return collectionDb(collectionId).agentImportRow.findMany({ where: { importId }, select: { line: true, raw: true }, orderBy: { line: "asc" } });
}

/**
 * Replace the import's rows with the preview's verdicts — every row rewritten in one transaction,
 * so a preview is whole or absent: a reader never sees half of one, and a second preview leaves
 * nothing of the first.
 */
export async function storeAgentImportVerdicts(
  collectionId: string,
  importId: string,
  lines: readonly ImportFileRow[],
  verdicts: readonly ImportRowVerdict[]
): Promise<void> {
  const byLine = new Map(verdicts.map((verdict) => [verdict.line, verdict]));
  await collectionDb(collectionId).$transaction(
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

/** How many of the import's rows carry each verdict, each outcome, and — of the rows the apply
 *  wrote — each revert outcome (#3111). */
export async function countAgentImportRows(collectionId: string, importId: string): Promise<{
  statuses: { value: string | null; count: number }[];
  outcomes: { value: string | null; count: number }[];
  reverts: { value: string | null; count: number }[];
}> {
  const db = collectionDb(collectionId);
  const [statuses, outcomes, reverts] = await Promise.all([
    db.agentImportRow.groupBy({ by: ["status"], where: { importId }, _count: { _all: true } }),
    db.agentImportRow.groupBy({ by: ["outcome"], where: { importId, status: "write" }, _count: { _all: true } }),
    db.agentImportRow.groupBy({ by: ["revertOutcome"], where: { importId, outcome: "written" }, _count: { _all: true } }),
  ]);
  return {
    statuses: statuses.map((row) => ({ value: row.status, count: row._count._all })),
    outcomes: outcomes.map((row) => ({ value: row.outcome, count: row._count._all })),
    reverts: reverts.map((row) => ({ value: row.revertOutcome, count: row._count._all })),
  };
}

const STORED_ROW_SELECT = {
  line: true,
  status: true,
  reason: true,
  detail: true,
  outcome: true,
  outcomeReason: true,
  revertOutcome: true,
  revertReason: true,
} as const;

/** The first rows the preview would not write, in the order of the file. */
export async function firstAgentImportProblems(
  collectionId: string,
  importId: string
): Promise<StoredImportRow[]> {
  return collectionDb(collectionId).agentImportRow.findMany({
    where: { importId, status: { in: ["refused", "conflict"] } },
    select: STORED_ROW_SELECT,
    orderBy: { line: "asc" },
    take: MAX_IMPORT_PROBLEMS,
  });
}

/** The first rows the apply did not write, in the order of the file. */
export async function firstAgentImportApplyProblems(
  collectionId: string,
  importId: string
): Promise<StoredImportRow[]> {
  return collectionDb(collectionId).agentImportRow.findMany({
    where: { importId, status: "write", outcome: { in: ["changed_since_preview", "refused"] } },
    select: STORED_ROW_SELECT,
    orderBy: { line: "asc" },
    take: MAX_IMPORT_PROBLEMS,
  });
}

/** The first rows the revert did not put back, in the order of the file (#3111). */
export async function firstAgentImportRevertProblems(
  collectionId: string,
  importId: string
): Promise<StoredImportRow[]> {
  return collectionDb(collectionId).agentImportRow.findMany({
    where: { importId, outcome: "written", revertOutcome: { in: ["changed_since_import", "refused"] } },
    select: STORED_ROW_SELECT,
    orderBy: { line: "asc" },
    take: MAX_IMPORT_PROBLEMS,
  });
}

/**
 * The next rows the apply wrote that no revert has reached — **from the last line back** (#3111):
 * rows were applied in the order of the file and a later row saw what an earlier one wrote, so they
 * are undone the other way round, a renumbered run from its near end.
 */
export async function nextAgentImportReverts(
  collectionId: string,
  importId: string,
  take: number
): Promise<{ line: number; payload: string | null; detail: string | null }[]> {
  return collectionDb(collectionId).agentImportRow.findMany({
    where: { importId, outcome: "written", revertOutcome: null },
    select: { line: true, payload: true, detail: true },
    orderBy: { line: "desc" },
    take,
  });
}

/**
 * Record what a revert did with one row — only where nothing is recorded yet, as an apply's outcome
 * is — and say whether this call recorded it. `db` is a transaction where the row's own writes run
 * in one, so that a row answered for meanwhile takes its writes back with it.
 */
export async function recordAgentImportRevert(
  collectionId: string,
  importId: string,
  line: number,
  outcome: string,
  reason: string | null,
  db: Pick<DbTransaction, "agentImportRow"> = collectionDb(collectionId)
): Promise<boolean> {
  const recorded = await db.agentImportRow.updateMany({
    where: { importId, line, outcome: "written", revertOutcome: null },
    data: { revertOutcome: outcome, revertReason: reason },
  });
  return recorded.count === 1;
}

/** The next rows the preview meant to write that no apply has reached, in the order of the file. */
export async function nextAgentImportWrites(
  collectionId: string,
  importId: string,
  take: number
): Promise<{ line: number; payload: string | null; detail: string | null }[]> {
  return collectionDb(collectionId).agentImportRow.findMany({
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
 * the row created — and `payload` its stored payload (#3111): the payload with what a revert reads,
 * the checklist as the row left it.
 */
export async function recordAgentImportOutcome(
  collectionId: string,
  importId: string,
  line: number,
  outcome: string,
  outcomeReason: string | null,
  db: Pick<DbTransaction, "agentImportRow"> = collectionDb(collectionId),
  detail?: string,
  payload?: string
): Promise<boolean> {
  const recorded = await db.agentImportRow.updateMany({
    where: { importId, line, outcome: null },
    data: { outcome, outcomeReason, ...(detail !== undefined ? { detail } : {}), ...(payload !== undefined ? { payload } : {}) },
  });
  return recorded.count === 1;
}

/** The import's rows from `afterLine` on, a page at a time — for the result file. */
export async function readAgentImportRows(
  collectionId: string,
  importId: string,
  afterLine: number
): Promise<StoredImportRow[]> {
  return collectionDb(collectionId).agentImportRow.findMany({
    where: { importId, line: { gt: afterLine } },
    select: STORED_ROW_SELECT,
    orderBy: { line: "asc" },
    take: ROW_BATCH,
  });
}
