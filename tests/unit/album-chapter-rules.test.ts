import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  AlbumChapterError,
  areaLineage,
  chapterName,
  chapterOfArea,
  chapterOrder,
  chapterParentMap,
  chapterPrefixArea,
  chapterYearSpan,
  compareCatalogOrder,
  defaultChapterAreas,
  entriesInChapterOrder,
  entryChapterIds,
  mergedChapterEntryOrder,
  sheetPrefix,
  splitChapterAreas,
  type AlbumChapterDef,
  type ChapterAreaNode,
} from "../../src/lib/album-chapter-rules";

// The collector's own next goal (#3262): the German occupations of the Second World War, five areas
// under one grouping area, one of them — Ukraine — with local posts under it. Poland beside it is the
// shape of his first goal: an area with issues of its own and two more under it.
const AREAS: ChapterAreaNode[] = [
  { id: "germany", parentId: null },
  { id: "occupation", parentId: "germany" },
  { id: "luxembourg", parentId: "occupation" },
  { id: "alsace", parentId: "occupation" },
  { id: "lorraine", parentId: "occupation" },
  { id: "ostland", parentId: "occupation" },
  { id: "ukraine", parentId: "occupation" },
  { id: "alexanderstadt", parentId: "ukraine" },
  { id: "sarny", parentId: "ukraine" },
  { id: "poland", parentId: null },
  { id: "republic", parentId: "poland" },
  { id: "postage-due", parentId: "poland" },
  { id: "officials", parentId: "poland" },
];
const PARENT_OF = chapterParentMap(AREAS);
const WITH_ISSUES = new Set([
  "luxembourg",
  "alsace",
  "lorraine",
  "ostland",
  "ukraine",
  "alexanderstadt",
  "sarny",
  "republic",
  "postage-due",
  "officials",
]);

const chapter = (id: string, ...areaIds: string[]): AlbumChapterDef => ({ id, areaIds, titlePage: true });
const line = (areaId: string, extra: Partial<{ yearFrom: number; yearTo: number; except: boolean }> = {}) => ({
  areaId,
  yearFrom: extra.yearFrom ?? null,
  yearTo: extra.yearTo ?? null,
  except: extra.except ?? false,
});

describe("an entry's chapter (#3262)", () => {
  const chapters = [chapter("c-lux", "luxembourg"), chapter("c-ukr", "ukraine"), chapter("c-alex", "alexanderstadt")];

  it("is the chapter of its own area", () => {
    assert.equal(chapterOfArea(chapters, "luxembourg", PARENT_OF), "c-lux");
  });

  it("is the chapter of an area above it, where its own is no chapter", () => {
    assert.equal(chapterOfArea(chapters, "sarny", PARENT_OF), "c-ukr");
  });

  it("is the deepest chapter that holds it", () => {
    assert.equal(chapterOfArea(chapters, "alexanderstadt", PARENT_OF), "c-alex");
    assert.equal(chapterOfArea(chapters, "ukraine", PARENT_OF), "c-ukr");
  });

  it("is none where no chapter holds the area, or the entry has no area", () => {
    assert.equal(chapterOfArea(chapters, "alsace", PARENT_OF), null);
    assert.equal(chapterOfArea(chapters, "poland", PARENT_OF), null);
    assert.equal(chapterOfArea(chapters, null, PARENT_OF), null);
    assert.equal(chapterOfArea(chapters, "gone", PARENT_OF), null);
  });

  it("is none in an album with no chapters", () => {
    assert.equal(chapterOfArea([], "luxembourg", PARENT_OF), null);
  });

  it("follows a merged chapter's every area", () => {
    const merged = [chapter("c", "alsace", "lorraine")];
    assert.equal(chapterOfArea(merged, "alsace", PARENT_OF), "c");
    assert.equal(chapterOfArea(merged, "lorraine", PARENT_OF), "c");
  });

  it("gives an area two chapters name to the earlier one", () => {
    assert.equal(chapterOfArea([chapter("a", "alsace"), chapter("b", "alsace")], "alsace", PARENT_OF), "a");
  });

  it("does not follow a cycle in the tree", () => {
    const loop = new Map<string, string | null>([
      ["a", "b"],
      ["b", "a"],
    ]);
    assert.deepEqual(areaLineage("a", loop), ["a", "b"]);
    assert.equal(chapterOfArea([chapter("c", "x")], "a", loop), null);
  });

  it("is read for every entry at once", () => {
    const entries = [
      { id: "e1", areaId: "sarny" },
      { id: "e2", areaId: "luxembourg" },
      { id: "e3", areaId: null },
      { id: "e4", areaId: "alsace" },
    ];
    assert.deepEqual(
      [...entryChapterIds(chapters, entries, PARENT_OF)],
      [
        ["e1", "c-ukr"],
        ["e2", "c-lux"],
        ["e3", null],
        ["e4", null],
      ]
    );
  });
});

describe("the order an album with chapters prints in (#3262)", () => {
  const chapters = [chapter("c-als", "alsace"), chapter("c-lor", "lorraine")];
  // Gathered by year across both areas, as an album gathers: the years interleave.
  const entries = [
    { id: "als-1940", areaId: "alsace" },
    { id: "lor-1940", areaId: "lorraine" },
    { id: "hand", areaId: "poland" },
    { id: "als-1941", areaId: "alsace" },
    { id: "lor-1941", areaId: "lorraine" },
  ];
  const chapterOf = entryChapterIds(chapters, entries, PARENT_OF);
  const ids = (list: { id: string }[]) => list.map((e) => e.id);

  it("goes chapter by chapter, each in the collector's own order", () => {
    assert.deepEqual(ids(entriesInChapterOrder(chapters, entries, chapterOf)), [
      "als-1940",
      "als-1941",
      "lor-1940",
      "lor-1941",
      "hand",
    ]);
  });

  it("follows the chapters' order when it changes, moving no entry", () => {
    const reordered = [chapters[1], chapters[0]];
    assert.deepEqual(ids(entriesInChapterOrder(reordered, entries, chapterOf)), [
      "lor-1940",
      "lor-1941",
      "als-1940",
      "als-1941",
      "hand",
    ]);
  });

  it("orders a merged chapter by year, as an album does today", () => {
    const merged = [chapter("c", "alsace", "lorraine")];
    assert.deepEqual(
      ids(entriesInChapterOrder(merged, entries, entryChapterIds(merged, entries, PARENT_OF))),
      ["als-1940", "lor-1940", "als-1941", "lor-1941", "hand"]
    );
  });

  it("leaves an album with no chapters in the order it is in", () => {
    assert.deepEqual(ids(entriesInChapterOrder([], entries, new Map())), ids(entries));
  });
});

describe("the chapters a new album on a goal starts with (#3262)", () => {
  it("makes one chapter per line", () => {
    assert.deepEqual(
      defaultChapterAreas(
        [line("republic"), line("postage-due", { yearTo: 1939 }), line("officials", { yearTo: 1939 })],
        AREAS,
        WITH_ISSUES
      ),
      ["republic", "postage-due", "officials"]
    );
  });

  it("makes one chapter per area directly under a line whose area has no issues of its own", () => {
    assert.deepEqual(defaultChapterAreas([line("occupation")], AREAS, WITH_ISSUES), [
      "luxembourg",
      "alsace",
      "lorraine",
      "ostland",
      "ukraine",
    ]);
  });

  it("keeps a line's area one chapter when issues are filed directly in it, whatever is under it", () => {
    assert.deepEqual(defaultChapterAreas([line("ukraine")], AREAS, WITH_ISSUES), ["ukraine"]);
  });

  it("keeps an area with nothing under it and no issues yet a chapter of its own", () => {
    assert.deepEqual(defaultChapterAreas([line("sarny")], AREAS, new Set()), ["sarny"]);
  });

  it("leaves out an area an except line removes for every year", () => {
    assert.deepEqual(
      defaultChapterAreas([line("occupation"), line("ostland", { except: true })], AREAS, WITH_ISSUES),
      ["luxembourg", "alsace", "lorraine", "ukraine"]
    );
  });

  it("keeps an area an except line removes only for some years", () => {
    assert.deepEqual(
      defaultChapterAreas(
        [line("occupation"), line("ostland", { except: true, yearFrom: 1943 })],
        AREAS,
        WITH_ISSUES
      ),
      ["luxembourg", "alsace", "lorraine", "ostland", "ukraine"]
    );
  });

  it("makes one chapter of an area two lines name", () => {
    assert.deepEqual(
      defaultChapterAreas(
        [line("republic", { yearTo: 1926 }), line("republic", { yearFrom: 1930 }), line("occupation"), line("alsace")],
        AREAS,
        WITH_ISSUES
      ),
      ["republic", "luxembourg", "alsace", "lorraine", "ostland", "ukraine"]
    );
  });

  it("makes none for a goal with no line of its own, or one on an area that is gone", () => {
    assert.deepEqual(defaultChapterAreas([line("republic", { except: true })], AREAS, WITH_ISSUES), []);
    assert.deepEqual(defaultChapterAreas([line("gone")], AREAS, WITH_ISSUES), []);
  });
});

describe("splitting a chapter (#3262)", () => {
  it("splits a chapter of one area into the areas under it, keeping its own first", () => {
    assert.deepEqual(splitChapterAreas(chapter("c", "ukraine"), AREAS, WITH_ISSUES, new Set()), [
      ["ukraine"],
      ["alexanderstadt"],
      ["sarny"],
    ]);
  });

  it("gives a grouping area way to what is under it", () => {
    assert.deepEqual(splitChapterAreas(chapter("c", "occupation"), AREAS, WITH_ISSUES, new Set()), [
      ["luxembourg"],
      ["alsace"],
      ["lorraine"],
      ["ostland"],
      ["ukraine"],
    ]);
  });

  it("leaves out an area another chapter already names", () => {
    assert.deepEqual(
      splitChapterAreas(chapter("c", "ukraine"), AREAS, WITH_ISSUES, new Set(["sarny"])),
      [["ukraine"], ["alexanderstadt"]]
    );
  });

  it("has nothing to split a chapter with no area under it into", () => {
    assert.equal(splitChapterAreas(chapter("c", "sarny"), AREAS, WITH_ISSUES, new Set()), null);
    assert.equal(
      splitChapterAreas(chapter("c", "ukraine"), AREAS, WITH_ISSUES, new Set(["alexanderstadt", "sarny"])),
      null
    );
  });

  it("splits a merged chapter back into its areas", () => {
    assert.deepEqual(splitChapterAreas(chapter("c", "alsace", "lorraine"), AREAS, WITH_ISSUES, new Set()), [
      ["alsace"],
      ["lorraine"],
    ]);
  });
});

describe("the prefix a sheet's range is written under (#3262)", () => {
  const key = (p: { prefix: string }) => p.prefix;
  const P = (prefix: string) => ({ prefix });

  it("is the chapter's own, so two areas numbered alike print two different cards", () => {
    assert.deepEqual(sheetPrefix(P("DE-EL"), [P("DE-EL"), P("DE-EL")], key), P("DE-EL"));
    assert.deepEqual(sheetPrefix(P("DE-LO"), [P("DE-LO")], key), P("DE-LO"));
  });

  it("is the stamps' own where every numbered stamp on the sheet carries the same one", () => {
    assert.deepEqual(sheetPrefix(P("DE-UA"), [P("DE-UA-AL"), P("DE-UA-AL")], key), P("DE-UA-AL"));
  });

  it("stays the chapter's on a sheet of two prefixes, or with a stamp that has none", () => {
    assert.deepEqual(sheetPrefix(P("DE-UA"), [P("DE-UA"), P("DE-UA-AL")], key), P("DE-UA"));
    assert.deepEqual(sheetPrefix(P("DE-UA"), [P("DE-UA-AL"), null], key), P("DE-UA"));
    assert.deepEqual(sheetPrefix(P("DE-UA"), [null, P("DE-UA-AL")], key), P("DE-UA"));
  });

  it("stays the chapter's on a sheet with no numbered stamp", () => {
    assert.deepEqual(sheetPrefix(P("DE-UA"), [], key), P("DE-UA"));
    assert.equal(sheetPrefix(null, [], key), null);
  });

  it("is the stamps' own in a chapter that has none", () => {
    assert.deepEqual(sheetPrefix(null, [P("PL"), P("PL")], key), P("PL"));
  });

  it("is written under the chapter's own area, or the area a merged chapter's areas share", () => {
    assert.equal(chapterPrefixArea(["alsace"], PARENT_OF), "alsace");
    assert.equal(chapterPrefixArea(["republic", "postage-due"], PARENT_OF), "poland");
    assert.equal(chapterPrefixArea(["ukraine", "sarny"], PARENT_OF), "ukraine");
    assert.equal(chapterPrefixArea(["alsace", "alexanderstadt"], PARENT_OF), "occupation");
    assert.equal(chapterPrefixArea(["alsace", "republic"], PARENT_OF), null);
    assert.equal(chapterPrefixArea([], PARENT_OF), null);
  });
});

describe("what a chapter is called and the years its title page states (#3262)", () => {
  it("spans the chapter's years with an en dash", () => {
    assert.equal(chapterYearSpan([1941, 1940, 1944, 1940]), "1940–1944");
  });

  it("states one year once, and nothing for a chapter with no year", () => {
    assert.equal(chapterYearSpan([1940, 1940]), "1940");
    assert.equal(chapterYearSpan([null]), "");
    assert.equal(chapterYearSpan([]), "");
    assert.equal(chapterYearSpan([null, 1940, 1941]), "1940–1941");
  });

  it("names a merged chapter by all of its areas", () => {
    assert.equal(chapterName(["Alsace"]), "Alsace");
    assert.equal(chapterName(["Alsace", "Lorraine"]), "Alsace + Lorraine");
  });
});

describe("reordering chapters (#3262)", () => {
  it("stores the order asked for", () => {
    assert.deepEqual(chapterOrder(["a", "b", "c"], ["c", "a", "b"]), ["c", "a", "b"]);
  });

  it("keeps a chapter the list leaves out behind the others", () => {
    assert.deepEqual(chapterOrder(["a", "b", "c"], ["c"]), ["c", "a", "b"]);
  });

  it("refuses a chapter of another album, and one listed twice", () => {
    assert.throws(() => chapterOrder(["a", "b"], ["a", "x"]), AlbumChapterError);
    assert.throws(() => chapterOrder(["a", "b"], ["a", "a"]), AlbumChapterError);
  });
});

describe("catalog order, and a merged chapter put in it (#3262)", () => {
  const entry = (id: string, chapter: string, year: number | null, key: string | null, order = 0) => ({
    id,
    chapter,
    year,
    catalogSortKey: key,
    checklistSortOrder: order,
    checklistId: id,
  });

  it("reads by year, then the issue's catalog key, then the checklist's place in its issue", () => {
    const sorted = [
      entry("late", "", 1941, "0001"),
      entry("second-of-issue", "", 1940, "0002", 1),
      entry("yearless", "", null, "0000"),
      entry("first-of-issue", "", 1940, "0002", 0),
      entry("early", "", 1940, "0001"),
    ]
      .sort(compareCatalogOrder)
      .map((e) => e.id);
    // An unknown year is not year zero: it sorts last.
    assert.deepEqual(sorted, ["early", "first-of-issue", "second-of-issue", "late", "yearless"]);
  });

  it("puts the merged chapter by year across its areas, in the places its entries already hold", () => {
    // Stored area by area, as two chapters print: Alsace 1940, 1941, then Lorraine 1940, 1941.
    const entries = [
      entry("lux-1940", "lux", 1940, "0001"),
      entry("alsace-1940", "alsace", 1940, "0001"),
      entry("alsace-1941", "alsace", 1941, "0017"),
      entry("ostland-1941", "ostland", 1941, "0001"),
      entry("lorraine-1940", "lorraine", 1940, "0001"),
      entry("lorraine-1941", "lorraine", 1941, "0017"),
    ];
    const merged = new Set(["alsace", "lorraine"]);
    assert.deepEqual(
      mergedChapterEntryOrder(entries, (e) => merged.has(e.chapter)),
      // Luxembourg and Ostland stay exactly where they were.
      ["lux-1940", "alsace-1940", "lorraine-1940", "ostland-1941", "alsace-1941", "lorraine-1941"]
    );
  });

  it("changes nothing when the merged chapter already reads by year, or holds nothing", () => {
    const entries = [entry("a", "x", 1940, "0001"), entry("b", "y", 1941, "0001")];
    assert.deepEqual(mergedChapterEntryOrder(entries, () => true), ["a", "b"]);
    assert.deepEqual(mergedChapterEntryOrder(entries, () => false), ["a", "b"]);
    assert.deepEqual(mergedChapterEntryOrder([], () => true), []);
  });
});
