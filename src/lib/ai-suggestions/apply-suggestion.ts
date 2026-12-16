import "server-only";
import { prisma } from "../db";
import type { AiShortlistRow } from "./shortlist-rules";

// Putting a read's answer on its tile, shared by the live queue (`worker.ts`) and the no-hurry
// batch (#3271, `batch-reads.ts`), so a batched answer lands exactly as a live one does.

/** Put the read's answer on the tile: its AI rows replaced, the collector's own rows and the stamps
 *  they ruled out left alone. One transaction, re-checking the tile is still open. */
export async function applySuggestion(
  tileId: string,
  input: { model: string; costMicroUsd: number; rows: AiShortlistRow[]; readout: string },
  now = new Date()
): Promise<"done" | "nothing" | "skipped"> {
  return prisma.$transaction(async (tx) => {
    const tile = await tx.scanTile.findUnique({ where: { id: tileId }, select: { state: true } });
    if (!tile || tile.state !== "unidentified") {
      await tx.scanTileSuggestion.updateMany({
        where: { tileId },
        data: { status: "skipped", finishedAt: now, model: input.model, costMicroUsd: input.costMicroUsd },
      });
      return "skipped";
    }
    const [ruledOut, manual] = await Promise.all([
      tx.scanTileRuledOut.findMany({ where: { tileId }, select: { stampId: true } }),
      tx.scanTileCandidate.findMany({ where: { tileId, source: "manual" }, select: { stampId: true } }),
    ]);
    const skip = new Set([...ruledOut, ...manual].map((r) => r.stampId));
    await tx.scanTileCandidate.deleteMany({ where: { tileId, source: "ai" } });
    const rows = input.rows.filter((r) => !skip.has(r.stampId));
    if (rows.length > 0) {
      await tx.scanTileCandidate.createMany({
        data: rows.map((r) => ({
          tileId,
          stampId: r.stampId,
          source: "ai",
          rank: r.rank,
          likelihood: r.likelihood,
          reason: r.reason || null,
        })),
        skipDuplicates: true,
      });
    }
    const status = input.rows.length > 0 ? "done" : "nothing";
    await tx.scanTileSuggestion.update({
      where: { tileId },
      data: {
        status,
        blockedReason: null,
        error: null,
        notBefore: null,
        finishedAt: now,
        model: input.model,
        costMicroUsd: input.costMicroUsd,
        readout: input.readout || null,
        suggestedStampIds: input.rows.map((r) => r.stampId),
      },
    });
    return status;
  });
}

