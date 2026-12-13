// What the side facets say about the collecting goals (#3169): a mark on each area of the tree and
// each year of the year column, and the narrowing of both to what the goals cover. Pure — no Prisma,
// no I/O; the facets draw what these functions return and never restate a rule.
//
// **Areas** are read from the goals' lines and the area tree alone (`collecting-goal-scope-rules.ts`'s
// semantics): a line covers its area and everything under it, an *except* line takes its range out,
// a stamp with no year is inside only a line that names no years.
//
// **Years** are read from the listed rows: the year facets carry `goalCount`, the rows of that year
// inside some speaking goal's scope, counted by the read beside `count` (`stampInGoalScopeWhere` and
// friends in `collecting-goal-facet-where.ts`). A year mark is therefore a statement about what the
// list holds, so a goal of *every year* marks only the years its stamps actually have.

import { scopeYearsLabel } from "./collecting-goal-scope-rules";
import type { GoalScopeLine } from "./collecting-goal-scope-rules";

/** The two marks: wholly in a goal, or partly. No mark is `undefined`. */
export type GoalFacetMark = "full" | "part";

/** What the facets need of a goal. `CollectingGoalData` satisfies it. */
export interface FacetGoal {
  id: string;
  name: string;
  paused: boolean;
  lines: readonly GoalScopeLine[];
}

/**
 * The goals the facets speak for: the goal chosen in the Goal filter when there is one (paused or
 * not — it was asked for), else every active goal. A chosen goal the collection does not have speaks
 * for nothing, as the Goal filter keeps nothing for it.
 */
export function speakingGoals<G extends FacetGoal>(
  goals: readonly G[] | undefined,
  chosenGoalId?: string | null
): G[] {
  if (!goals) return [];
  if (chosenGoalId) return goals.filter((g) => g.id === chosenGoalId);
  return goals.filter((g) => !g.paused);
}

interface TreeArea {
  id: string;
  parentId: string | null;
}

/** One goal's reach on one area: what its lines say of the stamps filed **on** it. */
type Reach = "none" | "part" | "full";

/** Every ancestor of an area, nearest first, the area itself included at the head. */
function chainOf(areaId: string, parentOf: Map<string, string | null>): string[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  let id: string | null | undefined = areaId;
  while (id && !seen.has(id)) {
    chain.push(id);
    seen.add(id);
    id = parentOf.get(id);
  }
  return chain;
}

/**
 * What a goal says of the stamps filed directly on an area: **full** when a line without years
 * covers it and no *except* line reaches it (a stamp with no year is inside only a line naming no
 * years, so nothing less covers every stamp there); **none** when no line covers it, or an *except*
 * line without years takes all of it out; **part** otherwise.
 */
function ownReach(chain: readonly string[], lines: readonly GoalScopeLine[]): Reach {
  const onChain = (line: GoalScopeLine) => chain.includes(line.areaId);
  const including = lines.filter((l) => !l.except && onChain(l));
  if (including.length === 0) return "none";
  const excepting = lines.filter((l) => l.except && onChain(l));
  if (excepting.some((l) => l.yearFrom === null && l.yearTo === null)) return "none";
  const everyYear = including.some((l) => l.yearFrom === null && l.yearTo === null);
  return everyYear && excepting.length === 0 ? "full" : "part";
}

/** The mark of one area, and the words its hover gives. */
export interface AreaGoalMark {
  mark: GoalFacetMark;
  /** One entry per goal that reaches the area or something under it: `Goal: 1944–1970`. */
  goals: string[];
}

/** The marks of an area tree, read two ways — the area with everything under it, and the area
 *  alone — so the mark follows the rail's subtree scope (#385) as its counts do. */
export interface AreaGoalMarks {
  subtree: Map<string, AreaGoalMark>;
  own: Map<string, AreaGoalMark>;
}

/** The hover words for one goal on one area: the years of the lines that cover it, and the
 *  *except* lines that reach it. "some areas under it" when only a line further down speaks. */
function goalNote(goal: FacetGoal, chain: readonly string[], own: Reach): string {
  if (own === "none") return `${goal.name}: some areas under it`;
  const spans = goal.lines
    .filter((l) => !l.except && chain.includes(l.areaId))
    .map((l) => scopeYearsLabel(l.yearFrom, l.yearTo));
  const excepts = goal.lines
    .filter((l) => l.except && chain.includes(l.areaId))
    .map((l) => `except ${scopeYearsLabel(l.yearFrom, l.yearTo)}`);
  return `${goal.name}: ${[...new Set(spans)].join(", ")}${excepts.length ? `, ${excepts.join(", ")}` : ""}`;
}

/**
 * The marks of every area the tree holds, for the goals that speak.
 *
 * **Subtree reading**: an area is **full** when, for some goal, it and every area under it are
 * wholly in that goal — an *except* line anywhere below breaks it; **part** when any goal reaches it
 * or anything under it, so the parents of a goal's area are marked and can be found in a closed
 * tree. **Own reading**: the stamps filed on the area alone. An area no goal reaches has no entry.
 */
export function areaGoalMarks(
  areas: readonly TreeArea[],
  goals: readonly FacetGoal[]
): AreaGoalMarks {
  const subtree = new Map<string, AreaGoalMark>();
  const own = new Map<string, AreaGoalMark>();
  if (goals.length === 0 || areas.length === 0) return { subtree, own };

  const parentOf = new Map(areas.map((a) => [a.id, a.parentId] as const));
  const children = new Map<string, string[]>();
  for (const a of areas) {
    if (a.parentId === null || !parentOf.has(a.parentId)) continue;
    const list = children.get(a.parentId) ?? [];
    list.push(a.id);
    children.set(a.parentId, list);
  }
  const chains = new Map(areas.map((a) => [a.id, chainOf(a.id, parentOf)] as const));

  // Post-order once: every area after everything under it.
  const order: string[] = [];
  const roots = areas.filter((a) => a.parentId === null || !parentOf.has(a.parentId));
  const stack: { id: string; expanded: boolean }[] = roots.map((a) => ({ id: a.id, expanded: false }));
  const visited = new Set<string>();
  while (stack.length > 0) {
    const top = stack.pop()!;
    if (top.expanded) {
      order.push(top.id);
      continue;
    }
    if (visited.has(top.id)) continue;
    visited.add(top.id);
    stack.push({ id: top.id, expanded: true });
    for (const child of children.get(top.id) ?? []) stack.push({ id: child, expanded: false });
  }

  const subtreeNotes = new Map<string, string[]>();
  const ownNotes = new Map<string, string[]>();
  const subtreeMark = new Map<string, GoalFacetMark>();
  const ownMark = new Map<string, GoalFacetMark>();
  const raise = (marks: Map<string, GoalFacetMark>, id: string, mark: GoalFacetMark) => {
    if (marks.get(id) !== "full") marks.set(id, mark);
  };

  for (const goal of goals) {
    const reachOwn = new Map<string, Reach>();
    const reachTree = new Map<string, Reach>();
    for (const id of order) {
      const chain = chains.get(id)!;
      const mine = ownReach(chain, goal.lines);
      reachOwn.set(id, mine);
      const kids = (children.get(id) ?? []).map((c) => reachTree.get(c) ?? "none");
      const tree: Reach =
        mine === "full" && kids.every((k) => k === "full")
          ? "full"
          : mine !== "none" || kids.some((k) => k !== "none")
            ? "part"
            : "none";
      reachTree.set(id, tree);
      if (tree !== "none") {
        raise(subtreeMark, id, tree);
        const notes = subtreeNotes.get(id) ?? [];
        notes.push(goalNote(goal, chain, mine));
        subtreeNotes.set(id, notes);
      }
      if (mine !== "none") {
        raise(ownMark, id, mine);
        const notes = ownNotes.get(id) ?? [];
        notes.push(goalNote(goal, chain, mine));
        ownNotes.set(id, notes);
      }
    }
  }

  for (const [id, mark] of subtreeMark) subtree.set(id, { mark, goals: subtreeNotes.get(id) ?? [] });
  for (const [id, mark] of ownMark) own.set(id, { mark, goals: ownNotes.get(id) ?? [] });
  return { subtree, own };
}

/**
 * The areas the tree keeps under *Only areas and years in goals*: every area a goal reaches (its
 * parents are reached too, by the subtree reading) and the selected area with the path to it — a
 * filter never hides what is selected (`ui-patterns.md`).
 */
export function goalAreaIdsToShow(
  areas: readonly TreeArea[],
  marks: ReadonlyMap<string, AreaGoalMark>,
  selectedAreaId: string | null
): Set<string> {
  const show = new Set(marks.keys());
  if (selectedAreaId) {
    const parentOf = new Map(areas.map((a) => [a.id, a.parentId] as const));
    if (parentOf.has(selectedAreaId)) for (const id of chainOf(selectedAreaId, parentOf)) show.add(id);
  }
  return show;
}

/** The mark of a count of rows of which `goalCount` are in a goal. */
export function countGoalMark(count: number, goalCount: number | undefined): GoalFacetMark | undefined {
  if (goalCount === undefined || goalCount <= 0 || count <= 0) return undefined;
  return goalCount >= count ? "full" : "part";
}

/** The hover words of a year's or a decade's mark. */
export function countGoalText(count: number, goalCount: number): string {
  return goalCount >= count ? `All ${count} in goals` : `${goalCount} of ${count} in goals`;
}

/** The hover words of an area's mark. */
export function areaGoalText(name: string, mark: AreaGoalMark): string {
  const head = mark.mark === "full" ? `${name} is in a goal` : `${name} is partly in a goal`;
  return [head, ...mark.goals].join("\n");
}

/**
 * The year rows kept under *Only areas and years in goals*: a year with rows in a goal, and any year
 * `keep` names (the selected ones — a filter never hides what is selected). Untouched while the
 * facets carry no `goalCount` (no goal speaks, or the screen counts no goals), so the column never
 * empties itself for want of a figure.
 */
export function goalYearsToShow<T extends { year: number | null; goalCount?: number }>(
  facets: readonly T[],
  keep: (year: number | null) => boolean
): T[] {
  if (facets.length === 0 || facets.some((f) => f.goalCount === undefined)) return [...facets];
  return facets.filter((f) => (f.goalCount ?? 0) > 0 || keep(f.year));
}

/** Whether the facets carry goal figures at all — what draws the year marks and the narrowing note. */
export function yearFacetsCountGoals(
  facets: readonly { count: number; goalCount?: number }[] | undefined
): boolean {
  return !!facets && facets.length > 0 && facets.every((f) => f.goalCount !== undefined);
}
