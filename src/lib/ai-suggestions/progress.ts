// What a tile's AI read is doing right now (#3191): one short line per tile being read, such as
// *searching “uhlan” in Poland, 1919–1921…*, which the tile dialog shows while it waits.
//
// Held in the app process, beside the worker that reads the tiles, rather than written to the
// database on every turn: it lives only as long as the read, a restart loses nothing worth keeping,
// and the dialog asks for it every second. The worker and the routes share one process, as the
// queue's `kick` does (`queue.ts`), so a `globalThis` map is the whole of it.
//
// Pure — no database, no `server-only` — so the unit suite holds it.

interface ReadProgress {
  text: string;
  at: number;
}

const globalForProgress = globalThis as unknown as { aiReadProgress?: Map<string, ReadProgress> };

function progressMap(): Map<string, ReadProgress> {
  if (!globalForProgress.aiReadProgress) globalForProgress.aiReadProgress = new Map();
  return globalForProgress.aiReadProgress;
}

/** A line is dropped once it is this old: a read is never that long, so one left behind by a read
 *  that ended without clearing it says nothing true any more. */
const STALE_AFTER_MS = 5 * 60_000;

export function setReadProgress(tileId: string, text: string, now = Date.now()): void {
  progressMap().set(tileId, { text, at: now });
}

export function clearReadProgress(tileId: string): void {
  progressMap().delete(tileId);
}

/** The line for one tile, or null when it is not being read (or the line is stale). */
export function readProgress(tileId: string, now = Date.now()): string | null {
  const map = progressMap();
  const entry = map.get(tileId);
  if (!entry) return null;
  if (now - entry.at > STALE_AFTER_MS) {
    map.delete(tileId);
    return null;
  }
  return entry.text;
}
