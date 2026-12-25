import "server-only";
import { collectionDb } from "./db-handles";
import {
  countsOffers,
  generationProgressView,
  type GenerationProgressView,
  type GenerationStepReport,
} from "./offer-generation-progress-rules";
import { latestValueWriter } from "./platform/latest-value-writer";
import { logError } from "./platform/server-log";

// Where a running offer-generation pass keeps its progress (#3394), for the dialog to read while
// `generateOffersAction` runs.
//
// A row of `offer_generation_progress` (#3451; ADR-0094 §9), so the dialog's question can be answered
// by another process than the one that runs the pass. A pass is named by its collection and an id the
// dialog makes for it, and every statement here asks that the collection is the caller's, so one
// collector never reads or writes another's. The times are the database's, so the processes' own
// clocks need not agree.
//
// The row is written on a connection of its own while the pass holds its transaction open, which is
// what makes the progress visible before the pass is committed. The pass therefore never waits for
// it (`latest-value-writer.ts`): with every connection taken by a pass, waiting for one more would
// be waiting for itself.

/** At most one write in this time, however many offers go by. The dialog asks every 750 ms. */
const WRITE_EVERY_MS = 500;

/** A row nothing has reported on for this long was left by a pass that ended without a word: its
 *  process died. It says nothing true any more. */
const STALE_AFTER_MS = 10 * 60_000;

export interface GenerationProgress {
  report(report: GenerationStepReport): void;
  /** The pass is over, however it ended: its row goes. Never throws. */
  end(): Promise<void>;
}

/** The progress of one pass, for the process that runs it. */
export function followGeneration(ownerId: string, collectionId: string, runId: string): GenerationProgress {
  const onError = (error: unknown) =>
    logError("[offers] the progress of a generation pass could not be kept", error);
  const writer = latestValueWriter<GenerationStepReport>({
    write: (report) => storeReport(ownerId, collectionId, runId, report),
    everyMs: WRITE_EVERY_MS,
    onError,
  });
  return {
    report: (report) => writer.put(report),
    async end() {
      await writer.stop();
      await deleteEnded(ownerId, collectionId, runId).catch(onError);
    },
  };
}

async function storeReport(
  ownerId: string,
  collectionId: string,
  runId: string,
  { step, done, total }: GenerationStepReport
): Promise<void> {
  await collectionDb(collectionId).$executeRaw`
    INSERT INTO "offer_generation_progress" AS p
      ("collectionId", "runId", "step", "done", "total", "countingSince", "reportedAt")
    SELECT c."id", ${runId}, ${step}, ${done}, ${total}, CASE WHEN ${countsOffers(step)} THEN now() END, now()
    FROM "collection" c WHERE c."id" = ${collectionId} AND c."ownerId" = ${ownerId}
    ON CONFLICT ("collectionId", "runId") DO UPDATE SET
      "step"          = EXCLUDED."step",
      "done"          = EXCLUDED."done",
      "total"         = EXCLUDED."total",
      "countingSince" = COALESCE(p."countingSince", EXCLUDED."countingSince"),
      "reportedAt"    = EXCLUDED."reportedAt"`;
}

/** This pass's row, and with it any the collection's earlier passes left behind. */
async function deleteEnded(ownerId: string, collectionId: string, runId: string): Promise<void> {
  await collectionDb(collectionId).$executeRaw`
    DELETE FROM "offer_generation_progress" p USING "collection" c
    WHERE c."id" = p."collectionId" AND c."ownerId" = ${ownerId} AND p."collectionId" = ${collectionId}
      AND (p."runId" = ${runId} OR p."reportedAt" <= now() - ${STALE_AFTER_MS}::double precision * interval '1 millisecond')`;
}

/** How far the pass has got, or null when the collector has none under that id (or it is stale). */
export async function readGenerationProgress(
  ownerId: string,
  collectionId: string,
  runId: string
): Promise<GenerationProgressView | null> {
  const [row] = await collectionDb(collectionId).$queryRaw<
    { step: string; done: number; total: number; countingForMs: number | null }[]
  >`
    SELECT p."step", p."done", p."total",
           (EXTRACT(EPOCH FROM now() - p."countingSince") * 1000)::double precision AS "countingForMs"
    FROM "offer_generation_progress" p JOIN "collection" c ON c."id" = p."collectionId"
    WHERE p."collectionId" = ${collectionId} AND p."runId" = ${runId} AND c."ownerId" = ${ownerId}
      AND p."reportedAt" > now() - ${STALE_AFTER_MS}::double precision * interval '1 millisecond'`;
  return row ? generationProgressView(row, row.countingForMs) : null;
}
