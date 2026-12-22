import "server-only";
import { collectionDb } from "./db-handles";
import { GOAL_SELECT, toGoalData } from "./collecting-goals";
import { speakingGoals } from "./collecting-goal-facet-rules";
import { resolveGoalScope, type ResolvedGoalScope } from "./collecting-goal-scope-rules";

// The year facets' `goalCount` (#3169): how many of a year's rows lie inside the scope of a goal
// that speaks — the goal chosen in the Goal filter, or every active goal. The predicate is the
// scope's own (`collecting-goal-scope-rules.ts`, `stampInScope`), written once as a `where` for the
// reads that count with `groupBy`; the Copies list counts in memory and asks `stampInScope` itself.
//
// One query for the goals and one for the area tree, only on a read that asks; a collection with no
// speaking goal stops after the first and its facets carry no `goalCount` at all.

/** The resolved scopes of the goals that speak, or an empty list for none. */
export async function speakingGoalScopes(
  collectionId: string,
  chosenGoalId: string | undefined
): Promise<ResolvedGoalScope[]> {
  const rows = await collectionDb(collectionId).collectingGoal.findMany({
    where: { collectionId },
    select: GOAL_SELECT,
  });
  const goals = speakingGoals(rows.map(toGoalData), chosenGoalId);
  if (goals.length === 0) return [];
  const areas = await collectionDb(collectionId).collectionArea.findMany({
    where: { collectionId },
    select: { id: true, parentId: true },
  });
  return goals.map((g) => resolveGoalScope({ checklistKinds: g.checklistKinds, lines: g.lines }, areas));
}

type Line = ResolvedGoalScope["lines"][number];

/** A line's span as a `where` on a year column; nothing for a line without years. A stamp with no
 *  year fails `gte` / `lte`, so it is inside only a line naming no years — the scope's rule. */
function yearWhere(column: string, line: Line): Record<string, unknown> {
  if (line.yearFrom === null && line.yearTo === null) return {};
  return {
    [column]: {
      ...(line.yearFrom !== null ? { gte: line.yearFrom } : {}),
      ...(line.yearTo !== null ? { lte: line.yearTo } : {}),
    },
  };
}

/** Inside at least one line and inside no *except* line, per goal; inside any goal overall. */
function scopesWhere(
  scopes: readonly ResolvedGoalScope[],
  lineWhere: (line: Line) => Record<string, unknown>
): Record<string, unknown> {
  const goals = scopes.flatMap((scope) => {
    const including = scope.lines.filter((l) => !l.except);
    if (including.length === 0) return [];
    const excepting = scope.lines.filter((l) => l.except);
    return [
      {
        AND: [
          { OR: including.map(lineWhere) },
          ...(excepting.length > 0 ? [{ NOT: { OR: excepting.map(lineWhere) } }] : []),
        ],
      },
    ];
  });
  // No goal with a line: nothing is inside. `OR: []` matches nothing in Prisma.
  return { OR: goals };
}

/** A stamp inside a speaking goal: an area link in a line's subtree and its own year in the span. */
export function stampInGoalScopeWhere(scopes: readonly ResolvedGoalScope[]): Record<string, unknown> {
  return scopesWhere(scopes, (line) => ({
    stampAreaLinks: { some: { collectionAreaId: { in: [...line.subtree] } } },
    ...yearWhere("issuedYear", line),
  }));
}

/** An issue inside a speaking goal, read off the issue itself: its area in a line's subtree and its
 *  year in the span — the Issues list's area and year rails narrow by exactly those two. */
export function issueInGoalScopeWhere(scopes: readonly ResolvedGoalScope[]): Record<string, unknown> {
  return scopesWhere(scopes, (line) => ({
    collectionAreaId: { in: [...line.subtree] },
    ...yearWhere("year", line),
  }));
}
