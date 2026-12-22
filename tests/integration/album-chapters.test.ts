import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { prisma } from "../../src/lib/db";
import {
  addAlbumEntry,
  createAlbum,
  deleteAlbumFreePage,
  gatherAlbumEntries,
  getAlbumEntries,
  getAlbumFreePages,
  getAlbumGoalChoices,
  linkAlbumToGoal,
  reorderAlbumEntries,
  updateAlbumFreePage,
} from "../../src/lib/albums";
import {
  addChaptersForOutsideEntries,
  getAlbumChapters,
  mergeAlbumChapters,
  removeAlbumChapter,
  reorderAlbumChapters,
  setAlbumChapterTitlePage,
  splitAlbumChapter,
} from "../../src/lib/album-chapter-edits";
import { ALBUM_OWN_CHAPTER, AlbumChapterError } from "../../src/lib/album-chapter-rules";
import { albumPlanOverview, planAlbum } from "../../src/lib/album-plan";
import { renderAlbumPdf } from "../../src/lib/album-pdf";
import { getAlbumPageSnapshots } from "../../src/lib/album-printed-pages";
import { getAlbumPrintedReport, markAlbumPagesPrinted } from "../../src/lib/album-printing";
import { DEFAULT_ALBUM_PRESET } from "../../src/lib/album-template-rules";
import { deleteCollectionArea } from "../../src/lib/areas";
import { createCollectingGoal } from "../../src/lib/collecting-goals";

// An album's chapters by area (#3262), on real rows.
//
// The fixture is the goal the issue was written for: *German occupations* — one line on a grouping
// area, five areas under it, two of them numbered from 1 in the same catalog. What is pinned is
// what only a whole album shows: that an album on that goal starts with five chapters, each
// starting a new sheet with its own title page, its own prefix (`DE-EL 1-3` and `DE-LO 1-3` are two
// cards) and its own year headings; that reordering, merging, splitting and *No title page* change
// chapter rows and never which chapter an entry is in; that a title page on a card stays; and that
// **an album with no chapter rows plans and prints exactly as it did**, before and after Link.

const ts = Date.now();

describe("album chapters by area (#3262)", () => {
  let userId: string;
  let otherUserId: string;
  let collectionId: string;
  let templateId: string;
  let goalId: string;
  let vendorId: string;
  let occupation: string, lux: string, alsace: string, lorraine: string, ostland: string;
  let ukraine: string, alexanderstadt: string, sarny: string, germany: string;
  let albumId: string;
  let areaAlbumId: string;
  let issueNo = 1;
  const checklists: Record<string, string> = {};

  /** One issue with a checklist of its stamps, numbered `numbers` in the area's catalog. */
  const series = async (name: string, areaId: string, year: number, numbers: string[]) => {
    const sortKey = `${year}${numbers[0].padStart(6, "0")}`;
    const issue = await prisma.issue.create({
      data: {
        collectionId,
        issueNo: issueNo++,
        collectionAreaId: areaId,
        name,
        year,
        primaryCatalogSortKey: sortKey,
      },
    });
    const stampIds: string[] = [];
    for (const number of numbers) {
      const stamp = await prisma.stamp.create({
        data: {
          collectionId,
          name: `${name} ${number}`,
          issuedYear: year,
          widthMm: 26,
          heightMm: 32,
          primaryCatalogSortKey: number.padStart(10, "0"),
          catalogNumbers: { create: [{ catalogVendorId: vendorId, number }] },
          stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
        },
      });
      stampIds.push(stamp.id);
    }
    checklists[name] = (
      await prisma.checklist.create({
        data: {
          collectionId,
          issueId: issue.id,
          name,
          kind: "standard",
          stamps: { create: stampIds.map((stampId, i) => ({ stampId, sortOrder: i })) },
        },
      })
    ).id;
  };

  const chapters = async (id = albumId) => {
    const view = await getAlbumChapters(userId, collectionId, id);
    assert.ok(view);
    return view;
  };
  const chapterNamed = async (name: string) => {
    const found = (await chapters()).chapters.find((c) => c.name === name);
    assert.ok(found, `no chapter named ${name}`);
    return found;
  };

  /** The album's sheets as the plan lists them: which chapter, what it is, and its name. */
  const sheets = async (id = albumId) => {
    const plan = await planAlbum(userId, collectionId, id);
    assert.ok(plan);
    const view = await chapters(id);
    const nameOf = new Map(view.chapters.map((c) => [c.id, c.name]));
    return albumPlanOverview(plan).pages.map((page) => ({
      chapter: page.section === null ? null : (nameOf.get(page.section) ?? ""),
      sheet: page.titlePage ? "title page" : page.range,
      year: page.titlePage ? "" : page.chapterKey,
    }));
  };

  /** The year headings the plan prints, in order, each with the chapter it is in. */
  const yearHeadings = async () => {
    const plan = await planAlbum(userId, collectionId, albumId);
    assert.ok(plan);
    const view = await chapters();
    const nameOf = new Map(view.chapters.map((c) => [c.id, c.name]));
    return plan.pages.flatMap((page) =>
      page.layout.kind === "live" && page.layout.chapter && !page.layout.free
        ? [`${nameOf.get(page.layout.section ?? "") ?? ""} ${page.layout.chapter.lines.join(" ")}`]
        : []
    );
  };

  /** The album's entries in the order it prints them, as checklist names. */
  const printOrder = async () => {
    const plan = await planAlbum(userId, collectionId, albumId);
    assert.ok(plan);
    return plan.entries.map((e) => e.checklistName);
  };

  /** What a chapter's title page says, text by text. */
  const titlePageTexts = async (chapterId: string) => {
    const pages = (await getAlbumFreePages(userId, collectionId, albumId)).filter((p) => p.chapterId === chapterId);
    return pages.map((page) => page.elements.flatMap((el) => (el.kind === "text" ? [el.text] : [])));
  };

  before(async () => {
    const user = async (suffix: string) => {
      const id = `test-user-album-chapters-${suffix}-${ts}`;
      await prisma.user.create({
        data: {
          id,
          name: `Test User album-chapters-${suffix}`,
          email: `test-album-chapters-${suffix}-${ts}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      return id;
    };
    userId = await user("owner");
    otherUserId = await user("other");
    collectionId = (
      await prisma.collection.create({
        data: {
          slug: `col-album-chapters-${ts}`,
          name: "Album chapters",
          baseCurrency: "EUR",
          ownerId: userId,
          defaultLanguage: "en",
        },
      })
    ).id;
    vendorId = (
      await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })
    ).id;

    // The tree's own order — the order the collector put the areas in — not the alphabet's.
    let areaOrder = 0;
    const area = async (name: string, prefix: string, parentId?: string) =>
      (
        await prisma.collectionArea.create({
          data: {
            collectionId,
            name,
            parentId,
            sortOrder: areaOrder++,
            catalogPrefix: prefix,
            ...(parentId
              ? {}
              : {
                  primaryCatalogVendorId: vendorId,
                  collectionAreaVendors: { create: [{ catalogVendorId: vendorId }] },
                }),
          },
        })
      ).id;
    // A grouping area — no issue is filed in it — with the five areas of the goal under it.
    occupation = await area("German Occupation WWII", "DR");
    lux = await area("Luxembourg", "DE-LU", occupation);
    alsace = await area("Alsace", "DE-EL", occupation);
    lorraine = await area("Lorraine", "DE-LO", occupation);
    ostland = await area("Ostland", "DE-OS", occupation);
    ukraine = await area("Ukraine", "DE-UA", occupation);
    alexanderstadt = await area("Alexanderstadt", "DE-UA-AL", ukraine);
    germany = await area("Germany", "DR-X");
    // The album prints in Polish: one area has its title name in it, the others fall back.
    await prisma.collectionAreaTranslation.create({
      data: { collectionAreaId: alsace, language: "pl", titleName: "Alzacja (Elsass)" },
    });

    await prisma.hawidStrip.createMany({
      data: [{ collectionId, heightMm: 40, totalHeightMm: 44, stockLengthMm: 210, sortOrder: 0 }],
    });
    templateId = (
      await prisma.albumTemplate.create({
        data: { collectionId, name: "A4", ...DEFAULT_ALBUM_PRESET },
      })
    ).id;

    await series("Luxembourg 1940", lux, 1940, ["1", "2"]);
    await series("Luxembourg 1941", lux, 1941, ["17"]);
    await series("Alsace 1940", alsace, 1940, ["1", "2", "3"]);
    await series("Lorraine 1940", lorraine, 1940, ["1", "2", "3"]);
    await series("Lorraine 1941", lorraine, 1941, ["4"]);
    await series("Ostland 1941", ostland, 1941, ["1"]);
    await series("Ukraine 1941", ukraine, 1941, ["1"]);
    await series("Alexanderstadt 1942", alexanderstadt, 1942, ["1", "2"]);
    await series("Germany 1940", germany, 1940, ["750"]);

    goalId = await createCollectingGoal(userId, collectionId, {
      name: "German occupations",
      presetId: null,
      checklistKinds: ["standard"],
      lines: [{ areaId: occupation, yearFrom: null, yearTo: null, except: false, checklistKinds: null }],
      ladder: [],
    });
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { id: collectionId } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  // ── The migration: nothing is backfilled, and the rows hang together ──────────

  it("stores chapters, their areas and a page's chapter, and unties them as the keys say", async () => {
    const album = await prisma.album.create({
      data: {
        collectionId,
        collectionAreaId: occupation,
        name: `Scratch ${ts}`,
        language: "en",
        ...DEFAULT_ALBUM_PRESET,
      },
    });
    const chapter = await prisma.albumChapter.create({
      data: { albumId: album.id, areas: { create: [{ collectionAreaId: lux }] } },
    });
    assert.equal(chapter.titlePage, true, "a chapter opens with its title page unless told otherwise");
    assert.equal(chapter.sortOrder, 0);
    const page = await prisma.albumFreePage.create({
      data: { albumId: album.id, chapterId: chapter.id, side: "before" },
    });
    // An area is in a chapter once.
    await assert.rejects(() =>
      prisma.albumChapterArea.create({ data: { chapterId: chapter.id, collectionAreaId: lux } })
    );
    // A chapter going leaves its page in the album, anchored to nothing.
    await prisma.albumChapter.delete({ where: { id: chapter.id } });
    assert.equal(
      (await prisma.albumFreePage.findUniqueOrThrow({ where: { id: page.id } })).chapterId,
      null
    );
    assert.equal(await prisma.albumChapterArea.count({ where: { chapterId: chapter.id } }), 0);
    // An album going takes its chapters with it.
    const second = await prisma.albumChapter.create({
      data: { albumId: album.id, areas: { create: [{ collectionAreaId: lux }] } },
    });
    await prisma.album.delete({ where: { id: album.id } });
    assert.equal(await prisma.albumChapter.count({ where: { id: second.id } }), 0);
  });

  // ── An album with no chapters is the album it was ────────────────────────────

  it("gives an album made on an area no chapter rows: it is one chapter of its own area", async () => {
    areaAlbumId = await createAlbum(
      userId,
      collectionId,
      { name: "Okupacja, one area", collectionAreaId: occupation, language: "pl" },
      templateId
    );
    assert.equal(await prisma.albumChapter.count({ where: { albumId: areaAlbumId } }), 0);
    const view = await chapters(areaAlbumId);
    assert.equal(view.explicit, false);
    assert.deepEqual(
      view.chapters.map((c) => ({ id: c.id, name: c.name, entries: c.entries, titlePage: c.titlePage })),
      [{ id: ALBUM_OWN_CHAPTER, name: "German Occupation WWII", entries: 8, titlePage: false }]
    );
    assert.equal(view.chapters[0].splitInto, 5, "one chapter per area under it, were it split");
    assert.equal(view.outside, 0);
  });

  it("plans such an album by year under its one prefix, with no chapter on any sheet", async () => {
    const plan = await planAlbum(userId, collectionId, areaAlbumId);
    assert.ok(plan);
    assert.ok(plan.pages.every((page) => page.layout.section === undefined));
    assert.equal(plan.titlePageIds.size, 0);
    assert.equal((await getAlbumFreePages(userId, collectionId, areaAlbumId)).length, 0, "no title page is made");
    // Catalog order across the whole area, one sheet per year — and Alsace's and Lorraine's 1-3
    // on one sheet, under the album's own prefix: what chapters are for.
    assert.deepEqual(await sheets(areaAlbumId), [
      { chapter: null, sheet: "DR 1-3", year: "1940" },
      { chapter: null, sheet: "DR 1-17", year: "1941" },
      { chapter: null, sheet: "DR 1-2", year: "1942" },
    ]);
  });

  it("plans and draws it exactly the same after Link, and gives it no chapters", async () => {
    const before = await planAlbum(userId, collectionId, areaAlbumId);
    assert.ok(before);
    const drawnBefore = await pageContents((await renderAlbumPdf(before)).bytes);

    await linkAlbumToGoal(userId, collectionId, areaAlbumId, goalId);

    assert.equal(await prisma.albumChapter.count({ where: { albumId: areaAlbumId } }), 0);
    assert.equal((await chapters(areaAlbumId)).explicit, false);
    const after = await planAlbum(userId, collectionId, areaAlbumId);
    assert.ok(after);
    assert.deepEqual(
      JSON.parse(JSON.stringify(after.pages)),
      JSON.parse(JSON.stringify(before.pages)),
      "Link moves nothing on paper"
    );
    assert.ok(drawnBefore.length > 0);
    assert.deepEqual(await pageContents((await renderAlbumPdf(after)).bytes), drawnBefore);
  });

  // ── An album on a goal starts with the goal's areas as chapters ──────────────

  it("offers the chapters a new album on the goal would start with, each with its prefix", async () => {
    const [choice] = await getAlbumGoalChoices(userId, collectionId);
    assert.deepEqual(
      choice.chapters.map((c) => `${c.name} · ${c.prefix}`),
      [
        "Luxembourg · DE-LU",
        "Alsace · DE-EL",
        "Lorraine · DE-LO",
        "Ostland · DE-OS",
        "Ukraine · DE-UA",
      ]
    );
  });

  it("makes five chapters for a goal whose line is a grouping area of five", async () => {
    albumId = await createAlbum(
      userId,
      collectionId,
      { name: "Okupacja niemiecka", goalId, language: "pl" },
      templateId
    );
    const view = await chapters();
    assert.equal(view.explicit, true);
    assert.deepEqual(
      view.chapters.map((c) => ({
        name: c.name,
        title: c.title,
        prefix: c.prefix,
        entries: c.entries,
        years: c.years,
        titlePage: c.titlePage,
      })),
      [
        { name: "Luxembourg", title: "Luxembourg", prefix: "DE-LU", entries: 2, years: "1940–1941", titlePage: true },
        { name: "Alsace", title: "Alzacja (Elsass)", prefix: "DE-EL", entries: 1, years: "1940", titlePage: true },
        { name: "Lorraine", title: "Lorraine", prefix: "DE-LO", entries: 2, years: "1940–1941", titlePage: true },
        { name: "Ostland", title: "Ostland", prefix: "DE-OS", entries: 1, years: "1941", titlePage: true },
        // Alexanderstadt is under Ukraine and no chapter of its own, so Ukraine holds it.
        { name: "Ukraine", title: "Ukraine", prefix: "DE-UA", entries: 2, years: "1941–1942", titlePage: true },
      ]
    );
    assert.equal(view.outside, 0);
    assert.equal((await chapterNamed("Ukraine")).splitInto, 2, "itself and Alexanderstadt");
    assert.equal((await chapterNamed("Alsace")).splitInto, null);
    await assert.rejects(() => getAlbumChapters(otherUserId, collectionId, albumId), /access denied/i);
  });

  it("starts every chapter on a new sheet with its own title page, prefix and year headings", async () => {
    assert.deepEqual(await sheets(), [
      { chapter: "Luxembourg", sheet: "title page", year: "" },
      { chapter: "Luxembourg", sheet: "DE-LU 1-2", year: "1940" },
      { chapter: "Luxembourg", sheet: "DE-LU 17", year: "1941" },
      { chapter: "Alsace", sheet: "title page", year: "" },
      // Two cards one prefix for the whole album would both call `1-3`.
      { chapter: "Alsace", sheet: "DE-EL 1-3", year: "1940" },
      { chapter: "Lorraine", sheet: "title page", year: "" },
      { chapter: "Lorraine", sheet: "DE-LO 1-3", year: "1940" },
      { chapter: "Lorraine", sheet: "DE-LO 4", year: "1941" },
      { chapter: "Ostland", sheet: "title page", year: "" },
      { chapter: "Ostland", sheet: "DE-OS 1", year: "1941" },
      { chapter: "Ukraine", sheet: "title page", year: "" },
      { chapter: "Ukraine", sheet: "DE-UA 1", year: "1941" },
      // A sheet whose stamps all come from one sub-area with a prefix of its own takes that one.
      { chapter: "Ukraine", sheet: "DE-UA-AL 1-2", year: "1942" },
    ]);
    // The years are headings inside a chapter and start again in every chapter.
    assert.deepEqual(await yearHeadings(), [
      "Luxembourg 1940",
      "Luxembourg 1941",
      "Alsace 1940",
      "Lorraine 1940",
      "Lorraine 1941",
      "Ostland 1941",
      "Ukraine 1941",
      "Ukraine 1942",
    ]);
    // The entries print chapter by chapter, though they were gathered in one catalog order.
    assert.deepEqual(await printOrder(), [
      "Luxembourg 1940",
      "Luxembourg 1941",
      "Alsace 1940",
      "Lorraine 1940",
      "Lorraine 1941",
      "Ostland 1941",
      "Ukraine 1941",
      "Alexanderstadt 1942",
    ]);
  });

  it("makes each title page from the area's name in the album's language and its years", async () => {
    assert.deepEqual(await titlePageTexts((await chapterNamed("Alsace")).id), [
      ["Alzacja (Elsass)", "1940"],
    ]);
    assert.deepEqual(await titlePageTexts((await chapterNamed("Luxembourg")).id), [
      ["Luxembourg", "1940–1941"],
    ]);
    // A title page is a bare sheet: no running head, no year heading, no footer.
    const [page] = (await getAlbumFreePages(userId, collectionId, albumId)).filter((p) => p.chapterId !== null);
    assert.deepEqual(
      { title: page.printTitle, chapter: page.printChapter, footer: page.printFooter },
      { title: false, chapter: false, footer: false }
    );
    // Gathering again makes no second one.
    await gatherAlbumEntries(userId, collectionId, albumId);
    assert.equal(
      (await getAlbumFreePages(userId, collectionId, albumId)).filter((p) => p.chapterId !== null).length,
      5
    );
  });

  // ── Reorder, No title page ───────────────────────────────────────────────────

  it("keeps a title page at its chapter's head through a reorder", async () => {
    const view = await chapters();
    const order = ["Lorraine", "Luxembourg", "Alsace", "Ostland", "Ukraine"];
    await reorderAlbumChapters(
      userId,
      collectionId,
      albumId,
      order.map((name) => view.chapters.find((c) => c.name === name)!.id)
    );
    assert.deepEqual(
      (await chapters()).chapters.map((c) => c.name),
      order
    );
    assert.deepEqual((await sheets()).slice(0, 4), [
      { chapter: "Lorraine", sheet: "title page", year: "" },
      { chapter: "Lorraine", sheet: "DE-LO 1-3", year: "1940" },
      { chapter: "Lorraine", sheet: "DE-LO 4", year: "1941" },
      { chapter: "Luxembourg", sheet: "title page", year: "" },
    ]);
    await assert.rejects(
      () => reorderAlbumChapters(userId, collectionId, albumId, ["not-a-chapter"]),
      AlbumChapterError
    );
    await assert.rejects(() => reorderAlbumChapters(otherUserId, collectionId, albumId, []), /access denied/i);

    // Back to the goal's own order for the rest of the file.
    await reorderAlbumChapters(
      userId,
      collectionId,
      albumId,
      ["Luxembourg", "Alsace", "Lorraine", "Ostland", "Ukraine"].map(
        (name) => view.chapters.find((c) => c.name === name)!.id
      )
    );
  });

  it("drops a chapter's title page from the plan under No title page, and keeps the page", async () => {
    const ostlandChapter = await chapterNamed("Ostland");
    const [kept] = (await getAlbumFreePages(userId, collectionId, albumId)).filter(
      (p) => p.chapterId === ostlandChapter.id
    );
    await setAlbumChapterTitlePage(userId, collectionId, albumId, ostlandChapter.id, false);
    assert.deepEqual(
      (await sheets()).filter((s) => s.chapter === "Ostland"),
      [{ chapter: "Ostland", sheet: "DE-OS 1", year: "1941" }]
    );
    // The chapter still starts a sheet of its own.
    assert.equal((await chapterNamed("Ostland")).titlePage, false);
    assert.ok((await getAlbumFreePages(userId, collectionId, albumId)).some((p) => p.id === kept.id));

    await setAlbumChapterTitlePage(userId, collectionId, albumId, ostlandChapter.id, true);
    assert.equal((await sheets()).filter((s) => s.chapter === "Ostland").length, 2);
    assert.deepEqual(
      (await getAlbumFreePages(userId, collectionId, albumId))
        .filter((p) => p.chapterId === ostlandChapter.id)
        .map((p) => p.id),
      [kept.id],
      "the same page comes back; no second one is made"
    );
  });

  it("turns the title page off when the collector removes or re-files the page itself", async () => {
    const chapter = await chapterNamed("Ostland");
    const [page] = (await getAlbumFreePages(userId, collectionId, albumId)).filter((p) => p.chapterId === chapter.id);
    await deleteAlbumFreePage(userId, collectionId, page.id);
    assert.equal((await chapterNamed("Ostland")).titlePage, false, "it is not made again behind their back");
    await gatherAlbumEntries(userId, collectionId, albumId);
    assert.equal(
      (await getAlbumFreePages(userId, collectionId, albumId)).filter((p) => p.chapterId === chapter.id).length,
      0
    );

    // Switched back on, the chapter is owed one and gets it; filed elsewhere, it is an ordinary page.
    await setAlbumChapterTitlePage(userId, collectionId, albumId, chapter.id, true);
    const [made] = (await getAlbumFreePages(userId, collectionId, albumId)).filter((p) => p.chapterId === chapter.id);
    assert.ok(made);
    await updateAlbumFreePage(userId, collectionId, made.id, { anchorAlbumEntryId: null, side: "after" });
    const moved = (await getAlbumFreePages(userId, collectionId, albumId)).find((p) => p.id === made.id);
    assert.equal(moved?.chapterId, null);
    assert.equal((await chapterNamed("Ostland")).titlePage, false);
    await deleteAlbumFreePage(userId, collectionId, made.id);
    await setAlbumChapterTitlePage(userId, collectionId, albumId, chapter.id, true);
  });

  // ── Merge and split ──────────────────────────────────────────────────────────

  it("merges chapters into one that reads by year, with one title page naming both", async () => {
    // The collector has put Alsace's and Lorraine's entries area by area — as the chapters print.
    const stored = await getAlbumEntries(userId, collectionId, albumId);
    const byName = new Map(stored.map((e) => [e.checklistName, e.id]));
    await reorderAlbumEntries(
      userId,
      collectionId,
      albumId,
      (await printOrder()).map((name) => byName.get(name)!)
    );

    const alsaceChapter = await chapterNamed("Alsace");
    const lorraineChapter = await chapterNamed("Lorraine");
    await assert.rejects(
      () => mergeAlbumChapters(userId, collectionId, albumId, [alsaceChapter.id]),
      AlbumChapterError
    );
    await mergeAlbumChapters(userId, collectionId, albumId, [lorraineChapter.id, alsaceChapter.id]);

    const view = await chapters();
    assert.deepEqual(
      view.chapters.map((c) => c.name),
      ["Luxembourg", "Alsace + Lorraine", "Ostland", "Ukraine"]
    );
    const merged = await chapterNamed("Alsace + Lorraine");
    // The area the two share states the prefix — a sheet of one area alone keeps that area's.
    assert.equal(merged.prefix, "DR");
    assert.deepEqual(
      { entries: merged.entries, years: merged.years, titlePage: merged.titlePage, splitInto: merged.splitInto },
      { entries: 3, years: "1940–1941", titlePage: true, splitInto: 2 }
    );
    assert.deepEqual(
      (await sheets()).filter((s) => s.chapter === "Alsace + Lorraine"),
      [
        { chapter: "Alsace + Lorraine", sheet: "title page", year: "" },
        { chapter: "Alsace + Lorraine", sheet: "DR 1-3", year: "1940" },
        { chapter: "Alsace + Lorraine", sheet: "DE-LO 4", year: "1941" },
      ]
    );
    // By year across the two areas, not one area after the other; nobody else's entry moved.
    assert.deepEqual(await printOrder(), [
      "Luxembourg 1940",
      "Luxembourg 1941",
      "Alsace 1940",
      "Lorraine 1940",
      "Lorraine 1941",
      "Ostland 1941",
      "Ukraine 1941",
      "Alexanderstadt 1942",
    ]);
    assert.deepEqual(
      (await yearHeadings()).filter((h) => h.startsWith("Alsace + Lorraine")),
      ["Alsace + Lorraine 1940", "Alsace + Lorraine 1941"]
    );
    assert.deepEqual(await titlePageTexts(merged.id), [["Alzacja (Elsass)\nLorraine", "1940–1941"]]);
    assert.equal(
      (await getAlbumFreePages(userId, collectionId, albumId)).filter((p) => p.chapterId !== null).length,
      4,
      "the title pages of the chapters merged away went with them"
    );
  });

  it("splits a merged chapter back into its areas, each with its own title page again", async () => {
    const merged = await chapterNamed("Alsace + Lorraine");
    await splitAlbumChapter(userId, collectionId, albumId, merged.id);
    assert.deepEqual(
      (await chapters()).chapters.map((c) => c.name),
      ["Luxembourg", "Alsace", "Lorraine", "Ostland", "Ukraine"]
    );
    assert.deepEqual(await titlePageTexts((await chapterNamed("Alsace")).id), [["Alzacja (Elsass)", "1940"]]);
    assert.deepEqual(await titlePageTexts((await chapterNamed("Lorraine")).id), [
      ["Lorraine", "1940–1941"],
    ]);
    assert.deepEqual(
      (await sheets()).filter((s) => s.chapter === "Alsace" || s.chapter === "Lorraine"),
      [
        { chapter: "Alsace", sheet: "title page", year: "" },
        { chapter: "Alsace", sheet: "DE-EL 1-3", year: "1940" },
        { chapter: "Lorraine", sheet: "title page", year: "" },
        { chapter: "Lorraine", sheet: "DE-LO 1-3", year: "1940" },
        { chapter: "Lorraine", sheet: "DE-LO 4", year: "1941" },
      ]
    );
  });

  it("splits a chapter into the areas under it, keeping its own title page", async () => {
    // An area with nothing in it yet is a chapter too — and one that cannot be deleted from under it.
    sarny = (
      await prisma.collectionArea.create({
        data: { collectionId, name: "Sarny", parentId: ukraine, catalogPrefix: "DE-UA-SA", sortOrder: 99 },
      })
    ).id;
    const ukraineChapter = await chapterNamed("Ukraine");
    const [ownPage] = (await getAlbumFreePages(userId, collectionId, albumId)).filter(
      (p) => p.chapterId === ukraineChapter.id
    );
    assert.equal(ukraineChapter.splitInto, 3);
    await splitAlbumChapter(userId, collectionId, albumId, ukraineChapter.id);

    assert.deepEqual(
      (await chapters()).chapters.map((c) => `${c.name}: ${c.entries}`),
      ["Luxembourg: 2", "Alsace: 1", "Lorraine: 2", "Ostland: 1", "Ukraine: 1", "Alexanderstadt: 1", "Sarny: 0"]
    );
    assert.deepEqual(
      (await getAlbumFreePages(userId, collectionId, albumId))
        .filter((p) => p.chapterId === ukraineChapter.id)
        .map((p) => p.id),
      [ownPage.id],
      "Ukraine is still Ukraine: its title page is the collector's, untouched"
    );
    assert.deepEqual(
      (await sheets()).filter((s) => s.chapter === "Ukraine" || s.chapter === "Alexanderstadt"),
      [
        { chapter: "Ukraine", sheet: "title page", year: "" },
        { chapter: "Ukraine", sheet: "DE-UA 1", year: "1941" },
        { chapter: "Alexanderstadt", sheet: "title page", year: "" },
        { chapter: "Alexanderstadt", sheet: "DE-UA-AL 1-2", year: "1942" },
      ]
    );
    // A chapter with nothing in it plans nothing and is owed no title page yet.
    assert.ok(!(await sheets()).some((s) => s.chapter === "Sarny"));
    assert.equal((await titlePageTexts((await chapterNamed("Sarny")).id)).length, 0);
    const alsaceChapter = await chapterNamed("Alsace");
    await assert.rejects(() => splitAlbumChapter(userId, collectionId, albumId, alsaceChapter.id), AlbumChapterError);
  });

  it("refuses to delete an area a chapter is of, and lets it go once the chapter is removed", async () => {
    await assert.rejects(
      () => deleteCollectionArea(userId, collectionId, sarny),
      /chapter of the album "Okupacja niemiecka"/
    );
    await removeAlbumChapter(userId, collectionId, albumId, (await chapterNamed("Sarny")).id);
    await deleteCollectionArea(userId, collectionId, sarny);
    assert.equal(await prisma.collectionArea.count({ where: { id: sarny } }), 0);
  });

  // ── Gathering, and entries no chapter holds ──────────────────────────────────

  it("gathers a new checklist to the end of its chapter, not of the album", async () => {
    await series("Alsace 1942", alsace, 1942, ["4"]);
    assert.equal(await gatherAlbumEntries(userId, collectionId, albumId), 1);
    assert.deepEqual(await printOrder(), [
      "Luxembourg 1940",
      "Luxembourg 1941",
      "Alsace 1940",
      "Alsace 1942",
      "Lorraine 1940",
      "Lorraine 1941",
      "Ostland 1941",
      "Ukraine 1941",
      "Alexanderstadt 1942",
    ]);
    assert.equal((await chapterNamed("Alsace")).years, "1940–1942");
    // The title page was written when it was made; its years are the collector's to change.
    assert.deepEqual(await titlePageTexts((await chapterNamed("Alsace")).id), [["Alzacja (Elsass)", "1940"]]);
  });

  it("prints an entry no chapter holds after the last chapter, and can give it a chapter", async () => {
    await addAlbumEntry(userId, collectionId, albumId, checklists["Germany 1940"]);
    let view = await chapters();
    assert.equal(view.outside, 1);
    const germanyEntry = (await getAlbumEntries(userId, collectionId, albumId)).find(
      (e) => e.checklistName === "Germany 1940"
    );
    assert.ok(germanyEntry);
    assert.equal(view.entryChapters[germanyEntry.id], ALBUM_OWN_CHAPTER);
    const all = await sheets();
    // In no chapter, on a sheet of its own after the last one — under its stamps' own prefix, as any
    // sheet of one area's stamps is (the album's own where they state none).
    assert.deepEqual(all[all.length - 1], { chapter: "", sheet: "DR-X 750", year: "1940" });

    assert.equal(await addChaptersForOutsideEntries(userId, collectionId, albumId), 1);
    view = await chapters();
    assert.equal(view.outside, 0);
    assert.deepEqual(
      view.chapters.map((c) => c.name).slice(-1),
      ["Germany"]
    );
    assert.deepEqual((await sheets()).slice(-2), [
      { chapter: "Germany", sheet: "title page", year: "" },
      { chapter: "Germany", sheet: "DR-X 750", year: "1940" },
    ]);
    assert.equal(await addChaptersForOutsideEntries(userId, collectionId, albumId), 0);
  });

  // ── Printed cards ────────────────────────────────────────────────────────────

  it("leaves a printed card as it was stored when the chapters change", async () => {
    const plan = await planAlbum(userId, collectionId, albumId);
    assert.ok(plan);
    const overview = albumPlanOverview(plan);
    const luxembourg = await chapterNamed("Luxembourg");
    const positions = overview.pages
      .map((page, i) => (page.section === luxembourg.id ? i + 1 : null))
      .filter((n): n is number => n !== null);
    assert.equal(positions.length, 3, "the title page and two sheets");
    await markAlbumPagesPrinted(userId, collectionId, albumId, positions, overview.fingerprint);

    const cards = await prisma.albumPrintedPage.findMany({
      where: { albumId },
      orderBy: { range: "asc" },
      select: { id: true, range: true },
    });
    assert.deepEqual(
      cards.map((c) => c.range),
      ["", "DE-LU 1-2", "DE-LU 17"]
    );
    const snapshots = await getAlbumPageSnapshots(
      collectionId,
      albumId,
      cards.map((c) => c.id)
    );
    for (const snapshot of snapshots.values()) {
      assert.ok(!("section" in snapshot.page), "a card states nothing about where it is filed");
    }
    const stored = JSON.stringify([...snapshots.entries()].sort());
    const matching = async () =>
      (await getAlbumPrintedReport(userId, collectionId, albumId)).sheets.map((s) => s.divergences.length);
    assert.deepEqual(await matching(), [0, 0, 0]);

    // The title page is on a card: the chapter keeps it, and cannot be removed from under it.
    assert.equal((await chapterNamed("Luxembourg")).titlePageOnCard, true);
    await assert.rejects(
      () => setAlbumChapterTitlePage(userId, collectionId, albumId, luxembourg.id, false),
      /printed card/
    );
    await assert.rejects(() => removeAlbumChapter(userId, collectionId, albumId, luxembourg.id), /printed card/);

    // Reordered to the end and merged with another chapter, the cards are the cards they were.
    const view = await chapters();
    await reorderAlbumChapters(userId, collectionId, albumId, [
      ...view.chapters.filter((c) => c.id !== luxembourg.id).map((c) => c.id),
      luxembourg.id,
    ]);
    const ostlandChapter = await chapterNamed("Ostland");
    await mergeAlbumChapters(userId, collectionId, albumId, [ostlandChapter.id, luxembourg.id]);

    const after = await getAlbumPageSnapshots(
      collectionId,
      albumId,
      cards.map((c) => c.id)
    );
    assert.equal(JSON.stringify([...after.entries()].sort()), stored);
    const merged = await chapterNamed("Ostland + Luxembourg");
    const pages = (await getAlbumFreePages(userId, collectionId, albumId)).filter((p) => p.chapterId === merged.id);
    assert.equal(pages.length, 2, "the printed title page stays, beside the one made for the merged chapter");
    // All three cards are still in the plan, in the merged chapter.
    const printedSheets = albumPlanOverview((await planAlbum(userId, collectionId, albumId))!).pages.filter(
      (page) => page.printedPageId !== null
    );
    assert.equal(printedSheets.length, 3);
    assert.ok(printedSheets.every((page) => page.section === merged.id));
    assert.equal(printedSheets.filter((page) => page.titlePage).length, 1);
  });

  // ── Back to one chapter ──────────────────────────────────────────────────────

  it("is one chapter of its own area again once its last chapter is removed", async () => {
    const scratchId = await createAlbum(
      userId,
      collectionId,
      { name: "Okupacja, second copy", goalId, language: "pl" },
      templateId
    );
    for (const chapter of (await chapters(scratchId)).chapters) {
      await removeAlbumChapter(userId, collectionId, scratchId, chapter.id);
    }
    const view = await chapters(scratchId);
    assert.equal(view.explicit, false);
    assert.equal(view.chapters.length, 1);
    assert.equal((await getAlbumFreePages(userId, collectionId, scratchId)).length, 0, "its title pages went with them");
    const plan = await planAlbum(userId, collectionId, scratchId);
    assert.ok(plan);
    assert.ok(plan.pages.every((page) => page.layout.section === undefined));

    // And split from there, it has chapters again — one per area under its own.
    await splitAlbumChapter(userId, collectionId, scratchId, ALBUM_OWN_CHAPTER);
    assert.deepEqual(
      (await chapters(scratchId)).chapters.map((c) => c.name),
      ["Luxembourg", "Alsace", "Lorraine", "Ostland", "Ukraine"]
    );
  });
});

/** What each page of a PDF draws — its content streams, decoded — so two documents can be compared
 *  by what goes onto the paper rather than by the dates the file was written with. */
async function pageContents(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((page) => {
    const contents = page.node.Contents();
    const streams =
      contents instanceof PDFArray
        ? contents.asArray().map((ref) => doc.context.lookup(ref))
        : contents
          ? [contents]
          : [];
    return streams
      .map((stream) => Buffer.from(decodePDFRawStream(stream as PDFRawStream).decode()).toString("latin1"))
      .join("\n");
  });
}
