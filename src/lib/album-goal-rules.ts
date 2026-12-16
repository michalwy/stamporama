// An album on a collecting goal (#3261; ADR-0045 §2 as amended) — the pure rules: which checklists
// such an album gathers, which goal an album's area lets it be linked to, and the area a new album
// on a goal is made on. No Prisma, no I/O.
//
// **A goal says what is collected; an album on it gathers the checklists that name it.** A checklist
// is a candidate when it names **at least one stamp inside the goal** — the goal's own scope rules
// (`collecting-goal-scope-rules.ts`: a line holding it, no *except* line) — that is also inside the
// album's years, and its kind is one the album counts: the album's own choice, or else the kinds
// applying to that stamp in the goal (the line's own, or the goal's). The checklist is then gathered
// and printed **whole**, whatever else it names: a checklist is the unit a card is laid out for
// (ADR-0045 §2).
//
// The goal's format rows (#3173) are not read: an album's boxes are single-stamp boxes whatever
// formats the goal collects.

import { CHECKLIST_KINDS, type ChecklistKind } from "./checklist-kind";
import {
  checklistKindsFor,
  scopeChecklistKinds,
  scopeYearsLabel,
  type GoalScopeLine,
  type ResolvedGoalScope,
  type ScopeStamp,
} from "./collecting-goal-scope-rules";
import { yearRangeValue, yearSelects } from "./list-area-year-filter";

/** What an album on a goal gathers from: the goal's scope, narrowed and overridden by the album. */
export interface AlbumGoalSource {
  /** The goal's scope, each line's area expanded to its subtree. */
  scope: ResolvedGoalScope;
  /** The album's own span of years; either end may be open, both null is every year of the goal. */
  yearFrom: number | null;
  yearTo: number | null;
  /** The album's own choice of checklist kinds; null is *as the goal*. */
  checklistKinds: readonly ChecklistKind[] | null;
}

/** A checklist as the gathering reads it: its kind, and the stamps it names as members. */
export interface AlbumGoalChecklist {
  kind: ChecklistKind;
  stamps: readonly ScopeStamp[];
}

/**
 * Whether a stamp's own issued year is inside the album's years. The list filter's reading, as a
 * scope line's years are: a stamp with no year is outside every span and inside an album that names
 * none. **The album's years only narrow the goal** — this is asked beside the scope, never instead.
 */
export function albumYearsHold(
  source: Pick<AlbumGoalSource, "yearFrom" | "yearTo">,
  stamp: Pick<ScopeStamp, "issuedYear">
): boolean {
  return yearSelects(yearRangeValue(source.yearFrom, source.yearTo), stamp.issuedYear);
}

/**
 * **Whether the album gathers a checklist**: it names at least one stamp inside the goal and inside
 * the album's years, and its kind counts — for the album where the album chose its own kinds, else
 * for that stamp in the goal. A stamp in an *except* line is outside the goal and makes nothing a
 * candidate; a checklist spanning issues is read like any other.
 */
export function albumGathersChecklist(source: AlbumGoalSource, checklist: AlbumGoalChecklist): boolean {
  if (source.checklistKinds !== null && !source.checklistKinds.includes(checklist.kind)) return false;
  return checklist.stamps.some((stamp) => {
    if (!albumYearsHold(source, stamp)) return false;
    // Empty outside the goal, so one call answers *in scope* and *which kinds* together.
    const kinds = checklistKindsFor(source.scope, stamp);
    if (kinds.length === 0) return false;
    return source.checklistKinds !== null || kinds.includes(checklist.kind);
  });
}

/** Every kind of checklist the album could gather — what is worth reading for it at all. */
export function albumSourceKinds(source: AlbumGoalSource): ChecklistKind[] {
  return source.checklistKinds === null
    ? scopeChecklistKinds(source.scope)
    : CHECKLIST_KINDS.filter((kind) => source.checklistKinds!.includes(kind));
}

// ── The album's own choice of kinds ──────────────────────────────────────────

/** The album's checklist choice as the screen offers it: *as the goal*, or kinds of its own. */
export const ALBUM_KIND_CHOICES = ["goal", "standard", "specialised", "both"] as const;
export type AlbumKindChoice = (typeof ALBUM_KIND_CHOICES)[number];

export const ALBUM_KIND_CHOICE_LABELS: Record<AlbumKindChoice, string> = {
  goal: "As the goal",
  standard: "Standard",
  specialised: "Specialised",
  both: "Standard and specialised",
};

export function isAlbumKindChoice(value: unknown): value is AlbumKindChoice {
  return typeof value === "string" && (ALBUM_KIND_CHOICES as readonly string[]).includes(value);
}

/** The stored kinds as the choice the screen shows. */
export function albumKindChoice(kinds: readonly ChecklistKind[] | null): AlbumKindChoice {
  if (kinds === null) return "goal";
  const standard = kinds.includes("standard");
  const specialised = kinds.includes("specialised");
  if (standard && specialised) return "both";
  return specialised ? "specialised" : "standard";
}

/** A choice as the kinds to store; null is *as the goal*. */
export function albumChoiceKinds(choice: AlbumKindChoice): ChecklistKind[] | null {
  switch (choice) {
    case "goal":
      return null;
    case "standard":
      return ["standard"];
    case "specialised":
      return ["specialised"];
    case "both":
      return ["standard", "specialised"];
  }
}

/** `?newAlbumGoal=<goal id>` on the Albums screen (#3263): open *New album* with that goal chosen
 *  — where a goal's page sends its *New album for this goal*. */
export const NEW_ALBUM_GOAL_PARAM = "newAlbumGoal";

// ── The album's years ────────────────────────────────────────────────────────

/** Why an album's goal, years or kinds handed in cannot be stored. The message reaches the collector. */
export class AlbumGoalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AlbumGoalError";
  }
}

/** The album's years as they are stored: whole years, put the right way round when typed backwards
 *  (a scope line's rule). */
export function normalizeAlbumYears(
  yearFrom: number | null,
  yearTo: number | null
): { yearFrom: number | null; yearTo: number | null } {
  const whole = (year: number | null) =>
    year === null || (Number.isInteger(year) && year >= 1 && year <= 9999);
  if (!whole(yearFrom) || !whole(yearTo)) {
    throw new AlbumGoalError("An album's years must be whole years.");
  }
  if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) {
    return { yearFrom: yearTo, yearTo: yearFrom };
  }
  return { yearFrom, yearTo };
}

/** The album's years as the years box reads them back — `1918-1926`, `1927-`, `-1918`, a single
 *  year as itself — or null for every year of the goal. */
export function albumYearsText(yearFrom: number | null, yearTo: number | null): string | null {
  return yearRangeValue(yearFrom, yearTo);
}

/** The album's years as the collector reads them — *1918–1926*, *1927 onwards*, *up to 1918*, a
 *  single year as itself — or null for every year of the goal. */
export function albumYearsLabel(yearFrom: number | null, yearTo: number | null): string | null {
  if (yearFrom === null && yearTo === null) return null;
  return lowerFirst(scopeYearsLabel(yearFrom, yearTo));
}

// ── Where an album's contents come from, in words ────────────────────────────

/** A goal's own lines in one line of text: *Second Republic · Postage Due up to 1939*, with the
 *  *except* lines after them. `areaName` names an area as the collector knows it. */
export function goalLinesSummary(
  lines: readonly Pick<GoalScopeLine, "areaId" | "yearFrom" | "yearTo" | "except">[],
  areaName: (areaId: string) => string
): string {
  const words = (line: (typeof lines)[number]) => {
    const years =
      line.yearFrom === null && line.yearTo === null
        ? ""
        : ` ${lowerFirst(scopeYearsLabel(line.yearFrom, line.yearTo))}`;
    return `${areaName(line.areaId)}${years}`;
  };
  const own = lines.filter((line) => !line.except).map(words);
  const except = lines.filter((line) => line.except).map((line) => `except ${words(line)}`);
  return [...own, ...except].join(" · ");
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

// ── A goal and an area ───────────────────────────────────────────────────────

interface AreaNode {
  id: string;
  parentId: string | null;
}

/** An area and the areas above it, nearest first. */
function areaPath(areas: ReadonlyMap<string, AreaNode>, areaId: string): string[] {
  const path: string[] = [];
  const seen = new Set<string>();
  for (let id: string | null = areaId; id !== null && !seen.has(id); ) {
    const area = areas.get(id);
    if (!area) break;
    seen.add(id);
    path.push(id);
    id = area.parentId;
  }
  return path;
}

/**
 * **The area a new album on a goal is made on**: the deepest area holding every one of the goal's
 * own lines — the line's own area for a goal of one line, *Poland* for lines on three areas under
 * it. Where the lines share no area (two roots), the first line's. Null for a goal with no line of
 * its own, which covers nothing and has nothing to make an album of.
 *
 * It is what suggests the album's name, what a page range takes its prefix from, and what the album
 * gathers from again if its goal is deleted.
 */
export function albumAreaForGoal(
  lines: readonly Pick<GoalScopeLine, "areaId" | "except">[],
  areas: readonly AreaNode[]
): string | null {
  const own = lines.filter((line) => !line.except);
  if (own.length === 0) return null;
  const byId = new Map(areas.map((area) => [area.id, area]));
  const paths = own.map((line) => areaPath(byId, line.areaId));
  const shared = paths[0].find((id) => paths.every((path) => path.includes(id)));
  return shared ?? own[0].areaId;
}

/**
 * Whether a goal **covers an area**: one of its own lines names the area or an area above it. What
 * offers *Link* on an album still gathering from its area. The lines' years are not asked — an album
 * linked to a goal of *up to 1939* is a decision the collector reads off the entries marked
 * *outside the goal* afterwards — and an *except* line of every year holding the area takes the
 * offer away.
 */
export function goalCoversArea(scope: ResolvedGoalScope, areaId: string): boolean {
  let covered = false;
  for (const line of scope.lines) {
    if (!line.subtree.has(areaId)) continue;
    if (line.except && line.yearFrom === null && line.yearTo === null) return false;
    if (!line.except) covered = true;
  }
  return covered;
}
