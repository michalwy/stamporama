// A collecting goal's formats (#3173; ADR-0087 amendment) — the pure rules. No Prisma, no I/O.
//
// **Formats are a second axis of a goal.** A goal is either *Any format* — one position per stamp,
// filled by a copy of any format, exactly as goals read before #3173 — or it lists **format rows**:
// each row is a position of its own for every stamp in scope, and holds one or more formats that
// count as the same, any one of which fills it (the owner, 2026-12-13: a horizontal **or** a vertical
// pair; a single **or** a margin copy). Two rows ask for every stamp twice.
//
// - A copy fills a row only when its format is **in** that row. A multiple is never split (ADR-0020):
//   a block of 4 fills neither the pair row nor the single row unless the collector puts Block of 4
//   in one of them.
// - **Inside one row copies are compared whatever their format**; copies of different rows never are.
//   Under *Any format* only copies of the same format are compared, as before.
// - A format sits in **at most one row** of a goal. A format with a piece kind (cover, piece) is never
//   on a row: a piece counts towards no stamp (#2383).
// - A scope line takes the goal's rows (*as the goal*) or names which of them apply to it; lines
//   that overlap add up, as the checklist kinds do (`collecting-goal-scope-rules.ts`).
//
// The single is the null format, as everywhere (ADR-0020).

/** A copy's format: a `StampFormat` id, or null for a single. */
export type FormatId = string | null;

/** One format row of a goal: a position of its own for every stamp, filled by any of its formats. */
export interface GoalFormatRow {
  id: string;
  /** The formats that fill the row, in the collector's order; null is a single. At least one. */
  formatIds: readonly FormatId[];
}

/**
 * A goal's formats: **null is *Any format*** — one position per stamp, in any format — and a list
 * is *In these formats*, the rows in the collector's order. An empty list has no positions.
 */
export type GoalFormats = readonly GoalFormatRow[] | null;

/**
 * The row a position is read in: a row's id, or **null for the one position of an *Any format*
 * goal**. Every reading of a position carries it, so a goal without rows reads exactly as before.
 */
export type FormatRowId = string | null;

/**
 * The row a copy of `formatId` fills in a goal: null under *Any format* (the one position), the
 * id of the row holding the format, or **undefined when the goal collects that format nowhere** —
 * such a copy answers no position of the goal.
 */
export function formatRowOf(formats: GoalFormats, formatId: FormatId): FormatRowId | undefined {
  if (formats === null) return null;
  for (const row of formats) if (row.formatIds.includes(formatId)) return row.id;
  return undefined;
}

/**
 * Whether two copies can be compared as to their format: **the same format under *Any format***
 * (a block is neither a better nor a worse single), **the same row** where the goal has rows. A
 * copy whose format no row holds is compared with nothing.
 */
export function sameFormatClass(formats: GoalFormats, a: FormatId, b: FormatId): boolean {
  if (formats === null) return a === b;
  const row = formatRowOf(formats, a);
  return row !== undefined && row === formatRowOf(formats, b);
}

/**
 * A key equal for exactly the formats {@link sameFormatClass} compares — the format under *Any
 * format*, the row with rows — or undefined for a format no row holds. For grouping copies.
 */
export function formatClassKey(formats: GoalFormats, formatId: FormatId): string | undefined {
  if (formats === null) return formatId === null ? "single" : `format:${formatId}`;
  const row = formatRowOf(formats, formatId);
  return row === undefined || row === null ? undefined : `row:${row}`;
}

/**
 * The rows a scope line asks for: under *Any format* the one position (`[null]`), whatever the line
 * says; otherwise the line's own choice, or every row of the goal when it has none (*as the goal*).
 * A row id the goal no longer has is dropped. In the goal's row order.
 */
export function lineFormatRows(
  formats: GoalFormats,
  lineRowIds: readonly string[] | null
): FormatRowId[] {
  if (formats === null) return [null];
  if (lineRowIds === null) return formats.map((row) => row.id);
  return formats.filter((row) => lineRowIds.includes(row.id)).map((row) => row.id);
}

/** The rows of a goal, in its order — `[null]` for *Any format*. */
export function goalFormatRowIds(formats: GoalFormats): FormatRowId[] {
  return formats === null ? [null] : formats.map((row) => row.id);
}

/** The key a position is filed under: the stamp alone under *Any format*, the stamp and the row
 *  otherwise. Stable, so a reading can be found again by stamp and row. */
export function positionKey(stampId: string, rowId: FormatRowId): string {
  return rowId === null ? stampId : `${stampId}~${rowId}`;
}

// ── Names ────────────────────────────────────────────────────────────────────

/** What a row's formats are called: a format's name, and `null` for the single. */
export type FormatNameOf = (formatId: FormatId) => string;

/** The name the single goes by: there is no format row for it (ADR-0020). */
export const SINGLE_FORMAT_NAME = "Single";

/** A row written out: its formats' names joined with "or" — *Horizontal pair or Vertical pair*. */
export function formatRowName(row: GoalFormatRow, nameOf: FormatNameOf): string {
  return row.formatIds.map((id) => nameOf(id)).join(" or ");
}

/**
 * A row's short name, for a chip or a tag: the words every one of its formats' names **ends with**
 * — *Pair* for *Horizontal pair* and *Vertical pair*, *Block of 4* for *Block of 4* and *Corner
 * block of 4* — and otherwise the first format's name (*Single* for *Single* and *Margin copy*).
 */
export function formatRowShortName(row: GoalFormatRow, nameOf: FormatNameOf): string {
  const names = row.formatIds.map((id) => nameOf(id).trim());
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  const words = names.map((name) => name.split(/\s+/));
  const shortest = Math.min(...words.map((w) => w.length));
  const common: string[] = [];
  for (let back = 1; back <= shortest; back += 1) {
    const word = words[0][words[0].length - back];
    if (!words.every((w) => w[w.length - back].toLowerCase() === word.toLowerCase())) break;
    common.unshift(word);
  }
  if (common.length === 0) return names[0];
  const short = common.join(" ");
  return short.charAt(0).toUpperCase() + short.slice(1);
}

// ── What an editor hands in ──────────────────────────────────────────────────

/** Why a goal's formats handed in cannot be stored. */
export class GoalFormatsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoalFormatsError";
  }
}

/**
 * A goal's rows as they are stored: each row's formats once, in the order given, at least one per
 * row; **a format in at most one row**; a format the collection does not have, or a piece format,
 * refused. `usable` is the collection's formats a row may hold (no piece kind) — the single is
 * always usable.
 */
export function normalizeFormatRows(
  rows: readonly { formatIds: readonly FormatId[] }[],
  usable: ReadonlySet<string>
): { formatIds: FormatId[] }[] {
  const seen = new Set<FormatId>();
  return rows.map((row) => {
    const formatIds: FormatId[] = [];
    for (const id of row.formatIds) {
      if (id !== null && !usable.has(id)) {
        throw new GoalFormatsError("A format row may hold only the collection's formats, and no piece.");
      }
      if (formatIds.includes(id)) continue;
      if (seen.has(id)) throw new GoalFormatsError("A format can be in one row of a goal only.");
      formatIds.push(id);
    }
    for (const id of formatIds) seen.add(id);
    if (formatIds.length === 0) throw new GoalFormatsError("Every format row needs at least one format.");
    return { formatIds };
  });
}
