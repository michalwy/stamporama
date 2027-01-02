/**
 * *Which catalogue numbers a list is narrowed to* (#3822) — the number half of the year rail: how a
 * stretch of numbers is spelled, what it means on the stored sort key, and how rows gather into
 * ranges of a hundred that open into tens. Pure, so the panel, the routes and the reads share it.
 *
 * **A number is the one the lists sort by**: `primaryCatalogSortKey` (ADR-0014), the number of the
 * primary catalogue of the stamp's own area. So several areas pool their numbers as they pool their
 * years, a numbering series (Michel's *Bl*, *P*, *D*) is a run of ranges of its own after the basic
 * numbers, `12a` goes with 12, and a row with no number — or none with a digit in it — is *No number*.
 */

/** The digits every stored key carries (`catalog-sort-key.ts`). A longer number keeps its first ten,
 *  which is also where the key itself sorts. */
const KEY_DIGITS = 10;
const LAST_NUMBER = 9_999_999_999;

/** What the two levels of the rail hold: a row of the closed column, and a row inside it. */
export const NUMBER_BLOCK_SIZE = 100;
export const NUMBER_PART_SIZE = 10;

/** Past this many numbers an issue's declared *first – last* is read as a slip, not as a span. */
const LONGEST_SPAN = 10_000;

/** A stretch of one series' numbers, both ends included and either one possibly open, or the rows
 *  that have no number. `series` is the lowercase letters the numbers lead with, `""` for the basic ones. */
export type NumberSpan = { kind: "span"; series: string; from: number | null; to: number | null };
export type NumberSelection = { kind: "none" } | NumberSpan;

const PREFIX = "no.";
const VALUE_PATTERN = /^no\.([a-z]*)(\d{0,10})(-(\d{0,10}))?$/;

/** The `year` value for the rows without a number. */
export const NO_NUMBER_VALUE = `${PREFIX}none`;

/**
 * A `year` value read as numbers, or null when it does not speak of numbers. Spelled `no.100-199`,
 * `no.bl1-99`, `no.100-`, `no.-199`, `no.100` or `no.none`, and carried in the rail's `year` value as
 * a span of years is (#2258): the two axes are one selection, so neither can narrow a list unseen.
 */
export function readNumberSelection(text: string | null | undefined): NumberSelection | null {
  const value = text?.split(BESIDE)[0];
  if (!value) return null;
  if (value === NO_NUMBER_VALUE) return { kind: "none" };
  const match = VALUE_PATTERN.exec(value);
  if (!match) return null;
  const from = match[2] ? Number(match[2]) : null;
  const to = match[3] === undefined ? from : match[4] ? Number(match[4]) : null;
  if (from === null && to === null) return null;
  const span = { kind: "span" as const, series: match[1] };
  // Written by hand the wrong way round, it is still the span meant.
  if (from !== null && to !== null && from > to) return { ...span, from: to, to: from };
  return { ...span, from, to };
}

/**
 * Years named **beside** numbers, as `no.100-199@1950s` — what the Copies list asks its routes with
 * when the collection structure screen has opened the year of a screen standing on numbers. The rail
 * itself never holds it: there the two are one choice.
 */
const BESIDE = "@";
export function numbersWithYears(numbers: string, years: string | null): string {
  return years ? `${numbers}${BESIDE}${years}` : numbers;
}
/** The years a value names beside its numbers, or null. */
export function yearsBesideNumbers(value: string): string | null {
  return value.split(BESIDE)[1] || null;
}

/** The `year` value for a stretch of numbers, or null with neither end given. A stretch typed
 *  backwards is put the right way round, and one of a single number is that number. */
export function numberRangeValue(series: string, from: number | null, to: number | null): string | null {
  if (from === null && to === null) return null;
  if (from !== null && to !== null) {
    const [lo, hi] = from <= to ? [from, to] : [to, from];
    return lo === hi ? `${PREFIX}${series}${lo}` : `${PREFIX}${series}${lo}-${hi}`;
  }
  return `${PREFIX}${series}${from ?? ""}-${to ?? ""}`;
}

const keyAt = (series: string, number: number) =>
  `${series}${String(number).padStart(KEY_DIGITS, "0")}`;

/**
 * A selection as a condition on the stored sort key — what a Prisma `where` takes as it stands.
 * The bounds are compared byte by byte, as the column is: `:` is the character after `9`, so it
 * closes a series without reaching the next one. A stretch from 1 takes a number 0 along, or the
 * rare stamp numbered so would be in no range at all.
 */
export function numberKeyWhere(selection: NumberSelection): { gte: string; lt: string } | null {
  if (selection.kind === "none") return null;
  const { series, from, to } = selection;
  const opensSeries = from === null || (from <= 1 && to !== from);
  return {
    gte: opensSeries ? `${series}0` : keyAt(series, from),
    lt: to === null || to >= LAST_NUMBER ? `${series}:` : keyAt(series, to + 1),
  };
}

/** Whether a row with sort key `key` (null: it has no number) is inside `selection`. */
export function numberSelects(selection: NumberSelection, key: string | null): boolean {
  const where = numberKeyWhere(selection);
  if (where === null || key === null) return where === null && key === null;
  return key >= where.gte && key < where.lt;
}

/** A number as the collector types it into From / To — `100`, `Bl 3`, `12a` — or null for anything
 *  else. The letters after the number are dropped: a variant goes with its number. */
export function parseTypedNumber(text: string): { series: string; number: number } | null {
  const match = /^\s*([A-Za-z]*)[\s.]*(\d{1,9})[A-Za-z]*\s*$/.exec(text);
  return match ? { series: match[1].toLowerCase(), number: Number(match[2]) } : null;
}

/** A series as catalogues print it: *P*, *D*, and *Bl* and *Zd*, which are not written in capitals. */
export function seriesLabel(series: string): string {
  if (series.length > 3 || series === "bl" || series === "zd")
    return series.charAt(0).toUpperCase() + series.slice(1);
  return series.toUpperCase();
}

/** One number as it is written for the collector: *100*, *Bl 3*. */
export function numberLabel(series: string, number: number): string {
  return series ? `${seriesLabel(series)} ${number}` : String(number);
}

/** A stretch as it is written for the collector: *100–199*, *Bl 1–99*, *100 onwards*, *Up to 99*. */
export function numberRangeLabel({ series, from, to }: Omit<NumberSpan, "kind">): string {
  if (from !== null && to !== null)
    return from === to ? numberLabel(series, from) : `${numberLabel(series, from)}–${to}`;
  if (from !== null) return `${numberLabel(series, from)} onwards`;
  return `Up to ${numberLabel(series, to ?? 0)}`;
}

// ── The ranges ───────────────────────────────────────────────────────────────

/** The numbers of the range of `size` that starts at `start`. The first one starts at 1. */
export function rangeOf(series: string, start: number, size: number): NumberSpan & { from: number; to: number } {
  return { kind: "span", series, from: Math.max(start, 1), to: start + size - 1 };
}

/** Whether `selection` is that range, whole, however it was spelled. */
export function selectsWholeNumberRange(
  selection: NumberSelection | null,
  range: NumberSpan & { from: number; to: number }
): boolean {
  return (
    selection?.kind === "span" &&
    selection.series === range.series &&
    (selection.from ?? 1) === range.from &&
    selection.to === range.to
  );
}

/** Whether any number of that range is inside `selection`. */
export function selectionTouchesNumberRange(
  selection: NumberSelection | null,
  range: NumberSpan & { from: number; to: number }
): boolean {
  return (
    selection?.kind === "span" &&
    selection.series === range.series &&
    (selection.from === null || selection.from <= range.to) &&
    (selection.to === null || selection.to >= range.from)
  );
}

/** Where a Shift-click on `range` stretches the selection from `anchor`: over both, whole. Null when
 *  they are of two series, which no stretch of numbers joins. */
export function stretchNumberRange(
  anchor: NumberSelection | null,
  range: NumberSpan & { from: number; to: number }
): string | null {
  if (anchor?.kind !== "span" || anchor.series !== range.series) return null;
  return numberRangeValue(
    range.series,
    anchor.from === null ? null : Math.min(anchor.from, range.from),
    anchor.to === null ? null : Math.max(anchor.to, range.to)
  );
}

// ── The counts ───────────────────────────────────────────────────────────────

/** Ten numbers of one series, `start` being the first of them (0, 10, 20…). */
export interface NumberPlace {
  series: string;
  start: number;
}

/** The ten a sort key falls in, or null for a row without a number. */
export function placeOfKey(key: string | null): NumberPlace | null {
  const match = key === null ? null : /^([a-z]*)(\d{10})/.exec(key);
  return match ? { series: match[1], start: Math.floor(Number(match[2]) / 10) * 10 } : null;
}

/** The last number of an issue's declared *first – last*, given the key of its first: null when it
 *  declares none, runs into another series, or runs backwards or too far to be one issue. */
export function spanEndOf(firstKey: string, lastKey: string | null): number | null {
  const first = /^([a-z]*)(\d{10})/.exec(firstKey);
  const last = lastKey === null ? null : /^([a-z]*)(\d{10})/.exec(lastKey);
  if (!first || !last || first[1] !== last[1]) return null;
  const length = Number(last[2]) - Number(first[2]);
  return length > 0 && length <= LONGEST_SPAN ? Number(last[2]) : null;
}

/** Every ten from the one `firstKey` falls in up to the one holding `end`. */
export function placesUpTo(firstKey: string, end: number): NumberPlace[] {
  const first = placeOfKey(firstKey);
  const places: NumberPlace[] = [];
  if (first)
    for (let start = first.start; start <= end; start += NUMBER_PART_SIZE)
      places.push({ series: first.series, start });
  return places;
}

/** How many rows a range holds, and how many of those a speaking collecting goal covers (#3169) —
 *  absent while no goal speaks. */
export interface NumberCount {
  count: number;
  goalCount?: number;
}
export interface NumberBlockFacet extends NumberPlace, NumberCount {
  parts: (NumberCount & { start: number })[];
}
export interface NumberFacets {
  blocks: NumberBlockFacet[];
  none: NumberCount | null;
}

/** One row of a list — or `count` rows alike — and every ten it reaches (`null`: no number). */
export interface NumberedRow {
  places: readonly (NumberPlace | null)[];
  count?: number;
  /** Of `count`, those inside a goal; left out everywhere while no goal speaks. */
  goalCount?: number;
}

/**
 * The rail's ranges over a list's rows, basic numbers first and then each series alphabetically.
 *
 * **Every count is what choosing that range lists.** A row reaching two ranges is therefore in both,
 * and once in the hundred that holds them, so a hundred can count fewer than its tens together.
 * With `whole` a row counts only where **all** of it falls — the listing workspace's rule, where a
 * set of copies is offered for a year only if every copy is of it (#2814).
 */
export function numberFacetsOf(rows: Iterable<NumberedRow>, { whole = false } = {}): NumberFacets {
  const tally = new Map<string, NumberPlace & NumberCount>();
  const add = (id: string, place: NumberPlace, row: NumberedRow) => {
    let entry = tally.get(id);
    if (!entry) tally.set(id, (entry = { ...place, count: 0 }));
    entry.count += row.count ?? 1;
    if (row.goalCount !== undefined) entry.goalCount = (entry.goalCount ?? 0) + row.goalCount;
  };
  for (const row of rows) {
    for (const size of [NUMBER_BLOCK_SIZE, NUMBER_PART_SIZE]) {
      const reached = new Map<string, NumberPlace>();
      for (const place of row.places) {
        const start = place ? Math.floor(place.start / size) * size : 0;
        reached.set(place ? `${size}:${place.series}:${start}` : `${size}:`, {
          series: place?.series ?? "",
          start,
        });
      }
      if (whole && reached.size > 1) continue;
      for (const [id, place] of reached) add(id, place, row);
    }
  }

  const blocks = new Map<string, NumberBlockFacet>();
  const noNumber = tally.get(`${NUMBER_BLOCK_SIZE}:`);
  for (const [id, { series, start, ...count }] of tally) {
    if (id.startsWith(`${NUMBER_BLOCK_SIZE}:`) && !id.endsWith(":"))
      blocks.set(`${series}:${start}`, { series, start, ...count, parts: [] });
  }
  for (const [id, { series, start, ...count }] of tally) {
    if (!id.startsWith(`${NUMBER_PART_SIZE}:`) || id.endsWith(":")) continue;
    const block = blocks.get(`${series}:${Math.floor(start / NUMBER_BLOCK_SIZE) * NUMBER_BLOCK_SIZE}`);
    block?.parts.push({ start, ...count });
  }
  const sorted = [...blocks.values()].sort((a, b) =>
    a.series === b.series ? a.start - b.start : a.series < b.series ? -1 : 1
  );
  for (const block of sorted) block.parts.sort((a, b) => a.start - b.start);
  return {
    blocks: sorted,
    none: noNumber
      ? { count: noNumber.count, ...(noNumber.goalCount !== undefined ? { goalCount: noNumber.goalCount } : {}) }
      : null,
  };
}

/** {@link numberFacetsOf} over rows of one sort key each, which is every list but the Issues one. */
export function numberFacetsOfKeys(rows: Iterable<{ key: string | null; count?: number; goalCount?: number }>): NumberFacets {
  const numbered: NumberedRow[] = [];
  for (const { key, ...row } of rows) numbered.push({ ...row, places: [placeOfKey(key)] });
  return numberFacetsOf(numbered);
}

/** The ranges kept under *Only areas and years in goals* (#3169): those with rows in a goal, and
 *  whatever is selected, which a filter never hides. */
export function numberFacetsInGoals(facets: NumberFacets, selection: NumberSelection | null): NumberFacets {
  const inGoal = (row: NumberCount) => (row.goalCount ?? 0) > 0;
  const keeps = (row: NumberCount, series: string, start: number, size: number) =>
    inGoal(row) || selectionTouchesNumberRange(selection, rangeOf(series, start, size));
  return {
    blocks: facets.blocks
      .filter((b) => keeps(b, b.series, b.start, NUMBER_BLOCK_SIZE))
      .map((b) => ({ ...b, parts: b.parts.filter((p) => keeps(p, b.series, p.start, NUMBER_PART_SIZE)) })),
    none: facets.none && (inGoal(facets.none) || selection?.kind === "none") ? facets.none : null,
  };
}
