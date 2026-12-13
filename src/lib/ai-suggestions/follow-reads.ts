import type { ScansData, ScanTileData, TileAiReadsRow } from "../scan-sheets";

// The tile dialog following its own tiles' AI reads (#3191): which tiles it asks about, how often,
// and how the answer is put into the order's cached read. Pure — the hook in `use-scans-query.ts`
// and the route are the only two callers — so the unit suite holds it.

/** How often the dialog asks while its tiles are being read: a read's answer, and each line of what
 *  it is doing, should show within a second of the worker having it. One query of a few rows. */
export const FOLLOW_AI_READS_MS = 1_000;

/** At most this many tiles in one ask — the route's own cap is `MAX_FOLLOWED_TILES`. */
const MAX_IDS = 60;

/** The dialog's tiles still waiting for, or in, an AI read: the ones worth asking about. */
export function followedTileIds(
  tiles: readonly { id: string; aiSuggestion: { status: string } | null }[]
): string[] {
  return tiles
    .filter((t) => t.aiSuggestion?.status === "queued" || t.aiSuggestion?.status === "running")
    .map((t) => t.id)
    .slice(0, MAX_IDS);
}

/** `?tiles=a,b,c` as the route reads it: ids, each once, at most sixty. */
export function parseFollowedTileIds(param: string | null): string[] {
  if (!param) return [];
  const ids = param
    .split(",")
    .map((id) => id.trim())
    .filter((id) => /^[A-Za-z0-9_-]{1,64}$/.test(id));
  return [...new Set(ids)].slice(0, MAX_IDS);
}

/**
 * The order's cached read with these tiles' shortlists and reads put in. Nothing else of the order
 * changes, and a tile the answer does not name is left as it was. The same object back when nothing
 * did change, so a second that brought nothing new re-renders nothing.
 */
export function patchTileAiReads(data: ScansData, rows: readonly TileAiReadsRow[]): ScansData {
  if (rows.length === 0) return data;
  const byId = new Map(rows.map((r) => [r.id, r]));
  let changed = false;
  const batches = data.batches.map((batch) => {
    let batchChanged = false;
    const tiles = batch.tiles.map((tile): ScanTileData => {
      const row = byId.get(tile.id);
      if (!row) return tile;
      if (
        JSON.stringify(row.aiSuggestion) === JSON.stringify(tile.aiSuggestion) &&
        JSON.stringify(row.candidates) === JSON.stringify(tile.candidates)
      ) {
        return tile;
      }
      batchChanged = true;
      return { ...tile, candidates: row.candidates, aiSuggestion: row.aiSuggestion };
    });
    if (!batchChanged) return batch;
    changed = true;
    return { ...batch, tiles };
  });
  return changed ? { ...data, batches } : data;
}
