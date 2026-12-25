import "server-only";
import { collectionDb } from "../db-handles";
import { logError } from "../platform/server-log";

// What a tile's AI read is doing right now (#3191): one short line per tile being read, such as
// *searching “uhlan” in Poland, 1919–1921…*, which the tile dialog shows while it waits.
//
// It is `progress` on the read's own queue row (#3451; ADR-0094 §9), because the process that reads a
// tile need not be the one the dialog asks. On that row it needs no upkeep of its own: whoever has
// claimed the read may write it and nobody else, `scan-sheets.ts` has it with the read's state in one
// query, and whatever ends the read or puts it back in the queue empties it in the same write.
//
// One write per step of a read, and a step is a request to the model: seconds apart.

/** Say what the read claimed at `startedAt` is doing. A read another process has taken over changes
 *  nothing. Never throws: a line on a screen is no reason to fail a read that is paid for. */
export async function setReadProgress(
  { tileId, collectionId, startedAt }: { tileId: string; collectionId: string; startedAt: Date },
  text: string
): Promise<void> {
  try {
    await collectionDb(collectionId).scanTileSuggestion.updateMany({
      where: { tileId, status: "running", startedAt },
      data: { progress: text },
    });
  } catch (err) {
    logError(`[ai-suggestions] what the read of tile ${tileId} is doing could not be kept`, err);
  }
}

/** The line to show for a read, or null when it is not being read. */
export function readProgress(read: { status: string; progress: string | null }): string | null {
  return read.status === "running" ? read.progress : null;
}
