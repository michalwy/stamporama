import "server-only";
import type { DbTransaction } from "./db";
import { collectionDb, type CollectionDb } from "./db-handles";
import { readCollectionAreas, type CollectionAreaData } from "./areas";
import { areaOwnTitleName, buildAreaVendorMaps, type AreaVendorMaps } from "./area-vendor";
import { loadIssuePrefixMap } from "./issue-prefix";
import type { ResolvedCatalogPrefix } from "./catalog-number";
import { normalizeLanguage } from "./languages";
import { albumFaceCovers, albumTextMetrics } from "./album-metrics";
import { albumCentredYMm } from "./album-free-page";
import { albumRoleFace, planAlbumPages, wrapAlbumFreeText, type AlbumRect } from "./album-layout";
import type { AlbumRenderPreset } from "./album-template-rules";
import { roundSizeMm } from "./stamp-size";
import {
  chapterName,
  chapterOfArea,
  chapterParentMap,
  chapterPrefixArea,
  chapterYearSpan,
  defaultChapterAreas,
  type AlbumChapterDef,
  type CatalogOrdered,
  type ChapterGoalLine,
} from "./album-chapter-rules";

// An album's chapters by area (#3262) — the Prisma side of `album-chapter-rules.ts`: the rows, the
// chapters a new album starts with, and the title page a chapter opens with.
//
// **Nothing here asks who is asking.** These are the reads and writes the album's own modules build
// on (`albums.ts`, `album-plan.ts`, `album-chapter-edits.ts`), each of which has resolved the album
// for its owner already. It imports none of them, so they can all import it.

/** A handle for the album's collection, or a transaction opened on one. */
type Db = CollectionDb | DbTransaction;

/**
 * An album's chapters, in the order it prints them. **Empty for an album that is one chapter of its
 * own area** — which is not a missing answer but the answer: nothing about such an album is planned
 * through chapters. A chapter left with no area (its areas deleted with their collection half-way)
 * covers nothing and is left out.
 */
export async function loadAlbumChapters(
  collectionId: string,
  albumId: string,
  db: Db = collectionDb(collectionId)
): Promise<AlbumChapterDef[]> {
  const rows = await db.albumChapter.findMany({
    where: { albumId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      titlePage: true,
      areas: {
        orderBy: [{ sortOrder: "asc" }, { collectionAreaId: "asc" }],
        select: { collectionAreaId: true },
      },
    },
  });
  return rows
    .map((row) => ({
      id: row.id,
      titlePage: row.titlePage,
      areaIds: row.areas.map((a) => a.collectionAreaId),
    }))
    .filter((chapter) => chapter.areaIds.length > 0);
}

/** The areas an issue is filed directly in — what tells a grouping area from one with material. */
export async function areasWithIssues(
  collectionId: string,
  db: Db = collectionDb(collectionId)
): Promise<Set<string>> {
  const rows = await db.issue.findMany({
    where: { collectionId },
    select: { collectionAreaId: true },
    distinct: ["collectionAreaId"],
  });
  return new Set(rows.map((row) => row.collectionAreaId));
}

/**
 * The chapters a new album on a goal starts with, one area each (`defaultChapterAreas`): a chapter
 * per line, a grouping line giving one per area directly under it.
 */
export async function goalChapterAreas(
  collectionId: string,
  lines: readonly ChapterGoalLine[],
  areas: readonly CollectionAreaData[]
): Promise<string[]> {
  return defaultChapterAreas(lines, areas, await areasWithIssues(collectionId));
}

/** Write an album's chapters after the ones it has: `groups` is the areas of each, in order. */
export async function appendAlbumChapters(
  db: Db,
  albumId: string,
  groups: readonly (readonly string[])[],
  firstSortOrder = 0
): Promise<string[]> {
  const ids: string[] = [];
  let sortOrder = firstSortOrder;
  for (const areaIds of groups) {
    if (areaIds.length === 0) continue;
    const created = await db.albumChapter.create({
      data: {
        albumId,
        sortOrder: sortOrder++,
        areas: { create: areaIds.map((collectionAreaId, i) => ({ collectionAreaId, sortOrder: i })) },
      },
      select: { id: true },
    });
    ids.push(created.id);
  }
  return ids;
}

/** The prefix a chapter's page ranges are written under, from the area tree alone: the prefix its
 *  own area — or the area a merged chapter's areas share — resolves for the vendor that leads its
 *  numbering. Null where the tree states none; the plan then falls back on the chapter's stamps. */
export function chapterAreaPrefix(
  areaIds: readonly string[],
  parentOf: ReadonlyMap<string, string | null>,
  maps: AreaVendorMaps
): ResolvedCatalogPrefix | null {
  const areaId = chapterPrefixArea(areaIds, parentOf);
  if (!areaId) return null;
  const vendorId = maps.primaryVendorByArea.get(areaId) ?? null;
  const own = vendorId ? maps.vendorMapFor(areaId, null).get(vendorId) : undefined;
  return own?.prefix ? { prefix: own.prefix, joined: own.prefixJoined } : null;
}

/**
 * A chapter's title where a screen names it: its areas' **title names in the album's language** — what
 * its title page is headed — a merged chapter's joined. An area with no title name in that language
 * falls back on its own name, as every album text does.
 */
export function chapterTitle(
  areas: CollectionAreaData[],
  areaIds: readonly string[],
  albumLanguage: string
): string {
  const language = normalizeLanguage(albumLanguage);
  return chapterName(
    areaIds.map(
      (id) => areaOwnTitleName(areas, id, language)?.trim() || areas.find((a) => a.id === id)?.name || ""
    )
  );
}

/** A chapter as *New album* shows it before the album exists: its area's name and its prefix. */
export interface AlbumChapterPreview {
  areaId: string;
  name: string;
  prefix: string | null;
}

/**
 * The chapters an album on each of these goals would start with (#3262), for *New album* — one list
 * per goal, in the order given. The area tree and its prefixes are read once for all of them.
 */
export async function previewGoalChapters(
  collectionId: string,
  goals: readonly (readonly ChapterGoalLine[])[]
): Promise<AlbumChapterPreview[][]> {
  if (goals.length === 0) return [];
  const [areas, issuePrefixes, withIssues] = await Promise.all([
    readCollectionAreas(collectionId),
    loadIssuePrefixMap(collectionId),
    areasWithIssues(collectionId),
  ]);
  const maps = buildAreaVendorMaps(areas, issuePrefixes);
  const parentOf = chapterParentMap(areas);
  const nameOf = new Map(areas.map((a) => [a.id, a.name]));
  return goals.map((lines) =>
    defaultChapterAreas(lines, areas, withIssues).map((areaId) => ({
      areaId,
      name: nameOf.get(areaId) ?? "",
      prefix: chapterAreaPrefix([areaId], parentOf, maps)?.prefix ?? null,
    }))
  );
}

// ── The title page a chapter opens with ──────────────────────────────────────

/** The type a made title page is set in: the area's name large, in the year heading's face (the
 *  role `chapter`), and its years under it in the issue heading's — the two faces the editor's own
 *  *Add a heading* and *Add a text* start from (`ALBUM_FREE_TEXT_STARTS`). */
const TITLE_NAME_SIZE_PT = 28;
const TITLE_YEARS_SIZE_PT = 16;
/** Between the lines of a made title page. */
const TITLE_GAP_MM = 8;

/** What an album has to say about itself for a title page to be laid out on its paper. */
export type TitlePageAlbum = AlbumRenderPreset & {
  id: string;
  collectionId: string;
  name: string;
  language: string;
};

/** The area a bare page without stamps — no running head, year or footer — leaves for its content:
 *  what its texts are centred in. Asked of the layout, which is the one place a sheet is measured. */
function barePageContent(album: TitlePageAlbum): AlbumRect {
  const plan = planAlbumPages(
    [
      {
        key: "",
        heading: "",
        blocks: [
          {
            entryId: "title-page",
            kind: "page",
            heading: "",
            boxes: [],
            free: {
              printTitle: false,
              printChapter: false,
              printFooter: false,
              chapterHeading: "",
              elements: [],
            },
          },
        ],
      },
    ],
    album,
    album.name,
    albumTextMetrics
  );
  const [page] = plan.pages;
  if (page?.kind !== "live") throw new Error("A page without stamps did not plan as a sheet.");
  return page.content;
}

/** One text of a made title page, before it is given a place. */
interface TitleText {
  text: string;
  role: "chapter" | "heading";
  sizePt: number;
}

/**
 * The texts of a chapter's title page (#3262, the owner 2026-12-15): the **area's symbol**, its
 * **title name in the album's language**, and the **span of years** of what the chapter holds — the
 * shape of the collector's own title pages (#1429: a coat of arms, *Wolne Miasto Gdańsk*, *1920 –
 * 1939*).
 *
 * A merged chapter names each of its areas on a line of its own. **The symbol is left out where the
 * album's face cannot print it** — it is usually a flag emoji, which no face here carries, and a
 * title page made for the collector must not open with a missing-glyph box; a picture from the
 * library goes on the page in its place, by hand.
 */
function titlePageTexts(
  album: TitlePageAlbum,
  areas: CollectionAreaData[],
  areaIds: readonly string[],
  years: readonly (number | null)[]
): TitleText[] {
  const language = normalizeLanguage(album.language);
  const named = areaIds
    .map((id) => areas.find((a) => a.id === id))
    .filter((a): a is CollectionAreaData => !!a);
  const nameFace = albumRoleFace(album, "chapter").face;

  const texts: TitleText[] = [];
  const symbols = named
    .map((a) => a.symbol?.trim() ?? "")
    .filter((symbol) => symbol !== "" && albumFaceCovers(nameFace, symbol));
  if (named.length === 1 && symbols.length === 1) {
    texts.push({ text: symbols[0], role: "chapter", sizePt: TITLE_NAME_SIZE_PT });
  }
  const names = named
    .map((a) => areaOwnTitleName(areas, a.id, language)?.trim() ?? "")
    .filter((name) => name !== "");
  if (names.length > 0) {
    texts.push({ text: names.join("\n"), role: "chapter", sizePt: TITLE_NAME_SIZE_PT });
  }
  const span = chapterYearSpan(years);
  if (span) texts.push({ text: span, role: "heading", sizePt: TITLE_YEARS_SIZE_PT });
  return texts;
}

/**
 * **Make the title page of every chapter that is owed one** (#3262): a chapter whose *title page* is
 * on, that holds at least one entry, and that has no page anchored to it yet. Returns how many were
 * made.
 *
 * The page is an ordinary page without stamps (ADR-0058) anchored to the chapter instead of to an
 * entry, so it stays at the chapter's head through any reorder. Its texts are **written once**, here,
 * centred on the sheet — from then on they are the collector's, edited like any other page, and
 * nothing rewrites them: the span of years is the one the chapter had when the page was made.
 *
 * A chapter with no entry is owed none yet: a title page in front of nothing is a sheet nobody asked
 * for, and it would be made without its years.
 *
 * **A title page on a printed card is a title page**: the chapter has one, and gathering makes no
 * second. `remade` names the chapters a merge or a split has just turned into something else — for
 * those the card was printed for another chapter, so one is made beside it unless a live one is there.
 */
export async function ensureChapterTitlePages(
  album: TitlePageAlbum,
  db: Db = collectionDb(album.collectionId),
  remade: ReadonlySet<string> = new Set()
): Promise<number> {
  const chapters = (await loadAlbumChapters(album.collectionId, album.id, db)).filter((c) => c.titlePage);
  if (chapters.length === 0) return 0;
  const existing = await db.albumFreePage.findMany({
    where: { albumId: album.id, chapterId: { in: chapters.map((c) => c.id) } },
    select: { chapterId: true, printedPageId: true },
  });
  const has = new Set(existing.map((p) => p.chapterId));
  const hasLive = new Set(existing.filter((p) => p.printedPageId === null).map((p) => p.chapterId));
  const owed = chapters.filter((c) => !has.has(c.id) || (remade.has(c.id) && !hasLive.has(c.id)));
  if (owed.length === 0) return 0;

  const [areas, entries, allChapters] = await Promise.all([
    readCollectionAreas(album.collectionId),
    loadChapterEntries(album.collectionId, album.id, db),
    loadAlbumChapters(album.collectionId, album.id, db),
  ]);
  const parentOf = chapterParentMap(areas);
  const yearsOf = new Map<string, (number | null)[]>();
  for (const entry of entries) {
    const chapterId = chapterOfArea(allChapters, entry.areaId, parentOf);
    if (chapterId === null) continue;
    yearsOf.set(chapterId, [...(yearsOf.get(chapterId) ?? []), entry.year]);
  }

  let content: AlbumRect | null = null;
  let made = 0;
  for (const chapter of owed) {
    const years = yearsOf.get(chapter.id);
    if (!years) continue;
    content ??= barePageContent(album);
    const texts = titlePageTexts(album, areas, chapter.areaIds, years);
    const heights = texts.map((t) => {
      const face = albumRoleFace(album, t.role).face;
      const lines = wrapAlbumFreeText(t.text, content!.widthMm, face, t.sizePt, albumTextMetrics);
      return roundSizeMm(lines.length * albumTextMetrics.lineHeightMm(face, t.sizePt));
    });
    const totalMm = heights.reduce((sum, h) => sum + h, 0) + TITLE_GAP_MM * Math.max(0, texts.length - 1);
    let yMm = albumCentredYMm(content, totalMm);
    const elements = texts.map((t, i) => {
      const element = {
        kind: "text",
        sortOrder: i,
        xMm: content!.xMm,
        yMm,
        widthMm: content!.widthMm,
        text: t.text,
        role: t.role,
        sizePt: t.sizePt,
        align: "center",
      };
      yMm = roundSizeMm(yMm + heights[i] + TITLE_GAP_MM);
      return element;
    });
    await db.albumFreePage.create({
      data: {
        albumId: album.id,
        chapterId: chapter.id,
        anchorAlbumEntryId: null,
        side: "before",
        // After a card kept from the chapter this one was made of, where there is one.
        sortOrder: has.has(chapter.id) ? 1 : 0,
        elements: { create: elements },
      },
    });
    made += 1;
  }
  return made;
}

/** An entry as chapters read it: where its issue is filed, in which year, and where catalog order
 *  puts it. */
export interface ChapterEntry extends CatalogOrdered {
  id: string;
  areaId: string | null;
  /** Its place in the album's stored order. */
  sortOrder: number;
}

/**
 * An album's entries with the area each falls in: its issue's, or — for a checklist that spans
 * issues and so has none — the primary area of the first stamp it names. In the album's own order.
 */
export async function loadChapterEntries(
  collectionId: string,
  albumId: string,
  db: Db = collectionDb(collectionId)
): Promise<ChapterEntry[]> {
  const rows = await db.albumEntry.findMany({
    where: { albumId },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      sortOrder: true,
      checklistId: true,
      checklist: {
        select: {
          sortOrder: true,
          issue: { select: { collectionAreaId: true, year: true, primaryCatalogSortKey: true } },
        },
      },
    },
  });
  const spanning = rows.filter((row) => row.checklist.issue === null).map((row) => row.checklistId);
  const areaOfChecklist = await spanningChecklistAreas(collectionId, spanning, db);
  return rows.map((row) => ({
    id: row.id,
    sortOrder: row.sortOrder,
    areaId: row.checklist.issue?.collectionAreaId ?? areaOfChecklist.get(row.checklistId) ?? null,
    year: row.checklist.issue?.year ?? null,
    catalogSortKey: row.checklist.issue?.primaryCatalogSortKey ?? null,
    checklistSortOrder: row.checklist.sortOrder,
    checklistId: row.checklistId,
  }));
}

/**
 * The area of each checklist that spans issues: the primary area of the **first stamp it names**, in
 * the checklist's own order. Such a checklist has no issue to say where it is filed, and its first
 * stamp is what the collector reads it by. One query, and none for an album that has no such entry.
 */
export async function spanningChecklistAreas(
  collectionId: string,
  checklistIds: readonly string[],
  db: Db = collectionDb(collectionId)
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (checklistIds.length === 0) return out;
  const members = await db.checklistStamp.findMany({
    where: { checklistId: { in: [...checklistIds] } },
    orderBy: [{ sortOrder: "asc" }, { stampId: "asc" }],
    select: {
      checklistId: true,
      stamp: {
        select: {
          stampAreaLinks: { where: { isPrimary: true }, select: { collectionAreaId: true }, take: 1 },
        },
      },
    },
  });
  for (const member of members) {
    if (out.has(member.checklistId)) continue;
    const areaId = member.stamp.stampAreaLinks[0]?.collectionAreaId;
    if (areaId) out.set(member.checklistId, areaId);
  }
  return out;
}
