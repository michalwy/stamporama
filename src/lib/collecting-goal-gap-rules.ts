import { CHECKLIST_KINDS, isChecklistKind, type ChecklistKind } from "./checklist-kind";

// The **gap filter** of the Stamps list (#3619): the stamps of a goal's scope that no counted
// checklist names — for the whole scope, or for one of its lines. It is what the goal dialog's and
// the goal page's *N stamps … on no counted checklist* open, so it says exactly what was counted.
//
// **It carries the scope itself, not a goal's id**: the dialog counts the lines it is holding, saved
// or not, and a stamp's place in the gap depends on every line — one line's kind of checklist may
// name a stamp another line lists. Pure: the client writes the address and the routes read it back.

/** One line of the scope as the figure read it. Formats are left out: they split a position into
 *  rows and never decide whether a stamp has one. */
export interface GapScopeLine {
  areaId: string;
  yearFrom: number | null;
  yearTo: number | null;
  except: boolean;
  /** The line's own kinds of checklist; null counts as the goal does. */
  checklistKinds: readonly ChecklistKind[] | null;
}

export interface GapFilter {
  checklistKinds: readonly ChecklistKind[];
  lines: readonly GapScopeLine[];
  /** The one line narrowed to, by its place in `lines`; null is the whole scope. */
  line: number | null;
}

/** The URL parameter the Stamps list carries the filter in. Like the Goal filter it is neither
 *  remembered nor part of a saved preset. */
export const GAP_PARAM = "noChecklist";

// `<line or "all">*<kinds>*<line>*<line>…`, a line being `area.from.to.kinds` with what is empty at
// its end left off, and `except` in the place of its kinds. Both separators pass through
// `URLSearchParams` unescaped and neither occurs in an id, so a line costs little more than its id.
const PART = "*";
const FIELD = ".";
const KIND = "-";
const WHOLE = "all";
const EXCEPT = "except";

export function gapFilterValue(filter: GapFilter): string {
  const kinds = (of: readonly ChecklistKind[]) => CHECKLIST_KINDS.filter((k) => of.includes(k)).join(KIND);
  const lines = filter.lines.map((line) =>
    [
      line.areaId,
      line.yearFrom ?? "",
      line.yearTo ?? "",
      line.except ? EXCEPT : line.checklistKinds ? kinds(line.checklistKinds) : "",
    ]
      .join(FIELD)
      .replace(/\.+$/, "")
  );
  return [filter.line ?? WHOLE, kinds(filter.checklistKinds), ...lines].join(PART);
}

function readKinds(text: string): ChecklistKind[] | null {
  const kinds = text.split(KIND);
  return kinds.every(isChecklistKind) ? kinds : null;
}

function readYear(text: string | undefined): number | null | undefined {
  if (!text) return null;
  return /^\d{1,4}$/.test(text) && Number(text) >= 1 ? Number(text) : undefined;
}

/** The filter a parameter's value states, or undefined for none — and for one that is not whole. */
export function readGapFilter(value: string | null | undefined): GapFilter | undefined {
  if (!value) return undefined;
  const [which, goalKinds, ...rest] = value.split(PART);
  const checklistKinds = readKinds(goalKinds ?? "");
  if (!checklistKinds || rest.length === 0) return undefined;
  const lines: GapScopeLine[] = [];
  for (const text of rest) {
    const [areaId, from, to, own, ...extra] = text.split(FIELD);
    const yearFrom = readYear(from);
    const yearTo = readYear(to);
    const except = own === EXCEPT;
    const kinds = !own || except ? null : readKinds(own);
    if (!areaId || yearFrom === undefined || yearTo === undefined || extra.length > 0) return undefined;
    if (own && !except && !kinds) return undefined;
    lines.push({ areaId, yearFrom, yearTo, except, checklistKinds: kinds });
  }
  if (which === WHOLE) return { checklistKinds, lines, line: null };
  if (!/^\d+$/.test(which) || Number(which) >= lines.length) return undefined;
  return { checklistKinds, lines, line: Number(which) };
}

/** The address of the Stamps list opened on a gap. Area and years are *all* outright, as on every
 *  list opened from a goal's figure (`goalListHref`): the scope already says both. */
export function gapListHref(stampsPath: string, filter: GapFilter): string {
  return `${stampsPath}?${new URLSearchParams({
    areaId: "all",
    year: "all",
    [GAP_PARAM]: gapFilterValue(filter),
  }).toString()}`;
}
