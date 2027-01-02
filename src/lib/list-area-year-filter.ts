/**
 * *Which area and which year a list is narrowed to* (#143, #844) — the pure half of the shared
 * filter rail's selection: where the two values come from when the address bar and the remembered
 * choice disagree, and what the address then has to say for a reload to reproduce the screen.
 *
 * The selection is **one thing shown in two places**, and that is the whole of the difficulty. It
 * rides in the URL so a list can be linked, bookmarked and walked back through; it is remembered
 * per collection so switching from the Copies list to Issues keeps the collector on the same
 * country and year rather than dropping them back at *everything*. Two homes for one value need a
 * stated precedence and a stated way back, and before #844 only the first half existed.
 *
 * **The address bar wins, and then carries it.** The parameter is read first, so a link somebody
 * pasted means exactly what it says, and the remembered choice is the fallback for a plain visit —
 * which is #325's rule, already applied key by key to every other remembered filter here
 * (`use-persisted-filter-params.ts`). Whichever one answered is then written *back* into the
 * address, so the two never disagree: that mirror is what #844 was missing, and its absence broke
 * a reload, the back button and copying the address to another window all at once.
 *
 * **`all` is a value, not an absence** (#143). An absent parameter means *nothing has been said*
 * and falls back to what is remembered; `areaId=all` means *this list is showing every area*, which
 * is how the collector switches a remembered filter off and how a mirrored selection records "no
 * area" without the memory re-supplying one on the next load.
 */

import {
  numberSelects,
  readNumberSelection,
  yearsBesideNumbers,
  type NumberSelection,
} from "./catalog-number-ranges";

/** The address-bar names for the two halves of the selection. */
export const AREA_FILTER_PARAM = "areaId";
export const YEAR_FILTER_PARAM = "year";

/** An explicit *everything*, as distinct from an absent parameter that falls back to memory. */
export const ALL_SENTINEL = "all";

/**
 * The copies whose stamp is filed in **no area** (#1401) — a value on the area axis, as `"none"` is
 * on the year one, so the collection structure screen's *No area* segment opens a list showing
 * exactly those copies. Only the Copies list offers it; a screen that does not recognise it drops it
 * like any other area id it does not have (`knownAreaIds`).
 */
export const NO_AREA = "none";

/**
 * A decade on the year axis, spelled as it is read — `1950s` (#1401). The structure screen opens the
 * year dimension by decade, and a decade's count has to open a Copies list narrowed to the same ten
 * years. The spelling rides in the list filters' `year` field beside a year and `"none"`, so every
 * route that already passes the year through carries it without a new parameter.
 */
const DECADE_PATTERN = /^(\d{3})0s$/;

/** The decade a year value names, as its first year — or null when it names a year, `none` or nothing. */
export function parseDecade(value: string | null | undefined): number | null {
  const match = value ? DECADE_PATTERN.exec(value) : null;
  return match ? Number(match[1]) * 10 : null;
}

/** The year value for a decade starting at `start`. */
export function decadeValue(start: number): string {
  return `${Math.floor(start / 10) * 10}s`;
}

/** The first year of the decade `year` falls in. */
export function decadeOf(year: number): number {
  return Math.floor(year / 10) * 10;
}

/**
 * A range of years on the rail (#2258), spelled `1945-1960`, both ends included. Either end may be
 * left open — `1945-` is 1945 onwards, `-1918` up to 1918. The spelling rides in the same `year`
 * value as a year, `none` and a decade, so the address, the per-collection memory and every route
 * that already passes the year through carry a range without a parameter of their own.
 */
const RANGE_PATTERN = /^(\d*)-(\d*)$/;

/**
 * What a `year` value selects: every year, the no-year bucket, one year, or an inclusive span with
 * either end possibly open (`null`). A decade is read as the span it names. The rail can stand on
 * catalogue numbers instead (#3822), and the same value then names those.
 */
export type YearSelection =
  | { kind: "all" }
  | { kind: "none" }
  | { kind: "year"; year: number }
  | { kind: "range"; from: number | null; to: number | null }
  | { kind: "numbers"; numbers: NumberSelection };

/** A `year` value read as a selection. Anything it cannot read selects every year. */
export function readYearSelection(value: string | null | undefined): YearSelection {
  if (!value || value === ALL_SENTINEL) return { kind: "all" };
  const numbers = readNumberSelection(value);
  if (numbers) return { kind: "numbers", numbers };
  if (value === "none") return { kind: "none" };
  if (/^\d+$/.test(value)) return { kind: "year", year: parseInt(value, 10) };
  const decade = parseDecade(value);
  if (decade !== null) return { kind: "range", from: decade, to: decade + 9 };
  const match = RANGE_PATTERN.exec(value);
  if (!match || (!match[1] && !match[2])) return { kind: "all" };
  const from = match[1] ? parseInt(match[1], 10) : null;
  const to = match[2] ? parseInt(match[2], 10) : null;
  // Written by hand into the address the wrong way round, it is still the span meant.
  if (from !== null && to !== null && from > to) return { kind: "range", from: to, to: from };
  return { kind: "range", from, to };
}

/**
 * The `year` value for a span from `from` to `to`, both included — null when neither end is given.
 * **A span typed backwards is put the right way round**, not refused, and a span of one year is
 * that year, so the rail marks it as the plain click would have.
 */
export function yearRangeValue(from: number | null, to: number | null): string | null {
  if (from === null && to === null) return null;
  if (from !== null && to !== null) {
    const [lo, hi] = from <= to ? [from, to] : [to, from];
    return lo === hi ? String(lo) : `${lo}-${hi}`;
  }
  return `${from ?? ""}-${to ?? ""}`;
}

/** Whether a thing of year `year` (null: it has none) is inside what `value` selects. **No year
 *  is outside every span**: it is selected on its own or not at all. Numbers say nothing of years —
 *  a screen filtering its own rows asks {@link railSelects}. */
export function yearSelects(value: string | null | undefined, year: number | null): boolean {
  const selection = readYearSelection(value);
  switch (selection.kind) {
    case "all":
    case "numbers":
      return true;
    case "none":
      return year === null;
    case "year":
      return year === selection.year;
    case "range":
      return (
        year !== null &&
        (selection.from === null || year >= selection.from) &&
        (selection.to === null || year <= selection.to)
      );
  }
}

/** Whether a stamp is inside what the rail's `value` selects, by its year or by its catalogue
 *  number (`key`, the sort key) — whichever of the two the value names. */
export function railSelects(
  value: string | null | undefined,
  stamp: { year: number | null; key: string | null }
): boolean {
  const selection = readYearSelection(value);
  return selection.kind === "numbers"
    ? numberSelects(selection.numbers, stamp.key)
    : yearSelects(value, stamp.year);
}

/** The one year `value` selects, or null when it selects every year, no year or a span — what a
 *  new issue's year is pre-filled from. */
export function singleYear(value: string | null | undefined): number | null {
  const selection = readYearSelection(value);
  return selection.kind === "year" ? selection.year : null;
}

/**
 * The year rail's rows gathered into calendar decades (#2553): each decade its first year, the sum
 * of its years' counts and the years themselves in the order given. **Only years that have items
 * make a decade**, so a decade with none is not drawn, and the *No year* bucket stays outside every
 * decade, as it stays outside every span.
 */
export function groupYearsByDecade<T extends { year: number | null; count: number }>(
  facets: readonly T[]
): { decades: { start: number; count: number; years: T[] }[]; noYear: T | null } {
  const byStart = new Map<number, { start: number; count: number; years: T[] }>();
  let noYear: T | null = null;
  for (const facet of facets) {
    if (facet.year === null) {
      noYear = facet;
      continue;
    }
    const start = decadeOf(facet.year);
    let decade = byStart.get(start);
    if (!decade) {
      decade = { start, count: 0, years: [] };
      byStart.set(start, decade);
    }
    decade.count += facet.count;
    decade.years.push(facet);
  }
  return { decades: [...byStart.values()].sort((a, b) => a.start - b.start), noYear };
}

/** Whether `selection` is the decade starting at `start`, whole — *1970–1979*, however spelled. */
export function selectsWholeDecade(selection: YearSelection, start: number): boolean {
  return selection.kind === "range" && selection.from === start && selection.to === start + 9;
}

/** Whether any year of the decade starting at `start` is inside `selection`. */
export function selectionTouchesDecade(selection: YearSelection, start: number): boolean {
  if (selection.kind === "year") return decadeOf(selection.year) === start;
  if (selection.kind !== "range") return false;
  return (
    (selection.from === null || selection.from <= start + 9) &&
    (selection.to === null || selection.to >= start)
  );
}

/**
 * Where a Shift-click on a decade's name stretches a span from `anchor` to (#2553): the decade's
 * **near end** — its first year from below, its last from above. Null with the anchor inside the
 * decade, which has no near end; the click then selects the decade whole.
 */
export function decadeStretchEnd(anchor: number, start: number): number | null {
  if (anchor < start) return start;
  if (anchor > start + 9) return start + 9;
  return null;
}

/** A span as it is written for the collector: *1945–1960*, *1945 onwards*, *up to 1918*. */
export function yearRangeLabel(from: number | null, to: number | null): string {
  if (from !== null && to !== null) return `${from}–${to}`;
  if (from !== null) return `${from} onwards`;
  return `Up to ${to}`;
}

/**
 * A list filter's `year` value as the domain reads it: one year, the no-year bucket, or an
 * inclusive span — a decade (#1401) or a range (#2258), either end of it possibly open — or the
 * catalogue numbers it names instead (#3822), or nothing. **The one parser** every route reads its year with, so the rows, their count, the rail
 * and the holdings bar cannot come to read a span differently.
 */
export function readYearFilter(
  value: string | null | undefined
): { year?: number | "none"; yearFrom?: number; yearTo?: number; numbers?: NumberSelection } {
  const selection = readYearSelection(value);
  switch (selection.kind) {
    case "all":
      return {};
    case "none":
      return { year: "none" };
    case "year":
      return { year: selection.year };
    case "numbers":
      // The years named beside them first, so nothing there can take the numbers' place.
      return { ...readYearFilter(yearsBesideNumbers(value ?? "")), numbers: selection.numbers };
    case "range":
      return {
        ...(selection.from !== null ? { yearFrom: selection.from } : {}),
        ...(selection.to !== null ? { yearTo: selection.to } : {}),
      };
  }
}

/** A selection as the screen holds it: `null` on either half is "not narrowed by this". */
export interface AreaYearFilter {
  /** Area id, or null for every area. */
  areaId: string | null;
  /** A year, a span of them, `"none"` (no year) or catalogue numbers — see
   *  {@link readYearSelection} — or null for everything. */
  year: string | null;
}

export interface AreaYearSources {
  /** The `areaId` parameter as the URL states it, or null when it states nothing. */
  urlAreaId: string | null;
  /** The `year` parameter as the URL states it, or null when it states nothing. */
  urlYear: string | null;
  storedAreaId: string | null;
  storedYear: string | null;
  /**
   * Every area the collection has, when the caller has the tree to hand.
   *
   * An area id names something that either exists or does not, and a list screen is handed the
   * whole tree as a server-rendered prop — so an id outside it can be recognised as naming nothing,
   * and is dropped rather than passed to the query. Otherwise a link to an area that has since been
   * deleted, or a deleted area still sitting in the remembered choice, pins every list to an empty
   * result with no control on screen showing why: the rail cannot mark a row that is not there.
   *
   * **The year is deliberately not treated this way.** Its facets arrive asynchronously and are
   * themselves narrowed by the area in force, so an empty list of years is *nothing here right now*
   * rather than *this year does not exist* — dropping the year on it would silently widen the list
   * the moment an area selection emptied the facets, and again on every load before they arrive.
   */
  knownAreaIds?: ReadonlySet<string> | null;
}

/**
 * The selection actually in force: the URL where it names a value, the remembered choice otherwise,
 * with an area nothing can match dropped.
 */
export function resolveAreaYearFilter({
  urlAreaId,
  urlYear,
  storedAreaId,
  storedYear,
  knownAreaIds,
}: AreaYearSources): AreaYearFilter {
  const areaChoice =
    urlAreaId !== null ? (urlAreaId === ALL_SENTINEL ? null : urlAreaId) : storedAreaId;
  const areaId =
    areaChoice !== null && knownAreaIds != null && !knownAreaIds.has(areaChoice) ? null : areaChoice;
  const year = urlYear !== null ? (urlYear === ALL_SENTINEL ? null : urlYear) : storedYear;
  return { areaId, year: year || null };
}

/**
 * Whether anything has been said about this selection at all — by the address bar, or by whatever
 * is in force on screen.
 *
 * **A list nobody has narrowed, at an address that says nothing, is left entirely alone**: there is
 * nothing to record, and writing anyway would put a filter in the address of every list the
 * collector merely opened, and a row in the memory for a choice they never made.
 *
 * It is the guard on *both* mirrors, which is not a coincidence — a screen that has been told
 * nothing has nothing to tell either place.
 */
function statedAreaYear(
  selection: AreaYearFilter,
  urlAreaId: string | null,
  urlYear: string | null
): boolean {
  const inForce = selection.areaId !== null || selection.year !== null;
  const urlSpeaks = urlAreaId !== null || urlYear !== null;
  return inForce || urlSpeaks;
}

/**
 * What the address bar has to be changed to say, or null when it needs no change.
 *
 * Once anything has been said, **both halves are stated**, including one that is "all". The pair is
 * one selection: naming only the year would leave the area to fall back to memory on the next load,
 * which is the divergence this whole module exists to close.
 *
 * It answers a **retirement** as well as a restore, for the same reason and with the same write: an
 * area id the collection no longer has is dropped from the selection, and the parameter that named
 * it has to go with it, or the address would keep offering a filter the screen has already left —
 * which is what makes the guard above *stated*, not merely *in force*.
 */
export function areaYearUrlUpdates(
  selection: AreaYearFilter,
  urlAreaId: string | null,
  urlYear: string | null
): Record<string, string> | null {
  if (!statedAreaYear(selection, urlAreaId, urlYear)) return null;
  const areaId = selection.areaId ?? ALL_SENTINEL;
  const year = selection.year ?? ALL_SENTINEL;
  if (urlAreaId === areaId && urlYear === year) return null;
  return { [AREA_FILTER_PARAM]: areaId, [YEAR_FILTER_PARAM]: year };
}

/**
 * Whether the selection may be written to the remembered choice.
 *
 * **A screen that has been told nothing must not overwrite what another screen remembered.** The
 * memory is read through `useSyncExternalStore` with an empty server snapshot (the house rule for a
 * client preference on a server-rendered screen), so the first render of a freshly loaded list sees
 * *no* remembered filter whether or not one exists — and a mirror that wrote on that render would
 * erase the collector's filter on every reload, which is the reset #844 reports and the reason the
 * URL was not the only thing missing.
 *
 * An explicit `all` still counts as something said: that is how a filter is switched off, and the
 * memory has to hear it or it would hand the filter straight back.
 */
export function shouldRememberAreaYear(
  selection: AreaYearFilter,
  urlAreaId: string | null,
  urlYear: string | null
): boolean {
  return statedAreaYear(selection, urlAreaId, urlYear);
}

/**
 * **Whose memory** an area/year selection is (#1659). The main lists share one — that is #143's
 * point, a country carried from Copies to Issues — and the stamp picker has another, shared by every
 * place it opens (identification, lots, trades), as its expanded tree is (#1616). Sharing one memory
 * between the two made each task undo the other: narrowing the picker for a card re-narrowed the
 * Issues list the next time it opened, and the other way round.
 *
 * The lists keep the key they always had, so no list changes on the day this lands, and the picker's
 * key is new, so the picker starts from no facet.
 */
export type AreaYearMemory = "lists" | "stamp-picker";

/** The localStorage key holding one memory's selection for one collection. */
export function areaYearMemoryKey(collectionId: string, memory: AreaYearMemory): string {
  return memory === "lists"
    ? `stamporama:list-filters:${collectionId}`
    : `stamporama:stamp-picker-filters:${collectionId}`;
}
