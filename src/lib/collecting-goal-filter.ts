import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { GapFilter } from "./collecting-goal-gap-rules";
import type { GoalFilter } from "./collecting-goal-mark-rules";

// The Goal filter as the lists' `where` builders take it (#3128): a goal and a status resolved to
// the stamps they keep, **once per read and inside the read**, so a list, its counts, its facets and
// its select-all narrow identically — the way the lists' other derived filters do.
//
// `collecting-goal-reads.ts` is loaded on demand: it reads through `stamps.ts`, `pricing.ts` and
// `replacements.ts`, which the lists' own modules are part of, and a static import would close that
// circle at module load. A read with no Goal filter never loads it.
//
// Ownership is the caller's to assert, as it is on the builders themselves.

/** The stamps a Goal filter keeps — the goal's positions reading the chosen status, each once
 *  whatever format rows keep it (#3173) — or undefined for no filter. What the Stamps and Issues
 *  lists narrow by. */
export async function goalFilterStampIds(
  collectionId: string,
  goal: GoalFilter | undefined
): Promise<string[] | undefined> {
  if (!goal) return undefined;
  const { goalFilterPositions } = await import("./collecting-goal-reads");
  return [...new Set((await goalFilterPositions(collectionId, goal)).map((p) => p.stampId))];
}

/** The stamps a gap filter keeps (#3619) — those of the scope it carries that no counted checklist
 *  names — or undefined for no filter. What the Stamps list narrows by. */
export async function gapFilterStampIds(
  collectionId: string,
  gap: GapFilter | undefined
): Promise<string[] | undefined> {
  if (!gap) return undefined;
  const { scopeGapStampIds } = await import("./collecting-goal-reads");
  return scopeGapStampIds(collectionId, gap);
}

/** The **copies** a Goal filter keeps — of the positions and the variants under them that fill
 *  them, in the formats of the rows that keep them (#3173) — as a `where` on the copy, or undefined
 *  for no filter. What the Copies list narrows by. */
export async function goalFilterCopyWhere(
  collectionId: string,
  goal: GoalFilter | undefined
): Promise<Prisma.ItemWhereInput | undefined> {
  if (!goal) return undefined;
  const { goalFilterCopyStampIds } = await import("./collecting-goal-reads");
  const kept = await goalFilterCopyStampIds(collectionId, goal);
  if (kept.length === 0) return { stampId: { in: [] } };
  return {
    OR: kept.map(({ stampIds, formatIds }) => ({
      stampId: { in: stampIds },
      ...(formatIds === null ? {} : formatWhere(formatIds)),
    })),
  };
}

/** A copy in one of these formats; null in the list is the single. */
function formatWhere(formatIds: readonly (string | null)[]): Prisma.ItemWhereInput {
  const named = formatIds.filter((id): id is string => id !== null);
  const single = formatIds.includes(null);
  if (!single) return { formatId: { in: named } };
  if (named.length === 0) return { formatId: null };
  return { OR: [{ formatId: null }, { formatId: { in: named } }] };
}
