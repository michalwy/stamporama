import "server-only";
import { collectionDb } from "../db-handles";
import { readOutcome } from "./shortlist-rules";
import { logError } from "../platform/server-log";

/**
 * Note how the collector's identification of a tile compared with the AI's last read of it (#3182),
 * on that read's ledger row — the ledger, not the tile, so the hit rate outlives the card scans
 * being deleted. Called on every identification (a new copy, a copy assigned, keep or swap, several
 * tiles as one piece) and again when one is corrected, which is the collector saying what the piece
 * really is. A tile never read to the end — no read, one in line, failed — has nothing to compare.
 *
 * Bookkeeping, never a reason for an identification to fail: an error is logged and swallowed.
 */
export async function recordReadOutcome(
  collectionId: string,
  tileId: string,
  itemId: string
): Promise<void> {
  try {
    const read = await collectionDb(collectionId).scanTileSuggestion.findUnique({
      where: { tileId },
      select: { status: true, suggestedStampIds: true },
    });
    if (!read || (read.status !== "done" && read.status !== "nothing")) return;
    const ledger = await collectionDb(collectionId).aiUsage.findFirst({
      // The tile's last read — a second read by Sonnet (#3272) when the first was unsure, since its
      // rows are the ones the collector saw — so the hit rate splits by the model that answered. A
      // no-hurry read (#3271) counts as any read; a comparison's blind re-read never does.
      where: { tileId, purpose: { in: ["suggest", "escalate", "suggest_batch"] } },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (!ledger) return;
    const item = await collectionDb(collectionId).item.findUnique({
      where: { id: itemId },
      select: {
        stamp: { select: { id: true, parentId: true } },
        stamps: { select: { stamp: { select: { id: true, parentId: true } } } },
      },
    });
    if (!item) return;
    const pieces = item.stamps.length > 0 ? item.stamps.map((s) => s.stamp) : [item.stamp];
    const outcome = readOutcome(
      read.suggestedStampIds,
      pieces.map((s) => ({ stampId: s.id, parentId: s.parentId }))
    );
    await collectionDb(collectionId).aiUsage.update({ where: { id: ledger.id }, data: { outcome } });
  } catch (err) {
    logError(`[ai-suggestions] noting the outcome of tile ${tileId} failed`, err);
  }
}
