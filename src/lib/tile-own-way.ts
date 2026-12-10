/**
 * A piece that **goes its own way** in a multi-tile identification (#2969) — the pure rules.
 *
 * Ticking several tiles as one stamp (#596) answers the step once for all of them, dispositions
 * included. Often one of the pieces is the one worth keeping: it goes **into the collection**, or it
 * **takes the place of a copy already held** — the single-tile *Replaces…* (#1937), a replacement pair
 * (ADR-0070) whose held copy is released when the pair is done on Replacements. The rest of the run
 * keeps the form's answer.
 *
 * Either way the piece's copy takes *In collection* alone (`REPLACING_DISPOSITION`): a piece kept is
 * kept, and one replacing a held copy is going where that copy is, and nowhere else (#1972). So the
 * only thing a choice carries beyond *this tile* is the copy it replaces, if any.
 */

import { REPLACING_DISPOSITION } from "./replacement-rules";

/** One piece's own way: *In collection* alone, replacing the held copy named, or nothing. */
export interface TileOwnWay {
  tileId: string;
  replacesItemId: string | null;
}

/** The choice under a piece, as the dialog holds it: absent is *As the rest*. */
export type PieceWay = { kind: "collection" } | { kind: "replaces"; itemId: string };

/** The dispositions a piece going its own way takes — the replacing copy's own. */
export const OWN_WAY_DISPOSITION = REPLACING_DISPOSITION;

/** The dialog's choices as the write takes them, in the order of the pieces. */
export function tileOwnWays(
  tileIds: readonly string[],
  ways: ReadonlyMap<string, PieceWay>
): TileOwnWay[] {
  return tileIds.flatMap((tileId) => {
    const way = ways.get(tileId);
    if (!way) return [];
    return [{ tileId, replacesItemId: way.kind === "replaces" ? way.itemId : null }];
  });
}

/**
 * Parse the per-tile ways a form carries (`tileOwnWays`, JSON) — anything malformed is dropped rather
 * than guessed at, and the write checks every id it is handed against the tiles and the collection.
 */
export function parseTileOwnWays(raw: unknown): TileOwnWay[] {
  if (typeof raw !== "string" || raw.trim() === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: TileOwnWay[] = [];
  for (const row of parsed) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    if (typeof r.tileId !== "string" || r.tileId === "") continue;
    out.push({
      tileId: r.tileId,
      replacesItemId:
        typeof r.replacesItemId === "string" && r.replacesItemId !== "" ? r.replacesItemId : null,
    });
  }
  return out;
}

/**
 * Why a set of ways cannot be taken, or null when it can: each names a tile being identified, and
 * names it once. A held copy named twice is the replacement rules' own refusal
 * (`replacedCopiesConflict`), asked with the collection's copies in hand.
 */
export function ownWaysConflict(
  tileIds: readonly string[],
  ways: readonly TileOwnWay[]
): string | null {
  const ids = new Set(tileIds);
  const seen = new Set<string>();
  for (const w of ways) {
    if (!ids.has(w.tileId)) return "A piece's own choice names a tile that is not being identified.";
    if (seen.has(w.tileId)) return "The same tile was given two choices.";
    seen.add(w.tileId);
  }
  return null;
}

/**
 * What is about to exist, said before anything is created — *2 for sale, 1 into the collection
 * replacing #1234*. `restSaid` is the form's disposition in words (*for sale*, *for sale and trade*),
 * or null when it names none; `replacedLabels` the labels of the copies being replaced, in order.
 */
export function ownWaySummary(
  total: number,
  restSaid: string | null,
  kept: number,
  replacedLabels: readonly string[]
): string | null {
  if (kept === 0) return null;
  const rest = total - kept;
  const parts: string[] = [];
  if (rest > 0) parts.push(restSaid ? `${rest} ${restSaid}` : `${rest} as the form says`);
  const intoCollection = `${kept} into the collection`;
  parts.push(
    replacedLabels.length === 0
      ? intoCollection
      : `${intoCollection}, replacing ${replacedLabels.join(", ")}`
  );
  return parts.join(", ");
}
