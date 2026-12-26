import "server-only";
import { collectionDb } from "./db-handles";
import { getAlbum, makeOwedTitlePages } from "./albums";
import { readCollectionAreas } from "./areas";
import { buildAreaVendorMaps } from "./area-vendor";
import { loadIssuePrefixMap } from "./issue-prefix";
import {
  appendAlbumChapters,
  areasWithIssues,
  chapterAreaPrefix,
  chapterTitle,
  loadAlbumChapters,
  loadChapterEntries,
} from "./album-chapters";
import {
  AlbumChapterError,
  chapterName,
  chapterOfArea,
  chapterOrder,
  chapterParentMap,
  chapterYearSpan,
  mergedChapterEntryOrder,
  splitChapterAreas,
  ALBUM_OWN_CHAPTER,
  type AlbumChapterDef,
  type AlbumChapterView,
  type AlbumChaptersView,
} from "./album-chapter-rules";
import { NotFoundError } from "./platform/not-found";

export type { AlbumChapterView, AlbumChaptersView };

// The album's chapters as the collector reads and changes them (#3262): the **Chapters…** dialog's
// read and its four gestures — reorder, merge, split, *No title page* — plus the one that gives
// entries outside every chapter a chapter of their own.
//
// **No gesture here files an entry in a chapter.** An entry's chapter is derived from the area its
// issue is filed in (`album-chapter-rules.ts`), so these write chapter rows — and a merge, besides,
// the order of the merged chapter's entries, which is what *a merged chapter orders by year* asks. A
// printed card is never touched: what a change to the chapters moves is reported against paper like
// any other change (ADR-0047).
//
// **A title page is made once and is then the collector's.** Merging and splitting change what a
// chapter *is*, so the title pages of the chapters involved that are not on a card are made again
// for what they have become; one on a card stays as printed and stays in the album.

/** The album's chapters, each with what it holds. Null when the album is not the owner's. */
export async function getAlbumChapters(
  ownerId: string,
  collectionId: string,
  albumId: string
): Promise<AlbumChaptersView | null> {
  const album = await getAlbum(ownerId, collectionId, albumId);
  if (!album) return null;
  const [chapters, areas, issuePrefixes, entries, withIssues, titlePages] = await Promise.all([
    loadAlbumChapters(collectionId, albumId),
    readCollectionAreas(collectionId),
    loadIssuePrefixMap(collectionId),
    loadChapterEntries(collectionId, albumId),
    areasWithIssues(collectionId),
    collectionDb(collectionId).albumFreePage.findMany({
      where: { albumId, chapterId: { not: null } },
      select: { chapterId: true, printedPageId: true },
    }),
  ]);
  const maps = buildAreaVendorMaps(areas, issuePrefixes);
  const parentOf = chapterParentMap(areas);
  const nameOf = (id: string) => areas.find((a) => a.id === id)?.name ?? "";

  const view = (
    chapter: AlbumChapterDef,
    held: readonly { year: number | null }[],
    taken: ReadonlySet<string>
  ): AlbumChapterView => ({
    id: chapter.id,
    areaIds: [...chapter.areaIds],
    name: chapterName(chapter.areaIds.map(nameOf)),
    title: chapterTitle(areas, chapter.areaIds, album.language),
    prefix: chapterAreaPrefix(chapter.areaIds, parentOf, maps)?.prefix ?? null,
    titlePage: chapter.titlePage,
    titlePageOnCard: titlePages.some((p) => p.chapterId === chapter.id && p.printedPageId !== null),
    entries: held.length,
    years: chapterYearSpan(held.map((e) => e.year)),
    splitInto: splitChapterAreas(chapter, areas, withIssues, taken)?.length ?? null,
  });

  if (chapters.length === 0) {
    const own: AlbumChapterDef = {
      id: ALBUM_OWN_CHAPTER,
      areaIds: [album.collectionAreaId],
      titlePage: false,
    };
    return {
      explicit: false,
      chapters: [view(own, entries, new Set())],
      outside: 0,
      entryChapters: Object.fromEntries(entries.map((e) => [e.id, ALBUM_OWN_CHAPTER])),
    };
  }

  const chapterOf = new Map(
    entries.map((e) => [e.id, chapterOfArea(chapters, e.areaId, parentOf) ?? ALBUM_OWN_CHAPTER])
  );
  return {
    explicit: true,
    chapters: chapters.map((chapter) =>
      view(
        chapter,
        entries.filter((e) => chapterOf.get(e.id) === chapter.id),
        new Set(chapters.filter((c) => c.id !== chapter.id).flatMap((c) => c.areaIds))
      )
    ),
    outside: entries.filter((e) => chapterOf.get(e.id) === ALBUM_OWN_CHAPTER).length,
    entryChapters: Object.fromEntries(chapterOf),
  };
}

/** The album, authorized, with its chapters as they stand. */
async function ownedChapters(ownerId: string, collectionId: string, albumId: string) {
  const album = await getAlbum(ownerId, collectionId, albumId);
  if (!album) throw new NotFoundError("Album not found.");
  return { album, chapters: await loadAlbumChapters(collectionId, albumId) };
}

/** Store the order the collector dragged the chapters into. A title page is anchored to its chapter,
 *  so it goes where the chapter goes. */
export async function reorderAlbumChapters(
  ownerId: string,
  collectionId: string,
  albumId: string,
  orderedIds: readonly string[]
): Promise<void> {
  const { chapters } = await ownedChapters(ownerId, collectionId, albumId);
  const order = chapterOrder(
    chapters.map((c) => c.id),
    orderedIds
  );
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const [i, id] of order.entries()) {
      await tx.albumChapter.update({ where: { id }, data: { sortOrder: i } });
    }
  });
}

/**
 * **Merge** chapters into one, in the place of the first of them. The merged chapter holds every
 * area of the chapters it was made of, and its entries are put in **catalog order** — by year, as an
 * album reads before anybody reorders it (`mergedChapterEntryOrder`) — among the places they already
 * hold, so no entry of another chapter moves. From there the order is the collector's again.
 *
 * Its title page is made again for what it has become; the title pages of the chapters merged away
 * go with them. **One on a printed card stays**, in the merged chapter and ahead of the new one: a
 * card in the binder is not taken out of the album by a change to its chapters.
 */
export async function mergeAlbumChapters(
  ownerId: string,
  collectionId: string,
  albumId: string,
  chapterIds: readonly string[]
): Promise<void> {
  const { chapters } = await ownedChapters(ownerId, collectionId, albumId);
  const asked = new Set(chapterIds);
  const merged = chapters.filter((c) => asked.has(c.id));
  if (merged.length !== asked.size) throw new AlbumChapterError("That chapter is not in this album.");
  if (merged.length < 2) throw new AlbumChapterError("Pick at least two chapters to merge.");
  const [into, ...rest] = merged;
  const areaIds = [...new Set(merged.flatMap((c) => c.areaIds))];

  const [areas, entries] = await Promise.all([
    readCollectionAreas(collectionId),
    loadChapterEntries(collectionId, albumId),
  ]);
  const parentOf = chapterParentMap(areas);
  const order = mergedChapterEntryOrder(entries, (entry) => {
    const chapterId = chapterOfArea(chapters, entry.areaId, parentOf);
    return chapterId !== null && asked.has(chapterId);
  });

  await collectionDb(collectionId).$transaction(async (tx) => {
    const ids = merged.map((c) => c.id);
    await tx.albumFreePage.deleteMany({ where: { chapterId: { in: ids }, printedPageId: null } });
    await tx.albumFreePage.updateMany({ where: { chapterId: { in: ids } }, data: { chapterId: into.id } });
    await tx.albumChapter.deleteMany({ where: { id: { in: rest.map((c) => c.id) } } });
    await tx.albumChapterArea.deleteMany({ where: { chapterId: into.id } });
    await tx.albumChapterArea.createMany({
      data: areaIds.map((collectionAreaId, i) => ({ chapterId: into.id, collectionAreaId, sortOrder: i })),
    });
    // The merged chapter has a title page if any of the chapters it was made of had one.
    await tx.albumChapter.update({
      where: { id: into.id },
      data: { titlePage: merged.some((c) => c.titlePage) },
    });
    // Only the rows whose place changed are written.
    const placeOf = new Map(entries.map((entry, i) => [entry.id, { at: i, sortOrder: entry.sortOrder }]));
    const places = entries.map((entry) => entry.sortOrder);
    for (const [i, id] of order.entries()) {
      if (placeOf.get(id)?.at === i) continue;
      await tx.albumEntry.update({ where: { id }, data: { sortOrder: places[i] } });
    }
  });
  await makeOwedTitlePages(collectionId, albumId, new Set([into.id]));
}

/**
 * **Split** a chapter: a merged one back into its areas, a chapter of one area into the areas
 * directly under it (`splitChapterAreas`). The chapter itself stays where it is and the new ones
 * follow it. Splitting the one chapter of an album that has no chapter rows gives it its first —
 * from then on it is planned by chapters.
 *
 * A chapter that stays what it was — *Ukraine*, with its local posts now chapters of their own —
 * keeps its title page; one that became something else has its made again, unless it is on a card.
 */
export async function splitAlbumChapter(
  ownerId: string,
  collectionId: string,
  albumId: string,
  chapterId: string
): Promise<void> {
  const { album, chapters } = await ownedChapters(ownerId, collectionId, albumId);
  const [areas, withIssues] = await Promise.all([
    readCollectionAreas(collectionId),
    areasWithIssues(collectionId),
  ]);
  const nothing = "There is no area under this chapter's to split it into.";

  if (chapters.length === 0) {
    if (chapterId !== ALBUM_OWN_CHAPTER) throw new AlbumChapterError("That chapter is not in this album.");
    const groups = splitChapterAreas({ areaIds: [album.collectionAreaId] }, areas, withIssues, new Set());
    if (!groups) throw new AlbumChapterError(nothing);
    await collectionDb(collectionId).$transaction((tx) => appendAlbumChapters(tx, albumId, groups));
    await makeOwedTitlePages(collectionId, albumId);
    return;
  }

  const at = chapters.findIndex((c) => c.id === chapterId);
  const chapter = chapters[at];
  if (!chapter) throw new AlbumChapterError("That chapter is not in this album.");
  const taken = new Set(chapters.filter((c) => c.id !== chapterId).flatMap((c) => c.areaIds));
  const groups = splitChapterAreas(chapter, areas, withIssues, taken);
  if (!groups) throw new AlbumChapterError(nothing);
  const [kept, ...added] = groups;
  const same = kept.length === chapter.areaIds.length && kept.every((id) => chapter.areaIds.includes(id));

  await collectionDb(collectionId).$transaction(async (tx) => {
    if (!same) {
      await tx.albumChapterArea.deleteMany({ where: { chapterId } });
      await tx.albumChapterArea.createMany({
        data: kept.map((collectionAreaId, i) => ({ chapterId, collectionAreaId, sortOrder: i })),
      });
      await tx.albumFreePage.deleteMany({ where: { chapterId, printedPageId: null } });
    }
    const newIds = await appendAlbumChapters(tx, albumId, added);
    if (!chapter.titlePage) {
      await tx.albumChapter.updateMany({ where: { id: { in: newIds } }, data: { titlePage: false } });
    }
    const order = [
      ...chapters.slice(0, at + 1).map((c) => c.id),
      ...newIds,
      ...chapters.slice(at + 1).map((c) => c.id),
    ];
    for (const [i, id] of order.entries()) {
      await tx.albumChapter.update({ where: { id }, data: { sortOrder: i } });
    }
  });
  await makeOwedTitlePages(collectionId, albumId, same ? new Set() : new Set([chapterId]));
}

/**
 * A chapter's **title page**, on or off. Off is *No title page*: the page is kept, not planned, so
 * switching it back on brings back what the collector made of it. On makes one for a chapter that
 * has none.
 *
 * Refused while the page is on a printed card — the card would then be a sheet in the binder that
 * the album no longer accounts for.
 */
export async function setAlbumChapterTitlePage(
  ownerId: string,
  collectionId: string,
  albumId: string,
  chapterId: string,
  titlePage: boolean
): Promise<void> {
  const { chapters } = await ownedChapters(ownerId, collectionId, albumId);
  if (!chapters.some((c) => c.id === chapterId)) {
    throw new AlbumChapterError("That chapter is not in this album.");
  }
  if (!titlePage) {
    const onCard = await collectionDb(collectionId).albumFreePage.count({
      where: { chapterId, printedPageId: { not: null } },
    });
    if (onCard > 0) {
      throw new AlbumChapterError(
        "This chapter's title page is on a printed card, so it stays in the album. Take the card " +
          "back from Printed cards first."
      );
    }
  }
  await collectionDb(collectionId).albumChapter.update({
    where: { id: chapterId },
    data: { titlePage },
  });
  if (titlePage) await makeOwedTitlePages(collectionId, albumId);
}

/**
 * **Remove** a chapter. Nothing leaves the album: the chapter's entries are then in no chapter, and
 * print after the last one — a sheet under its stamps' shared prefix, else the album's own — until
 * they are given chapters again (`addChaptersForOutsideEntries`). Removing the last chapter makes the album one chapter of its own
 * area again, planned as an album always was.
 *
 * Its title page goes with it; refused while that page is on a printed card, for the reason *No title
 * page* is.
 */
export async function removeAlbumChapter(
  ownerId: string,
  collectionId: string,
  albumId: string,
  chapterId: string
): Promise<void> {
  const { chapters } = await ownedChapters(ownerId, collectionId, albumId);
  if (!chapters.some((c) => c.id === chapterId)) {
    throw new AlbumChapterError("That chapter is not in this album.");
  }
  const onCard = await collectionDb(collectionId).albumFreePage.count({
    where: { chapterId, printedPageId: { not: null } },
  });
  if (onCard > 0) {
    throw new AlbumChapterError(
      "This chapter's title page is on a printed card, so the chapter stays. Take the card back " +
        "from Printed cards first."
    );
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    await tx.albumFreePage.deleteMany({ where: { chapterId } });
    await tx.albumChapter.delete({ where: { id: chapterId } });
  });
}

/**
 * Give the entries **no chapter holds** chapters of their own: one per area such an entry is filed
 * in, after the chapters the album has. What a goal that gained a line, or a checklist added by
 * hand from elsewhere, leaves behind the last chapter — merged from there like any other.
 *
 * Returns how many chapters were added.
 */
export async function addChaptersForOutsideEntries(
  ownerId: string,
  collectionId: string,
  albumId: string
): Promise<number> {
  const { chapters } = await ownedChapters(ownerId, collectionId, albumId);
  if (chapters.length === 0) return 0;
  const [areas, entries] = await Promise.all([
    readCollectionAreas(collectionId),
    loadChapterEntries(collectionId, albumId),
  ]);
  const parentOf = chapterParentMap(areas);
  const areaIds: string[] = [];
  for (const entry of entries) {
    if (entry.areaId === null || areaIds.includes(entry.areaId)) continue;
    if (chapterOfArea(chapters, entry.areaId, parentOf) === null) areaIds.push(entry.areaId);
  }
  if (areaIds.length === 0) return 0;
  await collectionDb(collectionId).$transaction((tx) =>
    appendAlbumChapters(
      tx,
      albumId,
      areaIds.map((id) => [id]),
      chapters.length
    )
  );
  await makeOwedTitlePages(collectionId, albumId);
  return areaIds.length;
}
