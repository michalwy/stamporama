import "server-only";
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

/** The stamps a Goal filter keeps — the goal's positions reading the chosen status — or undefined
 *  for no filter. What the Stamps and Issues lists narrow by. */
export async function goalFilterStampIds(
  collectionId: string,
  goal: GoalFilter | undefined
): Promise<string[] | undefined> {
  if (!goal) return undefined;
  const { goalFilterPositions } = await import("./collecting-goal-reads");
  return (await goalFilterPositions(collectionId, goal)).map((p) => p.stampId);
}

/** The stamps whose **copies** a Goal filter keeps — the positions and the variants under them
 *  that fill them — or undefined for no filter. What the Copies list narrows by. */
export async function goalFilterCopyStamps(
  collectionId: string,
  goal: GoalFilter | undefined
): Promise<string[] | undefined> {
  if (!goal) return undefined;
  const { goalFilterCopyStampIds } = await import("./collecting-goal-reads");
  return goalFilterCopyStampIds(collectionId, goal);
}

/** Per counted checklist, the members a Goal filter keeps — or undefined for no filter. What
 *  Completeness narrows by: the goal's own checklists, and on each only the positions kept. */
export async function goalFilterChecklistMembers(
  collectionId: string,
  goal: GoalFilter | undefined
): Promise<Map<string, Set<string>> | undefined> {
  if (!goal) return undefined;
  const { goalFilterPositions } = await import("./collecting-goal-reads");
  const members = new Map<string, Set<string>>();
  for (const position of await goalFilterPositions(collectionId, goal)) {
    for (const checklistId of position.checklistIds) {
      const set = members.get(checklistId);
      if (set) set.add(position.stampId);
      else members.set(checklistId, new Set([position.stampId]));
    }
  }
  return members;
}
