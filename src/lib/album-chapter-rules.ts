// An album's **chapters by area** (#3262, ADR-0045 §8): what a chapter covers, which chapter an entry
// falls in, what a new album's chapters are, and what a sheet's page range is written under.
//
// **Pure.** No Prisma, no React. The plan, the Chapters dialog, the server writes and the unit tests
// read this one rule; `album-chapters.ts` is its Prisma side.
//
// ## A chapter is an area, and an entry's chapter is derived
//
// A chapter names one area, or several once chapters are merged, and holds every entry whose issue is
// in one of them or under one. **Nothing stores an entry's chapter**: it is the chapter naming the
// **deepest** area on the way up from the entry's own, so *Ukraine* and *Alexanderstadt* under it can
// be two chapters or one, and merging or splitting moves no row of any entry.
//
// ## An album with no chapter rows is one chapter of its own area
//
// Every album made before #3262 has none, and so does one made on an area or linked to a goal. It
// plans, names its sheets and prints exactly as it did: no function here changes anything for an
// empty list. An album made **on a goal** is given chapters when it is made (`defaultChapterAreas`).
//
// ## The word
//
// On screen a *chapter* is this — an area. The plan's own `AlbumChapterSpec` is older and is a **year
// group**: a run of entries sharing a year, which prints the year as its heading and starts a sheet.
// Years stay exactly that, inside a chapter, and start again in every chapter.

import { compareCatalogSortKeys } from "./catalog-sort-key";

/** An area as the chapter rules read the tree. */
export interface ChapterAreaNode {
  id: string;
  parentId: string | null;
}

/** One chapter of an album: the areas it is of, in the order they were put together. */
export interface AlbumChapterDef {
  id: string;
  areaIds: readonly string[];
  /** Whether the chapter opens with its title page. Off is the collector's *No title page*. */
  titlePage: boolean;
}

/** `id → parentId` of a list of areas. */
export function chapterParentMap(areas: readonly ChapterAreaNode[]): Map<string, string | null> {
  return new Map(areas.map((a) => [a.id, a.parentId]));
}

/** The area and every area above it, nearest first. Stops on a cycle rather than following it. */
export function areaLineage(
  areaId: string,
  parentOf: ReadonlyMap<string, string | null>
): string[] {
  const lineage: string[] = [];
  const seen = new Set<string>();
  let at: string | null = areaId;
  while (at !== null && !seen.has(at)) {
    seen.add(at);
    lineage.push(at);
    at = parentOf.get(at) ?? null;
  }
  return lineage;
}

/**
 * The chapter an area falls in: the one naming the **deepest** area on the way up from it. Null when
 * no chapter names any of them — an entry gathered from outside every chapter — and for an entry
 * with no area at all.
 *
 * An area named by two chapters belongs to the earlier one; the writes never store that.
 */
export function chapterOfArea(
  chapters: readonly AlbumChapterDef[],
  areaId: string | null,
  parentOf: ReadonlyMap<string, string | null>
): string | null {
  if (areaId === null || chapters.length === 0) return null;
  const byArea = new Map<string, string>();
  for (const chapter of chapters) {
    for (const id of chapter.areaIds) if (!byArea.has(id)) byArea.set(id, chapter.id);
  }
  for (const id of areaLineage(areaId, parentOf)) {
    const chapter = byArea.get(id);
    if (chapter !== undefined) return chapter;
  }
  return null;
}

/** Each entry's chapter, by entry id — {@link chapterOfArea} over the entry's own area. */
export function entryChapterIds(
  chapters: readonly AlbumChapterDef[],
  entries: readonly { id: string; areaId: string | null }[],
  parentOf: ReadonlyMap<string, string | null>
): Map<string, string | null> {
  const memo = new Map<string | null, string | null>();
  const out = new Map<string, string | null>();
  for (const entry of entries) {
    if (!memo.has(entry.areaId)) memo.set(entry.areaId, chapterOfArea(chapters, entry.areaId, parentOf));
    out.set(entry.id, memo.get(entry.areaId) ?? null);
  }
  return out;
}

/**
 * The entries in the order the album prints them: **chapter by chapter**, in the chapters' order, and
 * inside a chapter in the collector's own order — the order given. Entries no chapter holds come
 * last, together.
 *
 * Stable, and the identity for an album with no chapters: its entries print in the order they are
 * in, as they always have.
 */
export function entriesInChapterOrder<E extends { id: string }>(
  chapters: readonly AlbumChapterDef[],
  entries: readonly E[],
  chapterOf: ReadonlyMap<string, string | null>
): E[] {
  if (chapters.length === 0) return [...entries];
  const rank = new Map(chapters.map((c, i) => [c.id, i]));
  const rankOf = (entry: E) => {
    const chapter = chapterOf.get(entry.id) ?? null;
    return chapter === null ? chapters.length : (rank.get(chapter) ?? chapters.length);
  };
  return entries
    .map((entry, at) => ({ entry, at, rank: rankOf(entry) }))
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map((row) => row.entry);
}

/** A scope line of a goal, as far as chapters read it. */
export interface ChapterGoalLine {
  areaId: string;
  yearFrom: number | null;
  yearTo: number | null;
  except: boolean;
}

/**
 * The chapters a new album on a goal starts with, as one area each, in order (#3262, the owner
 * 2026-12-15: "to mogą być rozdziały").
 *
 * - **One chapter per line of the goal**, in the goal's own order.
 * - A line whose area has **no issues of its own** — a grouping area, *German Occupation WWII* — gives
 *   **one chapter per area directly under it**, in the tree's order. With nothing under it, it is a
 *   chapter itself.
 * - An area an *except* line removes for every year is no chapter: nothing could ever fall in it.
 * - An area two lines name (two spans of years on one area) is one chapter.
 *
 * `areas` is the collection's areas in the tree's sibling order; `areasWithIssues` the ids of the
 * areas an issue is filed directly in.
 */
export function defaultChapterAreas(
  lines: readonly ChapterGoalLine[],
  areas: readonly ChapterAreaNode[],
  areasWithIssues: ReadonlySet<string>
): string[] {
  const parentOf = chapterParentMap(areas);
  const childrenOf = new Map<string, string[]>();
  for (const area of areas) {
    if (area.parentId === null) continue;
    childrenOf.set(area.parentId, [...(childrenOf.get(area.parentId) ?? []), area.id]);
  }
  const removed = new Set(
    lines.filter((l) => l.except && l.yearFrom === null && l.yearTo === null).map((l) => l.areaId)
  );
  const isRemoved = (areaId: string) => areaLineage(areaId, parentOf).some((id) => removed.has(id));

  const out: string[] = [];
  const add = (areaId: string) => {
    if (!parentOf.has(areaId) || isRemoved(areaId) || out.includes(areaId)) return;
    out.push(areaId);
  };
  for (const line of lines) {
    if (line.except) continue;
    const children = childrenOf.get(line.areaId) ?? [];
    if (areasWithIssues.has(line.areaId) || children.length === 0) add(line.areaId);
    else for (const child of children) add(child);
  }
  return out;
}

/**
 * What splitting a chapter makes of it, as the areas of each resulting chapter in order — or null
 * when there is nothing to split it into.
 *
 * - A **merged** chapter splits back into one chapter per area.
 * - A chapter of **one area** splits into the areas directly under it, each a chapter of its own
 *   (*Ukraine* into its local posts). The area itself stays a chapter, first, while issues are filed
 *   directly in it; a grouping area gives way to what is under it.
 *
 * `taken` is the areas other chapters of the album already name — an area is in one chapter.
 */
export function splitChapterAreas(
  chapter: Pick<AlbumChapterDef, "areaIds">,
  areas: readonly ChapterAreaNode[],
  areasWithIssues: ReadonlySet<string>,
  taken: ReadonlySet<string>
): string[][] | null {
  if (chapter.areaIds.length > 1) return chapter.areaIds.map((id) => [id]);
  const [areaId] = chapter.areaIds;
  if (areaId === undefined) return null;
  const children = areas.filter((a) => a.parentId === areaId && !taken.has(a.id)).map((a) => a.id);
  if (children.length === 0) return null;
  const own = areasWithIssues.has(areaId) ? [[areaId]] : [];
  return [...own, ...children.map((id) => [id])];
}

/**
 * The area a chapter's page ranges are written under: the chapter's own area, or for a merged chapter
 * the **deepest area all of its areas are in** — *Poland* for *Second Republic* merged with *Postage
 * Due*. Null when they share none.
 */
export function chapterPrefixArea(
  areaIds: readonly string[],
  parentOf: ReadonlyMap<string, string | null>
): string | null {
  if (areaIds.length === 0) return null;
  const [first, ...rest] = areaIds.map((id) => areaLineage(id, parentOf));
  return first.find((id) => rest.every((lineage) => lineage.includes(id))) ?? null;
}

/**
 * The prefix one sheet's page range is written under, in an album that has chapters (#3262).
 *
 * The **chapter's** prefix — `DE-EL 1-16` in *Alsace*, `DE-LO 1-16` in *Lorraine*, two cards one prefix
 * for the whole album would both call `1-16`. A sheet whose numbered stamps **all carry one prefix of
 * their own** takes that one instead: `DE-UA-AL 1-12` for a sheet of Alexanderstadt in the chapter
 * *Ukraine*. A mixed sheet, and a sheet with a stamp that has no prefix, stays under the chapter's.
 *
 * `key` says when two prefixes are the same one.
 */
export function sheetPrefix<P>(
  chapterPrefix: P | null,
  stampPrefixes: readonly (P | null)[],
  key: (prefix: P) => string
): P | null {
  const [first] = stampPrefixes;
  if (first === undefined || first === null) return chapterPrefix;
  const same = stampPrefixes.every((p) => p !== null && key(p) === key(first));
  return same ? first : chapterPrefix;
}

/** The span of years a chapter's title page states: `1940–1944`, `1940` for one year, blank for a
 *  chapter with no year. An en dash, as the collector's own title pages write it. */
export function chapterYearSpan(years: readonly (number | null)[]): string {
  const known = years.filter((y): y is number => y !== null);
  if (known.length === 0) return "";
  const from = Math.min(...known);
  const to = Math.max(...known);
  return from === to ? String(from) : `${from}–${to}`;
}

/** A chapter's name where a screen lists it: its areas' names, a merged chapter's joined. */
export function chapterName(areaNames: readonly string[]): string {
  return areaNames.join(" + ");
}

/** What catalog order reads of an entry: its issue's year and catalog sort key, and its checklist's
 *  place among its issue's. */
export interface CatalogOrdered {
  year: number | null;
  catalogSortKey: string | null;
  checklistSortOrder: number;
  checklistId: string;
}

/**
 * **Catalog order** — the order an album reads in before the collector has said otherwise: by year,
 * then by the issue's catalog sort key (#181), then by the checklist's own order within its issue. A
 * yearless entry sorts last rather than first: an unknown year is not year zero.
 *
 * One comparator for what gathering appends and for what a merged chapter is put in, so *a merged
 * chapter orders by year, as an album does* is the same function and not a second reading of it.
 */
export function compareCatalogOrder(a: CatalogOrdered, b: CatalogOrdered): number {
  return (
    (a.year ?? Number.MAX_SAFE_INTEGER) - (b.year ?? Number.MAX_SAFE_INTEGER) ||
    compareCatalogSortKeys(a.catalogSortKey, b.catalogSortKey) ||
    a.checklistSortOrder - b.checklistSortOrder ||
    a.checklistId.localeCompare(b.checklistId)
  );
}

/**
 * The album's entry order after a **merge**: the merged chapter's entries put in catalog order among
 * the places they already hold, every other entry where it was. Two chapters gathered area by area —
 * or reordered by hand — would otherwise read *Alsace 1940, 1941, Lorraine 1940, 1941* inside one
 * chapter, which is two chapters without their title pages.
 *
 * `entries` is the album's entries in its stored order; returns their ids in the new one.
 */
export function mergedChapterEntryOrder<E extends CatalogOrdered & { id: string }>(
  entries: readonly E[],
  inMerged: (entry: E) => boolean
): string[] {
  const merged = entries.filter(inMerged).sort(compareCatalogOrder);
  let next = 0;
  return entries.map((entry) => (inMerged(entry) ? merged[next++].id : entry.id));
}

// ── The chapters as a screen reads them ──────────────────────────────────────
// Types only, here rather than beside the read that fills them (`album-chapter-edits.ts`, which is
// server-only) so the album's screen can name them.

/** The id the album's one chapter is known by while it has no chapter rows. */
export const ALBUM_OWN_CHAPTER = "";

/** One chapter as the album's screen shows it. */
export interface AlbumChapterView {
  /** The chapter's id — {@link ALBUM_OWN_CHAPTER} for the one chapter of an album with no rows. */
  id: string;
  areaIds: string[];
  /** Its areas' own names, a merged chapter's joined. */
  name: string;
  /** The same in the album's language — what its title page is headed. */
  title: string;
  /** The catalog prefix its sheets are named under, where the area tree states one. */
  prefix: string | null;
  titlePage: boolean;
  /** Its title page is on a printed card, so *No title page* is refused until the card is dealt with. */
  titlePageOnCard: boolean;
  entries: number;
  /** The span of years of what it holds: `1940–1944`. */
  years: string;
  /** How many chapters splitting makes of it, or null when there is nothing to split it into. */
  splitInto: number | null;
}

export interface AlbumChaptersView {
  /** False while the album has no chapter rows: it is one chapter of its own area, planned exactly
   *  as an album always was. */
  explicit: boolean;
  chapters: AlbumChapterView[];
  /** Entries no chapter holds — printed after the last chapter, under the album's own prefix. */
  outside: number;
  /** Each entry's chapter, by entry id; {@link ALBUM_OWN_CHAPTER} for one no chapter holds. */
  entryChapters: Record<string, string>;
}

/** The reasons a change to an album's chapters is refused. */
export class AlbumChapterError extends Error {}

/**
 * The order to store after the collector drags a chapter: the ids given, each a chapter of the album
 * and each once, with any chapter left out kept behind them in its old order. A list naming a chapter
 * that is not the album's is refused.
 */
export function chapterOrder(current: readonly string[], asked: readonly string[]): string[] {
  const known = new Set(current);
  const seen = new Set<string>();
  for (const id of asked) {
    if (!known.has(id)) throw new AlbumChapterError("That chapter is not in this album.");
    if (seen.has(id)) throw new AlbumChapterError("A chapter is listed twice.");
    seen.add(id);
  }
  return [...asked, ...current.filter((id) => !seen.has(id))];
}
