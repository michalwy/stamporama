// A collecting goal's scope (#3124; ADR-0087 §4, §5) — the pure rules: whether a stamp belongs to a
// goal, and which kinds of checklists apply to it there. No Prisma, no I/O.
//
// The predicate is the Copies and Stamps lists' own, so a goal's stamps are an ordinary filtered
// list: a stamp is in a line when **any** of its area links lies in the line's area subtree
// (`areaSubtreeIds`) and its **own issued year** is inside the line's span, read with
// `list-area-year-filter.ts`'s semantics — either end may be open, and a stamp with no year is
// outside every span, matching only a line that names no years.

import { CHECKLIST_KINDS, isChecklistKind, type ChecklistKind } from "./checklist-kind";
import { lineFormatRows, type FormatRowId, type GoalFormats } from "./collecting-goal-format-rules";
import { areaSubtreeIds } from "./copies-list-url";
import {
  readYearSelection,
  yearRangeLabel,
  yearRangeValue,
  yearSelects,
} from "./list-area-year-filter";

/** One scope line as the rules read it. */
export interface GoalScopeLine {
  /** The stored line's id, where it has one (a line still in the editor has none). */
  id?: string;
  /** The area; the line covers it and every area under it. */
  areaId: string;
  /** The span of years, both ends included; null is an open end, both null is every year. */
  yearFrom: number | null;
  yearTo: number | null;
  /** An *except* line removes its range from the goal, whatever the other lines say. */
  except: boolean;
  /** The line's own choice of checklist kinds; null is *as the goal*. Never set on an *except* line. */
  checklistKinds: readonly ChecklistKind[] | null;
  /**
   * The line's own choice of the goal's format rows (#3173): which of them apply to the stamps it
   * holds; null (or absent) is *as the goal* — every row. Read only while the goal has rows, and
   * never set on an *except* line.
   */
  formatRowIds?: readonly string[] | null;
}

/** A goal's scope: the kinds of checklists it counts, its formats, and its lines. */
export interface GoalScope {
  checklistKinds: readonly ChecklistKind[];
  /** The goal's formats (#3173): null (or absent) is *Any format*. */
  formats?: GoalFormats;
  lines: readonly GoalScopeLine[];
}

/** What the scope reads of a stamp: every area it is linked to, and its own issued year. */
export interface ScopeStamp {
  areaIds: readonly string[];
  issuedYear: number | null;
}

/** A scope whose lines have been resolved against the area tree once, for many stamps. */
export interface ResolvedGoalScope {
  checklistKinds: readonly ChecklistKind[];
  /** The goal's formats; null is *Any format*. */
  formats: GoalFormats;
  lines: readonly (GoalScopeLine & { subtree: ReadonlySet<string> })[];
}

/** The scope with each line's area expanded to its subtree, as `areaSubtreeIds` builds it. */
export function resolveGoalScope(
  scope: GoalScope,
  areas: readonly { id: string; parentId: string | null }[]
): ResolvedGoalScope {
  const subtrees = new Map<string, ReadonlySet<string>>();
  return {
    checklistKinds: scope.checklistKinds,
    formats: scope.formats ?? null,
    lines: scope.lines.map((line) => {
      let subtree = subtrees.get(line.areaId);
      if (!subtree) {
        subtree = new Set(areaSubtreeIds(areas, line.areaId));
        subtrees.set(line.areaId, subtree);
      }
      return { ...line, subtree };
    }),
  };
}

/** Whether a stamp is inside one line: an area link in the subtree, and the year inside the span. */
export function lineHolds(line: ResolvedGoalScope["lines"][number], stamp: ScopeStamp): boolean {
  if (!stamp.areaIds.some((id) => line.subtree.has(id))) return false;
  return yearSelects(yearRangeValue(line.yearFrom, line.yearTo), stamp.issuedYear);
}

/**
 * Whether a stamp belongs to the goal: inside **at least one** line and inside **no** *except* line.
 * The order of the lines means nothing, and one area may carry several.
 */
export function stampInScope(scope: ResolvedGoalScope, stamp: ScopeStamp): boolean {
  let included = false;
  for (const line of scope.lines) {
    if (!lineHolds(line, stamp)) continue;
    if (line.except) return false;
    included = true;
  }
  return included;
}

/**
 * The kinds of checklists that apply to a stamp in the goal — empty when the stamp is outside it.
 *
 * Each line the stamp is inside speaks for itself — its own choice, or the goal's where it has none
 * — and **several matching lines add up**: a stamp inside a *standard only* line and a *specialised
 * only* line counts on checklists of both kinds. In `CHECKLIST_KINDS` order.
 */
export function checklistKindsFor(scope: ResolvedGoalScope, stamp: ScopeStamp): ChecklistKind[] {
  const kinds = new Set<ChecklistKind>();
  for (const line of scope.lines) {
    if (!lineHolds(line, stamp)) continue;
    if (line.except) return [];
    for (const kind of line.checklistKinds ?? scope.checklistKinds) kinds.add(kind);
  }
  return CHECKLIST_KINDS.filter((kind) => kinds.has(kind));
}

/**
 * The format rows that apply to a stamp in the goal (#3173) — empty when the stamp is outside it,
 * `[null]` — the one position — under *Any format*.
 *
 * As with the checklist kinds, each line the stamp is inside speaks for itself — its own choice of
 * the goal's rows, or every row where it has none — and **several matching lines add up**; an
 * *except* line removes the stamp whole. In the goal's row order.
 */
export function formatRowsFor(scope: ResolvedGoalScope, stamp: ScopeStamp): FormatRowId[] {
  const rows = new Set<FormatRowId>();
  for (const line of scope.lines) {
    if (!lineHolds(line, stamp)) continue;
    if (line.except) return [];
    for (const row of lineFormatRows(scope.formats, line.formatRowIds ?? null)) rows.add(row);
  }
  if (scope.formats === null) return rows.size > 0 ? [null] : [];
  return scope.formats.filter((row) => rows.has(row.id)).map((row) => row.id);
}

/** Every kind some line of the goal counts — the checklists worth reading for it at all. */
export function scopeChecklistKinds(scope: GoalScope): ChecklistKind[] {
  const kinds = new Set<ChecklistKind>();
  for (const line of scope.lines) {
    if (line.except) continue;
    for (const kind of line.checklistKinds ?? scope.checklistKinds) kinds.add(kind);
  }
  return CHECKLIST_KINDS.filter((kind) => kinds.has(kind));
}

/** Every area some non-*except* line of the goal reaches — a superset of where its stamps are. */
export function scopeAreaIds(scope: ResolvedGoalScope): string[] {
  const ids = new Set<string>();
  for (const line of scope.lines) {
    if (line.except) continue;
    for (const id of line.subtree) ids.add(id);
  }
  return [...ids];
}

// ── What an editor hands in ──────────────────────────────────────────────────

/** Why a scope handed in cannot be stored. */
export class GoalScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoalScopeError";
  }
}

/**
 * A choice of checklist kinds as it is stored: each kind once, in `CHECKLIST_KINDS` order, and **at
 * least one** — a goal that counts no checklists has no positions and says nothing.
 */
export function normalizeChecklistKinds(kinds: readonly string[]): ChecklistKind[] {
  for (const kind of kinds) {
    if (!isChecklistKind(kind)) throw new GoalScopeError("Unknown kind of checklist.");
  }
  const chosen = CHECKLIST_KINDS.filter((kind) => kinds.includes(kind));
  if (chosen.length === 0) {
    throw new GoalScopeError("Choose at least one kind of checklist: standard or specialised.");
  }
  return chosen;
}

/** A year a scope line may name — the range a catalogue year can sensibly be in. */
function isScopeYear(value: number | null): boolean {
  return value === null || (Number.isInteger(value) && value >= 1 && value <= 9999);
}

/**
 * A scope line as it is stored.
 *
 * - The span is put the right way round when typed backwards, as the list filter does.
 * - An *except* line carries no checklist kinds of its own: it removes a stamp whole.
 * - A line's own kinds, when it has them, are at least one.
 */
export function normalizeScopeLine(line: {
  areaId: string;
  yearFrom: number | null;
  yearTo: number | null;
  except: boolean;
  checklistKinds: readonly string[] | null;
  /** Which of the goal's format rows the line asks for, as row positions or ids the caller resolves;
   *  null is *as the goal*. */
  formatRowIds?: readonly string[] | null;
}): GoalScopeLine {
  if (!line.areaId) throw new GoalScopeError("A scope line needs an area.");
  if (!isScopeYear(line.yearFrom) || !isScopeYear(line.yearTo)) {
    throw new GoalScopeError("A scope line's years must be whole years.");
  }
  let { yearFrom, yearTo } = line;
  if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) {
    [yearFrom, yearTo] = [yearTo, yearFrom];
  }
  if (line.except && line.checklistKinds !== null) {
    throw new GoalScopeError("An except line has no checklist choice of its own.");
  }
  const formatRowIds = line.formatRowIds ?? null;
  if (line.except && formatRowIds !== null) {
    throw new GoalScopeError("An except line has no format choice of its own.");
  }
  if (formatRowIds !== null && formatRowIds.length === 0) {
    throw new GoalScopeError("A line's own formats need at least one of the goal's format rows.");
  }
  return {
    areaId: line.areaId,
    yearFrom,
    yearTo,
    except: line.except,
    checklistKinds: line.checklistKinds === null ? null : normalizeChecklistKinds(line.checklistKinds),
    formatRowIds: formatRowIds === null ? null : [...new Set(formatRowIds)],
  };
}

/**
 * A line's years read from what the list filter's year box takes: a year (`1928`), a decade
 * (`1920s`), a span with either end open (`1918-1939`, `1944-`, `-1918`). Blank is every year.
 * Null when the text is none of these — *no year* is not a span a line can name.
 */
export function parseScopeYears(
  text: string
): { yearFrom: number | null; yearTo: number | null } | null {
  const value = text.trim().replace(/\s*[–—-]\s*/, "-");
  if (value === "") return { yearFrom: null, yearTo: null };
  const selection = readYearSelection(value);
  if (selection.kind === "year") return { yearFrom: selection.year, yearTo: selection.year };
  if (selection.kind === "range") return { yearFrom: selection.from, yearTo: selection.to };
  return null;
}

/** A line's years as text the same box reads back: blank, `1928`, `1918-1939`, `1944-`, `-1918`. */
export function scopeYearsText(yearFrom: number | null, yearTo: number | null): string {
  return yearRangeValue(yearFrom, yearTo) ?? "";
}

/** A line's years as they are written for the collector: *1918–1939*, *1944 onwards*, *up to 1918*,
 *  a single year as itself, and *all years*. */
export function scopeYearsLabel(yearFrom: number | null, yearTo: number | null): string {
  if (yearFrom === null && yearTo === null) return "all years";
  if (yearFrom !== null && yearFrom === yearTo) return String(yearFrom);
  return yearRangeLabel(yearFrom, yearTo);
}
